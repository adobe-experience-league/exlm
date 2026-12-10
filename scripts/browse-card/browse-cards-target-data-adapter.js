import { convertToTitleCase } from './browse-card-utils.js';
import { CONTENT_TYPES } from '../data-service/coveo/coveo-exl-pipeline-constants.js';
import { fetchLanguagePlaceholders, getPathDetails } from '../scripts.js';
import { isSignedInUser } from '../auth/profile.js';

const TARGET_EVENT_PROMO_CONTENT_TYPE = 'event promo';

export const isTargetEventPromo = (data) => data?.contentType?.trim().toLowerCase() === TARGET_EVENT_PROMO_CONTENT_TYPE;

// Exclude started or invalid Event Promos ( Upcoming Events) from target before pagination so they do not consume card slots.
export function filterTargetEventPromoCards(data, now = Date.now()) {
  return data.filter((item) => {
    if (!isTargetEventPromo(item)) return true;
    const eventTime = Date.parse(item['event-start-time']);
    if (!Number.isFinite(eventTime)) {
      return false;
    }
    if (eventTime <= now) return false;
    try {
      const registrationURL = new URL(item['event-ctaLink']);
      if (!['http:', 'https:'].includes(registrationURL.protocol)) {
        throw new TypeError('Registration URL must use HTTP or HTTPS');
      }
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return false;
    }
    return true;
  });
}

const BrowseCardsTargetDataAdapter = (() => {
  let placeholders = {};
  /**
   * Maps a result to the BrowseCards data model.
   * @param {Object} result - The result object.
   * @returns {Object} The BrowseCards data model.
   */
  const mapResultsToCardsDataModel = (data) => {
    // Single normalized read of the raw contentType so badgeTitle / viewLinkPlaceholderKey /
    // contentType / type can never silently diverge from each other.
    const baseContentType = data?.contentType?.trim() || '';
    const contentTypeKey = baseContentType.toUpperCase();
    // Generic Target "Event" records need the compound identity used by on-demand-event decoration/routing
    // downstream (decorateOnDemandEvents, browse-cards-delegate) keys off the compound value
    // Coveo sends natively for on-demand events, mirroring the same remap in
    // browse-cards-coveo-data-adaptor.js.
    const isOnDemandEvent = baseContentType.toLowerCase() === CONTENT_TYPES.EVENT.MAPPING_KEY;
    const isUpcomingEvent = isTargetEventPromo(data);
    // Normalize contentType to lowercase to match CONTENT_TYPES mapping keys
    let contentType = isOnDemandEvent
      ? CONTENT_TYPES.ON_DEMAND_EVENT.MAPPING_KEY.toLowerCase()
      : baseContentType.toLowerCase();
    let badgeTitle = isOnDemandEvent ? CONTENT_TYPES.ON_DEMAND_EVENT.LABEL : CONTENT_TYPES[contentTypeKey]?.LABEL;
    if (isUpcomingEvent) {
      contentType = CONTENT_TYPES.UPCOMING_EVENT_V2.MAPPING_KEY.toLowerCase();
      badgeTitle = CONTENT_TYPES.UPCOMING_EVENT_V2.LABEL;
    }
    const articlePath = `/${getPathDetails().lang}${data?.path}`;
    const fullURL = isUpcomingEvent ? data['event-ctaLink'] : new URL(articlePath, window.location.origin).href;
    const solutions = data?.product?.split(',').map((s) => s.trim()) || [];
    const viewLinkPlaceholderKey = `browseCard${convertToTitleCase(baseContentType)}ViewLabel`.replace(/\s+/g, '');
    const viewLinkText = placeholders[viewLinkPlaceholderKey] || `View ${baseContentType}`;

    // Extract course-related fields
    const level = data?.level || data?.el_level || '';
    const duration = data?.['course-duration'] || data?.el_course_duration || '';
    const moduleCount = data?.['course-module-count'] || data?.el_course_module_count || '';

    return {
      ...data,
      contentType, // Normalized to lowercase
      badgeTitle,
      type: contentType,
      authorInfo: {
        name: data?.authorName ? [data?.authorName] : '',
        type: data?.authorType ? [data?.authorType] : '',
      },
      product: solutions,
      tags: [],
      copyLink: fullURL,
      bookmarkLink: '',
      viewLink: fullURL,
      viewLinkText: isUpcomingEvent
        ? data['event-ctaLabel'] || placeholders.browseCardUpcomingEventViewLabel || 'Register'
        : viewLinkText,
      ...(isUpcomingEvent && {
        event: {
          time: data['event-start-time'],
          startTime: data['event-promo-startTime'] || '',
          endTime: data['event-promo-endTime'] || '',
          series: data['event-series'] || '',
          type: data['event-type'] || '',
        },
      }),
      // Course-specific fields
      el_level: level,
      el_course_duration: duration,
      el_course_module_count: moduleCount,
    };
  };

  /**
   * Enriches card data with course status from user profile.
   * @param {Array} cardData - Array of card data to enrich.
   * @returns {Promise<Array>} Enriched card data.
   */
  const enrichWithCourseStatus = async (cardData) => {
    const hasCourseCard = cardData.some((card) => card?.contentType?.toLowerCase() === 'course');
    if (!hasCourseCard) return cardData;

    const isUserSignedIn = await isSignedInUser();
    if (!isUserSignedIn) return cardData;

    try {
      const { getCurrentCourses } = await import('../courses/course-profile.js');
      const { default: BrowseCardsCourseEnricher } = await import('./browse-cards-course-enricher.js');
      const currentCourses = await getCurrentCourses();
      return BrowseCardsCourseEnricher.enrichCardsWithCourseStatus(cardData, currentCourses);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('Error enriching course status:', err);
      return cardData;
    }
  };

  const mapResultsToCardsData = async (data) => {
    try {
      placeholders = await fetchLanguagePlaceholders();
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('Error fetching placeholders:', err);
    }
    let cardData = Array.isArray(data)
      ? filterTargetEventPromoCards(data).map((result) => mapResultsToCardsDataModel(result))
      : [];

    // Enrich course cards with status information
    const hasCourseCard = cardData.some((card) => card?.contentType === 'course');
    if (hasCourseCard) {
      cardData = await enrichWithCourseStatus(cardData);
    }

    return cardData;
  };

  return {
    mapResultsToCardsData,
  };
})();

export default BrowseCardsTargetDataAdapter;
