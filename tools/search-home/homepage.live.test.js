import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';

const enabled = process.env.RUN_LIVE_SEARCH === '1';
const url = process.env.SEARCH_HOME_URL || 'http://localhost:3418/';

test(
  'real Workfront course remains visible on every tab and precedes mobile content',
  { skip: !enabled, timeout: 90000 },
  async () => {
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(url);
      await page.getByRole('searchbox', { name: 'Search Experience League' }).waitFor();
      assert.equal(
        await page.getByRole('searchbox').evaluate((input) => document.activeElement === input),
        true,
        'the real EDS homepage must focus the search input after revealing the section',
      );
      const response = page.waitForResponse((result) => new URL(result.url()).pathname === '/api/search/courses', {
        timeout: 70000,
      });
      await page.getByRole('searchbox').fill('Administer and maintain Adobe Workfront');
      await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
      const courses = await response;
      assert.equal(courses.status(), 200);
      const data = await courses.json();
      const matches = data.items.filter((item) => {
        const destination = new URL(item.url);
        return (
          destination.pathname === '/en/courses/administer-and-maintain-adobe-workfront-i' &&
          ['experienceleague.adobe.com', 'experienceleague-dev.adobe.com'].includes(destination.hostname)
        );
      });
      assert.equal(matches.length, 1);
      const courseUrl = matches[0].url;
      const rail = page.getByRole('complementary', { name: 'Recommended courses' });
      const course = rail.locator(`a[href="${courseUrl}"]`);
      await course.waitFor();
      const details = course.locator('..').locator('.search-home-course-details');
      await details.waitFor({ timeout: 15000 });
      assert.match(await details.textContent(), /\b[1-9]\d* modules?\b/);
      const fieldCount = await details.locator('span').count();
      assert.ok(
        fieldCount >= 2 && fieldCount <= 3,
        'course details must expose duration and module count, plus a level when available',
      );
      const checkTab = async (name) => {
        await page.getByRole('tab', { name }).click();
        assert.equal(await course.isVisible(), true);
      };
      await checkTab(/^Search/);
      await checkTab(/^Videos/);
      await checkTab(/^Community/);
      await checkTab(/^Known issues/);
      assert.equal(await page.getByText(/Known issues search is not connected yet/).isVisible(), true);
      await page.setViewportSize({ width: 390, height: 844 });
      const railBounds = await rail.boundingBox();
      const panelBounds = await page.getByRole('tabpanel', { name: 'Known issues' }).boundingBox();
      assert.ok(railBounds.y + railBounds.height <= panelBounds.y);
      assert.ok(railBounds.x >= 0 && railBounds.x + railBounds.width <= 390);
    } finally {
      await browser.close();
    }
  },
);

test(
  'real AEM search groups duplicate course versions and emphasizes verified product aliases',
  { skip: !enabled, timeout: 90000 },
  async () => {
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(url);
      await page.getByRole('searchbox', { name: 'Search Experience League' }).fill('Get started with AEM');
      await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
      const cards = page.locator('.search-home-course-card').filter({
        has: page.getByRole('link', {
          name: 'Author Edge Delivery Services Websites with Document Authoring',
          exact: true,
        }),
      });
      await cards.first().waitFor({ timeout: 25000 });
      assert.equal(await cards.count(), 1, 'the two Cortex version URLs must render as one course');
      await cards.first().getByText('5 modules', { exact: true }).waitFor({ timeout: 15000 });
      assert.equal(await cards.locator('.search-home-course-details-error').count(), 0);
      const href = await cards.getByRole('link').getAttribute('href');
      assert.equal(new URL(href).pathname, '/en/courses/test-course-versioning');
      const workingPage = await page.request.get(new URL(new URL(href).pathname, page.url()).href);
      assert.equal(workingPage.status(), 200, 'the surviving card must not keep the dead version URL');
      const first = page.locator('.search-home-result').first();
      await first.waitFor();
      assert.deepEqual(await first.locator('p strong').allTextContents(), ['AEM']);
      assert.equal(await first.locator('mark').count(), 0);
      const checkLayout = async (width) => {
        await page.setViewportSize({ width, height: 900 });
        const bounds = await page.evaluate(() => {
          const scope = document
            .querySelector('.search-home-search-panel > .search-home-scope')
            .getBoundingClientRect();
          const meta = document.querySelector('.search-home-result-meta').getBoundingClientRect();
          const block = document.querySelector('.search-home');
          const blockBounds = block.getBoundingClientRect();
          return {
            gap: meta.top - scope.bottom,
            overflow:
              block.scrollWidth > block.clientWidth || blockBounds.left < 0 || blockBounds.right > window.innerWidth,
          };
        });
        assert.ok(bounds.gap >= 8 && bounds.gap <= 24, `first-result gap is ${bounds.gap}px at ${width}px`);
        assert.equal(bounds.overflow, false);
      };
      await checkLayout(1440);
      await checkLayout(390);
      await page.getByRole('tab', { name: /^Known issues/ }).click();
      assert.equal(await page.getByRole('tabpanel', { name: 'Known issues' }).getByRole('heading').count(), 0);
    } finally {
      await browser.close();
    }
  },
);

