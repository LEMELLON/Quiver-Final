// OCR preprocessing: grayscale, auto-invert dark slides, contrast stretch, Otsu binarize.
export function preprocessImageData(img) {
  const d = img.data, n = d.length >> 2;
  const g = new Uint8Array(n), h = new Array(256).fill(0);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
    g[i] = v; h[v]++; sum += v;
  }
  if (!n) return img;
  const invert = sum / n < 110;
  if (invert) { for (let i = 0; i < n; i++) g[i] = 255 - g[i]; }
  let lo = 255, hi = 0; const hist = new Array(256).fill(0);
  for (let i = 0; i < n; i++) hist[g[i]]++;
  const q = (p) => { let c = 0; for (let v = 0; v < 256; v++) { c += hist[v]; if (c >= p * n) return v; } return 255; };
  lo = q(0.02); hi = q(0.98);
  const span = hi - lo;
  const h2 = new Array(256).fill(0);
  for (let i = 0; i < n; i++) {
    g[i] = span > 0 ? Math.max(0, Math.min(255, Math.round(((g[i] - lo) * 255) / span))) : g[i];
    h2[g[i]]++;
  }
  let sa = 0; for (let v = 0; v < 256; v++) sa += v * h2[v];
  let wB = 0, sB = 0, best = -1, th = 127;
  for (let v = 0; v < 256; v++) {
    wB += h2[v]; if (!wB) continue;
    const wF = n - wB; if (!wF) break;
    sB += v * h2[v];
    const mB = sB / wB, mF = (sa - sB) / wF, s = wB * wF * (mB - mF) * (mB - mF);
    if (s > best) { best = s; th = v; }
  }
  for (let i = 0; i < n; i++) {
    const v = g[i] <= th ? 0 : 255;
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  return img;
}

export function preprocessCanvasForOcr(canvas) {
  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  ctx.putImageData(preprocessImageData(img), 0, 0);
  return canvas;
}
