import { getSupabase, requireAuth, logFeatureEvent } from '../supabase.js';
import { esc, toast, renderNav } from '../ui.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

const state = {
  user: null,
  supabase: null,
  stream: null,
  rafId: null,
  exam: null,
  responses: new Map(),
  startedAt: null,
};

const $ = (id) => document.getElementById(id);

async function init() {
  state.user = await requireAuth();
  if (!state.user) return;
  renderNav('scan', state.user);
  state.supabase = await getSupabase();

  $('startCamBtn').addEventListener('click', startCamera);
  $('stopCamBtn').addEventListener('click', stopCamera);
  $('qrImageInput').addEventListener('change', handleQrImageUpload);
  $('manualExamForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = $('manualExamInput').value.trim();
    if (!raw) return toast('Enter an Exam ID or QR JSON payload', 'error');
    handleDecodedQr(raw);
  });
  $('submitGradeBtn').addEventListener('click', handleSubmitAndGrade);
}

/* ======================== QR DECODING (CAMERA, IMAGE, MANUAL) ======================== */
async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    return toast('Camera API not available in this browser', 'error');
  }
  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
    });
    const video = $('scanVideo');
    video.srcObject = state.stream;
    await video.play();
    video.classList.remove('hidden');
    $('scanReticle').classList.remove('hidden');
    $('scanCamPlaceholder').classList.add('hidden');
    $('startCamBtn').disabled = true;
    $('stopCamBtn').disabled = false;
    scanFrameLoop();
  } catch (err) {
    toast(err.message || 'Unable to access camera', 'error');
  }
}

function stopCamera() {
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  if (state.stream) {
    state.stream.getTracks().forEach((t) => t.stop());
    state.stream = null;
  }
  const video = $('scanVideo');
  video.srcObject = null;
  video.classList.add('hidden');
  $('scanReticle').classList.add('hidden');
  $('scanCamPlaceholder').classList.remove('hidden');
  $('startCamBtn').disabled = false;
  $('stopCamBtn').disabled = true;
}

function scanFrameLoop() {
  const video = $('scanVideo');
  const canvas = $('scanCanvas');
  if (!state.stream || video.readyState !== video.HAVE_ENOUGH_DATA) {
    state.rafId = requestAnimationFrame(scanFrameLoop);
    return;
  }

  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  if (typeof window.jsQR === 'function') {
    const code = window.jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'dontInvert' });
    if (code?.data) {
      stopCamera();
      toast('QR code detected', 'success');
      handleDecodedQr(code.data);
      return;
    }
  }
  state.rafId = requestAnimationFrame(scanFrameLoop);
}

function handleQrImageUpload(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const canvas = $('scanCanvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      if (typeof window.jsQR !== 'function') {
        return toast('jsQR library failed to load', 'error');
      }
      const code = window.jsQR(imgData.data, imgData.width, imgData.height);
      if (!code?.data) {
        return toast('No QR code found in that image', 'error');
      }
      toast('QR decoded from image', 'success');
      handleDecodedQr(code.data);
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

function parseQrPayload(raw) {
  const trimmed = String(raw || '').trim();
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && parsed.e) {
      return { examId: String(parsed.e).trim(), scannedHash: parsed.h ? String(parsed.h).trim() : null };
    }
  } catch {
    // Treat as raw UUID
  }
  return { examId: trimmed, scannedHash: null };
}

async function handleDecodedQr(rawText) {
  const { examId, scannedHash } = parseQrPayload(rawText);
  if (!examId) return toast('Invalid QR payload', 'error');

  const { data: exam, error } = await state.supabase.rpc('get_printable_exam', { p_exam_id: examId });
  if (error || !exam) {
    toast(error?.message || 'Printable exam not found', 'error');
    return;
  }

  state.exam = exam;
  state.responses.clear();
  state.startedAt = Date.now();
  renderExamGrader(exam, scannedHash);
}

