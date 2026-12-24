import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import twilio from 'twilio';
import { WebSocket } from 'ws';
import { createLyLyServer } from '../src/server.js';
import { createVercelServer, VERCEL_WEBHOOK, VERCEL_RELAY, vercelHealth, vercelSettings } from '../src/vercel.js';
import { createSession } from '../src/session.js';
import { createGemini, decodeGeminiSse } from '../src/gemini.js';

const origin = 'https://lyly.example.com';
const authToken = 'test-only-auth-token';
const setup = { type: 'setup', callSid: 'CA123' };
const prompt = (voicePrompt) => ({ type: 'prompt', last: true, voicePrompt });
const encode = new TextEncoder();
const tick = () => new Promise(resolve => setImmediate(resolve));

async function startCall(session, output) {
  await session.onMessage(setup);
  const greeting = output.shift();
  assert.equal(greeting.type, 'text');
  assert.equal(greeting.lang, 'en-US');
  assert.equal(greeting.token, 'Hi, welcome to Ly Ly’s world of adventure! I’m Ly Ly, your storytelling companion. Pick any theme, or let me invent a new adventure. Speak English or Vietnamese.');
  assert.equal(greeting.interruptible, true);
  assert.equal(greeting.last, true);
}

test('starts in English on the first prompt, switches only TTS and keeps the heard story', async () => {
  const output = [], turns = [];
  const s = createSession({ send: m => output.push(m), async *respond(history, signal, language) {
    turns.push({ history: structuredClone(history), language });
    yield ['A fox holds a key. Is it gold or silver?', 'The key is silver. A dragon flies in.', 'Cáo mở cửa bằng chìa khóa bạc.'][turns.length - 1];
  } });
  await startCall(s, output);
  await s.onMessage(setup);
  await s.onMessage({ ...prompt('the'), lang: 'en', last: false });
  assert.deepEqual(output, []);
  await s.onMessage({ ...prompt('The door!'), lang: 'en' });
  await s.onMessage({ ...prompt('The second one.'), lang: 'en' });
  await s.onMessage({ type: 'interrupt', utteranceUntilInterrupt: 'The key is silver.' });
  await s.onMessage({ ...prompt('Mở cánh cửa đi'), lang: 'vi' });
  assert.deepEqual(output.map(m => m.type), ['language', 'text', 'text', 'language', 'text']);
  assert.deepEqual(output[0], { type: 'language', ttsLanguage: 'en-US' });
  assert.deepEqual(output[3], { type: 'language', ttsLanguage: 'vi-VN' });
  assert.deepEqual(turns.map(t => t.language), ['en-US', 'en-US', 'vi-VN']);
  assert.deepEqual(turns[2].history, [
    { role: 'user', text: 'The door!' },
    { role: 'model', text: 'A fox holds a key. Is it gold or silver?' },
    { role: 'user', text: 'The second one.' },
    { role: 'model', text: 'The key is silver.' },
    { role: 'user', text: 'Mở cánh cửa đi' },
  ]);
});

test('prefers clear transcript language over inaccurate STT tags; ambiguous backchannels keep the current language', async () => {
  const output = [], languages = [];
  const s = createSession({ send: m => output.push(m), async *respond(history, signal, language) {
    languages.push(language);
    yield 'OK';
  } });
  await startCall(s, output);
  await s.onMessage({ ...prompt('Bánh'), lang: 'en' });
  await s.onMessage({ ...prompt('Ly Ly'), lang: 'und' });
  await s.onMessage({ ...prompt('The door'), lang: 'vi' });
  await s.onMessage({ ...prompt('OK'), lang: 'en-US' });
  await s.onMessage({ ...prompt('OK'), lang: 'vi-VN' });
  await s.onMessage({ ...prompt('Mở cánh cửa'), lang: 'en-US' });
  assert.deepEqual(languages, ['vi-VN', 'vi-VN', 'en-US', 'en-US', 'en-US', 'vi-VN']);
  assert.deepEqual(output.filter(m => m.type === 'language'), [
    { type: 'language', ttsLanguage: 'en-US' },
    { type: 'language', ttsLanguage: 'vi-VN' },
  ]);
});

