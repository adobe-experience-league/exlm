// eslint-disable-next-line import/no-cycle
import { getConfig, getPathDetails, isHomePage } from '../scripts.js';
import { loadScript, decorateIcon } from '../lib-franklin.js';
import { openDrawer } from '../dialog/dialog.js';
import isFeatureEnabled from '../utils/feature-flag-utils.js';
import {
  BRAND_CONCIERGE_SEARCH_NAMESPACE,
  loadBrandConciergeConfig,
  getBrandConciergeDatastreamId,
  getBrandConciergePublicConfig,
  SUPPORTED_LOCALES,
} from './brand-concierge-config.js';
import {
  applyBcEntryChrome,
  BC_ENTRY_EXPERIENCES,
  resetBcEntryVariant,
  resolveBcEntryExperience,
  setOnExperienceApplied,
  syncHeaderBcReady,
} from './brand-concierge-entry-target.js';
import { pushBcWidgetImpressionEvent, pushBcInteractionEvent } from '../analytics/lib-analytics.js';

// Separate alloy instance avoids conflicting with the Launch-owned window.alloy.
const ALLOY_INSTANCE_NAME = 'alloyBC';
const MOUNT_SELECTOR = '#brand-concierge-mount';
const DIALOG_ID = 'bc-dialog';
const TRIGGER_ID = 'bc-trigger';
const BC_CONTINUE_PARAM = 'bc-continue';
const BOTTOM_ASK_BAR_ID = 'bc-bottom-ask-bar';
const HEADER_CLEAR_ID = 'bc-header-clear';
const PANEL_DISCLAIMER_ID = 'bc-panel-disclaimer';

/** Pixels from the bottom of `.chat-history` treated as “at bottom”. */
const SCROLL_BOTTOM_THRESHOLD = 32;
/** Space between the last chat message and the message input when scrolled to bottom. */
const CHAT_HISTORY_BOTTOM_GAP = 16;

/** Mutations inside these regions should not re-run question pinning / scroll alignment. */
const PIN_IGNORE_SELECTOR =
  '.citations-accordion, .citations-section, .citations-source-item, .citations-link, .bc-response-footer, .prompt-suggestions-container';

/** How long to hold scroll position after a new question (BC may auto-scroll to bottom). */
const SCROLL_AFTER_SUGGESTION_PIN_MS = 3500;
/** Retry cadence (ms) for re-applying scroll position while BC settles its DOM after a query. */
const SCROLL_PIN_RETRY_DELAYS_MS = [16, 50, 120, 250, 500, 1000, 1800];

const SUGGESTION_CLICK_SELECTOR =
  '.bc-prompt-suggestion-button, .bc-prompt-pill-button, .prompt-suggestions-container button, .widget-options-container button';

/** BC `onEvent` types — see the Brand Concierge event callback reference. */
const BC_EVENT_PROMPT_CLICKED = 'promptSuggestion:clicked';
const BC_EVENT_QUERY_SUBMITTED = 'query:submitted';
const BC_EVENT_RESPONSE_STARTED = 'response:started';
const BC_EVENT_RESPONSE_COMPLETED = 'response:completed';
const BC_EVENT_HISTORY_CLEARED = 'history:cleared';
const BC_SEARCH_ACK_TIMEOUT_MS = 8000;

const SCROLL_EVENT_TYPES = new Set([BC_EVENT_PROMPT_CLICKED, BC_EVENT_QUERY_SUBMITTED, BC_EVENT_RESPONSE_STARTED]);

/** Brand Concierge web client transcript keys (see ChatTranscriptStorage in bc main.js). */
const BC_STORAGE_TRANSCRIPT_PREFIX = 'bc_chat_transcript_';
const BC_STORAGE_METADATA_KEY = 'bc_chat_metadata';

/** Persists the bottom ask bar's expanded/hidden state across page navigations and tabs. */
const BC_STORAGE_BOTTOM_BAR_EXPANDED_KEY = 'bc_bottom_bar_expanded';

const PRIVACY_POLICY_URL = 'https://www.adobe.com/privacy/policy.html';
const GENERATIVE_AI_TERMS_URL = 'https://www.adobe.com/legal/licenses-terms/adobe-gen-ai-user-guidelines.html';

const isDev = !['experienceleague.adobe.com'].includes(window.location.hostname);
// eslint-disable-next-line no-console
const log = (...args) => isDev && console.log('[BC]', ...args);
// eslint-disable-next-line no-console
const warn = (...args) => console.warn('[BC]', ...args);
// eslint-disable-next-line no-console
const error = (...args) => console.error('[BC]', ...args);

/**
 * Locale-resolved config (English base + any locale overlay), loaded from published UE JSON.
 * Null until loaded; consumers run only after the load resolves.
 */
let activeConfig = null;
/** Path language backing `activeConfig`; 'en' means no locale overlay is active. */
let activeLang = 'en';

let cssLinkEl = null;
let drawerHandle = null;
let inputLabelIconObserver = null;
let panelDisclaimerObserver = null;
let scrollToBottomWatcher = null;
let scrollAfterSuggestionObserver = null;
let scrollAfterSuggestionTimers = [];
let scrollPinCleanupTimerId = null;
let scrollPinRafId = null;
let scrollPinUserScrollCleanup = null;
let mountInteractionHandler = null;
let mountWithHandler = null;
let keyboardScrollHandler = null;
let keyboardScrollDialog = null;
let impressionObserver = null;
let bottomBarImpressionObserver = null;
let initPromise = null;
let initResolve = null;
let initReject = null;
let initStarted = false;
let drawerReturnFocusTarget = null;
let searchGeneration = 0;
let pendingSearchSubmission = null;
let searchSubmissionAmbiguous = false;
const clientEventListeners = new Set();

function loadBrandConciergeStylesheet() {
  const href = `${window.hlx.codeBasePath}/scripts/brand-concierge/brand-concierge.css`;
  cssLinkEl?.remove();
  cssLinkEl = document.createElement('link');
  cssLinkEl.rel = 'stylesheet';
  cssLinkEl.href = href;

  return new Promise((resolve, reject) => {
    cssLinkEl.addEventListener('load', resolve, { once: true });
    cssLinkEl.addEventListener('error', () => reject(new Error(`Failed to load Brand Concierge stylesheet: ${href}`)), {
      once: true,
    });
    document.head.append(cssLinkEl);
  });
}

/** Real BC conversationId, captured from response:started/response:completed events. */
let bcConversationId = null;
/** Count of chat replies since the start of the conversation, used as bcChatMessageNumber. */
let bcMessageNumber = 0;
/**
 * Whether any message has been submitted since the widget was mounted (for close with/without
 * wording). Deliberately survives a transcript clear (see BC_EVENT_HISTORY_CLEARED handling) so
 * send -> clear -> close is still tracked as "close with message".
 */
let bcHasMessage = false;

/**
 * Resets per-conversation tracking state on a transcript clear. Deliberately does not touch
 * bcHasMessage: it tracks the widget-open session, not the conversation, so send -> clear -> close
 * is still tracked as "close with message".
 */
function resetBcConversationTracking() {
  bcConversationId = null;
  bcMessageNumber = 0;
}

/**
 * Removes persisted BC chat sessions from localStorage (transcript + metadata).
 * @param {{ broad?: boolean }} [options] - If broad, also remove any key containing `bc_chat`.
 */
function clearBrandConciergeTranscriptStorage(options = {}) {
  const { broad = false } = options;
  const toRemove = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (
      key &&
      (key === BC_STORAGE_METADATA_KEY ||
        key.startsWith(BC_STORAGE_TRANSCRIPT_PREFIX) ||
        (broad && key.includes('bc_chat')))
    ) {
      toRemove.push(key);
    }
  }
  toRemove.forEach((k) => localStorage.removeItem(k));
}

/**
 * BC hardcodes English copy in its hover tooltips (e.g. the send button's "Send"), which its
 * config `text` map does not cover. For non-default locales, replace the send tooltip's text
 * with the localized send label. No-op for English so BC's own copy is preserved.
 */
