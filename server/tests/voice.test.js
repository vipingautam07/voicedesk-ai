import { describe, it, expect, vi, afterAll } from 'vitest';
import http from 'node:http';
import { WebSocket } from 'ws';
import { linearToMulaw, mulawToLinear, PcmToMulawConverter, SentenceSplitter, cleanForSpeech } from '../src/services/audio.js';
import { VoiceSession } from '../src/services/voice-session.js';

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const pcm = (n) => { const b = Buffer.alloc(n * 2); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(i / 5)), i * 2); return b; };

describe('audio helpers', () => {
  it('mu-law round-trips within quantisation error', () => {
    for (const s of [0, 100, -100, 1000, -5000, 20000, -32000]) {
      const back = mulawToLinear(linearToMulaw(s));
      expect(Math.abs(back - s)).toBeLessThan(Math.max(64, Math.abs(s) * 0.07));
    }
  });
  it('converter downsamples 3:1 and survives chunk boundaries mid-group', () => {
    const input = pcm(300);
    const whole = new PcmToMulawConverter().push(input);
    const split = new PcmToMulawConverter();
    const parts = Buffer.concat([split.push(input.subarray(0, 7)), split.push(input.subarray(7, 101)), split.push(input.subarray(101))]);
    expect(whole.length).toBe(100);
    expect(parts.equals(whole)).toBe(true);
  });
  it('splits streamed text into sentences without cutting short fragments', () => {
    const sp = new SentenceSplitter(10);
    expect(sp.push('Go to settings. Then ')).toEqual(['Go to settings.']);
    expect(sp.push('pick Billing. Done')).toEqual(['Then pick Billing.']);
    expect(sp.flush()).toEqual(['Done']);
  });
  it('strips markdown, code and URLs for speech', () => {
    expect(cleanForSpeech('**Open** [the docs](https://x.com/a) or see https://x.com/b.\n- `npm i`')).toBe('Open the docs or see npm i');
  });
});

function makeSession(chatEvents, { transfer } = {}) {
  const sent = [];
  const stt = { sendAudio: vi.fn(), close: vi.fn() };
  let handlers;
  const speak = vi.fn(async function* (text) { yield pcm(600); });
  const session = new VoiceSession({
    tenantId: 't', callSid: 'CA1', creds: {}, send: (m) => sent.push(m), speak, transferCall: transfer,
    createStt: (h) => { handlers = h; return stt; },
    chat: async function* () { for (const e of chatEvents) { await tick(2); yield e; } },
    onEnd: vi.fn(),
  });
  session.start({ streamSid: 'MZ1' });
  return { session, sent, stt, speak, handlers: () => handlers };
}
const answer = (needsHandoff = false) => [
  { type: 'meta' },
  { type: 'delta', text: 'Open the settings page and choose Security. ' },
  { type: 'delta', text: 'Then select the reset password option. ' },
  { type: 'done', needsHandoff },
];

