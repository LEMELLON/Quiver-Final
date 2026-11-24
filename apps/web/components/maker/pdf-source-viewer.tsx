'use client'
import { useEffect, useRef, useState } from 'react'
import type { PdfDoc, PdfRun } from '@quiver/doc-ingest'
import { ZoomIn, ZoomOut, Loader2 } from 'lucide-react'
import { matchPdfRunBoxes } from '@/lib/pdf-highlights'
import type { Mark, MarkKind } from '@/lib/marks'

const BOX_STYLE: Record<MarkKind, string> = {
  source: 'bg-yellow-300/45 ring-1 ring-yellow-500/40',
  question: 'bg-indigo-400/35 ring-1 ring-indigo-600/50',
  answer: 'bg-emerald-400/45 ring-1 ring-emerald-600/50',
  highlight: 'bg-orange-300/50 ring-1 ring-orange-500/40',
}

type PageProps = {
  pdf: PdfDoc
  pageNo: number
  scale: number
  marks: Mark[]
  onSelectQuestion: (id: string) => void
  onCaptureSelection: () => void
}

function PdfPageCanvas({ pdf, pageNo, scale, marks, onSelectQuestion, onCaptureSelection }: PageProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [visible, setVisible] = useState(pageNo <= 3)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [runs, setRuns] = useState<PdfRun[]>([])

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) setVisible(true) },
      { rootMargin: '300px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    let alive = true
    void pdf.pageSize(pageNo).then((s) => { if (alive) setSize(s) })
    return () => { alive = false }
  }, [pdf, pageNo])

  useEffect(() => {
    if (!visible || !canvasRef.current) return
    let alive = true
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    void pdf.render(pageNo, canvasRef.current, scale * dpr).catch(() => {})
    void pdf.textRuns(pageNo).then((r) => { if (alive) setRuns(r) }).catch(() => {})
    return () => { alive = false }
  }, [pdf, pageNo, scale, visible])

  const w = (size?.width ?? 612) * scale
  const h = (size?.height ?? 792) * scale
  const boxes = matchPdfRunBoxes(runs, marks)

  return (
    <div
      ref={hostRef}
      id={`src-page-${pageNo}`}
      data-page={pageNo}
      className="relative mx-auto overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm"
      style={{ width: w, height: h }}
      onMouseUp={onCaptureSelection}
      onKeyUp={onCaptureSelection}
    >
      <span className="pointer-events-none absolute right-2.5 top-2 z-20 rounded bg-slate-900/70 px-2 py-0.5 text-[11px] font-medium text-white">
        Page {pageNo}
      </span>
      <canvas ref={canvasRef} style={{ width: w, height: h }} className="block" />
      <div className="pointer-events-none absolute inset-0 z-10 mix-blend-multiply">
        {boxes.map((b, i) => (
          <div
            key={`${b.id}-${b.kind}-${i}`}
            data-q={b.kind === 'highlight' ? undefined : b.id}
            style={{
              left: b.rect[0] * scale,
              top: b.rect[1] * scale,
              width: Math.max(4, b.rect[2] * scale),
              height: Math.max(10, b.rect[3] * scale),
            }}
            className={`absolute rounded-[2px] ${BOX_STYLE[b.kind]} ${b.kind !== 'highlight' ? 'pointer-events-auto cursor-pointer' : ''}`}
            onClick={b.kind !== 'highlight' ? () => onSelectQuestion(b.id) : undefined}
            title={b.kind !== 'highlight' ? 'Jump to question' : undefined}
          />
        ))}
      </div>
      <div className="absolute inset-0 z-10 select-text overflow-hidden">
        {runs.map((r, i) => (
          <span
            key={i}
            style={{
              left: r.rect[0] * scale,
              top: r.rect[1] * scale,
              width: Math.max(2, r.rect[2] * scale),
              height: Math.max(8, r.rect[3] * scale),
              fontSize: Math.max(8, r.rect[3] * scale * 0.9),
              lineHeight: 1,
            }}
            className="absolute whitespace-pre text-transparent selection:bg-indigo-500/30"
          >
            {r.text}
          </span>
        ))}
      </div>
    </div>
  )
}

export function PdfSourceViewer({
  url,
  marksFor,
  onSelectQuestion,
  onCaptureSelection,
}: {
  url: string
  marksFor: (pageNo: number) => Mark[]
  onSelectQuestion: (id: string) => void
  onCaptureSelection: () => void
}) {
  const [pdf, setPdf] = useState<PdfDoc | null>(null)
  const [error, setError] = useState('')
  const [scale, setScale] = useState(1.05)

  useEffect(() => {
    let alive = true
    let doc: PdfDoc | null = null
    void (async () => {
      try {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const bytes = new Uint8Array(await res.arrayBuffer())
        const { openPdf } = await import('@quiver/doc-ingest')
        doc = await openPdf(bytes, '/pdf/')
        if (!alive) {
          await doc.destroy()
          return
        }
        setPdf(doc)
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'Could not load PDF.')
      }
    })()
    return () => {
      alive = false
      if (doc) void doc.destroy()
    }
  }, [url])

  if (error) return <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">Failed to render PDF: {error}</p>
  if (!pdf) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-600">
        <Loader2 className="size-4 animate-spin" /> Loading PDF document...
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="sticky top-0 z-30 flex items-center justify-between rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-xs text-slate-600 shadow-xs backdrop-blur">
        <span>{pdf.pageCount} pages</span>
        <div className="flex items-center gap-1.5">
          <button type="button" className="rounded p-1 hover:bg-slate-100" aria-label="Zoom out" onClick={() => setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))}>
            <ZoomOut className="size-3.5" />
          </button>
          <span className="w-11 text-center font-medium tabular-nums">{Math.round(scale * 100)}%</span>
          <button type="button" className="rounded p-1 hover:bg-slate-100" aria-label="Zoom in" onClick={() => setScale((s) => Math.min(2.0, +(s + 0.15).toFixed(2)))}>
            <ZoomIn className="size-3.5" />
          </button>
        </div>
      </div>
      <div className="space-y-4 pb-4">
        {Array.from({ length: pdf.pageCount }, (_, i) => i + 1).map((pageNo) => (
          <PdfPageCanvas
            key={pageNo}
            pdf={pdf}
            pageNo={pageNo}
            scale={scale}
            marks={marksFor(pageNo)}
            onSelectQuestion={onSelectQuestion}
            onCaptureSelection={onCaptureSelection}
          />
        ))}
      </div>
    </div>
  )
}
