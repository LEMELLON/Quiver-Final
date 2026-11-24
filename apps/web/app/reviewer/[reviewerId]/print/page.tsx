import { after } from 'next/server'
import { track } from '@/lib/track'
import { loadElements } from '@/lib/reviewer-store'
import { requireEditor, signPaths } from '@/lib/reviewer-data'
import { PrintPages } from '@/components/reviewer/element-view'
import { PrintBar } from '@/components/reviewer/print-bar'

export default async function PrintPage({ params }: { params: Promise<{ reviewerId: string }> }) {
  const { reviewerId } = await params
  const { supabase, user, reviewer } = await requireEditor(reviewerId)

  after(() => track(supabase, { userId: user.id, subjectId: reviewer.subject_id, event: 'reviewer.print', route: `/reviewer/${reviewerId}/print` }))

  const elements = await loadElements(supabase, reviewerId)
  const urls = await signPaths(supabase, elements.flatMap((e) => (typeof e.override_payload.path === 'string' ? [e.override_payload.path] : [])))
  return (
    <div data-wide>
      <PrintBar backHref={`/reviewer/${reviewerId}`} title={`${reviewer.title} - cheat sheet`} />
      <PrintPages elements={elements} urls={urls} />
    </div>
  )
}
