/* eslint-disable no-console */

import {
  buildBlock,
  loadHeader,
  loadFooter,
  decorateIcons,
  decorateSections,
  decorateBlocks,
  decorateBlock,
  decorateTemplateAndTheme,
  loadBlocks,
  loadCSS,
  decorateButtons,
  getMetadata,
  loadScript,
  fetchPlaceholders,
  readBlockConfig,
  createOptimizedPicture,
  toClassName,
  loadBlock,
} from './lib-franklin.js';
import { initiateCoveoAtomicSearch } from './load-atomic-search-scripts.js';
import isFeatureEnabled from './utils/feature-flag-utils.js';
import { PLAYLIST_EMBED_BODY_CLASS } from './utils/playlist-embed-utils.js';

/**
 * please do not import any other modules here, as this file is used in the critical path.
 * Load files async using import() if you must.
 */

const LCP_BLOCKS = [
  'video-embed',
  'marquee',
  'article-marquee',
  'personalized-content-placeholder',
  'atomic-search',
  'slides',
]; // add your LCP blocks to the list

/**
 * load fonts.css and set a session storage flag
 */
async function loadFonts() {
  await loadCSS(`${window.hlx.codeBasePath}/styles/fonts.css`);
  try {
    if (!window.location.hostname.includes('localhost')) sessionStorage.setItem('fonts-loaded', 'true');
  } catch (e) {
    // do nothing
  }
}

/**
 * Process current pathname and return details for use in language switching
 * Considers pathnames like /en/path/to/content and /content/exl/global/en/path/to/content.html for both EDS and AEM
 */
export function getPathDetails() {
  const languagesMap = new Map([
    ['pt-BR', 'pt-br'],
    ['zh-CN', 'zh-hans'],
    ['zh-TW', 'zh-hant'],
  ]);
  const { pathname } = window.location;
  const extParts = pathname.split('.');
  const ext = extParts.length > 1 ? extParts[extParts.length - 1] : '';
  const isContentPath = pathname.startsWith('/content');
  const parts = pathname.split('/');
  const safeLangGet = (index) => (parts.length > index ? parts[index] : 'en');
  // 4 is the index of the language in the path for AEM content paths like  /content/exl/global/en/path/to/content.html
  // 1 is the index of the language in the path for EDS paths like /en/path/to/content
  const rawLang = isContentPath ? safeLangGet(4) : safeLangGet(1);
  let lang = languagesMap.get(rawLang) || rawLang;
  // remove suffix from lang if any
  if (lang?.indexOf('.') > -1) {
    lang = lang.substring(0, lang.indexOf('.'));
  }
  if (!lang) lang = 'en'; // default to en
  // substring before lang
  const prefix = pathname.substring(0, pathname.indexOf(`/${lang}`)) || '';
  const suffix = pathname.substring(pathname.indexOf(`/${lang}`) + lang.length + 1) || '';
  return {
    ext,
    prefix,
    suffix,
    lang,
    isContentPath,
  };
}

/**
 * Convert Table to block HTMl
 * @param {HTMLTableElement} table
 */
export function tableToBlock(table) {
  let blockClassNames = '';
  const rows = [];
  [...table.children].forEach((child) => {
    if (child.tagName.toLowerCase() === 'thead') {
      [...child.children].forEach((hRow, hRowIndex) => {
        if (hRowIndex === 0) {
          blockClassNames = hRow.textContent.toLowerCase(); // first header cell in first header row is block class names
        } else {
          rows.push(hRow.children); // all other header rows are rows
        }
      });
    } else if (child.tagName.toLowerCase() === 'tbody') {
      rows.push(...child.children); // all body rows are rows
    }
  });

  // add classes to result block
  const resultBlock = document.createElement('div');
  resultBlock.className = blockClassNames;

  // convert all table rows/cells to div rows/cells
  rows.forEach((row) => {
    const blockRow = document.createElement('div');
    [...row.children].forEach((cell) => {
      const blockCell = document.createElement('div');
      blockCell.append(...cell.childNodes);
      blockRow.appendChild(blockCell);
    });
    resultBlock.appendChild(blockRow);
  });

  return resultBlock;
}

/**
 * Build synthetic blocks nested in the given block.
 * A synthetic block is a table whose first header is the block class names (sort of like the tables in doc authoring)
 * @param {HTMLElement} block
 */
export function buildSyntheticBlocks(main) {
  main.querySelectorAll('div > div > div').forEach((block) => {
    const tables = [...block.querySelectorAll('table')];
    return tables.map((table) => {
      const syntheticBlock = tableToBlock(table);
      const syntheticBlockWrapper = document.createElement('div');
      syntheticBlockWrapper.appendChild(syntheticBlock);
      table.replaceWith(syntheticBlockWrapper);
      decorateBlock(syntheticBlock);
      return syntheticBlock;
    });
  });
}

/** @returns {string[]} */
export function getThemes() {
  return (
    getMetadata('theme')
      ?.split(',')
      ?.map((t) => t.trim()) || []
  );
}

/**
 * Check if any of the page themes match the given regex.
 * @param {RegExp} regex
 */
export function matchesAnyTheme(regex) {
  return getThemes()?.some((t) => t.match(regex)) || false;
}

export const isDocPage = matchesAnyTheme(/docs/);
export const isPerspectivePage = matchesAnyTheme(/articles/);
export const isProfilePage = matchesAnyTheme(/^profile.*/);
export const isBrowsePage = matchesAnyTheme(/^browse-.*/);
export const isSignUpPage = matchesAnyTheme(/^signup.*/);
export const isCourseStep = matchesAnyTheme(/course-step/);
export const isOnDemandEventPage = matchesAnyTheme(/on-demand-event/);
export const isLiveGradientBgPage = matchesAnyTheme(/page-bg-gradient/);
export const isHomePage = (() => {
  const { pathname } = window.location;
  const lang = document.querySelector('html').lang || 'en';
  return pathname === '/' || pathname === `/${lang}` || pathname === `/${lang}/`;
})();

export const isCertificatePage = () => !!document.querySelector('.course-completion'); // Checking for presence of course-completion block
export const isUEMode = window.hlx?.aemRoot || window.location.href.includes('.html');

/**
 * add a section for the left rail when on a browse page.
 */
function addBrowseRail(main) {
  // if there is already editable browse rail stored
  const browseRailSectionFound = [...main.querySelectorAll('.section-metadata')].find((sMeta) =>
    readBlockConfig(sMeta)?.style.split(',').includes('browse-rail-section'),
  );
  if (browseRailSectionFound) return;

  // default: create a dynamic uneditable browse rail
  const leftRailSection = document.createElement('div');
  leftRailSection.classList.add('browse-rail-section', isBrowsePage);
  leftRailSection.append(buildBlock('browse-rail', []));
  main.append(leftRailSection);
}

function addBrowseBreadCrumb(main) {
  if (!main.querySelector('.browse-breadcrumb.block')) {
    const section = main.querySelector('main > div');
    if (section) {
      section.prepend(buildBlock('browse-breadcrumb', []));
    } else {
      const newSection = document.createElement('div');
      main.prepend(newSection);
      newSection.append(buildBlock('browse-breadcrumb', []));
    }
  }
}

/**
 * Add a left rail to the profile page.
 * @param {HTMLElement} main
 *
 */
function addProfileRail(main) {
  const profileRailSection = document.createElement('div');
  profileRailSection.classList.add('profile-rail-section');
  profileRailSection.append(buildBlock('profile-rail', []));
  main.append(profileRailSection);
}

/**
 * Add a mini TOC to the article page.
 * @param {HTMLElement} main
 */
function addMiniToc(main) {
  document.querySelectorAll('.mini-toc').forEach((toc) => toc.remove());
  const tocSection = document.createElement('div');
  tocSection.classList.add('mini-toc-section');
  const miniTocBlock = buildBlock('mini-toc', []);
  tocSection.append(miniTocBlock);
  miniTocBlock.style.display = 'none';
  main.append(tocSection);
}

/**
 * Add module info block to course step pages.
 * @param {HTMLElement} main
 */
function addModuleInfo(main) {
  // Check if module-info block already exists
  if (!main.querySelector('.module-info.block')) {
    const moduleInfoSection = document.createElement('div');
    moduleInfoSection.classList.add('module-info-section');
    moduleInfoSection.append(buildBlock('module-info', []));
    main.prepend(moduleInfoSection);
  }
}

/**
 * Add module navigation block to course step pages.
 * @param {HTMLElement} main
 */
function addModuleNav(main) {
  // Check if module-nav block already exists
  if (!main.querySelector('.module-nav.block')) {
    const moduleNavSection = document.createElement('div');
    moduleNavSection.classList.add('module-nav-section');
    moduleNavSection.append(buildBlock('module-nav', []));
    main.append(moduleNavSection);
  }
}

/**
 * Add course breadcrumb block to course step pages.
 * @param {HTMLElement} main
 */
function addCourseBreadcrumb(main) {
  // Check if course-breadcrumb block already exists
  if (!main.querySelector('.course-breadcrumb.block')) {
    const courseBreadcrumbSection = document.createElement('div');
    courseBreadcrumbSection.classList.add('course-breadcrumb-section');
    courseBreadcrumbSection.append(buildBlock('course-breadcrumb', []));
    main.prepend(courseBreadcrumbSection);
  }
}

/**
 * Tabbed layout for Tab section
 * @param {HTMLElement} main
 */
