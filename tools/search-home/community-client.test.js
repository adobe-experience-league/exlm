import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCommunityClient, createCommunityTokenMint } from './community-client.js';

const topic = (id) => ({
  id,
  url: `/discussion/${id}`,
  title: `Topic ${id}`,
  content: '<b>Content</b>',
  categoryName: 'AEM',
  hasAnswer: true,
  authorId: 123,
  createdAt: 1700000000,
  contentType: 'question',
  tags: ['Analytics'],
});

test('Community search encodes query, excludes private data, and uses upstream page length', async () => {
  let requestUrl;
  const client = createCommunityClient({
    baseUrl: 'https://api2-us-west-2.insided.com',
    communityHost: 'experienceleaguecommunities.adobe.com',
    tokenService: { getToken: async () => 'private-token' },
    fetchImpl: async (url) => {
      const destination = new URL(url);
      if (destination.pathname !== '/search') {
        return Response.json({ id: destination.pathname.split('/').at(-1) });
      }
      requestUrl = destination;
      return Response.json({
        community: [topic(1), topic(1), topic(2), topic(3), topic(4)].map((item) => ({ ...item, hasAnswer: false })),
      });
    },
  });
  const result = await client.search({ query: 'AEM & content', page: 2 });
  assert.equal(requestUrl.searchParams.get('q'), 'AEM & content');
  assert.equal(requestUrl.searchParams.get('page'), '2');
  assert.equal(requestUrl.searchParams.get('pageSize'), '5');
  assert.equal(result.items.length, 4);
  assert.equal(result.mayHaveMore, true);
  assert.equal(result.items[0].url, 'https://experienceleaguecommunities.adobe.com/discussion/1');
  assert.equal(result.items[0].description, '<b>Content</b>');
  assert.equal(result.items[0].createdAt, '2023-11-14T22:13:20.000Z');
  assert.equal(result.items[0].contentType, 'question');
  assert.deepEqual(result.items[0].tags, ['Analytics']);
  assert.equal(JSON.stringify(result).includes('authorId'), false);
  assert.equal(JSON.stringify(result).includes('private-token'), false);
});

test('Community rejects malformed arrays and unsafe destinations', async () => {
  let data = { community: null };
  const client = createCommunityClient({
    baseUrl: 'https://api2-us-west-2.insided.com',
    communityHost: 'experienceleaguecommunities.adobe.com',
    tokenService: { getToken: async () => 'token' },
    fetchImpl: async () => Response.json(data),
  });
  await assert.rejects(client.search({ query: 'AEM', page: 1 }), { code: 'UPSTREAM_INVALID_RESPONSE' });
  data = { community: Array.from({ length: 6 }, (_, index) => topic(index + 1)) };
  await assert.rejects(client.search({ query: 'AEM', page: 1 }), { code: 'UPSTREAM_INVALID_RESPONSE' });
  data = { community: [{ ...topic(1), url: 'https://evil.example/1' }, topic(2)] };
  const result = await client.search({ query: 'AEM', page: 1 });
  assert.equal(result.items.length, 1);
  assert.equal(result.mayHaveMore, false);
});

test('solved posts credit the accepted reply author, preserve search ranking, and expose only public counts', async () => {
  await Promise.all(
    [false, true].map(async (wrapped) => {
      const client = createCommunityClient({
        baseUrl: 'https://api2-us-west-2.insided.com',
        communityHost: 'experienceleaguecommunities.adobe.com',
        tokenService: { getToken: async () => 'private-token' },
        fetchImpl: async (value) => {
          const url = new URL(value);
          if (url.pathname === '/search') {
            assert.equal(url.searchParams.get('q'), 'configure Adobe Workfront');
            return Response.json({ community: [{ ...topic(2), hasAnswer: false }, topic(1)] });
          }
          if (url.pathname === '/v2/questions/2') {
            assert.equal(url.searchParams.has('withBestAnswer'), false);
            return Response.json({
              id: '2',
              author: { username: 'Question author', reputation: { rank: 'Member', likesReceived: 0 } },
            });
          }
          assert.equal(url.pathname, '/v2/questions/1');
          assert.equal(url.searchParams.get('withBestAnswer'), 'true');
          const question = {
            id: '1',
            answer: '22',
            author: { username: 'Topic starter' },
            bestAnswer: {
              id: '22',
              publicReplyId: '5',
              author: {
                username: 'Robin',
                customTitle: '',
                reputation: { rank: 'Community Advisor', likesReceived: 42 },
                email: 'private@example.com',
              },
              likedBy: ['5', '7', '5'],
              content: '<p>Verified accepted answer</p>',
            },
          };
          return Response.json(wrapped ? { result: question } : question);
        },
      });
      const result = await client.search({ query: 'configure Adobe Workfront', page: 1 });
      assert.deepEqual(
        result.items.map((item) => item.id),
        ['2', '1'],
      );
      assert.equal(result.items[0].solution, undefined);
      assert.deepEqual(result.items[0].author, { name: 'Question author', title: 'Member', likesReceived: 0 });
      assert.deepEqual(result.items[1].solution, {
        authorName: 'Robin',
        authorTitle: 'Community Advisor',
        authorLikesReceived: 42,
        likes: 2,
        description: '<p>Verified accepted answer</p>',
        url: 'https://experienceleaguecommunities.adobe.com/discussion/1?postid=5#post5',
      });
      assert.equal(result.items[1].author.name, 'Topic starter');
      assert.equal(JSON.stringify(result).includes('private@example.com'), false);
      assert.equal(JSON.stringify(result).includes('likedBy'), false);
    }),
  );
});

