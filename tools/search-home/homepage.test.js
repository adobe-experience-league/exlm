import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import express from 'express';
import { chromium } from 'playwright';
import { shouldActivateSearchHome } from '../../scripts/search-home/search-home-bootstrap.js';

test('only the English homepage with the feature flag activates search home', () => {
  assert.equal(shouldActivateSearchHome({ isHomePage: true, lang: 'en', enabled: false }), false);
  assert.equal(shouldActivateSearchHome({ isHomePage: false, lang: 'en', enabled: true }), false);
  assert.equal(shouldActivateSearchHome({ isHomePage: true, lang: 'de', enabled: true }), false);
  assert.equal(shouldActivateSearchHome({ isHomePage: true, lang: 'en', enabled: true }), true);
  assert.equal(shouldActivateSearchHome({ isHomePage: true, lang: 'es', enabled: true }), true);
});

test('search presentation stays compact and reports section state', { timeout: 30000 }, async (t) => {
  const app = express();
  app.get('/fixture', (req, res) =>
    res.send(
      '<!doctype html><html lang="en"><head><link rel="stylesheet" href="/styles/styles.css"><link rel="stylesheet" href="/blocks/search-home/search-home.css"></head><body class="appear"><main><div id="block" class="search-home"></div></main><button id="bc-trigger" class="bc-trigger">Ask a question</button><footer></footer></body></html>',
    ),
  );
  app.use(express.static(process.cwd()));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let release;
  const holdResults = new Promise((resolve) => {
    release = resolve;
  });
  let releaseCourses;
  const holdCourses = new Promise((resolve) => {
    releaseCourses = resolve;
  });
  let releaseCourseDetails;
  const holdCourseDetails = new Promise((resolve) => {
    releaseCourseDetails = resolve;
  });
  let exampleHover;
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(3000);
    await page.addInitScript(() => {
      window.hlx = { DO_NOT_LOAD_PAGE: true };
    });
    await page.route('**/scripts/brand-concierge/brand-concierge.js', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: `export async function mountBrandConciergeInline() {}
        export async function resetBrandConciergeSearchConversation() {}
        export async function submitBrandConciergeQuery() {}
        export async function openBrandConcierge() {}
        export function subscribeBrandConciergeEvents() { return () => {}; }`,
      }),
    );
    await page.route('https://video.tv.adobe.com/**', (route) =>
      route.fulfill({
        contentType: route.request().resourceType() === 'image' ? 'image/svg+xml' : 'text/html',
        body:
          route.request().resourceType() === 'image'
            ? '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"></svg>'
            : '<html><body>Video player</body></html>',
      }),
    );
    await page.route('**/en/courses/aem-sdk', (route) => route.fulfill({ status: 404, body: 'Not found' }));
    await page.route('**/en/courses/aem-sdk-current', async (route) => {
      await holdCourseDetails;
      await route.fulfill({
        contentType: 'text/html',
        body: '<div class="course-breakdown"><div>Course</div><div>1 hour 20 minutes</div><div>Info</div><div>Description</div><div></div><div><a href="/en/courses/aem-sdk/module-one">One</a></div><div><a href="/en/courses/aem-sdk/module-two">Two</a></div></div>',
      });
    });
    await page.route('**/en/courses/aem-development', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<meta name="level" content="Advanced"><div class="course-breakdown"></div>',
      }),
    );
    await page.route('**/api/search/**', async (route) => {
      const type = new URL(route.request().url()).pathname.split('/').pop();
      const request = route.request().postDataJSON();
      if (type === 'results') {
        await holdResults;
        await route.fulfill({
          json: {
            requestId: 'results',
            query: request.query,
            locale: 'en',
            retrievedChunkCount: 6,
            videoStatus: 'available',
            items: Array.from({ length: 6 }, (_, index) => ({
              id: String(index),
              url:
                index === 5
                  ? 'https://experienceleague.adobe.com/en/courses/aem-sdk'
                  : `https://experienceleague.adobe.com/en/docs/${index}`,
              title: index === 0 ? 'How the AEM SDK helps with the system. '.repeat(12) : `AEM SDK guide ${index}`,
              description:
                {
                  1: '## Setup\n**Configure** [AEM](https://example.com/setup) and `Client<Widget>`.\n\n| Option | Value |\n| --- | --- |\n| SDK | enabled |\n\n```js\nconst product_id = "AEM";\n```\n- ~~Old~~ _settings_\n<p>Use &amp; learn.</p>\n+-----+-----+\n| Status | ready |\n+-----+-----+\n```Client<Result>```',
                  4: 'Set up your application with practical examples.',
                  5: '| description | Learn the authored SDK workflow. |\n| modified-time | internal |',
                }[index] ||
                'AEM SDK helps configure AEM. How can I use AEM with the SDK? Theme and SDKs are different words. '.repeat(
                  70,
                ),
              products: { 0: ['AEM SDK', 'AEM', 'Experience Manager'], 2: ['Adobe Analytics'] }[index] || [
                'Experience Manager',
              ],
              contentType: 'Documentation',
              facets: {
                feature: [index < 3 ? 'Alpha' : 'Beta'],
                subfeature: [],
                level: ['Beginner'],
                topic: index < 3 ? ['Alpha', 'Implementation', ...(index === 0 ? ['SDK'] : [])] : ['Implementation'],
              },
            })),
            videos: [
              {
                id: 'video1',
                title: 'AEM SDK video',
                products: ['Experience Manager'],
                description: '**Configure** the SDK for your application.\n+-----+-----+\n| modified-time | internal |',
                videoUrl: 'https://video.tv.adobe.com/v/1',
                durationSeconds: 180,
                segments: [{ startSeconds: 125, endSeconds: 133 }],
                facets: { feature: ['Alpha'], level: ['Beginner'] },
              },
              {
                id: 'video2',
                title: 'Another video',
                videoUrl: 'https://video.tv.adobe.com/v/2',
                durationSeconds: null,
                segments: [],
                facets: { feature: ['Beta'], topic: ['Video production'] },
              },
            ],
          },
        });
      } else if (type === 'courses') {
        await holdCourses;
        await route.fulfill({
          json: {
            requestId: 'courses',
            retrievedChunkCount: 2,
            items: [
              {
                id: 'course1',
                url: 'https://experienceleague.adobe.com/en/courses/aem-sdk',
                alternateUrls: ['https://experienceleague.adobe.com/en/courses/aem-sdk-current'],
                title: 'AEM SDK fundamentals',
                description:
                  '## Introduction\n**Develop** practical skills.\n| Internal | Metadata |\n| --- | --- |\n| modified-time | internal |\n+-----+-----+\n| private-table | value |',
                products: ['Experience Manager', 'experience manager '],
                facets: { feature: ['Beta'], level: ['Beginner', ' beginner '] },
              },
              {
                id: 'course2',
                url: 'https://experienceleague.adobe.com/en/courses/aem-development',
                title: 'AEM development',
                description: 'Build and maintain your application.',
                facets: {},
              },
            ],
          },
        });
      } else {
        await route.fulfill({
          json: {
            requestId: 'community',
            page: request.page,
            mayHaveMore: request.page === 1,
            items:
              request.page === 1
                ? Array.from({ length: 5 }, (_, index) => ({
                    id: `topic${index}`,
                    title: `AEM SDK discussion ${index}`,
                    url: `https://experienceleaguecommunities.adobe.com/topic/${index}`,
                    description:
                      '<p>How the <strong>AEM SDK</strong> works with the platform &amp; its APIs.</p>'.repeat(40),
                    category: 'Adobe Experience Platform',
                    createdAt: '2023-08-01T00:00:00Z',
                    hasAnswer: index === 0 || index === 2,
                    solution:
                      index === 0
                        ? {
                            authorName: 'Robin',
                            authorTitle: 'Community Advisor',
                            authorLikesReceived: 42,
                            likes: 3,
                            description: '<p>A verified answer about the <strong>AEM SDK</strong> &amp; its APIs.</p>',
                            url: 'https://experienceleaguecommunities.adobe.com/topic/0?postid=5#post5',
                          }
                        : undefined,
                    solutionStatus: index === 2 ? 'unavailable' : undefined,
                    contentType: ['question', 'conversation', 'question', 'question', 'article'][index],
                    author: {
                      1: { name: 'Alex', title: 'Contributor', likesReceived: 7 },
                      3: { name: 'Ari', title: 'Member', likesReceived: 0 },
                    }[index],
                    tags: [],
                  }))
                : [{ id: 'last', title: 'Last discussion', url: 'https://experienceleaguecommunities.adobe.com/last' }],
          },
        });
      }
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/fixture`);
    await page.evaluate(async () => {
      const { default: decorate } = await import(
        new URL('/blocks/search-home/search-home.js', window.location.origin).href
      );
      await decorate(document.querySelector('#block'));
    });
    await t.test('idle page explains smart-search sources without the text-heavy intro', async () => {
      assert.equal(
        await page.evaluate(() => document.querySelector('footer') === document.querySelector('body > footer')),
        true,
        'the filter sheet must not redirect the site footer loader',
      );
      assert.equal(await page.getByRole('heading', { name: 'Unified search. Intelligent answers.' }).isVisible(), true);
      assert.equal(await page.getByRole('button', { name: 'Ask a question', exact: true }).isVisible(), false);
      await page.locator('#block').evaluate((block) => block.classList.remove('search-home'));
      assert.equal(await page.getByRole('button', { name: 'Ask a question', exact: true }).isVisible(), true);
      await page.locator('#block').evaluate((block) => block.classList.add('search-home'));
      const sources = page.getByRole('list', { name: 'Search sources' });
      assert.deepEqual(await sources.locator('li').allTextContents(), [
        'AI answers',
        'Documentation',
        'Videos',
        'Courses',
        'Community',
      ]);
      assert.equal(await page.locator('.search-home-intro article').count(), 0);
      assert.equal(await page.getByRole('group', { name: 'Example searches' }).getByRole('button').count(), 3);
      assert.equal(
        await page
          .locator('.search-home-examples button')
          .first()
          .evaluate((node) => {
            const style = getComputedStyle(node);
            return (
              node.getBoundingClientRect().height < 40 &&
              parseFloat(style.borderRadius) >= 20 &&
              style.fontSize === '12px' &&
              style.fontWeight === '400' &&
              style.paddingTop === '8px' &&
              style.paddingLeft === '12px'
            );
          }),
        true,
        'Try asking must retain the earlier light, regular-weight treatment with rounded corners',
      );
      assert.equal(await page.getByRole('listbox').count(), 0, 'autosuggestions remain deferred');
      await page.setViewportSize({ width: 390, height: 844 });
      const sourceBounds = await sources.boundingBox();
      assert.ok(sourceBounds.height < 85, 'source icons must stay compact despite global list spacing');
      await page.setViewportSize({ width: 1440, height: 900 });
      const example = page.locator('.search-home-examples button').first();
      await example.hover();
      exampleHover = await example.evaluate((node) => {
        const style = getComputedStyle(node);
        return { background: style.backgroundColor, border: style.borderTopColor };
      });
      await page.mouse.move(0, 0);
    });
    await t.test('source icons load locally with consistent outline sizing and decorative semantics', async () => {
      const images = page.locator('.search-home-sources img');
      await page.waitForFunction(() =>
        [...document.querySelectorAll('.search-home-sources img')].every((img) => img.complete),
      );
      const icons = await images.evaluateAll((nodes) =>
        nodes.map((node) => ({
          loaded: node.naturalWidth > 0,
          width: node.getBoundingClientRect().width,
          height: node.getBoundingClientRect().height,
          local: new URL(node.src).origin === window.location.origin,
          alt: node.alt,
        })),
      );
      assert.equal(icons.length, 5);
      icons.forEach((icon) => {
        assert.equal(icon.loaded && icon.local, true, 'each source icon must load without an external icon runtime');
        assert.equal(icon.width, 18);
        assert.equal(icon.height, 18);
        assert.equal(icon.alt, '', 'the adjacent source label already provides the accessible name');
      });
    });
    await t.test('initial loading focuses the search input', async () => {
      assert.equal(await page.getByRole('searchbox').evaluate((input) => document.activeElement === input), true);
    });
    await t.test('unified-search headline uses the search-focus gradient without a redundant eyebrow', async () => {
      assert.equal(await page.getByText('Search, reimagined', { exact: true }).count(), 0);
      assert.equal(
        await page.locator('.search-home-description').textContent(),
        'Adobe expertise, learning, and community—all in one place.',
      );
      const treatment = await page.evaluate(() => {
        const headline = getComputedStyle(document.querySelector('.search-home-hero h1 span'));
        const focus = getComputedStyle(document.querySelector('.search-home-form'), '::before');
        return { gradient: headline.backgroundImage, focus: focus.backgroundImage, clip: headline.backgroundClip };
      });
      assert.notEqual(treatment.gradient, 'none');
      assert.equal(treatment.gradient, treatment.focus);
      assert.equal(treatment.clip, 'text');
    });
    await t.test('search uses an accessible icon-only send control and a leading AI symbol', async () => {
      const submit = page.getByRole('button', { name: 'Search Experience League', exact: true });
      assert.equal(await submit.count(), 1);
      assert.equal((await submit.textContent()).trim(), '');
      const leading = page.locator('.search-home-input-icon');
      assert.equal(await leading.isVisible(), true);
      const input = await page.getByRole('searchbox').boundingBox();
      const icon = await leading.boundingBox();
      assert.ok(icon.x + icon.width <= input.x);
      const bounds = await submit.boundingBox();
      assert.equal(bounds.width, bounds.height);
      assert.ok(bounds.width >= 44, 'the circular control must retain an accessible touch target');
    });
    await t.test('example questions sit immediately below search before the aligned source labels', async () => {
      const formBounds = await page.locator('.search-home-form').boundingBox();
      const exampleBounds = await page.getByRole('group', { name: 'Example searches' }).boundingBox();
      const sources = page.getByRole('list', { name: 'Search sources' });
      const sourceBounds = await sources.boundingBox();
      assert.ok(formBounds.y + formBounds.height <= exampleBounds.y);
      assert.ok(exampleBounds.y + exampleBounds.height <= sourceBounds.y);
      const centers = await sources.locator('li').evaluateAll((items) =>
        items.map((item) => {
          const rect = item.getBoundingClientRect();
          return rect.top + rect.height / 2;
        }),
      );
      assert.ok(Math.max(...centers) - Math.min(...centers) < 1, 'Community must align with all other source labels');
    });
    await t.test(
      'input and submit button remain centered inside one search shell at desktop and mobile widths',
      async () => {
        async function checkAlignment(width) {
          await page.setViewportSize({ width, height: 900 });
          const inputBounds = await page.getByRole('searchbox').boundingBox();
          const buttonBounds = await page
            .getByRole('button', { name: 'Search Experience League', exact: true })
            .boundingBox();
          assert.ok(Math.abs(inputBounds.y + inputBounds.height / 2 - buttonBounds.y - buttonBounds.height / 2) < 1);
          await page.getByRole('searchbox').focus();
          const focus = await page.locator('.search-home-form').evaluate((form) => ({
            border: getComputedStyle(form, '::before').backgroundImage,
            visible: getComputedStyle(form, '::before').opacity,
            width: parseFloat(getComputedStyle(form, '::before').paddingTop),
          }));
          assert.ok(focus.border.includes('linear-gradient'));
          assert.equal(focus.visible, '1');
          assert.ok(focus.width >= 2, 'the gradient shell must retain a visible focus indicator');
        }
        try {
          await checkAlignment(1440);
          await checkAlignment(390);
        } finally {
          await page.setViewportSize({ width: 1440, height: 900 });
        }
      },
    );
    await t.test('browser autofill keeps a white interior instead of a blue rectangle', async () => {
      const session = await page.context().newCDPSession(page);
      await session.send('DOM.enable');
      await session.send('CSS.enable');
      const { root } = await session.send('DOM.getDocument');
      const { nodeId } = await session.send('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: '#search-home-query',
      });
      try {
        await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['autofill'] });
        const fill = await page
          .getByRole('searchbox')
          .evaluate((input) => ({ active: input.matches(':autofill'), shadow: getComputedStyle(input).boxShadow }));
        assert.equal(fill.active, true);
        assert.ok(fill.shadow.includes('rgb(255, 255, 255)') && fill.shadow.includes('inset'));
      } finally {
        await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
        await session.detach();
      }
    });
    await page.getByRole('searchbox').fill('How can I use AEM with the SDK?');
    await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
    await t.test('pending results show an animated accessible loader without a stale count', async () => {
      const loader = page.locator('.search-home-results [role="status"] .search-home-spinner');
      assert.equal(await loader.isVisible(), true);
      assert.notEqual(await loader.evaluate((el) => getComputedStyle(el).animationName), 'none');
      assert.equal(await page.getByRole('tab', { name: /^Search/ }).textContent(), 'Search');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await loader.evaluate((el) => getComputedStyle(el).animationName), 'none');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    });
    release();
    await page.locator('.search-home-result').first().waitFor();
    await t.test('results keep a compact search header and an integrated overview section', async () => {
      const formBounds = await page.locator('.search-home-form').boundingBox();
      const inputBounds = await page.getByRole('searchbox').boundingBox();
      const buttonBounds = await page
        .getByRole('button', { name: 'Search Experience League', exact: true })
        .boundingBox();
      assert.ok(formBounds.width <= 760, 'the result search shell must not stretch across the full page');
      assert.ok(formBounds.x + formBounds.width - buttonBounds.x - buttonBounds.width < 14);
      assert.ok(Math.abs(inputBounds.y + inputBounds.height / 2 - buttonBounds.y - buttonBounds.height / 2) < 1);
      const overview = await page.locator('.search-home-overview').evaluate((section) => ({
        background: getComputedStyle(section).backgroundColor,
        border: getComputedStyle(section).borderLeftWidth,
        radius: getComputedStyle(section).borderRadius,
      }));
      assert.equal(overview.background, 'rgba(0, 0, 0, 0)');
      assert.equal(overview.border, '0px');
      assert.equal(overview.radius, '0px');
      assert.equal(await page.getByRole('heading', { name: 'AI Overview', exact: true }).isVisible(), true);
    });
    await t.test('results occupy one column and clamp long titles and snippets on desktop and mobile', async () => {
      async function checkLayout(width) {
        await page.setViewportSize({ width, height: 900 });
        const geometry = await page.locator('.search-home-results').evaluate((host) => {
          const rows = [...host.querySelectorAll('.search-home-result')].map((row) => row.getBoundingClientRect());
          const row = host.querySelector('.search-home-result');
          return {
            stacked: rows.every((rect, index) => !index || rect.top >= rows[index - 1].bottom),
            titleLines: getComputedStyle(row.querySelector('.search-home-item-title')).webkitLineClamp,
            titleWeight: getComputedStyle(row.querySelector('.search-home-item-title')).fontWeight,
            snippetLines: getComputedStyle(row.querySelector('p')).webkitLineClamp,
            height: rows[0].height,
            overflow: document.documentElement.scrollWidth > window.innerWidth,
          };
        });
        assert.equal(geometry.stacked, true);
        assert.equal(geometry.titleLines, '2');
        assert.equal(geometry.titleWeight, '700');
        assert.equal(geometry.snippetLines, '2');
        assert.ok(geometry.height < 240, `result height was ${geometry.height}`);
        assert.equal(geometry.overflow, false);
      }
      await checkLayout(1440);
      await checkLayout(390);
      await page.setViewportSize({ width: 1440, height: 900 });
    });
    await t.test('only verified query-matched entities receive restrained emphasis', async () => {
      const row = page.locator('.search-home-result').first();
      const terms = await row.locator('.search-home-match').allTextContents();
      assert.deepEqual(terms, ['AEM', 'SDK']);
      assert.equal(
        await row.locator('.search-home-item-title .search-home-match').count(),
        0,
        'prefer snippet emphasis because result titles are already bold',
      );
      assert.deepEqual(await row.locator('p strong').allTextContents(), ['AEM', 'SDK']);
      const weights = await row.locator('p').evaluate((node) => ({
        snippet: Number(getComputedStyle(node).fontWeight),
        match: Number(getComputedStyle(node.querySelector('strong')).fontWeight),
        background: getComputedStyle(node.querySelector('strong')).backgroundColor,
      }));
      assert.ok(weights.match > weights.snippet, 'matched entities must be visibly bolder than the snippet');
      assert.equal(weights.background, 'rgba(0, 0, 0, 0)');
      assert.equal(await row.locator('mark').count(), 0, 'yellow blocks should not distract from the result');
      assert.equal(await page.locator('.search-home-result').nth(2).locator('.search-home-match').count(), 0);
      assert.deepEqual(
        await page.locator('.search-home-result').nth(1).locator('p .search-home-match').allTextContents(),
        ['AEM'],
        'AEM is verified by the returned Experience Manager product, not by arbitrary query words',
      );
      assert.deepEqual(
        await page.locator('.search-home-result').nth(4).locator('.search-home-item-title strong').allTextContents(),
        ['AEM'],
        'a title-only entity still receives emphasis',
      );
    });
    await t.test('the first result starts directly after the scope note without inherited hub gutters', async () => {
      async function checkLayout(width) {
        await page.setViewportSize({ width, height: 900 });
        const bounds = await page.evaluate(() => {
          const scope = document
            .querySelector('.search-home-search-panel > .search-home-scope')
            .getBoundingClientRect();
          const meta = document.querySelector('.search-home-result-meta').getBoundingClientRect();
          const panel = document.querySelector('.search-home-search-panel').getBoundingClientRect();
          const result = document.querySelector('.search-home-result').getBoundingClientRect();
          return { gap: meta.top - scope.bottom, left: result.left - panel.left, right: panel.right - result.right };
        });
        assert.ok(bounds.gap >= 8 && bounds.gap <= 24, `scope-to-first-result gap is ${bounds.gap}px at ${width}px`);
        assert.ok(Math.abs(bounds.left) < 1 && Math.abs(bounds.right) < 1, 'results must align with their filters');
      }
      await checkLayout(1440);
      await checkLayout(390);
      await page.setViewportSize({ width: 1440, height: 900 });
    });
    await t.test(
      'snippets remove Markdown while preserving readable links and code, with mockup metadata',
      async () => {
        const row = page.locator('.search-home-result').nth(1);
        const copy = await row.locator('p').textContent();
        assert.ok(copy.includes('Configure AEM and Client<Widget>.'));
        assert.ok(copy.includes('const product_id = "AEM";'));
        assert.ok(copy.includes('Client<Result>'));
        assert.ok(copy.includes('Option Value SDK enabled'));
        assert.ok(copy.includes('Old settings Use & learn.'));
        assert.ok(copy.includes('Status ready') && !copy.includes('+---'));
        assert.ok(
          !copy.includes('https://example.com') && !copy.includes('```') && !copy.includes('**') && !copy.includes('|'),
        );
        const meta = row.locator('.search-home-result-meta');
        assert.equal(await meta.getByText('Documentation', { exact: true }).isVisible(), true);
        assert.equal(await meta.getByText('Experience Manager', { exact: true }).isVisible(), true);
        assert.equal(await meta.getByText('Beginner', { exact: true }).isVisible(), true);
      },
    );
    await t.test(
      'counts reflect all retrieved items and the loaded community page, not five-result pagination',
      async () => {
        assert.equal(await page.getByRole('tab', { name: /^Search/ }).textContent(), 'Search6');
        assert.equal(await page.getByRole('tab', { name: /^Videos/ }).textContent(), 'Videos2');
        assert.equal(await page.getByRole('tab', { name: /^Community/ }).textContent(), 'Community5+');
      },
    );
    await t.test('one desktop filter action opens grouped facets without pushing results', async () => {
      const result = page.locator('.search-home-result').first();
      const offsetFromFilters = (element) =>
        element.getBoundingClientRect().top - document.querySelector('.search-home-refine').getBoundingClientRect().top;
      const before = await result.evaluate(offsetFromFilters);
      await page.getByRole('button', { name: /^All filters/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Filter results' });
      assert.equal(await sheet.isVisible(), true);
      const regions = await sheet.evaluate((dialog) => {
        const bounds = dialog.getBoundingClientRect();
        return ['h2', '.search-home-filter-sheet-actions button:last-child'].map((selector) => {
          const rect = dialog.querySelector(selector).getBoundingClientRect();
          return { x: rect.x - bounds.x, y: rect.y - bounds.y, width: rect.width, height: rect.height };
        });
      });
      const screenshot = await sheet.screenshot();
      const paintedPixels = await page.evaluate(
        async ({ png, areas }) => {
          const image = new Image();
          image.src = `data:image/png;base64,${png}`;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d');
          context.drawImage(image, 0, 0);
          return areas.map((area) => {
            const { data } = context.getImageData(
              Math.floor(area.x),
              Math.floor(area.y),
              Math.floor(area.width),
              Math.floor(area.height),
            );
            let count = 0;
            for (let index = 0; index < data.length; index += 4) {
              if (data[index] < 100 && data[index + 1] < 100 && data[index + 2] < 100 && data[index + 3] > 0)
                count += 1;
            }
            return count;
          });
        },
        { png: screenshot.toString('base64'), areas: regions },
      );
      assert.ok(
        paintedPixels.every((count) => count > 20),
        `the filter title and Show results must paint above the facet background: ${paintedPixels}`,
      );
      assert.equal(
        await sheet.locator('.search-home-filter-sheet-body').evaluate((body) => body.scrollWidth <= body.clientWidth),
        true,
        'the sheet must not inherit a sidebar border that creates horizontal scrolling',
      );
      await page.locator('.fs-filter-group[data-filter-type="feature"] .fs-filter-group-header').click();
      const after = await result.evaluate(offsetFromFilters);
      assert.ok(Math.abs(after - before) < 1, `filter choices shifted the result by ${after - before}px`);
      await page.getByRole('checkbox', { name: /^Alpha/ }).check();
      assert.equal(await page.getByRole('tab', { name: /^Search/ }).textContent(), 'Search3');
      assert.equal(await page.getByRole('tab', { name: /^Videos/ }).textContent(), 'Videos1');
      await page.locator('.fs-filter-group[data-filter-type="level"] .fs-filter-group-header').click();
      assert.equal(
        await page
          .locator('.fs-filter-group[data-filter-type="feature"] .fs-filter-group-header')
          .getAttribute('aria-expanded'),
        'false',
      );
      assert.equal(await page.getByRole('checkbox', { name: /^Beginner/ }).isVisible(), true);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.search-home-refine-toggle').getAttribute('aria-label'), 'All filters (1)');
      assert.equal(await page.getByRole('button', { name: /^Feature: Alpha/ }).isVisible(), true);
      await page.getByRole('button', { name: /^Feature: Alpha/ }).click();
      assert.equal(await page.getByRole('tab', { name: /^Search/ }).textContent(), 'Search6');
    });
    await t.test('mobile filters use one modal bottom sheet and retain choices on desktop', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('button', { name: /^All filters/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Filter results' });
      assert.equal(await sheet.isVisible(), true);
      await sheet.locator('.fs-filter-group[data-filter-type="feature"] .fs-filter-group-header').click();
      await sheet.getByRole('checkbox', { name: /^Alpha/ }).check();
      await sheet.getByRole('button', { name: 'Show results', exact: true }).click();
      assert.equal(await sheet.isVisible(), false);
      assert.equal(await page.getByRole('button', { name: /^Feature: Alpha/ }).isVisible(), true);
      await page.setViewportSize({ width: 1440, height: 900 });
      assert.equal(await page.getByRole('tab', { name: /^Search/ }).textContent(), 'Search3');
      await page.getByRole('button', { name: /^Feature: Alpha/ }).click();
    });
    await t.test('quick facets share filter state without duplicate selected chips or mobile overflow', async () => {
      const quick = page.getByRole('group', { name: 'Quick filters' });
      assert.equal(await quick.count(), 1);
      assert.equal(await quick.getByRole('button').count(), 4);
      const labels = await quick
        .getByRole('button')
        .evaluateAll((buttons) => buttons.map((button) => button.firstChild.textContent));
      assert.equal(new Set(labels).size, labels.length, 'common facets must not repeat a label across groups');
      const alpha = quick.getByRole('button', { name: /^Feature: Alpha/ });
      const before = await alpha.boundingBox();
      const all = await page.locator('.search-home-refine-toggle').boundingBox();
      assert.equal(before.height, all.height, 'quick filters and All filters must have equal heights');
      assert.ok(Math.abs(before.y + before.height / 2 - all.y - all.height / 2) < 1);
      await alpha.click();
      assert.equal(await alpha.getAttribute('aria-pressed'), 'true');
      assert.equal(await page.getByRole('tab', { name: /^Search/ }).textContent(), 'Search3');
      assert.equal(await page.getByRole('button', { name: 'Remove filter: Alpha' }).count(), 0);
      assert.equal(await alpha.evaluate((button) => document.activeElement === button), true);
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      await alpha.click();
      assert.equal(await alpha.getAttribute('aria-pressed'), 'false');
      await page.setViewportSize({ width: 1440, height: 900 });
    });
    await t.test('filter hover matches example pills without losing the selected state', async () => {
      const all = page.getByRole('button', { name: /^All filters/ });
      const alpha = page.getByRole('button', { name: /^Feature: Alpha/ });
      async function checkHover(button) {
        await button.hover();
        const style = await button.evaluate((node) => {
          const css = getComputedStyle(node);
          return { background: css.backgroundColor, border: css.borderTopColor };
        });
        assert.deepEqual(style, exampleHover);
      }
      await checkHover(all);
      await checkHover(alpha);
      await alpha.click();
      await page.mouse.move(0, 0);
      const selected = await alpha.evaluate((node) => ({
        background: getComputedStyle(node).backgroundColor,
        color: getComputedStyle(node).color,
      }));
      await checkHover(alpha);
      assert.equal(await alpha.getAttribute('aria-pressed'), 'true');
      assert.equal(await alpha.evaluate((node) => getComputedStyle(node).color), selected.color);
      await page.mouse.move(0, 0);
      assert.equal(await alpha.evaluate((node) => getComputedStyle(node).backgroundColor), selected.background);
      await alpha.click();
      assert.equal(await alpha.getAttribute('aria-pressed'), 'false');
    });
    await t.test('video quick filters use video facets and counts and restore document suggestions', async () => {
      await page.getByRole('tab', { name: /^Videos/ }).click();
      const quick = page.getByRole('group', { name: 'Quick filters' });
      assert.equal(await quick.getByRole('button', { name: 'Feature: Alpha (1)', exact: true }).count(), 1);
      assert.equal(await quick.getByRole('button', { name: 'Topic: Video production (1)', exact: true }).count(), 1);
      assert.equal(await quick.getByRole('button', { name: /^Topic: Implementation/ }).count(), 0);
      await quick.getByRole('button', { name: /^Topic: Video production/ }).click();
      assert.equal(await page.locator('.search-home-video:visible').count(), 1);
      await quick.getByRole('button', { name: /^Topic: Video production/ }).click();
      await page.getByRole('tab', { name: /^Search/ }).click();
      assert.equal(await quick.getByRole('button', { name: 'Feature: Alpha (3)', exact: true }).count(), 1);
    });
    await t.test('video rows show real poster previews and load the player only on request', async () => {
      await page.getByRole('tab', { name: /^Videos/ }).click();
      assert.equal(await page.locator('.search-home-video-panel iframe').count(), 0);
      const preview = page.getByRole('button', { name: 'Preview AEM SDK video' });
      assert.equal(await preview.locator('img').getAttribute('src'), 'https://video.tv.adobe.com/v/1?format=jpeg');
      const bounds = await preview.boundingBox();
      assert.ok(Math.abs(bounds.width / bounds.height - 16 / 9) < 0.1);
      assert.equal(await page.getByText('3:00', { exact: true }).isVisible(), true);
      await preview.click();
      const modal = page.getByRole('dialog', { name: 'AEM SDK video' });
      assert.equal(await modal.isVisible(), true);
      const frame = modal.getByTitle('AEM SDK video', { exact: true });
      assert.equal(new URL(await frame.getAttribute('src')).searchParams.get('t'), '125');
      const normalBounds = await modal.boundingBox();
      assert.ok(normalBounds.width >= 800);
      await modal.getByRole('button', { name: 'Maximize video' }).click();
      assert.ok((await modal.boundingBox()).width > normalBounds.width);
      assert.equal(await frame.count(), 1, 'maximizing must preserve the player');
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(
        await modal.evaluate((dialog) => dialog.scrollHeight <= dialog.clientHeight),
        true,
        'maximized mobile playback must fit without scrolling inside the dialog',
      );
      await page.setViewportSize({ width: 1440, height: 900 });
      assert.equal(await page.getByText('Relevant chapters', { exact: true }).isVisible(), true);
      releaseCourses();
      await page.waitForFunction(
        () => document.querySelector('.search-home-course-items')?.getAttribute('aria-busy') === 'false',
      );
      assert.equal(
        await page.getByTitle('AEM SDK video', { exact: true }).count(),
        1,
        'a later course response must not reset the playing video',
      );
      await page.keyboard.press('Escape');
      assert.equal(await page.getByTitle('AEM SDK video', { exact: true }).count(), 0);
      assert.equal(await preview.evaluate((el) => el === document.activeElement), true);
      await page.getByRole('button', { name: 'Play AEM SDK video from 2:05' }).click();
      assert.equal(await modal.isVisible(), true);
      await modal.getByRole('button', { name: 'Close video' }).click();
      assert.equal(await preview.locator('img').count(), 1);
    });
    await t.test('chapters use one inline label and clickable ranges, not a repeated timing sentence', async () => {
      const chapters = page.locator('.search-home-video-chapters').first();
      const label = chapters.getByText('Relevant chapters', { exact: true });
      assert.equal(await label.count(), 1);
      const pill = chapters.getByRole('button', { name: 'Play AEM SDK video from 2:05' });
      assert.equal(await pill.textContent(), '2:05–2:13');
      const labelBounds = await label.boundingBox();
      const pillBounds = await pill.boundingBox();
      assert.ok(Math.abs(labelBounds.y + labelBounds.height / 2 - pillBounds.y - pillBounds.height / 2) < 1);
      assert.equal(await page.getByText('Relevant chapter: 2:05', { exact: true }).count(), 0);
    });
    await t.test('interactive pills share rounded geometry including extra active filters', async () => {
      await page.getByRole('tab', { name: /^Search/ }).click();
      const all = page.getByRole('button', { name: /^All filters/ });
      assert.equal(await all.locator('img[alt=""]').count(), 1, 'All filters needs a decorative filter icon');
      await all.click();
      const sheet = page.getByRole('dialog', { name: 'Filter results' });
      await sheet.locator('.fs-filter-group[data-filter-type="topic"] .fs-filter-group-header').click();
      await sheet.getByRole('checkbox', { name: /^SDK/ }).check();
      await page.keyboard.press('Escape');
      const extra = page.locator('.search-home-filter-chips .fs-active-filter-tag').filter({ hasText: 'SDK' });
      assert.equal(await extra.isVisible(), true);
      assert.equal(
        await extra.evaluate((node) => {
          const style = getComputedStyle(node);
          return (
            parseFloat(style.height) === 32 &&
            parseFloat(style.borderRadius) >= 16 &&
            style.fontSize === '12px' &&
            style.fontWeight === '400'
          );
        }),
        true,
        'filters added from the sheet must also be compact, regular-weight rounded pills',
      );
      await extra.hover();
      const activeHover = await extra.evaluate((node) => {
        const css = getComputedStyle(node);
        return { background: css.backgroundColor, border: css.borderTopColor };
      });
      assert.deepEqual(activeHover, exampleHover, 'additional selected pills need the same hover treatment');
      const disabled = page.getByRole('button', { name: /^Feature: Beta/ });
      assert.equal(await disabled.isDisabled(), true);
      const resting = await disabled.evaluate((node) => {
        const css = getComputedStyle(node);
        return { background: css.backgroundColor, border: css.borderTopColor };
      });
      await disabled.hover();
      assert.deepEqual(
        await disabled.evaluate((node) => {
          const css = getComputedStyle(node);
          return { background: css.backgroundColor, border: css.borderTopColor };
        }),
        resting,
        'disabled suggestions must not acquire an actionable hover treatment',
      );
      await extra.getByRole('button', { name: 'Remove filter: SDK' }).click();
      await page.getByRole('tab', { name: /^Videos/ }).click();
      const selectors = [
        '.search-home-refine-toggle',
        '.search-home-quick-filters button',
        '.search-home-video-chapters button',
      ];
      await Promise.all(
        selectors.map(async (selector) => {
          const styles = await page
            .locator(selector)
            .first()
            .evaluate((node) => {
              const style = getComputedStyle(node);
              return {
                radius: parseFloat(style.borderRadius),
                height: parseFloat(style.height),
                fontSize: style.fontSize,
                weight: style.fontWeight,
              };
            });
          const chapter = selector.includes('chapters');
          assert.equal(styles.height, chapter ? 44 : 32, `${selector} must use its approved size`);
          if (!chapter) {
            assert.equal(styles.fontSize, '12px');
            assert.equal(styles.weight, '400');
          }
          assert.ok(styles.radius >= styles.height / 2, `${selector} must be fully rounded`);
        }),
      );
      await page.getByRole('tab', { name: /^Search/ }).click();
    });
    await t.test(
      'course details use authored duration and module links without inventing missing metadata',
      async () => {
        const course = page.locator('.search-home-course-card').first();
        await course.getByRole('link').focus();
        releaseCourseDetails();
        await course.getByText('1 hour 20 minutes', { exact: true }).waitFor();
        assert.equal(await course.getByText('2 modules', { exact: true }).count(), 1);
        assert.equal(
          await course.getByRole('link').getAttribute('href'),
          'https://experienceleague.adobe.com/en/courses/aem-sdk-current',
          'an unavailable duplicate URL must resolve to its working recommended alternative',
        );
        assert.equal(await course.locator('.search-home-course-details-error').count(), 0);
        assert.equal(
          await course.locator('.search-home-course-details').textContent(),
          'Beginner · 1 hour 20 minutes · 2 modules',
        );
        assert.equal(await course.getByText('Beginner', { exact: true }).count(), 1, 'level must not repeat as a tag');
        assert.equal(
          await course.getByRole('link').evaluate((node) => document.activeElement === node),
          true,
          'background course enrichment must preserve the focused course link',
        );
        assert.equal(
          await page.locator('.search-home-course-card').nth(1).locator('.search-home-course-details').textContent(),
          'Advanced',
        );
      },
    );
    await t.test(
      'video and course cards show factual tags and short descriptions without converter metadata',
      async () => {
        const video = page.locator('.search-home-video').first();
        assert.deepEqual(await video.locator('.search-home-resource-tags span').allTextContents(), [
          'Experience Manager',
          'Alpha',
          'Beginner',
        ]);
        const description = video.locator('.search-home-resource-description');
        assert.equal(await description.textContent(), 'Configure the SDK for your application.');
        assert.equal(await description.evaluate((node) => getComputedStyle(node).webkitLineClamp), '2');
        assert.deepEqual(
          await page.locator('.search-home-video').nth(1).locator('.search-home-resource-tags span').allTextContents(),
          ['Beta', 'Video production'],
        );
        assert.equal(
          await page.locator('.search-home-course-card').nth(1).locator('.search-home-resource-tags').count(),
          0,
        );
        const course = page.locator('.search-home-course-card').first();
        assert.deepEqual(await course.locator('.search-home-resource-tags span').allTextContents(), [
          'Experience Manager',
          'Beta',
        ]);
        assert.equal(
          await course.locator('.search-home-resource-description').textContent(),
          'Learn the authored SDK workflow.',
        );
        assert.ok(!(await course.textContent()).includes('modified-time'));
        assert.ok(!(await course.textContent()).includes('private-table'));
      },
    );
    await t.test('course art labels are centered without centering the course title', async () => {
      const cards = page.locator('.search-home-course-card');
      assert.equal(
        await cards
          .first()
          .getByRole('link')
          .evaluate((node) => getComputedStyle(node).textAlign),
        'left',
      );
      assert.equal(
        await cards
          .first()
          .locator('.search-home-course-art')
          .evaluate((node) => getComputedStyle(node).justifyContent),
        'center',
      );
      assert.equal(
        await cards
          .nth(1)
          .locator('.search-home-course-art')
          .evaluate((node) => getComputedStyle(node).backgroundColor),
        'rgb(234, 223, 207)',
        'the authored Advanced fallback must also select the Advanced palette',
      );
    });
    await t.test('course rail stays anchored and content headings have compact spacing across tabs', async () => {
      const gap = await page.evaluate(
        () =>
          document.querySelector('.search-home-overview-title').getBoundingClientRect().top -
          document.querySelector('.search-home-form').getBoundingClientRect().bottom,
      );
      assert.ok(gap >= 8 && gap <= 24, `search-to-overview gap is ${gap}px`);
      const offsets = [];
      async function measure(name) {
        await page.getByRole('tab', { name }).click();
        const bounds = await page.evaluate(() => {
          const tabs = document.querySelector('.search-home-tabs').getBoundingClientRect();
          const rail = document.querySelector('.search-home-courses').getBoundingClientRect();
          const panel = [...document.querySelectorAll('[role="tabpanel"]')].find((node) => !node.hidden);
          const heading = panel.querySelector('h2');
          const refine = document.querySelector('.search-home-refine');
          const start = refine.hidden ? tabs.bottom : refine.getBoundingClientRect().bottom;
          return {
            railGap: rail.top - tabs.bottom,
            headingGap: heading ? heading.getBoundingClientRect().top - start : null,
          };
        });
        offsets.push(bounds.railGap);
        assert.ok(bounds.railGap >= 12 && bounds.railGap <= 20, `course gap is ${bounds.railGap}px`);
        if (bounds.headingGap !== null)
          assert.ok(bounds.headingGap >= 0 && bounds.headingGap <= 20, `heading gap is ${bounds.headingGap}px`);
      }
      await measure(/^Search/);
      await measure(/^Videos/);
      await measure(/^Community/);
      await measure(/^Known issues/);
      assert.ok(Math.max(...offsets) - Math.min(...offsets) < 1, 'changing tabs must not move the course rail');
      await page.getByRole('tab', { name: /^Search/ }).click();
    });
    await t.test('community rows show compact plain-text excerpts without fabricated accepted answers', async () => {
      await page.getByRole('tab', { name: /^Community/ }).click();
      const row = page.locator('.search-home-community-panel .search-home-resource').first();
      assert.equal(await row.getByText('Solved', { exact: true }).isVisible(), true);
      assert.equal(await row.getByText('Adobe Experience Platform', { exact: true }).isVisible(), true);
      assert.equal(await row.getByText('Aug 2023', { exact: true }).isVisible(), true);
      const excerpt = row.locator('.search-home-community-excerpt');
      assert.equal(await excerpt.locator('p').evaluate((el) => getComputedStyle(el).webkitLineClamp), '3');
      assert.ok(!(await excerpt.textContent()).includes('<p>'));
      assert.ok((await excerpt.textContent()).includes('A verified answer about the AEM SDK & its APIs.'));
      assert.equal(
        await row.getByRole('link', { name: 'Read answer' }).getAttribute('href'),
        'https://experienceleaguecommunities.adobe.com/topic/0?postid=5#post5',
      );
      assert.equal(await row.getByText('Accepted answer', { exact: true }).count(), 0);
      await page.getByRole('button', { name: 'Load more' }).click();
      await page.getByRole('link', { name: 'Last discussion' }).waitFor();
      assert.equal(await page.getByRole('tab', { name: /^Community/ }).textContent(), 'Community6');
    });
    await t.test('community credits verified solvers with distinct solution and contributor likes', async () => {
      const row = page.locator('.search-home-community').first();
      assert.ok((await row.textContent()).includes('Solved by Robin'));
      assert.equal(await row.getByText('Community Advisor', { exact: true }).isVisible(), true);
      assert.equal(await row.getByLabel('3 solution likes', { exact: true }).isVisible(), true);
      assert.ok((await row.textContent()).includes('42 likes received'));
      assert.equal(await row.locator('.search-home-community-excerpt .search-home-community-credit').count(), 1);
      assert.equal(
        await page
          .locator('.search-home-community')
          .nth(1)
          .getByText(/Solved by/)
          .count(),
        0,
      );
      assert.equal(
        await page.getByText('Some contributor details could not be loaded.', { exact: true }).isVisible(),
        true,
      );
      assert.ok(
        (await page.locator('.search-home-community-panel').textContent()).includes('How can I use AEM with the SDK?'),
      );
    });
    await t.test(
      'Community has distinct solved, question, and post cards without redundant source labels',
      async () => {
        const rows = page.locator('.search-home-community');
        const solved = rows.nth(0).locator('.search-home-community-excerpt');
        const post = rows.nth(1).locator('.search-home-community-excerpt');
        const question = rows.nth(3).locator('.search-home-community-excerpt');
        assert.equal(
          await rows.locator('.search-home-community-meta').getByText('Community', { exact: true }).count(),
          0,
        );
        assert.equal(await rows.nth(1).getByText('Post', { exact: true }).isVisible(), true);
        assert.equal(await rows.nth(3).getByText('Question', { exact: true }).isVisible(), true);
        const colors = await Promise.all(
          [solved, post, question].map((card) => card.evaluate((el) => getComputedStyle(el).backgroundColor)),
        );
        assert.equal(new Set(colors).size, 3);
        assert.ok((await post.textContent()).includes('Posted by Alex'));
        assert.equal(await post.getByText('Contributor', { exact: true }).isVisible(), true);
        assert.ok((await question.textContent()).includes('Asked by Ari'));
      },
    );
    await t.test(
      'one query-scoped course rail stays prominent on every tab and Known issues is an honest placeholder',
      async () => {
        const rail = page.getByRole('complementary', { name: 'Recommended courses' });
        async function checkTab(name) {
          await page.getByRole('tab', { name }).click();
          assert.equal(await rail.getByRole('link', { name: 'AEM SDK fundamentals' }).isVisible(), true);
          assert.equal(await page.getByRole('heading', { name: 'Go from knowing to doing.', exact: true }).count(), 1);
          assert.equal(await rail.locator('.search-home-course-card .search-home-course-art').count(), 2);
        }
        await checkTab(/^Search/);
        await page.getByRole('button', { name: /^All filters/ }).click();
        await page.locator('.fs-filter-group[data-filter-type="feature"] .fs-filter-group-header').click();
        await page.getByRole('checkbox', { name: /^Alpha/ }).check();
        await page
          .getByRole('dialog', { name: 'Filter results' })
          .getByRole('button', { name: 'Show results' })
          .click();
        await checkTab(/^Videos/);
        await checkTab(/^Community/);
        await checkTab(/^Known issues/);
        assert.equal(await page.getByRole('tabpanel', { name: 'Known issues' }).getByRole('heading').count(), 0);
        assert.equal(await page.getByText(/Known issues search is not connected yet/).isVisible(), true);
        assert.equal(
          await page
            .getByRole('tab', { name: /^Known issues/ })
            .getByText('0', { exact: true })
            .count(),
          0,
        );
        assert.equal(new URL(page.url()).searchParams.get('tab'), 'known-issues');
        await page.goBack();
        assert.equal(await page.getByRole('tabpanel', { name: 'Community' }).isVisible(), true);
        await page.goForward();
        assert.equal(await page.getByRole('tabpanel', { name: 'Known issues' }).isVisible(), true);
        await page.getByRole('tab', { name: /^Known issues/ }).focus();
        await page.keyboard.press('ArrowRight');
        assert.equal(await page.getByRole('tabpanel', { name: 'Search' }).isVisible(), true);
        await page.keyboard.press('ArrowLeft');
        assert.equal(await page.getByRole('tabpanel', { name: 'Known issues' }).isVisible(), true);
        await page.setViewportSize({ width: 390, height: 844 });
        const railBounds = await rail.boundingBox();
        const panelBounds = await page.getByRole('tabpanel', { name: 'Known issues' }).boundingBox();
        assert.ok(
          railBounds.y + railBounds.height <= panelBounds.y,
          'mobile recommendations must precede active tab content',
        );
        await page.setViewportSize({ width: 320, height: 740 });
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          true,
          'all four tabs must fit without making the mobile page scroll horizontally',
        );
        await page.setViewportSize({ width: 1440, height: 900 });
        await checkTab(/^Search/);
        await page.getByRole('button', { name: /^Feature: Alpha/ }).click();
      },
    );
    await t.test('course illustration colors follow difficulty rather than result position', async () => {
      const levels = [['Intermediate'], ['Beginner'], [' beginner '], ['Advanced'], [], ['Beginner', 'Advanced']];
      const routeCourses = (route) =>
        route.fulfill({
          json: {
            requestId: 'palette',
            retrievedChunkCount: 6,
            items: levels.map((level, index) => ({
              id: `palette${index}`,
              url: `https://experienceleague.adobe.com/en/courses/palette-${index}`,
              title: `Course ${index}`,
              facets: { level },
            })),
          },
        });
      await page.route('**/api/search/courses', routeCourses);
      const routeDetails = (route) =>
        route.fulfill({ contentType: 'text/html', body: '<div class="course-breakdown"></div>' });
      await page.route('**/en/courses/palette-*', routeDetails);
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/fixture?q=AEM`);
        await page.evaluate(async () => {
          const { default: decorate } = await import(
            new URL('/blocks/search-home/search-home.js', window.location.origin).href
          );
          await decorate(document.querySelector('#block'));
        });
        await page.locator('.search-home-course-card').nth(5).waitFor();
        const colors = await page
          .locator('.search-home-course-art')
          .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundColor));
        assert.equal(
          colors[1],
          colors[2],
          'Beginner colors must stay identical regardless of position or label casing',
        );
        assert.equal(new Set(colors.slice(0, 4)).size, 3, 'the three difficulty levels need distinct colors');
        assert.equal(colors[4], colors[5], 'unknown and mixed levels must use a neutral treatment');
        assert.ok(!colors.slice(0, 4).includes(colors[4]), 'a missing difficulty must not look like Beginner');
      } finally {
        await page.unroute('**/api/search/courses', routeCourses);
        await page.unroute('**/en/courses/palette-*', routeDetails);
      }
    });
    await t.test('failed course detail lookups preserve recommendations with an explicit notice', async () => {
      const failedCourse = (route) => route.fulfill({ status: 503, body: 'Unavailable' });
      await page.route('**/en/courses/aem-development', failedCourse);
      await page.goto(`http://127.0.0.1:${server.address().port}/fixture?q=AEM`);
      await page.evaluate(async () => {
        const { default: decorate } = await import(
          new URL('/blocks/search-home/search-home.js', window.location.origin).href
        );
        await decorate(document.querySelector('#block'));
      });
      const course = page.locator('.search-home-course-card').nth(1);
      await course.getByText('Course details are temporarily unavailable.', { exact: true }).waitFor();
      assert.equal(await course.getByRole('link', { name: 'AEM development', exact: true }).isVisible(), true);
      assert.equal(await page.locator('.search-home-result').count(), 5);
      await page.unroute('**/en/courses/aem-development', failedCourse);
    });
    await t.test('video suggestions recover after removing a restored document-only filter', async () => {
      await page.goto(`http://127.0.0.1:${server.address().port}/fixture?q=AEM&feature=Alpha&topic=SDK&tab=videos`);
      await page.evaluate(async () => {
        const { default: decorate } = await import(
          new URL('/blocks/search-home/search-home.js', window.location.origin).href
        );
        await decorate(document.querySelector('#block'));
      });
      await page.getByText('No matching videos in the retrieved results.', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Remove filter: SDK' }).click();
      await page.getByRole('button', { name: 'Feature: Alpha (1)', exact: true }).waitFor();
      assert.equal(await page.locator('.search-home-video').count(), 1);
    });
    await t.test('restored facets update counts and video rows after initial retrieval', async () => {
      await page.goto(`http://127.0.0.1:${server.address().port}/fixture?q=AEM&feature=Alpha&tab=videos`);
      await page.evaluate(async () => {
        const { default: decorate } = await import(
          new URL('/blocks/search-home/search-home.js', window.location.origin).href
        );
        await decorate(document.querySelector('#block'));
      });
      await page.locator('.search-home-video').first().waitFor();
      assert.equal(await page.getByRole('tab', { name: /^Search/ }).textContent(), 'Search3');
      assert.equal(await page.getByRole('tab', { name: /^Videos/ }).textContent(), 'Videos1');
      assert.equal(await page.locator('.search-home-video').count(), 1);
    });
    await t.test('filters mounted initially on mobile keep the sheet open while selecting a facet', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`http://127.0.0.1:${server.address().port}/fixture?q=AEM`);
      await page.evaluate(async () => {
        const { default: decorate } = await import(
          new URL('/blocks/search-home/search-home.js', window.location.origin).href
        );
        await decorate(document.querySelector('#block'));
      });
      await page.locator('.search-home-result').first().waitFor();
      await page.getByRole('button', { name: /^All filters/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Filter results' });
      await sheet.locator('.fs-filter-group[data-filter-type="feature"] .fs-filter-group-header').click();
      assert.equal(await sheet.isVisible(), true);
      await sheet.getByRole('checkbox', { name: /^Alpha/ }).check();
      await page.keyboard.press('Escape');
      assert.equal(await sheet.isVisible(), false);
      assert.equal(await page.getByRole('button', { name: /^Feature: Alpha/ }).isVisible(), true);
      await page.setViewportSize({ width: 1440, height: 900 });
    });
    await t.test('example questions start a search and collapse the landing hero', async () => {
      await page.goto(`http://127.0.0.1:${server.address().port}/fixture`);
      await page.evaluate(async () => {
        const { default: decorate } = await import(
          new URL('/blocks/search-home/search-home.js', window.location.origin).href
        );
        await decorate(document.querySelector('#block'));
      });
      const hero = page.locator('.search-home-hero');
      const idle = await hero.boundingBox();
      await page.getByRole('button', { name: 'How do I set up Web SDK?', exact: true }).click();
      await page.locator('.search-home-result').first().waitFor();
      assert.equal(new URL(page.url()).searchParams.get('q'), 'How do I set up Web SDK?');
      assert.equal(await page.getByRole('searchbox').inputValue(), 'How do I set up Web SDK?');
      assert.equal(
        await page.getByRole('heading', { name: 'Unified search. Intelligent answers.' }).isVisible(),
        false,
      );
      assert.ok((await hero.boundingBox()).height < idle.height / 2);
      await page.getByRole('tab', { name: /^Videos/ }).click();
      await page.getByRole('button', { name: 'Preview AEM SDK video' }).click();
      const videoDialog = page.getByRole('dialog', { name: 'AEM SDK video', exact: true });
      assert.equal(await videoDialog.locator('iframe').count(), 1);
      await page.goBack();
      assert.equal(await videoDialog.isVisible(), false, 'history navigation must stop and close video playback');
      assert.equal(await videoDialog.locator('iframe').count(), 0);
      await page.goBack();
      assert.equal(await page.getByRole('heading', { name: 'Unified search. Intelligent answers.' }).isVisible(), true);
      assert.equal(
        await page.getByRole('searchbox').evaluate((searchbox) => document.activeElement === searchbox),
        true,
        'closing a video through navigation must restore focus to the visible search input',
      );
    });
    await t.test('entity phrases take precedence and partial-word query matches stay unaccented', async () => {
      async function emphasisFor(query) {
        await page.goto(`http://127.0.0.1:${server.address().port}/fixture?q=${encodeURIComponent(query)}`);
        await page.evaluate(async () => {
          const { default: decorate } = await import(
            new URL('/blocks/search-home/search-home.js', window.location.origin).href
          );
          await decorate(document.querySelector('#block'));
        });
        await page.locator('.search-home-result').first().waitFor();
        return page.locator('.search-home-result').first().locator('.search-home-match').allTextContents();
      }
      assert.deepEqual(await emphasisFor('AEM SDK helps'), ['AEM SDK', 'AEM']);
      assert.deepEqual(await emphasisFor('AEM SDKs'), ['AEM']);
    });
    await t.test('autofocus waits for EDS section visibility and preserves a user-selected control', async () => {
      async function decorateHiddenSection() {
        await page.goto(`http://127.0.0.1:${server.address().port}/fixture`);
        await page.evaluate(async () => {
          const block = document.querySelector('#block');
          const section = document.createElement('div');
          section.className = 'section';
          section.dataset.sectionStatus = 'loading';
          section.style.display = 'none';
          block.before(section);
          section.append(block);
          const other = document.createElement('button');
          other.id = 'other-control';
          other.textContent = 'Other control';
          document.body.append(other);
          const { default: decorate } = await import(
            new URL('/blocks/search-home/search-home.js', window.location.origin).href
          );
          await decorate(block);
        });
      }
      async function showSection() {
        await page.evaluate(() => {
          const section = document.querySelector('.section');
          section.dataset.sectionStatus = 'loaded';
          section.style.display = '';
        });
      }
      await decorateHiddenSection();
      await showSection();
      assert.equal(
        await page.getByRole('searchbox').evaluate((input) => document.activeElement === input),
        true,
        'the input must focus when EDS reveals the decorated section',
      );
      await decorateHiddenSection();
      await page.getByRole('button', { name: 'Other control' }).focus();
      await showSection();
      assert.equal(
        await page
          .getByRole('button', { name: 'Other control' })
          .evaluate((button) => document.activeElement === button),
        true,
      );
    });
  } finally {
    release();
    releaseCourses();
    await browser.close();
    server.close();
    await once(server, 'close');
  }
});

