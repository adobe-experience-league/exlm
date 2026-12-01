import { expect, test } from '@playwright/test';

const webkitTest = test.extend({ browserName: 'webkit', launchOptions: {} });

webkitTest('playlist cards render on a cold WebKit module load', async ({ page }) => {
  const searchErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('faceted-search: search failed')) {
      searchErrors.push(message.text());
    }
  });

  await page.goto('/en/playlists?martech=off', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.playlist-browse .browse-card').first()).toBeVisible({ timeout: 30000 });
  expect(searchErrors).toEqual([]);
});

test('playlist links resolve on normal pages when codeBasePath is empty', async ({ page }) => {
  await page.goto('/tools/sidekick/library.html?plugin=blocks', { waitUntil: 'domcontentloaded' });
  const link = await page.evaluate(async () => {
    const moduleUrl = new URL('/scripts/faceted-search/components/cards.js', window.location.origin).href;
    const { renderPlaylistCard } = await import(moduleUrl);
    const previousCodeBasePath = window.hlx.codeBasePath;
    window.hlx.codeBasePath = '';
    try {
      const wrapper = document.createElement('div');
      await renderPlaylistCard(wrapper, { title: 'Test playlist', path: '/test-playlist' });
      return wrapper.querySelector('a[href]')?.href;
    } finally {
      window.hlx.codeBasePath = previousCodeBasePath;
    }
  });
  expect(link).toBe(new URL('/test-playlist', page.url()).href);
});
