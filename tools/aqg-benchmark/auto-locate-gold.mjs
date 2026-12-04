/* global fetch, console, process */
import fs from 'node:fs';
import path from 'node:path';
import {
  computeDataClassification,
  fuzzyIncludes,
  normalizeSpace,
} from '../../apps/web/js/maker-utils.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const GOLD_PATH = path.join(import.meta.dirname, 'gold', '1Database_Security.gold.json');
const REPORT_JSON = path.join(import.meta.dirname, 'reports', 'auto-locate-154-report.json');
const REPORT_MD = path.join(import.meta.dirname, 'reports', 'auto-locate-154-report.md');

const SUBJECT_ID = 'abfc1d76-4728-40a9-a632-2f59c3fdad62';
const QUIZ_ID = 'b6f02958-96f6-452e-b5e0-41c660d84f51';
const QA_EMAIL = 'qa_sync_bench@quiver.test';
const QA_PASS = 'QuiverBench!2026';

const envText = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
const env = {};
for (const line of envText.split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

const baseUrl = env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/+$/, '');
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY || serviceKey;

const svcHeaders = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  'Content-Type': 'application/json',
};

async function supaGet(p) {
  const res = await fetch(`${baseUrl}${p}`, { headers: svcHeaders });
  const data = await res.json();
  if (!res.ok) throw new Error(`GET ${p} failed (${res.status}): ${JSON.stringify(data)}`);
  return data;
}

function stripSpacesLower(s) {
  return String(s || '').toLowerCase().replace(/[\s\p{P}]+/gu, '');
}

function findLineWindow(pageText, needle) {
  const cleanNeedle = normalizeSpace(needle);
  if (!cleanNeedle || !pageText) return null;
  if (!fuzzyIncludes(pageText, cleanNeedle)) return null;

  const lines = String(pageText).split('\n');
  let best = null;
  for (let i = 0; i < lines.length; i++) {
    for (let j = i; j < Math.min(lines.length, i + 10); j++) {
      const slice = lines.slice(i, j + 1).join('\n').trim();
      if (!slice) continue;
      if (fuzzyIncludes(slice, cleanNeedle)) {
        const len = j - i + 1;
        if (!best || len < best.len || (len === best.len && slice.length < best.text.length)) {
          best = { startLine: i, endLine: j, len, text: slice };
        }
        break;
      }
    }
  }
  return best;
}

function extractExactAnswerSubstring(haystack, answer) {
  const h = String(haystack || '');
  const a = normalizeSpace(answer);
  if (!a) return '';
  if (h.includes(a)) return a;
  const idx = h.toLowerCase().indexOf(a.toLowerCase());
  if (idx !== -1) return h.slice(idx, idx + a.length);
  if (fuzzyIncludes(h, a)) {
    // Try line-by-line or return normalized answer (fuzzyIncludes handles punctuation/conjunctions)
    const win = findLineWindow(h, a);
    return win ? win.text : a;
  }
  return '';
}

function diagnoseMiss(pageText, item) {
  const pNoSpace = stripSpacesLower(pageText);
  const srcNoSpace = stripSpacesLower(item.sourceSentence);
  const ansNoSpace = stripSpacesLower(item.answer);

  if (srcNoSpace && pNoSpace.includes(srcNoSpace) && !fuzzyIncludes(pageText, item.sourceSentence)) {
    return 'GLUED_WORD_MISMATCH';
  }
  if (ansNoSpace && pNoSpace.includes(ansNoSpace) && !fuzzyIncludes(pageText, item.answer)) {
    return 'GLUED_WORD_MISMATCH';
  }
  if (item.answer && item.answer.includes(',')) {
    const parts = item.answer.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2 && parts.every((pt) => fuzzyIncludes(pageText, pt))) {
      return 'COMMA_JOINED_ENUM_MISMATCH';
    }
  }
  if (item.requiresInheritance) {
    return 'NESTED_PARENT_OR_SCOPE_MISMATCH';
  }
  return 'TEXT_MISSING_IN_EXTRACTED_PAGE';
}

