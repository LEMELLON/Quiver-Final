import {
  getSupabase,
  requireAuth,
  usernameToEmail,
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

function canEdit() {
  return activeRole === 'owner' || activeRole === 'editor';
}

function wireModalClosers() {
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
}

async function init() {
  currentUser = await requireAuth();
  if (!currentUser) return;
  supabase = await getSupabase();
  renderNav('repo', currentUser);
  wireModalClosers();
  wireEvents();

  await Promise.all([loadSubjects(), loadFsrsSidebar()]);
}

async function loadSubjects() {
  const { data: rows, error } = await supabase
    .from('subjects')
    .select('id, owner_id, title, description, created_at, subject_members!inner(role, user_id)')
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
  const list = document.getElementById('subjectsList');
  if (!subjects.length) {
    list.innerHTML = '<p class="text-mute" style="font-size:0.84rem;">No subjects yet.</p>';
    return;
  }
  list.innerHTML = subjects
    .map(
      (s) => `
      <button class="subject-item ${s.id === activeSubjectId ? 'active' : ''}" data-subject-id="${esc(s.id)}" type="button">
        <div class="row-between">
          <strong style="font-size:0.9rem;">${esc(s.title)}</strong>
          <span class="badge">${esc(s.myRole)}</span>
        </div>
        ${s.description ? `<div class="text-mute" style="font-size:0.76rem;margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(s.description)}</div>` : ''}
      </button>
    `
    )
    .join('');

  list.querySelectorAll('[data-subject-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      activeSubjectId = btn.dataset.subjectId;
      selectedTopicId = null;
      renderSubjects();
      await loadSubjectWorkspace(activeSubjectId);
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
        <button style="background:none;border:none;padding:0;color:inherit;" data-topic-filter="${esc(t.id)}" type="button">${esc(t.title)}</button>
        ${canEdit() ? `<button style="background:none;border:none;padding:0 0 0 4px;color:var(--danger);font-size:0.75rem;" data-del-topic="${esc(t.id)}" title="Delete topic" type="button">&times;</button>` : ''}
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
  const list = filterByTopic(sources);
  if (!list.length) {
    grid.innerHTML = '<p class="text-mute" style="font-size:0.86rem;">No sources uploaded yet.</p>';
    return;
  }
  grid.innerHTML = list
    .map(
      (s) => `
      <div class="item-card">
        <div class="row-between">
          <strong style="font-size:0.92rem;word-break:break-word;">${esc(s.filename)}</strong>
          <span class="badge">${esc(s.page_count)} pg</span>
        </div>
        <div class="text-mute" style="font-size:0.76rem;">Uploaded ${esc(formatRelative(s.created_at))}</div>
        <div class="item-card-actions">
          ${canEdit() ? `<button class="btn btn-danger btn-sm" data-del-source="${esc(s.id)}" data-storage-path="${esc(s.storage_path)}" type="button">Delete</button>` : ''}
        </div>
      </div>
    `
    )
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
  const list = filterByTopic(quizzes);
  if (!list.length) {
    grid.innerHTML = '<p class="text-mute" style="font-size:0.86rem;">No quizzes yet.</p>';
    return;
  }
  grid.innerHTML = list
    .map(
      (q) => `
      <div class="item-card">
        <div class="row-between">
          <strong style="font-size:0.95rem;">${esc(q.title)}</strong>
          <span class="badge badge-amber">v${esc(q.format_version || 2)}</span>
        </div>
        ${q.description ? `<p class="text-mute" style="margin:0;font-size:0.8rem;">${esc(q.description)}</p>` : ''}
        <div class="text-mute" style="font-size:0.75rem;">Updated ${esc(formatRelative(q.updated_at))}</div>
        <div class="item-card-actions">
          <a class="btn btn-primary btn-sm" href="/taker.html?quizId=${esc(q.id)}">Take</a>
          ${canEdit() ? `<a class="btn btn-sm" href="/maker.html?quizId=${esc(q.id)}">Edit</a>` : ''}
          <a class="btn btn-violet btn-sm" href="/live.html?hostQuizId=${esc(q.id)}">Host Live</a>
          ${canEdit() ? `<button class="btn btn-ghost btn-sm" data-export-quiz="${esc(q.id)}" type="button">Export v2</button>` : ''}
          ${canEdit() ? `<button class="btn btn-danger btn-sm" data-del-quiz="${esc(q.id)}" type="button">Delete</button>` : ''}
        </div>
      </div>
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
  const list = filterByTopic(reviewers);
  if (!list.length) {
    grid.innerHTML = '<p class="text-mute" style="font-size:0.86rem;">No reviewers yet.</p>';
    return;
  }
  grid.innerHTML = list
    .map(
      (r) => `
      <div class="item-card">
        <div class="row-between">
          <strong style="font-size:0.95rem;">${esc(r.title)}</strong>
          <span class="badge badge-violet">${esc(r.mode)}</span>
        </div>
        <div class="text-mute" style="font-size:0.75rem;">Updated ${esc(formatRelative(r.updated_at))}</div>
        <div class="item-card-actions">
          <a class="btn btn-violet btn-sm" href="/reviewer.html?reviewerId=${esc(r.id)}">Open Studio</a>
          ${canEdit() ? `<button class="btn btn-danger btn-sm" data-del-reviewer="${esc(r.id)}" type="button">Delete</button>` : ''}
        </div>
      </div>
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
              <strong style="font-size:0.82rem;">${esc(q.target_term || 'Concept')}</strong>
              <span class="badge badge-amber">S:${Number(m.fsrs_stability || 1).toFixed(1)}d</span>
            </div>
            <div class="row-between" style="margin-top:6px;">
              <span class="text-mute" style="font-size:0.74rem;">${esc(quizTitle)}</span>
              ${q.quiz_id ? `<a class="text-amber font-mono" style="font-size:0.72rem;" href="/taker.html?quizId=${esc(q.quiz_id)}">Review &rarr;</a>` : ''}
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
          <div style="font-size:0.82rem;font-weight:600;">${esc(item.reason)}</div>
          <div class="row-between" style="margin-top:6px;">
            <span class="text-mute" style="font-size:0.72rem;">${esc(new Date(item.scheduled_for).toLocaleDateString())}</span>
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
  const openCreateSubject = () => {
    editingSubjectId = null;
    document.getElementById('subjectModalTitle').textContent = 'New Subject';
    document.getElementById('subjectTitleInput').value = '';
    document.getElementById('subjectDescInput').value = '';
    openModal('subjectModal');
  };

  document.getElementById('newSubjectBtn').addEventListener('click', openCreateSubject);
  document.getElementById('emptyNewSubjectBtn').addEventListener('click', openCreateSubject);

  document.getElementById('editSubjectBtn').addEventListener('click', () => {
    const subj = subjects.find((s) => s.id === activeSubjectId);
    if (!subj) return;
    editingSubjectId = subj.id;
    document.getElementById('subjectModalTitle').textContent = 'Edit Subject';
    document.getElementById('subjectTitleInput').value = subj.title;
    document.getElementById('subjectDescInput').value = subj.description || '';
    openModal('subjectModal');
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
        const days = Math.max(0, Math.trunc(Number(val2) || 1));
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
