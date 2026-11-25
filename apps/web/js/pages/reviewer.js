import { getSupabase, requireAuth, getAccessToken, logFeatureEvent } from '../supabase.js';
import { esc, getParam, toast, openModal, closeModal, formatRelative, renderNav } from '../ui.js';

const A4_W = 794;
const A4_H = 1123;
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

const state = {
  user: null,
  supabase: null,
  reviewer: null,
  elements: [],
  pages: [0],
  activePage: 0,
  selectedId: null,
  zoom: 0.85,
  quizzes: [],
  quizQuestionsCache: new Map(),
  savedExams: [],
  activeExamId: null,
  saveTimer: null,
};

const $ = (id) => document.getElementById(id);

function setSaveStatus(text) {
  const pill = $('saveStatusPill');
  if (pill) pill.textContent = text;
}

function sanitizeSvg(raw) {
  if (!raw) return '';
  const doc = new DOMParser().parseFromString(String(raw), 'image/svg+xml');
  const svg = doc.querySelector('svg');
  if (!svg) return '';
  svg.querySelectorAll('script, foreignObject, iframe, object, embed').forEach((n) => n.remove());
  svg.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.toLowerCase().startsWith('on') || attr.value.trim().toLowerCase().startsWith('javascript:')) {
        el.removeAttribute(attr.name);
      }
    }
  });
  return svg.outerHTML;
}

async function init() {
  state.user = await requireAuth();
  if (!state.user) return;
  renderNav('reviewer', state.user);
  state.supabase = await getSupabase();

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  const reviewerId = getParam('reviewerId');
  if (!reviewerId) {
    await initPickerView();
  } else {
    await initStudioView(reviewerId);
  }
}

/* ======================== PICKER VIEW ======================== */
async function initPickerView() {
  $('pickerView').classList.remove('hidden');

  const [{ data: subjects, error: subErr }, { data: reviewers, error: revErr }] = await Promise.all([
    state.supabase.from('subjects').select('id, title').order('title'),
    state.supabase
      .from('reviewers')
      .select('id, title, mode, updated_at, subject_id, subjects(title)')
      .order('updated_at', { ascending: false }),
  ]);

  if (subErr) toast(subErr.message, 'error');
  if (revErr) toast(revErr.message, 'error');

  const subSelect = $('newReviewerSubject');
  if (subjects?.length) {
    subSelect.innerHTML = subjects
      .map((s) => `<option value="${esc(s.id)}">${esc(s.title)}</option>`)
      .join('');
  } else {
    subSelect.innerHTML = '<option value="">No subjects found — create one in Repository</option>';
    $('createReviewerBtn').disabled = true;
  }

  const list = reviewers || [];
  $('reviewerCountBadge').textContent = `${list.length} reviewer${list.length === 1 ? '' : 's'}`;
  const grid = $('reviewerCardsGrid');
  if (!list.length) {
    grid.innerHTML = '<div class="card text-mute">No reviewers yet. Create one on the left to start designing.</div>';
  } else {
    grid.innerHTML = list
      .map(
        (r) => `
      <a class="card card-hover reviewer-card" href="/reviewer.html?reviewerId=${encodeURIComponent(r.id)}">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <span class="badge badge-amber">${esc(r.subjects?.title || 'Subject')}</span>
          <span class="badge">${esc(r.mode || 'canvas')}</span>
        </div>
        <h3 class="reviewer-card-title">${esc(r.title)}</h3>
        <div class="reviewer-card-meta">
          <span>Updated ${esc(formatRelative(r.updated_at))}</span>
          <span class="text-amber">Open Studio &rarr;</span>
        </div>
      </a>`
      )
      .join('');
  }

  $('createReviewerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const subjectId = subSelect.value;
    const title = $('newReviewerTitle').value.trim();
    if (!subjectId || !title) return;

    $('createReviewerBtn').disabled = true;
    const { data, error } = await state.supabase
      .from('reviewers')
      .insert({ owner_id: state.user.id, subject_id: subjectId, title, mode: 'canvas' })
      .select('id')
      .single();
    $('createReviewerBtn').disabled = false;

    if (error) {
      toast(error.message, 'error');
      return;
    }
    logFeatureEvent('reviewer_created', subjectId, { reviewer_id: data.id });
    window.location.href = `/reviewer.html?reviewerId=${encodeURIComponent(data.id)}`;
  });
}

