import { getSupabase, requireAuth, displayUsername, logFeatureEvent } from '../supabase.js';
import { esc, getParam, toast, renderNav } from '../ui.js';

const KAHOOT_SHAPES = ['▲', '◆', '●', '■'];

const state = {
  user: null,
  supabase: null,
  role: null, // 'host' | 'player'
  liveSessionId: null,
  participantId: null,
  pin: null,
  session: null,
  participants: [],
  currentQuestion: null,
  loadedQuestionIndex: -1,
  answeredQuestionIndex: -1,
  lastAnswerFeedback: null,
  channels: [],
  pollInterval: null,
  timerInterval: null,
  submitting: false,
  advancing: false,
};

const app = () => document.getElementById('liveApp');

function cleanupRealtimeAndTimers() {
  if (state.pollInterval) {
    clearInterval(state.pollInterval);
    state.pollInterval = null;
  }
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
  if (state.supabase && state.channels.length > 0) {
    for (const ch of state.channels) {
      state.supabase.removeChannel(ch);
    }
    state.channels = [];
  }
}

window.addEventListener('beforeunload', cleanupRealtimeAndTimers);

async function init() {
  state.user = await requireAuth();
  if (!state.user) return;
  renderNav('live', state.user);

  state.supabase = await getSupabase();

  const hostQuizId = getParam('hostQuizId');
  const pinParam = getParam('pin');

  if (hostQuizId) {
    const launched = await tryAutoHost(hostQuizId, 20);
    if (launched) return;
  }

  await renderEntryHub(pinParam || '', hostQuizId || '');
}

async function tryAutoHost(quizId, timeLimitS) {
  const { data, error } = await state.supabase.rpc('create_live_session', {
    p_quiz_id: quizId,
    p_time_limit_s: timeLimitS,
  });
  if (error || !data) {
    toast(error?.message || 'Could not host quiz.', 'error');
    return false;
  }
  await enterSession('host', data.id, null, data.pin);
  return true;
}

