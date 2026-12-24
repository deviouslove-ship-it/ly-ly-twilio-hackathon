import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import twilio from 'twilio';
import { createAdventureResponder } from '../src/adventure.js';
import { createAdventureInterpreter } from '../src/gemini.js';
import { createSession } from '../src/session.js';
import { createLyLyServer } from '../src/server.js';

const pair = (vi, en) => ({ vi, en });
const arc = (title, goal) => ({
  title: pair(title, title + ' EN'), goal: pair(goal, goal + ' EN'),
});
const substantial = pair(
  'Một robot xuất hiện ngay khi cánh cổng mở ra. Ánh sáng từ chiếc đèn trên vai nó soi rõ những dấu chân dẫn qua hành lang. Mình bước thật chậm để nghe tiếng động phía xa. Robot chỉ ra một vết nứt trên bức tường và một chiếc bản đồ nằm bên cạnh. Bỗng mặt sàn rung nhẹ, báo hiệu cần tìm nơi an toàn trước khi tiếp tục.',
  'A robot appears as the gate opens. Its shoulder lamp lights up a trail of footprints through the corridor. We walk quietly to hear the sound in the distance. The robot points to a crack in the wall and a map beside it. Suddenly the floor begins to shake, and we need to find a safe place before continuing.'
);
function longProposal(opts={}) {
  const result=proposal({...opts,narration:opts.narration??substantial});
  result.scene.event=pair('Gặp robot và thấy bản đồ.','Met the robot and found a map.');
  return result;
}
const key = { id: 'silver_key', label: pair('chìa bạc', 'silver key') };
function proposal({ language = 'vi', initial, narration = pair('Mèo Ly Ly thấy ánh sáng.', 'Ly Ly sees a light.'),
  status = 'ongoing', gain = [], lose = [], choices = [pair('đi trái', 'turn left'), pair('đi phải', 'turn right')] } = {}) {
  return { intent: 'advance', language, scene: { ...initial, status, narration,
    location: pair('căn phòng', 'room'), event: narration, hint: pair('Nghe kỹ phía bên phải.', 'Listen on the right.'),
    choices: status === 'ongoing' ? choices : [], gain, lose } };
}
function harness(interpret) {
  const respond = createAdventureResponder({ interpret });
  const sent = [];
  const s = createSession({ send: x => sent.push(x), respond });
  return { sent, s, async start() { await s.onMessage({ type: 'setup', callSid: 'CA123' }); sent.length = 0; },
    async say(text, lang = 'vi') {
      const pos = sent.length;
      await s.onMessage({ type: 'prompt', voicePrompt: text, lang, last: true });
      return sent.slice(pos).filter(x => x.type === 'text').map(x => x.token).join('');
    },
    close() { s.close(); }
  };
}
test('two distinct caller-selected genres actually pass through model-generated worlds', async () => {
  const inputs = [];
  const a = harness(async (text, signal, ctx) => {
    inputs.push([text, ctx.world.step]);
    return proposal({ initial: arc('Vũ trụ xanh', 'Tìm hành tinh'), narration: pair('Tàu không gian đỗ gần sao Thổ.', 'Our ship stops near Saturn.') });
  });
  const b = harness(async (text, signal, ctx) => {
    inputs.push([text, ctx.world.step]);
    return proposal({ initial: arc('Thành phố thám tử', 'Tìm chú mèo'), narration: pair('Mình nghe tiếng chuông ở phố cổ.', 'We hear bells in the old city.') });
  });
  await a.start(); await b.start();
  assert.match(await a.say('Kể chuyện khoa học viễn tưởng'), /Vũ trụ xanh.*sao Thổ/);
  assert.match(await b.say('Kể chuyện trinh thám'), /Thành phố thám tử.*phố cổ/);
  assert.deepEqual(inputs, [['Kể chuyện khoa học viễn tưởng', 0], ['Kể chuyện trinh thám', 0]]);
  a.close(); b.close();
});
test('long story retains title, goal, events and inventory and localized choices independent of short history', async () => {
  const contexts = [];
  const a = harness(async (text, signal, ctx) => {
    contexts.push(structuredClone(ctx));
    if (ctx.world.step === 0) return proposal({ initial: arc('Mặt trăng', 'Tìm đường về'), gain: [key] });
    return proposal({ language: 'en', narration: pair('Bước tiếp theo.', 'We take another step.') });
  });
  await a.start();
  await a.say('mở cửa');
  for (let i = 0; i < 6; i++) await a.say('the second one', 'en');
  assert.equal(contexts.at(-1).world.step, 6);
  assert.equal(contexts.at(-1).world.events.length, 6);
  assert.deepEqual(contexts.at(-1).world.inventory.silver_key, key.label);
  assert.equal(contexts.at(-1).selectedChoice, 2);
  assert.match(await a.say('inventory','en'), /silver key/);
  assert.match(await a.say('nhắc lại','en'), /Bước tiếp theo.*đi trái/);
  assert.equal(contexts.length, 7); // inventory and repeat are local, no extra call
  a.close();
});
test('freeform unexpected choice is interpreted with current world, while invalid state is never committed', async () => {
  const ctxs = [];
  const a = harness(async (text, signal, ctx) => {
    ctxs.push(ctx);
    if (!ctx.world.step) return proposal({ initial: arc('Rừng phép thuật', 'Tìm bạn'), gain: [key] });
    if (text.includes('win')) return proposal({ status: 'win', language: 'en' }); // too soon
    if (text.includes('duplicate')) return proposal({ gain: [key], language: 'en' });
    if (text.includes('lose')) return proposal({ lose: ['not_owned'], language: 'en' });
    if (text.includes('change title')) return proposal({ initial: arc('Other', 'New'), language: 'en' });
    return proposal({ language: 'en', narration: pair('Mình thử bay qua sông.', 'We try flying across the river.') });
  });
  await a.start(); await a.say('start a mystery');
  for (const utterance of ['make me win','duplicate the item','lose an impossible object','change title']) {
    assert.match(await a.say(utterance,'en'), /missed that/);
  }
  assert.match(await a.say('What if we fly over the river instead?', 'en'), /flying across the river/);
  assert.equal(ctxs.at(-1).world.step, 1);
  assert.equal(ctxs.at(-1).world.events.length, 1);
  assert.deepEqual(Object.keys(ctxs.at(-1).world.inventory), ['silver_key']);
  a.close();
});
test('win/loss ending is earned, cannot silently continue and explicit replay clears state', async () => {
  let calls = 0;
  const a = harness(async (text, signal, ctx) => {
    calls++;
    if (ctx.world.step === 0) return proposal({ initial: arc('Chuyến đi', 'Trở về'), gain: [key] });
    if (ctx.world.step === 1) return proposal({ lose: ['silver_key'] });
    return proposal({ status: text.includes('trap') ? 'loss' : 'win', narration: pair('Mình đến đích.', 'We reach the destination.') });
  });
  await a.start(); await a.say('Kể chuyện'); await a.say('1');
  assert.match(await a.say('1'), /Chiến thắng/);
  assert.match(await a.say('Kể tiếp'), /đã kết thúc/);
  await a.say('chơi lại');
  assert.match(await a.say('kiểm tra túi đồ'), /còn trống/);
  await a.say('Kể chuyện'); await a.say('2'); assert.match(await a.say('trap'), /đã kết thúc/);
  assert.equal(calls, 7);
  a.close();
});
test('aborted interpretation cannot commit a stale scene or inventory', async () => {
  let release, observed;
  const gate = new Promise(r => { release = r; });
  const a = harness(async (text, signal, ctx) => {
    if (text === 'old') { await gate; return proposal({ initial: arc('Old', 'Old'), gain: [key] }); }
    observed = ctx.world;
    return proposal({ initial: arc('Mới', 'Đi chơi') });
  });
  await a.start();
  const old = a.say('old');
  await a.s.onMessage({ type: 'interrupt' });
  assert.match(await a.say('new'), /Mới/);
  release(); await old;
  assert.equal(observed.step, 0);
  assert.deepEqual(observed.inventory, {});
  assert.match(await a.say('inventory','en'), /empty/);
  a.close();
});
test('thanks continues, goodbye with thanks or well wishes plays farewell before closing; no duplicate end', async () => {
  for (const terminal of ['Cảm ơn, anh đi đây', 'Chúc Ly Ly ngủ ngon', 'Goodbye']) {
    const a = harness(async () => { throw Error('must stay local'); });
    await a.start();
    assert.match(await a.say('Cảm ơn Ly Ly'), /có gì đâu/i);
    assert.ok(!a.sent.some(x => x.type === 'end'));
    assert.match(await a.say(terminal, terminal === 'Goodbye' ? 'en' : 'vi'), /Cảm ơn|Thanks/);
    assert.ok(!a.sent.some(x => x.type === 'end'));
    await a.s.onMessage({ type: 'info', name: 'agentSpeaking', value: false }); // prior playback
    assert.ok(!a.sent.some(x => x.type === 'end'));
    await a.s.onMessage({ type: 'info', name: 'agentSpeaking', value: true });
    await a.s.onMessage({ type: 'info', name: 'agentSpeaking', value: false });
    await a.s.onMessage({ type: 'info', name: 'agentSpeaking', value: false });
    assert.equal(a.sent.filter(x => x.type === 'end').length, 1);
    a.close();
  }
});
test('off-topic, abuse, unclear speech and failure keep story, relevant moves reset count', async () => {
  const a = harness(async (text, signal, ctx) => {
    if (text === 'start') return proposal({ initial: arc('Hang động', 'Tìm đường') });
    if (text === 'error') throw Error('simulated network failure');
    return { intent: text, language: 'vi' };
  });
  await a.start(); await a.say('start');
  assert.match(await a.say('error'), /chưa nghe rõ.*đi trái/);
  assert.match(await a.say('offtopic'), /quay lại câu chuyện/);
  assert.match(await a.say('abuse'), /lịch sự.*nghỉ/);
  await a.say('nhắc lại');
  assert.match(await a.say('offtopic'), /quay lại/);
  assert.match(await a.say('abuse'), /nghỉ/);
  assert.match(await a.say('offtopic'), /hẹn gặp lại/);
  a.close();
});
test('idle reminder waits for playback, caller speech prevents false timeout, next silence closes gracefully', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const out = [];
  const s = createSession({ idleMs: 10, respond: async function*(){ yield 'Choose a path.'; }, send: x => out.push(x) });
  await s.onMessage({ type: 'setup', callSid: 'CA123' }); out.length = 0;
  await s.onMessage({ type: 'prompt', voicePrompt: 'the door', lang: 'en' });
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: true });
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: false });
  await s.onMessage({ type: 'info', name: 'clientSpeaking', value: true }); t.mock.timers.tick(100);
  assert.ok(!out.some(x => x.token?.includes('still there')));
  await s.onMessage({ type: 'info', name: 'clientSpeaking', value: false }); t.mock.timers.tick(10);
  assert.match(out.at(-1).token, /still there/);
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: true });
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: false }); t.mock.timers.tick(10);
  assert.match(out.at(-1).token, /Thanks for adventuring/);
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: true });
  await s.onMessage({ type: 'info', name: 'agentSpeaking', value: false });
  assert.deepEqual(out.at(-1), { type: 'end' });
  s.close();
});
test('Gemini structured stream uses dynamic world, language and choice without key in URL, refuses invalid JSON intent', async () => {
  let req;
  const make = result => createAdventureInterpreter({ apiKey: 'test-key', model: 'gemini-3.5-flash-lite', fetchImpl: async (url, opt) => {
    req = { url, body: JSON.parse(opt.body) };
    return new Response('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] }) + '\n\n');
  }});
  const p = longProposal({ initial: arc('Truyện khác', 'Tìm bạn') });
  const result = await make(p)('a space mystery', new AbortController().signal, { world: { step: 0 }, selectedChoice: 2 });
  assert.deepEqual(result, p);
  assert.equal(req.body.generationConfig.responseMimeType, 'application/json');
  assert.match(req.body.systemInstruction.parts[0].text, /UNIQUE/);
  assert.equal(JSON.parse(req.body.contents[0].parts[0].text).selectedChoice, 2);
  assert.ok(!req.url.includes('test-key'));
  await assert.rejects(make({ intent: 'invented', language: 'vi' })('bad', new AbortController().signal, {}), /invalid_adventure_action/);
});
test('production socket path invokes the real adventure responder and receives dynamic model text', async t => {
  const origin = 'https://lyly.example.com', authToken = 'test-secret';
  const p = longProposal({ initial: arc('Mystery planet', 'Find robot'), language: 'en' });
  const requests = [];
  const {server,sockets} = createLyLyServer({ origin, authToken, maxCalls: 1, maxTurns: 18, callMs: 30000, apiKey: 'test-key', model: 'gemini-3.5-flash-lite',
    fetchImpl: async (_url, opt) => {
      const ctx = JSON.parse(JSON.parse(opt.body).contents[0].parts[0].text);
      requests.push(ctx);
      const result = ctx.world.step === 0 ? p : ctx.selectedChoice === 1
        ? longProposal({language:'vi',narration:pair(
          'Mình rẽ trái vào hành lang. Robot bật đèn soi đường và phát hiện một lối đi hẹp phía trước. Bên cạnh là chiếc bản đồ có ký hiệu lạ. Sau khi quan sát kỹ, mình nhận ra có hai đường dẫn đến đích. Một tiếng chuông vang lên từ phía xa.',
          'We turn left into the corridor. The robot switches on its lamp and discovers a narrow passage. A map with unusual markings lies nearby. After a closer look, we notice two paths toward our destination. A bell rings in the distance.')})
        : {intent:'unclear',language:'vi'};
      return new Response('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] }) + '\n\n');
    } });
  server.listen(0,'127.0.0.1');
  t.after(async () => { for(const ws of sockets.clients) ws.terminate(); sockets.close(); await new Promise(r=>server.close(r)); });
  await once(server,'listening');
  const url = 'wss://lyly.example.com/twilio/relay';
  const ws = new WebSocket('ws://127.0.0.1:' + server.address().port + '/twilio/relay', { headers:{ 'x-twilio-signature': twilio.getExpectedTwilioSignature(authToken,url,{}) }});
  await once(ws,'open');
  const first = once(ws,'message'); ws.send(JSON.stringify({type:'setup',callSid:'CAdemo'})); await first;
  const messages = [];
  const spoken = new Promise((resolve,reject) => {
    const timer = setTimeout(()=>reject(Error('no spoken turn')),2000);
    ws.on('message', raw => {const m=JSON.parse(raw); messages.push(m); if(m.type==='text') {clearTimeout(timer);resolve(m);}});
  });
  ws.send(JSON.stringify({type:'prompt',voicePrompt:'a science fiction mystery',lang:'en',last:true}));
  assert.match((await spoken).token,/Mystery planet.*A robot appears/);
  assert.equal(messages[0].ttsLanguage,'en-US');
  const next = new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('no selected choice reply')),2000);
    ws.on('message',raw=>{const m=JSON.parse(raw);if(m.type==='text'&&m.last){clearTimeout(timer);resolve(m);}});
  });
  ws.send(JSON.stringify({type:'prompt',voicePrompt:'Anh chọn số 1',lang:'en',last:true}));
  assert.match((await next).token,/Mình rẽ trái.*Quý khách chọn/);
  assert.equal(requests.at(-1).selectedChoice,1);
  assert.deepEqual(requests.at(-1).selectedAction,p.scene.choices[0]);
  ws.close();
});

