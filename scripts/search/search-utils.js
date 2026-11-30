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
 * Whether a content-type filter value is a real header/Coveo type (not localized "All").
 * @param {string} value - e.g. "Course", "Event|Upcoming Event", "Todos"
 * @returns {boolean}
 */
export function isHeaderContentTypeFilter(value) {
  if (typeof value !== 'string') return false;
  const primary = value.split('|')[0].trim().toLowerCase();
  return primary !== '' && HEADER_CONTENT_TYPE_FILTERS.has(primary);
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