test('recognizes short choices in either language without a prompt language tag', async () => {
  const choices = ['the first one', 'cánh cửa', 'the bread', 'bánh', 'the second one', 'cái thứ hai'];
  const output = [];
  const s = createSession({ send: m => output.push(m), async *respond() { yield 'OK'; } });
  await startCall(s, output);
  for (const choice of choices) await s.onMessage(prompt(choice));
  assert.deepEqual(output.filter(m => m.type === 'language').map(m => m.ttsLanguage),
    ['en-US', 'vi-VN', 'en-US', 'vi-VN', 'en-US', 'vi-VN']);
});

test('English fallback and expiry stay in the caller’s language', async () => {
  const output = [];
  const s = createSession({ send: m => output.push(m), onError() {}, async *respond() {} });
  await startCall(s, output);
  await s.onMessage(prompt('Keep going!'));
  s.expire();
  assert.match(output[1].token, /say it again/);
  assert.match(output[2].token, /Story time/);
  assert.equal(output[3], undefined);
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: true });
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: false });
  assert.deepEqual(output[3], { type: 'end' });
});

test('parses split SSE with UTF-8 and ignores thought parts', async () => {
  const data = encode.encode('data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"private"},{"text":"Mèo Ly Ly"}]}}]}\r\n\r\n');
  const split = data.indexOf(0xc3) + 1;
  const source = new ReadableStream({ start(c) {
    c.enqueue(data.slice(0, split));
    c.enqueue(data.slice(split));
    c.close();
  } });
  const out = [];
  for await (const token of decodeGeminiSse(source)) out.push(token);
  assert.deepEqual(out, ['Mèo Ly Ly']);
});

test('interrupt cancels a stale response before processing a choice in English', async () => {
  const output = [];
  let unblock, signal, seen;
  const gate = new Promise(resolve => { unblock = resolve; });
  const s = createSession({ send: m => output.push(m), async *respond(history, sig) {
    if (history.at(-1).text === 'mở cửa') {
      signal = sig;
      yield 'Đằng sau ';
      yield 'cánh cửa';
      await gate;
      yield ' cũ';
    } else {
      seen = history;
      yield 'Let’s look for bread.';
    }
  } });
  await startCall(s, output);
  await s.onMessage({ ...prompt('mở'), last: false });
  const old = s.onMessage({ ...prompt('mở cửa'), lang: 'vi' });
  await tick();
  assert.equal(output[0].token, 'Đằng sau ');
  await s.onMessage({ type: 'interrupt', utteranceUntilInterrupt: 'Đằng sau' });
  assert.ok(signal.aborted);
  await s.onMessage({ ...prompt('Wait, find the bread instead.'), lang: 'en' });
  unblock();
  await old;
  assert.deepEqual(seen, [
    { role: 'user', text: 'mở cửa' },
    { role: 'model', text: 'Đằng sau' },
    { role: 'user', text: 'Wait, find the bread instead.' },
  ]);
  assert.deepEqual(output, [
    { type: 'text', token: 'Đằng sau ', last: false, interruptible: true },
    { type: 'language', ttsLanguage: 'en-US' },
    { type: 'text', token: 'Let’s look for bread.', last: true, interruptible: true },
  ]);
});

test('provides a spoken fallback, bounds turns and does not share calls', async () => {
  const output = [], next = [];
  const args = { maxTurns: 1, async *respond(history) {
    assert.equal(history.length, 1);
    if (history[0].text === 'rỗng') throw new Error('hidden backend detail');
    yield 'Chào từ cuộc gọi khác';
  } };
  const a = createSession({ ...args, send: m => output.push(m) });
  const b = createSession({ ...args, send: m => next.push(m) });
  await a.onMessage(prompt('before setup'));
  await startCall(a, output);
  await a.onMessage(prompt('rỗng'));
  await a.onMessage(prompt('thử lại'));
  assert.match(output[0].token, /thử nói lại/);
  assert.match(output[1].token, /Hết giờ/);
  await a.onMessage({ type: 'info', name: 'agentSpeaking', value: true });
  await a.onMessage({ type: 'info', name: 'agentSpeaking', value: false });
  assert.deepEqual(output[2], { type: 'end' });
  await startCall(b, next);
  await b.onMessage(prompt('bắt đầu'));
  assert.equal(next[0].token, 'Chào từ cuộc gọi khác');
});

