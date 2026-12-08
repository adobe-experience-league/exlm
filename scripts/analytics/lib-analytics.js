/* eslint-disable no-console */
import { queueAnalyticsEvent } from './analytics-queue.js';

const lang = document.querySelector('html').lang || 'en';
export const microsite = /^\/(developer|events|landing|overview|tools|welcome)/.test(window.location.pathname);
export const migratedMicrosite = /^\/en\/tools\//.test(window.location.pathname);
export const search = window.location.pathname === '/search.html' || window.location.pathname === `/${lang}/search`;
export const docs = window.location.pathname.indexOf('/docs') !== -1;
export const courses = document.querySelector('meta[name="theme"]')?.content.includes('course-') || false;
export const browse = document.querySelector('meta[name="theme"]')?.content.includes('browse-') || false;
export const browseProduct = document.querySelector('meta[name="theme"]')?.content.includes('browse-product') || false;
export const playlist = window.location.pathname.indexOf('/playlists') !== -1;
export const type = document.querySelector('meta[name="type"]')?.content?.toLowerCase() || '';

const featureAttribute = document.querySelector('meta[name="feature-attribute"]')?.content.toLowerCase() || '';
const subSolution = document.querySelector('meta[name="sub-solution"]')?.content || '';
const solutionVersion = document.querySelector('meta[name="version"]')?.content || '';
const docType = document.querySelector('meta[name="doc-type"]')?.content || '';
const duration = document.querySelector('meta[name="duration"]')?.content || '';

/**
 * Helper function to get meta tag content
 * @param {string} name - The name attribute of the meta tag
 * @returns {string} The content of the meta tag or empty string
 */
const getMetaContent = (name) => document.querySelector(`meta[name="${name}"]`)?.content || '';

const solution = getMetaContent('solution')?.split(',')[0].toLowerCase() || '';
const fullSolution = getMetaContent('solution');
const feature = getMetaContent('feature')?.toLowerCase() || '';
const role = getMetaContent('role');
const subFeature = getMetaContent('sub-feature')?.toLowerCase() || '';
const level = getMetaContent('level');
const topic = getMetaContent('topic');
const industry = getMetaContent('industry');

const UEFilters = {
  Role: '',
  ContentType: '',
  ExperienceLevel: '',
  KeywordSearch: '',
  BrowseByTopic: '',
  BrowseResults: '',
};

export const pageName = (language) => {
  // Validate if subsolution or solutionversion is not empty
  const lroot = window.location.pathname.endsWith('docs');
  // eslint-disable-next-line prefer-template
  let result = lroot ? ':home' : `:${solution ? solution + ':' : ''}${type ? type + ':' : ''}`;

  if (result.endsWith(':')) {
    if (language === 'en') {
      result += document.querySelector('title').innerText.split('|')[0].trim();
    } else {
      result += document.querySelector('meta[name="english-title"]')
        ? document.querySelector('meta[name="english-title"]').content.split('|')[0].trim()
        : '';
    }
  }

  let responseStr = `xl:`;

  if (docs) {
    responseStr += 'docs';
  } else if (browse) {
    responseStr += 'learn:browse';
  } else {
    responseStr += 'learn';
  }

  responseStr += result;

  return responseStr.toLowerCase();
};

/**
 * Builds the `user` object pushed on analytics events, fetching the merged profile when
 * available. Falls back to an unauthenticated shape on error or when signed out.
 * @returns {Promise<{ user: object, userData: object|null }>}
 */
