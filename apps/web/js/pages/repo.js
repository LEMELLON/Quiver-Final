import {
  getSupabase,
  requireAuth,
  usernameToEmail,
  displayUsername,
  logFeatureEvent,
} from '../supabase.js';
import {
  esc,
  toast,
  openModal,
  closeModal,
  formatRelative,
  renderNav,
} from '../ui.js';
import { ingestSourceFile } from '../doc-ingest.js';

let supabase;
let currentUser;
let subjects = [];
let activeSubjectId = null;
let activeRole = 'viewer';
let topics = [];
let selectedTopicId = null;
let sources = [];
let quizzes = [];
let reviewers = [];
let editingSubjectId = null;
let quickCreateKind = null;
let searchQuery = '';

const SUBJECT_PALETTES = [
  { bg: 'linear-gradient(135deg, rgba(51, 102, 255, 0.24), rgba(17, 20, 28, 0.92))', accent: '#60a5fa' },
  { bg: 'linear-gradient(135deg, rgba(124, 92, 255, 0.24), rgba(17, 20, 28, 0.92))', accent: '#c4b5fd' },
  { bg: 'linear-gradient(135deg, rgba(6, 182, 212, 0.22), rgba(17, 20, 28, 0.92))', accent: '#67e8f9' },
  { bg: 'linear-gradient(135deg, rgba(34, 197, 94, 0.2), rgba(17, 20, 28, 0.92))', accent: '#86efac' },
  { bg: 'linear-gradient(135deg, rgba(245, 158, 11, 0.22), rgba(17, 20, 28, 0.92))', accent: '#fcd34d' },
];

function paletteFor(str) {
  let hash = 0;
  const text = String(str || 'Q');
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return SUBJECT_PALETTES[hash % SUBJECT_PALETTES.length];
}