/* ======================== INTERACTIVE OMR GRADER ======================== */
function renderExamGrader(exam, scannedHash) {
  $('graderEmpty').classList.add('hidden');
  $('graderPanel').classList.remove('hidden');
  $('graderSummaryBar').classList.add('hidden');
  $('submitGradeBtn').disabled = false;
  $('submitGradeBtn').textContent = 'Submit & Grade Exam';

  $('examTitleDisplay').textContent = exam.title || 'Printable Exam';
  $('examIdDisplay').textContent = exam.exam_id;
  $('examHashDisplay').textContent = String(exam.version_hash || '').slice(0, 16);

  const hashMismatch = Boolean(scannedHash && !String(exam.version_hash || '').startsWith(scannedHash));
  const warnings = [];
  if (exam.stale) {
    warnings.push('This printed exam is STALE: one or more quiz questions/variants were edited or deleted since printing.');
  }
  if (hashMismatch) {
    warnings.push(`Hash mismatch: QR code hash (${scannedHash}) does not match stored exam hash.`);
  }

  const warnBanner = $('examWarningBanner');
  const statusBadge = $('examStatusBadge');
  if (warnings.length) {
    warnBanner.textContent = warnings.join(' ');
    warnBanner.classList.remove('hidden');
    statusBadge.className = 'badge badge-danger';
    statusBadge.textContent = exam.stale ? 'Stale Exam' : 'Hash Mismatch';
  } else {
    warnBanner.classList.add('hidden');
    statusBadge.className = 'badge badge-success';
    statusBadge.textContent = 'Verified';
  }

  const listEl = $('omrGraderList');
  const items = exam.items || [];
  listEl.innerHTML = '';

  items.forEach((it) => {
    const v = it.variant || {};
    const choices = Array.isArray(v.choices) ? v.choices : [];
    const vType = v.variant_type || 'mcq';
    state.responses.set(it.question_id, { selectedIndex: null, selectedIndices: [], textAnswer: '', skipped: false });

    const card = document.createElement('div');
    card.className = 'grader-item';
    card.dataset.qid = it.question_id;

    const header = document.createElement('div');
    header.style.cssText = 'display:flex; justify-content:space-between; align-items:flex-start; gap:10px;';
    header.innerHTML = `
      <div style="font-weight:600;">${it.position}. ${esc(v.question_text || '')}</div>
      <label class="badge" style="cursor:pointer; flex-shrink:0;">
        <input type="checkbox" data-skip-qid="${esc(it.question_id)}" style="margin:0 4px 0 0;" /> Skip
      </label>`;
    card.appendChild(header);

    if (vType === 'sentence' || !choices.length) {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'input-base';
      input.placeholder = 'Enter written response...';
      input.addEventListener('input', () => {
        const resp = state.responses.get(it.question_id);
        resp.textAnswer = input.value;
      });
      card.appendChild(input);
    } else {
      const bubbles = document.createElement('div');
      bubbles.className = 'grader-bubbles';
      choices.forEach((choiceText, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'grader-bubble-btn';
        btn.innerHTML = `<span class="grader-bubble-letter">${LETTERS[idx] || idx + 1}</span><span>${esc(choiceText)}</span>`;
        btn.addEventListener('click', () => {
          const resp = state.responses.get(it.question_id);
          if (vType === 'checkbox') {
            const exists = resp.selectedIndices.includes(idx);
            resp.selectedIndices = exists ? resp.selectedIndices.filter((x) => x !== idx) : [...resp.selectedIndices, idx];
            btn.classList.toggle('selected', !exists);
          } else {
            resp.selectedIndex = idx;
            bubbles.querySelectorAll('.grader-bubble-btn').forEach((b, bIdx) => b.classList.toggle('selected', bIdx === idx));
          }
        });
        bubbles.appendChild(btn);
      });
      card.appendChild(bubbles);
    }

    const feedback = document.createElement('div');
    feedback.className = 'grader-feedback hidden';
    feedback.style.fontSize = '0.82rem';
    card.appendChild(feedback);

    const skipBox = header.querySelector(`[data-skip-qid="${it.question_id}"]`);
    skipBox.addEventListener('change', () => {
      const resp = state.responses.get(it.question_id);
      resp.skipped = skipBox.checked;
    });

    listEl.appendChild(card);
  });
}