describe('VoiceSession', () => {
  it('forwards caller audio to STT and speaks each sentence as media frames, then marks the turn', async () => {
    const { session, sent, stt, speak, handlers } = makeSession(answer());
    session.handleMedia('AAAA');
    expect(stt.sendAudio).toHaveBeenCalledWith('AAAA');
    handlers().onTranscript('how do I reset my password');
    await tick(80);
    expect(speak).toHaveBeenCalledTimes(2);
    expect(sent.filter((m) => m.event === 'media').length).toBe(2);
    expect(sent.at(-1)).toMatchObject({ event: 'mark', streamSid: 'MZ1' });
    session.stop();
  });

  it('ignores noise-length transcripts', async () => {
    const { session, sent, handlers } = makeSession(answer());
    handlers().onTranscript(' ');
    handlers().onTranscript('a');
    await tick(30);
    expect(sent).toHaveLength(0);
    session.stop();
  });

  it('barge-in clears Twilio playback and drops the rest of the old turn', async () => {
    const { session, sent, speak, handlers } = makeSession(answer());
    handlers().onTranscript('first question');
    await tick(5);
    handlers().onSpeechStart(); // caller talks over the bot
    expect(sent.some((m) => m.event === 'clear')).toBe(true);
    const mediaBefore = sent.filter((m) => m.event === 'media').length;
    await tick(80);
    expect(sent.filter((m) => m.event === 'media').length).toBe(mediaBefore); // nothing more spoken
    expect(sent.some((m) => m.event === 'mark')).toBe(false);
    session.stop();
  });

  it('a new transcript replaces the previous turn', async () => {
    const { session, sent, speak, handlers } = makeSession(answer());
    handlers().onTranscript('question one');
    await tick(5);
    handlers().onTranscript('question two');
    await tick(100);
    expect(sent.filter((m) => m.event === 'mark')).toHaveLength(1); // only the second turn completes
    session.stop();
  });

  it('transfers to a human only after the handoff message has finished playing', async () => {
    const transfer = vi.fn(async () => {});
    const { session, sent, handlers } = makeSession(answer(true), { transfer });
    handlers().onTranscript('I want a human');
    await tick(80);
    const mark = sent.find((m) => m.event === 'mark');
    expect(mark.mark.name).toMatch(/^handoff-/);
    expect(transfer).not.toHaveBeenCalled();
    session.handleMark(mark.mark.name); // Twilio echoes the mark when playback ends
    expect(transfer).toHaveBeenCalledWith('CA1');
    session.stop();
  });

  it('apologises out loud if the pipeline throws', async () => {
    const sent = [];
    const speak = vi.fn(async function* () { yield pcm(600); });
    let handlers;
    const session = new VoiceSession({ tenantId: 't', callSid: 'C', creds: {}, send: (m) => sent.push(m), speak, createStt: (h) => { handlers = h; return { sendAudio() {}, close() {} }; }, chat: async function* () { throw new Error('boom'); }, onEnd() {} });
    session.start({ streamSid: 'S' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    handlers.onTranscript('hello there');
    await tick(40);
    expect(speak).toHaveBeenCalledWith(expect.stringContaining('Sorry'), expect.anything());
    session.stop();
  });
});

describe('Twilio voice endpoints', () => {
  process.env.TWILIO_AUTH_TOKEN = 'tok';
  process.env.PUBLIC_BASE_URL = 'https://example.com';
  process.env.OPENAI_API_KEY = 'k'; process.env.QDRANT_URL = 'http://q'; process.env.QDRANT_API_KEY = 'k';
  const fakeSessions = [];
  let server, base, wsBase;
  const ready = (async () => {
    const { default: app } = await import('../src/app.js');
    const { attachVoiceServer } = await import('../src/channels/twilio-voice.js');
    server = http.createServer(app);
    attachVoiceServer(server, { createSession: (o) => { const s = { opts: o, start: vi.fn(), handleMedia: vi.fn(), handleMark: vi.fn(), stop: vi.fn() }; fakeSessions.push(s); return s; } });
    await new Promise((r) => server.listen(0, r));
    base = `http://127.0.0.1:${server.address().port}`;
    wsBase = `ws://127.0.0.1:${server.address().port}`;
  })();
  afterAll(() => server?.close());

  async function webhook(sigOk = true) {
    const { createHmac } = await import('node:crypto');
    const params = { CallSid: 'CAabc', To: '+15550001' };
    const data = Object.keys(params).sort().reduce((a, k) => a + k + params[k], 'https://example.com/api/channels/twilio/voice');
    const sig = sigOk ? createHmac('sha1', 'tok').update(data).digest('base64') : 'bad';
    return fetch(`${base}/api/channels/twilio/voice`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sig }, body: new URLSearchParams(params) });
  }

  it('rejects unsigned webhooks and returns stream TwiML for signed ones', async () => {
    await ready;
    expect((await webhook(false)).status).toBe(403);
    const ok = await webhook(true);
    const xml = await ok.text();
    expect(xml).toContain('<Stream url="wss://example.com/api/voice/stream">');
    expect(xml).toMatch(/name="token" value="\d+\.[0-9a-f]{64}"/);
  });

  const open = (path = '/api/voice/stream') => new Promise((resolve, reject) => { const ws = new WebSocket(`${wsBase}${path}`); ws.on('open', () => resolve(ws)); ws.on('error', reject); });
  const closed = (ws) => new Promise((r) => ws.on('close', (code) => r(code)));

  it('starts a session for a valid token and relays media; refuses a forged token', async () => {
    await ready;
    const xml = await (await webhook(true)).text();
    const token = /name="token" value="([^"]+)"/.exec(xml)[1];

    const good = await open();
    good.send(JSON.stringify({ event: 'start', start: { streamSid: 'MZ9', customParameters: { callSid: 'CAabc', tenant: 'default', token } } }));
    good.send(JSON.stringify({ event: 'media', media: { payload: 'QUJD' } }));
    await tick(50);
    expect(fakeSessions).toHaveLength(1);
    expect(fakeSessions[0].start).toHaveBeenCalledWith({ streamSid: 'MZ9' });
    expect(fakeSessions[0].handleMedia).toHaveBeenCalledWith('QUJD');
    good.close(); await tick(30);
    expect(fakeSessions[0].stop).toHaveBeenCalled();

    const bad = await open();
    const closing = closed(bad);
    bad.send(JSON.stringify({ event: 'start', start: { streamSid: 'X', customParameters: { callSid: 'CAabc', tenant: 'other-tenant', token } } })); // token bound to another tenant
    expect(await closing).toBe(1008);
    expect(fakeSessions).toHaveLength(1);
  });
});
