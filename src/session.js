const ENGLISH_GREETING = 'Hi, I’m Ly Ly! Open the magic door, follow the smell of freshly baked bread, or invent another story. Choose in English or Vietnamese.';
const MESSAGES = {
  'vi-VN': {
    fallback: 'Dạ, em chưa nghe rõ. Quý khách thử nói lại giúp em nhé ạ.',
    wait: 'Dạ, để em nghĩ một chút ạ. ',
    pause: ' Em xin dừng đoạn này ở đây nhé.',
    goodbye: 'Hết giờ kể chuyện rồi ạ, em hẹn gặp lại quý khách!',
    farewell: 'Meo! Cảm ơn quý khách đã cùng em phiêu lưu. Em chúc quý khách một ngày vui, hẹn gặp lại nhé ạ!',
    reminder: 'Quý khách còn ở đó không ạ? Em chờ quý khách tiếp tục hay mình tạm nghỉ nhé?',
  },
  'en-US': {
    fallback: 'My whiskers missed that. Could you say it again?',
    wait: 'Let me think for a moment. ',
    pause: ' Let’s pause the story here.',
    goodbye: 'Story time is up. See you next time!',
    farewell: 'Meow! Thanks for adventuring with me. Have a lovely day, and see you next time!',
    reminder: 'Are you still there? Shall we keep adventuring or say goodbye?',
  },
};
const STOP = /^(?:(?:thôi|chào|ơi|ly ly(?: ơi)?)[,\s]+)*(?:tạm biệt|kết thúc(?: cuộc gọi)?|cúp máy|goodbye|bye|see you later|good night|chúc ngủ ngon|chúc ly ly ngủ ngon)(?:[,\s]+(?:em|ly ly|nhé|nha|ạ|đi|bye)){0,3}[.!?\s]*$/iu;

function transcriptLanguage(text) {
  if (/^[\s\d+().:h-]+$/iu.test(text)) return undefined;
  const words = text.toLowerCase().normalize('NFC').match(/\p{L}+/gu) ?? [];
  const vi = words.filter(word => /[đ\p{M}]/u.test(word.normalize('NFD')) ||
    /^(canh|cua|banh|minh|khoan|tiep|chuyen|dau|thu|xin|chao|di|hay|em|toi|ke|chon|mo|tim|con|cho|nhe)$/.test(word));
  const en = words.filter(word =>
    /^(the|door|bread|first|second|please|english|let|i|we|you|yes|no|wait|what|hello|hi|go|open|tell|story|keep|going|thanks|goodbye|bye|moon|sun|help|hint|repeat|restart|share|make|me|want|win|lose|change|with|instead|over|have)$/.test(word));
  if (vi.length && !en.length) return 'vi-VN';
  if (en.length && !vi.length) return 'en-US';
  if (vi.length >= en.length + 2) return 'vi-VN';
  if (en.length >= vi.length + 2) return 'en-US';
}
function callerLanguage(text, lang, current) {
  if (/^[\s\d+().:h-]+$/iu.test(text)) return current;
  const clear = transcriptLanguage(text);
  if (clear) return clear;
  if (typeof lang === 'string') {
    const primary = lang.toLowerCase().split('-')[0];
    if (primary === 'en') return 'en-US';
    if (primary === 'vi') return 'vi-VN';
  }
  return current;
}

