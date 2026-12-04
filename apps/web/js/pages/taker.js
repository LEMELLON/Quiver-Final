import { getSupabase, requireAuth, logFeatureEvent } from '../supabase.js';
import { esc, getParam, toast, formatRelative, renderNav } from '../ui.js';
import {
  formatMmSs,
  formatDuration,
  sortStats,
  kahootPoints,
  originalIndex,
  formatVariantType,
  formatModeLabel,
  friendlyDbError,
} from '../taker-utils.js';

const UNSECTIONED_ID = '__unsectioned__';

const KAHOOT_SHAPES = ['▲', '◆', '●', '■'];
const EXAM_LEVELS = [
  { n: 1, name: 'L1 Practice', desc: 'Answer shown first. Does not affect mastery.' },
  { n: 2, name: 'L2 Shuffled choices', desc: 'Answer choices are shuffled.' },
  { n: 3, name: 'L3 Shuffled questions', desc: 'Questions and choices are both shuffled.' },
  { n: 4, name: 'L4 Rephrased', desc: 'Shuffled, with rephrased question wording.' },
];
const SUGGEST_WHY = 'Based on your past accuracy on these lessons.';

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
  selectedSections: new Set(),
  kahootSeconds: 20,
  config: null, // { mode, level } of the last started session, for Retry
  queue: [],
  index: 0,
  results: [],
  startedAtMs: 0,
  questionStartedAtMs: 0,
  // Kahoot solo state
  kahootScore: 0,
  timerInterval: null,
  // Question interaction state
  answered: false,
  selectedIndex: null,
  selectedIndices: new Set(),
  revealed: null,
  isFlipped: false,
  isRevealing: false,
  startingMode: false,
  renderSeq: 0,
  // Tiered mastery tracking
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

function sectionCount(sectionId) {
  if (sectionId === UNSECTIONED_ID) return state.questions.filter((q) => !q.section_id).length;
  return state.questions.filter((q) => q.section_id === sectionId).length;
}

function playableLessonIds() {
  const ids = state.sections.filter((s) => sectionCount(s.id) > 0).map((s) => s.id);
  if (sectionCount(UNSECTIONED_ID) > 0) ids.push(UNSECTIONED_ID);
  return ids;
}

// null = whole quiz (no sections, every playable lesson selected, or unsectioned included so server doesn't get a non-UUID).
function sectionArg() {
  const playable = playableLessonIds();
  if (!playable.length || state.selectedSections.size === playable.length) return null;
  if (state.selectedSections.has(UNSECTIONED_ID)) return null;
  return [...state.selectedSections];
}

function selectedQuestions() {
  const playable = playableLessonIds();
  if (!playable.length) return state.questions;
  if (state.selectedSections.size === 0) return [];
  return state.questions.filter((q) =>
    q.section_id ? state.selectedSections.has(q.section_id) : state.selectedSections.has(UNSECTIONED_ID)
  );
}

