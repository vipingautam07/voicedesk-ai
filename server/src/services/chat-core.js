import { randomUUID } from 'node:crypto';
import { getEmbeddingModel } from './embeddings.js';
import { createQdrantClient, searchQdrant } from './qdrant.js';
import { streamAnswer, rewriteQuery, NO_ANSWER_TEXT, HANDOFF_TEXT } from './agents.js';
import { getHistory, appendTurn, newConversationId } from './conversations.js';
import { requestHandoff, wantsHuman } from './handoff.js';
import { settings } from './config.js';

/**
 * Channel-agnostic chat pipeline. Every channel (web SSE, WhatsApp, voice later) calls
 * runChat() and renders the events however it likes:
 *   { type:'meta',  conversationId, messageId }
 *   { type:'delta', text }
 *   { type:'done',  answer, answered, needsHandoff, handoffId, sources, queryDetails }
 */
export async function* runChat({ tenantId, conversationId = newConversationId(), query, creds, channel = 'web' }) {
  const question = String(query || '').trim();
  const messageId = randomUUID();
  yield { type: 'meta', conversationId, messageId };

  const finish = (answer, extra = {}) => {
    appendTurn(tenantId, conversationId, { role: 'user', text: question });
    appendTurn(tenantId, conversationId, { role: 'assistant', text: answer });
    return { type: 'done', messageId, conversationId, answer, answered: true, needsHandoff: false, handoffId: null, sources: [], queryDetails: {}, ...extra };
  };

  // 1. Explicit request for a person: skip retrieval entirely.
  if (wantsHuman(question)) {
    const ticket = requestHandoff({ tenantId, conversationId, reason: 'user_request', lastQuestion: question, channel });
    yield { type: 'delta', text: HANDOFF_TEXT };
    yield finish(HANDOFF_TEXT, { answered: false, needsHandoff: true, handoffId: ticket.id });
    return;
  }

  // 2. Retrieval.
  const { collectionName, topK, scoreThreshold } = settings();
  const history = getHistory(tenantId, conversationId);
  const searchQuery = await rewriteQuery({ query: question, history, openaiApiKey: creds.openaiApiKey });
  const embedder = await getEmbeddingModel();
  const vector = Array.from(await embedder.queryEmbed(searchQuery));
  const client = createQdrantClient({ url: creds.qdrantUrl, apiKey: creds.qdrantApiKey });
  const results = await searchQdrant(client, collectionName, vector, { limit: topK, tenantId, scoreThreshold });
  const queryDetails = { searchQuery, resultsFound: results.length, topScore: results[0]?.score ?? null, collectionName, tenantId };

  // 3. Nothing relevant: don't guess; open a handoff ticket.
  if (results.length === 0) {
    const ticket = requestHandoff({ tenantId, conversationId, reason: 'no_answer', lastQuestion: question, channel });
    yield { type: 'delta', text: NO_ANSWER_TEXT };
    yield finish(NO_ANSWER_TEXT, { answered: false, needsHandoff: true, handoffId: ticket.id, queryDetails });
    return;
  }

  // 4. Grounded, streamed answer.
  let answer = '';
  for await (const text of streamAnswer({ query: question, history, searchResults: results, openaiApiKey: creds.openaiApiKey, channel })) {
    answer += text;
    yield { type: 'delta', text };
  }
  answer = answer.trim();
  const sources = [...new Set(results.map((r) => r.payload?.url).filter(Boolean))];
  yield finish(answer, { sources, queryDetails });
}

/** Non-streaming helper for channels that need the full reply (WhatsApp, SMS, email). */
export async function collectChat(args) {
  let done;
  for await (const event of runChat(args)) if (event.type === 'done') done = event;
  return done;
}