async function buildTabSection(main) {
  let tabIndex = 0;
  let tabContainer;
  let tabFound = false;
  const sections = main.querySelectorAll('main > div');
  sections.forEach((section, i) => {
    const sectionMeta = section.querySelector('.section-metadata > div > div:nth-child(2)');
    if (sectionMeta?.textContent.includes('tab-section')) {
      if (!tabFound) {
        tabIndex += 1;
        tabFound = true;
        const tabs = buildBlock('tabs', []);
        tabs.dataset.tabIndex = tabIndex;
        tabContainer = document.createElement('div');
        tabContainer.classList.add('section');
        if (
          i > 0 &&
          sections[i - 1]
            .querySelector('.section-metadata > div > div:nth-child(2)')
            ?.textContent.includes('article-content-section')
        ) {
          tabContainer.classList.add('article-content-section');
        }
        tabContainer.append(tabs);
        main.insertBefore(tabContainer, section);
      }
      if (
        tabFound &&
        !sections[i + 1]
          ?.querySelector('.section-metadata > div > div:nth-child(2)')
          ?.textContent.includes('tab-section')
      ) {
        tabFound = false;
      }
      section.classList.add(`tab-index-${tabIndex}`);
    }
  });
}

/**
 * Parsed locally instead of importing courses/course-utils.js, to keep this
 * critical-path file from pulling in that ~500-line module on every page.
 * Only matches when there's a module/step segment after the collection (a bare
 * /courses/{collection} URL returns null), so a 404 redirect to a course that's
 * also gone lands on a normal 404 there instead of looping back through this again.
 * @param {string} url
 * @returns {string|null} the course landing page URL, or null if url isn't course-shaped
 */
function getCourseUrlFor404(url = window.location.pathname) {
  const parts = url.split('/').filter(Boolean);
  const idx = parts.indexOf('courses');
  if (idx > 0 && parts.length > idx + 2) {
    return `/${parts[idx - 1]}/courses/${parts[idx + 1]}`;
  }
  return null;
}

/**
 * A deleted step or module page 404s even though its course is still live. Module
 * pages were never directly user-facing anyway (accessing one normally redirects
 * to the course landing page), so redirecting their 404s there too matches
 * existing behavior — this just also covers the deleted-page case.
 * Redirects to the course landing page without first verifying it still exists —
 * an async check here would delay loadEager() (buildAutoBlocks runs inside it) and
 * let the site's own section/block decoration run late, re-wrapping content that's
 * already been inserted elsewhere and corrupting the layout.
 * @param {HTMLElement} main
 */
function validateCourseUrl(main) {
  if (window.errorCode !== '404') return;
  const courseUrl = getCourseUrlFor404();
  if (!courseUrl) return;
  main.classList.add('hidden');
  window.location.replace(courseUrl);
}

/**
 * Builds all synthetic blocks in a container element.
 * @param {Element} main The container element
 */
function buildAutoBlocks(main, isFragment = false) {
  try {
    buildSyntheticBlocks(main);
    if (!isProfilePage && !isDocPage && !isSignUpPage) {
      buildTabSection(main);
    }
    if (!isFragment) {
      validateCourseUrl(main);
      // Determine page type and add appropriate blocks
      if (isBrowsePage) {
        addBrowseBreadCrumb(main);
        addBrowseRail(main);
      } else if (isPerspectivePage) {
        addMiniToc(main);
      } else if (isProfilePage) {
        addProfileRail(main);
      } else if (isCourseStep) {
        // if we are on a course step page
        addModuleInfo(main);
        addCourseBreadcrumb(main);
        addModuleNav(main);
      } else if (isCertificatePage()) {
        // if we are on a certificate page
        addCourseBreadcrumb(main);
      }
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Auto Blocking failed', error);
  }
}

/**
 * create shadeboxes out of sections with shade-box style
 * @param {Element} main the main container
 */
function buildShadeBoxes(main) {
  main.querySelectorAll('.section.shade-box').forEach((section) => {
    const sbContent = [];
    const row = [];
    [...section.children].forEach((wrapper) => {
      const elems = [];
      [...wrapper.children].forEach((child) => {
        elems.push(child);
      });
      wrapper.remove();
      row.push({ elems });
    });
    sbContent.push(row);
    const sb = buildBlock('shade-box', sbContent);
    const sbWrapper = document.createElement('div');
    sbWrapper.append(sb);
    section.append(sbWrapper);
    decorateBlock(sb);
    section.classList.remove('shade-box');
  });
}

/**
 * Builds synthetic blocks in that rely on section metadata
 * @param {Element} main The container element
 */
function buildSectionBasedAutoBlocks(main) {
  buildShadeBoxes(main);
}

/**
 * Decorates links within the specified container element by setting their "target" attribute to "_blank" if they contain "#_target" in the URL.
 *
 * @param {HTMLElement} main - The main container element to search for and decorate links.
 */
export function decorateExternalLinks(main) {
  main.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href');
    if (!href) return;
    if (href.includes('#_blank')) {
      a.setAttribute('href', href.replace('#_blank', ''));
      a.setAttribute('target', '_blank');
    } else if (!href.startsWith('#')) {
      if (a.hostname !== window.location.hostname) {
        a.setAttribute('target', '_blank');
      }
    }
  });
}

/**
 * Adds attributes to <a> tags based on special keys in the URL.
 *
 * If a URL contains '@newtab', it adds target="_blank".
 * Example:
 * <a href="https://example.com@newtab"> → <a href="https://example.com" target="_blank">
 *
 * @param {HTMLElement} block
 */
export const decorateLinks = (block) => {
  block.querySelectorAll('a[href*="@newtab"]').forEach((link) => {
    link.href = link.href.replace('@newtab', '');
    link.setAttribute('target', '_blank');
  });
};

/**
 * Decorates links within sections marked with data-new-tab="true" to open in new tab
 * @param {HTMLElement} main - The main container element
 */
export const decorateLinksWithinSection = (main) => {
  const newTabSections = main.querySelectorAll('.section[data-new-tab="true"]');
  if (newTabSections.length === 0) return;

  newTabSections?.forEach((section) => {
    const links = section.querySelectorAll('a');

    links?.forEach((link) => {
      const href = link.getAttribute('href');
      if (href && !href.startsWith('#')) {
        link.setAttribute('target', '_blank');
        if (link.hostname !== window.location.hostname) {
          link.setAttribute('rel', 'noopener noreferrer');
        }
      }
    });
  });
};

/**
 * see: https://github.com/adobe-experience-league/exlm-converter/pull/208
 * @param {HTMLElement} main
 */
export function decorateAnchors(main) {
  const anchorIcons = [...main.querySelectorAll(`.icon-headding-anchor`)];
  anchorIcons.forEach((icon) => {
    const slugNode = icon.nextSibling;
    const slug = slugNode?.textContent?.trim();
    if (slug) {
      icon.parentElement.id = slug;
      icon.remove();
      slugNode.remove();
    }
  });
}

/**
 * creates an element from html string
 * @param {string} html
 * @returns {HTMLElement}
 */
export function htmlToElement(html) {
  const template = document.createElement('template');
  const trimmedHtml = html.trim(); // Never return a text node of whitespace as the result
  template.innerHTML = trimmedHtml;
  return template.content.firstElementChild;
}

const encodeHTML = (str) => str.replace(/[\u00A0-\u9999<>&]/g, (i) => `&#${i.charCodeAt(0)};`);

/**
 * Parse attribute strings like: {color="red" class="highlight"} to object {color: "red", class: "highlight"}
 * @param {string} attrs
 * @returns
 */
