import { vercelHealth } from '../src/vercel.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-LyLy-Release', 'npc-friendly-lang-20261224');
  const timeout = process.env.SPEECH_TIMEOUT_MS?.trim() || '850';
  if (timeout.toLowerCase() === 'auto' || /^(?:[6-9]\d\d|[1-4]\d{3}|5000)$/.test(timeout)) res.setHeader('X-LyLy-Speech-Timeout-Ms', timeout);
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false });
  }
  const status = vercelHealth(process.env);
  return res.status(status.ok ? 200 : 503).json(status);
}
