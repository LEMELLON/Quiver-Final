'use client'
import { useEffect, useState } from 'react'
import { finishSession, grade, revealAnswer, type Rpc, type TakerQuiz } from '@/lib/taker'
import { ErrorLine } from './shared'

type Revealed = { answer_text: string | null; answer_snippet: string; source_page: number }

export function Flashcards({ sb, quiz, sessionId, onExit }: { sb: Rpc; quiz: TakerQuiz; sessionId: string; onExit: () => void }) {
  const cards = quiz.questions
  const [i, setI] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [back, setBack] = useState<Revealed | null>(null)
  const [known, setKnown] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const card = cards[i]

  async function flip() {
    if (flipped || busy || !card) return
    setBusy(true)
    setError('')
    try {
      setBack(await revealAnswer(sb, sessionId, card.id))
      setFlipped(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the answer.')
    }
    setBusy(false)
  }

  async function rate(correct: boolean) {
    if (!flipped || busy || !card) return
    setBusy(true)
    setError('')
    try {
      await grade(sb, { sessionId, mode: 'flashcard' }, card, { kind: 'self', correct })
      if (correct) setKnown((n) => n + 1)
      if (i + 1 < cards.length) {
        setI(i + 1)
        setFlipped(false)
        setBack(null)
      } else {
        await finishSession(sb, sessionId)
        setDone(true)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your rating.')
    }
    setBusy(false)
  }

  // Space flips, 1 = knew it, 2 = did not. Native buttons/inputs keep their own key handling.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return
      if (e.key === ' ' && t.tagName !== 'BUTTON') { e.preventDefault(); void flip() }
      if (e.key === '1') void rate(true)
      if (e.key === '2') void rate(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (done) {
    return (
      <section className="space-y-4" aria-labelledby="fc-done">
        <h2 id="fc-done" className="text-2xl font-semibold">Deck complete</h2>
        <p className="text-lg">You knew <span className="font-bold tabular-nums">{known}</span> of <span className="tabular-nums">{cards.length}</span> cards.</p>
        <button type="button" className="btn" onClick={onExit}>Back to modes</button>
      </section>
    )
  }

  const face = 'absolute inset-0 flex flex-col justify-center gap-2 rounded-lg border border-gray-300 bg-white p-6 [backface-visibility:hidden]'
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-700">Card <span className="tabular-nums">{i + 1}</span> of <span className="tabular-nums">{cards.length}</span></p>
      {error && <ErrorLine msg={error} />}
      <div className="[perspective:1200px]">
        <div
          className={`relative min-h-64 transition-transform duration-300 ease-out [transform-style:preserve-3d] motion-reduce:transition-none ${flipped ? '[transform:rotateY(180deg)]' : ''}`}
        >
          <div className={face} aria-hidden={flipped}>
            <p className="text-xs font-semibold uppercase text-gray-700">Question</p>
            <p className="text-xl text-pretty">{card.variant.question_text}</p>
          </div>
          <div className={`${face} [transform:rotateY(180deg)]`} aria-hidden={!flipped}>
            <p className="text-xs font-semibold uppercase text-gray-700">Answer</p>
            <p className="text-xl text-pretty">{back?.answer_text ?? 'No answer recorded.'}</p>
            {back?.answer_snippet && <p className="text-sm text-pretty"><mark>{back.answer_snippet}</mark></p>}
            {back && <p className="text-sm text-gray-700">Source: page <span className="tabular-nums">{back.source_page}</span></p>}
          </div>
        </div>
      </div>
      {flipped ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" disabled={busy} onClick={() => rate(true)}>I knew it (1)</button>
          <button type="button" className="btn bg-gray-800 hover:bg-gray-900" disabled={busy} onClick={() => rate(false)}>I didn&apos;t (2)</button>
        </div>
      ) : (
        <button type="button" className="btn" disabled={busy} onClick={flip}>{busy ? 'Loading...' : 'Flip card (Space)'}</button>
      )}
    </div>
  )
}