const parseInlineAttributes = (attrs) => {
  const result = {};
  attrs
    .split(/\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/g) // match spaces only if not within quotes
    .map((attr) => attr.split('='))
    .forEach(([key, value]) => {
      result[key] = value === undefined ? undefined : encodeHTML(value?.replace(/"/g, '') || '');
    });
  return result;
};
/**
 * converts text with attributes to <span> elements with given attributes.
 * eg: [text]{color="red" class="highlight"} => <span color="red" class="highlight">text</span>
 * @param {*} inputStr
 * @returns
 */
export const getDecoratedInlineHtml = (inputStr) => {
  if (!inputStr) return inputStr;
  const regex = /\[([^[\]]*)\]{([^}]+)}/g;
  return inputStr.replace(regex, (match, text, attrs) => {
    const encodedText = encodeHTML(text);
    const attrsObj = parseInlineAttributes(attrs);
    const validAttrs = Object.values(attrsObj).every((v) => v !== undefined);
    if (!validAttrs) return match; // ignore expresssion that have attributes with undefined values
    const newAttrs = Object.entries(attrsObj)
      .map(([key, value]) => `${key}="${value}"`)
      .join(' ');
    return `<span ${newAttrs}>${encodedText}</span>`;
  });
};

/**
 * @param {Node} textNode
 */
export function decorateInlineText(textNode) {
  const { textContent } = textNode;
  if (textContent.includes('[') && textContent.includes(']{')) {
    const span = document.createElement('span');
    span.innerHTML = getDecoratedInlineHtml(textContent);
    textNode.replaceWith(...span.childNodes);
  }
}

/**
 * decorates the previous image element with attributes defined in the textNode
 * @param {Node} textNode
 */
export function decoratePreviousImage(textNode) {
  // if previous element is image, and textNode contains { and }, decorate the image
  const { previousSibling, textContent } = textNode;
  if (textContent.startsWith('{') && textContent.includes('}')) {
    const isPrecededByPicture = previousSibling?.tagName.toLowerCase() === 'picture';
    const isPrecededByImg = previousSibling?.tagName.toLowerCase() === 'img';
    let picture;
    let img;
    if (isPrecededByPicture) {
      picture = previousSibling;
      img = picture.querySelector('img');
    } else if (isPrecededByImg) {
      img = previousSibling;
    } else return; // only decorate if preceded by picture or img

    const attrsStr = textContent.substring(1, textContent.indexOf('}'));
    textNode.textContent = textContent.substring(textContent.indexOf('}') + 1);
    if (img.src === 'about:error') return; // do not decorate broken images
    const attrsObj = parseInlineAttributes(attrsStr);
    let newPicture = picture;
    if (attrsObj.width) {
      // author defined width
      const { width } = attrsObj;
      const isNumberWithNoUnit = /^\d+$/.test(width);
      if (isNumberWithNoUnit) {
        newPicture = createOptimizedPicture(img.src, img.alt, false, [
          { media: '(min-width: 400px)', width },
          { width },
        ]);
      }
      // set width, if digits only, add px, else set as is
      newPicture.style.width = isNumberWithNoUnit ? `${width}px` : width;
      picture.replaceWith(newPicture);
    }
    if (attrsObj.modal) {
      // modal
      newPicture.addEventListener('click', () => {
        // eslint-disable-next-line import/no-cycle
        const promises = [loadCSS(`${window.hlx.codeBasePath}/styles/image-modal.css`), import('./image-modal.js')];
        Promise.all(promises).then(([, mod]) => mod.default(newPicture.querySelector('img')));
      });
    }
    if (img.hasAttribute('data-title')) {
      newPicture?.querySelector('img')?.setAttribute('title', img?.getAttribute('data-title'));
    }
    Object.entries(attrsObj).forEach(([key, value]) => newPicture.setAttribute(key, value));
  }
}

/**
 * @param {HTMLElement} element
 */
export function decorateInlineAttributes(element) {
  const ignoredElements = ['pre', 'code', 'script', 'style'];
  const isParentIgnored = (node) => ignoredElements.includes(node?.parentElement?.tagName?.toLowerCase());

  // Collect all text nodes first to avoid TreeWalker issues when DOM changes
  const textNodes = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, (node) =>
    isParentIgnored(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  );

  while (walker.nextNode()) {
    textNodes.push(walker.currentNode);
  }

  // Process all collected text nodes
  textNodes.forEach((textNode) => {
    decorateInlineText(textNode);
    decoratePreviousImage(textNode);
  });
}

/**
 * Helper function that converts an AEM path into an EDS path.
 */
export function getEDSLink(aemPath) {
  return window.hlx.aemRoot ? aemPath.replace(window.hlx.aemRoot, '').replace('.html', '') : aemPath;
}

/** Helper function that adapts the path to work on EDS and AEM rendering */
export function getLink(edsPath) {
  return window.hlx.aemRoot && !edsPath.startsWith(window.hlx.aemRoot) && edsPath.indexOf('.html') === -1
    ? `${window.hlx.aemRoot}${edsPath}.html`
    : edsPath;
}

/** @param {HTMLMapElement} main */
async function buildPreMain(main) {
  const { lang } = getPathDetails();
  const fragmentUrl = getMetadata('site-wide-banner-fragment');

  if (!fragmentUrl) return;

  const fragmentLangUrl = fragmentUrl.startsWith('/en/') ? fragmentUrl.replace('/en/', `/${lang}/`) : fragmentUrl;
  const fragmentPath = new URL(fragmentLangUrl, window.location).pathname;

  const currentPath = window.location.pathname?.replace('.html', '');
  if (currentPath.endsWith(fragmentPath)) {
    return; // do not load fragment if it is the same as the current page
  }

  if (fragmentUrl) {
    const preMain = htmlToElement(
      `<aside><div><div class="fragment"><a href="${fragmentLangUrl}"></a></div></div></aside>`,
    );
    // add fragment as first section in preMain
    main.before(preMain);
    decorateSections(preMain);
    decorateBlocks(preMain);
  }
}

/**
 * Load LCP block and/or wait for LCP in default content.
 */
export async function waitForLCPonMain(lcpBlocks) {
  const block = document.querySelector('main .block');
  const hasLCPBlock = block && lcpBlocks.includes(block.dataset.blockName);
  if (hasLCPBlock) await loadBlock(block);

  document.body.style.display = null;
  const lcpCandidate = document.querySelector('main img');
  await new Promise((resolve) => {
    if (!lcpCandidate || (lcpCandidate.complete && lcpCandidate.src === 'about:error')) {
      resolve();
    }

    lcpCandidate.setAttribute('loading', 'eager');

    // Firefox-safe path
    if (lcpCandidate.decode) {
      lcpCandidate.decode().then(resolve).catch(resolve); // decode rejects on error
      return;
    }

    lcpCandidate.addEventListener('load', resolve, { once: true });
    lcpCandidate.addEventListener('error', resolve, { once: true });
  });
}

/**
 * Decorates the main element.
 * @param {Element} main The main element
 */
// eslint-disable-next-line import/prefer-default-export
export function decorateMain(main, isFragment = false) {
  // docs pages do not use buttons, only links
  if (!isDocPage) {
    decorateButtons(main);
  }
  decorateAnchors(main); // must be run before decorateIcons
  decorateIcons(main);
  decorateInlineAttributes(main);
  decorateExternalLinks(main);
  buildAutoBlocks(main, isFragment);
  decorateSections(main);
  decorateBlocks(main);
  buildSectionBasedAutoBlocks(main);
  decorateLinksWithinSection(main);
}

function normalizeDateOnly(value) {
  if (!value || typeof value !== 'string') return null;

  const trimmed = value.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (
      date.getUTCFullYear() === Number(year) &&
      date.getUTCMonth() === Number(month) - 1 &&
      date.getUTCDate() === Number(day)
    ) {
      return `${year}-${month}-${day}`;
    }
  }

  const usMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s|$)/);
  if (usMatch) {
    const [, month, day, year] = usMatch;
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (
      date.getUTCFullYear() === Number(year) &&
      date.getUTCMonth() === Number(month) - 1 &&
      date.getUTCDate() === Number(day)
    ) {
      return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    }
  }

  return null;
}

/**
 * Replaces build/git-derived article dates in JSON-LD with trusted content metadata.
 * Dates without an explicit source are omitted instead of exposing inaccurate build history.
 */
export function updateSchemaArticleDates(doc = document) {
  const getMetaDate = (name) => normalizeDateOnly(doc.querySelector(`meta[name="${name}"]`)?.content);

  const created = getMetaDate('article-created-date');
  const published = getMetaDate('article-published-date') || getMetaDate('published-time');
  const modified = getMetaDate('content-modified-time');

  doc.querySelectorAll('script[type="application/ld+json"]').forEach((script) => {
    try {
      const schema = JSON.parse(script.textContent);
      const schemas = Array.isArray(schema) ? schema : [schema];

      schemas.forEach((item) => {
        if (!item || typeof item !== 'object') return;

        if (created || published) item.dateCreated = created || published;
        else delete item.dateCreated;

        if (published) item.datePublished = published;
        else delete item.datePublished;

        if (modified) item.dateModified = modified;
        else delete item.dateModified;
      });

      script.textContent = JSON.stringify(schema);
    } catch (error) {
      // Leave malformed third-party JSON-LD untouched.
    }
  });
}

/**
 * Loads everything needed to get to LCP.
 * @param {Element} doc The container element
 */
async function loadEager(doc) {
  updateSchemaArticleDates(doc);

  // Apply embed chrome before appear/LCP wait so product iframes never flash ExL header.
  // Cheap substring gate; authoritative match is isPlaylistPath() in playlist-embed-utils.
  let embedMode = false;
  if (window.location.pathname.toLowerCase().includes('/playlists')) {
    const { isPlaylistPath, isPlaylistEmbedMode } = await import('./utils/playlist-embed-utils.js');
    if (isPlaylistPath(window.location.pathname) && isPlaylistEmbedMode()) {
      embedMode = true;
      doc.body.classList.add(PLAYLIST_EMBED_BODY_CLASS);
    }
  }

  decorateTemplateAndTheme();
  const main = doc.querySelector('main');
  if (main) {
    // Site-wide banner is global chrome — skip in product embed iframes.
    if (!embedMode) buildPreMain(main);
    decorateMain(main);
    document.body.classList.add('appear');
    await waitForLCPonMain(LCP_BLOCKS);
  }

  try {
    /* if desktop (proxy for fast connection) or fonts already loaded, load fonts.css */
    if (window.innerWidth >= 900 || sessionStorage.getItem('fonts-loaded')) {
      loadFonts();
    }
  } catch (e) {
    // do nothing
  }
  if (document.body.classList.contains('sidekick-library')) {
    loadScript(`${window.hlx.codeBasePath}/tools/visual-tests/visual-test.js`);
    loadScript(`${window.hlx.codeBasePath}/tools/visual-overlay/index.js`, { type: 'module' });
  }
}

/**
 * get site config
 */
