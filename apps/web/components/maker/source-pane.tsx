'use client'
import { useEffect, useMemo, useState } from 'react'
import { sanitizeHtml } from '@quiver/doc-ingest'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import { Eye, FileText, Highlighter, Plus, Sparkles } from 'lucide-react'
import { useSignedUrls } from '../reviewer/use-signed-urls'
import { markSegments, type Mark, type MarkKind } from '@/lib/marks'
import { PdfSourceViewer } from './pdf-source-viewer'
import { PptxSourceViewer } from './pptx-source-viewer'
import type { FigureInfo, Highlight, MakerQuestion, PageInfo, SourceInfo } from './types'

const COLOR: Record<MarkKind, string> = {
  source: 'bg-yellow-200', question: 'bg-indigo-200', answer: 'bg-emerald-200', highlight: 'bg-orange-200',
}
const PDF = 'application/pdf'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const isImage = (mime: string, name: string) => mime.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(name)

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
  onCreateFromSelection?: (sel: { sourceId: string; pageNo: number; text: string }) => void
  onAssignSnippet?: (field: 'source_snippet' | 'answer_snippet', pageNo: number, text: string) => void
}

export function SourcePane(p: Props) {
  const [view, setView] = useState<'visual' | 'text'>('visual')
  const [pending, setPending] = useState<{ page: number; text: string } | null>(null)
  const [status, setStatus] = useState('')
  const source = p.sources.find((s) => s.id === p.sourceId)
  const pages = useMemo(() => p.pages.filter((x) => x.source_id === p.sourceId), [p.pages, p.sourceId])
  const figures = useMemo(() => p.figures.filter((f) => f.source_id === p.sourceId), [p.figures, p.sourceId])
  const selected = p.questions.find((q) => q.id === p.selected?.id)

  const urls = useSignedUrls([
    ...(source?.storage_path ? [source.storage_path] : []),
    ...figures.map((f) => f.storage_path),
  ])
  const fileUrl = source?.storage_path ? urls[source.storage_path] : undefined

  const isPdf = source?.mime_type === PDF || /\.pdf$/i.test(source?.filename ?? '')
  const isPptx = source?.mime_type === PPTX || /\.pptx$/i.test(source?.filename ?? '')
  const isDocx = source?.mime_type === DOCX || /\.docx$/i.test(source?.filename ?? '')
  const isImg = source ? isImage(source.mime_type, source.filename) : false

  // Bidirectional sync: bring the selected question's page/marks into view.
  useEffect(() => {
    if (!selected || selected.source_id !== p.sourceId) return
    const page = document.getElementById(`src-page-${selected.source_page}`)
    ;(page?.querySelector(`mark[data-q="${selected.id}"], div[data-q="${selected.id}"]`) ?? page)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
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
    window.getSelection()?.removeAllRanges()
    setStatus('Highlight saved.')
  }

  const textFallback = (
    <div className="space-y-4">
      {pages.map((page) => (
        <article key={page.page_no} id={`src-page-${page.page_no}`} data-page={page.page_no} className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs" onMouseUp={captureSelection} onKeyUp={captureSelection}>
          <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-1.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Page {page.page_no}</h3>
          </div>
          <p className="whitespace-pre-wrap text-pretty text-sm leading-relaxed text-slate-800">
            {markSegments(page.extracted_text, marksFor(page.page_no)).map((seg, i) =>
              seg.mark ? (
                <mark
                  key={i} data-q={seg.mark.kind === 'highlight' ? undefined : seg.mark.id} className={`${COLOR[seg.mark.kind]} rounded-xs px-0.5 text-slate-900`}
                  {...(seg.mark.kind !== 'highlight' && {
                    role: 'button', tabIndex: 0, title: 'Jump to question',
                    onClick: () => p.onSelectQuestion(seg.mark!.id),
                    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter') p.onSelectQuestion(seg.mark!.id) },
                  })}
                >{seg.text}</mark>
              ) : seg.text,
            )}
          </p>
          {figures.filter((f) => f.page_no === page.page_no).map((f) => urls[f.storage_path] && (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
            <img key={f.id} src={urls[f.storage_path]} loading="lazy" alt={f.caption ?? `Figure on page ${page.page_no} of ${source?.filename}`} className="mt-3 max-h-96 max-w-full rounded-md border border-slate-200" />
          ))}
        </article>
      ))}
    </div>
  )

  return (
    <section aria-label="Source pane" className="flex min-w-0 flex-1 flex-col bg-slate-100/80">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <label htmlFor="src-pick" className="sr-only">Source</label>
          <select id="src-pick" className="input max-w-xs py-1.5 text-sm font-medium" value={p.sourceId ?? ''} onChange={(e) => p.onSourceChange(e.target.value)}>
            {!p.sources.length && <option value="">No sources uploaded</option>}
            {p.sources.map((s) => <option key={s.id} value={s.id}>{s.filename}</option>)}
          </select>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-medium">
            <button type="button" onClick={() => setView('visual')} className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${view === 'visual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}>
              <Eye className="size-3.5" /> Visual
            </button>
            <button type="button" onClick={() => setView('text')} className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${view === 'text' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}>
              <FileText className="size-3.5" /> Text
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-slate-600">
          <span className="rounded bg-yellow-200 px-1.5 py-0.5 text-slate-900">Source</span>
          <span className="rounded bg-indigo-200 px-1.5 py-0.5 text-slate-900">Question</span>
          <span className="rounded bg-emerald-200 px-1.5 py-0.5 text-slate-900">Answer</span>
          <span className="rounded bg-orange-200 px-1.5 py-0.5 text-slate-900">Highlight</span>
        </div>
      </div>

      {pending && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50 px-4 py-2 text-xs">
          <span className="line-clamp-1 font-medium text-indigo-950">
            Selected (p.{pending.page}): &ldquo;{pending.text}&rdquo;
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className="btn-secondary px-2.5 py-1 text-xs" onClick={highlight}>
              <Highlighter className="mr-1 size-3.5 text-orange-600" /> Highlight
            </button>
            {p.onCreateFromSelection && p.sourceId && (
              <button
                type="button"
                className="btn px-2.5 py-1 text-xs"
                onClick={() => {
                  p.onCreateFromSelection!({ sourceId: p.sourceId!, pageNo: pending.page, text: pending.text })
                  setPending(null)
                  window.getSelection()?.removeAllRanges()
                }}
              >
                <Plus className="mr-1 size-3.5" /> Create question
              </button>
            )}
            {selected && p.onAssignSnippet && (
              <>
                <button
                  type="button"
                  className="btn-secondary px-2.5 py-1 text-xs"
                  onClick={() => {
                    p.onAssignSnippet!('answer_snippet', pending.page, pending.text)
                    setPending(null)
                    window.getSelection()?.removeAllRanges()
                  }}
                >
                  <Sparkles className="mr-1 size-3.5 text-emerald-600" /> Set as answer
                </button>
                <button
                  type="button"
                  className="btn-secondary px-2.5 py-1 text-xs"
                  onClick={() => {
                    p.onAssignSnippet!('source_snippet', pending.page, pending.text)
                    setPending(null)
                    window.getSelection()?.removeAllRanges()
                  }}
                >
                  Set as source
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {status && <p role="status" aria-live="polite" className="border-b border-slate-200 bg-white px-4 py-1 text-xs text-slate-600">{status}</p>}

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {!p.sources.length && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
            Upload a PDF, PPTX, DOCX, or text source on the subject page to view and highlight it here.
          </div>
        )}

        {p.sources.length > 0 && view === 'text' && textFallback}

        {p.sources.length > 0 && view === 'visual' && (
          <>
            {isPdf && fileUrl && (
              <PdfSourceViewer key={fileUrl} url={fileUrl} marksFor={marksFor} onSelectQuestion={p.onSelectQuestion} onCaptureSelection={captureSelection} />
            )}
            {isPptx && fileUrl && (
              <PptxSourceViewer key={fileUrl} url={fileUrl} marksFor={marksFor} onSelectQuestion={p.onSelectQuestion} onCaptureSelection={captureSelection} />
            )}
            {isDocx && pages.some((x) => x.formatted_html) && (
              <div className="space-y-4">
                {pages.map((page) => (
                  <article
                    key={page.page_no}
                    id={`src-page-${page.page_no}`}
                    data-page={page.page_no}
                    className="mx-auto max-w-2xl rounded-lg border border-slate-200 bg-white p-8 shadow-sm"
                    onMouseUp={captureSelection}
                    onKeyUp={captureSelection}
                  >
                    <div className="doc-prose" dangerouslySetInnerHTML={{ __html: sanitizeHtml(page.formatted_html ?? '') }} />
                  </article>
                ))}
              </div>
            )}
            {isImg && fileUrl && (
              <div className="space-y-4">
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-white p-2 shadow-sm">
                  {/* eslint-disable-next-line @next/next/no-img-element -- signed URL */}
                  <img src={fileUrl} alt={source?.filename ?? 'Source image'} className="mx-auto max-h-[65dvh] rounded object-contain" />
                </div>
                {textFallback}
              </div>
            )}
            {!isPdf && !isPptx && !(isDocx && pages.some((x) => x.formatted_html)) && !isImg && textFallback}
          </>
        )}
      </div>
    </section>
  )
}
