/**
 * Credential resolution. Server-side env vars always win. Browser-supplied keys are
 * only honoured while ALLOW_CLIENT_KEYS is not "false" (default: true, for local dev).
 * Set ALLOW_CLIENT_KEYS=false in production so secrets never travel in request bodies.
 */
const allowClientKeys = () => String(process.env.ALLOW_CLIENT_KEYS ?? 'true').toLowerCase() !== 'false';

export function resolveCredentials(body = {}) {
  const pick = (envName, bodyValue) => process.env[envName] || (allowClientKeys() ? bodyValue : '') || '';
  return {
    openaiApiKey: pick('OPENAI_API_KEY', body.openaiApiKey),
    firecrawlApiKey: pick('FIRECRAWL_API_KEY', body.firecrawlApiKey),
    qdrantUrl: pick('QDRANT_URL', body.qdrantUrl),
    qdrantApiKey: pick('QDRANT_API_KEY', body.qdrantApiKey),
  };
}

export const settings = () => ({
  collectionName: process.env.COLLECTION_NAME || 'docs_embeddings',
  topK: Number(process.env.TOP_K || 3),
  scoreThreshold: Number(process.env.SCORE_THRESHOLD || 0.5),
  crawlLimit: Number(process.env.CRAWL_LIMIT || 5),
  chunkSize: Number(process.env.CHUNK_SIZE || 1200),
  chunkOverlap: Number(process.env.CHUNK_OVERLAP || 200),
});
