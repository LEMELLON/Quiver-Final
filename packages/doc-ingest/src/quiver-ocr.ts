// Audited wrapper for tesseract.js. Self-hosted worker/core/lang assets; no blob: worker-src needed.
import { createWorker, type Worker } from "tesseract.js";

let pending: Promise<Worker> | null = null;

function getWorker(assetBase = "/ocr", onProgress?: (p: number) => void): Promise<Worker> {
  pending ??= createWorker("eng", 1 /* OEM.LSTM_ONLY */, {
    workerPath: `${assetBase}/worker.min.js`,
    corePath: `${assetBase}/core`,
    langPath: `${assetBase}/lang`,
    gzip: true,
    workerBlobURL: false,
    logger: (m) => {
      if (m.status === "recognizing text") onProgress?.(m.progress);
    },
  }).catch((e) => {
    pending = null;
    throw e;
  });
  return pending;
}

export async function ocrImage(
  image: Parameters<Worker["recognize"]>[0],
  onProgress?: (p: number) => void,
  assetBase = "/ocr"
): Promise<string> {
  const w = await getWorker(assetBase, onProgress);
  return (await w.recognize(image)).data.text;
}

export async function terminateOcr(): Promise<void> {
  const p = pending;
  pending = null;
  if (p) await (await p).terminate();
}
