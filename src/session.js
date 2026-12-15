const FALLBACK = 'Em chưa nghĩ ra đoạn tiếp theo. Anh chị thử nói lại một lần nhé.';
const EXPIRE_GOODBYE = 'Hết giờ kể chuyện rồi, hẹn gặp lại bạn lần sau nhé!';
const STOP = /^(?:(?:thôi|chào|ơi|ly ly(?: ơi)?)[,\s]+)*(?:tạm biệt|kết thúc(?: cuộc gọi)?|cúp máy|goodbye)(?:[,\s]+(?:em|ly ly|nhé|nha|ạ|đi|bye)){0,3}[.!?\s]*$/iu;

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
      if (typeof message.callSid === 'string' && message.callSid.startsWith('CA')) ready = true;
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
    turns++;
    const owner = new AbortController();
    const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(turnMs)]);
    active = owner;
    const context = buildContext(history, text);
    let pending = '', sent = '';
    const current = () => active === owner && !closed;
    try {
      for await (const rawPart of respond(context, signal)) {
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
      emit(sent ? ' Em xin dừng đoạn này ở đây nhé.' : FALLBACK, true);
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
      send({ type: 'text', token: EXPIRE_GOODBYE, last: true, interruptible: false });
      send({ type: 'end' });
    },
    close() {
      interrupt();
      closed = true;
      history = [];
    },
  };
}