test('clear caller language wins over both wrong STT and wrong model language', async () => {
  const a = harness(async () => proposal({ language: 'en', initial: arc('Truyện hay','Đi tìm bạn') }));
  await a.start();
  assert.match(await a.say('Kể chuyện phiêu lưu đi', 'en'), /Truyện hay.*Quý khách chọn/);
  a.close();
});
test('invalid or empty choices and duplicate inventory deltas fail closed', async () => {
  const a = harness(async (text, signal, ctx) => {
    if (!ctx.world.step) return proposal({ initial: arc('Thám hiểm','Khám phá') });
    if (text === 'empty choices') return proposal({ choices: [] });
    if (text === 'duplicate choices') return proposal({ choices: [pair('trái','left'),pair('trái','right')] });
    return proposal({ gain: [key,key] });
  });
  await a.start(); await a.say('start');
  for (const line of ['empty choices','duplicate choices','duplicate inventory']) {
    assert.match(await a.say(line,'vi'), /chưa nghe rõ/);
  }
  assert.match(await a.say('inventory','en'), /empty/);
  a.close();
});

test('open greeting has no preset story choices; a number before a generated scene asks for clarification', async () => {
  let observed;
  const a = harness(async (text, signal, ctx) => {
    observed = ctx;
    return proposal({ initial: arc('Làng mây','Tìm chiếc diều'), narration: pair('Một chiếc diều bay qua mây.', 'A kite flies through clouds.') });
  });
  await a.start();
  assert.match(await a.say('the first one','en'), /Choose any theme/);
  assert.equal(observed,undefined);
  assert.match(await a.say('Invent a story about clouds','en'), /Làng mây EN.*kite/);
  assert.equal(observed.selectedChoice,undefined);
  assert.deepEqual(observed.world.currentChoices,[]);
  assert.equal(observed.world.step,0);
  a.close();
});