function cleanSpokenChunk(part) {
  return part.replace(/[*_`#]+/g, '');
}

function clipOnBoundary(text, remaining) {
  if (text.length <= remaining) return text;
  const cut = text.slice(0, remaining);
  const lastSpace = cut.lastIndexOf(' ');
  return lastSpace > remaining * 0.6 ? cut.slice(0, lastSpace) : cut;
}

function buildContext(history, userText) {
  let recent = history.slice(-8);
  while (recent.length && recent[0].role !== 'user') recent = recent.slice(1);
  if (recent.at(-1)?.role === 'user') recent = recent.slice(0, -1);
  return [...recent, { role: 'user', text: userText }];
}

export function createSession({ send, respond, maxTurns = 18, turnMs = 9000, idleMs = 12000, slowAcknowledgmentMs = 1300, onError, onTiming, clock = () => performance.now() }) {
  let ready = false, closed = false, ending = false, turns = 0, active = null;
  let language = 'vi-VN', slowTimer, timing, clientEndAt, activeNarrativeStarted = false;
  const reportTiming = (event, value) => { try { onTiming?.(event, value); } catch { /* metrics never disrupt the call */ } };
  let history = [], activeContext;
  let timer, phase, callerSpeaking = false, farewellSpeaking = false;
  const logError = onError ?? ((code, detail) => {
    console.error(`[ly-ly-twilio] ${code}${detail ? ': ' + detail : ''}`);
  });
  const emit = (token, last) => send({ type: 'text', token, last, interruptible: true });
  function interrupt(heard) {
    clearTimeout(slowTimer); slowTimer = undefined; timing = undefined;
    if (active) {
      active.abort();
      active = null;
      if (activeNarrativeStarted && activeContext && typeof heard === 'string' && heard.trim()) {
        history = [...activeContext, { role: 'model', text: heard.trim().slice(0, 900) }];
      }
      activeContext = undefined; activeNarrativeStarted = false;
    } else if (history.at(-1)?.role === 'model') {
      if (typeof heard === 'string' && heard.trim()) history.at(-1).text = heard.trim().slice(0, 900);
      else history = history.slice(0, -2);
    }
  }
  function clearWait() {
    clearTimeout(timer); phase = undefined;
  }
  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (closed || ending || !phase || (callerSpeaking && phase !== 'goodbye')) return;
      if (phase === 'goodbye') return finish();
      if (phase === 'reminder') return goodbye();
      waitForSpeech('reminder');
      emit(MESSAGES[language].reminder, true);
    }, ms);
    timer.unref?.();
  }
  function waitForSpeech(stage) {
    phase = stage;
    schedule(stage === 'goodbye' ? 12000 : idleMs + 20000);
  }
  function goodbye(message) {
    if (closed || ending || phase === 'goodbye') return;
    interrupt();
    farewellSpeaking = false;
    waitForSpeech('goodbye');
    send({ type: 'text', token: message ?? MESSAGES[language].farewell, last: true, interruptible: false });
  }
  function finish() {
    clearWait();
    if (ending || closed) return;
    interrupt();
    ending = true;
    send({ type: 'end' });
  }
  async function onMessage(message) {
    if (!message || closed || ending) return;
    if (message.type === 'setup') {
      if (!ready && typeof message.callSid === 'string' && message.callSid.startsWith('CA')) {
        ready = true;
        // Queue the second half after the Vietnamese welcomeGreeting, in its own voice.
        waitForSpeech('question');
        send({ type: 'text', token: ENGLISH_GREETING, lang: 'en-US', last: true, interruptible: true });
      }
      return;
    }
    if (message.type === 'error') {
      const desc = Number.isInteger(message.code) ? String(message.code) : 'twilio_error';
      logError('twilio_relay_error', desc);
      return;
    }
    if (!ready) return;
    if (message.type === 'info') {
      const speaking = message.value === true || message.value === 'true';
      const stopped = message.value === false || message.value === 'false';
      if (!speaking && !stopped) return;
      if (message.name === 'clientSpeaking' && phase !== 'goodbye') {
        callerSpeaking = speaking;
        if (speaking) clientEndAt = undefined;
        else clientEndAt = clock();
        if (speaking) clearTimeout(timer);
        else if (phase) schedule(idleMs);
      }
      if (message.name === 'agentSpeaking' && speaking && timing?.firstTextAt != null && !timing.firstPlayback) {
        timing.firstPlayback = true;
        const now = clock();
        reportTiming('first_playback', { turn: timing.turn, promptToPlaybackMs: Math.round(now - timing.started),
          ...(timing.clientEnd != null ? { endOfSpeechToPlaybackMs: Math.round(now - timing.clientEnd) } : {}) });
      }
      if (message.name === 'agentSpeaking' && phase) {
        if (speaking) {
          if (phase === 'goodbye') farewellSpeaking = true;
          waitForSpeech(phase);
        } else if (phase === 'goodbye') {
          if (farewellSpeaking) finish();
        }
        else if (!callerSpeaking) schedule(idleMs);
      }
      return;
    }
    if (phase === 'goodbye') return;
    if (message.type === 'interrupt') {
      if (phase && !callerSpeaking) schedule(idleMs);
      return interrupt(message.utteranceUntilInterrupt);
    }
    if (message.type !== 'prompt' || message.last === false || typeof message.voicePrompt !== 'string') return;
    const text = message.voicePrompt.trim().slice(0, 1000);
    if (!text) return;
    callerSpeaking = false;
    clearWait();
    if (active) interrupt();
    let next = callerLanguage(text, message.lang, language);
    const selectLanguage = detected => {
      const clear = transcriptLanguage(text);
      if (clear) next = clear;
      else if (detected === 'vi') next = 'vi-VN';
      else if (detected === 'en') next = 'en-US';
      return next;
    };
    const useVoice = () => {
      if (next === language) return;
      language = next;
      send({ type: 'language', ttsLanguage: language });
    };
    if (STOP.test(text)) { useVoice(); return goodbye(); }
    if (turns >= maxTurns) { useVoice(); return goodbye(MESSAGES[language].goodbye); }
    turns++;
    const started = clock(), end = clientEndAt;
    clientEndAt = undefined;
    const record = { turn: turns, started, ...(end != null && started >= end && started - end <= 10000 ? {clientEnd: end} : {}) };
    timing = record;
    const owner = new AbortController();
    const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(turnMs)]);
    active = owner;
    const context = buildContext(history, text);
    activeContext = context; activeNarrativeStarted = false;
    let pending = '', sent = '', acknowledged = false;
    const current = () => active === owner && !closed;
    function firstText() {
      if (record.firstTextAt != null) return;
      record.firstTextAt = clock();
      reportTiming('first_text', { turn: record.turn, promptToFirstTextMs: Math.round(record.firstTextAt - record.started), acknowledgment: acknowledged });
    }
    const holdTimer = slowAcknowledgmentMs > 0 ? setTimeout(() => {
      if (!current() || signal.aborted || pending || sent) return;
      acknowledged = true; useVoice(); firstText();
      // The acknowledgment is not a scene, action or clue; it never changes the world.
      emit(MESSAGES[language].wait, false);
    }, slowAcknowledgmentMs) : undefined;
    holdTimer?.unref?.();
    slowTimer = holdTimer;
    const stopHold = () => {
      clearTimeout(holdTimer);
      if (slowTimer === holdTimer) slowTimer = undefined;
    };
    try {
      for await (const rawPart of respond(context, signal, next, selectLanguage)) {
        if (!current()) return;
        signal.throwIfAborted();
        if (rawPart?.goodbye) { stopHold(); useVoice(); return goodbye(); }
        if (typeof rawPart !== 'string' || !rawPart) continue;
        let part = cleanSpokenChunk(rawPart);
        if (acknowledged && !sent && !pending && next === 'vi-VN') {
          part = part.replace(/^Dạ,\s*/iu, '');
          if (part) part = part[0].toUpperCase() + part.slice(1);
        }
        if (!part) continue;
        if (!pending && !part.trim()) continue;
        stopHold(); useVoice();
        if (pending) {
          activeNarrativeStarted = true; firstText(); emit(pending, false);
          sent += pending;
        }
        const remaining = Math.max(0, 900 - sent.length);
        pending = clipOnBoundary(part, remaining);
        if (sent.length + pending.length >= 900 || remaining === 0) break;
      }
      if (!current()) return;
      if (!(sent + pending).trim()) throw new Error('empty');
      stopHold(); useVoice();
      waitForSpeech('question');
      activeNarrativeStarted = true; firstText();
      reportTiming('reply_ready', { turn: record.turn, promptToReplyMs: Math.round(clock() - record.started), acknowledgment: acknowledged });
      emit(pending || ' ', true);
      history = [...context, { role: 'model', text: (sent + pending).trim() }];
    } catch (err) {
      if (!current()) return;
      const reason = signal.aborted ? 'timeout_or_cancel' : 'request_failed';
      stopHold(); useVoice();
      logError('turn_fallback', reason);
      waitForSpeech('question');
      firstText(); reportTiming('reply_fallback', {turn:record.turn,promptToReplyMs:Math.round(clock()-record.started)});
      emit(sent ? MESSAGES[language].pause : MESSAGES[language].fallback, true);
    } finally {
      stopHold();
      if (current()) { active = null; activeContext = undefined; activeNarrativeStarted = false; }
    }
  }
  return {
    onMessage, finish,
    expire() {
      if (closed || ending || phase === 'goodbye') return;
      goodbye(MESSAGES[language].goodbye);
    },
    close() {
      clearWait();
      interrupt();
      closed = true;
      history = [];
    },
  };
}
