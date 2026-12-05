function safeSlug(title) {
  return String(title || 'quiz')
    .trim()
    .replace(/[^a-z0-9_-]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'quiz';
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeInlineJson(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function buildQuizExportPayload(supabase, quizId) {
  const [qRes, sRes, quRes, kRes] = await Promise.all([
    supabase.from('quizzes').select('*').eq('id', quizId).single(),
    supabase.from('quiz_sections').select('*').eq('quiz_id', quizId).order('sort_order'),
    supabase.from('questions').select('*, question_variants(*)').eq('quiz_id', quizId).order('sort_order'),
    supabase.rpc('get_quiz_answer_keys', { p_quiz_id: quizId }),
  ]);

  if (qRes.error) throw qRes.error;
  const keyMap = new Map((kRes.data || []).map((k) => [k.variant_id, k]));
  const secRefMap = new Map();
  const sections = (sRes.data || []).map((s, idx) => {
    const ref = `sec-${idx}`;
    secRefMap.set(s.id, ref);
    return { ref, title: s.title, description: s.description || '' };
  });

  const questions = (quRes.data || []).map((qu) => ({
    sectionRef: qu.section_id ? secRefMap.get(qu.section_id) || null : null,
    tier: qu.tier,
    sourcePage: qu.source_page,
    targetTerm: qu.target_term,
    sourceSnippet: qu.source_snippet,
    questionSnippet: qu.question_snippet,
    answerSnippet: qu.answer_snippet,
    variants: (qu.question_variants || [])
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map((v) => {
        const key = keyMap.get(v.id) || {};
        return {
          type: v.variant_type,
          stemStyle: v.stem_style,
          text: v.question_text,
          choices: v.choices || [],
          isDefault: Boolean(v.is_default),
          answer: {
            index: key.correct_answer_index ?? null,
            indices: key.correct_answer_indices ?? [],
            texts: key.expected_text_answers ?? [],
          },
        };
      }),
  }));

  return {
    formatVersion: '2',
    title: qRes.data.title,
    description: qRes.data.description || '',
    sections,
    questions,
  };
}

export function downloadQuizJson(payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  triggerBlobDownload(blob, `${safeSlug(payload?.title)}.quiver.json`);
}

export function buildStandaloneQuizHtml(payload) {
  const title = String(payload?.title || 'Quiver Offline Quiz').trim();
  const description = String(payload?.description || '').trim();
  const items = (payload?.questions || [])
    .map((q) => {
      const variants = q.variants || [];
      const v = variants.find((x) => x.isDefault) || variants[0];
      if (!v) return null;
      return {
        type: v.type || 'mcq',
        text: v.text || '',
        choices: Array.isArray(v.choices) ? v.choices : [],
        answer: {
          index: v.answer?.index ?? null,
          indices: Array.isArray(v.answer?.indices) ? v.answer.indices : [],
          texts: Array.isArray(v.answer?.texts) ? v.answer.texts : [],
        },
        snippet: q.answerSnippet || q.questionSnippet || q.sourceSnippet || '',
        page: q.sourcePage || null,
        term: q.targetTerm || '',
      };
    })
    .filter(Boolean);

  const embedded = safeInlineJson({ title, description, items });

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} — Quiver Offline Quiz</title>
  <style>
    :root { --bg:#111318; --card:#1b1e26; --border:#2a2f3d; --text:#f1f5f9; --muted:#94a3b8; --accent:#3366ff; --ok:#10b981; --bad:#ef4444; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--text); min-height:100vh; display:flex; justify-content:center; padding:24px 16px; }
    .wrap { width:100%; max-width:740px; }
    .card { background:var(--card); border:1px solid var(--border); border-radius:14px; padding:24px; box-shadow:0 12px 32px rgba(0,0,0,0.35); }
    .top { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:16px; flex-wrap:wrap; }
    .brand { display:flex; align-items:center; gap:10px; font-weight:700; font-size:0.95rem; }
    .logo { width:28px; height:28px; border-radius:8px; background:var(--accent); display:grid; place-items:center; color:#fff; font-weight:800; }
    .pill { background:#232836; border:1px solid var(--border); border-radius:999px; padding:4px 10px; font-size:0.8rem; color:var(--muted); }
    h1 { margin:0 0 6px; font-size:1.35rem; }
    .desc { margin:0 0 18px; color:var(--muted); font-size:0.9rem; }
    .qtext { font-size:1.1rem; line-height:1.5; margin:0 0 16px; font-weight:600; }
    .choices { display:flex; flex-direction:column; gap:10px; margin-bottom:16px; }
    .choice { text-align:left; background:#14171f; border:1px solid var(--border); color:var(--text); padding:12px 14px; border-radius:10px; cursor:pointer; font-size:0.95rem; transition:border-color .15s, background .15s; }
    .choice:hover:not(:disabled) { border-color:var(--accent); }
    .choice.selected { border-color:var(--accent); background:rgba(51,102,255,0.16); }
    .choice.correct { border-color:var(--ok); background:rgba(16,185,129,0.18); }
    .choice.wrong { border-color:var(--bad); background:rgba(239,68,68,0.18); }
    .input { width:100%; padding:11px 13px; border-radius:10px; border:1px solid var(--border); background:#14171f; color:var(--text); font-size:0.95rem; margin-bottom:14px; }
    .actions { display:flex; gap:10px; flex-wrap:wrap; }
    .btn { border:1px solid var(--border); background:#232836; color:var(--text); padding:10px 16px; border-radius:9px; font-weight:600; cursor:pointer; font-size:0.9rem; }
    .btn-primary { background:var(--accent); border-color:var(--accent); color:#fff; }
    .btn:disabled { opacity:0.5; cursor:not-allowed; }
    .fb { margin-top:16px; padding:12px 14px; border-radius:10px; border:1px solid var(--border); background:#14171f; font-size:0.9rem; line-height:1.45; }
    .fb.ok { border-color:var(--ok); }
    .fb.bad { border-color:var(--bad); }
    .meta { margin-top:6px; font-size:0.82rem; color:var(--muted); }
  </style>
</head>
<body>
  <main class="wrap">
    <section class="card" id="app"></section>
  </main>
  <script>
    const QUIZ = ${embedded};
    const app = document.getElementById('app');
    let idx = 0, score = 0, answered = false, selected = null, selectedMulti = new Set();

    function esc(s) {
      return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }

    function render() {
      if (!QUIZ.items.length) {
        app.innerHTML = '<h1>' + esc(QUIZ.title) + '</h1><p class="desc">This quiz has no questions.</p>';
        return;
      }
      if (idx >= QUIZ.items.length) {
        const pct = Math.round((score / QUIZ.items.length) * 100);
        app.innerHTML =
          '<div class="top"><div class="brand"><span class="logo">Q</span><span>Quiver Offline Quiz</span></div><span class="pill">Completed</span></div>' +
          '<h1>' + esc(QUIZ.title) + '</h1>' +
          '<p class="qtext">Score: ' + score + ' / ' + QUIZ.items.length + ' (' + pct + '%)</p>' +
          '<div class="actions"><button class="btn btn-primary" id="retryBtn">Retry Quiz</button></div>';
        document.getElementById('retryBtn').onclick = () => { idx = 0; score = 0; answered = false; selected = null; selectedMulti = new Set(); render(); };
        return;
      }

      const item = QUIZ.items[idx];
      let bodyHtml = '';
      if (item.type === 'sentence') {
        bodyHtml = '<input id="sentIn" class="input" type="text" placeholder="Type your answer..." ' + (answered ? 'disabled' : '') + ' />';
      } else {
        bodyHtml = '<div class="choices">' + item.choices.map((c, i) => {
          const isSel = item.type === 'checkbox' ? selectedMulti.has(i) : selected === i;
          return '<button type="button" class="choice ' + (isSel ? 'selected' : '') + '" data-i="' + i + '" ' + (answered ? 'disabled' : '') + '>' + esc(c) + '</button>';
        }).join('') + '</div>';
      }

      app.innerHTML =
        '<div class="top"><div class="brand"><span class="logo">Q</span><span>' + esc(QUIZ.title) + '</span></div>' +
        '<span class="pill">Question ' + (idx + 1) + ' / ' + QUIZ.items.length + ' · Score ' + score + '</span></div>' +
        (QUIZ.description && idx === 0 ? '<p class="desc">' + esc(QUIZ.description) + '</p>' : '') +
        '<p class="qtext">' + esc(item.text) + '</p>' +
        bodyHtml +
        '<div class="actions">' +
          (!answered ? '<button type="button" class="btn btn-primary" id="submitBtn">Check Answer</button>' : '<button type="button" class="btn btn-primary" id="nextBtn">' + (idx + 1 >= QUIZ.items.length ? 'Finish' : 'Next Question') + '</button>') +
        '</div>' +
        '<div id="fbSlot"></div>';

      app.querySelectorAll('.choice').forEach((btn) => {
        btn.onclick = () => {
          if (answered) return;
          const ci = Number(btn.dataset.i);
          if (item.type === 'checkbox') {
            if (selectedMulti.has(ci)) selectedMulti.delete(ci); else selectedMulti.add(ci);
          } else {
            selected = ci;
          }
          render();
        };
      });

      const sub = document.getElementById('submitBtn');
      if (sub) {
        sub.onclick = () => {
          let ok = false;
          let correctLabel = '';
          if (item.type === 'sentence') {
            const val = (document.getElementById('sentIn').value || '').trim().toLowerCase();
            const exp = item.answer.texts || [];
            ok = exp.some((t) => String(t || '').trim().toLowerCase() === val);
            correctLabel = exp[0] || '';
          } else if (item.type === 'checkbox') {
            const a = Array.from(selectedMulti).sort((x,y) => x - y);
            const b = (item.answer.indices || []).map(Number).sort((x,y) => x - y);
            ok = b.length > 0 && a.length === b.length && a.every((v, k) => v === b[k]);
            correctLabel = b.map((i) => item.choices[i]).filter(Boolean).join(', ');
          } else {
            ok = selected !== null && Number(selected) === Number(item.answer.index);
            correctLabel = item.choices[item.answer.index] || '';
          }
          answered = true;
          if (ok) score += 1;
          render();
          app.querySelectorAll('.choice').forEach((btn) => {
            const ci = Number(btn.dataset.i);
            const isCorr = item.type === 'checkbox' ? (item.answer.indices || []).includes(ci) : ci === Number(item.answer.index);
            if (isCorr) btn.classList.add('correct');
            else if (btn.classList.contains('selected')) btn.classList.add('wrong');
          });
          document.getElementById('fbSlot').innerHTML =
            '<div class="fb ' + (ok ? 'ok' : 'bad') + '">' +
              '<strong>' + (ok ? 'Correct!' : 'Incorrect') + '</strong>' +
              (!ok && correctLabel ? ' — Correct answer: <strong>' + esc(correctLabel) + '</strong>' : '') +
              (item.snippet ? '<div class="meta">Source' + (item.page ? ' (p.' + item.page + ')' : '') + ': ' + esc(item.snippet) + '</div>' : '') +
            '</div>';
        };
      }

      const nxt = document.getElementById('nextBtn');
      if (nxt) {
        nxt.onclick = () => { idx += 1; answered = false; selected = null; selectedMulti = new Set(); render(); };
      }
    }

    render();
  </script>
</body>
</html>`;
}

export function downloadStandaloneQuizHtml(payload) {
  const html = buildStandaloneQuizHtml(payload);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  triggerBlobDownload(blob, `${safeSlug(payload?.title)}-quiz.html`);
}