test('committed but unheard scene can be repeated in Vietnamese without new generation', async () => {
  let calls=0;
  const a=harness(async () => {
    calls++;
    return proposal({initial:arc('Ga tàu bí ẩn','Tìm manh mối'),language:'en',
      narration:pair('Bạn thấy một tấm vé bạc sau cửa.','You find a silver ticket behind the door.'),
      gain:[{id:'ticket',label:pair('vé bạc','silver ticket')}],
      choices:[pair('xem vé bạc','inspect the ticket'),pair('gọi mèo Ly Ly','call Ly Ly')]});
  });
  await a.start();
  assert.match(await a.say('an English mystery','en'),/silver ticket/);
  await a.s.onMessage({type:'interrupt',utteranceUntilInterrupt:'A mysterious station'});
  assert.match(await a.say('Nhắc lại lựa chọn','en'),/Quý khách thấy một tấm vé bạc.*Quý khách chọn.*xem vé bạc/);
  assert.equal(calls,1);
  assert.match(await a.say('kiểm tra túi đồ','vi'),/vé bạc/);
  a.close();
});

test('slow scene acknowledgment is not a clue; next actual response and playback are timed separately',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const out=[], metrics=[];let resolve;let clock=0;
  const gate=new Promise(r=>{resolve=r});
  const resp=createAdventureResponder({interpret:async ()=>{await gate;return proposal({initial:arc('Chuyến đi','Tìm bạn')});}});
  const s=createSession({send:m=>out.push(m),respond:resp,clock:()=>clock,slowAcknowledgmentMs:1300,onTiming:(e,v)=>metrics.push([e,v])});
  await s.onMessage({type:'setup',callSid:'CA123'});out.length=0;
  await s.onMessage({type:'info',name:'clientSpeaking',value:false});
  clock=850;const turn=s.onMessage({type:'prompt',last:true,voicePrompt:'kể chuyện trinh thám',lang:'vi'});
  await Promise.resolve();clock+=1299;t.mock.timers.tick(1299);
  assert.equal(out.filter(x=>x.type==='text').length,0);
  clock++;t.mock.timers.tick(1);
  assert.match(out.at(-1).token,/em nghe rồi/);assert.equal(out.at(-1).last,false);
  await s.onMessage({type:'info',name:'agentSpeaking',value:true});
  clock+=400;resolve();await turn;
  assert.match(out.at(-1).token,/Chuyến đi.*Quý khách chọn/);
  assert.equal(out.at(-1).last,true);
  assert.equal(metrics.filter(([e])=>e==='reply_ready').at(-1)[1].promptToReplyMs,1700);
  assert.equal(metrics.filter(([e])=>e==='first_playback').at(-1)[1].endOfSpeechToPlaybackMs,2150);
  s.close();
});