function getInitials(title) {
  const words = String(title || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'Q';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function getFileBadge(filename) {
  const ext = String(filename || '').split('.').pop()?.toUpperCase() || 'FILE';
  const colors = {
    PDF: { bg: 'rgba(239, 68, 68, 0.16)', fg: '#fca5a5', border: 'rgba(239, 68, 68, 0.35)' },
    PPTX: { bg: 'rgba(245, 158, 11, 0.16)', fg: '#fcd34d', border: 'rgba(245, 158, 11, 0.35)' },
    DOCX: { bg: 'rgba(51, 102, 255, 0.18)', fg: '#93c5fd', border: 'rgba(51, 102, 255, 0.4)' },
    TXT: { bg: 'rgba(155, 161, 174, 0.14)', fg: '#d1d5db', border: 'rgba(155, 161, 174, 0.3)' },
    MD: { bg: 'rgba(155, 161, 174, 0.14)', fg: '#d1d5db', border: 'rgba(155, 161, 174, 0.3)' },
  };
  const style = colors[ext] || { bg: 'rgba(6, 182, 212, 0.16)', fg: '#67e8f9', border: 'rgba(6, 182, 212, 0.35)' };
  return { ext, ...style };
}

function canEdit() {
  return activeRole === 'owner' || activeRole === 'editor';
}

function wireModalClosers() {
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
}

function openCreateSubjectModal() {
  editingSubjectId = null;
  document.getElementById('subjectModalTitle').textContent = 'New Subject';
  document.getElementById('subjectTitleInput').value = '';
  document.getElementById('subjectDescInput').value = '';
  openModal('subjectModal');
  document.getElementById('subjectTitleInput').focus();
}

function openEditSubjectModal(subj) {
  if (!subj) return;
  editingSubjectId = subj.id;
  document.getElementById('subjectModalTitle').textContent = 'Edit Subject';
  document.getElementById('subjectTitleInput').value = subj.title;
  document.getElementById('subjectDescInput').value = subj.description || '';
  openModal('subjectModal');
  document.getElementById('subjectTitleInput').focus();
}

function handleGlobalSearch(q) {
  searchQuery = String(q || '').trim().toLowerCase();
  renderSubjects();
  if (activeSubjectId) {
    renderSources();
    renderQuizzes();
    renderReviewers();
  }
}

function matchesSearch(fields) {
  if (!searchQuery) return true;
  return fields.some((f) => String(f || '').toLowerCase().includes(searchQuery));
}

async function init() {
  currentUser = await requireAuth();
  if (!currentUser) return;
  supabase = await getSupabase();

  const welcomeEl = document.getElementById('welcomeHeading');
  if (welcomeEl) {
    welcomeEl.textContent = `Welcome, ${displayUsername(currentUser)}`;
  }

  if (localStorage.getItem('quiver_hero_dismissed') === '1') {
    document.getElementById('heroBanner')?.classList.add('hidden');
  }

  renderNav('repo', currentUser, {
    onNewSubject: openCreateSubjectModal,
    onSearch: handleGlobalSearch,
    searchPlaceholder: 'Search subjects, sources, quizzes, reviewers...',
  });

  wireModalClosers();
  wireEvents();

  await Promise.all([loadSubjects(), loadFsrsSidebar()]);

  if (new URLSearchParams(window.location.search).get('create') === 'subject') {
    openCreateSubjectModal();
  }
}

async function loadSubjects() {
  const { data: rows, error } = await supabase
    .from('subjects')
    .select('id, owner_id, title, description, created_at, updated_at, subject_members!inner(role, user_id)')
    .eq('subject_members.user_id', currentUser.id)
    .order('created_at', { ascending: false });

  if (error) {
    toast(error.message || 'Failed to load subjects', 'error');
    return;
  }

  subjects = (rows || []).map((r) => ({
    ...r,
    myRole: r.subject_members?.[0]?.role || 'viewer',
  }));

  if (!subjects.length) {
    activeSubjectId = null;
    renderSubjects();
    document.getElementById('emptySubjectState').classList.remove('hidden');
    document.getElementById('activeSubjectPanel').classList.add('hidden');
    return;
  }

  document.getElementById('emptySubjectState').classList.add('hidden');
  document.getElementById('activeSubjectPanel').classList.remove('hidden');

  if (!activeSubjectId || !subjects.some((s) => s.id === activeSubjectId)) {
    activeSubjectId = subjects[0].id;
  }
  renderSubjects();
  await loadSubjectWorkspace(activeSubjectId);
}

function renderSubjects() {
  const shelf = document.getElementById('subjectsShelf');
  const filtered = subjects.filter((s) => matchesSearch([s.title, s.description]));

  if (!subjects.length) {
    shelf.innerHTML = '';
    return;
  }

  if (!filtered.length) {
    shelf.innerHTML = '<p class="text-mute" style="font-size:0.85rem;">No subjects match your search.</p>';
    return;
  }

  shelf.innerHTML = filtered
    .map((s) => {
      const pal = paletteFor(s.title);
      const initials = getInitials(s.title);
      const isActive = s.id === activeSubjectId;
      const editable = s.myRole === 'owner' || s.myRole === 'editor';
      const ts = formatRelative(s.updated_at || s.created_at);

      return `
        <article class="thumb-card ${isActive ? 'active' : ''}" data-subject-id="${esc(s.id)}" tabindex="0" role="button" aria-pressed="${isActive ? 'true' : 'false'}">
          <div class="thumb-cover" style="background:${pal.bg};">
            <div class="thumb-cover-art">
              <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="${pal.accent}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>
              </svg>
              <span style="font-size:1.1rem;font-weight:700;letter-spacing:0.04em;color:#fff;">${esc(initials)}</span>
            </div>
            <div class="thumb-hover-actions">
              <span class="btn btn-primary btn-sm">Open</span>
              ${editable ? `<button class="btn btn-sm" data-card-edit-subject="${esc(s.id)}" type="button">Edit</button>` : ''}
            </div>
          </div>
          <div class="thumb-meta">
            <div class="thumb-badge-row">
              <span class="thumb-pill">${esc(s.myRole)}</span>
              ${editable ? `<button class="thumb-inline-btn" data-card-edit-subject="${esc(s.id)}" type="button" title="Edit subject">&#8942;</button>` : ''}
            </div>
            <div class="thumb-title">${esc(s.title)}</div>
            <div class="thumb-sub">Modified ${esc(ts)}</div>
          </div>
        </article>
      `;
    })
    .join('');

  shelf.querySelectorAll('[data-card-edit-subject]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const subj = subjects.find((s) => s.id === btn.dataset.cardEditSubject);
      openEditSubjectModal(subj);
    });
  });

  shelf.querySelectorAll('[data-subject-id]').forEach((card) => {
    const activate = async () => {
      activeSubjectId = card.dataset.subjectId;
      selectedTopicId = null;
      renderSubjects();
      await loadSubjectWorkspace(activeSubjectId);
      document.getElementById('activeSubjectPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    card.addEventListener('click', activate);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate();
      }
    });
  });
}

async function loadSubjectWorkspace(subjectId) {
  const subj = subjects.find((s) => s.id === subjectId);
  if (!subj) return;
  activeRole = subj.myRole;

  document.getElementById('subjectTitle').textContent = subj.title;
  document.getElementById('subjectDesc').textContent = subj.description || 'No description';
  document.getElementById('subjectRoleBadge').textContent = activeRole;

  const editable = canEdit();
  document.getElementById('editSubjectBtn').classList.toggle('hidden', !editable);
  document.getElementById('deleteSubjectBtn').classList.toggle('hidden', activeRole !== 'owner');
  document.getElementById('newTopicBtn').classList.toggle('hidden', !editable);
  document.getElementById('uploadSourceBtn').classList.toggle('hidden', !editable);
  document.getElementById('importQuizBtn').classList.toggle('hidden', !editable);
  document.getElementById('newQuizBtn').classList.toggle('hidden', !editable);
  document.getElementById('newReviewerBtn').classList.toggle('hidden', !editable);

  const [tRes, sRes, qRes, rRes] = await Promise.all([
    supabase.from('topics').select('*').eq('subject_id', subjectId).order('sort_order').order('created_at'),
    supabase.from('sources').select('*').eq('subject_id', subjectId).order('created_at', { ascending: false }),
    supabase.from('quizzes').select('*').eq('subject_id', subjectId).order('updated_at', { ascending: false }),
    supabase.from('reviewers').select('*').eq('subject_id', subjectId).order('updated_at', { ascending: false }),
  ]);

  topics = tRes.data || [];
  sources = sRes.data || [];
  quizzes = qRes.data || [];
  reviewers = rRes.data || [];

  renderTopics();
  renderSources();
  renderQuizzes();
  renderReviewers();
}

function renderTopics() {
  const bar = document.getElementById('topicsBar');
  const allPill = `<button class="topic-pill ${!selectedTopicId ? 'active' : ''}" data-topic-filter="" type="button">All Topics</button>`;
  const topicPills = topics
    .map(
      (t) => `
      <span class="topic-pill ${selectedTopicId === t.id ? 'active' : ''}">
        <button style="background:none;border:none;padding:0;color:inherit;font-weight:inherit;" data-topic-filter="${esc(t.id)}" type="button">${esc(t.title)}</button>
        ${canEdit() ? `<button style="background:none;border:none;padding:0 0 0 4px;color:var(--danger);font-size:0.8rem;" data-del-topic="${esc(t.id)}" title="Delete topic" type="button">&times;</button>` : ''}
      </span>
    `
    )
    .join('');
  bar.innerHTML = allPill + topicPills;

  bar.querySelectorAll('[data-topic-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedTopicId = btn.dataset.topicFilter || null;
      renderTopics();
      renderSources();
      renderQuizzes();
      renderReviewers();
    });
  });

  bar.querySelectorAll('[data-del-topic]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.delTopic;
      if (!confirm('Delete this topic? Items will remain in the subject.')) return;
      const { error } = await supabase.from('topics').delete().eq('id', id);
      if (error) return toast(error.message, 'error');
      if (selectedTopicId === id) selectedTopicId = null;
      toast('Topic deleted', 'info');
      await loadSubjectWorkspace(activeSubjectId);
    });
  });
}

function filterByTopic(rows) {
  if (!selectedTopicId) return rows;
  return rows.filter((r) => r.topic_id === selectedTopicId);
}

function renderSources() {
  const grid = document.getElementById('sourcesGrid');
  const list = filterByTopic(sources).filter((s) => matchesSearch([s.filename]));
  if (!list.length) {
    grid.innerHTML = `<p class="text-mute" style="font-size:0.86rem;">${searchQuery ? 'No matching sources.' : 'No sources uploaded yet.'}</p>`;
    return;
  }
  grid.innerHTML = list
    .map((s) => {
      const badge = getFileBadge(s.filename);
      return `
        <article class="thumb-card" style="cursor:default;">
          <div class="thumb-cover">
            <div class="thumb-cover-art">
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="${badge.fg}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/>
                <polyline points="14 2 14 8 20 8"/>
              </svg>
              <span style="padding:3px 9px;border-radius:6px;font-size:0.74rem;font-weight:700;background:${badge.bg};color:${badge.fg};border:1px solid ${badge.border};">${esc(badge.ext)}</span>
            </div>
            ${
              canEdit()
                ? `<div class="thumb-hover-actions">
                     <button class="btn btn-danger btn-sm" data-del-source="${esc(s.id)}" data-storage-path="${esc(s.storage_path)}" type="button">Delete</button>
                   </div>`
                : ''
            }
          </div>
          <div class="thumb-meta">
            <div class="thumb-badge-row">
              <span class="thumb-pill">${esc(s.page_count)} pg</span>
              ${canEdit() ? `<button class="thumb-inline-btn danger" data-del-source="${esc(s.id)}" data-storage-path="${esc(s.storage_path)}" type="button">Delete</button>` : ''}
            </div>
            <div class="thumb-title" title="${esc(s.filename)}">${esc(s.filename)}</div>
            <div class="thumb-sub">Uploaded ${esc(formatRelative(s.created_at))}</div>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-del-source]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Delete this source and its extracted pages/chunks?')) return;
      const id = btn.dataset.delSource;
      const storagePath = btn.dataset.storagePath;
      if (storagePath) {
        await supabase.storage.from('sources').remove([storagePath]);
      }
      const { error } = await supabase.from('sources').delete().eq('id', id);
      if (error) return toast(error.message, 'error');
      toast('Source deleted', 'info');
      await loadSubjectWorkspace(activeSubjectId);
    });
  });
}