export function getConfig() {
  if (window.exlm && window.exlm.config) {
    return window.exlm.config;
  }

  const HOSTS = [
    {
      env: 'PROD',
      cdn: 'experienceleague.adobe.com',
      authorUrl: 'author-p122525-e1219150.adobeaemcloud.com',
      hlxPreview: /^([a-z0-9-]+)--exlm-prod--adobe-experience-league.(hlx|aem).page$/,
      hlxLive: /^([a-z0-9-]+)--exlm-prod--adobe-experience-league.(hlx|aem).live$/,
      community: 'experienceleaguecommunities.adobe.com',
      ethos: 'experienceleague-api.ethos09-prod-va7.ethos.adobe.net',
    },
    {
      env: 'STAGE',
      cdn: 'experienceleague-stage.adobe.com',
      authorUrl: 'author-p122525-e1219192.adobeaemcloud.com',
      hlxPreview: /^([a-z0-9-]+)--exlm-stage--adobe-experience-league.(hlx|aem).page$/,
      hlxLive: /^([a-z0-9-]+)--exlm-stage--adobe-experience-league.(hlx|aem).live$/,
      community: 'experienceleaguecommunities-beta.adobe.com',
      ethos: 'experienceleague-api-stage.ethos09-prod-va7.ethos.adobe.net',
    },
    {
      env: 'DEV',
      cdn: 'experienceleague-dev.adobe.com',
      authorUrl: 'author-p122525-e1200861.adobeaemcloud.com',
      hlxPreview: /^([a-z0-9-]+)--exlm--adobe-experience-league.(hlx|aem).page$/,
      hlxLive: /^([a-z0-9-]+)--exlm--adobe-experience-league.(hlx|aem).live$/,
      community: 'experienceleaguecommunities-beta.adobe.com',
      ethos: 'experienceleague-api-stage.ethos09-prod-va7.ethos.adobe.net',
    },
  ];

  const baseLocalesMap = new Map([
    ['de', 'de'],
    ['fr', 'fr'],
    ['es', 'es'],
  ]);

  const communityLangsMap = new Map([
    ...baseLocalesMap,
    ['zh-hans', 'zh'],
    ['zh-hant', 'zh'],
    ['pt-br', 'pt'],
    ['ja', 'ja'],
    ['ko', 'ko'],
    ['en', 'en'],
    ['it', 'it'],
  ]);

  const adobeAccountLangsMap = new Map([
    ...baseLocalesMap,
    ['zh-hant', 'zh-Hant'],
    ['zh-hans', 'zh-Hans'],
    ['pt-br', 'pt'],
    ['ja', 'ja'],
    ['ko', 'ko'],
    ['en', 'en'],
    ['it', 'it'],
  ]);

  const plCommunityLangsMap = new Map([
    ['en-US', 'en'],
    ['de-DE', 'de'],
    ['es-ES', 'es'],
    ['fr-FR', 'fr'],
    ['it-IT', 'it'],
    ['ja-JP', 'ja'],
    ['pt-PT', 'pt'],
    ['ko-KR', 'ko'],
    ['zh-CN', 'zh-hans'],
    ['zh-TW', 'zh-hant'],
  ]);

  const cookieConsentName = 'OptanonConsent';
  const targetCriteriaIds = {
    mostPopular: 'exl-hp-auth-recs-2',
    recommended: 'exl-hp-auth-recs-1',
    recentlyViewed: 'exl-hp-auth-recs-3',
  };

  const currentHost = window.location.hostname;
  const defaultEnv = HOSTS.find((hostObj) => hostObj.env === 'DEV');
  const currentEnv = HOSTS.find((hostObj) =>
    Object.values(hostObj).some((val) => (val instanceof RegExp ? val.test(currentHost) : val === currentHost)),
  );
  const cdnHost = currentEnv?.cdn || defaultEnv.cdn;
  const communityHost = currentEnv?.community || defaultEnv.community;
  const ethosHost = currentEnv?.ethos || defaultEnv.ethos;
  const cdnOrigin = `https://${cdnHost}`;
  const ethosOrigin = `https://${ethosHost}`;
  const premiumLearningAuthAPI = `${cdnOrigin}/api/v1/web/alm/authentication`;
  const rawLang = document.querySelector('html').lang || 'en';
  const lang = window.location.hostname.includes(communityHost)
    ? plCommunityLangsMap.get(rawLang) || rawLang.split('-')[0]
    : rawLang;
  // Locale param for Community page URL
  const communityLocale = communityLangsMap.get(lang) || 'en';
  // Lang param for Adobe account URL
  const adobeAccountLang = adobeAccountLangsMap.get(lang) || 'en';
  const prodAssetsCdnOrigin = 'https://cdn.experienceleague.adobe.com';
  const isProd = currentEnv?.env === 'PROD' || currentEnv?.authorUrl === 'author-p122525-e1219150.adobeaemcloud.com';
  const isStage = currentEnv?.env === 'STAGE' || currentEnv?.authorUrl === 'author-p122525-e1219192.adobeaemcloud.com';
  const ppsOrigin = isProd ? 'https://pps.adobe.io' : 'https://pps-stage.adobe.io';
  const ims = {
    client_id: 'ExperienceLeague',
    environment: isProd ? 'prod' : 'stg1',
    debug: !isProd,
  };

  let launchScriptSrc;
  if (isProd) launchScriptSrc = 'https://assets.adobedtm.com/d4d114c60e50/9f881954c8dc/launch-7a902c4895c3.min.js';
  else if (isStage)
    launchScriptSrc = 'https://assets.adobedtm.com/d4d114c60e50/9f881954c8dc/launch-102059c3cf0a-staging.min.js';
  else launchScriptSrc = 'https://assets.adobedtm.com/d4d114c60e50/9f881954c8dc/launch-caabfb728852-development.js';
  let plPrivateCatalogIds;
  let plPublicCatalogIds;
  if (isProd) {
    plPrivateCatalogIds = ['208912'];
    plPublicCatalogIds = ['208913'];
  } else if (isStage) {
    plPrivateCatalogIds = ['208426'];
    plPublicCatalogIds = ['208427'];
  } else {
    plPrivateCatalogIds = ['208424'];
    plPublicCatalogIds = ['208425'];
  }
  const signUpFlowConfigDate = '2024-08-15T00:00:00.762Z';
  const modalReDisplayDuration = '3'; // in months

  window.exlm = window.exlm || {};
  window.exlm.config = {
    isProd,
    ims,
    currentEnv,
    cdnOrigin,
    cdnHost,
    communityHost,
    prodAssetsCdnOrigin,
    ppsOrigin,
    launchScriptSrc,
    signUpFlowConfigDate,
    modalReDisplayDuration,
    cookieConsentName,
    targetCriteriaIds,
    premiumLearningAuthAPI,
    quizPassingCriteria: 0.65, // 65% passing criteria for quizzes
    gainsightProfileUrl: `${cdnOrigin}/api/action/gainsight/profile-menu-list`,
    gainsightProfileDetailsUrl: `${cdnOrigin}/api/action/gainsight/profile-details`,
    // Profile and JWT Token Ethos APIs are reverse proxied through the ExL CDN domains.
    profileUrl: `${cdnOrigin}/api/profile?lang=${lang}`,
    JWTTokenUrl: `${cdnOrigin}/api/token?lang=${lang}`,
    coveoTokenUrl: `${cdnOrigin}/api/action/coveo-token?lang=${lang}`,
    coveoSearchResultsUrl: isProd
      ? 'https://platform.cloud.coveo.com/rest/search/v2'
      : 'https://adobesystemsincorporatednonprod1.org.coveo.com/rest/search/v2',
    coveoOrganizationId: isProd ? 'adobev2prod9e382h1q' : 'adobesystemsincorporatednonprod1',
    upcomingEventsUrl: `${prodAssetsCdnOrigin}/thumb/upcoming-events.json`,
    plPrivateCatalogIds,
    plPublicCatalogIds,
    plApiBaseUrl: 'https://learningmanager.adobe.com/primeapi/v2',
    adlsUrl: 'https://learning.adobe.com/courses.result.json',
    industryUrl: `${ethosOrigin}/api/industries?page_size=200&sort=Order&lang=${lang}`,
    articleUrl: `${cdnOrigin}/api/articles`,
    pathsUrl: `${cdnOrigin}/api/paths`,
    // Personlized Home Page Link
    personalizedHomeLink: `/home`,
    // Browse Left nav
    browseMoreProductsLink: `/${lang}/browse`,
    // Machine Translation
    automaticTranslationLink: `/${lang}/docs/contributor/contributor-guide/localization/machine-translation`,
    // Recommended Courses
    recommendedCoursesUrl: `${cdnOrigin}/home?lang=${lang}#dashboard/learning`,
    // Adobe account URL
    adobeAccountURL: isProd
      ? `https://account.adobe.com/?lang=${adobeAccountLang}`
      : `https://stage.account.adobe.com/?lang=${adobeAccountLang}`,
    // Community Account URL
    communityAccountURL: isProd
      ? `https://experienceleaguecommunities.adobe.com/?lang=${communityLocale}`
      : `https://experienceleaguecommunities-beta.adobe.com/?lang=${communityLocale}`,
    interestsUrl: `${ethosOrigin}/api/interests?page_size=200&sort=Order`,
    // Param for localized Community Profile URL
    localizedCommunityProfileParam: `?lang=${communityLocale}`,
    // MPC API Base
    mpcApiBase: `https://api.tv.adobe.com/videos`,
    // Events Page URL
    eventsURL: `${cdnOrigin}/${lang}/events`,
    // Premium Learning home (for premium learner nav link)
    premiumHomeUrl: `${cdnOrigin}/${lang}/premium/home`,
    // Brand Concierge
    bcDatastreamId: '87ae6de9-a49c-4734-a88a-17ec707ded09',
    bcOrgId: 'E4722728699EC56A0A495CA2@AdobeOrg',
    bcAlloySdkUrl: 'https://cdn1.adoberesources.net/alloy/2.31.1/alloy.min.js',
    bcWebClientUrl:
      'https://experience.adobe.net/solutions/experience-platform-brand-concierge-web-agent/static-assets/main.js',
    bcEdgeDomain: 'edge.adobedc.net',
  };
  return window.exlm.config;
}