function localizeSubmitTooltip(mount) {
  const lang = (activeLang || '').toLowerCase();
  // Keep the SDK's default copy in English and unsupported locales.
  const label = lang !== 'en' && SUPPORTED_LOCALES.has(lang) ? activeConfig?.text?.['input.send.aria'] : null;

  mount.querySelectorAll('.submit-button[aria-describedby]').forEach((btn) => {
    const tip = document.getElementById(btn.getAttribute('aria-describedby'));
    if (!tip) return;
    tip.classList.add('bc-submit-button-tooltip');
    if (label && tip.textContent !== label) tip.textContent = label;
  });
}

/**
 * BC renders inline SVG sparkles in several places; swap them for icons/bc-ask-sparkles.svg.
 */
function patchBcSparkleIcons(mount) {
  if (!mount) return;

  const run = () => {
    const sparkleSrc = `${window.hlx.codeBasePath}/icons/bc-ask-sparkles.svg`;
    const labelSvg = mount.querySelector('label.ai-chat-label svg');
    if (labelSvg) {
      const img = document.createElement('img');
      img.src = sparkleSrc;
      img.alt = '';
      img.width = 20;
      img.height = 20;
      img.setAttribute('aria-hidden', 'true');
      img.className = 'bc-input-label-sparkle';
      labelSvg.replaceWith(img);
    }

    mount
      .querySelectorAll('.bc-card__icon svg, .bc-prompt-pill-button__icon svg, .bc-prompt-suggestion-button__icon svg')
      .forEach((svg) => {
        /* In-chat follow-up suggestions: keep BC’s default icon (do not swap). */
        if (svg.closest('.chat-history') && svg.closest('.bc-prompt-suggestion-button')) {
          return;
        }
        const img = document.createElement('img');
        img.src = sparkleSrc;
        img.alt = '';
        img.setAttribute('aria-hidden', 'true');
        img.className = 'bc-sparkle-img';
        svg.replaceWith(img);
      });

    localizeSubmitTooltip(mount);
  };

  run();
  inputLabelIconObserver?.disconnect();
  inputLabelIconObserver = new MutationObserver(run);
  inputLabelIconObserver.observe(mount, { childList: true, subtree: true });
}

function buildPanelDisclaimer() {
  const copy = activeConfig?.ui?.disclaimer;
  if (!copy) return null;

  const disclaimer = document.createElement('p');
  disclaimer.id = PANEL_DISCLAIMER_ID;
  disclaimer.className = 'bc-panel-disclaimer';

  const privacyLink = document.createElement('a');
  privacyLink.href = PRIVACY_POLICY_URL;
  privacyLink.target = '_blank';
  privacyLink.rel = 'noopener noreferrer';
  privacyLink.textContent = copy.privacyLabel;

  const termsLink = document.createElement('a');
  termsLink.href = GENERATIVE_AI_TERMS_URL;
  termsLink.target = '_blank';
  termsLink.rel = 'noopener noreferrer';
  termsLink.textContent = copy.termsLabel;

  disclaimer.append(
    document.createTextNode(copy.prefix),
    privacyLink,
    document.createTextNode(copy.middle),
    termsLink,
    document.createTextNode(copy.suffix),
  );

  return disclaimer;
}

/**
 * Legal copy below the chat input (drawer + expanded); re-inserts if BC re-renders the panel.
 */
function installPanelDisclaimer(mount) {
  if (!mount) return;
  const inputSection = mount.querySelector('.input-section');
  if (!inputSection || inputSection.querySelector(`#${PANEL_DISCLAIMER_ID}`)) return;
  const disclaimer = buildPanelDisclaimer();
  if (disclaimer) inputSection.append(disclaimer);
}

function watchPanelDisclaimer(mount) {
  installPanelDisclaimer(mount);
  panelDisclaimerObserver?.disconnect();
  panelDisclaimerObserver = new MutationObserver(() => installPanelDisclaimer(mount));
  panelDisclaimerObserver.observe(mount, { childList: true, subtree: true });
}

/**
 * Focus the BC message field once it exists (injected after web client bootstrap).
 */
function focusBcChatInputWhenReady(mount) {
  if (!mount) return;

  let timeoutId;
  let obs;

  const cleanup = () => {
    obs?.disconnect();
    if (timeoutId) window.clearTimeout(timeoutId);
  };

  const tryFocus = () => {
    const input = mount.querySelector('.chat-input--input');
    if (input && document.contains(input) && typeof input.focus === 'function') {
      input.focus({ preventScroll: true });
      cleanup();
      return true;
    }
    return false;
  };

  if (tryFocus()) return;

  obs = new MutationObserver(() => {
    tryFocus();
  });
  obs.observe(mount, { childList: true, subtree: true });
  timeoutId = window.setTimeout(cleanup, 8000);
}

/**
 * Waits for the BC chat input to be mounted.
 * @param {HTMLElement} mount
 * @returns {Promise<HTMLElement>}
 */
function waitForBcChatInput(mount) {
  if (!mount) return Promise.reject(new Error('Brand Concierge mount is unavailable.'));

  return new Promise((resolve, reject) => {
    let timeoutId;
    let obs;

    const cleanup = () => {
      obs?.disconnect();
      if (timeoutId) window.clearTimeout(timeoutId);
    };

    const tryPrepare = () => {
      const input = mount.querySelector('.chat-input--input');
      if (!input || !document.contains(input)) return false;
      cleanup();
      resolve(input);
      return true;
    };

    if (tryPrepare()) return;

    obs = new MutationObserver(() => {
      tryPrepare();
    });
    obs.observe(mount, { childList: true, subtree: true });
    timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error('Brand Concierge chat input did not become available.'));
    }, BC_SEARCH_ACK_TIMEOUT_MS);
  });
}

/**
 * Waits for BC chat input and focuses it.
 * @param {HTMLElement} mount
 * @returns {Promise<void>}
 */
async function prepareBcChatInput(mount) {
  const input = await waitForBcChatInput(mount);
  input.focus?.({ preventScroll: true });
}

function rejectPendingSearchSubmission(reason) {
  if (!pendingSearchSubmission) return;
  searchSubmissionAmbiguous = true;
  window.clearTimeout(pendingSearchSubmission.timeoutId);
  pendingSearchSubmission.reject(reason);
  pendingSearchSubmission = null;
}

function getEventIdentifier(value) {
  return typeof value === 'string' && value.length <= 200 ? value : undefined;
}

/**
 * Publishes only lifecycle metadata; SDK payloads and answer content stay inside the client.
 * @param {object} event
 */
function publishBrandConciergeEvent(event) {
  const normalized = {
    eventType: event.eventType,
    ...(getEventIdentifier(event.data?.conversationId)
      ? { conversationId: getEventIdentifier(event.data.conversationId) }
      : {}),
    ...(getEventIdentifier(event.data?.interactionId)
      ? { interactionId: getEventIdentifier(event.data.interactionId) }
      : {}),
  };
  clientEventListeners.forEach((listener) => {
    try {
      listener(normalized);
    } catch (e) {
      warn('Brand Concierge lifecycle listener failed', e?.message || e);
    }
  });
}

/**
 * Subscribes to sanitized Brand Concierge lifecycle events.
 * @param {(event: {eventType: string, conversationId?: string, interactionId?: string}) => void} listener
 * @returns {() => void}
 */
export function subscribeBrandConciergeEvents(listener) {
  if (typeof listener !== 'function') {
    throw new TypeError('Brand Concierge event listener must be a function.');
  }
  clientEventListeners.add(listener);
  return () => clientEventListeners.delete(listener);
}

/**
 * Mounts the existing Concierge client in a page-owned inline host.
 * @param {HTMLElement} host
 * @returns {Promise<void>}
 */
export async function mountBrandConciergeInline(host) {
  if (!(host instanceof HTMLElement)) {
    throw new TypeError('Brand Concierge inline host must be an HTMLElement.');
  }
  // eslint-disable-next-line no-use-before-define -- initialized below with optional search namespace
  await initBrandConcierge({ namespace: BRAND_CONCIERGE_SEARCH_NAMESPACE });
  // eslint-disable-next-line no-use-before-define -- mount is created by initialization below
  const mount = getBrandConciergeMount();
  if (!mount) throw new Error('Brand Concierge did not create its client mount.');
  if (drawerHandle?.element.open) drawerHandle.element.close();
  host.append(mount);
  mount.classList.add('bc-inline-mount');
}