async function getDataLayerUserDetails() {
  const user = {
    userDetails: {
      userAccountType: '',
      userAuthenticatedStatus: 'unauthenticated',
      userAuthenticatedSystem: 'ims',
      userID: '',
      userLanguageSetting: [],
      learningInterest: [],
      role: [],
      experienceLevel: [],
      industry: [],
      notificationPref: false,
      org: '',
      orgs: [],
      userCorporateName: '',
    },
  };

  let userData = null;

  try {
    // eslint-disable-next-line import/no-cycle
    const { defaultProfileClient } = await import('../auth/profile.js');
    userData = await defaultProfileClient.getMergedProfile();
    if (userData) {
      // Prefer IMS authId so userID remains stable across org/account switches
      const stableAuthId = userData?.authId || userData?.userId || '';

      // Detect new signup: true if user hasn't seen signup modal yet
      const isNewSignUp = !userData.interactions?.some((interaction) => interaction.event === 'modalSeen');

      user.userDetails = {
        ...user.userDetails,
        userAccountType: userData.account_type,
        userAuthenticatedStatus: 'logged in',
        userID: stableAuthId,
        userLanguageSetting: userData.preferred_languages || ['en-us'],
        learningInterest: userData.interests || [],
        role: userData.role || [],
        experienceLevel: userData.level || [],
        solutionLevel: userData.solutionLevels || [],
        certifications: userData.certifications || [],
        industry: userData.industryInterests || [],
        notificationPref: userData.emailOptIn === true,
        org: userData.org || '',
        orgs: userData.orgs || [],
        userCorporateName: userData.orgs.find((o) => o.orgId === userData.org)?.orgName ?? '',
        newSignUp: isNewSignUp,
      };

      // get a list of all courses titles and ids with awards.timestamp property
      // Get arrays of completed courses names and their IDs (where awards.timestamp and course.name exist)
      const completedCourses = (userData?.courses_v2 || []).filter(
        (course) => course?.awards?.timestamp && course.name,
      );
      user.userDetails.courses = completedCourses.length ? completedCourses.map((course) => course.name) : [];
      user.userDetails.coursesID = completedCourses.length ? completedCourses.map((course) => course.courseId) : [];
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Error getting user profile:', e);
  }

  return { user, userData };
}

export async function pushPageDataLayer(language, searchTrackingData) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  let courseObj = null;
  let moduleObj = null;
  let stepObj = null;
  let coursePreviousPageName = 'xl:learn:courses';

  // Get the previous page URL from document.referrer
  const referrerUrl = document.referrer ? document.referrer.replace(/^https?:\/\//, '').replace(/#.*$/, '') : '';

  if (courses) {
    const { getCurrentStepInfo, getCurrentCourseMeta } = await import('../courses/course-utils.js');

    const stepInfo = await getCurrentStepInfo();
    const courseMeta = await getCurrentCourseMeta();
    const parts = courseMeta?.url.split('/').filter(Boolean).slice(1).join('/');

    const courseTitle = courseMeta?.heading || '';
    const courseId = parts ? `${parts}` : '';

    const courseFullSolution = courseMeta?.solution || '';
    const courseSolution = courseFullSolution.split(',')[0].trim() || '';

    const courseRole = courseMeta?.role || '';
    const courseLevel = courseMeta?.level || '';

    const moduleTitle = stepInfo?.moduleHeader || '';

    const isStepPage = document.querySelector('meta[name="theme"]')?.content.includes('course-step');
    const stepTitle = isStepPage ? document.querySelector('meta[property="og:title"]')?.content || '' : '';
    // Check if the current step contains a quiz block
    const hasQuizBlock = document.querySelector('.quiz') !== null;
    const stepType = hasQuizBlock ? 'quiz' : 'content';

    if (isStepPage && stepInfo) {
      if (stepInfo.currentStep === 1) {
        // For first step, previous page is the course landing page
        coursePreviousPageName += `:${courseSolution}:${courseTitle}`;
      } else {
        // For other steps, find the previous step name
        const prevStepIndex = stepInfo.currentStep - 2; // 0-based index
        if (prevStepIndex >= 0 && stepInfo.moduleSteps?.[prevStepIndex]) {
          const prevStepName = stepInfo.moduleSteps[prevStepIndex].name;
          coursePreviousPageName += `:${courseSolution}:${courseTitle}:${moduleTitle}:${prevStepName}`;
        }
      }
    }

    if (courseId) {
      courseObj = {
        title: courseTitle,
        id: courseId,
        solution: courseSolution,
        fullSolution: courseFullSolution,
        role: courseRole,
        level: courseLevel,
      };
    }
    if (moduleTitle) {
      moduleObj = { title: moduleTitle };
    }
    if (stepTitle) {
      stepObj = { title: stepTitle, type: stepType };
    }
  }

  const { user, userData } = await getDataLayerUserDetails();

  try {
    if (userData) {
      const courseInfo = (userData.courses_v2 || []).find((c) => c.courseId === courseObj?.id);
      if (courseInfo) {
        if (courseInfo?.modules && Array.isArray(courseInfo?.modules)) {
          let startTime = null;
          courseInfo.modules.forEach((mod) => {
            if (mod?.startedAt) {
              if (!startTime || new Date(mod.startedAt) < new Date(startTime)) {
                startTime = mod.startedAt;
              }
            }
          });
          if (startTime) {
            courseObj.startTime = startTime;
          }

          if (courseInfo?.awards?.timestamp) courseObj.finishTime = courseInfo.awards.timestamp;

          if (courseObj?.startTime && courseObj?.finishTime) {
            const durationMs = new Date(courseObj.finishTime) - new Date(courseObj.startTime);
            courseObj.duration = Math.round(durationMs / 60000); // duration in minutes
          }
        }
      }
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Error getting user profile:', e);
  }

  let section = 'learn';
  if (docs) {
    section = 'docs';
  } else if (microsite) {
    section = 'microsite';
  } else if (search) {
    section = 'search';
  }

  let name = pageName(language);

  if (courses) {
    let certificatePageName;
    if (document.querySelector('.course-completion.block')) {
      certificatePageName = 'certificate completion';
    }
    const subs = [
      'courses',
      courseObj?.solution || '',
      courseObj?.title || '',
      certificatePageName || moduleObj?.title || '',
      stepObj?.title || '',
    ].filter(Boolean);

    name = `xl:learn:${subs.join(':')}`;
  }

  const sections = name.replace(/^xl:(docs|learn):/, '').split(':');

  if (!browse && sections.length > 1 && !courses) {
    sections.shift();
  }
  const mainSiteSection = search ? 'search' : '';
  const containsAtomicSearch = search && !!document.querySelector(`main .atomic-search`);

  // Determine section1 value to avoid nested ternary
  let section1Value = '';
  if (sections[0] === 'perspective') {
    section1Value = 'perspectives';
  } else {
    section1Value = sections[0] || '';
  }

  const webDetails = {
    webPageDetails: {
      URL: window.location.href,
      cleanURL: window.location.href.replace(/^https?:\/\//, '').replace(/[?#].*$/, ''),
      domain: window.location.host,
      docrole: role,
      doctype: docType,
      docduration: duration,
      mainSiteSection,
      name,
      gitEdit: document.querySelector('meta[name="git-edit"]')?.content || '',
      exlId: document.querySelector('meta[name="exl-id"]')?.content || '',
      pageLanguage: language,
      pageName: name,
      pageType: 'webpage',
      pageViews: { value: 1 },
      prevPage: courseObj ? coursePreviousPageName : referrerUrl,
      userAgent: window.navigator.userAgent,
      server: window.location.host,
      siteSection: section,
      siteSubSection1: section1Value,

      siteSubSection2: sections[1] || '',

      siteSubSection3: sections[2] || '',

      siteSubSection4: sections[3] || '',

      siteSubSection5: sections[4] || '',
      solution: browseProduct ? sections[1] : solution,
      solutionVersion,
      subSolution,
      type,
      fullSolution,
      feature,
      featureAttribute,
      subFeature,
      role,
      level,
      topic,
      industry,
    },
  };
  if (containsAtomicSearch && !searchTrackingData) {
    document.addEventListener(
      'ATOMIC_SEARCH_PAGE_LOAD_EVENT',
      (e) => {
        const trackingData = e.detail?.trackingData;
        const dataLayer = {
          event: 'page loaded',
          web: webDetails,
          user,
          userGUID: user.userDetails.userID,
          ...(courseObj && { courses: courseObj }),
          ...(moduleObj && { module: moduleObj }),
          ...(stepObj && { steps: stepObj }),
        };
        if (trackingData) {
          dataLayer.search = trackingData;
        }
        window.adobeDataLayer.push(dataLayer);
      },
      { once: true },
    );
  } else {
    window.adobeDataLayer.push({
      event: 'page loaded',
      web: webDetails,
      user,
      search: searchTrackingData,
      userGUID: user.userDetails.userID,
      ...(courseObj && { courses: courseObj }),
      ...(moduleObj && { module: moduleObj }),
      ...(stepObj && { steps: stepObj }),
    });
  }
}

/**
 * Generates a component ID in the format: currentURL#componentName
 */
export function generateComponentID(componentElement, componentName) {
  const url = window.location.href.split('#')[0];
  const components = document.querySelectorAll(`[data-block-name="${componentName}"]`);
  return components.length <= 1
    ? `${url}#${componentName}`
    : `${url}#${componentName}${[...components].indexOf(componentElement) + 1 || 1}`;
}

export function pushComponentClick(data) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  window.adobeDataLayer.push({
    event: 'componentClick',
    component: data.component || '',
    componentID: data.componentID || '',
    sectionID: data.sectionID || '',
    link: {
      contentType: data.contentType || '',
      destinationDomain: data.destinationDomain || '',
      fullSolution: data.fullSolution || '',
      linkLocation: 'body',
      linkTitle: data.linkTitle || '',
      linkType: data.linkType || '',
      solution: data.solution || '',
      position: String(data.position ?? ''),
    },
  });
}

export async function pushLinkClick(e) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  const viewMoreLess = e.target.parentElement?.classList?.contains('view-more-less');
  const isCourseStartCTA = e.target.closest('.course-breakdown-header-start-button');
  const header = e.target.closest('.header');
  const nearestNavItem = e.target.closest('.nav-item');
  const navigation = nearestNavItem?.classList.contains('nav-item-leaf')
    ? nearestNavItem.parentElement?.closest('.nav-item:not(.nav-item-leaf)')
    : nearestNavItem;
  const getPageSolution = () => document.querySelector('meta[name="solution"]')?.content?.split(',')[0].trim() || '';

  let linkLocation = 'unidentified';
  if (e.target.closest('.rail-right') || e.target.closest('.mini-toc-wrapper')) {
    linkLocation = 'mtoc';
  } else if (e.target.closest('.rail-left')) {
    linkLocation = 'toc';
  } else if (header) {
    linkLocation = 'header';
  } else if (e.target.closest('.footer-container')) {
    linkLocation = 'footer';
  } else if (e.target.closest('main') && docs) {
    linkLocation = 'body';
  } else if (isCourseStartCTA) {
    linkLocation = 'course landing page';
  }

  let linkType = 'other';
  let name = e.target.innerHTML;
  let destinationDomain = e.target.href;
  let linkTitle = e.target.innerHTML || '';

  /*
   * Navigation bar analytics:
   * - Use only the clicked nav item's title.
   * - Do not include the nav-item-subtitle markup/text.
   * - Get solution from the nav item instead of the page meta solution.
   */
  let navigationSolution = '';

  if (navigation) {
    navigationSolution = navigation.classList.contains('nav-item-root')
      ? getPageSolution()
      : navigation.querySelector('.nav-tab-heading')?.textContent.trim() || '';

    const titleElement = nearestNavItem?.querySelector(':scope > a') || e.target.closest('a');

    // Find the title element and exclude the subtitle from analytics.
    if (titleElement) {
      // Clone the element so the subtitle can be removed without modifying the DOM.
      const titleClone = titleElement.cloneNode(true);
      titleClone.querySelectorAll('.nav-item-subtitle').forEach((subtitle) => subtitle.remove());

      const cleanedTitle = titleClone.textContent?.trim() || '';

      if (cleanedTitle) {
        linkTitle = cleanedTitle;
        name = cleanedTitle;
      }
    }
  }

  if (!viewMoreLess && e.target.href?.match(/.(pdf|zip|dmg|exe)$/)) {
    linkType = 'download';
  } else if (viewMoreLess) {
    linkType = 'view more/less';
    destinationDomain = e.target.closest('ul').parentNode.querySelector('p').innerText;
    name = 'ExperienceEventType:web.webInteraction.linkClicks';
  } else if (isCourseStartCTA) {
    linkType = 'Custom';
    destinationDomain = window.location.href;
    const { getCurrentCourseMeta } = await import('../courses/course-utils.js');
    const courseMeta = await getCurrentCourseMeta();
    const courseTitle = courseMeta?.heading;
    linkTitle = `${e.target.innerHTML} | ${courseTitle}`;
  }

  const linkObj = {
    destinationDomain,
    linkLocation,
    linkTitle,
    linkType,
  };

  // For navigation-bar clicks, use the solution associated with the
  // navigation item. For other links, retain the existing page solution.
  if (!isCourseStartCTA) {
    linkObj.solution = navigation && navigationSolution ? navigationSolution : getPageSolution();
  }

  window.adobeDataLayer.push({
    event: 'linkClicked',
    link: linkObj,
    ...UEFilters,
    web: {
      webInteraction: {
        URL: e.target.href,
        linkClicks: { value: 1 },
        name,
        // set to other until we have examples of other types
        type: 'other',
      },
      webPageDetails: {
        pageViews: { value: 0 },
      },
    },
    asset: {
      id: '',
      interactionType: '',
    },
  });
}

export function handleComponentClick(e) {
  const component = e.target.closest('[data-block-name]');
  if (!component) return;

  // Check if the component is browse card
  const hasBrowseCardClass = (element) => {
    if (!element) return false;
    if (element.classList?.contains('browse-card')) return true;
    return hasBrowseCardClass(element.parentElement);
  };

  // Only trigger componentClick for non-browse-card components
  if (!hasBrowseCardClass(component) && !hasBrowseCardClass(e.target)) {
    let headerText = '';
    let currentElement = e.target;
    while (currentElement && currentElement !== component) {
      const closestHeader = currentElement.querySelector('h1,h2,h3,h4');
      if (closestHeader) {
        headerText = closestHeader.innerText.trim();
        break;
      }
      currentElement = currentElement.parentElement;
    }

    const componentName = component.dataset.blockName;
    const componentID = generateComponentID(component, componentName);
    const gridCard = e.target.closest('.grid-card');
    const cardPosition = gridCard?.dataset?.cardPosition;
    const linkTitle = e.target.innerHTML || '';
    const destinationDomain = e.target.href;

    // Find the section ID that this component belongs to
    const section = component.closest('.section');
    const sectionID = section?.dataset?.sectionId || '';

    const componentClickData = {
      component: componentName,
      componentID,
      sectionID,
      linkTitle,
      linkType: headerText,
      destinationDomain,
    };

    // Only add position for grid-cards component
    if (componentName === 'grid-cards' && cardPosition) {
      componentClickData.position = cardPosition;
    }

    pushComponentClick(componentClickData);
  }
}

/**
 * Pushes a video event straight to the data layer.
 * @param {Video} video
 * @param {string} event
 */
function pushVideoEventToDataLayer(video, event = 'videoPlay') {
  const { title, description, url, milestone } = video;

  const rawDuration = video.duration;
  const parsedDuration =
    typeof rawDuration === 'string' && rawDuration.trim() !== '' ? Number(rawDuration) : rawDuration;
  const normalizedDuration =
    typeof rawDuration === 'string' && Number.isNaN(parsedDuration) ? rawDuration : parsedDuration;
  // Numeric strings are coerced; zero/non-finite numbers emit ''; nonnumeric strings pass through unchanged.
  let videoDuration = rawDuration || '';
  if (typeof normalizedDuration === 'number') {
    videoDuration = Number.isFinite(normalizedDuration) && normalizedDuration !== 0 ? normalizedDuration : '';
  }
  const videoSolution = video.solution || solution || '';
  const videoFullSolution = video.fullSolution || fullSolution || '';
  const videoId = video.id || '';
  window.adobeDataLayer = window.adobeDataLayer || [];

  window.adobeDataLayer.push({
    event,
    video: {
      id: videoId,
      title,
      description,
      url,
      duration: String(videoDuration),
      solution: videoSolution,
      fullSolution: videoFullSolution,
      ...(milestone !== undefined && { milestone }),
    },
    web: {
      webPageDetails: {
        type,
        solution,
        feature,
        URL: window.location.href,
        domain: window.location.host,
      },
    },
  });
}

/**
 * Used to push a video event to the data layer.
 * Routed through the analytics queue so it never lands before the `page loaded`
 * event, e.g. when a video auto-plays before pushPageDataLayer resolves.
 * @param {Video} video
 * @param {string} event
 */
export function pushVideoEvent(video, event = 'videoPlay') {
  queueAnalyticsEvent(pushVideoEventToDataLayer, video, event);
}

/**
 * Creates a tracker that pushes a single `videoMilestone` event to the data layer
 * once per percentage threshold as playback position crosses it, with the crossed
 * threshold on `video.milestone`. MPC has no native milestone/quartile message, so
 * thresholds are derived from the `tick` message's currentTime against a known
 * total duration.
 *
 * `startTime` seeds already-crossed thresholds as fired so resuming a
 * partially-watched video doesn't re-report milestones reached in an earlier session.
 * @param {Video} video
 * @param {number[]} [thresholds]
 * @param {number} [startTime]
 * @returns {(currentTime: number) => void}
 */
export function createVideoMilestoneTracker(video, thresholds = [25, 50, 75], startTime = 0) {
  const totalDuration = Number(video.duration);
  const fired = new Set();
  if (totalDuration) {
    const startPercent = (startTime / totalDuration) * 100;
    thresholds.forEach((threshold) => {
      if (startPercent >= threshold) fired.add(threshold);
    });
  }
  return (currentTime) => {
    if (!totalDuration || fired.size === thresholds.length) return;
    const percent = (currentTime / totalDuration) * 100;
    thresholds.forEach((threshold) => {
      if (percent >= threshold && !fired.has(threshold)) {
        fired.add(threshold);
        pushVideoEvent({ ...video, milestone: threshold }, 'videoMilestone');
      }
    });
  };
}

export function assetInteractionModel(id, assetInteractionType, options) {
  const { filters, trackingInfo } = options || {};
  window.adobeDataLayer = window.adobeDataLayer || [];
  const dataLayerFilters = { ...UEFilters };
  Object.assign(dataLayerFilters, filters);

  // assetId is set to the current docs page articleId if id param value is null
  const assetId = id || ((document.querySelector('meta[name="id"]') || {}).content || '').trim();
  window.adobeDataLayer.push({
    link: {
      destinationDomain: '',
      linkLocation: '',
      linkTitle: '',
      linkType: '',
      solution: '',
    },
    ...(trackingInfo?.course && { courses: trackingInfo.course }),
    ...dataLayerFilters,
    event: 'assetInteraction',
    asset: {
      id: assetId,
      interactionType: assetInteractionType,
    },
  });
}

/**
 * Used to push a signup modal event to the data layer
 * @param {HTMLButtonElement} target
 * @param {String} action
 */
export function pushSignupEvent(target, action) {
  const signupStep = target.closest('.signup-dialog-container')?.classList[1] || '';
  const stepDLValue = signupStep?.split('-')[0].replace('step', 'step ');
  window.adobeDataLayer = window.adobeDataLayer || [];

  window.adobeDataLayer.push({
    event: 'signup-dialog',
    eventType: action === 'show-modal' ? 'web.webinteraction.linkClicks' : 'web.webinteraction.assetInteraction',
    signupDialog: {
      action: `sign up dialog ${action}`,
      step: stepDLValue,
      buttontext: action,
    },
    web: {
      webInteraction: {
        URL: '',
        linkClicks: { value: 1 },
        name: `sign up dialog ${stepDLValue}`,
        type: 'other',
      },
      webPageDetails: {
        pageViews: { value: 0 },
      },
    },
  });
}

/**
 * Pushes video metadata to the data layer on page load,
 * including videoId, thumbnail URL, and video URL.
 * @param {string} videoId - The MPC video ID.
 * @param {string} videoUrl - URL to the MPC video.
 * @param {string} thumbnailUrl - Thumbnail image URL.
 */
export function pushVideoMetadataOnLoad(videoId, videoUrl, thumbnailUrl) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  window.adobeDataLayer.push({
    event: 'videoMetadata',
    video: {
      url: videoUrl,
      thumbnailUrl,
      id: videoId,
    },
  });
}