async function main() {
  const gold = JSON.parse(fs.readFileSync(GOLD_PATH, 'utf8'));
  const kept = gold.items.filter((x) => x.keep === true);

  const sources = await supaGet(`/rest/v1/sources?subject_id=eq.${SUBJECT_ID}&order=created_at.desc&limit=5`);
  const pdfSource = sources.find((s) => (s.filename || '').includes('1Database Security')) || sources[0];
  if (!pdfSource) throw new Error('Uploaded 1Database Security.pdf source not found in Supabase.');

  const sourcePages = await supaGet(`/rest/v1/source_pages?source_id=eq.${pdfSource.id}&order=page_no.asc&limit=100`);
  const pageMap = new Map(sourcePages.map((p) => [Number(p.page_no), String(p.extracted_text || '')]));

  const dbQuestions = await supaGet(
    `/rest/v1/questions?quiz_id=eq.${QUIZ_ID}&select=*,question_variants(*)&order=sort_order.asc&limit=200`
  );
  if (dbQuestions.length !== kept.length) {
    throw new Error(`Count mismatch: DB=${dbQuestions.length} vs Gold kept=${kept.length}`);
  }

  const results = [];
  const updates = [];

  for (let idx = 0; idx < kept.length; idx++) {
    const item = kept[idx];
    const qRow = dbQuestions[idx];
    const vRow = (qRow.question_variants || []).find((v) => v.is_default) || qRow.question_variants?.[0];
    const qNum = `Q${String(idx + 1).padStart(2, '0')}`;
    const pageText = pageMap.get(item.page) || '';

    const srcWin = findLineWindow(pageText, item.sourceSentence);
    const mainWin = item.mainSubject ? findLineWindow(pageText, item.mainSubject) : null;

    let sourceSnippet = '';
    let questionSnippet = '';
    let answerSnippet = '';
    let answerScope = 'inside';
    let answerPage = null;
    let status = 'UNLOCATABLE';
    let reason = null;

    if (srcWin) {
      questionSnippet = srcWin.text;
      // Expand sourceSnippet to include parent/mainSubject if both are on this page and close
      if (mainWin && Math.abs(mainWin.startLine - srcWin.startLine) <= 8) {
        const lines = pageText.split('\n');
        const lo = Math.min(mainWin.startLine, srcWin.startLine);
        const hi = Math.max(mainWin.endLine, srcWin.endLine);
        sourceSnippet = lines.slice(lo, hi + 1).join('\n').trim();
      } else {
        sourceSnippet = srcWin.text;
      }

      const ansInSrc = extractExactAnswerSubstring(sourceSnippet, item.answer);
      if (ansInSrc) {
        answerSnippet = ansInSrc;
        answerScope = 'inside';
      } else if (item.requiresInheritance) {
        // Search earlier pages (or same page) for inherited answer or mainSubject
        let foundOut = '';
        let foundPage = null;
        for (let p = item.page; p >= Math.max(1, item.page - 3); p--) {
          const pTxt = pageMap.get(p) || '';
          const hit = extractExactAnswerSubstring(pTxt, item.answer) ||
            (item.mainSubject ? extractExactAnswerSubstring(pTxt, item.mainSubject) : '');
          if (hit) {
            foundOut = hit;
            foundPage = p;
            break;
          }
        }
        if (foundOut) {
          answerSnippet = foundOut;
          answerScope = 'outside';
          answerPage = foundPage;
        } else {
          reason = diagnoseMiss(pageText, item);
        }
      } else {
        reason = diagnoseMiss(pageText, item);
      }
    } else {
      reason = diagnoseMiss(pageText, item);
    }

    const cls = computeDataClassification(
      {
        variant_type: 'mcq',
        source_snippet: sourceSnippet,
        question_snippet: questionSnippet,
        answer_snippet: answerSnippet,
        answer_scope: answerScope,
      },
      pageText
    );

    if (cls === 'verified') {
      status = answerScope === 'outside' ? 'LOCATED_OUTSIDE_ANSWER' : 'LOCATED_VERIFIED';
      reason = null;
    } else {
      status = 'UNLOCATABLE';
      if (!reason) reason = `CLASSIFICATION_${cls.toUpperCase()}`;
    }

    const verificationStatus = status === 'UNLOCATABLE' ? 'unclassified' : 'verified';

    results.push({
      qNum,
      id: item.id,
      page: item.page,
      importanceTier: item.importanceTier,
      question: item.question,
      answer: item.answer,
      status,
      reason,
      verificationStatus,
      answerScope,
      answerPage,
      sourceSnippet,
      questionSnippet,
      answerSnippet,
    });

    updates.push({
      qRow,
      vRow,
      item,
      sourceId: pdfSource.id,
      sourceSnippet,
      questionSnippet,
      answerSnippet,
      answerScope,
      answerPage,
      verificationStatus,
    });
  }

  // Sign in as QA user and persist via save_question RPC
  const authRes = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: QA_EMAIL, password: QA_PASS }),
  });
  const authJson = await authRes.json();
  if (!authRes.ok || !authJson.access_token) {
    throw new Error(`QA sign-in failed: ${JSON.stringify(authJson)}`);
  }
  const userHeaders = {
    apikey: anonKey,
    Authorization: `Bearer ${authJson.access_token}`,
    'Content-Type': 'application/json',
  };

  for (let i = 0; i < updates.length; i += 20) {
    const slice = updates.slice(i, i + 20);
    await Promise.all(slice.map(async (u) => {
      const res = await fetch(`${baseUrl}/rest/v1/rpc/save_question`, {
        method: 'POST',
        headers: userHeaders,
        body: JSON.stringify({
          p_question_id: u.qRow.id,
          p_question: {
            source_id: u.sourceId,
            source_page: u.item.page,
            target_term: u.qRow.target_term,
            source_snippet: u.sourceSnippet,
            question_snippet: u.questionSnippet,
            answer_snippet: u.answerSnippet,
            answer_scope: u.answerScope,
            answer_page: u.answerPage,
            tier: u.qRow.tier,
            verification_status: u.verificationStatus,
          },
          p_variant_id: u.vRow.id,
          p_variant: {
            variant_type: 'mcq',
            stem_style: u.vRow.stem_style || 'blank',
            question_text: u.vRow.question_text,
            choices: u.vRow.choices,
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

  const locatedInside = results.filter((r) => r.status === 'LOCATED_VERIFIED').length;
  const locatedOutside = results.filter((r) => r.status === 'LOCATED_OUTSIDE_ANSWER').length;
  const unlocatable = results.filter((r) => r.status === 'UNLOCATABLE');

  const reasonCounts = {};
  for (const u of unlocatable) {
    reasonCounts[u.reason] = (reasonCounts[u.reason] || 0) + 1;
  }

  const summary = {
    sourceId: pdfSource.id,
    sourcePagesLoaded: sourcePages.length,
    totalQuestions: results.length,
    locatedVerifiedInside: locatedInside,
    locatedVerifiedOutside: locatedOutside,
    totalVerified: locatedInside + locatedOutside,
    unlocatableCount: unlocatable.length,
    reasonCounts,
  };

  await fs.promises.mkdir(path.dirname(REPORT_JSON), { recursive: true });
  fs.writeFileSync(REPORT_JSON, JSON.stringify({ summary, results }, null, 2), 'utf8');

  const mdLines = [
    '# Auto-Locate Audit — 154 Gold MCQ Questions',
    '',
    `- **Source:** \`${pdfSource.filename}\` (${sourcePages.length} pages in Supabase)`,
    `- **Total Questions:** ${summary.totalQuestions}`,
    `- **Located & Verified (Inside):** ${locatedInside} (${((locatedInside / 154) * 100).toFixed(1)}%)`,
    `- **Located & Verified (Outside Answer):** ${locatedOutside} (${((locatedOutside / 154) * 100).toFixed(1)}%)`,
    `- **Total Verified:** ${summary.totalVerified} / 154 (${((summary.totalVerified / 154) * 100).toFixed(1)}%)`,
    `- **Unlocatable:** ${unlocatable.length} / 154 (${((unlocatable.length / 154) * 100).toFixed(1)}%)`,
    '',
    '## Unlocatable Breakdown by Reason',
    ...Object.entries(reasonCounts).map(([k, v]) => `- **${k}:** ${v}`),
    '',
    '## Complete List of Unlocatable Questions',
    '| Q# | Page | Tier | Reason | Question | Answer |',
    '|---|---|---|---|---|---|',
    ...unlocatable.map((u) => `| ${u.qNum} | p.${u.page} | ${u.importanceTier} | ${u.reason} | ${u.question.replace(/\|/g, '/')} | ${u.answer.replace(/\|/g, '/')} |`),
  ];
  fs.writeFileSync(REPORT_MD, mdLines.join('\n'), 'utf8');

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
