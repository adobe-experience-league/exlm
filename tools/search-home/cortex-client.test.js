import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCortexClient, createCortexTokenMint } from './cortex-client.js';

const urlPolicy = {
  allowedContentHosts: ['experienceleague.adobe.com'],
  allowedMediaHosts: ['video.tv.adobe.com'],
};

function client(fetchImpl) {
  return createCortexClient({
    baseUrl: 'http://127.0.0.1:8000',
    tokenService: { getToken: async () => 'server-token' },
    fetchImpl,
    urlPolicy,
  });
}

test('primary retrieval sends a bounded non-synthesizing request and exposes no token', async () => {
  let request;
  const cortex = client(async (url, options) => {
    request = { url, options };
    return Response.json({
      results: [{ source_url: 'https://experienceleague.adobe.com/en/docs/example', title_text: 'Example' }],
      retrieval_sources_available: ['keyword', 'video'],
    });
  });
  const response = await cortex.search({ query: 'example', locale: 'en' });
  assert.equal(request.url, 'http://127.0.0.1:8000/v1/query');
  assert.deepEqual(JSON.parse(request.options.body), { query: 'example', locale: 'en', limit: 10, synthesize: false });
  assert.equal(response.retrievedChunkCount, 1);
  assert.equal(response.items[0].title, 'Example');
  assert.equal(response.videoStatus, 'available');
  assert.equal(JSON.stringify(response).includes('server-token'), false);
});

test('course retrieval filters relaxed non-course results from an MCP SSE envelope', async () => {
  let body;
  const cortex = client(async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:8000/v1/mcp');
    body = JSON.parse(options.body);
    return new Response(
      `event: message\ndata: ${JSON.stringify({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          isError: false,
          structuredContent: {
            results: [
              { source_url: 'https://experienceleague.adobe.com/en/docs/guide', title_text: 'Guide' },
              { source_url: 'https://experienceleague.adobe.com/en/courses/a/b', title_text: 'Course' },
            ],
            relaxed_filters: ['content_types'],
            total_results: 2,
          },
        },
      })}\n\n`,
      { headers: { 'content-type': 'text/event-stream' } },
    );
  });
  const response = await cortex.courses({ query: 'example', locale: 'en' });
  assert.deepEqual(body.params.arguments.filters.content_types, ['course']);
  assert.equal(response.items.length, 1);
  assert.equal(response.items[0].title, 'Course');
});

test('MCP tool errors are failures even when the HTTP response is successful', async () => {
  const cortex = client(async () =>
    Response.json({
      jsonrpc: '2.0',
      id: 'test',
      result: { isError: true, content: [{ type: 'text', text: 'provider detail' }] },
    }),
  );
  await assert.rejects(cortex.courses({ query: 'example', locale: 'en' }), { code: 'UPSTREAM_INVALID_RESPONSE' });
});

test('IMS mint sends PAC fields and interprets the returned expiry in seconds', async () => {
  let request;
  const mint = createCortexTokenMint({
    imsBaseUrl: 'https://ims.example',
    clientId: 'client',
    clientSecret: 'secret',
    serviceCode: 'code',
    now: () => 10_000,
    fetchImpl: async (url, options) => {
      request = { url, options };
      return Response.json({ access_token: 'token', expires_in: 60 });
    },
  });
  assert.deepEqual(await mint(), { token: 'token', expiresAt: 70_000 });
  assert.equal(request.url, 'https://ims.example/ims/token/v3');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(request.options.body)), {
    client_id: 'client',
    client_secret: 'secret',
    code: 'code',
    grant_type: 'authorization_code',
  });
});

test('rejects non-loopback HTTP Cortex origins before sending a bearer token', () => {
  assert.throws(() =>
    createCortexClient({
      baseUrl: 'http://example.com:8000',
      tokenService: { getToken: async () => 'server-token' },
      fetchImpl: async () => {
        throw new Error('must not fetch');
      },
      urlPolicy,
    }),
  );
});
