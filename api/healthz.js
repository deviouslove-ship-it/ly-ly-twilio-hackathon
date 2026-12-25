import { vercelHealth } from '../src/vercel.js';
import { recognitionSettings } from '../src/recognition.js';
import { voiceSettings } from '../src/voice.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-LyLy-Release', 'npc-leda-auto-scene-20261225');
  try {
    const config = recognitionSettings(process.env);
    res.setHeader('X-LyLy-Speech-Timeout-Ms',config.speechTimeout);
    res.setHeader('X-LyLy-Turn-Detection', String(config.turnDetection));
  } catch { /* health validation below reports invalid settings */ }
  try {
    const voices = voiceSettings(process.env);
    res.setHeader('X-LyLy-TTS-Voice-VI',voices.ttsVoice);
    res.setHeader('X-LyLy-TTS-Voice-EN',voices.englishVoice);
    res.setHeader('X-LyLy-TTS-Profile',voices.voiceProfile);
    res.setHeader('X-LyLy-TTS-Provider', voices.ttsProvider);
    res.setHeader('X-LyLy-Emotive-TTS', String(voices.expressive));
    res.setHeader('X-LyLy-Voice-Trial', String(voices.ttsProvider === 'Google' && String(process.env.TTS_VOICE_TRIAL_ENABLED ?? 'false').toLowerCase() === 'true'));
  } catch { /* health validation below reports invalid settings */ }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false });
  }
  const status = vercelHealth(process.env);
  return res.status(status.ok ? 200 : 503).json(status);
}
