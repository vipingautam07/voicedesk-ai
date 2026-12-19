import { EmbeddingModel, FlagEmbedding } from 'fastembed';

let modelPromise;

/** Load the same BGE-small-en-v1.5 family used by FastEmbed's Python default. */

const MODEL_MAP = {
  "BGESmallENV15": EmbeddingModel.BGESmallENV15,
  "BGESmallENV15Q": EmbeddingModel.BGESmallENV15Q,
};

export async function getEmbeddingModel({ modelName, cacheDir } = {}) {
  if (!modelPromise) {
    const requestedModel =
      modelName ||
      process.env.EMBEDDING_MODEL ||
      "BGESmallENV15";

    const selectedModel = MODEL_MAP[requestedModel];

    if (!selectedModel) {
      throw new Error(
        `Unsupported embedding model: ${requestedModel}. ` +
        `Supported models: ${Object.keys(MODEL_MAP).join(", ")}`
      );
    }

    modelPromise = FlagEmbedding.init({
      model: selectedModel,
      cacheDir: cacheDir || process.env.EMBEDDING_CACHE_DIR || "./model_cache",
      showDownloadProgress: true,
    }).catch((error) => {
      modelPromise = undefined;
      throw error;
    });
  }

  return modelPromise;
}

export async function embedDocuments(embedder, texts, batchSize = Number(process.env.EMBEDDING_BATCH_SIZE || 16)) {
  const vectors = [];
  // Prefer FastEmbed's passage-specific helper when present so document vectors
  // pair correctly with queryEmbed(); test doubles may expose only embed().
  const batches = embedder.passageEmbed
    ? embedder.passageEmbed(texts, batchSize)
    : embedder.embed(texts, batchSize);
  for await (const batch of batches) {
    for (const vector of batch) vectors.push(Array.from(vector));
  }
  if (vectors.length !== texts.length) {
    throw new Error(`Embedding count mismatch: expected ${texts.length}, received ${vectors.length}`);
  }
  return vectors;
}

export async function embedQuery(embedder, query) {
  return Array.from(await embedder.queryEmbed(query));
}

