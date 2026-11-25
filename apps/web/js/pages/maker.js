import { getSupabase, requireAuth, getAccessToken, logFeatureEvent } from '../supabase.js';
import { esc, getParam, toast, openModal, closeModal } from '../ui.js';
import { applyHighlights, syncActiveHighlight } from '../highlighter.js';
import { renderPdfPage } from '../pdf-viewer.js';
import { renderPptxSlide } from '../pptx-viewer.js';

const STORAGE_BUCKET = 'sources';

const state = {
  user: null,
  supabase: null,
  quizId: null,
  quiz: null,
  sources: [],
  sections: [],
  questions: [],       // each has: ...dbCols, variants: [], defaultVariant: {}, answerKey: {}
  answerKeys: new Map(), // variant_id -> key row
  standaloneHighlights: [],
  pageCache: new Map(),  // `${sourceId}:${pageNo}` -> { extracted_text, formatted_html }
  signedUrlCache: new Map(), // storage_path -> { url, expiresAt }
  activeSectionFilter: 'all',
  activeQuestionId: null,
  activeSourceId: null,
  activePageNo: 1,
  zoom: 1,
  viewMode: 'visual', // 'visual' | 'text'
  pendingSelectionText: '',
  saveTimer: null,
};

const dom = {};

function cacheDom() {
  const ids = [
    'layoutRoot', 'sourcePane', 'sourcePanelToggleBtn', 'sourceList',
    'sourceDivider', 'pane1Divider', 'pane2Divider',
    'quizTitleInput', 'questionCountBadge', 'saveStatus',
    'openAqgModalBtn', 'exportJsonBtn', 'takeQuizLink',
    'sectionsBar', 'addSectionBtn', 'questionNav', 'activeEditor', 'emptyQuestionsState',
    'addQuestionBtn', 'moveUpBtn', 'moveDownBtn', 'deleteQuestionBtn',
    'pane2PageLabel', 'syncHighlightsBtn', 'docTextViewport', 'docTextContainer',
    'docPanelTitle', 'prevPageBtn', 'pageInput', 'totalPages', 'nextPageBtn',
    'zoomOutBtn', 'zoomLabel', 'zoomInBtn', 'viewModeToggle',
    'syncBadge', 'syncBadgeText', 'pane3QuestionNav',
    'pdfViewport', 'pdfEmptyState', 'pdfLoadingState', 'pdfStage',
    'pdfCanvas', 'pdfTextLayer', 'pdfHighlightLayer',
    'pptxStage', 'docPaperPreview', 'imagePreview',
    'selectionToolbar', 'selHighlightBtn', 'selCreateQBtn',
    'selSetSourceBtn', 'selSetQuestionBtn', 'selSetAnswerBtn',
    'aqgModal', 'closeAqgModalBtn', 'cancelAqgBtn', 'aqgForm',
    'aqgQueryInput', 'aqgSourceSelect', 'aqgCountInput', 'aqgTypeSelect',
    'aqgTierSelect', 'aqgProviderSelect', 'aqgModelInput', 'aqgApiKeyInput',
    'aqgStatusMsg', 'runAqgBtn',
  ];
  ids.forEach((id) => {
    dom[id] = document.getElementById(id);
  });
}

function setSaveStatus(status, label) {
  dom.saveStatus.className = `save-pill ${status}`;
  dom.saveStatus.textContent = label;
}

function getActiveQuestion() {
  return state.questions.find((q) => q.id === state.activeQuestionId) || null;
}

function getActiveSource() {
  return state.sources.find((s) => s.id === state.activeSourceId) || null;
}

function getSourceExt(source) {
  if (!source) return '';
  const name = (source.filename || '').toLowerCase();
  const mime = (source.mime_type || '').toLowerCase();
  if (name.endsWith('.pdf') || mime.includes('pdf')) return 'pdf';
  if (name.endsWith('.pptx') || mime.includes('presentation')) return 'pptx';
  if (name.endsWith('.docx') || mime.includes('wordprocessingml')) return 'docx';
  if (/\.(png|jpe?g|webp|gif|svg)$/.test(name) || mime.startsWith('image/')) return 'image';
  return 'txt';
}

/* -------------------- Data Loading -------------------- */

async function init() {
  cacheDom();
  state.user = await requireAuth();
  if (!state.user) return;
  state.supabase = await getSupabase();

  state.quizId = getParam('quizId');
  if (!state.quizId) {
    toast('Missing quizId in URL — returning to Repository', 'error');
    setTimeout(() => { window.location.href = '/repo.html'; }, 1200);
    return;
  }

  dom.takeQuizLink.href = `/taker.html?quizId=${encodeURIComponent(state.quizId)}`;
  bindGlobalEvents();
  initResizers();

  await loadStudioData();
  logFeatureEvent('maker_open', state.quiz?.subject_id, { quiz_id: state.quizId });
}

async function loadStudioData() {
  const { data: quiz, error: quizErr } = await state.supabase
    .from('quizzes')
    .select('*')
    .eq('id', state.quizId)
    .single();

  if (quizErr || !quiz) {
    toast(quizErr?.message || 'Quiz not found', 'error');
    return;
  }
  state.quiz = quiz;
  dom.quizTitleInput.value = quiz.title || 'Untitled Quiz';

  const [sourcesRes, sectionsRes, questionsRes, keysRes] = await Promise.all([
    state.supabase
      .from('sources')
      .select('*')
      .eq('subject_id', quiz.subject_id)
      .order('created_at', { ascending: true }),
    state.supabase
      .from('quiz_sections')
      .select('*')
      .eq('quiz_id', state.quizId)
      .order('sort_order', { ascending: true }),
    state.supabase
      .from('questions')
      .select('*, question_variants(*)')
      .eq('quiz_id', state.quizId)
      .order('sort_order', { ascending: true }),
    state.supabase.rpc('get_quiz_answer_keys', { p_quiz_id: state.quizId }),
  ]);

  state.sources = sourcesRes.data || [];
  state.sections = sectionsRes.data || [];

  state.answerKeys.clear();
  if (Array.isArray(keysRes.data)) {
    keysRes.data.forEach((k) => state.answerKeys.set(k.variant_id, k));
  }

  state.questions = (questionsRes.data || []).map((q, idx) => hydrateQuestion(q, idx));

  if (!state.activeQuestionId && state.questions.length) {
    state.activeQuestionId = state.questions[0].id;
  }
  const activeQ = getActiveQuestion();
  if (activeQ?.source_id && state.sources.some((s) => s.id === activeQ.source_id)) {
    state.activeSourceId = activeQ.source_id;
    state.activePageNo = activeQ.source_page || 1;
  } else if (!state.activeSourceId && state.sources.length) {
    state.activeSourceId = state.sources[0].id;
    state.activePageNo = 1;
  }

  populateAqgSources();
  renderAll();
  await loadSourceView();
}