/**
 * one trust configuration setup
 */
function loadOneTrust() {
  window.fedsConfig = window.fedsConfig || {};
  window.fedsConfig.privacy = window.fedsConfig.privacy || {};
  window.fedsConfig.privacy.otDomainId = `7a5eb705-95ed-4cc4-a11d-0cc5760e93db${
    window.location.host.split('.').length === 3 ? '' : '-test'
  }`;
  window.fedsConfig.privacy.footerLinkSelector = '.footer [href="#onetrust"]';
  const { isProd, cdnOrigin } = getConfig();
  // @see: https://wiki.corp.adobe.com/display/adobedotcom/Privacy
  const privacyScript = isProd
    ? `${cdnOrigin}/etc.clientlibs/globalnav/clientlibs/base/privacy-standalone.js`
    : `https://www.stage.adobe.com/etc.clientlibs/globalnav/clientlibs/base/privacy-standalone.js`;
  return loadScript(privacyScript, {
    async: true,
    defer: true,
  });
}

export const locales = new Map([
  ['de', 'de_DE'],
  ['en', 'en_US'],
  ['es', 'es_ES'],
  ['fr', 'fr_FR'],
  ['it', 'it_IT'],
  ['ja', 'ja_JP'],
  ['ko', 'ko_KO'],
  ['pt-br', 'pt_BR'],
  ['zh-hans', 'zh_HANS'],
  ['zh-hant', 'zh_HANT'],
]);

export const URL_SPECIAL_CASE_LOCALES = new Map([
  ['es', 'es-ES'],
  ['pt-br', 'pt-BR'],
  ['zh-hans', 'zh-CN'],
  ['zh-hant', 'zh-TW'],
]);

// TODO: Move loadIms() out of scripts.js into a dedicated  utility .
// and import it from there. Its current location causes a cyclic dependency because
// premium-learning-utils.js → profile.js → scripts.js → premium-learning-utils.js.
export async function loadIms() {
  // if adobe IMS was loaded already, return. Especially useful when embedding this code outside this site.
  // eg. embedding header in community which has it's own IMS setup.
  if (!window.imsLoaded && window.adobeIMS) return Promise.resolve();
  const { ims } = getConfig();
  window.imsLoaded =
    window.imsLoaded ||
    new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('IMS timeout')), 5000);
      window.adobeid = {
        scope:
          'AdobeID,additional_info.company,additional_info.ownerOrg,avatar,openid,read_organizations,read_pc,session,account_cluster.read,pps.read',
        autoValidateToken: true,
        alwaysRemoveTokenFromUrl: true,
        locale: locales.get(document.querySelector('html').lang) || locales.get('en'),
        ...ims,
        onReady: () => {
          // eslint-disable-next-line no-console
          console.log('Adobe IMS Ready!');
          resolve(); // resolve the promise, consumers can now use window.adobeIMS
          clearTimeout(timeout);
        },
        onError: reject,
      };
      loadScript('https://auth.services.adobe.com/imslib/imslib.min.js');
    });
  return window.imsLoaded;
}

const loadMartech = async (headerPromise, footerPromise, { hasFooter = true } = {}) => {
  // start datalayer work early
  // eslint-disable-next-line import/no-cycle
  const libAnalyticsPromise = import('./analytics/lib-analytics.js');
  libAnalyticsPromise.then(async (libAnalyticsModule) => {
    const {
      pushPageDataLayer,
      pushLinkClick,
      handleComponentClick,
      setupComponentImpressions,
      setupScrollDepthTracking,
    } = libAnalyticsModule;
    const { lang } = getPathDetails();

    try {
      await pushPageDataLayer(lang);
      // Signal that analytics is ready and process queued events
      const { signalReadyforAnalyticsEvents } = await import('./analytics/analytics-queue.js');
      signalReadyforAnalyticsEvents();
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('Error getting pageLoadModel:', e);
    }

    setupScrollDepthTracking();

    if (isFeatureEnabled('isComponentImpressionEnabled')) {
      setupComponentImpressions();
    }

    Promise.allSettled([headerPromise, footerPromise]).then(() => {
      const linkClicked = document.querySelectorAll('a,.view-more-less span, .language-selector-popover span');
      const clickHandler = (e) => {
        if (e.target.tagName === 'A' || e.target.tagName === 'SPAN') {
          // Check if click is within a component (block)
          const component = e.target.closest('[data-block-name]');
          if (component) {
            // Fire componentClick for block clicks
            handleComponentClick(e);
          } else {
            // Fire linkClick for non-component clicks (header, footer, text links, etc)
            pushLinkClick(e);
          }
        }
      };
      linkClicked.forEach((e) => e.addEventListener('click', clickHandler));
      const headerEl = document.querySelector('exl-header');
      headerEl?.shadowRoot?.addEventListener('click', clickHandler);
      const footerEl = document.querySelector('exl-footer');
      footerEl?.shadowRoot?.addEventListener('click', clickHandler);
    });
  });

  // load one trust
  const oneTrustPromise = loadOneTrust();

  // load launch
  const { launchScriptSrc } = getConfig();
  loadScript(launchScriptSrc, {
    async: true,
  });

  // Embed / chrome-less pages: Launch + privacy still load; no footer Cookie Preferences link to wire.
  if (!hasFooter) return;

  const footerRenderPromise = footerPromise.then(
    () =>
      new Promise((resolve) => {
        if (document.querySelector('[href="#onetrust"]')) {
          // Element exists - resolve immediately.
          resolve();
          return;
        }

        // Otherwise wait for footer-ready event
        const handler = () => {
          document.removeEventListener('footer-ready', handler);
          resolve();
        };
        document.addEventListener('footer-ready', handler);
      }),
  );

  // footer and one trust loaded, add event listener to open one trust popup,
  Promise.all([footerRenderPromise, oneTrustPromise]).then(() => {
    const oneTrustLink = document.querySelector('[href="#onetrust"]');
    if (!oneTrustLink) {
      // eslint-disable-next-line no-console -- surface footer Cookie Preferences regressions
      console.warn('[martech] Cookie Preferences (#onetrust) link missing after footer ready');
      return;
    }
    oneTrustLink.addEventListener('click', (e) => {
      e.preventDefault();
      window.adobePrivacy.showConsentPopup();
    });
  });
};

/**
 * based on `template`/`theme` metadata, loads the corresponding CSS theme files
 */
async function loadThemes() {
  const toClassNames = (classes) =>
    classes
      ?.split(',')
      ?.map((c) => toClassName(c.trim()))
      .filter(Boolean) || [];
  const metaToClassNames = (metaName) => toClassNames(getMetadata(metaName));
  const themeNames = [...metaToClassNames('template'), ...metaToClassNames('theme')];
  if (themeNames.length === 0) return Promise.resolve();
  return Promise.allSettled(themeNames.map((theme) => loadCSS(`${window.hlx.codeBasePath}/styles/theme/${theme}.css`)));
}

/** load and execute the default export of the given js module path */
async function loadDefaultModule(jsPath) {
  try {
    const mod = await import(jsPath);
    if (mod.default) await mod.default();
  } catch (error) {
    // eslint-disable-next-line no-console
    console.log(`failed to load module for ${jsPath}`, error);
  }
}

/**
 * Loads everything that doesn't need to be delayed.
 * @param {Element} doc The container element
 */

/** Paths like /en/support, /fr/premium — keep in sync with delayed.js isBrandConciergeExcludedPath(). */
function isBrandConciergeExcludedPath() {
  const { pathname } = window.location;
  return /^\/[^/]+\/(support|premium)(\/|$)/i.test(pathname) || /^\/(support|premium)(\/|$)/i.test(pathname);
}

/**
 * The browser jumps to the hash before that content has rendered, so it lands on the wrong section;
 * we re-scroll to the target on each reflow of the given containers until `settled` resolves (the
 * layout is final) or the user scrolls.
 * @param {HTMLElement|null} target the hash target element
 * @param {Array<HTMLElement>} containers elements to observe for reflow (e.g. main, preMain)
 * @param {Promise} settled resolves once the layout has settled
 */
function alignHashTarget(target, containers, settled) {
  if (!target) return;
  let done = false;
  const realign = () => {
    if (!done) target.scrollIntoView();
  };
  realign();
  if (!window.ResizeObserver) return;
  const observer = new ResizeObserver(realign);
  const events = ['wheel', 'touchstart', 'keydown', 'click'];
  let safety;
  const stop = () => {
    done = true;
    clearTimeout(safety);
    observer.disconnect();
    events.forEach((evt) => window.removeEventListener(evt, stop));
  };
  containers.filter(Boolean).forEach((el) => observer.observe(el));
  events.forEach((evt) => window.addEventListener(evt, stop, { once: true, passive: true }));
  // Safety net to stop anyway if `settled` never resolves (when the header module fails to load).
  safety = setTimeout(stop, 5000);
  settled.then(() => {
    realign();
    stop();
  });
}

