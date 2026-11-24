import type { CSSProperties } from 'react'
import { PAGE_H, PAGE_W, type El } from '@/lib/reviewer'
import { MermaidSvg } from './mermaid-svg'

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Absolute box + user style; shared by the editor canvas and the print views. */
export function elementStyle(el: El): CSSProperties {
  const s = el.style_json
  return {
    position: 'absolute', left: el.x, top: el.y, width: el.w, height: el.h, zIndex: el.z_index,
    fontSize: s.fontSize ?? 14, color: s.color ?? '#111827', backgroundColor: s.background, border: s.border ? '1px solid #374151' : undefined,
  }
}

/** Content of one element, rendered from its override_payload snapshot (never from the source question). */
export function ElementBody({ el, urls }: { el: El; urls: Record<string, string> }) {
  const p = el.override_payload
  switch (el.element_type) {
    case 'question_copy':
      return (
        <div className="space-y-1 p-2">
          <p className="font-semibold whitespace-pre-wrap">{str(p.stem)}</p>
          <ol className="list-[upper-alpha] pl-6">
            {(Array.isArray(p.choices) ? p.choices : []).map((c, i) => <li key={i}>{String(c)}</li>)}
          </ol>
          {str(p.answer) && <p>Answer: <strong>{str(p.answer)}</strong></p>}
        </div>
      )
    case 'keypoint':
    case 'text':
      return <p className="p-2 whitespace-pre-wrap">{str(p.text)}</p>
    case 'flashcard':
      return (
        <div className="space-y-1 p-2">
          <p className="font-semibold whitespace-pre-wrap">{str(p.front)}</p>
          <hr className="border-gray-400" />
          <p className="whitespace-pre-wrap">{str(p.back)}</p>
        </div>
      )
    case 'diagram': {
      if (str(p.mermaid)) return <MermaidSvg source={str(p.mermaid)} />
      const url = urls[str(p.path)]
      // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
      return url ? <img src={url} alt={str(p.caption) || 'Figure'} className="size-full object-contain" /> : <p className="p-2 text-sm">Figure unavailable</p>
    }
    case 'shape':
      return null
    case 'qr_block':
      return <p className="p-2 text-sm">QR block</p>
    default:
      throw new Error(`unknown element ${el.element_type satisfies never}`)
  }
}

/** Static A4 pages (print + preview). Page count = highest used page_index + 1. */
export function PrintPages({ elements, urls }: { elements: El[]; urls: Record<string, string> }) {
  const count = Math.max(1, ...elements.map((e) => e.page_index + 1))
  return (
    <div className="space-y-6 print:space-y-0">
      {Array.from({ length: count }, (_, i) => (
        <section key={i} aria-label={`Page ${i + 1}`} className="print-page relative mx-auto overflow-hidden bg-white shadow print:shadow-none" style={{ width: PAGE_W, height: PAGE_H }}>
          {elements.filter((e) => e.page_index === i).map((e) => (
            <div key={e.id} style={elementStyle(e)} className="overflow-hidden"><ElementBody el={e} urls={urls} /></div>
          ))}
        </section>
      ))}
    </div>
  )
}
