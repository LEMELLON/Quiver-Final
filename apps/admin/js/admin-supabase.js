import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

let clientPromise = null;

/**
 * Fetches Project 2 config from /api/config and returns a singleton Supabase client.
 */
export async function getSupabase() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const res = await fetch('/api/config', { cache: 'no-store' });
      const cfg = await res.json();
      if (!res.ok || !cfg.supabaseUrl || !cfg.supabaseAnonKey) {
        throw new Error(cfg.error || 'Failed to load admin Supabase config');
      }
      return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          storageKey: 'quiver-admin-auth',
        },
      });
    })();
  }
  return clientPromise;
}

/**
 * Verifies the user has an active Project 2 session and exists in admin_ops.admin_users.
 * Redirects to /login.html otherwise.
 */
export async function requireAdmin() {
  const supabase = await getSupabase();
  const { data: { session }, error } = await supabase.auth.getSession();

  if (error || !session) {
    window.location.replace('/login.html');
    return new Promise(() => {}); // never resolves: page halts while redirecting, no uncaught error
  }

  const { data: admin, error: adminErr } = await supabase
    .schema('admin_ops')
    .from('admin_users')
    .select('user_id, email, role')
    .eq('user_id', session.user.id)
    .maybeSingle();

  if (adminErr || !admin) {
    await supabase.auth.signOut();
    window.location.replace('/login.html?error=unauthorized');
    return new Promise(() => {});
  }

  return { supabase, session, user: session.user, admin };
}

/**
 * Calls POST /api/admin-bridge with the caller's Project 2 Bearer JWT.
 */
export async function adminFetch(action, payload = {}) {
  const supabase = await getSupabase();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    window.location.replace('/login.html');
    throw new Error('Session expired');
  }

  const res = await fetch('/api/admin-bridge', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ action, ...payload }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

const ICONS = {
  collapse: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>`,
  warehouse: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/></svg>`,
  manage: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  signout: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
  menu: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`,
};

const SIDEBAR_STORAGE_KEY = 'quiver-admin-sidebar-collapsed';

/**
 * Renders the collapsible Roblox Studio Left Sidebar into #adminSidebar / #admin-nav.
 */
export function renderAdminNav(activePage, admin) {
  const nav =
    document.getElementById('adminSidebar') ||
    document.getElementById('adminNav') ||
    document.getElementById('admin-nav');
  if (!nav) return;

  const isCollapsed = localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  nav.classList.toggle('collapsed', isCollapsed);

  const roleBadge = admin.role === 'superadmin' ? 'badge-emerald' : 'badge-accent';
  const initial = (admin.email || 'A').charAt(0).toUpperCase();

  nav.innerHTML = `
    <div class="sidebar-top">
      <div class="sidebar-header">
        <a href="/index.html" class="sidebar-brand" title="Quiver Admin DW">
          <span class="sidebar-brand-mark">Q</span>
          <span class="sidebar-brand-text">
            <span>Quiver Admin</span>
            <span class="sidebar-brand-tag">DW</span>
          </span>
        </a>
        <button id="sidebar-collapse-btn" type="button" class="sidebar-collapse-btn" title="Toggle sidebar" aria-label="Toggle sidebar">
          ${ICONS.collapse}
        </button>
      </div>

      <div>
        <div class="sidebar-section-label">Platform</div>
        <nav class="sidebar-nav" aria-label="Admin Navigation">
          <a href="/index.html" class="sidebar-link ${activePage === 'dashboard' ? 'active' : ''}" title="Warehouse">
            ${ICONS.warehouse}
            <span class="sidebar-link-label">Warehouse</span>
          </a>
          <a href="/manage.html" class="sidebar-link ${activePage === 'manage' ? 'active' : ''}" title="Manage">
            ${ICONS.manage}
            <span class="sidebar-link-label">Manage</span>
          </a>
        </nav>
      </div>
    </div>

    <div class="sidebar-footer">
      <div class="sidebar-user" title="${esc(admin.email)}">
        <span class="sidebar-avatar">${esc(initial)}</span>
        <div class="sidebar-user-meta">
          <span class="sidebar-user-email">${esc(admin.email)}</span>
          <span class="badge ${roleBadge}">${esc(admin.role)}</span>
        </div>
      </div>
      <button id="nav-signout" type="button" class="btn btn-sm sidebar-signout" title="Sign Out">
        ${ICONS.signout}
        <span class="sidebar-signout-label">Sign Out</span>
      </button>
    </div>
  `;

  document.getElementById('sidebar-collapse-btn')?.addEventListener('click', () => {
    const collapsed = nav.classList.toggle('collapsed');
    localStorage.setItem(SIDEBAR_STORAGE_KEY, String(collapsed));
  });

  // Wire mobile drawer toggle if present
  const mobileBtn = document.getElementById('mobile-nav-toggle');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (mobileBtn && !mobileBtn.dataset.bound) {
    mobileBtn.dataset.bound = '1';
    mobileBtn.innerHTML = ICONS.menu;
    mobileBtn.addEventListener('click', () => {
      nav.classList.toggle('mobile-open');
      backdrop?.classList.toggle('visible');
    });
    backdrop?.addEventListener('click', () => {
      nav.classList.remove('mobile-open');
      backdrop.classList.remove('visible');
    });
  }

  document.getElementById('nav-signout')?.addEventListener('click', async () => {
    const supabase = await getSupabase();
    await supabase.auth.signOut();
    window.location.replace('/login.html');
  });
}

/**
 * Escapes HTML special characters for safe innerHTML rendering.
 */
export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Displays a non-blocking toast message.
 */
export function toast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const el = document.createElement('div');
  el.className = `toast ${type === 'success' ? 'toast-success' : type === 'error' ? 'toast-error' : ''}`;
  el.textContent = message;
  container.appendChild(el);

  setTimeout(() => {
    el.remove();
  }, 4000);
}