async function loadLazy(doc) {
  let embedMode = false;
  if (window.location.pathname.toLowerCase().includes('/playlists')) {
    const { isPlaylistPath, isPlaylistEmbedMode } = await import('./utils/playlist-embed-utils.js');
    if (isPlaylistPath(window.location.pathname)) {
      embedMode = isPlaylistEmbedMode();
      if (embedMode) {
        doc.body.classList.add(PLAYLIST_EMBED_BODY_CLASS);
      } else {
        doc.body.classList.remove(PLAYLIST_EMBED_BODY_CLASS);
      }
    }
  }

  const main = doc.querySelector('main');
  const preMain = doc.body.querySelector(':scope > aside');
  loadIms(); // start it early, asyncronously

  // Prefetch Coveo token early (non-blocking, parallel with blocks)
  // All pages use Coveo for header search query suggestions
  // Uses requestIdleCallback to avoid blocking - token ready before user interacts

  loadDefaultModule('./data-service/coveo/coveo-token-prefetch.js');

  await loadThemes();
  if (preMain && !embedMode) await loadBlocks(preMain);
  await loadBlocks(main);

  const { hash } = window.location;
  const rawId = hash.substring(1);
  let target = rawId ? doc.getElementById(rawId) : null;
  if (!target && rawId) {
    try {
      target = doc.getElementById(decodeURIComponent(rawId));
    } catch (error) {
      console.warn('Unable to decode URL fragment; no target found.', error);
    }
  }
  const martechOff = window.location.search?.indexOf('martech=off') !== -1;
  let headerPromise = Promise.resolve();
  let footerPromise = Promise.resolve();

  if (!embedMode) {
    headerPromise = loadHeader(doc.querySelector('header'));
    footerPromise = loadFooter(doc.querySelector('footer'));
    // Re-align the #hash target as the layout settles; stop on header-loaded (header rendered) or a user scroll.
    alignHashTarget(
      target,
      [main, preMain],
      new Promise((resolve) => {
        doc.addEventListener('header-loaded', resolve, { capture: true, once: true });
      }),
    );
    if (!isBrandConciergeExcludedPath() && !martechOff) {
      import('./brand-concierge/brand-concierge-entry-target.js').catch(() => {});
    }
  } else {
    // Embed mode has no header - settle on load.
    alignHashTarget(
      target,
      [main, preMain],
      doc.readyState === 'complete'
        ? Promise.resolve()
        : new Promise((resolve) => {
            window.addEventListener('load', resolve, { once: true });
          }),
    );
  }
  // disable martech if martech=off is in the query string, this is used for testing ONLY
  // Embed still loads Launch / Web SDK (hasFooter: false skips footer Cookie Preferences wiring).
  if (!martechOff) {
    loadMartech(headerPromise, footerPromise, { hasFooter: !embedMode });
  }
  loadCSS(`${window.hlx.codeBasePath}/styles/lazy-styles.css`);
  if (isLiveGradientBgPage) {
    loadDefaultModule('./page-bg-gradient/page-bg-gradient.js');
  }
  loadFonts();
}

/**
 * Helper function to create DOM elements
 * @param {string} tag DOM element to be created
 * @param {array} attributes attributes to be added
 */
export function createTag(tag, attributes, html) {
  const el = document.createElement(tag);
  if (html) {
    if (html instanceof HTMLElement || html instanceof SVGElement) {
      el.append(html);
    } else {
      el.insertAdjacentHTML('beforeend', html);
    }
  }
  if (attributes) {
    Object.entries(attributes).forEach(([key, val]) => {
      el.setAttribute(key, val);
    });
  }
  return el;
}

/**
 * Enables image enlargement functionality for all picture elements on the page.
 * Sets up click event listeners that load the image in a modal overlay.
 */
let imageModalLoader;

async function loadImageModal() {
  if (!imageModalLoader) {
    imageModalLoader = Promise.all([
      loadCSS(`${window.hlx.codeBasePath}/styles/image-modal.css`),
      import('./image-modal.js'),
    ]);
  }
  return imageModalLoader;
}

export function openImageModal() {
  document.querySelectorAll('picture').forEach((picture) => {
    picture?.setAttribute('modal', 'regular');

    picture?.addEventListener('click', async () => {
      const img = picture?.querySelector('img');
      if (!img) return;

      const [, mod] = await loadImageModal();
      mod.default(img);
    });
  });
}

/**
 * Loads everything that happens a lot later,
 * without impacting the user experience.
 */
function loadDelayed() {
  // eslint-disable-next-line import/no-cycle
  window.setTimeout(() => import('./delayed.js'), 3000);
  // load anything that can be postponed to the latest here
}

/**
 * Custom - Loads the right and left rails for doc pages only.
 */
async function loadRails() {
  if (isDocPage || isOnDemandEventPage) {
    loadCSS(`${window.hlx.codeBasePath}/scripts/rails/rails.css`);
    loadDefaultModule('./rails/rails.js');
  }
}

/**
 * Custom - Loads and builds layout for articles page
 */
export async function loadArticles() {
  if (isPerspectivePage) {
    loadCSS(`${window.hlx.codeBasePath}/scripts/articles/articles.css`);
    loadDefaultModule('./articles/articles.js');
    openImageModal();
  }
}

async function showSignupDialog() {
  // Product-iframe playlist embed must stay chrome-less (no signup wizard overlay).
  if (document.body.classList.contains(PLAYLIST_EMBED_BODY_CLASS)) return;

  const isSignedIn = window?.adobeIMS?.isSignedInUser();
  if (!isSignedIn) return;

  const urlParams = new URLSearchParams(window.location.search);
  const { isProd, signUpFlowConfigDate, modalReDisplayDuration } = getConfig();

  if (!isProd && urlParams.get('signup-wizard') === 'on') {
    // eslint-disable-next-line import/no-cycle
    import('./signup-flow/signup-flow-dialog.js').then((mod) => mod.default.init());
    return;
  }

  const { default: initSignupFlowHandler } = await import('./signup-flow/signup-flow-handler.js');
  await initSignupFlowHandler(signUpFlowConfigDate, modalReDisplayDuration);
}

/** fetch first path, if non 200, fetch the second */
export async function fetchWithFallback(path, fallbackPath) {
  const response = await fetch(path);
  if (response.ok) return response;
  return fetch(fallbackPath);
}

/** fetch fragment relative to /fragments/{lang} */
export async function fetchFragment(rePath, lang) {
  const path = `${window.hlx.codeBasePath}/fragments/${lang}/${rePath}.plain.html`;
  const fallback = `${window.hlx.codeBasePath}/fragments/en/${rePath}.plain.html`;
  const response = await fetchWithFallback(path, fallback);
  return response.text();
}

/** fetch fragment relative to /${lang}/global-fragments/ */
export async function fetchGlobalFragment(metaName, fallback, lang) {
  const fragmentPath = getMetadata(metaName) || fallback;
  const fragmentUrl = fragmentPath?.startsWith('/en/') ? fragmentPath.replace('/en/', `/${lang}/`) : fallback;
  const path = `${window.hlx.codeBasePath}${fragmentUrl}.plain.html`;
  const fallbackPath = `${window.hlx.codeBasePath}${fallback}.plain.html`;
  const response = await fetchWithFallback(path, fallbackPath);
  return response.text();
}

/* fetch language specific placeholders, fallback to english */
export async function fetchLanguagePlaceholders(lang) {
  const { communityHost } = getConfig();
  const isCommunityDomain = window.location.origin.includes(communityHost);
  const communityLang = new Map([
    ['pt', 'pt-br'],
    ['zh', 'zh-hans'],
  ]);

  const langCode =
    lang ||
    (isCommunityDomain
      ? communityLang.get(document.documentElement.lang?.toLowerCase()) || document.documentElement.lang?.toLowerCase()
      : getPathDetails()?.lang) ||
    'en';

  try {
    // Try fetching placeholders with the specified language
    return await fetchPlaceholders(`${window.hlx.codeBasePath}/${langCode}`);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(`Error fetching placeholders for lang: ${langCode}. Will try to get en placeholders`, error);
    // Retry without specifying a language (using the default language)
    try {
      return await fetchPlaceholders(`${window.hlx.codeBasePath}/en`);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('Error fetching placeholders:', err);
    }
  }
  return {}; // default to empty object
}

export async function getLanguageCode() {
  if (window.languageCode) return window.languageCode;
  window.languageCode = new Promise((resolve, reject) => {
    const { lang } = getPathDetails();
    fetch(`${window.hlx.codeBasePath}/languages.json`)
      .then((response) => response.json())
      .then((languages) => {
        const langMap = languages.data;
        const langObj = langMap.find((item) => item.key === lang);
        const langCode = langObj ? langObj.value : lang;
        window.languageCode = langCode;
        resolve(langCode);
      })
      .catch((error) => {
        // eslint-disable-next-line no-console
        console.error('Error fetching language code:', error);
        reject(error);
      });
  });
  return window.languageCode;
}

/**
 * @param {string} placeholderKey the camelcase key of the placeholder
 * @param {string} fallbackText the text to display if the placeholder is not found.
 * @param {function} onResolved callback function to execute when the placeholder is resolved
 * @param {function} onRejected callback function to execute when the placeholder is rejected/error
 * @returns {HTMLSpanElement}
 */