test('preserves only the heard part of a previous response on interrupt', async () => {
  const contexts = [];
  const s = createSession({ send() {}, async *respond(history) {
    contexts.push(history.map(x => ({ ...x })));
    yield 'Mình tìm bánh rồi gặp chú rồng.';
  } });
  await s.onMessage(setup);
  await s.onMessage(prompt('tìm bánh'));
  await s.onMessage({ type: 'interrupt', utteranceUntilInterrupt: 'Mình tìm bánh' });
  await s.onMessage(prompt('không gặp rồng'));
  assert.equal(contexts[1].find(m => m.role === 'model').text, 'Mình tìm bánh');
});

const fakeVercelEnv = {
  PUBLIC_BASE_URL: origin,
  TWILIO_AUTH_TOKEN: authToken,
  GEMINI_API_KEY: 'test-only-key',
  MAX_CONCURRENT_CALLS: '1',
  MAX_CALL_SECONDS: '30',
  MAX_TURNS: '2',
};

test('Vercel rejects missing credentials, bad origins and durations beyond its call cap', () => {
  assert.equal(vercelHealth(fakeVercelEnv).ok, true);
  assert.deepEqual(vercelHealth({ ...fakeVercelEnv, GEMINI_API_KEY: '' }), {
    ok: false, service: 'ly-ly-twilio', error: 'configuration_incomplete',
  });
  assert.throws(() => vercelSettings({ ...fakeVercelEnv, PUBLIC_BASE_URL: origin + '/path' }));
  assert.throws(() => vercelSettings({ ...fakeVercelEnv, MAX_CALL_SECONDS: '211' }));
  assert.equal(vercelSettings({ ...fakeVercelEnv, MAX_CALL_SECONDS: '210' }).callMs, 210_000);
});

