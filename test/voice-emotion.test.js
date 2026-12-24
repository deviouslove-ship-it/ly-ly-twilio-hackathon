import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import twilio from 'twilio';
import { createSession } from '../src/session.js';
import { createAdventureResponder } from '../src/adventure.js';
import { createAdventureInterpreter } from '../src/gemini.js';
import { createVercelServer, VERCEL_WEBHOOK, vercelSettings } from '../src/vercel.js';
import { voiceSettings, renderDelivery, DEFAULT_EMOTIVE_VOICE, DELIVERY_STYLES } from '../src/voice.js';

const origin = 'https://lyly.example.com';
const env = { PUBLIC_BASE_URL:origin, TWILIO_AUTH_TOKEN:'test-token', GEMINI_API_KEY:'fake-offline', MAX_CALL_SECONDS:'180' };
const pair = (vi,en) => ({vi,en});
const scene = (first=false) => ({status:'ongoing', ...(first ? {title:pair('Khu rừng cổ tích','Fairy forest'), goal:pair('Tìm bạn cú','Find our owl')} : {}),
  narration:pair('Mình nghe gió thì thầm qua kẽ lá. Chiếc đèn soi sáng lối rừng xanh thẳm. Quý khách nhìn thấy một chú cú đang đợi bên hồ.','We hear wind whisper through the leaves. The lantern lights a deep green trail. An owl waits beside the lake.'),
  location:pair('Bên hồ','By the lake'),event:pair('Đã gặp chú cú','Met the owl'),hint:pair('Hỏi chú cú','Ask the owl'),
  choices:[pair('Đi qua cầu','Cross the bridge'),pair('Hỏi chú cú','Ask the owl')],gain:[],lose:[]});
const setup = {type:'setup',callSid:'CA123'};
function prompt(voicePrompt,lang='vi') {return {type:'prompt',last:true,voicePrompt,lang};}

test('voice profile is opt-in; same verified voice ID in both languages, no separate API key',()=>{
  assert.equal(voiceSettings({}).voiceProfile,'leda');
  const v=voiceSettings({TTS_VOICE_PROFILE:'elevenlabs-v4'});
  assert.equal(v.ttsVoice, DEFAULT_EMOTIVE_VOICE);
  assert.equal(v.englishVoice,v.ttsVoice);
  assert.equal(v.ttsProvider,'ElevenLabs');
  assert.equal(v.expressive,true);
  assert.equal(voiceSettings({TTS_VOICE_PROFILE:'kore'}).expressive,false);
  assert.throws(()=>voiceSettings({TTS_VOICE_PROFILE:'elevenlabs-v4',ELEVENLABS_VOICE_ID:'invalid <id>'}),/invalid ELEVENLABS_VOICE_ID/);
});

test('Vietnamese accented text is preserved, every supported mood uses controlled tags, no SSML or arbitrary tags',()=>{
  const text='Đêm yên tĩnh. Ánh trăng chiếu qua ô cửa. Quý khách nghe tiếng mèo gọi, đúng không ạ?';
  const expected={whisper:'whispering',happy:'cheerful',sad:'sad',suspense:'suspenseful',calm:'calm',excited:'excited',slow:'slowly',fast:'briskly'};
  for (const s of DELIVERY_STYLES) {
    const out=renderDelivery(text,s,true);
    if (s==='natural') assert.equal(out,text);
    else {
      assert.ok(out.startsWith('['+expected[s]+'] '));
      assert.equal(out.match(/\[/g).length,3);
      assert.equal(out.replace(/\[[^\]]+\] /g,''),text);
    }
  }
  assert.equal(renderDelivery('<prosody rate="slow">[arbitrary audio tag]Mèo Ly Ly kể chuyện.</prosody>','whisper',false),'Mèo Ly Ly kể chuyện.');
  assert.equal(renderDelivery('[whispering]Mèo Ly Ly.','untrusted',true),'Mèo Ly Ly.');
});

