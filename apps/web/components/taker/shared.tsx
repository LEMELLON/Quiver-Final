'use client'
import { useEffect, useState } from 'react'
import type { Answer, Graded, TakerQuestion } from '@/lib/taker'

export const SHAPES = [
  { name: 'Triangle', glyph: '▲', cls: 'bg-red-700 text-white' },
  { name: 'Diamond', glyph: '◆', cls: 'bg-blue-700 text-white' },
  { name: 'Circle', glyph: '●', cls: 'bg-yellow-400 text-gray-900' },
  { name: 'Square', glyph: '■', cls: 'bg-green-700 text-white' },
] as const

/** Kahoot tile: shape + color + accessible label (color is never the only cue). Renders a div when not clickable. */
export function ShapeTile({
  index, label, hiddenLabel, onClick, disabled, size = 'md',
}: { index: number; label?: string; hiddenLabel?: string; onClick?: () => void; disabled?: boolean; size?: 'md' | 'lg' }) {
  const s = SHAPES[index]
  const cls = `flex ${size === 'lg' ? 'min-h-40 justify-center' : 'min-h-24'} items-center gap-3 rounded-lg p-4 text-left text-lg font-semibold ${s.cls}`
  const inner = (
    <>
      <span aria-hidden className={size === 'lg' ? 'text-6xl' : 'text-3xl'}>{s.glyph}</span>
      {label && <span>{label}</span>}
    </>
  )
  if (!onClick) return <div className={cls}>{inner}<span className="sr-only">{s.name}</span></div>
  return (
    <button
      type="button" onClick={onClick} disabled={disabled}
      aria-label={`${s.name}${hiddenLabel ?? label ? `: ${hiddenLabel ?? label}` : ''}`}
      className={`${cls} disabled:opacity-60`}
    >
      {inner}
    </button>
  )
}

/** Milliseconds left until startedAt + limitMs, ticking while a question is open. */
export function useRemainingMs(startedAt: number | null, limitMs: number) {
  const [now, setNow] = useState(0)
  useEffect(() => {
    if (startedAt === null) return
    const tick = () => setNow(Date.now())
    tick()
    const id = setInterval(tick, 200)
    return () => clearInterval(id)
  }, [startedAt])
  if (startedAt === null || now === 0) return limitMs
  return Math.min(limitMs, Math.max(0, startedAt + limitMs - now))
}

export function Countdown({ ms }: { ms: number }) {
  return <span role="timer" aria-live="off" className="text-2xl font-bold tabular-nums">{Math.ceil(ms / 1000)}s</span>
}

/** Radio / checkbox / text control per question type. */
export function AnswerInput({
  q, value, onChange, disabled,
}: { q: TakerQuestion; value: Answer | undefined; onChange: (a: Answer) => void; disabled?: boolean }) {
  const v = q.variant
  if (v.variant_type === 'sentence') {
    return (
      <div>
        <label htmlFor={`t-${q.id}`} className="mb-1 block text-sm font-medium">Your answer</label>
        <input
          id={`t-${q.id}`} className="input" value={value?.text ?? ''} disabled={disabled} autoComplete="off"
          onChange={(e) => onChange({ text: e.target.value })}
        />
      </div>
    )
  }
  const multi = v.variant_type === 'checkbox'
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="sr-only">{multi ? 'Select all that apply' : 'Select one'}</legend>
      {v.choices.map((c, i) => {
        const checked = multi ? (value?.indices ?? []).includes(i) : value?.index === i
        return (
          <label key={i} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-gray-400 bg-white px-3 py-2 has-[:checked]:border-blue-700 has-[:checked]:bg-blue-50">
            <input
              type={multi ? 'checkbox' : 'radio'} name={`a-${q.id}`} checked={checked}
              onChange={() => onChange(multi
                ? { indices: checked ? (value?.indices ?? []).filter((x) => x !== i) : [...(value?.indices ?? []), i].sort((a, b) => a - b) }
                : { index: i })}
            />
            <span>{c}</span>
          </label>
        )
      })}
    </fieldset>
  )
}

/** Verdict + source-highlighted explanation. Snippets render as text nodes inside <mark>, never as HTML. */
export function Explanation({ g }: { g: Graded }) {
  return (
    <div className="space-y-1 text-sm">
      <p className={`font-semibold ${g.is_correct ? 'text-green-800' : 'text-red-700'}`}>{g.is_correct ? 'Correct' : 'Incorrect'}</p>
      {g.question_snippet && <p className="text-pretty"><mark>{g.question_snippet}</mark></p>}
      {g.answer_snippet && <p className="text-pretty"><mark>{g.answer_snippet}</mark></p>}
      <p className="text-gray-700">Source: page <span className="tabular-nums">{g.source_page}</span></p>
    </div>
  )
}

export const ErrorLine = ({ msg }: { msg: string }) => (
  <p role="alert" className="rounded-md border border-red-700 bg-red-50 p-3 text-sm text-red-700">{msg}</p>
)