export function createPlaceholderSpan(placeholderKey, fallbackText, onResolved, onRejected, lang) {
  const span = document.createElement('span');
  span.setAttribute('data-placeholder', placeholderKey);
  span.setAttribute('data-placeholder-fallback', fallbackText);
  span.style.setProperty('--placeholder-width', `${fallbackText.length}ch`);
  fetchLanguagePlaceholders(lang)
    .then((placeholders) => {
      if (placeholders[placeholderKey]) {
        span.textContent = placeholders[placeholderKey];
        span.setAttribute('data-placeholder-resolved-key', placeholderKey);
      } else {
        span.textContent = fallbackText;
        span.setAttribute('data-placeholder-resolved-fallback-text', 'fallback');
      }
      span.removeAttribute('data-placeholder');
      span.removeAttribute('data-placeholder-fallback');
      span.style.removeProperty('--placeholder-width');
      if (onResolved) onResolved(span);
    })
    .catch(() => {
      span.textContent = fallbackText;
      if (onRejected) onRejected(span);
    });
  return span;
}

/**
 * decorates placeholder spans in a given element
 * @param {HTMLElement} element
 * @param {string} lang
 */
export function decoratePlaceholders(element, lang) {
  const placeholdersEls = [...element.querySelectorAll('[data-placeholder]')];
  placeholdersEls.forEach((el) => {
    el.replaceWith(createPlaceholderSpan(el.dataset.placeholder, el.textContent, undefined, undefined, lang));
  });
}

