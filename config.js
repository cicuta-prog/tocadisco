// ── CONFIGURACIÓN DE SPOTIFY ──────────────────────────────────────────────
// 1. Ve a https://developer.spotify.com/dashboard
// 2. Crea una app y copia tu Client ID aquí
// 3. En la app de Spotify, agrega este Redirect URI: http://127.0.0.1:8080
// 4. Para ejecutar: python3 -m http.server 8080  (en este directorio)

const SPOTIFY_CONFIG = {
  CLIENT_ID:    'c4332aa9857342968a967b4afbab89eb',
  REDIRECT_URI: 'http://127.0.0.1:8080',
  SCOPES: [
    'streaming',
    'user-read-email',
    'user-read-private',
    'user-read-playback-state',
    'user-modify-playback-state',
  ].join(' '),
};
