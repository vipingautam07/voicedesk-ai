import { createHmac, timingSafeEqual } from 'node:crypto';

/** Twilio signs url + sorted POST params with HMAC-SHA1. Reject anything that doesn't match. */
export function validTwilioSignature(req) {
  const token = process.env.TWILIO_AUTH_TOKEN;
  const url = `${(process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '')}${req.originalUrl}`;
  const reject = (reason) => {
    // Logs the reason only (never the token or signature) so mismatches are diagnosable.
    console.warn(`[twilio-signature] rejected: ${reason}. Verified URL=${url} params=${Object.keys(req.body || {}).length}`);
    return false;
  };
  if (!token) return reject('TWILIO_AUTH_TOKEN is not set');
  if (!process.env.PUBLIC_BASE_URL) return reject('PUBLIC_BASE_URL is not set');
  const data = Object.keys(req.body || {}).sort().reduce((acc, k) => acc + k + req.body[k], url);
  const expected = Buffer.from(createHmac('sha1', token).update(data).digest('base64'));
  const given = Buffer.from(String(req.get('x-twilio-signature') || ''));
  if (given.length === 0) return reject('no X-Twilio-Signature header (request did not come from Twilio)');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return reject('signature mismatch (token or URL differs from what Twilio signed)');
  return true;
}
