'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import { rankFigures } from '@quiver/ai-aqg'
import {
  EDIT_FIELDS, PAGE_H, PAGE_W, elementTerms, fieldValue, makeElement, payloadPatch, restack, type Addable, type El,
} from '@/lib/reviewer'
import { createSaver, type ElPatch } from '@/lib/reviewer-store'
import { CanvasItem } from './canvas-item'
import { DiagramPanel } from './diagram-panel'
import { Tray, type TrayData } from './tray'
import { useSignedUrls } from './use-signed-urls'

type Props = {
  reviewer: { id: string; title: string }
  initial: El[]
  tray: TrayData
  sources: { id: string; filename: string }[]
}

export function ReviewerEditor({ reviewer, initial, tray, sources }: Props) {
  const [sb] = useState(createOperationalBrowserClient)
  const [error, setError] = useState('')
  const [saver] = useState(() => createSaver(sb, setError))
  const [elements, setElements] = useState(initial)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  // shortcut: trailing empty pages exist only in this session (no pages table); they reappear only once they hold an element.
  const [pageCount, setPageCount] = useState(Math.max(1, ...initial.map((e) => e.page_index + 1)))
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [suggested, setSuggested] = useState<string[]>([])
  const [suggesting, setSuggesting] = useState(false)
  const [trayOpen, setTrayOpen] = useState(true)

  const urls = useSignedUrls([...tray.figures.map((f) => f.storage_path), ...elements.flatMap((e) => (typeof e.override_payload.path === 'string' ? [e.override_payload.path] : []))])
  const selected = elements.find((e) => e.id === selectedId) ?? null

  useEffect(() => () => { void saver.flush() }, [saver])

  const update = useCallback((id: string, patch: ElPatch) => {
    setElements((els) => els.map((e) => (e.id === id ? { ...e, ...patch } : e)))
    saver.patch(id, patch)
  }, [saver])
  const onMove = useCallback((id: string, x: number, y: number) => update(id, { x, y }), [update])
  const onResize = useCallback((id: string, w: number, h: number) => update(id, { w, h }), [update])

  function remove(id: string) {
    setElements((els) => els.filter((e) => e.id !== id))
    setSelectedId(null)
    void saver.remove(id)
  }

  function add(a: Addable) {
    const onPage = elements.filter((e) => e.page_index === page)
    const el = { ...makeElement(a, reviewer.id, page, onPage.length), z_index: Math.max(-1, ...onPage.map((e) => e.z_index)) + 1 }
    setElements((els) => [...els, el])
    setSelectedId(el.id)
    saver.insert(el)
  }

  function removeLastPage() {
    const last = pageCount - 1
    elements.filter((e) => e.page_index === last).forEach((e) => remove(e.id))
    setPageCount(last)
    setPage((p) => Math.min(p, last - 1))
    setConfirmRemove(false)
  }

  async function suggestFigures() {
    setSuggesting(true)
    const ids = [...new Set(tray.figures.map((f) => f.source_id))]
    const { data } = await sb.from('source_pages').select('source_id, page_no, extracted_text').in('source_id', ids)
    const terms = elementTerms(elements)
    setSuggested(ids.flatMap((sid) => rankFigures(
      tray.figures.filter((f) => f.source_id === sid),
      (data ?? []).filter((p) => p.source_id === sid).map((p) => ({ pageNo: p.page_no, text: p.extracted_text })),
      terms,
    )))
    setSuggesting(false)
  }

  const style = selected?.style_json ?? {}
  const setStyle = (s: Partial<El['style_json']>) => selected && update(selected.id, { style_json: { ...style, ...s } })
  const base = `/reviewer/${reviewer.id}`

  return (
    <div data-wide className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-balance">{reviewer.title}</h1>
        <button type="button" className="btn" aria-expanded={trayOpen} onClick={() => setTrayOpen((o) => !o)}>{trayOpen ? 'Hide tray' : 'Show tray'}</button>
        <Link href={`${base}/print`} className="text-blue-700 underline">Print cheat sheet</Link>
        <Link href={`${base}/flashcards`} className="text-blue-700 underline">Flashcard sheet</Link>
        <Link href={`${base}/exam`} className="text-blue-700 underline">QR exam</Link>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>

      <div className={`grid gap-4 ${trayOpen ? 'lg:grid-cols-[20rem_1fr]' : ''}`}>
        {trayOpen && (
          <aside aria-label="Asset tray" className="space-y-3 lg:h-[calc(100dvh-10rem)] lg:overflow-y-auto">
            <div className="h-96 lg:h-[28rem]">
              <Tray data={tray} urls={urls} suggested={suggested} onAdd={add} onSuggest={() => void suggestFigures()} suggesting={suggesting} />
            </div>
            <DiagramPanel reviewerId={reviewer.id} sources={sources} onInsert={(mermaid) => add({ kind: 'diagram', mermaid })} />
          </aside>
        )}

        <section aria-label="Canvas" className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {Array.from({ length: pageCount }, (_, i) => (
              <button key={i} type="button" aria-pressed={page === i} className={`rounded-md px-3 py-2 text-sm tabular-nums ${page === i ? 'bg-blue-700 text-white' : 'bg-white text-gray-900 ring-1 ring-gray-400'}`} onClick={() => setPage(i)}>
                Page {i + 1}
              </button>
            ))}
            <button type="button" className="btn" onClick={() => { setPageCount((c) => c + 1); setPage(pageCount) }}>Add page</button>
            {pageCount > 1 && !confirmRemove && <button type="button" className="btn bg-red-700 hover:bg-red-800" onClick={() => setConfirmRemove(true)}>Remove last page</button>}
            {confirmRemove && (
              <>
                <span className="text-sm">Delete page {pageCount} and its elements?</span>
                <button type="button" className="btn bg-red-700 hover:bg-red-800" onClick={removeLastPage}>Confirm</button>
                <button type="button" className="btn" onClick={() => setConfirmRemove(false)}>Cancel</button>
              </>
            )}
          </div>

          {selected ? (
            <div className="card space-y-3 p-4" aria-label="Element settings">
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-sm font-medium">Font size
                  <input type="number" min={8} max={72} value={style.fontSize ?? 14} onChange={(e) => setStyle({ fontSize: Number(e.target.value) })} className="input mt-1 w-20" />
                </label>
                <label className="text-sm font-medium">Text color
                  <input type="color" value={style.color ?? '#111827'} onChange={(e) => setStyle({ color: e.target.value })} className="mt-1 block h-10 w-14" />
                </label>
                <label className="text-sm font-medium">Background
                  <input type="color" value={style.background ?? '#ffffff'} onChange={(e) => setStyle({ background: e.target.value })} className="mt-1 block h-10 w-14" />
                </label>
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={!!style.border} onChange={(e) => setStyle({ border: e.target.checked })} /> Border
                </label>
                <button type="button" className="btn" onClick={() => update(selected.id, { z_index: restack(elements, selected.id, 'forward') })}>Bring forward</button>
                <button type="button" className="btn" onClick={() => update(selected.id, { z_index: restack(elements, selected.id, 'back') })}>Send back</button>
                <button type="button" className="btn bg-red-700 hover:bg-red-800" onClick={() => remove(selected.id)}>Delete</button>
              </div>
              {EDIT_FIELDS[selected.element_type].length > 0 && (
                <div className="grid gap-3 md:grid-cols-2">
                  {EDIT_FIELDS[selected.element_type].map((f) => (
                    <label key={f.key} className="text-sm font-medium">{f.label}
                      <textarea
                        rows={f.list ? 4 : 2} className="input mt-1" value={fieldValue(selected, f.key, f.list)}
                        onChange={(e) => update(selected.id, payloadPatch(selected, f.key, e.target.value, f.list))}
                      />
                    </label>
                  ))}
                </div>
              )}
              <p className="text-sm text-gray-700">Edits change this reviewer only; the original question is never modified. Arrow keys nudge 1px (Shift: 10px).</p>
            </div>
          ) : (
            <p className="text-sm text-gray-700">Add something from the tray, then click an element to edit, drag or resize it.</p>
          )}

          <div className="overflow-auto rounded-md bg-gray-200 p-4">
            <div
              aria-label={`Page ${page + 1}`}
              className="relative mx-auto bg-white shadow"
              style={{ width: PAGE_W, height: PAGE_H }}
              onPointerDown={(e) => { if (e.target === e.currentTarget) setSelectedId(null) }}
            >
              {elements.filter((e) => e.page_index === page).map((e) => (
                <CanvasItem key={e.id} el={e} urls={urls} selected={e.id === selectedId} onSelect={setSelectedId} onMove={onMove} onResize={onResize} onDelete={remove} />
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
