// Google Chirp3-HD voices listed by Twilio for both vi-VN and en-US.
// Same voice persona on both languages; not the Gemini Live audio engine.
export const DEFAULT_TTS_VOICE = 'vi-VN-Chirp3-HD-Leda';
export const DEFAULT_ENGLISH_VOICE = 'en-US-Chirp3-HD-Leda';
// Twilio's published vi-VN ElevenLabs default; use the same speaker for English.
export const DEFAULT_EMOTIVE_VOICE = 'foH7s9fX31wFFH2yqrFa-v4';
export const DELIVERY_STYLES = Object.freeze(['natural','whisper','happy','sad','suspense','calm','excited','slow','fast']);
export const SCENE_MOODS = Object.freeze(['natural','calm','happy','sad','suspense','excited','whisper']);
export function isSceneMood(value) { return SCENE_MOODS.includes(value); }
const TAGS = Object.freeze({ whisper:'whispering', happy:'cheerful', sad:'sad', suspense:'suspenseful', calm:'calm', excited:'excited', slow:'slowly', fast:'briskly' });

// Deliberately explicit opt-in command: never infer consent to switch a live
// caller's voice provider just from plot text or an incidental emotion request.
export function trialCommand(text) {
  const t=String(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d').replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim().replace(/^lyly /,'ly ly ');
  const start=/^(?:ly ly(?: oi)? )?(?:(?:anh|chi|toi|minh|em) (?:muon )?)?(?:thu giong moi|bat giong thu nghiem|thu giong elevenlabs|try the new voice|try elevenlabs)(?: (?:nhe|nha|a|di|em|please)){0,3}$/;
  const stop=/^(?:ly ly(?: oi)? )?(?:tro ve giong cu|doi ve giong cu|dung thu giong|ve giong leda|back to leda|stop voice trial)(?: (?:nhe|nha|a|di|em|please)){0,3}$/;
  return start.test(t)?'start':stop.test(t)?'stop':undefined;
}
export function isDelivery(value) { return DELIVERY_STYLES.includes(value); }
// Only server-created tags can reach the TTS provider; never forward model/user tags.
export function plainSpokenText(text) {
  return String(text).replace(/\[[^\]\r\n]*\]/gu,'').replace(/\[|\]/gu,'').replace(/<[^>\r\n]*>/gu,'');
}
export function renderDelivery(text, style, expressive) {
  const plain = plainSpokenText(text);
  if (!expressive || !isDelivery(style) || !Object.hasOwn(TAGS,style) || !plain.trim()) return plain;
  const tag = '[' + TAGS[style] + '] ';
  // For long passages, refresh the pacing/tone at natural sentence boundaries.
  // Do not use a trailing reset tag, SSML, or arbitrary model-provided instructions.
  return tag + plain.replace(/([.!?…]+\s+)(?=\p{L})/gu, '$1' + tag);
}

export function voiceSettings(env = {}) {
  const profile = String(env.TTS_VOICE_PROFILE ?? '').trim().toLowerCase() || 'leda';
  if (profile === 'elevenlabs-v4') {
    const voiceId = String(env.ELEVENLABS_VOICE_ID ?? '').trim() || DEFAULT_EMOTIVE_VOICE.slice(0,-3);
    if (!/^[A-Za-z0-9]{20}$/.test(voiceId)) throw new Error('invalid ELEVENLABS_VOICE_ID');
    return { ttsVoice:voiceId+'-v4', englishVoice:voiceId+'-v4', voiceProfile:profile, ttsProvider:'ElevenLabs', expressive:true };
  }
  if (profile === 'legacy') return { ttsVoice:'vi-VN-Wavenet-A', englishVoice:'en-US-Wavenet-F', voiceProfile:profile, ttsProvider:'Google', expressive:false };
  if (profile === 'custom') {
    const ttsVoice = String(env.TTS_VOICE ?? '').trim();
    const englishVoice = String(env.TTS_EN_VOICE ?? '').trim() || DEFAULT_ENGLISH_VOICE;
    if (![ttsVoice,englishVoice].every(v=>/^[a-zA-Z0-9_-]{3,64}$/.test(v))) throw new Error('invalid TTS voice');
    return { ttsVoice,englishVoice,voiceProfile:profile, ttsProvider:'Google', expressive:false };
  }
  const names = { kore:'Kore', leda:'Leda', aoede:'Aoede', zephyr:'Zephyr' };
  const name = names[profile];
  if (!Object.hasOwn(names,profile)) throw new Error('invalid TTS_VOICE_PROFILE');
  return { ttsVoice:'vi-VN-Chirp3-HD-'+name, englishVoice:'en-US-Chirp3-HD-'+name, voiceProfile:profile, ttsProvider:'Google', expressive:false };
}
