// Telephony audio helpers. Twilio phone audio is 8 kHz, 8-bit mu-law, mono.
// OpenAI TTS "pcm" output is 24 kHz, 16-bit little-endian, mono (so 3 samples -> 1).

const BIAS = 0x84;
const CLIP = 32635;

export function linearToMulaw(sample) {
  const sign = (sample >> 8) & 0x80;
  if (sign) sample = -sample;
  if (sample > CLIP) sample = CLIP;
  sample += BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (sample & mask) === 0 && exponent > 0; exponent--, mask >>= 1);
  const mantissa = (sample >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

export function mulawToLinear(byte) {
  const u = ~byte & 0xff;
  const magnitude = (((u & 0x0f) << 3) + BIAS) << ((u >> 4) & 0x07);
  return u & 0x80 ? BIAS - magnitude : magnitude - BIAS;
}

/** Streaming 24 kHz PCM16 -> 8 kHz mu-law converter. Handles chunk boundaries that split a sample group. */
export class PcmToMulawConverter {
  #carry = Buffer.alloc(0);
  push(chunk) {
    const buf = Buffer.concat([this.#carry, Buffer.from(chunk)]);
    const usable = buf.length - (buf.length % 6); // 3 samples x 2 bytes
    this.#carry = buf.subarray(usable);
    const out = Buffer.alloc(usable / 6);
    for (let i = 0, o = 0; i < usable; i += 6, o++) {
      // Averaging 3 samples is a cheap low-pass filter before decimating by 3.
      out[o] = linearToMulaw(Math.round((buf.readInt16LE(i) + buf.readInt16LE(i + 2) + buf.readInt16LE(i + 4)) / 3));
    }
    return out;
  }
}

/** Speech-friendly text: no markdown, code, or URLs (they sound terrible read aloud). */
export function cleanForSpeech(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/[*_#>~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Accumulates streamed LLM text and releases complete sentences so TTS can start early. */
export class SentenceSplitter {
  #buf = '';
  constructor(minLength = 25) { this.min = minLength; }
  push(text) {
    this.#buf += text;
    const out = [];
    const boundary = /[.!?]+["')\]]*\s+|\n+/g;
    let last = 0;
    let m;
    while ((m = boundary.exec(this.#buf))) {
      const end = m.index + m[0].length;
      const piece = this.#buf.slice(last, end).trim();
      if (piece.length >= this.min) { out.push(piece); last = end; }
    }
    this.#buf = this.#buf.slice(last);
    return out;
  }
  flush() {
    const rest = this.#buf.trim();
    this.#buf = '';
    return rest ? [rest] : [];
  }
}