function isKahootEligible(q) {
  const n = q.variant?.choices?.length ?? 0;
  return ['mcq', 'true_false', 'situational'].includes(q.variant?.variant_type) && n >= 2 && n <= 4;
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
  const seq = ++state.renderSeq;
  app().innerHTML = `<div class="card"><p class="text-mute font-mono">Loading available quizzes…</p></div>`;

  const { data: quizzes, error } = await state.supabase
    .from('quizzes')
    .select('id, title, description, subject_id, created_at')
    .order('created_at', { ascending: false });
  if (state.renderSeq !== seq) return;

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
        <p class="taker-subtitle">Create a quiz inside a subject first.</p>
        <div style="margin-top: 16px;">
          <a class="btn btn-primary" href="/repo.html">Create a quiz inside a subject</a>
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
        <p class="text-danger">${esc(friendlyDbError(error, 'Quiz not found or access denied.'))}</p>
        <div style="margin-top: 16px;">
          <a class="btn" href="/taker.html">Back to Quiz Picker</a>
        </div>
      </div>`;
    return;
  }

  state.quiz = data.quiz;
  state.sections = Array.isArray(data.sections) ? data.sections : [];
  state.questions = Array.isArray(data.questions) ? data.questions : [];
  state.selectedSections = new Set(playableLessonIds());

  renderModeHub();
}

function renderModeHub() {
  state.renderSeq += 1;
  stopTimer();
  const tiers = getTierCounts(state.questions);

  const unsecN = sectionCount(UNSECTIONED_ID);
  const lessonsHtml =
    state.sections.length || unsecN > 0
      ? `<h2 class="section-title">Lessons</h2>
       <div class="lesson-toolbar">
         <button type="button" id="selectAllBtn" class="btn btn-ghost btn-sm">Select All</button>
         <button type="button" id="clearAllBtn" class="btn btn-ghost btn-sm">Clear</button>
         <span id="selectionSummary" class="text-mute font-mono" style="font-size:0.78rem;" role="status"></span>
       </div>
       <div class="lesson-grid">
         ${state.sections
           .map((s) => {
             const n = sectionCount(s.id);
             return `<button type="button" class="lesson-card" data-section="${esc(s.id)}" aria-pressed="false" ${n === 0 ? 'disabled' : ''}>
               <span class="lesson-card-title">${esc(s.title || 'Untitled lesson')}</span>
               <span class="lesson-card-count">${n === 0 ? 'No questions' : `${n} question${n === 1 ? '' : 's'}`}</span>
             </button>`;
           })
           .join('')}
         ${
           unsecN > 0
             ? `<button type="button" class="lesson-card" data-section="${UNSECTIONED_ID}" aria-pressed="false">
                 <span class="lesson-card-title">Unsectioned</span>
                 <span class="lesson-card-count">${unsecN} question${unsecN === 1 ? '' : 's'}</span>
               </button>`
             : ''
         }
       </div>`
      : '';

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
        <button type="button" id="statsBtn" class="btn btn-sm">Question Stats</button>
        <a class="btn btn-ghost btn-sm" href="/taker.html">All Quizzes</a>
      </div>
    </div>

    ${
      state.questions.length === 0
        ? `<div class="card"><p class="text-mute">This quiz has no questions yet. Add questions inside its subject first.</p></div>`
        : `${lessonsHtml}
          <h2 class="section-title">Mode</h2>
          <p id="noLessonHint" class="text-mute hidden" style="margin:0 0 12px; font-size:0.86rem;">Select at least one lesson above to enable modes.</p>
          <div class="mode-hub-grid" style="margin-top:0;">
            <button type="button" class="card card-hover mode-card mode-normal" data-mode="normal">
              <div>
                <div class="mode-card-icon">01</div>
                <h3 class="mode-card-title" style="margin-top:12px;">Normal Exam</h3>
                <p class="mode-card-desc">Choose an exam level L1–L4. Supports MCQ, True/False, Checkbox, Situational, and Sentence answers.</p>
              </div>
              <span class="btn btn-primary btn-sm">Start Normal Exam</span>
            </button>

            <button type="button" class="card card-hover mode-card mode-kahoot" data-mode="kahoot_solo">
              <div>
                <div class="mode-card-icon">⚡</div>
                <h3 class="mode-card-title" style="margin-top:12px;">Kahoot Solo</h3>
                <p class="mode-card-desc">Fast-paced color tiles with an adjustable countdown and speed points (<span id="kahootEligibleCount">0</span> eligible).</p>
              </div>
              <span class="btn btn-sm" style="border-color:var(--k-red); color:#ff8e99;">Start Kahoot Solo</span>
            </button>

            <button type="button" class="card card-hover mode-card mode-flashcard" data-mode="flashcard">
              <div>
                <div class="mode-card-icon">↻</div>
                <h3 class="mode-card-title" style="margin-top:12px;">Flashcards (FSRS)</h3>
                <p class="mode-card-desc">3D flip cards with server-verified answer reveal and Missed / Got It self-grading synced to FSRS spaced repetition.</p>
              </div>
              <span class="btn btn-violet btn-sm">Start Flashcards</span>
            </button>

            <button type="button" class="card card-hover mode-card mode-tiered" data-mode="tiered">
              <div>
                <div class="mode-card-icon">T1→3</div>
                <h3 class="mode-card-title" style="margin-top:12px;">Tiered Mastery</h3>
                <p class="mode-card-desc">Progressive mastery: Tier 1 familiarization → Tier 2 application → Tier 3 synthesis. All tiers update FSRS mastery.</p>
              </div>
              <span class="btn btn-sm" style="border-color:var(--cyan); color:var(--cyan);">Start Tiered Mastery</span>
            </button>
          </div>`
    }`;

  document.getElementById('statsBtn').addEventListener('click', () => renderStats());
  if (state.questions.length === 0) return;

  const refresh = () => {
    app()
      .querySelectorAll('.lesson-card[data-section]')
      .forEach((b) => b.setAttribute('aria-pressed', String(state.selectedSections.has(b.dataset.section))));
    const qs = selectedQuestions();
    const kahootN = qs.filter(isKahootEligible).length;
    const summary = document.getElementById('selectionSummary');
    if (summary) summary.textContent = `${state.selectedSections.size} lesson(s) · ${qs.length} questions selected`;
    document.getElementById('kahootEligibleCount').textContent = String(kahootN);
    document.getElementById('noLessonHint')?.classList.toggle('hidden', qs.length > 0);
    app()
      .querySelectorAll('.mode-card[data-mode]')
      .forEach((b) => {
        b.disabled = qs.length === 0 || (b.dataset.mode === 'kahoot_solo' && kahootN === 0);
      });
  };

  app()
    .querySelectorAll('.lesson-card[data-section]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.section;
        if (state.selectedSections.has(id)) state.selectedSections.delete(id);
        else state.selectedSections.add(id);
        refresh();
      });
    });
  document.getElementById('selectAllBtn')?.addEventListener('click', () => {
    state.selectedSections = new Set(playableLessonIds());
    refresh();
  });
  document.getElementById('clearAllBtn')?.addEventListener('click', () => {
    state.selectedSections = new Set();
    refresh();
  });
  app()
    .querySelectorAll('.mode-card[data-mode]')
    .forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode;
        if (mode === 'normal') renderLevelSetup();
        else if (mode === 'kahoot_solo') renderKahootSetup();
        else startMode(mode, null);
      });
    });
  refresh();
}

