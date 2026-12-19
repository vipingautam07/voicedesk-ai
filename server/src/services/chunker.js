/**
 * Split markdown/text into overlapping chunks, preferring paragraph, then sentence,
 * then whitespace boundaries. Sizes are in characters (~4 chars per token, so the
 * default 1200 chars is ~300 tokens, well inside BGE-small's 512-token window).
 */
export function chunkText(text, { size = 1200, overlap = 200 } = {}) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  if (overlap >= size) overlap = Math.floor(size / 4);
  if (clean.length <= size) return [clean];

  const chunks = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + size, clean.length);
    if (end < clean.length) {
      const window = clean.slice(start, end);
      const floor = Math.floor(size * 0.5);
      const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('. '), window.lastIndexOf('\n'), window.lastIndexOf(' '));
      if (cut > floor) end = start + cut + 1;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}
