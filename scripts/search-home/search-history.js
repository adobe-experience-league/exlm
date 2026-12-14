const KEY = 'search_home_history';
const MAX_ITEMS = 8;
const MAX_LENGTH = 200;

function readList(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string' && item.trim()) : [];
  } catch {
    return [];
  }
}

export function getHistory(storage = window.localStorage) {
  return readList(storage);
}

export function addHistory(query, storage = window.localStorage) {
  const value = String(query || '')
    .trim()
    .slice(0, MAX_LENGTH);
  if (!value) return readList(storage);
  const next = [value, ...readList(storage).filter((item) => item.toLowerCase() !== value.toLowerCase())].slice(
    0,
    MAX_ITEMS,
  );
  try {
    storage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage can be full or blocked; history is a convenience only.
  }
  return next;
}

export function removeHistory(query, storage = window.localStorage) {
  const next = readList(storage).filter((item) => item !== query);
  try {
    storage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Ignored for the same reason as addHistory.
  }
  return next;
}

export function clearHistory(storage = window.localStorage) {
  try {
    storage.removeItem(KEY);
  } catch {
    // Ignored for the same reason as addHistory.
  }
  return [];
}

export function filterHistory(items, typed) {
  const needle = String(typed || '')
    .trim()
    .toLowerCase();
  if (!needle) return items;
  return items.filter((item) => item.toLowerCase().includes(needle) && item.toLowerCase() !== needle);
}