test('interrupting the acknowledgment discards a late model scene without fake clue or wrong state', async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let release, seen;
  const gate=new Promise(r=>{release=r});
  const resp=createAdventureResponder({interpret:async(text,signal,ctx)=>{
    if(text==='old idea'){await gate;return proposal({initial:arc('Cũ','Sai'),gain:[key]});}
    seen=ctx.world;
    return proposal({initial:arc('Mới','Chọn khác')});
  }});
  const out=[],s=createSession({respond:resp,send:m=>out.push(m),slowAcknowledgmentMs:1300});
  await s.onMessage({type:'setup',callSid:'CA123'});out.length=0;
  const old=s.onMessage({type:'prompt',last:true,voicePrompt:'old idea',lang:'en'});
  await Promise.resolve();t.mock.timers.tick(1300);
  assert.match(out.at(-1).token,/I hear you/);
  await s.onMessage({type:'interrupt',utteranceUntilInterrupt:'I hear you'});
  await s.onMessage({type:'prompt',last:true,voicePrompt:'ý mới',lang:'vi'});
  release();await old;
  assert.equal(seen.step,0);assert.deepEqual(seen.inventory,{});
  assert.match(out.at(-1).token,/Mới/);
  assert.ok(!out.some(x=>String(x.token).includes('Cũ')));
  s.close();
});