test('delivery semantic result is bounded by schema and voluntarily reset to natural',async()=>{
  let req;
  const make = result => createAdventureInterpreter({apiKey:'fake',model:'gemini-3.5-flash-lite',fetchImpl:async(_url,opt)=>{
    req=JSON.parse(opt.body);
    return new Response('data: '+JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]})+'\n\n');
  }});
  for (const [utterance,style] of [['Nói khe khẽ thôi em nhé','whisper'],['Giọng hân hoan lên một chút','happy'],['Đoạn này kể thật buồn giúp anh','sad'],['Kể như lúc trước bình thường thôi','natural']]) {
    const a=await make({intent:'delivery',language:'vi',delivery:style})(utterance,new AbortController().signal,{world:{step:1},currentDelivery:'calm'});
    assert.equal(a.delivery,style);
    assert.deepEqual(req.generationConfig.responseSchema.properties.delivery.enum,DELIVERY_STYLES);
    assert.equal(JSON.parse(req.contents[0].parts[0].text).utterance,utterance);
  }
  await assert.rejects(make({intent:'delivery',language:'vi',delivery:'[shout]'})('đổi giọng',new AbortController().signal,{world:{step:1}}),/invalid_delivery/);
});

test('new story, mid-story mood, repeat, choice, reset, English switch preserve state and same session',async()=>{
  const calls=[],sent=[];
  const respond=createAdventureResponder({interpret:async(text,signal,ctx)=>{
    calls.push({text,step:ctx.world.step,delivery:ctx.currentDelivery,choice:ctx.selectedChoice,title:ctx.world.title?.vi});
    if(ctx.world.step===0) return {intent:'advance',language:'vi',delivery:'whisper',scene:scene(true)};
    if(text==='Ly Ly kể với giọng vui hơn đi') return {intent:'delivery',language:'vi',delivery:'happy'};
    if(text==='Kể lại bằng giọng buồn nhé') return {intent:'repeat',language:'vi',delivery:'sad'};
    if(text==='Tell it normally now') return {intent:'delivery',language:'en',delivery:'natural'};
    return {intent:'advance',language:'vi',scene:scene()};
  }});
  const s=createSession({send:m=>sent.push(m), respond, expressive:true});
  await s.onMessage(setup);sent.length=0;
  async function say(text,lang='vi'){
    const n=sent.length; await s.onMessage(prompt(text,lang));return sent.slice(n).filter(m=>m.type==='text').map(m=>m.token).join('');
  }
  const begin=await say('Kể chuyện ở rừng bằng giọng thì thầm');
  assert.match(begin,/^\[whispering\]/); assert.match(begin,/Khu rừng cổ tích/);
  assert.match(await say('Ly Ly kể với giọng vui hơn đi'),/^\[cheerful\]/);
  assert.match(await say('Kể lại bằng giọng buồn nhé'),/^\[sad\]/);
  const follow=await say('Anh chọn số 1');
  assert.match(follow,/^\[sad\]/);
  assert.equal(calls.at(-1).step,1); assert.equal(calls.at(-1).choice,1);
  assert.equal(calls.at(-1).title,'Khu rừng cổ tích');
  const normal=await say('Tell it normally now','en');
  assert.doesNotMatch(normal,/\[/);
  assert.deepEqual(calls.map(x=>x.delivery),['natural','whisper','happy','sad','sad']);
  assert.deepEqual(calls.map(x=>x.step),[0,1,1,1,2]);
  s.close();
});

test('fallback suppresses tags after Google configUpdated, preserves Vietnamese and does not replay delivered text',async()=>{
  const sent=[];let n=0;
  const s=createSession({expressive:true,send:m=>sent.push(m),async *respond(){n++;yield {delivery:'whisper'};yield 'Dạ, em kể chuyện tiếp nhé.';}});
  await s.onMessage(setup);
  await s.onMessage(prompt('Kể bằng giọng thì thầm'));
  assert.match(sent.at(-1).token,/^\[whispering\]/);
  await s.onMessage({type:'info',name:'configUpdated',value:{language:[{code:'vi-VN',ttsProvider:'google',voice:'vi-VN-Chirp3-HD-Leda'}]}});
  const previous=sent.length;
  assert.equal(n,1); assert.equal(sent.length,previous);
  await s.onMessage(prompt('Kể tiếp'));
  assert.equal(sent.at(-1).token,'Dạ, em kể chuyện tiếp nhé.');
  assert.equal(n,2);s.close();
});

test('new calls never inherit previous mood; interrupted history omits audio tags',async()=>{
  const output=[];let call=0, heard;
  const s=createSession({expressive:true,send:m=>output.push(m),async *respond(history){call++;if(call===1){yield {delivery:'whisper'};yield 'Dạ, em kể chuyện.';}else{heard=history;yield 'Đoạn tiếp theo.';}}});
  await s.onMessage(setup);await s.onMessage(prompt('Kể thì thầm'));
  await s.onMessage({type:'interrupt',utteranceUntilInterrupt:'[whispering] Dạ,'});
  await s.onMessage(prompt('Kể tiếp'));
  assert.equal(heard.find(x=>x.role==='model').text,'Dạ,');
  const other=[];
  const s2=createSession({expressive:true,send:m=>other.push(m),async *respond(){yield 'Xin chào quý khách.';}});
  await s2.onMessage(setup);await s2.onMessage(prompt('Kể chuyện'));
  assert.equal(other.at(-1).token,'Xin chào quý khách.');
  s.close();s2.close();
});

test('signed staging webhook declares ElevenLabs v4, both language voices and explicit Google failover; STT stable',async(t)=>{
  const {server,sockets}=createVercelServer({...env,TTS_VOICE_PROFILE:'elevenlabs-v4'},async function*(){yield 'Mèo Ly Ly';});
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async()=>{sockets.close();await new Promise(resolve=>server.close(resolve));});
  const params={CallSid:'CA123',From:'+15555550101'};
  const sig=twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN,origin+VERCEL_WEBHOOK,params);
  const res=await fetch('http://127.0.0.1:'+server.address().port+VERCEL_WEBHOOK,{method:'POST',body:new URLSearchParams(params),headers:{'x-twilio-signature':sig}});
  assert.equal(res.status,200);
  const xml=await res.text(), tag=xml.match(/<ConversationRelay\s[^>]+>/)[0];
  assert.match(tag,/ttsProvider="ElevenLabs"/);
  assert.match(tag,/voice="foH7s9fX31wFFH2yqrFa-v4"/);
  assert.match(tag,/events="speaker-events config-updated"/);
  assert.match(tag,/transcriptionProvider="Deepgram"/);
  assert.match(tag,/speechModel="nova-3-general"/);
  assert.match(tag,/transcriptionLanguage="multi"/);
  const [primary,backup]=xml.split('<Failover>');
  assert.equal((primary.match(/ttsProvider="ElevenLabs"/g)||[]).length,3);
  assert.match(backup,/code="vi-VN" ttsProvider="Google" voice="vi-VN-Chirp3-HD-Leda"/);
  assert.match(backup,/code="en-US" ttsProvider="Google" voice="en-US-Chirp3-HD-Leda"/);
  assert.equal(vercelSettings(env).ttsProvider,'Google');
});