/* ======================== STUDIO VIEW ======================== */
async function initStudioView(reviewerId) {
  const { data: reviewer, error: revErr } = await state.supabase
    .from('reviewers')
    .select('id, subject_id, title, mode, revision, subjects(title)')
    .eq('id', reviewerId)
    .single();

  if (revErr || !reviewer) {
    toast(revErr?.message || 'Reviewer not found', 'error');
    setTimeout(() => (window.location.href = '/reviewer.html'), 900);
    return;
  }

  state.reviewer = reviewer;
  $('studioView').classList.remove('hidden');
  $('studioTitleInput').value = reviewer.title;
  $('studioSubjectBadge').textContent = reviewer.subjects?.title || 'Subject';

  const [{ data: elements }, { data: quizzes }] = await Promise.all([
    state.supabase
      .from('reviewer_elements')
      .select('*')
      .eq('reviewer_id', reviewer.id)
      .order('page_index')
      .order('z_index'),
    state.supabase
      .from('quizzes')
      .select('id, title')
      .eq('subject_id', reviewer.subject_id)
      .order('updated_at', { ascending: false }),
  ]);

  state.elements = elements || [];
  state.quizzes = quizzes || [];

  const maxPage = state.elements.reduce((m, el) => Math.max(m, el.page_index || 0), 0);
  state.pages = Array.from({ length: maxPage + 1 }, (_, i) => i);

  bindStudioBar();
  bindPalette();
  bindInspector();
  renderPagesAndCanvas();
  await initExamTab();
}

function bindStudioBar() {
  $('studioTitleInput').addEventListener('change', async (e) => {
    const title = e.target.value.trim();
    if (!title) return;
    setSaveStatus('Saving...');
    const { error } = await state.supabase
      .from('reviewers')
      .update({ title, updated_at: new Date().toISOString() })
      .eq('id', state.reviewer.id);
    if (error) toast(error.message, 'error');
    setSaveStatus(error ? 'Error' : 'Saved');
  });

  $('tabCanvasBtn').addEventListener('click', () => switchTab('canvas'));
  $('tabExamBtn').addEventListener('click', () => switchTab('exam'));
  $('printBtn').addEventListener('click', () => window.print());
}

function switchTab(tab) {
  const isCanvas = tab === 'canvas';
  $('tabCanvasBtn').classList.toggle('active', isCanvas);
  $('tabExamBtn').classList.toggle('active', !isCanvas);
  $('canvasTabPanel').classList.toggle('hidden', !isCanvas);
  $('examTabPanel').classList.toggle('hidden', isCanvas);
}

/* ======================== CANVAS STUDIO ======================== */
function bindPalette() {
  document.querySelectorAll('[data-add-type]').forEach((btn) => {
    btn.addEventListener('click', () => addDefaultElement(btn.dataset.addType));
  });

  $('addPageBtn').addEventListener('click', () => {
    const nextIdx = state.pages.length ? Math.max(...state.pages) + 1 : 0;
    state.pages.push(nextIdx);
    state.activePage = nextIdx;
    renderPagesAndCanvas();
  });

  document.querySelectorAll('.zoom-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.zoom = Number(btn.dataset.zoom) || 0.85;
      renderCanvasPages();
    });
  });

  $('openImportQBtn').addEventListener('click', openImportQuestionModal);
  $('openAiDiagramBtn').addEventListener('click', () => openModal('aiDiagramModal'));
  $('aiDiagramForm').addEventListener('submit', handleGenerateAiDiagram);
}

function defaultPayloadFor(type) {
  switch (type) {
    case 'text':
      return { w: 280, h: 90, payload: { title: 'Heading', body: 'Double-click or use Inspector to edit text.' }, style: { bg: 'transparent', color: '#111827', fontSize: 15 } };
    case 'keypoint':
      return { w: 320, h: 140, payload: { title: 'Key Concept', body: 'Summarize the core definition or takeaway here.' }, style: { bg: '#fef9c3', color: '#1f2937', fontSize: 14 } };
    case 'flashcard':
      return { w: 300, h: 170, payload: { front: 'Front: Term or Question', back: 'Back: Definition or Answer' }, style: { bg: '#f5f3ff', color: '#1e1b4b', fontSize: 14 } };
    case 'shape':
      return { w: 180, h: 110, payload: { shape_kind: 'rect', label: '' }, style: { bg: '#e2e8f0', color: '#0f172a', fontSize: 14 } };
    default:
      return { w: 320, h: 180, payload: {}, style: { bg: '#ffffff', color: '#111827', fontSize: 14 } };
  }
}

