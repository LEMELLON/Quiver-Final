'use client'
import Link from 'next/link'

/** Screen-only toolbar for the print views; hidden by the `no-print` rule in globals.css. */
export function PrintBar({ backHref, title }: { backHref: string; title: string }) {
  return (
    <div className="no-print mb-4 flex flex-wrap items-center gap-4">
      <Link href={backHref} className="text-blue-700 underline">Back</Link>
      <h1 className="text-2xl font-semibold text-balance">{title}</h1>
      <button type="button" className="btn" onClick={() => window.print()}>Print / Save as PDF</button>
    </div>
  )
}