function hydrateQuestion(q, idx) {
  const variants = (q.question_variants || []).slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const def = variants.find((v) => v.is_default) || variants[0] || {
    id: null,
    variant_type: 'mcq',
    stem_style: 'blank',
    question_text: '',
    choices: ['', '', '', ''],
  };
  const key = def.id ? state.answerKeys.get(def.id) : null;
  return {
    ...q,
    _displayIndex: idx,
    variants,
    defaultVariant: def,
    answerKey: key || {
      variant_id: def.id,
      correct_answer_index: 0,
      correct_answer_indices: [],
      expected_text_answers: [],
      grading_rubric: null,
    },
  };
}

function populateAqgSources() {
  dom.aqgSourceSelect.innerHTML = '<option value="">All Subject Sources (Hybrid RAG)</option>';
  state.sources.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.filename;
    dom.aqgSourceSelect.appendChild(opt);
  });
}

/* -------------------- Rendering -------------------- */

function renderAll() {
  renderSourceList();
  renderSectionsBar();
  renderQuestionNav();
  renderActiveEditor();
  updateSyncBeacon();
  dom.questionCountBadge.textContent = `${state.questions.length} Q${state.questions.length === 1 ? '' : 's'}`;
}

function renderSourceList() {
  if (!state.sources.length) {
    dom.sourceList.innerHTML = '<p class="text-mute font-mono" style="font-size:0.74rem;">No sources uploaded in this subject yet.</p>';
    return;
  }
  dom.sourceList.innerHTML = state.sources
    .map((s) => {
      const ext = getSourceExt(s);
      const isActive = s.id === state.activeSourceId;
      const qCount = state.questions.filter((q) => q.source_id === s.id).length;
      return `
        <button type="button" class="source-item ${isActive ? 'active' : ''}" data-source-id="${esc(s.id)}" title="${esc(s.filename)}">
          <div class="source-badge-icon">${esc(ext)}</div>
          <div class="source-item-meta">
            <div class="source-item-name">${esc(s.filename)}</div>
            <div class="source-item-sub">${s.page_count || '?'}p · ${qCount} Qs</div>
          </div>
        </button>
      `;
    })
    .join('');

  dom.sourceList.querySelectorAll('.source-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.activeSourceId = btn.dataset.sourceId;
      state.activePageNo = 1;
      renderSourceList();
      updateSyncBeacon();
      await loadSourceView();
    });
  });
}

function renderSectionsBar() {
  const chips = [
    `<button type="button" class="section-chip ${state.activeSectionFilter === 'all' ? 'active' : ''}" data-sec="all">All (${state.questions.length})</button>`,
    ...state.sections.map((sec) => {
      const count = state.questions.filter((q) => q.section_id === sec.id).length;
      return `<button type="button" class="section-chip ${state.activeSectionFilter === sec.id ? 'active' : ''}" data-sec="${esc(sec.id)}">${esc(sec.title)} (${count})</button>`;
    }),
  ];
  dom.sectionsBar.innerHTML = `
    <span class="font-mono text-mute" style="font-size:0.68rem;">Sections:</span>
    ${chips.join('')}
    <button id="addSectionBtn" type="button" class="icon-btn btn-sm">+ Section</button>
  `;

  dom.sectionsBar.querySelectorAll('.section-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeSectionFilter = chip.dataset.sec;
      renderSectionsBar();
      renderQuestionNav();
    });
  });
  const addBtn = document.getElementById('addSectionBtn');
  if (addBtn) addBtn.addEventListener('click', handleAddSection);
}

function getFilteredQuestions() {
  if (state.activeSectionFilter === 'all') return state.questions;
  return state.questions.filter((q) => q.section_id === state.activeSectionFilter);
}

function renderQuestionNav() {
  const list = getFilteredQuestions();
  if (!state.questions.length) {
    dom.questionNav.innerHTML = '';
    dom.emptyQuestionsState.classList.remove('hidden');
    return;
  }
  dom.emptyQuestionsState.classList.add('hidden');
  dom.questionNav.innerHTML = list
    .map((q) => {
      const idx = state.questions.indexOf(q);
      const label = `Q${String(idx + 1).padStart(2, '0')}`;
      const isActive = q.id === state.activeQuestionId;
      return `
        <button type="button" class="q-chip ${esc(q.verification_status || 'unclassified')} ${isActive ? 'active' : ''}" data-qid="${esc(q.id)}">
          <span class="q-dot"></span>
          <span>${label}</span>
        </button>
      `;
    })
    .join('');

  dom.questionNav.querySelectorAll('.q-chip').forEach((chip) => {
    chip.addEventListener('click', () => selectQuestion(chip.dataset.qid));
  });
}

async function selectQuestion(qid, { syncSource = true } = {}) {
  state.activeQuestionId = qid;
  const q = getActiveQuestion();
  renderQuestionNav();
  renderActiveEditor();
  syncActiveHighlight(dom.docTextContainer, qid);

  if (syncSource && q && q.source_id && state.sources.some((s) => s.id === q.source_id)) {
    const changed = state.activeSourceId !== q.source_id || state.activePageNo !== (q.source_page || 1);
    state.activeSourceId = q.source_id;
    state.activePageNo = q.source_page || 1;
    renderSourceList();
    if (changed) await loadSourceView();
  }
  updateSyncBeacon();
}

