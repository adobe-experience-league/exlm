// eslint-disable-next-line import/prefer-default-export -- Named browser API contract.
export function createSearchApi({ fetchImpl = fetch, basePath = '/api/search' } = {}) {
  async function request(type, payload, signal) {
    const response = await fetchImpl(`${basePath}/${type}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error('Search returned an invalid response.');
    }
    if (!response.ok) {
      const error = new Error('Search service is unavailable.');
      error.code = data?.error?.code || 'UPSTREAM_UNAVAILABLE';
      throw error;
    }
    const valid =
      data &&
      Array.isArray(data.items) &&
      (type !== 'results' ||
        (Array.isArray(data.videos) &&
          Number.isInteger(data.retrievedChunkCount) &&
          ['available', 'disabled', 'degraded', 'unknown'].includes(data.videoStatus))) &&
      (type !== 'courses' || Number.isInteger(data.retrievedChunkCount)) &&
      (type !== 'community' || (Number.isInteger(data.page) && typeof data.mayHaveMore === 'boolean'));
    if (!valid) throw new Error('Search returned an invalid response.');
    return data;
  }
  return {
    search: ({ query, locale, signal }) => request('results', { query, locale }, signal),
    courses: ({ query, locale, signal }) => request('courses', { query, locale }, signal),
    community: ({ query, page, signal }) => request('community', { query, page }, signal),
  };
}
