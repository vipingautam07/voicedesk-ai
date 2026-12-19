import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { createHmac } from 'node:crypto';

const search = vi.fn();
vi.mock('../src/services/embeddings.js', () => ({ getEmbeddingModel: async () => ({ queryEmbed: async () => [0.1, 0.2] }) }));
vi.mock('../src/services/qdrant.js', () => ({ createQdrantClient: () => ({}), searchQdrant: (...a) => search(...a), ensureCollection: vi.fn() }));
vi.mock('../src/services/agents.js', () => ({
  HANDOFF_TEXT: 'handoff-text',
  NO_ANSWER_TEXT: 'no-answer-text',
  rewriteQuery: async ({ query }) => query,
  streamAnswer: async function* () { yield 'Hello '; yield 'world.'; },
  createSpeech: async () => Buffer.from('mp3'),
}));

const { collectChat, runChat } = await import('../src/services/chat-core.js');
const { listHandoffs, wantsHuman } = await import('../src/services/handoff.js');
const { getHistory } = await import('../src/services/conversations.js');
const { default: app } = await import('../src/app.js');

const creds = { openaiApiKey: 'k', qdrantUrl: 'http://q', qdrantApiKey: 'k' };
let n = 0;
const convo = () => `c${++n}`;

describe('chat core', () => {
  beforeEach(() => search.mockReset());

  it('streams deltas then a done event with sources, and records history', async () => {
    search.mockResolvedValue([{ score: 0.9, payload: { url: 'https://d/x', content: 'x' } }]);
    const conversationId = convo();
    const events = [];
    for await (const e of runChat({ tenantId: 't1', conversationId, query: 'How?', creds })) events.push(e);
    expect(events.map((e) => e.type)).toEqual(['meta', 'delta', 'delta', 'done']);
    const done = events.at(-1);
    expect(done.answer).toBe('Hello world.');
    expect(done.sources).toEqual(['https://d/x']);
    expect(done.needsHandoff).toBe(false);
    expect(getHistory('t1', conversationId)).toHaveLength(2);
  });

  it('opens one handoff ticket (deduped) when nothing relevant is found', async () => {
    search.mockResolvedValue([]);
    const conversationId = convo();
    const a = await collectChat({ tenantId: 't2', conversationId, query: 'obscure', creds });
    const b = await collectChat({ tenantId: 't2', conversationId, query: 'obscure again', creds });
    expect(a.answer).toBe('no-answer-text');
    expect(a.needsHandoff).toBe(true);
    expect(b.handoffId).toBe(a.handoffId);
    expect(listHandoffs('t2', 'open')).toHaveLength(1);
  });

  it('skips retrieval when the user asks for a person', async () => {
    const done = await collectChat({ tenantId: 't3', conversationId: convo(), query: 'I want to talk to a human', creds });
    expect(search).not.toHaveBeenCalled();
    expect(done.answer).toBe('handoff-text');
    expect(done.handoffId).toBeTruthy();
  });

  it('wantsHuman does not fire on ordinary questions', () => {
    expect(wantsHuman('How do I talk to the API?')).toBe(false);
    expect(wantsHuman('please transfer me to an agent')).toBe(true);
  });

  it('keeps tenants isolated for handoffs', async () => {
    await collectChat({ tenantId: 'iso-a', conversationId: convo(), query: 'talk to a human please', creds });
    expect(listHandoffs('iso-b')).toHaveLength(0);
  });
});

describe('HTTP layer', () => {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  afterAll(() => server.close());

  it('streams SSE events end to end', async () => {
    search.mockResolvedValue([{ score: 0.9, payload: { url: 'https://d/x', content: 'x' } }]);
    const res = await fetch(`${base}/chat/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'hi', ...creds }) });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const text = await res.text();
    expect([...text.matchAll(/^event: (\w+)/gm)].map((m) => m[1])).toEqual(['meta', 'delta', 'delta', 'done']);
  });

  it('rejects an invalid tenant id and a missing question', async () => {
    const bad = await fetch(`${base}/chat`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-tenant-id': '../evil' }, body: '{}' });
    expect(bad.status).toBe(400);
    const empty = await fetch(`${base}/chat/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: ' ', ...creds }) });
    expect(empty.status).toBe(400);
  });

  it('protects admin endpoints', async () => {
    delete process.env.ADMIN_API_KEY;
    expect((await fetch(`${base}/admin/handoffs`)).status).toBe(403);
    process.env.ADMIN_API_KEY = 'secret';
    expect((await fetch(`${base}/admin/handoffs`, { headers: { 'x-admin-key': 'nope' } })).status).toBe(401);
    expect((await fetch(`${base}/admin/handoffs`, { headers: { 'x-admin-key': 'secret' } })).status).toBe(200);
  });

  it('accepts a correctly signed Twilio webhook and rejects a bad one', async () => {
    process.env.TWILIO_AUTH_TOKEN = 'tok';
    process.env.PUBLIC_BASE_URL = 'https://example.com';
    process.env.OPENAI_API_KEY = 'k'; process.env.QDRANT_URL = 'http://q'; process.env.QDRANT_API_KEY = 'k';
    search.mockResolvedValue([{ score: 0.9, payload: { url: 'https://d/x', content: 'x' } }]);
    const params = { Body: 'hello', From: 'whatsapp:+100' };
    const sig = createHmac('sha1', 'tok').update('https://example.com/api/channels/twilio/whatsapp' + 'BodyhelloFromwhatsapp:+100').digest('base64');
    const post = (signature) => fetch(`${base}/channels/twilio/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature }, body: new URLSearchParams(params) });
    const ok = await post(sig);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain('Hello world.');
    expect((await post('bad')).status).toBe(403);
  });
});
