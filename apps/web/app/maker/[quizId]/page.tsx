import { notFound, redirect } from 'next/navigation'
import { after } from 'next/server'
import { can, type Role } from '@quiver/db'
import { db } from '@/lib/db'
import { track } from '@/lib/track'
import type { Key, VariantType, StemStyle } from '@/lib/convert'
import { MakerWorkspace } from '@/components/maker/workspace'
import type { MakerData, MakerQuestion } from '@/components/maker/types'

export default async function MakerPage({ params }: { params: Promise<{ quizId: string }> }) {
  const { quizId } = await params
  const supabase = await db()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: quiz } = await supabase.from('quizzes').select('id, title, subject_id').eq('id', quizId).maybeSingle()
  if (!quiz) notFound()
  const { data: member } = await supabase.from('subject_members').select('role').eq('subject_id', quiz.subject_id).eq('user_id', user.id).maybeSingle()
  if (!member) notFound()
  if (!can(member.role as Role, 'edit')) redirect(`/taker/${quizId}`) // M4 page; keys are never loaded for viewers

  after(() => track(supabase, { userId: user.id, subjectId: quiz.subject_id, event: 'maker.open', route: `/maker/${quizId}` }))

  const [sections, questions, keys, sources, highlights] = await Promise.all([
    supabase.from('quiz_sections').select('id, title, description').eq('quiz_id', quizId).order('sort_order'),
    supabase.from('questions').select('*, question_variants(*)').eq('quiz_id', quizId).order('sort_order'),
    supabase.rpc('get_quiz_answer_keys', { p_quiz_id: quizId }),
    supabase.from('sources').select('id, filename, mime_type, storage_path').eq('subject_id', quiz.subject_id).order('created_at'),
    supabase.from('standalone_highlights').select('id, source_id, page_no, snippet').eq('user_id', user.id),
  ])
  // Only the first (initially active) source is loaded here; the client fetches others when the user switches.
  const firstSource = sources.data?.[0]?.id ?? ''
  const [pages, figures] = await Promise.all([
    supabase.from('source_pages').select('source_id, page_no, extracted_text, formatted_html').eq('source_id', firstSource).order('page_no'),
    supabase.from('source_figures').select('id, source_id, page_no, storage_path, caption').eq('source_id', firstSource).order('page_no'),
  ])

  const keyOf = new Map<string, Key>((keys.data ?? []).map((k) => [k.variant_id, {
    index: k.correct_answer_index ?? undefined,
    indices: k.correct_answer_indices ?? undefined,
    texts: k.expected_text_answers ?? undefined,
  }]))

  const items: MakerQuestion[] = []
  for (const { question_variants: variants, ...q } of questions.data ?? []) {
    const v = [...variants].sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.sort_order - b.sort_order)[0]
    if (!v) continue // a question always has a default variant; skip a broken row rather than crash the editor
    items.push({
      id: q.id, section_id: q.section_id, source_id: q.source_id, sort_order: q.sort_order, source_page: q.source_page,
      target_term: q.target_term, source_snippet: q.source_snippet, question_snippet: q.question_snippet,
      answer_snippet: q.answer_snippet, tier: q.tier, verification_status: q.verification_status,
      variant: {
        id: v.id, variant_type: v.variant_type as VariantType, stem_style: v.stem_style as StemStyle,
        question_text: v.question_text, choices: Array.isArray(v.choices) ? v.choices.map(String) : [],
      },
      key: keyOf.get(v.id) ?? {},
    })
  }

  const data: MakerData = {
    quiz: { id: quiz.id, title: quiz.title }, userId: user.id, sections: sections.data ?? [], questions: items,
    sources: sources.data ?? [], pages: pages.data ?? [], figures: figures.data ?? [], highlights: highlights.data ?? [],
  }
  // Remount (fresh server data) when the set of questions changes, e.g. after AI generation + router.refresh().
  return <MakerWorkspace key={items.map((q) => q.id).join()} data={data} />
}