/**
 * Submits a query and resolves only after the Web Client acknowledges it.
 * @param {string} query
 * @returns {Promise<void>}
 */
export async function submitBrandConciergeQuery(query) {
  const normalizedQuery = typeof query === 'string' ? query.trim() : '';
  if (!normalizedQuery) throw new TypeError('Brand Concierge query must not be empty.');
  if (searchSubmissionAmbiguous) {
    throw new Error('Brand Concierge submission state is uncertain. Reload the page before trying again.');
  }

  // eslint-disable-next-line no-use-before-define -- initialized below with optional search namespace
  await initBrandConcierge({ namespace: BRAND_CONCIERGE_SEARCH_NAMESPACE });
  // eslint-disable-next-line no-use-before-define -- mount is created by initialization below
  const mount = getBrandConciergeMount();
  const input = await waitForBcChatInput(mount);
  const submitButton = mount.querySelector('.submit-button');
  if (!submitButton || typeof submitButton.click !== 'function') {
    throw new Error('Brand Concierge submit button is unavailable.');
  }

  const generation = searchGeneration + 1;
  searchGeneration = generation;
  rejectPendingSearchSubmission(new Error('Brand Concierge submission was superseded.'));
  if (searchSubmissionAmbiguous) {
    throw new Error('Brand Concierge submission state is uncertain. Reload the page before trying again.');
  }

  await new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      if (pendingSearchSubmission?.generation !== generation) return;
      pendingSearchSubmission = null;
      searchSubmissionAmbiguous = true;
      reject(new Error('Brand Concierge did not acknowledge the submitted query.'));
    }, BC_SEARCH_ACK_TIMEOUT_MS);
    pendingSearchSubmission = {
      generation,
      resolve,
      reject,
      timeoutId,
    };

    input.value = normalizedQuery;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    submitButton.click();
  });
}

/**
 * Resets the search-owned Concierge history without touching other namespaces or storage keys.
 * @returns {Promise<void>}
 */
export async function resetBrandConciergeSearchConversation() {
  // eslint-disable-next-line no-use-before-define -- initialized below with optional search namespace
  await initBrandConcierge({ namespace: BRAND_CONCIERGE_SEARCH_NAMESPACE });
  if (activeConfig?.metadata?.namespace !== BRAND_CONCIERGE_SEARCH_NAMESPACE) {
    throw new Error('The active Brand Concierge conversation is not owned by search.');
  }

  searchGeneration += 1;
  rejectPendingSearchSubmission(new Error('Brand Concierge search conversation was reset.'));
  const concierge = window.adobe?.concierge;
  if (typeof concierge?.clearHistory !== 'function') {
    throw new Error('Brand Concierge cannot safely reset the search-owned conversation.');
  }
  // eslint-disable-next-line no-use-before-define -- mount is created by initialization below
  await waitForBcChatInput(getBrandConciergeMount());
  const hasSavedHistory = Object.keys(localStorage).some(
    (key) => key === BC_STORAGE_METADATA_KEY || key.startsWith(BC_STORAGE_TRANSCRIPT_PREFIX),
  );
  if (!bcHasMessage && !bcConversationId && !hasSavedHistory) {
    await concierge.clearHistory();
    return;
  }

  await new Promise((resolve, reject) => {
    let unsubscribe;
    let timeoutId;
    const cleanup = () => {
      window.clearTimeout(timeoutId);
      unsubscribe();
    };
    timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error('Brand Concierge did not acknowledge the history reset.'));
    }, BC_SEARCH_ACK_TIMEOUT_MS);
    unsubscribe = subscribeBrandConciergeEvents((event) => {
      if (event.eventType !== BC_EVENT_HISTORY_CLEARED) return;
      cleanup();
      resolve();
    });
    try {
      Promise.resolve(concierge.clearHistory()).catch((cause) => {
        cleanup();
        reject(cause);
      });
    } catch (cause) {
      cleanup();
      reject(cause);
    }
  });
  // eslint-disable-next-line no-use-before-define -- resets the existing SDK client in place
  await concierge.bootstrap(getBootstrapOptions());
  // eslint-disable-next-line no-use-before-define -- mount is created by initialization below
  const mount = getBrandConciergeMount();
  if (!mount) throw new Error('Brand Concierge mount was lost while resetting the conversation.');
  scrollToBottomWatcher?.cleanup();
  // eslint-disable-next-line no-use-before-define -- resets observers on the existing client
  watchScrollToBottomButton(mount);
  // eslint-disable-next-line no-use-before-define -- resets observers on the existing client
  installQuestionPinHandlers(mount);
  patchBcSparkleIcons(mount);
  panelDisclaimerObserver?.disconnect();
  panelDisclaimerObserver = null;
  watchPanelDisclaimer(mount);
}

function ensureInitPromise() {
  if (!initPromise) {
    initPromise = new Promise((resolve, reject) => {
      initResolve = resolve;
      initReject = reject;
    });
  }
  return initPromise;
}

/** Reads the last persisted bottom ask bar state; defaults to expanded when unset/invalid. */
function readBottomAskBarExpandedPref() {
  try {
    return localStorage.getItem(BC_STORAGE_BOTTOM_BAR_EXPANDED_KEY) !== 'false';
  } catch (e) {
    return true;
  }
}

function setBottomAskBarExpanded(bar, expanded, { persist = true } = {}) {
  if (!bar) return;
  bar.dataset.expanded = expanded ? 'true' : 'false';
  bar.querySelector('.bc-bottom-ask-bar-collapsed')?.setAttribute('aria-expanded', String(expanded));
  if (!persist) return;
  try {
    localStorage.setItem(BC_STORAGE_BOTTOM_BAR_EXPANDED_KEY, expanded ? 'true' : 'false');
  } catch (e) {
    // Storage unavailable (private browsing quota, etc.) - state simply won't persist.
  }
}

/** Keeps the bottom ask bar's expanded/hidden state in sync across tabs of the same browser. */
function onBottomBarStoragePreferenceChange(e) {
  if (e.key !== BC_STORAGE_BOTTOM_BAR_EXPANDED_KEY && e.key !== null) return;
  const bar = document.getElementById(BOTTOM_ASK_BAR_ID);
  if (!bar) return;
  setBottomAskBarExpanded(bar, e.newValue !== 'false', { persist: false });
}

window.addEventListener('storage', onBottomBarStoragePreferenceChange);

/** Transient collapse while the BC drawer is open - not a user "hide" choice, so don't persist it. */
function collapseBottomAskBar() {
  setBottomAskBarExpanded(document.getElementById(BOTTOM_ASK_BAR_ID), false, { persist: false });
}

/** Restores the bar when the BC drawer closes - not a user choice, so don't persist it. */
function expandBottomAskBar() {
  setBottomAskBarExpanded(document.getElementById(BOTTOM_ASK_BAR_ID), true, { persist: false });
}

/**
 * Opens the BC drawer; optionally seeds and submits a query after bootstrap.
 * @param {{ query?: string }} [options]
 * @returns {Promise<void>}
 */