test('Vercel route modules export the HTTP servers without listening themselves', async (t) => {
  const previous = {};
  for (const [key, value] of Object.entries(fakeVercelEnv)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const voice = (await import('../api/twilio/voice.js')).default;
  const relay = (await import('../api/twilio/relay.js')).default;
  assert.equal(voice.listenerCount('request'), 1);
  assert.equal(relay.listenerCount('upgrade'), 1);
  assert.equal(voice.listening, false);
  assert.equal(relay.listening, false);
  const health = (await import('../api/healthz.js')).default;
  function invoke(method) {
    const res = { setHeader() {}, status(code) { this.code = code; return this; },
      json(json) { this.payload = json; } };
    health({ method }, res);
    return [res.code, res.payload];
  }
  assert.deepEqual(invoke('GET'), [200, { ok: true, service: 'ly-ly-twilio' }]);
  assert.deepEqual(invoke('POST'), [405, { ok: false }]);
});

for (const vercel of [false, true]) {
test((vercel ? 'Vercel' : 'local') + ' HTTP to WebSocket: verifies both signatures and completes a spoken turn',
    { timeout: 5000 }, async (t) => {
  const mockedModel = async function* () { yield 'Ly Ly tìm thấy chiếc bánh.'; };
  const { server, sockets } = vercel ? createVercelServer(fakeVercelEnv, mockedModel)
    : createLyLyServer({ origin, authToken, maxCalls: 1, maxTurns: 2, callMs: 30_000 }, mockedModel);
  server.listen(0, '127.0.0.1');
  t.after(async () => {
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    await new Promise(resolve => server.close(resolve));
  });
  await once(server, 'listening');
  const local = 'http://127.0.0.1:' + server.address().port;
  const params = { CallSid: 'CA123', From: '+15555550101' };
  const webhook = vercel ? VERCEL_WEBHOOK : '/twilio/voice';
  const relay = vercel ? VERCEL_RELAY : '/twilio/relay';
  const body = new URLSearchParams(params);
  const signed = twilio.getExpectedTwilioSignature(authToken, origin + webhook, params);
  assert.equal((await fetch(local + webhook, { method: 'POST', body, headers: {
    'x-twilio-signature': signed,
  } })).status, 200);
  const response = await fetch(local + webhook, { method: 'POST', body, headers: {
    'x-twilio-signature': signed,
  } });
  const twiml = await response.text();
  const relayTag = twiml.match(/<ConversationRelay\s[^>]+>/)[0];
  assert.match(relayTag, /transcriptionProvider="Deepgram"/);
  assert.match(relayTag, /transcriptionLanguage="multi"/);
  assert.match(relayTag, /speechModel="nova-3-general"/);
  assert.match(relayTag, /ttsLanguage="vi-VN"/);
  assert.match(relayTag, /ttsProvider="Google"/);
  assert.match(relayTag, /voice="vi-VN-Chirp3-HD-Leda"/);
  assert.match(relayTag, /hints="[^"]*kể chuyện[^"]*lựa chọn[^"]*tell a story/);
  assert.doesNotMatch(relayTag, /\slanguage=/);
  assert.ok(twiml.includes('welcomeGreeting="Xin chào quý thính giả! Chào mừng đến với thế giới phiêu lưu của Mèo Ly Ly. Em là Ly Ly, người bạn đồng hành cùng quý khách trong những câu chuyện kỳ thú. Hôm nay, mình sẽ bước vào thế giới nào đây ạ?"'));
  assert.match(twiml, /welcomeGreetingInterruptible="speech"/);
  assert.match(twiml, /interruptible="speech"/);
  const languages = twiml.match(/<Language\s[^>]+>/g);
  assert.equal(languages.length, 2);
  for (const [code, voice] of [
    ['vi-VN', 'vi-VN-Chirp3-HD-Leda'], ['en-US', 'en-US-Chirp3-HD-Leda'],
  ]) {
    const tag = languages.find(tag => tag.includes('code="' + code + '"'));
    assert.doesNotMatch(tag, /transcriptionProvider=|speechModel=|transcriptionLanguage=/);
    assert.ok(tag.includes('voice="' + voice + '"'));
    assert.match(tag, /ttsProvider="Google"/);
  }
  assert.match(twiml, /echoPromptFiltering="true"/);
  assert.match(twiml, /partialPrompts="true"/);
  assert.match(twiml, /applicationReconnect="true"/);
  assert.match(twiml, /speechTimeout="1500"/);
  assert.match(twiml, /turnDetection="true"/);
  assert.match(twiml, /turnMinSilence="500"/);
  assert.match(twiml, /eotThreshold="0.85"/);
  assert.match(twiml, /includeInPrompt="turn-state"/);
  assert.match(twiml, /partialPromptOnHangup="false"/);
  assert.match(twiml, /reportInputDuringAgentSpeech="none"/);
  assert.ok(twiml.includes('wss://lyly.example.com' + relay));
  const wrongPath = twilio.getExpectedTwilioSignature(authToken, origin + '/wrong', params);
  assert.equal((await fetch(local + webhook, { method: 'POST', body, headers: {
    'x-twilio-signature': wrongPath,
  } })).status, 403);
  assert.equal((await fetch(local + webhook, { method: 'POST', body })).status, 403);
  const socketUrl = local.replace(/^http:/, 'ws:') + relay;
  async function rejected(headers, status) {
    const ws = new WebSocket(socketUrl, { headers });
    const code = await new Promise(resolve => ws.once('unexpected-response', (request, res) => {
      res.resume();
      request.destroy();
      resolve(res.statusCode);
    }));
    ws.on('error', () => {});
    assert.equal(code, status);
  }
  await rejected({}, 403);
  const sig = twilio.getExpectedTwilioSignature(authToken, 'wss://lyly.example.com' + relay, {});
  const headers = { 'x-twilio-signature': sig };
  const ws = new WebSocket(socketUrl, { headers });
  await once(ws, 'open');
  await rejected(headers, 503);
  const welcome = once(ws, 'message');
  ws.send(JSON.stringify(setup));
  const english = JSON.parse((await welcome)[0]);
  assert.equal(english.lang, 'en-US');
  assert.match(english.token, /any theme.*new adventure/);
  assert.equal(english.interruptible, true);
  const result = once(ws, 'message');
  ws.send(JSON.stringify({ ...prompt('tìm bánh'), lang: 'vi' }));
  assert.deepEqual(JSON.parse((await result)[0]), {
    type: 'text', token: 'Ly Ly tìm thấy chiếc bánh.', last: true, interruptible: true,
  });
  ws.close();
  await once(ws, 'close');
});
}