async function addDefaultElement(type, extra = {}) {
  const def = defaultPayloadFor(type);
  const maxZ = state.elements.reduce((m, e) => Math.max(m, e.z_index || 0), 0);
  const row = {
    reviewer_id: state.reviewer.id,
    page_index: state.activePage,
    element_type: type,
    source_question_id: extra.source_question_id || null,
    x: extra.x ?? 48 + (state.elements.length % 5) * 20,
    y: extra.y ?? 48 + (state.elements.length % 6) * 24,
    w: extra.w ?? def.w,
    h: extra.h ?? def.h,
    z_index: maxZ + 1,
    override_payload: extra.override_payload || def.payload,
    style_json: extra.style_json || def.style,
  };

  setSaveStatus('Saving...');
  const { data, error } = await state.supabase.from('reviewer_elements').insert(row).select('*').single();
  if (error) {
    toast(error.message, 'error');
    setSaveStatus('Error');
    return null;
  }
  state.elements.push(data);
  state.selectedId = data.id;
  setSaveStatus('Saved');
  renderPagesAndCanvas();
  renderInspector();
  return data;
}

function renderPagesAndCanvas() {
  const pageList = $('pageList');
  pageList.innerHTML = state.pages
    .map((p) => {
      const count = state.elements.filter((el) => el.page_index === p).length;
      return `
        <div class="page-chip ${p === state.activePage ? 'active' : ''}" data-page-idx="${p}">
          <span>Page ${p + 1} (${count})</span>
          ${state.pages.length > 1 && count === 0 ? `<button type="button" class="icon-btn btn-sm" data-del-page="${p}">&times;</button>` : ''}
        </div>`;
    })
    .join('');

  pageList.querySelectorAll('[data-page-idx]').forEach((chip) => {
    chip.addEventListener('click', (e) => {
      if (e.target.dataset.delPage !== undefined) return;
      state.activePage = Number(chip.dataset.pageIdx);
      renderPagesAndCanvas();
    });
  });

  pageList.querySelectorAll('[data-del-page]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = Number(btn.dataset.delPage);
      state.pages = state.pages.filter((x) => x !== p);
      if (state.activePage === p) state.activePage = state.pages[0] ?? 0;
      renderPagesAndCanvas();
    });
  });

  renderCanvasPages();
}

function renderCanvasPages() {
  const viewport = $('canvasViewport');
  viewport.innerHTML = '';

  state.pages.forEach((pageIdx) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'a4-page-wrapper';
    wrapper.style.marginBottom = `${Math.round((state.zoom - 1) * A4_H)}px`;

    const label = document.createElement('div');
    label.className = 'a4-page-label';
    label.textContent = `A4 Page ${pageIdx + 1} (794 x 1123 px)`;

    const pageEl = document.createElement('div');
    pageEl.className = `a4-page ${pageIdx === state.activePage ? 'active-page' : ''}`;
    pageEl.style.transform = `scale(${state.zoom})`;
    pageEl.dataset.pageIndex = String(pageIdx);

    pageEl.addEventListener('pointerdown', (e) => {
      if (e.target === pageEl) {
        state.activePage = pageIdx;
        state.selectedId = null;
        renderInspector();
        document.querySelectorAll('.a4-page').forEach((n) => n.classList.toggle('active-page', Number(n.dataset.pageIndex) === pageIdx));
        document.querySelectorAll('.canvas-el.is-selected').forEach((n) => n.classList.remove('is-selected'));
      }
    });

    const pageEls = state.elements
      .filter((el) => (el.page_index || 0) === pageIdx)
      .sort((a, b) => (a.z_index || 0) - (b.z_index || 0));

    pageEls.forEach((elData) => {
      pageEl.appendChild(buildCanvasElementNode(elData));
    });

    const footer = document.createElement('div');
    footer.className = 'a4-page-footer';
    footer.textContent = `${state.reviewer.title} • Page ${pageIdx + 1}`;
    pageEl.appendChild(footer);

    wrapper.appendChild(label);
    wrapper.appendChild(pageEl);
    viewport.appendChild(wrapper);
  });
}