test('signed ElevenLabs-preview WebSocket sends tagged Vietnamese scene and keeps subsequent choices intact',async t=>{
  const {WebSocket}=await import('ws');
  const contexts=[];
  const longVi='Một chú chim nhỏ sải cánh qua bầu trời trong trẻo. Dưới tán lá xanh mướt hiện ra một chiếc hồ lấp lánh. Quý khách hạ xuống cạnh một bông hoa màu tím và nghe chú ếch gợi ý lối đi. Một cơn gió mát làm cánh hoa rung nhẹ. Xa xa, chú cú đang đợi để dẫn mình qua thung lũng.';
  const longEn='A little bird spreads its wings through the clear sky. Under the green trees a sparkling lake appears. We land next to a purple flower and hear a frog suggest a path forward. A cool breeze gently shakes the petals. Far away an owl waits to guide us across the valley.';
  // Use the production-compatible signed server with only Gemini transport mocked.
  const {createLyLyServer}=await import('../src/server.js');
  const cfg=vercelSettings({...env,TTS_VOICE_PROFILE:'elevenlabs-v4'});
  const harness=createLyLyServer({...cfg,fetchImpl:async(_url,opts)=>{
    const ctx=JSON.parse(JSON.parse(opts.body).contents[0].parts[0].text);contexts.push(ctx);
    const result={intent:'advance',language:'vi',...(ctx.world.step===0?{delivery:'happy'}:{}),scene:{...scene(ctx.world.step===0),narration:pair(longVi,longEn)}};
    return new Response('data: '+JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(result)}]}}]})+'\n\n');
  }});
  harness.server.listen(0,'127.0.0.1');await once(harness.server,'listening');
  t.after(async()=>{for(const w of harness.sockets.clients)w.terminate();harness.sockets.close();await new Promise(resolve=>harness.server.close(resolve));});
  const ws=new WebSocket('ws://127.0.0.1:'+harness.server.address().port+cfg.relayPath,{headers:{'x-twilio-signature':twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN,'wss://lyly.example.com'+cfg.relayPath,{})}});
  await once(ws,'open');
  let m=once(ws,'message'); ws.send(JSON.stringify(setup)); await m;
  m=once(ws,'message');ws.send(JSON.stringify(prompt('Em kể giọng vui tươi về chú chim nhé')));
  let reply=JSON.parse((await m)[0]); assert.match(reply.token,/^\[cheerful\]/);assert.match(reply.token,/chú chim nhỏ sải cánh/);assert.equal(reply.last,true);
  m=once(ws,'message');ws.send(JSON.stringify(prompt('Anh chọn số 1')));
  reply=JSON.parse((await m)[0]);assert.match(reply.token,/^\[cheerful\]/);assert.equal(contexts[1].selectedChoice,1);assert.equal(contexts[1].world.step,1);
  ws.close();await once(ws,'close');
});

