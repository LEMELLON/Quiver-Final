import { describe, it, expect } from 'vitest';
import { preprocessImageData } from './ocr-preprocess.js';

function mk(px: number[][]) {
  const data = new Uint8ClampedArray(px.length * 4);
  px.forEach((p, i) => data.set([p[0], p[1], p[2], 255], i * 4));
  return { data, width: px.length, height: 1 };
}

describe('ocr-preprocess', () => {
  it('converts to grayscale and binarizes to 0/255', () => {
    const img = preprocessImageData(mk([[255, 0, 0], [0, 255, 0], [255, 255, 255], [250, 250, 250], [10, 10, 10], [255, 255, 255]]));
    for (let i = 0; i < 6; i++) {
      const [r, g, b] = [img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]];
      expect(r).toBe(g); expect(g).toBe(b); expect([0, 255]).toContain(r);
    }
  });
  it('Otsu separates two clusters', () => {
    const img = preprocessImageData(mk([[200, 200, 200], [210, 210, 210], [60, 60, 60], [50, 50, 50]].concat([[205, 205, 205], [55, 55, 55]])));
    expect(Array.from(img.data).filter((_, i) => i % 4 === 0)).toEqual([255, 255, 0, 0, 255, 0]);
  });
  it('auto-inverts dark slides so text ends up black on white', () => {
    const px = Array(9).fill([20, 20, 20]).concat([[240, 240, 240]]);
    const img = preprocessImageData(mk(px));
    expect(img.data[0]).toBe(255);
    expect(img.data[9 * 4]).toBe(0);
  });
});