async function renderEntryHub(prefillPin = '', prefillQuizId = '') {
  cleanupRealtimeAndTimers();
  app().innerHTML = `<div class="card"><p class="text-mute font-mono">Loading Live Kahoot…</p></div>`;

  const { data: quizzes } = await state.supabase
    .from('quizzes')
    .select('id, title')
    .order('created_at', { ascending: false });

  const defaultNick = (displayUsername(state.user) || 'Player').slice(0, 24);

  app().innerHTML = `
    <div class="taker-header">
      <div>
        <h1 class="taker-title">Live Multiplayer Kahoot</h1>
        <p class="taker-subtitle">Join a room with a 6-digit PIN or host a live quiz for your class.</p>
      </div>
      <a class="btn btn-ghost btn-sm" href="/taker.html">Solo Quiz Taker</a>
    </div>

    <div class="live-entry-grid">
      <section class="card">
        <span class="badge badge-amber" style="margin-bottom:10px;">Player</span>
        <h2 style="margin:0 0 14px; font-size:1.15rem;">Join Live Game</h2>
        <form id="joinForm" style="display:flex; flex-direction:column; gap:12px;">
          <div>
            <label class="field-label" for="joinPinInput">6-Digit Room PIN</label>
            <input id="joinPinInput" class="input-base font-mono" type="text" maxlength="6" placeholder="123456" value="${esc(prefillPin)}" required />
          </div>
          <div>
            <label class="field-label" for="joinNickInput">Nickname (1–24 chars)</label>
            <input id="joinNickInput" class="input-base" type="text" maxlength="24" value="${esc(defaultNick)}" required />
          </div>
          <button type="submit" id="joinSubmitBtn" class="btn btn-primary">Join Game</button>
        </form>
      </section>

      <section class="card">
        <span class="badge badge-violet" style="margin-bottom:10px;">Host</span>
        <h2 style="margin:0 0 14px; font-size:1.15rem;">Host a Live Session</h2>
        <form id="hostForm" style="display:flex; flex-direction:column; gap:12px;">
          <div>
            <label class="field-label" for="hostQuizSelect">Select Quiz</label>
            <select id="hostQuizSelect" class="input-base" required>
              ${
                quizzes && quizzes.length > 0
                  ? quizzes
                      .map(
                        (q) =>
                          `<option value="${esc(q.id)}" ${q.id === prefillQuizId ? 'selected' : ''}>${esc(q.title || 'Untitled Quiz')}</option>`
                      )
                      .join('')
                  : '<option value="">No quizzes available</option>'
              }
            </select>
          </div>
          <div>
            <label class="field-label" for="hostTimeLimit">Seconds Per Question (5–120)</label>
            <input id="hostTimeLimit" class="input-base font-mono" type="number" min="5" max="120" value="20" required />
          </div>
          <button type="submit" id="hostSubmitBtn" class="btn btn-violet" ${!quizzes || quizzes.length === 0 ? 'disabled' : ''}>Create Live Lobby</button>
        </form>
      </section>
    </div>`;

  document.getElementById('joinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = document.getElementById('joinPinInput').value.trim();
    const nickname = document.getElementById('joinNickInput').value.trim();
    const btn = document.getElementById('joinSubmitBtn');
    btn.disabled = true;

    const { data, error } = await state.supabase.rpc('join_live_session', {
      p_pin: pin,
      p_nickname: nickname,
    });

    btn.disabled = false;
    if (error || !data) {
      toast(error?.message || 'Could not join session.', 'error');
      return;
    }

    await enterSession('player', data.live_session_id, data.participant_id, pin);
  });

  document.getElementById('hostForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const quizId = document.getElementById('hostQuizSelect').value;
    const timeLimit = Number(document.getElementById('hostTimeLimit').value) || 20;
    const btn = document.getElementById('hostSubmitBtn');
    btn.disabled = true;

    const { data, error } = await state.supabase.rpc('create_live_session', {
      p_quiz_id: quizId,
      p_time_limit_s: timeLimit,
    });

    btn.disabled = false;
    if (error || !data) {
      toast(error?.message || 'Could not create live session.', 'error');
      return;
    }

    logFeatureEvent('live_session_created', null, { live_session_id: data.id, quiz_id: quizId, time_limit_s: timeLimit });
    await enterSession('host', data.id, null, data.pin);
  });
}

async function enterSession(role, liveSessionId, participantId, pin) {
  cleanupRealtimeAndTimers();
  state.role = role;
  state.liveSessionId = liveSessionId;
  state.participantId = participantId;
  state.pin = pin;
  state.session = null;
  state.participants = [];
  state.currentQuestion = null;
  state.loadedQuestionIndex = -1;
  state.answeredQuestionIndex = -1;
  state.lastAnswerFeedback = null;

  subscribeRealtime(liveSessionId);
  await syncSessionState();
  state.pollInterval = setInterval(syncSessionState, 2000);
}

function subscribeRealtime(liveSessionId) {
  const sessionCh = state.supabase
    .channel(`live_session_${liveSessionId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'live_sessions', filter: `id=eq.${liveSessionId}` },
      () => syncSessionState()
    )
    .subscribe();

  const participantsCh = state.supabase
    .channel(`live_participants_${liveSessionId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'live_participants', filter: `live_session_id=eq.${liveSessionId}` },
      () => syncSessionState()
    )
    .subscribe();

  state.channels = [sessionCh, participantsCh];
}

async function syncSessionState() {
  if (!state.liveSessionId) return;

  const [{ data: sess, error: sessErr }, { data: parts }] = await Promise.all([
    state.supabase.from('live_sessions').select('*').eq('id', state.liveSessionId).single(),
    state.supabase
      .from('live_participants')
      .select('id, user_id, nickname, score, current_streak, joined_at')
      .eq('live_session_id', state.liveSessionId)
      .order('score', { ascending: false }),
  ]);

  if (sessErr || !sess) return;

  const prevStatus = state.session?.status;
  const prevIdx = state.session?.current_question_index;
  state.session = sess;
  state.pin = sess.pin_code || state.pin;
  state.participants = Array.isArray(parts) ? parts : [];

  if (sess.status === 'active' && (state.loadedQuestionIndex !== sess.current_question_index || !state.currentQuestion)) {
    const { data: qData } = await state.supabase.rpc('get_live_question', {
      p_live_session_id: state.liveSessionId,
    });
    state.currentQuestion = qData || null;
    state.loadedQuestionIndex = sess.current_question_index;
    if (prevIdx !== sess.current_question_index || prevStatus !== 'active') {
      state.lastAnswerFeedback = null;
    }
  } else if (sess.status !== 'active') {
    state.currentQuestion = null;
    state.loadedQuestionIndex = -1;
  }

  renderSessionView();
}

