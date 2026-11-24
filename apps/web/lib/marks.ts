export type MarkKind = 'source' | 'question' | 'answer' | 'highlight'
export type Mark = { id: string; kind: MarkKind; snippet: string }
export type Segment = { text: string; mark?: Mark }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** First case-insensitive, whitespace-tolerant occurrence of the snippet, or null. */
function find(text: string, snippet: string): { start: number; end: number } | null {
  const words = snippet.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return null
  const m = new RegExp(words.map(escape).join('\\s+'), 'i').exec(text)
  return m ? { start: m.index, end: m.index + m[0].length } : null
}

/**
 * Splits text into plain and marked segments. Where marks overlap, the mark that starts
 * earlier wins (ties: shorter, then input order); the rest of a longer mark still shows.
 * A mark fully inside another covering mark wins over it (the outer mark is split around it).
 */
export function markSegments(text: string, marks: Mark[]): Segment[] {
  const found = marks.flatMap((mark, order) => {
    const r = find(text, mark.snippet)
    return r ? [{ mark, order, ...r }] : []
  })
  found.sort((a, b) => a.start - b.start || a.end - a.start - (b.end - b.start) || a.order - b.order)

  const cuts = [...new Set([0, text.length, ...found.flatMap((f) => [f.start, f.end])])].sort((a, b) => a - b)
  const out: Segment[] = []
  for (let i = 0; i < cuts.length - 1; i++) {
    const [from, to] = [cuts[i]!, cuts[i + 1]!]
    const covering = found.filter((f) => f.start <= from && f.end >= to)
    const nested = covering.filter((f) => covering.some((g) => g !== f && g.start <= f.start && g.end >= f.end))
    const winner = (nested.length ? nested.reduce((a, b) => (b.end - b.start < a.end - a.start ? b : a)) : covering[0])?.mark
    const prev = out.at(-1)
    if (prev && prev.mark === winner) prev.text += text.slice(from, to)
    else out.push({ text: text.slice(from, to), ...(winner && { mark: winner }) })
  }
  return out
}
