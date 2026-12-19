import { QdrantClient } from '@qdrant/js-client-rest';

export function createQdrantClient({ url, apiKey }) {
  if (!url || !apiKey) throw new Error('Qdrant URL and API key are required.');
  // SSRF guard: only http(s) URLs, and optionally only allow-listed hosts.
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error('Qdrant URL is not a valid URL.'); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Qdrant URL must use http or https.');
  const allowed = (process.env.QDRANT_ALLOWED_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean);
  if (allowed.length && !allowed.includes(parsed.hostname)) throw new Error('Qdrant host is not on the allow-list.');
  return new QdrantClient({ url, apiKey });
}

export async function ensureCollection(client, collectionName, vectorSize) {
  try {
    await client.getCollection(collectionName);
  } catch (error) {
    const status = error?.status ?? error?.response?.status;
    const message = String(error?.message || '').toLowerCase();
    if (status !== 404 && !message.includes('not found') && !message.includes('doesn\'t exist')) throw error;
    await client.createCollection(collectionName, {
      vectors: { size: vectorSize, distance: 'Cosine' },
    });
  }
  // Keyword indexes make tenant/url filtering fast; creating one again is a no-op.
  for (const field_name of ['tenant_id', 'url']) {
    await client.createPayloadIndex(collectionName, { field_name, field_schema: 'keyword', wait: true });
  }
}

/** Tenant-scoped vector search that drops weak matches below `scoreThreshold`. */
export async function searchQdrant(client, collectionName, vector, { limit = 3, tenantId = 'default', scoreThreshold } = {}) {
  const result = await client.query(collectionName, {
    query: vector,
    limit,
    with_payload: true,
    filter: { must: [{ key: 'tenant_id', match: { value: tenantId } }] },
    ...(scoreThreshold != null ? { score_threshold: scoreThreshold } : {}),
  });
  return result?.points || [];
}