/**
 * Fetches course, module, and step information for analytics events
 * @param {string} stepType - The type of step ('quiz' or 'content')
 * @param {Object} [existingStepInfo] - Optional existing step info object
 * @returns {Promise<Object>} Object containing course, module, and step information
 */
export async function getEventInfo(stepType = 'content', existingStepInfo = null) {
  try {
    const { getCurrentStepInfo, getCurrentCourseMeta } = await import('../courses/course-utils.js');

    const stepInfo = existingStepInfo || (await getCurrentStepInfo());
    const courseMeta = await getCurrentCourseMeta();
    const parts = courseMeta?.url.split('/').filter(Boolean).slice(1).join('/');

    const courseTitle = courseMeta?.heading || '';
    const courseId = parts ? `/${parts}` : '';

    const courseFullSolution = courseMeta?.solution || '';
    const courseSolution = courseFullSolution.split(',')[0].trim() || '';

    const courseRole = courseMeta?.role || '';
    const courseLevel = courseMeta?.level || '';

    const moduleTitle = stepInfo?.moduleHeader || '';

    // Get step title either from meta tag or from step info
    let stepTitle = document.querySelector('meta[property="og:title"]')?.content || '';

    // If we have step info and no title from meta tag, try to get it from step info
    if (stepInfo && !stepTitle && stepInfo.moduleSteps) {
      const currentStep = stepInfo.moduleSteps.find((step) => step.url === window.location.pathname);
      if (currentStep) {
        stepTitle = currentStep.name;
      }
    }

    return {
      courses: {
        title: courseTitle,
        id: courseId,
        solution: courseSolution,
        fullSolution: courseFullSolution,
        role: courseRole,
        level: courseLevel,
      },
      module: {
        title: moduleTitle,
      },
      steps: {
        title: stepTitle,
        type: stepType,
      },
    };
  } catch (e) {
    console.error('Error getting event info:', e);
    return {
      courses: { title: '', id: '', solution: '', fullSolution: '', role: '', level: '' },
      module: { title: '' },
      steps: { title: '', type: stepType },
    };
  }
}