function renderActiveEditor() {
  const q = getActiveQuestion();
  if (!q) {
    dom.activeEditor.innerHTML = '';
    return;
  }
  const v = q.defaultVariant;
  const key = q.answerKey;
  const vType = v.variant_type || 'mcq';
  const choices = Array.isArray(v.choices) ? v.choices : [];

  const sourceOpts = [
    '<option value="">— No linked source —</option>',
    ...state.sources.map((s) => `<option value="${esc(s.id)}" ${q.source_id === s.id ? 'selected' : ''}>${esc(s.filename)}</option>`),
  ].join('');

  const sectionOpts = [
    '<option value="">— Unsectioned —</option>',
    ...state.sections.map((sec) => `<option value="${esc(sec.id)}" ${q.section_id === sec.id ? 'selected' : ''}>${esc(sec.title)}</option>`),
  ].join('');

  dom.activeEditor.innerHTML = `
    <div class="editor-card">
      <div class="editor-grid-3" style="margin-bottom:10px;">
        <div>
          <label class="field-label" for="edType">Type</label>
          <select id="edType" class="input-base">
            <option value="mcq" ${vType === 'mcq' ? 'selected' : ''}>MCQ</option>
            <option value="true_false" ${vType === 'true_false' ? 'selected' : ''}>True / False</option>
            <option value="checkbox" ${vType === 'checkbox' ? 'selected' : ''}>Checkbox</option>
            <option value="sentence" ${vType === 'sentence' ? 'selected' : ''}>Sentence</option>
            <option value="situational" ${vType === 'situational' ? 'selected' : ''}>Situational</option>
          </select>
        </div>
        <div>
          <label class="field-label" for="edTier">Tier</label>
          <select id="edTier" class="input-base">
            <option value="1" ${Number(q.tier) === 1 ? 'selected' : ''}>Tier 1 (Recall)</option>
            <option value="2" ${Number(q.tier) === 2 ? 'selected' : ''}>Tier 2 (Apply)</option>
            <option value="3" ${Number(q.tier) === 3 ? 'selected' : ''}>Tier 3 (Synth)</option>
          </select>
        </div>
        <div>
          <label class="field-label" for="edVerify">Verification</label>
          <select id="edVerify" class="input-base">
            <option value="unclassified" ${q.verification_status === 'unclassified' ? 'selected' : ''}>Unclassified</option>
            <option value="verified" ${q.verification_status === 'verified' ? 'selected' : ''}>Verified ✓</option>
            <option value="unverified" ${q.verification_status === 'unverified' ? 'selected' : ''}>Unverified !</option>
          </select>
        </div>
      </div>

      <div class="editor-grid-3" style="margin-bottom:10px;">
        <div>
          <label class="field-label" for="edSection">Section</label>
          <select id="edSection" class="input-base">${sectionOpts}</select>
        </div>
        <div>
          <label class="field-label" for="edSource">Source Doc</label>
          <select id="edSource" class="input-base">${sourceOpts}</select>
        </div>
        <div>
          <label class="field-label" for="edPage">Source Page</label>
          <div style="display:flex;gap:5px;">
            <input id="edPage" type="number" min="1" class="input-base" value="${Number(q.source_page || 1)}" />
            <button id="edJumpPageBtn" type="button" class="icon-btn btn-sm" title="Jump Pane 2 & 3 to page">Go</button>
          </div>
        </div>
      </div>

      <div style="margin-bottom:10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
          <label class="field-label" for="edStem" style="margin:0;">Question Stem</label>
          <button id="edAiAssistBtn" type="button" class="btn btn-violet btn-sm">✦ AI Assist</button>
        </div>
        <textarea id="edStem" class="input-base" rows="3" placeholder="Enter question stem…">${esc(v.question_text || '')}</textarea>
      </div>

      <div id="edAnswerArea" style="margin-bottom:12px;">
        ${renderAnswerEditorHtml(vType, choices, key)}
      </div>

      <div style="border-top:1px solid var(--edge);padding-top:10px;">
        <div style="margin-bottom:8px;">
          <label class="field-label" for="edTargetTerm">Target Term (Polysemy Key)</label>
          <input id="edTargetTerm" type="text" class="input-base" value="${esc(q.target_term || '')}" placeholder="e.g. bank, mitosis, gradient…" />
        </div>
        <div class="snippet-slot slot-source">
          <label class="field-label" for="edSourceSnippet">Source Snippet (Amber)</label>
          <textarea id="edSourceSnippet" class="input-base" rows="2" placeholder="Exact or near-exact source context…">${esc(q.source_snippet || '')}</textarea>
        </div>
        <div class="snippet-slot slot-question">
          <label class="field-label" for="edQuestionSnippet">Question Snippet (Violet)</label>
          <textarea id="edQuestionSnippet" class="input-base" rows="2" placeholder="Sentence used to form the question…">${esc(q.question_snippet || '')}</textarea>
        </div>
        <div class="snippet-slot slot-answer">
          <label class="field-label" for="edAnswerSnippet">Answer Snippet (Green)</label>
          <textarea id="edAnswerSnippet" class="input-base" rows="2" placeholder="Exact answer span in source…">${esc(q.answer_snippet || '')}</textarea>
        </div>
      </div>

      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:8px;">
        <button id="edSaveBtn" type="button" class="btn btn-primary btn-sm">Save Question</button>
      </div>
    </div>
  `;

  bindEditorEvents(q);
}

function renderAnswerEditorHtml(vType, choices, key) {
  if (vType === 'true_false') {
    const idx = Number(key.correct_answer_index ?? 0);
    return `
      <label class="field-label">Correct Answer (True / False)</label>
      <div class="choice-row">
        <input type="radio" name="tfChoice" value="0" ${idx === 0 ? 'checked' : ''} />
        <span>True</span>
      </div>
      <div class="choice-row">
        <input type="radio" name="tfChoice" value="1" ${idx === 1 ? 'checked' : ''} />
        <span>False</span>
      </div>
    `;
  }

  if (vType === 'sentence' || vType === 'situational') {
    const expected = Array.isArray(key.expected_text_answers) ? key.expected_text_answers.join('\n') : '';
    return `
      <label class="field-label" for="edExpectedText">Expected Answer(s) (one per line)</label>
      <textarea id="edExpectedText" class="input-base" rows="2" placeholder="Accepted answer(s)…">${esc(expected)}</textarea>
    `;
  }

  const isMulti = vType === 'checkbox';
  const safeChoices = choices.length ? choices : ['', '', '', ''];
  const correctIdx = Number(key.correct_answer_index ?? 0);
  const correctIndices = new Set(Array.isArray(key.correct_answer_indices) ? key.correct_answer_indices : []);

  return `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
      <label class="field-label" style="margin:0;">Choices (${isMulti ? 'Check all correct' : 'Select correct'})</label>
      <button id="edAddChoiceBtn" type="button" class="icon-btn btn-sm">+ Choice</button>
    </div>
    <div id="edChoicesList">
      ${safeChoices
        .map(
          (c, i) => `
          <div class="choice-row" data-choice-idx="${i}">
            <input type="${isMulti ? 'checkbox' : 'radio'}" name="correctChoice" value="${i}"
              ${isMulti ? (correctIndices.has(i) ? 'checked' : '') : (correctIdx === i ? 'checked' : '')} />
            <input type="text" class="input-base ed-choice-input" value="${esc(c)}" placeholder="Choice ${i + 1}" />
            ${safeChoices.length > 2 ? `<button type="button" class="icon-btn btn-sm ed-remove-choice" data-idx="${i}">✕</button>` : ''}
          </div>
        `
        )
        .join('')}
    </div>
  `;
}

