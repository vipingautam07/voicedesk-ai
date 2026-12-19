import { createHmac, timingSafeEqual } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { validTwilioSignature } from './twilio-common.js';
import { VoiceSession } from '../services/voice-session.js';
import { createRealtimeStt } from '../services/realtime-stt.js';
import { createSpeechStream } from '../services/agents.js';
import { resolveCredentials } from '../services/config.js';

export const STREAM_PATH = '/api/voice/stream';
const TENANT_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const xml = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const DEFAULT_GREETING = 'Hello, you have reached automated support. This call may be recorded and is handled by an AI assistant. How can I help you today?';

/** Short-lived token binding a media stream to the call + tenant that the signed webhook approved. */
const tokenSecret = () => process.env.TWILIO_AUTH_TOKEN || '';
const sign = (callSid, tenant, exp) => createHmac('sha256', tokenSecret()).update(`${callSid}.${tenant}.${exp}`).digest('hex');
export function makeStreamToken(callSid, tenant, ttlSeconds = 60) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  return `${exp}.${sign(callSid, tenant, exp)}`;
}
export function verifyStreamToken(token, callSid, tenant) {
  const [exp, mac] = String(token || '').split('.');
  if (!tokenSecret() || !exp || !mac || Number(exp) < Date.now() / 1000) return false;
  const want = Buffer.from(sign(callSid, tenant, exp));
  const got = Buffer.from(mac);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Pick the tenant for a dialled number: TWILIO_TENANT_MAP='{"+15551234567":"acme"}', else TWILIO_TENANT_ID. */
export function tenantForNumber(to) {
  try {
    const mapped = JSON.parse(process.env.TWILIO_TENANT_MAP || '{}')[to];
    if (mapped && TENANT_RE.test(mapped)) return mapped;
  } catch { /* ignore a malformed map */ }
  return process.env.TWILIO_TENANT_ID || 'default';
}

/** Twilio calls this when someone dials the number. We greet, then open a bidirectional media stream. */
export function twilioVoiceWebhook(req, res) {
  res.type('text/xml');
  if (!validTwilioSignature(req)) return res.status(403).send('<Response><Reject/></Response>');
  const { openaiApiKey, qdrantUrl, qdrantApiKey } = resolveCredentials({});
  const base = (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
  if (!openaiApiKey || !qdrantUrl || !qdrantApiKey || !base) {
    console.error('[voice] server is missing OPENAI/QDRANT credentials or PUBLIC_BASE_URL');
    return res.send('<Response><Say>Sorry, this line is not available right now. Please try again later.</Say><Hangup/></Response>');
  }
  const callSid = String(req.body.CallSid || '');
  const tenant = tenantForNumber(req.body.To);
  const wsUrl = `${base.replace(/^http/, 'ws')}${STREAM_PATH}`;
  res.send(`<?xml version="1.0" encoding="UTF-8"?><Response>`
    + `<Say>${xml(process.env.VOICE_GREETING || DEFAULT_GREETING)}</Say>`
    + `<Connect><Stream url="${xml(wsUrl)}">`
    + `<Parameter name="callSid" value="${xml(callSid)}"/><Parameter name="tenant" value="${xml(tenant)}"/><Parameter name="token" value="${makeStreamToken(callSid, tenant)}"/>`
    + `</Stream></Connect><Say>Goodbye.</Say><Hangup/></Response>`);

    console.log('[Twilio voice webhook]', {
  method: req.method,
  originalUrl: req.originalUrl,
  publicBaseUrl: process.env.PUBLIC_BASE_URL,
  hasSignature: Boolean(req.get('x-twilio-signature')),
  hasAuthToken: Boolean(process.env.TWILIO_AUTH_TOKEN),
  bodyKeys: Object.keys(req.body || {}),
  callSid: req.body?.CallSid,
});
}

/** Redirects a live call to a human via Twilio's REST API (needs TWILIO_ACCOUNT_SID + HANDOFF_PHONE_NUMBER). */
export function makeTransferCall() {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, HANDOFF_PHONE_NUMBER: number } = process.env;
  if (!sid || !token || !number) return undefined;
  return async (callSid) => {
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls/${callSid}.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ Twiml: `<Response><Say>Connecting you now.</Say><Dial>${xml(number)}</Dial></Response>` }),
    });
    if (!response.ok) throw new Error(`Twilio transfer failed (${response.status})`);
  };
}

/** Adds the media-stream WebSocket endpoint to the HTTP server. `deps` lets tests inject fakes. */
export function attachVoiceServer(server, deps = {}) {
  const wss = new WebSocketServer({ noServer: true });
  const maxCalls = Number(process.env.MAX_CONCURRENT_CALLS || 20);
  let active = 0;

  server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url, 'http://x').pathname !== STREAM_PATH) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
  });

  wss.on('connection', (ws) => {
    let session = null;
    let counted = false;
    const send = (obj) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };
    const startTimeout = setTimeout(() => { if (!session) ws.close(1008, 'no start'); }, 10_000);

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (msg.event === 'start') {
        const p = msg.start?.customParameters || {};
        if (session || !verifyStreamToken(p.token, p.callSid, p.tenant) || !TENANT_RE.test(p.tenant || '')) return ws.close(1008, 'unauthorized');
        if (active >= maxCalls) return ws.close(1013, 'busy');
        active++; counted = true;
        const creds = resolveCredentials({});
        const makeSession = deps.createSession || ((o) => new VoiceSession(o));
        session = makeSession({
          tenantId: p.tenant, callSid: p.callSid, creds, send,
          createStt: deps.createStt || ((handlers) => createRealtimeStt({ apiKey: creds.openaiApiKey, ...handlers })),
          speak: deps.speak || ((text, { signal }) => createSpeechStream({ apiKey: creds.openaiApiKey, text, signal })),
          transferCall: deps.transferCall ?? makeTransferCall(),
          maxSeconds: Number(process.env.MAX_CALL_SECONDS || 900),
          onEnd: (reason) => { console.log(`[voice] ending call ${p.callSid}: ${reason}`); ws.close(); },
        });
        session.start({ streamSid: msg.start.streamSid });
      } else if (msg.event === 'media') session?.handleMedia(msg.media?.payload);
      else if (msg.event === 'mark') session?.handleMark(String(msg.mark?.name || ''));
      else if (msg.event === 'stop') ws.close();
    });
    ws.on('close', () => { clearTimeout(startTimeout); session?.stop(); if (counted) active--; });
    ws.on('error', (error) => console.error('[voice ws]', error?.message));
  });
  return wss;
}