// @returns {Promise<Object>} Object containing course, module, and step information

export async function getQuizEventInfo() {
  return getEventInfo('quiz');
}

/**
 * Used to push a quiz event to the data layer
 * @param {string} eventName - The name of the event (quizStart, quizSubmit, quizCompleted)
 */
export async function pushQuizEvent(eventName) {
  if (!courses) return;

  try {
    const eventData = await getEventInfo('quiz');

    window.adobeDataLayer = window.adobeDataLayer || [];
    window.adobeDataLayer.push({
      event: eventName,
      ...eventData,
    });
  } catch (e) {
    // Log error but don't throw to prevent breaking the user experience
    console.error(`Error pushing quiz event ${eventName}:`, e);
  }
}

/**
 * Pushes a profile-update "request sent" event to the data layer (courses only).
 * @param {string|number} message - Description/code of the profile update request being sent
 */
export async function pushProfileUpdateRequestSentEvent(message) {
  if (!courses) return;

  try {
    const { courses: coursesInfo, module } = await getEventInfo('quiz');

    window.adobeDataLayer = window.adobeDataLayer || [];
    window.adobeDataLayer.push({
      event: 'ProfileUpdateRequestSent',
      profileAPI: {
        requestMessage: message,
        timeStamp: new Date().toISOString(),
      },
      courses: coursesInfo,
      module,
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Error pushing profile update request-sent event:', e);
  }
}

/**
 * Pushes a profile-update "response received" event to the data layer (courses only).
 * @param {string|number} message - HTTP status code on success, or failure status/reason
 */
export async function pushProfileUpdateRequestReceivedEvent(message) {
  if (!courses) return;

  try {
    const { courses: coursesInfo, module } = await getEventInfo('quiz');

    window.adobeDataLayer = window.adobeDataLayer || [];
    window.adobeDataLayer.push({
      event: 'ProfileUpdateRequestReceived',
      profileAPI: {
        requestMessage: message,
        timeStamp: new Date().toISOString(),
      },
      courses: coursesInfo,
      module,
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Error pushing profile update response-received event:', e);
  }
}

/**
 * Pushes a Next-button-enabled impression event to the data layer (courses only).
 */
export async function pushNextButtonImpressionEvent() {
  if (!courses) return;

  try {
    const { courses: coursesInfo, module } = await getEventInfo('quiz');

    window.adobeDataLayer = window.adobeDataLayer || [];
    window.adobeDataLayer.push({
      event: 'nextButtonImpression',
      courses: coursesInfo,
      module,
    });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Error pushing next button impression event:', e);
  }
}

/**
 * Used to push a product interests event to the data layer
 * @param {string} id - The product id.
 * @param {string} title - The product interest title.
 * @param {string} type - The product selection/deselection.
 */
export function pushProductInterestsEvent(id, title, selectionType) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  window.adobeDataLayer.push({
    event: 'productInterestsEvent',
    productInterests: {
      productId: id,
      productTitle: title,
      productSelectionType: selectionType,
      timestamp: new Date().toISOString(),
    },
  });
}

/**
 * Used to push a guide play event to the data layer
 * @param {Object} guide - Guide information
 * @param {string} guide.title - Guide title in format "guide title:step number:slide title"
 * @param {string} guide.trigger - Action that triggered the event (play, next, previous, autoplay)
 * @param {string} guide.steps - Total number of slides in the guide
 * @param {boolean} audioOn - Whether audio is on or off
 */
export function pushGuidePlayEvent(guide, audioOn) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  const audioStatus = audioOn ? 'audio on' : 'audio off';

  window.adobeDataLayer.push({
    event: 'guidePlay',
    guide: {
      title: guide.title,
      trigger: `${guide.trigger}:${audioStatus}`,
      steps: guide.steps,
    },
  });
}

/**
 * Used to push a guide autoplay event to the data layer
 * @param {Object} guide - Guide information
 * @param {string} guide.title - Guide title in format "guide title:step number:slide title"
 * @param {string} guide.trigger - Action that triggered the event (play, next, previous, autoplay)
 * @param {string} guide.steps - Total number of slides in the guide
 * @param {boolean} audioOn - Whether audio is on or off
 * @param {string} stepIndex - Current step index
 * @param {string} blockId - Block identifier for the slides component
 */
export function pushGuideAutoPlayEvent(guide, audioOn) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  const audioStatus = audioOn ? 'audio on' : 'audio off';

  window.adobeDataLayer.push({
    event: 'guideAutoPlay',
    guide: {
      title: guide.title,
      trigger: `${guide.trigger}:${audioStatus}`,
      steps: guide.steps,
    },
  });
}

/**
 * Pushes the stepsStart event to the adobeDataLayer when a user begins a step
 * This event should not be triggered for quiz steps as they already have quizstart event
 * @param {Object} stepInfo - The step information object from getCurrentStepInfo()
 */
export async function pushStepsStartEvent(stepInfo) {
  if (!courses || !stepInfo) return;

  // Check if the current step is a quiz step
  const isQuizStep = stepInfo.isQuiz || document.querySelector('.quiz') !== null;

  // Don't trigger the event for quiz steps
  if (isQuizStep) {
    return;
  }

  try {
    const eventData = await getEventInfo('content', stepInfo);

    window.adobeDataLayer = window.adobeDataLayer || [];
    window.adobeDataLayer.push({
      event: 'stepsStart',
      ...eventData,
    });
  } catch (e) {
    // Log error but don't throw to prevent breaking the user experience
    console.error('Error pushing stepsStart event:', e);
  }
}

/**
 * Pushes a course certificate event to the Adobe data layer.
 * @param {Object} trackingData - Tracking data
 * @param {string} trackingData.action - The action performed, e.g., 'download' or 'share'
 * @param {string} trackingData.title - Title of the course
 * @param {string} trackingData.id - ID of the course
 * @param {string} trackingData.solution - Solution related to the course
 * @param {string} trackingData.role - Role associated with the course
 * @param {string} trackingData.linkTitle - CTA text for the button
 * @param {string} trackingData.destinationDomain - Destination domain for the link
 */
export function pushCourseCertificateEvent(trackingData) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  let eventName;
  let linkType;
  if (trackingData.action === 'download') {
    eventName = 'courseCertificateDownload';
    linkType = 'Download';
  } else if (trackingData.action === 'share') {
    eventName = 'courseCertificateShare';
    linkType = 'Share';
  }

  const courseSolutionFull = trackingData.fullSolution || trackingData.solution;

  const dataLayerEntry = {
    event: eventName,
    link: {
      linkTitle: trackingData.linkTitle,
      linkLocation: 'Body',
      linkType,
      destinationDomain: trackingData.destinationDomain,
    },
    courses: {
      title: trackingData.title,
      id: trackingData.id,
      solution: trackingData.solution,
      fullSolution: courseSolutionFull,
      role: trackingData.role,
      level: trackingData.level || '',
    },
  };

  window.adobeDataLayer.push(dataLayerEntry);
}

