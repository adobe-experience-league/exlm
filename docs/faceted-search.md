# Faceted Search Utility: Integration and Configuration

Faceted search is a shared utility, not a standalone EDS block. Content-listing blocks initialize it through
`createFacetedSearch(block, config)` to provide search, filtering, sorting, and result rendering.

## Add faceted search to a new block

Events, Perspectives, Playlists, and Courses use the shared `createFacetedSearch` utility. To create a similar block,
call `createFacetedSearch` during block initialization and pass the block element and its configuration.

Blocks can call `createFacetedSearch` from `scripts/faceted-search/faceted-search.js` with a content type and optional
feature flags:

```js
await createFacetedSearch(block, {
  contentType: 'event',
  filters: true,
  sort: true,
  viewSwitcher: true,
  pagination: true,
});
```

All four flags default to `false`. Faceted search resolves labels, filter definitions, source settings, card behavior and
analytics internally by content type in `scripts/faceted-search/core/config.js`. `filters` controls the filter panel; source facets and URL
restoration remain available. Result counts remain enabled; keyword search is selected by the content preset. Without filters,
results use the full layout width. For playlists, omitting pagination or setting it to `false` renders all matching cards
at once; setting it to `true` enables 12-item pages. Events retain their configured source result limit without pagination.

The `event` preset uses Coveo. The `playlist` preset uses the localized playlists JSON index with English fallback, local
Product/Role/Experience Level filtering and 12-item pages. Cards use the shared browse-card renderer and
`browse-card playlist-card` styles, including the standard playlist badge, metadata, actions and click analytics.
Playlist keyword search is always enabled; filters, pagination, sorting and view switching use the block's feature flags. Keyword search
matches titles and descriptions and persists in the `q` query parameter. It now uses the
shared sidebar/mobile filter layout and pagination controls. Existing repeated `solution`, `role` and `level` query
parameters remain supported; `page` also supports shareable pagination and Back/Forward navigation.
On desktop (1024px and wider), Role and Experience Level options show an info icon between the label and count
when their localized description is available. Descriptions appear on hover or keyboard focus, with keyboard focus taking
priority over hover so only one tooltip appears in the filter panel. Clicking an info icon
pins its tooltip and suppresses other tooltips in the filter panel. Clicking the same icon again, clicking outside the
tooltip, or pressing Escape dismisses it. Existing `filterRole*Description` and `filterExpLevel*Description` placeholders
supply the text.

The `perspective` preset (EXLM-6250) uses Coveo Headless with AQ scoped to Perspective, Product/Role/Author Type
filters, relevance sort by default, and pagination — no list/grid switcher. On desktop, Role and Author Type options also show
their descriptions via info icons. Course presets land with EXLM-5958. Unsupported content types throw an explicit error.
The lower-level configuration API remains available for custom sources and renderers.

Collection sources accept an optional `matchesKeyword(item, normalizedKeyword)` predicate. By default,
keyword filtering matches the title and description as before; semantic sources can provide their own predicate
to preserve provider-ranked results. Custom controller configurations may set `clearKeywordOnClear: false`
to keep the keyword when clearing filters; the default clears it.
Custom configurations can use `beforeApply({ store, state, action })` to reconcile dependent filters before a
store change is sent to the source. Use silent store updates in this hook. `deferSourceInitialization: true`
returns the controller before its source finishes initializing; callers must handle the returned `ready` promise.
By default, controller creation still waits for the source.

The `course` preset shows Status only to signed-in users when filters are enabled. Status filters loaded courses locally
and updates Product/Level counts. Multiple statuses use OR; selections support removable active-filter tags and Clear filters.
Personalized counts cover loaded results matching the current search and Product/Level selections, not the full Coveo dataset
(up to 1000 courses without pagination, or the current page with pagination). Status selections are not persisted in the URL.

Within faceted search, `components/cards.js` owns both card preparation/rendering and the result grid's loading, empty and
error states. It loads the browse-card painter and view switcher only when needed. `components/sort-control.js` contains
sorting controls, event sort rules and event grouping; `components/filters.js` contains filter UI and facet-value
presentation. Content-specific analytics callbacks are configured in `core/config.js`.
