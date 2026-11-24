import type { PdfRun } from '@quiver/doc-ingest'
import type { Mark, MarkKind } from './marks'

export type PdfHighlightBox = {
  id: string
  kind: MarkKind
  rect: [number, number, number, number]
}

type Span = { start: number; end: number; rect: [number, number, number, number] }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Maps text-based Marks onto exact PDF run bounding rectangles for a single page. */
export function matchPdfRunBoxes(runs: PdfRun[], marks: Mark[]): PdfHighlightBox[] {
  if (!runs.length || !marks.length) return []
  let full = ''
  const spans: Span[] = []
  let prevY: number | null = null

  for (const r of runs) {
    if (!r.text) continue
    if (full.length > 0 && prevY !== null && Math.abs(r.rect[1] - prevY) > 2) {
      full += ' '
    } else if (full.length > 0 && !full.endsWith(' ') && !r.text.startsWith(' ')) {
      // keep tight inline runs contiguous unless pdfjs split words with spaces
    }
    const start = full.length
    full += r.text
    spans.push({ start, end: full.length, rect: r.rect })
    prevY = r.rect[1]
  }

  const boxes: PdfHighlightBox[] = []
  for (const mark of marks) {
    const words = mark.snippet.trim().split(/\s+/).filter(Boolean)
    if (!words.length) continue
    const m = new RegExp(words.map(escapeRe).join('\\s*'), 'i').exec(full)
    if (!m) continue
    const mStart = m.index
    const mEnd = mStart + m[0].length
    for (const s of spans) {
      if (s.end > mStart && s.start < mEnd) {
        boxes.push({ id: mark.id, kind: mark.kind, rect: s.rect })
      }
    }
  }
  return boxes
}
