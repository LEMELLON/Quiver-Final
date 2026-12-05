import { describe, expect, it } from 'vitest';
import { createMemoryBackend, createOfflineSupabaseClient, OFFLINE_USER_ID } from './offline-store.js';
import { buildQuizExportPayload, buildStandaloneQuizHtml } from './quiz-share.js';

describe('quiz-share', () => {
  it('builds export payload and standalone self-grading HTML safely', async () => {
    const db = createOfflineSupabaseClient(createMemoryBackend());
    const { data: subj } = await db
      .from('subjects')
      .insert({ owner_id: OFFLINE_USER_ID, title: 'WebSec' })
      .select()
      .single();

    const { data: quizId } = await db.rpc('import_quiz', {
      p_subject_id: subj.id,
      p_payload: {
        formatVersion: '2',
        title: 'XSS & </script> Safety',
        description: 'Portable HTML test',
        sections: [],
        questions: [
          {
            tier: 1,
            sourcePage: 1,
            targetTerm: 'XSS',
            sourceSnippet: 'Escape HTML before rendering.',
            questionSnippet: 'Escape HTML before rendering.',
            answerSnippet: 'Escape HTML',
            variants: [
              {
                type: 'mcq',
                stemStyle: 'blank',
                text: 'What prevents </script> injection?',
                choices: ['Escaping HTML', 'Eval', 'Plaintext', 'CORS *'],
                isDefault: true,
                answer: { index: 0, indices: [], texts: [] },
              },
            ],
          },
        ],
      },
    });

    const payload = await buildQuizExportPayload(db, quizId);
    expect(payload.formatVersion).toBe('2');
    expect(payload.questions).toHaveLength(1);
    expect(payload.questions[0].variants[0].answer.index).toBe(0);

    const html = buildStandaloneQuizHtml(payload);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('Quiver Offline Quiz');
    // Embedded script tag must be escaped so raw </script> cannot break out
    const scriptMatches = html.match(/<\/script>/g) || [];
    expect(scriptMatches).toHaveLength(1);
  });
});
