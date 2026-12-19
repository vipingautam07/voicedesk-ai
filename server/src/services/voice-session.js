import { runChat } from './chat-core.js';
import { PcmToMulawConverter, SentenceSplitter, cleanForSpeech } from './audio.js';

const APOLOGY = 'Sorry, I ran into a problem. Could you say that again?';
const FRAME = 1600; // bytes of mu-law per Twilio media message (200 ms)

/**
 * One live phone call. It is transport-agnostic: the caller injects
 *   send(obj)            -> write a JSON message to Twilio's media stream
 *   createStt(handlers)  -> { sendAudio(base64), close() }   speech-to-text
 *   speak(text, {signal})-> async iterable of 24 kHz PCM16 buffers  (text-to-speech)
 *   transferCall(sid)    -> optional; hands the call to a human
 *
 * Turn model: STT final transcript -> runChat() -> sentences -> TTS -> mu-law frames.
 * Barge-in: when the caller starts talking while audio is queued/playing, everything is
 * cancelled and Twilio's playback buffer is cleared.
 * `gen` is a turn counter; any work belonging to an older turn silently stops.
 */
export class VoiceSession {
  constructor({ tenantId, callSid, creds, send, createStt, speak, transferCall, chat = runChat, maxSeconds = 900, onEnd }) {
    Object.assign(this, { tenantId, callSid, creds, send, createStt, speak, transferCall, chat, maxSeconds, onEnd });
    this.gen = 0;
    this.turnActive = null;
    this.pendingMarks = new Set();
    this.abort = null;
    this.streamSid = null;
  }

  start({ streamSid }) {
    this.streamSid = streamSid;
    this.stt = this.createStt({
      onSpeechStart: () => { if (this.#speaking()) this.#interrupt(); },
      onTranscript: (text) => this.#onTranscript(text),
      onError: (error) => console.error('[voice stt]', error?.message || error),
    });
    this.timer = setTimeout(() => this.onEnd?.('max_duration'), this.maxSeconds * 1000);
    this.timer.unref?.();
  }

  handleMedia(payload) { this.stt?.sendAudio(payload); }

  handleMark(name) {
    this.pendingMarks.delete(name);
    if (name.startsWith('handoff') && this.transferCall) {
      Promise.resolve(this.transferCall(this.callSid)).catch((e) => console.error('[voice transfer]', e?.message));
    }
  }

  stop() {
    this.gen++;
    this.abort?.abort();
    clearTimeout(this.timer);
    this.stt?.close();
  }

  #speaking() { return this.turnActive !== null || this.pendingMarks.size > 0; }

  #interrupt() {
    this.gen++;
    this.abort?.abort();
    this.pendingMarks.clear();
    this.send({ event: 'clear', streamSid: this.streamSid });
  }

  #onTranscript(raw) {
    const text = String(raw || '').trim();
    if (text.length < 2) return; // ignore noise / lone syllables
    this.#interrupt();
    this.#respond(text, this.gen).catch((e) => console.error('[voice turn]', e));
  }

  async #respond(text, gen) {
    const ac = new AbortController();
    this.abort = ac;
    this.turnActive = gen;
    const splitter = new SentenceSplitter();
    let chain = Promise.resolve();
    let done = null;
    // Chain per-sentence TTS so the LLM keeps streaming while earlier sentences are spoken.
    const say = (sentence) => { chain = chain.then(() => this.#say(sentence, gen, ac.signal)); };
    try {
      for await (const event of this.chat({ tenantId: this.tenantId, conversationId: `call:${this.callSid}`, query: text, creds: this.creds, channel: 'voice' })) {
        if (gen !== this.gen) return;
        if (event.type === 'delta') splitter.push(event.text).forEach(say);
        else if (event.type === 'done') done = event;
      }
      splitter.flush().forEach(say);
      await chain;
      if (gen !== this.gen) return;
      const name = done?.needsHandoff ? `handoff-${gen}` : `turn-${gen}`;
      this.pendingMarks.add(name);
      this.send({ event: 'mark', streamSid: this.streamSid, mark: { name } });
    } catch (error) {
      if (gen !== this.gen) return;
      console.error('[voice respond]', error);
      await this.#say(APOLOGY, gen, ac.signal).catch(() => {});
    } finally {
      if (this.turnActive === gen) this.turnActive = null;
    }
  }

  async #say(sentence, gen, signal) {
    const text = cleanForSpeech(sentence);
    if (!text || gen !== this.gen) return;
    const converter = new PcmToMulawConverter();
    for await (const pcm of this.speak(text, { signal })) {
      if (gen !== this.gen) return;
      const mulaw = converter.push(pcm);
      for (let i = 0; i < mulaw.length; i += FRAME) {
        this.send({ event: 'media', streamSid: this.streamSid, media: { payload: mulaw.subarray(i, i + FRAME).toString('base64') } });
      }
    }
  }
}
