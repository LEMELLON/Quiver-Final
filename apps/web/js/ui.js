import { displayUsername, isOfflineMode, signOut } from './supabase.js';

let swRegistered = false;
export function registerOfflineServiceWorker() {
  if (swRegistered || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!window.isSecureContext && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') return;
  swRegistered = true;
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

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
const modalDismissHandlers = new Map();
let escModalListenerBound = false;

export function setModalDismissHandler(id, handler) {
  if (!id) return;
  if (typeof handler === 'function') {
    modalDismissHandlers.set(id, handler);
  } else {
    modalDismissHandlers.delete(id);
  }
}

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
    const handler = modalDismissHandlers.get(topId);
    if (typeof handler === 'function') {
      handler();
    } else {
      closeModal(topId);
    }
  });
}

export function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;

  ensureEscModalListener();

  if (!boundModals.has(el)) {
    boundModals.add(el);
    el.addEventListener('click', (e) => {
      if (e.target === el) {
        const handler = modalDismissHandlers.get(id);
        if (typeof handler === 'function') {
          handler();
        } else {
          closeModal(id);
        }
      }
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

export function showConfirmDialog({
  title = 'Confirm',
  message = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = true,
} = {}) {
  return new Promise((resolve) => {
    let modal = document.getElementById('quiverConfirmModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'quiverConfirmModal';
      modal.className = 'modal-backdrop hidden';
      modal.setAttribute('role', 'alertdialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'quiverConfirmTitle');
      modal.style.zIndex = '2100';
      modal.innerHTML = `
        <div class="modal-box" style="max-width:420px;">
          <div class="modal-header">
            <h3 id="quiverConfirmTitle" class="modal-title"></h3>
          </div>
          <p id="quiverConfirmMsg" class="text-mute" style="margin:0 0 16px;font-size:0.86rem;line-height:1.5;white-space:pre-line;"></p>
          <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;">
            <button id="quiverConfirmCancelBtn" type="button" class="btn btn-ghost btn-sm"></button>
            <button id="quiverConfirmOkBtn" type="button" class="btn btn-sm"></button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
    }

    const titleEl = document.getElementById('quiverConfirmTitle');
    const msgEl = document.getElementById('quiverConfirmMsg');
    const cancelBtn = document.getElementById('quiverConfirmCancelBtn');
    const okBtn = document.getElementById('quiverConfirmOkBtn');

    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    if (cancelBtn) cancelBtn.textContent = cancelLabel;
    if (okBtn) {
      okBtn.textContent = confirmLabel;
      okBtn.className = `btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}`;
    }

    let settled = false;
    const cleanup = () => {
      modal.classList.add('hidden');
      cancelBtn?.removeEventListener('click', onCancel);
      okBtn?.removeEventListener('click', onOk);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKeydown, true);
    };
    const finish = (val) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };
    const onCancel = () => finish(false);
    const onOk = () => finish(true);
    const onBackdrop = (e) => {
      if (e.target === modal) finish(false);
    };
    const onKeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      } else if (e.key === 'Enter' && document.activeElement !== cancelBtn) {
        e.preventDefault();
        e.stopPropagation();
        finish(true);
      }
    };

    cancelBtn?.addEventListener('click', onCancel);
    okBtn?.addEventListener('click', onOk);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKeydown, true);
    modal.classList.remove('hidden');
    okBtn?.focus();
  });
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
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
  collapse: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="m14 9-3 3 3 3"/></svg>`,
  logout: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
};

export function renderNav(activePage, user, opts = {}) {
  registerOfflineServiceWorker();
  const offline = isOfflineMode();
  const uname = offline ? 'Offline Studio' : user ? displayUsername(user) : 'Guest';
  const initial = (uname[0] || 'Q').toUpperCase();
  const collapsed = localStorage.getItem('quiver_sidebar_collapsed') === '1';

  const links = [
    { id: 'repo', label: 'Home', href: '/repo.html', icon: ICONS.home },
    { id: 'taker', label: 'Quiz Taker', href: '/taker.html', icon: ICONS.taker },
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
            ? `<button id="navSignOutBtn" type="button" class="studio-nav-item" style="border:none;background:none;width:100%;text-align:left;" title="${offline ? 'Switch to Online / Log In' : 'Sign out'}">
                 ${ICONS.logout}
                 <span class="nav-label">${offline ? 'Switch to Online' : 'Sign out'}</span>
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
        ${offline ? `<span class="badge" style="background:rgba(245,158,11,0.16);border-color:rgba(245,158,11,0.45);color:#fbbf24;">Offline Mode</span>` : ''}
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
