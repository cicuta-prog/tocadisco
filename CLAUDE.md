# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Ejecutar el proyecto

No hay build ni dependencias. Servir con un servidor HTTP local (requerido por OAuth):

```bash
python3 -m http.server 8080
# Abrir: http://127.0.0.1:8080
```

El Redirect URI de Spotify está hardcodeado a `http://127.0.0.1:8080`. No usar `localhost` ni otro puerto.

## Configuración de Spotify

El `CLIENT_ID` de Spotify vive en `config.js`. La app en el Spotify Developer Dashboard debe tener `http://127.0.0.1:8080` como Redirect URI autorizado.

## Arquitectura

**5 archivos estáticos**, sin framework, sin build:

- `config.js` — constante global `SPOTIFY_CONFIG` con `CLIENT_ID`, `REDIRECT_URI` y `SCOPES`
- `auth.js` — módulo `Auth` (IIFE). Maneja OAuth 2.0 PKCE sin backend: genera code_verifier/challenge, redirige a Spotify, intercambia el code por token, y guarda access/refresh tokens en `localStorage`
- `player.js` — clase `TurntablePlayer`. Punto de entrada principal. Inicializa el Spotify Web Playback SDK, maneja estado de reproducción, animaciones del tocadisco y búsqueda
- `style.css` — todos los estilos: gabinete con veta de madera, vinilo con surcos via `repeating-radial-gradient`, animaciones CSS
- `index.html` — estructura DOM. Define todos los IDs que `TurntablePlayer` referencia en `this.dom`

## Flujo de autenticación

1. `TurntablePlayer.init()` llama `Auth.handleCallback()` si hay `?code=` en la URL
2. Si no hay token válido → muestra `#login-overlay`
3. Click en `#btn-login` → `Auth.login()` redirige a Spotify
4. Spotify redirige de vuelta con `?code=` → `Auth.handleCallback()` intercambia por token y limpia la URL
5. `Auth.getValidToken()` refresca automáticamente el token si está expirado

## Animaciones del tocadisco

**Disco girando**: CSS `@keyframes vinyl-spin` (0→360deg, sentido horario). Controlado por la clase `.spinning` en `#record` via `animation-play-state`. La portada del álbum gira con el disco (sin contra-rotación).

**Brazo tonearm**: Pivote en `#tonearm-pivot` (upper-right del plato). Toda la lógica de ángulos está en las constantes estáticas de `TurntablePlayer`:
- `ARM_REST_ANGLE` — reposo, púa sobre borde exterior del disco
- `ARM_OUTER_ANGLE` — inicio de reproducción (groove exterior)
- `ARM_INNER_ANGLE` — fin de pista (groove interior)

La transición REST→OUTER usa `transition: transform 1.2s` (CSS). Durante reproducción, la clase `.tracking` en `#tonearm` elimina esa transición y un loop `requestAnimationFrame` mueve el brazo con `_progressToAngle(progress)`.

**Sincronización de posición**: El Spotify SDK no emite eventos continuos de tiempo. Se usa `setInterval` de 500ms (`_startStatePoll`) para obtener `getCurrentState()`, y se interpola entre polls con `Date.now() - _lastPollTime` dentro del loop rAF.

## Geometría del tonearm

El pivote está en `top: 10px; right: -40px` del `#platter-area` (400×400px). Centro del pivote ≈ (425, 25) en coordenadas del platter-area. El brazo mide 240px. Los ángulos (en grados, clockwise desde horizontal-derecha) se calcularon para que la punta del brazo quede:
- 94° → ~218px del centro del disco (fuera del borde, reposo)
- 102° → ~184px del centro (groove exterior)
- 127° → ~80px del centro (groove interior)

Si se modifica el tamaño del disco (`--record-size` en CSS) o la posición del pivote, los ángulos deben recalcularse.
