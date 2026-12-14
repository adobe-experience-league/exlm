/* eslint-disable import/prefer-default-export -- Named matcher contract, like the other search-home helpers. */
const DOCS = 'https://experienceleague.adobe.com/en/docs/';

// Display name (as Cortex reports it in `products`), docs slug, and extra words people type.
const PRODUCTS = [
  { name: 'Customer Journey Analytics', slug: 'customer-journey-analytics', aliases: ['cja'] },
  {
    name: 'Real-Time Customer Data Platform',
    slug: 'real-time-customer-data-platform',
    aliases: ['rtcdp', 'real time cdp'],
  },
  { name: 'Journey Optimizer B2B Edition', slug: 'journey-optimizer-b2b', aliases: [] },
  { name: 'Journey Optimizer', slug: 'journey-optimizer', aliases: ['ajo'] },
  { name: 'Experience Platform', slug: 'experience-platform', aliases: ['aep'] },
  { name: 'Experience Manager', slug: 'experience-manager', aliases: ['aem'] },
  { name: 'Audience Manager', slug: 'audience-manager', aliases: [] },
  { name: 'Marketo Engage', slug: 'marketo-engage', aliases: ['marketo'] },
  { name: 'Workfront', slug: 'workfront', aliases: [] },
  { name: 'Analytics', slug: 'analytics', aliases: [] },
  { name: 'Target', slug: 'target', aliases: [] },
  { name: 'Campaign', slug: 'campaign', aliases: [] },
  { name: 'Commerce', slug: 'commerce', aliases: [] },
];

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalize = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/\badobe\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function mentions(query, term) {
  const needle = normalize(term);
  return Boolean(needle) && new RegExp(`(^| )${escapeRegExp(needle)}( |$)`).test(query);
}

/**
 * The product the typed text names (full name or a short alias as whole words), or null.
 * Used while typing, before any retrieval, so it depends on the text alone.
 */
export function matchProduct(query) {
  const typed = normalize(query);
  if (!typed) return null;
  const found = PRODUCTS.find((product) => [product.name, ...product.aliases].some((term) => mentions(typed, term)));
  return found ? { name: found.name, url: `${DOCS}${found.slug}` } : null;
}
