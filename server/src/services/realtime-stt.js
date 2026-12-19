import WebSocket from 'ws';

/**
 * Streaming speech-to-text over OpenAI's Realtime API in transcription mode.
 * Twilio's base64 mu-law frames are forwarded untouched (format audio/pcmu), and the
 * server-side VAD tells us when the caller starts and stops speaking.
 *
 * NOTE: this is the only piece that talks to OpenAI's realtime WebSocket protocol. The
 * session schema follows the installed openai SDK types, but it has not been exercised
 * against the live service from this repo. Verify with a real call before launch.
 */
export function createRealtimeStt({ apiKey, onSpeechStart, onTranscript, onError }) {
  const model = process.env.OPENAI_STT_MODEL || 'gpt-4o-mini-transcribe';
  const url = process.env.OPENAI_REALTIME_URL || 'wss://api.openai.com/v1/realtime?intent=transcription';
  const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${apiKey}` } });
  const backlog = [];

  ws.on('open', () => {
    ws.send(JSON.stringify({
      type: 'session.update',
      session: {
        type: 'transcription',
        audio: {
          input: {
            format: { type: 'audio/pcmu' },
            transcription: { model, language: process.env.OPENAI_STT_LANGUAGE || 'en' },
            turn_detection: { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300, silence_duration_ms: Number(process.env.VAD_SILENCE_MS || 600) },
            noise_reduction: { type: 'near_field' },
          },
        },
      },
    }));
    for (const frame of backlog.splice(0)) ws.send(frame);
  });

  ws.on('message', (raw) => {
    let event;
    try { event = JSON.parse(raw); } catch { return; }
    if (event.type === 'input_audio_buffer.speech_started') onSpeechStart?.();
    else if (event.type === 'conversation.item.input_audio_transcription.completed') onTranscript?.(event.transcript);
    else if (event.type === 'error') onError?.(new Error(event.error?.message || 'Realtime transcription error'));
  });
  ws.on('error', (error) => onError?.(error));

  return {
    sendAudio(base64) {
      const frame = JSON.stringify({ type: 'input_audio_buffer.append', audio: base64 });
      if (ws.readyState === WebSocket.OPEN) ws.send(frame);
      else if (ws.readyState === WebSocket.CONNECTING && backlog.length < 500) backlog.push(frame); // ~10 s of audio
    },
    close() { try { ws.close(); } catch { /* already closed */ } },
  };
}
