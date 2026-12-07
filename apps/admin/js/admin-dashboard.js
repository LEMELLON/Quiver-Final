import { requireAdmin, adminFetch, renderAdminNav, esc, toast } from '/js/admin-supabase.js';

const charts = {};

function pct(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return `${(Number(v) * 100).toFixed(1)}%`;
}

function num(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return Number(v).toLocaleString();
}

function fmtDate(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  return Number.isNaN(+d) ? '—' : d.toLocaleString();
}

function upsertChart(id, config) {
  if (charts[id]) charts[id].destroy();
  const ctx = document.getElementById(id)?.getContext('2d');
  if (!ctx || typeof window.Chart === 'undefined') return;
  charts[id] = new window.Chart(ctx, config);
}

const CHART_SCALE_DEFAULTS = {
  x: { ticks: { color: '#8b949e', font: { size: 11 } }, grid: { color: 'rgba(37, 44, 61, 0.6)' } },
  y: { ticks: { color: '#8b949e', font: { size: 11 } }, grid: { color: 'rgba(37, 44, 61, 0.6)' } },
};

async function loadDashboard(supabase) {
  const [featRes, velRes, aqgRes, wmRes, subjRes, tierRes] = await Promise.all([
    supabase.schema('dw').from('v_top_features').select('*').limit(12),
    supabase.schema('dw').from('v_learner_velocity').select('*').limit(12),
    supabase.schema('dw').from('v_aqg_version_progress').select('*').limit(20),
    supabase.schema('admin_ops').from('dw_sync_watermarks').select('*').order('stream_name'),
    supabase.schema('dw').from('v_subject_mastery').select('*').limit(20),
    supabase.schema('dw').from('v_tier_difficulty').select('*').order('tier', { ascending: true }),
  ]);

  for (const r of [featRes, velRes, aqgRes, wmRes]) {
    if (r.error) throw r.error;
  }
  if (subjRes.error) console.warn('v_subject_mastery unavailable:', subjRes.error.message);
  if (tierRes.error) console.warn('v_tier_difficulty unavailable:', tierRes.error.message);

  const features = featRes.data ?? [];
  const velocity = [...(velRes.data ?? [])].reverse(); // chronological
  const aqgVersions = aqgRes.data ?? [];
  const watermarks = wmRes.data ?? [];
  const subjectMastery = subjRes.data ?? [];
  const tierDifficulty = tierRes.data ?? [];

  // KPIs
  const latestVel = velocity[velocity.length - 1];
  document.getElementById('kpi-learners').textContent = latestVel ? num(latestVel.active_learners) : '0';
  document.getElementById('kpi-accuracy').textContent = latestVel ? pct(latestVel.avg_accuracy) : '—';
  const totalEvents = features.reduce((sum, f) => sum + Number(f.total_events || 0), 0);
  document.getElementById('kpi-events').textContent = num(totalEvents);

  const totalGen = aqgVersions.reduce((s, v) => s + Number(v.total_generated || 0), 0);
  const totalVer = aqgVersions.reduce((s, v) => s + Number(v.total_verified || 0), 0);
  document.getElementById('kpi-aqg').textContent = totalGen > 0 ? pct(totalVer / totalGen) : '—';

  // Watermarks
  const wmEl = document.getElementById('watermarks-strip');
  if (!watermarks.length) {
    wmEl.innerHTML = '<div class="empty-state">No sync watermarks recorded yet.</div>';
  } else {
    wmEl.innerHTML = watermarks
      .map(
        (w) => `
      <div class="watermark-item">
        <div class="watermark-name">${esc(w.stream_name)}</div>
        <div class="watermark-stats">Rows: <strong>${num(w.rows_ingested)}</strong></div>
        <div class="watermark-stats">Last sync: ${esc(fmtDate(w.last_synced_at))}</div>
      </div>`
      )
      .join('');
  }

  // Chart 1: Top Features
  upsertChart('chart-features', {
    type: 'bar',
    data: {
      labels: features.map((f) => f.event_name),
      datasets: [
        {
          label: 'Total Events',
          data: features.map((f) => Number(f.total_events)),
          backgroundColor: 'rgba(99, 102, 241, 0.75)',
          borderRadius: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: CHART_SCALE_DEFAULTS,
    },
  });

  // Chart 2: Learner Velocity
  upsertChart('chart-velocity', {
    type: 'line',
    data: {
      labels: velocity.map((v) => v.week_start),
      datasets: [
        {
          label: 'Avg Accuracy (%)',
          data: velocity.map((v) => (v.avg_accuracy != null ? Number(v.avg_accuracy) * 100 : null)),
          borderColor: '#10b981',
          backgroundColor: 'rgba(16, 185, 129, 0.15)',
          tension: 0.3,
          yAxisID: 'y',
        },
        {
          label: 'Total Attempts',
          data: velocity.map((v) => Number(v.total_attempts)),
          borderColor: '#818cf8',
          backgroundColor: 'rgba(129, 140, 248, 0.15)',
          tension: 0.3,
          yAxisID: 'y1',
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#e6edf3', boxWidth: 12 } } },
      scales: {
        x: CHART_SCALE_DEFAULTS.x,
        y: { ...CHART_SCALE_DEFAULTS.y, position: 'left', min: 0, max: 100 },
        y1: { ...CHART_SCALE_DEFAULTS.y, position: 'right', grid: { drawOnChartArea: false } },
      },
    },
  });

  // Chart 3: AQG Version Progress
  upsertChart('chart-aqg', {
    type: 'bar',
    data: {
      labels: aqgVersions.map((v) => v.generation_version),
      datasets: [
        {
          label: 'Verification Rate (%)',
          data: aqgVersions.map((v) => Number(v.verification_rate || 0) * 100),
          backgroundColor: 'rgba(16, 185, 129, 0.75)',
          borderRadius: 4,
        },
        {
          label: 'Student Accuracy (%)',
          data: aqgVersions.map((v) => Number(v.avg_student_accuracy || 0) * 100),
          backgroundColor: 'rgba(245, 158, 11, 0.75)',
          borderRadius: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#e6edf3', boxWidth: 12 } } },
      scales: {
        x: CHART_SCALE_DEFAULTS.x,
        y: { ...CHART_SCALE_DEFAULTS.y, min: 0, max: 100 },
      },
    },
  });

  // Chart 4: BI-04 Subject Mastery & Difficulty (horizontal bar)
  upsertChart('chart-subjects', {
    type: 'bar',
    data: {
      labels: subjectMastery.map((s) => s.subject_title),
      datasets: [
        {
          label: 'Accuracy (%)',
          data: subjectMastery.map((s) => (s.avg_accuracy != null ? Number(s.avg_accuracy) * 100 : 0)),
          backgroundColor: 'rgba(51, 102, 255, 0.75)',
          borderRadius: 4,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ...CHART_SCALE_DEFAULTS.x, min: 0, max: 100 },
        y: CHART_SCALE_DEFAULTS.y,
      },
    },
  });

  // Chart 5: BI-05 Cognitive Tier Difficulty (grouped bar)
  upsertChart('chart-tiers', {
    type: 'bar',
    data: {
      labels: tierDifficulty.map((t) => t.tier_label),
      datasets: [
        {
          label: 'Accuracy (%)',
          data: tierDifficulty.map((t) => Number(t.avg_accuracy || 0) * 100),
          backgroundColor: 'rgba(16, 185, 129, 0.75)',
          borderRadius: 4,
        },
        {
          label: 'Skip Rate (%)',
          data: tierDifficulty.map((t) => Number(t.skip_rate || 0) * 100),
          backgroundColor: 'rgba(244, 63, 94, 0.75)',
          borderRadius: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#e6edf3', boxWidth: 12 } } },
      scales: {
        x: CHART_SCALE_DEFAULTS.x,
        y: { ...CHART_SCALE_DEFAULTS.y, min: 0, max: 100 },
      },
    },
  });

  // Subject Mastery Breakdown Table
  const subjTbody = document.getElementById('subject-mastery-body');
  if (subjTbody) {
    if (!subjectMastery.length) {
      subjTbody.innerHTML = '<tr><td colspan="6" class="empty-state">No subject mastery data synced yet.</td></tr>';
    } else {
      subjTbody.innerHTML = subjectMastery
        .map(
          (s) => `
        <tr>
          <td>${esc(s.subject_title)}</td>
          <td>${num(s.total_attempts)}</td>
          <td>${num(s.unique_learners)}</td>
          <td>${pct(s.avg_accuracy)}</td>
          <td>${pct(s.skip_rate)}</td>
          <td>${s.avg_response_ms != null ? `${Math.round(Number(s.avg_response_ms))} ms` : '—'}</td>
        </tr>`
        )
        .join('');
    }
  }

  // AQG Versions Table
  const tbody = document.getElementById('aqg-versions-body');
  if (!aqgVersions.length) {
    tbody.innerHTML = '<tr><td colspan="10" class="empty-state">No AQG runs synced yet.</td></tr>';
  } else {
    tbody.innerHTML = aqgVersions
      .map(
        (v) => `
      <tr class="clickable" data-version="${esc(v.generation_version)}">
        <td class="mono">${esc(v.generation_version)}</td>
        <td>${esc(v.provider)} / <span class="mono">${esc(v.model_id)}</span></td>
        <td class="mono">${esc(v.prompt_template_version)}</td>
        <td>${num(v.total_runs)}</td>
        <td>${num(v.total_generated)}</td>
        <td>${num(v.total_verified)} (${pct(v.verification_rate)})</td>
        <td>${pct(v.avg_acceptance_rate)}</td>
        <td>${v.avg_edit_distance != null ? Number(v.avg_edit_distance).toFixed(3) : '—'}</td>
        <td>${pct(v.avg_student_accuracy)}</td>
        <td>${v.avg_latency_ms != null ? `${Math.round(Number(v.avg_latency_ms))} ms` : '—'}</td>
      </tr>`
      )
      .join('');

    tbody.querySelectorAll('tr.clickable').forEach((row) => {
      row.addEventListener('click', () => {
        tbody.querySelectorAll('tr.selected').forEach((el) => el.classList.remove('selected'));
        row.classList.add('selected');
        inspectAqgVersion(supabase, row.dataset.version);
      });
    });
  }
}

async function inspectAqgVersion(supabase, version) {
  const panel = document.getElementById('aqg-inspector');
  const titleEl = document.getElementById('inspector-version');
  const runsEl = document.getElementById('inspector-runs');

  titleEl.textContent = version;
  panel.style.display = 'block';
  runsEl.innerHTML = '<div class="empty-state">Loading runs...</div>';
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  const { data, error } = await supabase
    .schema('dw')
    .from('fact_aqg_generations')
    .select('*')
    .eq('generation_version', version)
    .order('created_at', { ascending: false })
    .limit(25);

  if (error) {
    runsEl.innerHTML = `<div class="alert-error">${esc(error.message)}</div>`;
    return;
  }

  if (!data?.length) {
    runsEl.innerHTML = '<div class="empty-state">No individual runs found for this version.</div>';
    return;
  }

  runsEl.innerHTML = data
    .map(
      (r) => `
    <div class="inspector-run">
      <div class="inspector-run-head">
        <div>
          <span class="mono">${esc(r.aqg_run_id)}</span>
          <span class="badge badge-accent" style="margin-left:8px;">${esc(r.provider)} / ${esc(r.model_id)}</span>
        </div>
        <div class="card-meta">${esc(fmtDate(r.created_at))} • ${r.latency_ms != null ? `${r.latency_ms} ms` : '—'}</div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:14px;font-size:12px;color:var(--text-muted);margin-bottom:10px;">
        <span>Generated: <strong>${num(r.generated_count)}</strong></span>
        <span>Verified: <strong>${num(r.verified_count)}</strong></span>
        <span>Acceptance: <strong>${pct(r.acceptance_rate)}</strong></span>
        <span>Edit Distance: <strong>${r.avg_teacher_edit_distance ?? '—'}</strong></span>
        <span>Student Accuracy: <strong>${pct(r.downstream_student_accuracy)}</strong></span>
      </div>
      ${r.context_excerpt ? `<div class="inspector-excerpt">${esc(r.context_excerpt)}</div>` : ''}
      <details>
        <summary style="cursor:pointer;font-size:12px;color:var(--accent-hover);">NLP Variables (${Array.isArray(r.nlp_variables_json) ? r.nlp_variables_json.length : 0})</summary>
        <pre class="inspector-json">${esc(JSON.stringify(r.nlp_variables_json, null, 2))}</pre>
      </details>
    </div>`
    )
    .join('');
}

(async () => {
  try {
    const { supabase, admin } = await requireAdmin();
    renderAdminNav('dashboard', admin);
    await loadDashboard(supabase);

    document.getElementById('close-inspector-btn')?.addEventListener('click', () => {
      document.getElementById('aqg-inspector').style.display = 'none';
    });

    document.getElementById('refresh-dw-btn')?.addEventListener('click', async () => {
      try {
        await loadDashboard(supabase);
        toast('Warehouse refreshed', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    const syncBtn = document.getElementById('sync-dw-btn');
    syncBtn?.addEventListener('click', async () => {
      syncBtn.disabled = true;
      syncBtn.textContent = 'Syncing...';
      try {
        const res = await adminFetch('trigger_dw_sync');
        const s = res.synced || {};
        toast(
          `Synced: ${s.attempts ?? 0} attempts, ${s.events ?? 0} events, ${s.aqgRuns ?? 0} AQG runs`,
          'success'
        );
        await loadDashboard(supabase);
      } catch (err) {
        toast(err.message || 'DW sync failed', 'error');
      } finally {
        syncBtn.disabled = false;
        syncBtn.textContent = 'Sync DW Now';
      }
    });
  } catch (err) {
    console.error(err);
  }
})();
