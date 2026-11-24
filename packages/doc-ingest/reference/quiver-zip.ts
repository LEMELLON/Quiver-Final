// Audited wrapper over @zip.js/zip.js.
// Enforces streaming zip-bomb caps: 1 GB uncompressed total, 256 MB per-entry, 10,000 entries.
import { BlobReader, ZipReader, type Entry } from "@zip.js/zip.js";

export const MAX_TOTAL_BYTES = 1024 ** 3;
export const MAX_ENTRY_BYTES = 256 * 1024 ** 2;
export const MAX_ENTRIES = 10_000;

export class ZipCapError extends Error {}

export interface ZipItem { name: string; size: number }
export interface ZipArchive {
  entries: ZipItem[];
  read(name: string, signal?: AbortSignal): Promise<Uint8Array>;
  readText(name: string, signal?: AbortSignal): Promise<string>;
  close(): Promise<void>;
}

export async function openZip(file: Blob): Promise<ZipArchive> {
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false });
  try {
    const all = (await reader.getEntries()).filter(
      (e): e is Entry & { getData: NonNullable<Entry["getData"]> } => !e.directory
    );
    if (all.length > MAX_ENTRIES) throw new ZipCapError("zip has too many entries");
    let declared = 0;
    for (const e of all) {
      if (e.encrypted) throw new ZipCapError(`encrypted entry: ${e.filename}`);
      if (e.uncompressedSize > MAX_ENTRY_BYTES) throw new ZipCapError(`entry too large: ${e.filename}`);
      declared += e.uncompressedSize;
    }
    if (declared > MAX_TOTAL_BYTES) throw new ZipCapError("zip uncompressed size over 1 GB");

    const byName = new Map(all.map((e) => [e.filename, e]));
    let streamed = 0;
    const read = async (name: string, signal?: AbortSignal): Promise<Uint8Array> => {
      const e = byName.get(name);
      if (!e) throw new Error(`no such entry: ${name}`);
      const chunks: Uint8Array[] = [];
      let n = 0;
      const sink = new WritableStream<Uint8Array>({
        write(c) {
          n += c.length;
          streamed += c.length;
          if (n > MAX_ENTRY_BYTES || streamed > MAX_TOTAL_BYTES) {
            throw new ZipCapError(`cap exceeded while reading ${name}`);
          }
          chunks.push(c);
        },
      });
      await e.getData(sink, { signal });
      const out = new Uint8Array(n);
      let o = 0;
      for (const c of chunks) {
        out.set(c, o);
        o += c.length;
      }
      return out;
    };
    return {
      entries: all.map((e) => ({ name: e.filename, size: e.uncompressedSize })),
      read,
      readText: async (name, signal) => new TextDecoder().decode(await read(name, signal)),
      close: () => reader.close(),
    };
  } catch (err) {
    await reader.close().catch(() => {});
    throw err;
  }
}
