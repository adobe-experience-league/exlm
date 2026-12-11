import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTokenService } from './token-service.js';

test('shares concurrent mints and refreshes before expiry', async () => {
  let time = 0;
  let mints = 0;
  const service = createTokenService({
    now: () => time,
    safetyMarginMs: 100,
    mint: async () => {
      mints += 1;
      return { token: `token-${mints}`, expiresAt: time + 1000 };
    },
  });
  assert.deepEqual(await Promise.all([service.getToken(), service.getToken()]), ['token-1', 'token-1']);
  time = 899;
  assert.equal(await service.getToken(), 'token-1');
  time = 900;
  assert.equal(await service.getToken(), 'token-2');
});

test('failed mints are not cached', async () => {
  let attempts = 0;
  const service = createTokenService({
    now: () => 0,
    safetyMarginMs: 0,
    mint: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('mint failed');
      return { token: 'valid', expiresAt: 1000 };
    },
  });
  await assert.rejects(service.getToken(), /mint failed/);
  assert.equal(await service.getToken(), 'valid');
});

test('invalidating while a mint is pending cannot cache its stale token', async () => {
  let resolveMint;
  let attempts = 0;
  const service = createTokenService({
    now: () => 0,
    safetyMarginMs: 0,
    mint: () => {
      attempts += 1;
      if (attempts === 1)
        return new Promise((resolve) => {
          resolveMint = resolve;
        });
      return Promise.resolve({ token: 'new', expiresAt: 1000 });
    },
  });
  const pending = service.getToken();
  await Promise.resolve();
  service.invalidate();
  resolveMint({ token: 'stale', expiresAt: 1000 });
  await assert.rejects(pending);
  assert.equal(await service.getToken(), 'new');
});

test('a stalled mint times out and cannot poison a later retry', async () => {
  let release;
  let attempts = 0;
  const service = createTokenService({
    now: () => 0,
    timeoutMs: 20,
    mint: () => {
      attempts += 1;
      if (attempts === 1)
        return new Promise((resolve) => {
          release = resolve;
        });
      return Promise.resolve({ token: 'fresh', expiresAt: 1000 });
    },
  });
  await assert.rejects(service.getToken(), /timed out/i);
  assert.equal(await service.getToken(), 'fresh');
  release({ token: 'stale', expiresAt: 1000 });
  await Promise.resolve();
  assert.equal(await service.getToken(), 'fresh');
});
