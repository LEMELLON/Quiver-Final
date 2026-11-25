import { getSupabase, requireAuth, logFeatureEvent } from '../supabase.js';
import { esc, getParam, toast, formatRelative, renderNav } from '../ui.js';

const KAHOOT_SHAPES = ['▲', '◆', '●', '■'];
const KAHOOT_TIME_S = 20;

const state = {
  user: null,
  supabase: null,
  quizId: null,
  quiz: null,
  sections: [],
  questions: [],
  mode: null, // 'normal' | 'kahoot_solo' | 'flashcard' | 'tiered'
  sessionId: null,
  examLevel: null,
  queue: [],
  index: 0,
  results: [],
  startedAtMs: 0,
  questionStartedAtMs: 0,
  // Kahoot solo state
  kahootScore: 0,
  streak: 0,
  maxStreak: 0,
  timerInterval: null,
  secondsLeft: KAHOOT_TIME_S,
  // Question interaction state
  answered: false,
  selectedIndex: null,
  selectedIndices: new Set(),
  revealed: null,
  isFlipped: false,
  // Tiered mastery tracking
  tieredAllDone: false,
  tierTransitionFrom: null,
};

const app = () => document.getElementById('takerApp');

function stopTimer() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
}

function getTierCounts(questions) {
  const counts = { 1: 0, 2: 0, 3: 0 };
  for (const q of questions) {
    const t = Number(q.tier) || 1;
    counts[t] = (counts[t] || 0) + 1;
  }
  return counts;
}

function getSectionTitle(sectionId) {
  if (!sectionId) return '';
  const sec = state.sections.find((s) => s.id === sectionId);
  return sec ? sec.title : '';
}

async function init() {
  state.user = await requireAuth();
  if (!state.user) return;
  renderNav('taker', state.user);

  state.supabase = await getSupabase();
  state.quizId = getParam('quizId');

  if (!state.quizId) {
    await renderQuizPicker();
    return;
  }

  await loadQuizAndShowHub(state.quizId);
}

async function renderQuizPicker() {
  app().innerHTML = `<div class="card"><p class="text-mute font-mono">Loading available quizzes…</p></div>`;

  const { data: quizzes, error } = await state.supabase
    .from('quizzes')
    .select('id, title, description, subject_id, created_at')
    .order('created_at', { ascending: false });

  if (error) {
    app().innerHTML = `
      <div class="card">
        <h2 class="taker-title">Could not load quizzes</h2>
        <p class="text-danger">${esc(error.message)}</p>
      </div>`;
    return;
  }

  if (!quizzes || quizzes.length === 0) {
    app().innerHTML = `
      <div class="card">
        <h2 class="taker-title">No Quizzes Yet</h2>
        <p class="taker-subtitle">Create or import a quiz in the Quiz Maker or Repository first.</p>
        <div style="margin-top: 16px;">
          <a class="btn btn-primary" href="/maker.html">Go to Quiz Maker</a>
        </div>
      </div>`;
    return;
  }

  app().innerHTML = `
    <div class="taker-header">
      <div>
        <h1 class="taker-title">Quiz Taker</h1>
        <p class="taker-subtitle">Pick a quiz to launch Normal Exam, Kahoot Solo, Flashcards (FSRS), or Tiered Mastery.</p>
      </div>
      <a class="btn btn-ghost" href="/live.html">Join / Host Live Kahoot</a>
    </div>
    <div class="quiz-picker-grid">
      ${quizzes
        .map(
          (q) => `
          <article class="card card-hover quiz-pick-card">
            <div>
              <div style="display:flex; justify-content:space-between; gap:8px; align-items:center; margin-bottom:8px;">
                <span class="badge badge-amber">Quiz</span>
                <span class="text-mute font-mono" style="font-size:0.72rem;">${esc(formatRelative(q.created_at))}</span>
              </div>
              <h2 class="quiz-pick-title">${esc(q.title || 'Untitled Quiz')}</h2>
              <p class="quiz-pick-desc">${esc(q.description || 'No description provided.')}</p>
            </div>
            <div class="quiz-pick-actions">
              <a class="btn btn-primary btn-sm" href="/taker.html?quizId=${encodeURIComponent(q.id)}">Choose Mode</a>
              <a class="btn btn-violet btn-sm" href="/live.html?hostQuizId=${encodeURIComponent(q.id)}">Host Live</a>
            </div>
          </article>`
        )
        .join('')}
    </div>`;
}

