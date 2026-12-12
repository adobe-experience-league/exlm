/* Shared pieces of the local-preview voice mode: asset loading, the session call, the icon, call hand-off. */
const SESSION_URL = '/api/voice/session';
const LIVEKIT_SCRIPT = 'livekit-client.umd.js';
const STYLES = 'voice.css';

export const ACTIVE = ['connecting', 'listening', 'speaking'];
export const isLocal = () => ['localhost', '127.0.0.1'].includes(window.location.hostname);

export const joined = (segments) =>
  [...segments.values()]
    .map((text) => text.trim())
    .filter(Boolean)
    .join(' ');

let livekitLoaded;

// The vendored LiveKit build is a classic script that defines window.LivekitClient; load it once, on first use.
export function loadLivekit() {
  if (!livekitLoaded) {
    livekitLoaded = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL(LIVEKIT_SCRIPT, import.meta.url).href;
      script.onload = resolve;
      script.onerror = () => {
        livekitLoaded = undefined;
        reject(new Error(`Could not load ${LIVEKIT_SCRIPT}`));
      };
      document.head.append(script);
    });
  }
  return livekitLoaded;
}

let stylesLoaded;

export function loadStyles() {
  if (!stylesLoaded) {
    stylesLoaded = new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = new URL(STYLES, import.meta.url).href;
      link.onload = resolve;
      link.onerror = resolve;
      document.head.append(link);
    });
  }
  return stylesLoaded;
}

export async function startSession() {
  let response;
  try {
    response = await fetch(SESSION_URL, { method: 'POST' });
  } catch {
    throw new Error("Couldn't reach the voice service. Try again.");
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error?.message || "Voice isn't available right now. Try again shortly.");
  return body;
}

// Lucide "audio-lines" (ISC). Grey at rest; while a session runs it is stroked with the shared brand gradient,
// which is defined once for the whole page (an icon can be removed and re-added by the widget it sits in).
const ICON = `
  <svg class="search-home-voice-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M2 10v3"/><path d="M6 6v11"/><path d="M10 3v18"/><path d="M14 8v7"/><path d="M18 5v13"/><path d="M22 10v3"/>
  </svg>`;

function ensureGradient() {
  if (document.getElementById('search-home-voice-gradient-host')) return;
  const host = document.createElement('div');
  host.id = 'search-home-voice-gradient-host';
  host.setAttribute('aria-hidden', 'true');
  host.innerHTML = `
    <svg width="0" height="0" focusable="false">
      <linearGradient id="search-home-voice-gradient" gradientUnits="userSpaceOnUse" x1="2" y1="0" x2="22" y2="0">
        <stop offset="0"></stop><stop offset="0.33"></stop><stop offset="1"></stop>
      </linearGradient>
    </svg>`;
  document.body.append(host);
}

export function createVoiceButton(extraClass = '') {
  ensureGradient();
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `search-home-voice-btn ${extraClass}`.trim();
  button.dataset.state = 'idle';
  button.setAttribute('aria-pressed', 'false');
  button.setAttribute('aria-label', 'Search with voice');
  button.title = 'Search with voice';
  button.innerHTML = ICON;
  return button;
}

export function showButtonState(button, state) {
  const live = state === 'listening' || state === 'speaking';
  const action = ACTIVE.includes(state) ? 'Stop voice search' : 'Search with voice';
  button.dataset.state = state;
  button.setAttribute('aria-pressed', String(live));
  button.setAttribute('aria-label', action);
  button.title = action;
}

// One voice session at a time across every button on the page: starting one ends the other.
let endCurrent = null;

export function claimCall(end) {
  if (endCurrent && endCurrent !== end) endCurrent();
  endCurrent = end;
}
