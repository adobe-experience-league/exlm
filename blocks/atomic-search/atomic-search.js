import { decorateIcons } from '../../scripts/lib-franklin.js';
import { fetchLanguagePlaceholders, getPathDetails, getConfig, htmlToElement } from '../../scripts/scripts.js';
import { initiateCoveoAtomicSearch } from '../../scripts/load-atomic-search-scripts.js';
import atomicFacetHandler from './components/atomic-search-facet.js';
import atomicResultHandler from './components/atomic-search-result.js';
import atomicSortDropdownHandler from './components/atomic-search-sort-dropdown.js';
import atomicFacetManagerHandler from './components/atomic-search-facet-manager.js';
import atomicQuerySummaryHandler from './components/atomic-search-query-summary.js';
import atomicBreadBoxHandler from './components/atomic-search-breadbox.js';
import atomicPagerHandler from './components/atomic-search-pager.js';
import atomicNoResultHandler from './components/atomic-search-no-results.js';
import atomicNotificationHandler from './components/atomic-search-notification.js';
import getCoveoAtomicMarkup from './components/atomic-search-template.js';
import {
  CUSTOM_EVENTS,
  debounce,
  generateAdobeTrackingData,
  resolveBlockLevelSkeleton,
  revealResultList,
  normalizeContentTypeFilterValue,
} from './components/atomic-search-utils.js';
import { isMobile } from '../header/header-utils.js';
import { COVEO_SEARCH_CUSTOM_EVENTS } from '../../scripts/search/search-utils.js';
import createAtomicSkeleton from './components/atomic-search-skeleton.js';
import atomicSearchBoxHandler from './components/atomic-search-box.js';
import atomicResultPageHandler from './components/atomic-search-results-per-page.js';
import loadCoveoToken from '../../scripts/data-service/coveo/coveo-token-service.js';
import { pushPageDataLayer } from '../../scripts/analytics/lib-analytics.js';
import { buildCaptionElContentTypeResourceBundle } from './components/atomic-facet-engine-helpers.js';
import { COVEO_EXCLUDE_STALE_UPCOMING_AQ } from '../../scripts/browse-card/browse-cards-constants.js';
import { normalizeFacetFragment } from '../../scripts/coveo-headless/facet-fragment.js';

let placeholders = {};

/** Atomic reads facet values with decodeURIComponent, so a form-encoded space ("+") would stay a literal plus. */
function normalizeFacetSpacesInHash() {
  const rawHash = window.location.hash.slice(1);
  const hash = normalizeFacetFragment(rawHash);
  if (hash === rawHash) return;
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#${hash}`);
}

/**
 * Some search entry points (e.g. the community platform's native search box) send Coveo's raw
 * "Parent;Parent|Child" indexing notation, which is never a valid filter — sanitize it here too.
 */
