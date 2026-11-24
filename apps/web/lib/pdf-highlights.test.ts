import { describe, expect, it } from 'vitest'
import { matchPdfRunBoxes } from './pdf-highlights'

describe('matchPdfRunBoxes', () => {
  it('maps snippet matches onto exact PdfRun bounding rects', () => {
    const runs = [
      { pageNo: 1, text: 'The ', rect: [10, 20, 20, 12] as [number, number, number, number] },
      { pageNo: 1, text: 'mitochondria ', rect: [30, 20, 70, 12] as [number, number, number, number] },
      { pageNo: 1, text: 'produces ATP.', rect: [100, 20, 80, 12] as [number, number, number, number] },
    ]
    const boxes = matchPdfRunBoxes(runs, [
      { id: 'q1', kind: 'answer', snippet: 'mitochondria' },
      { id: 'q2', kind: 'source', snippet: 'nonexistent text' },
    ])
    expect(boxes).toEqual([
      { id: 'q1', kind: 'answer', rect: [30, 20, 70, 12] },
    ])
  })
})
