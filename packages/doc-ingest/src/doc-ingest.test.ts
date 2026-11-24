import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";
import { describe, expect, it } from "vitest";
import { chunkPages, sanitizeHtml, extractDocument, pptxSlideText, ZipCapError } from "./index";
import { extractPptx } from "./pptx";
import { openZip } from "./quiver-zip";

const zipOf = async (files: Record<string, string>) => {
  const w = new ZipWriter(new BlobWriter(), { level: 0, useWebWorkers: false });
  for (const [n, t] of Object.entries(files)) await w.add(n, new TextReader(t));
  return w.close();
};

describe("chunkPages", () => {
  const text = "word ".repeat(500);
  it("keeps offsets, sequential index, overlap", () => {
    const cs = chunkPages([{ pageNo: 1, text }, { pageNo: 2, text: "   " }, { pageNo: 3, text: "short" }]);
    expect(cs.length).toBeGreaterThan(2);
    cs.forEach((c, i) => {
      expect(c.chunkIndex).toBe(i);
      const page = c.pageNo === 1 ? text : "short";
      expect(c.content).toBe(page.slice(c.charStart, c.charEnd));
    });
    expect(cs.some((c) => c.pageNo === 2)).toBe(false);
    expect(cs[1]!.charStart).toBeLessThan(cs[0]!.charEnd);
    expect(cs[0]!.content.length).toBeLessThanOrEqual(800);
    expect(cs.at(-1)!.charEnd).toBe(5);
  });
  it("covers the whole page and breaks at whitespace", () => {
    const cs = chunkPages([{ pageNo: 1, text }], { size: 50, overlap: 10 });
    expect(cs.at(-1)!.charEnd).toBe(text.length);
    expect(cs[0]!.content.endsWith(" ")).toBe(true);
  });
});

describe("chunkPages edge cases", () => {
  it("whitespace-free text still advances, covers the page, and terminates", () => {
    const text = "x".repeat(2000);
    const cs = chunkPages([{ pageNo: 1, text }], { size: 800, overlap: 100 });
    expect(cs.at(-1)!.charEnd).toBe(2000);
    cs.forEach((c) => expect(c.content).toBe(text.slice(c.charStart, c.charEnd)));
    cs.slice(1).forEach((c, i) => expect(c.charStart).toBeGreaterThan(cs[i]!.charStart));
  });
  it("overlap >= size cannot loop forever", () => {
    const cs = chunkPages([{ pageNo: 1, text: "ab ".repeat(40) }], { size: 10, overlap: 50 });
    expect(cs.at(-1)!.charEnd).toBe(120);
    expect(cs.length).toBeLessThan(200);
  });
});

describe("pptxSlideText", () => {
  it("joins runs, paragraphs, entities", () => {
    const xml = `<p:sld><a:p><a:r><a:t>Hello </a:t></a:r><a:r><a:t a="1">R&amp;D</a:t></a:r></a:p><a:p><a:r><a:t>&lt;x&gt; &#65;</a:t></a:r></a:p></p:sld>`;
    expect(pptxSlideText(xml)).toBe("Hello R&D\n<x> A");
  });
});

describe("zip guards", () => {
  it("rejects DOCTYPE in pptx", async () => {
    const z = await zipOf({ "ppt/slides/slide1.xml": `<!DOCTYPE x [<!ENTITY a "b">]><a:t>x</a:t>` });
    await expect(extractPptx(z)).rejects.toBeInstanceOf(ZipCapError);
  });
  it("rejects too many entries", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 10_001; i++) files[`f${i}`] = "";
    await expect(openZip(await zipOf(files))).rejects.toBeInstanceOf(ZipCapError);
  }, 60_000);
  it("extracts ordered slides and figures", async () => {
    const z = await zipOf({
      "ppt/slides/slide10.xml": "<a:p><a:t>ten</a:t></a:p>",
      "ppt/slides/slide2.xml": "<a:p><a:t>two</a:t></a:p>",
      "ppt/slides/_rels/slide2.xml.rels": `<Relationship Target="../media/image1.png"/>`,
      "ppt/media/image1.png": "PNG",
    });
    const r = await extractPptx(z);
    expect(r.pages.map((p) => p.pageNo)).toEqual([2, 10]);
    expect(r.figures).toMatchObject([{ pageNo: 2, name: "image1.png", mime: "image/png" }]);
  });
  it("rejects unsupported and oversized uploads", async () => {
    await expect(extractDocument(new File(["x"], "a.exe"))).rejects.toThrow("unsupported");
    const big = { name: "a.txt", size: 51 * 1024 * 1024 } as File;
    await expect(extractDocument(big)).rejects.toThrow("exceeds");
  });
});

describe("sanitizeHtml", () => {
  it("throws a clear error without a DOM", () => {
    expect(() => sanitizeHtml("<b>x</b>")).toThrow(/browser DOM/);
  });
});
