import express from 'express';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { createTokenService } from './token-service.js';
import { createCortexClient, createCortexTokenMint } from './cortex-client.js';
import { createCommunityClient, createCommunityTokenMint } from './community-client.js';

function localOrigin(value) {
  const url = new URL(value);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw new Error('AEM must use a loopback origin.');
  return url.origin;
}

function safePath(value) {
  let path = value.split('?')[0];
  try {
    for (let i = 0; i < 3; i += 1) {
      const decoded = decodeURIComponent(path);
      if (decoded === path) break;
      path = decoded;
    }
  } catch {
    return false;
  }
  return (
    !path.includes('\\') &&
    !path.includes('%') &&
    !path.split('/').some((part) => part.startsWith('.')) &&
    !/^\/(?:api(?:\/|$)|tools\/search-home(?:\/|$))/i.test(path)
  );
}

function addPreviewFlag(html) {
  const pattern = /<meta\b[^>]*(?:name|property)\s*=\s*["']feature-flags["'][^>]*>/i;
  const tag = html.match(pattern)?.[0];
  if (tag) {
    const updated = tag.replace(/(\bcontent\s*=\s*)(["'])(.*?)\2/i, (match, prefix, quote, content) => {
      const flags = content
        .split(',')
        .map((flag) => flag.trim())
        .filter(Boolean);
      if (!flags.some((flag) => flag.toLowerCase() === 'search-home')) flags.push('search-home');
      return `${prefix}${quote}${flags.join(', ')}${quote}`;
    });
    if (updated === tag && !/\bcontent\s*=/i.test(tag)) throw new Error('Invalid feature flag metadata.');
    return html.replace(tag, updated);
  }
  if (!/<\/head\s*>/i.test(html)) throw new Error('Homepage HTML has no head element.');
  return html.replace(/<\/head\s*>/i, '<meta name="feature-flags" content="search-home"></head>');
}

function validInput(body, type) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const allowed = type === 'community' ? ['query', 'page'] : ['query', 'locale'];
  if (Object.keys(body).some((key) => !allowed.includes(key))) return false;
  if (typeof body.query !== 'string' || !body.query.trim() || body.query.length > 512) return false;
  if (type === 'community') return Number.isInteger(body.page) && body.page >= 1 && body.page <= 1000;
  return typeof body.locale === 'string' && /^[a-z]{2}(?:-[A-Z]{2})?$/.test(body.locale);
}

function failure(res, code, requestId) {
  const statuses = {
    INVALID_INPUT: 400,
    UPSTREAM_RATE_LIMITED: 429,
    UPSTREAM_TIMEOUT: 504,
    UPSTREAM_INVALID_RESPONSE: 502,
    UPSTREAM_UNAVAILABLE: 503,
  };
  const status = statuses[code] || 503;
  if (status === 429) res.set('Retry-After', '30');
  res.status(status).json({
    error: {
      code: statuses[code] ? code : 'UPSTREAM_UNAVAILABLE',
      message: 'Search service unavailable.',
      requestId,
    },
  });
}

function pick(value, keys) {
  return Object.fromEntries(keys.filter((key) => Object.hasOwn(value, key)).map((key) => [key, value[key]]));
}

function publicResponse(type, result) {
  if (!result || !Array.isArray(result.items)) {
    throw Object.assign(new Error('Invalid provider response.'), { code: 'UPSTREAM_INVALID_RESPONSE' });
  }
  const publicResult = pick(result, [
    'requestId',
    'query',
    'locale',
    'retrievedChunkCount',
    'videoStatus',
    'page',
    'mayHaveMore',
  ]);
  const facetFields = ['feature', 'subfeature', 'level', 'topic'];
  const itemFields =
    type === 'community'
      ? ['id', 'url', 'title', 'description', 'category', 'createdAt', 'hasAnswer', 'contentType', 'tags']
      : ['id', 'url', 'title', 'description', 'kind', 'products', 'contentType'];
  if (type === 'courses') itemFields.push('alternateUrls');
  const withFacets = (item, fields) => {
    const output = pick(item, fields);
    if (item.facets && typeof item.facets === 'object') output.facets = pick(item.facets, facetFields);
    return output;
  };
  publicResult.items = result.items.map((item) => withFacets(item, itemFields));
  if (type === 'community') {
    publicResult.items.forEach((item, index) => {
      const source = result.items[index];
      if (['available', 'unavailable'].includes(source.solutionStatus)) item.solutionStatus = source.solutionStatus;
      if (source.authorStatus === 'unavailable') item.authorStatus = source.authorStatus;
      if (source.author && typeof source.author === 'object') {
        item.author = pick(source.author, ['name', 'title', 'likesReceived']);
      }
      if (source.solution && typeof source.solution === 'object') {
        item.solution = pick(source.solution, [
          'authorName',
          'authorTitle',
          'authorLikesReceived',
          'likes',
          'description',
          'url',
        ]);
      }
    });
  }
  if (type === 'results' && Array.isArray(result.videos)) {
    publicResult.videos = result.videos.map((video) => {
      const output = withFacets(video, [
        'id',
        'title',
        'description',
        'products',
        'sourceUrl',
        'videoUrl',
        'durationSeconds',
      ]);
      if (Array.isArray(video.segments))
        output.segments = video.segments.map((range) => pick(range, ['startSeconds', 'endSeconds']));
      return output;
    });
  }
  return publicResult;
}

// eslint-disable-next-line import/prefer-default-export -- Gateway is consumed by tests and the local entry point.
export function createGateway({ config, cortex, community, fetchImpl = fetch }) {
  const app = express();
  const aemOrigin = localOrigin(config.aemOrigin);
  const hosts = new Set([`localhost:${config.port}`, `127.0.0.1:${config.port}`, `[::1]:${config.port}`]);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const host = req.get('host')?.toLowerCase();
    const origin = req.get('origin');
    if (!hosts.has(host) || (origin && origin !== `http://${host}`)) {
      res.sendStatus(403);
      return;
    }
    next();
  });
  app.use(express.json({ limit: '2kb', strict: true }));
  const routes = {
    results: (params) => cortex.search(params),
    courses: (params) => cortex.courses(params),
    community: (params) => community.search(params),
  };
  app.post('/api/search/:type', async (req, res) => {
    const requestId = randomUUID();
    const { type } = req.params;
    if (!Object.hasOwn(routes, type)) {
      res.sendStatus(404);
      return;
    }
    if (!validInput(req.body, type)) {
      failure(res, 'INVALID_INPUT', requestId);
      return;
    }
    const controller = new AbortController();
    let timer;
    try {
      const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(Object.assign(new Error('Timed out'), { code: 'UPSTREAM_TIMEOUT' }));
        }, config.timeoutMs);
      });
      const result = await Promise.race([
        routes[type]({ ...req.body, query: req.body.query.trim(), signal: controller.signal }),
        timeout,
      ]);
      res.json(publicResponse(type, result));
    } catch (error) {
      failure(res, controller.signal.aborted ? 'UPSTREAM_TIMEOUT' : error.code, requestId);
    } finally {
      clearTimeout(timer);
    }
  });
  // Local-preview voice: forward call starts to the loopback voice service. The room token is returned
  // as-is and never logged; the service, not the browser, decides who the caller is.
  if (config.voiceOrigin) {
    const voiceOrigin = localOrigin(config.voiceOrigin);
    app.post('/api/voice/session', async (req, res) => {
      const requestId = randomUUID();
      try {
        const upstream = await fetchImpl(`${voiceOrigin}/api/voice/session`, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(config.timeoutMs),
        });
        if (!upstream.ok) {
          failure(res, 'UPSTREAM_UNAVAILABLE', requestId);
          return;
        }
        res.set('Cache-Control', 'no-store').json(await upstream.json());
      } catch {
        failure(res, 'UPSTREAM_UNAVAILABLE', requestId);
      }
    });
    // The page hands the Brand Concierge's summary to the voice session that is waiting for it.
    app.post('/api/voice/answer', async (req, res) => {
      const requestId = randomUUID();
      try {
        const upstream = await fetchImpl(`${voiceOrigin}/api/voice/answer`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ context_id: req.body?.context_id, text: req.body?.text }),
          redirect: 'error',
          signal: AbortSignal.timeout(config.timeoutMs),
        });
        if (upstream.status === 400) {
          failure(res, 'INVALID_INPUT', requestId);
          return;
        }
        if (!upstream.ok) {
          failure(res, 'UPSTREAM_UNAVAILABLE', requestId);
          return;
        }
        res.sendStatus(204);
      } catch {
        failure(res, 'UPSTREAM_UNAVAILABLE', requestId);
      }
    });
  }
  app.use(async (req, res) => {
    if (!['GET', 'HEAD'].includes(req.method) || !safePath(req.originalUrl)) {
      res.sendStatus(404);
      return;
    }
    try {
      const target = new URL(req.originalUrl, aemOrigin);
      if (target.origin !== aemOrigin) {
        res.sendStatus(404);
        return;
      }
      const upstream = await fetchImpl(target.href, {
        method: req.method,
        headers: { accept: req.get('accept') || '*/*' },
        redirect: 'error',
        signal: AbortSignal.timeout(config.timeoutMs),
      });
      const contentType = upstream.headers.get('content-type');
      if (contentType) res.set('content-type', contentType);
      res.status(upstream.status);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      if (
        config.preview &&
        upstream.ok &&
        ['/', '/en/', '/en', '/es/', '/es'].includes(target.pathname) &&
        contentType?.includes('text/html')
      ) {
        res.send(addPreviewFlag(await upstream.text()));
      } else {
        res.send(Buffer.from(await upstream.arrayBuffer()));
      }
    } catch {
      failure(res, 'UPSTREAM_UNAVAILABLE', randomUUID());
    }
  });
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    failure(res, 'INVALID_INPUT', randomUUID());
    return undefined;
  });
  return app;
}