async function handleSubmitAndGrade() {
  if (!state.exam || !state.exam.quiz_id) {
    return toast('Exam is missing quiz_id', 'error');
  }

  const btn = $('submitGradeBtn');
  btn.disabled = true;
  btn.textContent = 'Grading...';

  const { data: session, error: sessErr } = await state.supabase
    .from('quiz_sessions')
    .insert({
      user_id: state.user.id,
      quiz_id: state.exam.quiz_id,
      mode: 'qr_exam',
    })
    .select('id')
    .single();

  if (sessErr || !session) {
    toast(sessErr?.message || 'Failed to create quiz session', 'error');
    btn.disabled = false;
    btn.textContent = 'Submit & Grade Exam';
    return;
  }

  const items = state.exam.items || [];
  let correctCount = 0;

  for (const it of items) {
    const v = it.variant || {};
    const resp = state.responses.get(it.question_id) || {};
    const isSkipped = Boolean(resp.skipped);

    const { data: res, error: gradeErr } = await state.supabase.rpc('grade_attempt', {
      p_session_id: session.id,
      p_question_id: it.question_id,
      p_variant_id: v.id,
      p_mode: 'qr_exam',
      p_selected_index: v.variant_type === 'checkbox' || v.variant_type === 'sentence' ? null : resp.selectedIndex,
      p_selected_indices: v.variant_type === 'checkbox' ? resp.selectedIndices : null,
      p_text_answer: v.variant_type === 'sentence' ? resp.textAnswer : null,
      p_is_skipped: isSkipped,
    });

    const card = document.querySelector(`.grader-item[data-qid="${it.question_id}"]`);
    const fb = card?.querySelector('.grader-feedback');
    if (gradeErr) {
      if (fb) {
        fb.classList.remove('hidden');
        fb.innerHTML = `<span class="text-danger">Error: ${esc(gradeErr.message)}</span>`;
      }
      continue;
    }

    if (res?.is_correct) correctCount += 1;
    if (card && fb) {
      card.classList.toggle('is-correct', Boolean(res?.is_correct));
      card.classList.toggle('is-wrong', !res?.is_correct);
      fb.classList.remove('hidden');
      fb.innerHTML = `
        <span class="badge ${res?.is_correct ? 'badge-success' : 'badge-danger'}">${res?.is_correct ? 'Correct' : isSkipped ? 'Skipped' : 'Incorrect'}</span>
        ${res?.answer_snippet ? `<span class="text-mute" style="margin-left:8px;">Source (p.${res.source_page || '?'}): ${esc(res.answer_snippet)}</span>` : ''}`;
    }
  }

  const total = items.length || 1;
  const accuracy = Number((correctCount / total).toFixed(4));
  const elapsedSeconds = Math.max(1, Math.round((Date.now() - (state.startedAt || Date.now())) / 1000));

  await state.supabase
    .from('quiz_sessions')
    .update({
      score: correctCount,
      accuracy,
      elapsed_seconds: elapsedSeconds,
      completed_at: new Date().toISOString(),
    })
    .eq('id', session.id);

  $('graderSummaryBar').classList.remove('hidden');
  $('graderScoreText').textContent = `${correctCount} / ${items.length} Correct`;
  $('graderAccuracyBadge').textContent = `${Math.round(accuracy * 100)}% Accuracy`;
  btn.textContent = 'Graded';

  logFeatureEvent('qr_exam_graded', null, {
    exam_id: state.exam.exam_id,
    session_id: session.id,
    score: correctCount,
    total: items.length,
  });
  toast(`Graded: ${correctCount}/${items.length} (${Math.round(accuracy * 100)}%)`, 'success');
}

init();
