import { vercelHealth } from '../src/vercel.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-LyLy-Release', 'npc-open-story-20261224');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false });
  }
  const status = vercelHealth(process.env);
  return res.status(status.ok ? 200 : 503).json(status);
}