function normalizeContentTypeHash() {
  const hash = window.location.hash.slice(1);
  if (!hash) return;

  let changed = false;
  const updatedSegments = hash.split('&').map((segment) => {
    const eqIndex = segment.indexOf('=');
    if (eqIndex === -1) return segment;
    const key = segment.slice(0, eqIndex);
    const rawValue = segment.slice(eqIndex + 1);
    if (key !== 'f-el_contenttype' || !rawValue) return segment;

    const normalizedValue = rawValue
      .split(',')
      .map((item) => {
        try {
          return encodeURIComponent(normalizeContentTypeFilterValue(decodeURIComponent(item)));
        } catch {
          // Malformed percent-encoding in an externally-constructed URL — leave this value as-is
          // rather than let decorate() throw and take down the whole block's render.
          return item;
        }
      })
      .join(',');

    if (normalizedValue === rawValue) return segment;
    changed = true;
    return `${key}=${normalizedValue}`;
  });

  if (!changed) return;
  const newHash = updatedSegments.join('&');
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${newHash}`);
}

export default function decorate(block) {
  normalizeFacetSpacesInHash();
  // Capture phase runs before Atomic's own hashchange sync for in-page links and Back/Forward.
  window.addEventListener('hashchange', normalizeFacetSpacesInHash, true);
  normalizeContentTypeHash();
  const renderAtomicShimmer = (insertBefore) => {
    const skeletonWrapper = htmlToElement(`<div class="atomic-search-load-skeleton">
      <div class="atomic-load-skeleton-head">
        <div class="atomic-load-skeleton"></div>
      </div>
      <div class="atomic-load-skeleton-main">
        <div></div>
        <div class="atomic-load-skeleton-left">
          <div class="atomic-load-mobile-header">
            <div class="atomic-load-mobile-query">
              <div class="atomic-load-mobile-search-text atomic-load-skeleton"></div>
              <div class="atomic-load-mobile-count atomic-load-skeleton"></div>
            </div>
            <div class="atomic-load-mobile-filter">
              <div class="atomic-load-mobile-icon atomic-load-skeleton"></div>
              <div class="atomic-load-mobile-sort atomic-load-skeleton"></div>
            </div>
          </div>
          <div class="atomic-load-facet-header">
            <div class="atomic-load-skeleton"></div>
          </div>
          <div class="atomic-load-facet-item">
            <div class="atomic-load-skeleton"></div>
          </div>
          <div class="atomic-load-facet-item">
            <div class="atomic-load-skeleton"></div>
          </div>
          <div  class="atomic-load-facet-item">
            <div class="atomic-load-skeleton"></div>
          </div>
        </div>
        <div class="atomic-load-skeleton-right">
          <div class="atomic-load-skeleton-filter">
            <div class="atomic-load-skeleton"></div>
            <div class="atomic-load-skeleton-search-filter atomic-load-skeleton"></div>
          </div>
          <div class="atomic-load-skeleton-result">
            ${`${[...Array(10)]
              .map((_, i) => 10 - i)
              .map(() => {
                const element = createAtomicSkeleton();
                return element.innerHTML;
              })
              .join('')}`}
          </div>
        </div>
        <div></div>
      </div>
    </div>`);
    if (insertBefore && block.firstElementChild) {
      block.insertBefore(skeletonWrapper, block.firstElementChild);
    } else {
      block.appendChild(skeletonWrapper);
    }
  };
  const coveoTokenPromise = loadCoveoToken();
  const handleAtomicLibLoad = async () => {
    await customElements.whenDefined('atomic-search-interface');
    const searchInterface = block.querySelector('atomic-search-interface');

    const customEvent = new CustomEvent(COVEO_SEARCH_CUSTOM_EVENTS.SEARCH_DOM_READY, {
      detail: {
        searchInterface,
        block,
      },
    });
    document.dispatchEvent(customEvent);
    const { coveoOrganizationId } = getConfig();
    let { lang: languageCode } = getPathDetails();

    const atomicLanguagesMap = {
      es: 'es-ES',
      'pt-br': 'pt-BR',
      'zh-hans': 'zh-CN',
      'zh-hant': 'zh-TW',
    };

    languageCode = atomicLanguagesMap[languageCode] || languageCode;

    const coveoToken = await coveoTokenPromise;

    // Initialization
    await searchInterface.initialize({
      accessToken: coveoToken,
      organizationId: coveoOrganizationId,
      analytics: { analyticsMode: 'legacy' },
      preprocessRequest: (request, clientOrigin, metadata) => {
        const { body } = request;
        const bodyJSON = JSON.parse(body || '{}');
        const preProcessEvent = new CustomEvent(COVEO_SEARCH_CUSTOM_EVENTS.PREPROCESS, {
          detail: {
            method: metadata?.method,
            body: bodyJSON,
          },
        });
        document.dispatchEvent(preProcessEvent);

        // Drop stale Upcoming Events at query time (same rule as Events Hub).
        if (metadata?.method === 'search') {
          const existingAq = (bodyJSON.aq || '').trim();
          bodyJSON.aq = existingAq
            ? `(${existingAq}) AND (${COVEO_EXCLUDE_STALE_UPCOMING_AQ})`
            : COVEO_EXCLUDE_STALE_UPCOMING_AQ;
          request.body = JSON.stringify(bodyJSON);
        }

        return request;
      },
    });

    // Trigger a first search
    searchInterface.executeFirstSearch();

    const commonActionHandler = () => {
      atomicFacetHandler(block, placeholders, searchInterface);
      atomicSearchBoxHandler(block);
      atomicResultHandler(block, placeholders);
      atomicSortDropdownHandler(block.querySelector('atomic-sort-dropdown'));
      atomicFacetManagerHandler(block.querySelector('atomic-facet-manager'));
      atomicNotificationHandler(block.querySelector('atomic-notifications'));
      atomicQuerySummaryHandler(block, placeholders);
      atomicBreadBoxHandler(block.querySelector('atomic-breadbox'));
      atomicPagerHandler(block.querySelector('atomic-pager'));
      atomicResultPageHandler(block.querySelector('atomic-results-per-page'));
    };

    // Wait for components we actually mount. Atomic 3.60+ lazy-registers CE definitions;
    // we use atomic-folded-result-list (not atomic-result-list), so waiting on the latter hangs forever.
    Promise.all([
      customElements.whenDefined('atomic-folded-result-list'),
      customElements.whenDefined('atomic-result'),
      customElements.whenDefined('atomic-result-multi-value-text'),
      customElements.whenDefined('atomic-search-box'),
      customElements.whenDefined('atomic-facet'),
      customElements.whenDefined('atomic-query-summary'),
      customElements.whenDefined('atomic-breadbox'),
      customElements.whenDefined('atomic-pager'),
      customElements.whenDefined('atomic-no-results'),
      customElements.whenDefined('atomic-results-per-page'),
      customElements.whenDefined('atomic-notifications'),
    ]).then(() => {
      atomicNoResultHandler(block, placeholders);
      // Register before commonActionHandler — facet init can fire FACET_LOADED synchronously.
      document.addEventListener(
        CUSTOM_EVENTS.FACET_LOADED,
        () => {
          resolveBlockLevelSkeleton(block);
        },
        { once: true },
      );
      commonActionHandler();
      decorateIcons(block);
      let eventFiredOnPageLoad = false;

      const onResize = () => {
        const isMobileView = isMobile();
        const view = isMobileView ? 'mobile' : 'desktop';
        if (view !== searchInterface.dataset.view) {
          searchInterface.dataset.view = view;
          const event = new CustomEvent(CUSTOM_EVENTS.RESIZED);
          document.dispatchEvent(event);
        }
      };
      const debouncedResize = debounce(200, onResize);
      const resizeObserver = new ResizeObserver(debouncedResize);
      resizeObserver.observe(searchInterface);

      searchInterface.language = languageCode;
      searchInterface.i18n.addResourceBundle(
        languageCode,
        'caption-el_contenttype',
        buildCaptionElContentTypeResourceBundle(placeholders),
      );

      searchInterface.i18n.addResourceBundle(languageCode, 'caption-el_role', {
        Admin: placeholders.searchRoleAdminLabel || 'Admin',
        Developer: placeholders.searchRoleDeveloperLabel || 'Developer',
        Leader: placeholders.searchRoleLeaderLabel || 'Leader',
        User: placeholders.searchRoleUserLabel || 'User',
      });

      searchInterface.i18n.addResourceBundle(languageCode, 'caption-el_status', {
        true: placeholders.searchResolvedLabel || 'Resolved',
        false: placeholders.searchUnresolvedLabel || 'Unresolved',
      });

      searchInterface.i18n.addResourceBundle(languageCode, 'translation', {
        Name: placeholders.searchNameLabel || 'Name',
        'Content Type': placeholders.searchContentTypeLabel || 'Content Type',
        Content: placeholders.searchContentLabel || 'Content',
        Product: placeholders.searchProductLabel || 'Product',
        Updated: placeholders.searchUpdatedLabel || 'Updated',
        Role: placeholders.searchRoleLabel || 'Role',
        Date: placeholders.searchDateLabel || 'Date',
        'Newest First': placeholders.searchNewestFirstLabel || 'Newest First',
        'Oldest First': placeholders.searchOldestFirstLabel || 'Oldest First',
        'Most Likes': placeholders.searchMostLikesLabel || 'Most Likes',
        'Most Replies': placeholders.searchMostRepliesLabel || 'Most Replies',
        'Most Views': placeholders.searchMostViewsLabel || 'Most Views',
        clear: placeholders.searchClearLabel || 'Clear',
        filters: placeholders.searchFiltersLabel || 'Filters',
      });

      const trackingHandler = (event) => {
        const isResizeAction = event?.detail?.callFrom === 'resize';
        if (isResizeAction) {
          return;
        }
        const searchState = searchInterface.engine?.state;
        const trackingData = searchState && generateAdobeTrackingData(searchState);
        if (trackingData) {
          if (!eventFiredOnPageLoad) {
            eventFiredOnPageLoad = true;
            const pageloadEvent = new CustomEvent(CUSTOM_EVENTS.PAGE_LOAD_EVENT, {
              detail: {
                trackingData,
              },
            });
            document.dispatchEvent(pageloadEvent);
          } else {
            const { lang } = getPathDetails();
            pushPageDataLayer(lang, trackingData);
          }
        }
      };

      document.addEventListener(CUSTOM_EVENTS.NO_RESULT_FOUND, () => {
        const skeleton = block.querySelector('.atomic-search-load-skeleton');
        if (skeleton) {
          block.removeChild(skeleton);
        }
        revealResultList(block);
        const baseSummaryQueryEl = block.querySelector('atomic-query-summary');
        if (baseSummaryQueryEl) {
          baseSummaryQueryEl.dataset.observed = '';
        }
        trackingHandler();
      });

      document.addEventListener(CUSTOM_EVENTS.RESULT_FOUND, () => {
        // Restore the page shimmer only when returning from no-results with an empty list.
        // Re-covering a list that is already painting stacked skeletons and caused flicker.
        const list = block.querySelector('atomic-folded-result-list');
        const hasResults = (list?.shadowRoot?.querySelectorAll('atomic-result').length || 0) > 0;
        if (!block.querySelector('.atomic-search-load-skeleton') && !hasResults) {
          renderAtomicShimmer(true);
        }
        setTimeout(() => {
          commonActionHandler();
        }, 200);
      });

      document.addEventListener(CUSTOM_EVENTS.RESULT_UPDATED, trackingHandler);
    });
  };

  renderAtomicShimmer();
  initiateCoveoAtomicSearch().then(async () => {
    try {
      placeholders = await fetchLanguagePlaceholders();
    } catch {
      // no-op
    }
    const atomicUIElements = getCoveoAtomicMarkup(placeholders);
    block.appendChild(atomicUIElements);
    handleAtomicLibLoad();
  });
}