async function loadQuizAndShowHub(quizId) {
  app().innerHTML = `<div class="card"><p class="text-mute font-mono">Loading quiz…</p></div>`;

  const { data, error } = await state.supabase.rpc('get_taker_quiz', { p_quiz_id: quizId });
  if (error || !data) {
    app().innerHTML = `
      <div class="card">
        <h2 class="taker-title">Unable to Load Quiz</h2>
        <p class="text-danger">${esc(error?.message || 'Quiz not found or access denied.')}</p>
        <div style="margin-top: 16px;">
          <a class="btn" href="/taker.html">Back to Quiz Picker</a>
        </div>
      </div>`;
    return;
  }

  state.quiz = data.quiz;
  state.sections = Array.isArray(data.sections) ? data.sections : [];
  state.questions = Array.isArray(data.questions) ? data.questions : [];

  renderModeHub();
}

function renderModeHub() {
  stopTimer();
  const tiers = getTierCounts(state.questions);
  const kahootEligible = state.questions.filter(
    (q) =>
      ['mcq', 'true_false', 'situational'].includes(q.variant?.variant_type) &&
      Array.isArray(q.variant?.choices) &&
      q.variant.choices.length >= 2 &&
      q.variant.choices.length <= 4
  );

  app().innerHTML = `
    <div class="taker-header">
      <div>
        <div style="display:flex; gap:8px; align-items:center; margin-bottom:8px; flex-wrap:wrap;">
          <span class="badge badge-amber">${state.questions.length} Questions</span>
          <span class="badge">T1: ${tiers[1]}</span>
          <span class="badge">T2: ${tiers[2]}</span>
          <span class="badge">T3: ${tiers[3]}</span>
        </div>
        <h1 class="taker-title">${esc(state.quiz.title || 'Untitled Quiz')}</h1>
        <p class="taker-subtitle">${esc(state.quiz.description || 'Select a study or exam mode below.')}</p>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <a class="btn btn-ghost btn-sm" href="/taker.html">All Quizzes</a>
        <a class="btn btn-violet btn-sm" href="/live.html?hostQuizId=${encodeURIComponent(state.quizId)}">Host Live Kahoot</a>
      </div>
    </div>

    ${
      state.questions.length === 0
        ? `<div class="card"><p class="text-mute">This quiz has no questions yet. Add questions in the Quiz Maker first.</p></div>`
        : `<div class="mode-hub-grid">
            <button type="button" class="card card-hover mode-card mode-normal" data-mode="normal">
              <div>
                <div class="mode-card-icon">01</div>
                <h2 class="mode-card-title" style="margin-top:12px;">Normal Exam</h2>
                <p class="mode-card-desc">All ${state.questions.length} questions in order. Supports MCQ, True/False, Checkbox, Situational, and Sentence answers.</p>
              </div>
              <span class="btn btn-primary btn-sm">Start Normal Exam</span>
            </button>

            <button type="button" class="card card-hover mode-card mode-kahoot" data-mode="kahoot_solo" ${kahootEligible.length === 0 ? 'disabled' : ''}>
              <div>
                <div class="mode-card-icon">⚡</div>
                <h2 class="mode-card-title" style="margin-top:12px;">Kahoot Solo</h2>
                <p class="mode-card-desc">Fast-paced 2x2 color tiles with a 20s countdown timer, streak multiplier, and speed points (${kahootEligible.length} eligible).</p>
              </div>
              <span class="btn btn-sm" style="border-color:var(--k-red); color:#ff8e99;">${kahootEligible.length === 0 ? 'No 2–4 Choice Questions' : 'Start Kahoot Solo'}</span>
            </button>

            <button type="button" class="card card-hover mode-card mode-flashcard" data-mode="flashcard">
              <div>
                <div class="mode-card-icon">↻</div>
                <h2 class="mode-card-title" style="margin-top:12px;">Flashcards (FSRS)</h2>
                <p class="mode-card-desc">3D flip cards with server-verified answer reveal and Missed / Got It self-grading synced to FSRS spaced repetition.</p>
              </div>
              <span class="btn btn-violet btn-sm">Start Flashcards</span>
            </button>

            <button type="button" class="card card-hover mode-card mode-tiered" data-mode="tiered">
              <div>
                <div class="mode-card-icon">T1→3</div>
                <h2 class="mode-card-title" style="margin-top:12px;">Tiered Mastery</h2>
                <p class="mode-card-desc">Progressive mastery: Tier 1 familiarization → Tier 2 application → Tier 3 synthesis. Tier 2 & 3 update FSRS mastery.</p>
              </div>
              <span class="btn btn-sm" style="border-color:var(--cyan); color:var(--cyan);">Start Tiered Mastery</span>
            </button>
          </div>`
    }`;

  app()
    .querySelectorAll('.mode-card[data-mode]')
    .forEach((btn) => {
      btn.addEventListener('click', () => startMode(btn.dataset.mode));
    });
}