export async function openBrandConcierge({ query, returnFocusTo } = {}) {
  if (!initStarted) {
    // Lazy init when header Ask is clicked before delayed.js runs.
    // eslint-disable-next-line no-use-before-define -- initBrandConcierge is defined below; circular entry point
    await initBrandConcierge();
  } else {
    await ensureInitPromise();
  }

  const dialog = document.getElementById(DIALOG_ID);
  const mount = document.getElementById('brand-concierge-mount');
  const trigger = document.getElementById(TRIGGER_ID);

  if (!dialog || !mount) {
    throw new Error('Brand Concierge dialog or mount is unavailable.');
  }

  const dialogBody = dialog.querySelector('.exl-dialog-body');
  if (!dialogBody) throw new Error('Brand Concierge drawer body is unavailable.');
  dialogBody.append(mount);
  mount.classList.remove('bc-inline-mount');
  drawerReturnFocusTarget = returnFocusTo instanceof HTMLElement ? returnFocusTo : null;
  dialog.showModal();
  trigger?.setAttribute('aria-expanded', 'true');
  if (document.body.dataset.bcEntry === 'bottom-ask-bar') {
    collapseBottomAskBar();
  }
  pushBcInteractionEvent('bc widget open');
  if (query?.trim()) {
    if (activeConfig?.metadata?.namespace === BRAND_CONCIERGE_SEARCH_NAMESPACE) {
      await submitBrandConciergeQuery(query);
    } else {
      const input = await waitForBcChatInput(mount);
      const submitButton = mount.querySelector('.submit-button');
      if (!submitButton) throw new Error('Brand Concierge submit button is unavailable.');
      input.value = query.trim();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      submitButton.click();
    }
  } else {
    await prepareBcChatInput(mount);
  }
}

function observeEntryImpression(element) {
  if (!element) return;
  impressionObserver?.disconnect();
  impressionObserver = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    pushBcWidgetImpressionEvent();
    impressionObserver.disconnect();
    impressionObserver = null;
  });
  impressionObserver.observe(element);
}

function observeBottomBarImpression(bar) {
  if (!bar) return;
  bottomBarImpressionObserver?.disconnect();
  bottomBarImpressionObserver = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    pushBcWidgetImpressionEvent();
    bottomBarImpressionObserver.disconnect();
    bottomBarImpressionObserver = null;
  });
  bottomBarImpressionObserver.observe(bar);
}

function createBottomAskBar() {
  if (document.getElementById(BOTTOM_ASK_BAR_ID)) {
    return document.getElementById(BOTTOM_ASK_BAR_ID);
  }

  const { bottomBar } = activeConfig.ui;

  const initiallyExpanded = readBottomAskBarExpandedPref();

  const bar = document.createElement('div');
  bar.id = BOTTOM_ASK_BAR_ID;
  bar.className = 'bc-bottom-ask-bar';
  bar.dataset.expanded = initiallyExpanded ? 'true' : 'false';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', bottomBar.label);

  const collapsedBtn = document.createElement('button');
  collapsedBtn.type = 'button';
  collapsedBtn.className = 'bc-bottom-ask-bar-collapsed';
  collapsedBtn.setAttribute('aria-expanded', String(initiallyExpanded));
  collapsedBtn.setAttribute('aria-label', bottomBar.expandAria);

  const collapsedIcon = document.createElement('span');
  collapsedIcon.className = 'icon icon-bc-ask-sparkles';
  const collapsedLabel = document.createElement('span');
  collapsedLabel.className = 'bc-bottom-ask-bar-collapsed-label';
  collapsedLabel.textContent = bottomBar.label;
  const collapsedChevron = document.createElement('span');
  collapsedChevron.className = 'icon icon-bc-chevron-bottom bc-bottom-ask-bar-collapsed-chevron';
  collapsedChevron.setAttribute('aria-hidden', 'true');
  collapsedBtn.append(collapsedIcon, collapsedLabel, collapsedChevron);
  decorateIcon(collapsedIcon);
  decorateIcon(collapsedChevron);

  const expanded = document.createElement('div');
  expanded.className = 'bc-bottom-ask-bar-expanded';

  const brand = document.createElement('div');
  brand.className = 'bc-bottom-ask-bar-brand';
  const brandIcon = document.createElement('span');
  brandIcon.className = 'icon icon-bc-ask-sparkles';
  const brandLabel = document.createElement('span');
  brandLabel.className = 'bc-bottom-ask-bar-label';
  brandLabel.textContent = bottomBar.label;
  brand.append(brandIcon, brandLabel);
  decorateIcon(brandIcon);

  const inputGroup = document.createElement('div');
  inputGroup.className = 'bc-bottom-ask-bar-input-group';

  const inputWrap = document.createElement('div');
  inputWrap.className = 'bc-bottom-ask-bar-input-wrap';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'bc-bottom-ask-bar-input';
  input.placeholder = bottomBar.inputPlaceholder;
  input.setAttribute('aria-label', bottomBar.inputAria);

  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'bc-bottom-ask-bar-send';
  sendBtn.setAttribute('aria-label', bottomBar.sendAria);
  sendBtn.disabled = true;
  const sendIcon = document.createElement('span');
  sendIcon.className = 'icon icon-bc-message-send';
  sendIcon.setAttribute('aria-hidden', 'true');
  sendBtn.append(sendIcon);
  decorateIcon(sendIcon);

  inputWrap.append(input);
  inputGroup.append(inputWrap, sendBtn);

  const actions = document.createElement('div');
  actions.className = 'bc-bottom-ask-bar-actions';

  const expandBtn = document.createElement('button');
  expandBtn.type = 'button';
  expandBtn.className = 'bc-bottom-ask-bar-expand';
  expandBtn.setAttribute('aria-label', bottomBar.openAria);
  const expandIcon = document.createElement('span');
  expandIcon.className = 'icon icon-expand';
  expandIcon.setAttribute('aria-hidden', 'true');
  expandBtn.append(expandIcon);
  decorateIcon(expandIcon);

  const hideBtn = document.createElement('button');
  hideBtn.type = 'button';
  hideBtn.className = 'bc-bottom-ask-bar-hide';
  hideBtn.setAttribute('aria-label', bottomBar.hideAria);
  const hideLabel = document.createElement('span');
  hideLabel.textContent = bottomBar.hideLabel;
  const hideChevron = document.createElement('span');
  hideChevron.className = 'icon icon-bc-chevron-bottom bc-bottom-ask-bar-hide-chevron';
  hideChevron.setAttribute('aria-hidden', 'true');
  hideBtn.append(hideLabel, hideChevron);
  decorateIcon(hideChevron);

  actions.append(expandBtn, hideBtn);
  expanded.append(brand, inputGroup, actions);
  bar.append(collapsedBtn, expanded);

  const focusInput = () => {
    window.requestAnimationFrame(() => {
      input.focus({ preventScroll: true });
    });
  };

  const syncSendButtonState = () => {
    const hasQuery = Boolean(input.value.trim());
    sendBtn.disabled = !hasQuery;
    expandBtn.style.visibility = hasQuery ? 'hidden' : '';
    expandBtn.setAttribute('aria-hidden', String(hasQuery));
    if (hasQuery) {
      expandBtn.setAttribute('tabindex', '-1');
    } else {
      expandBtn.removeAttribute('tabindex');
    }
  };

  const expandBar = () => {
    setBottomAskBarExpanded(bar, true);
    focusInput();
  };

  const submitFromBar = () => {
    const query = input.value.trim();
    if (!query) return;
    openBrandConcierge({ query }).catch((e) => warn('Open from bottom bar failed', e?.message || e));
    input.value = '';
    syncSendButtonState();
  };

  collapsedBtn.addEventListener('click', expandBar);
  input.addEventListener('input', syncSendButtonState);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitFromBar();
    }
  });
  sendBtn.addEventListener('click', submitFromBar);
  expandBtn.addEventListener('click', () => {
    openBrandConcierge().catch((e) => warn('Open from bottom bar expand failed', e?.message || e));
  });
  hideBtn.addEventListener('click', () => {
    setBottomAskBarExpanded(bar, false);
    pushBcInteractionEvent('bc widget hide', {
      bcChatId: bcConversationId,
      bcChatMessageNumber: bcMessageNumber,
    });
  });

  document.body.append(bar);
  observeBottomBarImpression(bar);
  applyBcEntryChrome(BC_ENTRY_EXPERIENCES.BOTTOM_ASK_BAR);
  return bar;
}

/**
 * Late Target may assign bottom-ask-bar after init already painted the control FAB.
 * Mount the dock only when init has already run; normal init path is unchanged.
 * @param {string} experience
 */
