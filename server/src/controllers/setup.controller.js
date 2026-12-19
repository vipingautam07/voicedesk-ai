import { crawlDocumentation } from '../services/firecrawl.js';
import { getEmbeddingModel } from '../services/embeddings.js';
import { createQdrantClient, ensureCollection } from '../services/qdrant.js';
import { storeEmbeddings } from '../services/document-store.js';
import { createJob, getJob } from '../services/jobs.js';
import { resolveCredentials, settings } from '../services/config.js';

/** Starts ingestion as a background job and returns 202 + jobId immediately. */
export async function initializeSystem(req, res, next) {
  try {
    const creds = resolveCredentials(req.body);
    const { docUrl } = req.body;
    if (!creds.qdrantUrl || !creds.qdrantApiKey || !creds.firecrawlApiKey || !creds.openaiApiKey || !docUrl) {
      return res.status(400).json({ error: 'Please provide Qdrant URL, Qdrant API key, Firecrawl API key, OpenAI API key and documentation URL.' });
    }
    try { new URL(docUrl); } catch { return res.status(400).json({ error: 'Documentation URL is not a valid URL.' }); }
    const client = createQdrantClient({ url: creds.qdrantUrl, apiKey: creds.qdrantApiKey });
    const { collectionName, crawlLimit, chunkSize, chunkOverlap } = settings();
    const tenantId = req.tenantId;

    const job = createJob(tenantId, async (setStage) => {
      setStage('loading-model');
      const embedder = await getEmbeddingModel();
      const testVector = await embedder.queryEmbed('initialization check');
      setStage('preparing-collection');
      await ensureCollection(client, collectionName, testVector.length);
      setStage('crawling');
      const pages = await crawlDocumentation(creds.firecrawlApiKey, docUrl, crawlLimit);
      setStage('embedding');
      const storage = await storeEmbeddings(client, embedder, pages, collectionName, { tenantId, chunkSize, chunkOverlap });
      if (storage.stored === 0) throw new Error('Firecrawl returned no non-empty documentation pages. Check the URL and crawl permissions.');
      return {
        message: 'System initialized successfully.',
        pagesCrawled: pages.length,
        documentsStored: storage.stored,
        documentsSkipped: storage.skipped,
        chunksStored: storage.chunks,
        collectionName,
        tenantId,
        embeddingDimensions: testVector.length,
      };
    });
    res.status(202).json({ status: 'accepted', jobId: job.id });
  } catch (error) { next(error); }
}

export function getJobStatus(req, res) {
  const job = getJob(req.params.id, req.tenantId);
  if (!job) return res.status(404).json({ error: 'Job not found.' });
  const { id, status, stage, result, error } = job;
  res.json({ jobId: id, status, stage, result, error });
}