function bindEditorEvents(q) {
  const scheduleSave = () => {
    setSaveStatus('saving', 'Unsaved…');
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => saveActiveQuestion(), 650);
  };

  const syncFromDom = () => {
    const v = q.defaultVariant;
    const key = q.answerKey;
    q.tier = Number(document.getElementById('edTier').value) || 1;
    q.verification_status = document.getElementById('edVerify').value;
    q.section_id = document.getElementById('edSection').value || null;
    q.source_id = document.getElementById('edSource').value || null;
    q.source_page = Math.max(1, Number(document.getElementById('edPage').value) || 1);
    q.target_term = document.getElementById('edTargetTerm').value;
    q.source_snippet = document.getElementById('edSourceSnippet').value;
    q.question_snippet = document.getElementById('edQuestionSnippet').value;
    q.answer_snippet = document.getElementById('edAnswerSnippet').value;

    v.variant_type = document.getElementById('edType').value;
    v.question_text = document.getElementById('edStem').value;

    if (v.variant_type === 'true_false') {
      v.choices = ['True', 'False'];
      const checked = document.querySelector('input[name="tfChoice"]:checked');
      key.correct_answer_index = checked ? Number(checked.value) : 0;
      key.correct_answer_indices = null;
      key.expected_text_answers = null;
    } else if (v.variant_type === 'sentence' || v.variant_type === 'situational') {
      v.choices = [];
      const raw = document.getElementById('edExpectedText')?.value || '';
      key.expected_text_answers = raw.split('\n').map((s) => s.trim()).filter(Boolean);
      key.correct_answer_index = null;
      key.correct_answer_indices = null;
    } else {
      const inputs = Array.from(document.querySelectorAll('.ed-choice-input'));
      v.choices = inputs.map((el) => el.value);
      if (v.variant_type === 'checkbox') {
        key.correct_answer_indices = Array.from(document.querySelectorAll('input[name="correctChoice"]:checked')).map((el) => Number(el.value));
        key.correct_answer_index = null;
      } else {
        const checked = document.querySelector('input[name="correctChoice"]:checked');
        key.correct_answer_index = checked ? Number(checked.value) : 0;
        key.correct_answer_indices = null;
      }
      key.expected_text_answers = null;
    }
  };

  document.getElementById('edType').addEventListener('change', () => {
    syncFromDom();
    if (q.defaultVariant.variant_type === 'true_false') {
      q.defaultVariant.choices = ['True', 'False'];
    } else if ((q.defaultVariant.variant_type === 'mcq' || q.defaultVariant.variant_type === 'checkbox') && (!q.defaultVariant.choices || q.defaultVariant.choices.length < 2)) {
      q.defaultVariant.choices = ['', '', '', ''];
    }
    renderActiveEditor();
    scheduleSave();
  });

  ['edTier', 'edVerify', 'edSection', 'edSource', 'edPage'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      syncFromDom();
      renderQuestionNav();
      scheduleSave();
    });
  });

  ['edStem', 'edTargetTerm', 'edSourceSnippet', 'edQuestionSnippet', 'edAnswerSnippet', 'edExpectedText'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', () => {
        syncFromDom();
        scheduleSave();
      });
    }
  });

  document.querySelectorAll('input[name="tfChoice"], input[name="correctChoice"]').forEach((el) => {
    el.addEventListener('change', () => {
      syncFromDom();
      scheduleSave();
    });
  });

  document.querySelectorAll('.ed-choice-input').forEach((el) => {
    el.addEventListener('input', () => {
      syncFromDom();
      scheduleSave();
    });
  });

  const addChoiceBtn = document.getElementById('edAddChoiceBtn');
  if (addChoiceBtn) {
    addChoiceBtn.addEventListener('click', () => {
      syncFromDom();
      q.defaultVariant.choices.push('');
      renderActiveEditor();
      scheduleSave();
    });
  }

  document.querySelectorAll('.ed-remove-choice').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncFromDom();
      q.defaultVariant.choices.splice(Number(btn.dataset.idx), 1);
      renderActiveEditor();
      scheduleSave();
    });
  });

  document.getElementById('edJumpPageBtn').addEventListener('click', async () => {
    syncFromDom();
    if (q.source_id) state.activeSourceId = q.source_id;
    state.activePageNo = q.source_page || 1;
    renderSourceList();
    updateSyncBeacon();
    await loadSourceView();
  });

  document.getElementById('edAiAssistBtn').addEventListener('click', () => runAiAssist(q));
  document.getElementById('edSaveBtn').addEventListener('click', () => {
    syncFromDom();
    saveActiveQuestion();
  });
}

async function saveActiveQuestion(q = getActiveQuestion()) {
  if (!q || !q.defaultVariant?.id) return;
  clearTimeout(state.saveTimer);
  setSaveStatus('saving', 'Saving…');

  try {
    // Update source_id if changed (save_question RPC covers the other 8 columns)
    await state.supabase
      .from('questions')
      .update({ source_id: q.source_id || null })
      .eq('id', q.id);

    const { error } = await state.supabase.rpc('save_question', {
      p_question_id: q.id,
      p_question: {
        section_id: q.section_id || null,
        source_page: q.source_page || 1,
        target_term: q.target_term || '',
        source_snippet: q.source_snippet || '',
        question_snippet: q.question_snippet || '',
        answer_snippet: q.answer_snippet || '',
        tier: q.tier || 1,
        verification_status: q.verification_status || 'unclassified',
      },
      p_variant_id: q.defaultVariant.id,
      p_variant: {
        variant_type: q.defaultVariant.variant_type || 'mcq',
        stem_style: q.defaultVariant.stem_style || 'blank',
        question_text: q.defaultVariant.question_text || '',
        choices: q.defaultVariant.choices || [],
      },
      p_correct_answer_index: q.answerKey.correct_answer_index ?? null,
      p_correct_answer_indices: q.answerKey.correct_answer_indices ?? null,
      p_expected_text_answers: q.answerKey.expected_text_answers ?? null,
    });

    if (error) throw error;
    setSaveStatus('saved', 'Saved');
    renderPane2Highlights();
    renderPane3QuestionChips();
  } catch (err) {
    setSaveStatus('error', 'Save failed');
    toast(err.message || 'Failed to save question', 'error');
  }
}

