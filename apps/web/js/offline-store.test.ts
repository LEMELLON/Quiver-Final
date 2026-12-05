import { describe, expect, it } from 'vitest';
import {
  OFFLINE_USER_ID,
  createMemoryBackend,
  createOfflineSupabaseClient,
} from './offline-store.js';

describe('offline-store', () => {
  it('creates subjects with auto-owner membership and cascades deletes', async () => {
    const db = createOfflineSupabaseClient(createMemoryBackend());
    const { data: subj, error: sErr } = await db
      .from('subjects')
      .insert({ owner_id: OFFLINE_USER_ID, title: 'Database Security' })
      .select()
      .single();
    expect(sErr).toBeNull();
    expect(subj?.id).toBeTruthy();

    const { data: list } = await db
      .from('subjects')
      .select('id, title, subject_members!inner(role, user_id)')
      .eq('subject_members.user_id', OFFLINE_USER_ID);
    expect(list).toHaveLength(1);
    expect(list?.[0].subject_members[0].role).toBe('owner');

    await db.from('quizzes').insert({ subject_id: subj.id, user_id: OFFLINE_USER_ID, title: 'Q1' });
    await db.from('subjects').delete().eq('id', subj.id);

    const { data: quizzesAfter } = await db.from('quizzes').select('*');
    expect(quizzesAfter).toHaveLength(0);
  });

  it('imports v2 quiz, serves taker L1/L2, grades MCQ/checkbox/sentence, and updates FSRS', async () => {
    const db = createOfflineSupabaseClient(createMemoryBackend());
    const { data: subj } = await db
      .from('subjects')
      .insert({ owner_id: OFFLINE_USER_ID, title: 'OS' })
      .select()
      .single();

    const payload = {
      formatVersion: '2',
      title: 'Kernel Basics',
      description: 'Offline test quiz',
      sections: [],
      questions: [
        {
          tier: 1,
          sourcePage: 2,
          targetTerm: 'Kernel',
          sourceSnippet: 'The kernel manages CPU and memory.',
          questionSnippet: 'The kernel manages CPU and memory.',
          answerSnippet: 'Kernel',
          variants: [
            {
              type: 'mcq',
              stemStyle: 'blank',
              text: 'What manages CPU and memory?',
              choices: ['Kernel', 'Shell', 'Compiler', 'Browser'],
              isDefault: true,
              answer: { index: 0, indices: [], texts: [] },
            },
          ],
        },
        {
          tier: 2,
          sourcePage: 3,
          targetTerm: 'POSIX',
          sourceSnippet: 'POSIX defines portable OS APIs.',
          questionSnippet: 'POSIX defines portable OS APIs.',
          answerSnippet: 'POSIX',
          variants: [
            {
              type: 'sentence',
              stemStyle: 'blank',
              text: 'Which standard defines portable OS APIs?',
              choices: [],
              isDefault: true,
              answer: { index: null, indices: [], texts: ['POSIX'] },
            },
          ],
        },
      ],
    };

    const { data: quizId, error: impErr } = await db.rpc('import_quiz', {
      p_subject_id: subj.id,
      p_payload: payload,
    });
    expect(impErr).toBeNull();
    expect(quizId).toBeTruthy();

    const { data: sessId } = await db.rpc('start_quiz_session', {
      p_quiz_id: quizId,
      p_mode: 'normal',
      p_exam_level: 2,
      p_section_ids: null,
    });
    const { data: takerQuiz } = await db.rpc('get_taker_quiz', {
      p_quiz_id: quizId,
      p_session_id: sessId,
    });
    expect(takerQuiz.questions).toHaveLength(2);

    const q1 = takerQuiz.questions[0];
    const kernelPresentedIdx = q1.variant.choices.indexOf('Kernel');
    const origIdx = q1.variant.choice_order[kernelPresentedIdx];

    const { data: grade1 } = await db.rpc('grade_attempt', {
      p_session_id: sessId,
      p_question_id: q1.id,
      p_variant_id: q1.variant.id,
      p_mode: 'normal',
      p_selected_index: origIdx,
      p_selected_indices: null,
      p_text_answer: null,
      p_is_skipped: false,
      p_time_ms: 1200,
      p_self_correct: null,
    });
    expect(grade1.is_correct).toBe(true);
    expect(grade1.next_review_at).toBeTruthy();

    const q2 = takerQuiz.questions[1];
    const { data: grade2 } = await db.rpc('grade_attempt', {
      p_session_id: sessId,
      p_question_id: q2.id,
      p_variant_id: q2.variant.id,
      p_mode: 'normal',
      p_selected_index: null,
      p_selected_indices: null,
      p_text_answer: 'posix',
      p_is_skipped: false,
      p_time_ms: 900,
      p_self_correct: null,
    });
    expect(grade2.is_correct).toBe(true);

    const { data: stats } = await db.rpc('get_question_stats', { p_quiz_id: quizId });
    expect(stats).toHaveLength(2);
    expect(stats[0].correct).toBe(1);
    expect(stats[1].correct).toBe(1);
  });
});
