/* global fetch, console, process */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const QWEN_PATH = path.join(import.meta.dirname, 'reports', 'corpus-20-qwen-aqg.json');

const envText = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
const env = {};
for (const line of envText.split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

const baseUrl = env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/+$/, '');
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY || serviceKey;
const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  'Content-Type': 'application/json',
  Prefer: 'return=representation',
};

const QA_EMAIL = 'qa_sync_bench@quiver.test';
const QA_PASS = 'QuiverBench!2026';

async function supaPost(p, body) {
  const res = await fetch(`${baseUrl}${p}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(`POST ${p} failed (${res.status}): ${JSON.stringify(data)}`);
  return data;
}

async function main() {
  const qwenReport = JSON.parse(fs.readFileSync(QWEN_PATH, 'utf8'));
  const listRes = await fetch(`${baseUrl}/auth/v1/admin/users?per_page=200`, { headers });
  const listData = await listRes.json();
  const user = (listData.users || []).find((u) => (u.email || '').toLowerCase() === QA_EMAIL);
  if (!user) throw new Error('QA user not found');

  const authRes = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: QA_EMAIL, password: QA_PASS }),
  });
  const authJson = await authRes.json();
  const userHeaders = {
    apikey: anonKey,
    Authorization: `Bearer ${authJson.access_token}`,
    'Content-Type': 'application/json',
  };

  const targets = [
    { filename: 'AppDevHanzRoca.pdf', subjectTitle: 'AppDevHanzRoca Highlight Test', quizTitle: 'AppDevHanzRoca (Qwen+AQG)' },
    { filename: 'RIZ-1-Week-3.pptx', subjectTitle: 'RIZ-1-Week-3 Highlight Test', quizTitle: 'RIZ-1-Week-3 (Qwen+AQG)' },
  ];

  const out = [];
  for (const t of targets) {
    const entry = qwenReport.results.find((r) => r.filename === t.filename);
    const [subject] = await supaPost('/rest/v1/subjects', { owner_id: user.id, title: t.subjectTitle });
    const [quiz] = await supaPost('/rest/v1/quizzes', { owner_id: user.id, subject_id: subject.id, title: t.quizTitle });

    const qs = entry.questions || [];
    const insertedQs = await supaPost('/rest/v1/questions', qs.map((q, idx) => ({
      quiz_id: quiz.id,
      source_id: null,
      source_page: q.page,
      sort_order: idx,
      target_term: q.targetTerm || '',
      source_snippet: q.sourceSnippet || '',
      question_snippet: q.questionSnippet || '',
      answer_snippet: q.answerSnippet || '',
      tier: 1,
      verification_status: q.verified ? 'verified' : 'unverified',
    })));
    insertedQs.sort((a, b) => a.sort_order - b.sort_order);

    const insertedVs = await supaPost('/rest/v1/question_variants', insertedQs.map((qRow, idx) => ({
      question_id: qRow.id,
      variant_type: 'mcq',
      stem_style: 'blank',
      question_text: qs[idx].question,
      choices: qs[idx].choices,
      is_default: true,
      sort_order: 0,
    })));

    for (let i = 0; i < insertedQs.length; i++) {
      const q = qs[i];
      const ansIdx = Math.max(0, (q.choices || []).findIndex((c) => c === q.answer));
      await fetch(`${baseUrl}/rest/v1/rpc/save_question`, {
        method: 'POST',
        headers: userHeaders,
        body: JSON.stringify({
          p_question_id: insertedQs[i].id,
          p_question: {
            source_id: null,
            source_page: q.page,
            target_term: q.targetTerm || '',
            source_snippet: q.sourceSnippet || '',
            question_snippet: q.questionSnippet || '',
            answer_snippet: q.answerSnippet || '',
            answer_scope: q.answerScope || 'inside',
            answer_page: null,
            tier: 1,
            verification_status: q.verified ? 'verified' : 'unverified',
          },
          p_variant_id: insertedVs[i].id,
          p_variant: {
            variant_type: 'mcq',
            stem_style: 'blank',
            question_text: q.question,
            choices: q.choices,
          },
          p_correct_answer_index: ansIdx,
          p_correct_answer_indices: null,
          p_expected_text_answers: null,
        }),
      });
    }

    out.push({ filename: t.filename, subjectId: subject.id, quizId: quiz.id, count: qs.length });
  }

  console.log(JSON.stringify(out, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