/* -------------------- Source Viewer (Pane 2 + Pane 3) -------------------- */

async function getSignedSourceUrl(source) {
  if (!source?.storage_path) return null;
  const cached = state.signedUrlCache.get(source.storage_path);
  if (cached && cached.expiresAt > Date.now() + 30_000) {
    return cached.url;
  }
  const { data, error } = await state.supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(source.storage_path, 3600);
  if (error || !data?.signedUrl) {
    throw new Error(error?.message || 'Could not create signed URL');
  }
  state.signedUrlCache.set(source.storage_path, {
    url: data.signedUrl,
    expiresAt: Date.now() + 3500 * 1000,
  });
  return data.signedUrl;
}

async function loadPageTextAndHighlights(sourceId, pageNo) {
  const cacheKey = `${sourceId}:${pageNo}`;
  let pageData = state.pageCache.get(cacheKey);
  if (!pageData) {
    const { data } = await state.supabase
      .from('source_pages')
      .select('extracted_text, formatted_html')
      .eq('source_id', sourceId)
      .eq('page_no', pageNo)
      .maybeSingle();
    pageData = data || { extracted_text: '', formatted_html: null };
    state.pageCache.set(cacheKey, pageData);
  }

  const { data: hlRows } = await state.supabase
    .from('standalone_highlights')
    .select('*')
    .eq('source_id', sourceId)
    .eq('page_no', pageNo);
  state.standaloneHighlights = hlRows || [];
  return pageData;
}

async function loadSourceView() {
  const source = getActiveSource();
  if (!source) {
    dom.docPanelTitle.textContent = 'No source';
    dom.docTextContainer.innerHTML = '<p class="text-mute font-mono" style="font-size:0.78rem;">Select a source document.</p>';
    dom.pdfEmptyState.classList.remove('hidden');
    hideAllVisualContainers();
    return;
  }

  const total = Math.max(1, source.page_count || 1);
  state.activePageNo = Math.max(1, Math.min(state.activePageNo, total));

  dom.docPanelTitle.textContent = source.filename;
  dom.pane2PageLabel.textContent = `· p.${state.activePageNo}`;
  dom.pageInput.value = String(state.activePageNo);
  dom.pageInput.disabled = false;
  dom.totalPages.textContent = String(total);
  dom.prevPageBtn.disabled = state.activePageNo <= 1;
  dom.nextPageBtn.disabled = state.activePageNo >= total;

  renderPane3QuestionChips();

  // Pane 2: Text version
  const pageData = await loadPageTextAndHighlights(source.id, state.activePageNo);
  if (pageData.formatted_html) {
    dom.docTextContainer.innerHTML = pageData.formatted_html;
  } else if (pageData.extracted_text) {
    dom.docTextContainer.textContent = pageData.extracted_text;
  } else {
    dom.docTextContainer.innerHTML = '<p class="text-mute font-mono" style="font-size:0.78rem;">No extracted text on this page.</p>';
  }
  renderPane2Highlights();

  // Pane 3: Visual Preview (or Text mode)
  await renderPane3Visual(source, pageData);
}

function getPageHighlightsList(sourceId, pageNo) {
  const pageQuestions = state.questions.filter((q) => q.source_id === sourceId && Number(q.source_page) === Number(pageNo));
  const list = [];
  pageQuestions.forEach((q) => {
    const label = `Q${String(state.questions.indexOf(q) + 1).padStart(2, '0')}`;
    if (q.source_snippet) list.push({ snippet: q.source_snippet, slotClass: 'hl-source', qid: q.id, title: `${label} · Source` });
    if (q.question_snippet) list.push({ snippet: q.question_snippet, slotClass: 'hl-question', qid: q.id, title: `${label} · Question` });
    if (q.answer_snippet) list.push({ snippet: q.answer_snippet, slotClass: 'hl-answer', qid: q.id, title: `${label} · Answer` });
  });
  state.standaloneHighlights.forEach((hl) => {
    list.push({ snippet: hl.snippet, slotClass: 'hl-standalone', highlightId: hl.id, title: hl.note || 'Standalone highlight' });
  });
  return { pageQuestions, list };
}

function renderPane2Highlights() {
  if (!state.activeSourceId) return;
  const pageQuestions = state.questions.filter(
    (q) => q.source_id === state.activeSourceId && Number(q.source_page) === Number(state.activePageNo)
  );
  applyHighlights(dom.docTextContainer, {
    questions: pageQuestions,
    standalone: state.standaloneHighlights,
    activeQuestionId: state.activeQuestionId,
  });

  dom.docTextContainer.querySelectorAll('mark[data-hl-slot]').forEach((m) => {
    m.addEventListener('click', (e) => {
      e.stopPropagation();
      if (m.dataset.qid) {
        selectQuestion(m.dataset.qid, { syncSource: false });
      }
    });
  });
}

function hideAllVisualContainers() {
  dom.pdfStage.classList.add('hidden');
  dom.pptxStage.classList.add('hidden');
  dom.docPaperPreview.classList.add('hidden');
  dom.imagePreview.classList.add('hidden');
}

