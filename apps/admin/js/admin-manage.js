import { requireAdmin, adminFetch, renderAdminNav, esc, toast } from '/js/admin-supabase.js';

let state = {
  supabase: null,
  admin: null,
  tab: 'users',
  rows: [],
  pendingDelete: null,
};

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(+d) ? '—' : d.toLocaleString();
}

function isSuperadmin() {
  return state.admin?.role === 'superadmin';
}

async function loadTab(tab) {
  state.tab = tab;
  const container = document.getElementById('table-container');
  container.innerHTML = '<div class="empty-state">Loading...</div>';

  try {
    if (tab === 'users') {
      const res = await adminFetch('list_users');
      state.rows = res.data ?? [];
    } else if (tab === 'subjects') {
      const res = await adminFetch('list_subjects');
      state.rows = res.data ?? [];
    } else if (tab === 'quizzes') {
      const res = await adminFetch('list_quizzes');
      state.rows = res.data ?? [];
    } else if (tab === 'audit') {
      const { data, error } = await state.supabase
        .schema('admin_ops')
        .from('admin_audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      state.rows = data ?? [];
    }
    renderTable();
  } catch (err) {
    container.innerHTML = `<div class="alert-error">${esc(err.message)}</div>`;
  }
}

function renderTable() {
  const container = document.getElementById('table-container');
  const query = (document.getElementById('search-input')?.value || '').trim().toLowerCase();

  const filtered = query
    ? state.rows.filter((r) => JSON.stringify(r).toLowerCase().includes(query))
    : state.rows;

  if (!filtered.length) {
    container.innerHTML = '<div class="empty-state">No matching records.</div>';
    return;
  }

  const canDelete = isSuperadmin();

  if (state.tab === 'users') {
    container.innerHTML = `
      <table class="data-table">
        <thead>
          <tr><th>Email</th><th>User ID</th><th>Created</th><th>Last Sign In</th><th>Action</th></tr>
        </thead>
        <tbody>
          ${filtered
            .map(
              (u) => `
            <tr>
              <td>${esc(u.email || '(no email)')}</td>
              <td class="mono">${esc(u.id)}</td>
              <td>${esc(fmtDate(u.created_at))}</td>
              <td>${esc(fmtDate(u.last_sign_in_at))}</td>
              <td>
                <button type="button" class="btn btn-danger btn-sm delete-btn"
                  data-action="delete_user" data-id="${esc(u.id)}" data-label="${esc(u.email || u.id)}"
                  ${canDelete ? '' : 'disabled title="Superadmin role required"'}>Delete</button>
              </td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>`;
  } else if (state.tab === 'subjects') {
    container.innerHTML = `
      <table class="data-table">
        <thead>
          <tr><th>Title</th><th>Subject ID</th><th>Owner ID</th><th>Created</th><th>Action</th></tr>
        </thead>
        <tbody>
          ${filtered
            .map(
              (s) => `
            <tr>
              <td>${esc(s.title)}</td>
              <td class="mono">${esc(s.id)}</td>
              <td class="mono">${esc(s.owner_id)}</td>
              <td>${esc(fmtDate(s.created_at))}</td>
              <td>
                <button type="button" class="btn btn-danger btn-sm delete-btn"
                  data-action="delete_subject" data-id="${esc(s.id)}" data-label="${esc(s.title)}"
                  ${canDelete ? '' : 'disabled title="Superadmin role required"'}>Delete</button>
              </td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>`;
  } else if (state.tab === 'quizzes') {
    container.innerHTML = `
      <table class="data-table">
        <thead>
          <tr><th>Title</th><th>Quiz ID</th><th>Subject ID</th><th>Created</th><th>Action</th></tr>
        </thead>
        <tbody>
          ${filtered
            .map(
              (q) => `
            <tr>
              <td>${esc(q.title)}</td>
              <td class="mono">${esc(q.id)}</td>
              <td class="mono">${esc(q.subject_id)}</td>
              <td>${esc(fmtDate(q.created_at))}</td>
              <td>
                <button type="button" class="btn btn-danger btn-sm delete-btn"
                  data-action="delete_quiz" data-id="${esc(q.id)}" data-label="${esc(q.title)}"
                  ${canDelete ? '' : 'disabled title="Superadmin role required"'}>Delete</button>
              </td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>`;
  } else if (state.tab === 'audit') {
    container.innerHTML = `
      <table class="data-table">
        <thead>
          <tr><th>Timestamp</th><th>Admin User ID</th><th>Action</th><th>Target</th><th>Metadata</th></tr>
        </thead>
        <tbody>
          ${filtered
            .map(
              (l) => `
            <tr>
              <td>${esc(fmtDate(l.created_at))}</td>
              <td class="mono">${esc(l.admin_user_id || '—')}</td>
              <td><span class="badge badge-accent">${esc(l.action)}</span></td>
              <td class="mono">${esc(l.target || '—')}</td>
              <td class="mono">${esc(JSON.stringify(l.metadata))}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>`;
  }

  container.querySelectorAll('.delete-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      openDeleteModal({
        action: btn.dataset.action,
        id: btn.dataset.id,
        label: btn.dataset.label,
      });
    });
  });
}

function openDeleteModal(target) {
  state.pendingDelete = target;
  document.getElementById('modal-desc').textContent =
    `You are about to run ${target.action} on Project 1. This cannot be undone.`;
  document.getElementById('modal-target').textContent = `${target.label} (${target.id})`;
  document.getElementById('confirm-modal').classList.remove('hidden');
}

function closeDeleteModal() {
  state.pendingDelete = null;
  document.getElementById('confirm-modal').classList.add('hidden');
}

(async () => {
  try {
    const { supabase, admin } = await requireAdmin();
    state.supabase = supabase;
    state.admin = admin;
    renderAdminNav('manage', admin);

    const notice = document.getElementById('role-notice');
    if (notice) {
      notice.textContent = isSuperadmin()
        ? 'Superadmin mode: destructive actions enabled'
        : 'Analyst mode: read-only (superadmin required to delete)';
    }

    document.querySelectorAll('#manage-tabs .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#manage-tabs .tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        loadTab(btn.dataset.tab);
      });
    });

    document.getElementById('search-input')?.addEventListener('input', renderTable);
    document.getElementById('refresh-btn')?.addEventListener('click', () => loadTab(state.tab));
    document.getElementById('modal-cancel')?.addEventListener('click', closeDeleteModal);

    const confirmBtn = document.getElementById('modal-confirm');
    confirmBtn?.addEventListener('click', async () => {
      if (!state.pendingDelete) return;
      const { action, id, label } = state.pendingDelete;
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Deleting...';
      try {
        await adminFetch(action, { id });
        toast(`Deleted ${label}`, 'success');
        closeDeleteModal();
        await loadTab(state.tab);
      } catch (err) {
        toast(err.message || 'Delete failed', 'error');
      } finally {
        confirmBtn.disabled = false;
        confirmBtn.textContent = 'Delete Permanently';
      }
    });

    await loadTab('users');
  } catch (err) {
    console.error(err);
  }
})();