export async function pushCourseCompletionEvent(courseId, currentCourses) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  const { getCurrentCourseMeta } = await import('../courses/course-utils.js');
  const courseMeta = await getCurrentCourseMeta();

  const courseInfo = currentCourses.find((c) => c.courseId === courseId);
  let startTime = null;
  const finishTime = courseInfo?.awards?.timestamp || '';
  let courseDuration = null;

  if (courseInfo?.modules && Array.isArray(courseInfo?.modules)) {
    courseInfo.modules.forEach((mod) => {
      if (mod?.startedAt) {
        if (!startTime || new Date(mod.startedAt) < new Date(startTime)) {
          startTime = mod.startedAt;
        }
      }
    });

    if (startTime && finishTime) {
      const durationMs = new Date(finishTime) - new Date(startTime);
      courseDuration = Math.round(durationMs / 60000); // duration in minutes
    }
  }

  const courseFullSolution = courseMeta?.solution || '';
  const courseSolution = courseFullSolution?.split(',')[0].trim() || '';

  window.adobeDataLayer.push({
    event: 'coursesCompleted',
    courses: {
      title: courseMeta?.heading || '',
      id: courseId,
      solution: courseSolution,
      fullSolution: courseFullSolution,
      role: courseMeta?.role || '',
      level: courseMeta?.level || '',
      finishTime,
      duration: courseDuration,
    },
  });
}

export async function pushModuleStartEvent(courseId) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  const { getCurrentCourseMeta, getCurrentStepInfo } = await import('../courses/course-utils.js');

  const courseMeta = await getCurrentCourseMeta();
  const stepInfo = await getCurrentStepInfo();

  const courseFullSolution = courseMeta?.solution || '';
  const courseSolution = courseFullSolution?.split(',')[0].trim() || '';

  window.adobeDataLayer.push({
    event: 'moduleStart',
    module: {
      title: stepInfo?.moduleHeader || '',
    },
    courses: {
      title: courseMeta?.heading || '',
      id: courseId || '',
      solution: courseSolution,
      fullSolution: courseFullSolution,
      role: courseMeta?.role || '',
      level: courseMeta?.level || '',
    },
  });
}

export async function pushModuleCompletionEvent(courseId) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  const { getCurrentCourseMeta, getCurrentStepInfo } = await import('../courses/course-utils.js');

  const courseMeta = await getCurrentCourseMeta();
  const stepInfo = await getCurrentStepInfo();

  const courseFullSolution = courseMeta?.solution || '';
  const courseSolution = courseFullSolution?.split(',')[0].trim() || '';

  window.adobeDataLayer.push({
    event: 'moduleCompleted',
    module: {
      title: stepInfo?.moduleHeader || '',
    },
    courses: {
      title: courseMeta?.heading || '',
      id: courseId || '',
      solution: courseSolution,
      fullSolution: courseFullSolution,
      role: courseMeta?.role || '',
      level: courseMeta?.level || '',
    },
  });
}