function formatPageMetaTags(inputString) {
  return inputString
    .replace(/exl:[^/]*\/*/g, '')
    .split(',')
    .map((part) => part.trim());
}

function decodeAemCqMetaTags() {
  const cqTagsMeta = document.querySelector(`meta[name="cq-tags"]`);
  if (cqTagsMeta) {
    const segments = cqTagsMeta.content.split(', ');
    const decodedCQTags = segments.map((segment) =>
      segment
        .split('/')
        .map((part, index) => (index > 0 ? atob(part) : part))
        .join('/'),
    );
    cqTagsMeta.content = decodedCQTags.join(', ');
  }
}

function decodeAemPageMetaTags() {
  const solutionMeta = document.querySelector(`meta[name="coveo-solution"]`);
  const roleMeta = document.querySelector(`meta[name="role"]`);
  const levelMeta = document.querySelector(`meta[name="level"]`);
  const featureMeta = document.querySelector(`meta[name="feature"]`);

  const solutions = solutionMeta ? formatPageMetaTags(solutionMeta.content) : [];
  const features = featureMeta ? formatPageMetaTags(featureMeta.content) : [];
  const roles = roleMeta ? formatPageMetaTags(roleMeta.content) : [];
  const experienceLevels = levelMeta ? formatPageMetaTags(levelMeta.content) : [];
  let decodedSolutions = [];
  decodedSolutions = solutions.map((solution) => {
    // In case of sub-solutions. E.g. exl:solution/campaign/standard
    const parts = solution.split('/');
    const decodedParts = parts.map((part) => atob(part));

    // If it's a sub-solution, create a version meta tag
    if (parts.length > 1) {
      const versionMeta = document.createElement('meta');
      versionMeta.name = 'version';
      versionMeta.content = atob(parts.slice(1).join('/'));
      document.head.appendChild(versionMeta);

      // If there are multiple parts, join them with ";"
      const product = atob(parts[0]);
      const version = atob(parts[1]);
      return `${product}|${product} ${version}`;
    }

    return decodedParts[0];
  });

  const decodedFeatures = features
    .map((feature) => {
      const parts = feature.split('/');
      if (parts.length > 1) {
        const product = atob(parts[0]);
        if (!decodedSolutions.includes(product)) {
          decodedSolutions.push(product);
        }
        const featureTag = atob(parts[1]);
        return `${featureTag}`;
      }
      decodedSolutions.push(atob(parts[0]));
      return '';
    })
    .filter((feature) => feature !== '');

  const decodedRoles = roles.map((role) => atob(role));
  const decodedLevels = experienceLevels.map((level) => atob(level));

  if (solutionMeta) {
    solutionMeta.content = decodedSolutions.join(';');
  }
  if (featureMeta) {
    featureMeta.content = decodedFeatures.join(',');
  }
  if (roleMeta) {
    roleMeta.content = decodedRoles.join(',');
  }
  if (levelMeta) {
    levelMeta.content = decodedLevels.join(',');
  }
}

// HTML entity decoder utility
function decodeHtmlEntities(str) {
  if (!str || typeof str !== 'string') return str;

  const textarea = document.createElement('textarea');
  textarea.innerHTML = str;
  return textarea.value;
}

export function setMetadata(name, content) {
  const attr = name && name.includes(':') ? 'property' : 'name';
  const existingMetaTags = [...document.head.querySelectorAll(`meta[${attr}="${name}"]`)];

  if (existingMetaTags.length === 0) {
    // Create a new meta tag if it doesn't exist
    const newMetaTag = document.createElement('meta');
    newMetaTag.setAttribute(attr, name);
    newMetaTag.setAttribute('content', content);
    document.head.appendChild(newMetaTag);
  } else {
    // Update existing meta tags
    existingMetaTags.forEach((metaTag) => {
      metaTag.content = content;
    });
  }
}

/**
 * Update Legacy and TQ Tags metadata
 * @param {Document} document
 */
export function updateLegacyAndV2Tags() {
  // First, migrate legacy tags to _v1
  const legacyToV1Mapping = {
    role: 'role_v1',
    level: 'level_v1',
    'coveo-solution': 'product_v1',
    feature: 'feature_v1',
    'sub-feature': 'subfeature_v1',
    industry: 'industry_v1',
    topic: 'topic_v1',
  };

  Object.entries(legacyToV1Mapping).forEach(([legacyKey, v1Key]) => {
    const value = getMetadata(legacyKey);
    if (value) {
      setMetadata(v1Key, value);
    }
  });

  // Then, migrate _v2 tags to legacy (without suffix)
  const v2ToLegacyMapping = {
    role_v2: 'role',
    level_v2: 'level',
    product_v2: 'coveo-solution',
    feature_v2: 'feature',
    subfeature_v2: 'sub-feature',
    industry_v2: 'industry',
    topic_v2: 'topic',
  };

  Object.entries(v2ToLegacyMapping).forEach(([sourceKey, targetKey]) => {
    const value = getMetadata(sourceKey);
    if (!value) return;

    let formatted = value.trim();

    // Only product needs different separator
    if (sourceKey === 'product_v2') {
      formatted = formatted
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
        .join(';');
    }

    setMetadata(targetKey, formatted);
  });

  // Remove _v2 tags after processing
  const v2TagsToRemove = [
    'role_v2',
    'level_v2',
    'product_v2',
    'feature_v2',
    'subfeature_v2',
    'industry_v2',
    'topic_v2',
  ];

  v2TagsToRemove.forEach((tag) => {
    const metaTags = document.head.querySelectorAll(`meta[name="${tag}"]`);
    metaTags.forEach((metaTag) => metaTag.remove());
  });
}

/**
 * Update TQ Tags metadata
 * Converts JSON metadata -> label-only metadata
 * @param {Document} document
 */
export function updateTQTagsMetadata() {
  const keyMapping = {
    'tq-roles': 'role_v2',
    'tq-levels': 'level_v2',
    'tq-products': 'product_v2',
    'tq-features': 'feature_v2',
    'tq-subfeatures': 'subfeature_v2',
    'tq-industries': 'industry_v2',
    'tq-topics': 'topic_v2',
  };

  Object.entries(keyMapping).forEach(([key, newKey]) => {
    const metaTag = getMetadata(key);
    if (!metaTag) return;

    try {
      const decoded = decodeHtmlEntities(metaTag);
      const parsed = JSON.parse(decoded);

      if (Array.isArray(parsed)) {
        const labels = parsed
          .map((item) => item?.label)
          .filter(Boolean)
          .join(', ');

        if (labels) {
          setMetadata(newKey, labels);
        }
      }
    } catch (e) {
      console.error(`Failed to parse metadata for ${key}:`, e, metaTag);
    }
  });
}

/**
 * Checks if content is valid v2 tag format (JSON)
 * @param {string} content - Content to check
 * @returns {boolean} True if content is valid JSON format
 */
export function isV2TagFormat(content) {
  if (!content) return false;
  const trimmed = content.trim();
  return trimmed.startsWith('[{') || trimmed.startsWith('{');
}

/**
 * Extracts and returns a comma-separated string of label values from a JSON-encoded tag string.
 * @param {string} tag - A JSON string (possibly HTML-encoded) representing an array of objects with `label` properties.
 * @returns {string} A comma-separated string of labels, or an empty string if parsing fails or input is invalid.
 */
export function getv2TagLabels(tag) {
  if (!tag) return '';

  let labels = '';

  try {
    const decoded = decodeHtmlEntities(tag);
    const parsed = JSON.parse(decoded);

    if (Array.isArray(parsed)) {
      labels = parsed
        .map((item) => item?.label)
        .filter(Boolean)
        .join(', ');
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Failed to parse tag:', e, tag);
  }

  return labels;
}

/**
 * Fetch Json with fallback.
 */
export async function fetchJson(url, fallbackUrl) {
  return fetch(url)
    .then((response) => (!response.ok && fallbackUrl ? fetch(fallbackUrl) : response))
    .then((response) => (response.ok ? response.json() : null))
    .then((json) => json?.data || []);
}

export function xssSanitizeQueryParamValue(value) {
  return value?.replace(/[^a-zA-Z0-9\s.|-]/g, '');
}

export function getCookie(cookieName) {
  const decodedCookie = decodeURIComponent(document.cookie);
  const cookies = decodedCookie.split(';');
  for (let i = 0; i < cookies.length; i += 1) {
    let cookie = cookies[i];
    while (cookie.charAt(0) === ' ') {
      cookie = cookie.substring(1);
    }
    if (cookie.indexOf(cookieName) === 0) {
      return cookie.substring(cookieName.length + 1);
    }
  }
  return null;
}

function createDocColumns() {
  if (!isDocPage) return;
  // wrap main content in a div - UGP-11165
  const main = document.querySelector('main');
  const mainSections = [...main.children].slice(0, -2); // ignore last two sections: toc and mini-toc
  const mainContent = document.createElement('div');
  // insert mainContent as first child of main
  main.prepend(mainContent);
  mainSections.forEach((section) => {
    mainContent.append(section);
  });
  // create last section, used for elements that should be at the bottom of the page
  const lastSection = createTag('div', { class: 'section last', 'data-section-status': 'initialized' });
  mainContent.append(lastSection);
}

/**
 * @returns {HTMLDivElement} the last section of the document, was added by createDocColumns
 */
export function getLastDocsSection() {
  return document.querySelector('main > div > div.section.last');
}

/**
 * Redirects legacy English home support and feedback hashes to dedicated pages,
 * preserving query parameters and removing the hash. Also handles /#feedback.
 * @returns {void}
 */
function handleRedirects() {
  // window.location.href is not a valid URL base (e.g. 'about:srcdoc' inside preview iframes)
  if (!/^https?:$/.test(window.location.protocol)) return;
  const currentUrl = new URL(window.location.href);
  const redirectPaths = {
    '#support': '/en/support',
    '#feedback': '/en/feedback-program',
  };
  if (currentUrl.pathname === '/en/home' && Object.hasOwn(redirectPaths, currentUrl.hash)) {
    currentUrl.pathname = redirectPaths[currentUrl.hash];
    currentUrl.hash = '';
    window.location.href = currentUrl.href;
    return;
  }
  const redirects = ['/#feedback:/home#feedback'].map((p) => p.split(':').map((s) => new URL(s, window.location.href)));
  const redirect = redirects.find(([from]) => window.location.href === from.href);
  if (redirect) window.location.href = redirect[1].href;
}

export async function loadFragment(fragmentURL) {
  if (!fragmentURL) return null;

  const fragmentLink = fragmentURL.startsWith('/content')
    ? fragmentURL.replace(/^\/content\/[^/]+\/global/, '')
    : fragmentURL;

  const fragmentPath = new URL(fragmentLink, window.location).pathname;
  const currentPath = window.location.pathname?.replace('.html', '');

  if (currentPath.endsWith(fragmentPath)) {
    return null;
  }

  const fragmentEl = htmlToElement(`<div><div><div class="fragment"><a href="${fragmentLink}"></a></div></div></div>`);

  decorateSections(fragmentEl);
  decorateBlocks(fragmentEl);
  await loadBlocks(fragmentEl);

  return fragmentEl;
}

async function loadPage() {
  handleRedirects();
  await loadEager(document);
  createDocColumns();
  loadRails();
  loadArticles();
  await loadLazy(document);
  loadDelayed();
  await showSignupDialog();
  if (isUEMode) {
    loadDefaultModule(`${window.hlx.codeBasePath}/scripts/editor-support-seo.js`);
  }
  if (isDocPage) {
    // load prex/next buttons
    loadDefaultModule(`${window.hlx.codeBasePath}/scripts/prev-next-btn.js`);

    // discoverability
    const params = new URLSearchParams(window.location.search);
    const hasDiscoverability = Boolean(params.get('discoverability'));
    if (hasDiscoverability) {
      loadDefaultModule(`${window.hlx.codeBasePath}/scripts/tutorial-widgets/tutorial-widgets.js`);
      loadDefaultModule(`${window.hlx.codeBasePath}/scripts/related-content/related-content-widget.js`);
    }
  }
}

// load the page unless DO_NOT_LOAD_PAGE is set - used for existing EXLM pages POC
(async () => {
  if (window.hlx.DO_NOT_LOAD_PAGE) return;

  // For AEM Author mode, decode the tags value
  if (isUEMode) {
    decodeAemCqMetaTags();
    updateTQTagsMetadata();
    decodeAemPageMetaTags();

    updateLegacyAndV2Tags();
  }

  const { suffix: currentPagePath, lang } = getPathDetails();
  document.documentElement.lang = lang || 'en';
  const isMainPage = window?.location.pathname === '/' || window?.location.pathname === `/${lang}`;

  const isUserSignedIn = async () => {
    await loadIms();
    return window?.adobeIMS?.isSignedInUser();
  };

  const loadTarget = async (isAlreadySignedIn = false) => {
    const targetSupportedPaths = ['/perspectives', '/home'];
    if (targetSupportedPaths.includes(currentPagePath)) {
      const loadTargetModule = async () => {
        const mod = await import('./adobe-target/adobe-target.js');
        const defaultAdobeTargetClient = mod.default;
        const isTargetSupported = await defaultAdobeTargetClient.checkTargetSupport(currentPagePath);
        if (isTargetSupported) {
          defaultAdobeTargetClient.mapComponentsToTarget();
        }
      };

      const isSignedIn = isAlreadySignedIn || (await isUserSignedIn());
      if (isSignedIn) {
        loadTargetModule();
      }
    }
  };

  const handleProfilePage = async () => {
    if (window.location.href.includes('.html')) {
      loadPage();
    } else {
      const signedIn = await isUserSignedIn();
      if (signedIn) {
        // Non-blocking — timeout is handled inside isPLEligible().
        import('./utils/premium-learning-utils.js')
          .then(({ isPLEligible }) => isPLEligible(signedIn))
          .then(async (plMember) => {
            // Only fetch enrollments if user is BOTH a PL member AND on profile page
            if (plMember && isProfilePage) {
              // TODO: Guard this fetch behind a check that the PL blocks are actually present
              // in the DOM before firing — avoids an unnecessary API call on profile pages
              // that have no PL content blocks.
              const { hasActiveEnrollments } = await import('./data-service/premium-learning-data-service.js');
              const config = getConfig();
              const hasEnrollments = await hasActiveEnrollments(config);

              const activeContentBlock = document.querySelector('.premium-learning-active-content');
              const suggestedContentBlock = document.querySelector('.premium-learning-suggested-content');

              if (hasEnrollments) {
                // User has active enrollments - remove suggested content block wrapper
                suggestedContentBlock?.parentElement?.remove();
              } else {
                // User has no active enrollments - remove active content block wrapper
                activeContentBlock?.parentElement?.remove();
              }
            }
          })
          .catch((error) => {
            // eslint-disable-next-line no-console
            console.error('Error resolving Premium Learning membership:', error);
          });

        loadPage();
        loadTarget(signedIn);
      } else {
        await window?.adobeIMS?.signIn();
      }
    }
  };

  const handleMainPage = async () => {
    try {
      const signedIn = await isUserSignedIn();
      const { personalizedHomeLink } = getConfig() || {};
      if (signedIn && personalizedHomeLink) {
        window.location.pathname = `${lang}${personalizedHomeLink}`;
        return;
      }
    } catch (error) {
      console.error('Error during redirect process:', error);
    }
    loadPage();
  };
  const containsAtomicSearch = !!document.querySelector(`main .atomic-search`);
  if (containsAtomicSearch) {
    initiateCoveoAtomicSearch();
  }
  // Initialize Premium Learning auth — fully non-blocking, does not delay loadPage().
  if (isFeatureEnabled('isPremiumLearningEnabled')) {
    if (isUEMode) {
      // getConfig() must be called before the import resolves. In non-UE mode this is
      // guaranteed by isUserSignedIn() → loadIms() → getConfig(). In UE mode there is
      // no such gate, so a cached module import can resolve before loadLazy() ever calls
      // getConfig(), leaving window.exlm.config undefined and causing exchangePLToken to
      // silently no-op. Calling it here is synchronous and idempotent — no effect on non-UE.
      getConfig();
      // UE Author Mode: fetch a PL token directly from the allowlisted editor origin.
      import('./utils/premium-learning-utils.js')
        .then(({ initPLAuthForUe }) => initPLAuthForUe())
        .catch((error) => {
          // eslint-disable-next-line no-console
          console.error('Error initializing PL auth in UE Author Mode:', error);
        });
    } else {
      // TODO: Remove isUserSignedIn call and move signedIn check to isPLEligible function once cyclic dependency is resolved.
      isUserSignedIn()
        .then((signedIn) =>
          import('./utils/premium-learning-utils.js').then(({ applyPLSectionGating }) =>
            applyPLSectionGating(signedIn),
          ),
        )
        .catch((error) => {
          // eslint-disable-next-line no-console
          console.error('Error initializing Premium Learning authentication:', error);
          document.querySelectorAll('.premium-learning-section').forEach((s) => s.remove());
        });
    }
  }

  if (isProfilePage) {
    await handleProfilePage();
  } else if (isMainPage) {
    await handleMainPage();
  } else {
    loadPage();
    loadTarget();
  }
})();
