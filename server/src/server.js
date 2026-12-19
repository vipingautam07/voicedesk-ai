import 'dotenv/config';
import app from './app.js';
import { attachVoiceServer } from './channels/twilio-voice.js';
const port = Number(process.env.PORT || 4000);
const server = app.listen(port, () => console.log(`VoiceDesk API listening at http://localhost:${port}`));
attachVoiceServer(server); // Twilio media-stream WebSocket at /api/voice/stream