function ensureBottomAskBarForLateTarget(experience) {
  if (experience !== BC_ENTRY_EXPERIENCES.BOTTOM_ASK_BAR) return;
  // activeConfig may still be loading (initStarted flips true before the locale fetch resolves);
  // createBottomAskBar() needs activeConfig.ui, so bail rather than mount before it's ready.
  if (!initStarted || !activeConfig) return;
  if (document.getElementById(BOTTOM_ASK_BAR_ID)) return;
  createBottomAskBar();
  document.body.append(document.getElementById(BOTTOM_ASK_BAR_ID));
}

setOnExperienceApplied(ensureBottomAskBarForLateTarget);

function shouldShowScrollToBottomButton(history) {
  if (!history) return false;
  const { scrollTop, scrollHeight, clientHeight } = history;
  if (scrollHeight - clientHeight <= 1) return false;
  return scrollHeight - scrollTop - clientHeight > SCROLL_BOTTOM_THRESHOLD;
}

function scrollChatHistoryToBottom(mount) {
  const history = mount?.querySelector('.chat-history');
  if (!history) return;
  history.scrollTo({ top: history.scrollHeight, behavior: 'smooth' });
}

/** Places the scroll button above the input and sets chat-history bottom padding (excludes gradient fade). */
function updateInputOverlayLayout(mount) {
  const history = mount?.querySelector('.chat-history');
  const inputSection = mount?.querySelector('.input-section');
  const inputContainer = mount?.querySelector('.input-container');
  if (!history || !inputSection || !inputContainer) return;

  const sectionRect = inputSection.getBoundingClientRect();
  const inputRect = inputContainer.getBoundingClientRect();

  const clearance = Math.ceil(sectionRect.bottom - inputRect.top + CHAT_HISTORY_BOTTOM_GAP);
  history.style.setProperty('--bc-chat-history-clearance', `${clearance}px`);

  const scrollBtn = mount.querySelector('.scroll-to-bottom');
  if (!scrollBtn) return;

  if (scrollBtn.parentElement !== inputSection) {
    inputSection.prepend(scrollBtn);
  }

  scrollBtn.style.bottom = '';
  scrollBtn.style.left = '';
  scrollBtn.style.right = '';
  scrollBtn.style.position = '';
}

function syncScrollToBottomButton(mount) {
  updateInputOverlayLayout(mount);

  const history = mount?.querySelector('.chat-history');
  const scrollBtn = mount?.querySelector('.scroll-to-bottom');
  if (!history || !scrollBtn) return;

  const inWelcomeState = mount.querySelector('.brand-concierge-container.initial-state');
  const visible = !inWelcomeState && shouldShowScrollToBottomButton(history);

  scrollBtn.classList.toggle('bc-scroll-to-bottom-visible', visible);
}

function getBrandConciergeMount() {
  return document.getElementById('brand-concierge-mount') || document.querySelector(MOUNT_SELECTOR);
}

function stopScrollPin() {
  if (scrollPinRafId) {
    window.cancelAnimationFrame(scrollPinRafId);
    scrollPinRafId = null;
  }
  scrollPinUserScrollCleanup?.();
  scrollPinUserScrollCleanup = null;
}

function clearScrollAfterSuggestionSchedule() {
  scrollAfterSuggestionTimers.forEach((id) => window.clearTimeout(id));
  scrollAfterSuggestionTimers = [];
  scrollAfterSuggestionObserver?.disconnect();
  scrollAfterSuggestionObserver = null;
  if (scrollPinCleanupTimerId !== null) {
    window.clearTimeout(scrollPinCleanupTimerId);
    scrollPinCleanupTimerId = null;
  }
  stopScrollPin();
}

function isInsidePinIgnoredRegion(node) {
  return node instanceof Element && !!node.closest(PIN_IGNORE_SELECTOR);
}

function mutationShouldTriggerExchangePin(mutation) {
  if (mutation.type !== 'childList') return false;
  if (isInsidePinIgnoredRegion(mutation.target)) return false;
  if ([...mutation.addedNodes, ...mutation.removedNodes].some((node) => isInsidePinIgnoredRegion(node))) {
    return false;
  }
  return true;
}

function getMessageScrollTopInHistory(history, messageEl) {
  return messageEl.getBoundingClientRect().top - history.getBoundingClientRect().top + history.scrollTop;
}

function ensureExchangeScrollRoom(history, userMessageEl, userMessageCount) {
  const currentMin = parseInt(history.style.minHeight || '0', 10) || 0;
  if (userMessageCount < 2) {
    if (currentMin > 0) history.style.removeProperty('min-height');
    return;
  }
  if (!userMessageEl) return;

  const neededMinHeight = getMessageScrollTopInHistory(history, userMessageEl) + history.clientHeight;
  // Intentional one-way ratchet: min-height only grows to accommodate the latest exchange.
  // It resets only when userMessageCount < 2 (clear/re-bootstrap). Long sessions accumulate
  // a large value but BC refreshes the DOM on conversation clear, so it never persists.
  if (neededMinHeight > currentMin) {
    history.style.setProperty('min-height', `${Math.ceil(neededMinHeight)}px`);
  }
}

function resolveExchangeScrollTop(mount) {
  const history = mount?.querySelector('.chat-history');
  if (!history) return 0;

  const userMessages = history.querySelectorAll('.user-message');
  if (userMessages.length === 0) {
    history.style.removeProperty('min-height');
    return 0;
  }

  const userMessage = userMessages[userMessages.length - 1];
  ensureExchangeScrollRoom(history, userMessage, userMessages.length);

  const messageMarginTop = parseInt(window.getComputedStyle(userMessage).marginTop, 10) || 0;

  const offsetTop = getMessageScrollTopInHistory(history, userMessage);
  return Math.max(0, offsetTop - messageMarginTop);
}

/*
 * NOTE: The rAF loop in startScrollPin is intentional and cannot be replaced by the mutation
 * observer + retry timeouts alone. BC's streaming renderer resets scrollTop to the bottom on
 * every content chunk it appends — effectively on every frame. Without a matching rAF loop
 * our position is overwritten between mutation callbacks, and the question-pin never sticks.
 * The forced-layout cost (~3 layout reads per frame × 3.5 s) is accepted as
 * the minimum overhead required to hold scroll position against BC's own auto-scroll.
 */
function startScrollPin(mount) {
  stopScrollPin();
  const history = mount?.querySelector('.chat-history');
  if (!history) return;

  const end = Date.now() + SCROLL_AFTER_SUGGESTION_PIN_MS;
  const onUserScroll = (e) => {
    if (e.isTrusted) stopScrollPin();
  };
  history.addEventListener('scroll', onUserScroll, true);
  scrollPinUserScrollCleanup = () => history.removeEventListener('scroll', onUserScroll, true);

  const tick = () => {
    if (Date.now() > end) {
      stopScrollPin();
      return;
    }
    history.scrollTop = resolveExchangeScrollTop(mount);
    scrollPinRafId = window.requestAnimationFrame(tick);
  };
  tick();
}

function applyExchangeScrollTop(mount) {
  const history = mount?.querySelector('.chat-history');
  if (!history) return;
  history.scrollTop = resolveExchangeScrollTop(mount);
}

function scheduleScrollAfterSuggestion(mount) {
  const chatHistory = mount?.querySelector('.chat-history');
  if (!chatHistory) return;

  clearScrollAfterSuggestionSchedule();
  startScrollPin(mount);

  const run = () => {
    applyExchangeScrollTop(mount);
    syncScrollToBottomButton(mount);
  };

  run();
  SCROLL_PIN_RETRY_DELAYS_MS.forEach((delay) => {
    scrollAfterSuggestionTimers.push(window.setTimeout(run, delay));
  });

  scrollAfterSuggestionObserver = new MutationObserver((mutations) => {
    if (!mutations.some(mutationShouldTriggerExchangePin)) return;
    run();
  });
  scrollAfterSuggestionObserver.observe(chatHistory, { childList: true, subtree: true });
  scrollPinCleanupTimerId = window.setTimeout(clearScrollAfterSuggestionSchedule, SCROLL_AFTER_SUGGESTION_PIN_MS + 500);
}

