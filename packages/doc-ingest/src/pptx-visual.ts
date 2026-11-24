import { openZip, ZipCapError } from "./quiver-zip";

export type PptxVisualParagraph = {
  text: string;
  fontSize: number;
  bold: boolean;
  align: "left" | "center" | "right";
  bullet: boolean;
};

export type PptxVisualTextBox = {
  x: number;
  y: number;
  w: number;
  h: number;
  paragraphs: PptxVisualParagraph[];
};

export type PptxVisualImage = {
  x: number;
  y: number;
  w: number;
  h: number;
  mime: string;
  bytes: Uint8Array;
};

export type PptxVisualSlide = {
  pageNo: number;
  width: number;
  height: number;
  background: string;
  texts: PptxVisualTextBox[];
  images: PptxVisualImage[];
};

const EMU_PER_PX = 9525;
const DEFAULT_W = 960;
const DEFAULT_H = 540;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };
const num = (n: string) => Number(/(\d+)\.(xml|rels)$/.exec(n)![1]);

function decodeEntities(s: string): string {
  return s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
    hex || dec ? String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)) : (ENTITIES[name] ?? all)
  );
}

function parseXfrm(block: string): { x: number; y: number; w: number; h: number } | null {
  const off = /<a:off\b[^>]*\bx="(-?\d+)"[^>]*\by="(-?\d+)"/.exec(block);
  const ext = /<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(block);
  if (!off || !ext) return null;
  return {
    x: Number(off[1]) / EMU_PER_PX,
    y: Number(off[2]) / EMU_PER_PX,
    w: Number(ext[1]) / EMU_PER_PX,
    h: Number(ext[2]) / EMU_PER_PX,
  };
}

function parseParagraphs(spXml: string): PptxVisualParagraph[] {
  const out: PptxVisualParagraph[] = [];
  for (const pMatch of spXml.matchAll(/<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g)) {
    const p = pMatch[1]!;
    const algn = /<a:pPr\b[^>]*\balgn="(\w+)"/.exec(p)?.[1];
    const align = algn === "ctr" ? "center" : algn === "r" ? "right" : "left";
    const bullet = /<a:buChar\b|<a:buAutoNum\b/.test(p);
    let bold = false;
    let fontSize = 18;
    const parts: string[] = [];
    for (const rMatch of p.matchAll(/<a:r(?:\s[^>]*)?>([\s\S]*?)<\/a:r>|<a:br\s*\/?>/g)) {
      if (rMatch[1] === undefined) {
        parts.push("\n");
        continue;
      }
      const r = rMatch[1];
      const sz = /<a:rPr\b[^>]*\bsz="(\d+)"/.exec(r)?.[1];
      if (sz) fontSize = Math.max(10, Math.round((Number(sz) / 100) * 1.15));
      if (/<a:rPr\b[^>]*\bb="1"/.test(r)) bold = true;
      for (const t of r.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)) {
        parts.push(decodeEntities(t[1]!));
      }
    }
    const text = parts.join("").trim();
    if (text) out.push({ text, fontSize, bold, align, bullet });
  }
  return out;
}

/** Pure XML parser for a single PPTX slide + rels map (returns image paths instead of bytes). */
export function parseSlideVisualXml(
  slideXml: string,
  relsXml: string,
  pageNo: number,
  size: { width: number; height: number } = { width: DEFAULT_W, height: DEFAULT_H }
): Omit<PptxVisualSlide, "images"> & { imageRefs: { x: number; y: number; w: number; h: number; path: string }[] } {
  const bgMatch = /<p:bg>[\s\S]*?<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/.exec(slideXml);
  const background = bgMatch ? `#${bgMatch[1]}` : "#ffffff";

  const relMap = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g)) {
    const target = m[2]!.replace(/^\.\.\//, "ppt/");
    if (target.startsWith("ppt/media/")) relMap.set(m[1]!, target);
  }

  const texts: PptxVisualTextBox[] = [];
  for (const sp of slideXml.matchAll(/<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g)) {
    const rect = parseXfrm(sp[1]!);
    const paragraphs = parseParagraphs(sp[1]!);
    if (rect && paragraphs.length) texts.push({ ...rect, paragraphs });
  }

  const imageRefs: { x: number; y: number; w: number; h: number; path: string }[] = [];
  for (const pic of slideXml.matchAll(/<p:pic\b[^>]*>([\s\S]*?)<\/p:pic>/g)) {
    const rect = parseXfrm(pic[1]!);
    const embed = /<a:blip\b[^>]*\br:embed="([^"]+)"/.exec(pic[1]!)?.[1];
    const path = embed ? relMap.get(embed) : undefined;
    if (rect && path) imageRefs.push({ ...rect, path });
  }

  return { pageNo, width: size.width, height: size.height, background, texts, imageRefs };
}

export async function parsePptxVisual(file: Blob): Promise<PptxVisualSlide[]> {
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

    const pres = xml.get("ppt/presentation.xml") ?? "";
    const sz = /<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(pres);
    const size = sz ? { width: Math.round(Number(sz[1]) / EMU_PER_PX), height: Math.round(Number(sz[2]) / EMU_PER_PX) } : { width: DEFAULT_W, height: DEFAULT_H };

    const media = new Set(zip.entries.map((e) => e.name).filter((n) => n.startsWith("ppt/media/")));
    const slides = [...xml.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
    const out: PptxVisualSlide[] = [];
    for (const name of slides) {
      const pageNo = num(name);
      const parsed = parseSlideVisualXml(xml.get(name)!, xml.get(`ppt/slides/_rels/slide${pageNo}.xml.rels`) ?? "", pageNo, size);
      const images: PptxVisualImage[] = [];
      for (const ref of parsed.imageRefs) {
        if (!media.has(ref.path)) continue;
        const ext = ref.path.split(".").pop()!.toLowerCase();
        images.push({ x: ref.x, y: ref.y, w: ref.w, h: ref.h, mime: MIME[ext] ?? "application/octet-stream", bytes: await zip.read(ref.path) });
      }
      out.push({ pageNo: parsed.pageNo, width: parsed.width, height: parsed.height, background: parsed.background, texts: parsed.texts, images });
    }
    return out;
  } finally {
    await zip.close();
  }
}