function buildCanvasElementNode(elData) {
  const node = document.createElement('div');
  node.className = `canvas-el el-${elData.element_type} ${elData.id === state.selectedId ? 'is-selected' : ''}`;
  node.dataset.elId = elData.id;
  node.style.left = `${elData.x}px`;
  node.style.top = `${elData.y}px`;
  node.style.width = `${elData.w}px`;
  node.style.height = `${elData.h}px`;
  node.style.zIndex = String(elData.z_index || 0);

  const st = elData.style_json || {};
  const p = elData.override_payload || {};

  const inner = document.createElement('div');
  inner.className = 'canvas-el-inner';
  if (st.bg) inner.style.background = st.bg;
  if (st.color) inner.style.color = st.color;
  if (st.fontSize) inner.style.fontSize = `${st.fontSize}px`;

  if (elData.element_type === 'text' || elData.element_type === 'keypoint') {
    inner.innerHTML = `
      ${p.title ? `<div style="font-weight:700;">${esc(p.title)}</div>` : ''}
      <div style="white-space:pre-wrap;">${esc(p.body || '')}</div>`;
  } else if (elData.element_type === 'flashcard') {
    inner.innerHTML = `
      <div style="font-weight:700;">${esc(p.front || '')}</div>
      <div class="el-flashcard-divider">${esc(p.back || '')}</div>`;
  } else if (elData.element_type === 'shape') {
    if (p.shape_kind === 'circle') inner.style.borderRadius = '999px';
    inner.innerHTML = p.label ? `<div style="font-weight:600; text-align:center; padding:6px;">${esc(p.label)}</div>` : '';
  } else if (elData.element_type === 'question_copy') {
    const choices = Array.isArray(p.choices) ? p.choices : [];
    inner.innerHTML = `
      <div style="font-weight:700;">${esc(p.question_text || '')}</div>
      <div class="el-q-choices">
        ${choices.map((c, idx) => `<div><strong>${LETTERS[idx] || idx + 1}.</strong> ${esc(c)}</div>`).join('')}
      </div>
      ${p.answer_note ? `<div class="el-q-note">Note: ${esc(p.answer_note)}</div>` : ''}`;
  } else if (elData.element_type === 'diagram') {
    const safeSvg = sanitizeSvg(p.svg);
    inner.innerHTML = `
      ${p.title ? `<div style="font-weight:700; font-size:0.9em;">${esc(p.title)}</div>` : ''}
      <div class="el-diagram-svg">${safeSvg || `<pre style="margin:0;white-space:pre-wrap;font-size:0.8em;">${esc(p.caption || 'Diagram')}</pre>`}</div>`;
  }

  const handle = document.createElement('div');
  handle.className = 'el-resize-handle';

  node.appendChild(inner);
  node.appendChild(handle);

  attachPointerHandlers(node, handle, elData);
  return node;
}

function attachPointerHandlers(node, handle, elData) {
  node.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    const isResize = e.target === handle;
    state.selectedId = elData.id;
    state.activePage = elData.page_index || 0;

    document.querySelectorAll('.canvas-el.is-selected').forEach((n) => n.classList.remove('is-selected'));
    node.classList.add('is-selected');
    renderInspector();

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = Number(elData.x);
    const origY = Number(elData.y);
    const origW = Number(elData.w);
    const origH = Number(elData.h);

    node.setPointerCapture(e.pointerId);

    const onMove = (ev) => {
      const dx = (ev.clientX - startX) / state.zoom;
      const dy = (ev.clientY - startY) / state.zoom;
      if (isResize) {
        elData.w = Math.max(60, Math.min(A4_W - origX, Math.round(origW + dx)));
        elData.h = Math.max(40, Math.min(A4_H - origY, Math.round(origH + dy)));
        node.style.width = `${elData.w}px`;
        node.style.height = `${elData.h}px`;
      } else {
        elData.x = Math.max(0, Math.min(A4_W - origW, Math.round(origX + dx)));
        elData.y = Math.max(0, Math.min(A4_H - origH, Math.round(origY + dy)));
        node.style.left = `${elData.x}px`;
        node.style.top = `${elData.y}px`;
      }
    };

    const onUp = () => {
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      if (elData.x !== origX || elData.y !== origY || elData.w !== origW || elData.h !== origH) {
        renderInspector();
        persistElement(elData);
      }
    };

    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerup', onUp);
  });
}

