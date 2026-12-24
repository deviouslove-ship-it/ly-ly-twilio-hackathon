import { resolveCallerLanguage } from './language.js';
import { isDelivery, plainSpokenText, renderDelivery, trialCommand, DEFAULT_EMOTIVE_VOICE } from './voice.js';
const ENGLISH_GREETING = 'Hi, welcome to Ly Ly’s world of adventure! I’m Ly Ly, your storytelling companion. Pick any theme, or let me invent a new adventure. Speak English or Vietnamese.';
const MESSAGES = {
  'vi-VN': {
    fallback: 'Em nghe chưa rõ lắm. Quý khách thử nói lại giúp em nhé.',
    wait: 'Dạ, em nghe rồi ạ. ',
    pause: ' Em xin dừng đoạn này ở đây nhé.',
    goodbye: 'Hết giờ kể chuyện rồi ạ, em hẹn gặp lại quý khách!',
    farewell: 'Cảm ơn quý khách đã cùng em phiêu lưu. Em chúc quý khách một ngày thật vui, hẹn gặp lại nhé!',
    reminder: 'Quý khách còn nghe em không? Mình phiêu lưu tiếp hay nghỉ một chút nhé?',
  },
  'en-US': {
    fallback: 'My whiskers missed that. Could you say it again?',
    wait: 'I hear you. ',
    pause: ' Let’s pause the story here.',
    goodbye: 'Story time is up. See you next time!',
    farewell: 'Thanks for adventuring with me. Have a lovely day, and see you next time!',
    reminder: 'Are you still there? Shall we keep adventuring or say goodbye?',
  },
};
const MAX_SPOKEN_CHARS = 1300; // 730-char passage plus title, choices and closing.
const STOP = /^(?:(?:thôi|chào|ơi|ly ly(?: ơi)?)[,\s]+)*(?:tạm biệt|kết thúc(?: cuộc gọi)?|cúp máy|goodbye|bye|see you later|good night|chúc ngủ ngon|chúc ly ly ngủ ngon)(?:[,\s]+(?:em|ly ly|nhé|nha|ạ|đi|bye)){0,3}[.!?\s]*$/iu;

