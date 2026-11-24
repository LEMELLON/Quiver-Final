import { after } from 'next/server'
import { track } from '@/lib/track'
import { loadElements } from '@/lib/reviewer-store'
import { requireEditor } from '@/lib/reviewer-data'
import { cards, mirroredBacks, type Card } from '@/lib/reviewer'
import { PrintBar } from '@/components/reviewer/print-bar'

const COLS = 2
const PER_SHEET = 8 // 2 columns x 4 rows per A4 sheet

const chunk = <T,>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n))

function Sheet({ label, side, list }: { label: string; side: 'front' | 'back'; list: Card[] }) {
  return (
    <section aria-label={label} className="print-page mx-auto grid w-[794px] grid-cols-2 content-start gap-0 bg-white shadow print:shadow-none" style={{ minHeight: 1123 }}>
      {list.map((c, i) => (
        <div key={i} className="flex h-[280px] items-center justify-center border border-dashed border-gray-500 p-6 text-center text-lg whitespace-pre-wrap">{c[side]}</div>
      ))}
    </section>
  )
}

export default async function FlashcardSheetPage({ params }: { params: Promise<{ reviewerId: string }> }) {
  const { reviewerId } = await params
  const { supabase, user, reviewer } = await requireEditor(reviewerId)

  after(() => track(supabase, { userId: user.id, subjectId: reviewer.subject_id, event: 'reviewer.print', route: `/reviewer/${reviewerId}/flashcards` }))

  const list = cards(await loadElements(supabase, reviewerId))
  const fronts = chunk(list, PER_SHEET)
  // Each sheet's backs are mirrored per row so duplex (flip on long edge) lines every back up behind its front.
  const backs = fronts.map((sheet) => mirroredBacks(sheet, COLS))
  return (
    <div data-wide>
      <PrintBar backHref={`/reviewer/${reviewerId}`} title={`${reviewer.title} - flashcards`} />
      {list.length === 0 && <p className="no-print text-gray-700">No flashcards yet. Add flashcards or questions to the reviewer canvas first.</p>}
      <div className="space-y-6 print:space-y-0">
        {fronts.flatMap((f, i) => [
          <Sheet key={`f${i}`} label={`Fronts, sheet ${i + 1}`} side="front" list={f} />,
          <Sheet key={`b${i}`} label={`Backs, sheet ${i + 1}`} side="back" list={backs[i]!} />,
        ])}
      </div>
    </div>
  )
}