test('homepage displays paginated results and visible stacked category panels', { timeout: 20000 }, async (t) => {
  const app = express();
  app.get('/fixture', (req, res) =>
    res.send(
      '<!doctype html><html lang="en"><head><link rel="stylesheet" href="/blocks/search-home/search-home.css"></head><body><main><div id="block" class="search-home"></div></main></body></html>',
    ),
  );
  app.use(express.static(process.cwd()));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    let communityAttempts = 0;
    let laterPageAttempts = 0;
    await page.addInitScript(() => {
      window.hlx = { DO_NOT_LOAD_PAGE: true };
    });
    await page.route('**/scripts/brand-concierge/brand-concierge.js', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: `export async function mountBrandConciergeInline(host) {
          host.innerHTML = '<div class="bc-inline-mount">AI overview</div>';
          if (!document.querySelector('.bc-trigger')) {
            const trigger = document.createElement('button');
            trigger.className = 'bc-trigger';
            document.body.append(trigger);
          }
        }
        export async function resetBrandConciergeSearchConversation() {
          if (window.pauseSearchReset) await new Promise((resolve) => { window.resumeSearchReset = resolve; });
        }
        export async function submitBrandConciergeQuery() {}
        export async function openBrandConcierge() {}
        export function subscribeBrandConciergeEvents(listener) { window.emitSearchEvent = listener; return () => {}; }`,
      }),
    );
    await page.route('**/api/search/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      const request = route.request().postDataJSON();
      if (pathname.endsWith('/community') && request.query === 'retry') {
        communityAttempts += 1;
        if (communityAttempts === 1) {
          await route.fulfill({ status: 503, json: { error: { code: 'UPSTREAM_UNAVAILABLE' } } });
          return;
        }
      }
      if (pathname.endsWith('/community') && request.query === 'retry later' && request.page === 2) {
        laterPageAttempts += 1;
        if (laterPageAttempts === 1) {
          await route.fulfill({ status: 503, json: { error: { code: 'UPSTREAM_UNAVAILABLE' } } });
          return;
        }
        await route.fulfill({
          json: {
            requestId: 'id',
            items: [{ id: 'later', url: 'https://experienceleaguecommunities.adobe.com/later', title: 'Later result' }],
            page: 2,
            mayHaveMore: false,
          },
        });
        return;
      }
      if (pathname.endsWith('/results') && request.query === 'failure') {
        await route.fulfill({ status: 503, json: { error: { code: 'UPSTREAM_UNAVAILABLE' } } });
        return;
      }
      if (pathname.endsWith('/courses')) {
        await route.fulfill({ status: 503, json: { error: { code: 'UPSTREAM_UNAVAILABLE' } } });
        return;
      }
      if (pathname.endsWith('/results') && request.query === 'slow')
        await new Promise((resolve) => {
          setTimeout(resolve, 2500);
        });
      if (pathname.endsWith('/results'))
        await new Promise((resolve) => {
          setTimeout(resolve, 100);
        });
      const result = pathname.endsWith('/results')
        ? {
            requestId: 'id',
            query: 'AEM',
            locale: 'en',
            retrievedChunkCount: 6,
            videoStatus: 'available',
            items: Array.from({ length: 6 }, (_, index) => ({
              id: String(index),
              url: `https://experienceleague.adobe.com/en/docs/${index}`,
              title: request.query === 'untitled' && index === 0 ? '' : `AEM result ${index}`,
              description: 'AEM guide',
              facets: {
                feature: [index < 3 ? 'Alpha' : 'Beta'],
                subfeature: [index < 3 ? 'Alpha one' : 'Beta one'],
                level: [],
                topic: [],
              },
            })),
            videos: [
              {
                id: 'video',
                title: 'Video result',
                videoUrl: 'https://video.tv.adobe.com/v/1',
                facets: { feature: ['Alpha'] },
                segments: [{ startSeconds: 125, endSeconds: 133 }],
              },
            ],
          }
        : {
            requestId: 'id',
            items: [
              { id: 'topic', url: 'https://experienceleaguecommunities.adobe.com/topic', title: 'Community result' },
            ],
            page: 1,
            mayHaveMore: request.query === 'retry later',
          };
      await route.fulfill({ json: result });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/fixture`);
    await page.evaluate(async () => {
      const { default: decorate } = await import(
        new URL('/blocks/search-home/search-home.js', window.location.origin).href
      );
      await decorate(document.querySelector('#block'));
    });
    assert.equal(await page.getByRole('searchbox').count(), 1);
    await page.getByRole('searchbox').fill('AEM');
    await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
    await page.getByText('AEM result 0').waitFor();
    assert.equal(await page.getByText(/AEM result [0-9]/).count(), 5);
    assert.equal(await page.getByRole('link', { name: 'AEM result 0' }).locator('.search-home-match').count(), 0);
    assert.equal(await page.getByText('Courses are temporarily unavailable.').isVisible(), true);
    const historyLength = await page.evaluate(() => window.history.length);
    await page.getByRole('tab', { name: /^Search\b/ }).click();
    assert.equal(await page.evaluate(() => window.history.length), historyLength);
    await page.getByRole('tab', { name: /videos/i }).click();
    assert.equal(await page.getByText('Video result').isVisible(), true);
    assert.equal(await page.getByText('Relevant chapters', { exact: true }).isVisible(), true);
    assert.equal(await page.getByRole('tabpanel', { name: 'Videos' }).isVisible(), true);
    await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
    await page.getByRole('tab', { name: /videos/i }).click();
    assert.equal(await page.getByText('Video result').isVisible(), true);
    await page.getByRole('tab', { name: /community/i }).click();
    assert.equal(await page.getByRole('link', { name: 'Community result' }).isVisible(), true);
    assert.equal(await page.getByRole('tabpanel', { name: 'Community' }).isVisible(), true);
    await page.getByRole('tab', { name: /known issues/i }).click();
    assert.equal(await page.getByText(/Known issues search is not connected yet/).isVisible(), true);
    await page.getByRole('searchbox').fill('failure');
    await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
    await page.waitForURL(/q=failure/);
    await page.getByRole('tab', { name: /videos/i }).click();
    await page.getByText('Video search is temporarily unavailable.').waitFor({ timeout: 5000 });
    await page.getByRole('searchbox').fill('retry');
    await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
    await page.getByRole('tab', { name: /community/i }).click();
    await page.getByText('Community could not be loaded. Please try again.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Retry community' }).count(), 1);
    await page.getByRole('button', { name: 'Retry community' }).click();
    await page.getByRole('link', { name: 'Community result' }).waitFor();
    await page.getByRole('searchbox').fill('retry later');
    await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
    await page.getByRole('tab', { name: /community/i }).click();
    await page.getByRole('button', { name: 'Load more' }).click();
    await page.getByText('Community could not be loaded. Please try again.').waitFor();
    assert.equal(await page.getByRole('link', { name: 'Community result' }).isVisible(), true);
    await page.getByRole('button', { name: 'Retry community' }).click();
    await page.getByRole('link', { name: 'Later result' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Load more' }).count(), 0);

    await page.goto(`http://127.0.0.1:${server.address().port}/fixture`);
    await page.evaluate(async () => {
      const { default: decorate } = await import(
        new URL('/blocks/search-home/search-home.js', window.location.origin).href
      );
      await decorate(document.querySelector('#block'));
    });
    await page.getByRole('searchbox').fill('AEM');
    await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
    await page.getByText('AEM result 0').waitFor();
    await page.waitForURL(/q=AEM/);
    await t.test('Back restores cached videos while the replacement query is pending', async () => {
      await page.getByRole('searchbox').fill('slow');
      await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
      await page.waitForURL(/q=slow/);
      await page.goBack();
      await page.getByText('AEM result 0').waitFor();
      await page.getByRole('tab', { name: /^Videos\b/ }).click();
      await page.getByText('Video result').waitFor({ timeout: 1500 });
      assert.equal(await page.getByText('Loading videos...').count(), 0);
    });
    await page.goBack();
    await page.goBack();
    assert.equal(await page.getByRole('heading', { name: 'Unified search. Intelligent answers.' }).isVisible(), true);
    assert.equal(await page.locator('.bc-trigger').isVisible(), false);
    assert.equal(await page.getByRole('tabpanel', { name: 'Search' }).isVisible(), false);
    assert.equal(await page.getByRole('searchbox').inputValue(), '');
    await page.goForward();
    await page.getByText('AEM result 0').waitFor();
    assert.equal(await page.getByRole('searchbox').inputValue(), 'AEM');

    await page.goto(`http://127.0.0.1:${server.address().port}/fixture?q=AEM&subfeature=Beta%20one`);
    await page.evaluate(async () => {
      const { default: decorate } = await import(
        new URL('/blocks/search-home/search-home.js', window.location.origin).href
      );
      await decorate(document.querySelector('#block'));
    });
    await page.getByText('AEM result 0').waitFor();
    assert.equal(new URL(page.url()).searchParams.has('subfeature'), false);

    await page.goto(`http://127.0.0.1:${server.address().port}/fixture?q=slow`);
    await page.evaluate(() => {
      import(new URL('/blocks/search-home/search-home.js', window.location.origin).href)
        .then(({ default: decorate }) => decorate(document.querySelector('#block')))
        .catch((error) => {
          throw error;
        });
    });
    await page.getByRole('searchbox').waitFor();
    assert.equal(await page.getByRole('searchbox').inputValue(), 'slow');
    await page.getByRole('searchbox').fill('AEM');
    await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
    await page.getByText('AEM result 0').waitFor({ timeout: 1500 });
    await page.getByRole('button', { name: /^All filters/ }).click();
    await page.locator('.fs-filter-group[data-filter-type="feature"] .fs-filter-group-header').click();
    await page.getByRole('checkbox', { name: /Alpha/ }).check();
    await page.getByText('AEM result 0').waitFor();
    assert.equal(await page.getByText(/AEM result [0-9]/).count(), 3);
    await page.locator('.fs-filter-group[data-filter-type="subfeature"] .fs-filter-group-header').click();
    await page.getByRole('checkbox', { name: /Alpha one/ }).check();
    await page.locator('.fs-filter-group[data-filter-type="feature"] .fs-filter-group-header').click();
    await page.getByRole('checkbox', { name: /^Alpha \(/ }).uncheck();
    await page.waitForFunction(() => !new URL(window.location.href).searchParams.has('subfeature'));
    await page.getByText('AEM result 3').waitFor();
    await page.getByRole('checkbox', { name: /^Alpha \(/ }).check();
    await page.getByRole('dialog', { name: 'Filter results' }).getByRole('button', { name: 'Show results' }).click();
    await page.getByRole('tab', { name: /^Videos\b/ }).click();
    assert.equal(await page.getByRole('button', { name: /^All filters/ }).isVisible(), true);
    assert.equal(await page.getByText('Video result').isVisible(), true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: /^All filters/ }).click();
    await page
      .getByRole('dialog', { name: 'Filter results' })
      .locator('.fs-filter-group[data-filter-type="feature"] .fs-filter-group-header')
      .click();
    await page.getByRole('checkbox', { name: /^Alpha \(/ }).uncheck();
    await page.getByRole('checkbox', { name: /^Beta \(/ }).check();
    await page
      .getByRole('dialog', { name: 'Filter results' })
      .getByRole('button', { name: 'Show results', exact: true })
      .click();
    await page.getByText('No matching videos in the retrieved results.').waitFor();
    await page.getByRole('tab', { name: /^Community\b/ }).click();
    assert.equal(
      await page.getByRole('button', { name: /^All filters/ }).isVisible(),
      false,
      JSON.stringify(
        await page.locator('.search-home-refine').evaluate((el) => ({
          hidden: el.hidden,
          tab: document.querySelector('[role="tab"][aria-selected="true"]')?.textContent,
          url: window.location.href,
        })),
      ),
    );
    assert.equal(await page.getByText(/Community discussions for .*Cortex filters do not apply/).isVisible(), true);
    await page.getByRole('searchbox').fill('untitled');
    await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
    await page.getByRole('link', { name: 'https://experienceleague.adobe.com/en/docs/0' }).waitFor();
    assert.equal(await page.locator('.search-home-result').getByText('Untitled').count(), 0);
    await page.evaluate(() => {
      window.pauseSearchReset = true;
    });
    await page.getByRole('searchbox').fill('new query');
    await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
    await page.waitForFunction(() => typeof window.resumeSearchReset === 'function');
    await page.evaluate(() => window.emitSearchEvent({ eventType: 'query:submitted' }));
    assert.equal(await page.getByRole('button', { name: 'Reopen conversation' }).isVisible(), false);
    await page.evaluate(() => window.resumeSearchReset());
    await t.test('martech=off skips Concierge without disabling search results', async () => {
      await page.goto(`http://127.0.0.1:${server.address().port}/fixture?martech=off`);
      await page.evaluate(async () => {
        const { default: decorate } = await import(
          new URL('/blocks/search-home/search-home.js', window.location.origin).href
        );
        await decorate(document.querySelector('#block'));
      });
      await page.getByRole('searchbox').fill('AEM');
      await page.getByRole('button', { name: 'Search Experience League', exact: true }).click();
      await page.getByText('AEM result 0').waitFor();
      assert.match(await page.locator('.search-home-ai-status').textContent(), /disabled.*martech=off/);
      assert.equal(await page.locator('.bc-inline-mount').count(), 0);
      assert.equal(await page.locator('.search-home-ai-status.is-loading').count(), 0);
    });
  } finally {
    await browser.close();
    server.close();
    await once(server, 'close');
  }
});
