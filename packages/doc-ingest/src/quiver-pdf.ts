// Audited wrapper over pdfjs-dist. pdfjs 6 dropped the isEvalSupported option (no eval path; CVE-2024-4367 n/a). Enforces
// enableXfa: false, page/pixel caps, and normalized [x, y, w, h] textRuns.
import * as pdfjs from "pdfjs-dist";

export const MAX_PAGES = 2000;
export const MAX_RENDER_PIXELS = 16_000_000;

export interface PdfRun {
  pageNo: number;
  text: string;
  /** [x, y, w, h] in CSS px at scale 1, origin top-left */
  rect: [number, number, number, number];
}

export interface PdfDoc {
  pageCount: number;
  pageSize(pageNo: number): Promise<{ width: number; height: number }>;
  textRuns(pageNo: number): Promise<PdfRun[]>;
  render(pageNo: number, canvas: HTMLCanvasElement, scale: number): Promise<void>;
  destroy(): Promise<void>;
}

/** assetBase: URL prefix where pdf.worker.mjs, cmaps/, standard_fonts/, wasm/ are served. */
export async function openPdf(data: Uint8Array, assetBase = "/pdf/"): Promise<PdfDoc> {
  pdfjs.GlobalWorkerOptions.workerSrc = `${assetBase}pdf.worker.mjs`;
  const task = pdfjs.getDocument({
    data,
    enableXfa: false,
    cMapUrl: `${assetBase}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assetBase}standard_fonts/`,
    wasmUrl: `${assetBase}wasm/`,
  });
  let pdf: pdfjs.PDFDocumentProxy;
  try {
    pdf = await task.promise;
  } catch (e) {
    if ((e as Error).name === "PasswordException") throw new Error("encrypted PDF not supported");
    throw new Error(`corrupt or unreadable PDF: ${(e as Error).message}`);
  }
  if (pdf.numPages > MAX_PAGES) {
    await task.destroy();
    throw new Error(`PDF has ${pdf.numPages} pages; limit is ${MAX_PAGES}`);
  }
  return {
    pageCount: pdf.numPages,
    async pageSize(pageNo) {
      const page = await pdf.getPage(pageNo);
      const vp = page.getViewport({ scale: 1 });
      return { width: vp.width, height: vp.height };
    },
    async textRuns(pageNo) {
      const page = await pdf.getPage(pageNo);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const runs: PdfRun[] = [];
      for (const it of tc.items) {
        if (!("str" in it) || !it.str) continue;
        const t = pdfjs.Util.transform(vp.transform, it.transform);
        const h = Math.hypot(t[2], t[3]);
        runs.push({ pageNo, text: it.str, rect: [t[4], t[5] - h, it.width * vp.scale, h] });
      }
      return runs;
    },
    async render(pageNo, canvas, scale) {
      const page = await pdf.getPage(pageNo);
      const vp = page.getViewport({ scale });
      if (vp.width * vp.height > MAX_RENDER_PIXELS) throw new Error("page render over 16 megapixels");
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      await page.render({ canvas, viewport: vp }).promise;
    },
    destroy: () => task.destroy(),
  };
}
