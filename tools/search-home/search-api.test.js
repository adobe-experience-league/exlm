import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSearchApi } from '../../scripts/search-home/search-api.js';

test('browser API sends bounded same-origin input and validates the response', async () => {
  let request;
  const api = createSearchApi({
    fetchImpl: async (url, options) => {
      request = { url, options };
      return Response.json({
        requestId: 'id',
        query: 'AEM',
        locale: 'en',
        retrievedChunkCount: 0,
        items: [],
        videos: [],
        videoStatus: 'available',
      });
    },
  });
  const result = await api.search({ query: 'AEM', locale: 'en' });
  assert.equal(request.url, '/api/search/results');
  assert.deepEqual(JSON.parse(request.options.body), { query: 'AEM', locale: 'en' });
  assert.equal(result.videoStatus, 'available');
});

test('browser API rejects failed or malformed provider responses', async () => {
  const malformed = createSearchApi({ fetchImpl: async () => Response.json({ items: null }) });
  await assert.rejects(malformed.search({ query: 'AEM', locale: 'en' }));
  const failed = createSearchApi({
    fetchImpl: async () => Response.json({ error: { code: 'UPSTREAM_UNAVAILABLE' } }, { status: 503 }),
  });
  await assert.rejects(failed.community({ query: 'AEM', page: 1 }), { code: 'UPSTREAM_UNAVAILABLE' });
});