function cleanSpokenChunk(part) {
  return plainSpokenText(part.replace(/[*_`#]+/g, ''));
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

export function createSession({ send, respond, maxTurns = 18, turnMs = 15000, idleMs = 12000, slowAcknowledgmentMs = 0, expressive = false, voiceTrial, trialTimeoutMs = 3000, onError, onTiming, clock = () => performance.now() }) {
  let ready = false, closed = false, ending = false, turns = 0, active = null;
  let language = 'vi-VN', slowTimer, timing, clientEndAt, activeNarrativeStarted = false;
  let partialCount = 0, longestPartial = 0;
  let delivery = 'natural';
  let trial = 'off', trialTimer, trialStartAt;
  const trialAllowed = Boolean(voiceTrial?.vi && voiceTrial?.en);
  const voiceAvailable = { 'vi-VN':expressive, 'en-US':expressive };
  const reportTiming = (event, value) => { try { onTiming?.(event, value); } catch { /* metrics never disrupt the call */ } };
  let history = [], activeContext;
  let timer, phase, callerSpeaking = false, farewellSpeaking = false;
  const logError = onError ?? ((code, detail) => {
    console.error(`[ly-ly-twilio] ${code}${detail ? ': ' + detail : ''}`);
  });
  const emit = (token, last) => send({ type: 'text', token:plainSpokenText(token), last, interruptible: true });
  const emitNarration = (token, last) => send({ type:'text', token:renderDelivery(token,delivery,voiceAvailable[language]), last, interruptible:true });
  function voiceTrialPayload(on) {
    return {type:'config',language:[
      {code:'vi-VN',ttsProvider:on?'ElevenLabs':'Google',voice:on?DEFAULT_EMOTIVE_VOICE:voiceTrial.vi},
      {code:'en-US',ttsProvider:on?'ElevenLabs':'Google',voice:on?DEFAULT_EMOTIVE_VOICE:voiceTrial.en},
    ]};
  }
  function trialReply(vi,en) {
    if (closed || ending || phase === 'goodbye') return;
    waitForSpeech('question');
    emit(language==='en-US'?en:vi,true);
  }
  function disableTrial(failed=false) {
    if (!trialAllowed || !['on','starting'].includes(trial)) return;
    clearTimeout(trialTimer);trial='restoring';delivery='natural';
    voiceAvailable['vi-VN']=voiceAvailable['en-US']=false;
    send(voiceTrialPayload(false));
    // The update is atomic and synthesis updates apply to subsequent text.
    // When the previous config was rejected there might be no update event.
    trialTimer=setTimeout(()=>{
      if(trial!=='restoring'||closed||ending)return;
      trial='off';
      trialReply('Dạ, em chưa xác nhận được giọng thử. Mình tiếp tục bình thường hoặc gọi lại nhé.','I could not confirm the trial voice. We can continue or reconnect.');
    },trialTimeoutMs);trialTimer.unref?.();
    if(failed) reportTiming('voice_trial_unconfirmed',{elapsedMs:Math.round(clock()-(trialStartAt??clock()))});
  }
  function enableTrial() {
    if (!trialAllowed || trial!=='off') return;
    trial='starting';trialStartAt=clock();
    send(voiceTrialPayload(true));
    trialTimer=setTimeout(()=>disableTrial(true),trialTimeoutMs);trialTimer.unref?.();
  }
  function updateVoice(message) {
    const updates = message.value?.language;
    for (const entry of Array.isArray(updates) ? updates : updates ? [updates] : []) {
      if (!entry || !Object.hasOwn(voiceAvailable,entry.code) || typeof entry.ttsProvider !== 'string') continue;
      // After provider failover, do not pronounce ElevenLabs tags in Google speech.
      if (entry.ttsProvider.toLowerCase() !== 'elevenlabs') voiceAvailable[entry.code] = false;
      else if (typeof entry.voice === 'string') voiceAvailable[entry.code] = (expressive || trial==='on') && /-v4(?:_turbo)?(?:-|$)/.test(entry.voice);
      // Only the active language may be reported. The preceding two-language
      // configuration update is atomic; a matching active provider+voice is
      // evidence of the requested state, never a generic event acknowledgement.
      if (trial==='starting' && entry.code===language && entry.ttsProvider.toLowerCase()==='elevenlabs' && entry.voice===DEFAULT_EMOTIVE_VOICE) {
        clearTimeout(trialTimer);trial='on';voiceAvailable['vi-VN']=voiceAvailable['en-US']=true;
        reportTiming('voice_trial_confirmed',{configurationMs:Math.round(clock()-trialStartAt)});
        trialReply('Dạ, em đã bật giọng thử mới. Quý khách muốn em kể với giọng thì thầm, vui vẻ hay buồn ạ?','The new trial voice is active. Would you like a whisper, a happy voice, or a sad voice?');
      } else if (trial==='restoring' && entry.code===language && entry.ttsProvider.toLowerCase()==='google' && entry.voice===(language==='vi-VN'?voiceTrial.vi:voiceTrial.en)) {
        clearTimeout(trialTimer);trial='off';
        trialReply('Dạ, em đã trở về giọng cũ. Mình tiếp tục câu chuyện nhé.','We are back to the original voice. Let’s continue our story.');
      }
    }
  }
  function interrupt(heard) {
    if (typeof heard === 'string') heard = plainSpokenText(heard);
    clearTimeout(slowTimer); slowTimer = undefined; timing = undefined;
    if (active) {
      active.abort();
      active = null;
      if (activeNarrativeStarted && activeContext && typeof heard === 'string' && heard.trim()) {
        history = [...activeContext, { role: 'model', text: heard.trim().slice(0, MAX_SPOKEN_CHARS) }];
      }
      activeContext = undefined; activeNarrativeStarted = false;
    } else if (history.at(-1)?.role === 'model') {
      if (typeof heard === 'string' && heard.trim()) history.at(-1).text = heard.trim().slice(0, MAX_SPOKEN_CHARS);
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
    clearTimeout(trialTimer);
    if (closed || ending || phase === 'goodbye') return;
    interrupt();
    farewellSpeaking = false;
    waitForSpeech('goodbye');
    send({ type: 'text', token: message ?? MESSAGES[language].farewell, last: true, interruptible: false });
  }
  function finish() {
    clearTimeout(trialTimer);clearWait();
    if (ending || closed) return;
    interrupt();
    ending = true;
    send({ type: 'end' });
  }
  async function onMessage(message) {
    if (!message || closed || ending) return;
    if (message.type === 'info' && message.name === 'configUpdated') { updateVoice(message); return; }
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
      const code=Number.isInteger(message.code)?message.code:Number(/\b(6410[167]|6411[12])\b/.exec(String(message.description??''))?.[1]);
      if (trial==='starting' || (trial==='on' && [64106,64111,64112].includes(code))) disableTrial(true);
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
    if (message.type !== 'prompt' || typeof message.voicePrompt !== 'string') return;
    const text = message.voicePrompt.trim().slice(0, 1000);
    if (message.last === false || message.turnState === 'start' || message.turnState === 'interim') {
      if (text) { partialCount = Math.min(100,partialCount + 1); longestPartial = Math.max(longestPartial,text.length); }
      return; // NEVER send partial/eager text to model, booking writes, or story state.
    }
    const stats = { turn: turns + 1, partialCount, longestPartial, finalChars:text.length,
      finalWords:text ? text.split(/\s+/).length : 0 };
    partialCount = longestPartial = 0;
    reportTiming('stt_final', stats);
    // Empty finals can be echo/noise. Never replay or confirm from a partial.
    if (!text) return;
    callerSpeaking = false;
    clearWait();
    if (active) interrupt();
    const previousLanguage = language, firstTurn = turns === 0;
    let next = resolveCallerLanguage(text, previousLanguage, message.lang, undefined, false, firstTurn);
    const selectLanguage = (detected, nameOnly = false) => {
      next = resolveCallerLanguage(text, previousLanguage, message.lang, detected, nameOnly, firstTurn);
      return next;
    };
    const useVoice = () => {
      if (next === language) return;
      language = next;
      send({ type: 'language', ttsLanguage: language });
    };
    if (STOP.test(text)) { useVoice(); return goodbye(); }
    const command=trialCommand(text);
    if(command && !trialAllowed) { useVoice(); trialReply('Dạ, em giữ giọng Ly Ly cũ. Quý khách có thể yêu cầu em kể nhẹ nhàng, vui vẻ, buồn hoặc hồi hộp theo mạch câu chuyện.','I’m keeping my original voice. You can still ask me to tell the story more gently, joyfully, sadly, or suspensefully.'); return; }
    if(command) {
      useVoice();
      if(command==='start' && trial==='off') enableTrial();
      else if(command==='start' && trial==='on') trialReply('Dạ, giọng thử đang bật ạ.','The trial voice is already active.');
      else if(command==='stop' && ['on','starting'].includes(trial)) disableTrial();
      else if(command==='stop' && trial==='off') trialReply('Dạ, em đang dùng giọng mặc định rồi ạ.','The original voice is already active.');
      return;
    }
    if(trial==='starting'||trial==='restoring') return;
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
    let pending = '', sent = '', acknowledged = false, paused = false;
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
      for await (const rawPart of respond(context, signal, next, selectLanguage, { expressive: voiceAvailable[next] === true })) {
        if (!current()) return;
        signal.throwIfAborted();
        if (rawPart?.goodbye) { stopHold(); useVoice(); return goodbye(); }
        if (rawPart?.pause) { paused = true; continue; }
        if (rawPart && typeof rawPart === 'object' && isDelivery(rawPart.delivery)) { delivery = rawPart.delivery; continue; }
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
          activeNarrativeStarted = true; firstText(); emitNarration(pending, false);
          sent += pending;
        }
        const remaining = Math.max(0, MAX_SPOKEN_CHARS - sent.length);
        pending = clipOnBoundary(part, remaining);
        if (sent.length + pending.length >= MAX_SPOKEN_CHARS || remaining === 0) break;
      }
      if (!current()) return;
      if (!(sent + pending).trim()) throw new Error('empty');
      stopHold(); useVoice();
      if (!paused) waitForSpeech('question');
      else clearWait();
      activeNarrativeStarted = true; firstText();
      reportTiming('reply_ready', { turn: record.turn, promptToReplyMs: Math.round(clock() - record.started), acknowledgment: acknowledged });
      emitNarration(pending || ' ', true);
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
      clearTimeout(trialTimer);clearWait();
      interrupt();
      closed = true;
      history = [];
    },
  };
}