function setupShell(title, bodyHtml) {
  app().innerHTML = `
    <div class="taker-header">
      <div>
        <h1 class="taker-title">${esc(title)}</h1>
        <p class="taker-subtitle">${esc(state.quiz.title || 'Untitled Quiz')} · ${selectedQuestions().length} questions</p>
      </div>
      <button type="button" id="setupBackBtn" class="btn btn-ghost btn-sm">Back</button>
    </div>
    <section class="card setup-panel">${bodyHtml}</section>`;
  document.getElementById('setupBackBtn').addEventListener('click', renderModeHub);
}

async function renderLevelSetup() {
  const seq = ++state.renderSeq;
  setupShell('Choose Exam Level', '<p class="text-mute font-mono">Checking your mastery…</p>');
  const { data, error } = await state.supabase.rpc('suggest_exam_level', {
    p_quiz_id: state.quizId,
    p_section_ids: sectionArg(),
  });
  if (state.renderSeq !== seq) return;
  const suggested = error ? null : Number(data);
  const selected = suggested || 1;

  document.querySelector('.setup-panel').innerHTML = `
    ${suggested ? `<p class="text-mute" style="margin:0;">Suggested: <strong>L${suggested}</strong>. ${esc(SUGGEST_WHY)} You can pick any level.</p>` : ''}
    <fieldset class="level-grid">
      <legend class="sr-only">Exam level</legend>
      ${EXAM_LEVELS.map(
        (l) => `<label class="level-card">
          <input type="radio" name="examLevel" value="${l.n}" ${l.n === selected ? 'checked' : ''} />
          <span class="level-card-title">${esc(l.name)}${l.n === suggested ? ' <span class="badge badge-success">Suggested</span>' : ''}</span>
          <span class="level-card-desc">${esc(l.desc)}</span>
        </label>`
      ).join('')}
    </fieldset>
    <div><button type="button" id="startLevelBtn" class="btn btn-primary">Start Exam</button></div>`;
  document.getElementById('startLevelBtn').addEventListener('click', () => {
    startMode('normal', Number(document.querySelector('input[name="examLevel"]:checked').value));
  });
}

