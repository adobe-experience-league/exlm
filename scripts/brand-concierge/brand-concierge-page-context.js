/* eslint no-underscore-dangle: ["error", { "allow": ["_exlm", "_dc"] }] */
import { getMetadata } from '../lib-franklin.js';

const MAX_CONTENT_CHARS = 2400;
const EXCLUDED_CONTENT = [
  'script, style, template, noscript, nav, aside, header, footer',
  'form, input, textarea, select, button, iframe',
  '[hidden], [aria-hidden="true"], [contenteditable]:not([contenteditable="false"])',
  '[role="dialog"], [role="navigation"], [role="form"]',
  '.icon, .last, .toc-wrapper, .mini-toc-wrapper',
  '.block:not(.list):not(.note):not(.code):not(.table)',
].join(', ');

function isPilotEnabled() {
  const { hostname, search } = window.location;
  const isStage =
    hostname === 'experienceleague-stage.adobe.com' ||
    /^[a-z0-9-]+--exlm-stage--adobe-experience-league\.(hlx|aem)\.(page|live)$/.test(hostname);
  const isLocal = ['localhost', '127.0.0.1', 'experienceleague-local.adobe.com'].includes(hostname);
  const isPilotPreview = hostname === 'bc-page-context--exlm--adobe-experience-league.aem.page';
  return (isStage || isLocal || isPilotPreview) && new URLSearchParams(search).get('bc-page-context') === 'on';
}

function isExcluded(element) {
  if (element.matches(EXCLUDED_CONTENT)) return true;
  const style = window.getComputedStyle(element);
  return (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.visibility === 'collapse' ||
    style.opacity === '0'
  );
}

function readArticleContent(article) {
  // TreeWalker needs both node kinds so excluded elements prune their entire subtree.
  // eslint-disable-next-line no-bitwise
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        return isExcluded(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let text = '';
  let node = walker.nextNode();
  while (node) {
    const value = node.textContent.replace(/\s+/g, ' ').trim();
    if (value) {
      text += `${text ? '\n' : ''}${value}`;
      if (text.length > MAX_CONTENT_CHARS) {
        return { pageContent: text.slice(0, MAX_CONTENT_CHARS), contentTruncated: 'true' };
      }
    }
    node = walker.nextNode();
  }
  return { pageContent: text, contentTruncated: 'false' };
}

function getLanguage() {
  const language = document.documentElement.lang;
  if (!language) return '';
  try {
    return Intl.getCanonicalLocales(language)[0];
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    // eslint-disable-next-line no-console
    console.warn('[BC] Page context omitted an invalid language tag', language);
    return '';
  }
}

/**
 * Non-production pilot. Re-read authored articles on each event, without holding prior-page state.
 * The concierge owner must map these proposed paths in controls.ambient_context.
 */
export default function addBrandConciergePageContext(content) {
  if (!isPilotEnabled()) return;
  const contentType = getMetadata('type').toLowerCase();
  if (getMetadata('theme') !== 'docs' || !['documentation', 'tutorial'].includes(contentType)) return;

  const article = document.querySelector('main > div:first-child:has(> .section)');
  if (!article || isExcluded(article)) return;

  // Avoid attributing the previous article to a new route before its metadata has updated.
  const sourceUrl = getMetadata('og:url');
  if (sourceUrl && new URL(sourceUrl, window.location.href).pathname !== window.location.pathname) return;

  const language = getLanguage();
  const pageContext = {
    pageUrl: `${window.location.origin}${window.location.pathname}`.slice(0, 512),
    pageName: document.title.slice(0, 180),
    product: (getMetadata('solution') || getMetadata('product')).slice(0, 120),
    productVersion: getMetadata('version').slice(0, 120),
    language: language.slice(0, 35),
    ...readArticleContent(article),
  };
  const xdm = content.xdm || {};
  content.xdm = xdm;
  xdm.web = xdm.web || {};
  xdm.web.webPageDetails = { ...xdm.web.webPageDetails, name: pageContext.pageName };
  if (language) {
    xdm.environment = xdm.environment || {};
    xdm.environment._dc = { ...xdm.environment._dc, language };
  }
  xdm._exlm = { ...xdm._exlm, brandConcierge: pageContext };
}
