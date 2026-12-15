// Coveo Headless splits facet values on "," and decodes each with decodeURIComponent only, so a
// form-encoded space ("+", e.g. from URLSearchParams or an authored link) becomes a literal plus.
// Coveo itself always writes a real plus as "%2B", so a raw "+" in a facet value is always a space.
const STRING_FACET_KEY = /^(f|fExcluded|cf|sf|af)-[^=]+$/;

export function encodeFacetValues(values) {
  return values.map((value) => encodeURIComponent(value)).join(',');
}

function normalizeFacetValue(value) {
  if (!value.includes('+')) return value;
  try {
    return encodeURIComponent(decodeURIComponent(value.replace(/\+/g, ' ')));
  } catch {
    return value;
  }
}

/** Rewrites "+" in string facet values of a hash fragment (no leading "#") as "%20". */
export function normalizeFacetFragment(fragment = '') {
  if (!fragment.includes('+')) return fragment;
  return fragment
    .split('&')
    .map((segment) => {
      const eqIndex = segment.indexOf('=');
      if (eqIndex === -1) return segment;
      const key = segment.slice(0, eqIndex);
      if (!STRING_FACET_KEY.test(key)) return segment;
      const values = segment.slice(eqIndex + 1);
      return `${key}=${values.split(',').map(normalizeFacetValue).join(',')}`;
    })
    .join('&');
}
