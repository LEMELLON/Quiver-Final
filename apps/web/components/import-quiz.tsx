'use client'
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import { parseImport } from '@/lib/quiz-json'
import { track } from '@/lib/track'

const MAX_BYTES = 2 * 1024 * 1024

type Status =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'error'; msg: string }
  | { kind: 'done'; quizId: string }

export function ImportQuiz({ subjectId, userId }: { subjectId: string; userId: string }) {
  const router = useRouter()
  const [status, setStatus] = useState<Status>({ kind: 'idle' })

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > MAX_BYTES) return setStatus({ kind: 'error', msg: 'File is larger than 2 MB.' })
    setStatus({ kind: 'working' })
    try {
      const parsed = parseImport(await file.text())
      if (!parsed.ok) return setStatus({ kind: 'error', msg: parsed.error })
      const sb = createOperationalBrowserClient()
      const { data, error } = await sb.rpc('import_quiz', { p_subject_id: subjectId, p_payload: parsed.data })
      if (error) return setStatus({ kind: 'error', msg: error.message })
      track(sb, { userId, subjectId, event: 'quiz.import', route: `/repo/subjects/${subjectId}` })
      setStatus({ kind: 'done', quizId: data })
      router.refresh()
    } catch (err) {
      setStatus({ kind: 'error', msg: err instanceof Error ? err.message : 'Import failed.' })
    }
  }

  return (
    <div className="space-y-2">
      <label htmlFor="import-json" className="block text-sm font-medium">Import quiz JSON (formatVersion 2)</label>
      <input id="import-json" type="file" accept=".json,application/json" className="input" disabled={status.kind === 'working'} onChange={onFile} />
      {status.kind === 'working' && <p role="status" className="text-sm">Importing...</p>}
      {status.kind === 'error' && <p role="alert" className="text-sm text-red-700">{status.msg}</p>}
      {status.kind === 'done' && (
        <p role="status" className="text-sm">Imported. <Link href={`/maker/${status.quizId}`} className="text-blue-700 underline">Open the new quiz</Link></p>
      )}
    </div>
  )
}
