/* global fetch, console, process */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const GOLD_PATH = path.join(import.meta.dirname, 'gold', '1Database_Security.gold.json');

const envText = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
const env = {};
for (const line of envText.split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

const baseUrl = env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/+$/, '');
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  'Content-Type': 'application/json',
  Prefer: 'return=representation',
};

const QA_EMAIL = 'qa_sync_bench@quiver.test';
const QA_PASS = 'QuiverBench!2026';

async function supaFetch(p, opts = {}) {
  const res = await fetch(`${baseUrl}${p}`, {
    ...opts,
    headers: { ...headers, ...(opts.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on ${p}: ${typeof data === 'string' ? data : JSON.stringify(data)}`);
  }
  return data;
}

async function ensureUser() {
  const list = await supaFetch('/auth/v1/admin/users?per_page=200');
  const existing = (list.users || []).find((u) => (u.email || '').toLowerCase() === QA_EMAIL);
  if (existing) {
    for (const [tbl, col] of [['quizzes', 'owner_id'], ['subjects', 'owner_id']]) {
      await fetch(`${baseUrl}/rest/v1/${tbl}?${col}=eq.${encodeURIComponent(existing.id)}`, { method: 'DELETE', headers }).catch(() => {});
    }
    return existing.id;
  }
  const created = await supaFetch('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email: QA_EMAIL,
      password: QA_PASS,
      email_confirm: true,
      user_metadata: { full_name: 'QA Sync Bench' },
    }),
  });
  return created.id;
}

function tierToNum(t) {
  if (t === 'T1_CORE') return 1;
  if (t === 'T2_DETAIL') return 2;
  return 3;
}

async function main() {
  const gold = JSON.parse(fs.readFileSync(GOLD_PATH, 'utf8'));
  const kept = gold.items.filter((x) => x.keep === true);
  const userId = await ensureUser();

  const [subject] = await supaFetch('/rest/v1/subjects', {
    method: 'POST',
    body: JSON.stringify({ owner_id: userId, title: 'Database Security — Gold Sync Audit' }),
  });

  const [quiz] = await supaFetch('/rest/v1/quizzes', {
    method: 'POST',
    body: JSON.stringify({
      owner_id: userId,
      subject_id: subject.id,
      title: '1Database Security (154 Gold MCQ)',
    }),
  });

  // Batch insert questions (strictly unlinked so manual location can be audited)
  const qPayload = kept.map((item, idx) => ({
    quiz_id: quiz.id,
    source_id: null,
    source_page: item.page,
    sort_order: idx,
    target_term: item.mainSubject || item.localSubject || '',
    source_snippet: '',
    question_snippet: '',
    answer_snippet: '',
    tier: tierToNum(item.importanceTier),
    verification_status: 'unclassified',
  }));

  const insertedQuestions = await supaFetch('/rest/v1/questions', {
    method: 'POST',
    body: JSON.stringify(qPayload),
  });

  // Sort insertedQuestions by sort_order to align 1:1 with kept
  insertedQuestions.sort((a, b) => a.sort_order - b.sort_order);

  const vPayload = insertedQuestions.map((qRow, idx) => {
    const item = kept[idx];
    const ans = String(item.answer || '').trim() || 'Answer';
    return {
      question_id: qRow.id,
      variant_type: 'mcq',
      stem_style: 'blank',
      question_text: item.question,
      choices: [ans, 'Distractor B (pending)', 'Distractor C (pending)', 'Distractor D (pending)'],
      is_default: true,
      sort_order: 0,
    };
  });

  const insertedVariants = await supaFetch('/rest/v1/question_variants', {
    method: 'POST',
    body: JSON.stringify(vPayload),
  });

  // Sign in as QA user so save_question RPC has auth.uid() === owner_id
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY || serviceKey;
  const authRes = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: QA_EMAIL, password: QA_PASS }),
  });
  const authJson = await authRes.json();
  if (!authRes.ok || !authJson.access_token) {
    throw new Error(`QA user sign-in failed: ${JSON.stringify(authJson)}`);
  }
  const userHeaders = {
    apikey: anonKey,
    Authorization: `Bearer ${authJson.access_token}`,
    'Content-Type': 'application/json',
  };

  // Set answer key via the exact save_question RPC in batches of 20
  for (let i = 0; i < insertedQuestions.length; i += 20) {
    const slice = insertedQuestions.slice(i, i + 20);
    await Promise.all(slice.map(async (qRow, offset) => {
      const idx = i + offset;
      const vRow = insertedVariants[idx];
      const item = kept[idx];
      const res = await fetch(`${baseUrl}/rest/v1/rpc/save_question`, {
        method: 'POST',
        headers: userHeaders,
        body: JSON.stringify({
          p_question_id: qRow.id,
          p_question: {
            source_id: null,
            source_page: item.page,
            target_term: item.mainSubject || item.localSubject || '',
            source_snippet: '',
            question_snippet: '',
            answer_snippet: '',
            answer_scope: 'inside',
            answer_page: null,
            tier: tierToNum(item.importanceTier),
            verification_status: 'unclassified',
          },
          p_variant_id: vRow.id,
          p_variant: {
            variant_type: 'mcq',
            stem_style: 'blank',
            question_text: item.question,
            choices: vRow.choices,
          },
          p_correct_answer_index: 0,
          p_correct_answer_indices: null,
          p_expected_text_answers: null,
        }),
      });
      if (!res.ok) {
        throw new Error(`save_question failed (${res.status}): ${await res.text()}`);
      }
    }));
  }

  const p3to10 = kept.filter((x) => x.page >= 3 && x.page <= 10).length;
  console.log(JSON.stringify({
    ok: true,
    email: QA_EMAIL,
    password: QA_PASS,
    userId,
    subjectId: subject.id,
    quizId: quiz.id,
    seededQuestions: insertedQuestions.length,
    pages3to10Count: p3to10,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
