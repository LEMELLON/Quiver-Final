import { displayUsername, signOut } from './supabase.js';

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getParam(name) {
  return new URLSearchParams(window.location.search).get(name);
}

export function toast(msg, type = 'info') {
  let stack = document.getElementById('q-toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'q-toast-stack';
    document.body.appendChild(stack);
  }
  const el = document.createElement('div');
  el.className = `q-toast ${type}`;
  el.textContent = String(msg || '');
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

const boundModals = new WeakSet();
const previousFocusMap = new WeakMap();
const openModalStack = [];
let escModalListenerBound = false;

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function ensureEscModalListener() {
  if (escModalListenerBound) return;
  escModalListenerBound = true;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !openModalStack.length) return;
    const topId = openModalStack[openModalStack.length - 1];
    e.preventDefault();
    closeModal(topId);
  });
}

export function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;

  ensureEscModalListener();

  if (!boundModals.has(el)) {
    boundModals.add(el);
    el.addEventListener('click', (e) => {
      if (e.target === el) closeModal(id);
    });
  }

  if (el.classList.contains('hidden')) {
    const active = document.activeElement;
    if (active && !el.contains(active)) {
      previousFocusMap.set(el, active);
    }
    el.classList.remove('hidden');
  }

  const existingIdx = openModalStack.indexOf(id);
  if (existingIdx !== -1) openModalStack.splice(existingIdx, 1);
  openModalStack.push(id);

  const firstFocusable = Array.from(el.querySelectorAll(FOCUSABLE_SELECTOR)).find(
    (node) => node.offsetParent !== null || node.getClientRects().length > 0
  );
  if (firstFocusable) {
    firstFocusable.focus();
  } else {
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.focus();
  }
}

export function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;

  el.classList.add('hidden');

  const idx = openModalStack.lastIndexOf(id);
  if (idx !== -1) openModalStack.splice(idx, 1);

  const prev = previousFocusMap.get(el);
  previousFocusMap.delete(el);
  if (prev && typeof prev.focus === 'function' && prev.isConnected) {
    prev.focus();
  }
}