function renderQuizzes() {
  const grid = document.getElementById('quizzesGrid');
  const list = filterByTopic(quizzes).filter((q) => matchesSearch([q.title, q.description]));
  if (!list.length) {
    grid.innerHTML = `<p class="text-mute" style="font-size:0.86rem;">${searchQuery ? 'No matching quizzes.' : 'No quizzes yet.'}</p>`;
    return;
  }
  grid.innerHTML = list
    .map(
      (q) => `
      <article class="thumb-card" style="cursor:default;">
        <div class="thumb-cover" style="background:linear-gradient(135deg, rgba(51, 102, 255, 0.16), rgba(17, 20, 28, 0.94));">
          <div class="thumb-cover-art">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/>
              <line x1="12" y1="17" x2="12.01" y2="17"/>
            </svg>
            <span style="font-size:0.74rem;font-weight:600;color:var(--text-secondary);">Quiz v${esc(q.format_version || 2)}</span>
          </div>
          <div class="thumb-hover-actions" style="flex-wrap:wrap;padding:12px;">
            ${canEdit() ? `<a class="btn btn-sm" href="/maker.html?quizId=${esc(q.id)}">Maker</a>` : ''}
            <a class="btn btn-primary btn-sm" href="/taker.html?quizId=${esc(q.id)}">Take</a>
          </div>
        </div>
        <div class="thumb-meta">
          <div class="thumb-badge-row">
            <span class="thumb-pill">v${esc(q.format_version || 2)}</span>
            <div style="display:flex;gap:2px;">
              ${canEdit() ? `<button class="thumb-inline-btn" data-export-quiz="${esc(q.id)}" type="button">Export</button>` : ''}
              ${canEdit() ? `<button class="thumb-inline-btn danger" data-del-quiz="${esc(q.id)}" type="button">Delete</button>` : ''}
            </div>
          </div>
          <div class="thumb-title" title="${esc(q.title)}">${esc(q.title)}</div>
          <div class="thumb-sub">Updated ${esc(formatRelative(q.updated_at))}</div>
        </div>
      </article>
    `
    )
    .join('');

  grid.querySelectorAll('[data-export-quiz]').forEach((btn) => {
    btn.addEventListener('click', () => exportQuizV2(btn.dataset.exportQuiz));
  });

  grid.querySelectorAll('[data-del-quiz]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Delete this quiz and all its questions?')) return;
      const { error } = await supabase.from('quizzes').delete().eq('id', btn.dataset.delQuiz);
      if (error) return toast(error.message, 'error');
      toast('Quiz deleted', 'info');
      await loadSubjectWorkspace(activeSubjectId);
    });
  });
}

