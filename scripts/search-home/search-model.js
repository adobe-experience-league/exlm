/**
 * @typedef {{feature: string[], subfeature: string[], level: string[], topic: string[]}} SearchFacets
 * @typedef {{
 *   id: string, url: string, title: string, description: string,
 *   kind: 'document'|'course', facets: SearchFacets, products: string[], contentType: string|null,
 *   alternateUrls?: string[]
 * }} ContentItem
 * @typedef {{
 *   id: string, title: string, description: string, products: string[],
 *   sourceUrl: string, videoUrl: string, facets: SearchFacets,
 *   segments: {startSeconds: number, endSeconds: number|null}[], durationSeconds: number|null
 * }} VideoItem
 * @typedef {{
 *   id: string, url: string, title: string, description: string, category: string|null,
 *   createdAt: string|null, hasAnswer: boolean|null, contentType: string|null, tags: string[],
 *   author?: {name: string, title: string|null, likesReceived: number|null},
 *   solution?: {authorName: string, authorTitle: string|null, authorLikesReceived: number|null,
 *     likes: number|null, description: string, url: string|null}
 * }} CommunityItem
 * @typedef {{
 *   requestId: string, query: string, locale: string, retrievedChunkCount: number,
 *   items: ContentItem[], videos: VideoItem[], videoStatus: 'available'|'disabled'|'degraded'|'unknown'
 * }} PrimaryResponse
 * @typedef {{requestId: string, items: ContentItem[], retrievedChunkCount: number}} CoursesResponse
 * @typedef {{requestId: string, items: CommunityItem[], page: number, mayHaveMore: boolean}} CommunityResponse
 */

const FACET_FIELDS = {
  feature: 'feature_labels',
  subfeature: 'subfeature_labels',
  level: 'level_labels',
  topic: 'topic_labels',
};

function safeUrl(value, allowedHosts) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || !allowedHosts.includes(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

function canonicalPage(url) {
  const canonical = new URL(url.href);
  canonical.hash = '';
  [...canonical.searchParams.keys()].forEach((key) => {
    if (/^(utm_.+|mcid|cid)$/i.test(key)) canonical.searchParams.delete(key);
  });
  return canonical.href;
}

function facetsFor(chunk) {
  return Object.fromEntries(
    Object.entries(FACET_FIELDS).map(([key, field]) => [
      key,
      Array.isArray(chunk[field]) ? chunk[field].filter((value) => typeof value === 'string' && value.trim()) : [],
    ]),
  );
}

function mergeFacets(target, source) {
  Object.keys(FACET_FIELDS).forEach((key) => {
    target[key] = [...new Set([...target[key], ...source[key]])];
  });
}

function productsFor(chunk) {
  return Array.isArray(chunk.product_labels)
    ? chunk.product_labels.filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim())
    : [];
}

function addContent(items, chunk, url, kind) {
  const id = canonicalPage(url);
  const facets = facetsFor(chunk);
  const products = productsFor(chunk);
  if (items.has(id)) {
    mergeFacets(items.get(id).facets, facets);
    items.get(id).products = [...new Set([...items.get(id).products, ...products])];
    return;
  }
  let contentType = null;
  if (kind === 'course') contentType = 'Course';
  else if (/\/tutorials(?:\/|$)|\/docs\/[^/]+-learn(?:\/|$)/.test(url.pathname)) contentType = 'Tutorial';
  else if (/\/docs(?:\/|$)/.test(url.pathname)) contentType = 'Documentation';
  items.set(id, {
    id,
    url: id,
    title: typeof chunk.title_text === 'string' ? chunk.title_text : '',
    description: typeof chunk.text === 'string' ? chunk.text : '',
    kind,
    facets,
    products: [...new Set(products)],
    contentType,
  });
}

