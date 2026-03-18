// ── TURNTABLE PLAYER — Spotify Web Playback SDK + Web API ─────────────────

class TurntablePlayer {

  // ── Constantes ────────────────────────────────────────────────────────
  static ARM_REST_ANGLE  =  94;   // grados: reposo sobre borde exterior del disco
  static ARM_OUTER_ANGLE = 102;   // grados: aguja en groove exterior (inicio reproducción)
  static ARM_INNER_ANGLE = 127;   // grados: aguja en groove interior (fin de pista)
  static ARM_LOWER_DELAY =  500;  // ms de delay antes de bajar el brazo
  static STATE_POLL_MS   =  500;  // ms entre polls de getCurrentState()

  constructor() {
    this.deviceId       = null;
    this.sdkPlayer      = null;
    this.isPlaying      = false;
    this.currentTrack   = null;
    this.currentState   = null;

    // Para interpolar la posición entre polls
    this._lastKnownPosition = 0;
    this._lastPollTime      = 0;
    this._duration          = 0;

    this._armRafId          = null;
    this._statePollId       = null;
    this._lowerArmTimer     = null;
    this._isScrubbing       = false;
    this._searchTimeout     = null;
    this.shuffleEnabled     = false;

    // Referencias DOM
    this.dom = {
      record:       document.getElementById('record'),
      albumArt:     document.getElementById('album-art'),
      tonearm:      document.getElementById('tonearm'),
      btnPlay:      document.getElementById('btn-play'),
      btnPrev:      document.getElementById('btn-prev'),
      btnNext:      document.getElementById('btn-next'),
      progressBar:  document.getElementById('progress-bar'),
      volumeBar:    document.getElementById('volume-bar'),
      timeCurrent:  document.getElementById('time-current'),
      timeTotal:    document.getElementById('time-total'),
      trackTitle:   document.getElementById('track-title'),
      trackArtist:  document.getElementById('track-artist'),
      searchInput:  document.getElementById('search-input'),
      searchResults:document.getElementById('search-results'),
      loginOverlay: document.getElementById('login-overlay'),
      btnLogin:     document.getElementById('btn-login'),
      btnLogout:    document.getElementById('btn-logout'),
      btnShuffle:   document.getElementById('btn-shuffle'),
      statusMsg:    document.getElementById('status-msg'),
    };

    this._bindEvents();
  }

  // ── Inicialización ────────────────────────────────────────────────────

  async init() {
    // Manejar callback de OAuth si hay ?code= en la URL
    const hasCode = new URLSearchParams(window.location.search).has('code');
    if (hasCode) {
      this._setStatus('Conectando con Spotify...');
      const ok = await Auth.handleCallback();
      if (!ok) {
        this._setStatus('Error al autenticar. Intenta de nuevo.');
        this._showLogin();
        return;
      }
    }

    const token = await Auth.getValidToken();
    if (!token) {
      this._showLogin();
      return;
    }

    this._hideLogin();
    this._initSDK(token);
  }

  _initSDK(token) {
    this._setStatus('Iniciando reproductor...');

    window.onSpotifyWebPlaybackSDKReady = () => {
      this.sdkPlayer = new Spotify.Player({
        name: 'Tocadisco',
        getOAuthToken: async cb => {
          const t = await Auth.getValidToken();
          cb(t);
        },
        volume: parseFloat(this.dom.volumeBar.value),
      });

      // Eventos del SDK
      this.sdkPlayer.addListener('ready', ({ device_id }) => {
        this.deviceId = device_id;
        this._setStatus('');
        this._startStatePoll();
      });

      this.sdkPlayer.addListener('not_ready', ({ device_id }) => {
        this._setStatus('Reproductor desconectado');
      });

      this.sdkPlayer.addListener('player_state_changed', state => {
        this._onStateChange(state);
      });

      this.sdkPlayer.addListener('initialization_error', ({ message }) => {
        this._setStatus('Error de inicialización: ' + message);
      });

      this.sdkPlayer.addListener('authentication_error', ({ message }) => {
        this._setStatus('Error de autenticación');
        this._showLogin();
      });

      this.sdkPlayer.addListener('account_error', ({ message }) => {
        this._setStatus('Se requiere Spotify Premium para reproducir');
      });

      this.sdkPlayer.connect();
    };

    // Cargar el SDK de Spotify (si no está ya cargado)
    if (!document.getElementById('spotify-sdk')) {
      const script = document.createElement('script');
      script.id  = 'spotify-sdk';
      script.src = 'https://sdk.scdn.co/spotify-player.js';
      document.head.appendChild(script);
    } else if (window.Spotify) {
      // SDK ya cargado, llamar el callback manualmente
      window.onSpotifyWebPlaybackSDKReady();
    }
  }