function renderSessionView() {
  const sess = state.session;
  if (!sess) return;

  if (sess.status === 'lobby') {
    stopCountdownTimer();
    renderLobbyView();
  } else if (sess.status === 'active') {
    renderActiveView();
  } else {
    stopCountdownTimer();
    renderFinishedView();
  }
}

function stopCountdownTimer() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
}

function startCountdownTimer(startedAtIso, timeLimitS, onTimeout) {
  stopCountdownTimer();
  const startedMs = new Date(startedAtIso).getTime();
  const limitMs = (Number(timeLimitS) || 20) * 1000;

  const tick = () => {
    const elapsedMs = Math.max(0, Date.now() - startedMs);
    const remS = Math.max(0, (limitMs - elapsedMs) / 1000);
    const badge = document.getElementById('liveTimerBadge');
    const bar = document.getElementById('liveTimerBar');
    if (badge) badge.textContent = `⏱ ${Math.ceil(remS)}s`;
    if (bar) bar.style.width = `${Math.max(0, (remS / (limitMs / 1000)) * 100)}%`;

    if (remS <= 0) {
      stopCountdownTimer();
      if (onTimeout) onTimeout();
    }
  };

  tick();
  state.timerInterval = setInterval(tick, 150);
}

function renderLobbyView() {
  const isHost = state.role === 'host';
  const joinUrl = `${window.location.origin}/live.html?pin=${encodeURIComponent(state.pin || '')}`;

  app().innerHTML = `
    <div class="pin-hero">
      <div class="badge badge-amber" style="margin-bottom:8px;">${isHost ? 'Host Lobby' : 'Waiting Room'}</div>
      <div class="text-mute font-mono" style="font-size:0.8rem;">GAME PIN</div>
      <div class="pin-digits">${esc(state.pin || '------')}</div>
      <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
        <button type="button" id="copyPinLinkBtn" class="btn btn-sm">Copy Join Link</button>
        ${
          isHost
            ? `<button type="button" id="startGameBtn" class="btn btn-primary" ${state.advancing ? 'disabled' : ''}>Start Game (${state.participants.length} Players)</button>`
            : `<span class="badge badge-violet">Waiting for host to start…</span>`
        }
        <button type="button" id="leaveLiveBtn" class="btn btn-ghost btn-sm">Leave</button>
      </div>
    </div>

    <section class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <h2 style="margin:0; font-size:1.05rem;">Players Joined</h2>
        <span class="badge badge-amber">${state.participants.length}</span>
      </div>
      ${
        state.participants.length === 0
          ? `<p class="text-mute" style="margin-top:12px;">No players yet. Share PIN <strong>${esc(state.pin)}</strong> to join.</p>`
          : `<div class="player-chips">
               ${state.participants
                 .map(
                   (p) =>
                     `<span class="player-chip ${p.user_id === state.user.id ? 'text-amber' : ''}">${esc(p.nickname)}</span>`
                 )
                 .join('')}
             </div>`
      }
    </section>`;

  document.getElementById('copyPinLinkBtn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      toast('Join link copied!', 'success');
    } catch {
      toast(joinUrl, 'info');
    }
  });

  document.getElementById('leaveLiveBtn').addEventListener('click', () => renderEntryHub());

  const startBtn = document.getElementById('startGameBtn');
  if (startBtn) {
    startBtn.addEventListener('click', () => advanceLiveSession());
  }
}

