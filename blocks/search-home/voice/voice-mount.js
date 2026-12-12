/* Local-preview voice mode for search-home: an audio-lines button in the search bar. Pressing it opens the Brand
 * Concierge conversation and starts listening there; a spoken question is submitted to the Concierge like a typed one. */
import { openBrandConcierge } from '../../../scripts/brand-concierge/brand-concierge.js';
import mountConciergeVoice, {
  endConciergeVoice,
  onConciergeVoiceState,
  startConciergeVoice,
} from './voice-concierge.js';
import { ACTIVE, createVoiceButton, isLocal, loadStyles, showButtonState } from './voice-shared.js';

const NOTICE_MS = 4000;

// A page refresh starts a new Brand Concierge conversation. The widget keeps its transcript in localStorage between
// loads and initializes later than this runs, so removing it now means it comes up empty. Only the transcript and
// its metadata are removed, not the bottom bar's expanded/collapsed preference.
function startFreshConversation() {
  Object.keys(localStorage)
    .filter((key) => key === 'bc_chat_metadata' || key.startsWith('bc_chat_transcript_'))
    .forEach((key) => localStorage.removeItem(key));
}

export default async function mountVoice(block) {
  if (!isLocal()) return;
  const form = block.querySelector('.search-home-form');
  if (!form) return;
  startFreshConversation();
  await loadStyles();
  const input = form.querySelector('input');
  const idlePlaceholder = input?.placeholder || '';

  const button = createVoiceButton();
  form.querySelector('button[type="submit"]')?.before(button);

  let state = 'idle';
  onConciergeVoiceState((next) => {
    state = next;
    showButtonState(button, next);
  });

  function notify(message) {
    if (!input) return;
    input.placeholder = message;
    setTimeout(() => {
      input.placeholder = idlePlaceholder;
    }, NOTICE_MS);
  }

  button.addEventListener('click', async () => {
    if (ACTIVE.includes(state)) {
      endConciergeVoice();
      return;
    }
    // Show the press right away; the conversation reports the real state once it connects.
    state = 'connecting';
    showButtonState(button, state);
    try {
      await openBrandConcierge({ returnFocusTo: button });
      await startConciergeVoice();
    } catch (error) {
      state = 'idle';
      showButtonState(button, state);
      notify(error.message);
    }
  });

  // The conversation gets the same button next to its own send button.
  await mountConciergeVoice();
}