/**
 * Pushes a course start event to the Adobe data layer.
 * @param {Object} courseData - Course data
 * @param {string} courseData.title - Title of the course
 * @param {string} courseData.id - ID of the course
 * @param {string} courseData.solution - Solution related to the course
 * @param {string} courseData.fullSolution - Full solution (comma-separated)
 * @param {string} courseData.role - Role associated with the course
 * @param {string} courseData.level - Level (comma-separated)
 * @param {string} courseData.startTime - Start time of the course
 */
export function pushCourseStartEvent(courseData) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  window.adobeDataLayer.push({
    event: 'coursesStart',
    courses: {
      title: courseData.title,
      id: courseData.id,
      solution: courseData.solution,
      fullSolution: courseData.fullSolution || courseData.solution,
      role: courseData.role,
      level: courseData.level || '',
      startTime: courseData.startTime,
    },
  });
}

/**
 * Pushes a browse card click event to the Adobe Data Layer.
 * This event is fired whenever a user clicks on any part of a browse card.
 *
 * @param {string} eventName - The name of the event to be pushed. For bookmark events, can be 'add' or 'remove' which will be mapped to the appropriate event names.
 * @param {Object} cardData - The data object representing the browse card.
 * @param {string} [cardData.contentType] - The type of content represented by the card (e.g., "article", "video").
 * @param {string} [cardData.viewLink] - The destination URL or domain the card points to.
 * @param {string} [cardData.title] - The display title of the card.
 * @param {string} cardHeader - The header or category associated with the card (used as `linkType`).
 * @param {number|string} [cardPosition] - The card position, emitted as a string or empty string when absent.
 * @param {string} [source] - The origin context of the event (e.g., `'docs'`, `'browse-card'`). Conditionally added to `link.source` when provided.
 */
export function pushBrowseCardClickEvent(eventName, cardData, cardHeader, cardPosition, source) {
  // Map action shortcuts to event names
  const eventNameMap = {
    add: 'bookmarkLinkBrowseCard',
    remove: 'browseCardRemoveBookmark',
  };
  const finalEventName = eventNameMap[eventName] || eventName;
  const position = String(cardPosition ?? '');
  window.adobeDataLayer = window.adobeDataLayer || [];
  const product = cardData?.product;
  const cardFullSolution = Array.isArray(product) ? product.join(',') : product || '';

  const cardSolution = Array.isArray(product) ? product[0] : product?.split(',')[0]?.trim() || '';

  // Determining if the card is in list or grid view
  const eventsBlock = document.activeElement?.closest('.upcoming-event-v2, .upcoming-event');
  let viewType = null;
  let hasViewSwitcher = false;

  if (eventsBlock) {
    viewType = eventsBlock.classList.contains('list') ? 'List' : 'Grid';
    hasViewSwitcher = !!eventsBlock.querySelector('.browse-cards-view-switcher');
  }

  const dataLayerEntry = {
    event: finalEventName,
    link: {
      contentType: cardData?.contentType?.toLowerCase().trim() || '',
      fullSolution: cardFullSolution,
      solution: cardSolution || '',
      destinationDomain: cardData?.viewLink || '',
      linkTitle: cardData?.title || '',
      linkLocation: 'body',
      linkType: hasViewSwitcher && viewType ? `${viewType} | ${cardHeader}` : cardHeader,
      position,
    },
  };

  if (source) {
    dataLayerEntry.link.source = source;
  }

  // Deprecated browseCardClicked event (using componentClick instead); other browseCard events(copy,bookmark,toggles) remain active
  if (eventName !== 'browseCardClicked') {
    window.adobeDataLayer.push(dataLayerEntry);
  }

  // Check if the click was on a user-action (bookmark or copy link buttons)
  const isUserAction = document.activeElement?.closest('.user-actions') !== null;

  // Only trigger componentClick event if not a user-action click
  if (!isUserAction) {
    // Get the component name
    let componentName = 'browse-card';
    const browseCardElement = document.activeElement?.closest('[data-block-name]');
    if (browseCardElement && browseCardElement.dataset.blockName) {
      componentName = browseCardElement.dataset.blockName;
    }

    const componentID = generateComponentID(browseCardElement, componentName);

    // Find the section ID that this component belongs to
    const section = browseCardElement?.closest('.section');
    const sectionID = section?.dataset?.sectionId;

    const componentClickData = {
      component: componentName,
      componentID,
      linkTitle: cardData?.title || '',
      linkType: hasViewSwitcher && viewType ? `${viewType} | ${cardHeader}` : cardHeader,
      destinationDomain: cardData?.viewLink || '',
      contentType: cardData?.contentType?.toLowerCase().trim() || '',
      solution: cardSolution || '',
      fullSolution: cardFullSolution || '',
      position,
    };

    if (sectionID) {
      componentClickData.sectionID = sectionID;
    }

    pushComponentClick(componentClickData);
  }
}

/**
 * Pushes a browse filter search event to the Adobe Data Layer.
 * This event is fired whenever a user clicks on any part of a browse card.
 * This event is fired when users interact with search and filter functionality.
 *
 * @param {string} searchType - Type of search: "filter", "search", or "filter+search"
 * @param {string} [filterType] - Comma-separated list of filter categories
 * @param {string} [filterValue] - Comma-separated list of filter values aligned with filterType
 * @param {string} [searchValue] - Keyword entered by user
 * @param {number} results - Integer count of results returned
 */
export function pushBrowseFilterSearchEvent(searchType, filterType, filterValue, searchValue, results) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  const dataLayerEntry = {
    event: 'browseFilterSearch',
    input: {
      searchType,
      results,
    },
  };

  // Adding appropriate properties based on searchType
  if (searchType === 'filter' || searchType === 'filter+search') {
    dataLayerEntry.input.filterType = filterType;
    dataLayerEntry.input.filterValue = filterValue;
  }

  if (searchType === 'search' || searchType === 'filter+search') {
    dataLayerEntry.input.searchValue = searchValue;
  }

  window.adobeDataLayer.push(dataLayerEntry);
}

/**
 * Pushes a browse filter search clear event to the Adobe Data Layer.
 * This event is fired when users click the Clear Filters button.
 *
 * @param {string} searchType - Type of search that was used before clearing
 * @param {string} [filterType] - Comma-separated list of filter categories before clearing
 * @param {string} [filterValue] - Comma-separated list of filter values before clearing
 * @param {string} [searchValue] - Keyword entered before clearing
 * @param {number} results - Integer count of results before clearing
 */
export function pushBrowseFilterSearchClearEvent(searchType, filterType, filterValue, searchValue, results) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  const dataLayerEntry = {
    event: 'browseFilterSearchClear',
    input: {
      searchType,
      results,
    },
  };

  // Adding appropriate properties based on searchType
  if (searchType === 'filter' || searchType === 'filter+search') {
    dataLayerEntry.input.filterType = filterType;
    dataLayerEntry.input.filterValue = filterValue;
  }

  if (searchType === 'search' || searchType === 'filter+search') {
    dataLayerEntry.input.searchValue = searchValue;
  }

  window.adobeDataLayer.push(dataLayerEntry);
}