async function startMode(mode) {
  stopTimer();
  state.mode = mode;
  state.results = [];
  state.index = 0;
  state.kahootScore = 0;
  state.streak = 0;
  state.maxStreak = 0;
  state.answered = false;
  state.selectedIndex = null;
  state.selectedIndices = new Set();
  state.revealed = null;
  state.isFlipped = false;
  state.tierTransitionFrom = null;

  if (mode === 'kahoot_solo') {
    state.queue = state.questions.filter(
      (q) =>
        ['mcq', 'true_false', 'situational'].includes(q.variant?.variant_type) &&
        Array.isArray(q.variant?.choices) &&
        q.variant.choices.length >= 2 &&
        q.variant.choices.length <= 4
    );
    state.examLevel = null;
  } else if (mode === 'tiered') {
    const sorted = [...state.questions].sort((a, b) => (Number(a.tier) || 1) - (Number(b.tier) || 1));
    state.queue = sorted;
    state.examLevel = Number(sorted[0]?.tier) || 1;
  } else {
    state.queue = [...state.questions];
    state.examLevel = null;
  }

  if (state.queue.length === 0) {
    toast('No eligible questions for this mode.', 'error');
    return;
  }

  const { data: sessionRow, error } = await state.supabase
    .from('quiz_sessions')
    .insert({
      user_id: state.user.id,
      quiz_id: state.quizId,
      mode,
      exam_level: state.examLevel,
    })
    .select('id')
    .single();

  if (error || !sessionRow) {
    toast(error?.message || 'Failed to start quiz session.', 'error');
    return;
  }

  state.sessionId = sessionRow.id;
  state.startedAtMs = Date.now();

  logFeatureEvent('quiz_session_started', state.quiz.subject_id, {
    quiz_id: state.quizId,
    session_id: state.sessionId,
    mode,
    question_count: state.queue.length,
  });

  renderCurrentQuestion();
}

function renderCurrentQuestion() {
  stopTimer();
  if (state.index >= state.queue.length) {
    finishQuizSession();
    return;
  }

  const q = state.queue[state.index];
  state.answered = false;
  state.selectedIndex = null;
  state.selectedIndices = new Set();
  state.revealed = null;
  state.isFlipped = false;
  state.questionStartedAtMs = Date.now();

  if (state.mode === 'flashcard') {
    renderFlashcardQuestion(q);
  } else if (state.mode === 'kahoot_solo') {
    renderKahootSoloQuestion(q);
  } else {
    renderStandardQuestion(q);
  }
}

function renderHud(extraBadgesHtml = '') {
  const pct = Math.round((state.index / state.queue.length) * 100);
  const modeLabels = {
    normal: 'Normal Exam',
    kahoot_solo: 'Kahoot Solo',
    flashcard: 'Flashcards (FSRS)',
    tiered: `Tiered Mastery · Tier ${state.examLevel || 1}`,
  };
  const correctCount = state.results.filter((r) => r.is_correct).length;

  return `
    <div class="runner-hud">
      <div class="hud-stats">
        <span class="badge badge-amber">${esc(modeLabels[state.mode] || state.mode)}</span>
        <span class="badge">Q ${state.index + 1} / ${state.queue.length}</span>
        <span class="badge badge-success">Correct: ${correctCount}</span>
        ${extraBadgesHtml}
      </div>
      <button type="button" id="quitSessionBtn" class="btn btn-ghost btn-sm">Exit to Modes</button>
    </div>
    <div class="progress-track">
      <div class="progress-fill" style="width: ${pct}%;"></div>
    </div>`;
}

function bindQuitButton() {
  const btn = document.getElementById('quitSessionBtn');
  if (btn) {
    btn.addEventListener('click', () => {
      stopTimer();
      renderModeHub();
    });
  }
}

