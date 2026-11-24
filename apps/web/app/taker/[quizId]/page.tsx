import { UUID } from '@/lib/qr'
import { notFound, redirect } from 'next/navigation'
import { can, type Role } from '@quiver/db'
import { db } from '@/lib/db'
import { parseTakerQuiz } from '@/lib/taker'
import { TakerApp } from '@/components/taker/taker-app'

export default async function TakerPage({ params }: { params: Promise<{ quizId: string }> }) {
  const { quizId } = await params
  if (!UUID.test(quizId)) notFound()
  const supabase = await db()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // get_taker_quiz raises 'forbidden' for non-members; no question rows or keys are ever selected directly.
  const { data, error } = await supabase.rpc('get_taker_quiz', { p_quiz_id: quizId })
  if (error) notFound()
  const quiz = parseTakerQuiz(data)

  const { data: member } = await supabase
    .from('subject_members').select('role').eq('subject_id', quiz.quiz.subject_id).eq('user_id', user.id).maybeSingle()
  const canEdit = member ? can(member.role as Role, 'edit') : false

  return <TakerApp quiz={quiz} userId={user.id} canEdit={canEdit} />
}
