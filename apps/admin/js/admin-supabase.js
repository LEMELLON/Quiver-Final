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
    throw new Error('Not authenticated');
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
    throw new Error('Unauthorized');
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

/**
 * Renders the shared top navigation bar into #admin-nav.
 */
export function renderAdminNav(activePage, admin) {
  const nav = document.getElementById('admin-nav');
  if (!nav) return;

  const roleBadge = admin.role === 'superadmin' ? 'badge-emerald' : 'badge-accent';

  nav.innerHTML = `
    <div class="nav-left">
      <a href="/index.html" class="nav-brand">
        <span class="nav-brand-dot"></span>
        <span>Quiver Admin DW</span>
      </a>
      <nav class="nav-links">
        <a href="/index.html" class="nav-link ${activePage === 'dashboard' ? 'active' : ''}">Warehouse</a>
        <a href="/manage.html" class="nav-link ${activePage === 'manage' ? 'active' : ''}">Manage</a>
      </nav>
    </div>
    <div class="nav-right">
      <div class="nav-user">
        <span>${esc(admin.email)}</span>
        <span class="badge ${roleBadge}">${esc(admin.role)}</span>
      </div>
      <button id="nav-signout" type="button" class="btn btn-sm">Sign Out</button>
    </div>
  `;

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