function start() {
  const parsed = dotenv.config({ path: join(homedir(), '.config/exlm-search/.env'), quiet: true });
  if (parsed.error) throw new Error('Unable to load the external search configuration.');
  const env = parsed.parsed;
  const required = [
    'CORTEX_BASE_URL',
    'IMS_BASE_URL',
    'CORTEX_CLIENT_ID',
    'CORTEX_CLIENT_SECRET',
    'CORTEX_SERVICE_CODE',
    'COMMUNITY_API_BASE_URL',
    'COMMUNITY_CLIENT_ID',
    'COMMUNITY_CLIENT_SECRET',
  ];
  const missing = required.filter((key) => !env[key]);
  if (missing.length) throw new Error(`Missing search configuration: ${missing.join(', ')}`);
  const cortexToken = createTokenService({
    mint: createCortexTokenMint({
      imsBaseUrl: env.IMS_BASE_URL,
      clientId: env.CORTEX_CLIENT_ID,
      clientSecret: env.CORTEX_CLIENT_SECRET,
      serviceCode: env.CORTEX_SERVICE_CODE,
    }),
    safetyMarginMs: 60_000,
  });
  const communityToken = createTokenService({
    mint: createCommunityTokenMint({
      baseUrl: env.COMMUNITY_API_BASE_URL,
      clientId: env.COMMUNITY_CLIENT_ID,
      clientSecret: env.COMMUNITY_CLIENT_SECRET,
    }),
    safetyMarginMs: 60_000,
  });
  const cortex = createCortexClient({
    baseUrl: env.CORTEX_BASE_URL,
    tokenService: cortexToken,
    urlPolicy: {
      allowedContentHosts: ['experienceleague.adobe.com', 'experienceleague-dev.adobe.com'],
      allowedMediaHosts: ['video.tv.adobe.com'],
    },
  });
  const community = createCommunityClient({
    baseUrl: env.COMMUNITY_API_BASE_URL,
    communityHost: 'experienceleaguecommunities.adobe.com',
    tokenService: communityToken,
  });
  const port = 3418;
  const app = createGateway({
    config: {
      port,
      aemOrigin: 'http://127.0.0.1:3001',
      voiceOrigin: process.env.VOICE_SERVICE_ORIGIN,
      preview: true,
      timeoutMs: 60_000,
    },
    cortex,
    community,
  });
  app.listen(port, '127.0.0.1', () => {
    // eslint-disable-next-line no-console -- Local preview readiness, without provider data.
    console.log(`Search preview gateway listening on http://127.0.0.1:${port}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