test('Vietnamese adventure does not switch on unrelated question, ambiguous menu or numbered choice with wrong labels', async () => {
  const contexts=[];
  const a=harness(async (text,signal,ctx)=>{
    contexts.push(ctx);
    if (!ctx.world.step) return proposal({language:'en',initial:arc('Rừng xanh','Tìm đường về'),gain:[key]});
    if (text==='Cho em hỏi ngoài chuyện một chút' || text==='menu') return {intent:'offtopic',language:'en'};
    return proposal({language:'en',narration:pair('Mình bước tiếp bên dòng suối.','We walk beside the stream.')});
  });
  await a.start();
  assert.match(await a.say('Kể chuyện phiêu lưu đi','en'),/Rừng xanh.*Quý khách chọn/);
  assert.match(await a.say('Cho em hỏi ngoài chuyện một chút','en'),/Quý khách chọn.*đi trái/);
  assert.match(await a.say('menu','en'),/Quý khách chọn.*đi trái/);
  assert.match(await a.say('1','en'),/Mình bước tiếp.*Quý khách chọn/);
  assert.equal(contexts.at(-1).world.step,1);
  assert.deepEqual(contexts.at(-1).world.inventory.silver_key,key.label);
  assert.equal(a.sent.filter(m=>m.type==='language').length,0);
  assert.match(await a.say('Tell me what happens next','vi'),/We walk beside the stream.*Choose/);
  assert.match(await a.say('Nhắc lại lựa chọn','en'),/Mình bước tiếp.*Quý khách chọn/);
  assert.deepEqual(a.sent.filter(m=>m.type==='language').map(m=>m.ttsLanguage),['en-US','vi-VN']);
  a.close();
});

