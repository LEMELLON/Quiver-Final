const SUPABASE_CDN_ESM = 'https://esm.sh/@supabase/supabase-js@2';

let configCache = null;
let clientPromise = null;

export async function getConfig() {
  if (configCache) return configCache;
  const res = await fetch('/api/config');
  if (!res.ok) throw new Error('Failed to load Supabase config');
  configCache = await res.json();
  if (!configCache.supabaseUrl || !configCache.supabaseAnonKey) {
    throw new Error('Missing Supabase public config');
  }
  return configCache;
}

export async function getSupabase() {
  if (!clientPromise) {
    clientPromise = Promise.all([
      getConfig(),
      import(/* webpackIgnore: true */ SUPABASE_CDN_ESM),
    ]).then(([cfg, mod]) =>
      mod.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    );
  }
  return clientPromise;
}

export function usernameToEmail(input) {
  const clean = String(input || '').trim();
  if (!clean) return '';
  if (clean.includes('@')) return clean;
  const slug = clean.toLowerCase().replace(/[^a-z0-9._-]/g, '');
  return `${slug || 'user'}@users.quiver.local`;
}

export function displayUsername(user) {
  if (!user) return '';
  const metaName = user.user_metadata?.full_name || user.user_metadata?.username;
  if (metaName) return metaName;
  const email = user.email || '';
  if (email.endsWith('@users.quiver.local')) {
    return email.slice(0, -'@users.quiver.local'.length);
  }
  return email;
}

export async function getUser() {
  const supabase = await getSupabase();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  return session.user;
}

export async function getAccessToken() {
  const supabase = await getSupabase();
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token || null;
}

export async function requireAuth(redirectTo = '/login.html') {
  const user = await getUser();
  if (!user) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.replace(`${redirectTo}?next=${next}`);
    return null;
  }
  return user;
}

export async function signOut() {
  const supabase = await getSupabase();
  await supabase.auth.signOut();
  window.location.href = '/login.html';
}

export async function logFeatureEvent(eventName, subjectId = null, payload = {}) {
  try {
    const supabase = await getSupabase();
    const user = await getUser();
    if (!user) return;
    await supabase.from('feature_event_outbox').insert({
      user_id: user.id,
      subject_id: subjectId || null,
      event_name: String(eventName).slice(0, 60),
      route: window.location.pathname.slice(0, 200),
      payload: payload && typeof payload === 'object' ? payload : {},
    });
  } catch {
    // Telemetry should never interrupt user workflow
  }
}
