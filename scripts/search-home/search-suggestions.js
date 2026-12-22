const MIN_CHARS = 3;
const MAX_SUGGESTIONS = 5;

const clean = (value) =>
  String(value || '')
    .replace(/\s+/g, ' ')
    .trim();

// Every typed word must begin a word of the title: semantic retrieval also returns loosely related pages.
function matchesTyped(title, lower) {
  const words = title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return lower
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .every((token) => words.some((word) => word.startsWith(token)));
}

/**
 * Suggestions for what the user is typing: matching recent searches first, then titles Cortex returned
 * for the typed text. Duplicates (case-insensitive) and the exact text already typed are dropped.
 */
export function buildSuggestions({ typed, history = [], titles = [] }) {
  const text = clean(typed);
  const lower = text.toLowerCase();
  if (text.length < MIN_CHARS) return { recent: [], suggested: [] };
  const seen = new Set([lower]);
  const take = (list) =>
    list
      .map(clean)
      .filter((item) => item && !seen.has(item.toLowerCase()) && seen.add(item.toLowerCase()))
      .slice(0, MAX_SUGGESTIONS);
  const recent = take(history.filter((item) => item.toLowerCase().includes(lower))).slice(0, 3);
  const suggested = take(titles.filter((title) => matchesTyped(title, lower)));
  return { recent, suggested };
}

export function canSuggest(typed) {
  return clean(typed).length >= MIN_CHARS;
}

// Titles are shown as suggested searches, so strip the site suffix some pages carry.
export function titlesFrom(items = []) {
  return items
    .map((item) => clean(item.title).replace(/\s*[|\u2013-]\s*Adobe Experience League$/i, ''))
    .filter(Boolean);
}