test('public discussion and article authors have credit without being labeled as solvers', async () => {
  const client = createCommunityClient({
    baseUrl: 'https://api2-us-west-2.insided.com',
    communityHost: 'experienceleaguecommunities.adobe.com',
    tokenService: { getToken: async () => 'token' },
    fetchImpl: async (value) => {
      const path = new URL(value).pathname;
      if (path === '/search')
        return Response.json({
          community: [
            { ...topic(3), contentType: 'conversation', hasAnswer: false, authorName: 'Public author' },
            { ...topic(4), contentType: 'article', hasAnswer: false },
            { ...topic(5), contentType: 'toString', hasAnswer: false, authorName: 'Unsupported author' },
          ],
        });
      assert.ok(['/v2/conversations/3', '/v2/articles/4'].includes(path));
      return Response.json({
        id: path.endsWith('/3') ? '3' : '4',
        author: {
          username: 'Alex',
          customTitle: 'Contributor',
          reputation: { likesReceived: 7 },
          email: 'private@example.com',
        },
      });
    },
  });
  const result = await client.search({ query: 'Web SDK', page: 1 });
  assert.equal(result.items.length, 3);
  result.items.slice(0, 2).forEach((item) => {
    assert.deepEqual(item.author, { name: 'Alex', title: 'Contributor', likesReceived: 7 });
    assert.equal(item.solution, undefined);
  });
  assert.deepEqual(result.items[2].author, { name: 'Unsupported author', title: null, likesReceived: null });
  assert.equal(result.items[2].solution, undefined);
  assert.equal(JSON.stringify(result).includes('private@example.com'), false);
});

test('missing or moderated best answers never invent contributor attribution', async () => {
  await Promise.all(
    [
      { id: 'wrong', author: { username: 'Wrong reply' } },
      { id: '22', trashed: true, author: { username: 'Hidden reply' } },
      { id: '22', author: { username: 'Private user', isAnonymous: true } },
    ].map(async (bestAnswer) => {
      const client = createCommunityClient({
        baseUrl: 'https://api2-us-west-2.insided.com',
        communityHost: 'experienceleaguecommunities.adobe.com',
        tokenService: { getToken: async () => 'token' },
        fetchImpl: async (url) =>
          Response.json(
            new URL(url).pathname === '/search' ? { community: [topic(1)] } : { id: '1', answer: '22', bestAnswer },
          ),
      });
      const result = await client.search({ query: 'AEM', page: 1 });
      assert.equal(result.items[0].solution, undefined);
      assert.equal(result.items[0].solutionStatus, 'unavailable');
    }),
  );
});

test('unavailable contributor details preserve the post with an explicit status, but cancellation propagates', async () => {
  let abort = false;
  const client = createCommunityClient({
    baseUrl: 'https://api2-us-west-2.insided.com',
    communityHost: 'experienceleaguecommunities.adobe.com',
    tokenService: { getToken: async () => 'token' },
    fetchImpl: async (url) => {
      if (new URL(url).pathname === '/search') return Response.json({ community: [topic(1)] });
      if (abort) throw new DOMException('Aborted', 'AbortError');
      return new Response('', { status: 403 });
    },
  });
  const result = await client.search({ query: 'AEM', page: 1 });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].solutionStatus, 'unavailable');
  abort = true;
  await assert.rejects(client.search({ query: 'AEM', page: 1 }), { name: 'AbortError' });
});

test('Community token mint requests read-only scope and converts seconds to milliseconds', async () => {
  let body;
  const mint = createCommunityTokenMint({
    baseUrl: 'https://api2-us-west-2.insided.com',
    clientId: 'test-id',
    clientSecret: 'test-secret',
    now: () => 1000,
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://api2-us-west-2.insided.com/oauth2/token');
      body = new URLSearchParams(options.body);
      return Response.json({ access_token: 'token', expires_in: 60 });
    },
  });
  assert.deepEqual(await mint(), { token: 'token', expiresAt: 61000 });
  assert.equal(body.get('grant_type'), 'client_credentials');
  assert.equal(body.get('scope'), 'read');
});
