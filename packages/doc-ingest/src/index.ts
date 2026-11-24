import DOMPurify from "dompurify";
import { chunkPages } from "./chunk";
import { docxToHtml, docxToText } from "./quiver-docx";
import { ocrImage } from "./quiver-ocr";
import { openPdf } from "./quiver-pdf";
import { extractPptx, pptxSlideText } from "./pptx";
import { readXlsx } from "./readXlsx";

/** Browser-only: DOMPurify needs a DOM. Use on read for any stored formatted_html. Drops remote <img> (tracking pixels), keeps data:image. */
export function sanitizeHtml(html: string): string {
  if (typeof window === "undefined") throw new Error("sanitizeHtml needs a browser DOM");
  const dropRemoteImg = (node: Element) => {
    if (node.tagName === "IMG" && !(node.getAttribute("src") ?? "").toLowerCase().startsWith("data:image/")) node.remove();
  };
  DOMPurify.addHook("afterSanitizeAttributes", dropRemoteImg);
  try {
    return DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ["style", "form", "input", "video", "audio", "source", "track", "picture", "object", "embed", "iframe"], FORBID_ATTR: ["style", "srcset", "poster"] });
  } finally {
    DOMPurify.removeHook("afterSanitizeAttributes", dropRemoteImg);
  }
}

export type ExtractedPage = { pageNo: number; text: string; html?: string };
export type ExtractedFigure = { pageNo: number; name: string; mime: string; bytes: Uint8Array };
export type Extracted = { pages: ExtractedPage[]; figures: ExtractedFigure[] };
export type Chunk = { pageNo: number; chunkIndex: number; content: string; charStart: number; charEnd: number };
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export { chunkPages, pptxSlideText };
export { openPdf, type PdfDoc, type PdfRun } from "./quiver-pdf";
export { parsePptxVisual, parseSlideVisualXml, type PptxVisualSlide } from "./pptx-visual";
export { ZipCapError } from "./quiver-zip";

const IMAGE_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

export async function extractDocument(file: File, assets: { pdf?: string; ocr?: string } = {}): Promise<Extracted> {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error(`file exceeds ${MAX_UPLOAD_BYTES} bytes`);
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const single = (text: string, html?: string): Extracted => ({ pages: [{ pageNo: 1, text, html }], figures: [] });

  switch (ext) {
    case "pdf": {
      const pdf = await openPdf(new Uint8Array(await file.arrayBuffer()), assets.pdf ?? "/pdf/");
      try {
        const pages: ExtractedPage[] = [];
        for (let pageNo = 1; pageNo <= pdf.pageCount; pageNo++) {
          let text = "";
          let y: number | null = null;
          for (const r of await pdf.textRuns(pageNo)) {
            if (y !== null && Math.abs(r.rect[1] - y) > 2) text += "\n";
            text += r.text;
            y = r.rect[1];
          }
          pages.push({ pageNo, text });
        }
        return { pages, figures: [] };
      } finally {
        await pdf.destroy();
      }
    }
    case "pptx":
      return extractPptx(file);
    case "docx": {
      const buf = await file.arrayBuffer();
      const { html } = await docxToHtml(buf);
      return single(await docxToText(buf), sanitizeHtml(html));
    }
    case "xlsx": {
      const sheets = await readXlsx(file, { maxBytes: MAX_UPLOAD_BYTES });
      const pages = sheets.map((s, i) => ({ pageNo: i + 1, text: s.data.map((row) => row.map((c) => c ?? "").join("\t")).join("\n") }));
      return { pages, figures: [] };
    }
    case "csv":
    case "txt":
    case "md":
      return single(await file.text());
    case "png":
    case "jpg":
    case "jpeg":
    case "webp": {
      const text = await ocrImage(file, undefined, assets.ocr ?? "/ocr");
      return {
        pages: [{ pageNo: 1, text }],
        figures: [{ pageNo: 1, name: file.name, mime: IMAGE_MIME[ext]!, bytes: new Uint8Array(await file.arrayBuffer()) }],
      };
    }
    default:
      throw new Error(`unsupported file type: .${ext}`);
  }
}