function handleBrandConciergeClientEvent(event) {
  if (!event?.eventType) return;
  if (!(searchSubmissionAmbiguous && event.eventType === BC_EVENT_QUERY_SUBMITTED)) {
    publishBrandConciergeEvent(event);
  }

  if (event.eventType === BC_EVENT_QUERY_SUBMITTED && pendingSearchSubmission) {
    window.clearTimeout(pendingSearchSubmission.timeoutId);
    pendingSearchSubmission.resolve();
    pendingSearchSubmission = null;
  }

  if (event.eventType === BC_EVENT_HISTORY_CLEARED) {
    resetBcConversationTracking();
  }

  if (event.eventType === BC_EVENT_QUERY_SUBMITTED) {
    bcHasMessage = true;
  }

  // conversationId is assigned by the backend and only available once a response arrives —
  // query:submitted itself carries no id (see BC event callback reference), so the "bc message
  // submit" tracking event is pushed here, once it's known.
  if (event.eventType === BC_EVENT_RESPONSE_STARTED || event.eventType === BC_EVENT_RESPONSE_COMPLETED) {
    bcConversationId = event.data?.conversationId || bcConversationId;
  }

  if (event.eventType === BC_EVENT_RESPONSE_STARTED) {
    bcMessageNumber += 1;
    pushBcInteractionEvent('bc message submit', { bcChatId: bcConversationId, bcChatMessageNumber: bcMessageNumber });
  }

  if (!SCROLL_EVENT_TYPES.has(event.eventType)) return;

  const mount = getBrandConciergeMount();
  if (!mount) return;

  // response:started intentionally re-pins: if a new response begins while the user is still
  // reading a previous answer we want to re-anchor to their most recent question, not leave
  // them watching the bottom of a growing history panel.
  scheduleScrollAfterSuggestion(mount);
}

function markConversationLink({ url, element, modifiers, linkType }) {
  if (!element?.closest('.chat-history') || url.origin !== window.location.origin) return;
  if (!element.closest('.concierge-message, .citations-section, .bc-multimodal-carousel')) return;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;

  const anchor = element.closest('a[href]');
  if (anchor) {
    if (anchor.hasAttribute('download') || modifiers.altKey) return;
    if (anchor.target.toLowerCase() !== '_blank' && !modifiers.ctrlKey && !modifiers.metaKey && modifiers.button !== 1)
      return;
  } else if (linkType !== 'card') {
    return;
  }

  const originalHref = url.href;
  url.searchParams.set(BC_CONTINUE_PARAM, '1');
  if (anchor) {
    // Let native navigation use the marked URL without leaving it on the response link.
    window.setTimeout(() => {
      if (anchor.href === url.href) anchor.href = originalHref;
    });
  }
}

function markMiddleClick(event) {
  if (event.button !== 1) return;
  const anchor = event.target.closest('a[href]');
  if (!anchor || !URL.canParse(anchor.href)) return;

  const url = new URL(anchor.href);
  markConversationLink({ url, element: anchor, modifiers: event });
  if (url.href !== anchor.href) anchor.href = url.href;
}

function consumeConversationLink() {
  const url = new URL(window.location.href);
  if (url.searchParams.get(BC_CONTINUE_PARAM) !== '1') return false;
  url.searchParams.delete(BC_CONTINUE_PARAM);
  window.history.replaceState(window.history.state, '', url);
  return true;
}

function getBootstrapOptions() {
  // UI strings are rendered by ExL, not by the third-party BC SDK.
  const { stickySession = false, ui: _ui, ...stylingConfigurations } = activeConfig;

  return {
    instanceName: ALLOY_INSTANCE_NAME,
    stylingConfigurations,
    selector: MOUNT_SELECTOR,
    stickySession,
    onEvent: handleBrandConciergeClientEvent,
    onLinkClick: markConversationLink,
  };
}

function onMountInteraction(event) {
  const mount = /** @type {Element} */ (event.currentTarget);
  if (!mount) return;

  if (event.target.closest('.citations-accordion, .citations-accordion-button, .citations-section')) {
    clearScrollAfterSuggestionSchedule();
    return;
  }

  if (event.target.closest(SUGGESTION_CLICK_SELECTOR)) {
    // BC_EVENT_PROMPT_CLICKED also triggers scheduleScrollAfterSuggestion for suggestion
    // clicks, but SUGGESTION_CLICK_SELECTOR covers widget-options buttons and any click
    // paths that do not fire a BC onEvent (e.g. keyboard-activated clicks on some builds).
    scheduleScrollAfterSuggestion(mount);
  }
}

function removeQuestionPinHandlers() {
  if (mountInteractionHandler && mountWithHandler) {
    mountWithHandler.removeEventListener('click', mountInteractionHandler, true);
  }
  mountInteractionHandler = null;
  mountWithHandler = null;
  clearScrollAfterSuggestionSchedule();
}

function installQuestionPinHandlers(mount) {
  removeQuestionPinHandlers();
  if (!mount) return;

  mountInteractionHandler = onMountInteraction;
  mountWithHandler = mount;
  mount.addEventListener('click', mountInteractionHandler, true);
}

function rafDebounce(fn) {
  let id = null;
  const debounced = () => {
    if (!id)
      id = window.requestAnimationFrame(() => {
        id = null;
        fn();
      });
  };
  debounced.cancel = () => {
    if (id) {
      window.cancelAnimationFrame(id);
      id = null;
    }
  };
  return debounced;
}

/**
 * Shows BC’s scroll-to-bottom control only when `.chat-history` overflows and the
 * user is not already at the bottom; re-evaluates on scroll, resize, and content changes.
 */
function watchScrollToBottomButton(mount) {
  scrollToBottomWatcher?.cleanup();
  scrollToBottomWatcher = null;
  if (!mount) return;

  let history = null;
  let historyResizeObserver = null;
  let historyContentObserver = null;
  let debouncedHistoryUpdate = null;
  let scrollBtnStyleObserver = null;
  let inputAreaResizeObserver = null;

  const update = () => syncScrollToBottomButton(mount);

  // Scroll-only update: .input-section and .input-container are position:absolute bottom:0
  // and don't move during scroll, so skip the getBoundingClientRect calls in
  // updateInputOverlayLayout — only the button visibility needs re-evaluating.
  const scrollUpdate = () => {
    const scrollBtn = mount.querySelector('.scroll-to-bottom');
    if (!history || !scrollBtn) return;
    const inWelcomeState = mount.querySelector('.brand-concierge-container.initial-state');
    scrollBtn.classList.toggle(
      'bc-scroll-to-bottom-visible',
      !inWelcomeState && shouldShowScrollToBottomButton(history),
    );
  };
  const debouncedScrollUpdate = rafDebounce(scrollUpdate);

  const attachInputAreaObserver = () => {
    inputAreaResizeObserver?.disconnect();
    const inputSection = mount.querySelector('.input-section');
    if (!inputSection) return;
    inputAreaResizeObserver = new ResizeObserver(update);
    inputAreaResizeObserver.observe(inputSection);
  };

  const attachScrollButtonObserver = () => {
    scrollBtnStyleObserver?.disconnect();
    const scrollBtn = mount.querySelector('.scroll-to-bottom');
    if (!scrollBtn) return;

    if (!scrollBtn.dataset.exlScrollBound) {
      scrollBtn.dataset.exlScrollBound = 'true';
      scrollBtn.addEventListener('click', () => {
        clearScrollAfterSuggestionSchedule();
        scrollChatHistoryToBottom(mount);
        scrollBtn.blur();
        update();
      });
    }

    scrollBtnStyleObserver = new MutationObserver(() => {
      const inWelcomeState = mount.querySelector('.brand-concierge-container.initial-state');
      const shouldShow = !inWelcomeState && history && shouldShowScrollToBottomButton(history);
      if (shouldShow && !scrollBtn.classList.contains('bc-scroll-to-bottom-visible')) {
        update();
      }
    });
    scrollBtnStyleObserver.observe(scrollBtn, {
      attributes: true,
      attributeFilter: ['style', 'hidden', 'class'],
    });
  };

  const attachHistory = () => {
    const nextHistory = mount.querySelector('.chat-history');
    if (nextHistory === history) {
      if (!scrollBtnStyleObserver) attachScrollButtonObserver();
      if (!inputAreaResizeObserver) attachInputAreaObserver();
      return;
    }

    history?.removeEventListener('scroll', debouncedScrollUpdate);
    debouncedScrollUpdate.cancel();
    historyResizeObserver?.disconnect();
    historyContentObserver?.disconnect();
    debouncedHistoryUpdate?.cancel();

    history = nextHistory;
    if (!history) {
      attachScrollButtonObserver();
      attachInputAreaObserver();
      update();
      return;
    }

    history.addEventListener('scroll', debouncedScrollUpdate, { passive: true });
    historyResizeObserver = new ResizeObserver(update);
    historyResizeObserver.observe(history);
    debouncedHistoryUpdate = rafDebounce(update);
    historyContentObserver = new MutationObserver(debouncedHistoryUpdate);
    historyContentObserver.observe(history, { childList: true, subtree: true });
    attachScrollButtonObserver();
    attachInputAreaObserver();
    update();
  };

  const mountObserver = new MutationObserver(attachHistory);
  mountObserver.observe(mount, { childList: true, subtree: true });
  window.addEventListener('resize', update, { passive: true });
  attachHistory();

  scrollToBottomWatcher = {
    cleanup: () => {
      mountObserver.disconnect();
      window.removeEventListener('resize', update);
      history?.removeEventListener('scroll', debouncedScrollUpdate);
      debouncedScrollUpdate.cancel();
      historyResizeObserver?.disconnect();
      historyContentObserver?.disconnect();
      debouncedHistoryUpdate?.cancel();
      scrollBtnStyleObserver?.disconnect();
      inputAreaResizeObserver?.disconnect();
    },
  };
}