export function formatRelative(iso) {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return '—';
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

const ICONS = {
  home: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/></svg>`,
  taker: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>`,
  reviewer: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg>`,
  scan: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><rect x="7" y="7" width="10" height="10" rx="1"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
  collapse: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="m14 9-3 3 3 3"/></svg>`,
  logout: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
};

export function renderNav(activePage, user, opts = {}) {
  const uname = user ? displayUsername(user) : 'Guest';
  const initial = (uname[0] || 'Q').toUpperCase();
  const collapsed = localStorage.getItem('quiver_sidebar_collapsed') === '1';

  const links = [
    { id: 'repo', label: 'Home', href: '/repo.html', icon: ICONS.home },
    { id: 'taker', label: 'Quiz Taker', href: '/taker.html', icon: ICONS.taker },
    { id: 'reviewer', label: 'Reviewer', href: '/reviewer.html', icon: ICONS.reviewer },
    { id: 'scan', label: 'Scan QR', href: '/scan.html', icon: ICONS.scan },
  ];

  // Sidebar target (#appSidebar preferred; falls back to #appNav for backwards compatibility)
  const sidebar = document.getElementById('appSidebar');
  const topbar = document.getElementById('appTopbar');

  if (sidebar) {
    sidebar.className = `studio-sidebar no-print ${collapsed ? 'collapsed' : ''}`;
    sidebar.innerHTML = `
      <a class="studio-brand" href="/repo.html">
        <span class="q-logo">Q</span>
        <span class="brand-text">Quiver Studio</span>
      </a>

      <div class="studio-user-row" title="${esc(uname)}">
        <span class="studio-avatar">${esc(initial)}</span>
        <span class="user-name-text" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(uname)}</span>
      </div>

      <button id="sidebarNewSubjectBtn" type="button" class="studio-cta-nav" title="New Subject">
        <span class="studio-cta-plus">${ICONS.plus}</span>
        <span class="nav-label">New Subject</span>
      </button>

      <nav class="studio-nav-list" aria-label="Primary">
        ${links
          .map(
            (l) => `
          <a class="studio-nav-item ${l.id === activePage ? 'active' : ''}" href="${l.href}" title="${esc(l.label)}">
            ${l.icon}
            <span class="nav-label">${esc(l.label)}</span>
          </a>`
          )
          .join('')}
      </nav>

      <div class="studio-sidebar-foot">
        ${
          user
            ? `<button id="navSignOutBtn" type="button" class="studio-nav-item" style="border:none;background:none;width:100%;text-align:left;" title="Sign out">
                 ${ICONS.logout}
                 <span class="nav-label">Sign out</span>
               </button>`
            : `<a class="studio-nav-item" href="/login.html" title="Log in">
                 <span class="nav-label">Log in</span>
               </a>`
        }
        <button id="sidebarCollapseBtn" type="button" class="studio-nav-item" style="border:none;background:none;width:100%;text-align:left;" title="Hide sidebar">
          ${ICONS.collapse}
          <span class="nav-label">Hide sidebar</span>
        </button>
      </div>
    `;

    document.getElementById('sidebarCollapseBtn')?.addEventListener('click', () => {
      const next = !sidebar.classList.contains('collapsed');
      sidebar.classList.toggle('collapsed', next);
      localStorage.setItem('quiver_sidebar_collapsed', next ? '1' : '0');
    });

    document.getElementById('sidebarNewSubjectBtn')?.addEventListener('click', () => {
      if (typeof opts.onNewSubject === 'function') {
        opts.onNewSubject();
      } else {
        const trigger = document.getElementById('newSubjectBtn');
        if (trigger) trigger.click();
        else window.location.href = '/repo.html?create=subject';
      }
    });

    document.getElementById('navSignOutBtn')?.addEventListener('click', () => signOut());
  }

  if (topbar) {
    topbar.className = 'studio-topbar no-print';
    topbar.innerHTML = `
      <div class="studio-search-wrap">
        ${ICONS.search}
        <input id="globalStudioSearch" class="studio-search-input" type="search" placeholder="${esc(opts.searchPlaceholder || 'Search subjects, quizzes, sources...')}" />
      </div>
      <div class="studio-topbar-right">
        ${
          user
            ? `<span class="badge">${esc(uname)}</span>`
            : `<a class="btn btn-sm" href="/login.html">Log in</a><a class="btn btn-primary btn-sm" href="/signup.html">Sign up</a>`
        }
      </div>
    `;
    const searchEl = document.getElementById('globalStudioSearch');
    if (searchEl && typeof opts.onSearch === 'function') {
      searchEl.addEventListener('input', (e) => opts.onSearch(e.target.value));
    }
  }

  // Fallback for pages still using #appNav
  const legacyNav = document.getElementById('appNav');
  if (legacyNav && !sidebar) {
    legacyNav.className = 'q-nav no-print';
    legacyNav.innerHTML = `
      <a class="q-nav-brand" href="/repo.html">
        <span class="q-logo">Q</span>
        <span>Quiver Studio</span>
      </a>
      <nav class="q-nav-links" aria-label="Primary">
        ${links
          .map(
            (l) =>
              `<a class="q-nav-link ${l.id === activePage ? 'active' : ''}" href="${l.href}">${esc(l.label)}</a>`
          )
          .join('')}
      </nav>
      <div style="display:flex;align-items:center;gap:10px;">
        ${
          user
            ? `<span class="badge">${esc(uname)}</span>
               <button id="navSignOutBtn" type="button" class="icon-btn btn-sm">Sign out</button>`
            : `<a class="btn btn-sm" href="/login.html">Log in</a>
               <a class="btn btn-primary btn-sm" href="/signup.html">Sign up</a>`
        }
      </div>
    `;
    document.getElementById('navSignOutBtn')?.addEventListener('click', () => signOut());
  }
}
