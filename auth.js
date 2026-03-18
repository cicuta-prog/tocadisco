// ── OAUTH 2.0 PKCE FLOW ───────────────────────────────────────────────────
// Sin backend: todo corre en el navegador con PKCE para mayor seguridad.

const Auth = (() => {
  const STORAGE_KEYS = {
    ACCESS_TOKEN:  'sp_access_token',
    REFRESH_TOKEN: 'sp_refresh_token',
    EXPIRES_AT:    'sp_expires_at',
    CODE_VERIFIER: 'sp_code_verifier',
  };

  // ── Utilidades criptográficas PKCE ────────────────────────────────────

  function _generateRandomString(length) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    const array = new Uint8Array(length);
    crypto.getRandomValues(array);
    return Array.from(array, b => chars[b % chars.length]).join('');
  }

  async function _sha256(plain) {
    const encoder = new TextEncoder();
    const data = encoder.encode(plain);
    return crypto.subtle.digest('SHA-256', data);
  }

  function _base64urlEncode(buffer) {
    const bytes = new Uint8Array(buffer);
    let str = '';
    for (const b of bytes) str += String.fromCharCode(b);
    return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function _generateChallenge(verifier) {
    const hash = await _sha256(verifier);
    return _base64urlEncode(hash);
  }

  // ── Token storage ─────────────────────────────────────────────────────

  function saveToken(data) {
    const expiresAt = Date.now() + (data.expires_in - 60) * 1000; // -60s de margen
    localStorage.setItem(STORAGE_KEYS.ACCESS_TOKEN,  data.access_token);
    localStorage.setItem(STORAGE_KEYS.EXPIRES_AT,    String(expiresAt));
    if (data.refresh_token) {
      localStorage.setItem(STORAGE_KEYS.REFRESH_TOKEN, data.refresh_token);
    }
  }

  function getToken() {
    return localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN);
  }

  function isTokenExpired() {
    const expiresAt = parseInt(localStorage.getItem(STORAGE_KEYS.EXPIRES_AT) || '0', 10);
    return Date.now() >= expiresAt;
  }

  function getRefreshToken() {
    return localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
  }

  function clearTokens() {
    Object.values(STORAGE_KEYS).forEach(k => localStorage.removeItem(k));
  }

  // ── Login → redirige a Spotify ────────────────────────────────────────

  async function login() {
    const verifier   = _generateRandomString(128);
    const challenge  = await _generateChallenge(verifier);

    localStorage.setItem(STORAGE_KEYS.CODE_VERIFIER, verifier);

    const params = new URLSearchParams({
      client_id:             SPOTIFY_CONFIG.CLIENT_ID,
      response_type:         'code',
      redirect_uri:          SPOTIFY_CONFIG.REDIRECT_URI,
      scope:                 SPOTIFY_CONFIG.SCOPES,
      code_challenge_method: 'S256',
      code_challenge:        challenge,
    });

    window.location.href = `https://accounts.spotify.com/authorize?${params}`;
  }

  // ── Callback → intercambia code por token ─────────────────────────────

  async function handleCallback() {
    const params   = new URLSearchParams(window.location.search);
    const code     = params.get('code');
    const error    = params.get('error');

    if (error || !code) return false;

    const verifier = localStorage.getItem(STORAGE_KEYS.CODE_VERIFIER);
    if (!verifier) return false;

    try {
      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type:    'authorization_code',
          code,
          redirect_uri:  SPOTIFY_CONFIG.REDIRECT_URI,
          client_id:     SPOTIFY_CONFIG.CLIENT_ID,
          code_verifier: verifier,
        }),
      });

      if (!res.ok) throw new Error('Token exchange failed');

      const data = await res.json();
      saveToken(data);
      localStorage.removeItem(STORAGE_KEYS.CODE_VERIFIER);

      // Limpiar el código de la URL sin recargar la página
      window.history.replaceState({}, '', window.location.pathname);
      return true;
    } catch (err) {
      console.error('Auth callback error:', err);
      return false;
    }
  }

  // ── Refresh token ─────────────────────────────────────────────────────

  async function refreshToken() {
    const refresh = getRefreshToken();
    if (!refresh) { clearTokens(); return false; }

    try {
      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type:    'refresh_token',
          refresh_token: refresh,
          client_id:     SPOTIFY_CONFIG.CLIENT_ID,
        }),
      });

      if (!res.ok) throw new Error('Refresh failed');

      const data = await res.json();
      saveToken(data);
      return true;
    } catch (err) {
      console.error('Token refresh error:', err);
      clearTokens();
      return false;
    }
  }

  // ── getValidToken: devuelve token válido (refresca si es necesario) ───

  async function getValidToken() {
    if (!getToken()) return null;
    if (isTokenExpired()) {
      const ok = await refreshToken();
      if (!ok) return null;
    }
    return getToken();
  }

  // ── API pública ───────────────────────────────────────────────────────

  return { login, handleCallback, getToken, getValidToken, clearTokens, isTokenExpired };
})();