function renderStandardQuestion(q) {
  const v = q.variant || {};
  const vType = v.variant_type || 'mcq';
  const choices = Array.isArray(v.choices) ? v.choices : [];
  const secTitle = getSectionTitle(q.section_id);
  const tierBadge = `<span class="badge badge-violet">Tier ${Number(q.tier) || 1}</span>`;

  let inputHtml = '';
  if (vType === 'sentence') {
    inputHtml = `
      <div>
        <label class="field-label" for="sentenceAnswerInput">Your Answer</label>
        <input id="sentenceAnswerInput" class="input-base" type="text" placeholder="Type your answer…" autocomplete="off" />
      </div>`;
  } else if (vType === 'checkbox') {
    inputHtml = `
      <p class="text-mute" style="font-size:0.84rem; margin:0 0 10px;">Select all that apply:</p>
      <div class="choice-list">
        ${choices
          .map(
            (c, idx) => `
            <button type="button" class="choice-btn" data-choice-idx="${idx}">
              <span class="choice-key">☐</span>
              <span>${esc(c)}</span>
            </button>`
          )
          .join('')}
      </div>`;
  } else {
    const keys = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
    inputHtml = `
      <div class="choice-list">
        ${choices
          .map(
            (c, idx) => `
            <button type="button" class="choice-btn" data-choice-idx="${idx}">
              <span class="choice-key">${keys[idx] || idx + 1}</span>
              <span>${esc(c)}</span>
            </button>`
          )
          .join('')}
      </div>`;
  }

  app().innerHTML = `
    ${renderHud(tierBadge)}
    <section class="card question-card">
      <div class="question-meta">
        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
          <span class="badge">${esc(vType.replace('_', ' '))}</span>
          ${secTitle ? `<span class="badge">${esc(secTitle)}</span>` : ''}
          ${q.source_page ? `<span class="text-mute font-mono" style="font-size:0.75rem;">Page ${q.source_page}</span>` : ''}
        </div>
      </div>
      <h2 class="question-stem">${esc(v.question_text || '')}</h2>
      ${inputHtml}
      <div id="feedbackSlot"></div>
      <div class="runner-actions">
        <button type="button" id="skipQuestionBtn" class="btn btn-ghost">Skip</button>
        <div style="display:flex; gap:10px;">
          <button type="button" id="submitAnswerBtn" class="btn btn-primary" ${vType === 'sentence' ? '' : 'disabled'}>Submit Answer</button>
          <button type="button" id="nextQuestionBtn" class="btn btn-primary hidden">Next Question →</button>
        </div>
      </div>
    </section>`;

  bindQuitButton();

  const submitBtn = document.getElementById('submitAnswerBtn');
  const skipBtn = document.getElementById('skipQuestionBtn');
  const nextBtn = document.getElementById('nextQuestionBtn');

  if (vType === 'checkbox') {
    app()
      .querySelectorAll('.choice-btn[data-choice-idx]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          if (state.answered) return;
          const idx = Number(btn.dataset.choiceIdx);
          if (state.selectedIndices.has(idx)) {
            state.selectedIndices.delete(idx);
            btn.classList.remove('selected');
            btn.querySelector('.choice-key').textContent = '☐';
          } else {
            state.selectedIndices.add(idx);
            btn.classList.add('selected');
            btn.querySelector('.choice-key').textContent = '☑';
          }
          submitBtn.disabled = state.selectedIndices.size === 0;
        });
      });
  } else if (vType !== 'sentence') {
    app()
      .querySelectorAll('.choice-btn[data-choice-idx]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          if (state.answered) return;
          state.selectedIndex = Number(btn.dataset.choiceIdx);
          app()
            .querySelectorAll('.choice-btn')
            .forEach((b) => b.classList.remove('selected'));
          btn.classList.add('selected');
          submitBtn.disabled = false;
        });
      });
  } else {
    const input = document.getElementById('sentenceAnswerInput');
    input.focus();
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !state.answered) {
        submitStandardAttempt(q, false);
      }
    });
  }

  submitBtn.addEventListener('click', () => submitStandardAttempt(q, false));
  skipBtn.addEventListener('click', () => submitStandardAttempt(q, true));
  nextBtn.addEventListener('click', () => advanceStandardQuestion());
}

