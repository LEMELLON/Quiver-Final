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

export function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('hidden');
}

export function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
}

export function formatRelative(iso) {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return '—';
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function renderNav(activePage, user) {
  const target = document.getElementById('appNav');
  if (!target) return;

  const links = [
    { id: 'repo', label: 'Repository', href: '/repo.html' },
    { id: 'maker', label: 'Quiz Maker', href: '/maker.html' },
    { id: 'taker', label: 'Quiz Taker', href: '/taker.html' },
    { id: 'live', label: 'Live Kahoot', href: '/live.html' },
    { id: 'reviewer', label: 'Reviewer', href: '/reviewer.html' },
    { id: 'scan', label: 'Scan QR', href: '/scan.html' },
  ];

  target.className = 'q-nav no-print';
  target.innerHTML = `
    <a class="q-nav-brand" href="/repo.html">
      <span class="q-logo">Q</span>
      <span>Quiver</span>
    </a>
    <nav class="q-nav-links" aria-label="Primary">
      ${links
        .map(
          (l) =>
            `<a class="q-nav-link ${l.id === activePage ? 'active' : ''}" href="${l.href}">${esc(l.label)}</a>`
        )
        .join('')}
    </nav>
    <div class="q-nav-user">
      ${
        user
          ? `<span class="q-user-pill" title="${esc(displayUsername(user))}">${esc(displayUsername(user))}</span>
             <button id="navSignOutBtn" type="button" class="icon-btn btn-sm">Sign out</button>`
          : `<a class="btn btn-sm" href="/login.html">Log in</a>
             <a class="btn btn-primary btn-sm" href="/signup.html">Sign up</a>`
      }
    </div>
  `;

  const outBtn = document.getElementById('navSignOutBtn');
  if (outBtn) {
    outBtn.addEventListener('click', () => signOut());
  }
}
