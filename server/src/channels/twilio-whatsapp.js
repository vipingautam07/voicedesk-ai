import { collectChat } from '../services/chat-core.js';
import { resolveCredentials } from '../services/config.js';
import { validTwilioSignature } from './twilio-common.js';

const xml = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const twiml = (text) => `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${xml(text)}</Message></Response>`;

/**
 * WhatsApp (via Twilio) adapter. Credentials and tenant come from the server env, since
 * end users on a phone channel never supply API keys.
 * Required env: TWILIO_AUTH_TOKEN, PUBLIC_BASE_URL, OPENAI_API_KEY, QDRANT_URL, QDRANT_API_KEY.
 * Optional: TWILIO_TENANT_ID (default "default").
 */
export async function twilioWhatsApp(req, res) {
  if (!validTwilioSignature(req)) return res.status(403).type('text/plain').send('Invalid signature');
  const text = String(req.body.Body || '').trim();
  const from = String(req.body.From || '');
  res.type('text/xml');
  if (!text || !from) return res.send(twiml('Please send a text question.'));
  try {
    const done = await collectChat({
      tenantId: process.env.TWILIO_TENANT_ID || 'default',
      conversationId: `wa:${from}`, // one conversation per phone number
      query: text,
      creds: resolveCredentials({}),
      channel: 'whatsapp',
    });
    const sources = done.sources.length ? `\n\nSources:\n${done.sources.slice(0, 2).join('\n')}` : '';
    res.send(twiml(`${done.answer}${sources}`));
  } catch (error) {
    console.error('[whatsapp error]', error);
    res.send(twiml('Sorry, something went wrong on our side. Please try again in a moment.'));
  }
}