async function renderPane3Visual(source, pageData) {
  dom.pdfEmptyState.classList.add('hidden');
  hideAllVisualContainers();

  if (state.viewMode === 'text') {
    dom.docPaperPreview.classList.remove('hidden');
    dom.docPaperPreview.textContent = pageData.extracted_text || 'No extracted text available.';
    return;
  }

  const ext = getSourceExt(source);
  const { list: highlights } = getPageHighlightsList(source.id, state.activePageNo);
  const onHighlightClick = (hl) => {
    if (hl.qid) selectQuestion(hl.qid, { syncSource: false });
  };

  if (ext === 'txt' || ext === 'docx') {
    dom.docPaperPreview.classList.remove('hidden');
    if (pageData.formatted_html) {
      dom.docPaperPreview.innerHTML = pageData.formatted_html;
    } else {
      dom.docPaperPreview.textContent = pageData.extracted_text || 'No text content on this page.';
    }
    return;
  }

  dom.pdfLoadingState.classList.remove('hidden');
  try {
    const signedUrl = await getSignedSourceUrl(source);
    if (!signedUrl) throw new Error('Missing signed URL');

    if (ext === 'pdf') {
      dom.pdfStage.classList.remove('hidden');
      const maxWidth = Math.max(320, dom.pdfViewport.clientWidth - 40);
      const res = await renderPdfPage({
        url: signedUrl,
        pageNumber: state.activePageNo,
        zoom: state.zoom,
        stageEl: dom.pdfStage,
        canvasEl: dom.pdfCanvas,
        textLayerEl: dom.pdfTextLayer,
        highlightLayerEl: dom.pdfHighlightLayer,
        maxWidth,
        highlights,
        onHighlightClick,
      });
      dom.totalPages.textContent = String(res.numPages);
    } else if (ext === 'pptx') {
      dom.pptxStage.classList.remove('hidden');
      const res = await renderPptxSlide({
        url: signedUrl,
        pageNumber: state.activePageNo,
        stageContainer: dom.pptxStage,
        highlights,
        activeQuestionId: state.activeQuestionId,
        onHighlightClick,
      });
      if (res.numPages) dom.totalPages.textContent = String(res.numPages);
    } else if (ext === 'image') {
      dom.imagePreview.classList.remove('hidden');
      dom.imagePreview.src = signedUrl;
    }
  } catch (err) {
    dom.docPaperPreview.classList.remove('hidden');
    dom.docPaperPreview.textContent = pageData.extracted_text || `Preview unavailable: ${err.message}`;
  } finally {
    dom.pdfLoadingState.classList.add('hidden');
  }
}

function renderPane3QuestionChips() {
  const onPage = state.questions.filter(
    (q) => q.source_id === state.activeSourceId && Number(q.source_page) === Number(state.activePageNo)
  );
  if (!onPage.length) {
    dom.pane3QuestionNav.classList.add('hidden');
    dom.pane3QuestionNav.innerHTML = '';
    return;
  }
  dom.pane3QuestionNav.classList.remove('hidden');
  dom.pane3QuestionNav.innerHTML = onPage
    .map((q) => {
      const label = `Q${String(state.questions.indexOf(q) + 1).padStart(2, '0')}`;
      return `<button type="button" class="q-chip ${q.id === state.activeQuestionId ? 'active' : ''}" data-qid="${esc(q.id)}">${label}</button>`;
    })
    .join('');

  dom.pane3QuestionNav.querySelectorAll('.q-chip').forEach((btn) => {
    btn.addEventListener('click', () => selectQuestion(btn.dataset.qid, { syncSource: false }));
  });
}

function updateSyncBeacon() {
  const q = getActiveQuestion();
  if (q && q.source_id === state.activeSourceId && Number(q.source_page) === Number(state.activePageNo)) {
    dom.syncBadge.classList.remove('hidden');
    dom.syncBadgeText.textContent = `synced → p.${state.activePageNo}`;
  } else {
    dom.syncBadge.classList.add('hidden');
  }
}

/* -------------------- CRUD & Reorder Actions -------------------- */

async function handleAddSection() {
  const title = window.prompt('New section title:', `Section ${state.sections.length + 1}`);
  if (!title || !title.trim()) return;
  const { data, error } = await state.supabase
    .from('quiz_sections')
    .insert({
      quiz_id: state.quizId,
      title: title.trim(),
      sort_order: state.sections.length,
    })
    .select()
    .single();
  if (error) {
    toast(error.message, 'error');
    return;
  }
  state.sections.push(data);
  renderSectionsBar();
  renderActiveEditor();
  toast('Section added', 'success');
}

async function createQuestionWithFields(overrides = {}) {
  const sectionId = state.activeSectionFilter !== 'all' ? state.activeSectionFilter : (state.sections[0]?.id || null);
  const sortOrder = state.questions.length;

  const { data: qRow, error: qErr } = await state.supabase
    .from('questions')
    .insert({
      quiz_id: state.quizId,
      section_id: sectionId,
      source_id: overrides.source_id ?? state.activeSourceId ?? null,
      source_page: overrides.source_page ?? state.activePageNo ?? 1,
      sort_order: sortOrder,
      target_term: overrides.target_term || '',
      source_snippet: overrides.source_snippet || '',
      question_snippet: overrides.question_snippet || '',
      answer_snippet: overrides.answer_snippet || '',
      tier: overrides.tier || 1,
      verification_status: 'unclassified',
    })
    .select()
    .single();

  if (qErr || !qRow) {
    toast(qErr?.message || 'Failed to create question', 'error');
    return null;
  }

  const { data: vRow, error: vErr } = await state.supabase
    .from('question_variants')
    .insert({
      question_id: qRow.id,
      variant_type: overrides.variant_type || 'mcq',
      stem_style: 'blank',
      question_text: overrides.question_text || '',
      choices: overrides.choices || ['', '', '', ''],
      is_default: true,
      sort_order: 0,
    })
    .select()
    .single();

  if (vErr || !vRow) {
    toast(vErr?.message || 'Failed to create question variant', 'error');
    return null;
  }

  const hydrated = hydrateQuestion({ ...qRow, question_variants: [vRow] }, state.questions.length);
  state.questions.push(hydrated);
  state.activeQuestionId = hydrated.id;
  await saveActiveQuestion(hydrated);
  renderAll();
  return hydrated;
}

async function moveActiveQuestion(delta) {
  const idx = state.questions.findIndex((q) => q.id === state.activeQuestionId);
  if (idx === -1) return;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= state.questions.length) return;

  const [item] = state.questions.splice(idx, 1);
  state.questions.splice(nextIdx, 0, item);

  const payloadQuestions = state.questions.map((q, i) => {
    q.sort_order = i;
    q._displayIndex = i;
    return { id: q.id, section_id: q.section_id || null, sort_order: i };
  });
  const payloadSections = state.sections.map((s, i) => ({ id: s.id, sort_order: i }));

  renderQuestionNav();
  const { error } = await state.supabase.rpc('reorder_quiz', {
    p_quiz_id: state.quizId,
    p_sections: payloadSections,
    p_questions: payloadQuestions,
  });
  if (error) {
    toast(error.message || 'Reorder failed', 'error');
  } else {
    setSaveStatus('saved', 'Reordered');
  }
}

async function handleDeleteQuestion() {
  const q = getActiveQuestion();
  if (!q) return;
  const { error } = await state.supabase.from('questions').delete().eq('id', q.id);
  if (error) {
    toast(error.message, 'error');
    return;
  }
  state.questions = state.questions.filter((x) => x.id !== q.id);
  state.activeQuestionId = state.questions[0]?.id || null;
  renderAll();
  renderPane2Highlights();
  toast('Question deleted', 'info');
}

