export const CUSTOM_CONTEXT_LIST = ['entitlements', 'role', 'interests', 'industryInterests'];

export const COVEO_SEARCH_CUSTOM_EVENTS = {
  PREPROCESS: 'PREPROCESS_COVEO_REQUEST',
  PROCESS_SEARCH_RESPONSE: 'PROCESS_SEARCH_RESPONSE',
  READY: 'COVEO_SEARCH_READY',
  SEARCH_DOM_READY: 'SEARCH_DOM_READY',
};

/**
 * Header search option VALUES from UE default (component-models.json Label:Value list).
 * Authors may localize the label and value of "All" (e.g. Todos:Todos); those must not
 * become f-el_contenttype. Real Coveo types stay English in the authored Value cell.
 * Comparison is case-insensitive; hierarchical facet values use the parent before `|`.
 */
const HEADER_CONTENT_TYPE_FILTERS = new Set([
  'certification',
  'community',
  'course',
  'documentation',
  'event',
  'perspective',
  'playlist',
  'troubleshooting',
  'tutorial',
]);

/**
 * Coveo index / Atomic facet parents beyond the header option list (EXLM-6418 hash self-heal).
 * Keep deep-linked filters that Atomic can show; still reject localized "All" (Todos, etc.).
 * Includes CONTENT_TYPES mapping keys not offered in header search + bare Article.
 */
const HASH_CONTENT_TYPE_FILTERS = new Set([
  ...HEADER_CONTENT_TYPE_FILTERS,
  'article',
  'upcoming-event',
  'instructor-led-training',
  'video-clip',
  'blogs',
  'discussions',
  'ideas',
  'questions',
]);

function contentTypePrimary(value) {
  if (typeof value !== 'string') return '';
  return value.split('|')[0].trim().toLowerCase();
}

/**
 * Whether a content-type filter value is a real header option Value (not localized "All").
 * Used by header → search redirect only.
 * @param {string} value - e.g. "Course", "Event|Upcoming Event", "Todos"
 * @returns {boolean}
 */
export function isHeaderContentTypeFilter(value) {
  const primary = contentTypePrimary(value);
  return primary !== '' && HEADER_CONTENT_TYPE_FILTERS.has(primary);
}

/**
 * Whether a hash `f-el_contenttype` value is a known Coveo/Atomic type (not localized "All").
 * Broader than the header list so deep links like Article / video-clip survive reload.
 * @param {string} value
 * @returns {boolean}
 */
export function isKnownCoveoContentTypeFilter(value) {
  const primary = contentTypePrimary(value);
  return primary !== '' && HASH_CONTENT_TYPE_FILTERS.has(primary);
}

export const getUserData = (key) => {
  const data = JSON.parse(sessionStorage.getItem('profile')) || {};
  return Object.fromEntries(data[key]?.map((value, index) => [index.toString(), value]) || []);
};

export const generateMlParameters = (productKey) => ({
  filters: {
    originLevel1: 'Experience League Learning Hub',
    originLevel2: 'default',
    c_context_learning_product: productKey,
  },
});

export const generateCustomContext = (productKey) =>
  CUSTOM_CONTEXT_LIST.reduce(
    (contextValues, key) => {
      contextValues[key] = getUserData(key);
      return contextValues;
    },
    {
      learning_product: productKey,
    },
  );