/**
 * Resets the assistant to the first-use welcome state: clears transcript storage and re-runs bootstrap.
 * The BC client calls reinitialize() when bootstrap is invoked again after the first load.
 */
async function clearBrandConciergeConversation() {
  const concierge = window.adobe?.concierge;
  if (typeof concierge?.bootstrap !== 'function') {
    warn('Clear: concierge bootstrap not available');
    return;
  }

  try {
    if (typeof concierge.clearAllSessions === 'function') {
      concierge.clearAllSessions();
    } else if (typeof concierge.clearHistory === 'function') {
      concierge.clearHistory();
    }
  } catch (e) {
    warn('Clear: optional concierge clear API failed (continuing)', e?.message || e);
  }

  clearBrandConciergeTranscriptStorage({ broad: false });

  try {
    await concierge.bootstrap(getBootstrapOptions());
  } catch (e) {
    warn('Clear: first re-bootstrap failed; retrying after broader storage cleanup', e?.message || e);

    clearBrandConciergeTranscriptStorage({ broad: true });
    await concierge.bootstrap(getBootstrapOptions());
  }

  resetBcConversationTracking();

  const bcMount = getBrandConciergeMount();
  scrollToBottomWatcher?.cleanup();
  watchScrollToBottomButton(bcMount);
  installQuestionPinHandlers(bcMount);
  patchBcSparkleIcons(bcMount);
  panelDisclaimerObserver?.disconnect();
  panelDisclaimerObserver = null;
  watchPanelDisclaimer(bcMount);
  focusBcChatInputWhenReady(bcMount);
}

function removeKeyboardScrollHandler() {
  if (keyboardScrollHandler && keyboardScrollDialog) {
    keyboardScrollDialog.removeEventListener('keydown', keyboardScrollHandler, true);
  }
  keyboardScrollHandler = null;
  keyboardScrollDialog = null;
}

/**
 * Intercepts keyboard scroll keys on the dialog so they scroll `.chat-history` instead of
 * the page behind. PageUp/PageDown are intercepted unconditionally; ArrowUp/ArrowDown are
 * intercepted only when focus is outside a text input (where they move the cursor).
 */