const trialVoice={vi:'vi-VN-Chirp3-HD-Leda',en:'en-US-Chirp3-HD-Leda'};
const event=(code,ttsProvider,voice)=>({type:'info',name:'configUpdated',value:{language:[{code,ttsProvider,voice}]}});
test('per-call opt-in starts on Leda, waits for actual active voice event, switches tone, resets without using story turns',async()=>{
  const sent=[],timings=[];let turns=0;
  const s=createSession({voiceTrial:trialVoice,send:m=>sent.push(m),onTiming:(a,b)=>timings.push([a,b]),async *respond(){turns++;yield {delivery:'whisper'};yield 'Ánh trăng rơi trên hồ.';}});
  await s.onMessage(setup);await s.onMessage(prompt('Ly Ly thử giọng mới'));
  assert.equal(turns,0);
  assert.deepEqual(sent.at(-1),{type:'config',language:[{code:'vi-VN',ttsProvider:'ElevenLabs',voice:DEFAULT_EMOTIVE_VOICE},{code:'en-US',ttsProvider:'ElevenLabs',voice:DEFAULT_EMOTIVE_VOICE}]});
  const n=sent.length;
  await s.onMessage(event('vi-VN','google',trialVoice.vi));
  assert.equal(sent.length,n);
  await s.onMessage(event('vi-VN','elevenlabs',DEFAULT_EMOTIVE_VOICE));
  assert.match(sent.at(-1).token,/đã bật giọng thử mới/);
  assert.ok(timings.some(([a])=>a==='voice_trial_confirmed'));
  await s.onMessage(prompt('Kể chuyện bằng giọng thì thầm'));
  assert.match(sent.at(-1).token,/^\[whispering\] Ánh trăng/);
  assert.equal(turns,1);
  await s.onMessage(prompt('Ly Ly trở về giọng cũ'));
  assert.deepEqual(sent.at(-1),{type:'config',language:[{code:'vi-VN',ttsProvider:'Google',voice:trialVoice.vi},{code:'en-US',ttsProvider:'Google',voice:trialVoice.en}]});
  await s.onMessage(event('vi-VN','google',trialVoice.vi));
  assert.match(sent.at(-1).token,/đã trở về giọng cũ/);
  await s.onMessage(prompt('Kể tiếp đi'));
  assert.equal(sent.at(-1).token,'Ánh trăng rơi trên hồ.');assert.equal(turns,2);s.close();
});

