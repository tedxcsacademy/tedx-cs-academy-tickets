window.TEDxSupabase = (() => {
  const SUPABASE_URL = 'https://zsidmjgtxsfxbfaciizf.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_VxekKTkN2jgFJkRIQsuBMQ_pd4OhOn7';
  const ADMIN_EMAIL = 'tedxcsacademy@gmail.com';
  const STORAGE_BUCKET = 'tedx-media';

  if (!window.supabase || !window.supabase.createClient) {
    console.error('Supabase JS SDK failed to load.');
  }

  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  });

  const GOOGLE_LOGO_SVG = `
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true" style="display:block;flex-shrink:0;">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
    </svg>
  `;

  function renderGoogleButton(label = 'Continue with Google', id = 'google-signin-btn', redirectPath = null) {
    const arg = redirectPath ? `'${redirectPath}'` : '';
    return `
      <button type="button" id="${id}" class="btn-google-auth" onclick="window.TEDxSupabase.signInWithGoogle(${arg})">
        ${GOOGLE_LOGO_SVG}
        <span>${label}</span>
      </button>
    `;
  }

  async function signInWithGoogle(redirectPath = null) {
    const target = redirectPath
      ? `${window.location.origin}${redirectPath}`
      : `${window.location.origin}${window.location.pathname}${window.location.search}`;
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: target,
        queryParams: {
          prompt: 'select_account'
        }
      }
    });
    if (error) {
      window.TEDxBrand.toast(`Google Sign-In error: ${error.message}`);
    }
  }

  async function signOut() {
    try {
      await client.rpc('release_paise_hold');
    } catch {
      // ignore if RPC not present
    }
    await client.auth.signOut();
    window.location.reload();
  }

  async function getSession() {
    const { data } = await client.auth.getSession();
    return data?.session || null;
  }

  function isAdminUser(user) {
    if (!user || !user.email) return false;
    return user.email.trim().toLowerCase() === ADMIN_EMAIL;
  }

  function generateCode(length = 6) {
    const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    let out = '';
    for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  }

  function calculateAge(dobStr) {
    const dob = new Date(dobStr);
    if (Number.isNaN(dob.getTime())) return 0;
    const now = new Date();
    let age = now.getFullYear() - dob.getFullYear();
    const m = now.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
    return Math.max(0, age);
  }

  function renderNavUserChip(user, containerId = 'nav-user-slot') {
    const el = document.getElementById(containerId);
    if (!el) return;
    const { escapeHtml } = window.TEDxBrand;
    if (!user) {
      el.innerHTML = `
        <button type="button" class="btn-google-nav" onclick="window.TEDxSupabase.signInWithGoogle()">
          ${GOOGLE_LOGO_SVG}
          <span>Sign in</span>
        </button>
      `;
      return;
    }
    const avatar = user.user_metadata?.avatar_url || user.user_metadata?.picture || '';
    const email = user.email || '';
    const adminBtn = isAdminUser(user)
      ? '<a href="/admin" class="nav-link nav-cta" style="padding:7px 13px;font-size:0.8rem;">Admin Dashboard</a>'
      : '';
    el.innerHTML = `
      <div style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;">
        ${adminBtn}
        <div class="nav-user-chip">
          ${avatar ? `<img src="${escapeHtml(avatar)}" alt="" class="nav-user-avatar" referrerpolicy="no-referrer" />` : ''}
          <span class="nav-user-email">${escapeHtml(email)}</span>
          <button type="button" class="copy-btn" onclick="window.TEDxSupabase.signOut()">Sign out</button>
        </div>
      </div>
    `;
  }

  return {
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY,
    ADMIN_EMAIL,
    STORAGE_BUCKET,
    GOOGLE_LOGO_SVG,
    client,
    renderGoogleButton,
    signInWithGoogle,
    signOut,
    getSession,
    isAdminUser,
    generateCode,
    calculateAge,
    renderNavUserChip
  };
})();