function installKeyboardScrollHandler(dialog, mount) {
  removeKeyboardScrollHandler();

  keyboardScrollHandler = (e) => {
    if (e.key !== 'PageUp' && e.key !== 'PageDown' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;

    const activeEl = document.activeElement;

    // Arrow keys are bypassed when focus is in an editable control so cursor/option
    // movement is unaffected. Page keys are NOT bypassed — intentional: they always
    // scroll chat-history, never the textarea behind.
    if (
      (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
      (activeEl?.tagName === 'TEXTAREA' ||
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'SELECT' ||
        activeEl?.isContentEditable)
    )
      return;

    const isPageKey = e.key === 'PageUp' || e.key === 'PageDown';

    // Page keys always suppress document scroll — showModal() traps focus but does not
    // consume keyboard events, so unconsumed PageUp/PageDown scroll the page behind.
    // Arrow keys are only prevented when we will actually scroll, so any ARIA widget inside
    // the dialog that checks e.defaultPrevented for its own navigation is not broken.
    if (isPageKey) e.preventDefault();

    const history = mount.querySelector('.chat-history');
    if (!history || history.scrollHeight <= history.clientHeight) return;

    if (!isPageKey) e.preventDefault();

    const scrollAmount = isPageKey ? history.clientHeight * 0.85 : 60;
    const direction = e.key === 'ArrowUp' || e.key === 'PageUp' ? -1 : 1;

    history.scrollBy({ top: direction * scrollAmount, behavior: isPageKey ? 'smooth' : 'auto' });
  };

  keyboardScrollDialog = dialog;
  dialog.addEventListener('keydown', keyboardScrollHandler, true);
}

function createMountPoint() {
  const existingDialog = document.getElementById(DIALOG_ID);
  if (existingDialog) {
    existingDialog.classList.add('bc-dialog');
    return existingDialog;
  }

  const { ui } = activeConfig;

  const trigger = document.createElement('button');
  trigger.id = TRIGGER_ID;
  trigger.className = 'bc-trigger';
  trigger.setAttribute('aria-label', ui.triggerAriaLabel);
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', DIALOG_ID);

  const triggerIcon = document.createElement('span');
  triggerIcon.className = 'icon icon-bc-ask-sparkles';
  const triggerAsk = document.createElement('span');
  triggerAsk.className = 'bc-trigger-ask';
  triggerAsk.textContent = ui.triggerAsk;
  trigger.append(triggerIcon, triggerAsk);
  const sendIcon = document.createElement('span');
  sendIcon.className = 'icon icon-bc-message-send bc-trigger-send';
  sendIcon.setAttribute('aria-hidden', 'true');
  trigger.append(sendIcon);
  decorateIcon(triggerIcon);
  decorateIcon(sendIcon);
  document.body.append(trigger);
  observeEntryImpression(trigger);

  const mount = document.createElement('div');
  mount.id = 'brand-concierge-mount';
  mount.addEventListener('auxclick', markMiddleClick);

  const clearBtn = document.createElement('button');
  clearBtn.id = HEADER_CLEAR_ID;
  clearBtn.type = 'button';
  clearBtn.className = 'exl-dialog-header-clear';
  clearBtn.textContent = ui.clearLabel;
  clearBtn.setAttribute('aria-label', ui.clearAriaLabel);

  drawerHandle = openDrawer({
    id: DIALOG_ID,
    ariaLabel: ui.drawerAriaLabel,
    title: ui.drawerTitle,
    titleIcon: 'bc-ask-sparkles',
    content: mount,
    canExpand: true,
    beforeExpandButton: clearBtn,
    triggerEl: trigger,
    onClose: () => {
      trigger.setAttribute('aria-expanded', 'false');
      expandBottomAskBar();
      pushBcInteractionEvent(bcHasMessage ? 'bc widget close with message' : 'bc widget close without message');
      if (drawerReturnFocusTarget?.isConnected) drawerReturnFocusTarget.focus();
      drawerReturnFocusTarget = null;
    },
  });

  const { element: dialog } = drawerHandle;
  dialog.classList.add('bc-dialog');
  installKeyboardScrollHandler(dialog, mount);

  trigger.addEventListener('click', () => {
    openBrandConcierge().catch((e) => warn('Open from FAB failed', e?.message || e));
  });

  dialog.querySelector('.exl-dialog-header-expand')?.addEventListener('click', () => {
    focusBcChatInputWhenReady(mount);
    const isExpanded = dialog.classList.contains('exl-dialog-expanded');
    pushBcInteractionEvent(isExpanded ? 'bc widget expand' : 'bc widget collapse');
  });

  clearBtn.addEventListener('click', () => {
    pushBcInteractionEvent('bc widget clear');
    const clear =
      activeConfig?.metadata?.namespace === BRAND_CONCIERGE_SEARCH_NAMESPACE
        ? resetBrandConciergeSearchConversation
        : clearBrandConciergeConversation;
    clear().catch((e) => warn('Clear conversation failed', e?.message || e));
  });

  return dialog;
}

async function configureWebSdk(bcDatastreamId, bcOrgId, bcEdgeDomain) {
  await window[ALLOY_INSTANCE_NAME]('configure', {
    defaultConsent: 'in',
    edgeDomain: bcEdgeDomain,
    edgeBasePath: 'ee',
    datastreamId: bcDatastreamId,
    orgId: bcOrgId,
    idMigrationEnabled: false,
    thirdPartyCookiesEnabled: false,
    conversation: {
      stickyConversationSession: true,
    },
  });

  await window[ALLOY_INSTANCE_NAME]('sendEvent', {});
}

function bootstrapWebClient() {
  if (typeof window.adobe?.concierge?.bootstrap !== 'function') {
    warn('bootstrap not available — confirm the datastream is enabled for Brand Concierge');
    return null;
  }

  log('bootstrap called', {
    instanceName: ALLOY_INSTANCE_NAME,
    selector: MOUNT_SELECTOR,
  });

  return window.adobe.concierge.bootstrap(getBootstrapOptions());
}

/**
 * Queues alloy() calls made before alloy.min.js loads.
 *
 * Replaces (not appends to) window.__alloyNS — appending would re-initialise the
 * Launch-owned window.alloy, which has no .q and throws.
 */
function injectAlloyStub() {
  if (window[ALLOY_INSTANCE_NAME]) return;

  // eslint-disable-next-line no-underscore-dangle
  window.__alloyNS = [ALLOY_INSTANCE_NAME];

  window[ALLOY_INSTANCE_NAME] = (...args) =>
    new Promise((resolve, reject) => {
      window[ALLOY_INSTANCE_NAME].q.push([resolve, reject, args]);
    });
  window[ALLOY_INSTANCE_NAME].q = [];
}

/** Call on SPA navigation to prevent the UI persisting across page transitions. */
export function destroyBrandConcierge() {
  scrollToBottomWatcher?.cleanup();
  scrollToBottomWatcher = null;
  removeKeyboardScrollHandler();
  removeQuestionPinHandlers();
  impressionObserver?.disconnect();
  impressionObserver = null;
  bottomBarImpressionObserver?.disconnect();
  bottomBarImpressionObserver = null;
  inputLabelIconObserver?.disconnect();
  inputLabelIconObserver = null;
  panelDisclaimerObserver?.disconnect();
  panelDisclaimerObserver = null;
  drawerHandle?.destroy();
  drawerHandle = null;
  document.getElementById(TRIGGER_ID)?.remove();
  document.getElementById(BOTTOM_ASK_BAR_ID)?.remove();
  cssLinkEl?.remove();
  cssLinkEl = null;
  bcConversationId = null;
  bcMessageNumber = 0;
  bcHasMessage = false;
  searchGeneration += 1;
  rejectPendingSearchSubmission(new Error('Brand Concierge was destroyed.'));
  clientEventListeners.clear();
  drawerReturnFocusTarget = null;
  initPromise = null;
  initResolve = null;
  initReject = null;
  initStarted = false;
  resetBcEntryVariant();
}

export async function initBrandConcierge({ namespace } = {}) {
  const resolvedNamespace =
    namespace ||
    (isHomePage && getPathDetails().lang === 'en' && isFeatureEnabled('search-home')
      ? BRAND_CONCIERGE_SEARCH_NAMESPACE
      : undefined);
  ensureInitPromise();
  if (initStarted) {
    await initPromise;
    if (resolvedNamespace && activeConfig?.metadata?.namespace !== resolvedNamespace) {
      throw new Error('Brand Concierge initialized with a different conversation namespace.');
    }
    return initPromise;
  }
  initStarted = true;

  try {
    await loadBrandConciergeStylesheet();

    const { bcAlloySdkUrl, bcWebClientUrl, bcEdgeDomain } = getConfig();
    const bcSettings = await getBrandConciergePublicConfig();
    const { bcDatastreamId, bcOrgId } = bcSettings;
    if (
      typeof bcDatastreamId !== 'string' ||
      !bcDatastreamId.trim() ||
      typeof bcOrgId !== 'string' ||
      !bcOrgId.trim()
    ) {
      throw new Error('config is missing public.brandConcierge.bcDatastreamId or bcOrgId');
    }
    activeLang = getPathDetails().lang;
    activeConfig = await loadBrandConciergeConfig(activeLang, { namespace: resolvedNamespace });
    // If the English base sheet can't load, skip mounting rather than render an empty widget.
    if (!activeConfig) {
      cssLinkEl?.remove();
      cssLinkEl = null;
      initResolve?.();
      initResolve = null;
      initReject = null;
      initStarted = false;
      return initPromise;
    }

    log('Brand Concierge configuration loaded', {
      language: activeLang,
      welcomePrompts: activeConfig.arrays?.['welcome.examples']?.length || 0,
    });

    // Route to the locale's Brand Concierge datastream (e.g. the Spanish concierge on /es/),
    // falling back to the default datastream for locales without an override. Kept separate from
    // activeConfig so this routing id never leaks into the styling payload sent to the BC client.
    const datastreamId = getBrandConciergeDatastreamId(activeConfig.metadata.language, bcDatastreamId);
    createMountPoint();
    applyBcEntryChrome(resolveBcEntryExperience());
    injectAlloyStub();

    log('[BC] loading Web SDK (alloyBC instance)', { bcEdgeDomain, datastreamId, locale: activeLang });
    await loadScript(bcAlloySdkUrl);
    await configureWebSdk(datastreamId, bcOrgId, bcEdgeDomain);
    log('[BC] Web SDK configured');

    log('[BC] loading Web Client', bcWebClientUrl);
    await loadScript(bcWebClientUrl);

    log('[BC] Web Client loaded — calling bootstrap');
    const continueConversation = consumeConversationLink();
    const bootstrap = bootstrapWebClient();
    if (continueConversation) await bootstrap;
    log('[BC] bootstrapWebClient called');
    const bcMount = getBrandConciergeMount();
    watchScrollToBottomButton(bcMount);
    installQuestionPinHandlers(bcMount);
    patchBcSparkleIcons(bcMount);
    watchPanelDisclaimer(bcMount);

    // Move the loaded stylesheet after BC's injected style to preserve override priority.
    const experience = resolveBcEntryExperience();
    applyBcEntryChrome(experience);
    document.head.append(cssLinkEl);

    if (experience === BC_ENTRY_EXPERIENCES.BOTTOM_ASK_BAR) {
      createBottomAskBar();
    }

    /* Later scripts may append fixed layers; keep fixed entry chrome last in body stacking order. */
    const triggerEl = document.getElementById(TRIGGER_ID);
    const bottomBarEl = document.getElementById(BOTTOM_ASK_BAR_ID);
    if (bottomBarEl) document.body.append(bottomBarEl);
    if (triggerEl) document.body.append(triggerEl);

    syncHeaderBcReady(true);

    initResolve?.();
    initResolve = null;
    if (continueConversation && bcMount?.querySelector('.chat-history .concierge-message')) {
      bcHasMessage = true;
      openBrandConcierge()
        .then(() => scrollChatHistoryToBottom(bcMount))
        .catch((e) => warn('Open continued conversation failed', e?.message || e));
    }
  } catch (e) {
    error('[BC] failed to initialise', e?.message || e);
    initReject?.(e);
    initReject = null;
    initStarted = false;
    syncHeaderBcReady(false);
    destroyBrandConcierge();
  }

  return initPromise;
}

export default initBrandConcierge;