/**
 * Pushes an events filter/search interaction event to the Adobe Data Layer.
 * Fired when a user selects a filter or submits a keyword in the events-search block.
 *
 * @param {Object} params
 * @param {string} params.linkTitle - e.g. 'events filter apply' or 'search events'
 * @param {string} params.linkType - e.g. 'filter' or 'search text box'
 * @param {string} [params.destinationDomain] - Defaults to the current page URL
 * @param {number} [params.count=0] - Result count after the interaction
 * @param {number} [params.depth=1]
 * @param {Object} [params.filter] - { product: [], eventType: [], series: [] }
 * @param {string} [params.sortBy='relevancy']
 * @param {string} [params.term] - Keyword entered in the search box
 */
export async function pushEventsFilterSearchEvent({
  linkTitle,
  linkType,
  destinationDomain,
  count = 0,
  depth = 1,
  filter = {},
  sortBy = 'relevancy',
  term = '',
} = {}) {
  window.adobeDataLayer = window.adobeDataLayer || [];
  const { user, userData } = await getDataLayerUserDetails();

  window.adobeDataLayer.push({
    event: 'eventsFilterSearch',
    eventType: 'web.webInteraction.eventsFilterSearch',
    link: {
      linkTitle: linkTitle || '',
      linkLocation: 'events page',
      linkType: linkType || '',
      destinationDomain: destinationDomain || window.location.href,
    },
    eventHubFilter: {
      Count: count,
      depth,
      filter: {
        product: (filter.product || []).join(','),
        eventType: (filter.eventType || []).join(','),
        series: (filter.series || []).join(','),
      },
      sortBy,
      term,
    },
    ...(userData && { user }),
  });
}

/**
 * Pushes a "clear all filters" link click event to the Adobe Data Layer for the events-search block.
 *
 * @param {string} [destinationDomain] - Defaults to the current page URL
 */
export async function pushEventsClearFiltersEvent(destinationDomain) {
  window.adobeDataLayer = window.adobeDataLayer || [];
  const { user, userData } = await getDataLayerUserDetails();

  window.adobeDataLayer.push({
    event: 'linkClicked',
    eventType: 'web.webInteraction.linkclicks',
    link: {
      linkTitle: 'clear all filters clicked',
      linkLocation: 'events page',
      linkType: 'link',
      destinationDomain: destinationDomain || window.location.href,
    },
    ...(userData && { user }),
  });
}

/**
 * Pushes a grid toggle event to the Adobe Data Layer.
 * This event is fired when users switch to grid view.
 * @param {string} cardHeader - The header associated with the block.
 */
export function pushGridToggleEvent(cardHeader) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  window.adobeDataLayer.push({
    event: 'browseCardGridToggle',
    link: {
      linkType: cardHeader,
    },
  });
}

/**
 * Pushes a list toggle event to the Adobe Data Layer.
 * This event is fired when users switch to list view.
 * @param {string} cardHeader - The header associated with the block.
 */
export function pushListToggleEvent(cardHeader) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  window.adobeDataLayer.push({
    event: 'browseCardListToggle',
    link: {
      linkType: cardHeader,
    },
  });
}

function pushComponentImpressionEvent(data) {
  window.adobeDataLayer.push({
    event: 'componentImpression',
    component: data.component || '',
    componentID: data.componentID || '',
    link: {
      contentType: data.contentType || '',
      destinationDomain: data.destinationDomain || '',
      fullSolution: data.fullSolution || '',
      linkLocation: data.linkLocation || '',
      linkTitle: data.linkTitle || '',
      linkType: data.linkType || '',
      solution: data.solution || '',
    },
  });
}

export function setupComponentImpressions() {
  window.adobeDataLayer = window.adobeDataLayer || [];

  const visibilityState = new WeakMap();
  const debounceTimers = new WeakMap();
  const DEBOUNCE_TIME = 2000;

  const componentSelectors = [
    '[data-block-name="marquee"]',
    '[data-block-name="columns"]',
    '[data-block-name="announcement-ribbon"]',
    '[data-block-name="media"]',
    '[data-block-name="detailed-teaser"]',
    '[data-block-name="carousel"] [data-panel]',
    '[data-block-name="authorable-card"]',
  ];

  function fireImpression(unit) {
    if (unit.hasAttribute('data-panel') && !unit.classList.contains('active')) {
      return;
    }

    const currentUrl = window.location.href.split('#')[0];
    const component = unit.closest('[data-block-name]');
    const componentName = component?.dataset.blockName || 'unknown';

    let componentID = currentUrl;

    if (component) {
      const allComponentsOfType = document.querySelectorAll(`[data-block-name="${componentName}"]`);

      let instanceNumber = 1;
      for (let i = 0; i < allComponentsOfType.length; i += 1) {
        if (allComponentsOfType[i] === component) break;
        instanceNumber += 1;
      }

      componentID =
        allComponentsOfType.length > 1
          ? `${currentUrl}#${componentName}${instanceNumber}`
          : `${currentUrl}#${componentName}`;
    }

    let links = [];
    let isAuthorableCard = false;

    if (unit.classList.contains('browse-card')) {
      isAuthorableCard = true;
      const anchor = unit.closest('a[href]');
      if (anchor) links = [anchor];
    } else {
      links = unit.querySelectorAll('a[href]');
    }

    if (links.length) {
      links.forEach((link) => {
        let linkTitleText = '';
        let contentType = '';
        let componentSolution = '';
        let componentFullSolution = '';
        let headerText = '';
        if (isAuthorableCard) {
          linkTitleText = unit.querySelector('.browse-card-title-text')?.innerText?.trim() || '';
          headerText = component?.querySelector('h1,h2,h3,h4')?.textContent?.trim() || '';
          contentType =
            unit.closest('[data-analytics-content-type]')?.getAttribute('data-analytics-content-type') || '';
          const baseSolution = unit.querySelector('.browse-card-solution-text')?.innerText?.trim() || '';

          const capitalize = (s) => s.toLowerCase().replace(/\b\w/g, (l) => l.toUpperCase());

          if (baseSolution.toLowerCase() === 'multisolution') {
            const tooltip = unit.querySelector('.tooltip-text')?.textContent?.trim() || '';
            componentFullSolution = tooltip;
            componentSolution = tooltip.split(',')[0].trim();
          } else {
            componentSolution = capitalize(baseSolution);
            componentFullSolution = capitalize(baseSolution);
          }
        } else {
          linkTitleText = link.innerText?.trim() || '';
          headerText =
            unit.querySelector('h1,h2,h3,h4')?.innerText?.trim() ||
            component?.querySelector('h1,h2,h3,h4')?.innerText?.trim() ||
            '';
        }
        pushComponentImpressionEvent({
          component: componentName,
          componentID,
          linkTitle: linkTitleText || '',
          linkType: headerText,
          destinationDomain: link.href || '',
          linkLocation: 'body',
          contentType,
          solution: componentSolution,
          fullSolution: componentFullSolution,
        });
      });
    } else {
      pushComponentImpressionEvent({
        component: componentName,
        componentID,
      });
    }
  }

  function cancelDebounce(unit) {
    const timer = debounceTimers.get(unit);
    if (timer) {
      clearTimeout(timer);
      debounceTimers.delete(unit);
    }
  }

  function startDebounce(unit) {
    cancelDebounce(unit);
    const timer = setTimeout(() => {
      fireImpression(unit);
    }, DEBOUNCE_TIME);
    debounceTimers.set(unit, timer);
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        const unit = entry.target;
        const isVisible = entry.isIntersecting;
        const wasVisible = visibilityState.get(unit) || false;

        if (unit.dataset.blockName === 'authorable-card') {
          const cards = unit.querySelectorAll('.browse-card');
          if (!cards.length) return;
          cards.forEach((card) => {
            visibilityState.delete(card);
            debounceTimers.delete(card);
            observer.observe(card);
          });
          observer.unobserve(unit);
          return;
        }

        if (!wasVisible && isVisible) {
          visibilityState.set(unit, true);
          startDebounce(unit);
        }

        if (wasVisible && !isVisible) {
          visibilityState.set(unit, false);
          cancelDebounce(unit);
        }
      });
    },
    { threshold: 0.6 },
  );

  document.querySelectorAll(componentSelectors.join(',')).forEach((component) => {
    if (component.dataset.blockName === 'authorable-card') {
      observer.observe(component);
    } else if (component.dataset.blockName === 'columns') {
      component.querySelectorAll(':scope > div > div').forEach((col) => {
        observer.observe(col);
      });
    } else if (component.dataset.blockName === 'carousel') {
      component.querySelectorAll('[data-panel]').forEach((panel) => {
        observer.observe(panel);
      });
    } else {
      observer.observe(component);
    }
  });
}