test('mid-story unrelated questions, replay, hints and inventory preserve scene in either language', async () => {
  const a=harness(async (text,signal,ctx)=>{
    if(!ctx.world.step) return proposal({initial:arc('Thung lũng','Tìm đường'),gain:[key],language:'vi'});
    return {intent:text.includes('mưa')?'offtopic':'smalltalk',language:'en'};
  });
  await a.start();
  await a.say('Kể chuyện phép thuật','vi');
  assert.match(await a.say('Bây giờ bên ngoài có mưa không?','en'),/Quý khách chọn/);
  assert.match(await a.say('Kiểm tra túi đồ','en'),/chìa bạc/);
  assert.match(await a.say('Gợi ý','en'),/Nghe kỹ phía bên phải/);
  assert.match(await a.say('Nhắc lại lựa chọn','en'),/Mèo Ly Ly thấy ánh sáng.*đi trái/);
  assert.match(await a.say('Cảm ơn em','en'),/có gì đâu/i);
  assert.equal(a.sent.filter(m=>m.type==='language').length,0);
  a.close();
});

test('surprise request starts a fresh dynamic adventure and returning to a place is a freeform move, not an automatic ending', async () => {
  const inputs=[];
  const a=harness(async (text,signal,ctx)=>{
    inputs.push({text,ctx:structuredClone(ctx)});
    if (!ctx.world.step) return proposal({initial:arc('Tàu biển','Tìm kho báu'),narration:pair('Mình đứng trên boong tàu.','We stand on the ship deck.')});
    return proposal({narration:pair('Mình quay về căn bếp trên tàu.','We return to the ship kitchen.')});
  });
  await a.start();
  assert.match(await a.say('Em tự nghĩ một truyện bất ngờ đi'),/Tàu biển.*boong tàu/);
  assert.deepEqual(inputs[0].ctx.world.currentChoices,[]);
  assert.equal(inputs[0].ctx.world.title,undefined);
  assert.equal(inputs[0].ctx.world.goal,undefined);
  assert.match(await a.say('Trở về bếp'),/căn bếp trên tàu.*Quý khách chọn/);
  assert.equal(inputs[1].text,'Trở về bếp');
  assert.equal(inputs[1].ctx.world.step,1);
  a.close();
});

