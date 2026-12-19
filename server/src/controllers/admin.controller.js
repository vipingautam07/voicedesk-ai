import { listHandoffs, resolveHandoff, listFeedback } from '../services/handoff.js';
import { getHistory } from '../services/conversations.js';

export const handoffQueue = (req, res) => res.json({ handoffs: listHandoffs(req.tenantId, req.query.status) });
export const handoffTranscript = (req, res) => res.json({ turns: getHistory(req.tenantId, req.params.conversationId) });
export function closeHandoff(req, res) {
  const ticket = resolveHandoff(req.tenantId, req.params.id);
  return ticket ? res.json(ticket) : res.status(404).json({ error: 'Handoff not found.' });
}
export const feedbackLog = (req, res) => res.json({ feedback: listFeedback(req.tenantId) });