function persistElement(elData, immediate = false) {
  setSaveStatus('Saving...');
  clearTimeout(state.saveTimer);
  const run = async () => {
    const { error } = await state.supabase
      .from('reviewer_elements')
      .update({
        x: elData.x,
        y: elData.y,
        w: elData.w,
        h: elData.h,
        z_index: elData.z_index,
        override_payload: elData.override_payload,
        style_json: elData.style_json,
        updated_at: new Date().toISOString(),
      })
      .eq('id', elData.id);
    if (error) {
      toast(error.message, 'error');
      setSaveStatus('Error');
    } else {
      setSaveStatus('Saved');
    }
  };
  if (immediate) return run();
  state.saveTimer = setTimeout(run, 300);
}

/* ======================== INSPECTOR ======================== */
function bindInspector() {
  const syncGeom = () => {
    const el = state.elements.find((x) => x.id === state.selectedId);
    if (!el) return;
    el.x = Number($('inspX').value) || 0;
    el.y = Number($('inspY').value) || 0;
    el.w = Math.max(40, Number($('inspW').value) || 100);
    el.h = Math.max(30, Number($('inspH').value) || 60);
    renderCanvasPages();
    persistElement(el);
  };

  ['inspX', 'inspY', 'inspW', 'inspH'].forEach((id) => $(id).addEventListener('change', syncGeom));

  $('inspBg').addEventListener('input', () => {
    const el = state.elements.find((x) => x.id === state.selectedId);
    if (!el) return;
    el.style_json = { ...(el.style_json || {}), bg: $('inspBg').value };
    renderCanvasPages();
    persistElement(el);
  });

  $('inspColor').addEventListener('input', () => {
    const el = state.elements.find((x) => x.id === state.selectedId);
    if (!el) return;
    el.style_json = { ...(el.style_json || {}), color: $('inspColor').value };
    renderCanvasPages();
    persistElement(el);
  });

  $('inspFontSize').addEventListener('change', () => {
    const el = state.elements.find((x) => x.id === state.selectedId);
    if (!el) return;
    el.style_json = { ...(el.style_json || {}), fontSize: Number($('inspFontSize').value) || 14 };
    renderCanvasPages();
    persistElement(el);
  });

  $('inspFrontBtn').addEventListener('click', () => {
    const el = state.elements.find((x) => x.id === state.selectedId);
    if (!el) return;
    const maxZ = state.elements.reduce((m, x) => Math.max(m, x.z_index || 0), 0);
    el.z_index = maxZ + 1;
    renderCanvasPages();
    persistElement(el, true);
  });

  $('inspBackBtn').addEventListener('click', () => {
    const el = state.elements.find((x) => x.id === state.selectedId);
    if (!el) return;
    const minZ = state.elements.reduce((m, x) => Math.min(m, x.z_index || 0), 0);
    el.z_index = Math.max(0, minZ - 1);
    renderCanvasPages();
    persistElement(el, true);
  });

  $('inspDeleteBtn').addEventListener('click', async () => {
    const el = state.elements.find((x) => x.id === state.selectedId);
    if (!el) return;
    const { error } = await state.supabase.from('reviewer_elements').delete().eq('id', el.id);
    if (error) {
      toast(error.message, 'error');
      return;
    }
    state.elements = state.elements.filter((x) => x.id !== el.id);
    state.selectedId = null;
    renderPagesAndCanvas();
    renderInspector();
  });
}

function renderInspector() {
  const el = state.elements.find((x) => x.id === state.selectedId);
  $('inspectorEmpty').classList.toggle('hidden', Boolean(el));
  $('inspectorBody').classList.toggle('hidden', !el);
  if (!el) return;

  $('inspTypeBadge').textContent = el.element_type;
  $('inspCowBadge').classList.toggle('hidden', !el.source_question_id);
  $('inspX').value = Math.round(el.x);
  $('inspY').value = Math.round(el.y);
  $('inspW').value = Math.round(el.w);
  $('inspH').value = Math.round(el.h);

  const st = el.style_json || {};
  $('inspBg').value = /^#[0-9a-f]{6}$/i.test(st.bg || '') ? st.bg : '#ffffff';
  $('inspColor').value = /^#[0-9a-f]{6}$/i.test(st.color || '') ? st.color : '#111827';
  $('inspFontSize').value = st.fontSize || 14;

  const p = el.override_payload || {};
  const box = $('inspContentFields');
  box.innerHTML = '';

  const addField = (label, key, multiline = false) => {
    const wrap = document.createElement('div');
    wrap.className = 'inspector-field';
    wrap.innerHTML = `<label class="field-label">${esc(label)}</label>`;
    const input = document.createElement(multiline ? 'textarea' : 'input');
    input.className = 'input-base';
    if (!multiline) input.type = 'text';
    input.value = p[key] ?? '';
    input.addEventListener('input', () => {
      el.override_payload = { ...(el.override_payload || {}), [key]: input.value };
      renderCanvasPages();
      persistElement(el);
    });
    wrap.appendChild(input);
    box.appendChild(wrap);
  };

  if (el.element_type === 'text' || el.element_type === 'keypoint') {
    addField('Title', 'title');
    addField('Body', 'body', true);
  } else if (el.element_type === 'flashcard') {
    addField('Front', 'front', true);
    addField('Back', 'back', true);
  } else if (el.element_type === 'shape') {
    addField('Label', 'label');
  } else if (el.element_type === 'question_copy') {
    addField('Question (Copy-on-Write)', 'question_text', true);
    addField('Study Note', 'answer_note', true);
  } else if (el.element_type === 'diagram') {
    addField('Diagram Title', 'title');
    addField('Caption', 'caption', true);
  }
}