async function exportQuizV2(quizId) {
  try {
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
        .sort((a, b) => a.sort_order - b.sort_order)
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

    const payload = {
      formatVersion: '2',
      title: qRes.data.title,
      description: qRes.data.description || '',
      sections,
      questions,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${qRes.data.title.replace(/[^a-z0-9_-]/gi, '_') || 'quiz'}.v2.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Exported Quiz v2 JSON', 'success');
  } catch (err) {
    toast(err?.message || 'Export failed', 'error');
  }
}

function renderReviewers() {
  const grid = document.getElementById('reviewersGrid');
  const list = filterByTopic(reviewers).filter((r) => matchesSearch([r.title, r.mode]));
  if (!list.length) {
    grid.innerHTML = `<p class="text-mute" style="font-size:0.86rem;">${searchQuery ? 'No matching reviewers.' : 'No reviewers yet.'}</p>`;
    return;
  }
  grid.innerHTML = list
    .map(
      (r) => `
      <article class="thumb-card" style="cursor:default;">
        <div class="thumb-cover" style="background:linear-gradient(135deg, rgba(124, 92, 255, 0.2), rgba(17, 20, 28, 0.94));">
          <div class="thumb-cover-art">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#c4b5fd" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2"/>
              <path d="M3 9h18"/>
              <path d="M9 21V9"/>
            </svg>
            <span style="font-size:0.74rem;font-weight:600;color:#c4b5fd;">${esc(r.mode)}</span>
          </div>
          <div class="thumb-hover-actions">
            <a class="btn btn-violet btn-sm" href="/reviewer.html?reviewerId=${esc(r.id)}">Open Studio</a>
            ${canEdit() ? `<button class="btn btn-danger btn-sm" data-del-reviewer="${esc(r.id)}" type="button">Delete</button>` : ''}
          </div>
        </div>
        <div class="thumb-meta">
          <div class="thumb-badge-row">
            <span class="thumb-pill">${esc(r.mode)}</span>
            ${canEdit() ? `<button class="thumb-inline-btn danger" data-del-reviewer="${esc(r.id)}" type="button">Delete</button>` : ''}
          </div>
          <div class="thumb-title" title="${esc(r.title)}">${esc(r.title)}</div>
          <div class="thumb-sub">Updated ${esc(formatRelative(r.updated_at))}</div>
        </div>
      </article>
    `
    )
    .join('');

  grid.querySelectorAll('[data-del-reviewer]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Delete this reviewer?')) return;
      const { error } = await supabase.from('reviewers').delete().eq('id', btn.dataset.delReviewer);
      if (error) return toast(error.message, 'error');
      toast('Reviewer deleted', 'info');
      await loadSubjectWorkspace(activeSubjectId);
    });
  });
}

