'use client'
import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { letter, type QrPayload, type ScanExam } from '@/lib/qr'

/** Print view: header + QR, questions, then a bubble answer sheet. Answer keys are never part of the exam payload. */
export function ExamSheet({ exam, payload }: { exam: ScanExam; payload: QrPayload }) {
  const [qr, setQr] = useState('')
  useEffect(() => {
    let live = true
    QRCode.toDataURL(JSON.stringify(payload), { margin: 1, width: 220, errorCorrectionLevel: 'M' }).then((url) => { if (live) setQr(url) })
    return () => { live = false }
  }, [payload])

  return (
    <article className="mx-auto w-[794px] max-w-full space-y-6 bg-white p-10 text-gray-900 shadow print:shadow-none">
      <header className="flex items-start justify-between gap-6">
        <div className="space-y-4">
          <h2 className="text-2xl font-bold text-balance">{exam.title}</h2>
          <p>Name: ______________________________</p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
        {qr ? <img src={qr} alt="Exam QR code" width={110} height={110} /> : <span className="size-[110px]" />}
      </header>

      <ol className="space-y-4">
        {exam.items.map((it) => (
          <li key={it.position} className="break-inside-avoid">
            <p className="font-semibold whitespace-pre-wrap">{it.position}. {it.variant.question_text}</p>
            {it.variant.variant_type === 'checkbox' && <p className="text-sm text-gray-700">Select all that apply.</p>}
            <ul className="pl-6">
              {it.variant.choices.map((c, i) => <li key={i}>{letter(i)}. {c}</li>)}
            </ul>
          </li>
        ))}
      </ol>

      <section className="print-break space-y-3" aria-label="Answer sheet">
        <h3 className="text-xl font-semibold">Answer sheet</h3>
        <p className="text-sm">Fill in the bubble completely with a dark pen. Checkbox items allow several bubbles.</p>
        <ol className="grid grid-cols-2 gap-x-8 gap-y-3">
          {exam.items.map((it) => (
            <li key={it.position} className="flex items-center gap-3 break-inside-avoid">
              <span className="w-8 text-right tabular-nums">{it.position}.</span>
              {it.variant.variant_type === 'sentence' ? (
                <span className="flex-1 border-b border-gray-900">&nbsp;</span>
              ) : (
                it.variant.choices.map((_, i) => (
                  <span key={i} className="inline-flex size-7 items-center justify-center rounded-full border border-gray-900 text-xs">{letter(i)}</span>
                ))
              )}
            </li>
          ))}
        </ol>
      </section>
    </article>
  )
}
