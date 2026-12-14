const KEY = 'search_home_feedback';
const MAX_ITEMS = 50;
const TARGETS = ['ai', 'results'];
const VALUES = ['up', 'down'];

export function readFeedback(storage = window.localStorage) {
  try {
    const parsed = JSON.parse(storage.getItem(KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Feedback stays on this device for the preview; the event lets a real sink subscribe later.
export function recordFeedback({ target, value, query }, storage = window.localStorage, now = Date.now) {
  if (!TARGETS.includes(target) || !VALUES.includes(value)) return null;
  const entry = { target, value, query: String(query || '').slice(0, 200), at: now() };
  const next = [
    ...readFeedback(storage).filter((item) => !(item.target === target && item.query === entry.query)),
    entry,
  ];
  try {
    storage.setItem(KEY, JSON.stringify(next.slice(-MAX_ITEMS)));
  } catch {
    // Feedback is best-effort in the preview.
  }
  return entry;
}

export function currentFeedback(target, query, storage = window.localStorage) {
  const match = readFeedback(storage).find((item) => item.target === target && item.query === String(query || ''));
  return match ? match.value : null;
}
