import { Router } from 'express';
import { initializeSystem, getJobStatus } from '../controllers/setup.controller.js';
import { processChat, streamChat, speak, submitFeedback } from '../controllers/chat.controller.js';
import { handoffQueue, handoffTranscript, closeHandoff, feedbackLog } from '../controllers/admin.controller.js';
import { twilioWhatsApp } from '../channels/twilio-whatsapp.js';
import { twilioVoiceWebhook } from '../channels/twilio-voice.js';
import { tenantMiddleware } from '../middleware/tenant.js';
import { adminAuth } from '../middleware/admin.js';
const router = Router();
router.get('/health', (_req, res) => res.json({ status: 'ok', service: 'customer-support-voice-agent' }));

// Channel webhooks: authenticated by provider signature, tenant fixed by server env.
router.post('/channels/twilio/whatsapp', twilioWhatsApp);
router.post('/channels/twilio/voice', twilioVoiceWebhook);

router.use(tenantMiddleware);
router.post('/setup', initializeSystem);
router.get('/jobs/:id', getJobStatus);
router.post('/chat', processChat);
router.post('/chat/stream', streamChat);
router.post('/tts', speak);
router.post('/feedback', submitFeedback);

// Operator endpoints (require x-admin-key).
router.get('/admin/handoffs', adminAuth, handoffQueue);
router.get('/admin/handoffs/:conversationId/transcript', adminAuth, handoffTranscript);
router.post('/admin/handoffs/:id/resolve', adminAuth, closeHandoff);
router.get('/admin/feedback', adminAuth, feedbackLog);
export default router;
