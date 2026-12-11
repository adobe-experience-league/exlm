import { randomUUID } from 'node:crypto';

function providerError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function originFor(baseUrl) {
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('Community API requires an HTTPS origin without user information.');
  }
  return url.origin;
}

async function readJson(response) {
  if (!response.ok) {
    throw providerError(
      response.status === 429 ? 'UPSTREAM_RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE',
      'Community request failed.',
    );
  }
  try {
    return await response.json();
  } catch {
    throw providerError('UPSTREAM_INVALID_RESPONSE', 'Community returned invalid data.');
  }
}

function publicText(value) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : null;
}

function publicCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function publicAuthor(author) {
  const name = publicText(author?.username);
  if (!name || author.isAnonymous === true) return null;
  return {
    name,
    title: publicText(author.customTitle) || publicText(author.reputation?.rank),
    likesReceived: publicCount(author.reputation?.likesReceived),
  };
}

function isHidden(record) {
  return ['trashed', 'spam', 'pendingApproval'].some((key) => record[key] !== undefined && record[key] !== false);
}

function acceptedSolution(data, id, topicUrl) {
  const question = data?.result || data;
  const reply = question?.bestAnswer;
  const author = publicAuthor(reply?.author);
  if (
    String(question?.id) !== id ||
    !/^\d+$/.test(String(question?.answer)) ||
    String(question.answer) !== String(reply?.id) ||
    !author ||
    isHidden(question) ||
    isHidden(reply)
  ) {
    throw providerError('UPSTREAM_INVALID_RESPONSE', 'Community contributor details could not be verified.');
  }
  let url = null;
  if (/^\d+$/.test(String(reply.publicReplyId))) {
    const destination = new URL(topicUrl);
    destination.searchParams.set('postid', String(reply.publicReplyId));
    destination.hash = `post${reply.publicReplyId}`;
    url = destination.href;
  }
  return {
    authorName: author.name,
    authorTitle: author.title,
    authorLikesReceived: author.likesReceived,
    likes:
      Array.isArray(reply.likedBy) && reply.likedBy.every((value) => typeof value === 'string')
        ? new Set(reply.likedBy).size
        : null,
    description: typeof reply.content === 'string' ? reply.content : '',
    url,
  };
}

export function createCommunityClient({ baseUrl, tokenService, communityHost, fetchImpl = fetch }) {
  const origin = originFor(baseUrl);
  const communityOrigin = originFor(`https://${communityHost}`);

  async function search({ query, page, signal }) {
    const url = new URL('/search', origin);
    url.search = new URLSearchParams({ q: query, page: String(page), pageSize: '5' });
    const token = await tokenService.getToken();
    const response = await fetchImpl(url.href, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal,
    });
    const data = await readJson(response);
    if (!data || !Array.isArray(data.community) || data.community.length > 5) {
      throw providerError('UPSTREAM_INVALID_RESPONSE', 'Community returned invalid results.');
    }
    const items = new Map();
    let rejected = 0;
    data.community.forEach((topic) => {
      let destination;
      try {
        destination = new URL(topic.url, communityOrigin);
      } catch {
        rejected += 1;
        return;
      }
      if (destination.origin !== communityOrigin || destination.username || destination.password) {
        rejected += 1;
        return;
      }
      const id = String(topic.id ?? topic.publicId ?? destination.href);
      if (items.has(id)) return;
      const timestamp = typeof topic.createdAt === 'number' ? new Date(topic.createdAt * 1000) : null;
      const authorName = publicText(topic.authorName);
      items.set(id, {
        id,
        url: destination.href,
        title: typeof topic.title === 'string' ? topic.title : '',
        description: typeof topic.content === 'string' ? topic.content : '',
        category: typeof topic.categoryName === 'string' ? topic.categoryName : null,
        createdAt: timestamp && Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : null,
        hasAnswer: typeof topic.hasAnswer === 'boolean' ? topic.hasAnswer : null,
        contentType: typeof topic.contentType === 'string' ? topic.contentType : null,
        tags: Array.isArray(topic.tags) ? topic.tags.filter((tag) => typeof tag === 'string') : [],
        ...(authorName ? { author: { name: authorName, title: null, likesReceived: null } } : {}),
      });
    });
    // eslint-disable-next-line no-console -- Only the number of rejected destinations is logged.
    if (rejected) console.warn('Community omitted invalid results:', rejected);
    let unavailable = 0;
    await Promise.all(
      [...items.values()].map(async (item) => {
        const resource = { question: 'questions', conversation: 'conversations', article: 'articles' }[
          item.contentType
        ];
        if (typeof resource !== 'string') return;
        try {
          if (!/^\d+$/.test(item.id)) {
            throw providerError('UPSTREAM_INVALID_RESPONSE', 'Community question ID could not be verified.');
          }
          const detailsUrl = new URL(`/v2/${resource}/${item.id}`, origin);
          if (item.hasAnswer && item.contentType === 'question') detailsUrl.searchParams.set('withBestAnswer', 'true');
          const details = await fetchImpl(detailsUrl.href, {
            headers: { authorization: `Bearer ${token}` },
            redirect: 'error',
            signal,
          }).catch((error) => {
            if (error instanceof TypeError) throw providerError('UPSTREAM_UNAVAILABLE', 'Community request failed.');
            throw error;
          });
          const body = await readJson(details);
          const content = body?.result || body;
          if (String(content?.id) !== item.id || isHidden(content)) {
            throw providerError('UPSTREAM_INVALID_RESPONSE', 'Community contributor details could not be verified.');
          }
          if (content.author?.isAnonymous === true) delete item.author;
          else {
            const author = publicAuthor(content.author);
            if (author) item.author = author;
          }
          if (item.hasAnswer && item.contentType === 'question') {
            item.solution = acceptedSolution(content, item.id, item.url);
            item.solutionStatus = 'available';
          }
        } catch (error) {
          if (
            signal?.aborted ||
            !['UPSTREAM_INVALID_RESPONSE', 'UPSTREAM_UNAVAILABLE', 'UPSTREAM_RATE_LIMITED'].includes(error.code)
          )
            throw error;
          if (item.hasAnswer && item.contentType === 'question') item.solutionStatus = 'unavailable';
          else item.authorStatus = 'unavailable';
          unavailable += 1;
        }
      }),
    );
    // eslint-disable-next-line no-console -- Only the number of unavailable contributor details is logged.
    if (unavailable) console.warn('Community contributor details unavailable:', unavailable);
    return { requestId: randomUUID(), items: [...items.values()], page, mayHaveMore: data.community.length === 5 };
  }

  return { search };
}

export function createCommunityTokenMint({ baseUrl, clientId, clientSecret, fetchImpl = fetch, now = Date.now }) {
  const origin = originFor(baseUrl);
  return async (signal) => {
    const started = now();
    const response = await fetchImpl(new URL('/oauth2/token', origin).href, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
        scope: 'read',
      }),
      redirect: 'error',
      signal,
    });
    const data = await readJson(response);
    const seconds = Number(data?.expires_in);
    if (typeof data?.access_token !== 'string' || !data.access_token || !Number.isFinite(seconds) || seconds <= 0) {
      throw providerError('UPSTREAM_INVALID_RESPONSE', 'Community returned an invalid token response.');
    }
    return { token: data.access_token, expiresAt: started + seconds * 1000 };
  };
}
