// eslint-disable-next-line import/prefer-default-export -- shared named provider interface
export function createTokenService({ mint, now = Date.now, safetyMarginMs = 0, timeoutMs = 30_000 }) {
  let cached;
  let pending;
  let generation = 0;

  function invalidate() {
    generation += 1;
    cached = undefined;
    pending = undefined;
  }

  async function getToken() {
    if (cached && now() + safetyMarginMs < cached.expiresAt) return cached.token;
    if (!pending) {
      const currentGeneration = generation;
      const controller = new AbortController();
      let timer;
      const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('Token request timed out.'));
        }, timeoutMs);
      });
      const request = Promise.race([Promise.resolve().then(() => mint(controller.signal)), timeout])
        .then((result) => {
          if (currentGeneration !== generation) throw new Error('Token request was invalidated.');
          if (
            !result ||
            typeof result.token !== 'string' ||
            !result.token ||
            !Number.isFinite(result.expiresAt) ||
            result.expiresAt <= now() + safetyMarginMs
          )
            throw new Error('Token issuer returned an invalid token or expiry.');
          cached = result;
          return cached.token;
        })
        .finally(() => {
          clearTimeout(timer);
          if (pending === request) pending = undefined;
        });
      pending = request;
    }
    return pending;
  }

  return { getToken, invalidate };
}