/* -------------------- AI Generate (AQG) & AI Assist -------------------- */

async function handleAqgSubmit(e) {
  e.preventDefault();
  const query = dom.aqgQueryInput.value.trim();
  if (!query) return;

  dom.runAqgBtn.disabled = true;
  dom.aqgStatusMsg.classList.remove('hidden');
  dom.aqgStatusMsg.textContent = 'Running Hybrid RAG + NLP decomposition…';

  try {
    const token = await getAccessToken();
    const res = await fetch('/api/aqg', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        quizId: state.quizId,
        subjectId: state.quiz.subject_id,
        sourceId: dom.aqgSourceSelect.value || undefined,
        query,
        count: Number(dom.aqgCountInput.value) || 5,
        questionType: dom.aqgTypeSelect.value,
        tier: Number(dom.aqgTierSelect.value) || 1,
        provider: dom.aqgProviderSelect.value !== 'auto' ? dom.aqgProviderSelect.value : undefined,
        model: dom.aqgModelInput.value.trim() || undefined,
        apiKey: dom.aqgApiKeyInput.value.trim() || undefined,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `AQG failed (${res.status})`);
    }

    closeModal('aqgModal');
    toast(`Generated ${data.generatedCount ?? data.questions?.length ?? 'new'} question(s)`, 'success');
    logFeatureEvent('aqg_generate', state.quiz.subject_id, { quiz_id: state.quizId });
    await loadStudioData();
  } catch (err) {
    dom.aqgStatusMsg.textContent = err.message;
    toast(err.message, 'error');
  } finally {
    dom.runAqgBtn.disabled = false;
  }
}

async function runAiAssist(q) {
  const btn = document.getElementById('edAiAssistBtn');
  if (btn) btn.disabled = true;
  try {
    const token = await getAccessToken();
    const res = await fetch('/api/aqg-assist', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        quizId: state.quizId,
        questionId: q.id,
        variantType: q.defaultVariant.variant_type,
        tier: q.tier,
        sourceSnippet: q.source_snippet,
        questionSnippet: q.question_snippet,
        answerSnippet: q.answer_snippet,
        targetTerm: q.target_term,
        currentStem: q.defaultVariant.question_text,
        apiKey: dom.aqgApiKeyInput.value.trim() || undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `AI Assist failed (${res.status})`);

    if (data.question_text) q.defaultVariant.question_text = data.question_text;
    if (Array.isArray(data.choices) && data.choices.length) q.defaultVariant.choices = data.choices;
    if (typeof data.correct_answer_index === 'number') q.answerKey.correct_answer_index = data.correct_answer_index;
    if (data.target_term) q.target_term = data.target_term;

    renderActiveEditor();
    await saveActiveQuestion(q);
    toast('AI Assist updated question', 'success');
  } catch (err) {
    toast(err.message || 'AI Assist failed', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* -------------------- Export v2 JSON -------------------- */

function exportV2Json() {
  const payload = {
    formatVersion: 2,
    exportedAt: new Date().toISOString(),
    quiz: {
      id: state.quiz.id,
      title: state.quiz.title,
      description: state.quiz.description || '',
      sections: state.sections.map((s) => ({
        id: s.id,
        title: s.title,
        sort_order: s.sort_order,
      })),
      questions: state.questions.map((q, idx) => ({
        id: q.id,
        sort_order: idx,
        section_id: q.section_id || null,
        source_id: q.source_id || null,
        source_page: q.source_page || 1,
        tier: q.tier || 1,
        verification_status: q.verification_status || 'unclassified',
        target_term: q.target_term || '',
        source_snippet: q.source_snippet || '',
        question_snippet: q.question_snippet || '',
        answer_snippet: q.answer_snippet || '',
        variant_type: q.defaultVariant.variant_type,
        question_text: q.defaultVariant.question_text,
        choices: q.defaultVariant.choices || [],
        correct_answer_index: q.answerKey.correct_answer_index ?? null,
        correct_answer_indices: q.answerKey.correct_answer_indices ?? null,
        expected_text_answers: q.answerKey.expected_text_answers ?? null,
      })),
    },
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(state.quiz.title || 'quiz').replace(/[^a-z0-9_-]+/gi, '_')}.v2.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast('Exported v2 JSON', 'success');
}

/* -------------------- Floating Selection Toolbar (Pane 2 & Pane 3) -------------------- */

function handleSelectionCheck() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) {
    dom.selectionToolbar.classList.add('hidden');
    return;
  }
  const text = sel.toString().trim();
  if (text.length < 2) {
    dom.selectionToolbar.classList.add('hidden');
    return;
  }

  const anchor = sel.anchorNode;
  const inPane2 = dom.docTextContainer.contains(anchor);
  const inPane3 = dom.pdfTextLayer.contains(anchor) || dom.pptxStage.contains(anchor) || dom.docPaperPreview.contains(anchor);
  if (!inPane2 && !inPane3) {
    dom.selectionToolbar.classList.add('hidden');
    return;
  }

  state.pendingSelectionText = text;
  const range = sel.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  const tb = dom.selectionToolbar;
  tb.classList.remove('hidden');

  const top = Math.max(64, rect.top - tb.offsetHeight - 8);
  const left = Math.max(12, Math.min(window.innerWidth - tb.offsetWidth - 12, rect.left));
  tb.style.top = `${top}px`;
  tb.style.left = `${left}px`;
}

function hideSelectionToolbar() {
  dom.selectionToolbar.classList.add('hidden');
  window.getSelection()?.removeAllRanges();
}

async function handleSelectionHighlight() {
  const snippet = state.pendingSelectionText;
  if (!snippet || !state.activeSourceId) return;
  const { data, error } = await state.supabase
    .from('standalone_highlights')
    .insert({
      source_id: state.activeSourceId,
      user_id: state.user.id,
      page_no: state.activePageNo,
      snippet,
      color: 'cyan',
    })
    .select()
    .single();
  hideSelectionToolbar();
  if (error) {
    toast(error.message, 'error');
    return;
  }
  state.standaloneHighlights.push(data);
  renderPane2Highlights();
  if (getSourceExt(getActiveSource()) === 'pdf' || getSourceExt(getActiveSource()) === 'pptx') {
    await loadSourceView();
  }
  toast('Saved standalone highlight', 'success');
}

async function handleSelectionCreateQuestion() {
  const snippet = state.pendingSelectionText;
  hideSelectionToolbar();
  if (!snippet) return;
  await createQuestionWithFields({
    source_id: state.activeSourceId,
    source_page: state.activePageNo,
    source_snippet: snippet,
    question_snippet: snippet,
    question_text: snippet,
  });
  toast('Created question from selection', 'success');
}

async function handleSelectionAssignSlot(slotField) {
  const snippet = state.pendingSelectionText;
  hideSelectionToolbar();
  const q = getActiveQuestion();
  if (!q || !snippet) {
    toast('Select or create a question first', 'error');
    return;
  }
  q[slotField] = snippet;
  if (state.activeSourceId) q.source_id = state.activeSourceId;
  q.source_page = state.activePageNo;
  renderActiveEditor();
  await saveActiveQuestion(q);
  toast(`Updated ${slotField.replace('_', ' ')}`, 'success');
}

/* -------------------- Resizable Splitters & Global Events -------------------- */

function initResizers() {
  const bindDivider = (divider, cssVar, getBounds) => {
    let dragging = false;
    divider.addEventListener('pointerdown', (e) => {
      dragging = true;
      divider.classList.add('dragging');
      divider.setPointerCapture(e.pointerId);
    });
    divider.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const { min, max, compute } = getBounds(e);
      const val = Math.max(min, Math.min(max, compute(e)));
      dom.layoutRoot.style.setProperty(cssVar, `${Math.round(val)}px`);
    });
    const stop = () => {
      dragging = false;
      divider.classList.remove('dragging');
    };
    divider.addEventListener('pointerup', stop);
    divider.addEventListener('pointercancel', stop);
  };

  bindDivider(dom.sourceDivider, '--source-w', () => ({
    min: 78,
    max: 360,
    compute: (e) => e.clientX - dom.layoutRoot.getBoundingClientRect().left,
  }));

  bindDivider(dom.pane1Divider, '--pane1-w', () => ({
    min: 300,
    max: 680,
    compute: (e) => e.clientX - document.getElementById('pane1').getBoundingClientRect().left,
  }));

  bindDivider(dom.pane2Divider, '--pane2-w', () => ({
    min: 220,
    max: 600,
    compute: (e) => e.clientX - document.getElementById('pane2').getBoundingClientRect().left,
  }));
}

