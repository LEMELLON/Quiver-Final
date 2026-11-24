import { after } from 'next/server'
import { track } from '@/lib/track'
import { loadTrayQuestions, requireEditor } from '@/lib/reviewer-data'
import { ExamBuilder } from '@/components/reviewer/exam-builder'

export default async function ExamPage({ params }: { params: Promise<{ reviewerId: string }> }) {
  const { reviewerId } = await params
  const { supabase, user, reviewer } = await requireEditor(reviewerId)

  after(() => track(supabase, { userId: user.id, subjectId: reviewer.subject_id, event: 'reviewer.print', route: `/reviewer/${reviewerId}/exam` }))

  // Keys are not loaded: the exam page never needs (or prints) answers.
  const questions = await loadTrayQuestions(supabase, reviewer.subject_id, false)
  const quizzes = [...new Map(questions.map((q) => [q.quizId, q.quizTitle])).entries()].map(([id, title]) => ({ id, title }))
  return (
    <div className="space-y-4">
      <h1 className="no-print text-2xl font-semibold text-balance">{reviewer.title} - QR exam</h1>
      <ExamBuilder
        reviewer={reviewer} userId={user.id} quizzes={quizzes}
        questions={questions.map((q) => ({ id: q.id, quizId: q.quizId, stem: q.stem }))}
      />
    </div>
  )
}
