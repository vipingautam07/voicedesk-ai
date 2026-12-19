import express from 'express';
import cors from 'cors';
import routes from './routes/index.js';

const app = express();
const allowedOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
app.use(cors({ origin: allowedOrigin.split(',').map((item) => item.trim()), allowedHeaders: ['Content-Type', 'x-tenant-id', 'x-admin-key'] }));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false })); // Twilio webhooks
app.use('/api', routes);
app.use((error, _req, res, _next) => {
  console.error('[API error]', error);
  const message = error?.message || 'Unexpected server error.';
  res.status(500).json({ error: message });
});
export default app;