function normalizePrimary(chunks, { allowedContentHosts, allowedMediaHosts }) {
  if (!Array.isArray(chunks)) throw new TypeError('Cortex results must be an array.');
  const items = new Map();
  const videos = new Map();
  let warnings = 0;
  chunks.forEach((chunk) => {
    if (!chunk || typeof chunk !== 'object') {
      warnings += 1;
      return;
    }
    const source = safeUrl(chunk.source_url, allowedContentHosts);
    const media = safeUrl(chunk.media_url, allowedMediaHosts);
    let rejected = false;
    if (source && chunk.layout_type !== 'video_chapter') addContent(items, chunk, source, 'document');
    else if (!source && !media) rejected = true;

    const mediaCandidates = [chunk.media_url, ...(Array.isArray(chunk.video_urls) ? chunk.video_urls : [])];
    mediaCandidates.forEach((candidate) => {
      const videoUrl = safeUrl(candidate, allowedMediaHosts);
      if (!videoUrl) {
        if (candidate) rejected = true;
        return;
      }
      const identity = new URL(videoUrl.href);
      identity.hash = '';
      ['t', 'start', 'end'].forEach((key) => identity.searchParams.delete(key));
      const videoId = videoUrl.hostname === 'video.tv.adobe.com' && videoUrl.pathname.match(/^\/v\/(\d+)(?:\/|$)/)?.[1];
      const id = videoId ? `${videoUrl.origin}/v/${videoId}` : identity.href;
      if (!videos.has(id)) {
        videos.set(id, {
          id,
          title: typeof chunk.title_text === 'string' ? chunk.title_text : '',
          description: typeof chunk.text === 'string' ? chunk.text : '',
          products: [...new Set(productsFor(chunk))],
          sourceUrl: source ? canonicalPage(source) : '',
          videoUrl: videoUrl.href,
          facets: facetsFor(chunk),
          segments: [],
          durationSeconds: Number.isFinite(chunk.duration_seconds) ? chunk.duration_seconds : null,
        });
      } else {
        const video = videos.get(id);
        mergeFacets(video.facets, facetsFor(chunk));
        video.products = [...new Set([...video.products, ...productsFor(chunk)])];
        if (!video.description.trim() && typeof chunk.text === 'string') video.description = chunk.text;
        if (video.durationSeconds === null && Number.isFinite(chunk.duration_seconds)) {
          video.durationSeconds = chunk.duration_seconds;
        }
      }
      const ranges = [
        { start_seconds: chunk.media_start_seconds, end_seconds: chunk.media_end_seconds },
        ...(Array.isArray(chunk.media_segments) ? chunk.media_segments : []),
      ];
      ranges.forEach((range) => {
        if (!range || !Number.isFinite(range.start_seconds) || range.start_seconds < 0) return;
        const segment = {
          startSeconds: range.start_seconds,
          endSeconds: Number.isFinite(range.end_seconds) ? range.end_seconds : null,
        };
        const { segments } = videos.get(id);
        const existing = segments.find((entry) => entry.startSeconds === segment.startSeconds);
        if (!existing) segments.push(segment);
        else if (existing.endSeconds === null && segment.endSeconds !== null) existing.endSeconds = segment.endSeconds;
      });
    });
    if (rejected) warnings += 1;
  });
  return { items: [...items.values()], videos: [...videos.values()], warnings };
}

function normalizeCourses(chunks, { allowedContentHosts }) {
  if (!Array.isArray(chunks)) throw new TypeError('Cortex course results must be an array.');
  const items = new Map();
  let warnings = 0;
  chunks.forEach((chunk) => {
    const url = safeUrl(chunk?.source_url, allowedContentHosts);
    if (!url) {
      warnings += 1;
      return;
    }
    if (!/^\/[^/]+\/courses\/[^/]+(?:\/|$)/.test(url.pathname)) return;
    url.pathname = url.pathname.replace(/\/+$/, '');
    addContent(items, chunk, url, 'course');
  });
  const courses = new Map();
  const normalizedLabels = (values) =>
    [...new Set(values.map((value) => value.trim().replace(/\s+/g, ' ').toLowerCase()))].sort();
  items.forEach((item) => {
    const title = item.title.trim().replace(/\s+/g, ' ').toLowerCase();
    const products = normalizedLabels(item.products);
    const locale = new URL(item.url).pathname.split('/')[1];
    const key =
      title && products.length
        ? JSON.stringify([locale, title, products, normalizedLabels(item.facets.level)])
        : item.id;
    const existing = courses.get(key);
    if (existing) {
      mergeFacets(existing.facets, item.facets);
      existing.products = [...new Set([...existing.products, ...item.products])];
      existing.alternateUrls = [...new Set([...(existing.alternateUrls || []), item.url])];
    } else courses.set(key, item);
  });
  return { items: [...courses.values()], warnings };
}

export { normalizePrimary, normalizeCourses };
