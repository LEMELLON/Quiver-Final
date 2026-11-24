'use client'
import { useState } from 'react'
import type { Addable, TrayQuestion } from '@/lib/reviewer'

export type TrayData = {
  questions: TrayQuestion[]
  highlights: { id: string; snippet: string }[]
  figures: { id: string; source_id: string; page_no: number; storage_path: string; caption: string | null }[]
}

const TABS = ['Questions', 'Keypoints', 'Highlights', 'Figures', 'Flashcards', 'Blocks'] as const
type Tab = (typeof TABS)[number]

const chip = 'block w-full rounded-md border border-gray-300 bg-white p-2 text-left text-sm hover:border-blue-700'

export function Tray({ data, urls, suggested, onAdd, onSuggest, suggesting }: {
  data: TrayData
  urls: Record<string, string>
  suggested: string[]
  onAdd: (a: Addable) => void
  onSuggest: () => void
  suggesting: boolean
}) {
  const [tab, setTab] = useState<Tab>('Questions')
  const [filter, setFilter] = useState('')
  const needle = filter.trim().toLowerCase()
  const qs = data.questions.filter((q) => !needle || `${q.term} ${q.stem}`.toLowerCase().includes(needle))
  const figures = [...data.figures].sort((a, b) => Number(suggested.includes(b.id)) - Number(suggested.includes(a.id)))
  const empty = (msg: string) => <p className="text-sm text-gray-700 text-pretty">{msg}</p>

  return (
    <div className="flex h-full flex-col gap-2">
      <div role="tablist" aria-label="Asset tray" className="flex flex-wrap gap-1">
        {TABS.map((t) => (
          <button
            key={t} role="tab" type="button" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`rounded-md px-2 py-1 text-sm ${tab === t ? 'bg-blue-700 font-semibold text-white' : 'bg-gray-100 text-gray-900 hover:bg-gray-200'}`}
          >{t}</button>
        ))}
      </div>
      {(tab === 'Questions' || tab === 'Keypoints' || tab === 'Flashcards') && (
        <input className="input" aria-label="Filter questions" placeholder="Filter by term or text" value={filter} onChange={(e) => setFilter(e.target.value)} />
      )}
      <div role="tabpanel" className="min-h-0 flex-1 space-y-2 overflow-y-auto">
        {tab === 'Questions' && (qs.length ? qs.map((q) => (
          <button key={q.id} type="button" className={chip} onClick={() => onAdd({ kind: 'question', q })}>
            <span className="line-clamp-2">{q.stem}</span>
            <span className="block truncate text-xs text-gray-700">{q.quizTitle} - Answer: {q.answer || 'n/a'}</span>
          </button>
        )) : empty('No questions yet. Create a quiz in this subject first.'))}
        {tab === 'Keypoints' && (qs.length ? qs.flatMap((q) => q.snippets.filter(Boolean).map((text, i) => (
          <button key={`${q.id}-${i}`} type="button" className={chip} onClick={() => onAdd({ kind: 'keypoint', q, text })}>
            <span className="line-clamp-3">{text}</span>
            <span className="block truncate text-xs text-gray-700">{q.term}</span>
          </button>
        ))) : empty('Keypoints come from your questions; add questions first.'))}
        {tab === 'Highlights' && (data.highlights.length ? data.highlights.map((h) => (
          <button key={h.id} type="button" className={chip} onClick={() => onAdd({ kind: 'highlight', id: h.id, snippet: h.snippet })}>
            <span className="line-clamp-3">{h.snippet}</span>
          </button>
        )) : empty('No highlights yet. Highlight text in the quiz maker source pane.'))}
        {tab === 'Figures' && (
          <>
            <button type="button" className="btn w-full" disabled={suggesting || !data.figures.length} onClick={onSuggest}>
              {suggesting ? 'Ranking...' : 'AI suggest figures'}
            </button>
            {data.figures.length ? figures.map((f) => (
              <button key={f.id} type="button" className={chip} onClick={() => onAdd({ kind: 'figure', id: f.id, path: f.storage_path, caption: f.caption })}>
                {urls[f.storage_path]
                  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
                  ? <img src={urls[f.storage_path]} alt={f.caption ?? `Figure on page ${f.page_no}`} className="h-24 w-full object-contain" />
                  : <span className="block h-24 bg-gray-100" />}
                <span className="block truncate text-xs text-gray-700">
                  {suggested.includes(f.id) && <strong>Suggested - </strong>}Page {f.page_no} {f.caption}
                </span>
              </button>
            )) : empty('No figures extracted from this subject\'s sources.')}
          </>
        )}
        {tab === 'Flashcards' && (qs.length ? qs.map((q) => (
          <button key={q.id} type="button" className={chip} onClick={() => onAdd({ kind: 'flashcard', q })}>
            <span className="line-clamp-2">{q.stem}</span>
            <span className="block truncate text-xs text-gray-700">Back: {q.answer || 'n/a'}</span>
          </button>
        )) : empty('Add questions to turn them into flashcards.'))}
        {tab === 'Blocks' && (
          <>
            <button type="button" className={chip} onClick={() => onAdd({ kind: 'text' })}>Text box</button>
            <button type="button" className={chip} onClick={() => onAdd({ kind: 'shape' })}>Shape (rectangle)</button>
          </>
        )}
      </div>
    </div>
  )
}