test('uses the streaming Gemini endpoint and keeps API key out of the URL', async () => {
  const abort = new AbortController();
  let request;
  const generate = createGemini({
    apiKey: 'fake-api-key', model: 'gemini-3.5-flash-lite',
    fetchImpl: async (url, options) => {
      request = { url, options };
      return new Response('data: {"candidates":[{"content":{"parts":[{"text":"Chào anh chị."}]}}]}\n\n');
    },
  });
  const spoken = await Array.fromAsync(generate([{ role: 'user', text: 'chào' }], abort.signal, 'vi-VN'));
  assert.deepEqual(spoken, ['Chào anh chị.']);
  assert.match(request.url, /streamGenerateContent\?alt=sse$/);
  assert.ok(!request.url.includes('fake-api-key'));
  assert.equal(request.options.headers['x-goog-api-key'], 'fake-api-key');
  assert.equal(request.options.signal, abort.signal);
  const payload = JSON.parse(request.options.body);
  assert.equal(payload.contents[0].parts[0].text, 'chào');
  assert.match(payload.systemInstruction.parts[0].text, /UNIQUE interactive fictional adventure/);
  assert.match(payload.systemInstruction.parts[0].text, /caller may choose any fiction genre/);
  assert.match(payload.systemInstruction.parts[0].text, /cheerful, caring live storyteller/);
  assert.match(payload.systemInstruction.parts[0].text, /avoid stacking courtesy words/);
  assert.match(payload.systemInstruction.parts[0].text, /Do not add facts or change the world/);
  assert.equal(payload.generationConfig.responseMimeType, 'application/json');
  await Array.fromAsync(generate([{ role: 'user', text: 'the first one' }], abort.signal, 'en-US'));
  assert.match(JSON.parse(request.options.body).systemInstruction.parts[0].text, /actual language vi or en/);
  assert.ok(payload.generationConfig.maxOutputTokens >= 512);
});

test('retries once on transient Gemini 503 and speaks a polite farewell on expire', async () => {
  let calls = 0;
  const generate = createGemini({
    apiKey: 'fake-api-key', model: 'gemini-3.5-flash-lite',
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return new Response('{"error":{"message":"busy"}}', { status: 503 });
      return new Response('data: {"candidates":[{"content":{"parts":[{"text":"Tiếp tục nhé."}]}}]}\n\n');
    },
  });
  const abort = new AbortController();
  const out = await Array.fromAsync(generate([{ role: 'user', text: 'tiếp đi' }], abort.signal));
  assert.equal(calls, 2);
  assert.deepEqual(out, ['Tiếp tục nhé.']);

  const sent = [];
  const s = createSession({ send: m => sent.push(m), async *respond() { yield 'ok'; } });
  await startCall(s, sent);
  s.expire();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'text');
  assert.equal(sent[0].last, true);
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: true });
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: false });
  assert.deepEqual(sent.at(-1), { type: 'end' });
});

