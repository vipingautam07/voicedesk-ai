import { randomUUID } from 'node:crypto';

/**
 * Human-handoff queue + feedback log (in-memory; replace with a DB / helpdesk API).
 * A handoff ticket is opened when the bot can't answer or the user asks for a person.
 */
const tickets = new Map();
const feedback = [];
const MAX = 2000;

const HUMAN_REQUEST = /\b(human|real person|live agent|agent|representative|operator|someone|support team)\b.*\b(talk|speak|connect|transfer|chat|need|want|please)\b|\b(talk|speak|connect|transfer|chat)\b.*\b(human|person|agent|representative|operator)\b/i;
export const wantsHuman = (text) => HUMAN_REQUEST.test(String(text || ''));

export function requestHandoff({ tenantId, conversationId, reason, lastQuestion, channel = 'web' }) {
  for (const t of tickets.values()) {
    if (t.tenantId === tenantId && t.conversationId === conversationId && t.status === 'open') return t; // dedupe
  }
  const ticket = { id: randomUUID(), tenantId, conversationId, reason, lastQuestion, channel, status: 'open', createdAt: new Date().toISOString(), resolvedAt: null };
  tickets.set(ticket.id, ticket);
  if (tickets.size > MAX) tickets.delete(tickets.keys().next().value);
  // Hook point: notify Slack / email / Zendesk here.
  return ticket;
}

export const listHandoffs = (tenantId, status) => [...tickets.values()].filter((t) => t.tenantId === tenantId && (!status || t.status === status));

export function resolveHandoff(tenantId, id) {
  const t = tickets.get(id);
  if (!t || t.tenantId !== tenantId) return undefined;
  t.status = 'resolved'; t.resolvedAt = new Date().toISOString();
  return t;
}

export function addFeedback(entry) {
  feedback.push({ ...entry, createdAt: new Date().toISOString() });
  if (feedback.length > MAX) feedback.shift();
}
export const listFeedback = (tenantId) => feedback.filter((f) => f.tenantId === tenantId);
