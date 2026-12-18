import createCollectionSource from '../faceted-search/sources/collection-source.js';

// eslint-disable-next-line import/prefer-default-export -- Named source adapter contract.
export function createSearchHomeSource({ groups, api, locale, onPrimaryResponse, url }) {
  return createCollectionSource({
    groups,
    pageSize: 5,
    url,
    getLoadKey: (state) => `${locale}:${state.keyword}`,
    getValues: (item, groupId) => item.facets?.[groupId] || [],
    matchesKeyword: () => true,
    loadItems: async ({ state, signal }) => {
      if (!state.keyword) return [];
      const response = await api.search({ query: state.keyword, locale, signal });
      if (!signal.aborted) onPrimaryResponse?.(response);
      return response.items;
    },
  });
}
