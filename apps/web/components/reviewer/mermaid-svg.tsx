'use client'
import { useEffect, useId, useState } from 'react'

/**
 * Renders Mermaid source as an <img> data URL. Safety choice: an <img> never executes scripts and needs no
 * dangerouslySetInnerHTML, so it is simpler than sanitizing the SVG; mermaid also runs with securityLevel 'strict'
 * and htmlLabels off (plain SVG text renders reliably inside <img>).
 */
export function MermaidSvg({ source }: { source: string }) {
  const id = `mm${useId().replace(/\W/g, '')}`
  const [out, setOut] = useState<{ source: string; src: string | null } | null>(null)

  useEffect(() => {
    let live = true
    ;(async () => {
      const mermaid = (await import('mermaid')).default
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', flowchart: { htmlLabels: false } })
      const { svg } = await mermaid.render(id, source)
      if (live) setOut({ source, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` })
    })().catch(() => live && setOut({ source, src: null }))
    return () => { live = false }
  }, [source, id])

  if (!out || out.source !== source) return <p className="p-2 text-sm text-gray-700">Rendering diagram...</p>
  // eslint-disable-next-line @next/next/no-img-element -- data URL, nothing to optimize
  return out.src ? <img src={out.src} alt="Concept diagram" className="size-full object-contain" /> : <p role="alert" className="p-2 text-sm text-red-700">Could not render this diagram.</p>
}
