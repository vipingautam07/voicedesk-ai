import { timingSafeEqual } from 'node:crypto';

/** Protects operator endpoints (handoff queue, feedback). Disabled until ADMIN_API_KEY is set. */
export function adminAuth(req, res, next) {
  const expected = process.env.ADMIN_API_KEY;
  if (!expected) return res.status(403).json({ error: 'Admin endpoints are disabled. Set ADMIN_API_KEY on the server.' });
  const given = Buffer.from(String(req.get('x-admin-key') || ''));
  const want = Buffer.from(expected);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return res.status(401).json({ error: 'Invalid admin key.' });
  next();
}
