import { randomUUID } from 'node:crypto';

/**
 * In-memory conversation history, scoped by tenant, with TTL and a turn cap.
 * Swap for Redis/Postgres when running multiple instances.
 */
const store = new Map();
const TTL_MS = 60 * 60 * 1000;
const MAX_TURNS = 10;
const MAX_CONVERSATIONS = 5000;

function prune() {
  const now = Date.now();
  for (const [id, convo] of store) if (now - convo.updatedAt > TTL_MS) store.delete(id);
  while (store.size > MAX_CONVERSATIONS) store.delete(store.keys().next().value);
}

export function getHistory(tenantId, conversationId) {
  const convo = store.get(`${tenantId}:${conversationId}`);
  return convo && Date.now() - convo.updatedAt <= TTL_MS ? convo.turns : [];
}

export function appendTurn(tenantId, conversationId, turn) {
  prune();
  const key = `${tenantId}:${conversationId}`;
  const convo = store.get(key) || { turns: [], updatedAt: 0 };
  convo.turns = [...convo.turns, turn].slice(-MAX_TURNS);
  convo.updatedAt = Date.now();
  store.set(key, convo);
}

export const newConversationId = () => randomUUID();
