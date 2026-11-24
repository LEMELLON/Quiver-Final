'use client'
import { useState } from 'react'
import { MermaidSvg } from './mermaid-svg'

const PROVIDERS = ['nvidia-nim', 'openrouter', 'deepseek', 'gemini', 'openai', 'custom-https']

type Status =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'error'; msg: string }
  | { kind: 'ready'; mermaid: string; kept: number; dropped: number }

export function DiagramPanel({ reviewerId, sources, onInsert }: { reviewerId: string; sources: { id: string; filename: string }[]; onInsert: (mermaid: string) => void }) {
  const [status, setStatus] = useState<Status>({ kind: 'idle' })

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const text = (k: string) => String(f.get(k) ?? '').trim()
    const provider = text('provider')
    setStatus({ kind: 'working' })
    try {
      // The API key travels only in this header; it is never stored client-side.
      const res = await fetch('/api/reviewer/diagram', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(provider ? { 'x-byok-key': text('key') } : {}) },
        body: JSON.stringify({ reviewerId, sourceId: text('sourceId'), ...(text('focus') && { focus: text('focus') }), ...(provider && { byok: { provider } }) }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? 'Suggestion failed.')
      setStatus({ kind: 'ready', mermaid: body.mermaid, kept: body.kept, dropped: body.dropped })
    } catch (err) {
      setStatus({ kind: 'error', msg: err instanceof Error ? err.message : 'Suggestion failed.' })
    }
  }

  if (!sources.length) return <p className="text-sm text-gray-700">Upload a source to get AI diagram suggestions.</p>
  return (
    <details className="rounded-md border border-gray-300 bg-white p-3">
      <summary className="cursor-pointer text-sm font-semibold">AI diagram assistant</summary>
      <form onSubmit={onSubmit} className="mt-3 space-y-2" aria-label="Suggest diagram">
        <label className="block text-sm font-medium">Source
          <select name="sourceId" className="input mt-1">{sources.map((s) => <option key={s.id} value={s.id}>{s.filename}</option>)}</select>
        </label>
        <label className="block text-sm font-medium">Focus (optional)
          <input name="focus" maxLength={200} className="input mt-1" />
        </label>
        <label className="block text-sm font-medium">Own provider (optional)
          <select name="provider" className="input mt-1"><option value="">Shared (limited per hour)</option>{PROVIDERS.map((p) => <option key={p}>{p}</option>)}</select>
        </label>
        <label className="block text-sm font-medium">API key
          <input name="key" type="password" autoComplete="off" className="input mt-1" />
        </label>
        <button className="btn" disabled={status.kind === 'working'}>{status.kind === 'working' ? 'Thinking...' : 'Suggest diagram'}</button>
      </form>
      {status.kind === 'error' && <p role="alert" className="mt-2 text-sm text-red-700">{status.msg}</p>}
      {status.kind === 'ready' && (
        <div className="mt-3 space-y-2">
          <div className="h-64 rounded-md border border-gray-300 bg-white"><MermaidSvg source={status.mermaid} /></div>
          <p className="text-sm text-gray-700 tabular-nums">Kept {status.kept} source-grounded nodes; dropped {status.dropped}.</p>
          <button type="button" className="btn" onClick={() => { onInsert(status.mermaid); setStatus({ kind: 'idle' }) }}>Insert on page</button>
        </div>
      )}
    </details>
  )
}
