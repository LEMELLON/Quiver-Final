'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'

const PROVIDERS = ['nvidia-nim', 'openrouter', 'deepseek', 'gemini', 'openai', 'custom-https']

type Status =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'error'; msg: string }
  | { kind: 'done'; count: number; verified: number; unverified: number }

export function GenerateForm({ quizId, sources }: { quizId: string; sources: { id: string; filename: string }[] }) {
  const router = useRouter()
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const id = (n: string) => `gen-${quizId}-${n}`

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const text = (k: string) => String(f.get(k) ?? '').trim()
    const provider = text('provider')
    setStatus({ kind: 'working' })
    try {
      // The API key travels only in this header; it is never stored client-side.
      const res = await fetch('/api/aqg', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(provider ? { 'x-byok-key': text('key') } : {}) },
        body: JSON.stringify({
          quizId, sourceId: text('sourceId'), count: Number(text('count')),
          ...(text('topic') && { topic: text('topic') }),
          ...(provider && { byok: { provider, ...(text('model') && { model: text('model') }), ...(text('baseUrl') && { baseUrl: text('baseUrl') }) } }),
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? 'Generation failed.')
      setStatus({ kind: 'done', count: body.questionIds.length, verified: body.verified, unverified: body.unverified })
      router.refresh()
    } catch (err) {
      setStatus({ kind: 'error', msg: err instanceof Error ? err.message : 'Generation failed.' })
    }
  }

  if (!sources.length) return <p className="w-full text-sm text-gray-700">Upload a source to generate questions.</p>
  const busy = status.kind === 'working'
  return (
    <form onSubmit={onSubmit} className="flex w-full flex-wrap items-end gap-2 border-t border-gray-200 pt-4" aria-label={`Generate with AI for quiz ${quizId}`}>
      <div>
        <label htmlFor={id('src')} className="mb-1 block text-sm font-medium">Source</label>
        <select id={id('src')} name="sourceId" required className="input">
          {sources.map((s) => <option key={s.id} value={s.id}>{s.filename}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={id('topic')} className="mb-1 block text-sm font-medium">Topic</label>
        <input id={id('topic')} name="topic" maxLength={200} className="input" />
      </div>
      <div>
        <label htmlFor={id('count')} className="mb-1 block text-sm font-medium">Count</label>
        <input id={id('count')} name="count" type="number" min={1} max={20} defaultValue={5} required className="input w-20" />
      </div>
      <div>
        <label htmlFor={id('prov')} className="mb-1 block text-sm font-medium">Your provider (optional)</label>
        <select id={id('prov')} name="provider" className="input">
          <option value="">Default</option>
          {PROVIDERS.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={id('model')} className="mb-1 block text-sm font-medium">Model</label>
        <input id={id('model')} name="model" maxLength={100} className="input" />
      </div>
      <div>
        <label htmlFor={id('base')} className="mb-1 block text-sm font-medium">Base URL (custom-https)</label>
        <input id={id('base')} name="baseUrl" maxLength={300} className="input" />
      </div>
      <div>
        <label htmlFor={id('key')} className="mb-1 block text-sm font-medium">API key</label>
        <input id={id('key')} name="key" type="password" autoComplete="off" className="input" />
      </div>
      <button className="btn" disabled={busy}>{busy ? 'Generating...' : 'Generate with AI'}</button>
      <div className="w-full text-sm" role="status">
        {status.kind === 'working' && 'Generating questions...'}
        {status.kind === 'done' && `Added ${status.count} questions (${status.verified} verified, ${status.unverified} unverified).`}
      </div>
      {status.kind === 'error' && <p role="alert" className="w-full text-sm text-red-700">{status.msg}</p>}
    </form>
  )
}