test('trial config error requests safe restoration, no mood tag emitted or model turn without acknowledgement',async()=>{
  const sent=[];let turns=0;
  const s=createSession({voiceTrial:trialVoice,send:m=>sent.push(m),onError(){},async *respond(){turns++;yield 'Mưa rơi.';}});
  await s.onMessage(setup);await s.onMessage(prompt('Thử giọng mới'));
  await s.onMessage({type:'error',description:'Invalid provider voice combination'});
  assert.equal(sent.at(-1).language[0].ttsProvider,'Google');
  await s.onMessage(event('vi-VN','google',trialVoice.vi));
  assert.match(sent.at(-1).token,/trở về giọng cũ/);
  assert.equal(turns,0);
  assert.ok(!sent.some(m=>m.type==='text'&&/\[/.test(m.token)));
  s.close();
});

test('trial timeout never claims a switch when configUpdated was absent; ordinary requests do not opt in',async()=>{
  const sent=[];let turns=0;
  const s=createSession({voiceTrial:trialVoice,trialTimeoutMs:12,send:m=>sent.push(m),async *respond(){turns++;yield 'Dạ, em kể tiếp.';}});
  await s.onMessage(setup);
  await s.onMessage(prompt('Nhân vật trong truyện nói thử giọng mới đi'));
  assert.equal(turns,1);assert.ok(!sent.some(x=>x.type==='config'));
  await s.onMessage(prompt('Thử giọng mới'));
  await new Promise(r=>setTimeout(r,50));
  assert.equal(sent.filter(x=>x.type==='config').length,2);
  assert.match(sent.at(-1).token,/chưa xác nhận được/);
  assert.ok(!sent.some(x=>x.type==='text'&&/đã bật giọng thử mới/.test(x.token)));
  s.close();
});

test('voice trial is contained to one call and configurable off, no default provider change',async()=>{
  const a=[],b=[];
  const first=createSession({voiceTrial:trialVoice,send:m=>a.push(m),async *respond(){yield {delivery:'happy'};yield 'Vui quá!';}});
  const second=createSession({voiceTrial:trialVoice,send:m=>b.push(m),async *respond(){yield {delivery:'happy'};yield 'Vui quá!';}});
  await first.onMessage(setup);await second.onMessage(setup);
  await first.onMessage(prompt('Thử giọng mới'));await first.onMessage(event('vi-VN','elevenlabs',DEFAULT_EMOTIVE_VOICE));
  await first.onMessage(prompt('Kể vui'));
  await second.onMessage(prompt('Kể vui'));
  assert.match(a.at(-1).token,/^\[cheerful\]/);assert.equal(b.at(-1).token,'Vui quá!');
  assert.equal(vercelSettings(env).voiceTrial,false);assert.equal(vercelSettings(env).ttsProvider,'Google');
  assert.equal(vercelSettings({...env,TTS_VOICE_TRIAL_ENABLED:'true'}).voiceTrial,true);
  assert.equal(vercelSettings({...env,TTS_VOICE_TRIAL_ENABLED:'false'}).voiceTrial,false);
  first.close();second.close();
});

test('provider failure after successful trial restores original Google voice and future speech safely',async()=>{
  const sent=[];const s=createSession({voiceTrial:trialVoice,send:m=>sent.push(m),onError(){},async *respond(){yield {delivery:'sad'};yield 'Chú chim buồn.';}});
  await s.onMessage(setup);await s.onMessage(prompt('Thử giọng mới'));await s.onMessage(event('vi-VN','elevenlabs',DEFAULT_EMOTIVE_VOICE));
  await s.onMessage(prompt('Kể buồn'));assert.match(sent.at(-1).token,/^\[sad\]/);
  await s.onMessage({type:'error',description:'TTS conversion error code 64112'});
  assert.equal(sent.at(-1).language[0].ttsProvider,'Google');
  await s.onMessage(event('vi-VN','google',trialVoice.vi));
  await s.onMessage(prompt('Kể tiếp'));assert.equal(sent.at(-1).token,'Chú chim buồn.');
  s.close();
});

test('signed production-compatible Leda webhook enables config event and only explicit test request changes provider',async t=>{
  const {WebSocket}=await import('ws');
  const cfg=vercelSettings({...env,TTS_VOICE_TRIAL_ENABLED:'true'});
  const {createLyLyServer}=await import('../src/server.js');
  let modelTurns=0;
  const {server,sockets}=createLyLyServer(cfg,async function*(){modelTurns++;yield {delivery:'happy'};yield 'Dạ, vui quá ạ!';});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{for(const w of sockets.clients)w.terminate();sockets.close();await new Promise(resolve=>server.close(resolve));});
  const local='http://127.0.0.1:'+server.address().port;
  const params={CallSid:'CA123',From:'+15555550101'};
  const res=await fetch(local+VERCEL_WEBHOOK,{method:'POST',body:new URLSearchParams(params),headers:{'x-twilio-signature':twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN,origin+VERCEL_WEBHOOK,params)}});
  const xml=await res.text();assert.equal(res.status,200);
  assert.match(xml,/ttsProvider="Google" voice="vi-VN-Chirp3-HD-Leda"/);
  assert.match(xml,/events="speaker-events config-updated"/);
  assert.doesNotMatch(xml,/<Failover>|ttsProvider="ElevenLabs"/);
  const ws=new WebSocket(local.replace(/^http:/,'ws:')+cfg.relayPath,{headers:{'x-twilio-signature':twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN,'wss://lyly.example.com'+cfg.relayPath,{})}});
  await once(ws,'open');
  let pending=once(ws,'message');ws.send(JSON.stringify(setup));await pending;
  pending=once(ws,'message');ws.send(JSON.stringify(prompt('Kể chuyện vui')));assert.equal(JSON.parse((await pending)[0]).token,'Dạ, vui quá ạ!');
  pending=once(ws,'message');ws.send(JSON.stringify(prompt('Ly Ly thử giọng mới')));const config=JSON.parse((await pending)[0]);
  assert.equal(config.type,'config');assert.equal(config.language[0].voice,DEFAULT_EMOTIVE_VOICE);assert.equal(modelTurns,1);
  pending=once(ws,'message');ws.send(JSON.stringify(event('vi-VN','elevenlabs',DEFAULT_EMOTIVE_VOICE)));assert.match(JSON.parse((await pending)[0]).token,/đã bật giọng thử mới/);
  pending=once(ws,'message');ws.send(JSON.stringify(prompt('Kể thêm đi')));assert.match(JSON.parse((await pending)[0]).token,/^\[cheerful\]/);
  ws.close();await once(ws,'close');
});

