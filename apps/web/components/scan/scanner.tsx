'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import {
  fetchExam, letter, parseQrPayload, staleWarning, submitExam, toggleBubble, type Entry, type ExamResult, type ScanExam,
} from '@/lib/qr'
import { track } from '@/lib/track'

type State =
  | { kind: 'idle' }
  | { kind: 'scanning' }
  | { kind: 'loading' }
  | { kind: 'warn'; msg: string }
  | { kind: 'entry'; exam: ScanExam }
  | { kind: 'submitting'; exam: ScanExam }
  | { kind: 'result'; exam: ScanExam; result: ExamResult }

const FRAME_MS = 250

export function Scanner({ userId }: { userId: string }) {
  const [sb] = useState(createOperationalBrowserClient)
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [entries, setEntries] = useState<Record<number, Entry>>({})
  const [error, setError] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const submitting = useRef(false)
  const run = useRef(0) // bumped by stop(); async startCamera steps bail when their run is stale

  const stop = useCallback(() => {
    run.current++
    clearInterval(timer.current)
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
  }, [])
  useEffect(() => stop, [stop])

  const onCode = useCallback(async (text: string) => {
    const payload = parseQrPayload(text)
    if (!payload) return setState({ kind: 'warn', msg: 'That is not a Quiver exam QR code.' })
    setState({ kind: 'loading' })
    try {
      const exam = await fetchExam(sb, payload)
      track(sb, { userId, subjectId: null, event: 'exam.scan', route: '/scan', payload: { items: exam.items.length } })
      const warning = staleWarning(payload, exam)
      setEntries({})
      setState(warning ? { kind: 'warn', msg: warning } : { kind: 'entry', exam })
    } catch (e) {
      setState({ kind: 'warn', msg: e instanceof Error ? e.message : 'Could not load this exam.' })
    }
  }, [sb, userId])

  /** Decodes the canvas contents; a hit stops the camera and loads the exam. */
  function decodeCanvas(): boolean {
    const c = canvas.current!
    const data = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height)
    const code = jsQR(data.data, data.width, data.height)
    if (!code) return false
    stop()
    void onCode(code.data)
    return true
  }

  async function startCamera() {
    setError('')
    setState({ kind: 'scanning' })
    const mine = ++run.current
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      if (run.current !== mine) return s.getTracks().forEach((t) => t.stop())
      stream.current = s
      const v = video.current!
      v.srcObject = s
      await v.play()
      if (run.current !== mine) return
      timer.current = setInterval(() => {
        const c = canvas.current
        if (!c || !v.videoWidth) return
        c.width = v.videoWidth
        c.height = v.videoHeight
        c.getContext('2d', { willReadFrequently: true })!.drawImage(v, 0, 0)
        decodeCanvas()
      }, FRAME_MS)
    } catch {
      if (run.current !== mine) return
      stop()
      setState({ kind: 'idle' })
      setError('Camera unavailable. Allow camera access or upload a photo of the QR code instead.')
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return
    setError('')
    try {
      const bmp = await createImageBitmap(file)
      const c = canvas.current!
      c.width = bmp.width
      c.height = bmp.height
      c.getContext('2d', { willReadFrequently: true })!.drawImage(bmp, 0, 0)
      bmp.close()
      if (!decodeCanvas()) setError('No QR code found in that image. Try a sharper, closer photo.')
    } catch {
      setError('Could not read that image.')
    }
  }

  async function submit(exam: ScanExam) {
    if (submitting.current) return
    submitting.current = true
    setState({ kind: 'submitting', exam })
    setError('')
    try {
      setState({ kind: 'result', exam, result: await submitExam(sb, exam, entries) })
    } catch (e) {
      setState({ kind: 'entry', exam })
      setError(e instanceof Error ? e.message : 'Could not submit.')
    } finally {
      submitting.current = false
    }
  }

  const exam = 'exam' in state ? state.exam : null
  const result = state.kind === 'result' ? state.result : null
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-bold text-balance">Scan a printed exam</h1>
      {/* The video/canvas stay mounted so the camera ref exists when scanning starts. */}
      <video ref={video} playsInline muted aria-label="Camera preview" className={state.kind === 'scanning' ? 'w-full max-w-md rounded-md bg-black' : 'hidden'} />
      <canvas ref={canvas} className="hidden" />

      {(state.kind === 'idle' || state.kind === 'scanning' || state.kind === 'warn') && (
        <div className="card space-y-3">
          {state.kind === 'warn' && <p role="alert" className="rounded-md border border-red-700 bg-red-50 p-3 text-sm text-red-700">{state.msg}</p>}
          <p className="text-pretty text-gray-700">Point your camera at the QR code in the exam header, or upload a photo of it.</p>
          <div className="flex flex-wrap items-center gap-3">
            {state.kind === 'scanning'
              ? <button type="button" className="btn" onClick={() => { stop(); setState({ kind: 'idle' }) }}>Stop camera</button>
              : <button type="button" className="btn" onClick={() => void startCamera()}>Start camera</button>}
            <label className="text-sm font-medium">Or upload an image
              <input type="file" accept="image/*" className="input mt-1" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = '' }} />
            </label>
          </div>
          {state.kind === 'scanning' && <p className="text-sm text-gray-700">Scanning...</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </div>
      )}
      {state.kind === 'loading' && <p className="text-gray-700">Loading exam...</p>}

      {exam && !result && (
        <form className="card space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(exam) }}>
          <h2 className="text-2xl font-semibold text-balance">{exam.title}</h2>
          <p className="text-sm text-gray-700">Copy the bubbles you filled in on your paper. Leave an item blank to skip it.</p>
          <ol className="space-y-3">
            {exam.items.map((it) => {
              const type = it.variant.variant_type
              const entry = entries[it.position]
              return (
                <li key={it.position} className="flex flex-wrap items-center gap-2">
                  <span className="w-8 text-right tabular-nums">{it.position}.</span>
                  {type === 'sentence' ? (
                    <input
                      className="input max-w-sm" aria-label={`Answer for item ${it.position}`} value={typeof entry === 'string' ? entry : ''}
                      onChange={(e) => setEntries((s) => ({ ...s, [it.position]: e.target.value }))}
                    />
                  ) : it.variant.choices.map((_, i) => {
                    const on = Array.isArray(entry) && entry.includes(i)
                    return (
                      <button
                        key={i} type="button" aria-pressed={on} aria-label={`Item ${it.position} choice ${letter(i)}`}
                        onClick={() => setEntries((s) => ({ ...s, [it.position]: toggleBubble(type, s[it.position], i) }))}
                        className={`size-11 rounded-full border-2 border-gray-900 text-sm font-semibold ${on ? 'bg-gray-900 text-white' : 'bg-white text-gray-900'}`}
                      >{letter(i)}</button>
                    )
                  })}
                </li>
              )
            })}
          </ol>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <button className="btn" disabled={state.kind === 'submitting'}>{state.kind === 'submitting' ? 'Grading...' : 'Submit answers'}</button>
        </form>
      )}

      {exam && result && (
        <div className="card space-y-3">
          <h2 className="text-2xl font-semibold">Score: <span className="tabular-nums">{result.score}</span> / <span className="tabular-nums">{result.items.length}</span></h2>
          <ol className="space-y-1">
            {result.items.map((r) => (
              <li key={r.position} className="tabular-nums">
                {r.position}. {r.graded === null ? 'Skipped' : r.graded.is_correct ? 'Correct' : 'Incorrect'}
                {r.graded && !r.graded.is_correct && r.graded.answer_snippet && <span className="text-sm text-gray-700"> - {r.graded.answer_snippet}</span>}
              </li>
            ))}
          </ol>
          <button type="button" className="btn" onClick={() => { setState({ kind: 'idle' }); setEntries({}) }}>Scan another</button>
        </div>
      )}
    </div>
  )
}
