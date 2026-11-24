// Audited wrapper over mammoth. Enforces openZip() streaming caps + DOCTYPE XXE check on a private copy.
// WARNING: returned HTML is UNSANITISED. Callers MUST sanitize with DOMPurify before DOM insertion.
import mammoth from "mammoth";
import { openZip, ZipCapError } from "./quiver-zip";

export { ZipCapError };
export interface DocxMessage { type: string; message: string }
export interface DocxHtml { html: string; messages: DocxMessage[] }

async function guard(input: ArrayBuffer): Promise<ArrayBuffer> {
  const bytes = input.slice(0);
  const zip = await openZip(new Blob([bytes]));
  try {
    for (const { name } of zip.entries) {
      const data = await zip.read(name);
      if (/\.(xml|rels)$/i.test(name) && /<!DOCTYPE/i.test(new TextDecoder().decode(data))) {
        throw new ZipCapError(`DOCTYPE not allowed in ${name}`);
      }
    }
  } finally {
    await zip.close();
  }
  return bytes;
}

export async function docxToHtml(bytes: ArrayBuffer): Promise<DocxHtml> {
  const r = await mammoth.convertToHtml({ arrayBuffer: await guard(bytes) });
  return { html: r.value, messages: r.messages };
}

export async function docxToText(bytes: ArrayBuffer): Promise<string> {
  return (await mammoth.extractRawText({ arrayBuffer: await guard(bytes) })).value;
}