async function loadFsrsSidebar() {
  const nowIso = new Date().toISOString();
  const [mRes, schedRes] = await Promise.all([
    supabase
      .from('user_question_mastery')
      .select('question_id, times_seen, times_correct, times_wrong, fsrs_stability, next_review_at, suggest_retire, retired_by_user, questions(id, target_term, quiz_id, quizzes(title))')
      .eq('user_id', currentUser.id)
      .eq('retired_by_user', false)
      .order('next_review_at', { ascending: true, nullsFirst: true })
      .limit(100),
    supabase
      .from('study_schedule_items')
      .select('id, subject_id, quiz_id, scheduled_for, reason, status')
      .eq('user_id', currentUser.id)
      .eq('status', 'pending')
      .order('scheduled_for', { ascending: true })
      .limit(20),
  ]);

  const mastery = mRes.data || [];
  const dueItems = mastery.filter((m) => !m.next_review_at || m.next_review_at <= nowIso);
  const totalSeen = mastery.reduce((acc, m) => acc + (m.times_seen || 0), 0);
  const totalCorrect = mastery.reduce((acc, m) => acc + (m.times_correct || 0), 0);
  const retireCount = mastery.filter((m) => m.suggest_retire).length;

  document.getElementById('statDueCount').textContent = String(dueItems.length);
  document.getElementById('statTrackedCount').textContent = String(mastery.length);
  document.getElementById('statAccuracy').textContent = totalSeen ? `${Math.round((totalCorrect / totalSeen) * 100)}%` : '—';
  document.getElementById('statRetireCount').textContent = String(retireCount);

  const dueList = document.getElementById('fsrsDueList');
  if (!dueItems.length) {
    dueList.innerHTML = '<p class="text-mute" style="font-size:0.82rem;">All caught up!</p>';
  } else {
    dueList.innerHTML = dueItems
      .slice(0, 6)
      .map((m) => {
        const q = m.questions || {};
        const quizTitle = q.quizzes?.title || 'Quiz';
        return `
          <div class="stat-box">
            <div class="row-between">
              <strong style="font-size:0.84rem;">${esc(q.target_term || 'Concept')}</strong>
              <span class="badge badge-amber">S:${Number(m.fsrs_stability || 1).toFixed(1)}d</span>
            </div>
            <div class="row-between" style="margin-top:6px;">
              <span class="text-mute" style="font-size:0.75rem;">${esc(quizTitle)}</span>
              ${q.quiz_id ? `<a style="font-size:0.76rem;font-weight:600;color:var(--accent);" href="/taker.html?quizId=${esc(q.quiz_id)}">Review &rarr;</a>` : ''}
            </div>
          </div>
        `;
      })
      .join('');
  }

  const schedList = document.getElementById('scheduleList');
  const sched = schedRes.data || [];
  if (!sched.length) {
    schedList.innerHTML = '<p class="text-mute" style="font-size:0.82rem;">No scheduled reviews.</p>';
  } else {
    schedList.innerHTML = sched
      .map(
        (item) => `
        <div class="stat-box">
          <div style="font-size:0.84rem;font-weight:600;">${esc(item.reason)}</div>
          <div class="row-between" style="margin-top:6px;">
            <span class="text-mute" style="font-size:0.74rem;">${esc(new Date(item.scheduled_for).toLocaleDateString())}</span>
            <div style="display:flex;gap:4px;">
              <button class="btn btn-ghost btn-sm" data-sched-done="${esc(item.id)}" type="button">Done</button>
              <button class="btn btn-ghost btn-sm" data-sched-dismiss="${esc(item.id)}" type="button">&times;</button>
            </div>
          </div>
        </div>
      `
      )
      .join('');

    schedList.querySelectorAll('[data-sched-done]').forEach((btn) => {
      btn.addEventListener('click', () => updateScheduleStatus(btn.dataset.schedDone, 'completed'));
    });
    schedList.querySelectorAll('[data-sched-dismiss]').forEach((btn) => {
      btn.addEventListener('click', () => updateScheduleStatus(btn.dataset.schedDismiss, 'dismissed'));
    });
  }
}

