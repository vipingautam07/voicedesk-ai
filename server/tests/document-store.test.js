import { describe, it, expect, beforeEach, vi } from 'vitest';
import { storeEmbeddings } from '../src/services/document-store.js';

function page(url, content) {
  return { url, content, metadata: { title: 'Documentation' } };
}

function makeEmbedder() {
  return {
    embed: vi.fn(async function* (texts) {
      yield texts.map(() => [0.1, 0.2]);
    }),
  };
}

describe('Document upsert behavior', () => {
  let points;
  let client;
  let embedder;
  const store = (pages) => storeEmbeddings(client, embedder, pages, 'docs_embeddings');

  beforeEach(() => {
    points = new Map();
    client = {
      delete: vi.fn(async (_collectionName, { filter }) => {
        const want = Object.fromEntries(filter.must.map((c) => [c.key, c.match.value]));
        for (const [id, point] of points) if (point.payload.url === want.url && point.payload.tenant_id === want.tenant_id) points.delete(id);
      }),
      upsert: vi.fn(async (_collectionName, { points: incoming }) => {
        for (const point of incoming) points.set(point.id, point);
      }),
    };
    embedder = makeEmbedder();
  });

  it('repeated initialization does not duplicate document hits', async () => {
    const pages = [page('https://example.com/auth', 'Authentication docs'), page('https://example.com/jobs', 'Job docs')];
    await store(pages);
    const firstIds = new Set(points.keys());
    await store(pages);
    expect(points.size).toBe(2);
    expect(new Set(points.keys())).toEqual(firstIds);
  });

  it('changed source replaces its payload without stale neighbors', async () => {
    await store([page('https://example.com/auth', 'Old authentication method')]);
    const [originalId] = points.keys();
    await store([page('https://example.com/auth', 'Updated authentication method')]);
    expect([...points.keys()]).toEqual([originalId]);
    expect(points.get(originalId).payload.content).toBe('Updated authentication method');
  });

  it('missing URLs keep distinct content stable', async () => {
    const pages = [page('', 'First page'), page('', 'Second page')];
    await store(pages);
    await store(pages);
    expect(points.size).toBe(2);
    expect(new Set([...points.values()].map((point) => point.payload.content))).toEqual(new Set(['First page', 'Second page']));
  });

  it('blank pages do not use embedding or upsert requests', async () => {
    await store([page('https://example.com/empty', ' \n'), page('', '')]);
    expect(embedder.embed).not.toHaveBeenCalled();
    expect(client.upsert).not.toHaveBeenCalled();
  });

  it('splits long pages into tenant-tagged chunks', async () => {
    const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} about authentication.`).join(' ');
    const result = await storeEmbeddings(client, embedder, [page('https://example.com/long', long)], 'docs_embeddings', { tenantId: 'acme', chunkSize: 400, chunkOverlap: 50 });
    expect(result.chunks).toBeGreaterThan(1);
    expect(result.stored).toBe(1);
    expect([...points.values()].every((p) => p.payload.tenant_id === 'acme' && p.payload.url === 'https://example.com/long')).toBe(true);
  });

  it('removes stale chunks when a re-crawled page gets shorter', async () => {
    const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} about authentication.`).join(' ');
    const opts = { tenantId: 'acme', chunkSize: 400, chunkOverlap: 50 };
    await storeEmbeddings(client, embedder, [page('https://example.com/p', long)], 'c', opts);
    await storeEmbeddings(client, embedder, [page('https://example.com/p', 'Short now.')], 'c', opts);
    expect(points.size).toBe(1);
  });

  it('gives different tenants different point IDs for the same URL', async () => {
    await storeEmbeddings(client, embedder, [page('https://example.com/a', 'Same doc')], 'c', { tenantId: 'a' });
    await storeEmbeddings(client, embedder, [page('https://example.com/a', 'Same doc')], 'c', { tenantId: 'b' });
    expect(points.size).toBe(2);
  });
});