async function submitStandardAttempt(q, isSkipped) {
  if (state.answered) return;
  const v = q.variant || {};
  const vType = v.variant_type || 'mcq';
  const timeMs = Math.max(0, Date.now() - state.questionStartedAtMs);

  let textAnswer = null;
  if (vType === 'sentence' && !isSkipped) {
    textAnswer = document.getElementById('sentenceAnswerInput')?.value?.trim() || '';
    if (!textAnswer) {
      toast('Enter an answer or click Skip.', 'info');
      return;
    }
  }

  const submitBtn = document.getElementById('submitAnswerBtn');
  const skipBtn = document.getElementById('skipQuestionBtn');
  submitBtn.disabled = true;
  skipBtn.disabled = true;

  const payload = {
    p_session_id: state.sessionId,
    p_question_id: q.id,
    p_variant_id: v.id,
    p_mode: state.mode,
    p_exam_level: state.examLevel,
    p_selected_index: !isSkipped && ['mcq', 'true_false', 'situational'].includes(vType) ? state.selectedIndex : null,
    p_selected_indices: !isSkipped && vType === 'checkbox' ? Array.from(state.selectedIndices) : null,
    p_text_answer: !isSkipped && vType === 'sentence' ? textAnswer : null,
    p_is_skipped: isSkipped,
    p_time_ms: timeMs,
    p_self_correct: null,
  };

  const { data, error } = await state.supabase.rpc('grade_attempt', payload);
  if (error) {
    toast(error.message || 'Failed to grade attempt.', 'error');
    submitBtn.disabled = false;
    skipBtn.disabled = false;
    return;
  }

  state.answered = true;
  state.results.push({
    question: q,
    is_correct: Boolean(data.is_correct),
    is_skipped: isSkipped,
    answer_snippet: data.answer_snippet,
    source_page: data.source_page,
    next_review_at: data.next_review_at,
    suggest_retire: data.suggest_retire,
  });

  app()
    .querySelectorAll('.choice-btn')
    .forEach((btn) => {
      btn.disabled = true;
      if (btn.classList.contains('selected')) {
        btn.classList.add(data.is_correct ? 'correct' : 'wrong');
      }
    });

  const sentenceInput = document.getElementById('sentenceAnswerInput');
  if (sentenceInput) sentenceInput.disabled = true;

  const feedbackSlot = document.getElementById('feedbackSlot');
  feedbackSlot.innerHTML = `
    <div class="feedback-banner ${isSkipped ? '' : data.is_correct ? 'is-correct' : 'is-wrong'}">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
        <strong class="${isSkipped ? 'text-mute' : data.is_correct ? 'text-success' : 'text-danger'}">
          ${isSkipped ? 'Skipped' : data.is_correct ? 'Correct!' : 'Incorrect'}
        </strong>
        ${data.suggest_retire ? '<span class="badge badge-success">Mastered · Ready to Retire</span>' : ''}
      </div>
      ${data.answer_snippet ? `<p style="margin:8px 0 0; font-size:0.9rem;">${esc(data.answer_snippet)}</p>` : ''}
      ${data.source_page ? `<p class="text-mute font-mono" style="margin:6px 0 0; font-size:0.75rem;">Source Page ${data.source_page}</p>` : ''}
    </div>`;

  submitBtn.classList.add('hidden');
  skipBtn.classList.add('hidden');
  const nextBtn = document.getElementById('nextQuestionBtn');
  nextBtn.classList.remove('hidden');
  nextBtn.textContent = state.index + 1 >= state.queue.length ? 'View Results →' : 'Next Question →';
}

async function advanceStandardQuestion() {
  state.index += 1;
  if (state.mode === 'tiered' && state.index < state.queue.length) {
    const nextTier = Number(state.queue[state.index].tier) || 1;
    if (nextTier !== state.examLevel) {
      const prevTier = state.examLevel;
      state.examLevel = nextTier;
      await state.supabase
        .from('quiz_sessions')
        .update({ exam_level: nextTier })
        .eq('id', state.sessionId);
      toast(`Tier ${prevTier} complete! Advancing to Tier ${nextTier}.`, 'success');
    }
  }
  renderCurrentQuestion();
}

