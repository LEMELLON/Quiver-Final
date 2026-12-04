import { getSupabase, requireAuth, logFeatureEvent } from '../supabase.js';
import { esc, getParam, toast, openModal, closeModal, setModalDismissHandler } from '../ui.js';
import { applyHighlights, syncActiveHighlight } from '../highlighter.js';
import { renderPdfPage, renderPdfThumbnail, syncActivePdfHighlight, extractPdfPageOcrText } from '../pdf-viewer.js';
import { renderPptxSlide } from '../pptx-viewer.js';
import { renderHighlightableImage } from '../image-viewer.js';
import { fixExtractedText } from '../text-fixer.js';
import {
  TIER_META,
  VERIFY_META,
  TYPE_SHORT,
  getSourceExt,
  fuzzyIncludes,
  computeDataClassification,
  computeDuplicateMap,
  validateQuestionForSave,
  getRequiredSnippetsForType,
} from '../maker-utils.js';
import {
  QWEN_PRESETS,
  PRESET_ORDER,
  formatPresetLabel,
  getSelectedQwenPresetKey,
  setSelectedQwenPresetKey,
  detectQwenCapabilities,
  loadQwenModel,
  unloadQwenModel,
  cancelQwen,
  getQwenStatus,
  onQwenStatusChange,
  getOtherTabGpuModels,
  pingOtherTabGpuModels,
  requestCrossTabGpuOffload,
  onCrossTabGpuChange,
  checkQwenModelCached,
} from '../qwen-local.js';
import {
  LS_AI_PROVIDER,
  LS_AI_MODEL,
  LS_AI_KEY,
  LS_AI_BASE_URL,
  getActiveApiKey,
  getActiveBaseUrl,
  getActiveModel,
  getActiveProvider,
  detectModelsDirect,
} from '../maker-engine/ai-provider.js';
import {
  GPU_OFFLOAD_POLICIES,
  getGpuOffloadPolicy,
  setGpuOffloadPolicy,
  offloadOllamaModel,
  preloadOllamaModel,
  summarizeGpuState,
  detectLoadedGpuModels,
  findVramConflicts,
  pickDefaultLoadedGpuModel,
  offloadAllDetectedOllamaModels,
} from '../maker-engine/gpu-monitor.js';
import {
  getOcrEngineMode,
  setOcrEngineMode,
  checkOcrModelCached,
  preDownloadOcrModel,
  detectOllamaPaddleOcr,
  getOllamaOcrModel,
  createOcrSession,
} from '../ocr-engine.js';
import {
  DEFAULT_CHUNK_TOKENS,
  LS_CHUNK_TOKENS,
  getConfiguredChunkTokens,
  createScanSession,
  estimateScanPlan,
  runSingleScanPass,
  serializeScanSession,
  generateQuestionFromSnippet,
} from '../maker-engine/scan-pipeline.js';
import {
  generateVariantQuestion,
  regenerateChoicesForQuestion,
  rewriteQuestionStem,
} from '../maker-engine/variant-engine.js';
import {
  initFieldSyncBaseline,
  getFieldSyncState,
  reconcileFieldSync,
  applyFieldSync,
  keepFieldAsIs,
  getUnderivableReason,
  inferManualQuestionFields,
} from '../maker-engine/field-sync.js';
import { normalizeTermKeyLoose } from '../maker-engine/text-utils.js';

const STORAGE_BUCKET = 'sources';
const PAGE_SIZE = 20;
const BATCH_SYNC_INTERVAL_MS = 120_000;

const state = {
  user: null,
  supabase: null,
  quizId: null,
  quiz: null,
  sources: [],
  sections: [],
  questions: [],
  answerKeys: new Map(),
  standaloneHighlights: [],
  highlightsCache: new Map(),
  pageCache: new Map(),
  sourcePagesLoaded: new Set(),
  signedUrlCache: new Map(),
  activeSectionFilter: 'all',
  activeTermFilter: null,
  activeTermLabel: null,
  termScope: 'all',
  qScope: 'all',
  qSearch: '',
  qTierFilter: 'all',
  qVerifyFilter: 'all',
  qTypeFilter: 'all',
  qUncheckedOnly: false,
  qDupesOnly: false,
  dismissedDupeIds: new Set(),
  compareTargetId: null,
  dupeCluster: { primaryId: null, dupeIds: [], index: 0 },
  navPage: 0,
  activeQuestionId: null,
  activeSourceId: null,
  activePageNo: 1,
  zoom: 1,
  viewMode: 'visual',
  pendingSelectionText: '',
  lastSelectionText: '',
  saveTimer: null,
  batchSyncTimer: null,
  pane1Floating: false,
  pane1Collapsed: false,
  uncheckedIds: new Set(),
  extensionIds: new Set(),
  dirtyQuestionIds: new Set(),
  scanningSourceId: null,
  scanRunning: false,
  scanStarting: false,
  scanSessionActive: false,
  aiActionBusy: false,
  isCreatingQuestion: false,
  isMutatingQuestion: false,
  isFlushingDirty: false,
  sourceViewSeq: 0,
  pendingScanConfig: null,
  gpuInventory: { allLoaded: [], usableChatModels: [], totalVramMB: 0, ollamaStatus: null, lmStudioStatus: null },
  gpuAutoDefaultApplied: false,
  scanAdvOpen: false,
  scanPreviewPage: 1,
  scanPreviewTimer: null,
  scanPreviewSeq: 0,
  chunkTokens: null,
  selManualTrayOpen: localStorage.getItem('quiver.selToolbarManualOpen') === '1',
};

const dom = {};

function cacheDom() {
  const ids = [
    'layoutRoot', 'sourcePane', 'sourcePanelToggleBtn', 'sourceList',
    'sourceDivider', 'pane1', 'pane1Divider',
    'pane1FloatToggleBtn', 'pane1FloatShell', 'pane1FloatDragHandle',
    'pane1FloatBody', 'pane1DockBtn', 'pane1CollapseBtn', 'pane1FloatResizeHandle',
    'pane1ResizeRight', 'pane1ResizeBottom', 'pane1FloatPill', 'pane1PillLabel',
    'pane1PillExpandBtn', 'pane1PillDockBtn',
    'quizTitleInput', 'questionCountBadge', 'saveStatus',
    'takeQuizLink',
    'sectionsBar', 'addSectionBtn', 'termFilterBanner',
    'questionNav', 'questionNavPager', 'activeEditor', 'emptyQuestionsState',
    'addQuestionBtn', 'moveUpBtn', 'moveDownBtn', 'deleteQuestionBtn',
    'termPanelToggleBtn', 'removeDupesBtn', 'termPanelPopup', 'closeTermPanelBtn',
    'termScopeToggle', 'termSearchInput', 'termBar',
    'qFilterSearch', 'qScopeToggle', 'qFiltersToggleBtn', 'qFilterResetBtn',
    'qFiltersDrawer', 'qFilterTier', 'qFilterVerify', 'qFilterType',
    'qFilterUncheckedBtn', 'qFilterDupesBtn',
    'dupeCompareModal', 'closeDupeCompareBtn', 'dupeCompareReason',
    'dupeCompareClusterBar', 'dupeClusterCount', 'dupeClusterPills',
    'dupePrevBtn', 'dupeNextBtn', 'dupeCompareBody',
    'dupeDeleteOriginalBtn', 'dupeDeleteAllBtn',
    'dupeCompareKeepBtn', 'dupeCompareDeleteBtn',
    'docPanelTitle', 'prevPageBtn', 'pageInput', 'totalPages', 'nextPageBtn',
    'zoomOutBtn', 'zoomLabel', 'zoomInBtn', 'viewModeToggle',
    'syncHighlightsBtn', 'fixTextBtn', 'ocrPageBtn', 'scanPageBtn', 'scanRangeBtn',
    'syncBadge', 'syncBadgeText', 'pane3QuestionNav',
    'pdfViewport', 'pdfEmptyState', 'pdfLoadingState', 'sourceLoadStatusText', 'sourceLoadProgressBar', 'pdfStage',
    'pdfCanvas', 'pdfTextLayer', 'pdfHighlightLayer',
    'pptxStage', 'docPaperPreview', 'imageStage', 'imagePreview', 'imageTextLayer', 'imageHighlightLayer',
    'selectionToolbar', 'selHighlightBtn', 'selTypeSelect', 'selAiGenBtn',
    'selManualToggleBtn', 'selManualTray',
    'selCreateQBtn', 'selSetSourceBtn', 'selSetQuestionBtn', 'selSetAnswerBtn', 'selSetAnswerOutsideBtn',
    'qwenToggleBtn', 'qwenModal', 'closeQwenModalBtn', 'aiProviderSelect',
    'qwenSection', 'qwenPresetSelect', 'qwenProgressBar', 'qwenStatusText',
    'gpuActionProgressWrap', 'gpuActionProgressBar', 'gpuActionStatusText',
    'qwenLoadBtn', 'qwenCancelBtn',
    'gpuStatusPanel', 'gpuVramSummary', 'gpuOfflineBadge', 'gpuOffloadPolicySelect',
    'gpuDetectedBanner', 'gpuDetectedSelectWrap', 'gpuDetectedModelSelect', 'gpuUseDetectedBtn',
    'gpuVramWarnModal', 'gpuVramWarnBody', 'gpuWarnUseLoadedBtn', 'gpuWarnOffloadAndLoadBtn', 'gpuWarnLoadAnywayBtn', 'gpuWarnCancelBtn',
    'aiModalGpuActions', 'gpuOffloadAllBtn',
    'ocrSettingsPanel', 'ocrCacheBadge', 'ocrEngineSelect', 'ocrEngineStatus',
    'ocrProgressWrap', 'ocrProgressBar', 'ocrProgressText', 'ocrPredownloadBtn',
    'byokSection', 'aiBaseUrlRow', 'aiBaseUrlInput', 'aiModelInput', 'aiModelSelect', 'aiModelList', 'aiDetectModelsBtn', 'aiModelStatus',
    'aiApiKeyInput', 'aiKeyToggleBtn', 'aiKeyClearBtn',
    'scanModalShell', 'closeScanModalBtn',
    'scanStartInput', 'scanEndInput', 'scanRangeDepthSelect', 'runScanRangeBtn',
    'toggleScanAdvBtn', 'scanAdvancedPanel',
    'scanWinPrevBtn', 'scanWinNextBtn', 'scanWinStartRange', 'scanWinEndRange',
    'scanWinFill', 'scanWinRangeLabel',
    'scanMiniPreviewLabel', 'scanMiniPreviewBadge', 'scanMiniCanvas', 'scanMiniPptx', 'scanMiniImg', 'scanMiniText',
    'scanOverlapWarn',
    'scanSkipScannedChk', 'scanAdvTokenSummary', 'scanChunkTokensSlider', 'scanChunkTokensVal',
    'scanTokenEstimateSection', 'scanTokenTotalVal', 'scanTokenBreakdown', 'scanTokenAqgBadge',
    'scanGpuDetectedWrap', 'scanGpuDetectedSelect',
    'scanProgressModal', 'scanProgressTitle', 'scanProgressMeta', 'scanProgressModel',
    'scanProgressSplit', 'scanActivityToggleBtn', 'scanActivityPanel', 'scanActivityCount', 'scanCopyAllActivityBtn', 'scanActivityFeed',
    'scanMinimizeBtn', 'scanProgressSteps', 'scanProgressBar', 'scanLiveStatus',
    'scanRingCircle', 'scanRingPct', 'scanConnectBadge', 'scanConnectDetail',
    'scanAiSwitchBar', 'scanAiLockNote', 'scanAiProviderSelect', 'scanAiModelInput', 'scanAiQwenPreset', 'scanTokenBudget',
    'scanAutoContinueChk', 'scanRetryBtn', 'scanContinueBtn',
    'scanElapsedTime', 'scanEtaTime', 'scanQCount',
    'scanCoveredToggleBtn', 'scanCoveredCount', 'scanCoveredPages', 'scanCoveredPopover',
    'scanStartNowBtn', 'scanStopBtn', 'scanDoneBtn',
    'scanProgressPill', 'scanPillSummary', 'scanPillPages', 'scanPillTimer',
    'scanPillExpandBtn', 'scanPillStopBtn', 'scanPillCloseBtn',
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

function getCurrentPageText() {
  if (!state.activeSourceId) return '';
  const pageData = state.pageCache.get(`${state.activeSourceId}:${state.activePageNo}`);
  return pageData?.extracted_text || '';
}

function getAiProvider() {
  return dom.aiProviderSelect?.value || getActiveProvider();
}

function updateAiTopbarBadge(qwenStatus = getQwenStatus()) {
  if (!dom.qwenToggleBtn) return;
  const provider = getAiProvider();
  if (provider !== 'qwen-browser') {
    const names = { gemini: 'Gemini', openai: 'OpenAI', 'openai-compatible': 'Local / Custom' };
    dom.qwenToggleBtn.textContent = `AI · ${names[provider] || provider}`;
    return;
  }
  const pct = Math.max(0, Math.min(100, Math.round((qwenStatus.progress || 0) * 100)));
  dom.qwenToggleBtn.textContent = qwenStatus.state === 'loading'
    ? `AI · Qwen ${pct}%`
    : qwenStatus.state === 'generating'
      ? 'AI · Qwen Running…'
      : qwenStatus.state === 'ready'
        ? 'AI · Qwen Ready'
        : 'AI · Qwen GPU';
}

function hasSavedCloudApiKey() {
  const provider = getActiveProvider();
  return (provider === 'gemini' || provider === 'openai') && Boolean(getActiveApiKey());
}

function applyLoadedGpuModel(item) {
  if (!item) return;
  localStorage.setItem(LS_AI_PROVIDER, item.provider);
  if (item.provider === 'qwen-browser') {
    setSelectedQwenPresetKey(item.model);
    if (dom.qwenPresetSelect) dom.qwenPresetSelect.value = item.model;
  } else if (item.provider === 'openai-compatible') {
    if (item.baseUrl) {
      localStorage.setItem(LS_AI_BASE_URL, item.baseUrl);
      if (dom.aiBaseUrlInput) dom.aiBaseUrlInput.value = item.baseUrl;
    }
    localStorage.setItem(LS_AI_MODEL, item.model);
    if (dom.aiModelInput) dom.aiModelInput.value = item.model;
  }
  if (dom.aiProviderSelect) dom.aiProviderSelect.value = item.provider;
  applyAiProviderUi();
  syncScanAiControls();
  if (dom.scanProgressModel) dom.scanProgressModel.textContent = getProviderDisplayLabel();
  if (dom.scanProgressModal && !dom.scanProgressModal.classList.contains('hidden')) {
    refreshScanRangeUi();
  }
}

async function performFullGpuOffload() {
  const baseUrl = getActiveBaseUrl() || 'http://localhost:11434';
  await unloadQwenModel().catch(() => {});
  const inv = await detectLoadedGpuModels({
    webgpuStatus: null,
    otherTabModels: [],
    ollamaBaseUrl: baseUrl,
  }).catch(() => null);
  if (inv?.ollamaStatus) {
    await offloadAllDetectedOllamaModels(inv.ollamaStatus, baseUrl).catch(() => {});
  } else if (getActiveProvider() === 'openai-compatible') {
    await offloadOllamaModel(getActiveModel('openai-compatible'), baseUrl).catch(() => {});
  }
  await offloadOllamaModel(getOllamaOcrModel(), baseUrl).catch(() => {});
  requestCrossTabGpuOffload();
  const lmLoaded = inv?.lmStudioStatus?.loaded?.length > 0;
  return { lmStudioStillLoaded: lmLoaded };
}

function showGpuVramWarnModal({ conflicts, usableChatModels, targetLabel, totalVramMB }) {
  return new Promise((resolve) => {
    const modal = dom.gpuVramWarnModal;
    if (!modal || !dom.gpuVramWarnBody) {
      resolve('proceed');
      return;
    }
    const conflictNames = conflicts.map((c) => c.label).join(', ');
    const vramStr = totalVramMB > 0
      ? ` (~${totalVramMB >= 1000 ? `${(totalVramMB / 1024).toFixed(1)} GB` : `${totalVramMB} MB`} VRAM in use)`
      : '';
    dom.gpuVramWarnBody.textContent =
      `Already loaded in GPU VRAM${vramStr}: ${conflictNames}. Loading "${targetLabel}" without offloading first may cause a GPU VRAM overload crash.`;

    const defaultLoaded = usableChatModels?.[0] || null;
    if (dom.gpuWarnUseLoadedBtn) {
      dom.gpuWarnUseLoadedBtn.classList.toggle('hidden', !defaultLoaded);
      if (defaultLoaded) {
        dom.gpuWarnUseLoadedBtn.textContent = `Use ${defaultLoaded.model}`;
      }
    }

    let settled = false;
    const cleanup = () => {
      modal.classList.add('hidden');
      dom.gpuWarnCancelBtn?.removeEventListener('click', onCancel);
      dom.gpuWarnLoadAnywayBtn?.removeEventListener('click', onProceed);
      dom.gpuWarnOffloadAndLoadBtn?.removeEventListener('click', onOffload);
      dom.gpuWarnUseLoadedBtn?.removeEventListener('click', onUseLoaded);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKeydown);
    };
    const finish = (choice) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(choice);
    };
    const onCancel = () => finish('cancel');
    const onProceed = () => finish('proceed');
    const onUseLoaded = () => {
      if (defaultLoaded) {
        applyLoadedGpuModel(defaultLoaded);
        toast(`Switched to loaded GPU model: ${defaultLoaded.label}`, 'info');
        finish('switched');
      } else {
        finish('cancel');
      }
    };
    const onOffload = async () => {
      if (dom.gpuWarnOffloadAndLoadBtn) {
        dom.gpuWarnOffloadAndLoadBtn.disabled = true;
        dom.gpuWarnOffloadAndLoadBtn.textContent = 'Offloading…';
      }
      try {
        await performFullGpuOffload();
        await new Promise((r) => setTimeout(r, 250));
      } finally {
        if (dom.gpuWarnOffloadAndLoadBtn) {
          dom.gpuWarnOffloadAndLoadBtn.disabled = false;
          dom.gpuWarnOffloadAndLoadBtn.textContent = 'Offload AI & Load New';
        }
      }
      finish('proceed');
    };
    const onBackdrop = (e) => {
      if (e.target === modal) finish('cancel');
    };
    const onKeydown = (e) => {
      if (e.key === 'Escape') finish('cancel');
    };

    dom.gpuWarnCancelBtn?.addEventListener('click', onCancel);
    dom.gpuWarnLoadAnywayBtn?.addEventListener('click', onProceed);
    dom.gpuWarnOffloadAndLoadBtn?.addEventListener('click', onOffload);
    dom.gpuWarnUseLoadedBtn?.addEventListener('click', onUseLoaded);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKeydown);
    modal.classList.remove('hidden');
  });
}

async function guardGpuVramBeforeLoad({ targetProvider, targetModel, targetLabel }) {
  if (targetProvider === 'gemini' || targetProvider === 'openai') {
    return 'proceed';
  }
  const otherTabs = await pingOtherTabGpuModels(100).catch(() => getOtherTabGpuModels());
  const qwenSt = getQwenStatus();
  const inv = await detectLoadedGpuModels({
    webgpuStatus: {
      loaded: qwenSt.state === 'ready' || qwenSt.state === 'generating',
      vramMB: qwenSt.vramMB || 0,
      presetKey: qwenSt.presetKey || getSelectedQwenPresetKey(),
      params: QWEN_PRESETS[qwenSt.presetKey || getSelectedQwenPresetKey()]?.params,
    },
    otherTabModels: otherTabs,
    ollamaBaseUrl: getActiveBaseUrl() || 'http://localhost:11434',
  }).catch(() => null);

  if (!inv) return 'proceed';
  state.gpuInventory = inv;
  const conflicts = findVramConflicts({
    allLoaded: inv.allLoaded,
    targetProvider,
    targetModel,
  });
  if (!conflicts.length) return 'proceed';

  return showGpuVramWarnModal({
    conflicts,
    usableChatModels: inv.usableChatModels,
    targetLabel: targetLabel || targetModel || targetProvider,
    totalVramMB: inv.totalVramMB,
  });
}

function applyAiProviderUi() {
  const provider = getAiProvider();
  const isQwen = provider === 'qwen-browser';
  const showGpu = isQwen || provider === 'openai-compatible' || (state.gpuInventory?.allLoaded?.length || 0) > 0;
  dom.qwenSection?.classList.toggle('hidden', !isQwen);
  dom.byokSection?.classList.toggle('hidden', isQwen);
  dom.aiBaseUrlRow?.classList.toggle('hidden', provider !== 'openai-compatible');
  dom.gpuStatusPanel?.classList.toggle('hidden', !showGpu);
  dom.gpuOffloadAllBtn?.classList.toggle('hidden', !showGpu);
  dom.qwenLoadBtn?.classList.toggle('hidden', !isQwen);
  if (!isQwen) dom.qwenCancelBtn?.classList.add('hidden');
  dom.aiModalGpuActions?.classList.toggle('hidden', !showGpu && !isQwen);
  updateAiTopbarBadge();
}

/* -------------------- Local Persistence & Draft Cache (R2 / F4 / F5) -------------------- */

function lsKey(prefix) {
  return `quiver.${prefix}.${state.quizId || 'default'}`;
}

function loadIdSetFromStorage(prefix) {
  try {
    const raw = localStorage.getItem(lsKey(prefix));
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveIdSetToStorage(prefix, set) {
  try {
    localStorage.setItem(lsKey(prefix), JSON.stringify(Array.from(set)));
  } catch {
    // Ignore storage quota errors
  }
}

function loadQuestionSectionsMap() {
  try {
    const raw = localStorage.getItem(`quiver.questionSections.${state.quizId}`);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveQuestionSectionsMap() {
  try {
    const map = {};
    state.questions.forEach((q) => {
      if (Array.isArray(q.section_ids) && q.section_ids.length > 0) {
        map[q.id] = q.section_ids.slice();
      }
    });
    localStorage.setItem(`quiver.questionSections.${state.quizId}`, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function loadLocalDrafts() {
  try {
    const raw = localStorage.getItem(lsKey('drafts'));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLocalDrafts(drafts) {
  try {
    localStorage.setItem(lsKey('drafts'), JSON.stringify(drafts));
  } catch {
    // Ignore storage quota errors
  }
}

function snapshotQuestionDraft(q) {
  return {
    section_id: q.section_id || null,
    source_id: q.source_id || null,
    source_page: q.source_page || 1,
    target_term: q.target_term || '',
    source_snippet: q.source_snippet || '',
    question_snippet: q.question_snippet || '',
    answer_snippet: q.answer_snippet || '',
    answer_scope: q.answer_scope || 'inside',
    answer_page: q.answer_page ?? null,
    tier: q.tier || 1,
    verification_status: q.verification_status || 'unclassified',
    defaultVariant: {
      variant_type: q.defaultVariant?.variant_type || 'mcq',
      stem_style: q.defaultVariant?.stem_style || 'blank',
      question_text: q.defaultVariant?.question_text || '',
      choices: Array.isArray(q.defaultVariant?.choices) ? [...q.defaultVariant.choices] : [],
    },
    answerKey: {
      correct_answer_index: q.answerKey?.correct_answer_index ?? null,
      correct_answer_indices: Array.isArray(q.answerKey?.correct_answer_indices) ? [...q.answerKey.correct_answer_indices] : null,
      expected_text_answers: Array.isArray(q.answerKey?.expected_text_answers) ? [...q.answerKey.expected_text_answers] : null,
    },
  };
}

function persistQuestionDraft(q) {
  if (!q?.id) return;
  const drafts = loadLocalDrafts();
  drafts[q.id] = snapshotQuestionDraft(q);
  saveLocalDrafts(drafts);
}

function removeLocalDrafts(qids) {
  if (!qids?.length) return;
  const drafts = loadLocalDrafts();
  let changed = false;
  qids.forEach((id) => {
    if (id in drafts) {
      delete drafts[id];
      changed = true;
    }
  });
  if (changed) saveLocalDrafts(drafts);
}

function buildSavePayload(q) {
  return {
    p_question_id: q.id,
    p_question: {
      section_id: q.section_id || null,
      source_page: q.source_page || 1,
      target_term: q.target_term || '',
      source_snippet: q.source_snippet || '',
      question_snippet: q.question_snippet || '',
      answer_snippet: q.answer_snippet || '',
      answer_scope: q.answer_scope || 'inside',
      answer_page: q.answer_page ?? null,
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
  };
}

function buildSavePayloadJson(q) {
  return JSON.stringify({
    source_id: q.source_id || null,
    payload: buildSavePayload(q),
  });
}

function getSnippetSignature(q) {
  return [
    q.source_id || '',
    q.source_page || 1,
    q.source_snippet || '',
    q.question_snippet || '',
    q.answer_snippet || '',
    q.answer_scope || 'inside',
    q.answer_page ?? '',
  ].join('\u0001');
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

  state.uncheckedIds = loadIdSetFromStorage('unchecked');
  state.extensionIds = loadIdSetFromStorage('extensions');
  state.dismissedDupeIds = loadIdSetFromStorage('dupeDismissed');

  dom.takeQuizLink.href = `/taker.html?quizId=${encodeURIComponent(state.quizId)}`;
  bindGlobalEvents();
  initResizers();
  initPane1Float();
  startBatchSyncLoop();

  await loadStudioData();
  logFeatureEvent('maker_open', state.quiz?.subject_id, { quiz_id: state.quizId });
}

async function loadStudioData() {
  state.dismissedDupeIds = loadIdSetFromStorage('dupeDismissed');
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

  const localDrafts = loadLocalDrafts();
  state.dirtyQuestionIds.clear();

  state.questions = (questionsRes.data || []).map((q, idx) => {
    const hydrated = hydrateQuestion(q, idx);
    const draft = localDrafts[hydrated.id];
    if (draft) {
      hydrated.section_id = draft.section_id ?? hydrated.section_id;
      hydrated.source_id = draft.source_id ?? hydrated.source_id;
      hydrated.source_page = draft.source_page ?? hydrated.source_page;
      hydrated.target_term = draft.target_term ?? hydrated.target_term;
      hydrated.source_snippet = draft.source_snippet ?? hydrated.source_snippet;
      hydrated.question_snippet = draft.question_snippet ?? hydrated.question_snippet;
      hydrated.answer_snippet = draft.answer_snippet ?? hydrated.answer_snippet;
      hydrated.answer_scope = draft.answer_scope ?? hydrated.answer_scope;
      hydrated.answer_page = draft.answer_page ?? hydrated.answer_page;
      hydrated.tier = draft.tier ?? hydrated.tier;
      hydrated.verification_status = draft.verification_status ?? hydrated.verification_status;
      if (draft.defaultVariant) {
        hydrated.defaultVariant.variant_type = draft.defaultVariant.variant_type ?? hydrated.defaultVariant.variant_type;
        hydrated.defaultVariant.stem_style = draft.defaultVariant.stem_style ?? hydrated.defaultVariant.stem_style;
        hydrated.defaultVariant.question_text = draft.defaultVariant.question_text ?? hydrated.defaultVariant.question_text;
        if (Array.isArray(draft.defaultVariant.choices)) {
          hydrated.defaultVariant.choices = [...draft.defaultVariant.choices];
        }
      }
      if (draft.answerKey) {
        hydrated.answerKey.correct_answer_index = draft.answerKey.correct_answer_index ?? null;
        hydrated.answerKey.correct_answer_indices = Array.isArray(draft.answerKey.correct_answer_indices)
          ? [...draft.answerKey.correct_answer_indices]
          : null;
        hydrated.answerKey.expected_text_answers = Array.isArray(draft.answerKey.expected_text_answers)
          ? [...draft.answerKey.expected_text_answers]
          : null;
      }
      initFieldSyncBaseline(hydrated);
      state.dirtyQuestionIds.add(hydrated.id);
    }
    return hydrated;
  });

  if (state.dirtyQuestionIds.size > 0) {
    setSaveStatus('saving', `Cached locally (${state.dirtyQuestionIds.size} pending)`);
  }

  if (!state.activeQuestionId && state.questions.length) {
    state.activeQuestionId = state.questions[0].id;
  } else if (state.activeQuestionId && !state.questions.some((q) => q.id === state.activeQuestionId)) {
    state.activeQuestionId = state.questions[0]?.id || null;
  }

  const activeQ = getActiveQuestion();
  if (activeQ?.source_id && state.sources.some((s) => s.id === activeQ.source_id)) {
    state.activeSourceId = activeQ.source_id;
    state.activePageNo = activeQ.source_page || 1;
  } else if (!state.activeSourceId && state.sources.length) {
    state.activeSourceId = state.sources[0].id;
    state.activePageNo = 1;
  }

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
  const validSecIds = new Set(state.sections.map((s) => s.id));
  const secMap = loadQuestionSectionsMap();
  const rawSecIds = Array.isArray(secMap[q.id]) ? secMap[q.id] : (q.section_id ? [q.section_id] : []);
  const sectionIds = Array.from(new Set(rawSecIds.filter((id) => validSecIds.has(id))));
  const hydrated = {
    ...q,
    _displayIndex: idx,
    section_ids: sectionIds,
    section_id: sectionIds[0] || null,
    answer_scope: q.answer_scope || 'inside',
    answer_page: q.answer_page ?? null,
    variants,
    defaultVariant: def,
    answerKey: key || {
      variant_id: def.id,
      correct_answer_index: null,
      correct_answer_indices: [],
      expected_text_answers: [],
      grading_rubric: null,
    },
  };
  initFieldSyncBaseline(hydrated);
  hydrated._savedSourceId = hydrated.source_id || null;
  hydrated._lastSavedSnippets = getSnippetSignature(hydrated);
  hydrated._lastSavedJson = def.id ? buildSavePayloadJson(hydrated) : null;
  return hydrated;
}

/* -------------------- Rendering -------------------- */

function renderAll() {
  renderSourceList();
  renderSectionsBar();
  renderQuestionNav();
  renderActiveEditor();
  renderTermBar();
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
      const isScanning = state.scanningSourceId === s.id;
      return `
        <div class="source-item-row ${isActive ? 'active' : ''}">
          <button type="button" class="source-item" data-source-id="${esc(s.id)}" title="${esc(s.filename)}">
            <div class="source-badge-icon">${esc(ext)}</div>
            <div class="source-item-meta">
              <div class="source-item-name">${esc(s.filename)}</div>
              <div class="source-item-sub">${s.page_count || '?'}p · ${qCount} Qs</div>
            </div>
          </button>
          <button type="button" class="btn btn-violet btn-sm source-scan-btn" data-scan-source="${esc(s.id)}" ${state.scanningSourceId || isScanBusy() ? 'disabled' : ''}>
            ${isScanning ? 'Scanning…' : '✨ Scan Whole Source'}
          </button>
        </div>
      `;
    })
    .join('');

  dom.sourceList.querySelectorAll('.source-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.activeSourceId = btn.dataset.sourceId;
      state.activePageNo = 1;
      if (dom.termSearchInput) dom.termSearchInput.value = '';
      renderSourceList();
      if (state.qScope !== 'all') {
        state.navPage = 0;
        renderQuestionNav();
      }
      renderTermBar();
      updateSyncBeacon();
      await loadSourceView();
    });
  });

  dom.sourceList.querySelectorAll('[data-scan-source]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleWholeSourceScan(btn.dataset.scanSource);
    });
  });
}

function renderSectionsBar() {
  const chips = [
    `<button type="button" class="section-chip ${state.activeSectionFilter === 'all' ? 'active' : ''}" data-sec="all">All (${state.questions.length})</button>`,
    ...state.sections.map((sec) => {
      const count = state.questions.filter((q) => (Array.isArray(q.section_ids) ? q.section_ids.includes(sec.id) : q.section_id === sec.id)).length;
      return `<div class="section-chip-wrap ${state.activeSectionFilter === sec.id ? 'active' : ''}"><button type="button" class="section-chip" data-sec="${esc(sec.id)}">${esc(sec.title)} (${count})</button><button type="button" class="section-chip-rm" data-del-sec="${esc(sec.id)}" title="Delete section">✕</button></div>`;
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
      state.navPage = 0;
      renderSectionsBar();
      renderQuestionNav();
    });
  });
  dom.sectionsBar.querySelectorAll('[data-del-sec]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleDeleteSection(btn.dataset.delSec);
    });
  });
  const addBtn = document.getElementById('addSectionBtn');
  if (addBtn) addBtn.addEventListener('click', handleAddSection);
}

