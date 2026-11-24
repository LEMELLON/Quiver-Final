'use client'
import { useState } from 'react'
import { PROVIDER_IDS } from '@quiver/ai-aqg'
import { moveChoice, removeChoice } from '@/lib/choices'
import { TYPE_LABEL, VARIANT_TYPES, convertVariant, type Key, type VariantType } from '@/lib/convert'
import type { MakerQuestion } from './types'

export type Draft = Pick<MakerQuestion, 'tier' | 'source_page' | 'target_term' | 'source_snippet' | 'question_snippet' | 'answer_snippet'> & {
  type: VariantType
  stem_style: MakerQuestion['variant']['stem_style']
  stem: string
  choices: string[]
  key: Key
}
export type AiOptions = { provider: string; apiKey: string } | null

export const toDraft = (q: MakerQuestion): Draft => ({
  tier: q.tier, source_page: q.source_page, target_term: q.target_term, source_snippet: q.source_snippet,
  question_snippet: q.question_snippet, answer_snippet: q.answer_snippet,
  type: q.variant.variant_type, stem_style: q.variant.stem_style, stem: q.variant.question_text,
  choices: q.variant.choices, key: q.key,
})

/** Returns a user-facing problem with the draft, or null when it can be saved. */
export function validateDraft(d: Draft): string | null {
  if (!d.stem.trim()) return 'Enter a question stem.'
  if (d.type === 'sentence') return d.key.texts?.some((t) => t.trim()) ? null : 'Add at least one accepted answer.'
  if (d.choices.length < 2 || d.choices.some((c) => !c.trim())) return 'Provide at least two non-empty choices.'
  if (d.type === 'checkbox') return d.key.indices?.length ? null : 'Mark at least one correct choice.'
  return d.key.index !== undefined && d.key.index < d.choices.length ? null : 'Mark the correct choice.'
}

type Props = {
  q: MakerQuestion
  onSave: (d: Draft) => Promise<string | null>
  onDelete: () => Promise<string | null>
  onDuplicate: (target: VariantType, d: Draft, ai: AiOptions) => Promise<string | null>
}

