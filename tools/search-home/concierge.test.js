import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';

const searchHomeUrl = process.env.SEARCH_HOME_URL || 'http://127.0.0.1:3001/?martech=off';

test('the feature flag replaces the English homepage with the search experience', { timeout: 30000 }, async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.route(searchHomeUrl, async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        '</head>',
        '<meta name="feature-flags" content="search-home"></head>',
      );
      await route.fulfill({ response, body });
    });
    await page.goto(searchHomeUrl);
    await page.getByRole('searchbox', { name: 'Search Experience League' }).waitFor({ timeout: 15000 });
    assert.equal(await page.getByRole('searchbox', { name: 'Search Experience League' }).count(), 1);
    const ordinaryPage = await browser.newPage();
    await ordinaryPage.goto(searchHomeUrl);
    await ordinaryPage.locator('body.appear').waitFor();
    assert.equal(await ordinaryPage.locator('.search-home').count(), 0);
  } finally {
    await browser.close();
  }
});

test(
  'one Concierge mount moves from inline to the drawer and rejects an unacknowledged submission',
  { timeout: 20_000 },
  async () => {
    const browser = await chromium.launch({ channel: 'chrome', headless: true });

    try {
      const page = await browser.newPage();
      await page.route('https://**/*', (route) => {
        if (route.request().resourceType() === 'script') {
          return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
        }
        return route.continue();
      });
      await page.addInitScript(() => {
        window.searchGateEvents = [];
        window.searchGateBootstrapCount = 0;
        window.searchGateBootstrapNamespaces = [];
        window.searchGateClearCount = 0;
        window.searchGateSuppressAck = false;
        window.adobe = {
          concierge: {
            bootstrap(options) {
              window.searchGateBootstrapCount += 1;
              window.searchGateBootstrapNamespaces.push(options.stylingConfigurations.metadata.namespace);
              const mount = document.querySelector(options.selector);
              const history = document.createElement('div');
              history.className = 'chat-history';
              const input = document.createElement('textarea');
              input.className = 'chat-input--input';
              const submit = document.createElement('button');
              submit.className = 'submit-button';
              submit.addEventListener('click', () => {
                if (window.searchGateSuppressAck) return;
                window.searchGateHasHistory = true;
                history.append(document.createElement('p'));
                options.onEvent({ eventType: 'query:submitted' });
                options.onEvent({
                  eventType: 'response:started',
                  data: { conversationId: 'search-gate-conversation' },
                });
                options.onEvent({
                  eventType: 'response:completed',
                  data: { conversationId: 'search-gate-conversation' },
                });
              });
              mount.replaceChildren(history, input, submit);
              window.searchGateOnEvent = options.onEvent;
            },
            clearHistory() {
              window.searchGateClearCount += 1;
              if (!window.searchGateHasHistory) return;
              window.searchGateHasHistory = false;
              window.searchGateOnEvent({ eventType: 'history:cleared' });
            },
            clearAllSessions() {
              localStorage.removeItem('bc_chat_transcript_unrelated');
              window.searchGateOnEvent({ eventType: 'history:cleared' });
            },
          },
        };
        window.alloyBC = () => Promise.resolve();
      });
      const response = await page.goto(searchHomeUrl);
      assert.ok(response?.ok(), `Search home did not load: ${response?.status()}`);

      const result = await page.evaluate(async () => {
        const wrapperPath = new URL('/scripts/brand-concierge/brand-concierge.js', window.location.origin).href;
        const wrapper = await import(wrapperPath);
        const flag = document.createElement('meta');
        flag.name = 'feature-flags';
        flag.content = 'search-home';
        document.head.append(flag);
        await wrapper.initBrandConcierge();
        const unsubscribe = wrapper.subscribeBrandConciergeEvents((event) => {
          window.searchGateEvents.push(event);
        });
        const host = document.createElement('div');
        host.className = 'search-home-concierge';
        document.body.append(host);
        await wrapper.mountBrandConciergeInline(host);
        window.searchGateOriginalMount = document.querySelector('#brand-concierge-mount');
        await wrapper.resetBrandConciergeSearchConversation();
        await wrapper.submitBrandConciergeQuery('How do I use content fragments?');
        await wrapper.openBrandConcierge({
          query: 'Can I reuse those fragments?',
          returnFocusTo: host,
        });
        const relocated =
          window.searchGateOriginalMount === document.querySelector('#brand-concierge-mount') &&
          window.searchGateOriginalMount.closest('#bc-dialog') !== null;
        await wrapper.mountBrandConciergeInline(host);
        const drawerClosedForNewSearch =
          !document.querySelector('#bc-dialog').open && host.contains(window.searchGateOriginalMount);
        localStorage.setItem('bc_chat_transcript_unrelated', 'preserve');
        await wrapper.resetBrandConciergeSearchConversation();
        const unrelatedTranscript = localStorage.getItem('bc_chat_transcript_unrelated');
        const searchNamespaces = window.searchGateBootstrapNamespaces;
        await wrapper.submitBrandConciergeQuery('Another search question');
        await wrapper.openBrandConcierge();
        const cleared = new Promise((resolve) => {
          const stop = wrapper.subscribeBrandConciergeEvents((event) => {
            if (event.eventType === 'history:cleared') {
              stop();
              resolve();
            }
          });
        });
        document.querySelector('#bc-dialog .exl-dialog-header-clear').click();
        await cleared;
        const unrelatedAfterDrawerClear = localStorage.getItem('bc_chat_transcript_unrelated');
        window.searchGateSuppressAck = true;
        let rejectedWithoutAck = false;
        try {
          await wrapper.submitBrandConciergeQuery('This submission will not be acknowledged');
        } catch {
          rejectedWithoutAck = true;
        }
        window.searchGateOnEvent({ eventType: 'query:submitted' });
        window.searchGateSuppressAck = false;
        let rejectedAfterAmbiguousAck = false;
        try {
          await wrapper.submitBrandConciergeQuery('Another question');
        } catch {
          rejectedAfterAmbiguousAck = true;
        }
        unsubscribe();
        return {
          relocated,
          drawerClosedForNewSearch,
          bootstrapCount: window.searchGateBootstrapCount,
          clearCount: window.searchGateClearCount,
          searchNamespaces,
          unrelatedTranscript,
          unrelatedAfterDrawerClear,
          eventTypes: window.searchGateEvents.map((event) => event.eventType),
          rejectedWithoutAck,
          rejectedAfterAmbiguousAck,
        };
      });

      assert.equal(result.relocated, true, 'the original mount should move into the existing drawer');
      assert.equal(result.drawerClosedForNewSearch, true, 'a new search must close the drawer before moving its mount');
      assert.equal(result.unrelatedAfterDrawerClear, 'preserve', 'drawer clear must preserve unrelated transcripts');
      assert.equal(result.bootstrapCount, 3, 'each nonempty reset should bootstrap the client again');
      assert.equal(result.clearCount, 3, 'drawer clear must use the current-session reset');
      assert.deepEqual(result.searchNamespaces, ['exl-bc-search-home', 'exl-bc-search-home', 'exl-bc-search-home']);
      assert.equal(result.unrelatedTranscript, 'preserve', 'reset must preserve unrelated transcripts');
      assert.deepEqual(result.eventTypes, [
        'query:submitted',
        'response:started',
        'response:completed',
        'query:submitted',
        'response:started',
        'response:completed',
        'history:cleared',
        'query:submitted',
        'response:started',
        'response:completed',
        'history:cleared',
      ]);
      assert.equal(result.rejectedWithoutAck, true, 'missing SDK acknowledgement must reject');
      assert.equal(result.rejectedAfterAmbiguousAck, true, 'a late acknowledgement must not validate a new query');
    } finally {
      await browser.close();
    }
  },
);

