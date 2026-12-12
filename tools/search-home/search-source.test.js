/* global globalThis */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFilterStore } from '../../scripts/faceted-search/state/store.js';

globalThis.window = {
  hlx: { DO_NOT_LOAD_PAGE: true },
  location: new URL('http://localhost/'),
  addEventListener() {},
  removeEventListener() {},
};
globalThis.document = {
  querySelector: (selector) => (selector === 'html' ? { lang: 'en' } : null),
  head: { querySelectorAll: () => [] },
};
const { default: createCollectionSource } = await import('../../scripts/faceted-search/sources/collection-source.js');
const { createSearchHomeSource } = await import('../../scripts/search-home/search-source.js');

test('semantic source retains ranked hits while default source still uses literal matching', async () => {
  const options = { groups: [], loadItems: async () => [{ title: 'Structured content delivery' }] };
  const semantic = createCollectionSource({ ...options, matchesKeyword: () => true });
  const ordinary = createCollectionSource(options);
  const state = { keyword: 'AEM content fragments', filters: {}, sort: '', page: 1 };
  await Promise.all([semantic.init(), ordinary.init()]);
  await Promise.all([semantic.apply(state, 'keyword'), ordinary.apply(state, 'keyword')]);
  assert.equal(semantic.getSnapshot().items.length, 1);
  assert.equal(ordinary.getSnapshot().items.length, 0);
  semantic.destroy();
  ordinary.destroy();
});

test('clearing filters optionally preserves the keyword but the default still clears it', () => {
  [false, true].forEach((preserve) => {
    const store = createFilterStore({
      groupIds: ['feature'],
      initial: { keyword: 'content fragments', feature: ['Models'] },
      clearKeywordOnClear: !preserve,
    });

    store.clear();
    assert.equal(store.get().keyword, preserve ? 'content fragments' : '');
    assert.deepEqual(store.get().filters.feature, []);
  });
  const defaults = createFilterStore({ groupIds: [], initial: { keyword: 'example' } });
  defaults.clear();
  assert.equal(defaults.get().keyword, '');
});

test('old searches cannot publish after a new search and facet changes reuse current results', async () => {
  let resolveFirst;
  let calls = 0;
  const published = [];
  const api = {
    search: ({ query }) => {
      calls += 1;
      if (query === 'first')
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      return Promise.resolve({ query, items: [{ title: 'Result', facets: { feature: ['Models'] } }] });
    },
  };
  const source = createSearchHomeSource({
    groups: [{ id: 'feature' }],
    api,
    locale: 'en',
    onPrimaryResponse: (x) => published.push(x.query),
  });
  const state = (keyword, feature = []) => ({ keyword, filters: { feature }, sort: '', page: 1 });
  await source.init();
  assert.equal(calls, 0);
  const first = source.apply(state('first'), 'keyword');
  const second = source.apply(state('second'), 'keyword');
  await second;
  resolveFirst({ query: 'first', items: [{ title: 'Old' }] });
  await first;
  assert.deepEqual(published, ['second']);
  await source.apply(state('second', ['Models']), 'filter');
  assert.equal(calls, 2);
  assert.equal(source.getSnapshot().items.length, 1);
  source.destroy();
});