test(
  'real homepage loads Cortex, video, Community, and Concierge independently',
  { skip: !enabled, timeout: 120000 },
  async () => {
    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const response = await page.goto(url);
      assert.ok(response?.ok(), 'homepage must load from the local gateway');
      await page.getByRole('searchbox', { name: 'Search Experience League' }).waitFor();
      await page.evaluate(async () => {
        const wrapper = await import(
          new URL('/scripts/brand-concierge/brand-concierge.js', window.location.origin).href
        );
        window.liveSearchEvents = [];
        wrapper.subscribeBrandConciergeEvents((event) => window.liveSearchEvents.push(event));
      });
      const endpoints = ['results', 'courses', 'community'];
      const requests = endpoints.map((endpoint) =>
        page.waitForResponse((result) => new URL(result.url()).pathname === `/api/search/${endpoint}`, {
          timeout: 70000,
        }),
      );
      await page.getByRole('searchbox').fill('Adobe Analytics');
      await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
      const responses = await Promise.all(requests);
      responses.forEach((result, index) => {
        assert.equal(result.status(), 200, `${endpoints[index]} endpoint should succeed`);
      });
      await page.locator('.search-home-result').first().waitFor({ timeout: 15000 });
      const resultCount = await page.locator('.search-home-result').count();
      assert.ok(resultCount > 0 && resultCount <= 5, 'the first result page must contain one to five entries');
      await page.getByRole('tab', { name: /^Videos\b/ }).click();
      await page.getByRole('heading', { name: 'Watch and learn' }).waitFor();
      assert.ok(
        (await page.locator('.search-home-video-panel .search-home-resource').count()) > 0,
        'real videos must appear',
      );
      await page.getByRole('tab', { name: /^Community\b/ }).click();
      await page.getByRole('heading', { name: 'Learn from the community' }).waitFor();
      assert.ok(
        (await page.locator('.search-home-community-panel .search-home-resource').count()) > 0,
        'real discussions must appear',
      );
      await page.waitForFunction(
        () =>
          window.liveSearchEvents.some((event) => event.eventType === 'response:completed') ||
          window.liveSearchEvents.some((event) => event.eventType === 'error:occurred') ||
          document.querySelector('.search-home-ai-status')?.textContent.includes('unavailable'),
        null,
        { timeout: 30000 },
      );
      const state = await page.evaluate(() => ({
        events: window.liveSearchEvents.map((event) => event.eventType),
        unavailable: document.querySelector('.search-home-ai-status')?.textContent.includes('unavailable'),
        hasMount: Boolean(document.querySelector('#brand-concierge-mount')),
        hasInput: Boolean(document.querySelector('#brand-concierge-mount .chat-input--input')),
      }));
      assert.ok(state.events.includes('response:completed'), `Concierge did not complete: ${JSON.stringify(state)}`);
      const mount = page.locator('.search-home-ai-host #brand-concierge-mount');
      const bounds = await mount.boundingBox();
      assert.ok(bounds && bounds.height >= 300, 'the inline AI overview must have visible space for the response');
      assert.equal(await mount.locator('.chat-input--input').isVisible(), true);
      assert.equal(
        await page.locator('#bc-trigger').isVisible(),
        false,
        'the inline overview must not have a duplicate launcher',
      );
      await mount.locator('.chat-input--input').fill('How can I use this to analyze website traffic?');
      await mount.locator('.submit-button').click();
      await page.locator('#bc-dialog[open] #brand-concierge-mount').waitFor();
      await page.waitForFunction(
        () => window.liveSearchEvents.filter((event) => event.eventType === 'response:completed').length >= 2,
        null,
        { timeout: 30000 },
      );
      const sameConversation = await page.evaluate(() => {
        const completed = window.liveSearchEvents.filter((event) => event.eventType === 'response:completed');
        return Boolean(completed[0].conversationId && completed[0].conversationId === completed[1].conversationId);
      });
      assert.equal(sameConversation, true, 'the follow-up must continue the initial conversation');
      assert.equal(await page.locator('#brand-concierge-mount').count(), 1);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Reopen conversation' }).waitFor();
    } finally {
      await browser.close();
    }
  },
);
