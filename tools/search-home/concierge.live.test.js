import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';

const enabled = process.env.RUN_LIVE_CONCIERGE === '1';
const searchHomeUrl = process.env.SEARCH_HOME_URL || 'http://127.0.0.1:3418/?martech=off';

async function waitForCompletedResponses(page, count, diagnostics) {
  try {
    await page.waitForFunction(
      (required) =>
        window.searchGateEvents.filter((event) => event.eventType === 'response:completed').length >= required,
      count,
      { timeout: 15_000 },
    );
  } catch {
    const state = await page.evaluate(() => ({
      eventTypes: window.searchGateEvents.map((event) => event.eventType),
      historyItems: document.querySelector('#brand-concierge-mount .chat-history')?.children.length || 0,
      hasInput: Boolean(document.querySelector('#brand-concierge-mount .chat-input--input')),
    }));
    throw new Error(
      `Brand Concierge completion timeout: ${JSON.stringify({
        ...state,
        ...diagnostics,
      })}`,
    );
  }
}

async function verifyViewport(browser, viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const providerResponseStatuses = [];
  const failedProviderRequests = [];
  page.on('response', (response) => {
    const request = response.request();
    if (
      new URL(response.url()).hostname !== new URL(searchHomeUrl).hostname &&
      ['fetch', 'xhr'].includes(request.resourceType())
    ) {
      if (response.status() >= 400) {
        const headers = response.headers();
        const allowedOrigin = headers['access-control-allow-origin'];
        let corsAllowOrigin = 'other';
        if (allowedOrigin === new URL(searchHomeUrl).origin) corsAllowOrigin = 'exact';
        else if (allowedOrigin === '*') corsAllowOrigin = 'wildcard';
        providerResponseStatuses.push({
          host: new URL(response.url()).hostname,
          endpoint: new URL(response.url()).pathname.split('/').at(-1),
          method: request.method(),
          status: response.status(),
          contentType: response.headers()['content-type'] || 'unknown',
          corsAllowOrigin,
          corsAllowsCredentials: headers['access-control-allow-credentials'] === 'true',
        });
      }
    }
  });
  page.on('requestfailed', (request) => {
    if (
      new URL(request.url()).hostname !== new URL(searchHomeUrl).hostname &&
      ['fetch', 'xhr'].includes(request.resourceType())
    ) {
      failedProviderRequests.push({
        host: new URL(request.url()).hostname,
        error: request.failure()?.errorText || 'unknown',
      });
    }
  });
  await page.addInitScript(() => {
    window.searchGateEvents = [];
  });
  const response = await page.goto(searchHomeUrl);
  assert.ok(response?.ok(), `Search home did not load at ${viewport.width}px: ${response?.status()}`);

  await page.evaluate(async () => {
    const wrapperPath = new URL('/scripts/brand-concierge/brand-concierge.js', window.location.origin).href;
    const wrapper = await import(wrapperPath);
    window.searchGateUnsubscribe = wrapper.subscribeBrandConciergeEvents((event) => {
      window.searchGateEvents.push(event);
    });
    window.searchGateWrapper = wrapper;
    await wrapper.initBrandConcierge({ namespace: 'exl-bc-search-home' });
    const host = document.createElement('div');
    host.id = 'search-gate-inline-host';
    host.tabIndex = -1;
    host.style.height = '560px';
    document.body.append(host);
    await wrapper.mountBrandConciergeInline(host);
    window.searchGateOriginalMount = document.querySelector('#brand-concierge-mount');
  });

  await page.locator('#brand-concierge-mount .chat-input--input').waitFor();
  await page.evaluate(() =>
    window.searchGateWrapper.submitBrandConciergeQuery('How do I use content fragments in AEM?'),
  );
  const diagnostics = {
    providerResponseStatuses,
    failedProviderRequests,
  };
  await waitForCompletedResponses(page, 1, diagnostics);
  await page.waitForFunction(() => document.querySelector('#brand-concierge-mount .chat-history')?.children.length > 0);

  const initialHistoryCount = await page
    .locator('#brand-concierge-mount .chat-history')
    .evaluate((history) => history.children.length);
  assert.ok(initialHistoryCount > 0, 'the initial response should remain in the live history');

  await page.evaluate(() =>
    window.searchGateWrapper.openBrandConcierge({
      query: 'Can I reuse those fragments across pages?',
      returnFocusTo: document.getElementById('search-gate-inline-host'),
    }),
  );
  await waitForCompletedResponses(page, 2, diagnostics);

  const continuity = await page.evaluate(() => {
    const completedIds = window.searchGateEvents
      .filter((event) => event.eventType === 'response:completed')
      .map((event) => event.conversationId);
    const mount = document.querySelector('#brand-concierge-mount');
    return {
      sameConversation: Boolean(completedIds[0]) && completedIds[0] === completedIds[1],
      oneMount: document.querySelectorAll('#brand-concierge-mount').length === 1,
      sameMountInDrawer: mount === window.searchGateOriginalMount && mount.closest('#bc-dialog') !== null,
      querySubmissions: window.searchGateEvents.filter((event) => event.eventType === 'query:submitted').length,
      historyCount: mount.querySelector('.chat-history')?.children.length || 0,
    };
  });
  assert.equal(continuity.sameConversation, true, 'the follow-up should retain its conversation');
  assert.equal(continuity.oneMount, true, 'the client must not be duplicated');
  assert.equal(continuity.sameMountInDrawer, true, 'the same client should move into the drawer');
  assert.equal(continuity.querySubmissions, 2, 'only the initial query and follow-up should be sent');
  assert.ok(continuity.historyCount > initialHistoryCount, 'the follow-up should extend live history');

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('bc-dialog')?.open);
  await page.waitForFunction(() => document.activeElement?.id === 'search-gate-inline-host');
  await page.evaluate(() => window.searchGateWrapper.openBrandConcierge());
  await page.waitForFunction(() => document.getElementById('bc-dialog')?.open);
  assert.equal(
    await page.evaluate(() => window.searchGateEvents.filter((event) => event.eventType === 'query:submitted').length),
    2,
    'reopening must not resubmit the initial query',
  );
  assert.equal(
    await page
      .locator('#brand-concierge-mount .chat-history')
      .evaluate((history, count) => history.children.length >= count, initialHistoryCount),
    true,
    'close and reopen should preserve the initial answer',
  );

  const resetResult = await page.evaluate(async () => {
    const sentinelId = 'search-gate-unrelated';
    const sentinelKey = `bc_chat_transcript_${sentinelId}`;
    const metadataKey = 'bc_chat_metadata';
    const metadata = JSON.parse(localStorage.getItem(metadataKey) || '{"sessionIds":[]}');
    metadata.sessionIds.push(sentinelId);
    localStorage.setItem(sentinelKey, JSON.stringify({ sessionId: sentinelId, messages: [] }));
    localStorage.setItem(metadataKey, JSON.stringify(metadata));
    const originalConversationId = window.searchGateEvents.find(
      (event) => event.eventType === 'response:completed',
    )?.conversationId;
    await window.searchGateWrapper.resetBrandConciergeSearchConversation();
    return {
      originalConversationId,
      unrelatedTranscriptPreserved: localStorage.getItem(sentinelKey) !== null,
      unrelatedMetadataPreserved: JSON.parse(localStorage.getItem(metadataKey) || '{}').sessionIds?.includes(
        sentinelId,
      ),
    };
  });
  assert.equal(resetResult.unrelatedTranscriptPreserved, true, 'reset must preserve another transcript');
  assert.equal(resetResult.unrelatedMetadataPreserved, true, 'reset must preserve another session in metadata');
  await page.evaluate(() => window.searchGateWrapper.submitBrandConciergeQuery('What is an AEM content fragment?'));
  await waitForCompletedResponses(page, 3, diagnostics);
  const newConversationIsDistinct = await page.evaluate(
    (previousId) =>
      window.searchGateEvents.filter((event) => event.eventType === 'response:completed').at(-1)?.conversationId !==
      previousId,
    resetResult.originalConversationId,
  );
  assert.equal(newConversationIsDistinct, true, 'a new search must start a new conversation');

  await page.evaluate(() => window.searchGateUnsubscribe());
  await context.close();
}

test(
  'real Brand Concierge retains one conversation through inline, drawer, and mobile reuse',
  { skip: !enabled, timeout: 180_000 },
  async () => {
    const browser = await chromium.launch({ channel: 'chrome', headless: true });

    try {
      await verifyViewport(browser, { width: 1280, height: 900 });
      await verifyViewport(browser, { width: 390, height: 844 });
    } finally {
      await browser.close();
    }
  },
);
