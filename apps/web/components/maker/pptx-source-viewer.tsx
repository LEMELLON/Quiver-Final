'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PptxVisualSlide } from '@quiver/doc-ingest'
import { Loader2 } from 'lucide-react'
import { markSegments, type Mark, type MarkKind } from '@/lib/marks'

const MARK_CLASS: Record<MarkKind, string> = {
  source: 'bg-yellow-200/80 text-slate-900 rounded-xs px-0.5',
  question: 'bg-indigo-200/80 text-slate-900 rounded-xs px-0.5',
  answer: 'bg-emerald-200/90 text-slate-900 rounded-xs px-0.5',
  highlight: 'bg-orange-200/80 text-slate-900 rounded-xs px-0.5',
}

type SlideWithUrls = Omit<PptxVisualSlide, 'images'> & {
  images: Array<Omit<PptxVisualSlide['images'][number], 'bytes'> & { url: string }>
}

export function PptxSourceViewer({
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
  const [slides, setSlides] = useState<SlideWithUrls[] | null>(null)
  const [error, setError] = useState('')
  const hostRef = useRef<HTMLDivElement>(null)
  const [hostWidth, setHostWidth] = useState(640)

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (w) setHostWidth(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    let alive = true
    const createdUrls: string[] = []
    void (async () => {
      try {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const blob = await res.blob()
        const { parsePptxVisual } = await import('@quiver/doc-ingest')
        const parsed = await parsePptxVisual(blob)
        if (!alive) return
        const mapped: SlideWithUrls[] = parsed.map((s) => ({
          ...s,
          images: s.images.map((img) => {
            const imgUrl = URL.createObjectURL(new Blob([new Uint8Array(img.bytes)], { type: img.mime }))
            createdUrls.push(imgUrl)
            return { x: img.x, y: img.y, w: img.w, h: img.h, mime: img.mime, url: imgUrl }
          }),
        }))
        setSlides(mapped)
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'Could not render PPTX.')
      }
    })()
    return () => {
      alive = false
      createdUrls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [url])

  const rendered = useMemo(() => slides ?? [], [slides])

  if (error) return <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">Failed to render slides: {error}</p>
  if (!slides) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-600">
        <Loader2 className="size-4 animate-spin" /> Rendering PowerPoint slides...
      </div>
    )
  }

  return (
    <div ref={hostRef} className="space-y-4 pb-4">
      {rendered.map((slide) => {
        const scale = Math.min(1, (hostWidth - 16) / slide.width)
        const marks = marksFor(slide.pageNo)
        return (
          <div
            key={slide.pageNo}
            id={`src-page-${slide.pageNo}`}
            data-page={slide.pageNo}
            className="relative mx-auto overflow-hidden rounded-lg border border-slate-200 shadow-sm"
            style={{ width: slide.width * scale, height: slide.height * scale, backgroundColor: slide.background }}
            onMouseUp={onCaptureSelection}
            onKeyUp={onCaptureSelection}
          >
            <span className="pointer-events-none absolute right-2.5 top-2 z-20 rounded bg-slate-900/70 px-2 py-0.5 text-[11px] font-medium text-white">
              Slide {slide.pageNo}
            </span>
            <div style={{ width: slide.width, height: slide.height, transform: `scale(${scale})`, transformOrigin: 'top left' }} className="relative select-text">
              {slide.images.map((img, idx) => (
                // eslint-disable-next-line @next/next/no-img-element -- local object URL from parsed pptx zip
                <img key={idx} src={img.url} alt={`Slide ${slide.pageNo} media`} style={{ left: img.x, top: img.y, width: img.w, height: img.h }} className="absolute object-contain" />
              ))}
              {slide.texts.map((box, bIdx) => (
                <div
                  key={bIdx}
                  style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
                  className="absolute overflow-hidden p-1 text-slate-900"
                >
                  {box.paragraphs.map((para, pIdx) => (
                    <p
                      key={pIdx}
                      style={{ fontSize: para.fontSize, textAlign: para.align }}
                      className={`leading-snug ${para.bold ? 'font-bold' : 'font-normal'}`}
                    >
                      {para.bullet ? '• ' : ''}
                      {markSegments(para.text, marks).map((seg, sIdx) =>
                        seg.mark ? (
                          <mark
                            key={sIdx}
                            data-q={seg.mark.kind === 'highlight' ? undefined : seg.mark.id}
                            className={`${MARK_CLASS[seg.mark.kind]} ${seg.mark.kind !== 'highlight' ? 'cursor-pointer' : ''}`}
                            onClick={seg.mark.kind !== 'highlight' ? () => onSelectQuestion(seg.mark!.id) : undefined}
                          >
                            {seg.text}
                          </mark>
                        ) : (
                          seg.text
                        ),
                      )}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}