test('production Leda never switches provider for trial command and preserves expressive wording without tags',async()=>{
  const sent=[],ctxs=[];
  const respond=createAdventureResponder({interpret:async(text,signal,ctx)=>{
    ctxs.push(ctx);
    if(ctx.world.step===0)return {intent:'advance',language:'vi',delivery:'whisper',scene:scene(true)};
    if(text==='Đổi sang giọng buồn nhé')return {intent:'delivery',language:'vi',delivery:'sad'};
    if(text==='Kể lại bằng giọng vui nhé')return {intent:'repeat',language:'vi',delivery:'happy',
      deliveryReplay:pair('Ôi, thật vui biết bao! Chiếc đèn soi sáng lối rừng xanh thẳm. Mình nghe gió qua kẽ lá và thấy chú cú đang đợi bên hồ.','How wonderful! The lantern lights the green trail. We hear the wind through the leaves and see the owl waiting by the lake.')};
    return {intent:'advance',language:'vi',scene:scene()};
  }});
  const s=createSession({send:m=>sent.push(m),respond});
  await s.onMessage(setup);sent.length=0;
  const say=async(text)=>{await s.onMessage(prompt(text));return sent.at(-1).token;};
  assert.match(await say('Ly Ly thử giọng mới'),/giữ giọng Ly Ly cũ/);
  assert.equal(ctxs.length,0);assert.ok(!sent.some(m=>m.type==='config'));
  assert.match(await say('Kể chuyện thì thầm về rừng'),/Khu rừng cổ tích/);
  assert.equal(ctxs[0].expressiveVoice,false);
  assert.match(await say('Đổi sang giọng buồn nhé'),/dịu dàng, chậm rãi và sâu lắng/);
  assert.match(await say('Kể lại bằng giọng vui nhé'),/Ôi, thật vui biết bao!/);
  await say('Anh chọn số 1');
  assert.deepEqual(ctxs.map(x=>x.world.step),[0,1,1,1]);assert.equal(ctxs.at(-1).selectedChoice,1);
  assert.ok(!sent.some(m=>m.type==='config'||m.type==='text'&&/\[|<prosody/i.test(m.token)));
  s.close();
});

test('invalid retelling does not change story, and Gemini prompt sets truthful Leda style controls',async()=>{
  let req;
  const interpreter=createAdventureInterpreter({apiKey:'fake',model:'gemini-3.5-flash-lite',fetchImpl:async(_url,opt)=>{
    req=JSON.parse(opt.body);
    return new Response('data: '+JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify({intent:'delivery',language:'vi',delivery:'sad'})}]}}]})+'\n\n');
  }});
  await interpreter('Em kể buồn đi nhé',new AbortController().signal,{world:{step:1},currentDelivery:'natural',expressiveVoice:false});
  assert.match(req.systemInstruction.parts[0].text,/never promise literal whispering/);
  assert.match(req.systemInstruction.parts[0].text,/Vietnamese tonal marks/);
  assert.equal(JSON.parse(req.contents[0].parts[0].text).expressiveVoice,false);
  assert.ok(req.generationConfig.responseSchema.properties.deliveryReplay);
  const out=[];
  const responder=createAdventureResponder({interpret:async(text,_signal,ctx)=>ctx.world.step===0
    ? {intent:'advance',language:'vi',scene:scene(true)}
    : {intent:'repeat',language:'vi',delivery:'calm',deliveryReplay:pair('<prosody>bad</prosody>','invalid')}});
  const s=createSession({send:m=>out.push(m),respond:responder});
  await s.onMessage(setup);await s.onMessage(prompt('Kể chuyện'));
  await s.onMessage(prompt('Kể lại bình tĩnh hơn'));
  assert.match(out.at(-1).token,/Mình nghe gió thì thầm qua kẽ lá/);
  assert.doesNotMatch(out.at(-1).token,/prosody/);s.close();
});