function renderKahootSoloQuestion(q) {
  const v = q.variant || {};
  const choices = Array.isArray(v.choices) ? v.choices.slice(0, 4) : [];
  state.secondsLeft = KAHOOT_TIME_S;

  app().innerHTML = `
    ${renderHud(`
      <span class="badge badge-amber">Score: ${state.kahootScore}</span>
      <span class="badge badge-violet">Streak: ${state.streak}🔥</span>
      <span id="kahootTimerBadge" class="badge">⏱ ${KAHOOT_TIME_S}s</span>
    `)}
    <div class="timer-track">
      <div id="kahootTimerBar" class="timer-fill" style="width: 100%;"></div>
    </div>
    <section class="card question-card">
      <h2 class="question-stem">${esc(v.question_text || '')}</h2>
      <div class="kahoot-grid">
        ${choices
          .map(
            (c, idx) => `
            <button type="button" class="k-tile k-tile-${idx}" data-k-idx="${idx}">
              <span class="k-shape">${KAHOOT_SHAPES[idx] || '●'}</span>
              <span>${esc(c)}</span>
            </button>`
          )
          .join('')}
      </div>
      <div id="feedbackSlot"></div>
      <div class="runner-actions">
        <span class="text-mute font-mono" style="font-size:0.78rem;">20s per question · Speed + streak bonus</span>
        <button type="button" id="nextKahootBtn" class="btn btn-primary hidden">Next Question →</button>
      </div>
    </section>`;

  bindQuitButton();

  app()
    .querySelectorAll('.k-tile[data-k-idx]')
    .forEach((btn) => {
      btn.addEventListener('click', () => submitKahootSoloAnswer(q, Number(btn.dataset.kIdx), false));
    });

  document.getElementById('nextKahootBtn').addEventListener('click', () => {
    state.index += 1;
    renderCurrentQuestion();
  });

  state.timerInterval = setInterval(() => {
    const elapsedS = (Date.now() - state.questionStartedAtMs) / 1000;
    const rem = Math.max(0, KAHOOT_TIME_S - elapsedS);
    state.secondsLeft = rem;
    const badge = document.getElementById('kahootTimerBadge');
    const bar = document.getElementById('kahootTimerBar');
    if (badge) badge.textContent = `⏱ ${Math.ceil(rem)}s`;
    if (bar) bar.style.width = `${Math.max(0, (rem / KAHOOT_TIME_S) * 100)}%`;

    if (rem <= 0 && !state.answered) {
      stopTimer();
      submitKahootSoloAnswer(q, null, true);
    }
  }, 150);
}

async function submitKahootSoloAnswer(q, selectedIdx, timedOut) {
  if (state.answered) return;
  stopTimer();
  state.answered = true;

  const timeMs = Math.min(KAHOOT_TIME_S * 1000, Math.max(0, Date.now() - state.questionStartedAtMs));
  app()
    .querySelectorAll('.k-tile')
    .forEach((btn) => {
      btn.disabled = true;
      const idx = Number(btn.dataset.kIdx);
      if (idx === selectedIdx) {
        btn.classList.add('chosen');
      } else {
        btn.classList.add('dimmed');
      }
    });

  const { data, error } = await state.supabase.rpc('grade_attempt', {
    p_session_id: state.sessionId,
    p_question_id: q.id,
    p_variant_id: q.variant.id,
    p_mode: 'kahoot_solo',
    p_exam_level: null,
    p_selected_index: timedOut ? null : selectedIdx,
    p_selected_indices: null,
    p_text_answer: null,
    p_is_skipped: timedOut,
    p_time_ms: timeMs,
    p_self_correct: null,
  });

  if (error) {
    toast(error.message || 'Failed to grade answer.', 'error');
    return;
  }

  const isCorrect = Boolean(data.is_correct);
  let gained = 0;
  if (isCorrect) {
    state.streak += 1;
    state.maxStreak = Math.max(state.maxStreak, state.streak);
    const speedRatio = Math.max(0, 1 - timeMs / (KAHOOT_TIME_S * 1000));
    gained = Math.round(500 + 500 * speedRatio) + 100 * Math.min(state.streak - 1, 5);
    state.kahootScore += gained;
  } else {
    state.streak = 0;
  }

  state.results.push({
    question: q,
    is_correct: isCorrect,
    is_skipped: timedOut,
    points: gained,
    answer_snippet: data.answer_snippet,
    source_page: data.source_page,
    next_review_at: data.next_review_at,
    suggest_retire: data.suggest_retire,
  });

  const feedbackSlot = document.getElementById('feedbackSlot');
  feedbackSlot.innerHTML = `
    <div class="feedback-banner ${timedOut ? '' : isCorrect ? 'is-correct' : 'is-wrong'}">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
        <strong class="${timedOut ? 'text-mute' : isCorrect ? 'text-success' : 'text-danger'}">
          ${timedOut ? "Time's up!" : isCorrect ? `Correct! +${gained} pts` : 'Wrong answer · Streak reset'}
        </strong>
        <span class="font-mono text-amber">Total: ${state.kahootScore} pts · Streak: ${state.streak}🔥</span>
      </div>
      ${data.answer_snippet ? `<p style="margin:8px 0 0; font-size:0.9rem;">${esc(data.answer_snippet)}</p>` : ''}
    </div>`;

  const nextBtn = document.getElementById('nextKahootBtn');
  nextBtn.classList.remove('hidden');
  nextBtn.textContent = state.index + 1 >= state.queue.length ? 'View Results →' : 'Next Question →';
}