function renderActiveView() {
  const q = state.currentQuestion;
  const isHost = state.role === 'host';

  if (!q) {
    app().innerHTML = `<div class="card"><p class="text-mute font-mono">Loading current question…</p></div>`;
    return;
  }

  const v = q.variant || {};
  const choices = Array.isArray(v.choices) ? v.choices.slice(0, 4) : [];
  const timeLimitS = Number(q.time_limit_s) || 20;
  const alreadyAnswered = state.answeredQuestionIndex === q.position;

  const leaderboardHtml = `
    <aside class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <h3 style="margin:0; font-size:1rem;">Live Leaderboard</h3>
        <span class="badge">${state.participants.length}</span>
      </div>
      <div class="leaderboard-list">
        ${state.participants
          .slice(0, 10)
          .map(
            (p, idx) => `
            <div class="leaderboard-row ${p.user_id === state.user.id ? 'is-me' : ''}">
              <span><strong>#${idx + 1}</strong> ${esc(p.nickname)}</span>
              <span class="font-mono text-amber">${p.score} pts${p.current_streak > 1 ? ` · ${p.current_streak}🔥` : ''}</span>
            </div>`
          )
          .join('')}
      </div>
    </aside>`;

  if (isHost) {
    app().innerHTML = `
      <div class="runner-hud">
        <div class="hud-stats">
          <span class="badge badge-violet">Host Control</span>
          <span class="badge badge-amber">PIN: ${esc(state.pin)}</span>
          <span class="badge">Question ${q.position + 1}</span>
          <span id="liveTimerBadge" class="badge">⏱ ${timeLimitS}s</span>
        </div>
        <button type="button" id="advanceLiveBtn" class="btn btn-primary" ${state.advancing ? 'disabled' : ''}>Next / Finish →</button>
      </div>
      <div class="timer-track"><div id="liveTimerBar" class="timer-fill" style="width:100%;"></div></div>
      <div class="live-split">
        <section class="card question-card">
          <h2 class="question-stem">${esc(v.question_text || '')}</h2>
          <div class="kahoot-grid">
            ${choices
              .map(
                (c, idx) => `
                <div class="k-tile k-tile-${idx}">
                  <span class="k-shape">${KAHOOT_SHAPES[idx] || '●'}</span>
                  <span>${esc(c)}</span>
                </div>`
              )
              .join('')}
          </div>
        </section>
        ${leaderboardHtml}
      </div>`;

    document.getElementById('advanceLiveBtn').addEventListener('click', () => advanceLiveSession());
    startCountdownTimer(q.question_started_at, timeLimitS, null);
    return;
  }

  // Player view
  const me = state.participants.find((p) => p.user_id === state.user.id);
  app().innerHTML = `
    <div class="runner-hud">
      <div class="hud-stats">
        <span class="badge badge-amber">${esc(me?.nickname || 'Player')}</span>
        <span class="badge">Q ${q.position + 1}</span>
        <span class="badge badge-success">Score: ${me?.score ?? 0}</span>
        <span class="badge badge-violet">Streak: ${me?.current_streak ?? 0}🔥</span>
        <span id="liveTimerBadge" class="badge">⏱ ${timeLimitS}s</span>
      </div>
    </div>
    <div class="timer-track"><div id="liveTimerBar" class="timer-fill" style="width:100%;"></div></div>
    <div class="live-split">
      <section class="card question-card">
        <h2 class="question-stem">${esc(v.question_text || '')}</h2>
        <div class="kahoot-grid">
          ${choices
            .map(
              (c, idx) => `
              <button type="button" class="k-tile k-tile-${idx} ${alreadyAnswered ? 'dimmed' : ''}" data-live-idx="${idx}" ${alreadyAnswered ? 'disabled' : ''}>
                <span class="k-shape">${KAHOOT_SHAPES[idx] || '●'}</span>
                <span>${esc(c)}</span>
              </button>`
            )
            .join('')}
        </div>
        <div id="liveFeedbackSlot">
          ${
            state.lastAnswerFeedback
              ? `<div class="feedback-banner ${state.lastAnswerFeedback.is_correct ? 'is-correct' : 'is-wrong'}">
                   <strong class="${state.lastAnswerFeedback.is_correct ? 'text-success' : 'text-danger'}">
                     ${state.lastAnswerFeedback.is_correct ? `Correct! +${state.lastAnswerFeedback.points} pts` : 'Incorrect · Waiting for next question'}
                   </strong>
                 </div>`
              : ''
          }
        </div>
      </section>
      ${leaderboardHtml}
    </div>`;

  if (!alreadyAnswered) {
    app()
      .querySelectorAll('.k-tile[data-live-idx]')
      .forEach((btn) => {
        btn.addEventListener('click', () => submitLiveAnswer(q.position, Number(btn.dataset.liveIdx)));
      });
  }

  startCountdownTimer(q.question_started_at, timeLimitS, () => {
    if (state.answeredQuestionIndex !== q.position) {
      app()
        .querySelectorAll('.k-tile[data-live-idx]')
        .forEach((b) => {
          b.disabled = true;
          b.classList.add('dimmed');
        });
      const slot = document.getElementById('liveFeedbackSlot');
      if (slot && !slot.innerHTML.trim()) {
        slot.innerHTML = `<div class="feedback-banner"><strong class="text-mute">Time's up! Waiting for host…</strong></div>`;
      }
    }
  });
}

