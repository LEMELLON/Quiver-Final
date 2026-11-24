'use client'
import { useState } from 'react'
import { ArrowDown, ArrowUp, Check, Copy, Plus, Save, Trash2 } from 'lucide-react'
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
      <div className="grid gap-3 @lg:grid-cols-[1fr_11rem]">
        <div>
          <label htmlFor={id('stem')} className="mb-1 block text-xs font-medium text-slate-600">Question stem</label>
          <textarea id={id('stem')} className="input" rows={2} value={d.stem} onChange={(e) => patch({ stem: e.target.value })} />
        </div>
        <div>
          <label htmlFor={id('type')} className="mb-1 block text-xs font-medium text-slate-600">Type</label>
          <select id={id('type')} className="input" value={d.type} onChange={(e) => changeType(e.target.value as VariantType)}>
            {VARIANT_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
          </select>
        </div>
      </div>

      {d.type === 'sentence' ? (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-medium text-slate-600">Accepted answers</legend>
          {texts.map((t, i) => (
            <div key={i} className="flex gap-2">
              <input aria-label={`Accepted answer ${i + 1}`} className="input" value={t} onChange={(e) => setTexts(texts.map((x, j) => (j === i ? e.target.value : x)))} />
              <button type="button" className="btn-secondary px-2.5" disabled={texts.length < 2} aria-label={`Remove accepted answer ${i + 1}`} onClick={() => setTexts(texts.filter((_, j) => j !== i))}>
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
          <button type="button" className="btn-secondary text-xs" onClick={() => setTexts([...texts, ''])}>
            <Plus className="size-3.5" /> Add accepted answer
          </button>
        </fieldset>
      ) : (
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-medium text-slate-600">{d.type === 'checkbox' ? 'Choices (tick every correct one)' : 'Choices (select the correct one)'}</legend>
          {d.choices.map((c, i) => (
            <div key={i} className="flex items-center gap-2">
              {d.type === 'checkbox' ? (
                <input type="checkbox" className="size-4 accent-indigo-600" aria-label={`Choice ${i + 1} is correct`} checked={d.key.indices?.includes(i) ?? false} onChange={() => toggleCorrect(i)} />
              ) : (
                <input type="radio" name={id('correct')} className="size-4 accent-indigo-600" aria-label={`Choice ${i + 1} is correct`} checked={d.key.index === i} onChange={() => patch({ key: { index: i } })} />
              )}
              <input aria-label={`Choice ${i + 1} text`} className="input flex-1 py-1.5" value={c} readOnly={fixed} onChange={(e) => setChoice(i, e.target.value)} />
              {!fixed && (
                <div className="flex gap-1">
                  <button type="button" className="btn-secondary p-1.5" aria-label={`Move choice ${i + 1} up`} disabled={i === 0} onClick={() => patch(moveChoice(d, i, i - 1))}><ArrowUp className="size-3.5" /></button>
                  <button type="button" className="btn-secondary p-1.5" aria-label={`Move choice ${i + 1} down`} disabled={i === d.choices.length - 1} onClick={() => patch(moveChoice(d, i, i + 1))}><ArrowDown className="size-3.5" /></button>
                  <button type="button" className="btn-secondary p-1.5 text-rose-600" aria-label={`Remove choice ${i + 1}`} title={removeChoice(d, i).reason} disabled={d.choices.length <= 2 || !!removeChoice(d, i).reason} onClick={() => patch(removeChoice(d, i))}><Trash2 className="size-3.5" /></button>
                </div>
              )}
            </div>
          ))}
          {!fixed && (
            <button type="button" className="btn-secondary text-xs" onClick={() => patch({ choices: [...d.choices, ''] })}>
              <Plus className="size-3.5" /> Add choice
            </button>
          )}
        </fieldset>
      )}

      <details className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <summary className="cursor-pointer text-xs font-semibold text-slate-600">Source grounding &amp; tier metadata</summary>
        <div className="mt-3 space-y-3">
          <div className="grid gap-3 @lg:grid-cols-3">
            <div>
              <label htmlFor={id('tier')} className="mb-1 block text-xs font-medium text-slate-600">Tier</label>
              <select id={id('tier')} className="input py-1.5 text-xs" value={d.tier} onChange={(e) => patch({ tier: Number(e.target.value) })}>
                {[1, 2, 3].map((t) => <option key={t} value={t}>Tier {t}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={id('page')} className="mb-1 block text-xs font-medium text-slate-600">Source page</label>
              <input id={id('page')} type="number" min={1} className="input py-1.5 text-xs" value={d.source_page} onChange={(e) => patch({ source_page: Math.max(1, Number(e.target.value) || 1) })} />
            </div>
            <div>
              <label htmlFor={id('term')} className="mb-1 block text-xs font-medium text-slate-600">Target term</label>
              <input id={id('term')} className="input py-1.5 text-xs" value={d.target_term} onChange={(e) => patch({ target_term: e.target.value })} />
            </div>
          </div>
          {([['source_snippet', 'Source snippet (yellow)'], ['question_snippet', 'Question snippet (indigo)'], ['answer_snippet', 'Answer snippet (emerald)']] as const).map(([f, label]) => (
            <div key={f}>
              <label htmlFor={id(f)} className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
              <textarea id={id(f)} className="input text-xs" rows={2} value={d[f]} onChange={(e) => patch({ [f]: e.target.value })} />
            </div>
          ))}
        </div>
      </details>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <div className="flex flex-wrap items-start gap-2">
          <button type="button" className="btn text-xs" disabled={busy} onClick={save}>
            {saved ? <Check className="size-3.5" /> : <Save className="size-3.5" />}
            {busy ? 'Working...' : saved ? 'Saved' : 'Save'}
          </button>
          <details className="rounded-lg border border-slate-300 bg-white">
            <summary className="flex cursor-pointer items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700">
              <Copy className="size-3.5" /> Duplicate as
            </summary>
            <div className="space-y-2 border-t border-slate-100 p-3">
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" className="size-4 accent-indigo-600" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} /> with AI (distractors / scenario)
              </label>
              {useAi && (
                <div className="space-y-2">
                  <label htmlFor={id('ai-prov')} className="block text-xs font-medium">Your provider (optional)</label>
                  <select id={id('ai-prov')} className="input py-1 text-xs" value={ai.provider} onChange={(e) => setAi({ ...ai, provider: e.target.value })}>
                    <option value="">Default</option>
                    {PROVIDER_IDS.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                  <label htmlFor={id('ai-key')} className="block text-xs font-medium">API key</label>
                  <input id={id('ai-key')} type="password" autoComplete="off" className="input py-1 text-xs" value={ai.apiKey} onChange={(e) => setAi({ ...ai, apiKey: e.target.value })} />
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {VARIANT_TYPES.map((t) => <button key={t} type="button" className="btn-secondary px-2.5 py-1 text-xs" disabled={busy} onClick={() => duplicate(t)}>{TYPE_LABEL[t]}</button>)}
              </div>
            </div>
          </details>
        </div>

        {confirmDelete ? (
          <div className="flex gap-1.5">
            <button type="button" className="btn-danger text-xs" disabled={busy} onClick={() => run(onDelete)}>Confirm delete</button>
            <button type="button" className="btn-secondary text-xs" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </div>
        ) : (
          <button type="button" className="btn-secondary text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700" onClick={() => setConfirmDelete(true)}>
            <Trash2 className="size-3.5" /> Delete
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-xs font-medium text-rose-700">{error}</p>}
      <p role="status" aria-live="polite" className="sr-only">{saved && 'Saved.'}</p>
    </div>
  )
}
