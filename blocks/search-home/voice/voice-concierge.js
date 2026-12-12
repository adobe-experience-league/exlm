/* Local-preview voice mode inside the Brand Concierge conversation: a voice button next to its send button. A spoken
 * question is submitted into the conversation like a typed one. The Concierge is the only source of the answer: it
 * is shown in its own interface, and a short summary of it is handed to the voice agent so Voice Platform speaks it. */
import createVoiceCall from './voice.js';
import { leadSummary, watchAnswer } from './voice-concierge-answer.js';
import createSummary, { placeSummaries } from './voice-concierge-summary.js';
import {
  ACTIVE,
  claimCall,
  createVoiceButton,
  isLocal,
  joined,
  loadLivekit,
  loadStyles,
  showButtonState,
  startSession,
} from './voice-shared.js';

const ROW = '.brand-concierge-container .input-container';
const PLACEHOLDERS = { connecting: 'Connecting…', listening: 'Listening…', speaking: 'Speaking…' };

const controllers = new WeakMap();
const listeners = new Set();
let activeController = null;

// Lets other buttons (the one in the search bar) follow the state of the voice session in the conversation.
export const onConciergeVoiceState = (listener) => listeners.add(listener);

function control(row) {
  const button = createVoiceButton('search-home-voice-btn-concierge');
  const idlePlaceholder = row.querySelector('input')?.placeholder || '';
  let call;
  let state = 'idle';
  let turn = { user: new Map(), asked: false };
  // The handoff whose question was last sent to the Concierge, and whether its answer is still pending.
  let submittedHandoff = '';
  let awaiting = false;
  // The voice session this conversation belongs to, and the answer currently being watched for.
  let contextId = '';
  let watch;
  // What the voice says about the answer, shown as a summary above it.
  const summary = createSummary();

  function showState(next) {
    state = next;
    showButtonState(button, next);
    listeners.forEach((listener) => listener(next));
    summary.live(next === 'speaking');
    const input = row.querySelector('input');
    if (!input) return;
    const words = next === 'listening' && !turn.asked ? joined(turn.user) : '';
    input.placeholder = words || PLACEHOLDERS[next] || idlePlaceholder;
  }

  // The voice agent has no answer of its own: it waits for the Concierge's, and Voice Platform speaks a summary.
  async function handOver() {
    watch?.cancel();
    const answersBefore = document.querySelectorAll('.brand-concierge-container .concierge-message').length;
    const mine = watchAnswer(answersBefore);
    watch = mine;
    const text = await mine.promise;
    if (!text || !contextId) return;
    await fetch('/api/voice/answer', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ context_id: contextId, text: leadSummary(text) }),
    }).catch(() => {});
  }

  function submit(question) {
    const input = row.querySelector('input');
    const send = row.querySelector('.submit-button');
    if (!input || !send) return;
    const pending = handOver();
    summary.reset();
    input.value = question;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    send.click();
    pending.catch(() => {});
  }

  function onEvent(event) {
    if (event.type === 'caption' && event.speaker === 'user') {
      // While an answer is pending, a transcription that finishes late belongs to the question already sent.
      if (awaiting) return;
      if (turn.asked) turn = { user: new Map(), asked: false };
      turn.user.set(event.id, event.text);
    } else if (event.type === 'caption') {
      summary.spoken(event.id, event.text);
    } else if (event.type === 'answer' && event.handoffId !== submittedHandoff && joined(turn.user)) {
      // The agent starting to work on it is the signal that the question is complete. A handoff is submitted once:
      // its later progress messages, or a transcription that finishes afterwards, must not send it again.
      submittedHandoff = event.handoffId;
      turn.asked = true;
      awaiting = true;
      submit(joined(turn.user));
    } else if (event.type === 'answer' && event.handoffId === submittedHandoff && event.state !== 'submitted') {
      if (event.state === 'completed') summary.result(event.text);
      if (event.state !== 'working') {
        awaiting = false;
        turn = { user: new Map(), asked: false };
      }
    }
    showState(state);
  }

  function setState(next) {
    if (next === 'connecting') {
      turn = { user: new Map(), asked: false };
      submittedHandoff = '';
      awaiting = false;
    }
    showState(next);
  }

  async function ensureCall() {
    if (call) return call;
    await loadLivekit();
    // The agent's reply plays on the page; the host lives on the body because the widget re-renders its own rows.
    const audioHost = document.createElement('div');
    audioHost.hidden = true;
    document.body.append(audioHost);
    call = createVoiceCall({
      // The page needs the session's context id to hand the Concierge's answer back to the waiting agent.
      startSession: async () => {
        const session = await startSession();
        contextId = session.context_id || '';
        return session;
      },
      livekit: () => window.LivekitClient,
      audioHost,
      onEvent,
      onChange: setState,
    });
    window.addEventListener('pagehide', () => call.hangUp());
    return call;
  }

  function end() {
    watch?.cancel();
    if (call) call.hangUp();
    else setState('idle');
  }

  async function toggle() {
    try {
      if (!ACTIVE.includes(state)) {
        claimCall(end);
        activeController = { end };
      }
      (await ensureCall()).toggle();
    } catch (error) {
      setState('idle');
      const input = row.querySelector('input');
      if (input) input.placeholder = error.message;
    }
  }

  button.addEventListener('click', toggle);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && ACTIVE.includes(state)) end();
  });
  return { button, toggle, isActive: () => ACTIVE.includes(state) };
}

function attach(row) {
  const send = row.querySelector('.submit-button');
  if (!send) return;
  let controller = controllers.get(row);
  if (!controller) {
    controller = control(row);
    controllers.set(row, controller);
  }
  // The widget re-renders its input row, so put the same button back if it was dropped.
  if (!controller.button.isConnected) send.before(controller.button);
}

export default async function mountConciergeVoice() {
  if (!isLocal()) return;
  await loadStyles();
  let queued = false;
  const scan = () => {
    queued = false;
    document.querySelectorAll(ROW).forEach(attach);
    placeSummaries();
  };
  new MutationObserver(() => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(scan);
    }
  }).observe(document.body, { childList: true, subtree: true });
  scan();
}

const visibleRow = () => [...document.querySelectorAll(ROW)].find((row) => row.getClientRects().length > 0);

// The conversation drawer renders right after it opens, and the widget builds its input row a moment later.
function waitForRow(timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      const row = visibleRow();
      if (row) {
        attach(row);
        resolve(row);
      } else if (Date.now() - started > timeoutMs) {
        reject(new Error('The conversation is unavailable. Try again.'));
      } else {
        setTimeout(check, 100);
      }
    };
    check();
  });
}

// Start listening in the open conversation (used by the search-bar button after it opens the drawer).
export async function startConciergeVoice() {
  const controller = controllers.get(await waitForRow());
  if (!controller.isActive()) await controller.toggle();
}

export function endConciergeVoice() {
  activeController?.end();
}