test('trims pasted env credentials and treats blank optional vars as defaults', () => {
  const cfg = vercelSettings({
    PUBLIC_BASE_URL: '  https://lyly.example.com  ',
    TWILIO_AUTH_TOKEN: '  secret-token\n',
    GEMINI_API_KEY: '  fake-key  ',
    GEMINI_MODEL: '   ',
    MAX_CALL_SECONDS: '',
    MAX_CONCURRENT_CALLS: ' ',
    MAX_TURNS: '',
  });
  assert.equal(cfg.origin, 'https://lyly.example.com');
  assert.equal(cfg.authToken, 'secret-token');
  assert.equal(cfg.apiKey, 'fake-key');
  assert.equal(cfg.model, 'gemini-3.5-flash-lite');
  assert.equal(cfg.callMs, 180_000);
  assert.equal(cfg.maxCalls, 3);
  assert.equal(cfg.maxTurns, 18);
  assert.equal(cfg.speechTimeout, '1500');
  assert.equal(cfg.turnDetection,true);
  assert.equal(cfg.ttsVoice,'vi-VN-Chirp3-HD-Leda');
  assert.equal(cfg.englishVoice,'en-US-Chirp3-HD-Leda');
  assert.equal(vercelSettings({ ...fakeVercelEnv,TTS_VOICE:'vi-VN-Wavenet-A' }).ttsVoice,'vi-VN-Chirp3-HD-Leda');
  assert.equal(vercelSettings({ ...fakeVercelEnv,TTS_VOICE_PROFILE:'legacy' }).ttsVoice,'vi-VN-Wavenet-A');
  assert.equal(vercelSettings({ ...fakeVercelEnv,TTS_VOICE_PROFILE:'legacy' }).englishVoice,'en-US-Wavenet-F');
  assert.throws(()=>vercelSettings({...fakeVercelEnv,TTS_VOICE_PROFILE:'unsupported'}),/invalid TTS_VOICE_PROFILE/);
  assert.equal(vercelSettings({ ...fakeVercelEnv,SPEECH_TIMEOUT_MS:'850' }).speechTimeout,'1200');
  assert.equal(vercelSettings({ ...fakeVercelEnv,SPEECH_TIMEOUT_MS:'850',STT_TURN_DETECTION:'false' }).speechTimeout,'850');
  assert.equal(vercelSettings({ ...fakeVercelEnv, SPEECH_TIMEOUT_MS: 'auto' }).speechTimeout, 'auto');
  assert.equal(vercelSettings({ ...fakeVercelEnv, SPEECH_TIMEOUT_MS: '1200' }).speechTimeout, '1200');
  assert.throws(() => vercelSettings({ ...fakeVercelEnv, SPEECH_TIMEOUT_MS: '200' }));
});

test('handles natural Vietnamese farewells, strips markdown, and logs Twilio errors', async () => {
  const output = [];
  const errors = [];
  const s = createSession({
    send: m => output.push(m),
    onError: (code, detail) => errors.push([code, detail]),
    async *respond() {
      yield '**Cánh cửa** kêu *kẽo kẹt* mở ra.';
    },
  });
  await startCall(s, output);
  await s.onMessage({ type: 'error', description: 'voice warning' });
  assert.deepEqual(errors, [['twilio_relay_error', 'twilio_error']]);
  // Omitted last is accepted and markdown is stripped before TTS; story prompt with "tạm biệt" does not end call.
  await s.onMessage({ type: 'prompt', voicePrompt: 'kể chuyện tạm biệt mùa hè' });
  assert.deepEqual(output[0], {
    type: 'text', token: 'Cánh cửa kêu kẽo kẹt mở ra.', last: true, interruptible: true,
  });
  await s.onMessage(prompt('Tạm biệt Ly Ly nhé'));
  assert.match(output[1].token, /Cảm ơn.*hẹn gặp lại/);
  assert.equal(output[2], undefined);
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: false });
  assert.equal(output[2], undefined);
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: true });
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: false });
  assert.deepEqual(output[2], { type: 'end' });
});

