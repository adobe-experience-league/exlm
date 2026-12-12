/* The "Summary" card above the Concierge's detailed answer: the words the voice speaks, shown as they are spoken. */
const MESSAGES = '.brand-concierge-container .concierge-message';
// If the voice produces no transcript, the summary the agent was given is shown instead after this long.
const FALLBACK_MS = 6000;

const cards = [];
let following = true;
window.addEventListener(
  'wheel',
  (event) => {
    if (event.deltaY < 0) following = false;
  },
  { passive: true },
);

// Keep every card directly above the answer it summarizes; the widget re-renders its conversation now and then.
export function placeSummaries() {
  cards.forEach(({ el, anchor }) => {
    if (anchor.isConnected && el.nextElementSibling !== anchor) anchor.before(el);
  });
}

function buildCard() {
  const el = document.createElement('div');
  el.className = 'search-home-voice-summary is-pending';
  el.innerHTML = `
    <p class="search-home-voice-summary-label">Voice summary</p>
    <p class="search-home-voice-summary-text" aria-live="polite"></p>`;
  return el;
}

const joinedText = (parts) =>
  [...parts.values()]
    .map((text) => text.trim())
    .filter(Boolean)
    .join(' ');

export default function createSummary() {
  const parts = new Map();
  let card = null;
  let ready = false;
  let timer;

  function ensure() {
    if (card) return card.el;
    const all = document.querySelectorAll(MESSAGES);
    const anchor = all[all.length - 1];
    if (!anchor) return null;
    card = { el: buildCard(), anchor };
    cards.push(card);
    placeSummaries();
    return card.el;
  }

  function show(text) {
    const el = ensure();
    if (!el) return;
    el.querySelector('.search-home-voice-summary-text').textContent = text;
    el.classList.toggle('is-pending', !text);
    if (!following) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  }

  return {
    // A new question: the next summary gets its own card.
    reset() {
      clearTimeout(timer);
      parts.clear();
      card = null;
      ready = false;
      following = true;
    },
    // The agent returned the Concierge's summary: the voice is about to speak it.
    result(text) {
      ready = true;
      show('');
      timer = setTimeout(() => {
        if (!parts.size && text) show(text);
      }, FALLBACK_MS);
    },
    // A piece of the voice's own transcript. Anything said before the result (the lead-in) is not the summary.
    spoken(id, text) {
      if (!ready) return;
      parts.set(id, text);
      show(joinedText(parts));
    },
    live(on) {
      card?.el.classList.toggle('is-live', on);
    },
  };
}