function renderFlashcardQuestion(q) {
  const v = q.variant || {};
  const secTitle = getSectionTitle(q.section_id);

  app().innerHTML = `
    ${renderHud(`<span class="badge badge-violet">FSRS Spaced Repetition</span>`)}
    <div class="flashcard-scene">
      <div id="flashcardInner" class="flashcard-inner">
        <div class="flashcard-face">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <span class="badge badge-amber">Front · Prompt</span>
            <span class="badge">Tier ${Number(q.tier) || 1}${secTitle ? ` · ${esc(secTitle)}` : ''}</span>
          </div>
          <div class="flashcard-body">${esc(v.question_text || '')}</div>
          <div style="text-align:center;">
            <button type="button" id="flipCardBtn" class="btn btn-primary">Flip & Reveal Answer</button>
          </div>
        </div>

        <div class="flashcard-face flashcard-back">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <span class="badge badge-violet">Back · Answer</span>
            <span id="cardSourcePage" class="text-mute font-mono" style="font-size:0.75rem;"></span>
          </div>
          <div class="flashcard-body">
            <div id="revealedAnswerText" class="text-success">Revealing…</div>
            <p id="revealedSnippet" class="text-mute" style="font-size:0.9rem; font-weight:400; margin-top:12px;"></p>
          </div>
          <div class="flashcard-grade-row">
            <button type="button" id="gradeMissedBtn" class="btn btn-danger" disabled>✕ Missed</button>
            <button type="button" id="gradeGotItBtn" class="btn btn-primary" disabled>✓ Got It</button>
          </div>
        </div>
      </div>
    </div>`;

  bindQuitButton();

  document.getElementById('flipCardBtn').addEventListener('click', () => revealFlashcard(q));
  document.getElementById('gradeMissedBtn').addEventListener('click', () => submitFlashcardGrade(q, false));
  document.getElementById('gradeGotItBtn').addEventListener('click', () => submitFlashcardGrade(q, true));
}

async function revealFlashcard(q) {
  if (state.isFlipped) return;
  const flipBtn = document.getElementById('flipCardBtn');
  flipBtn.disabled = true;
  flipBtn.textContent = 'Revealing…';

  const { data, error } = await state.supabase.rpc('reveal_answer', {
    p_session_id: state.sessionId,
    p_question_id: q.id,
  });

  if (error || !data) {
    toast(error?.message || 'Failed to reveal answer.', 'error');
    flipBtn.disabled = false;
    flipBtn.textContent = 'Flip & Reveal Answer';
    return;
  }

  state.isFlipped = true;
  state.revealed = data;
  document.getElementById('flashcardInner').classList.add('is-flipped');
  document.getElementById('revealedAnswerText').textContent = data.answer_text || '(No answer text)';
  document.getElementById('revealedSnippet').textContent = data.answer_snippet || '';
  document.getElementById('cardSourcePage').textContent = data.source_page ? `Page ${data.source_page}` : '';
  document.getElementById('gradeMissedBtn').disabled = false;
  document.getElementById('gradeGotItBtn').disabled = false;
}

async function submitFlashcardGrade(q, gotIt) {
  if (state.answered) return;
  state.answered = true;
  document.getElementById('gradeMissedBtn').disabled = true;
  document.getElementById('gradeGotItBtn').disabled = true;

  const timeMs = Math.max(0, Date.now() - state.questionStartedAtMs);
  const { data, error } = await state.supabase.rpc('grade_attempt', {
    p_session_id: state.sessionId,
    p_question_id: q.id,
    p_variant_id: q.variant.id,
    p_mode: 'flashcard',
    p_exam_level: null,
    p_selected_index: null,
    p_selected_indices: null,
    p_text_answer: null,
    p_is_skipped: false,
    p_time_ms: timeMs,
    p_self_correct: gotIt,
  });

  if (error) {
    toast(error.message || 'Failed to record self-grade.', 'error');
    state.answered = false;
    document.getElementById('gradeMissedBtn').disabled = false;
    document.getElementById('gradeGotItBtn').disabled = false;
    return;
  }

  state.results.push({
    question: q,
    is_correct: Boolean(data.is_correct),
    is_skipped: false,
    answer_snippet: data.answer_snippet || state.revealed?.answer_snippet,
    source_page: data.source_page || state.revealed?.source_page,
    next_review_at: data.next_review_at,
    suggest_retire: data.suggest_retire,
  });

  state.index += 1;
  renderCurrentQuestion();
}