async function updateScheduleStatus(id, status) {
  const { error } = await supabase.from('study_schedule_items').update({ status }).eq('id', id);
  if (error) return toast(error.message, 'error');
  await loadFsrsSidebar();
}

function openQuickCreate(kind) {
  quickCreateKind = kind;
  const titleEl = document.getElementById('quickCreateTitle');
  const lbl1 = document.getElementById('quickCreateLabel1');
  const inp1 = document.getElementById('quickCreateInput1');
  const grp2 = document.getElementById('quickCreateGroup2');
  const lbl2 = document.getElementById('quickCreateLabel2');
  const inp2 = document.getElementById('quickCreateInput2');
  const selGrp = document.getElementById('quickCreateSelectGroup');
  const selLbl = document.getElementById('quickCreateSelectLabel');
  const sel = document.getElementById('quickCreateSelect');

  inp1.value = '';
  inp2.value = '';
  grp2.classList.add('hidden');
  selGrp.classList.add('hidden');

  if (kind === 'topic') {
    titleEl.textContent = 'New Topic';
    lbl1.textContent = 'Topic Title';
    inp1.placeholder = 'e.g. Week 3: Stereochemistry';
  } else if (kind === 'quiz') {
    titleEl.textContent = 'New Quiz';
    lbl1.textContent = 'Quiz Title';
    inp1.placeholder = 'e.g. Midterm Practice Set';
    grp2.classList.remove('hidden');
    lbl2.textContent = 'Description (optional)';
    inp2.placeholder = 'Chapters 1-4';
  } else if (kind === 'reviewer') {
    titleEl.textContent = 'New Reviewer';
    lbl1.textContent = 'Reviewer Title';
    inp1.placeholder = 'e.g. Final Exam Cheat Sheet';
    selGrp.classList.remove('hidden');
    selLbl.textContent = 'Mode';
    sel.innerHTML = `
      <option value="canvas">Canvas</option>
      <option value="flashcards">Flashcards</option>
      <option value="printable_exam">Printable Exam</option>
    `;
  } else if (kind === 'schedule') {
    titleEl.textContent = 'Schedule Study Session';
    lbl1.textContent = 'Study Goal / Reason';
    inp1.placeholder = 'e.g. Review Tier 2 missed questions';
    grp2.classList.remove('hidden');
    lbl2.textContent = 'Days from now (default 1)';
    inp2.placeholder = '1';
  }
  openModal('quickCreateModal');
  inp1.focus();
}

async function openMembersModal() {
  if (!activeSubjectId) return;
  openModal('membersModal');
  await refreshMembersList();
}

