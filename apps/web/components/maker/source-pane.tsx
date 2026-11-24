'use client'
import { useEffect, useMemo, useState } from 'react'
import { sanitizeHtml } from '@quiver/doc-ingest'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import { markSegments, type Mark, type MarkKind } from '@/lib/marks'
import type { FigureInfo, Highlight, MakerQuestion, PageInfo, SourceInfo } from './types'

const COLOR: Record<MarkKind, string> = {
  source: 'bg-yellow-200', question: 'bg-blue-200', answer: 'bg-green-200', highlight: 'bg-orange-200',
}
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

type Props = {
  userId: string
  sources: SourceInfo[]
  pages: PageInfo[]
  figures: FigureInfo[]
  highlights: Highlight[]
  questions: MakerQuestion[]
  sourceId: string | null
  onSourceChange: (id: string) => void
  selected: { id: string; nonce: number } | null
  onSelectQuestion: (id: string) => void
  onHighlightAdded: (h: Highlight) => void
}

export function SourcePane(p: Props) {
  const [html, setHtml] = useState(false)
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<{ page: number; text: string } | null>(null)
  const [status, setStatus] = useState('')
  const source = p.sources.find((s) => s.id === p.sourceId)
  const pages = useMemo(() => p.pages.filter((x) => x.source_id === p.sourceId), [p.pages, p.sourceId])
  const figures = useMemo(() => p.figures.filter((f) => f.source_id === p.sourceId), [p.figures, p.sourceId])
  const canHtml = source?.mime_type === DOCX && pages.some((x) => x.formatted_html)
  const selected = p.questions.find((q) => q.id === p.selected?.id)

  // Signed URLs for figures of the visible source (private bucket); fetched once per source.
  useEffect(() => {
    if (!figures.length) return
    let live = true
    createOperationalBrowserClient().storage.from('sources').createSignedUrls(figures.map((f) => f.storage_path), 3600).then(({ data }) => {
      if (live && data) setUrls((u) => ({ ...u, ...Object.fromEntries(data.flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl]] : []))) }))
    })
    return () => { live = false }
  }, [figures])

  // Bidirectional sync: bring the selected question's page/marks into view.
  useEffect(() => {
    if (!selected || selected.source_id !== p.sourceId) return
    const page = document.getElementById(`src-page-${selected.source_page}`)
    ;(page?.querySelector(`mark[data-q="${selected.id}"]`) ?? page)?.scrollIntoView({ block: 'nearest' })
  }, [p.selected, selected, p.sourceId])

  function marksFor(pageNo: number): Mark[] {
    const own = p.questions.filter((q) => q.source_id === p.sourceId && q.source_page === pageNo)
    const marks: Mark[] = own.map((q) => ({ id: q.id, kind: 'source', snippet: q.source_snippet }))
    if (selected && selected.source_id === p.sourceId && selected.source_page === pageNo) {
      marks.push({ id: selected.id, kind: 'question', snippet: selected.question_snippet }, { id: selected.id, kind: 'answer', snippet: selected.answer_snippet })
    }
    for (const h of p.highlights) if (h.source_id === p.sourceId && h.page_no === pageNo) marks.push({ id: h.id, kind: 'highlight', snippet: h.snippet })
    return marks
  }

  function captureSelection() {
    const sel = window.getSelection()
    const text = sel?.toString().trim() ?? ''
    const page = Number((sel?.anchorNode?.parentElement?.closest('[data-page]') as HTMLElement | null)?.dataset.page)
    setPending(text && page ? { page, text: text.slice(0, 2000) } : null)
  }

  async function highlight() {
    if (!pending || !p.sourceId) return
    const { data, error } = await createOperationalBrowserClient().from('standalone_highlights')
      .insert({ source_id: p.sourceId, user_id: p.userId, page_no: pending.page, snippet: pending.text, color: 'orange' })
      .select('id, source_id, page_no, snippet').single()
    if (error || !data) return setStatus('Could not save the highlight.')
    p.onHighlightAdded(data)
    setPending(null)
    setStatus('Highlight saved.')
  }

  return (
    <section aria-label="Source pane" className="flex min-w-0 flex-1 flex-col gap-3 overflow-auto p-4">
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor="src-pick" className="mb-1 block text-sm font-medium">Source</label>
          <select id="src-pick" className="input" value={p.sourceId ?? ''} onChange={(e) => p.onSourceChange(e.target.value)}>
            {!p.sources.length && <option value="">No sources</option>}
            {p.sources.map((s) => <option key={s.id} value={s.id}>{s.filename}</option>)}
          </select>
        </div>
        {canHtml && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={html} onChange={(e) => setHtml(e.target.checked)} /> Formatted view
          </label>
        )}
        <button type="button" className="btn" disabled={!pending || html} onClick={highlight}>Highlight selection</button>
        <p role="status" aria-live="polite" className="text-sm text-gray-700">{status}</p>
      </div>

      <p className="text-sm text-gray-700">
        <mark className="bg-yellow-200">source</mark> <mark className="bg-blue-200">question</mark> <mark className="bg-green-200">answer</mark> <mark className="bg-orange-200">your highlight</mark>
      </p>

      {!p.sources.length && <p className="text-gray-700">Upload a source on the subject page to see it here.</p>}
      {pages.map((page) => (
        <article key={page.page_no} id={`src-page-${page.page_no}`} data-page={page.page_no} className="card space-y-2 p-4" onMouseUp={captureSelection} onKeyUp={captureSelection}>
          <h3 className="text-sm font-semibold text-gray-700">Page <span className="tabular-nums">{page.page_no}</span></h3>
          {html && page.formatted_html ? (
            // Stored HTML is untrusted: it is sanitized on every read.
            <div className="prose-sm" dangerouslySetInnerHTML={{ __html: sanitizeHtml(page.formatted_html) }} />
          ) : (
            <p className="whitespace-pre-wrap text-pretty text-sm leading-relaxed">
              {markSegments(page.extracted_text, marksFor(page.page_no)).map((seg, i) =>
                seg.mark ? (
                  <mark
                    key={i} data-q={seg.mark.kind === 'highlight' ? undefined : seg.mark.id} className={`${COLOR[seg.mark.kind]} text-gray-900`}
                    {...(seg.mark.kind !== 'highlight' && {
                      role: 'button', tabIndex: 0, title: 'Jump to question',
                      onClick: () => p.onSelectQuestion(seg.mark!.id),
                      onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter') p.onSelectQuestion(seg.mark!.id) },
                    })}
                  >{seg.text}</mark>
                ) : seg.text,
              )}
            </p>
          )}
          {figures.filter((f) => f.page_no === page.page_no).map((f) => urls[f.storage_path] && (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL, not optimizable by next/image
            <img key={f.id} src={urls[f.storage_path]} loading="lazy" alt={f.caption ?? `Figure on page ${page.page_no} of ${source?.filename}`} className="max-h-96 max-w-full rounded-md border border-gray-300" />
          ))}
        </article>
      ))}
    </section>
  )
}