test('direct imaginative request starts a substantial new story, regenerates a one-line draft, no meow filler or clipped choices', async () => {
  const calls=[];
  const longer = pair(
    'Meo! Gió sớm lướt qua đôi cánh khi quý khách bay lên khỏi ngọn cây. Cả thung lũng mở ra bên dưới, nơi một con sông xanh uốn lượn giữa những triền đồi. Mình nghiêng cánh, cảm nhận luồng gió đưa lên cao hơn, rồi nhìn thấy một đàn chim nhỏ đang bay về phía vách núi. Một đám mây đen kéo đến từ xa, nhưng bên kia còn có ánh sáng phản chiếu trên mặt hồ. Hành trình vừa bắt đầu đã xuất hiện hai hướng đi khác nhau. Quý khách nghe tiếng chim gọi nhau và nhận ra một lối bay an toàn gần mặt nước.',
    'Meow! Morning wind brushes your wings as you rise above the treetop. An entire valley opens beneath you, with a blue river winding between green hills. We tilt our wings and catch a current as a small flock heads towards a cliff. A dark cloud is moving closer, but light glitters on a lake in the opposite direction. Our journey has barely begun and two routes already lie ahead. We hear the flock calling to one another and discover a safe path near the water.'
  );
  const rich=longProposal({initial:arc('Chuyến bay','Khám phá thung lũng'),narration:longer,choices:[pair('bay theo đàn chim','follow the flock'),pair('bay về phía hồ','fly toward the lake'),pair('tìm một luồng gió khác','find another current')]});
  const short=proposal({initial:arc('Chuyến bay','Khám phá thung lũng'),narration:pair('Mình bay lên.','We fly.')});
  const interpret=createAdventureInterpreter({apiKey:'fake',model:'gemini-3.5-flash-lite',fetchImpl:async(url,opt)=>{
    const body=JSON.parse(opt.body);calls.push(body);
    const result=calls.length===1?short:rich;
    return new Response('data: '+JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]})+'\n\n');
  }});
  const a=harness(interpret);
  await a.start();
  const question='Ly Ly, hôm nay anh muốn hóa thân thành con chim bay lượn';
  const reply=await a.say(question,'vi');
  assert.equal(calls.length,2);
  const input=JSON.parse(calls[0].contents[0].parts[0].text);
  assert.equal(input.utterance,question);
  assert.deepEqual(input.world.currentChoices,[]);
  assert.match(calls[0].systemInstruction.parts[0].text,/desired role, animal/);
  assert.ok(JSON.parse(calls[1].contents[0].parts[0].text).qualityFeedback);
  assert.match(reply,/Dạ, em kể quý khách nghe câu chuyện Chuyến bay/);
  assert.ok(reply.indexOf('lối bay an toàn') < reply.indexOf('Quý khách chọn:'));
  assert.match(reply,/1. bay theo đàn chim; 2. bay về phía hồ; 3. tìm một luồng gió khác/);
  assert.doesNotMatch(reply,/\bMeo\b|\bMeow\b|để em nghĩ/i);
  assert.ok(reply.length>450);
  a.close();
});

test('default storytelling session does not speak thinking fillers during a slow response', async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const out=[];let release;const gate=new Promise(r=>release=r);
  const s=createSession({send:m=>out.push(m),respond:async function*(){await gate;yield substantial.vi;}});
  await s.onMessage({type:'setup',callSid:'CAnoFiller'});out.length=0;
  const turn=s.onMessage({type:'prompt',last:true,voicePrompt:'Kể chuyện về đại dương',lang:'vi'});
  await Promise.resolve(); t.mock.timers.tick(1500);
  assert.equal(out.filter(m=>m.type==='text').length,0);
  release();await turn;
  assert.equal(out.filter(m=>m.type==='text').length,1);
  assert.equal(out.at(-1).token,substantial.vi);
  s.close();
});

test('pause keeps the call and resumes from the heard passage, not a fresh story or a new choice', async()=>{
  let generated=0;const a=harness(async()=>{generated++;return longProposal({initial:arc('Truyện mới','Tìm bạn')});});
  await a.start();const full=await a.say('Kể một chuyện bất kỳ','vi');
  const heard=full.slice(0,full.indexOf('Mình bước thật chậm')).trim();
  await a.s.onMessage({type:'interrupt',utteranceUntilInterrupt:heard});
  const pause=await a.say('Dừng lại','vi');
  assert.match(pause,/em dừng/);
  assert.doesNotMatch(pause,/Quý khách chọn/);
  assert.ok(!a.sent.some(x=>x.type==='end'));
  const resumed=await a.say('Kể tiếp','vi');
  assert.match(resumed,/^Mình bước thật chậm.*Quý khách chọn/);
  assert.doesNotMatch(resumed,/Dạ, em kể quý khách nghe|Một robot xuất hiện/);
  assert.equal(generated,1);
  a.close();
});