test('accepts signed Twilio webhook with query string and WebSocket upgrade with trailing slash',
  { timeout: 5000 }, async (t) => {
  const mockedModel = async function* () { yield 'Xin chào.'; };
  const { server, sockets } = createVercelServer(fakeVercelEnv, mockedModel);
  server.listen(0, '127.0.0.1');
  t.after(async () => {
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    await new Promise(resolve => server.close(resolve));
  });
  await once(server, 'listening');
  const local = 'http://127.0.0.1:' + server.address().port;
  const params = { CallSid: 'CA999' };
  const body = new URLSearchParams(params);
  const webhookWithQuery = VERCEL_WEBHOOK + '?source=judge';
  const signedHook = twilio.getExpectedTwilioSignature(authToken, origin + webhookWithQuery, params);
  const hookRes = await fetch(local + webhookWithQuery, {
    method: 'POST', body, headers: { 'x-twilio-signature': signedHook },
  });
  assert.equal(hookRes.status, 200);

  const slashUrl = 'wss://lyly.example.com' + VERCEL_RELAY + '/';
  const sigSlash = twilio.getExpectedTwilioSignature(authToken, slashUrl, {});
  const ws = new WebSocket(local.replace(/^http:/, 'ws:') + VERCEL_RELAY + '/', {
    headers: { 'x-twilio-signature': sigSlash },
  });
  await once(ws, 'open');
  ws.close();
  await once(ws, 'close');
});

test('terminates unresponsive zombie WebSockets on missed pong and aborts stalled SSE streams',
  { timeout: 5000 }, async (t) => {
  const { server, sockets } = createLyLyServer({
    origin, authToken, maxCalls: 1, maxTurns: 2, callMs: 30_000, pingMs: 40,
  }, async function* () { yield 'ok'; });
  server.listen(0, '127.0.0.1');
  t.after(async () => {
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    await new Promise(resolve => server.close(resolve));
  });
  await once(server, 'listening');
  const sig = twilio.getExpectedTwilioSignature(authToken, 'wss://lyly.example.com/twilio/relay', {});
  const ws = new WebSocket('ws://127.0.0.1:' + server.address().port + '/twilio/relay', {
    headers: { 'x-twilio-signature': sig },
    autoPong: false,
  });
  await once(ws, 'open');
  await once(ws, 'close');
  for (let i = 0; i < 10 && sockets.clients.size > 0; i++) await tick();
  assert.equal(sockets.clients.size, 0);

  // Stalled SSE reader cancels cleanly when AbortSignal fires.
  const abort = new AbortController();
  const stalled = new ReadableStream({ start() { /* never enqueues */ } });
  setTimeout(() => abort.abort(new Error('timeout')), 25);
  await assert.rejects(async () => {
    for await (const _ of decodeGeminiSse(stalled, abort.signal)) { /* noop */ }
  });
});

test('only the finalized storyteller turn reaches the model; partial and empty finals are diagnostic only',async()=>{
  const calls=[],out=[],metrics=[];
  const s=createSession({send:m=>out.push(m),onTiming:(event,data)=>metrics.push([event,data]),respond:async function*(history){calls.push(history.at(-1).text); yield 'Câu chuyện đi tiếp.';}});
  await startCall(s,out);
  await s.onMessage({...prompt('Ly Ly hôm nay'),last:false,turnState:'start',lang:'vi'});
  await s.onMessage({...prompt('anh muốn hóa thân'),last:false,turnState:'interim',lang:'vi'});
  assert.equal(calls.length,0);assert.equal(out.length,0);
  await s.onMessage({...prompt('Ly Ly hôm nay anh muốn hóa thân thành chim'),last:true,turnState:'end',lang:'vi'});
  assert.deepEqual(calls,['Ly Ly hôm nay anh muốn hóa thân thành chim']);
  const stat=metrics.find(([e])=>e==='stt_final')[1];
  assert.equal(stat.partialCount,2);assert.ok(stat.finalChars>stat.longestPartial);
  assert.doesNotMatch(JSON.stringify(stat),/hóa thân|chim/);
  await s.onMessage({...prompt('kể tiếp'),last:false,turnState:'interim',lang:'vi'});
  await s.onMessage({...prompt(''),last:true,turnState:'end',lang:'vi'});
  assert.equal(calls.length,1);assert.equal(out.filter(x=>x.type==='text').length,1);
  s.close();
});