async function finishQuizSession() {
  stopTimer();
  const elapsedSeconds = Math.max(0, Math.round((Date.now() - state.startedAtMs) / 1000));

  let summary = null;
  const { data, error } = await state.supabase.rpc('finish_session', { p_session_id: state.sessionId });
  if (error) {
    toast(error.message || 'Could not finalize session.', 'error');
  } else {
    summary = data;
  }

  const total = state.results.length;
  const correct = summary?.score ?? state.results.filter((r) => r.is_correct).length;
  const accuracyPct =
    summary?.accuracy != null
      ? Math.round(Number(summary.accuracy) * 100)
      : total > 0
      ? Math.round((correct / total) * 100)
      : 0;

  logFeatureEvent('quiz_session_completed', state.quiz.subject_id, {
    quiz_id: state.quizId,
    session_id: state.sessionId,
    mode: state.mode,
    score: correct,
    accuracy: accuracyPct / 100,
    elapsed_seconds: elapsedSeconds,
  });

  app().innerHTML = `
    <div class="taker-header">
      <div>
        <span class="badge badge-success" style="margin-bottom:8px;">Session Complete</span>
        <h1 class="taker-title">${esc(state.quiz.title || 'Quiz Results')}</h1>
        <p class="taker-subtitle">Mode: ${esc(state.mode)} · ${total} questions attempted</p>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button type="button" id="retryModeBtn" class="btn btn-primary">Retry Mode</button>
        <button type="button" id="chooseModeBtn" class="btn">Other Modes</button>
        <a class="btn btn-ghost" href="/taker.html">All Quizzes</a>
      </div>
    </div>

    <div class="results-hero">
      <div class="stat-box">
        <div class="stat-value">${correct} / ${total}</div>
        <div class="stat-label">Correct</div>
      </div>
      <div class="stat-box">
        <div class="stat-value">${accuracyPct}%</div>
        <div class="stat-label">Accuracy</div>
      </div>
      <div class="stat-box">
        <div class="stat-value">${elapsedSeconds}s</div>
        <div class="stat-label">Elapsed</div>
      </div>
      ${
        state.mode === 'kahoot_solo'
          ? `<div class="stat-box">
               <div class="stat-value">${state.kahootScore}</div>
               <div class="stat-label">Kahoot Points (Max ${state.maxStreak}🔥)</div>
             </div>`
          : ''
      }
    </div>

    <section class="card">
      <h2 style="margin:0 0 14px; font-size:1.1rem;">Question Breakdown</h2>
      <div class="review-list">
        ${state.results
          .map(
            (r, idx) => `
            <div class="review-item">
              <div style="display:flex; justify-content:space-between; gap:8px; align-items:center; flex-wrap:wrap;">
                <span class="font-mono" style="font-size:0.78rem;">Q${idx + 1} · Tier ${Number(r.question.tier) || 1}</span>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  ${r.suggest_retire ? '<span class="badge badge-success">Suggest Retire</span>' : ''}
                  <span class="badge ${r.is_skipped ? '' : r.is_correct ? 'badge-success' : 'badge-danger'}">
                    ${r.is_skipped ? 'Skipped' : r.is_correct ? 'Correct' : 'Missed'}
                  </span>
                </div>
              </div>
              <p style="margin:8px 0 4px; font-weight:600;">${esc(r.question.variant?.question_text || '')}</p>
              ${r.answer_snippet ? `<p class="text-mute" style="margin:4px 0 0; font-size:0.86rem;">${esc(r.answer_snippet)}</p>` : ''}
            </div>`
          )
          .join('')}
      </div>
    </section>`;

  document.getElementById('retryModeBtn').addEventListener('click', () => startMode(state.mode));
  document.getElementById('chooseModeBtn').addEventListener('click', () => renderModeHub());
}

init();
