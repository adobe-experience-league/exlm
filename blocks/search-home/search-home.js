import { createFacetedSearch } from '../../scripts/faceted-search/faceted-search.js';
import { createSearchApi } from '../../scripts/search-home/search-api.js';
import { createSearchHomeSource } from '../../scripts/search-home/search-source.js';
import {
  mountBrandConciergeInline,
  resetBrandConciergeSearchConversation,
  submitBrandConciergeQuery,
  openBrandConcierge,
  subscribeBrandConciergeEvents,
} from '../../scripts/brand-concierge/brand-concierge.js';
import mountSearchExtras from './search-home-extras.js';

const GROUPS = [
  { id: 'feature', name: 'Feature' },
  { id: 'subfeature', name: 'Subfeature' },
  { id: 'level', name: 'Level' },
  { id: 'topic', name: 'Topic' },
];

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function uniqueLabels(values) {
  const seen = new Set();
  return values
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim())
    .filter((value) => {
      const key = value.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function entityPattern(terms, flags) {
  const alternatives = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`(?<![\\p{L}\\p{N}_])(${alternatives})(?![\\p{L}\\p{N}_])`, flags);
}

function entityTerms(item, query) {
  const aliases = (item.products || []).some(
    (product) => typeof product === 'string' && /^(?:adobe\s+)?experience manager(?:\s|$)/i.test(product.trim()),
  )
    ? ['AEM']
    : [];
  const labels = [
    ...(item.products || []),
    ...aliases,
    ...(item.facets?.feature || []),
    ...(item.facets?.subfeature || []),
    ...(item.facets?.topic || []),
    ...(item.tags || []),
  ];
  return [...new Set(labels.filter((label) => typeof label === 'string').map((label) => label.trim().toLowerCase()))]
    .filter((term) => term.length > 1 && entityPattern([term], 'iu').test(query))
    .sort((left, right) => right.length - left.length);
}

function highlight(node, text, terms, used = new Set()) {
  if (!terms.length) {
    node.textContent = text;
    return;
  }
  const pattern = entityPattern(terms, 'giu');
  text.split(pattern).forEach((part, index) => {
    const key = part.toLowerCase();
    if (index % 2 && used.size < 2 && !used.has(key)) {
      node.append(element('strong', 'search-home-match', part));
      used.add(key);
    } else node.append(document.createTextNode(part));
  });
}

function plainText(text = '') {
  const codeParts = text.split(/(`{3,}[^\n]*\n[\s\S]*?`{3,}|~{3,}[^\n]*\n[\s\S]*?~{3,}|`+[^`\n]+`+)/g);
  const cleaned = codeParts
    .map((part, index) => {
      if (index % 2) {
        const code =
          (part.startsWith('```') || part.startsWith('~~~')) && part.includes('\n')
            ? part.replace(/^(?:`{3,}|~{3,})[^\n]*\n/, '').replace(/\n?(?:`{3,}|~{3,})$/, '')
            : part.replace(/^`+|`+$/g, '');
        return `<code>${code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code>`;
      }
      return part
        .replace(/^[ \t]*\[[^\]\n]+\]:[^\n]*$/gm, '')
        .replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/gm, '')
        .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, '')
        .replace(/^ {0,3}#{1,6}[ \t]+/gm, '')
        .replace(/^ {0,3}>[ \t]?/gm, '')
        .replace(/^[ \t]*(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
        .replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1')
        .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, '$1')
        .replace(/\+(?:-{3,}\+)+/g, '')
        .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
        .replace(/\*([^*\n]+)\*/g, '$1')
        .replace(/(^|\W)_([^_\n]+)_(?=\W|$)/g, '$1$2')
        .replace(/\|/g, ' ')
        .replace(/\\([\\`*_{}[\]()#+\-.!>])/g, '$1');
    })
    .join('');
  const template = document.createElement('template');
  template.innerHTML = cleaned;
  template.content.querySelectorAll('script, style').forEach((node) => node.remove());
  template.content.querySelectorAll('br').forEach((node) => node.replaceWith(' '));
  template.content.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6').forEach((node) => node.append(' '));
  return template.content.textContent.replace(/\s+/g, ' ').trim();
}

function resourceDescription(item, related) {
  const authored = [item.description, related?.description]
    .filter((description) => typeof description === 'string')
    .map((description) => description.match(/\|\s*description\s*\|([^|]+)\|/i)?.[1]?.trim())
    .find(Boolean);
  const text = (authored || item.description || '')
    .split(/\+(?:-{3,}\+)+/)[0]
    .replace(/^[ \t]*\|[^\n]*\|[ \t]*$/gm, '')
    .replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, '');
  const description = plainText(text);
  return description.toLowerCase() === plainText(item.title).toLowerCase() ? '' : description;
}

function loadingIndicator(message) {
  const status = element('p', 'search-home-loading');
  status.setAttribute('role', 'status');
  const spinner = element('span', 'search-home-spinner');
  spinner.setAttribute('aria-hidden', 'true');
  status.append(spinner, document.createTextNode(message));
  return status;
}

function safeLink(url, hosts) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && hosts.includes(parsed.hostname)) {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function itemLink(item, hosts) {
  const url = safeLink(item.url || item.videoUrl, hosts);
  if (!url) return element('span', 'search-home-item-title', item.title || '');
  const link = element('a', 'search-home-item-title', plainText(item.title || url));
  link.href = url;
  return link;
}

function matchesFacets(item, filters) {
  return Object.entries(filters).every(
    ([key, selected]) => !selected.length || selected.some((value) => item.facets?.[key]?.includes(value)),
  );
}

function formatChapterTime(seconds) {
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const remaining = String(whole % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remaining}` : `${minutes}:${remaining}`;
}

export default async function decorate(block) {
  function normalizeFilterUrl() {
    const url = new URL(window.location.href);
    if (url.searchParams.getAll('feature').filter(Boolean).length !== 1 && url.searchParams.has('subfeature')) {
      url.searchParams.delete('subfeature');
      window.history.replaceState(window.history.state, '', url);
    }
  }
  normalizeFilterUrl();
  window.addEventListener('popstate', normalizeFilterUrl);
  block.innerHTML = `
    <section class="search-home-hero">
      <h1>Unified search. <span>Intelligent answers.</span></h1>
      <p class="search-home-description">Adobe expertise, learning, and community—all in one place.</p>
      <form class="search-home-form" role="search">
        <label class="search-home-sr-only" for="search-home-query">Search Experience League</label>
        <img class="search-home-input-icon" src="/icons/search-home-ai.svg" alt="">
        <input id="search-home-query" type="search" placeholder="What would you like to learn or solve?" required maxlength="512">
        <button type="submit" aria-label="Search Experience League"><img class="search-home-submit-icon" src="/icons/bc-message-send.svg" alt=""></button>
      </form>
      <div class="search-home-examples" role="group" aria-label="Example searches">
        <span>Try asking</span>
        <button type="button">How do I set up Web SDK?</button>
        <button type="button">Get started with AEM</button>
        <button type="button">Explore Adobe Analytics</button>
      </div>
      <ul class="search-home-sources" aria-label="Search sources">
        <li><img src="/icons/lucide-sparkles.svg" alt="">AI answers</li>
        <li><img src="/icons/lucide-book-open.svg" alt="">Documentation</li>
        <li><img src="/icons/lucide-circle-play.svg" alt="">Videos</li>
        <li><img src="/icons/lucide-graduation-cap.svg" alt="">Courses</li>
        <li><img src="/icons/lucide-messages-square.svg" alt="">Community</li>
      </ul>
    </section>
    <div class="search-home-content" hidden>
      <section class="search-home-overview" aria-label="AI overview">
        <h2 class="search-home-overview-title"><img src="/icons/bc-ask-sparkles.svg" alt="">AI Overview</h2>
        <p class="search-home-ai-status" role="status"></p>
        <div class="search-home-ai-host"></div>
        <div class="search-home-collapsed" hidden><p></p><button type="button">Reopen conversation</button></div>
      </section>
      <div class="search-home-tabs" role="tablist" aria-label="Search categories"></div>
      <div class="search-home-columns">
        <div class="search-home-tab-panels">
          <div class="search-home-refine">
            <button class="search-home-refine-toggle" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="search-home-filter-sheet"><img src="/icons/search-home-filter.svg" alt="" width="16" height="16">All filters<span class="search-home-filter-count" hidden></span></button>
            <div class="search-home-quick-filters" role="group" aria-label="Quick filters" hidden></div>
            <div class="search-home-filter-chips fs-layout fs-layout-no-filters"></div>
            <dialog class="search-home-filter-sheet" id="search-home-filter-sheet" aria-labelledby="search-home-filter-title">
              <header><h2 id="search-home-filter-title">Filter results</h2><button type="button" aria-label="Close filters">Close</button></header>
              <div class="search-home-filter-sheet-body"><p class="search-home-refine-hint">Select one feature to see subfeatures.</p></div>
              <div class="search-home-filter-sheet-actions"><button type="button">Show results</button></div>
            </dialog>
          </div>
          <div class="search-home-search-panel" role="tabpanel">
            <p class="search-home-scope">Results and filters apply to the retrieved set of up to 10 search passages.</p>
            <div class="search-home-results"></div>
          </div>
          <section class="search-home-video-panel" role="tabpanel" hidden></section>
          <section class="search-home-community-panel" role="tabpanel" hidden></section>
          <section class="search-home-known-issues-panel" role="tabpanel" hidden>
            <p class="search-home-scope">Known issues search is not connected yet. Results will appear here once the support API is available.</p>
          </section>
        </div>
        <aside class="search-home-courses" aria-label="Recommended courses">
          <p class="search-home-course-eyebrow">MAKE IT SECOND NATURE</p>
          <h2 class="search-home-courses-title">Go from knowing to doing.</h2>
          <p class="search-home-course-intro">Build your skills with a little guided learning.</p>
          <div class="search-home-course-items"></div>
        </aside>
      </div>
    </div>
    <dialog class="search-home-video-modal" aria-labelledby="search-home-video-title">
      <div class="search-home-video-modal-header"><h2 id="search-home-video-title"></h2>
        <div><button type="button" class="search-home-video-maximize" aria-label="Maximize video" aria-pressed="false">Maximize</button><button type="button" class="search-home-video-close" aria-label="Close video">Close</button></div>
      </div>
      <div class="search-home-video-player"></div>
      <p class="search-home-video-current-chapter"></p>
    </dialog>`;
  const api = createSearchApi();
  const form = block.querySelector('.search-home-form');
  const input = form.querySelector('input');
  const content = block.querySelector('.search-home-content');
  const aiHost = block.querySelector('.search-home-ai-host');
  const aiStatus = block.querySelector('.search-home-ai-status');
  const collapsed = block.querySelector('.search-home-collapsed');
  const tabs = block.querySelector('.search-home-tabs');
  const refine = block.querySelector('.search-home-refine');
  const refineToggle = refine.querySelector('.search-home-refine-toggle');
  const quickFilters = refine.querySelector('.search-home-quick-filters');
  const filterChips = refine.querySelector('.search-home-filter-chips');
  const filterHint = refine.querySelector('.search-home-refine-hint');
  const filterSheet = refine.querySelector('.search-home-filter-sheet');
  const mobileFilters = window.matchMedia('(max-width: 599px)');
  const searchPanel = block.querySelector('.search-home-search-panel');
  const videoPanel = block.querySelector('.search-home-video-panel');
  const communityPanel = block.querySelector('.search-home-community-panel');
  const knownIssuesPanel = block.querySelector('.search-home-known-issues-panel');
  const coursesPanel = block.querySelector('.search-home-course-items');
  const videoModal = block.querySelector('.search-home-video-modal');
  const videoPlayer = videoModal.querySelector('.search-home-video-player');
  let videoReturnFocus;
  function closeVideo() {
    videoPlayer.replaceChildren();
    if (videoModal.open) videoModal.close();
  }
  videoModal.querySelector('.search-home-video-close').addEventListener('click', closeVideo);
  videoModal.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeVideo();
  });
  videoModal.querySelector('.search-home-video-maximize').addEventListener('click', (event) => {
    const expanded = videoModal.classList.toggle('is-maximized');
    event.currentTarget.setAttribute('aria-pressed', String(expanded));
    event.currentTarget.setAttribute('aria-label', expanded ? 'Restore video size' : 'Maximize video');
    event.currentTarget.textContent = expanded ? 'Restore' : 'Maximize';
  });
  videoModal.addEventListener('close', () => {
    if (videoModal.open) return;
    videoPlayer.replaceChildren();
    const target = videoReturnFocus?.getClientRects().length ? videoReturnFocus : input;
    target.focus({ preventScroll: true });
  });
  const groups = GROUPS.map((group) => ({ ...group }));
  const data = {
    primary: null,
    courses: null,
    community: [],
    communityPage: 0,
    mayHaveMore: false,
    communityLoading: false,
  };
  let currentQuery = '';
  const extras = mountSearchExtras(block, { getQuery: () => currentQuery, api });
  let cachedPrimary;
  let generation = 0;
  let requestController;
  let currentTab = 'search';
  let initialSubmission = false;
  let aiPreparing = false;
  let aiQueue = Promise.resolve();
  let controller;
  let renderedVideos;
  let quickFacetQuery;
  const quickChoicesByTab = new Map();
  let quickFacets = {};
  const courseDetails = new Map();
  const featureKey = (values) => JSON.stringify([...values].sort());
  let lastFeatureKey = featureKey(new URL(window.location.href).searchParams.getAll('feature'));

  function updateTabCount(key, count, mayHaveMore = false) {
    const tab = tabs.querySelector(`[data-tab="${key}"]`);
    if (!tab) return;
    const badge = tab.querySelector('.search-home-tab-count');
    badge.textContent = count == null ? '' : `${count}${mayHaveMore ? '+' : ''}`;
    badge.hidden = count == null;
    const label = tab.querySelector('.search-home-tab-label').textContent;
    tab.setAttribute('aria-label', count == null ? label : `${label} (${badge.textContent})`);
  }

  function showLoading(host, message) {
    host.setAttribute('aria-busy', 'true');
    host.replaceChildren(loadingIndicator(message));
  }

  function chapterLabel(segment) {
    const end =
      Number.isFinite(segment.endSeconds) && segment.endSeconds > segment.startSeconds
        ? `–${formatChapterTime(segment.endSeconds)}`
        : '';
    return `${formatChapterTime(segment.startSeconds)}${end}`;
  }

  function openVideo(item, trigger, segment) {
    const url = safeLink(item.videoUrl, ['video.tv.adobe.com']);
    if (!url) return;
    const destination = new URL(url);
    if (segment) {
      destination.searchParams.delete('start');
      destination.searchParams.delete('end');
      destination.searchParams.set('t', String(segment.startSeconds));
    }
    destination.searchParams.set('autoplay', '1');
    const frame = element('iframe');
    frame.src = destination.href;
    frame.title = item.title || 'Video preview';
    frame.allow = 'autoplay; encrypted-media; fullscreen';
    frame.allowFullscreen = true;
    videoReturnFocus = trigger;
    videoModal.querySelector('h2').textContent = plainText(item.title || 'Video preview');
    const currentChapter = videoModal.querySelector('.search-home-video-current-chapter');
    currentChapter.textContent = segment ? `Relevant chapter · ${chapterLabel(segment)}` : '';
    currentChapter.hidden = !segment;
    videoPlayer.replaceChildren(frame);
    videoModal.classList.remove('is-maximized');
    const maximize = videoModal.querySelector('.search-home-video-maximize');
    maximize.setAttribute('aria-pressed', 'false');
    maximize.setAttribute('aria-label', 'Maximize video');
    maximize.textContent = 'Maximize';
    if (!videoModal.open) videoModal.showModal();
  }

  function chaptersFor(item) {
    return Array.isArray(item.segments)
      ? item.segments.filter((segment) => Number.isFinite(segment?.startSeconds) && segment.startSeconds >= 0)
      : [];
  }

  function videoPreview(item) {
    const url = safeLink(item.videoUrl, ['video.tv.adobe.com']);
    if (!url) return null;
    const media = element('div', 'search-home-video-preview');
    const button = element('button', 'search-home-video-play');
    button.type = 'button';
    button.setAttribute('aria-label', `Preview ${item.title || 'video'}`);
    const videoId = new URL(url).pathname.match(/^\/v\/(\d+)(?:\/|$)/)?.[1];
    if (videoId) {
      const image = element('img');
      image.src = `https://video.tv.adobe.com/v/${videoId}?format=jpeg`;
      image.alt = '';
      image.loading = 'lazy';
      image.addEventListener('error', () => image.remove(), { once: true });
      button.append(image);
    }
    const play = element('span', 'search-home-play-icon');
    play.setAttribute('aria-hidden', 'true');
    button.append(play);
    if (Number.isFinite(item.durationSeconds) && item.durationSeconds > 0) {
      button.append(element('span', 'search-home-video-duration', formatChapterTime(item.durationSeconds)));
    }
    const chapters = chaptersFor(item);
    if (chapters.length)
      button.append(element('span', 'search-home-video-chapter-overlay', `Chapter · ${chapterLabel(chapters[0])}`));
    button.addEventListener('click', () => openVideo(item, button, chapters[0]));
    media.append(button);
    return media;
  }

  function courseLevels(item) {
    const levels = uniqueLabels(item.facets?.level || []);
    return levels.length ? levels : uniqueLabels((courseDetails.get(item.url)?.level || '').split(','));
  }

  function renderCourseDetails(body, item) {
    body
      .querySelectorAll('.search-home-course-details, .search-home-course-details-error')
      .forEach((node) => node.remove());
    const details = courseDetails.get(item.url);
    const levels = courseLevels(item);
    const level = levels.length === 1 ? levels[0].toLowerCase() : '';
    body.closest('.search-home-course-card').dataset.level = level;
    if (details?.url) body.querySelector('a.search-home-item-title').href = details.url;
    const values = [
      levels.join(', '),
      details?.duration,
      details?.moduleCount ? `${details.moduleCount} ${details.moduleCount === 1 ? 'module' : 'modules'}` : '',
    ].filter(Boolean);
    if (values.length) {
      const metadata = element('div', 'search-home-course-details');
      values.forEach((value, index) => {
        if (index) metadata.append(' · ');
        metadata.append(element('span', '', value));
      });
      body.append(metadata);
    }
    if (details?.unavailable) {
      body.append(
        element(
          'p',
          'search-home-scope search-home-course-details-error',
          'Course details are temporarily unavailable.',
        ),
      );
    }
  }

  function displayRows(host, title, items, hosts, emptyMessage) {
    host.setAttribute('aria-busy', 'false');
    host.replaceChildren();
    if (title) host.append(element('h2', '', title));
    if (!items.length) host.append(element('p', 'search-home-empty', emptyMessage));
    items.forEach((item) => {
      const row = element('article', 'search-home-resource');
      const body = element('div', 'search-home-resource-body');
      if (host === coursesPanel) {
        row.classList.add('search-home-course-card');
        row.dataset.courseUrl = item.url;
        const art = element('div', 'search-home-course-art', 'LEARN / PRACTICE / GROW');
        art.setAttribute('aria-hidden', 'true');
        row.append(art);
      }
      if (host === videoPanel) {
        row.classList.add('search-home-video');
        const preview = videoPreview(item);
        if (preview) row.append(preview);
      }
      const levels = host === coursesPanel ? courseLevels(item) : [];
      const tags = uniqueLabels([
        ...(item.products || []),
        ...(item.facets?.feature || []),
        ...(item.facets?.level || []),
        ...(item.facets?.subfeature || []),
        ...(item.facets?.topic || []),
      ])
        .filter((tag) => !levels.some((level) => level.toLowerCase() === tag.toLowerCase()))
        .slice(0, 3);
      if (tags.length) {
        const metadata = element('div', 'search-home-resource-tags');
        tags.forEach((tag) => metadata.append(element('span', '', tag)));
        body.append(metadata);
      }
      body.append(itemLink(item, hosts));
      const related =
        host === coursesPanel ? data.primary?.items.find((candidate) => candidate.url === item.url) : null;
      const description = resourceDescription(item, related);
      if (description) body.append(element('p', 'search-home-resource-description', description));
      const chapters = chaptersFor(item);
      if (chapters.length) {
        const chapterButtons = element('div', 'search-home-video-chapters');
        chapterButtons.append(element('span', 'search-home-video-chapter-label', 'Relevant chapters'));
        chapters.forEach((segment) => {
          const button = element('button', '', chapterLabel(segment));
          button.type = 'button';
          button.setAttribute(
            'aria-label',
            `Play ${item.title || 'video'} from ${formatChapterTime(segment.startSeconds)}`,
          );
          button.addEventListener('click', () => openVideo(item, button, segment));
          chapterButtons.append(button);
        });
        body.append(chapterButtons);
      }
      row.append(body);
      if (host === coursesPanel) renderCourseDetails(body, item);
      host.append(row);
    });
  }

  function renderRelated() {
    const filters = controller?.store.get().filters || {};
    if (data.primary) {
      updateTabCount('search', data.primary.items.filter((item) => matchesFacets(item, filters)).length);
      const videos = data.primary.videos.filter((item) => matchesFacets(item, filters));
      updateTabCount('videos', data.primary.videoStatus === 'degraded' && !videos.length ? null : videos.length);
      const videoKey = JSON.stringify([currentQuery, data.primary.videoStatus, videos]);
      if (videoKey !== renderedVideos) {
        renderedVideos = videoKey;
        displayRows(
          videoPanel,
          'Watch and learn',
          videos,
          ['video.tv.adobe.com'],
          data.primary.videoStatus === 'degraded'
            ? 'Video search is temporarily unavailable.'
            : 'No matching videos in the retrieved results.',
        );
      }
    }
    if (data.courses) {
      displayRows(
        coursesPanel,
        '',
        data.courses,
        ['experienceleague.adobe.com', 'experienceleague-dev.adobe.com'],
        'No matching courses were found.',
      );
    }
  }

  function renderCommunity(message) {
    communityPanel.setAttribute('aria-busy', 'false');
    communityPanel.replaceChildren(
      element('h2', '', 'Learn from the community'),
      element(
        'p',
        'search-home-scope',
        `Community discussions for "${currentQuery}", ranked by Community search. Cortex filters do not apply.`,
      ),
    );
    if (data.community.some((item) => item.solutionStatus === 'unavailable' || item.authorStatus === 'unavailable')) {
      const notice = element('p', 'search-home-scope', 'Some contributor details could not be loaded.');
      notice.setAttribute('role', 'status');
      communityPanel.append(notice);
    }
    if (!data.community.length) {
      communityPanel.append(element('p', 'search-home-empty', message || 'No community discussions were found.'));
    }
    data.community.forEach((item) => {
      const row = element('article', 'search-home-resource search-home-community');
      const metadata = element('div', 'search-home-community-meta');
      const isQuestion = item.contentType === 'question' || (!item.contentType && item.hasAnswer === true);
      const solved = isQuestion && item.hasAnswer === true;
      const kind = isQuestion ? 'Question' : 'Post';
      metadata.append(element('span', solved ? 'search-home-solved' : '', solved ? 'Solved' : kind));
      if (item.category) metadata.append(element('span', '', item.category));
      const date = item.createdAt ? new Date(item.createdAt) : null;
      if (date && Number.isFinite(date.getTime())) {
        const time = element(
          'time',
          '',
          new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date),
        );
        time.dateTime = item.createdAt;
        metadata.append(time);
      }
      row.append(metadata, itemLink(item, ['experienceleaguecommunities.adobe.com']));
      const solution =
        solved && typeof item.solution?.authorName === 'string' && item.solution.authorName.trim()
          ? item.solution
          : null;
      const answerText = solution ? plainText(solution.description) : '';
      const description = answerText || plainText(item.description);
      const cardType = isQuestion ? 'is-question' : 'is-post';
      const excerpt = element('div', `search-home-community-excerpt ${solved ? 'is-solved' : cardType}`);
      if (answerText) {
        excerpt.setAttribute('role', 'group');
        excerpt.setAttribute('aria-label', 'Accepted answer');
      }
      if (description) {
        const copy = element('p');
        highlight(copy, description, entityTerms(item, currentQuery));
        excerpt.append(copy);
      }
      const author = solution
        ? { name: solution.authorName, title: solution.authorTitle, likesReceived: solution.authorLikesReceived }
        : item.author;
      if (typeof author?.name === 'string' && author.name.trim()) {
        const credit = element('div', 'search-home-community-credit');
        const avatar = element('span', 'search-home-community-avatar', author.name.trim().charAt(0).toUpperCase());
        avatar.setAttribute('aria-hidden', 'true');
        const authorLabel = isQuestion ? 'Asked by ' : 'Posted by ';
        credit.append(
          avatar,
          document.createTextNode(solution ? 'Solved by ' : authorLabel),
          element('strong', '', author.name),
        );
        if (typeof author.title === 'string' && author.title.trim()) {
          credit.append(element('span', 'search-home-community-rank', author.title));
        }
        if (Number.isSafeInteger(author.likesReceived) && author.likesReceived >= 0) {
          const stats = element(
            'span',
            'search-home-community-credit-stats',
            `${new Intl.NumberFormat('en').format(author.likesReceived)} likes received`,
          );
          stats.title = 'Total likes received in the community';
          credit.append(stats);
        }
        excerpt.append(credit);
      }
      const actions = element('div', 'search-home-community-actions');
      if (solution && Number.isSafeInteger(solution.likes) && solution.likes >= 0) {
        const likes = element('span', 'search-home-community-likes');
        likes.setAttribute('aria-label', `${solution.likes} solution ${solution.likes === 1 ? 'like' : 'likes'}`);
        const icon = element('img');
        icon.src = '/icons/thumb-up-gray.svg';
        icon.alt = '';
        likes.append(icon, document.createTextNode(String(solution.likes)));
        actions.append(likes);
      }
      const answerUrl = answerText && safeLink(solution?.url, ['experienceleaguecommunities.adobe.com']);
      const url = answerUrl || safeLink(item.url, ['experienceleaguecommunities.adobe.com']);
      if (url) {
        const link = element('a', 'search-home-community-link', answerUrl ? 'Read answer' : 'View discussion');
        link.href = url;
        actions.append(link);
      }
      if (actions.childElementCount) excerpt.append(actions);
      row.append(excerpt);
      communityPanel.append(row);
    });
    updateTabCount('community', data.communityPage ? data.community.length : null, data.mayHaveMore);
    if (data.mayHaveMore) {
      const more = element('button', 'search-home-more', 'Load more');
      more.type = 'button';
      more.disabled = data.communityLoading;
      // eslint-disable-next-line no-use-before-define -- Pagination reuses the loader defined below.
      more.addEventListener('click', () => loadCommunity(data.communityPage + 1, generation));
      communityPanel.append(more);
    }
  }

  function selectTab(key, updateUrl = true) {
    currentTab = key;
    refine.hidden = !['search', 'videos'].includes(key);
    [
      [searchPanel, 'search'],
      [videoPanel, 'videos'],
      [communityPanel, 'community'],
      [knownIssuesPanel, 'known-issues'],
    ].forEach(([panel, name]) => {
      panel.hidden = name !== key;
    });
    tabs.querySelectorAll('button').forEach((tab) => {
      const selected = tab.dataset.tab === key;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    // eslint-disable-next-line no-use-before-define -- Tabs reuse the initialized facet renderer.
    if (controller) renderQuickFilters(controller.store.get());
    if (updateUrl) {
      const url = new URL(window.location.href);
      if (key === 'search') url.searchParams.delete('tab');
      else url.searchParams.set('tab', key);
      if (url.href !== window.location.href) window.history.pushState({}, '', url);
    }
  }
  [
    ['search', 'Search'],
    ['videos', 'Videos'],
    ['community', 'Community'],
    ['known-issues', 'Known issues'],
  ].forEach(([key, label], index, all) => {
    const button = element('button', '', label);
    const panel = {
      search: searchPanel,
      videos: videoPanel,
      community: communityPanel,
      'known-issues': knownIssuesPanel,
    }[key];
    button.type = 'button';
    button.id = `search-home-tab-${key}`;
    button.dataset.tab = key;
    button.replaceChildren(element('span', 'search-home-tab-label', label), element('span', 'search-home-tab-count'));
    button.querySelector('.search-home-tab-count').hidden = true;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', `search-home-panel-${key}`);
    panel.id = `search-home-panel-${key}`;
    panel.setAttribute('aria-label', label);
    button.addEventListener('click', () => selectTab(key));
    button.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const offset = event.key === 'ArrowRight' ? 1 : -1;
      const next = all[(index + offset + all.length) % all.length][0];
      selectTab(next);
      tabs.querySelector(`[data-tab="${next}"]`).focus();
    });
    tabs.append(button);
  });
  selectTab('search', false);

  async function loadCommunity(page, requestGeneration) {
    if (data.communityLoading) return;
    data.communityLoading = true;
    communityPanel.setAttribute('aria-busy', 'true');
    communityPanel.querySelector('.search-home-more')?.setAttribute('disabled', '');
    if (page > 1) communityPanel.append(loadingIndicator('Loading more community discussions...'));
    try {
      const result = await api.community({ query: currentQuery, page, signal: requestController.signal });
      if (requestGeneration !== generation) return;
      const seen = new Set(data.community.map((item) => item.id));
      data.community.push(...result.items.filter((item) => !seen.has(item.id)));
      data.communityPage = page;
      data.mayHaveMore = result.mayHaveMore;
      data.communityLoading = false;
      renderCommunity();
    } catch (error) {
      if (requestGeneration !== generation || error.name === 'AbortError') return;
      data.communityLoading = false;
      renderCommunity('Community discussions are temporarily unavailable.');
      communityPanel.querySelector('.search-home-more')?.remove();
      communityPanel.append(element('p', 'search-home-error', 'Community could not be loaded. Please try again.'));
      const retry = element('button', 'search-home-more', 'Retry community');
      retry.type = 'button';
      retry.addEventListener('click', () => loadCommunity(page, requestGeneration));
      communityPanel.append(retry);
    }
  }

  function renderQuickFilters(state, facets = quickFacets) {
    quickFacets = facets;
    let scopedFacets = facets;
    if (currentTab === 'videos') {
      scopedFacets = Object.fromEntries(
        groups.map(({ id }) => {
          const counts = new Map();
          (data.primary?.videos || [])
            .filter((item) => matchesFacets(item, { ...state.filters, [id]: [] }))
            .forEach((item) => {
              new Set(item.facets?.[id] || []).forEach((value) => counts.set(value, (counts.get(value) || 0) + 1));
            });
          return [id, [...counts].map(([value, count]) => ({ value, title: value, count }))];
        }),
      );
    }
    const focusedKey = quickFilters.querySelector('button:focus')?.dataset.key;
    if (!data.primary || quickFacetQuery !== currentQuery) {
      quickChoicesByTab.clear();
      quickFacetQuery = currentQuery;
    }
    if (data.primary && !quickChoicesByTab.get(currentTab)?.length) {
      const availableChoices = groups
        .filter(({ id }) => id !== 'subfeature')
        .flatMap((group) =>
          (scopedFacets[group.id] || []).filter(({ count }) => count > 0).map((choice) => ({ ...choice, group })),
        )
        .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value))
        .filter(
          (choice, index, choices) =>
            choices.findIndex((other) => other.title.trim().toLowerCase() === choice.title.trim().toLowerCase()) ===
            index,
        )
        .slice(0, 4);
      quickChoicesByTab.set(currentTab, availableChoices);
    }
    const keys = new Set();
    const quickChoices = quickChoicesByTab.get(currentTab) || [];
    const buttons = quickChoices.map(({ group, value, title }) => {
      const key = `${group.id}:${value}`;
      keys.add(key);
      const selected = state.filters[group.id]?.includes(value);
      const count = scopedFacets[group.id]?.find((choice) => choice.value === value)?.count || 0;
      const button = element('button', '', title);
      button.type = 'button';
      button.title = group.name;
      button.dataset.key = key;
      button.setAttribute('aria-label', `${group.name}: ${title} (${count})`);
      button.setAttribute('aria-pressed', String(Boolean(selected)));
      button.disabled = !selected && !count;
      button.append(element('span', 'search-home-quick-count', String(count)));
      button.addEventListener('click', () => {
        const active = controller.store.get().filters[group.id].includes(value);
        controller.store.toggle(group.id, value, !active);
      });
      return button;
    });
    quickFilters.replaceChildren(...buttons);
    quickFilters.hidden = !buttons.length;
    const activeTags = [...filterChips.querySelectorAll('.fs-active-filter-tag')];
    activeTags.forEach((tag) => {
      tag.hidden = keys.has(tag.dataset.key);
    });
    filterChips.classList.toggle(
      'has-extra-filters',
      activeTags.some((tag) => !tag.hidden),
    );
    if (focusedKey) {
      const target = buttons.find((button) => button.dataset.key === focusedKey && !button.disabled) || refineToggle;
      target.focus({ preventScroll: true });
    }
  }

  controller = await createFacetedSearch(block.querySelector('.search-home-results'), {
    groups,
    search: false,
    deferSourceInitialization: true,
    clearKeywordOnClear: false,
    cardColumns: false,
    pagination: { pageSize: 5 },
    afterRender: ({ state, snapshot }) => renderQuickFilters(state, snapshot.facets),
    createLoading: () => {
      const loading = loadingIndicator('Loading search results...');
      return {
        addShimmer: (host) => {
          host.prepend(loading);
          form.setAttribute('aria-busy', 'true');
        },
        removeShimmer: () => {
          loading.remove();
          form.setAttribute('aria-busy', 'false');
        },
      };
    },
    beforeApply: ({ store, state, action }) => {
      const nextFeatureKey = featureKey(state.filters.feature);
      if (action === 'filter' && nextFeatureKey !== lastFeatureKey) {
        store.setGroup('subfeature', [], { silent: true });
      }
      lastFeatureKey = nextFeatureKey;
    },
    getFacetItems: (group, values, state) => {
      if (group.id === 'feature') {
        lastFeatureKey = featureKey(state.filters.feature);
        filterHint.hidden = state.filters.feature.length === 1;
      }
      return group.id === 'subfeature' && state.filters.feature.length !== 1 ? [] : values;
    },
    createSource: () =>
      createSearchHomeSource({
        groups,
        api: {
          ...api,
          search: async (params) => {
            try {
              return await api.search(params);
            } catch (error) {
              if (!params.signal.aborted && params.query === currentQuery) {
                videoPanel.setAttribute('aria-busy', 'false');
                videoPanel.replaceChildren(
                  element('p', 'search-home-error', 'Video search is temporarily unavailable.'),
                );
              }
              throw error;
            }
          },
        },
        locale: 'en',
        url: { keywordParam: 'q', pageParam: 'page' },
        onPrimaryResponse: (response) => {
          cachedPrimary = response;
          data.primary = response;
          renderRelated();
        },
      }),
    renderItem: (wrapper, item) => {
      const row = element('article', 'search-home-result');
      const terms = entityTerms(item, currentQuery);
      const used = new Set();
      const title = itemLink(item, ['experienceleague.adobe.com', 'experienceleague-dev.adobe.com']);
      const description = element('p');
      highlight(description, plainText(item.description), terms, used);
      if (item.title) {
        title.replaceChildren();
        highlight(title, plainText(item.title), terms, used);
      }
      const metadata = element('div', 'search-home-result-meta');
      if (item.contentType) metadata.append(element('span', 'search-home-content-badge', item.contentType));
      if (item.products?.length) metadata.append(element('span', '', item.products.join(', ')));
      if (item.facets?.level?.length) metadata.append(element('span', '', item.facets.level.join(', ')));
      if (metadata.childElementCount) row.append(metadata);
      row.append(title, description);
      wrapper.append(row);
    },
  });
  controller.ready.catch(() => {
    aiStatus.textContent = 'Search could not be initialized. Please reload the page.';
  });
  const resultsHost = block.querySelector('.search-home-results');
  const filterLayout = resultsHost.querySelector('.fs-layout');
  const resultsColumn = filterLayout.querySelector('.fs-results-column');
  const resultsLayout = element('div', 'fs-layout fs-layout-no-filters');
  resultsLayout.append(resultsColumn);
  resultsHost.append(resultsLayout);
  filterLayout.querySelector('.fs-mobile-filter-toggle')?.remove();
  filterChips.append(resultsColumn.querySelector('.fs-active-filters'));
  resultsColumn.querySelector('.fs-toolbar').hidden = true;
  filterSheet
    .querySelector('.search-home-filter-sheet-actions')
    .prepend(filterLayout.querySelector('.fs-clear-filters'));
  filterLayout.querySelector('.fs-filters-header').remove();
  function closeFilterGroups(except) {
    filterLayout.querySelectorAll('.fs-filter-group.is-expanded').forEach((group) => {
      if (group === except) return;
      group.classList.remove('is-expanded');
      group.querySelector('.fs-filter-group-header').setAttribute('aria-expanded', 'false');
    });
  }
  function closeFilters() {
    closeFilterGroups();
    if (filterSheet.open) filterSheet.close();
    refineToggle.setAttribute('aria-expanded', 'false');
  }
  function placeFilters() {
    closeFilters();
    filterSheet.querySelector('.search-home-filter-sheet-body').append(filterLayout);
  }
  placeFilters();
  mobileFilters.addEventListener('change', placeFilters);
  refineToggle.addEventListener('click', () => {
    closeFilterGroups();
    filterSheet.showModal();
    refineToggle.setAttribute('aria-expanded', 'true');
  });
  filterSheet
    .querySelectorAll('header button, .search-home-filter-sheet-actions button')
    .forEach((button) => button.addEventListener('click', closeFilters));
  filterSheet.addEventListener('close', () => {
    closeFilterGroups();
    refineToggle.setAttribute('aria-expanded', 'false');
  });
  filterSheet.addEventListener('click', (event) => {
    if (event.target !== filterSheet) return;
    const rect = filterSheet.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      closeFilters();
  });
  filterLayout.addEventListener('click', (event) => {
    const header = event.target.closest('.fs-filter-group-header');
    if (!header || mobileFilters.matches) return;
    closeFilterGroups(header.closest('.fs-filter-group'));
  });
  refine.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || filterSheet.open) return;
    const header = event.target.closest('.fs-filter-group')?.querySelector('.fs-filter-group-header');
    closeFilters();
    header?.focus();
  });
  block.addEventListener('click', (event) => {
    if (!refine.contains(event.target)) closeFilters();
  });
  tabs.addEventListener('click', closeFilters);
  controller.store.subscribe((state) => {
    renderRelated();
    renderQuickFilters(state);
    const count = Object.values(controller.store.get().filters).reduce((total, values) => total + values.length, 0);
    const badge = refineToggle.querySelector('.search-home-filter-count');
    badge.textContent = String(count);
    badge.hidden = !count;
    refineToggle.setAttribute('aria-label', count ? `All filters (${count})` : 'All filters');
  });

  function runAi(query, requestGeneration) {
    if (new URLSearchParams(window.location.search).get('martech') === 'off') {
      aiPreparing = false;
      aiStatus.textContent = 'AI overview is disabled while martech=off is set.';
      aiStatus.classList.remove('is-loading');
      return;
    }
    aiQueue = aiQueue
      .catch(() => {})
      .then(async () => {
        if (requestGeneration !== generation) return;
        aiStatus.textContent = 'Preparing your AI overview...';
        aiStatus.classList.add('is-loading');
        try {
          await mountBrandConciergeInline(aiHost);
          await resetBrandConciergeSearchConversation();
          if (requestGeneration !== generation) return;
          initialSubmission = true;
          await submitBrandConciergeQuery(query);
          initialSubmission = false;
          if (requestGeneration === generation) {
            aiPreparing = false;
            aiStatus.textContent = '';
            aiStatus.classList.remove('is-loading');
          }
        } catch {
          initialSubmission = false;
          if (requestGeneration === generation) {
            aiPreparing = false;
            aiStatus.textContent =
              'The AI overview is unavailable. Search results are still available. Reload the page to retry.';
            aiStatus.classList.remove('is-loading');
          }
        }
      });
  }
  subscribeBrandConciergeEvents((event) => {
    if (event.eventType !== 'query:submitted' || initialSubmission || aiPreparing || !currentQuery) return;
    collapsed.hidden = false;
    collapsed.querySelector('p').textContent = `Conversation about “${currentQuery}”`;
    openBrandConcierge({ returnFocusTo: collapsed.querySelector('button') }).catch(() => {
      aiStatus.textContent = 'The conversation could not be opened. Please try again.';
    });
  });
  collapsed.querySelector('button').addEventListener('click', () => {
    openBrandConcierge({ returnFocusTo: collapsed.querySelector('button') }).catch(() => {
      aiStatus.textContent = 'The conversation could not be opened. Please try again.';
    });
  });

  async function loadCourseDetails(item, requestGeneration, signal) {
    const urls = [...new Set([item.url, ...(item.alternateUrls || [])])]
      .map((url) => safeLink(url, ['experienceleague.adobe.com', 'experienceleague-dev.adobe.com']))
      .filter(Boolean);
    if (!urls.length) return;
    const lookupSignal = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
    async function readDetails(index) {
      try {
        const response = await fetch(new URL(urls[index]).pathname, { signal: lookupSignal });
        if (!response.ok) throw new Error('Course metadata request failed.');
        const html = await response.text();
        const fragment = new DOMParser().parseFromString(html, 'text/html');
        const { extractCourseMeta } = await import('../../scripts/courses/course-utils.js');
        return { metadata: await extractCourseMeta(fragment), url: urls[index] };
      } catch (error) {
        if (index === urls.length - 1 || lookupSignal.aborted) throw error;
        return readDetails(index + 1);
      }
    }
    try {
      const { metadata, url } = await readDetails(0);
      if (requestGeneration !== generation || signal.aborted) return;
      courseDetails.set(item.url, {
        url,
        duration: metadata.totalTime,
        moduleCount: new Set(metadata.modules.filter(Boolean)).size,
        level: metadata.level,
      });
    } catch (error) {
      if (requestGeneration !== generation || signal.aborted) return;
      courseDetails.set(item.url, { unavailable: true });
    }
    const row = [...coursesPanel.children].find((candidate) => candidate.dataset.courseUrl === item.url);
    if (row) renderCourseDetails(row.querySelector('.search-home-resource-body'), item);
  }

  function startSearch(query, { updateStore = true, preservePrimary = false } = {}) {
    closeFilters();
    if (videoModal.open) closeVideo();
    const nextQuery = query.trim();
    const primary = data.primary || cachedPrimary;
    const reusePrimary = Boolean(primary && (preservePrimary || primary.query === nextQuery));
    currentQuery = nextQuery;
    if (!currentQuery) return;
    extras.onSearch(currentQuery);
    generation += 1;
    aiPreparing = true;
    const requestGeneration = generation;
    requestController?.abort();
    requestController = new AbortController();
    input.value = currentQuery;
    block.classList.add('has-results');
    content.hidden = false;
    collapsed.hidden = true;
    if (reusePrimary) data.primary = primary;
    else {
      data.primary = null;
      renderedVideos = null;
    }
    data.courses = null;
    courseDetails.clear();
    data.community = [];
    data.communityPage = 0;
    data.communityLoading = false;
    data.mayHaveMore = false;
    closeFilters();
    ['search', 'videos', 'community'].forEach((key) => updateTabCount(key, null));
    if (reusePrimary) renderRelated();
    else showLoading(videoPanel, 'Loading videos...');
    showLoading(coursesPanel, 'Loading courses...');
    showLoading(communityPanel, 'Loading community discussions...');
    if (updateStore) {
      groups.forEach(({ id }) => controller.store.setGroup(id, [], { silent: true }));
      controller.store.setPage(1, { silent: true });
      const url = new URL(window.location.href);
      groups.forEach(({ id }) => url.searchParams.delete(id));
      url.searchParams.delete('page');
      url.searchParams.delete('tab');
      url.searchParams.set('q', currentQuery);
      if (url.href !== window.location.href) window.history.pushState({}, '', url);
      if (controller.store.get().keyword === currentQuery) controller.store.setKeyword('', { silent: true });
      controller.store.setKeyword(currentQuery);
      selectTab('search', false);
    }
    api
      .courses({ query: currentQuery, locale: 'en', signal: requestController.signal })
      .then((response) => {
        if (requestGeneration !== generation) return;
        data.courses = response.items;
        renderRelated();
        data.courses.forEach((item) => loadCourseDetails(item, requestGeneration, requestController.signal));
      })
      .catch((error) => {
        if (requestGeneration === generation && error.name !== 'AbortError') {
          coursesPanel.setAttribute('aria-busy', 'false');
          coursesPanel.replaceChildren(element('p', 'search-home-error', 'Courses are temporarily unavailable.'));
        }
      });
    loadCommunity(1, requestGeneration);
    runAi(currentQuery, requestGeneration);
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    startSearch(input.value);
  });
  block.querySelectorAll('.search-home-examples button').forEach((button) => {
    button.addEventListener('click', () => {
      startSearch(button.textContent);
      input.focus({ preventScroll: true });
    });
  });
  window.addEventListener('popstate', () => {
    closeFilters();
    if (videoModal.open) closeVideo();
    const params = new URL(window.location.href).searchParams;
    const query = params.get('q') || '';
    const tab = params.get('tab') || 'search';
    selectTab(['search', 'videos', 'community', 'known-issues'].includes(tab) ? tab : 'search', false);
    if (!query) {
      generation += 1;
      aiPreparing = false;
      requestController?.abort();
      currentQuery = '';
      input.value = '';
      block.classList.remove('has-results');
      content.hidden = true;
      data.primary = null;
      aiStatus.textContent = '';
      aiStatus.classList.remove('is-loading');
    } else if (query !== currentQuery) startSearch(query, { updateStore: false });
  });
  const initialParams = new URL(window.location.href).searchParams;
  const initialQuery = initialParams.get('q');
  if (initialQuery) {
    startSearch(initialQuery, { updateStore: false, preservePrimary: true });
    const tab = initialParams.get('tab');
    if (['videos', 'community', 'known-issues'].includes(tab)) selectTab(tab, false);
  }
  if (currentTab === 'search') selectTab('search', false);
  const focusInput = () => {
    if (document.activeElement === document.body || document.activeElement === document.documentElement)
      input.focus({ preventScroll: true });
  };
  const section = block.closest('.section');
  if (section?.dataset.sectionStatus && section.dataset.sectionStatus !== 'loaded') {
    // EDS reveals the section only after block decoration returns.
    const observer = new MutationObserver(() => {
      if (section.dataset.sectionStatus !== 'loaded') return;
      observer.disconnect();
      focusInput();
    });
    observer.observe(section, { attributes: true, attributeFilter: ['data-section-status'] });
  } else focusInput();
  // Local-preview voice mode; absent unless the gateway's voice service is running.
  import('./voice/voice-mount.js')
    .then((voice) => voice.default(block))
    .catch(() => {});
}