test('ordinary Concierge pages can open the drawer with a query', { timeout: 20_000 }, async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });

  try {
    const page = await browser.newPage();
    await page.route('https://**/*', (route) => {
      if (route.request().resourceType() === 'script') {
        return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
      }
      return route.continue();
    });
    await page.addInitScript(() => {
      window.searchGateSubmitted = [];
      window.adobe = {
        concierge: {
          bootstrap(options) {
            const mount = document.querySelector(options.selector);
            const input = document.createElement('textarea');
            input.className = 'chat-input--input';
            const button = document.createElement('button');
            button.className = 'submit-button';
            button.addEventListener('click', () => {
              window.searchGateSubmitted.push(input.value);
              options.onEvent({ eventType: 'query:submitted' });
            });
            mount.replaceChildren(input, button);
          },
        },
      };
      window.alloyBC = () => Promise.resolve();
    });
    const response = await page.goto(searchHomeUrl);
    assert.ok(response?.ok(), `Search home did not load: ${response?.status()}`);

    const submitted = await page.evaluate(async () => {
      const wrapperPath = new URL('/scripts/brand-concierge/brand-concierge.js', window.location.origin).href;
      const wrapper = await import(wrapperPath);
      await wrapper.initBrandConcierge();
      await wrapper.openBrandConcierge({ query: 'Existing drawer query' });
      return window.searchGateSubmitted;
    });
    assert.deepEqual(submitted, ['Existing drawer query']);
  } finally {
    await browser.close();
  }
});
