import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import { createGateway } from './server.js';

async function withGateway(options, run) {
  const app = createGateway({
    config: { port: 4174, aemOrigin: 'http://127.0.0.1:3000', preview: true, timeoutMs: 30 },
    cortex: { search: async ({ query }) => ({ query, items: [] }), courses: async () => ({ items: [] }) },
    community: { search: async () => ({ items: [] }) },
    ...options,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const request = (path, requestOptions = {}) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port: server.address().port,
            path,
            method: requestOptions.method || 'GET',
            headers: { host: '127.0.0.1:4174', ...requestOptions.headers },
          },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
              body += chunk;
            });
            res.on('end', () => resolve({ status: res.statusCode, text: async () => body }));
          },
        );
        req.on('error', reject);
        req.end(requestOptions.body);
      });
    await run(request);
  } finally {
    server.close();
    await once(server, 'close');
  }
}

test('gateway accepts only bounded search inputs and same-origin local requests', async () => {
  await withGateway({}, async (request) => {
    const post = (body, headers = {}) =>
      request('/api/search/results', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
    assert.equal((await post({ query: 'AEM', locale: 'en' })).status, 200);
    assert.equal((await post({ query: '', locale: 'en' })).status, 400);
    assert.equal((await post({ query: 'AEM', locale: 'en', limit: 500 })).status, 400);
    assert.equal((await post({ query: 'AEM', locale: 'en' }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await post({ query: 'AEM', locale: 'en' }, { host: 'evil.example' })).status, 403);
  });
});

test('gateway refuses credential, hidden, and gateway source paths before proxying', async () => {
  let calls = 0;
  await withGateway(
    {
      fetchImpl: async () => {
        calls += 1;
        return new Response('secret');
      },
    },
    async (request) => {
      const responses = await Promise.all(
        ['/.env', '/%2eenv', '/tools/search-home/server.js', '/api/unknown'].map((path) => request(path)),
      );
      responses.forEach((response) => assert.equal(response.status, 404));
      assert.equal(calls, 0);
    },
  );
});

test('gateway classifies provider errors and timeouts without exposing upstream details', async () => {
  await withGateway(
    {
      cortex: {
        search: async () => {
          throw Object.assign(new Error('secret upstream detail'), { code: 'UPSTREAM_INVALID_RESPONSE' });
        },
        courses: () => new Promise(() => {}),
      },
    },
    async (request) => {
      const post = (path) =>
        request(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query: 'AEM', locale: 'en' }),
        });

      const malformed = await post('/api/search/results');
      assert.equal(malformed.status, 502);
      assert.equal((await malformed.text()).includes('secret upstream detail'), false);
      assert.equal((await post('/api/search/courses')).status, 504);
    },
  );
});

test('an abort-aware provider still produces a timeout response', async () => {
  await withGateway(
    {
      cortex: {
        search: ({ signal }) =>
          new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          }),
        courses: async () => ({ items: [] }),
      },
    },
    async (request) => {
      const response = await request('/api/search/results', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'AEM', locale: 'en' }),
      });
      assert.equal(response.status, 504);
    },
  );
});

test('gateway does not expose unexpected provider fields in a successful response', async () => {
  await withGateway(
    {
      cortex: {
        search: async () => ({
          requestId: 'id',
          items: [{ id: 'one', title: 'Result', access_token: 'secret' }],
          videos: [
            {
              id: 'video',
              title: 'Video',
              description: 'Real excerpt',
              products: ['Analytics'],
              access_token: 'secret',
            },
          ],
          access_token: 'secret',
        }),
        courses: async () => ({ items: [] }),
      },
    },
    async (request) => {
      const response = await request('/api/search/results', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'AEM', locale: 'en' }),
      });
      const text = await response.text();
      assert.equal(response.status, 200);
      assert.equal(text.includes('secret'), false);
      assert.equal(JSON.parse(text).items[0].title, 'Result');
      assert.equal(JSON.parse(text).videos[0].description, 'Real excerpt');
      assert.deepEqual(JSON.parse(text).videos[0].products, ['Analytics']);
    },
  );
});

test('gateway preserves normalized course alternatives for dead-link recovery', async () => {
  const alternate = 'https://experienceleague.adobe.com/en/courses/test-course-versioning';
  await withGateway(
    {
      cortex: {
        courses: async () => ({
          items: [
            {
              id: 'course',
              url: 'https://experienceleague.adobe.com/en/courses/course-version-test',
              alternateUrls: [alternate],
              access_token: 'secret',
            },
          ],
        }),
      },
    },
    async (request) => {
      const response = await request('/api/search/courses', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'Get started with AEM', locale: 'en' }),
      });
      assert.equal(response.status, 200);
      const text = await response.text();
      assert.deepEqual(JSON.parse(text).items[0].alternateUrls, [alternate]);
      assert.equal(
        text.includes('secret'),
        false,
        'adding the course field must not bypass the public field allowlist',
      );
    },
  );
});

test('preview flag is added only to homepage and preserves existing flags', async () => {
  await withGateway(
    {
      fetchImpl: async () =>
        new Response('<html><head><meta name="feature-flags" content="existing"></head><body></body></html>', {
          headers: { 'content-type': 'text/html' },
        }),
    },
    async (request) => {
      const homepage = await (await request('/')).text();
      const other = await (await request('/en/docs/example')).text();
      assert.match(homepage, /content="existing, search-home"/);
      assert.doesNotMatch(other, /search-home/);
    },
  );
});

test('gateway preserves contributor credit without forwarding private nested fields', async () => {
  await withGateway(
    {
      community: {
        search: async () => ({
          items: [
            {
              id: '1',
              hasAnswer: true,
              solutionStatus: 'available',
              author: {
                name: 'Topic author',
                title: 'Member',
                likesReceived: 0,
                email: 'private@example.com',
                signature: 'private signature',
              },
              solution: {
                authorName: 'Robin',
                authorTitle: 'Advisor',
                authorLikesReceived: 42,
                likes: 2,
                description: '<p>Verified accepted answer.</p>',
                url: 'https://experienceleaguecommunities.adobe.com/discussion/1?postid=5#post5',
                email: 'private@example.com',
                likedBy: ['private-id'],
              },
            },
          ],
        }),
      },
    },
    async (request) => {
      const response = await request('/api/search/community', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'Workfront', page: 1 }),
      });
      const data = JSON.parse(await response.text());
      assert.deepEqual(data.items[0].solution, {
        authorName: 'Robin',
        authorTitle: 'Advisor',
        authorLikesReceived: 42,
        likes: 2,
        description: '<p>Verified accepted answer.</p>',
        url: 'https://experienceleaguecommunities.adobe.com/discussion/1?postid=5#post5',
      });
      assert.deepEqual(data.items[0].author, { name: 'Topic author', title: 'Member', likesReceived: 0 });
      assert.equal(data.items[0].solutionStatus, 'available');
      assert.equal(JSON.stringify(data).includes('private'), false);
    },
  );
});