function bindGlobalEvents() {
  dom.sourcePanelToggleBtn.addEventListener('click', () => {
    const collapsed = dom.layoutRoot.classList.toggle('source-collapsed');
    dom.sourcePanelToggleBtn.setAttribute('aria-expanded', String(!collapsed));
  });

  // Quiz Title save on blur/Enter
  const saveTitle = async () => {
    const nextTitle = dom.quizTitleInput.value.trim() || 'Untitled Quiz';
    if (!state.quiz || nextTitle === state.quiz.title) return;
    setSaveStatus('saving', 'Saving title…');
    const { error } = await state.supabase
      .from('quizzes')
      .update({ title: nextTitle })
      .eq('id', state.quizId);
    if (error) {
      setSaveStatus('error', 'Title error');
      toast(error.message, 'error');
    } else {
      state.quiz.title = nextTitle;
      setSaveStatus('saved', 'Saved');
    }
  };
  dom.quizTitleInput.addEventListener('blur', saveTitle);
  dom.quizTitleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') dom.quizTitleInput.blur();
  });

  dom.addQuestionBtn.addEventListener('click', () => createQuestionWithFields());
  dom.moveUpBtn.addEventListener('click', () => moveActiveQuestion(-1));
  dom.moveDownBtn.addEventListener('click', () => moveActiveQuestion(1));
  dom.deleteQuestionBtn.addEventListener('click', handleDeleteQuestion);

  dom.syncHighlightsBtn.addEventListener('click', () => {
    renderPane2Highlights();
    toast('Highlights synced', 'info');
  });

  // Page navigation & zoom
  const goToPage = async (p) => {
    const src = getActiveSource();
    if (!src) return;
    const total = Math.max(1, Number(dom.totalPages.textContent) || src.page_count || 1);
    state.activePageNo = Math.max(1, Math.min(total, p));
    updateSyncBeacon();
    await loadSourceView();
  };
  dom.prevPageBtn.addEventListener('click', () => goToPage(state.activePageNo - 1));
  dom.nextPageBtn.addEventListener('click', () => goToPage(state.activePageNo + 1));
  dom.pageInput.addEventListener('change', () => goToPage(Number(dom.pageInput.value) || 1));

  dom.zoomOutBtn.addEventListener('click', async () => {
    state.zoom = Math.max(0.6, +(state.zoom - 0.15).toFixed(2));
    dom.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
    await loadSourceView();
  });
  dom.zoomInBtn.addEventListener('click', async () => {
    state.zoom = Math.min(2.2, +(state.zoom + 0.15).toFixed(2));
    dom.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
    await loadSourceView();
  });

  dom.viewModeToggle.addEventListener('click', async () => {
    state.viewMode = state.viewMode === 'visual' ? 'text' : 'visual';
    dom.viewModeToggle.textContent = state.viewMode === 'visual' ? 'Visual' : 'Text';
    await loadSourceView();
  });

  // Selection toolbar events
  document.addEventListener('mouseup', () => setTimeout(handleSelectionCheck, 20));
  document.addEventListener('keyup', (e) => {
    if (e.shiftKey) setTimeout(handleSelectionCheck, 20);
  });
  dom.selHighlightBtn.addEventListener('click', handleSelectionHighlight);
  dom.selCreateQBtn.addEventListener('click', handleSelectionCreateQuestion);
  dom.selSetSourceBtn.addEventListener('click', () => handleSelectionAssignSlot('source_snippet'));
  dom.selSetQuestionBtn.addEventListener('click', () => handleSelectionAssignSlot('question_snippet'));
  dom.selSetAnswerBtn.addEventListener('click', () => handleSelectionAssignSlot('answer_snippet'));

  // AQG Modal & Export
  dom.openAqgModalBtn.addEventListener('click', () => {
    dom.aqgStatusMsg.classList.add('hidden');
    openModal('aqgModal');
  });
  dom.closeAqgModalBtn.addEventListener('click', () => closeModal('aqgModal'));
  dom.cancelAqgBtn.addEventListener('click', () => closeModal('aqgModal'));
  dom.aqgForm.addEventListener('submit', handleAqgSubmit);
  dom.exportJsonBtn.addEventListener('click', exportV2Json);
}

init();