export function QuestionEditor({ q, onSave, onDelete, onDuplicate }: Props) {
  const [d, setD] = useState(() => toDraft(q))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [useAi, setUseAi] = useState(false)
  const [ai, setAi] = useState({ provider: '', apiKey: '' })
  const id = (n: string) => `q-${q.id}-${n}`

  const patch = (p: Partial<Draft>) => { setD((x) => ({ ...x, ...p })); setSaved(false) }
  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true)
    setError(null)
    const err = await fn()
    setBusy(false)
    if (err) setError(err)
    return err
  }
  const save = async () => {
    const problem = validateDraft(d)
    if (problem) return setError(problem)
    if (!(await run(() => onSave(d)))) setSaved(true)
  }
  const duplicate = async (target: VariantType) => {
    const problem = validateDraft(d)
    if (problem) return setError(problem)
    await run(async () => (await onSave(d)) ?? onDuplicate(target, d, useAi ? ai : null))
  }
  const changeType = (type: VariantType) => {
    const c = convertVariant({ stem: d.stem, choices: d.choices, key: d.key, targetTerm: d.target_term, questionSnippet: d.question_snippet }, type)
    patch({ type, stem_style: c.stem_style, stem: c.question_text, choices: c.choices, key: c.key })
  }
  const setChoice = (i: number, text: string) => patch({ choices: d.choices.map((c, j) => (j === i ? text : c)) })
  const toggleCorrect = (i: number) => {
    const cur = d.key.indices ?? []
    patch({ key: { indices: cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort((a, b) => a - b) } })
  }
  const texts = d.key.texts?.length ? d.key.texts : ['']
  const setTexts = (t: string[]) => patch({ key: { texts: t } })
  const fixed = d.type === 'true_false'

  return (
    <div className="space-y-4">
      <div className="grid gap-4 @lg:grid-cols-[1fr_12rem]">
        <div>
          <label htmlFor={id('stem')} className="mb-1 block text-sm font-medium">Question stem</label>
          <textarea id={id('stem')} className="input" rows={3} value={d.stem} onChange={(e) => patch({ stem: e.target.value })} />
        </div>
        <div>
          <label htmlFor={id('type')} className="mb-1 block text-sm font-medium">Type</label>
          <select id={id('type')} className="input" value={d.type} onChange={(e) => changeType(e.target.value as VariantType)}>
            {VARIANT_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
          </select>
        </div>
      </div>

      {d.type === 'sentence' ? (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Accepted answers</legend>
          {texts.map((t, i) => (
            <div key={i} className="flex gap-2">
              <input aria-label={`Accepted answer ${i + 1}`} className="input" value={t} onChange={(e) => setTexts(texts.map((x, j) => (j === i ? e.target.value : x)))} />
              <button type="button" className="btn" disabled={texts.length < 2} aria-label={`Remove accepted answer ${i + 1}`} onClick={() => setTexts(texts.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
          <button type="button" className="btn" onClick={() => setTexts([...texts, ''])}>Add accepted answer</button>
        </fieldset>
      ) : (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">{d.type === 'checkbox' ? 'Choices (tick every correct one)' : 'Choices (select the correct one)'}</legend>
          {d.choices.map((c, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              {d.type === 'checkbox' ? (
                <input type="checkbox" className="size-5" aria-label={`Choice ${i + 1} is correct`} checked={d.key.indices?.includes(i) ?? false} onChange={() => toggleCorrect(i)} />
              ) : (
                <input type="radio" name={id('correct')} className="size-5" aria-label={`Choice ${i + 1} is correct`} checked={d.key.index === i} onChange={() => patch({ key: { index: i } })} />
              )}
              <input aria-label={`Choice ${i + 1} text`} className="input flex-1" value={c} readOnly={fixed} onChange={(e) => setChoice(i, e.target.value)} />
              {!fixed && (
                <>
                  <button type="button" className="btn" aria-label={`Move choice ${i + 1} up`} disabled={i === 0} onClick={() => patch(moveChoice(d, i, i - 1))}>Up</button>
                  <button type="button" className="btn" aria-label={`Move choice ${i + 1} down`} disabled={i === d.choices.length - 1} onClick={() => patch(moveChoice(d, i, i + 1))}>Down</button>
                  <button type="button" className="btn" aria-label={`Remove choice ${i + 1}`} title={removeChoice(d, i).reason} disabled={d.choices.length <= 2 || !!removeChoice(d, i).reason} onClick={() => patch(removeChoice(d, i))}>Remove</button>
                </>
              )}
            </div>
          ))}
          {!fixed && <button type="button" className="btn" onClick={() => patch({ choices: [...d.choices, ''] })}>Add choice</button>}
        </fieldset>
      )}

      <div className="grid gap-4 @lg:grid-cols-3">
        <div>
          <label htmlFor={id('tier')} className="mb-1 block text-sm font-medium">Tier</label>
          <select id={id('tier')} className="input" value={d.tier} onChange={(e) => patch({ tier: Number(e.target.value) })}>
            {[1, 2, 3].map((t) => <option key={t} value={t}>Tier {t}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={id('page')} className="mb-1 block text-sm font-medium">Source page</label>
          <input id={id('page')} type="number" min={1} className="input" value={d.source_page} onChange={(e) => patch({ source_page: Math.max(1, Number(e.target.value) || 1) })} />
        </div>
        <div>
          <label htmlFor={id('term')} className="mb-1 block text-sm font-medium">Target term</label>
          <input id={id('term')} className="input" value={d.target_term} onChange={(e) => patch({ target_term: e.target.value })} />
        </div>
      </div>
      {([['source_snippet', 'Source snippet (yellow)'], ['question_snippet', 'Question snippet (blue)'], ['answer_snippet', 'Answer snippet (green)']] as const).map(([f, label]) => (
        <div key={f}>
          <label htmlFor={id(f)} className="mb-1 block text-sm font-medium">{label}</label>
          <textarea id={id(f)} className="input" rows={2} value={d[f]} onChange={(e) => patch({ [f]: e.target.value })} />
        </div>
      ))}

      <div className="flex flex-wrap items-start gap-2">
        <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? 'Working...' : 'Save'}</button>
        <details className="rounded-md border border-gray-300 bg-white">
          <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Duplicate as</summary>
          <div className="space-y-2 p-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} /> with AI (distractors / scenario)
            </label>
            {useAi && (
              <div className="space-y-2">
                <label htmlFor={id('ai-prov')} className="block text-sm font-medium">Your provider (optional)</label>
                <select id={id('ai-prov')} className="input" value={ai.provider} onChange={(e) => setAi({ ...ai, provider: e.target.value })}>
                  <option value="">Default</option>
                  {PROVIDER_IDS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <label htmlFor={id('ai-key')} className="block text-sm font-medium">API key</label>
                <input id={id('ai-key')} type="password" autoComplete="off" className="input" value={ai.apiKey} onChange={(e) => setAi({ ...ai, apiKey: e.target.value })} />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {VARIANT_TYPES.map((t) => <button key={t} type="button" className="btn" disabled={busy} onClick={() => duplicate(t)}>{TYPE_LABEL[t]}</button>)}
            </div>
          </div>
        </details>
        {confirmDelete ? (
          <>
            <button type="button" className="btn bg-red-700 hover:bg-red-800" disabled={busy} onClick={() => run(onDelete)}>Confirm delete</button>
            <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </>
        ) : (
          <button type="button" className="btn bg-red-700 hover:bg-red-800" onClick={() => setConfirmDelete(true)}>Delete</button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <p role="status" aria-live="polite" className="text-sm text-gray-700">{saved && 'Saved.'}</p>
    </div>
  )
}
