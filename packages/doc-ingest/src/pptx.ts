import { openZip, ZipCapError } from "./quiver-zip";
import type { ExtractedFigure, ExtractedPage } from "./index";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Pure: joins <a:t> runs, </a:p> and <a:br/> become newlines, XML entities decoded. */
export function pptxSlideText(slideXml: string): string {
  let out = "";
  for (const m of slideXml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<a:br\s*\/?>|<\/a:p>/g)) {
    out += m[1] === undefined ? "\n" : m[1];
  }
  return out
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
      hex || dec ? String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)) : (ENTITIES[name] ?? all)
    )
    .trim();
}

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };
const num = (n: string) => Number(/(\d+)\.(xml|rels)$/.exec(n)![1]);

export async function extractPptx(file: Blob): Promise<{ pages: ExtractedPage[]; figures: ExtractedFigure[] }> {
  const zip = await openZip(file);
  try {
    const dec = new TextDecoder();
    const xml = new Map<string, string>();
    for (const { name } of zip.entries) {
      if (!/\.(xml|rels)$/i.test(name)) continue;
      const text = dec.decode(await zip.read(name));
      if (/<!DOCTYPE/i.test(text)) throw new ZipCapError(`DOCTYPE not allowed in ${name}`);
      xml.set(name, text);
    }
    const slides = [...xml.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
    const media = new Set(zip.entries.map((e) => e.name).filter((n) => n.startsWith("ppt/media/")));
    const pages: ExtractedPage[] = [];
    const figures: ExtractedFigure[] = [];
    for (const name of slides) {
      const pageNo = num(name);
      pages.push({ pageNo, text: pptxSlideText(xml.get(name)!) });
      const rels = xml.get(`ppt/slides/_rels/slide${pageNo}.xml.rels`) ?? "";
      for (const t of new Set([...rels.matchAll(/Target="\.\.\/media\/([^"]+)"/g)].map((m) => `ppt/media/${m[1]}`))) {
        if (!media.has(t)) continue;
        const ext = t.split(".").pop()!.toLowerCase();
        figures.push({ pageNo, name: t.slice("ppt/media/".length), mime: MIME[ext] ?? "application/octet-stream", bytes: await zip.read(t) });
      }
    }
    return { pages, figures };
  } finally {
    await zip.close();
  }
}
