import { enableOfflineMode, getSupabase, getUser, usernameToEmail, logFeatureEvent } from '../supabase.js';
import { getParam, registerOfflineServiceWorker, toast } from '../ui.js';

registerOfflineServiceWorker();
document.getElementById('continueOfflineBtn')?.addEventListener('click', () => {
  enableOfflineMode();
  window.location.replace('/repo.html');
});

const card = document.querySelector('[data-auth-mode]');
const mode = card?.dataset.authMode || 'login';
const form = document.getElementById('authForm');
const errEl = document.getElementById('authError');
const idInput = document.getElementById('authIdentifier');
const pwInput = document.getElementById('authPassword');
const nameInput = document.getElementById('authDisplayName');
const submitBtn = document.getElementById('authSubmitBtn');

function showError(msg) {
  if (!errEl) return;
  errEl.textContent = msg;
  errEl.classList.remove('hidden');
}

function clearError() {
  if (!errEl) return;
  errEl.textContent = '';
  errEl.classList.add('hidden');
}

function getSafeNext() {
  const next = getParam('next');
  if (next && next.startsWith('/') && !next.startsWith('//')) {
    return next;
  }
  return '/repo.html';
}

// Redirect immediately if already signed in
(async () => {
  try {
    const existing = await getUser();
    if (existing) {
      window.location.replace(getSafeNext());
    }
  } catch {
    // Allow form interaction if session check fails
  }
})();

form?.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearError();

  const rawId = String(idInput?.value || '').trim();
  const password = String(pwInput?.value || '');
  const displayName = String(nameInput?.value || '').trim();

  if (!rawId) {
    showError('Please enter a username or email.');
    return;
  }
  if (mode === 'signup' && password.length < 6) {
    showError('Password must be at least 6 characters.');
    return;
  }

  const email = usernameToEmail(rawId);
  const usernameSlug = rawId.includes('@') ? rawId.split('@')[0] : rawId;

  submitBtn.disabled = true;
  const origLabel = submitBtn.textContent;
  submitBtn.textContent = mode === 'signup' ? 'Creating account...' : 'Logging in...';

  try {
    const supabase = await getSupabase();

    if (mode === 'signup') {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            username: usernameSlug,
            full_name: displayName || usernameSlug,
          },
        },
      });
      if (error) throw error;

      // Ensure profile display_name is synced if session is active immediately
      if (data?.user && data?.session) {
        await supabase
          .from('profiles')
          .update({ display_name: displayName || usernameSlug })
          .eq('id', data.user.id);
        await logFeatureEvent('auth_signup', null, { method: rawId.includes('@') ? 'email' : 'username' });
        toast('Account created!', 'success');
        window.location.replace(getSafeNext());
        return;
      }

      toast('Account created! You can now log in.', 'success');
      window.location.replace('/login.html');
      return;
    }

    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;

    await logFeatureEvent('auth_login', null, { method: rawId.includes('@') ? 'email' : 'username' });
    window.location.replace(getSafeNext());
  } catch (err) {
    showError(err?.message || 'Authentication failed.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = origLabel;
  }
});
