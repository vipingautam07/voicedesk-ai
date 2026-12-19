import { v5 as uuidv5 } from 'uuid';
import { embedDocuments } from './embeddings.js';
import { chunkText } from './chunker.js';

// Stable namespace reserved for this app. UUIDv5 gives the same point ID on every run.
const DOCUMENT_NAMESPACE = 'f7d9f63a-8c5a-4e51-8d1c-42b5a48c1d10';

export function getDocumentIdentity(page, { tenantId = 'default', chunkIndex = 0, chunk } = {}) {
  const url = String(page?.url || '').trim();
  const body = chunk ?? String(page?.content || '');
  return url ? `tenant:${tenantId}|url:${url}|chunk:${chunkIndex}` : `tenant:${tenantId}|content:${body}`;
}

/**
 * Chunk every page, embed the chunks, and upsert one point per chunk, tagged with its
 * tenant. Point IDs are deterministic, so re-crawling overwrites rather than duplicates.
 * Before upserting, previous chunks of each re-crawled URL are deleted so a page that
 * got shorter does not leave stale chunks behind. Blank pages are skipped.
 */
export async function storeEmbeddings(client, embedder, pages, collectionName, { tenantId = 'default', chunkSize, chunkOverlap, onProgress } = {}) {
  const validPages = (pages || []).filter((page) => String(page?.content || '').trim().length > 0);
  if (validPages.length === 0) return { stored: 0, skipped: (pages || []).length, chunks: 0 };

  const items = [];
  for (const page of validPages) {
    chunkText(page.content, { size: chunkSize, overlap: chunkOverlap }).forEach((chunk, chunkIndex, all) => {
      items.push({ page, chunk, chunkIndex, chunkCount: all.length });
    });
  }

  const vectors = await embedDocuments(embedder, items.map((item) => item.chunk));
  onProgress?.({ stage: 'embedded', chunks: items.length });

  const points = items.map(({ page, chunk, chunkIndex, chunkCount }, index) => ({
    id: uuidv5(getDocumentIdentity(page, { tenantId, chunkIndex, chunk }), DOCUMENT_NAMESPACE),
    vector: vectors[index],
    payload: {
      ...(page.metadata || {}),
      content: chunk,
      url: page.url || '',
      tenant_id: tenantId,
      chunk_index: chunkIndex,
      chunk_count: chunkCount,
    },
  }));

  const urls = [...new Set(validPages.map((page) => page.url).filter(Boolean))];
  for (const url of urls) {
    await client.delete(collectionName, {
      wait: true,
      filter: { must: [{ key: 'tenant_id', match: { value: tenantId } }, { key: 'url', match: { value: url } }] },
    });
  }
  await client.upsert(collectionName, { points, wait: true });
  return { stored: validPages.length, skipped: (pages || []).length - validPages.length, chunks: points.length };
}