test('natural affirmative numbered selections resolve the current dynamic option, not an exact phrase', async () => {
  const variants = [
    ['Anh chọn 1',1], ['Anh chọn số 1',1], ['Anh chọn số một nhé',1],
    ['Dạ, mình chọn phương án thứ hai nha.',2], ['Ly Ly ơi, tôi muốn chọn cách thứ ba',3],
    ['chọn 2',2], ['cái đầu tiên',1], ['số 3',3], ['2',2],
    ['I choose number two',2], ['the first one',1], ['I’ll take option number three please',3],
    ['Anh chọn phương án 2',2], ['Em lấy cái thứ hai đi',2], ['anh chọn số hai em',2],
  ];
  for (const [utterance,number] of variants) {
    const contexts=[];
    const choices=[pair('bay theo đàn chim','follow the flock'),pair('về phía hồ','toward the lake'),pair('bay lên núi','fly toward the mountain')];
    const a=harness(async (text,signal,ctx)=>{
      contexts.push(ctx);
      if(!ctx.world.step) return longProposal({initial:arc('Cánh chim','Khám phá'),choices});
      if(ctx.selectedChoice!==number) return {intent:'unclear',language:'neutral'};
      return longProposal({choices});
    });
    try {
      await a.start(); await a.say('Kể chuyện về chim','vi');
      const reply=await a.say(utterance, 'en'); // intentionally unreliable STT tag
      assert.equal(contexts.at(-1).selectedChoice,number,utterance);
      assert.deepEqual(contexts.at(-1).world.currentChoices[number-1],choices[number-1],utterance);
      assert.doesNotMatch(reply,/chưa nghe rõ|missed that/,utterance);
    } finally { a.close(); }
  }
});
test('ordinal selection does not force choices for unrelated numbers, negations, questions or alternatives',async()=>{
  const seen=[];
  const a=harness(async(text,signal,ctx)=>{
    seen.push(ctx);
    if(!ctx.world.step) return longProposal({initial:arc('Rừng','Tìm bạn')});
    return {intent:'unclear',language:'neutral'};
  });
  try{
    await a.start();
    await a.say('Anh chọn số 1'); assert.equal(seen.length,0,'no choices before story');
    await a.say('Kể chuyện về rừng');
    for(const text of ['Anh chọn 3','chọn số 9','0','I choose option four']){
      const before=seen.length; await a.say(text); assert.equal(seen.length,before,text);
    }
    for(const text of ['Anh không chọn 1','Phương án 1 là gì?','Anh chọn 1 hay 2','Nếu chọn 2 thì sao','Anh muốn tìm 2 chìa khóa','Anh chọn 1 hay tự nghĩ','Anh chọn 1 rồi bay qua sông','I do not choose one','What is option 2?']){
      await a.say(text);assert.equal(seen.at(-1).selectedChoice,undefined,text);
      assert.equal(seen.at(-1).world.step,1,text);
    }
  }finally{a.close();}
});
test('structured interpreter treats a valid server-selected option as an advance and retries a misclassification once',async()=>{
  const calls=[];
  const choices=[pair('bay tới hồ','fly to the lake'),pair('theo đàn chim','follow the flock')];
  const initial=longProposal({initial:arc('Chuyến bay','Khám phá'),choices});
  const follow=longProposal({choices});
  const interpret=createAdventureInterpreter({apiKey:'fake',model:'gemini-3.5-flash-lite',fetchImpl:async(url,opt)=>{
    const input=JSON.parse(JSON.parse(opt.body).contents[0].parts[0].text);calls.push(input);
    const result=calls.length===1?initial:calls.length===2?{intent:'unclear',language:'vi'}:follow;
    return new Response('data: '+JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]})+'\n\n');
  }});
  const a=harness(interpret);
  try{
    await a.start();await a.say('Kể chuyện về chim');
    const reply=await a.say('Anh chọn số 1','en');
    assert.equal(calls.length,3);
    assert.equal(calls[1].selectedChoice,1);
    assert.deepEqual(calls[1].selectedAction,choices[0]);
    assert.equal(calls[2].selectedChoice,1);
    assert.match(calls[2].qualityFeedback,/server-validated/);
    assert.doesNotMatch(reply,/chưa nghe rõ|missed that/);
  }finally{a.close();}
});

