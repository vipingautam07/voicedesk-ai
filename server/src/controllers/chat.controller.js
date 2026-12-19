import { createSpeech } from '../services/agents.js';
import { runChat, collectChat } from '../services/chat-core.js';
import { addFeedback } from '../services/handoff.js';
import { resolveCredentials } from '../services/config.js';

function validate(req, res) {
  const creds = resolveCredentials(req.body);
  if (!req.body.query?.trim()) { res.status(400).json({ error: 'Enter a question first.' }); return null; }
  if (!creds.qdrantUrl || !creds.qdrantApiKey || !creds.openaiApiKey) { res.status(400).json({ error: 'Missing Qdrant or OpenAI credentials. Initialize the system first.' }); return null; }
  return creds;
}

/** Streams the reply as Server-Sent Events: meta -> delta* -> done (or error). */
export async function streamChat(req, res) {
  const creds = validate(req, res);
  if (!creds) return;
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  let closed = false;
  res.on('close', () => { closed = true; });
  const send = (event, data) => { if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  try {
    for await (const { type, ...data } of runChat({ tenantId: req.tenantId, conversationId: req.body.conversationId, query: req.body.query, creds })) {
      if (closed) break; // client went away: stop pulling tokens
      send(type, data);
    }
  } catch (error) {
    console.error('[stream error]', error);
    send('error', { error: error?.message || 'Unexpected server error.' });
  } finally {
    res.end();
  }
}

/** Non-streaming JSON variant (kept for simple clients). */
export async function processChat(req, res, next) {
  try {
    const creds = validate(req, res);
    if (!creds) return;
    res.json({ status: 'success', ...(await collectChat({ tenantId: req.tenantId, conversationId: req.body.conversationId, query: req.body.query, creds })) });
  } catch (error) { next(error); }
}

/** Text -> MP3 as a binary response (no base64 inflation). Called after the text has streamed. */
export async function speak(req, res, next) {
  try {
    const { text, voice = 'coral' } = req.body;
    const { openaiApiKey } = resolveCredentials(req.body);
    if (!text?.trim()) return res.status(400).json({ error: 'No text to speak.' });
    if (text.length > 4000) return res.status(400).json({ error: 'Text is too long to speak (max 4000 characters).' });
    if (!openaiApiKey) return res.status(400).json({ error: 'Missing OpenAI credentials.' });
    const audio = await createSpeech({ apiKey: openaiApiKey, text, voice });
    res.type('audio/mpeg').send(audio);
  } catch (error) { next(error); }
}

export function submitFeedback(req, res) {
  const { conversationId, messageId, rating, comment = '' } = req.body;
  if (!['up', 'down'].includes(rating)) return res.status(400).json({ error: 'rating must be "up" or "down".' });
  addFeedback({ tenantId: req.tenantId, conversationId, messageId, rating, comment: String(comment).slice(0, 1000) });
  res.status(204).end();
}
