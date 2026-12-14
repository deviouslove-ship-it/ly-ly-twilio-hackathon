const FALLBACK = 'Em chưa nghĩ ra đoạn tiếp theo. Anh chị thử nói lại một lần nhé.';
const STOP = /^(?:tạm biệt|kết thúc(?: cuộc gọi)?|cúp máy|goodbye)[.!?\s]*$/iu;

export function createSession({ send, respond, maxTurns = 18, turnMs = 9000 }) {
  let ready = false, closed = false, ending = false, turns = 0, active = null;
  let history = [];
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
    if (!ready) return;
    if (message.type === 'interrupt') return interrupt(message.utteranceUntilInterrupt);
    if (message.type !== 'prompt' || message.last !== true || typeof message.voicePrompt !== 'string') return;
    const text = message.voicePrompt.trim().slice(0, 1000);
    if (!text) return;
    if (STOP.test(text) || turns >= maxTurns) return finish();
    if (active) interrupt();
    turns++;
    const owner = new AbortController();
    const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(turnMs)]);
    active = owner;
    const context = [...history.slice(-8), { role: 'user', text }];
    let pending = '', sent = '';
    const current = () => active === owner && !closed;
    try {
      for await (const part of respond(context, signal)) {
        if (!current()) return;
        signal.throwIfAborted();
        if (typeof part !== 'string' || !part) continue;
        if (!pending && !part.trim()) continue;
        if (pending) {
          emit(pending, false);
          sent += pending;
        }
        pending = part.slice(0, Math.max(0, 900 - sent.length));
        if (sent.length + pending.length >= 900) break;
      }
      if (!current()) return;
      if (!(sent + pending).trim()) throw new Error('empty');
      emit(pending || ' ', true);
      history = [...context, { role: 'model', text: (sent + pending).trim() }];
    } catch {
      if (!current()) return;
      emit(sent ? ' Em xin dừng đoạn này ở đây nhé.' : FALLBACK, true);
    } finally {
      if (current()) active = null;
    }
  }
  return {
    onMessage, finish,
    expire() {
      if (closed || ending) return;
      finish();
    },
    close() {
      interrupt();
      closed = true;
      history = [];
    },
  };
}