/* ======================== IMPORT QUESTION (COPY-ON-WRITE) ======================== */
async function loadQuizQuestions(quizId) {
  if (state.quizQuestionsCache.has(quizId)) return state.quizQuestionsCache.get(quizId);
  const { data, error } = await state.supabase
    .from('questions')
    .select('id, sort_order, source_page, answer_snippet, question_variants(id, variant_type, question_text, choices, is_default)')
    .eq('quiz_id', quizId)
    .order('sort_order');

  if (error) {
    toast(error.message, 'error');
    return [];
  }
  const normalized = (data || []).map((q) => {
    const vars = q.question_variants || [];
    const defVar = vars.find((v) => v.is_default) || vars[0] || null;
    return { ...q, defaultVariant: defVar };
  });
  state.quizQuestionsCache.set(quizId, normalized);
  return normalized;
}

async function openImportQuestionModal() {
  openModal('importQuestionModal');
  const sel = $('importQuizSelect');
  if (!state.quizzes.length) {
    sel.innerHTML = '<option value="">No quizzes in this subject</option>';
    $('importQuestionList').innerHTML = '<div class="text-mute">Create a quiz in Quiz Maker first.</div>';
    return;
  }
  sel.innerHTML = state.quizzes.map((q) => `<option value="${esc(q.id)}">${esc(q.title)}</option>`).join('');
  sel.onchange = () => renderImportQuestionList(sel.value);
  await renderImportQuestionList(sel.value);
}

async function renderImportQuestionList(quizId) {
  const listEl = $('importQuestionList');
  listEl.innerHTML = '<div class="text-mute">Loading questions...</div>';
  const questions = await loadQuizQuestions(quizId);
  if (!questions.length) {
    listEl.innerHTML = '<div class="text-mute">This quiz has no questions yet.</div>';
    return;
  }
  listEl.innerHTML = questions
    .map((q, idx) => {
      const text = q.defaultVariant?.question_text || '(Untitled question)';
      return `
      <div class="exam-q-item" style="justify-content:space-between; align-items:center;">
        <div><strong>#${idx + 1}</strong> ${esc(text.slice(0, 110))}</div>
        <button type="button" class="btn btn-sm btn-primary" data-copy-qid="${esc(q.id)}">Copy</button>
      </div>`;
    })
    .join('');

  listEl.querySelectorAll('[data-copy-qid]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const q = questions.find((x) => x.id === btn.dataset.copyQid);
      if (!q) return;
      const v = q.defaultVariant;
      await addDefaultElement('question_copy', {
        source_question_id: q.id,
        w: 380,
        h: 220,
        override_payload: {
          question_text: v?.question_text || '',
          choices: Array.isArray(v?.choices) ? [...v.choices] : [],
          variant_type: v?.variant_type || 'mcq',
          answer_note: q.answer_snippet || '',
        },
        style_json: { bg: '#f8fafc', color: '#0f172a', fontSize: 13 },
      });
      closeModal('importQuestionModal');
      toast('Copied question into canvas (Copy-on-Write)', 'success');
    });
  });
}

