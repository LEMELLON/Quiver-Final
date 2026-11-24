// Audited wrapper over read-excel-file/browser.
// Enforces compressed size cap, private copy, openZip streaming caps, and DOCTYPE XXE rejection.
import readXlsxFile from "read-excel-file/browser";
import { openZip, ZipCapError } from "./quiver-zip";

const isXml = (name: string) => /\.(xml|rels)$/i.test(name);

async function prescan(blob: Blob): Promise<void> {
  const zip = await openZip(blob);
  try {
    const dec = new TextDecoder();
    for (const { name } of zip.entries) {
      const bytes = await zip.read(name);
      if (isXml(name) && /<!DOCTYPE/i.test(dec.decode(bytes))) {
        throw new ZipCapError(`DOCTYPE in ${name}`);
      }
    }
  } finally {
    await zip.close();
  }
}

export async function readXlsx(input: Blob | ArrayBuffer, { maxBytes }: { maxBytes: number }) {
  const size = input instanceof Blob ? input.size : input.byteLength;
  if (!(size <= maxBytes)) throw new RangeError(`xlsx exceeds cap (${size} > ${maxBytes} bytes)`);
  const data = input instanceof Blob ? input : input.slice(0);
  await prescan(data instanceof Blob ? data : new Blob([data]));
  return readXlsxFile(data);
}