async function advanceLiveSession() {
  if (state.advancing) return;
  state.advancing = true;
  const { error } = await state.supabase.rpc('advance_live_session', {
    p_live_session_id: state.liveSessionId,
  });
  state.advancing = false;
  if (error) {
    toast(error.message || 'Failed to advance session.', 'error');
    return;
  }
  await syncSessionState();
}

async function submitLiveAnswer(questionPos, selectedIdx) {
  if (state.submitting || state.answeredQuestionIndex === questionPos) return;
  state.submitting = true;

  app()
    .querySelectorAll('.k-tile[data-live-idx]')
    .forEach((btn) => {
      btn.disabled = true;
      if (Number(btn.dataset.liveIdx) === selectedIdx) {
        btn.classList.add('chosen');
      } else {
        btn.classList.add('dimmed');
      }
    });

  const { data, error } = await state.supabase.rpc('submit_live_answer', {
    p_live_session_id: state.liveSessionId,
    p_selected_index: selectedIdx,
  });

  state.submitting = false;
  if (error || !data) {
    toast(error?.message || 'Answer rejected.', 'error');
    return;
  }

  state.answeredQuestionIndex = questionPos;
  state.lastAnswerFeedback = data;
  await syncSessionState();
}

function renderFinishedView() {
  const top3 = state.participants.slice(0, 3);
  const medals = ['🥇 1st', '🥈 2nd', '🥉 3rd'];

  app().innerHTML = `
    <div class="taker-header">
      <div>
        <span class="badge badge-success" style="margin-bottom:8px;">Game Finished</span>
        <h1 class="taker-title">Final Podium</h1>
        <p class="taker-subtitle">Room PIN ${esc(state.pin)} · ${state.participants.length} players</p>
      </div>
      <button type="button" id="backToLiveHubBtn" class="btn btn-primary">Play / Host Another</button>
    </div>

    ${
      top3.length > 0
        ? `<div class="podium-grid">
             ${top3
               .map(
                 (p, i) => `
                 <div class="podium-slot rank-${i + 1}">
                   <div class="podium-medal">${medals[i]}</div>
                   <div style="font-weight:700; font-size:1.08rem;">${esc(p.nickname)}</div>
                   <div class="font-mono text-amber" style="margin-top:6px; font-size:1.15rem;">${p.score} pts</div>
                 </div>`
               )
               .join('')}
           </div>`
        : ''
    }

    <section class="card">
      <h2 style="margin:0 0 12px; font-size:1.05rem;">Full Standings</h2>
      <div class="leaderboard-list">
        ${state.participants
          .map(
            (p, idx) => `
            <div class="leaderboard-row ${p.user_id === state.user.id ? 'is-me' : ''}">
              <span><strong>#${idx + 1}</strong> ${esc(p.nickname)}</span>
              <span class="font-mono text-amber">${p.score} pts</span>
            </div>`
          )
          .join('')}
      </div>
    </section>`;

  document.getElementById('backToLiveHubBtn').addEventListener('click', () => renderEntryHub());
}

init();
