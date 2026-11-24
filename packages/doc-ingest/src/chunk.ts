import type { Chunk, ExtractedPage } from "./index";

export function chunkPages(pages: ExtractedPage[], { size = 800, overlap = 100 } = {}): Chunk[] {
  const out: Chunk[] = [];
  for (const { pageNo, text } of pages) {
    if (!text.trim()) continue;
    for (let start = 0; start < text.length; ) {
      let end = Math.min(start + size, text.length);
      if (end < text.length) {
        // prefer a whitespace break in the back half of the window
        const half = start + Math.floor(size / 2);
        const ws = text.slice(half, end).search(/\s\S*$/);
        if (ws >= 0) end = half + ws + 1;
      }
      const content = text.slice(start, end);
      if (content.trim()) out.push({ pageNo, chunkIndex: out.length, content, charStart: start, charEnd: end });
      if (end >= text.length) break;
      start = Math.max(end - overlap, start + 1);
    }
  }
  return out;
}