function getDuplicateMap() {
  return computeDuplicateMap(state.questions, {
    dismissedIds: state.dismissedDupeIds,
    extensionIds: state.extensionIds,
  });
}

function getFilteredQuestions(dupes = getDuplicateMap()) {
  let list = state.questions;
  if (state.activeSectionFilter !== 'all') {
    list = list.filter((q) => (Array.isArray(q.section_ids) ? q.section_ids.includes(state.activeSectionFilter) : q.section_id === state.activeSectionFilter));
  }
  if (state.activeTermFilter) {
    const target = normalizeTermKeyLoose(state.activeTermFilter);
    const termFiltered = list.filter((q) => normalizeTermKeyLoose(q.target_term || '') === target);
    if (!termFiltered.length) {
      state.activeTermFilter = null;
      state.activeTermLabel = null;
    } else {
      list = termFiltered;
    }
  }
  if (state.qScope === 'source') {
    list = list.filter((q) => q.source_id === state.activeSourceId);
  } else if (state.qScope === 'page') {
    list = list.filter((q) => q.source_id === state.activeSourceId && Number(q.source_page) === Number(state.activePageNo));
  }
  if (state.qTierFilter !== 'all') {
    list = list.filter((q) => Number(q.tier || 1) === Number(state.qTierFilter));
  }
  if (state.qVerifyFilter !== 'all') {
    list = list.filter((q) => computeDataClassification(q) === state.qVerifyFilter);
  }
  if (state.qUncheckedOnly) {
    list = list.filter((q) => state.uncheckedIds.has(q.id));
  }
  if (state.qDupesOnly) {
    list = list.filter((q) => dupes.has(q.id));
  }
  if (state.qTypeFilter !== 'all') {
    list = list.filter((q) => (q.defaultVariant?.variant_type || 'mcq') === state.qTypeFilter);
  }
  const searchNeedle = (state.qSearch || '').trim().toLowerCase();
  if (searchNeedle) {
    list = list.filter((q) => {
      if ((q.target_term || '').toLowerCase().includes(searchNeedle)) return true;
      if ((q.defaultVariant?.question_text || '').toLowerCase().includes(searchNeedle)) return true;
      const choices = q.defaultVariant?.choices;
      if (Array.isArray(choices) && choices.some((c) => String(c || '').toLowerCase().includes(searchNeedle))) return true;
      return false;
    });
  }
  return list;
}

function renderQuestionNav() {
  const dupes = getDuplicateMap();
  const confirmedIds = [];
  for (const [qid, info] of dupes.entries()) {
    if (info?.severity === 'confirmed') confirmedIds.push(qid);
  }
  if (dom.removeDupesBtn) {
    dom.removeDupesBtn.classList.toggle('hidden', confirmedIds.length === 0);
    if (confirmedIds.length > 0) {
      dom.removeDupesBtn.textContent = `Remove Confirmed (${confirmedIds.length})`;
    }
  }

  if (dom.qFilterUncheckedBtn) {
    dom.qFilterUncheckedBtn.textContent = `Unchecked (${state.uncheckedIds.size})`;
    dom.qFilterUncheckedBtn.classList.toggle('active', state.qUncheckedOnly);
  }
  if (dom.qFilterDupesBtn) {
    dom.qFilterDupesBtn.textContent = `Dupes (${dupes.size})`;
    dom.qFilterDupesBtn.classList.toggle('active', state.qDupesOnly);
  }
  const drawerActiveCount =
    (state.qTierFilter !== 'all' ? 1 : 0) +
    (state.qVerifyFilter !== 'all' ? 1 : 0) +
    (state.qTypeFilter !== 'all' ? 1 : 0) +
    (state.qUncheckedOnly ? 1 : 0) +
    (state.qDupesOnly ? 1 : 0);
  if (dom.qFiltersToggleBtn) {
    dom.qFiltersToggleBtn.textContent = drawerActiveCount > 0 ? `Filters (${drawerActiveCount})` : 'Filters';
    dom.qFiltersToggleBtn.classList.toggle('has-active', drawerActiveCount > 0);
  }
  const allFiltersDefault =
    state.qScope === 'all' &&
    !(state.qSearch || '').trim() &&
    drawerActiveCount === 0 &&
    state.activeSectionFilter === 'all' &&
    !state.activeTermFilter;
  if (dom.qFilterResetBtn) {
    dom.qFilterResetBtn.classList.toggle('hidden', allFiltersDefault);
  }

  const list = getFilteredQuestions(dupes);

  if (dom.termFilterBanner) {
    if (state.activeTermFilter) {
      dom.termFilterBanner.classList.remove('hidden');
      dom.termFilterBanner.innerHTML = `
        <span>Filtering term: <strong>${esc(state.activeTermLabel || state.activeTermFilter)}</strong></span>
        <button type="button" id="clearTermFilterBtn" class="icon-btn btn-sm">Clear</button>
      `;
      document.getElementById('clearTermFilterBtn')?.addEventListener('click', () => {
        state.activeTermFilter = null;
        state.activeTermLabel = null;
        state.navPage = 0;
        renderQuestionNav();
        renderTermBar();
      });
    } else {
      dom.termFilterBanner.classList.add('hidden');
    }
  }

  if (!state.questions.length) {
    dom.questionNav.innerHTML = '';
    dom.questionNavPager.classList.add('hidden');
    dom.emptyQuestionsState.classList.remove('hidden');
    updatePane1PillLabel();
    return;
  }
  dom.emptyQuestionsState.classList.add('hidden');
  updatePane1PillLabel();

  if (!list.length) {
    dom.questionNav.innerHTML = '<div class="text-mute font-mono" style="font-size:0.74rem;padding:6px 2px;">No questions match active filters.</div>';
    dom.questionNavPager.classList.add('hidden');
    dom.questionNavPager.innerHTML = '';
    return;
  }

  const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  state.navPage = Math.max(0, Math.min(state.navPage, totalPages - 1));
  const slice = list.slice(state.navPage * PAGE_SIZE, (state.navPage + 1) * PAGE_SIZE);

  dom.questionNav.innerHTML = slice
    .map((q) => {
      const idx = state.questions.indexOf(q);
      const label = `Q${String(idx + 1).padStart(2, '0')}`;
      const isActive = q.id === state.activeQuestionId;
      const typeTag = TYPE_SHORT[q.defaultVariant?.variant_type || 'mcq'] || 'MCQ';
      const tier = [1, 2, 3].includes(Number(q.tier)) ? Number(q.tier) : 1;
      const dupInfo = dupes.get(q.id);
      const dupeClass = dupInfo ? (dupInfo.severity === 'confirmed' ? 'is-dupe' : 'is-dupe-suspected') : '';
      const isUnchecked = state.uncheckedIds.has(q.id);
      const status = computeDataClassification(q);
      const previewText = q.target_term || q.defaultVariant?.question_text || status;
      const tooltip = dupInfo ? `${previewText} · ${dupInfo.reason}` : previewText;
      return `
        <button type="button" class="q-chip ${esc(status)} ${isActive ? 'active' : ''} ${dupeClass} ${isUnchecked ? 'is-unchecked' : ''}" data-qid="${esc(q.id)}" title="${esc(tooltip)}">
          <span class="q-dot"></span>
          <span>${label}</span>
          <span class="q-type-tag">${esc(typeTag)}</span>
          <span class="q-tier-tag q-tier-${tier}">T${tier}</span>
        </button>
      `;
    })
    .join('');

  dom.questionNav.querySelectorAll('.q-chip').forEach((chip) => {
    chip.addEventListener('click', () => selectQuestion(chip.dataset.qid, { viaUserClick: true }));
  });

  if (totalPages > 1) {
    dom.questionNavPager.classList.remove('hidden');
    const blockStart = Math.floor(state.navPage / 10) * 10;
    const blockEnd = Math.min(totalPages, blockStart + 10);
    const pageButtons = [];
    for (let i = blockStart; i < blockEnd; i++) {
      const start = i * PAGE_SIZE + 1;
      const end = Math.min((i + 1) * PAGE_SIZE, list.length);
      pageButtons.push(`<button type="button" class="nav-pager-btn ${i === state.navPage ? 'active' : ''}" data-nav-page="${i}" title="${start}–${end}">${i + 1}</button>`);
    }
    dom.questionNavPager.innerHTML = `
      <button type="button" class="nav-pager-arrow" data-nav-dir="-1" ${state.navPage === 0 ? 'disabled' : ''}>‹ Prev</button>
      ${pageButtons.join('')}
      <button type="button" class="nav-pager-arrow" data-nav-dir="1" ${state.navPage >= totalPages - 1 ? 'disabled' : ''}>Next ›</button>
    `;
    dom.questionNavPager.querySelectorAll('[data-nav-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.navPage = Number(btn.dataset.navPage);
        renderQuestionNav();
      });
    });
    dom.questionNavPager.querySelectorAll('[data-nav-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.navPage = Math.max(0, Math.min(totalPages - 1, state.navPage + Number(btn.dataset.navDir)));
        renderQuestionNav();
      });
    });
  } else {
    dom.questionNavPager.classList.add('hidden');
    dom.questionNavPager.innerHTML = '';
  }
}

async function selectQuestion(qid, { syncSource = true, viaUserClick = true } = {}) {
  state.activeQuestionId = qid;
  if (viaUserClick && qid && state.uncheckedIds.has(qid)) {
    state.uncheckedIds.delete(qid);
    saveIdSetToStorage('unchecked', state.uncheckedIds);
  }

  const q = getActiveQuestion();
  let termFilterCleared = false;
  if (
    state.activeTermFilter &&
    q &&
    normalizeTermKeyLoose(q.target_term || '') !== normalizeTermKeyLoose(state.activeTermFilter)
  ) {
    state.activeTermFilter = null;
    state.activeTermLabel = null;
    termFilterCleared = true;
  }

  const filtered = getFilteredQuestions();
  const filteredIdx = filtered.findIndex((item) => item.id === qid);
  if (filteredIdx !== -1) {
    state.navPage = Math.floor(filteredIdx / PAGE_SIZE);
  }

  renderQuestionNav();
  if (termFilterCleared) renderTermBar();
  renderActiveEditor();
  syncActiveSourceHighlight();
  updatePane1PillLabel();

  if (syncSource && q && q.source_id && state.sources.some((s) => s.id === q.source_id)) {
    const changed = state.activeSourceId !== q.source_id || state.activePageNo !== (q.source_page || 1);
    state.activeSourceId = q.source_id;
    state.activePageNo = q.source_page || 1;
    renderSourceList();
    if (changed) await loadSourceView();
  }
  updateSyncBeacon();
}

function renderFieldSyncBarHtml(q, pair) {
  const sync = getFieldSyncState(q, pair);
  if (sync.state === 'desynced') {
    const msg = pair === 'term'
      ? `Sync from Answer Snippet: <strong>${esc(sync.derived || '')}</strong>`
      : 'Stem differs from blanked Question Snippet';
    const syncId = pair === 'term' ? 'syncTermBtn' : 'syncStemBtn';
    const keepId = pair === 'term' ? 'keepTermBtn' : 'keepStemBtn';
    return `
      <div class="field-sync-bar">
        <span>${msg}</span>
        <div class="field-sync-actions">
          <button type="button" id="${syncId}" class="field-sync-btn" title="${esc(sync.derived || '')}">↻ Sync</button>
          <button type="button" id="${keepId}" class="field-sync-btn">Keep mine</button>
        </div>
      </div>
    `;
  }
  if (sync.state === 'underivable') {
    const reason = getUnderivableReason(q, pair);
    const keepId = pair === 'term' ? 'keepTermBtn' : 'keepStemBtn';
    return `
      <div class="field-sync-bar underivable">
        <span>Can't derive: ${esc(reason)}</span>
        <div class="field-sync-actions">
          <button type="button" class="field-sync-btn" disabled title="${esc(reason)}">↻ Sync</button>
          <button type="button" id="${keepId}" class="field-sync-btn">Keep mine</button>
        </div>
      </div>
    `;
  }
  return '';
}

function renderSnippetPanel(q, field, tierMeta, pageText) {
  const isSource = field === 'source';
  const isQuestion = field === 'question';
  const isAnswer = field === 'answer';

  const slotKey = isSource ? 'source_snippet' : isQuestion ? 'question_snippet' : 'answer_snippet';
  const snippet = q[slotKey] || '';
  const slotClass = isSource ? 'slot-source' : isQuestion ? 'slot-question' : 'slot-answer';
  const title = isSource
    ? 'Source Snippet (Amber)'
    : isQuestion
      ? `Question Snippet (${esc(tierMeta.short)})`
      : 'Answer Snippet (Green)';

  const pageStatus = (() => {
    if (!snippet.trim()) return '<span class="badge badge-mute">Empty</span>';
    if (isAnswer && q.answer_scope === 'outside') {
      return `<span class="snippet-badge-outside">Outside source · p.${Number(q.answer_page || q.source_page || 1)}</span>`;
    }
    if ((isQuestion || isAnswer) && q.source_snippet && !fuzzyIncludes(q.source_snippet, snippet)) {
      return '<span class="snippet-badge-warn">⚠ Outside source</span>';
    }
    if (!pageText) return '<span class="badge">Set</span>';
    return fuzzyIncludes(pageText, snippet)
      ? '<span class="badge badge-success">Found</span>'
      : `<span class="badge badge-danger">Not on p.${state.activePageNo}</span>`;
  })();

  const quoteHtml = snippet.trim()
    ? `<blockquote class="snippet-quote ${isAnswer ? 'is-answer' : ''}"><em>${esc(snippet)}</em></blockquote>`
    : '<p class="snippet-empty">No snippet assigned yet.</p>';

  const scanLabel = isSource ? 'Scan Source' : isQuestion ? 'Scan Question' : 'Scan Answer';

  return `
    <div class="snippet-panel snippet-slot ${slotClass}" data-snippet-panel="${esc(field)}">
      <div class="snippet-panel-head">
        <span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span>${title}</span>
          ${pageStatus}
        </span>
        <div class="snippet-panel-actions">
          <button type="button" class="snippet-action-btn ed-locate-slot" data-field="${esc(field)}" ${snippet.trim() ? '' : 'disabled'}>Locate 🔍</button>
          ${!isSource ? `<button type="button" class="snippet-action-btn ed-edit-slot" data-field="${esc(field)}">✎ Edit</button>` : ''}
          <button type="button" class="snippet-action-btn ed-scan-slot" data-slot="${esc(slotKey)}">${scanLabel}</button>
          ${isAnswer ? '<button type="button" class="snippet-action-btn ed-scan-slot" data-slot="answer_outside">➕ Answer outside source</button>' : ''}
        </div>
      </div>
      <div class="snippet-view" data-snippet-view="${esc(field)}">
        ${quoteHtml}
      </div>
      ${!isSource ? `
        <div class="snippet-inline-edit hidden" data-snippet-edit="${esc(field)}">
          <textarea class="input-base snippet-edit-input" rows="2" placeholder="${isQuestion ? 'Sentence used to form the question…' : 'Exact answer span in source…'}">${esc(snippet)}</textarea>
          <div style="display:flex;justify-content:flex-end;gap:6px;margin-top:6px;">
            <button type="button" class="icon-btn btn-sm ed-cancel-slot-edit" data-field="${esc(field)}">Cancel</button>
            <button type="button" class="btn btn-primary btn-sm ed-save-slot-edit" data-field="${esc(field)}">Save</button>
          </div>
        </div>
      ` : ''}
    </div>
  `;
}

async function locateQuestionSnippet(q, field) {
  if (!q) return;
  const isOutsideAnswer = field === 'answer' && q.answer_scope === 'outside';
  const targetPage = isOutsideAnswer ? (Number(q.answer_page) || Number(q.source_page) || 1) : (Number(q.source_page) || 1);
  const targetSourceId = q.source_id || state.activeSourceId;
  if (!targetSourceId) {
    toast('No source linked to this question', 'info');
    return;
  }
  const changed = state.activeSourceId !== targetSourceId || Number(state.activePageNo) !== targetPage;
  state.activeSourceId = targetSourceId;
  state.activePageNo = targetPage;
  if (changed) {
    renderSourceList();
    updateSyncBeacon();
    await loadSourceView();
  }

  requestAnimationFrame(() => {
    const containers = [dom.pdfHighlightLayer, dom.imageHighlightLayer, dom.docPaperPreview, dom.pptxStage].filter(Boolean);
    let targetEl = null;
    for (const c of containers) {
      targetEl = c.querySelector(`mark[data-qid="${q.id}"], .pdf-hl-box[data-qid="${q.id}"], [data-qid="${q.id}"]`);
      if (targetEl) break;
    }
    if (!targetEl) {
      toast(`Jumped to p.${targetPage} (highlight box not matched on canvas)`, 'info');
      return;
    }
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    targetEl.classList.remove('locate-pulse');
    void targetEl.offsetWidth;
    targetEl.classList.add('locate-pulse');
    setTimeout(() => targetEl.classList.remove('locate-pulse'), 1800);
  });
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
  const reqSnip = getRequiredSnippetsForType(vType);
  const choices = Array.isArray(v.choices) ? v.choices : [];

  const tierMeta = TIER_META[Number(q.tier) || 1] || TIER_META[1];
  const pageText = q.source_id === state.activeSourceId && Number(q.source_page) === Number(state.activePageNo)
    ? getCurrentPageText()
    : '';
  const autoVerify = computeDataClassification(q, pageText);
  const verifyMeta = VERIFY_META[autoVerify] || VERIFY_META.unclassified;
  q.verification_status = autoVerify;

  const isUnchecked = state.uncheckedIds.has(q.id);
  const isExtension = q.definition_type === 'extension' || state.extensionIds.has(q.id);
  const dupes = getDuplicateMap();
  const dup = dupes.get(q.id);
  const matchIdx = dup?.matchId ? state.questions.findIndex((x) => x.id === dup.matchId) : -1;
  const matchQ = matchIdx !== -1 ? state.questions[matchIdx] : null;
  const matchNum = matchIdx !== -1 ? String(matchIdx + 1).padStart(2, '0') : '?';
  const dupeBannerHtml = dup
    ? `
      <div class="dupe-banner ${dup.severity === 'confirmed' ? 'is-confirmed' : 'is-suspected'}">
        <span class="dupe-banner-msg">⚠ ${dup.severity === 'confirmed' ? 'Confirmed' : 'Suspected'} duplicate of Q${esc(matchNum)} — ${esc(dup.reason || '')}</span>
        <div class="dupe-banner-actions">
          <button id="edDupeCompareBtn" type="button" class="btn btn-sm">Compare</button>
          <button id="edDupeKeepBtn" type="button" class="btn btn-sm">Keep Both</button>
          <button id="edDupeDeleteBtn" type="button" class="btn btn-danger btn-sm">Delete This</button>
        </div>
      </div>
    `
    : '';

  const sourceOpts = [
    '<option value="">— No linked source —</option>',
    ...state.sources.map((s) => `<option value="${esc(s.id)}" ${q.source_id === s.id ? 'selected' : ''}>${esc(s.filename)}</option>`),
  ].join('');

  const qSectionIds = Array.isArray(q.section_ids) ? q.section_ids : [];
  const secMenuItems = state.sections.map((sec) => {
    const checked = qSectionIds.includes(sec.id) ? 'checked' : '';
    return `<label class="sec-menu-item"><input type="checkbox" data-sec-chk="${esc(sec.id)}" ${checked} /><span>${esc(sec.title)}</span></label>`;
  }).join('');
  const secTagPills = qSectionIds
    .map((id) => state.sections.find((s) => s.id === id))
    .filter(Boolean)
    .map((sec) => `<span class="q-section-tag">${esc(sec.title)} <button type="button" class="q-section-tag-rm" data-untag-sec="${esc(sec.id)}" title="Remove section">✕</button></span>`)
    .join('');

  dom.activeEditor.innerHTML = `
    <div class="editor-card">
      <div class="editor-auto-bar">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span class="badge ${tierMeta.badgeClass}" title="Auto-assigned by AI importance classification">${esc(tierMeta.label)}</span>
          <span class="badge ${verifyMeta.badgeClass}" title="Auto-computed from 3-slot snippet grounding">${esc(verifyMeta.label)}</span>
          ${isUnchecked ? '<span class="badge badge-unchecked" title="Newly generated — click chip to mark checked">Unchecked</span>' : ''}
          ${isExtension ? '<span class="badge badge-extension" title="Extension question — protected from duplicate removal">Extension</span>' : ''}
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <div class="sec-menu-wrap">
            <button id="edSecBtn" type="button" class="btn btn-sm" aria-haspopup="true" aria-expanded="false">Sections${qSectionIds.length ? ` (${qSectionIds.length})` : ''} ▾</button>
            <div id="edSecMenu" class="sec-menu hidden" role="menu">
              ${secMenuItems || '<div class="sec-menu-empty">No sections yet</div>'}
              <button type="button" id="edQuickAddSecBtn" class="sec-menu-add">+ New section</button>
            </div>
          </div>
          <div class="dup-wrap">
            <button id="edDupBtn" type="button" class="btn btn-sm" aria-haspopup="true" aria-expanded="false">Duplicate ▾</button>
            <div id="edDupMenu" class="dup-menu hidden" role="menu">
              <button type="button" data-dup-mode="copy">Exact Copy</button>
              <button type="button" data-dup-mode="mcq">✨ MCQ Variant</button>
              <button type="button" data-dup-mode="true_false">✨ True / False Variant</button>
              <button type="button" data-dup-mode="checkbox">✨ Checkbox Variant</button>
              <button type="button" data-dup-mode="sentence">✨ Sentence Variant</button>
              <button type="button" data-dup-mode="situational">✨ Situational Variant</button>
              <button type="button" data-dup-mode="rephrased">✨ Rephrased Variant</button>
            </div>
          </div>
        </div>
      </div>

      ${dupeBannerHtml}

      ${secTagPills ? `<div class="q-section-tags">${secTagPills}</div>` : ''}

      <div style="margin-bottom:10px;">
        <label class="field-label" for="edType">Question Type</label>
        <select id="edType" class="input-base">
          <option value="mcq" ${vType === 'mcq' ? 'selected' : ''}>Multiple Choice (MCQ)</option>
          <option value="true_false" ${vType === 'true_false' ? 'selected' : ''}>True / False</option>
          <option value="checkbox" ${vType === 'checkbox' ? 'selected' : ''}>Checkbox (Multi-Select)</option>
          <option value="sentence" ${vType === 'sentence' ? 'selected' : ''}>Sentence / Fill-in</option>
          <option value="situational" ${vType === 'situational' ? 'selected' : ''}>Situational</option>
        </select>
      </div>

      <div class="editor-grid-2" style="margin-bottom:10px;">
        <div>
          <label class="field-label" for="edSource">Source Doc</label>
          <select id="edSource" class="input-base">${sourceOpts}</select>
        </div>
        <div>
          <label class="field-label" for="edPage">Source Page</label>
          <div style="display:flex;gap:5px;">
            <input id="edPage" type="number" min="1" class="input-base" value="${Number(q.source_page || 1)}" />
            <button id="edJumpPageBtn" type="button" class="icon-btn btn-sm" title="Jump Source Viewer to page">Go</button>
          </div>
        </div>
      </div>

      <div style="margin-bottom:10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;gap:8px;flex-wrap:wrap;">
          <label class="field-label" for="edStem" style="margin:0;">Question Stem</label>
          <div style="display:flex;align-items:center;gap:6px;">
            <button id="edSmartFillBtn" type="button" class="btn btn-sm" title="Auto-fill stem, target term, and choices from snippets">✨ Smart Fill</button>
            <button id="edAiAssistBtn" type="button" class="btn btn-violet btn-sm">✦ Rewrite Stem</button>
          </div>
        </div>
        <textarea id="edStem" class="input-base" rows="3" placeholder="${vType === 'situational' ? 'Describe the scenario, then ask what to do…' : 'Enter question stem…'}">${esc(v.question_text || '')}</textarea>
        <div data-sync-row="question">${renderFieldSyncBarHtml(q, 'question')}</div>
      </div>

      <div id="edAnswerArea" style="margin-bottom:12px;">
        ${renderAnswerEditorHtml(vType, choices, key)}
      </div>

      <div style="border-top:1px solid var(--border);padding-top:10px;">
        <div style="margin-bottom:8px;">
          <label class="field-label" for="edTargetTerm">Target Term (Polysemy Key)</label>
          <input id="edTargetTerm" type="text" class="input-base" value="${esc(q.target_term || '')}" placeholder="e.g. bank, mitosis, gradient…" />
          <div data-sync-row="term">${renderFieldSyncBarHtml(q, 'term')}</div>
        </div>

        ${reqSnip.source ? renderSnippetPanel(q, 'source', tierMeta, pageText) : ''}
        ${reqSnip.question ? renderSnippetPanel(q, 'question', tierMeta, pageText) : ''}
        ${reqSnip.answer ? renderSnippetPanel(q, 'answer', tierMeta, pageText) : ''}
      </div>

      <div id="edValidationMsg" class="ed-validation-msg hidden"></div>

      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:8px;">
        <button id="edSaveBtn" type="button" class="btn btn-primary btn-sm">Save Question</button>
      </div>
    </div>
  `;

  bindEditorEvents(q);
  if (dup) {
    document.getElementById('edDupeCompareBtn')?.addEventListener('click', () => openDupeCompareModal(q, matchQ));
    document.getElementById('edDupeKeepBtn')?.addEventListener('click', () => dismissDuplicate(q.id));
    document.getElementById('edDupeDeleteBtn')?.addEventListener('click', () => deleteQuestionById(q.id));
  }
}