/* ======================== AI DIAGRAM ======================== */
async function handleGenerateAiDiagram(e) {
  e.preventDefault();
  const prompt = $('aiDiagramPrompt').value.trim();
  if (!prompt) return;

  const btn = $('aiDiagramSubmitBtn');
  btn.disabled = true;
  btn.textContent = 'Generating...';

  try {
    const token = await getAccessToken();
    const res = await fetch('/api/reviewer-diagram', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        prompt,
        subjectId: state.reviewer.subject_id,
        reviewerId: state.reviewer.id,
        title: state.reviewer.title,
      }),
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `AI Diagram request failed (${res.status})`);
    }

    const data = await res.json();
    const svg = data.svg || data.diagram?.svg || '';
    const title = data.title || data.diagram?.title || 'AI Diagram';
    const caption = data.caption || data.summary || prompt;

    await addDefaultElement('diagram', {
      w: 420,
      h: 280,
      override_payload: { title, svg, caption },
      style_json: { bg: '#ffffff', color: '#0f172a', fontSize: 13 },
    });

    $('aiDiagramPrompt').value = '';
    closeModal('aiDiagramModal');
    toast('AI Diagram added to page', 'success');
  } catch (err) {
    toast(err.message || 'Failed to generate diagram', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Generate Diagram';
  }
}

/* ======================== PRINTABLE QR EXAM TAB ======================== */
async function initExamTab() {
  const quizSel = $('examQuizSelect');
  if (!state.quizzes.length) {
    quizSel.innerHTML = '<option value="">No quizzes in this subject</option>';
    $('examQuestionChecklist').innerHTML = '<div class="text-mute">No questions available.</div>';
    $('generateExamBtn').disabled = true;
  } else {
    quizSel.innerHTML = state.quizzes.map((q) => `<option value="${esc(q.id)}">${esc(q.title)}</option>`).join('');
    quizSel.addEventListener('change', () => renderExamChecklist(quizSel.value));
    await renderExamChecklist(quizSel.value);
  }

  $('examSelectAllBtn').addEventListener('click', () => {
    const boxes = Array.from(document.querySelectorAll('#examQuestionChecklist input[type="checkbox"]'));
    boxes.slice(0, 100).forEach((b) => (b.checked = true));
    updateExamSelectedCount();
  });

  $('examClearBtn').addEventListener('click', () => {
    document.querySelectorAll('#examQuestionChecklist input[type="checkbox"]').forEach((b) => (b.checked = false));
    updateExamSelectedCount();
  });

  $('generateExamBtn').addEventListener('click', handleCreatePrintableExam);
  await loadSavedExams();
}

async function renderExamChecklist(quizId) {
  const listEl = $('examQuestionChecklist');
  listEl.innerHTML = '<div class="text-mute">Loading questions...</div>';
  const questions = await loadQuizQuestions(quizId);
  if (!questions.length) {
    listEl.innerHTML = '<div class="text-mute">This quiz has no questions.</div>';
    updateExamSelectedCount();
    return;
  }

  listEl.innerHTML = questions
    .map((q, idx) => {
      const text = q.defaultVariant?.question_text || '(No stem)';
      return `
      <label class="exam-q-item">
        <input type="checkbox" value="${esc(q.id)}" ${idx < 10 ? 'checked' : ''} />
        <span><strong>${idx + 1}.</strong> ${esc(text.slice(0, 95))}</span>
      </label>`;
    })
    .join('');

  listEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener('change', updateExamSelectedCount);
  });
  updateExamSelectedCount();
}

function updateExamSelectedCount() {
  const count = document.querySelectorAll('#examQuestionChecklist input[type="checkbox"]:checked').length;
  $('examSelectedCount').textContent = `${count} selected`;
}

async function handleCreatePrintableExam() {
  const quizId = $('examQuizSelect').value;
  const questionIds = Array.from(document.querySelectorAll('#examQuestionChecklist input[type="checkbox"]:checked')).map((b) => b.value);

  if (!quizId) return toast('Select a quiz first', 'error');
  if (questionIds.length < 1 || questionIds.length > 100) {
    return toast('Select between 1 and 100 questions', 'error');
  }

  const btn = $('generateExamBtn');
  btn.disabled = true;
  btn.textContent = 'Generating...';

  const { data, error } = await state.supabase.rpc('create_printable_exam', {
    p_reviewer_id: state.reviewer.id,
    p_quiz_id: quizId,
    p_question_ids: questionIds,
  });

  btn.disabled = false;
  btn.textContent = 'Generate Printable QR Exam';

  if (error) {
    toast(error.message, 'error');
    return;
  }

  logFeatureEvent('printable_exam_created', state.reviewer.subject_id, { exam_id: data.id, count: questionIds.length });
  toast('Printable QR Exam generated', 'success');
  await loadSavedExams();
  await loadAndRenderPrintableExam(data.id);
}

