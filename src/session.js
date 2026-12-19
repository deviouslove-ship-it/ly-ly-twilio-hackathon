const ENGLISH_GREETING = 'Hi, I’m Ly Ly! Open the magic door or follow the smell of freshly baked bread? Choose in English or Vietnamese.';
const MESSAGES = {
  'vi-VN': {
    fallback: 'Em chưa nghĩ ra đoạn tiếp theo. Mình thử nói lại một lần nhé.',
    pause: ' Em xin dừng đoạn này ở đây nhé.',
    goodbye: 'Hết giờ kể chuyện rồi, hẹn gặp lại bạn lần sau nhé!',
  },
  'en-US': {
    fallback: 'My whiskers missed that. Could you say it again?',
    pause: ' Let’s pause the story here.',
    goodbye: 'Story time is up. See you next time!',
  },
};
const STOP = /^(?:(?:thôi|chào|ơi|ly ly(?: ơi)?)[,\s]+)*(?:tạm biệt|kết thúc(?: cuộc gọi)?|cúp máy|goodbye)(?:[,\s]+(?:em|ly ly|nhé|nha|ạ|đi|bye)){0,3}[.!?\s]*$/iu;

function callerLanguage(text, lang, current) {
  // Multilingual STT normally reports a primary tag. Accept regional tags too.
  if (typeof lang === 'string') {
    const primary = lang.toLowerCase().split('-')[0];
    if (primary === 'en') return 'en-US';
    if (primary === 'vi') return 'vi-VN';
  }
  // Fall back to the transcript only when the tag is missing or unsupported.
  const words = text.toLowerCase().normalize('NFC').match(/\p{L}+/gu) ?? [];
  const vi = words.filter(word => /[đ\p{M}]/u.test(word.normalize('NFD')) ||
    /^(canh|cua|banh|minh|khoan|tiep|chuyen|dau|thu|xin|chao|di|hay|em|toi|ke|chon|mo|tim|con|cho|nhe)$/.test(word));
  const en = words.filter(word =>
    /^(the|door|bread|first|second|please|english|let|i|we|you|yes|no|wait|what|hello|hi|go|open|tell|story|keep|going)$/.test(word));
  if (vi.length || en.length) return vi.length >= en.length ? 'vi-VN' : 'en-US';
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

export function createSession({ send, respond, maxTurns = 18, turnMs = 9000, onError }) {
  let ready = false, closed = false, ending = false, turns = 0, active = null;
  let language = 'vi-VN';
  let history = [];
  const logError = onError ?? ((code, detail) => {
    console.error(`[ly-ly-twilio] ${code}${detail ? ': ' + detail : ''}`);
  });
  const emit = (token, last) => send({ type: 'text', token, last, interruptible: true });
  function interrupt(heard) {
    if (active) {
      active.abort();
      active = null;
    } else if (history.at(-1)?.role === 'model') {
      if (typeof heard === 'string' && heard.trim()) history.at(-1).text = heard.trim().slice(0, 900);
      else history = history.slice(0, -2);
    }
  }
  function finish() {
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
        send({ type: 'text', token: ENGLISH_GREETING, lang: 'en-US', last: true, interruptible: true });
      }
      return;
    }
    if (message.type === 'error') {
      const desc = typeof message.description === 'string' ? message.description.slice(0, 160) : 'twilio_error';
      logError('twilio_relay_error', desc);
      return;
    }
    if (!ready) return;
    if (message.type === 'interrupt') return interrupt(message.utteranceUntilInterrupt);
    if (message.type !== 'prompt' || message.last === false || typeof message.voicePrompt !== 'string') return;
    const text = message.voicePrompt.trim().slice(0, 1000);
    if (!text) return;
    if (STOP.test(text) || turns >= maxTurns) return finish();
    if (active) interrupt();
    const next = callerLanguage(text, message.lang, language);
    if (next !== language) {
      language = next;
      // Leave Deepgram in multi mode for the next utterance, including interruptions.
      send({ type: 'language', ttsLanguage: language });
    }
    turns++;
    const owner = new AbortController();
    const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(turnMs)]);
    active = owner;
    const context = buildContext(history, text);
    let pending = '', sent = '';
    const current = () => active === owner && !closed;
    try {
      for await (const rawPart of respond(context, signal, language)) {
        if (!current()) return;
        signal.throwIfAborted();
        if (typeof rawPart !== 'string' || !rawPart) continue;
        const part = cleanSpokenChunk(rawPart);
        if (!part) continue;
        if (!pending && !part.trim()) continue;
        if (pending) {
          emit(pending, false);
          sent += pending;
        }
        const remaining = Math.max(0, 900 - sent.length);
        pending = clipOnBoundary(part, remaining);
        if (sent.length + pending.length >= 900 || remaining === 0) break;
      }
      if (!current()) return;
      if (!(sent + pending).trim()) throw new Error('empty');
      emit(pending || ' ', true);
      history = [...context, { role: 'model', text: (sent + pending).trim() }];
    } catch (err) {
      if (!current()) return;
      const reason = err instanceof Error ? err.message.slice(0, 120) : 'unknown';
      logError('turn_fallback', reason);
      emit(sent ? MESSAGES[language].pause : MESSAGES[language].fallback, true);
    } finally {
      if (current()) active = null;
    }
  }
  return {
    onMessage, finish,
    expire() {
      if (closed || ending) return;
      interrupt();
      ending = true;
      send({ type: 'text', token: MESSAGES[language].goodbye, last: true, interruptible: false });
      send({ type: 'end' });
    },
    close() {
      interrupt();
      closed = true;
      history = [];
    },
  };
}