  // ── Estado de Spotify ─────────────────────────────────────────────────

  _onStateChange(state) {
    if (!state) return;

    this.currentState       = state;
    this._duration          = state.duration;
    this._lastKnownPosition = state.position;
    this._lastPollTime      = Date.now();

    const track = state.track_window?.current_track;
    const wasPaused = !this.isPlaying;
    this.isPlaying = !state.paused;

    // Sincronizar estado de shuffle
    if (typeof state.shuffle === 'boolean' && state.shuffle !== this.shuffleEnabled) {
      this.shuffleEnabled = state.shuffle;
      this.dom.btnShuffle.classList.toggle('active', this.shuffleEnabled);
    }

    // Actualizar portada, título, artista
    if (track && track.id !== this.currentTrack?.id) {
      this.currentTrack = track;
      this._updateTrackInfo(track);
    }

    // Sincronizar animaciones
    if (this.isPlaying) {
      this._startSpin();
      if (wasPaused) {
        clearTimeout(this._lowerArmTimer);
        this._lowerArmTimer = setTimeout(() => this._startArmTracking(), TurntablePlayer.ARM_LOWER_DELAY);
      }
      this.dom.btnPlay.innerHTML = '&#9646;&#9646;';
    } else {
      this._stopSpin();
      this._stopArmTracking();
      this._liftArm();
      this.dom.btnPlay.innerHTML = '&#9654;';
    }

    // Actualizar tiempo total
    if (this._duration) {
      this.dom.timeTotal.textContent = this._formatTime(this._duration / 1000);
    }

    // Actualizar barra de progreso
    if (!this._isScrubbing && this._duration) {
      const pct = (this._lastKnownPosition / this._duration) * 100;
      this._setProgressFill(pct);
      this.dom.progressBar.value = pct;
      this.dom.timeCurrent.textContent = this._formatTime(this._lastKnownPosition / 1000);
    }
  }

  _startStatePoll() {
    // Poll cada 500ms para tener posición actualizada (el SDK no emite timeupdate)
    this._statePollId = setInterval(async () => {
      if (!this.sdkPlayer) return;
      const state = await this.sdkPlayer.getCurrentState();
      if (state) this._onStateChange(state);
    }, TurntablePlayer.STATE_POLL_MS);
  }

  // ── Información del track ─────────────────────────────────────────────

  _updateTrackInfo(track) {
    this.dom.trackTitle.textContent  = track.name;
    this.dom.trackArtist.textContent = track.artists?.map(a => a.name).join(', ') || '';

    const imgUrl = track.album?.images?.[0]?.url;
    this.dom.albumArt.src = imgUrl || this._generateColorArt(track.name);
  }

  // ── Controles de reproducción ─────────────────────────────────────────

  async togglePlay() {
    if (!this.sdkPlayer) return;
    await this.sdkPlayer.togglePlay();
  }