async function loadSavedExams() {
  const { data } = await state.supabase
    .from('printable_exams')
    .select('id, version_hash, created_at')
    .eq('reviewer_id', state.reviewer.id)
    .order('created_at', { ascending: false });

  state.savedExams = data || [];
  const box = $('savedExamsList');
  if (!state.savedExams.length) {
    box.innerHTML = '<div class="text-mute" style="font-size:0.82rem;">No printable exams generated yet.</div>';
    return;
  }
  box.innerHTML = state.savedExams
    .map(
      (ex) => `
    <button type="button" class="saved-exam-btn ${ex.id === state.activeExamId ? 'active' : ''}" data-open-exam="${esc(ex.id)}">
      <span class="font-mono">${esc(ex.id.slice(0, 8))}...</span>
      <span class="text-mute">${esc(formatRelative(ex.created_at))}</span>
    </button>`
    )
    .join('');

  box.querySelectorAll('[data-open-exam]').forEach((btn) => {
    btn.addEventListener('click', () => loadAndRenderPrintableExam(btn.dataset.openExam));
  });
}

async function loadAndRenderPrintableExam(examId) {
  const { data: exam, error } = await state.supabase.rpc('get_printable_exam', { p_exam_id: examId });
  if (error || !exam) {
    toast(error?.message || 'Failed to load printable exam', 'error');
    return;
  }

  state.activeExamId = examId;
  await loadSavedExams();

  $('examPreviewEmpty').classList.add('hidden');
  const sheet = $('printableExamSheet');
  sheet.classList.remove('hidden');

  const items = exam.items || [];
  const shortHash = String(exam.version_hash || '').slice(0, 16);
  const qrPayload = JSON.stringify({ e: exam.exam_id, h: shortHash });

  sheet.innerHTML = `
    <div class="exam-paper-header">
      <div>
        <h2 class="exam-paper-title">${esc(exam.title || state.reviewer.title)}</h2>
        <div class="exam-paper-meta">
          <span>Exam ID: ${esc(exam.exam_id)}</span>
          <span>Version Hash: ${esc(shortHash)}</span>
          <span>Questions: ${items.length} &bull; Name: ____________________________</span>
        </div>
      </div>
      <div class="exam-qr-box">
        <canvas id="examQrCanvas"></canvas>
        <span class="exam-qr-caption">Scan in Quiver</span>
      </div>
    </div>

    <div class="exam-questions-list">
      ${items
        .map((it) => {
          const v = it.variant || {};
          const choices = Array.isArray(v.choices) ? v.choices : [];
          return `
          <div class="exam-question-block">
            <div class="exam-question-stem">${it.position}. ${esc(v.question_text || '')}</div>
            ${
              choices.length
                ? `<div class="exam-question-choices">
                    ${choices.map((c, idx) => `<div><strong>${LETTERS[idx] || idx + 1}.</strong> ${esc(c)}</div>`).join('')}
                   </div>`
                : `<div class="exam-answer-lines"></div>`
            }
          </div>`;
        })
        .join('')}
    </div>

    <div class="omr-sheet">
      <h3 class="omr-sheet-title">OMR Bubble Answer Sheet</h3>
      <div class="omr-grid">
        ${items
          .map((it) => {
            const v = it.variant || {};
            const count = Array.isArray(v.choices) && v.choices.length ? v.choices.length : 0;
            return `
            <div class="omr-row">
              <span class="omr-num">${it.position}.</span>
              <div class="omr-bubbles">
                ${
                  count
                    ? Array.from({ length: count }, (_, idx) => `<span class="omr-bubble">${LETTERS[idx] || idx + 1}</span>`).join('')
                    : '<span style="color:#6b7280;font-size:0.72rem;">Written</span>'
                }
              </div>
            </div>`;
          })
          .join('')}
      </div>
    </div>
  `;

  const qrCanvas = document.getElementById('examQrCanvas');
  if (qrCanvas && window.QRCode?.toCanvas) {
    window.QRCode.toCanvas(qrCanvas, qrPayload, { width: 128, margin: 1 }, (err) => {
      if (err) toast('QR render warning: ' + err.message, 'error');
    });
  }
}

init();