function renderKahootSetup() {
  setupShell(
    'Kahoot Solo',
    `<label class="field-label" for="kahootSecondsInput">Time per question: <span id="kahootSecondsOut" class="font-mono">${state.kahootSeconds}s</span></label>
     <input id="kahootSecondsInput" type="range" min="5" max="60" step="5" value="${state.kahootSeconds}" />
     <p class="text-mute" style="margin:0; font-size:0.84rem;">Points = 500 + up to 500 for speed.</p>
     <div><button type="button" id="startKahootBtn" class="btn btn-primary">Start Kahoot Solo</button></div>`
  );
  const input = document.getElementById('kahootSecondsInput');
  input.addEventListener('input', () => {
    state.kahootSeconds = Number(input.value);
    document.getElementById('kahootSecondsOut').textContent = `${state.kahootSeconds}s`;
  });
  document.getElementById('startKahootBtn').addEventListener('click', () => startMode('kahoot_solo', null));
}

async function renderStats(sort = 'default') {
  const seq = ++state.renderSeq;
  if (!state.statsRows) {
    app().innerHTML = `<div class="card"><p class="text-mute font-mono">Loading stats…</p></div>`;
    const { data, error } = await state.supabase.rpc('get_question_stats', { p_quiz_id: state.quizId });
    if (state.renderSeq !== seq) return;
    if (error) {
      toast(error.message || 'Failed to load stats.', 'error');
      renderModeHub();
      return;
    }
    const byId = new Map((data || []).map((r) => [r.question_id, r]));
    state.statsRows = state.questions.map((q, idx) => ({
      idx,
      text: q.variant?.question_text || '',
      seen: 0,
      correct: 0,
      wrong: 0,
      skipped: 0,
      avg_time_ms: null,
      last_result: null,
      ...byId.get(q.id),
    }));
  }
  const rows = sortStats(state.statsRows, sort);
  const result = { correct: 'Correct', wrong: 'Wrong', skipped: 'Skipped' };
  app().innerHTML = `
    <div class="taker-header">
      <div>
        <h1 class="taker-title">Question Stats</h1>
        <p class="taker-subtitle">${esc(state.quiz.title || 'Untitled Quiz')} · your history, saved on the server.</p>
      </div>
      <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
        <label for="statsSort" class="text-mute" style="font-size:0.8rem;">Sort</label>
        <select id="statsSort" class="input-base" style="width:auto;">
          <option value="default" ${sort === 'default' ? 'selected' : ''}>Default</option>
          <option value="wrong" ${sort === 'wrong' ? 'selected' : ''}>Most Wrong</option>
          <option value="slowest" ${sort === 'slowest' ? 'selected' : ''}>Slowest</option>
        </select>
        <button type="button" id="statsBackBtn" class="btn btn-ghost btn-sm">Back</button>
      </div>
    </div>
    <section class="card stats-wrap">
      <table class="stats-table">
        <thead><tr><th scope="col">Question</th><th scope="col">Seen</th><th scope="col">Correct</th><th scope="col">Wrong</th><th scope="col">Skipped</th><th scope="col">Avg time</th><th scope="col">Last</th></tr></thead>
        <tbody>
          ${rows
            .map(
              (r) => `<tr>
                <td>${esc(r.text)}</td><td>${r.seen}</td><td>${r.correct}</td><td>${r.wrong}</td><td>${r.skipped}</td>
                <td>${r.avg_time_ms == null ? '–' : formatDuration(r.avg_time_ms)}</td>
                <td>${result[r.last_result] || '–'}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </section>`;
  document.getElementById('statsSort').addEventListener('change', (e) => renderStats(e.target.value));
  document.getElementById('statsBackBtn').addEventListener('click', renderModeHub);
}

async function startMode(mode, level) {
  if (state.startingMode) return;
  state.startingMode = true;
  const seq = ++state.renderSeq;
  try {
    stopTimer();
    state.config = { mode, level };
    state.mode = mode;
    state.examLevel = level;
    state.results = [];
    state.index = 0;
    state.kahootScore = 0;
    state.answered = false;
    state.selectedIndex = null;
    state.selectedIndices = new Set();
    state.revealed = null;
    state.isFlipped = false;
    state.isRevealing = false;
    state.statsRows = null; // stale after new attempts

    const { data: sessionId, error } = await state.supabase.rpc('start_quiz_session', {
      p_quiz_id: state.quizId,
      p_mode: mode,
      p_exam_level: level,
      p_section_ids: sectionArg(),
    });
    if (state.renderSeq !== seq) return;
    if (error || !sessionId) {
      toast(error?.message || 'Failed to start quiz session.', 'error');
      return;
    }
    state.sessionId = sessionId;

    // Server orders questions/choices for the session's level and sections.
    const { data, error: loadErr } = await state.supabase.rpc('get_taker_quiz', {
      p_quiz_id: state.quizId,
      p_session_id: sessionId,
    });
    if (state.renderSeq !== seq) return;
    if (loadErr || !data) {
      toast(loadErr?.message || 'Failed to load session questions.', 'error');
      return;
    }
    let queue = Array.isArray(data.questions) ? data.questions : [];
    const playable = playableLessonIds();
    if (playable.length > 0 && state.selectedSections.size < playable.length) {
      queue = queue.filter((q) =>
        q.section_id ? state.selectedSections.has(q.section_id) : state.selectedSections.has(UNSECTIONED_ID)
      );
    }
    if (mode === 'kahoot_solo') queue = queue.filter(isKahootEligible);
    if (mode === 'tiered') queue = [...queue].sort((a, b) => (Number(a.tier) || 1) - (Number(b.tier) || 1));
    state.queue = queue;

    if (queue.length === 0) {
      toast('No eligible questions for this mode.', 'error');
      return;
    }

    state.startedAtMs = Date.now();
    logFeatureEvent('quiz_session_started', state.quiz.subject_id, {
      quiz_id: state.quizId,
      session_id: state.sessionId,
      mode,
      exam_level: level,
      question_count: queue.length,
    });

    renderCurrentQuestion();
  } finally {
    state.startingMode = false;
  }
}

function renderCurrentQuestion() {
  state.renderSeq += 1;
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
  if (state.mode !== 'kahoot_solo') startElapsedTick();
}

function startElapsedTick() {
  state.timerInterval = setInterval(() => {
    const el = document.getElementById('elapsedBadge');
    if (el) el.textContent = `⏱ ${formatMmSs(Date.now() - state.startedAtMs)}`;
  }, 500);
}

function renderHud(extraBadgesHtml = '') {
  const pct = Math.round((state.index / state.queue.length) * 100);
  const modeLabels = {
    normal: `Normal Exam · L${state.examLevel}`,
    kahoot_solo: 'Kahoot Solo',
    flashcard: 'Flashcards (FSRS)',
    tiered: `Tiered Mastery · Tier ${Number(state.queue[state.index]?.tier) || 1}`,
  };
  const correctCount = state.results.filter((r) => r.is_correct).length;

  return `
    <div class="runner-hud">
      <div class="hud-stats">
        <span class="badge badge-amber">${esc(modeLabels[state.mode] || state.mode)}</span>
        <span class="badge">Q ${state.index + 1} / ${state.queue.length}</span>
        <span class="badge badge-success">Correct: ${correctCount}</span>
        ${state.mode === 'kahoot_solo' ? '' : `<span id="elapsedBadge" class="badge" style="font-variant-numeric:tabular-nums;">⏱ ${formatMmSs(Date.now() - state.startedAtMs)}</span>`}
        ${extraBadgesHtml}
      </div>
      <button type="button" id="quitSessionBtn" class="btn btn-ghost btn-sm">Exit to Modes</button>
    </div>
    ${state.mode === 'kahoot_solo' ? '' : `<div class="progress-track">
      <div class="progress-fill" style="width: ${pct}%;"></div>
    </div>`}`;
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
          <span class="badge">${esc(formatVariantType(vType))}</span>
          ${secTitle ? `<span class="badge">${esc(secTitle)}</span>` : ''}
          ${q.source_page ? `<span class="text-mute font-mono" style="font-size:0.75rem;">Page ${q.source_page}</span>` : ''}
        </div>
      </div>
      <h2 class="question-stem">${esc(v.question_text || '')}</h2>
      ${inputHtml}
      <div id="feedbackSlot" aria-live="polite"></div>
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

function presentedCorrectIndices(v, data) {
  const choices = Array.isArray(v?.choices) ? v.choices : [];
  const origList =
    v?.variant_type === 'checkbox'
      ? Array.isArray(data?.correct_answer_indices)
        ? data.correct_answer_indices
        : []
      : data?.correct_answer_index != null
        ? [data.correct_answer_index]
        : [];
  const origSet = new Set(origList);
  const out = [];
  for (let i = 0; i < choices.length; i += 1) {
    if (origSet.has(originalIndex(v, i))) out.push(i);
  }
  return out;
}

function formatCorrectAnswerHtml(v, data) {
  if (v?.variant_type === 'sentence') {
    const expected = Array.isArray(data?.expected_text_answers) ? data.expected_text_answers.filter(Boolean) : [];
    if (!expected.length) return '';
    return `<p style="margin:8px 0 0; font-size:0.9rem;"><strong>Correct answer:</strong> ${esc(expected.join(' / '))}</p>`;
  }
  const choices = Array.isArray(v?.choices) ? v.choices : [];
  const labels = presentedCorrectIndices(v, data)
    .map((i) => choices[i])
    .filter((t) => t != null);
  if (!labels.length) return '';
  return `<p style="margin:8px 0 0; font-size:0.9rem;"><strong>Correct answer:</strong> ${esc(labels.join(', '))}</p>`;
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

  state.answered = true;
  const seq = state.renderSeq;
  const submitBtn = document.getElementById('submitAnswerBtn');
  const skipBtn = document.getElementById('skipQuestionBtn');
  if (submitBtn) submitBtn.disabled = true;
  if (skipBtn) skipBtn.disabled = true;

  const payload = {
    p_session_id: state.sessionId,
    p_question_id: q.id,
    p_variant_id: v.id,
    p_mode: state.mode,
    p_selected_index:
      !isSkipped && ['mcq', 'true_false', 'situational'].includes(vType) ? originalIndex(v, state.selectedIndex) : null,
    p_selected_indices:
      !isSkipped && vType === 'checkbox' ? Array.from(state.selectedIndices, (i) => originalIndex(v, i)) : null,
    p_text_answer: !isSkipped && vType === 'sentence' ? textAnswer : null,
    p_is_skipped: isSkipped,
    p_time_ms: timeMs,
    p_self_correct: null,
  };

  const { data, error } = await state.supabase.rpc('grade_attempt', payload);
  if (state.renderSeq !== seq) return;
  if (error) {
    state.answered = false;
    toast(friendlyDbError(error, 'Failed to grade attempt.'), 'error');
    if (submitBtn) submitBtn.disabled = false;
    if (skipBtn) skipBtn.disabled = false;
    return;
  }
  state.results.push({
    question: q,
    is_correct: Boolean(data.is_correct),
    is_skipped: isSkipped,
    answer_snippet: data.answer_snippet,
    source_page: data.source_page,
    next_review_at: data.next_review_at,
    suggest_retire: data.suggest_retire,
  });

  const correctSet = new Set(presentedCorrectIndices(v, data));
  app()
    .querySelectorAll('.choice-btn')
    .forEach((btn) => {
      btn.disabled = true;
      const idx = Number(btn.dataset.choiceIdx);
      const isSelected = btn.classList.contains('selected');
      const isCorrectChoice = correctSet.has(idx);
      if (vType === 'checkbox') {
        if (isCorrectChoice && isSelected) btn.classList.add('correct');
        else if (isCorrectChoice && !isSelected) btn.classList.add('missed');
        else if (!isCorrectChoice && isSelected) btn.classList.add('wrong');
      } else {
        if (isCorrectChoice) btn.classList.add('correct');
        else if (isSelected) btn.classList.add('wrong');
      }
    });

  const sentenceInput = document.getElementById('sentenceAnswerInput');
  if (sentenceInput) sentenceInput.disabled = true;

  const correctAnswerHtml = !data.is_correct || isSkipped ? formatCorrectAnswerHtml(v, data) : '';
  const feedbackSlot = document.getElementById('feedbackSlot');
  feedbackSlot.innerHTML = `
    <div class="feedback-banner ${isSkipped ? '' : data.is_correct ? 'is-correct' : 'is-wrong'}">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
        <strong class="${isSkipped ? 'text-mute' : data.is_correct ? 'text-success' : 'text-danger'}">
          ${isSkipped ? 'Skipped' : data.is_correct ? 'Correct!' : 'Incorrect'}
        </strong>
        ${data.suggest_retire ? '<span class="badge badge-success">Mastered · Ready to Retire</span>' : ''}
      </div>
      ${correctAnswerHtml}
      ${data.answer_snippet ? `<p style="margin:8px 0 0; font-size:0.9rem;">${esc(data.answer_snippet)}</p>` : ''}
      ${data.source_page ? `<p class="text-mute font-mono" style="margin:6px 0 0; font-size:0.75rem;">Source Page ${data.source_page}</p>` : ''}
    </div>`;

  submitBtn.classList.add('hidden');
  skipBtn.classList.add('hidden');
  const nextBtn = document.getElementById('nextQuestionBtn');
  nextBtn.classList.remove('hidden');
  nextBtn.textContent = state.index + 1 >= state.queue.length ? 'View Results →' : 'Next Question →';
}

function advanceStandardQuestion() {
  const prevTier = Number(state.queue[state.index].tier) || 1;
  state.index += 1;
  if (state.mode === 'tiered' && state.index < state.queue.length) {
    const nextTier = Number(state.queue[state.index].tier) || 1;
    if (nextTier !== prevTier) toast(`Tier ${prevTier} complete! Advancing to Tier ${nextTier}.`, 'success');
  }
  renderCurrentQuestion();
}

function renderKahootSoloQuestion(q) {
  const v = q.variant || {};
  const choices = Array.isArray(v.choices) ? v.choices.slice(0, 4) : [];
  const limitS = state.kahootSeconds;

  app().innerHTML = `
    ${renderHud(`
      <span class="badge badge-amber">Score: ${state.kahootScore}</span>
      <span id="kahootTimerBadge" class="badge">⏱ ${limitS}s</span>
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
      <div id="feedbackSlot" aria-live="polite"></div>
      <div class="runner-actions">
        <span class="text-mute font-mono" style="font-size:0.78rem;">${state.kahootSeconds}s per question · Speed points</span>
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
    const rem = Math.max(0, limitS - elapsedS);
    const badge = document.getElementById('kahootTimerBadge');
    const bar = document.getElementById('kahootTimerBar');
    if (badge) badge.textContent = `⏱ ${Math.ceil(rem)}s`;
    if (bar) bar.style.width = `${Math.max(0, (rem / limitS) * 100)}%`;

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
  const seq = state.renderSeq;

  const timeMs = Math.min(state.kahootSeconds * 1000, Math.max(0, Date.now() - state.questionStartedAtMs));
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
    p_selected_index: timedOut ? null : originalIndex(q.variant, selectedIdx),
    p_selected_indices: null,
    p_text_answer: null,
    p_is_skipped: timedOut,
    p_time_ms: timeMs,
    p_self_correct: null,
  });
  if (state.renderSeq !== seq) return;

  if (error) {
    toast(error.message || 'Failed to grade answer.', 'error');
    state.answered = false;
    app()
      .querySelectorAll('.k-tile')
      .forEach((btn) => {
        btn.disabled = false;
        btn.classList.remove('chosen', 'dimmed');
      });
    // Restart countdown (start time is kept, so no extra time/points). After a timeout, skip it: it would re-fire instantly; next tile tap retries.
    if (!timedOut) renderKahootSoloQuestion(q);
    return;
  }

  const isCorrect = Boolean(data.is_correct);
  const gained = isCorrect ? kahootPoints(timeMs, state.kahootSeconds) : 0;
  state.kahootScore += gained;

  if (!isCorrect || timedOut) {
    const correctSet = new Set(presentedCorrectIndices(q.variant, data));
    app()
      .querySelectorAll('.k-tile')
      .forEach((btn) => {
        const idx = Number(btn.dataset.kIdx);
        if (correctSet.has(idx)) {
          btn.classList.remove('dimmed');
          btn.classList.add('correct');
        }
      });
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

  const correctAnswerHtml = !isCorrect || timedOut ? formatCorrectAnswerHtml(q.variant, data) : '';
  const feedbackSlot = document.getElementById('feedbackSlot');
  feedbackSlot.innerHTML = `
    <div class="feedback-banner ${timedOut ? '' : isCorrect ? 'is-correct' : 'is-wrong'}">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
        <strong class="${timedOut ? 'text-mute' : isCorrect ? 'text-success' : 'text-danger'}">
          ${timedOut ? "Time's up!" : isCorrect ? `Correct! +${gained} pts` : 'Wrong answer'}
        </strong>
        <span class="font-mono text-amber">Total: ${state.kahootScore} pts</span>
      </div>
      ${correctAnswerHtml}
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
  if (state.isFlipped || state.isRevealing) return;
  state.isRevealing = true;
  const seq = state.renderSeq;
  const flipBtn = document.getElementById('flipCardBtn');
  if (flipBtn) {
    flipBtn.disabled = true;
    flipBtn.textContent = 'Revealing…';
  }

  try {
    const { data, error } = await state.supabase.rpc('reveal_answer', {
      p_session_id: state.sessionId,
      p_question_id: q.id,
    });
    if (state.renderSeq !== seq) return;

    if (error || !data) {
      toast(error?.message || 'Failed to reveal answer.', 'error');
      if (flipBtn) {
        flipBtn.disabled = false;
        flipBtn.textContent = 'Flip & Reveal Answer';
      }
      return;
    }

    state.isFlipped = true;
    state.revealed = data;
    document.getElementById('flashcardInner')?.classList.add('is-flipped');
    const ansEl = document.getElementById('revealedAnswerText');
    if (ansEl) ansEl.textContent = data.answer_text || '(No answer text)';
    const snipEl = document.getElementById('revealedSnippet');
    if (snipEl) snipEl.textContent = data.answer_snippet || '';
    const pgEl = document.getElementById('cardSourcePage');
    if (pgEl) pgEl.textContent = data.source_page ? `Page ${data.source_page}` : '';
    const missedBtn = document.getElementById('gradeMissedBtn');
    const gotItBtn = document.getElementById('gradeGotItBtn');
    if (missedBtn) missedBtn.disabled = false;
    if (gotItBtn) gotItBtn.disabled = false;
  } finally {
    state.isRevealing = false;
  }
}

async function submitFlashcardGrade(q, gotIt) {
  if (state.answered) return;
  state.answered = true;
  const seq = state.renderSeq;
  const missedBtn = document.getElementById('gradeMissedBtn');
  const gotItBtn = document.getElementById('gradeGotItBtn');
  if (missedBtn) missedBtn.disabled = true;
  if (gotItBtn) gotItBtn.disabled = true;

  const timeMs = Math.max(0, Date.now() - state.questionStartedAtMs);
  const { data, error } = await state.supabase.rpc('grade_attempt', {
    p_session_id: state.sessionId,
    p_question_id: q.id,
    p_variant_id: q.variant.id,
    p_mode: 'flashcard',
    p_selected_index: null,
    p_selected_indices: null,
    p_text_answer: null,
    p_is_skipped: false,
    p_time_ms: timeMs,
    p_self_correct: gotIt,
  });
  if (state.renderSeq !== seq) return;

  if (error) {
    toast(error.message || 'Failed to record self-grade.', 'error');
    state.answered = false;
    if (missedBtn) missedBtn.disabled = false;
    if (gotItBtn) gotItBtn.disabled = false;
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
  const seq = ++state.renderSeq;
  stopTimer();
  const elapsedSeconds = Math.max(0, Math.round((Date.now() - state.startedAtMs) / 1000));

  const { error } = await state.supabase.rpc('finish_session', { p_session_id: state.sessionId });
  if (state.renderSeq !== seq) return;
  if (error) toast(error.message || 'Could not finalize session.', 'error');

  // One definition for the whole screen: correct / presented (skips count as not correct).
  const total = state.results.length;
  const correct = state.results.filter((r) => r.is_correct).length;
  const accuracyPct = total > 0 ? Math.round((correct / total) * 100) : 0;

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
        <p class="taker-subtitle">Mode: ${esc(formatModeLabel(state.mode, state.examLevel))} · ${total} questions attempted</p>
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
        <div class="stat-value">${formatMmSs(elapsedSeconds * 1000)}</div>
        <div class="stat-label">Elapsed</div>
      </div>
      ${
        state.mode === 'kahoot_solo'
          ? `<div class="stat-box">
               <div class="stat-value">${state.kahootScore}</div>
               <div class="stat-label">Kahoot Points</div>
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

  document.getElementById('retryModeBtn').addEventListener('click', () => startMode(state.config.mode, state.config.level));
  document.getElementById('chooseModeBtn').addEventListener('click', () => renderModeHub());
}

init();
