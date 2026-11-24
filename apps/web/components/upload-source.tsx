'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import { INDEX_WARNING, embedSource, ingestSource } from '@/lib/ingest'

type Status = { kind: 'idle' } | { kind: 'working'; msg: string } | { kind: 'error'; msg: string } | { kind: 'done' } | { kind: 'warn'; sourceId: string; msg: string }

export function UploadSource({ subjectId, topics }: { subjectId: string; topics: { id: string; title: string }[] }) {
  const router = useRouter()
  const [status, setStatus] = useState<Status>({ kind: 'idle' })

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const file = form.get('file')
    if (!(file instanceof File) || !file.size) return setStatus({ kind: 'error', msg: 'Choose a file.' })
    try {
      // Parsers are browser-only and heavy: load on demand.
      const { extractDocument, chunkPages, MAX_UPLOAD_BYTES } = await import('@quiver/doc-ingest')
      if (file.size > MAX_UPLOAD_BYTES) throw new Error(`File is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`)
      setStatus({ kind: 'working', msg: 'Extracting text...' })
      const extracted = await extractDocument(file)
      const supabase = createOperationalBrowserClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('Please sign in again.')
      const res = await ingestSource({
        supabase, userId: user.id, subjectId, topicId: String(form.get('topicId') || '') || null,
        file, extracted, chunk: chunkPages,
        onProgress: (msg) => setStatus({ kind: 'working', msg }),
      })
      setStatus(res.embedded ? { kind: 'done' } : { kind: 'warn', sourceId: res.sourceId, msg: res.warning })
      router.refresh()
    } catch (err) {
      setStatus({ kind: 'error', msg: err instanceof Error ? err.message : 'Upload failed.' })
    }
  }

  async function retryIndexing(sourceId: string) {
    try {
      setStatus({ kind: 'working', msg: 'Retrying indexing...' })
      await embedSource(createOperationalBrowserClient(), sourceId, (msg) => setStatus({ kind: 'working', msg }))
      setStatus({ kind: 'done' })
    } catch {
      setStatus({ kind: 'warn', sourceId, msg: INDEX_WARNING })
    }
  }

  const busy = status.kind === 'working'
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
      <div>
        <label htmlFor="src-file" className="mb-1 block text-sm font-medium">File</label>
        <input id="src-file" name="file" type="file" required disabled={busy} accept=".pdf,.docx,.pptx,.xlsx,.csv,.txt,.md,.png,.jpg,.jpeg,.webp" className="input" />
      </div>
      <div>
        <label htmlFor="src-topic" className="mb-1 block text-sm font-medium">Topic (optional)</label>
        <select id="src-topic" name="topicId" disabled={busy} className="input">
          <option value="">None</option>
          {topics.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select>
      </div>
      <button className="btn" disabled={busy}>{busy ? 'Uploading...' : 'Upload source'}</button>
      <div className="w-full text-sm" role="status">{status.kind === 'working' ? status.msg : status.kind === 'done' ? 'Source added.' : ''}</div>
      {status.kind === 'warn' && (
        <p role="status" className="w-full text-sm text-amber-800">
          {status.msg} <button type="button" className="underline" onClick={() => retryIndexing(status.sourceId)}>Retry indexing</button>
        </p>
      )}
      {status.kind === 'error' && <p role="alert" className="w-full text-sm text-red-700">{status.msg}</p>}
    </form>
  )
}