function renderAnswerEditorHtml(vType, choices, key) {
  if (vType === 'true_false') {
    const idx = key.correct_answer_index == null ? -1 : Number(key.correct_answer_index);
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

  if (vType === 'sentence') {
    const expected = Array.isArray(key.expected_text_answers) ? key.expected_text_answers.join('\n') : '';
    return `
      <label class="field-label" for="edExpectedText">Expected Answer(s) (one per line)</label>
      <textarea id="edExpectedText" class="input-base" rows="2" placeholder="Accepted answer(s)…">${esc(expected)}</textarea>
    `;
  }

  const isMulti = vType === 'checkbox';
  const safeChoices = choices.length ? choices : ['', '', '', ''];
  const correctIdx = key.correct_answer_index == null ? -1 : Number(key.correct_answer_index);
  const correctIndices = new Set(Array.isArray(key.correct_answer_indices) ? key.correct_answer_indices : []);

  return `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;flex-wrap:wrap;">
      <label class="field-label" style="margin:0;">Choices (${isMulti ? 'Check all correct' : 'Select correct'})</label>
      <div style="display:flex;gap:6px;">
        <button id="edRegenChoicesBtn" type="button" class="btn btn-violet btn-sm" title="Regenerate distractors with AI">↻ Regen Choices</button>
        <button id="edAddChoiceBtn" type="button" class="icon-btn btn-sm">+ Choice</button>
      </div>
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

function scheduleSave(q = getActiveQuestion()) {
  if (!q?.id) return;
  persistQuestionDraft(q);
  state.dirtyQuestionIds.add(q.id);
  setSaveStatus('saving', `Cached locally (${state.dirtyQuestionIds.size} pending)`);
}

function bindFieldSyncButtons(q, pair) {
  const row = dom.activeEditor.querySelector(`[data-sync-row="${pair}"]`);
  if (!row) return;
  row.querySelectorAll('.field-sync-btn').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
  });
  if (pair === 'term') {
    row.querySelector('#syncTermBtn')?.addEventListener('click', () => {
      if (applyFieldSync(q, 'term')) {
        renderActiveEditor();
        renderTermBar();
        scheduleSave(q);
      }
    });
    row.querySelector('#keepTermBtn')?.addEventListener('click', () => {
      keepFieldAsIs(q, 'term');
      patchFieldSyncRow(q, 'term');
    });
  } else {
    row.querySelector('#syncStemBtn')?.addEventListener('click', () => {
      if (applyFieldSync(q, 'question')) {
        renderActiveEditor();
        scheduleSave(q);
      }
    });
    row.querySelector('#keepStemBtn')?.addEventListener('click', () => {
      keepFieldAsIs(q, 'question');
      patchFieldSyncRow(q, 'question');
    });
  }
}

function patchFieldSyncRow(q, pair) {
  const row = dom.activeEditor.querySelector(`[data-sync-row="${pair}"]`);
  if (!row) return;
  row.innerHTML = renderFieldSyncBarHtml(q, pair);
  bindFieldSyncButtons(q, pair);
}

function bindEditorEvents(q) {
  const syncFromDom = () => {
    const v = q.defaultVariant;
    const key = q.answerKey;
    q.source_id = document.getElementById('edSource').value || null;
    q.source_page = Math.max(1, Number(document.getElementById('edPage').value) || 1);
    q.target_term = document.getElementById('edTargetTerm').value;

    v.variant_type = document.getElementById('edType').value;
    v.question_text = document.getElementById('edStem').value;

    if (v.variant_type === 'true_false') {
      v.choices = ['True', 'False'];
      const checked = document.querySelector('input[name="tfChoice"]:checked');
      key.correct_answer_index = checked ? Number(checked.value) : null;
      key.correct_answer_indices = null;
      key.expected_text_answers = null;
    } else if (v.variant_type === 'sentence') {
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
        key.correct_answer_index = checked ? Number(checked.value) : null;
        key.correct_answer_indices = null;
      }
      key.expected_text_answers = null;
    }
    q.verification_status = computeDataClassification(q, getCurrentPageText());
  };

  document.getElementById('edType').addEventListener('change', () => {
    syncFromDom();
    if (q.defaultVariant.variant_type === 'true_false') {
      q.defaultVariant.choices = ['True', 'False'];
    } else if (['mcq', 'checkbox', 'situational'].includes(q.defaultVariant.variant_type) && (!q.defaultVariant.choices || q.defaultVariant.choices.length < 2)) {
      q.defaultVariant.choices = ['', '', '', ''];
    }
    renderActiveEditor();
    renderQuestionNav();
    scheduleSave(q);
  });

  ['edSource', 'edPage'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      syncFromDom();
      renderQuestionNav();
      scheduleSave(q);
    });
  });

  document.getElementById('edStem')?.addEventListener('input', () => {
    syncFromDom();
    patchFieldSyncRow(q, 'question');
    scheduleSave(q);
  });

  document.getElementById('edTargetTerm')?.addEventListener('input', () => {
    syncFromDom();
    patchFieldSyncRow(q, 'term');
    scheduleSave(q);
  });

  document.getElementById('edExpectedText')?.addEventListener('input', () => {
    syncFromDom();
    scheduleSave(q);
  });

  document.querySelectorAll('input[name="tfChoice"], input[name="correctChoice"]').forEach((el) => {
    el.addEventListener('change', () => {
      syncFromDom();
      scheduleSave(q);
    });
  });

  document.querySelectorAll('.ed-choice-input').forEach((el) => {
    el.addEventListener('input', () => {
      syncFromDom();
      scheduleSave(q);
    });
  });

  document.getElementById('edAddChoiceBtn')?.addEventListener('click', () => {
    syncFromDom();
    q.defaultVariant.choices.push('');
    renderActiveEditor();
    scheduleSave(q);
    requestAnimationFrame(() => {
      const inputs = document.querySelectorAll('.ed-choice-input');
      const last = inputs[inputs.length - 1];
      if (last) last.focus();
    });
  });

  document.getElementById('edRegenChoicesBtn')?.addEventListener('click', () => {
    syncFromDom();
    runRegenerateChoices(q);
  });

  document.querySelectorAll('.ed-remove-choice').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncFromDom();
      const removedIdx = Number(btn.dataset.idx);
      q.defaultVariant.choices.splice(removedIdx, 1);
      if (q.answerKey.correct_answer_index != null) {
        if (q.answerKey.correct_answer_index === removedIdx) {
          q.answerKey.correct_answer_index = 0;
        } else if (q.answerKey.correct_answer_index > removedIdx) {
          q.answerKey.correct_answer_index -= 1;
        }
      }
      if (Array.isArray(q.answerKey.correct_answer_indices)) {
        q.answerKey.correct_answer_indices = q.answerKey.correct_answer_indices
          .filter((idx) => idx !== removedIdx)
          .map((idx) => (idx > removedIdx ? idx - 1 : idx));
      }
      renderActiveEditor();
      scheduleSave(q);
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

  document.getElementById('edSmartFillBtn')?.addEventListener('click', () => {
    syncFromDom();
    const changed = inferManualQuestionFields(q, { force: true });
    if (changed) {
      reconcileFieldSync(q);
      scheduleSave(q);
      renderActiveEditor();
      renderQuestionNav();
      toast('Auto-filled fields from snippets', 'success');
    } else {
      toast('No additional fields could be inferred from current snippets', 'info');
    }
  });

  document.getElementById('edAiAssistBtn').addEventListener('click', () => {
    syncFromDom();
    runAiAssist(q);
  });

  document.getElementById('edSaveBtn').addEventListener('click', async () => {
    syncFromDom();
    const check = validateQuestionForSave(q);
    const msgEl = document.getElementById('edValidationMsg');
    if (!check.ok) {
      setSaveStatus('error', 'Incomplete');
      if (msgEl) {
        msgEl.textContent = check.reason;
        msgEl.classList.remove('hidden');
      }
      return;
    }
    if (msgEl) msgEl.classList.add('hidden');
    scheduleSave(q);
    await flushDirtyQuestions();
  });

  bindFieldSyncButtons(q, 'term');
  bindFieldSyncButtons(q, 'question');

  dom.activeEditor.querySelectorAll('.ed-locate-slot').forEach((btn) => {
    btn.addEventListener('click', () => locateQuestionSnippet(q, btn.dataset.field));
  });

  dom.activeEditor.querySelectorAll('.ed-edit-slot').forEach((btn) => {
    btn.addEventListener('click', () => {
      const field = btn.dataset.field;
      const viewEl = dom.activeEditor.querySelector(`[data-snippet-view="${field}"]`);
      const editEl = dom.activeEditor.querySelector(`[data-snippet-edit="${field}"]`);
      viewEl?.classList.add('hidden');
      editEl?.classList.remove('hidden');
      editEl?.querySelector('textarea')?.focus();
    });
  });

  dom.activeEditor.querySelectorAll('.ed-cancel-slot-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const field = btn.dataset.field;
      const viewEl = dom.activeEditor.querySelector(`[data-snippet-view="${field}"]`);
      const editEl = dom.activeEditor.querySelector(`[data-snippet-edit="${field}"]`);
      editEl?.classList.add('hidden');
      viewEl?.classList.remove('hidden');
    });
  });

  dom.activeEditor.querySelectorAll('.ed-save-slot-edit').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const field = btn.dataset.field;
      const editEl = dom.activeEditor.querySelector(`[data-snippet-edit="${field}"]`);
      const draft = (editEl?.querySelector('textarea')?.value || '').trim();
      const slotKey = field === 'question' ? 'question_snippet' : 'answer_snippet';

      if (field === 'question' && draft && q.source_snippet && !fuzzyIncludes(q.source_snippet, draft)) {
        toast('Question snippet must be contained within the Source Snippet.', 'error');
        return;
      }
      if (field === 'answer' && draft) {
        if (q.answer_scope === 'outside') {
          const pText = getCurrentPageText();
          if (pText && Number(state.activePageNo) === Number(q.answer_page || q.source_page) && !fuzzyIncludes(pText, draft)) {
            toast('Outside answer snippet was not found on its page.', 'error');
            return;
          }
        } else if (q.source_snippet && !fuzzyIncludes(q.source_snippet, draft)) {
          toast('Answer snippet must be contained within the Source Snippet.', 'error');
          return;
        }
      }

      q[slotKey] = draft;
      inferManualQuestionFields(q);
      reconcileFieldSync(q);
      scheduleSave(q);
      renderActiveEditor();
      renderQuestionNav();
      await renderSourceHighlights();
    });
  });

  dom.activeEditor.querySelectorAll('.ed-scan-slot').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sel = window.getSelection()?.toString().trim() || state.pendingSelectionText || state.lastSelectionText;
      if (!sel) {
        toast('Highlight text in the Source Viewer first, then click Scan.', 'info');
        return;
      }
      assignSlotWithValidation(q, btn.dataset.slot, sel);
    });
  });

  const dupBtn = document.getElementById('edDupBtn');
  const dupMenu = document.getElementById('edDupMenu');
  if (dupBtn && dupMenu) {
    dupBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = dupMenu.classList.toggle('hidden');
      dupBtn.setAttribute('aria-expanded', String(!open));
    });
    dupMenu.querySelectorAll('[data-dup-mode]').forEach((item) => {
      item.addEventListener('click', async () => {
        dupMenu.classList.add('hidden');
        syncFromDom();
        await handleDuplicateAs(q, item.dataset.dupMode);
      });
    });
  }

  const secBtn = document.getElementById('edSecBtn');
  const secMenu = document.getElementById('edSecMenu');
  if (secBtn && secMenu) {
    secBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const hidden = secMenu.classList.toggle('hidden');
      secBtn.setAttribute('aria-expanded', String(!hidden));
    });
    secMenu.addEventListener('click', (e) => e.stopPropagation());
    secMenu.querySelectorAll('[data-sec-chk]').forEach((chk) => {
      chk.addEventListener('change', () => {
        toggleQuestionSection(q, chk.dataset.secChk, chk.checked);
      });
    });
    document.getElementById('edQuickAddSecBtn')?.addEventListener('click', async () => {
      const created = await handleAddSection();
      if (created) {
        toggleQuestionSection(q, created.id, true);
      }
    });
  }

  dom.activeEditor.querySelectorAll('[data-untag-sec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleQuestionSection(q, btn.dataset.untagSec, false);
    });
  });
}

async function saveQuestionToSupabase(q, { skipSourceUpdate = false } = {}) {
  if (!q || !q.defaultVariant?.id) return { ok: false, skipped: false, reason: 'Missing variant ID' };
  const check = validateQuestionForSave(q);
  if (!check.ok) {
    return { ok: false, skipped: false, reason: check.reason };
  }

  const pageText = q.source_id === state.activeSourceId && Number(q.source_page) === Number(state.activePageNo)
    ? getCurrentPageText()
    : '';
  q.verification_status = computeDataClassification(q, pageText);

  const payloadJson = buildSavePayloadJson(q);
  if (q._lastSavedJson === payloadJson) {
    return { ok: true, skipped: true, snippetChanged: false };
  }

  const snippetSig = getSnippetSignature(q);
  const snippetChanged = q._lastSavedSnippets !== snippetSig;

  if (!skipSourceUpdate && (q.source_id || null) !== (q._savedSourceId || null)) {
    const { error: srcErr } = await state.supabase
      .from('questions')
      .update({ source_id: q.source_id || null })
      .eq('id', q.id);
    if (srcErr) throw srcErr;
  }

  const { error } = await state.supabase.rpc('save_question', buildSavePayload(q));
  if (error) throw error;

  q._lastSavedJson = payloadJson;
  q._savedSourceId = q.source_id || null;
  q._lastSavedSnippets = snippetSig;
  return { ok: true, skipped: false, snippetChanged };
}

async function flushDirtyQuestions() {
  if (state.isFlushingDirty || !state.dirtyQuestionIds.size) return;
  state.isFlushingDirty = true;
  try {
  const ids = Array.from(state.dirtyQuestionIds);
  const targets = ids
    .map((id) => state.questions.find((q) => q.id === id))
    .filter(Boolean);

  // Remove orphaned IDs that are no longer in state.questions
  const presentIds = new Set(targets.map((q) => q.id));
  const orphaned = ids.filter((id) => !presentIds.has(id));
  if (orphaned.length) {
    orphaned.forEach((id) => state.dirtyQuestionIds.delete(id));
    removeLocalDrafts(orphaned);
  }

  if (!targets.length) return;

  setSaveStatus('saving', 'Syncing…');
  let anySnippetChanged = false;
  const syncedIds = [];
  let hadError = false;

  for (let i = 0; i < targets.length; i += 5) {
    const batch = targets.slice(i, i + 5);
    const results = await Promise.allSettled(
      batch.map(async (q) => {
        const res = await saveQuestionToSupabase(q);
        return { q, res };
      })
    );
    results.forEach((r) => {
      if (r.status === 'fulfilled' && r.value.res.ok) {
        syncedIds.push(r.value.q.id);
        if (r.value.res.snippetChanged) anySnippetChanged = true;
      } else {
        hadError = true;
      }
    });
  }

  if (syncedIds.length) {
    syncedIds.forEach((id) => state.dirtyQuestionIds.delete(id));
    removeLocalDrafts(syncedIds);
  }

  if (state.dirtyQuestionIds.size === 0) {
    setSaveStatus('saved', 'Saved');
  } else if (hadError) {
    setSaveStatus('error', `${state.dirtyQuestionIds.size} pending (check incomplete)`);
  } else {
    setSaveStatus('saving', `Cached locally (${state.dirtyQuestionIds.size} pending)`);
  }

  if (syncedIds.length) {
    renderQuestionNav();
    renderTermBar();
    renderPane3QuestionChips();
    if (anySnippetChanged) {
      await renderSourceHighlights();
    }
  }
  } finally {
    state.isFlushingDirty = false;
  }
}

function startBatchSyncLoop() {
  if (state.batchSyncTimer) clearInterval(state.batchSyncTimer);
  state.batchSyncTimer = setInterval(() => {
    flushDirtyQuestions();
  }, BATCH_SYNC_INTERVAL_MS);
}

async function saveActiveQuestion(q = getActiveQuestion()) {
  if (!q || !q.defaultVariant?.id) return;
  clearTimeout(state.saveTimer);

  const check = validateQuestionForSave(q);
  const msgEl = document.getElementById('edValidationMsg');
  if (!check.ok) {
    setSaveStatus('error', 'Incomplete');
    if (msgEl) {
      msgEl.textContent = check.reason;
      msgEl.classList.remove('hidden');
    }
    return;
  }
  if (msgEl) msgEl.classList.add('hidden');

  setSaveStatus('saving', 'Saving…');
  try {
    const res = await saveQuestionToSupabase(q);
    state.dirtyQuestionIds.delete(q.id);
    removeLocalDrafts([q.id]);
    setSaveStatus('saved', 'Saved');
    renderQuestionNav();
    renderTermBar();
    renderPane3QuestionChips();
    if (res.snippetChanged) {
      await renderSourceHighlights();
    }
  } catch (err) {
    setSaveStatus('error', 'Save failed');
    toast(err.message || 'Failed to save question', 'error');
  }
}

/* -------------------- Unified Highlightable Source Viewer -------------------- */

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

async function runOcrOnSourcePage(source, pageNo) {
  if (!source) throw new Error('No source selected for OCR.');
  const ext = getSourceExt(source);
  const signedUrl = await getSignedSourceUrl(source);
  if (!signedUrl) throw new Error('Could not obtain signed URL for source.');

  let ocrText = '';
  if (ext === 'pdf') {
    ocrText = await extractPdfPageOcrText(signedUrl, pageNo);
  } else if (ext === 'pptx') {
    if (!window.JSZip) throw new Error('JSZip is not loaded.');
    const resp = await fetch(signedUrl);
    if (!resp.ok) throw new Error(`Failed to fetch PPTX (${resp.status})`);
    const zip = await window.JSZip.loadAsync(await resp.arrayBuffer());
    const relsPath = `ppt/slides/_rels/slide${pageNo}.xml.rels`;
    const relsFile = zip.file(relsPath);
    if (relsFile) {
      const relsXml = await relsFile.async('text');
      const targetMatches = [...relsXml.matchAll(/Target="([^"]+)"/gi)];
      const mediaPaths = [...new Set(
        targetMatches
          .map((m) => m[1].replace(/^\/+/, '').replace(/^\.\.\//, 'ppt/'))
          .filter((p) => /^ppt\/media\/.*\.(png|jpe?g|webp)$/i.test(p))
      )];
      if (mediaPaths.length > 0) {
        const ocr = createOcrSession();
        try {
          const chunks = [];
          for (const mediaPath of mediaPaths) {
            const mediaFile = zip.file(mediaPath);
            if (!mediaFile) continue;
            const blob = await mediaFile.async('blob');
            const txt = (await ocr.recognizeBlob(blob)).trim();
            if (txt) chunks.push(txt);
          }
          ocrText = chunks.join('\n\n');
        } finally {
          await ocr.finish();
        }
      }
    }
  } else if (ext === 'image') {
    const resp = await fetch(signedUrl);
    if (!resp.ok) throw new Error(`Failed to fetch image (${resp.status})`);
    const blob = await resp.blob();
    const ocr = createOcrSession();
    try {
      ocrText = await ocr.recognizeBlob(blob, { skipVisualGate: true });
    } finally {
      await ocr.finish();
    }
  }

  const cacheKey = `${source.id}:${pageNo}`;
  const pageData = await loadPageTextAndHighlights(source.id, pageNo);
  const existing = (pageData?.extracted_text || '').trim();
  const cleanedOcr = fixExtractedText(ocrText || '').trim();
  if (!cleanedOcr) return existing;

  let merged = cleanedOcr;
  if (existing) {
    merged = existing === cleanedOcr || existing.includes(cleanedOcr)
      ? existing
      : `${existing}\n\n${cleanedOcr}`;
  }

  const { error } = await state.supabase
    .from('source_pages')
    .update({ extracted_text: merged, formatted_html: null })
    .eq('source_id', source.id)
    .eq('page_no', pageNo);
  if (error) throw new Error(error.message || 'Failed to save OCR text');

  state.pageCache.set(cacheKey, { extracted_text: merged, formatted_html: null });
  return merged;
}

async function prefetchSourcePages(sourceId) {
  if (!sourceId || state.sourcePagesLoaded.has(sourceId)) return;
  const { data, error } = await state.supabase
    .from('source_pages')
    .select('page_no, extracted_text, formatted_html')
    .eq('source_id', sourceId)
    .order('page_no', { ascending: true });
  if (!error && Array.isArray(data)) {
    data.forEach((row) => {
      state.pageCache.set(`${sourceId}:${row.page_no}`, {
        extracted_text: row.extracted_text || '',
        formatted_html: row.formatted_html || null,
      });
    });
    state.sourcePagesLoaded.add(sourceId);
  }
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

  if (state.highlightsCache.has(cacheKey)) {
    state.standaloneHighlights = state.highlightsCache.get(cacheKey) || [];
  } else {
    const { data: hlRows } = await state.supabase
      .from('standalone_highlights')
      .select('*')
      .eq('source_id', sourceId)
      .eq('page_no', pageNo);
    const rows = hlRows || [];
    state.highlightsCache.set(cacheKey, rows);
    state.standaloneHighlights = rows;
  }
  return pageData;
}

async function loadSourceView() {
  const seq = ++state.sourceViewSeq;
  const source = getActiveSource();
  if (!source) {
    dom.docPanelTitle.textContent = 'No source';
    dom.pdfEmptyState.classList.remove('hidden');
    hideAllVisualContainers();
    return;
  }

  const total = Math.max(1, source.page_count || 1);
  state.activePageNo = Math.max(1, Math.min(state.activePageNo, total));

  dom.docPanelTitle.textContent = source.filename;
  dom.pageInput.value = String(state.activePageNo);
  dom.pageInput.disabled = false;
  dom.totalPages.textContent = String(total);
  dom.prevPageBtn.disabled = state.activePageNo <= 1;
  dom.nextPageBtn.disabled = state.activePageNo >= total;

  renderPane3QuestionChips();
  await prefetchSourcePages(source.id);
  if (seq !== state.sourceViewSeq) return;
  const pageData = await loadPageTextAndHighlights(source.id, state.activePageNo);
  if (seq !== state.sourceViewSeq) return;
  await renderPane3Visual(source, pageData);
}

function getPageHighlightsList(sourceId, pageNo) {
  const pageQuestions = state.questions.filter((q) => q.source_id === sourceId && Number(q.source_page) === Number(pageNo));
  const list = [];
  pageQuestions.forEach((q) => {
    const label = `Q${String(state.questions.indexOf(q) + 1).padStart(2, '0')}`;
    const tierClass = `hl-tier-${[1, 2, 3].includes(Number(q.tier)) ? Number(q.tier) : 1}`;
    if (q.source_snippet) list.push({ snippet: q.source_snippet, slotClass: 'hl-source', qid: q.id, title: `${label} · Source` });
    if (q.question_snippet) list.push({ snippet: q.question_snippet, slotClass: 'hl-question', tierClass, qid: q.id, title: `${label} · Question` });
    if (q.answer_snippet) list.push({ snippet: q.answer_snippet, slotClass: 'hl-answer', qid: q.id, title: `${label} · Answer` });
  });
  state.standaloneHighlights.forEach((hl) => {
    list.push({ snippet: hl.snippet, slotClass: 'hl-standalone', highlightId: hl.id, title: hl.note || 'Standalone highlight' });
  });
  return { pageQuestions, list };
}

function applyPaperHighlights(pageQuestions) {
  applyHighlights(dom.docPaperPreview, {
    questions: pageQuestions,
    standalone: state.standaloneHighlights,
    activeQuestionId: state.activeQuestionId,
  });
  dom.docPaperPreview.querySelectorAll('mark[data-hl-slot]').forEach((m) => {
    m.addEventListener('click', (e) => {
      e.stopPropagation();
      if (m.dataset.qid) {
        selectQuestion(m.dataset.qid, { syncSource: false });
      }
    });
  });
}

async function renderSourceHighlights() {
  const source = getActiveSource();
  if (!source) return;
  const ext = getSourceExt(source);
  if (state.viewMode === 'text' || ext === 'txt' || ext === 'md' || ext === 'docx') {
    const { pageQuestions } = getPageHighlightsList(source.id, state.activePageNo);
    applyPaperHighlights(pageQuestions);
  } else {
    const pageData = await loadPageTextAndHighlights(source.id, state.activePageNo);
    await renderPane3Visual(source, pageData);
  }
}

function syncActiveSourceHighlight() {
  syncActivePdfHighlight(dom.pdfHighlightLayer, state.activeQuestionId);
  syncActivePdfHighlight(dom.imageHighlightLayer, state.activeQuestionId);
  syncActiveHighlight(dom.docPaperPreview, state.activeQuestionId);
  syncActiveHighlight(dom.pptxStage, state.activeQuestionId);
}

function hideAllVisualContainers() {
  dom.pdfStage.classList.add('hidden');
  dom.pptxStage.classList.add('hidden');
  dom.docPaperPreview.classList.add('hidden');
  dom.imageStage?.classList.add('hidden');
}

async function renderPane3Visual(source, pageData) {
  dom.pdfEmptyState.classList.add('hidden');
  hideAllVisualContainers();

  const { pageQuestions, list: highlights } = getPageHighlightsList(source.id, state.activePageNo);
  const onHighlightClick = (hl) => {
    if (hl.qid) selectQuestion(hl.qid, { syncSource: false });
  };

  if (state.viewMode === 'text') {
    dom.docPaperPreview.classList.remove('hidden');
    dom.docPaperPreview.textContent = pageData.extracted_text || 'No extracted text available.';
    applyPaperHighlights(pageQuestions);
    return;
  }

  const ext = getSourceExt(source);
  if (ext === 'txt' || ext === 'md' || ext === 'docx') {
    dom.docPaperPreview.classList.remove('hidden');
    if (pageData.formatted_html) {
      dom.docPaperPreview.innerHTML = pageData.formatted_html;
    } else {
      dom.docPaperPreview.textContent = pageData.extracted_text || 'No text content on this page.';
    }
    applyPaperHighlights(pageQuestions);
    return;
  }

  function setSourceLoadProgress(pct, label) {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    if (dom.sourceLoadProgressBar) dom.sourceLoadProgressBar.style.width = `${clamped}%`;
    if (dom.sourceLoadStatusText && label) dom.sourceLoadStatusText.textContent = label;
  }

  dom.pdfLoadingState.classList.remove('hidden');
  setSourceLoadProgress(15, 'Preparing source…');
  try {
    const signedUrl = await getSignedSourceUrl(source);
    if (!signedUrl) throw new Error('Missing signed URL');
    setSourceLoadProgress(45, `Loading ${ext.toUpperCase()} page…`);

    if (ext === 'pdf') {
      dom.pdfStage.classList.remove('hidden');
      const maxWidth = Math.max(320, dom.pdfViewport.clientWidth - 40);
      setSourceLoadProgress(75, 'Rendering PDF page…');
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
        activeQuestionId: state.activeQuestionId,
        onHighlightClick,
      });
      dom.totalPages.textContent = String(res.numPages);
      setSourceLoadProgress(100, 'Done');
    } else if (ext === 'pptx') {
      dom.pptxStage.classList.remove('hidden');
      setSourceLoadProgress(75, 'Rendering slide…');
      const res = await renderPptxSlide({
        url: signedUrl,
        pageNumber: state.activePageNo,
        stageContainer: dom.pptxStage,
        highlights,
        activeQuestionId: state.activeQuestionId,
        onHighlightClick,
      });
      if (res.numPages) dom.totalPages.textContent = String(res.numPages);
      setSourceLoadProgress(100, 'Done');
    } else if (ext === 'image') {
      dom.imageStage.classList.remove('hidden');
      setSourceLoadProgress(75, 'Rendering image…');
      await renderHighlightableImage({
        url: signedUrl,
        sourceId: source.id,
        stageEl: dom.imageStage,
        imgEl: dom.imagePreview,
        textLayerEl: dom.imageTextLayer,
        highlightLayerEl: dom.imageHighlightLayer,
        highlights,
        activeQuestionId: state.activeQuestionId,
        onHighlightClick,
      });
      setSourceLoadProgress(100, 'Done');
    }
  } catch (err) {
    dom.docPaperPreview.classList.remove('hidden');
    dom.docPaperPreview.textContent = pageData.extracted_text || `Preview unavailable: ${err.message}`;
    applyPaperHighlights(pageQuestions);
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

/* -------------------- Terms Popup & Duplicate Removal -------------------- */

function renderTermBar() {
  if (!dom.termBar) return;
  const searchLoose = normalizeTermKeyLoose(dom.termSearchInput?.value || '');
  const searchRaw = (dom.termSearchInput?.value || '').trim().toLowerCase();
  const dupes = getDuplicateMap();
  const scoped = state.questions.filter((q) => {
    if (state.termScope === 'source') return q.source_id === state.activeSourceId;
    if (state.termScope === 'page') return q.source_id === state.activeSourceId && Number(q.source_page) === Number(state.activePageNo);
    return true;
  });

  const groups = new Map();
  scoped.forEach((q) => {
    const raw = String(q.target_term || '').trim();
    if (!raw) return;
    const key = normalizeTermKeyLoose(raw);
    if (!key) return;
    if (searchRaw && !raw.toLowerCase().includes(searchRaw) && !key.includes(searchLoose)) return;
    let entry = groups.get(key);
    if (!entry) {
      entry = { label: raw, count: 0, dupQids: [] };
      groups.set(key, entry);
    }
    entry.count += 1;
    if (dupes.has(q.id)) {
      entry.dupQids.push(q.id);
    }
  });

  const entries = Array.from(groups.entries()).sort((a, b) => a[1].label.localeCompare(b[1].label));
  if (!entries.length) {
    dom.termBar.innerHTML = '<p class="text-mute" style="font-size:0.78rem;">No matching target terms.</p>';
    return;
  }

  dom.termBar.innerHTML = entries
    .map(([key, { label, count, dupQids }]) => {
      const active = state.activeTermFilter === key;
      const hasDupes = dupQids.length > 0;
      const warnBadge = hasDupes
        ? `<span class="term-dupe-warn" title="${dupQids.length} flagged duplicate(s)">⚠${dupQids.length > 1 ? ' ×' + dupQids.length : ''}</span>`
        : '';
      const jumpBtn = hasDupes
        ? `<button type="button" class="term-jump-btn" data-jump-qid="${esc(dupQids[0])}" title="Jump to flagged duplicate">→</button>`
        : '';
      return `<div class="term-item-row ${hasDupes ? 'has-dupe' : ''}">
        <button type="button" class="term-item-btn ${active ? 'active' : ''}" data-term-key="${esc(key)}" data-term-label="${esc(label)}">
          <span>${esc(label)}</span>
          <span class="badge">${count}</span>
          ${warnBadge}
        </button>
        ${jumpBtn}
      </div>`;
    })
    .join('');

  dom.termBar.querySelectorAll('.term-item-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const key = btn.dataset.termKey;
      const label = btn.dataset.termLabel;
      if (state.activeTermFilter === key) {
        state.activeTermFilter = null;
        state.activeTermLabel = null;
      } else {
        state.activeTermFilter = key;
        state.activeTermLabel = label;

        const matching = state.questions.filter((q) => normalizeTermKeyLoose(q.target_term) === key);
        const hasInActiveSource = matching.some((q) => q.source_id === state.activeSourceId);
        if (!hasInActiveSource && matching.length) {
          const firstWithSource = matching.find((q) => q.source_id && state.sources.some((s) => s.id === q.source_id));
          if (firstWithSource) {
            state.activeSourceId = firstWithSource.source_id;
            state.activePageNo = firstWithSource.source_page || 1;
            if (dom.termSearchInput) dom.termSearchInput.value = '';
            renderSourceList();
            updateSyncBeacon();
            await loadSourceView();
          }
        }
      }
      state.navPage = 0;
      renderQuestionNav();
      renderTermBar();
    });
  });

  dom.termBar.querySelectorAll('[data-jump-qid]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      selectQuestion(btn.dataset.jumpQid, { viaUserClick: true });
    });
  });
}

function dismissDuplicate(qid) {
  if (!qid) return;
  state.dismissedDupeIds.add(qid);
  saveIdSetToStorage('dupeDismissed', state.dismissedDupeIds);
  renderQuestionNav();
  renderActiveEditor();
  renderTermBar();
  toast('Duplicate warning dismissed', 'info');
}

function renderComparePaneHtml(q, { role, severity } = {}) {
  if (!q) {
    return `<div class="dupe-pane"><div class="dupe-pane-head"><span class="badge">${esc(role || 'Question')}</span></div><p class="text-mute">Question not found.</p></div>`;
  }
  const srcName = state.sources.find((s) => s.id === q.source_id)?.filename || 'No source';
  const idx = state.questions.indexOf(q);
  const qLabel = idx !== -1 ? `Q${String(idx + 1).padStart(2, '0')}` : 'Q?';
  const vType = q.defaultVariant?.variant_type || 'mcq';
  const typeTag = TYPE_SHORT[vType] || 'MCQ';
  const tierTag = `T${q.tier || 1}`;
  const pageNo = q.source_page || 1;
  const sevClass = severity === 'confirmed' ? ' is-confirmed' : severity === 'suspected' ? ' is-suspected' : '';

  let answersHtml = '';
  if (vType === 'sentence') {
    const expected = Array.isArray(q.answerKey?.expected_text_answers) ? q.answerKey.expected_text_answers.filter(Boolean) : [];
    answersHtml = expected.length
      ? expected.map((ans) => `<div class="dupe-answer-item is-correct"><span>✓</span><span>${esc(ans)}</span></div>`).join('')
      : '<div class="dupe-answer-item">No expected answers</div>';
  } else if (vType === 'true_false') {
    const correctIdx = q.answerKey?.correct_answer_index;
    answersHtml = ['True', 'False'].map((label, i) => {
      const isCorrect = correctIdx === i;
      return `<div class="dupe-answer-item${isCorrect ? ' is-correct' : ''}"><span>${isCorrect ? '✓' : '·'}</span><span>${label}</span></div>`;
    }).join('');
  } else {
    const choices = Array.isArray(q.defaultVariant?.choices) ? q.defaultVariant.choices : [];
    const correctIdx = q.answerKey?.correct_answer_index;
    const correctIndices = Array.isArray(q.answerKey?.correct_answer_indices) ? q.answerKey.correct_answer_indices : [];
    answersHtml = choices.length
      ? choices.map((choice, i) => {
          const isCorrect = vType === 'checkbox' ? correctIndices.includes(i) : correctIdx === i;
          return `<div class="dupe-answer-item${isCorrect ? ' is-correct' : ''}"><span>${isCorrect ? '✓' : '·'}</span><span>${esc(choice)}</span></div>`;
        }).join('')
      : '<div class="dupe-answer-item">No choices</div>';
  }

  return `
    <div class="dupe-pane${sevClass}">
      <div class="dupe-pane-head">
        <div class="dupe-pane-badges">
          <span class="badge">${esc(role || 'Question')}</span>
          <strong>${esc(qLabel)}</strong>
          <span class="badge">${esc(typeTag)}</span>
          <span class="badge">${esc(tierTag)}</span>
        </div>
        <button type="button" class="dupe-page-btn" data-jump-source="${esc(q.source_id || '')}" data-jump-page="${pageNo}" title="Jump to source page">${esc(srcName)} · p.${pageNo}</button>
      </div>
      <div class="dupe-section-label">QUESTION</div>
      <div class="dupe-stem-box">${esc(q.defaultVariant?.question_text || '—')}</div>
      <div class="dupe-section-label">ANSWERS</div>
      <div class="dupe-answers-list">${answersHtml}</div>
      <details class="dupe-snippets-drop">
        <summary>View Snippets &amp; Target Term</summary>
        <div class="dupe-snippets-body">
          <div class="dupe-snippet-row"><strong>Target Term:</strong> ${esc(q.target_term || '—')}</div>
          <div class="dupe-snippet-row"><strong>Source Snippet:</strong> ${esc(q.source_snippet || '—')}</div>
          <div class="dupe-snippet-row"><strong>Question Snippet:</strong> ${esc(q.question_snippet || '—')}</div>
          <div class="dupe-snippet-row"><strong>Answer Snippet:</strong> ${esc(q.answer_snippet || '—')}</div>
        </div>
      </details>
    </div>
  `;
}

function renderDupeCompareModal() {
  if (!dom.dupeCompareBody) return;
  const dupes = getDuplicateMap();
  const primaryQ = state.questions.find((x) => x.id === state.dupeCluster.primaryId);
  const validDupeIds = state.dupeCluster.dupeIds.filter(
    (id) => state.questions.some((x) => x.id === id) && dupes.has(id)
  );
  state.dupeCluster.dupeIds = validDupeIds;

  if (!primaryQ || validDupeIds.length === 0) {
    state.dupeCluster = { primaryId: null, dupeIds: [], index: 0 };
    closeModal('dupeCompareModal');
    return;
  }

  if (state.dupeCluster.index >= validDupeIds.length) {
    state.dupeCluster.index = validDupeIds.length - 1;
  }
  if (state.dupeCluster.index < 0) state.dupeCluster.index = 0;

  const activeDupeId = validDupeIds[state.dupeCluster.index];
  const activeDupeQ = state.questions.find((x) => x.id === activeDupeId);
  const activeDup = dupes.get(activeDupeId);
  state.compareTargetId = activeDupeId;

  if (dom.dupeCompareClusterBar) {
    dom.dupeCompareClusterBar.classList.toggle('hidden', validDupeIds.length <= 1);
  }
  if (dom.dupeClusterCount) {
    dom.dupeClusterCount.textContent = `Duplicate ${state.dupeCluster.index + 1} of ${validDupeIds.length}`;
  }
  if (dom.dupeClusterPills) {
    dom.dupeClusterPills.innerHTML = validDupeIds.map((id, i) => {
      const item = state.questions.find((x) => x.id === id);
      const qIdx = item ? state.questions.indexOf(item) : -1;
      const lbl = qIdx !== -1 ? `Q${String(qIdx + 1).padStart(2, '0')}` : 'Q?';
      return `<button type="button" class="dupe-cluster-pill${i === state.dupeCluster.index ? ' active' : ''}" data-cluster-idx="${i}">${esc(lbl)}</button>`;
    }).join('');
  }

  if (dom.dupeCompareReason) {
    const sevText = activeDup?.severity === 'confirmed' ? 'Confirmed duplicate' : 'Suspected duplicate';
    dom.dupeCompareReason.textContent = activeDup?.reason ? `${sevText} — ${activeDup.reason}` : sevText;
  }

  const dupeRole = activeDup?.severity === 'confirmed' ? 'Confirmed Duplicate' : 'Suspected Duplicate';
  dom.dupeCompareBody.innerHTML =
    renderComparePaneHtml(primaryQ, { role: 'Original', severity: 'original' }) +
    renderComparePaneHtml(activeDupeQ, { role: dupeRole, severity: activeDup?.severity || 'suspected' });

  dom.dupeCompareBody.querySelectorAll('.dupe-page-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const srcId = btn.dataset.jumpSource;
      const pageNo = Math.max(1, Number(btn.dataset.jumpPage) || 1);
      if (!srcId || !state.sources.some((s) => s.id === srcId)) {
        toast('Source not found for this question', 'info');
        return;
      }
      const changed = state.activeSourceId !== srcId || Number(state.activePageNo) !== pageNo;
      state.activeSourceId = srcId;
      state.activePageNo = pageNo;
      if (changed) {
        renderSourceList();
        updateSyncBeacon();
        await loadSourceView();
      }
    });
  });

  const primaryIdx = state.questions.indexOf(primaryQ);
  const dupeIdx = activeDupeQ ? state.questions.indexOf(activeDupeQ) : -1;
  const primaryLabel = primaryIdx !== -1 ? `Q${String(primaryIdx + 1).padStart(2, '0')}` : 'Q?';
  const dupeLabel = dupeIdx !== -1 ? `Q${String(dupeIdx + 1).padStart(2, '0')}` : 'Q?';

  if (dom.dupeDeleteOriginalBtn) dom.dupeDeleteOriginalBtn.textContent = `Delete Original (${primaryLabel})`;
  if (dom.dupeDeleteAllBtn) {
    dom.dupeDeleteAllBtn.textContent = `Delete All Dupes (${validDupeIds.length})`;
    dom.dupeDeleteAllBtn.classList.toggle('hidden', validDupeIds.length < 2);
  }
  if (dom.dupeCompareKeepBtn) dom.dupeCompareKeepBtn.textContent = 'Keep Both';
  if (dom.dupeCompareDeleteBtn) dom.dupeCompareDeleteBtn.textContent = `Delete This (${dupeLabel})`;
}

function openDupeCompareModal(q, matchQ) {
  if (!q || !dom.dupeCompareBody) return;
  const dupes = getDuplicateMap();
  const qDup = dupes.get(q.id);
  const primaryId = matchQ?.id || qDup?.matchId || q.id;
  const dupeIds = state.questions
    .filter((item) => dupes.get(item.id)?.matchId === primaryId)
    .map((item) => item.id);
  if (q.id !== primaryId && !dupeIds.includes(q.id) && dupes.has(q.id)) {
    dupeIds.push(q.id);
  }
  const index = Math.max(0, dupeIds.indexOf(q.id));
  state.dupeCluster = { primaryId, dupeIds, index };
  renderDupeCompareModal();
  openModal('dupeCompareModal');
}

async function handleRemoveDuplicates() {
  if (state.isMutatingQuestion) return;
  const dupes = getDuplicateMap();
  if (!dupes.size) return;

  const toDelete = [];
  for (const q of state.questions) {
    const d = dupes.get(q.id);
    if (!d || d.severity !== 'confirmed') continue;
    if (q.definition_type === 'extension' || state.extensionIds.has(q.id)) continue;
    toDelete.push(q.id);
  }

  if (!toDelete.length) {
    toast('No confirmed removable duplicates found (extension questions are protected).', 'info');
    return;
  }
  if (!window.confirm(`Delete ${toDelete.length} confirmed duplicate question(s)?`)) return;

  state.isMutatingQuestion = true;
  try {
    const { error } = await state.supabase.from('questions').delete().in('id', toDelete);
    if (error) {
      toast(error.message, 'error');
      return;
    }
    const delSet = new Set(toDelete);
    state.questions = state.questions.filter((q) => !delSet.has(q.id));
    toDelete.forEach((id) => {
      state.dirtyQuestionIds.delete(id);
      state.uncheckedIds.delete(id);
      state.extensionIds.delete(id);
      state.dismissedDupeIds.delete(id);
    });
    removeLocalDrafts(toDelete);
    saveIdSetToStorage('unchecked', state.uncheckedIds);
    saveIdSetToStorage('extensions', state.extensionIds);
    saveIdSetToStorage('dupeDismissed', state.dismissedDupeIds);
    if (state.dirtyQuestionIds.size === 0) {
      setSaveStatus('saved', 'Saved');
    } else {
      setSaveStatus('saving', `Cached locally (${state.dirtyQuestionIds.size} pending)`);
    }

    if (!state.questions.some((q) => q.id === state.activeQuestionId)) {
      state.activeQuestionId = state.questions[0]?.id || null;
    }
    renderAll();
    await renderSourceHighlights();
    toast(`Removed ${toDelete.length} confirmed duplicate(s)`, 'success');
  } finally {
    state.isMutatingQuestion = false;
  }
}

/* -------------------- CRUD, Duplicate & Reorder -------------------- */

async function handleAddSection() {
  const title = window.prompt('New section title:', `Section ${state.sections.length + 1}`);
  if (!title || !title.trim()) return null;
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
    return null;
  }
  state.sections.push(data);
  renderSectionsBar();
  renderActiveEditor();
  toast('Section added', 'success');
  return data;
}

async function handleDeleteSection(secId) {
  const sec = state.sections.find((s) => s.id === secId);
  if (!sec) return;
  if (!window.confirm(`Delete section "${sec.title}"? Questions in this section will remain in the quiz.`)) {
    return;
  }
  const { error } = await state.supabase
    .from('quiz_sections')
    .delete()
    .eq('id', secId);
  if (error) {
    toast(error.message, 'error');
    return;
  }
  state.sections = state.sections.filter((s) => s.id !== secId);
  state.questions.forEach((q) => {
    const ids = Array.isArray(q.section_ids) ? q.section_ids : (q.section_id ? [q.section_id] : []);
    if (ids.includes(secId)) {
      q.section_ids = ids.filter((id) => id !== secId);
      q.section_id = q.section_ids[0] || null;
    }
  });
  if (state.activeSectionFilter === secId) {
    state.activeSectionFilter = 'all';
    state.navPage = 0;
  }
  saveQuestionSectionsMap();
  renderSectionsBar();
  renderQuestionNav();
  renderActiveEditor();
  toast('Section deleted', 'info');
}

function toggleQuestionSection(q, secId, checked) {
  if (!q) return;
  const current = Array.isArray(q.section_ids) ? q.section_ids.slice() : (q.section_id ? [q.section_id] : []);
  if (checked) {
    if (!current.includes(secId)) current.push(secId);
  } else {
    const idx = current.indexOf(secId);
    if (idx !== -1) current.splice(idx, 1);
  }
  q.section_ids = current;
  q.section_id = current[0] || null;
  saveQuestionSectionsMap();
  renderSectionsBar();
  renderQuestionNav();
  renderActiveEditor();
  scheduleSave(q);
}

async function createQuestionWithFields(overrides = {}, { autoSave = false } = {}) {
  if (state.isCreatingQuestion) return null;
  state.isCreatingQuestion = true;
  if (dom.addQuestionBtn) dom.addQuestionBtn.disabled = true;
  try {
  const sectionId = overrides.section_id !== undefined
    ? overrides.section_id
    : (state.activeSectionFilter !== 'all' ? state.activeSectionFilter : (state.sections[0]?.id || null));
  const sortOrder = state.questions.length;
  const vType = overrides.variant_type || 'mcq';
  const defaultChoices = vType === 'true_false'
    ? ['True', 'False']
    : vType === 'sentence'
      ? []
      : ['', '', '', ''];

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
      variant_type: vType,
      stem_style: overrides.stem_style || 'blank',
      question_text: overrides.question_text || '',
      choices: overrides.choices || defaultChoices,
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
  hydrated.answer_scope = overrides.answer_scope || 'inside';
  hydrated.answer_page = overrides.answer_page ?? null;
  if (overrides.correct_answer_index !== undefined) hydrated.answerKey.correct_answer_index = overrides.correct_answer_index;
  if (overrides.correct_answer_indices !== undefined) hydrated.answerKey.correct_answer_indices = overrides.correct_answer_indices;
  if (overrides.expected_text_answers !== undefined) hydrated.answerKey.expected_text_answers = overrides.expected_text_answers;
  initFieldSyncBaseline(hydrated);

  state.questions.push(hydrated);
  state.activeQuestionId = hydrated.id;
  if (autoSave && validateQuestionForSave(hydrated).ok) {
    await saveActiveQuestion(hydrated);
  } else {
    setSaveStatus('saving', 'Draft');
  }
  renderAll();
  return hydrated;
  } finally {
    state.isCreatingQuestion = false;
    if (dom.addQuestionBtn) dom.addQuestionBtn.disabled = false;
  }
}

async function handleDuplicateAs(q, mode) {
  if (!q) return;
  if (mode !== 'copy' && isScanBusy()) {
    toast('Finish or stop the active scan before generating a variant.', 'info');
    return;
  }
  if (state.isMutatingQuestion || (mode !== 'copy' && state.aiActionBusy)) return;
  if (mode !== 'copy') {
    const decision = await guardGpuVramBeforeLoad({
      targetProvider: getActiveProvider(),
      targetModel: getActiveModel(),
      targetLabel: getProviderDisplayLabel(),
    });
    if (decision === 'cancel') return;
  }
  state.isMutatingQuestion = true;
  if (mode !== 'copy') state.aiActionBusy = true;
  try {
    if (mode === 'copy') {
      await createQuestionWithFields({
        section_id: q.section_id,
        source_id: q.source_id,
        source_page: q.source_page,
        target_term: q.target_term,
        source_snippet: q.source_snippet,
        question_snippet: q.question_snippet,
        answer_snippet: q.answer_snippet,
        tier: q.tier,
        variant_type: q.defaultVariant.variant_type,
        question_text: q.defaultVariant.question_text,
        choices: [...(q.defaultVariant.choices || [])],
        correct_answer_index: q.answerKey.correct_answer_index,
        correct_answer_indices: q.answerKey.correct_answer_indices ? [...q.answerKey.correct_answer_indices] : null,
        expected_text_answers: q.answerKey.expected_text_answers ? [...q.answerKey.expected_text_answers] : null,
      }, { autoSave: true });
      toast('Duplicated question', 'success');
      return;
    }

    setSaveStatus('saving', 'Generating variant…');
    try {
      const r = await generateVariantQuestion(q, mode);
      await createQuestionWithFields({
        section_id: q.section_id,
        source_id: q.source_id,
        source_page: q.source_page,
        target_term: q.target_term,
        source_snippet: q.source_snippet,
        question_snippet: q.question_snippet,
        answer_snippet: q.answer_snippet,
        answer_scope: q.answer_scope,
        answer_page: q.answer_page,
        tier: q.tier,
        variant_type: r.variant_type,
        stem_style: r.stem_style,
        question_text: r.question_text || q.defaultVariant.question_text,
        choices: Array.isArray(r.choices) ? r.choices : undefined,
        correct_answer_index: typeof r.correct_answer_index === 'number' ? r.correct_answer_index : 0,
        correct_answer_indices: Array.isArray(r.correct_answer_indices) ? r.correct_answer_indices : null,
        expected_text_answers: Array.isArray(r.expected_text_answers) ? r.expected_text_answers : null,
      }, { autoSave: true });
      toast(`Created ${mode} variant`, 'success');
    } catch (err) {
      setSaveStatus('error', 'Variant failed');
      toast(err.message || 'Variant generation failed', 'error');
    }
  } finally {
    state.isMutatingQuestion = false;
    if (mode !== 'copy') state.aiActionBusy = false;
  }
}

async function moveActiveQuestion(delta) {
  if (state.isMutatingQuestion) return;
  const idx = state.questions.findIndex((q) => q.id === state.activeQuestionId);
  if (idx === -1) return;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= state.questions.length) return;

  state.isMutatingQuestion = true;
  try {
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
  } finally {
    state.isMutatingQuestion = false;
  }
}

async function deleteQuestionById(qid, { skipConfirm = false } = {}) {
  if (state.isMutatingQuestion) return false;
  const q = state.questions.find((x) => x.id === qid);
  if (!q) return false;
  const idx = state.questions.indexOf(q) + 1;
  if (!skipConfirm && !window.confirm(`Delete Q${String(idx).padStart(2, '0')}? This cannot be undone.`)) return false;

  state.isMutatingQuestion = true;
  try {
    const { error } = await state.supabase.from('questions').delete().eq('id', q.id);
    if (error) {
      toast(error.message, 'error');
      return false;
    }
    state.questions = state.questions.filter((x) => x.id !== q.id);
    state.dirtyQuestionIds.delete(q.id);
    state.uncheckedIds.delete(q.id);
    state.extensionIds.delete(q.id);
    state.dismissedDupeIds.delete(q.id);
    removeLocalDrafts([q.id]);
    saveIdSetToStorage('unchecked', state.uncheckedIds);
    saveIdSetToStorage('extensions', state.extensionIds);
    saveIdSetToStorage('dupeDismissed', state.dismissedDupeIds);
    if (state.dirtyQuestionIds.size === 0) {
      setSaveStatus('saved', 'Saved');
    } else {
      setSaveStatus('saving', `Cached locally (${state.dirtyQuestionIds.size} pending)`);
    }
    if (state.activeQuestionId === q.id || !state.questions.some((x) => x.id === state.activeQuestionId)) {
      state.activeQuestionId = state.questions[0]?.id || null;
    }
    renderAll();
    await renderSourceHighlights();
    toast('Question deleted', 'info');
    return true;
  } finally {
    state.isMutatingQuestion = false;
  }
}

async function handleDeleteQuestion() {
  const q = getActiveQuestion();
  if (!q) return;
  await deleteQuestionById(q.id);
}

/* -------------------- AI Generation (3-Pass Scan, Snippet, Variant, Choices) -------------------- */

function formatPageRanges(pageNums) {
  const sorted = Array.from(
    new Set((pageNums || []).map(Number).filter((n) => Number.isFinite(n) && n > 0))
  ).sort((a, b) => a - b);
  if (!sorted.length) return '—';
  const parts = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      parts.push(start === end ? `p.${start}` : `p.${start}–${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  parts.push(start === end ? `p.${start}` : `p.${start}–${end}`);
  return parts.join(', ');
}

function updateCoveredPagesUi(coveredPages = []) {
  const nums = Array.from(
    new Set((coveredPages || []).map(Number).filter((n) => Number.isFinite(n) && n > 0))
  ).sort((a, b) => a - b);
  const count = nums.length;
  if (dom.scanCoveredCount) {
    dom.scanCoveredCount.textContent = count === 1 ? '1 page' : `${count} pages`;
  }
  const pagesText = formatPageRanges(nums);
  if (dom.scanCoveredPages) {
    dom.scanCoveredPages.textContent = pagesText;
  }
  if (dom.scanCoveredPopover) {
    dom.scanCoveredPopover.innerHTML = count
      ? nums.map((p) => `<span class="scan-covered-pill">p.${p}</span>`).join('')
      : '<span class="text-mute" style="font-size:0.72rem;">No pages covered yet.</span>';
  }
  return pagesText;
}

function syncScanAiControls() {
  const provider = getActiveProvider();
  if (dom.scanAiProviderSelect) dom.scanAiProviderSelect.value = provider;
  if (dom.scanAiQwenPreset) {
    dom.scanAiQwenPreset.innerHTML = PRESET_ORDER
      .map((k) => `<option value="${k}">${esc(formatPresetLabel(QWEN_PRESETS[k]))}</option>`)
      .join('');
    dom.scanAiQwenPreset.value = getSelectedQwenPresetKey();
    dom.scanAiQwenPreset.classList.toggle('hidden', provider !== 'qwen-browser');
  }
  if (dom.scanAiModelInput) {
    dom.scanAiModelInput.value = getActiveModel(provider) || '';
    dom.scanAiModelInput.classList.toggle('hidden', provider === 'qwen-browser');
  }
  if (dom.scanProgressModel) dom.scanProgressModel.textContent = getProviderDisplayLabel();
}

function setScanAiLocked(locked, unlockedNote = 'Unlocked — change AI before continuing') {
  if (dom.scanAiProviderSelect) dom.scanAiProviderSelect.disabled = locked;
  if (dom.scanAiModelInput) dom.scanAiModelInput.disabled = locked;
  if (dom.scanAiQwenPreset) dom.scanAiQwenPreset.disabled = locked;
  dom.scanAiSwitchBar?.classList.toggle('is-locked', locked);
  if (dom.scanAiLockNote) {
    dom.scanAiLockNote.textContent = locked ? 'Locked during active pass' : unlockedNote;
  }
}

function buildEstimatedScanPages(sourceId, start, end) {
  const pages = [];
  for (let p = start; p <= end; p++) {
    const cached = sourceId ? state.pageCache.get(`${sourceId}:${p}`) : null;
    const text = cached?.extracted_text?.trim() ? cached.extracted_text : 'x'.repeat(1600);
    pages.push({ page_no: p, extracted_text: text });
  }
  return pages;
}

function bindScanAiSwitchHandlers(getPagesFn, getModeFn) {
  if (dom.scanAiProviderSelect) {
    dom.scanAiProviderSelect.onchange = () => {
      const p = dom.scanAiProviderSelect.value;
      localStorage.setItem(LS_AI_PROVIDER, p);
      if (dom.aiProviderSelect) dom.aiProviderSelect.value = p;
      if (dom.scanAiQwenPreset) dom.scanAiQwenPreset.classList.toggle('hidden', p !== 'qwen-browser');
      if (dom.scanAiModelInput) {
        dom.scanAiModelInput.classList.toggle('hidden', p === 'qwen-browser');
        dom.scanAiModelInput.value = getActiveModel(p) || '';
      }
      applyAiProviderUi();
      if (dom.scanProgressModel) dom.scanProgressModel.textContent = getProviderDisplayLabel();
      updateScanTokenBudget(getPagesFn(), getModeFn());
    };
  }
  if (dom.scanAiModelInput) {
    dom.scanAiModelInput.oninput = () => {
      const m = dom.scanAiModelInput.value.trim();
      localStorage.setItem(LS_AI_MODEL, m);
      if (dom.aiModelInput) dom.aiModelInput.value = m;
      applyAiProviderUi();
      if (dom.scanProgressModel) dom.scanProgressModel.textContent = getProviderDisplayLabel();
      updateScanTokenBudget(getPagesFn(), getModeFn());
    };
  }
  if (dom.scanAiQwenPreset) {
    dom.scanAiQwenPreset.onchange = () => {
      const key = dom.scanAiQwenPreset.value;
      setSelectedQwenPresetKey(key);
      if (dom.qwenPresetSelect) dom.qwenPresetSelect.value = key;
      applyAiProviderUi();
      if (dom.scanProgressModel) dom.scanProgressModel.textContent = getProviderDisplayLabel();
      updateScanTokenBudget(getPagesFn(), getModeFn());
    };
  }
}

function formatElapsed(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getProviderDisplayLabel() {
  const provider = getAiProvider();
  const model = getActiveModel(provider);
  const names = {
    'qwen-browser': 'Qwen Local',
    gemini: 'Gemini',
    openai: 'OpenAI',
    'openai-compatible': 'Local / Custom',
  };
  const base = names[provider] || provider;
  return model ? `${base} · ${model}` : base;
}

function scanCheckpointKey(sourceId) {
  return `quiver.scanSession.${state.quizId}.${sourceId}`;
}

function loadScanCheckpoint(sourceId) {
  try {
    const raw = localStorage.getItem(scanCheckpointKey(sourceId));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveScanCheckpoint(sourceId, data) {
  try {
    localStorage.setItem(scanCheckpointKey(sourceId), JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

function clearScanCheckpoint(sourceId) {
  try {
    localStorage.removeItem(scanCheckpointKey(sourceId));
  } catch {
    // Ignore storage errors
  }
}

const RING_CIRCUMFERENCE = 125.66;

function formatTokenCount(n) {
  const num = Math.max(0, Math.round(Number(n) || 0));
  if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
  return String(num);
}

function updateScanTokenBudget(pages, mode, maxChunkTokens = null) {
  if (!Array.isArray(pages) || !pages.length) {
    if (dom.scanTokenBudget) dom.scanTokenBudget.textContent = '';
    if (dom.scanTokenTotalVal) dom.scanTokenTotalVal.textContent = '0 tok';
    if (dom.scanTokenBreakdown) dom.scanTokenBreakdown.textContent = '0 pages selected (all already scanned)';
    if (dom.scanTokenAqgBadge) dom.scanTokenAqgBadge.classList.add('hidden');
    return;
  }
  const provider = getActiveProvider();
  const model = getActiveModel(provider);
  const resolvedChunkTokens = maxChunkTokens ?? state.chunkTokens ?? getConfiguredChunkTokens(provider);
  const plan = estimateScanPlan(pages, { provider, model, mode, maxChunkTokens: resolvedChunkTokens });
  const isPlaceholder = pages.every((p) => /^x+$/i.test(String(p?.extracted_text ?? p?.text ?? '').trim()));
  const estPrefix = isPlaceholder ? '~' : '';

  if (dom.scanTokenBudget) {
    dom.scanTokenBudget.textContent = `${plan.chunkCount} chunk(s) · ~${(plan.estTotalTokens / 1000).toFixed(1)}k total tok`;
  }
  if (dom.scanTokenAqgBadge) {
    dom.scanTokenAqgBadge.classList.toggle('hidden', !plan.usesAqg);
  }
  if (dom.scanTokenTotalVal) {
    dom.scanTokenTotalVal.textContent = `${estPrefix}${plan.estTotalTokens.toLocaleString()} tok`;
  }
  if (dom.scanTokenBreakdown) {
    const modeNote = plan.usesAqg ? 'AQG split-judge' : `${plan.chunkCount} chunk(s) × ${plan.totalPasses} pass(es)`;
    const estSuffix = isPlaceholder ? ' · est. until pages load' : '';
    dom.scanTokenBreakdown.textContent =
      `Input ${estPrefix}${formatTokenCount(plan.estInputTokensTotal)} + Output ${estPrefix}${formatTokenCount(plan.estOutputTokensTotal)} · ${modeNote} (${plan.totalRequests} reqs)${estSuffix}`;
  }
}

let activeScanTimerId = null;
let activeConnectTimerId = null;

function createScanProgressController({ sourceName, scopeLabel, mode, providerLabel, onCloseCallback }) {
  if (activeScanTimerId) {
    clearInterval(activeScanTimerId);
    activeScanTimerId = null;
  }
  if (activeConnectTimerId) {
    clearInterval(activeConnectTimerId);
    activeConnectTimerId = null;
  }

  let abortController = new AbortController();
  const startedAt = performance.now();
  let lastDisplayedSeconds = 0;
  let minimized = false;
  let finished = false;
  let closed = false;
  let scanPages = [];
  const totalPasses = mode === 'fast' ? 1 : 3;
  let lastPass = 0;
  let lastQuestionsCount = 0;
  let lastCoveredPages = [];
  let connectStartedAt = 0;

  const steps = [
    { key: 'read', label: 'Reading pages', status: 'active' },
    ...Array.from({ length: totalPasses }, (_, i) => ({
      key: `pass-${i + 1}`,
      label: totalPasses === 1 ? 'Pass 1' : `Pass ${i + 1} of ${totalPasses}`,
      status: 'pending',
    })),
    { key: 'save', label: 'Saving to quiz', status: 'pending' },
  ];

  function renderSteps() {
    if (!dom.scanProgressSteps) return;
    dom.scanProgressSteps.innerHTML = steps
      .map((s, idx) => {
        const icon = s.status === 'done' ? '✓' : s.status === 'skipped' ? '—' : s.status === 'error' ? '!' : String(idx + 1);
        return `<div class="scan-step is-${s.status}" data-step="${esc(s.key)}" data-status="${esc(s.status)}">` +
          `<span class="scan-step-dot">${icon}</span>` +
          `<span class="scan-step-label">${esc(s.label)}</span>` +
          `</div>`;
      })
      .join('');
  }

  function setProgressPct(pct) {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    if (dom.scanProgressBar) dom.scanProgressBar.style.width = `${clamped}%`;
    if (dom.scanRingCircle) {
      const offset = RING_CIRCUMFERENCE * (1 - clamped / 100);
      dom.scanRingCircle.style.strokeDashoffset = String(offset);
    }
    if (dom.scanRingPct) dom.scanRingPct.textContent = `${Math.round(clamped)}%`;
  }

  function stopConnectTimer() {
    if (activeConnectTimerId) {
      clearInterval(activeConnectTimerId);
      activeConnectTimerId = null;
    }
    dom.scanRingCircle?.classList.remove('is-connecting');
  }

  function setConnectBadge(text, stateClass = '') {
    if (!dom.scanConnectBadge) return;
    dom.scanConnectBadge.textContent = text;
    dom.scanConnectBadge.className = `scan-connect-badge${stateClass ? ` ${stateClass}` : ''}`;
  }

  function onTiming({ phase, connectMs, totalMs } = {}) {
    if (phase === 'connecting') {
      stopConnectTimer();
      connectStartedAt = performance.now();
      setConnectBadge('Connecting…', 'is-connecting');
      dom.scanRingCircle?.classList.add('is-connecting');
      if (dom.scanConnectDetail) dom.scanConnectDetail.textContent = 'Waiting for AI response… 0.0s';
      activeConnectTimerId = setInterval(() => {
        const sec = Math.max(0, (performance.now() - connectStartedAt) / 1000).toFixed(1);
        if (dom.scanConnectDetail) dom.scanConnectDetail.textContent = `Waiting for AI response… ${sec}s`;
      }, 250);
    } else if (phase === 'connected') {
      stopConnectTimer();
      setConnectBadge('Connected', 'is-connected');
      const sec = ((Number(connectMs) || 0) / 1000).toFixed(1);
      if (dom.scanConnectDetail) dom.scanConnectDetail.textContent = `Connected in ${sec}s · Generating…`;
    } else if (phase === 'done') {
      stopConnectTimer();
      setConnectBadge('Ready', 'is-connected');
      const cSec = ((Number(connectMs) || 0) / 1000).toFixed(1);
      const tSec = ((Number(totalMs) || 0) / 1000).toFixed(1);
      if (dom.scanConnectDetail) dom.scanConnectDetail.textContent = `Last pass: ${cSec}s connect · ${tSec}s total`;
    }
  }

  function syncAiControls() {
    syncScanAiControls();
  }

  function setAiLocked(locked) {
    setScanAiLocked(locked);
  }

  bindScanAiSwitchHandlers(() => scanPages, () => mode);

  function updateElapsed() {
    const elapsedSec = Math.max(0, Math.floor((performance.now() - startedAt) / 1000));
    lastDisplayedSeconds = Math.max(lastDisplayedSeconds, elapsedSec);
    const formatted = formatElapsed(lastDisplayedSeconds * 1000);
    if (dom.scanElapsedTime) dom.scanElapsedTime.textContent = formatted;
    if (dom.scanPillTimer) dom.scanPillTimer.textContent = formatted;
  }

  dom.scanProgressPill?.classList.add('hidden');
  dom.scanCoveredPopover?.classList.add('hidden');
  dom.scanCoveredToggleBtn?.setAttribute('aria-expanded', 'false');
  openModal('scanProgressModal');
  updateScanTokenBudget(scanPages, mode);

  if (dom.scanProgressTitle) dom.scanProgressTitle.textContent = `Scanning ${sourceName}`;
  if (dom.scanProgressMeta) dom.scanProgressMeta.textContent = `${scopeLabel} · ${mode === 'fast' ? 'Fast 1-Pass' : 'Deep 3-Pass'}`;
  if (dom.scanProgressModel) dom.scanProgressModel.textContent = providerLabel || getProviderDisplayLabel();
  setProgressPct(4);
  setConnectBadge('Idle', '');
  if (dom.scanConnectDetail) dom.scanConnectDetail.textContent = 'Waiting to connect…';
  syncAiControls();
  setAiLocked(true);

  if (dom.scanLiveStatus) dom.scanLiveStatus.textContent = 'Reading pages…';
  if (dom.scanQCount) dom.scanQCount.textContent = '0 Qs';
  updateCoveredPagesUi([]);
  if (dom.scanEtaTime) dom.scanEtaTime.textContent = 'Estimating…';
  if (dom.scanStopBtn) {
    dom.scanStopBtn.textContent = 'Cancel';
    dom.scanStopBtn.disabled = false;
    dom.scanStopBtn.classList.remove('hidden');
  }
  dom.scanStartNowBtn?.classList.add('hidden');
  dom.scanRetryBtn?.classList.add('hidden');
  dom.scanContinueBtn?.classList.add('hidden');
  dom.scanDoneBtn?.classList.add('hidden');

  if (dom.scanPillSummary) dom.scanPillSummary.textContent = `Pass 1/${totalPasses} · 0 Qs`;
  if (dom.scanPillPages) dom.scanPillPages.textContent = '—';
  if (dom.scanPillStopBtn) {
    dom.scanPillStopBtn.textContent = 'Cancel';
    dom.scanPillStopBtn.disabled = false;
    dom.scanPillStopBtn.classList.remove('hidden');
  }

  let activityCount = 0;
  let activitySchemas = [];

  function resetActivityFeed() {
    activityCount = 0;
    activitySchemas = [];
    if (dom.scanActivityCount) dom.scanActivityCount.textContent = '0 events';
    if (dom.scanActivityFeed) {
      dom.scanActivityFeed.innerHTML = '<p class="scan-activity-empty">Waiting for AI batch activity…</p>';
    }
  }

  if (dom.scanCopyAllActivityBtn) {
    dom.scanCopyAllActivityBtn.onclick = async () => {
      if (!activitySchemas.length) {
        toast('No schema events recorded yet.', 'info');
        return;
      }
      const payload = activitySchemas
        .map((entry) => `=== ${entry.label} ===\n${entry.text}`)
        .join('\n\n');
      try {
        await navigator.clipboard.writeText(payload);
        dom.scanCopyAllActivityBtn.textContent = 'Copied!';
        setTimeout(() => {
          if (dom.scanCopyAllActivityBtn) dom.scanCopyAllActivityBtn.textContent = 'Copy All Schema';
        }, 1600);
      } catch {
        toast('Clipboard copy failed.', 'error');
      }
    };
  }

  function appendChatBubble({
    roleClass,
    sender,
    meta,
    text,
    rawText = null,
    rawTestId = 'ai-raw-reply',
    rawSummary = 'Inspect raw reply',
    rawEmptyText = '(empty reply)',
  }) {
    if (!dom.scanActivityFeed) return;
    const emptyEl = dom.scanActivityFeed.querySelector('.scan-activity-empty');
    if (emptyEl) emptyEl.remove();

    activityCount += 1;
    if (dom.scanActivityCount) {
      dom.scanActivityCount.textContent = `${activityCount} event${activityCount === 1 ? '' : 's'}`;
    }

    const msg = document.createElement('div');
    msg.className = `scan-chat-msg ${roleClass}`;

    const metaEl = document.createElement('div');
    metaEl.className = 'scan-chat-meta';
    metaEl.innerHTML = `<span>${esc(sender)}</span><span>${esc(meta || '')}</span>`;
    msg.appendChild(metaEl);

    const bodyEl = document.createElement('div');
    bodyEl.textContent = text;
    msg.appendChild(bodyEl);

    if (rawText !== null) {
      const fullRaw = String(rawText || '');
      if (fullRaw.trim()) {
        activitySchemas.push({ label: `${sender} (${meta || 'event'})`, text: fullRaw });
      }
      const capped = fullRaw.length > 6144 ? `${fullRaw.slice(0, 6144)}\n… [truncated]` : (fullRaw || rawEmptyText);
      const details = document.createElement('details');
      details.className = 'scan-raw-details';
      details.setAttribute('data-testid', rawTestId);

      const summary = document.createElement('summary');
      summary.textContent = rawSummary;
      details.appendChild(summary);

      const actions = document.createElement('div');
      actions.className = 'scan-raw-actions';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-ghost btn-sm scan-raw-copy-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(capped);
          copyBtn.textContent = 'Copied!';
          setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
        } catch {
          copyBtn.textContent = 'Failed';
        }
      });
      actions.appendChild(copyBtn);
      details.appendChild(actions);

      const pre = document.createElement('pre');
      pre.textContent = capped;
      details.appendChild(pre);
      msg.appendChild(details);
    }

    dom.scanActivityFeed.appendChild(msg);
    dom.scanActivityFeed.scrollTop = dom.scanActivityFeed.scrollHeight;
  }

  function onActivity(evt) {
    if (!evt) return;
    const batchNum = (Number(evt.chunkIndex) || 0) + 1;
    const totalChunks = Math.max(1, Number(evt.totalChunks) || 1);
    const passLabel = `Pass ${Number(evt.pass) || 1}`;
    const pageLabel = String(evt.pageRange || '1').includes('–') ? `pp. ${evt.pageRange}` : `p. ${evt.pageRange || '1'}`;

    if (evt.type === 'chunk_start') {
      appendChatBubble({
        roleClass: 'is-system',
        sender: 'Quiver',
        meta: passLabel,
        text: `Sending Batch ${batchNum}/${totalChunks} (~${Number(evt.estTokens) || 0} tok, ${pageLabel}) — go get 'em!`,
        rawText: evt.sentPrompt ?? '',
        rawTestId: 'ai-raw-prompt',
        rawSummary: 'Inspect sent payload',
        rawEmptyText: '(empty payload)',
      });
    } else if (evt.type === 'chunk_retry') {
      appendChatBubble({
        roleClass: 'is-ai is-retry',
        sender: 'AI',
        meta: `${passLabel} · Batch ${batchNum}/${totalChunks}`,
        text: 'Retrying at lower temp…',
        rawText: evt.rawText || evt.error || '',
      });
    } else if (evt.type === 'chunk_done') {
      const qCount = Number(evt.questionCount) || 0;
      appendChatBubble({
        roleClass: 'is-ai',
        sender: 'AI',
        meta: `${passLabel} · Batch ${batchNum}/${totalChunks}`,
        text: `Done · ${qCount} Q${qCount === 1 ? '' : 's'} extracted`,
        rawText: evt.rawText || '',
      });
    } else if (evt.type === 'chunk_error') {
      const errPreview = evt.error ? ` — ${String(evt.error).slice(0, 120)}` : '';
      appendChatBubble({
        roleClass: 'is-ai is-error',
        sender: 'AI',
        meta: `${passLabel} · Batch ${batchNum}/${totalChunks}`,
        text: `Failed (0 Qs)${errPreview}`,
        rawText: evt.rawText || evt.error || '',
      });
    }
  }

  setScanActivityPanelExpanded(true);

  resetActivityFeed();
  renderSteps();
  updateElapsed();
  activeScanTimerId = setInterval(updateElapsed, 1000);

  function stopTimer() {
    if (activeScanTimerId) {
      clearInterval(activeScanTimerId);
      activeScanTimerId = null;
    }
    stopConnectTimer();
  }

  function setStatus(msg) {
    if (dom.scanLiveStatus && msg) dom.scanLiveStatus.textContent = msg;
  }

  function syncSessionState(session) {
    lastPass = session.completedPasses || 0;
    lastQuestionsCount = session.savedCount || 0;
    lastCoveredPages = Array.isArray(session.coveredPages) ? session.coveredPages : [];
    steps[0].status = 'done';
    for (let p = 1; p <= totalPasses; p++) {
      steps[p].status = p <= lastPass ? 'done' : 'pending';
    }
    renderSteps();
    const pagesText = updateCoveredPagesUi(lastCoveredPages);
    if (dom.scanQCount) dom.scanQCount.textContent = `${lastQuestionsCount} Qs`;
    if (dom.scanPillPages) dom.scanPillPages.textContent = pagesText;
    const pct = lastPass > 0 ? Math.max(8, Math.min(88, Math.round(8 + (lastPass / totalPasses) * 80))) : 4;
    setProgressPct(pct);
  }

  function beginPass(passNum, savedCount) {
    abortController = new AbortController();
    lastPass = passNum;
    lastQuestionsCount = savedCount;
    setScanRunning(true);
    setAiLocked(true);
    dom.scanStartNowBtn?.classList.add('hidden');
    dom.scanRetryBtn?.classList.add('hidden');
    dom.scanContinueBtn?.classList.add('hidden');
    dom.scanDoneBtn?.classList.add('hidden');
    if (dom.scanStopBtn) {
      dom.scanStopBtn.textContent = savedCount > 0 ? `Stop & Keep (${savedCount} Qs)` : 'Cancel';
      dom.scanStopBtn.disabled = false;
      dom.scanStopBtn.classList.remove('hidden');
    }
    if (dom.scanPillStopBtn) {
      dom.scanPillStopBtn.textContent = savedCount > 0 ? `Keep (${savedCount})` : 'Cancel';
      dom.scanPillStopBtn.disabled = false;
      dom.scanPillStopBtn.classList.remove('hidden');
    }
    dom.scanPillCloseBtn?.classList.add('hidden');
    if (dom.scanPillExpandBtn) dom.scanPillExpandBtn.textContent = 'Expand';
    return abortController.signal;
  }

  function onProgress(evt) {
    if (!evt || finished) return;
    const pass = Number(evt.pass) || 1;
    const tPasses = Number(evt.totalPasses) || totalPasses;
    const qCount = Number(evt.questionsCount) || 0;
    const cPages = Array.isArray(evt.coveredPages) ? evt.coveredPages : lastCoveredPages;

    lastPass = pass;
    lastQuestionsCount = qCount;
    lastCoveredPages = cPages;

    steps[0].status = 'done';
    for (let p = 1; p <= totalPasses; p++) {
      if (p < pass) {
        steps[p].status = 'done';
      } else if (p === pass) {
        steps[p].status = evt.stage === 'pass_done' ? 'done' : 'active';
      } else {
        steps[p].status = 'pending';
      }
    }
    steps[steps.length - 1].status = 'pending';
    renderSteps();

    if (dom.scanLiveStatus) dom.scanLiveStatus.textContent = evt.label || `Pass ${pass} of ${tPasses}`;
    if (dom.scanQCount) dom.scanQCount.textContent = `${qCount} Qs`;
    const pagesText = updateCoveredPagesUi(cPages);
    if (dom.scanPillSummary) dom.scanPillSummary.textContent = `Pass ${pass}/${tPasses} · ${qCount} Qs`;
    if (dom.scanPillPages) dom.scanPillPages.textContent = pagesText;

    let fraction = (pass - 1) / tPasses;
    if (evt.stage === 'chunk_done' && evt.totalChunks > 0) {
      fraction = ((pass - 1) + ((Number(evt.chunkIndex) + 1) / Number(evt.totalChunks))) / tPasses;
    } else if (evt.stage === 'pass_done') {
      fraction = pass / tPasses;
    }
    const pct = Math.max(8, Math.min(88, Math.round(8 + fraction * 80)));
    setProgressPct(pct);

    const elapsedMs = performance.now() - startedAt;
    if ((evt.stage === 'pass_done' || evt.stage === 'chunk_done') && elapsedMs > 1000 && fraction > 0 && fraction < 1) {
      const remainingMs = Math.max(0, (elapsedMs / fraction) - elapsedMs);
      if (dom.scanEtaTime) dom.scanEtaTime.textContent = `~${formatElapsed(remainingMs)} left`;
    } else if (evt.stage === 'pass_done' && pass >= tPasses) {
      if (dom.scanEtaTime) dom.scanEtaTime.textContent = 'Almost done…';
    }

    if (qCount > 0 && !abortController.signal.aborted) {
      if (dom.scanStopBtn) dom.scanStopBtn.textContent = `Stop & Keep (${qCount} Qs)`;
      if (dom.scanPillStopBtn) dom.scanPillStopBtn.textContent = `Keep (${qCount})`;
    }
  }

  function pauseAtCheckpoint({ passNum, totalPasses: tPasses, newCount, savedCount, coveredPages }) {
    lastPass = passNum;
    lastQuestionsCount = savedCount;
    lastCoveredPages = coveredPages;
    state.scanSessionActive = true;
    setScanRunning(false);
    setAiLocked(false);

    steps[0].status = 'done';
    for (let p = 1; p <= totalPasses; p++) {
      steps[p].status = p <= passNum ? 'done' : 'pending';
    }
    renderSteps();

    const pagesText = updateCoveredPagesUi(coveredPages);
    if (dom.scanQCount) dom.scanQCount.textContent = `${savedCount} Qs`;
    if (dom.scanEtaTime) dom.scanEtaTime.textContent = `Paused (${passNum}/${tPasses})`;
    if (dom.scanPillSummary) dom.scanPillSummary.textContent = `Paused ${passNum}/${tPasses} · ${savedCount} Qs`;
    if (dom.scanPillPages) dom.scanPillPages.textContent = pagesText;

    setStatus(`Pass ${passNum} complete (${newCount} Qs saved). Continue or finish anytime.`);
    dom.scanStopBtn?.classList.add('hidden');
    dom.scanPillStopBtn?.classList.add('hidden');
    dom.scanRetryBtn?.classList.add('hidden');
    if (dom.scanContinueBtn) {
      dom.scanContinueBtn.textContent = `Continue to Pass ${passNum + 1} →`;
      dom.scanContinueBtn.disabled = false;
      dom.scanContinueBtn.classList.remove('hidden');
    }
    if (dom.scanDoneBtn) {
      dom.scanDoneBtn.textContent = savedCount > 0 ? `Done (Keep ${savedCount} Qs)` : 'Done';
      dom.scanDoneBtn.classList.remove('hidden');
    }
  }

  function onPassError(message, { passNum, savedCount, isCancelled } = {}) {
    stopConnectTimer();
    state.scanSessionActive = true;
    setScanRunning(false);
    setAiLocked(false);
    if (!isCancelled) {
      setConnectBadge('Error', 'is-error');
      const activeStep = steps.find((s) => s.status === 'active');
      if (activeStep) activeStep.status = 'error';
      renderSteps();
    }
    setStatus(isCancelled ? 'Pass stopped.' : (message || 'Pass failed.'));
    if (dom.scanEtaTime) dom.scanEtaTime.textContent = isCancelled ? 'Stopped' : 'Error';
    dom.scanStopBtn?.classList.add('hidden');
    dom.scanPillStopBtn?.classList.add('hidden');
    dom.scanContinueBtn?.classList.add('hidden');
    if (dom.scanRetryBtn) {
      dom.scanRetryBtn.textContent = `↻ Retry Pass ${passNum}`;
      dom.scanRetryBtn.disabled = false;
      dom.scanRetryBtn.classList.remove('hidden');
    }
    if (dom.scanDoneBtn) {
      dom.scanDoneBtn.textContent = savedCount > 0 ? `Done (Keep ${savedCount} Qs)` : 'Close';
      dom.scanDoneBtn.classList.remove('hidden');
    }
    if (dom.scanPillSummary) {
      dom.scanPillSummary.textContent = isCancelled ? `Stopped · ${savedCount} Qs` : `Error · Pass ${passNum}`;
    }
  }

  function setSaving(count, coveredPages = lastCoveredPages) {
    if (finished) return;
    lastQuestionsCount = count;
    lastCoveredPages = coveredPages;
    steps[0].status = 'done';
    for (let p = 1; p <= totalPasses; p++) {
      steps[p].status = p <= Math.max(lastPass, 1) ? 'done' : 'skipped';
    }
    steps[steps.length - 1].status = 'active';
    renderSteps();

    setProgressPct(92);
    if (dom.scanLiveStatus) dom.scanLiveStatus.textContent = `Saving ${count} question(s) to quiz…`;
    if (dom.scanQCount) dom.scanQCount.textContent = `${count} Qs`;
    updateCoveredPagesUi(coveredPages);
    if (dom.scanEtaTime) dom.scanEtaTime.textContent = 'Saving…';
    if (dom.scanStopBtn) dom.scanStopBtn.disabled = true;
    if (dom.scanPillStopBtn) dom.scanPillStopBtn.disabled = true;
  }

  function finish({ count = lastQuestionsCount, coveredPages = lastCoveredPages, stoppedEarly = false } = {}) {
    finished = true;
    stopTimer();
    state.scanSessionActive = false;
    state.scanStarting = false;
    setScanRunning(false);
    setAiLocked(false);
    steps[0].status = 'done';
    const completedLimit = stoppedEarly ? Math.max(lastPass, 1) : totalPasses;
    for (let p = 1; p <= totalPasses; p++) {
      steps[p].status = p <= completedLimit ? 'done' : 'skipped';
    }
    steps[steps.length - 1].status = 'done';
    renderSteps();

    setProgressPct(100);
    if (dom.scanProgressTitle) {
      dom.scanProgressTitle.textContent = stoppedEarly
        ? `Scan Stopped — Kept ${count} Question(s)`
        : 'Scan Complete';
    }
    if (dom.scanLiveStatus) {
      dom.scanLiveStatus.textContent = stoppedEarly
        ? `Kept ${count} question(s) from completed passes.`
        : `Generated ${count} question(s).`;
    }
    if (dom.scanQCount) dom.scanQCount.textContent = `${count} Qs`;
    const pagesText = updateCoveredPagesUi(coveredPages);
    if (dom.scanEtaTime) dom.scanEtaTime.textContent = 'Done';
    dom.scanStopBtn?.classList.add('hidden');
    dom.scanRetryBtn?.classList.add('hidden');
    dom.scanContinueBtn?.classList.add('hidden');
    if (dom.scanDoneBtn) {
      dom.scanDoneBtn.textContent = 'Done';
      dom.scanDoneBtn.classList.remove('hidden');
    }
    dom.scanPillStopBtn?.classList.add('hidden');
    if (dom.scanPillSummary) dom.scanPillSummary.textContent = stoppedEarly ? `Stopped · ${count} Qs` : `Done · ${count} Qs`;
    if (dom.scanPillPages) dom.scanPillPages.textContent = pagesText;
    if (dom.scanPillExpandBtn) dom.scanPillExpandBtn.textContent = 'View';
    if (dom.scanPillCloseBtn) {
      dom.scanPillCloseBtn.classList.remove('hidden');
      dom.scanPillCloseBtn.onclick = close;
    }
  }

  function fail(message) {
    finished = true;
    stopTimer();
    state.scanSessionActive = false;
    state.scanStarting = false;
    setScanRunning(false);
    setAiLocked(false);
    setConnectBadge('Error', 'is-error');
    const activeStep = steps.find((s) => s.status === 'active');
    if (activeStep) activeStep.status = 'error';
    renderSteps();

    if (dom.scanLiveStatus) dom.scanLiveStatus.textContent = message || 'Scan failed.';
    if (dom.scanEtaTime) dom.scanEtaTime.textContent = 'Failed';
    dom.scanStopBtn?.classList.add('hidden');
    dom.scanRetryBtn?.classList.add('hidden');
    dom.scanContinueBtn?.classList.add('hidden');
    if (dom.scanDoneBtn) {
      dom.scanDoneBtn.textContent = 'Close';
      dom.scanDoneBtn.classList.remove('hidden');
    }
    dom.scanPillStopBtn?.classList.add('hidden');
    if (dom.scanPillSummary) dom.scanPillSummary.textContent = 'Scan failed';
    if (dom.scanPillExpandBtn) dom.scanPillExpandBtn.textContent = 'View';
    if (dom.scanPillCloseBtn) {
      dom.scanPillCloseBtn.classList.remove('hidden');
      dom.scanPillCloseBtn.onclick = close;
    }
  }

  function minimize() {
    if (closed || finished) return;
    minimized = true;
    closeModal('scanProgressModal');
    dom.scanProgressPill?.classList.remove('hidden');
  }

  function close() {
    if (closed) return;
    if (!finished && abortController && !abortController.signal.aborted) {
      abortController.abort();
      cancelQwen();
    }
    closed = true;
    finished = true;
    stopTimer();
    if (dom.scanContinueBtn) dom.scanContinueBtn.onclick = null;
    if (dom.scanRetryBtn) dom.scanRetryBtn.onclick = null;
    if (dom.scanPillCloseBtn) {
      dom.scanPillCloseBtn.onclick = null;
      dom.scanPillCloseBtn.classList.add('hidden');
    }
    if (dom.scanPillExpandBtn) dom.scanPillExpandBtn.textContent = 'Expand';
    if (activeScanModalCtrl === api) {
      activeScanModalCtrl = null;
    }
    state.scanSessionActive = false;
    state.scanStarting = false;
    setScanRunning(false);
    closeModal('scanProgressModal');
    dom.scanProgressPill?.classList.add('hidden');
    onCloseCallback?.();
  }

  if (dom.scanMinimizeBtn) {
    dom.scanMinimizeBtn.onclick = () => {
      if (finished || closed) {
        close();
        return;
      }
      minimize();
    };
  }
  if (dom.scanPillExpandBtn) {
    dom.scanPillExpandBtn.onclick = () => {
      if (closed) return;
      minimized = false;
      dom.scanProgressPill?.classList.add('hidden');
      openModal('scanProgressModal');
    };
  }
  const triggerStop = () => {
    if (finished || closed || abortController.signal.aborted) return;
    abortController.abort();
    cancelQwen();
    setStatus('Stopping after current request…');
    if (dom.scanStopBtn) {
      dom.scanStopBtn.disabled = true;
      dom.scanStopBtn.textContent = 'Stopping…';
    }
    if (dom.scanPillStopBtn) {
      dom.scanPillStopBtn.disabled = true;
      dom.scanPillStopBtn.textContent = 'Stopping…';
    }
    if (minimized) {
      if (dom.scanPillSummary) dom.scanPillSummary.textContent = 'Stopping…';
    }
  };
  if (dom.scanStopBtn) dom.scanStopBtn.onclick = triggerStop;
  if (dom.scanPillStopBtn) dom.scanPillStopBtn.onclick = triggerStop;
  if (dom.scanDoneBtn) dom.scanDoneBtn.onclick = close;

  const api = {
    setPages(pages) {
      scanPages = Array.isArray(pages) ? pages : [];
      updateScanTokenBudget(scanPages, mode);
    },
    get signal() {
      return abortController.signal;
    },
    beginPass,
    syncSessionState,
    onProgress,
    onTiming,
    onActivity,
    pauseAtCheckpoint,
    onPassError,
    setAiLocked,
    setStatus,
    setSaving,
    finish,
    fail,
    minimize,
    close,
    get isMinimized() {
      return minimized;
    },
    get isFinished() {
      return finished || closed;
    },
    get isClosed() {
      return closed;
    },
  };
  return api;
}

async function persistScanItemsBatch(sourceId, items, { latencyMs = null } = {}) {
  if (!items?.length) return [];

  const normStem = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const existingKeys = new Set(
    state.questions
      .filter((q) => q.source_id === sourceId)
      .map((q) => `${Number(q.source_page) || 1}|${normStem(q.defaultVariant?.question_text)}`),
  );
  const uniqueItems = [];
  for (const item of items) {
    const key = `${Number(item.source_page) || 1}|${normStem(item.question_text)}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    uniqueItems.push(item);
  }
  if (!uniqueItems.length) return [];
  items = uniqueItems;

  const sectionId = state.activeSectionFilter !== 'all' ? state.activeSectionFilter : (state.sections[0]?.id || null);
  const baseSortOrder = state.questions.length;

  const qRows = items.map((item, i) => ({
    quiz_id: state.quizId,
    section_id: sectionId,
    source_id: sourceId,
    source_page: item.source_page || 1,
    sort_order: baseSortOrder + i,
    target_term: item.target_term || '',
    source_snippet: item.source_snippet || '',
    question_snippet: item.question_snippet || '',
    answer_snippet: item.answer_snippet || '',
    answer_scope: item.answer_scope || 'inside',
    answer_page: item.answer_page ?? null,
    definition_type: item.definition_type || 'new',
    tier: item.tier || 1,
    verification_status: 'unclassified',
  }));

  const { data: insertedQRows, error: qErr } = await state.supabase
    .from('questions')
    .insert(qRows)
    .select();
  if (qErr || !insertedQRows?.length) {
    throw new Error(qErr?.message || 'Failed to bulk insert generated questions.');
  }

  const vRows = insertedQRows.map((qRow, i) => {
    const item = items[i];
    const vType = item.variant_type || 'mcq';
    const defaultChoices = vType === 'true_false'
      ? ['True', 'False']
      : vType === 'sentence'
        ? []
        : ['', '', '', ''];
    return {
      question_id: qRow.id,
      variant_type: vType,
      stem_style: item.stem_style || 'blank',
      question_text: item.question_text || '',
      choices: Array.isArray(item.choices) ? item.choices : defaultChoices,
      is_default: true,
      sort_order: 0,
    };
  });

  const { data: insertedVRows, error: vErr } = await state.supabase
    .from('question_variants')
    .insert(vRows)
    .select();
  if (vErr || !insertedVRows?.length) {
    throw new Error(vErr?.message || 'Failed to bulk insert question variants.');
  }

  const vByQuestionId = new Map(insertedVRows.map((v) => [v.question_id, v]));
  const newQuestions = [];

  for (let i = 0; i < insertedQRows.length; i++) {
    const qRow = insertedQRows[i];
    const item = items[i];
    const vRow = vByQuestionId.get(qRow.id);
    if (!vRow) continue;

    const hydrated = hydrateQuestion({ ...qRow, question_variants: [vRow] }, baseSortOrder + i);
    hydrated.answer_scope = item.answer_scope || 'inside';
    hydrated.answer_page = item.answer_page ?? null;
    hydrated.definition_type = item.definition_type || null;
    if (item.correct_answer_index !== undefined) hydrated.answerKey.correct_answer_index = item.correct_answer_index;
    if (item.correct_answer_indices !== undefined) hydrated.answerKey.correct_answer_indices = item.correct_answer_indices;
    if (item.expected_text_answers !== undefined) hydrated.answerKey.expected_text_answers = item.expected_text_answers;
    initFieldSyncBaseline(hydrated);
    hydrated._savedSourceId = hydrated.source_id || null;
    hydrated._lastSavedSnippets = getSnippetSignature(hydrated);
    hydrated._lastSavedJson = null;
    newQuestions.push(hydrated);
  }

  const failedKeySaves = [];
  for (let i = 0; i < newQuestions.length; i += 5) {
    const batch = newQuestions.slice(i, i + 5);
    const results = await Promise.all(
      batch.map((q) =>
        saveQuestionToSupabase(q, { skipSourceUpdate: true })
          .then(() => ({ ok: true, q }))
          .catch((err) => ({ ok: false, q, err })),
      ),
    );
    for (const r of results) {
      if (!r.ok) failedKeySaves.push(r.q);
    }
  }
  if (failedKeySaves.length > 0) {
    let stillFailed = 0;
    for (const q of failedKeySaves) {
      try {
        await saveQuestionToSupabase(q, { skipSourceUpdate: true });
      } catch {
        stillFailed++;
      }
    }
    if (stillFailed > 0) {
      toast(`Could not save answer key for ${stillFailed} question(s). Click Save on those items.`, 'error');
    }
  }

  // Non-fatal AQG telemetry for Project 2 Data Warehouse (aqg_runs + question_nlp_variables)
  try {
    if (state.user?.id && newQuestions.length > 0) {
      const provider = getActiveProvider();
      const modelId = getActiveModel(provider) || 'local';
      const verifiedCount = newQuestions.filter((q) => Boolean(q.answer_snippet)).length;
      const { data: runRow, error: runErr } = await state.supabase
        .from('aqg_runs')
        .insert({
          quiz_id: state.quizId,
          user_id: state.user.id,
          generation_version: 'v17-predicate',
          provider,
          model_id: modelId,
          prompt_template_version: 'v17',
          generated_count: newQuestions.length,
          verified_count: verifiedCount,
          latency_ms: Number.isFinite(latencyMs) ? Math.max(0, Math.round(latencyMs)) : null,
          status: 'ok',
        })
        .select('id')
        .single();
      if (!runErr && runRow?.id) {
        const nlpRows = newQuestions.map((q) => ({
          question_id: q.id,
          aqg_run_id: runRow.id,
          subject_phrase: (q.target_term || '').slice(0, 200) || null,
          generated_stem: q.defaultVariant?.question_text || '',
        }));
        await state.supabase.from('question_nlp_variables').insert(nlpRows);
      }
    }
  } catch (telemetryErr) {
    console.warn('AQG telemetry insert skipped:', telemetryErr?.message || telemetryErr);
  }

  const createdIds = newQuestions.map((q) => q.id);
  newQuestions.forEach((q) => {
    state.questions.push(q);
    state.uncheckedIds.add(q.id);
    if (q.definition_type === 'extension') {
      state.extensionIds.add(q.id);
    }
  });
  saveIdSetToStorage('unchecked', state.uncheckedIds);
  saveIdSetToStorage('extensions', state.extensionIds);

  if (!state.activeQuestionId && createdIds.length) {
    await selectQuestion(createdIds[0], { viaUserClick: false });
  }
  renderAll();
  await renderSourceHighlights();
  setSaveStatus('saved', 'Saved');
  return createdIds;
}

async function loadScanPages(sourceId, pageStart = null, pageEnd = null, pageNumbers = null) {
  const allowedSet = Array.isArray(pageNumbers) && pageNumbers.length > 0
    ? new Set(pageNumbers.map(Number).filter((n) => Number.isFinite(n)))
    : null;
  let pages = [];
  if (state.sourcePagesLoaded.has(sourceId)) {
    for (const [key, val] of state.pageCache.entries()) {
      if (!key.startsWith(`${sourceId}:`)) continue;
      const pageNo = Number(key.slice(sourceId.length + 1));
      if (allowedSet && !allowedSet.has(pageNo)) continue;
      if (pageStart != null && pageEnd != null && (pageNo < pageStart || pageNo > pageEnd)) continue;
      pages.push({ page_no: pageNo, extracted_text: val.extracted_text || '' });
    }
    pages.sort((a, b) => a.page_no - b.page_no);
  }

  if (!pages.length) {
    let query = state.supabase
      .from('source_pages')
      .select('page_no, extracted_text')
      .eq('source_id', sourceId)
      .order('page_no', { ascending: true });
    if (pageStart != null && pageEnd != null) {
      query = query.gte('page_no', pageStart).lte('page_no', pageEnd);
    }
    const { data, error } = await query;
    if (error || !data?.length) throw new Error(error?.message || 'No extracted pages found for this source.');
    pages = allowedSet ? data.filter((p) => allowedSet.has(Number(p.page_no))) : data;
  }
  if (!pages.length) {
    throw new Error('No pages selected (all pages in range were skipped or empty).');
  }
  return pages;
}

async function runScanWithProgress({
  sourceId,
  sourceName,
  scopeLabel,
  pageStart = null,
  pageEnd = null,
  pageNumbers = null,
  maxChunkTokens = null,
  mode = 'deep',
}) {
  if (isScanBusy()) {
    toast('A scan is already in progress.', 'info');
    if (activeScanModalCtrl?.isMinimized) {
      dom.scanProgressPill?.classList.remove('hidden');
    }
    return { savedCount: 0, coveredPages: [], stoppedEarly: false, blocked: true };
  }
  state.scanStarting = true;
  syncScanTriggerUi();

  let checkpoint = null;
  try {
    const preProvider = getActiveProvider();
    const preModel = getActiveModel(preProvider);
    const vramDecision = await guardGpuVramBeforeLoad({
      targetProvider: preProvider,
      targetModel: preModel,
      targetLabel: getProviderDisplayLabel(),
    });
    if (vramDecision === 'cancel') {
      state.scanStarting = false;
      syncScanTriggerUi();
      return { savedCount: 0, coveredPages: [], stoppedEarly: false, cancelledPreStart: true };
    }

    const existingCp = loadScanCheckpoint(sourceId);
    if (
      existingCp &&
      existingCp.mode === mode &&
      (existingCp.pageStart ?? null) === (pageStart ?? null) &&
      (existingCp.pageEnd ?? null) === (pageEnd ?? null) &&
      Number(existingCp.completedPasses) > 0 &&
      Number(existingCp.completedPasses) < Number(existingCp.totalPasses)
    ) {
      const resume = window.confirm(
        `Resume previous scan of "${sourceName}" from Pass ${existingCp.completedPasses + 1} of ${existingCp.totalPasses} (${existingCp.savedCount || 0} Qs already saved)?\n\nClick OK to resume, or Cancel to start fresh.`
      );
      if (resume) {
        checkpoint = existingCp;
      } else {
        clearScanCheckpoint(sourceId);
      }
    }
  } catch (err) {
    state.scanStarting = false;
    syncScanTriggerUi();
    throw err;
  }

  let resolveDone;
  const donePromise = new Promise((resolve) => {
    resolveDone = resolve;
  });

  let session = null;
  state.scanSessionActive = true;
  state.scanStarting = false;
  setScanRunning(true);
  const ctrl = createScanProgressController({
    sourceName,
    scopeLabel,
    mode,
    providerLabel: getProviderDisplayLabel(),
    onCloseCallback: () => resolveDone({ savedCount: session?.savedCount || 0, closed: true }),
  });
  activeScanModalCtrl = ctrl;

  try {
    const pages = await loadScanPages(sourceId, pageStart, pageEnd, pageNumbers);
    const source = state.sources.find((s) => s.id === sourceId) || null;
    const ext = source ? getSourceExt(source) : '';
    if (source && (ext === 'pdf' || ext === 'pptx' || ext === 'image')) {
      const emptyPages = pages.filter((p) => (p.extracted_text || '').trim().length < 30).slice(0, 10);
      for (const p of emptyPages) {
        ctrl.setStatus(`Running OCR on image page ${p.page_no}…`);
        try {
          const ocrMerged = await runOcrOnSourcePage(source, p.page_no);
          if (ocrMerged) p.extracted_text = ocrMerged;
        } catch (ocrErr) {
          console.warn(`Auto-OCR failed on page ${p.page_no}:`, ocrErr);
        }
      }
    }
    ctrl.setPages(pages);
    const seedTerms = state.questions.map((q) => q.target_term).filter(Boolean);
    const resolvedMaxChunkTokens = maxChunkTokens || state.chunkTokens || getConfiguredChunkTokens();
    session = createScanSession(pages, { seedTerms, mode, checkpoint, maxChunkTokens: resolvedMaxChunkTokens });
    if (checkpoint) {
      ctrl.syncSessionState(session);
    }
  } catch (err) {
    ctrl.fail(err?.message || 'Failed to prepare scan pages.');
    setSaveStatus('error', 'Scan failed');
    toast(err?.message || 'Failed to prepare scan pages.', 'error');
    return donePromise;
  }

  let currentPass = session.completedPasses + 1;

  async function executePass(passNum) {
    currentPass = passNum;
    const signal = ctrl.beginPass(passNum, session.savedCount);
    const passStartedAt = performance.now();
    try {
      const passResult = await runSingleScanPass(session, passNum, {
        signal,
        onStatus: (msg) => {
          setSaveStatus('saving', msg);
          ctrl.setStatus(msg);
        },
        onProgress: ctrl.onProgress,
        onTiming: ctrl.onTiming,
        onActivity: ctrl.onActivity,
      });

      if (ctrl.isClosed) return;

      let createdIds = [];
      if (passResult.questions.length > 0) {
        const latencyMs = Math.round(performance.now() - passStartedAt);
        createdIds = await persistScanItemsBatch(sourceId, passResult.questions, { latencyMs });
        session.savedCount += createdIds.length;
      }
      if (ctrl.isClosed) return;

      saveScanCheckpoint(sourceId, serializeScanSession(session, { pageStart, pageEnd }));

      if (passNum < session.totalPasses && !passResult.stoppedEarly) {
        if (dom.scanAutoContinueChk?.checked) {
          return executePass(passNum + 1);
        }
        ctrl.pauseAtCheckpoint({
          passNum,
          totalPasses: session.totalPasses,
          newCount: createdIds.length,
          savedCount: session.savedCount,
          coveredPages: session.coveredPages,
        });
      } else {
        clearScanCheckpoint(sourceId);
        if (getGpuOffloadPolicy() === GPU_OFFLOAD_POLICIES.AFTER_SCAN) {
          if (getActiveProvider() === 'openai-compatible') {
            offloadOllamaModel(getActiveModel('openai-compatible'), getActiveBaseUrl()).catch(() => {});
          } else if (getActiveProvider() === 'qwen-browser') {
            unloadQwenModel().catch(() => {});
          }
        }
        ctrl.finish({
          count: session.savedCount,
          coveredPages: session.coveredPages,
          stoppedEarly: passResult.stoppedEarly,
        });
        if (passResult.stoppedEarly) {
          toast(`Stopped early — kept ${session.savedCount} question(s) from ${sourceName}`, 'info');
        } else {
          toast(`Generated ${session.savedCount} question(s) from ${sourceName}`, 'success');
        }
        resolveDone({
          savedCount: session.savedCount,
          coveredPages: session.coveredPages,
          stoppedEarly: passResult.stoppedEarly,
        });
      }
    } catch (err) {
      if (ctrl.isClosed) return;
      const isCancelled = Boolean(err?.isCancelled || signal.aborted);
      ctrl.onPassError(isCancelled ? 'Pass stopped.' : (err?.message || 'Pass failed.'), {
        passNum,
        savedCount: session.savedCount,
        isCancelled,
      });
      if (isCancelled) {
        setSaveStatus('saved', session.savedCount > 0 ? `Kept ${session.savedCount}` : 'Stopped');
      } else {
        setSaveStatus('error', 'Pass failed');
        toast(err?.message || `Pass ${passNum} failed`, 'error');
      }
    }
  }

  if (dom.scanContinueBtn) {
    dom.scanContinueBtn.onclick = () => {
      if (state.scanRunning) return;
      dom.scanContinueBtn.disabled = true;
      executePass(currentPass + 1);
    };
  }
  if (dom.scanRetryBtn) {
    dom.scanRetryBtn.onclick = () => {
      if (state.scanRunning) return;
      dom.scanRetryBtn.disabled = true;
      executePass(currentPass);
    };
  }

  executePass(currentPass);
  return donePromise;
}

function getScannedPagesMap(sourceId) {
  const map = new Map();
  if (!sourceId) return map;
  for (const q of state.questions) {
    if (q.source_id !== sourceId) continue;
    const p = Number(q.source_page);
    if (Number.isFinite(p) && p >= 1) {
      map.set(p, (map.get(p) || 0) + 1);
    }
  }
  return map;
}

function getSelectedWindowPages(sourceId, start, end, skipScanned) {
  const s = Math.max(1, Number(start) || 1);
  const e = Math.max(s, Number(end) || s);
  const allPages = [];
  for (let p = s; p <= e; p++) allPages.push(p);
  const scannedMap = getScannedPagesMap(sourceId);
  const overlappedPages = allPages.filter((p) => scannedMap.has(p));
  const effectivePages = skipScanned ? allPages.filter((p) => !scannedMap.has(p)) : allPages;
  const skippedPages = skipScanned ? overlappedPages : [];
  return { allPages, effectivePages, overlappedPages, skippedPages };
}

function formatPageListPreview(pages, maxShow = 6) {
  if (!pages.length) return '';
  if (pages.length <= maxShow) return `p.${pages.join(', ')}`;
  return `p.${pages.slice(0, maxShow).join(', ')} +${pages.length - maxShow} more`;
}

function getScanTotalPages(src) {
  return Math.max(1, src?.page_count || Number(dom.totalPages?.textContent) || 1);
}

function renderScanMiniPreview(source, pageNo, { immediate = false } = {}) {
  const total = getScanTotalPages(source);
  const start = Math.max(1, Math.min(total, Number(dom.scanStartInput?.value) || 1));
  const end = Math.max(start, Math.min(total, Number(dom.scanEndInput?.value) || start));
  const clampedPage = Math.max(1, Math.min(total, Number(pageNo) || start));

  if (dom.scanMiniPreviewLabel) {
    dom.scanMiniPreviewLabel.textContent = `Page ${clampedPage} / ${total}`;
  }

  const scannedMap = getScannedPagesMap(source?.id);
  const pageData = source?.id ? state.pageCache.get(`${source.id}:${clampedPage}`) : null;

  if (dom.scanMiniPreviewBadge) {
    const qCount = scannedMap.get(clampedPage) || 0;
    if (qCount > 0) {
      dom.scanMiniPreviewBadge.textContent = `Scanned · ${qCount}Q`;
      dom.scanMiniPreviewBadge.className = 'badge is-scanned';
    } else {
      const tok = pageData?.extracted_text?.trim()
        ? Math.max(1, Math.round(pageData.extracted_text.trim().length / 4))
        : 0;
      dom.scanMiniPreviewBadge.textContent = `~${tok} tok`;
      dom.scanMiniPreviewBadge.className = 'badge';
    }
  }

  if (dom.scanWinPrevBtn) dom.scanWinPrevBtn.disabled = clampedPage <= start;
  if (dom.scanWinNextBtn) dom.scanWinNextBtn.disabled = clampedPage >= end;

  if (state.scanPreviewTimer) {
    clearTimeout(state.scanPreviewTimer);
    state.scanPreviewTimer = null;
  }

  if (!source || !state.scanAdvOpen) return;

  const hideAllPreviews = () => {
    dom.scanMiniCanvas?.classList.add('hidden');
    dom.scanMiniPptx?.classList.add('hidden');
    dom.scanMiniImg?.classList.add('hidden');
    dom.scanMiniText?.classList.add('hidden');
  };

  const showTextFallback = (text) => {
    hideAllPreviews();
    if (dom.scanMiniText) {
      dom.scanMiniText.textContent = text || 'No extracted text available for this page.';
      dom.scanMiniText.classList.remove('hidden');
    }
  };

  const executeRender = async () => {
    const seq = ++state.scanPreviewSeq;
    hideAllPreviews();
    const ext = getSourceExt(source);
    let cachedPage = state.pageCache.get(`${source.id}:${clampedPage}`);
    if (!cachedPage && !state.sourcePagesLoaded.has(source.id)) {
      await prefetchSourcePages(source.id).catch(() => {});
      if (seq !== state.scanPreviewSeq) return;
      cachedPage = state.pageCache.get(`${source.id}:${clampedPage}`);
    }

    try {
      if (ext === 'pdf') {
        const signedUrl = await getSignedSourceUrl(source);
        if (seq !== state.scanPreviewSeq) return;
        if (dom.scanMiniCanvas) {
          dom.scanMiniCanvas.classList.remove('hidden');
          await renderPdfThumbnail({
            url: signedUrl,
            pageNumber: clampedPage,
            canvasEl: dom.scanMiniCanvas,
            maxWidth: 360,
          });
        }
      } else if (ext === 'pptx') {
        const signedUrl = await getSignedSourceUrl(source);
        if (seq !== state.scanPreviewSeq) return;
        if (dom.scanMiniPptx) {
          dom.scanMiniPptx.classList.remove('hidden');
          await renderPptxSlide({
            url: signedUrl,
            pageNumber: clampedPage,
            stageContainer: dom.scanMiniPptx,
            highlights: [],
          });
        }
      } else if (ext === 'image') {
        const signedUrl = await getSignedSourceUrl(source);
        if (seq !== state.scanPreviewSeq) return;
        if (dom.scanMiniImg) {
          dom.scanMiniImg.src = signedUrl;
          dom.scanMiniImg.classList.remove('hidden');
        }
      } else {
        showTextFallback(cachedPage?.extracted_text || '');
      }
    } catch (err) {
      if (seq !== state.scanPreviewSeq) return;
      console.warn('Mini preview render failed, falling back to text:', err);
      showTextFallback(cachedPage?.extracted_text || '');
    }
  };

  if (immediate) {
    executeRender();
  } else {
    state.scanPreviewTimer = setTimeout(() => {
      state.scanPreviewTimer = null;
      executeRender();
    }, 120);
  }
}

function refreshScanRangeUi() {
  const src = getActiveSource();
  const totalPages = getScanTotalPages(src);
  const start = Math.max(1, Math.min(totalPages, Number(dom.scanStartInput?.value) || 1));
  const end = Math.max(start, Math.min(totalPages, Number(dom.scanEndInput?.value) || start));

  if (dom.scanStartInput) {
    dom.scanStartInput.max = String(totalPages);
    dom.scanStartInput.value = String(start);
  }
  if (dom.scanEndInput) {
    dom.scanEndInput.max = String(totalPages);
    dom.scanEndInput.value = String(end);
  }
  if (dom.scanWinStartRange) {
    dom.scanWinStartRange.min = '1';
    dom.scanWinStartRange.max = String(totalPages);
    dom.scanWinStartRange.value = String(start);
  }
  if (dom.scanWinEndRange) {
    dom.scanWinEndRange.min = '1';
    dom.scanWinEndRange.max = String(totalPages);
    dom.scanWinEndRange.value = String(end);
  }
  if (dom.scanWinFill) {
    if (totalPages <= 1) {
      dom.scanWinFill.style.left = '0%';
      dom.scanWinFill.style.width = '100%';
    } else {
      const leftPct = ((start - 1) / (totalPages - 1)) * 100;
      const rightPct = ((end - 1) / (totalPages - 1)) * 100;
      dom.scanWinFill.style.left = `${leftPct}%`;
      dom.scanWinFill.style.width = `${Math.max(2, rightPct - leftPct)}%`;
    }
  }
  if (dom.scanWinRangeLabel) {
    dom.scanWinRangeLabel.textContent = `Pages ${start}–${end} of ${totalPages} (${end - start + 1}p)`;
  }

  dom.scanAdvancedPanel?.classList.toggle('hidden', !state.scanAdvOpen);
  dom.scanModalShell?.classList.toggle('is-compact', !state.scanAdvOpen);
  dom.toggleScanAdvBtn?.setAttribute('aria-expanded', String(state.scanAdvOpen));

  state.scanPreviewPage = Math.max(start, Math.min(end, Number(state.scanPreviewPage) || start));
  renderScanMiniPreview(src, state.scanPreviewPage);

  const skipScanned = Boolean(dom.scanSkipScannedChk?.checked);
  const { effectivePages, overlappedPages } = getSelectedWindowPages(src?.id, start, end, skipScanned);

  if (dom.scanOverlapWarn) {
    if (!overlappedPages.length) {
      dom.scanOverlapWarn.classList.add('hidden');
      dom.scanOverlapWarn.classList.remove('is-warn', 'is-info');
      dom.scanOverlapWarn.textContent = '';
    } else if (skipScanned) {
      dom.scanOverlapWarn.classList.remove('hidden', 'is-warn');
      dom.scanOverlapWarn.classList.add('is-info');
      dom.scanOverlapWarn.textContent = `Skipping ${overlappedPages.length} already-scanned page(s) (${formatPageListPreview(overlappedPages)}) to save tokens`;
    } else {
      dom.scanOverlapWarn.classList.remove('hidden', 'is-info');
      dom.scanOverlapWarn.classList.add('is-warn');
      dom.scanOverlapWarn.textContent = `⚠ ${overlappedPages.length} page(s) (${formatPageListPreview(overlappedPages)}) were already scanned — re-scanning will use extra tokens`;
    }
  }

  const maxChunkTokens = state.chunkTokens || getConfiguredChunkTokens() || DEFAULT_CHUNK_TOKENS;
  if (dom.scanChunkTokensSlider) dom.scanChunkTokensSlider.value = String(maxChunkTokens);
  if (dom.scanChunkTokensVal) dom.scanChunkTokensVal.textContent = `${maxChunkTokens} tok`;

  const mode = dom.scanRangeDepthSelect?.value || 'fast';
  const estPages = buildEstimatedScanPages(src?.id, start, end).filter((p) => effectivePages.includes(p.page_no));

  if (dom.scanAdvTokenSummary) {
    if (!effectivePages.length) {
      dom.scanAdvTokenSummary.textContent = '0 pages selected (all skipped)';
    } else {
      const plan = estimateScanPlan(estPages, { provider: getActiveProvider(), model: getActiveModel(), mode, maxChunkTokens });
      const passes = mode === 'deep' ? 3 : 1;
      const totalReqs = plan.totalRequests || (plan.chunkCount * passes);
      dom.scanAdvTokenSummary.textContent = `${effectivePages.length}p · ~${formatTokenCount(plan.estTotalTokens)} total tok · ${plan.chunkCount} chunk(s) (${totalReqs} reqs)`;
    }
  }

  if (!state.scanRunning) {
    updateScanTokenBudget(estPages, mode, maxChunkTokens);
  }
}

let activeScanModalCtrl = null;

function setScanActivityPanelExpanded(expanded) {
  if (!dom.scanActivityPanel || !dom.scanActivityToggleBtn) return;
  dom.scanActivityPanel.classList.toggle('hidden', !expanded);
  dom.scanProgressSplit?.classList.toggle('is-activity-collapsed', !expanded);
  dom.scanActivityToggleBtn.setAttribute('aria-expanded', String(Boolean(expanded)));
}

function isScanBusy() {
  return Boolean(state.scanStarting || state.scanRunning || state.scanSessionActive);
}

function syncScanTriggerUi() {
  const busy = isScanBusy();
  if (dom.runScanRangeBtn) {
    dom.runScanRangeBtn.disabled = busy;
    dom.runScanRangeBtn.textContent = busy ? 'Scanning…' : 'Scan Range';
  }
  if (dom.scanPageBtn) dom.scanPageBtn.disabled = busy;
  if (dom.scanRangeBtn) dom.scanRangeBtn.disabled = busy;
  if (dom.scanStartNowBtn) dom.scanStartNowBtn.disabled = busy;
  dom.sourceList?.querySelectorAll('[data-scan-source]').forEach((btn) => {
    btn.disabled = busy || Boolean(state.scanningSourceId);
  });
}

function setScanRunning(running) {
  state.scanRunning = Boolean(running);
  if (!state.scanRunning && !state.scanSessionActive) {
    if (state.scanningSourceId !== null) {
      state.scanningSourceId = null;
      renderSourceList();
    }
  }
  if (!state.scanRunning) {
    if (dom.scanStopBtn) {
      dom.scanStopBtn.disabled = false;
      if (dom.scanStopBtn.textContent === 'Stopping…') dom.scanStopBtn.textContent = 'Cancel';
    }
    if (dom.scanPillStopBtn) {
      dom.scanPillStopBtn.disabled = false;
      if (dom.scanPillStopBtn.textContent === 'Stopping…') dom.scanPillStopBtn.textContent = 'Cancel';
    }
  }
  syncScanTriggerUi();
}

function minimizeOrCloseScanModal() {
  if (dom.scanProgressModal?.classList.contains('hidden')) return;
  if (activeScanModalCtrl && !activeScanModalCtrl.isFinished) {
    activeScanModalCtrl.minimize();
  } else if (activeScanModalCtrl) {
    activeScanModalCtrl.close();
  } else {
    closeModal('scanProgressModal');
    dom.scanProgressPill?.classList.add('hidden');
  }
}

function openUnifiedScanSetup({
  sourceId = state.activeSourceId,
  pageStart = null,
  pageEnd = null,
  mode = 'fast',
  expandAdvanced = true,
} = {}) {
  const targetSourceId = sourceId || state.activeSourceId;
  const src = state.sources.find((s) => s.id === targetSourceId) || getActiveSource();
  if (!src) {
    toast('Select a source first', 'error');
    return;
  }
  if (state.activeSourceId !== src.id) {
    state.activeSourceId = src.id;
    renderSourceList();
  }

  state.scanAdvOpen = Boolean(expandAdvanced);
  dom.scanAdvancedPanel?.classList.toggle('hidden', !state.scanAdvOpen);
  dom.scanModalShell?.classList.toggle('is-compact', !state.scanAdvOpen);
  dom.toggleScanAdvBtn?.setAttribute('aria-expanded', String(state.scanAdvOpen));
  dom.scanCoveredPopover?.classList.add('hidden');
  dom.scanCoveredToggleBtn?.setAttribute('aria-expanded', 'false');

  const maxP = getScanTotalPages(src);
  const startPage = pageStart != null
    ? Math.max(1, Math.min(maxP, Number(pageStart) || 1))
    : Math.max(1, Math.min(maxP, state.activePageNo || 1));
  const endPage = pageEnd != null
    ? Math.max(startPage, Math.min(maxP, Number(pageEnd) || startPage))
    : Math.min(maxP, startPage + 9);
  const resolvedMode = mode === 'deep' ? 'deep' : 'fast';
  const scopeLabel = (startPage === 1 && endPage === maxP && resolvedMode === 'deep')
    ? 'Whole source'
    : (startPage === endPage ? `Page ${startPage}` : `Pages ${startPage}–${endPage}`);

  state.pendingScanConfig = {
    sourceId: src.id,
    sourceName: src.filename,
    scopeLabel,
    pageStart: startPage,
    pageEnd: endPage,
    mode: resolvedMode,
  };

  if (!state.scanRunning) {
    dom.scanStopBtn?.classList.add('hidden');
    dom.scanRetryBtn?.classList.add('hidden');
    dom.scanContinueBtn?.classList.add('hidden');
    if (dom.scanStartNowBtn) {
      dom.scanStartNowBtn.textContent = '▶ Start Scan';
      dom.scanStartNowBtn.disabled = false;
      dom.scanStartNowBtn.classList.remove('hidden');
    }
    if (dom.scanDoneBtn) {
      dom.scanDoneBtn.textContent = 'Close';
      dom.scanDoneBtn.classList.remove('hidden');
      dom.scanDoneBtn.onclick = () => closeModal('scanProgressModal');
    }
    syncScanAiControls();
    setScanAiLocked(false, 'Unlocked — choose AI before starting');
    bindScanAiSwitchHandlers(
      () => buildEstimatedScanPages(src.id, state.pendingScanConfig?.pageStart || startPage, state.pendingScanConfig?.pageEnd || endPage),
      () => state.pendingScanConfig?.mode || resolvedMode
    );
    if (dom.scanProgressTitle) dom.scanProgressTitle.textContent = `Scan ${src.filename}`;
    if (dom.scanProgressMeta) {
      dom.scanProgressMeta.textContent = `${scopeLabel} · ${resolvedMode === 'fast' ? 'Fast 1-Pass' : 'Deep 3-Pass'}`;
    }
    if (dom.scanProgressModel) dom.scanProgressModel.textContent = getProviderDisplayLabel();
    if (dom.scanLiveStatus) dom.scanLiveStatus.textContent = 'Ready — review settings or click ▶ Start Scan.';
    if (dom.scanProgressBar) dom.scanProgressBar.style.width = '0%';
    if (dom.scanRingCircle) {
      dom.scanRingCircle.classList.remove('is-connecting');
      dom.scanRingCircle.style.strokeDashoffset = String(RING_CIRCUMFERENCE);
    }
    if (dom.scanRingPct) dom.scanRingPct.textContent = '0%';
    if (dom.scanProgressSteps) dom.scanProgressSteps.innerHTML = '';
    if (dom.scanEtaTime) dom.scanEtaTime.textContent = '—';
    if (dom.scanQCount) dom.scanQCount.textContent = '0 Qs';
    updateCoveredPagesUi([]);
    updateScanTokenBudget(buildEstimatedScanPages(src.id, startPage, endPage), resolvedMode);
    if (dom.scanConnectBadge) {
      dom.scanConnectBadge.textContent = 'Idle';
      dom.scanConnectBadge.className = 'scan-connect-badge';
    }
    if (dom.scanConnectDetail) dom.scanConnectDetail.textContent = 'Ready to scan';

    if (dom.scanRangeDepthSelect) {
      dom.scanRangeDepthSelect.value = resolvedMode;
    }
    if (dom.scanStartInput) {
      dom.scanStartInput.max = String(maxP);
      dom.scanStartInput.value = String(startPage);
    }
    if (dom.scanEndInput) {
      dom.scanEndInput.max = String(maxP);
      dom.scanEndInput.value = String(endPage);
    }
    state.scanPreviewPage = startPage;
  }

  dom.scanProgressPill?.classList.add('hidden');
  hideSelectionToolbar();
  openModal('scanProgressModal');

  prefetchSourcePages(src.id).then(() => {
    if (state.scanAdvOpen) refreshScanRangeUi();
    if (!state.scanRunning && state.pendingScanConfig?.sourceId === src.id) {
      updateScanTokenBudget(
        buildEstimatedScanPages(src.id, state.pendingScanConfig.pageStart, state.pendingScanConfig.pageEnd),
        state.pendingScanConfig.mode
      );
    }
  }).catch(() => {});

  refreshScanRangeUi();
  renderScanMiniPreview(src, state.scanPreviewPage, { immediate: true });
}

async function handleWholeSourceScan(sourceId) {
  if (isScanBusy()) {
    toast('A scan is already in progress.', 'info');
    if (activeScanModalCtrl?.isMinimized) dom.scanProgressPill?.classList.remove('hidden');
    return;
  }
  const src = state.sources.find((s) => s.id === sourceId);
  if (!src || state.scanningSourceId) return;
  openUnifiedScanSetup({
    sourceId,
    pageStart: 1,
    pageEnd: Math.max(1, src.page_count || 1),
    mode: 'deep',
    expandAdvanced: false,
  });
}

async function handleScanCurrentPage() {
  if (isScanBusy()) {
    toast('A scan is already in progress.', 'info');
    if (activeScanModalCtrl?.isMinimized) dom.scanProgressPill?.classList.remove('hidden');
    return;
  }
  const src = getActiveSource();
  if (!src) {
    toast('Select a source first', 'error');
    return;
  }
  openUnifiedScanSetup({
    sourceId: src.id,
    pageStart: state.activePageNo,
    pageEnd: state.activePageNo,
    mode: 'fast',
    expandAdvanced: false,
  });
}

async function handleStartPendingScan() {
  if (isScanBusy()) {
    toast('A scan is already in progress.', 'info');
    return;
  }
  const cfg = state.pendingScanConfig;
  const src = (cfg?.sourceId && state.sources.find((s) => s.id === cfg.sourceId)) || getActiveSource();
  if (!src) {
    toast('Select a source first', 'error');
    return;
  }
  const maxP = getScanTotalPages(src);
  const useInputs = state.scanAdvOpen || !cfg;
  const pageStart = Math.max(1, Math.min(maxP, Number(useInputs ? dom.scanStartInput?.value : cfg.pageStart) || 1));
  const pageEnd = Math.max(pageStart, Math.min(maxP, Number(useInputs ? dom.scanEndInput?.value : cfg.pageEnd) || pageStart));
  const mode = (useInputs ? dom.scanRangeDepthSelect?.value : cfg.mode) || 'fast';
  const skipScanned = useInputs && Boolean(dom.scanSkipScannedChk?.checked);
  let pageNumbers = null;
  if (skipScanned) {
    const { effectivePages } = getSelectedWindowPages(src.id, pageStart, pageEnd, true);
    if (!effectivePages.length) {
      toast('All pages in this range were already scanned. Uncheck "Skip already-scanned" to re-scan.', 'info');
      return;
    }
    pageNumbers = effectivePages;
  }
  const scopeLabel = (!useInputs && cfg?.scopeLabel)
    ? cfg.scopeLabel
    : (pageStart === 1 && pageEnd === maxP && mode === 'deep'
      ? 'Whole source'
      : (pageStart === pageEnd ? `Page ${pageStart}` : `Pages ${pageStart}–${pageEnd}`));
  const isWholeSource = pageStart === 1 && pageEnd === maxP && mode === 'deep';

  const savedCfg = state.pendingScanConfig;
  state.pendingScanConfig = null;
  dom.scanStartNowBtn?.classList.add('hidden');

  if (isWholeSource) {
    state.scanningSourceId = src.id;
    renderSourceList();
  }
  try {
    const res = await runScanWithProgress({
      sourceId: src.id,
      sourceName: src.filename,
      scopeLabel,
      pageStart,
      pageEnd,
      pageNumbers,
      mode,
    });
    if (res?.cancelledPreStart) {
      state.pendingScanConfig = savedCfg;
      dom.scanStartNowBtn?.classList.remove('hidden');
      return;
    }
    if (isWholeSource && res?.savedCount > 0) {
      logFeatureEvent('aqg_whole_source', state.quiz.subject_id, { quiz_id: state.quizId, source_id: src.id });
    }
  } finally {
    if (isWholeSource) {
      state.scanningSourceId = null;
      renderSourceList();
    }
  }
}

async function handleRunScanRange(e) {
  e?.preventDefault?.();
  if (isScanBusy()) {
    toast('A scan is already in progress.', 'info');
    return;
  }
  const src = getActiveSource();
  if (!src) {
    toast('Select a source first', 'error');
    return;
  }
  const pageStart = Number(dom.scanStartInput?.value) || 1;
  const pageEnd = Number(dom.scanEndInput?.value) || 1;
  const mode = dom.scanRangeDepthSelect?.value || 'fast';
  const skipScanned = Boolean(dom.scanSkipScannedChk?.checked);
  const { effectivePages } = getSelectedWindowPages(src.id, pageStart, pageEnd, skipScanned);
  if (!effectivePages.length) {
    toast('All pages in this range were already scanned. Uncheck "Skip already-scanned" to re-scan.', 'info');
    return;
  }
  const maxChunkTokens = state.chunkTokens || getConfiguredChunkTokens() || DEFAULT_CHUNK_TOKENS;
  const scopeLabel = pageStart === pageEnd ? `Page ${pageStart}` : `Pages ${pageStart}–${pageEnd}`;

  await runScanWithProgress({
    sourceId: src.id,
    sourceName: src.filename,
    scopeLabel,
    pageStart,
    pageEnd,
    pageNumbers: effectivePages,
    maxChunkTokens,
    mode,
  });
}

async function runAiAssist(q) {
  if (isScanBusy()) {
    toast('Finish or stop the active scan before running another AI action.', 'info');
    return;
  }
  if (state.aiActionBusy) return;
  state.aiActionBusy = true;
  const btn = document.getElementById('edAiAssistBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Rewriting…';
  }
  try {
    const decision = await guardGpuVramBeforeLoad({
      targetProvider: getActiveProvider(),
      targetModel: getActiveModel(),
      targetLabel: getProviderDisplayLabel(),
    });
    if (decision === 'cancel') return;
    const nextStem = await rewriteQuestionStem(q);
    if (nextStem) {
      q.defaultVariant.question_text = nextStem;
      renderActiveEditor();
      await saveActiveQuestion(q);
      toast('Rewrote question stem', 'success');
    }
  } catch (err) {
    toast(err.message || 'AI Rewrite failed', 'error');
  } finally {
    state.aiActionBusy = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = '✦ Rewrite Stem';
    }
  }
}

async function runRegenerateChoices(q) {
  if (isScanBusy()) {
    toast('Finish or stop the active scan before running another AI action.', 'info');
    return;
  }
  if (state.aiActionBusy) return;
  state.aiActionBusy = true;
  const btn = document.getElementById('edRegenChoicesBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Generating…';
  }
  try {
    const decision = await guardGpuVramBeforeLoad({
      targetProvider: getActiveProvider(),
      targetModel: getActiveModel(),
      targetLabel: getProviderDisplayLabel(),
    });
    if (decision === 'cancel') return;
    const res = await regenerateChoicesForQuestion(q);
    q.defaultVariant.choices = res.choices;
    if (res.correct_answer_indices !== undefined) {
      q.answerKey.correct_answer_indices = res.correct_answer_indices;
      q.answerKey.correct_answer_index = null;
    } else {
      q.answerKey.correct_answer_index = res.correct_answer_index;
      q.answerKey.correct_answer_indices = null;
    }
    renderActiveEditor();
    await saveActiveQuestion(q);
    toast('Updated choices', 'success');
  } catch (err) {
    toast(err.message || 'Regenerate choices failed', 'error');
  } finally {
    state.aiActionBusy = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = '↻ Regen Choices';
    }
  }
}

/* -------------------- Floating Selection Toolbar (Unified Source Viewer) -------------------- */

function syncSelectionManualTrayUi() {
  if (dom.selManualTray) {
    dom.selManualTray.classList.toggle('hidden', !state.selManualTrayOpen);
  }
  if (dom.selManualToggleBtn) {
    dom.selManualToggleBtn.setAttribute('aria-expanded', String(state.selManualTrayOpen));
  }
  const vType = getActiveQuestion()?.defaultVariant?.variant_type || dom.selTypeSelect?.value || 'mcq';
  const req = getRequiredSnippetsForType(vType);
  dom.selSetSourceBtn?.classList.toggle('hidden', !req.source);
  dom.selSetQuestionBtn?.classList.toggle('hidden', !req.question);
  dom.selSetAnswerBtn?.classList.toggle('hidden', !req.answer);
  dom.selSetAnswerOutsideBtn?.classList.toggle('hidden', !req.answer);
}

function handleSelectionCheck() {
  const modalOpen = !dom.qwenModal?.classList.contains('hidden') || !dom.scanProgressModal?.classList.contains('hidden');
  if (modalOpen) {
    hideSelectionToolbar(false);
    return;
  }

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
  const inViewer = dom.pdfTextLayer.contains(anchor)
    || dom.pptxStage.contains(anchor)
    || dom.docPaperPreview.contains(anchor)
    || dom.imageTextLayer?.contains(anchor);
  if (!inViewer) {
    dom.selectionToolbar.classList.add('hidden');
    return;
  }

  state.pendingSelectionText = text;
  state.lastSelectionText = text;
  const range = sel.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  const tb = dom.selectionToolbar;
  syncSelectionManualTrayUi();
  tb.classList.remove('hidden');

  const coarse = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
  const top = coarse
    ? Math.min(window.innerHeight - tb.offsetHeight - 8, rect.bottom + 24)
    : Math.max(64, rect.top - tb.offsetHeight - 8);
  const left = Math.max(12, Math.min(window.innerWidth - tb.offsetWidth - 12, rect.left));
  tb.style.top = `${top}px`;
  tb.style.left = `${left}px`;
}

function hideSelectionToolbar(clearRange = true) {
  dom.selectionToolbar.classList.add('hidden');
  if (clearRange) window.getSelection()?.removeAllRanges();
}

async function handleSelectionHighlight() {
  const snippet = state.pendingSelectionText;
  const targetSourceId = state.activeSourceId;
  const targetPageNo = state.activePageNo;
  if (!snippet || !targetSourceId) return;
  const { data, error } = await state.supabase
    .from('standalone_highlights')
    .insert({
      source_id: targetSourceId,
      user_id: state.user.id,
      page_no: targetPageNo,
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
  const cacheKey = `${targetSourceId}:${targetPageNo}`;
  const cachedList = state.highlightsCache.get(cacheKey) || (targetSourceId === state.activeSourceId && targetPageNo === state.activePageNo ? state.standaloneHighlights : []);
  cachedList.push(data);
  state.highlightsCache.set(cacheKey, cachedList);
  if (targetSourceId === state.activeSourceId && targetPageNo === state.activePageNo) {
    state.standaloneHighlights = cachedList;
    await renderSourceHighlights();
  }
  toast('Saved standalone highlight', 'success');
}

async function handleSelectionAiGenerate() {
  if (isScanBusy()) {
    toast('Finish or stop the active scan before generating from selection.', 'info');
    return;
  }
  if (state.aiActionBusy) return;
  const snippet = state.pendingSelectionText;
  const variantType = dom.selTypeSelect?.value || 'mcq';
  const targetSourceId = state.activeSourceId;
  const targetPageNo = state.activePageNo;
  if (!snippet) return;

  state.aiActionBusy = true;
  dom.selAiGenBtn.disabled = true;
  dom.selAiGenBtn.textContent = 'Generating…';
  try {
    const decision = await guardGpuVramBeforeLoad({
      targetProvider: getActiveProvider(),
      targetModel: getActiveModel(),
      targetLabel: getProviderDisplayLabel(),
    });
    if (decision === 'cancel') return;
    const r = await generateQuestionFromSnippet(snippet, variantType, { pageNo: targetPageNo });
    hideSelectionToolbar();

    await createQuestionWithFields({
      source_id: targetSourceId,
      source_page: targetPageNo,
      target_term: r.target_term || '',
      source_snippet: r.source_snippet || snippet,
      question_snippet: r.question_snippet || snippet,
      answer_snippet: r.answer_snippet || '',
      answer_scope: r.answer_scope || 'inside',
      answer_page: r.answer_page ?? null,
      tier: [1, 2, 3].includes(Number(r.tier)) ? Number(r.tier) : 1,
      variant_type: r.variant_type || variantType,
      stem_style: r.stem_style || 'blank',
      question_text: r.question_text || snippet,
      choices: Array.isArray(r.choices) ? r.choices : undefined,
      correct_answer_index: typeof r.correct_answer_index === 'number' ? r.correct_answer_index : 0,
      correct_answer_indices: Array.isArray(r.correct_answer_indices) ? r.correct_answer_indices : null,
      expected_text_answers: Array.isArray(r.expected_text_answers) ? r.expected_text_answers : null,
    }, { autoSave: true });
    toast('AI generated question from highlight', 'success');
  } catch (err) {
    toast(err.message || 'AI generate failed', 'error');
  } finally {
    state.aiActionBusy = false;
    dom.selAiGenBtn.disabled = false;
    dom.selAiGenBtn.textContent = '✨ AI Generate';
  }
}

async function handleSelectionCreateQuestion() {
  const snippet = state.pendingSelectionText;
  const variantType = dom.selTypeSelect?.value || 'mcq';
  const targetSourceId = state.activeSourceId;
  const targetPageNo = state.activePageNo;
  hideSelectionToolbar();
  if (!snippet) return;
  const q = await createQuestionWithFields({
    source_id: targetSourceId,
    source_page: targetPageNo,
    variant_type: variantType,
    source_snippet: snippet,
    question_snippet: snippet,
    question_text: snippet,
  });
  if (q) {
    inferManualQuestionFields(q);
    renderActiveEditor();
    renderQuestionNav();
    scheduleSave(q);
  }
  toast('Created manual question from selection', 'success');
}

async function assignSlotWithValidation(q, slotField, snippet) {
  if (!q || !snippet) {
    toast('Select or create a question first', 'error');
    return;
  }

  if (slotField === 'source_snippet') {
    const sourceChanged = state.activeSourceId && q.source_id !== state.activeSourceId;
    q.source_snippet = snippet;
    if (state.activeSourceId) q.source_id = state.activeSourceId;
    q.source_page = state.activePageNo;
    const cleared = [];
    if (q.question_snippet && !fuzzyIncludes(snippet, q.question_snippet)) {
      q.question_snippet = '';
      cleared.push('question snippet');
    }
    if (q.answer_snippet) {
      if (q.answer_scope === 'outside') {
        if (sourceChanged) {
          q.answer_snippet = '';
          q.answer_scope = 'inside';
          q.answer_page = null;
          cleared.push('answer snippet');
        }
      } else if (!fuzzyIncludes(snippet, q.answer_snippet)) {
        q.answer_snippet = '';
        cleared.push('answer snippet');
      }
    }
    inferManualQuestionFields(q);
    reconcileFieldSync(q);
    renderActiveEditor();
    await saveActiveQuestion(q);
    toast(cleared.length ? `Source replaced — cleared invalid ${cleared.join(' and ')}` : 'Updated source snippet', cleared.length ? 'info' : 'success');
    return;
  }

  if (slotField === 'answer_outside') {
    if (q.source_id && state.activeSourceId && q.source_id !== state.activeSourceId) {
      toast('An answer outside the source must come from the same document.', 'error');
      return;
    }
    q.answer_snippet = snippet;
    q.answer_scope = 'outside';
    q.answer_page = state.activePageNo;
    inferManualQuestionFields(q);
    reconcileFieldSync(q);
    renderActiveEditor();
    await saveActiveQuestion(q);
    toast(`Set outside answer (p.${state.activePageNo})`, 'success');
    return;
  }

  if (!q.source_snippet) {
    toast('Scan a source snippet first.', 'error');
    return;
  }
  if (!fuzzyIncludes(q.source_snippet, snippet)) {
    toast(
      slotField === 'answer_snippet'
        ? 'Selection is outside the source snippet. Use "Answer Outside" if it lives elsewhere in this document.'
        : 'Selection is outside the source snippet.',
      'error',
    );
    return;
  }

  q[slotField] = snippet;
  if (slotField === 'answer_snippet') {
    q.answer_scope = 'inside';
    q.answer_page = null;
  }
  inferManualQuestionFields(q);
  reconcileFieldSync(q);
  renderActiveEditor();
  await saveActiveQuestion(q);
  toast(`Updated ${slotField.replace('_', ' ')}`, 'success');
}

async function handleSelectionAssignSlot(slotField) {
  const snippet = state.pendingSelectionText;
  hideSelectionToolbar();
  const q = getActiveQuestion();
  await assignSlotWithValidation(q, slotField, snippet);
}

/* -------------------- Resizable Splitters & Global Events -------------------- */

function initResizers() {
  const bindDivider = (divider, cssVar, getBounds) => {
    if (!divider) return;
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
    min: 320,
    max: 720,
    compute: (e) => e.clientX - document.getElementById('pane1').getBoundingClientRect().left,
  }));
}

function updatePane1PillLabel() {
  if (!dom.pane1PillLabel) return;
  const total = state.questions.length;
  if (!total) {
    dom.pane1PillLabel.textContent = 'Questions · 0 / 0';
    return;
  }
  const idx = state.questions.findIndex((q) => q.id === state.activeQuestionId);
  const qNum = idx >= 0 ? String(idx + 1).padStart(2, '0') : '--';
  dom.pane1PillLabel.textContent = `Questions · Q${qNum} / ${total}`;
}

function initPane1Float() {
  const RECT_KEY = 'quiver.pane1FloatRect';
  const MIN_W = 320;
  const MIN_H = 280;
  const getBounds = () => ({
    minW: MIN_W,
    minH: MIN_H,
    maxW: Math.max(MIN_W, Math.min(780, window.innerWidth - 32)),
    maxH: Math.max(MIN_H, Math.min(Math.round(window.innerHeight * 0.88), window.innerHeight - 84)),
  });

  const saveFloatRect = () => {
    if (!dom.pane1FloatShell || dom.pane1FloatShell.classList.contains('hidden')) return;
    try {
      const rect = dom.pane1FloatShell.getBoundingClientRect();
      localStorage.setItem(RECT_KEY, JSON.stringify({
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        left: Math.round(rect.left),
        top: Math.round(rect.top),
      }));
    } catch {
      // Ignore storage quota errors
    }
  };

  const restoreFloatRect = () => {
    if (!dom.pane1FloatShell) return;
    const { minW, minH, maxW, maxH } = getBounds();
    let saved = null;
    try {
      const raw = localStorage.getItem(RECT_KEY);
      saved = raw ? JSON.parse(raw) : null;
    } catch {
      saved = null;
    }
    if (!saved || typeof saved !== 'object') {
      const rect = dom.pane1FloatShell.getBoundingClientRect();
      const w = Math.max(minW, Math.min(maxW, rect.width || 440));
      const h = Math.max(minH, Math.min(maxH, rect.height || 520));
      dom.pane1FloatShell.style.width = `${Math.round(w)}px`;
      dom.pane1FloatShell.style.height = `${Math.round(h)}px`;
      return;
    }
    const w = Math.max(minW, Math.min(maxW, Number(saved.width) || 440));
    const h = Math.max(minH, Math.min(maxH, Number(saved.height) || 520));
    const maxLeft = Math.max(8, window.innerWidth - w - 8);
    const maxTop = Math.max(8, window.innerHeight - h - 8);
    const left = Math.max(8, Math.min(maxLeft, Number(saved.left) || 24));
    const top = Math.max(8, Math.min(maxTop, Number(saved.top) || 64));
    dom.pane1FloatShell.style.width = `${Math.round(w)}px`;
    dom.pane1FloatShell.style.height = `${Math.round(h)}px`;
    dom.pane1FloatShell.style.left = `${Math.round(left)}px`;
    dom.pane1FloatShell.style.top = `${Math.round(top)}px`;
  };

  const setPane1Floating = (floating) => {
    if (!dom.pane1 || !dom.pane1FloatShell || !dom.pane1FloatBody || !dom.layoutRoot) return;
    state.pane1Floating = floating;
    state.pane1Collapsed = false;
    dom.layoutRoot.classList.toggle('pane1-floating', floating);
    dom.pane1FloatShell.classList.toggle('hidden', !floating);
    dom.pane1FloatPill?.classList.add('hidden');
    dom.pane1FloatToggleBtn?.setAttribute('aria-pressed', String(floating));

    if (floating) {
      dom.pane1FloatBody.appendChild(dom.pane1);
      restoreFloatRect();
      updatePane1PillLabel();
    } else if (dom.pane1Divider && dom.pane1Divider.parentNode === dom.layoutRoot) {
      dom.layoutRoot.insertBefore(dom.pane1, dom.pane1Divider);
    } else {
      dom.layoutRoot.appendChild(dom.pane1);
    }
  };

  dom.pane1FloatToggleBtn?.addEventListener('click', () => {
    setPane1Floating(!state.pane1Floating);
  });
  dom.pane1DockBtn?.addEventListener('click', () => {
    setPane1Floating(false);
  });
  dom.pane1CollapseBtn?.addEventListener('click', () => {
    if (!state.pane1Floating) return;
    saveFloatRect();
    state.pane1Collapsed = true;
    dom.pane1FloatShell?.classList.add('hidden');
    dom.pane1FloatPill?.classList.remove('hidden');
    updatePane1PillLabel();
  });
  dom.pane1PillExpandBtn?.addEventListener('click', () => {
    if (!state.pane1Floating) return;
    state.pane1Collapsed = false;
    dom.pane1FloatPill?.classList.add('hidden');
    dom.pane1FloatShell?.classList.remove('hidden');
    restoreFloatRect();
  });
  dom.pane1PillDockBtn?.addEventListener('click', () => {
    setPane1Floating(false);
  });

  if (dom.pane1FloatDragHandle && dom.pane1FloatShell) {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    dom.pane1FloatDragHandle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      dragging = true;
      const rect = dom.pane1FloatShell.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      dom.pane1FloatDragHandle.setPointerCapture(e.pointerId);
    });

    dom.pane1FloatDragHandle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const rect = dom.pane1FloatShell.getBoundingClientRect();
      const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
      const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
      const nextLeft = Math.max(8, Math.min(maxLeft, origLeft + (e.clientX - startX)));
      const nextTop = Math.max(8, Math.min(maxTop, origTop + (e.clientY - startY)));
      dom.pane1FloatShell.style.left = `${Math.round(nextLeft)}px`;
      dom.pane1FloatShell.style.top = `${Math.round(nextTop)}px`;
    });

    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      saveFloatRect();
    };
    dom.pane1FloatDragHandle.addEventListener('pointerup', stopDrag);
    dom.pane1FloatDragHandle.addEventListener('pointercancel', stopDrag);
  }

  const bindEdgeResize = (handle, { resizeW = false, resizeH = false } = {}) => {
    if (!handle || !dom.pane1FloatShell) return;
    let resizing = false;
    let startX = 0;
    let startY = 0;
    let origW = 0;
    let origH = 0;

    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      resizing = true;
      const rect = dom.pane1FloatShell.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origW = rect.width;
      origH = rect.height;
      handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener('pointermove', (e) => {
      if (!resizing) return;
      const rect = dom.pane1FloatShell.getBoundingClientRect();
      const { minW, minH, maxW, maxH } = getBounds();
      if (resizeW) {
        const capW = Math.min(maxW, Math.max(minW, window.innerWidth - rect.left - 8));
        const nextW = Math.max(minW, Math.min(capW, origW + (e.clientX - startX)));
        dom.pane1FloatShell.style.width = `${Math.round(nextW)}px`;
      }
      if (resizeH) {
        const capH = Math.min(maxH, Math.max(minH, window.innerHeight - rect.top - 8));
        const nextH = Math.max(minH, Math.min(capH, origH + (e.clientY - startY)));
        dom.pane1FloatShell.style.height = `${Math.round(nextH)}px`;
      }
    });

    const stopResize = () => {
      if (!resizing) return;
      resizing = false;
      saveFloatRect();
    };
    handle.addEventListener('pointerup', stopResize);
    handle.addEventListener('pointercancel', stopResize);
  };

  bindEdgeResize(dom.pane1FloatResizeHandle, { resizeW: true, resizeH: true });
  bindEdgeResize(dom.pane1ResizeRight, { resizeW: true });
  bindEdgeResize(dom.pane1ResizeBottom, { resizeH: true });
}

function wireModalDismiss(modalId, onOpen) {
  const backdrop = document.getElementById(modalId);
  if (!backdrop) return;
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal(modalId);
  });
  return () => {
    hideSelectionToolbar();
    if (onOpen) onOpen();
    openModal(modalId);
  };
}

function bindGlobalEvents() {
  dom.sourcePanelToggleBtn.addEventListener('click', () => {
    const collapsed = dom.layoutRoot.classList.toggle('source-collapsed');
    dom.sourcePanelToggleBtn.setAttribute('aria-expanded', String(!collapsed));
  });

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
  dom.removeDupesBtn?.addEventListener('click', handleRemoveDuplicates);

  // Terms popup
  dom.termPanelToggleBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const hidden = dom.termPanelPopup.classList.toggle('hidden');
    dom.termPanelToggleBtn.setAttribute('aria-expanded', String(!hidden));
    if (!hidden) renderTermBar();
  });
  dom.closeTermPanelBtn?.addEventListener('click', () => {
    dom.termPanelPopup.classList.add('hidden');
    dom.termPanelToggleBtn?.setAttribute('aria-expanded', 'false');
  });
  dom.termScopeToggle?.querySelectorAll('[data-term-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.termScope = btn.dataset.termScope;
      dom.termScopeToggle.querySelectorAll('.term-scope-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderTermBar();
    });
  });
  dom.termSearchInput?.addEventListener('input', renderTermBar);

  // Question Filter Bar & Drawer
  dom.qFilterSearch?.addEventListener('input', () => {
    state.qSearch = dom.qFilterSearch.value;
    state.navPage = 0;
    renderQuestionNav();
  });
  dom.qScopeToggle?.querySelectorAll('[data-q-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.qScope = btn.dataset.qScope;
      dom.qScopeToggle.querySelectorAll('[data-q-scope]').forEach((b) => b.classList.toggle('active', b === btn));
      state.navPage = 0;
      renderQuestionNav();
    });
  });
  dom.qFiltersToggleBtn?.addEventListener('click', () => {
    const hidden = dom.qFiltersDrawer?.classList.toggle('hidden');
    dom.qFiltersToggleBtn.setAttribute('aria-expanded', String(!hidden));
  });
  dom.qFilterTier?.addEventListener('change', () => {
    state.qTierFilter = dom.qFilterTier.value;
    state.navPage = 0;
    renderQuestionNav();
  });
  dom.qFilterVerify?.addEventListener('change', () => {
    state.qVerifyFilter = dom.qFilterVerify.value;
    state.navPage = 0;
    renderQuestionNav();
  });
  dom.qFilterType?.addEventListener('change', () => {
    state.qTypeFilter = dom.qFilterType.value;
    state.navPage = 0;
    renderQuestionNav();
  });
  dom.qFilterUncheckedBtn?.addEventListener('click', () => {
    state.qUncheckedOnly = !state.qUncheckedOnly;
    state.navPage = 0;
    renderQuestionNav();
  });
  dom.qFilterDupesBtn?.addEventListener('click', () => {
    state.qDupesOnly = !state.qDupesOnly;
    state.navPage = 0;
    renderQuestionNav();
  });
  dom.qFilterResetBtn?.addEventListener('click', () => {
    state.qScope = 'all';
    state.qSearch = '';
    state.qTierFilter = 'all';
    state.qVerifyFilter = 'all';
    state.qTypeFilter = 'all';
    state.qUncheckedOnly = false;
    state.qDupesOnly = false;
    state.activeSectionFilter = 'all';
    state.activeTermFilter = null;
    state.activeTermLabel = null;
    state.navPage = 0;
    if (dom.qFilterSearch) dom.qFilterSearch.value = '';
    if (dom.qFilterTier) dom.qFilterTier.value = 'all';
    if (dom.qFilterVerify) dom.qFilterVerify.value = 'all';
    if (dom.qFilterType) dom.qFilterType.value = 'all';
    dom.qScopeToggle?.querySelectorAll('[data-q-scope]').forEach((b) => {
      b.classList.toggle('active', b.dataset.qScope === 'all');
    });
    renderSectionsBar();
    renderQuestionNav();
    renderTermBar();
  });

  // Duplicate Compare Modal
  dom.closeDupeCompareBtn?.addEventListener('click', () => closeModal('dupeCompareModal'));
  dom.dupeCompareModal?.addEventListener('click', (e) => {
    if (e.target === dom.dupeCompareModal) closeModal('dupeCompareModal');
  });
  dom.dupePrevBtn?.addEventListener('click', () => {
    const len = state.dupeCluster.dupeIds.length;
    if (len <= 1) return;
    state.dupeCluster.index = (state.dupeCluster.index - 1 + len) % len;
    renderDupeCompareModal();
  });
  dom.dupeNextBtn?.addEventListener('click', () => {
    const len = state.dupeCluster.dupeIds.length;
    if (len <= 1) return;
    state.dupeCluster.index = (state.dupeCluster.index + 1) % len;
    renderDupeCompareModal();
  });
  dom.dupeClusterPills?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cluster-idx]');
    if (!btn) return;
    state.dupeCluster.index = Number(btn.dataset.clusterIdx) || 0;
    renderDupeCompareModal();
  });
  dom.dupeCompareKeepBtn?.addEventListener('click', () => {
    const activeDupeId = state.dupeCluster.dupeIds[state.dupeCluster.index];
    if (!activeDupeId) return closeModal('dupeCompareModal');
    dismissDuplicate(activeDupeId);
    state.dupeCluster.dupeIds = state.dupeCluster.dupeIds.filter((id) => id !== activeDupeId);
    renderDupeCompareModal();
  });
  dom.dupeCompareDeleteBtn?.addEventListener('click', async () => {
    const activeDupeId = state.dupeCluster.dupeIds[state.dupeCluster.index];
    if (!activeDupeId) return;
    const deleted = await deleteQuestionById(activeDupeId, { skipConfirm: true });
    if (deleted) {
      state.dupeCluster.dupeIds = state.dupeCluster.dupeIds.filter((id) => id !== activeDupeId);
      renderDupeCompareModal();
    }
  });
  dom.dupeDeleteOriginalBtn?.addEventListener('click', async () => {
    const primaryId = state.dupeCluster.primaryId;
    if (!primaryId) return;
    const deleted = await deleteQuestionById(primaryId);
    if (deleted) {
      state.dupeCluster = { primaryId: null, dupeIds: [], index: 0 };
      closeModal('dupeCompareModal');
    }
  });
  dom.dupeDeleteAllBtn?.addEventListener('click', async () => {
    const dupeIds = state.dupeCluster.dupeIds.filter((id) => state.questions.some((q) => q.id === id));
    if (!dupeIds.length) return closeModal('dupeCompareModal');
    if (!window.confirm(`Delete all ${dupeIds.length} duplicate question(s) in this cluster? This cannot be undone.`)) return;

    const { error } = await state.supabase.from('questions').delete().in('id', dupeIds);
    if (error) {
      toast(error.message, 'error');
      return;
    }
    const delSet = new Set(dupeIds);
    state.questions = state.questions.filter((q) => !delSet.has(q.id));
    dupeIds.forEach((id) => {
      state.dirtyQuestionIds.delete(id);
      state.uncheckedIds.delete(id);
      state.extensionIds.delete(id);
      state.dismissedDupeIds.delete(id);
    });
    removeLocalDrafts(dupeIds);
    saveIdSetToStorage('unchecked', state.uncheckedIds);
    saveIdSetToStorage('extensions', state.extensionIds);
    saveIdSetToStorage('dupeDismissed', state.dismissedDupeIds);
    if (!state.questions.some((q) => q.id === state.activeQuestionId)) {
      state.activeQuestionId = state.questions[0]?.id || null;
    }
    renderAll();
    await renderSourceHighlights();
    toast(`Deleted ${dupeIds.length} duplicate(s)`, 'success');
    state.dupeCluster = { primaryId: null, dupeIds: [], index: 0 };
    closeModal('dupeCompareModal');
  });

  // Source Viewer actions
  dom.syncHighlightsBtn.addEventListener('click', async () => {
    await renderSourceHighlights();
    toast('Highlights synced', 'info');
  });
  dom.fixTextBtn?.addEventListener('click', async () => {
    const src = getActiveSource();
    if (!src) return toast('Select a source first', 'error');
    const cacheKey = `${src.id}:${state.activePageNo}`;
    const pageData = await loadPageTextAndHighlights(src.id, state.activePageNo);
    const fixed = fixExtractedText(pageData.extracted_text || '');
    if (!fixed) return toast('No text on this page to fix', 'info');
    const { error } = await state.supabase
      .from('source_pages')
      .update({ extracted_text: fixed, formatted_html: null })
      .eq('source_id', src.id)
      .eq('page_no', state.activePageNo);
    if (error) return toast(error.message || 'Failed to save fixed text', 'error');
    state.pageCache.set(cacheKey, { extracted_text: fixed, formatted_html: null });
    await loadSourceView();
    toast(`Fixed formatting on p.${state.activePageNo}`, 'success');
  });
  dom.ocrPageBtn?.addEventListener('click', async () => {
    const src = getActiveSource();
    if (!src) return toast('Select a source first', 'error');
    const ext = getSourceExt(src);
    if (ext !== 'pdf' && ext !== 'pptx' && ext !== 'image') {
      return toast('OCR is supported for PDF, PPTX, and image sources', 'info');
    }
    const pageNo = state.activePageNo;
    const origText = dom.ocrPageBtn.textContent;
    dom.ocrPageBtn.disabled = true;
    dom.ocrPageBtn.textContent = 'OCR…';
    try {
      const merged = await runOcrOnSourcePage(src, pageNo);
      await loadSourceView();
      if (merged && merged.trim().length > 0) {
        toast(`OCR extracted ${merged.length} chars on p.${pageNo}`, 'success');
      } else {
        toast(`No text detected by OCR on p.${pageNo}`, 'info');
      }
    } catch (err) {
      toast(err?.message || `OCR failed on p.${pageNo}`, 'error');
    } finally {
      dom.ocrPageBtn.disabled = false;
      dom.ocrPageBtn.textContent = origText;
    }
  });
  dom.scanPageBtn?.addEventListener('click', handleScanCurrentPage);

  const goToPage = async (p) => {
    const src = getActiveSource();
    if (!src) return;
    const total = Math.max(1, Number(dom.totalPages.textContent) || src.page_count || 1);
    state.activePageNo = Math.max(1, Math.min(total, p));
    updateSyncBeacon();
    if (state.qScope !== 'all') {
      state.navPage = 0;
      renderQuestionNav();
    }
    renderTermBar();
    await loadSourceView();
  };
  dom.prevPageBtn.addEventListener('click', () => goToPage(state.activePageNo - 1));
  dom.nextPageBtn.addEventListener('click', () => goToPage(state.activePageNo + 1));
  dom.pageInput.addEventListener('change', () => goToPage(Number(dom.pageInput.value) || 1));

  dom.zoomOutBtn.addEventListener('click', async () => {
    state.zoom = Math.max(0.6, +(state.zoom - 0.15).toFixed(2));
    dom.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
    const source = getActiveSource();
    if (!source) return;
    const pageData = state.pageCache.get(`${source.id}:${state.activePageNo}`) || { extracted_text: '', formatted_html: null };
    await renderPane3Visual(source, pageData);
  });
  dom.zoomInBtn.addEventListener('click', async () => {
    state.zoom = Math.min(2.2, +(state.zoom + 0.15).toFixed(2));
    dom.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
    const source = getActiveSource();
    if (!source) return;
    const pageData = state.pageCache.get(`${source.id}:${state.activePageNo}`) || { extracted_text: '', formatted_html: null };
    await renderPane3Visual(source, pageData);
  });

  dom.viewModeToggle.addEventListener('click', async () => {
    state.viewMode = state.viewMode === 'visual' ? 'text' : 'visual';
    dom.viewModeToggle.textContent = state.viewMode === 'visual' ? 'Visual' : 'Text';
    const source = getActiveSource();
    if (!source) return;
    const pageData = state.pageCache.get(`${source.id}:${state.activePageNo}`) || { extracted_text: '', formatted_html: null };
    await renderPane3Visual(source, pageData);
  });

  // Selection toolbar events
  document.addEventListener('mouseup', () => setTimeout(handleSelectionCheck, 20));
  document.addEventListener('touchend', () => setTimeout(handleSelectionCheck, 80), { passive: true });
  document.addEventListener('keyup', (e) => {
    if (e.shiftKey) setTimeout(handleSelectionCheck, 20);
  });
  dom.selHighlightBtn.addEventListener('click', handleSelectionHighlight);
  dom.selAiGenBtn?.addEventListener('click', handleSelectionAiGenerate);
  dom.selTypeSelect?.addEventListener('change', syncSelectionManualTrayUi);
  dom.selManualToggleBtn?.addEventListener('click', () => {
    state.selManualTrayOpen = !state.selManualTrayOpen;
    localStorage.setItem('quiver.selToolbarManualOpen', state.selManualTrayOpen ? '1' : '0');
    syncSelectionManualTrayUi();
  });
  dom.selCreateQBtn.addEventListener('click', handleSelectionCreateQuestion);
  dom.selSetSourceBtn.addEventListener('click', () => handleSelectionAssignSlot('source_snippet'));
  dom.selSetQuestionBtn.addEventListener('click', () => handleSelectionAssignSlot('question_snippet'));
  dom.selSetAnswerBtn.addEventListener('click', () => handleSelectionAssignSlot('answer_snippet'));
  dom.selSetAnswerOutsideBtn?.addEventListener('click', () => handleSelectionAssignSlot('answer_outside'));

  // Unified Scan Window (Setup + Live Progress)
  setModalDismissHandler('scanProgressModal', minimizeOrCloseScanModal);
  dom.scanRangeBtn?.addEventListener('click', () => {
    if (isScanBusy()) {
      toast('A scan is already in progress.', 'info');
      if (activeScanModalCtrl?.isMinimized) dom.scanProgressPill?.classList.remove('hidden');
      return;
    }
    openUnifiedScanSetup({ expandAdvanced: true });
  });
  dom.scanStartNowBtn?.addEventListener('click', handleStartPendingScan);
  dom.scanCoveredToggleBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!dom.scanCoveredPopover) return;
    const willOpen = dom.scanCoveredPopover.classList.contains('hidden');
    dom.scanCoveredPopover.classList.toggle('hidden', !willOpen);
    dom.scanCoveredToggleBtn.setAttribute('aria-expanded', String(willOpen));
  });
  dom.closeScanModalBtn?.addEventListener('click', minimizeOrCloseScanModal);
  dom.scanActivityToggleBtn?.addEventListener('click', () => {
    if (!dom.scanActivityPanel) return;
    const currentlyExpanded = !dom.scanActivityPanel.classList.contains('hidden');
    setScanActivityPanelExpanded(!currentlyExpanded);
  });
  dom.runScanRangeBtn?.addEventListener('click', handleRunScanRange);

  dom.toggleScanAdvBtn?.addEventListener('click', () => {
    state.scanAdvOpen = !state.scanAdvOpen;
    dom.scanAdvancedPanel?.classList.toggle('hidden', !state.scanAdvOpen);
    dom.scanModalShell?.classList.toggle('is-compact', !state.scanAdvOpen);
    dom.toggleScanAdvBtn?.setAttribute('aria-expanded', String(state.scanAdvOpen));
    refreshScanRangeUi();
    if (state.scanAdvOpen) {
      const src = getActiveSource();
      if (src) {
        prefetchSourcePages(src.id).then(() => {
          if (state.scanAdvOpen) refreshScanRangeUi();
        }).catch(() => {});
      }
      renderScanMiniPreview(src, state.scanPreviewPage, { immediate: true });
    }
  });

  dom.scanWinStartRange?.addEventListener('input', () => {
    const startVal = Number(dom.scanWinStartRange.value) || 1;
    const endVal = Number(dom.scanEndInput?.value) || startVal;
    const clampedStart = Math.min(startVal, endVal);
    dom.scanStartInput.value = String(clampedStart);
    state.scanPreviewPage = clampedStart;
    refreshScanRangeUi();
  });

  dom.scanWinEndRange?.addEventListener('input', () => {
    const endVal = Number(dom.scanWinEndRange.value) || 1;
    const startVal = Number(dom.scanStartInput?.value) || 1;
    const clampedEnd = Math.max(startVal, endVal);
    dom.scanEndInput.value = String(clampedEnd);
    state.scanPreviewPage = clampedEnd;
    refreshScanRangeUi();
  });

  dom.scanStartInput?.addEventListener('input', () => {
    const total = getScanTotalPages(getActiveSource());
    const startVal = Math.max(1, Math.min(total, Number(dom.scanStartInput.value) || 1));
    const endVal = Math.max(startVal, Number(dom.scanEndInput?.value) || startVal);
    dom.scanStartInput.value = String(startVal);
    dom.scanEndInput.value = String(Math.min(total, endVal));
    state.scanPreviewPage = startVal;
    refreshScanRangeUi();
  });

  dom.scanEndInput?.addEventListener('input', () => {
    const total = getScanTotalPages(getActiveSource());
    const startVal = Number(dom.scanStartInput?.value) || 1;
    const endVal = Math.max(startVal, Math.min(total, Number(dom.scanEndInput.value) || startVal));
    dom.scanEndInput.value = String(endVal);
    state.scanPreviewPage = endVal;
    refreshScanRangeUi();
  });

  dom.scanWinPrevBtn?.addEventListener('click', () => {
    const src = getActiveSource();
    const total = getScanTotalPages(src);
    const start = Math.max(1, Math.min(total, Number(dom.scanStartInput?.value) || 1));
    const end = Math.max(start, Math.min(total, Number(dom.scanEndInput?.value) || start));
    state.scanPreviewPage = Math.max(start, Math.min(end, (Number(state.scanPreviewPage) || start) - 1));
    renderScanMiniPreview(src, state.scanPreviewPage, { immediate: true });
  });

  dom.scanWinNextBtn?.addEventListener('click', () => {
    const src = getActiveSource();
    const total = getScanTotalPages(src);
    const start = Math.max(1, Math.min(total, Number(dom.scanStartInput?.value) || 1));
    const end = Math.max(start, Math.min(total, Number(dom.scanEndInput?.value) || start));
    state.scanPreviewPage = Math.min(end, Math.max(start, (Number(state.scanPreviewPage) || start) + 1));
    renderScanMiniPreview(src, state.scanPreviewPage, { immediate: true });
  });

  dom.scanRangeDepthSelect?.addEventListener('change', refreshScanRangeUi);
  dom.scanSkipScannedChk?.addEventListener('change', refreshScanRangeUi);

  dom.scanChunkTokensSlider?.addEventListener('input', () => {
    const val = Number(dom.scanChunkTokensSlider.value) || DEFAULT_CHUNK_TOKENS;
    state.chunkTokens = val;
    localStorage.setItem(LS_CHUNK_TOKENS, String(val));
    refreshScanRangeUi();
  });

  // Unified AI Engine & Browser-Only API Settings Modal
  if (dom.aiProviderSelect) {
    const savedProvider = localStorage.getItem(LS_AI_PROVIDER);
    if (savedProvider && ['qwen-browser', 'gemini', 'openai', 'openai-compatible'].includes(savedProvider)) {
      dom.aiProviderSelect.value = savedProvider;
    } else {
      detectQwenCapabilities().then((caps) => {
        if (!localStorage.getItem(LS_AI_PROVIDER)) {
          dom.aiProviderSelect.value = caps.webgpu ? 'qwen-browser' : 'gemini';
          applyAiProviderUi();
        }
      });
    }
    dom.aiProviderSelect.addEventListener('change', () => {
      if (state.scanRunning) {
        dom.aiProviderSelect.value = getAiProvider();
        toast('Stop or finish the active scan before switching AI providers.', 'info');
        return;
      }
      localStorage.setItem(LS_AI_PROVIDER, dom.aiProviderSelect.value);
      applyAiProviderUi();
      if (dom.aiProviderSelect.value === 'openai-compatible' &&
          getGpuOffloadPolicy() === GPU_OFFLOAD_POLICIES.KEEP_WARM) {
        const model = getActiveModel('openai-compatible');
        if (model) preloadOllamaModel(model, getActiveBaseUrl(), { keepAlive: '30m' }).catch(() => {});
      }
      if ((dom.aiApiKeyInput?.value || '').trim().length >= 10 && dom.aiProviderSelect.value !== 'qwen-browser') {
        detectByokModels();
      }
    });
  }
  async function detectByokModels(force = false) {
    const provider = getAiProvider();
    const apiKey = (dom.aiApiKeyInput?.value || '').trim();
    const baseUrl = (dom.aiBaseUrlInput?.value || '').trim();
    if (provider === 'qwen-browser') return;
    if ((provider === 'gemini' || provider === 'openai') && !apiKey) {
      if (dom.aiModelStatus) dom.aiModelStatus.textContent = 'Enter an API key first.';
      return;
    }
    if (provider === 'openai-compatible' && !baseUrl) {
      if (dom.aiModelStatus) dom.aiModelStatus.textContent = 'Enter an Endpoint Base URL first.';
      return;
    }
    if (dom.aiDetectModelsBtn) {
      dom.aiDetectModelsBtn.disabled = true;
      dom.aiDetectModelsBtn.textContent = 'Detecting…';
    }
    if (dom.aiModelStatus) dom.aiModelStatus.textContent = 'Checking available models…';
    try {
      const models = await detectModelsDirect({ provider, apiKey, baseUrl, force });
      if (dom.aiModelList) {
        dom.aiModelList.innerHTML = models.map((m) => `<option value="${esc(m)}"></option>`).join('');
      }
      if (dom.aiModelSelect) {
        dom.aiModelSelect.innerHTML = models.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
        dom.aiModelSelect.classList.toggle('hidden', models.length === 0);
        if (models.length && !dom.aiModelInput?.value.trim()) {
          const preferred = models.find((m) => /flash|mini|qwen/i.test(m)) || models[0];
          dom.aiModelSelect.value = preferred;
          if (dom.aiModelInput) {
            dom.aiModelInput.value = preferred;
            localStorage.setItem(LS_AI_MODEL, preferred);
          }
        } else if (dom.aiModelInput?.value.trim() && models.includes(dom.aiModelInput.value.trim())) {
          dom.aiModelSelect.value = dom.aiModelInput.value.trim();
        }
      }
      if (dom.aiModelStatus) {
        dom.aiModelStatus.textContent = models.length ? `Found ${models.length} model(s).` : 'No models returned.';
      }
    } catch (err) {
      if (dom.aiModelStatus) dom.aiModelStatus.textContent = err.message || 'Could not detect models.';
    } finally {
      if (dom.aiDetectModelsBtn) {
        dom.aiDetectModelsBtn.disabled = false;
        dom.aiDetectModelsBtn.textContent = 'Detect Models';
      }
    }
  }

  if (dom.aiBaseUrlInput) {
    dom.aiBaseUrlInput.value = localStorage.getItem(LS_AI_BASE_URL) || '';
    dom.aiBaseUrlInput.addEventListener('input', () => localStorage.setItem(LS_AI_BASE_URL, dom.aiBaseUrlInput.value));
  }
  if (dom.aiModelSelect) {
    dom.aiModelSelect.addEventListener('change', () => {
      if (dom.aiModelInput) {
        dom.aiModelInput.value = dom.aiModelSelect.value;
        localStorage.setItem(LS_AI_MODEL, dom.aiModelSelect.value);
      }
    });
  }
  if (dom.aiModelInput) {
    dom.aiModelInput.value = localStorage.getItem(LS_AI_MODEL) || '';
    dom.aiModelInput.addEventListener('input', () => localStorage.setItem(LS_AI_MODEL, dom.aiModelInput.value));
  }
  if (dom.aiApiKeyInput) {
    dom.aiApiKeyInput.value = localStorage.getItem(LS_AI_KEY) || '';
    dom.aiApiKeyInput.addEventListener('input', () => {
      localStorage.setItem(LS_AI_KEY, dom.aiApiKeyInput.value);
    });
    dom.aiApiKeyInput.addEventListener('change', () => {
      if (dom.aiApiKeyInput.value.trim().length >= 16) {
        detectByokModels(false);
      }
    });
  }
  dom.aiDetectModelsBtn?.addEventListener('click', () => detectByokModels(true));
  dom.aiKeyToggleBtn?.addEventListener('click', () => {
    if (!dom.aiApiKeyInput) return;
    const show = dom.aiApiKeyInput.type === 'password';
    dom.aiApiKeyInput.type = show ? 'text' : 'password';
    dom.aiKeyToggleBtn.textContent = show ? 'Hide' : 'Show';
  });
  dom.aiKeyClearBtn?.addEventListener('click', () => {
    if (dom.aiApiKeyInput) dom.aiApiKeyInput.value = '';
    if (dom.aiModelInput) dom.aiModelInput.value = '';
    if (dom.aiModelSelect) {
      dom.aiModelSelect.innerHTML = '';
      dom.aiModelSelect.classList.add('hidden');
    }
    if (dom.aiModelStatus) dom.aiModelStatus.textContent = '';
    localStorage.removeItem(LS_AI_KEY);
    localStorage.removeItem(LS_AI_MODEL);
    toast('Cleared browser-stored API key', 'info');
  });

  if (dom.qwenPresetSelect) {
    dom.qwenPresetSelect.innerHTML = PRESET_ORDER
      .map((k) => `<option value="${k}">${esc(formatPresetLabel(QWEN_PRESETS[k]))}</option>`)
      .join('');
    dom.qwenPresetSelect.value = getSelectedQwenPresetKey();
    dom.qwenPresetSelect.addEventListener('change', () => {
      const nextKey = dom.qwenPresetSelect.value;
      setSelectedQwenPresetKey(nextKey);
      const cur = getQwenStatus();
      if (cur.presetKey && cur.presetKey !== nextKey) {
        if (dom.qwenStatusText) {
          dom.qwenStatusText.textContent = `Selected Qwen ${QWEN_PRESETS[nextKey]?.params || nextKey} — click Switch Model to load.`;
        }
        if (dom.qwenLoadBtn) dom.qwenLoadBtn.textContent = 'Switch Model';
      } else if (dom.qwenLoadBtn) {
        dom.qwenLoadBtn.textContent = 'Load Model';
      }
    });
  }
  async function refreshGpuMonitorUi({ allowAutoDefault = false } = {}) {
    try {
      const presetKey = dom.qwenPresetSelect?.value || getSelectedQwenPresetKey();
      const baseUrl = getActiveBaseUrl() || 'http://localhost:11434';
      const qwenSt = getQwenStatus();
      const webgpuLoaded = qwenSt.state === 'ready' || qwenSt.state === 'generating';
      const otherTabs = await pingOtherTabGpuModels(80).catch(() => getOtherTabGpuModels());

      const [inv, cacheInfo, ocrCacheInfo, paddleInfo] = await Promise.all([
        detectLoadedGpuModels({
          webgpuStatus: {
            loaded: webgpuLoaded,
            vramMB: qwenSt.vramMB || 0,
            presetKey: qwenSt.presetKey || presetKey,
            params: QWEN_PRESETS[qwenSt.presetKey || presetKey]?.params,
          },
          otherTabModels: otherTabs,
          ollamaBaseUrl: baseUrl,
        }),
        checkQwenModelCached(presetKey),
        checkOcrModelCached(),
        detectOllamaPaddleOcr(baseUrl),
      ]);

      state.gpuInventory = inv;
      const summary = summarizeGpuState({
        webgpuStatus: {
          loaded: webgpuLoaded,
          cached: cacheInfo?.cached,
          vramMB: qwenSt.vramMB || 0,
          presetKey: qwenSt.presetKey || presetKey,
        },
        otherTabModels: otherTabs,
        ollamaStatus: inv.ollamaStatus,
        lmStudioStatus: inv.lmStudioStatus,
      });

      if (dom.gpuVramSummary) {
        dom.gpuVramSummary.textContent = summary.badgeText;
        dom.gpuVramSummary.title = summary.detailText;
      }
      if (dom.gpuOfflineBadge) {
        dom.gpuOfflineBadge.textContent = summary.offlineReady ? 'Offline: Ready' : 'Offline: Not Cached';
      }

      if (allowAutoDefault && !state.gpuAutoDefaultApplied && inv.usableChatModels.length > 0) {
        state.gpuAutoDefaultApplied = true;
        const pick = pickDefaultLoadedGpuModel({
          usableChatModels: inv.usableChatModels,
          currentProvider: getActiveProvider(),
          currentModel: getActiveModel(),
          hasSavedCloudKey: hasSavedCloudApiKey(),
        });
        if (pick.shouldAutoSwitch && pick.recommended) {
          applyLoadedGpuModel(pick.recommended);
          toast(`Detected ${pick.recommended.label} in GPU VRAM — set as active AI`, 'info');
        }
      }

      const usable = inv.usableChatModels;
      const curProvider = getActiveProvider();
      const curModel = String(getActiveModel(curProvider) || '').trim().toLowerCase();
      const selectedItem = usable.find(
        (m) => m.provider === curProvider && String(m.model || '').trim().toLowerCase() === curModel,
      ) || usable[0] || null;

      const showGpu = curProvider === 'qwen-browser' || curProvider === 'openai-compatible' || inv.allLoaded.length > 0;
      dom.gpuStatusPanel?.classList.toggle('hidden', !showGpu);
      dom.gpuOffloadAllBtn?.classList.toggle('hidden', !showGpu);
      dom.qwenLoadBtn?.classList.toggle('hidden', curProvider !== 'qwen-browser');
      if (curProvider !== 'qwen-browser') dom.qwenCancelBtn?.classList.add('hidden');
      dom.aiModalGpuActions?.classList.toggle('hidden', !showGpu && curProvider !== 'qwen-browser');

      if (dom.gpuDetectedBanner) {
        if (usable.length === 1) {
          dom.gpuDetectedBanner.textContent = hasSavedCloudApiKey()
            ? `Detected in VRAM: ${usable[0].label} (keeping your saved API key active)`
            : `In GPU VRAM: ${usable[0].label}`;
          dom.gpuDetectedBanner.classList.remove('hidden');
        } else if (inv.allLoaded.length > 0 && usable.length === 0) {
          dom.gpuDetectedBanner.textContent = `In GPU VRAM: ${inv.allLoaded.map((m) => m.label).join(', ')}`;
          dom.gpuDetectedBanner.classList.remove('hidden');
        } else {
          dom.gpuDetectedBanner.classList.add('hidden');
        }
      }

      const showMultiSelect = usable.length >= 2;
      const showSingleUseBtn = usable.length >= 1 && hasSavedCloudApiKey();
      if (dom.gpuDetectedSelectWrap) {
        dom.gpuDetectedSelectWrap.classList.toggle('hidden', !showMultiSelect && !showSingleUseBtn);
      }
      if (dom.gpuDetectedModelSelect) {
        dom.gpuDetectedModelSelect.classList.toggle('hidden', !showMultiSelect);
        if (showMultiSelect) {
          dom.gpuDetectedModelSelect.innerHTML = usable
            .map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`)
            .join('');
          if (selectedItem) dom.gpuDetectedModelSelect.value = selectedItem.id;
        }
      }
      if (dom.gpuUseDetectedBtn) {
        dom.gpuUseDetectedBtn.classList.toggle('hidden', !showSingleUseBtn);
        if (showSingleUseBtn && selectedItem) {
          dom.gpuUseDetectedBtn.textContent = showMultiSelect ? 'Use Selected' : `Use ${selectedItem.model}`;
        }
      }

      if (dom.scanGpuDetectedWrap && dom.scanGpuDetectedSelect) {
        dom.scanGpuDetectedWrap.classList.toggle('hidden', !showMultiSelect);
        if (showMultiSelect) {
          dom.scanGpuDetectedSelect.innerHTML = usable
            .map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`)
            .join('');
          if (selectedItem) dom.scanGpuDetectedSelect.value = selectedItem.id;
        }
      }

      if (dom.ocrCacheBadge) {
        dom.ocrCacheBadge.textContent = ocrCacheInfo?.cached ? 'Offline: Ready' : 'Offline: Not Cached';
      }
      if (dom.ocrEngineSelect) {
        dom.ocrEngineSelect.value = getOcrEngineMode();
      }
      if (dom.ocrEngineStatus) {
        const tessState = ocrCacheInfo?.cached ? 'Self-Hosted Tesseract v7 (Cached)' : 'Self-Hosted Tesseract v7 (Downloads on 1st scan)';
        dom.ocrEngineStatus.textContent = paddleInfo?.available
          ? `Ollama ${paddleInfo.modelName} detected (fallback: ${tessState})`
          : tessState;
      }
    } catch {
      // ignore probe errors
    }
  }

  dom.ocrEngineSelect?.addEventListener('change', () => {
    setOcrEngineMode(dom.ocrEngineSelect.value);
    refreshGpuMonitorUi();
  });

  dom.ocrPredownloadBtn?.addEventListener('click', async () => {
    if (dom.ocrPredownloadBtn) dom.ocrPredownloadBtn.disabled = true;
    dom.ocrProgressWrap?.classList.remove('hidden');
    if (dom.ocrProgressBar) dom.ocrProgressBar.style.width = '5%';
    if (dom.ocrProgressText) dom.ocrProgressText.textContent = 'Downloading OCR weights…';
    try {
      const res = await preDownloadOcrModel({
        onProgress: (evt) => {
          const pct = Math.max(5, Math.min(100, Math.round((evt?.progress || 0) * 100)));
          if (dom.ocrProgressBar) dom.ocrProgressBar.style.width = `${pct}%`;
          if (dom.ocrProgressText && evt?.detail) dom.ocrProgressText.textContent = evt.detail;
        },
      });
      if (res?.ok) {
        toast('OCR weights cached for offline use', 'success');
      } else {
        toast(res?.error || 'Failed to pre-download OCR weights', 'error');
      }
    } finally {
      if (dom.ocrPredownloadBtn) dom.ocrPredownloadBtn.disabled = false;
      setTimeout(() => dom.ocrProgressWrap?.classList.add('hidden'), 1200);
      refreshGpuMonitorUi();
    }
  });

  if (dom.gpuOffloadPolicySelect) {
    dom.gpuOffloadPolicySelect.value = getGpuOffloadPolicy();
    dom.gpuOffloadPolicySelect.addEventListener('change', () => {
      const nextPolicy = dom.gpuOffloadPolicySelect.value;
      setGpuOffloadPolicy(nextPolicy);
      if (nextPolicy === GPU_OFFLOAD_POLICIES.KEEP_WARM && getActiveProvider() === 'openai-compatible') {
        const model = getActiveModel('openai-compatible');
        if (model) preloadOllamaModel(model, getActiveBaseUrl(), { keepAlive: '30m' }).catch(() => {});
      }
    });
  }

  const openQwenModal = wireModalDismiss('qwenModal');
  dom.qwenToggleBtn?.addEventListener('click', () => {
    openQwenModal();
    refreshGpuMonitorUi();
  });
  dom.closeQwenModalBtn?.addEventListener('click', () => closeModal('qwenModal'));
  dom.qwenLoadBtn?.addEventListener('click', async () => {
    if (isScanBusy()) {
      toast('Stop or finish the active scan before loading models.', 'info');
      return;
    }
    const presetKey = dom.qwenPresetSelect?.value || getSelectedQwenPresetKey();
    const label = QWEN_PRESETS[presetKey]?.label || `Qwen ${presetKey}`;
    const decision = await guardGpuVramBeforeLoad({
      targetProvider: 'qwen-browser',
      targetModel: presetKey,
      targetLabel: label,
    });
    if (decision !== 'proceed') return;
    loadQwenModel(presetKey).catch((err) => {
      toast(err.message || 'Failed to load Qwen', 'error');
    });
  });
  async function withGpuActionProgress(label, fn) {
    if (dom.gpuActionProgressWrap) dom.gpuActionProgressWrap.classList.remove('hidden');
    if (dom.gpuActionStatusText) dom.gpuActionStatusText.textContent = label || 'Working…';
    if (dom.gpuOffloadAllBtn) dom.gpuOffloadAllBtn.disabled = true;
    try {
      return await fn();
    } finally {
      if (dom.gpuActionProgressWrap) dom.gpuActionProgressWrap.classList.add('hidden');
      if (dom.gpuOffloadAllBtn) dom.gpuOffloadAllBtn.disabled = false;
    }
  }

  dom.gpuOffloadAllBtn?.addEventListener('click', async () => {
    if (isScanBusy()) {
      toast('Stop or finish the active scan before offloading models.', 'info');
      return;
    }
    const res = await withGpuActionProgress('Offloading AI models from GPU…', performFullGpuOffload);
    toast(
      res?.lmStudioStillLoaded
        ? 'Offloaded WebGPU & Ollama. Eject LM Studio models in LM Studio if still resident.'
        : 'Offloaded AI models from GPU VRAM',
      'info',
    );
    refreshGpuMonitorUi();
  });
  dom.gpuDetectedModelSelect?.addEventListener('change', () => {
    const id = dom.gpuDetectedModelSelect.value;
    const item = state.gpuInventory?.usableChatModels?.find((m) => m.id === id);
    if (item) {
      applyLoadedGpuModel(item);
      toast(`Switched to ${item.label}`, 'info');
    }
  });
  dom.scanGpuDetectedSelect?.addEventListener('change', () => {
    const id = dom.scanGpuDetectedSelect.value;
    const item = state.gpuInventory?.usableChatModels?.find((m) => m.id === id);
    if (item) {
      applyLoadedGpuModel(item);
      toast(`Switched to ${item.label}`, 'info');
    }
  });
  dom.gpuUseDetectedBtn?.addEventListener('click', () => {
    const usable = state.gpuInventory?.usableChatModels || [];
    const selectedId = dom.gpuDetectedModelSelect?.value;
    const item = (selectedId && usable.find((m) => m.id === selectedId)) || usable[0];
    if (item) {
      applyLoadedGpuModel(item);
      toast(`Switched to ${item.label}`, 'info');
      refreshGpuMonitorUi();
    }
  });
  dom.qwenCancelBtn?.addEventListener('click', () => cancelQwen());
  onCrossTabGpuChange(() => refreshGpuMonitorUi());
  onQwenStatusChange((s) => {
    const pct = Math.max(0, Math.min(100, Math.round((s.progress || 0) * 100)));
    const busy = s.state === 'loading' || s.state === 'generating';
    if (dom.qwenProgressBar) dom.qwenProgressBar.style.width = `${pct}%`;
    if (dom.qwenStatusText) dom.qwenStatusText.textContent = s.error || s.text || s.state;
    if (dom.qwenCancelBtn) dom.qwenCancelBtn.classList.toggle('hidden', !busy);
    if (dom.qwenLoadBtn) {
      dom.qwenLoadBtn.disabled = busy;
      if (!busy) dom.qwenLoadBtn.textContent = 'Load Model';
    }
    if (dom.qwenPresetSelect) dom.qwenPresetSelect.disabled = busy;
    updateAiTopbarBadge(s);
    refreshGpuMonitorUi();
  });
  applyAiProviderUi();
  refreshGpuMonitorUi({ allowAutoDefault: true });

  // Question nav keyboard navigation (F6)
  document.querySelector('.question-nav-wrap')?.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const list = getFilteredQuestions();
    const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (totalPages <= 1) return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    state.navPage = Math.max(0, Math.min(totalPages - 1, state.navPage + delta));
    renderQuestionNav();
  });

  // Flush dirty questions on Take Quiz, tab hide, and unload (R2)
  dom.takeQuizLink?.addEventListener('click', async (e) => {
    if (state.dirtyQuestionIds.size > 0) {
      e.preventDefault();
      await flushDirtyQuestions();
      window.location.href = dom.takeQuizLink.href;
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && state.dirtyQuestionIds.size > 0) {
      flushDirtyQuestions();
    }
  });
  window.addEventListener('beforeunload', (e) => {
    if (state.dirtyQuestionIds.size > 0) {
      flushDirtyQuestions();
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Global keyboard & click-outside handlers
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal('qwenModal');
      closeModal('dupeCompareModal');
      dom.scanCoveredPopover?.classList.add('hidden');
      dom.scanCoveredToggleBtn?.setAttribute('aria-expanded', 'false');
      dom.termPanelPopup?.classList.add('hidden');
      dom.termPanelToggleBtn?.setAttribute('aria-expanded', 'false');
      document.getElementById('edDupMenu')?.classList.add('hidden');
      document.getElementById('edSecMenu')?.classList.add('hidden');
      document.getElementById('edSecBtn')?.setAttribute('aria-expanded', 'false');
      hideSelectionToolbar(false);
    }
  });
  document.addEventListener('click', (e) => {
    const dupMenu = document.getElementById('edDupMenu');
    const dupBtn = document.getElementById('edDupBtn');
    if (dupMenu && dupBtn && !dupMenu.contains(e.target) && !dupBtn.contains(e.target)) {
      dupMenu.classList.add('hidden');
    }
    const secMenu = document.getElementById('edSecMenu');
    const secBtn = document.getElementById('edSecBtn');
    if (secMenu && secBtn && !secMenu.contains(e.target) && !secBtn.contains(e.target)) {
      secMenu.classList.add('hidden');
      secBtn.setAttribute('aria-expanded', 'false');
    }
    if (
      dom.termPanelPopup &&
      !dom.termPanelPopup.classList.contains('hidden') &&
      !dom.termPanelPopup.contains(e.target) &&
      !dom.termPanelToggleBtn?.contains(e.target)
    ) {
      dom.termPanelPopup.classList.add('hidden');
      dom.termPanelToggleBtn?.setAttribute('aria-expanded', 'false');
    }
    if (
      dom.scanCoveredPopover &&
      !dom.scanCoveredPopover.classList.contains('hidden') &&
      !dom.scanCoveredPopover.contains(e.target) &&
      !dom.scanCoveredToggleBtn?.contains(e.target)
    ) {
      dom.scanCoveredPopover.classList.add('hidden');
      dom.scanCoveredToggleBtn?.setAttribute('aria-expanded', 'false');
    }
  });
}

init();
