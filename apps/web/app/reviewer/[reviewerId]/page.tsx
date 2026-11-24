import { after } from 'next/server'
import { track } from '@/lib/track'
import { loadElements } from '@/lib/reviewer-store'
import { loadTrayQuestions, requireEditor } from '@/lib/reviewer-data'
import { ReviewerEditor } from '@/components/reviewer/editor'

const MAX_FIGURES = 60

export default async function ReviewerPage({ params }: { params: Promise<{ reviewerId: string }> }) {
  const { reviewerId } = await params
  const { supabase, user, reviewer } = await requireEditor(reviewerId)

  after(() => track(supabase, { userId: user.id, subjectId: reviewer.subject_id, event: 'reviewer.open', route: `/reviewer/${reviewerId}` }))

  const { data: sources } = await supabase.from('sources').select('id, filename').eq('subject_id', reviewer.subject_id).order('created_at')
  const sourceIds = (sources ?? []).map((s) => s.id)
  const [elements, questions, highlights, figures] = await Promise.all([
    loadElements(supabase, reviewerId),
    loadTrayQuestions(supabase, reviewer.subject_id, true),
    supabase.from('standalone_highlights').select('id, snippet').eq('user_id', user.id).in('source_id', sourceIds).order('created_at', { ascending: false }),
    supabase.from('source_figures').select('id, source_id, page_no, storage_path, caption').in('source_id', sourceIds).order('page_no').limit(MAX_FIGURES),
  ])

  return (
    <ReviewerEditor
      reviewer={reviewer} initial={elements} sources={sources ?? []}
      tray={{ questions, highlights: highlights.data ?? [], figures: figures.data ?? [] }}
    />
  )
}