async function refreshMembersList() {
  const list = document.getElementById('membersList');
  list.innerHTML = '<p class="text-mute" style="font-size:0.84rem;">Loading members...</p>';
  const { data, error } = await supabase.rpc('list_subject_members', { p_subject_id: activeSubjectId });
  if (error) {
    list.innerHTML = `<p class="text-danger" style="font-size:0.84rem;">${esc(error.message)}</p>`;
    return;
  }
  list.innerHTML = (data || [])
    .map(
      (m) => `
      <div class="stat-box row-between">
        <div>
          <div style="font-size:0.86rem;font-weight:600;">${esc(m.display_name || m.email)}</div>
          <div class="text-mute" style="font-size:0.74rem;">${esc(m.email)}</div>
        </div>
        <span class="badge ${m.role === 'owner' ? 'badge-amber' : ''}">${esc(m.role)}</span>
      </div>
    `
    )
    .join('');
}

function wireEvents() {
  document.getElementById('heroDismissBtn')?.addEventListener('click', () => {
    document.getElementById('heroBanner')?.classList.add('hidden');
    localStorage.setItem('quiver_hero_dismissed', '1');
  });

  document.getElementById('heroStartBtn')?.addEventListener('click', () => {
    if (!subjects.length) {
      openCreateSubjectModal();
    } else {
      document.getElementById('activeSubjectPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  const drawerToggle = document.getElementById('fsrsDrawerToggle');
  const drawerBody = document.getElementById('fsrsDrawerBody');
  drawerToggle?.addEventListener('click', () => {
    const isHidden = drawerBody.classList.toggle('hidden');
    drawerToggle.textContent = isHidden ? 'Show Queue & Plan' : 'Hide Queue & Plan';
  });

  document.getElementById('newSubjectBtn').addEventListener('click', openCreateSubjectModal);
  document.getElementById('emptyNewSubjectBtn').addEventListener('click', openCreateSubjectModal);

  document.getElementById('editSubjectBtn').addEventListener('click', () => {
    const subj = subjects.find((s) => s.id === activeSubjectId);
    openEditSubjectModal(subj);
  });

  document.getElementById('deleteSubjectBtn').addEventListener('click', async () => {
    if (!activeSubjectId || !confirm('Delete this subject and all its sources, quizzes, and reviewers?')) return;
    const { error } = await supabase.from('subjects').delete().eq('id', activeSubjectId);
    if (error) return toast(error.message, 'error');
    toast('Subject deleted', 'info');
    activeSubjectId = null;
    await loadSubjects();
  });

  document.getElementById('subjectForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = document.getElementById('subjectTitleInput').value.trim();
    const description = document.getElementById('subjectDescInput').value.trim();
    if (!title) return;

    if (editingSubjectId) {
      const { error } = await supabase
        .from('subjects')
        .update({ title, description, updated_at: new Date().toISOString() })
        .eq('id', editingSubjectId);
      if (error) return toast(error.message, 'error');
      toast('Subject updated', 'success');
    } else {
      const newId = crypto.randomUUID();
      const { error } = await supabase
        .from('subjects')
        .insert({ id: newId, owner_id: currentUser.id, title, description });
      if (error) return toast(error.message, 'error');
      activeSubjectId = newId;
      await logFeatureEvent('subject_created', newId, { title });
      toast('Subject created', 'success');
    }
    closeModal('subjectModal');
    await loadSubjects();
  });

  document.getElementById('membersBtn').addEventListener('click', openMembersModal);
  document.getElementById('memberInviteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = document.getElementById('memberEmailInput').value.trim();
    const role = document.getElementById('memberRoleSelect').value;
    if (!raw || !activeSubjectId) return;
    const email = usernameToEmail(raw);
    const { error } = await supabase.rpc('upsert_subject_member', {
      p_subject_id: activeSubjectId,
      p_email: email,
      p_role: role,
    });
    if (error) return toast(error.message, 'error');
    document.getElementById('memberEmailInput').value = '';
    toast('Member updated', 'success');
    await refreshMembersList();
  });

  document.getElementById('newTopicBtn').addEventListener('click', () => openQuickCreate('topic'));
  document.getElementById('newQuizBtn').addEventListener('click', () => openQuickCreate('quiz'));
  document.getElementById('newReviewerBtn').addEventListener('click', () => openQuickCreate('reviewer'));
  document.getElementById('addScheduleBtn').addEventListener('click', () => {
    if (!activeSubjectId) return toast('Create or select a subject first', 'info');
    openQuickCreate('schedule');
  });

  document.getElementById('quickCreateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const val1 = document.getElementById('quickCreateInput1').value.trim();
    const val2 = document.getElementById('quickCreateInput2').value.trim();
    const selVal = document.getElementById('quickCreateSelect').value;
    if (!val1 || !activeSubjectId) return;

    try {
      if (quickCreateKind === 'topic') {
        const { error } = await supabase.from('topics').insert({
          subject_id: activeSubjectId,
          title: val1,
          sort_order: topics.length,
        });
        if (error) throw error;
        toast('Topic added', 'success');
      } else if (quickCreateKind === 'quiz') {
        const { error } = await supabase.from('quizzes').insert({
          subject_id: activeSubjectId,
          topic_id: selectedTopicId,
          owner_id: currentUser.id,
          title: val1,
          description: val2 || null,
        });
        if (error) throw error;
        toast('Quiz created', 'success');
      } else if (quickCreateKind === 'reviewer') {
        const { error } = await supabase.from('reviewers').insert({
          subject_id: activeSubjectId,
          topic_id: selectedTopicId,
          owner_id: currentUser.id,
          title: val1,
          mode: selVal || 'canvas',
        });
        if (error) throw error;
        toast('Reviewer created', 'success');
      } else if (quickCreateKind === 'schedule') {
        if (val2 && !/^\d+$/.test(val2)) {
          toast('Enter a whole number of days (0 or more).', 'error');
          return;
        }
        const days = val2 ? Number(val2) : 1;
        const target = new Date(Date.now() + days * 86400000).toISOString();
        const { error } = await supabase.from('study_schedule_items').insert({
          user_id: currentUser.id,
          subject_id: activeSubjectId,
          scheduled_for: target,
          reason: val1,
        });
        if (error) throw error;
        toast('Study session scheduled', 'success');
        closeModal('quickCreateModal');
        await loadFsrsSidebar();
        return;
      }

      closeModal('quickCreateModal');
      await loadSubjectWorkspace(activeSubjectId);
    } catch (err) {
      toast(err?.message || 'Failed to save', 'error');
    }
  });

  // Source upload
  const fileInput = document.getElementById('sourceFileInput');
  document.getElementById('uploadSourceBtn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file || !activeSubjectId) return;

    const box = document.getElementById('ingestProgressBox');
    const txt = document.getElementById('ingestProgressText');
    const pct = document.getElementById('ingestProgressPct');
    const bar = document.getElementById('ingestProgressBar');
    box.classList.remove('hidden');

    try {
      const res = await ingestSourceFile({
        supabase,
        userId: currentUser.id,
        subjectId: activeSubjectId,
        topicId: selectedTopicId,
        file,
        onProgress: ({ percent, detail }) => {
          txt.textContent = detail || 'Processing...';
          pct.textContent = `${percent}%`;
          bar.style.width = `${percent}%`;
        },
      });
      await logFeatureEvent('source_ingested', activeSubjectId, {
        sourceId: res.sourceId,
        pageCount: res.pageCount,
        chunkCount: res.chunkCount,
      });
      toast(`Ingested ${file.name} (${res.pageCount} pages, ${res.chunkCount} chunks)`, 'success');
      await loadSubjectWorkspace(activeSubjectId);
    } catch (err) {
      toast(err?.message || 'Source upload failed', 'error');
    } finally {
      setTimeout(() => box.classList.add('hidden'), 1200);
    }
  });

  // Import v2 JSON
  const importInput = document.getElementById('importQuizInput');
  document.getElementById('importQuizBtn').addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file || !activeSubjectId) return;

    try {
      const payload = JSON.parse(await file.text());
      if (payload && typeof payload === 'object' && typeof payload.title === 'string') {
        const baseTitle = payload.title.trim() || 'Imported Quiz';
        const existingTitles = new Set(
          quizzes.map((q) => String(q.title || '').trim().toLowerCase())
        );
        if (existingTitles.has(baseTitle.toLowerCase())) {
          let candidate = `${baseTitle} (Imported)`;
          let counter = 2;
          while (existingTitles.has(candidate.toLowerCase())) {
            candidate = `${baseTitle} (Imported ${counter})`;
            counter += 1;
          }
          payload.title = candidate;
        }
      }
      const { error } = await supabase.rpc('import_quiz', {
        p_subject_id: activeSubjectId,
        p_payload: payload,
      });
      if (error) throw error;
      toast('Imported quiz v2 JSON!', 'success');
      await loadSubjectWorkspace(activeSubjectId);
    } catch (err) {
      toast(err?.message || 'Import failed', 'error');
    }
  });
}

init();