  async prevTrack() {
    if (!this.deviceId) return;
    const token = await Auth.getValidToken();
    await fetch(`https://api.spotify.com/v1/me/player/previous?device_id=${this.deviceId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  async nextTrack() {
    if (!this.deviceId) return;
    const token = await Auth.getValidToken();
    await fetch(`https://api.spotify.com/v1/me/player/next?device_id=${this.deviceId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  async toggleShuffle() {
    if (!this.deviceId) return;
    const token = await Auth.getValidToken();
    const newState = !this.shuffleEnabled;
    await fetch(`https://api.spotify.com/v1/me/player/shuffle?state=${newState}&device_id=${this.deviceId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
    });
    this.shuffleEnabled = newState;
    this.dom.btnShuffle.classList.toggle('active', newState);
  }

  async playUri(uri) {
    if (!this.deviceId) return;
    const token = await Auth.getValidToken();
    await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${this.deviceId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ uris: [uri] }),
    });
  }

  async seekTo(positionMs) {
    if (!this.sdkPlayer) return;
    await this.sdkPlayer.seek(positionMs);
  }

  async setVolume(value) {
    if (!this.sdkPlayer) return;
    await this.sdkPlayer.setVolume(value);
  }

  // ── Búsqueda de Spotify ────────────────────────────────────────────────

  async search(query) {
    if (!query.trim()) {
      this._clearResults();
      return;
    }

    const token = await Auth.getValidToken();
    if (!token) return;

    try {
      const res = await fetch(
        `https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=track&limit=8`,
        { headers: { Authorization: `Bearer ${token}` } }
      );

      if (!res.ok) return;
      const data = await res.json();
      this._renderResults(data.tracks?.items || []);
    } catch (err) {
      console.error('Search error:', err);
    }
  }

  _renderResults(tracks) {
    this.dom.searchResults.innerHTML = '';

    if (!tracks.length) {
      this.dom.searchResults.classList.remove('visible');
      return;
    }

    tracks.forEach(track => {
      const img = track.album?.images?.[2]?.url || '';
      const li  = document.createElement('li');
      li.className = 'search-result-item';
      li.innerHTML = `
        <img src="${img}" alt="" onerror="this.style.display='none'">
        <div class="result-info">
          <span class="result-title">${this._escapeHtml(track.name)}</span>
          <span class="result-artist">${this._escapeHtml(track.artists?.map(a => a.name).join(', ') || '')}</span>
        </div>
      `;
      li.addEventListener('click', () => {
        this.playUri(track.uri);
        this._clearResults();
        this.dom.searchInput.value = '';
      });
      this.dom.searchResults.appendChild(li);
    });

    this.dom.searchResults.classList.add('visible');
  }

  _clearResults() {
    this.dom.searchResults.innerHTML = '';
    this.dom.searchResults.classList.remove('visible');
  }

  // ── Spin del disco ────────────────────────────────────────────────────

  _startSpin() {
    this.dom.record.classList.add('spinning');
  }

  _stopSpin() {
    this.dom.record.classList.remove('spinning');
  }

  // ── Tonearm ───────────────────────────────────────────────────────────

  _progressToAngle(progress) {
    const { ARM_OUTER_ANGLE: outer, ARM_INNER_ANGLE: inner } = TurntablePlayer;
    return outer + progress * (inner - outer);
  }

  _lowerArm() {
    const progress = this._duration > 0 ? this._lastKnownPosition / this._duration : 0;
    const angle    = this._progressToAngle(progress);
    this.dom.tonearm.classList.remove('tracking');
    this.dom.tonearm.style.transform = `rotate(${angle}deg)`;
  }

  _liftArm() {
    this.dom.tonearm.classList.remove('tracking');
    this.dom.tonearm.style.transform = `rotate(${TurntablePlayer.ARM_REST_ANGLE}deg)`;
  }

  _startArmTracking() {
    this._stopArmTracking();
    this._lowerArm();

    // Pequeña espera para que la transición de bajada termine antes de trackear
    setTimeout(() => {
      this.dom.tonearm.classList.add('tracking');

      const tick = () => {
        if (!this.isPlaying) return;

        // Interpolamos la posición entre polls para suavidad
        const elapsed = Date.now() - this._lastPollTime;
        const estimated = this._lastKnownPosition + elapsed;
        const clamped   = Math.min(estimated, this._duration || estimated);

        if (this._duration > 0 && !this._isScrubbing) {
          const progress = clamped / this._duration;
          const angle    = this._progressToAngle(progress);
          this.dom.tonearm.style.transform = `rotate(${angle}deg)`;

          // Actualizar barra de progreso y tiempo con interpolación suave
          const pct = progress * 100;
          this._setProgressFill(pct);
          this.dom.progressBar.value = pct;
          this.dom.timeCurrent.textContent = this._formatTime(clamped / 1000);
        }

        this._armRafId = requestAnimationFrame(tick);
      };

      this._armRafId = requestAnimationFrame(tick);
    }, 1300); // esperar que termine la transición CSS del brazo bajando
  }

  _stopArmTracking() {
    if (this._armRafId !== null) {
      cancelAnimationFrame(this._armRafId);
      this._armRafId = null;
    }
    this.dom.tonearm.classList.remove('tracking');
  }

  // ── Login / Logout ────────────────────────────────────────────────────

  _showLogin() {
    this.dom.loginOverlay.classList.remove('hidden');
  }

  _hideLogin() {
    this.dom.loginOverlay.classList.add('hidden');
  }

  _logout() {
    if (this.sdkPlayer) this.sdkPlayer.disconnect();
    clearInterval(this._statePollId);
    Auth.clearTokens();
    this._showLogin();
    this._stopSpin();
    this._liftArm();
  }

  // ── Event Binding ─────────────────────────────────────────────────────

  _bindEvents() {
    // Autenticación
    this.dom.btnLogin.addEventListener('click', () => Auth.login());
    this.dom.btnLogout.addEventListener('click', () => this._logout());

    // Transporte
    this.dom.btnShuffle.addEventListener('click', () => this.toggleShuffle());
    this.dom.btnPlay.addEventListener('click', () => this.togglePlay());
    this.dom.btnPrev.addEventListener('click', () => this.prevTrack());
    this.dom.btnNext.addEventListener('click', () => this.nextTrack());

    // Progreso — scrubber
    this.dom.progressBar.addEventListener('mousedown', () => {
      this._isScrubbing = true;
      this._stopArmTracking();
    });
    this.dom.progressBar.addEventListener('touchstart', () => {
      this._isScrubbing = true;
      this._stopArmTracking();
    }, { passive: true });
    this.dom.progressBar.addEventListener('input', e => {
      const pct = parseFloat(e.target.value) / 100;
      this._setProgressFill(parseFloat(e.target.value));
      if (this._duration) {
        const angle = this._progressToAngle(pct);
        this.dom.tonearm.style.transform = `rotate(${angle}deg)`;
        this.dom.timeCurrent.textContent = this._formatTime((pct * this._duration) / 1000);
      }
    });
    this.dom.progressBar.addEventListener('mouseup', e => {
      const pct = parseFloat(e.target.value) / 100;
      if (this._duration) this.seekTo(Math.floor(pct * this._duration));
      this._isScrubbing = false;
      if (this.isPlaying) this._startArmTracking();
    });
    this.dom.progressBar.addEventListener('touchend', e => {
      const pct = parseFloat(this.dom.progressBar.value) / 100;
      if (this._duration) this.seekTo(Math.floor(pct * this._duration));
      this._isScrubbing = false;
      if (this.isPlaying) this._startArmTracking();
    });

    // Volumen
    this.dom.volumeBar.addEventListener('input', e => {
      this.setVolume(parseFloat(e.target.value));
    });

    // Búsqueda
    this.dom.searchInput.addEventListener('input', e => {
      clearTimeout(this._searchTimeout);
      this._searchTimeout = setTimeout(() => this.search(e.target.value), 350);
    });
    this.dom.searchInput.addEventListener('focus', () => {
      if (this.dom.searchResults.children.length > 0) {
        this.dom.searchResults.classList.add('visible');
      }
    });
    document.addEventListener('click', e => {
      if (!e.target.closest('#search-wrapper')) this._clearResults();
    });

    // Atajos de teclado
    document.addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT') return;
      switch (e.code) {
        case 'Space':      e.preventDefault(); this.togglePlay(); break;
        case 'ArrowRight': e.preventDefault(); this.seekTo((this._lastKnownPosition || 0) + 5000); break;
        case 'ArrowLeft':  e.preventDefault(); this.seekTo(Math.max((this._lastKnownPosition || 0) - 5000, 0)); break;
        case 'ArrowUp': {
          e.preventDefault();
          const v = Math.min(parseFloat(this.dom.volumeBar.value) + 0.1, 1);
          this.dom.volumeBar.value = v;
          this.setVolume(v);
          break;
        }
        case 'ArrowDown': {
          e.preventDefault();
          const v = Math.max(parseFloat(this.dom.volumeBar.value) - 0.1, 0);
          this.dom.volumeBar.value = v;
          this.setVolume(v);
          break;
        }
      }
    });
  }

  // ── Utilidades ────────────────────────────────────────────────────────

  _setProgressFill(pct) {
    this.dom.progressBar.style.backgroundSize = `${Math.min(pct, 100)}% 100%`;
  }

  _formatTime(seconds) {
    if (!isFinite(seconds) || isNaN(seconds)) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }

  _generateColorArt(title) {
    const hue = (title.charCodeAt(0) * 37) % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140"><defs><radialGradient id="g"><stop offset="0%" stop-color="hsl(${hue},60%,55%)"/><stop offset="100%" stop-color="hsl(${hue},40%,25%)"/></radialGradient></defs><circle cx="70" cy="70" r="70" fill="url(#g)"/></svg>`;
    return `data:image/svg+xml;base64,${btoa(svg)}`;
  }

  _escapeHtml(str) {
    return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  _setStatus(msg) {
    this.dom.statusMsg.textContent = msg;
    this.dom.statusMsg.style.display = msg ? 'block' : 'none';
  }
}

// ── Bootstrap ──────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  window.turntable = new TurntablePlayer();
  window.turntable.init();
});