export function pushTopNavSearchEvent(contentTypeDropDown, searchTerm) {
  window.adobeDataLayer = window.adobeDataLayer || [];

  window.adobeDataLayer.push({
    event: 'topNavSearch',
    search: {
      contentTypeDropDown: contentTypeDropDown || '',
      searchTerm: searchTerm || '',
    },
  });
}

/**
 * Pushes the Brand Concierge widget impression event to the Adobe Data Layer.
 * Fired once, the first time the BC entry point becomes visible.
 */
export async function pushBcWidgetImpressionEvent() {
  window.adobeDataLayer = window.adobeDataLayer || [];
  const { user, userData } = await getDataLayerUserDetails();

  window.adobeDataLayer.push({
    event: 'bcWidgetImpression',
    eventType: 'web.webInteraction.bcWidgetImpression',
    link: {
      linkTitle: 'bc widget impression',
      linkLocation: 'brand concierge widget',
      linkType: 'Impression',
      destinationDomain: window.location.href,
    },
    ...(userData && { user }),
  });
}

/**
 * Pushes a Brand Concierge widget interaction event (open, close, expand,
 * collapse, clear, message submit) to the Adobe Data Layer.
 * @param {string} linkTitle - e.g. 'bc widget open', 'bc message submit'.
 * @param {{ bcChatId?: string, bcChatMessageNumber?: number }} [options] - `bcChatId` is BC's own
 * `conversationId` (captured from response:started/response:completed); `bcChatMessageNumber` is
 * the number of chat replies since the start of the conversation. Passed only for the
 * message-submit event.
 */
export async function pushBcInteractionEvent(linkTitle, { bcChatId, bcChatMessageNumber } = {}) {
  window.adobeDataLayer = window.adobeDataLayer || [];
  const { user, userData } = await getDataLayerUserDetails();

  window.adobeDataLayer.push({
    event: 'linkClicked',
    eventType: 'web.webInteraction.linkclicks',
    link: {
      linkTitle,
      linkLocation: 'brand concierge widget',
      linkType: 'button',
      destinationDomain: window.location.href,
    },
    ...(bcChatId && { bcChat: { bcChatId, bcChatMessageNumber } }),
    ...(userData && { user }),
  });
}

const SCROLL_DEPTH_THRESHOLDS = [10, 40, 70, 100];

// Milestones fire once scrolling has been quiet for this long, so a whole scroll motion
// (instant jump, fling, or animated scrollIntoView) is judged as one batch instead of
// frame-by-frame.
const SCROLL_SETTLE_MS = 200;

/**
 * Pushes a contentScroll event to the Adobe Data Layer.
 * @param {number} percentage - The scroll depth milestone reached (10, 40, 70, or 100).
 * @param {string} scrollType - How the milestone was reached: 'scroll' or 'anchor tag click'.
 * @param {boolean} isBackfilled - True when this milestone was skipped over (fast scroll or
 * anchor jump) and is being fired retroactively alongside the milestone actually reached.
 */
async function pushScrollDepthEvent(percentage, scrollType, isBackfilled) {
  window.adobeDataLayer = window.adobeDataLayer || [];
  const { user } = await getDataLayerUserDetails();

  window.adobeDataLayer.push({
    event: 'contentScroll',
    eventType: 'web.webInteraction.contentScroll',
    scroll: {
      percentageScrolled: percentage,
      scrollType,
      isBackfilled,
    },
    user,
  });
}

/**
 * Sets up scroll depth tracking for Learn and Documentation pages. Fires a contentScroll event
 * once per milestone (10%, 40%, 70%, 100%) per page view. Checks happen once scrolling has
 * settled rather than per frame, so any milestones skipped over in one scroll motion resolve
 * together.
 */
export function setupScrollDepthTracking() {
  if (window.errorCode === '404' || !(docs || (!microsite && !migratedMicrosite && !search))) return;

  const firedThresholds = new Set();
  let scrollType = 'scroll';

  async function checkThresholds() {
    const currentScrollType = scrollType;
    scrollType = 'scroll';

    const scrollTop = window.scrollY || document.documentElement.scrollTop;
    const maxScroll = document.documentElement.scrollHeight - document.documentElement.clientHeight;
    if (maxScroll <= 0) return;

    // Rounded because scrollTop is sub-pixel while scrollHeight/clientHeight are whole pixels,
    // so an exact bottom-of-page position can compute to e.g. 99.99% instead of a clean 100.
    const currentPercent = Math.round((scrollTop / maxScroll) * 100);
    const crossed = SCROLL_DEPTH_THRESHOLDS.filter(
      (threshold) => !firedThresholds.has(threshold) && currentPercent >= threshold,
    );
    if (!crossed.length) return;

    crossed.forEach((threshold) => firedThresholds.add(threshold));

    // eslint-disable-next-line no-restricted-syntax
    for (const threshold of crossed) {
      // eslint-disable-next-line no-await-in-loop
      await pushScrollDepthEvent(threshold, currentScrollType, threshold !== crossed[crossed.length - 1]);
    }
  }

  // Covers a page landing already scrolled past a threshold (restored scroll position on
  // back/forward navigation, or a #hash in the URL auto-scrolling on load) with no scroll
  // event firing afterward.
  checkThresholds();

  let settleTimer = null;
  window.addEventListener(
    'scroll',
    () => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(checkThresholds, SCROLL_SETTLE_MS);
    },
    { passive: true },
  );

  document.addEventListener(
    'click',
    (e) => {
      const anchor = e.target.closest('a[href*="#"]');
      if (!anchor) return;

      const isSamePageHash =
        anchor.hash && anchor.origin === window.location.origin && anchor.pathname === window.location.pathname;
      if (!isSamePageHash) return;

      scrollType = 'anchor tag click';
      clearTimeout(settleTimer);
      settleTimer = setTimeout(checkThresholds, SCROLL_SETTLE_MS);
    },
    true,
  );
}
