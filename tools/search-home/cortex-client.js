import { randomUUID } from 'node:crypto';
import { normalizePrimary, normalizeCourses } from '../../scripts/search-home/search-model.js';

function providerError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function parseEnvelope(text, contentType) {
  try {
    if (contentType.includes('text/event-stream')) {
      const event = text.split(/\r?\n\r?\n/).find((part) => /^data:/m.test(part));
      if (!event) throw new Error('Missing SSE data');
      return JSON.parse(
        event
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n'),
      );
    }
    return JSON.parse(text);
  } catch {
    throw providerError('UPSTREAM_INVALID_RESPONSE', 'Cortex returned malformed data.');
  }
}

export function createCortexTokenMint({
  imsBaseUrl,
  clientId,
  clientSecret,
  serviceCode,
  fetchImpl = fetch,
  now = Date.now,
}) {
  const endpoint = new URL('/ims/token/v3', imsBaseUrl);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
    throw new Error('IMS requires an HTTPS origin without user information.');
  }
  return async (signal) => {
    const started = now();
    const response = await fetchImpl(endpoint.href, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code: serviceCode,
        grant_type: 'authorization_code',
      }),
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw providerError('UPSTREAM_UNAVAILABLE', 'IMS token request failed.');
    const data = parseEnvelope(await response.text(), 'application/json');
    const ttlSeconds = Number(data?.expires_in);
    if (
      !data ||
      typeof data.access_token !== 'string' ||
      !data.access_token ||
      !Number.isFinite(ttlSeconds) ||
      ttlSeconds <= 0
    ) {
      throw providerError('UPSTREAM_INVALID_RESPONSE', 'IMS returned an invalid token response.');
    }
    return { token: data.access_token, expiresAt: started + ttlSeconds * 1000 };
  };
}

export function createCortexClient({ baseUrl, tokenService, fetchImpl = fetch, urlPolicy }) {
  const origin = new URL(baseUrl);
  const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname);
  if (
    origin.username ||
    origin.password ||
    (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && isLoopback))
  ) {
    throw new Error('Cortex requires HTTPS or an explicitly configured loopback origin.');
  }
  async function post(path, body, signal, accept = 'application/json') {
    const token = await tokenService.getToken();
    const response = await fetchImpl(new URL(path, baseUrl).href, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept },
      body: JSON.stringify(body),
      signal,
      redirect: 'error',
    });
    if (!response.ok) {
      const code = response.status === 429 ? 'UPSTREAM_RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE';
      throw providerError(code, 'Cortex request failed.');
    }
    return parseEnvelope(await response.text(), response.headers.get('content-type') || '');
  }

  async function search({ query, locale, signal }) {
    const data = await post('/v1/query', { query, locale, limit: 10, synthesize: false }, signal);
    if (!data || !Array.isArray(data.results) || data.results.length > 10) {
      throw providerError('UPSTREAM_INVALID_RESPONSE', 'Cortex returned invalid results.');
    }
    const normalized = normalizePrimary(data.results, urlPolicy);
    // eslint-disable-next-line no-console -- Report only a count, never provider content.
    if (normalized.warnings) console.warn('Cortex omitted invalid results:', normalized.warnings);
    let videoStatus = 'unknown';
    if (data.degraded) videoStatus = 'degraded';
    else if (Array.isArray(data.retrieval_sources_available) && data.retrieval_sources_available.includes('video')) {
      videoStatus = 'available';
    }
    return {
      requestId: randomUUID(),
      query,
      locale,
      retrievedChunkCount: data.results.length,
      items: normalized.items,
      videos: normalized.videos,
      videoStatus,
    };
  }

  async function courses({ query, locale, signal }) {
    const id = randomUUID();
    const envelope = await post(
      '/v1/mcp',
      {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: {
          name: 'search_documentation',
          arguments: { query, locale, limit: 10, filters: { content_types: ['course'] } },
        },
      },
      signal,
      'application/json, text/event-stream',
    );
    const result = envelope?.result;
    if (envelope?.error || !result || result.isError) {
      throw providerError('UPSTREAM_INVALID_RESPONSE', 'Cortex course search failed.');
    }
    let data = result.structuredContent;
    if (!data && Array.isArray(result.content)) {
      const text = result.content.find((item) => item.type === 'text')?.text;
      if (typeof text === 'string') data = parseEnvelope(text, 'application/json');
    }
    if (!data || !Array.isArray(data.results) || !Array.isArray(data.relaxed_filters)) {
      throw providerError('UPSTREAM_INVALID_RESPONSE', 'Cortex returned invalid course results.');
    }
    const normalized = normalizeCourses(data.results, urlPolicy);
    // eslint-disable-next-line no-console -- Report only a count, never provider content.
    if (normalized.warnings) console.warn('Cortex omitted invalid courses:', normalized.warnings);
    return { requestId: id, items: normalized.items, retrievedChunkCount: data.results.length };
  }

  return { search, courses };
}
