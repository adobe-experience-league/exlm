# Search-first homepage: Design C integration

Date: 2026-12-10
Status: Approved; local implementation and verification are in progress.

## 1. Intent and approved decisions

Help Experience League visitors find useful information quickly without making the homepage feel busy. Implement the approved Design C from the [search prototypes](../../../tools/search-prototypes/README.md), replacing simulated content with live integrations.

The approved decisions are:

- Introduce the experience behind a feature flag; do not replace the production homepage for all visitors.
- Preserve C's prominent rounded search field, persistent AI overview, top category tabs, results/courses split, and vertically stacked video and Community rows.
- Brand Concierge owns both the initial AI answer and subsequent conversation. Do not generate a separate Cortex answer and paste it into Concierge.
- Reuse one mounted Concierge Web Client and one conversation across the inline overview and existing drawer, subject to the live feasibility gate below.
- Use the local Cortex instance for search results, courses, and video retrieval.
- Retrieve at most 10 chunks for the primary search, deduplicate them into unique content pages, and display five pages per results screen.
- Counts and facets describe retrieved results, not the entire indexed corpus.
- Retrieve Community content from the Gainsight Customer Communities Search API.
- Hide Known issues until the support API is available. Do not ship the mockup's fictional advisories.

This specification covers a local, feature-flagged integration. A publicly accessible hosted gateway and production activation require a separate deployment and operational approval.

## 2. Scope and ownership

### In scope

- An EDS homepage block implementing C's design, without the prototype's A/B/C switcher or demo-state controls.
- A loopback-bound local gateway that authenticates to Cortex and Community and returns normalized public-content data.
- An opt-in homepage bootstrap using existing homepage detection and metadata feature flags.
- Inline and drawer presentation modes for the existing Concierge integration.
- Local Cortex configuration for video retrieval and an appropriately admitted retrieval client.
- Explicit loading, empty, failed, and degraded states.
- Focused automated tests and real-browser verification.

### Out of scope

- Replacing Coveo across the site, header autocomplete, or existing listing pages.
- Full-corpus search pagination, global facet aggregation, or increasing Cortex's retrieval limit.
- A new Cortex synthesis service or a replacement for Brand Concierge.
- Changes to BCOS runtime routes, authentication, conversation persistence, or deployment.
- Direct browser calls to BCOS `/agent/`, bypassing Concierge Service, or importing conversation storage.
- Connecting hosted Concierge directly to laptop loopback addresses.
- The support API, invented issue data, or production hosting of the gateway.
- Live integration code inside the existing standalone mockups; retain those as the design reference.

## 3. Architecture and data flow

```text
Feature-flagged EDS homepage
  |
  +-- One existing Brand Concierge Web Client
  |     |
  |     +-- Existing Web SDK / configured Concierge services
  |           +-- Initial answer displayed inline
  |           +-- Follow-ups continue in the existing drawer
  |
  +-- Same-origin local search gateway
        |
        +-- Local Cortex REST /v1/query: primary retrieval, no synthesis
        +-- Local Cortex MCP: course-scoped retrieval
        +-- Community /search: read-only public topic retrieval
```

The gateway must not return service credentials or bearer tokens to the browser. The browser continues to use the site's existing Concierge configuration, consent behavior, locale routing, Web SDK, and conversation transport.

Concierge's configured knowledge source and the local Cortex result panels are separate integrations. The overview's citations are Concierge's citations; do not replace them with Cortex result indexes or claim that both systems used identical evidence.

The first search starts the answer, primary retrieval, courses, and Community requests independently. Working sections render without waiting for unrelated sections. Selecting a category, changing local filters, or paging results must not submit another Concierge message.

## 4. Homepage activation and EDS integration

Use the existing metadata feature-flag mechanism with a new `search-home` flag, together with the existing homepage predicate. Initially activate only the English homepage; other locale homepages remain unchanged until their content and Concierge routing have been validated.

- Unflagged pages retain their authored main content and existing search behavior.
- Flagged non-homepage pages do not become search homepages.
- On the opted-in homepage, replace the main homepage experience, not the global header, footer, consent UI, or site-wide banner.
- Initialize the new block before other homepage blocks start fetching personalized content.
- Dynamically import feature modules only after the homepage/flag checks. Do not add heavy top-level imports to `scripts/scripts.js`.
- Keep `scripts/lib-franklin.js` unchanged.
- Evaluate LCP handling deliberately for the new above-the-fold block. Search chrome must not wait for Concierge, API requests, or below-the-fold content.
- Preserve existing locale/path helpers; do not rewrite global route parsing as part of this feature.

The local gateway proxies the existing AEM development server, providing a same-origin page and `/api/search/*` endpoints. For local preview only, it adds the feature flag to homepage HTML responses without modifying published authored content. It must preserve existing metadata flags. It must not substitute fixture HTML when the development server is unavailable.

The production bundle must not contain a hardcoded laptop service address. API URLs used by the block are same-origin gateway routes. Public branch previews without a deployed gateway are not represented as a working live integration.

Search queries, active tabs, selected filters, and the primary page are shareable through URL state. Use `q`, `tab`, `page`, and repeated facet parameters, preserving unrelated parameters. Back/Forward restores the view without duplicate AI submissions for a change that only affects presentation. A restored different query is a new search.

Keep the existing `/search` routes and their Coveo hash contracts unchanged. Do not change global header redirects in this phase.

## 5. Brand Concierge overview and conversation

### Existing integration to extend

The [Concierge wrapper](../../../scripts/brand-concierge/brand-concierge.js) owns the Web SDK instance, mount element, native drawer, query submission, response events, analytics, and cleanup. Extend that wrapper instead of introducing a second Concierge SDK or parallel conversation implementation.

The existing [configuration module](../../../scripts/brand-concierge/brand-concierge-config.js) owns locale configuration and transcript settings. Preserve its default behavior outside the flagged homepage.

### Required live feasibility gate

Before adopting the inline-to-drawer implementation:

1. Mount and initialize the real Web Client once in the inline host.
2. Submit one initial search and receive a real answer.
3. Record the emitted conversation ID.
4. Submit a context-dependent follow-up and relocate the same mount element into the existing drawer without another bootstrap.
5. Confirm that the initial answer remains in history, the follow-up uses that context, and the conversation ID remains unchanged.
6. Close and reopen the drawer; verify preserved history and no duplicate initial request.
7. Repeat at a mobile viewport and exercise keyboard focus and Escape.

Use lifecycle and response events to verify submission and completion, rather than assuming success after a timeout. Observe network requests and emitted identifiers without exporting tokens or transcript content into test artifacts.

BCOS source establishes that backend history is conversation-scoped; it does not prove that the Web Client tolerates relocation. If this gate fails, stop and present the concrete SDK limitation for a revised design. Do not silently substitute pasted context, DOM scraping, a second widget, or a fresh conversation.

### Presentation states

- **Idle:** search field and uncluttered homepage introduction; no fabricated answer or category counts.
- **Initial search:** inline overview owns the live Concierge mount. The SDK renders answer content, citations, disclaimer, feedback, and its follow-up input.
- **Overview ready:** style the host to match C while keeping citations, legal copy, links, focus behavior, and error messages accessible.
- **Follow-up submitted:** open the existing modal drawer, move the same mount into it, and collapse the main overview to a query-based summary and a Reopen conversation control.
- **Drawer closed:** retain the live conversation and collapsed summary. Reopening does not generate a new turn.
- **New explicit search:** start a new search-owned conversation using verified client reset behavior. Do not append the new query to an unrelated conversation or erase unrelated saved conversations.
- **Failure:** retain the user's query or unsent follow-up and show an explicit error. Search results remain usable.

Do not copy the SDK's answer HTML into a second renderer. The collapsed summary can name the original search; it must not pretend to be a newly generated or extracted answer.

Initialization, reset, and submission must report actionable failure to the homepage controller. Fix tightly coupled wrapper paths that currently resolve without proving the requested operation occurred. Existing drawer behavior on other pages must remain unchanged.

## 6. Cortex retrieval and normalization

### Local configuration

Use the local Cortex checkout already identified by the user. Preserve unrelated work and existing operational settings.

- Keep real IMS verification enabled. Do not switch on an authentication bypass to make the integration work.
- Admit the configured gateway client with public-only visibility and retrieval-only permissions. Because Concierge now owns synthesis, this integration does not need `allow_synthesis: true`.
- Ensure Cortex's IMS environment matches the PAC token issuer configured by `IMS_BASE_URL`.
- Enable the documented `video_chapters` configuration using existing Cortex-side environment references, not embedded connection strings.
- Verify that the configured video collection contains documents, its search indexes are queryable, and its declared locale matches the requested language.
- Report a missing video credential or unusable index as a setup blocker; do not describe an enabled-but-empty leg as working.
- Bind the locally launched API to loopback and verify readiness before connecting the gateway.

The gateway's `CORTEX_BASE_URL` will be updated to the selected local API address during implementation. Do not change staging or production Cortex configuration.

### Primary search

Send `POST /v1/query` with the trimmed query, explicit locale, `limit: 10`, and `synthesize: false`. Never increase this limit to fill pages after deduplication.

Normalize content using returned source URLs, titles, headings, snippets, media signals, and resolved taxonomy labels:

- Group chunks by canonical content-page URL, ignoring fragment and tracking variations.
- Preserve the highest-ranked representative, useful matching passages, and relevant media metadata.
- Do not merge unrelated pages or manufacture missing titles, durations, taxonomy labels, or course metadata.
- Count unique rendered pages after deduplication, not the upstream number of chunks.
- Display five unique pages per screen; the final screen can contain fewer.
- Hide pagination when only one screen exists. Clamp stale page state after filtering.
- Clearly label the scope as the retrieved set, with at most 10 primary chunks before deduplication.

Video-chapter hits belong in Videos. A content page containing a video may appear in Search and contribute a video entry; identify these as different presentations of the same source, not additional unique content pages.

Use the existing [faceted-search integration](../../faceted-search.md) through its lower-level configuration/source extension points, with C-specific result rendering. Reuse shared filter state, facet UI, pagination, and URL conventions instead of creating a parallel listing framework.

Do not apply the collection source's literal substring matching to an already-ranked semantic response. The source adapter must preserve Cortex ranking and the shared controller's cancellation/error contracts.

### Courses

Retrieve courses independently through Cortex MCP `search_documentation`, using `filters.content_types: ["course"]`, explicit locale, and a separate limit of 10 chunks.

- Deduplicate into real course destinations before rendering.
- Course retrieval does not consume or increase the primary search limit.
- Inspect MCP tool errors even when HTTP status is 200.
- Honor `relaxed_filters`; do not label unrelated returned articles as courses after an upstream content-type relaxation.
- Only render course entries whose returned destination establishes that they are course pages.
- Show available metadata only. Missing duration, level, image, or enrollment state is not permission to invent it.
- If no actual courses are returned, use an explicit empty state.

### Videos

Derive video entries from the primary retrieved evidence's real chapter/media fields and embed URLs. Group chapters by their underlying video, retaining useful returned timestamps.

- Display one row per video, never C's old horizontal strip.
- Preserve returned deep links and distinguish a chapter offset from a whole-video duration.
- A page-level `has_video` flag alone is insufficient to invent an embed URL.
- Use safe existing video handling where compatible. A validated source link is preferable to a fake player or an unsupported embed.
- Distinguish no matching videos from a degraded/unavailable video backend.
- Do not issue speculative expanded queries or raise the primary limit merely to populate this tab.

### Facet scope

Build Feature, Subfeature, Level, and Topic choices from resolved labels on retrieved Cortex content. Never show raw unresolved taxonomy identifiers as user-facing labels.

- Facet counts exclude their own selection and respect other selected facets.
- OR within a facet; AND across facets.
- Subfeature is enabled when exactly one Feature is selected. Its available values come from matching returned items, not an invented taxonomy hierarchy.
- Missing metadata does not become an artificial Unknown facet.
- Filters refine the retrieved primary pages and their derived video entries. Apply the same selections to course entries only using metadata actually returned for those courses.
- Preserve the query-based AI answer when filters change; explain that the overview is based on the search query.
- Community is query-scoped, not Cortex-taxonomy-scoped. State this visibly when Community is selected rather than pretending its tags are equivalent to Cortex features.

The explicit Community scope and retrieved-set count labels are necessary clarifications to the simulated prototype, not a visual redesign.

## 7. Community integration

Use the documented read-only Search API:

```text
POST /oauth2/token
GET /search?q=<query>&page=<positive integer>&pageSize=5
```

The gateway uses the OAuth client-credentials grant with the `read` scope. It must not request write privileges or impersonate a community member.

- Render only public content permitted by the endpoint's default public-content contract. Do not use user, moderator, or permission overrides to expand access.
- Normalize returned topic type, title, URL, text excerpt, category, creation date, tags, and answer status when available.
- Do not expose private author IDs or raw API payloads to the frontend.
- Resolve and validate destinations against the configured community host.
- Treat provider HTML as untrusted. Render snippets as text, not executable markup.
- Display one topic per full-width row.
- Load five rows initially. Load more appends the next API page, deduplicating by stable topic identity.
- The verified response contains a `community` array without a total count. Label any count as loaded results; do not invent a global total or final page number.
- Stop offering more after a short or empty upstream page. Preserve already loaded rows if a later page fails and offer a retry for that page.
- If taxonomy filters are selected elsewhere, make it clear that Community still matches the query rather than those Cortex-only facets.

## 8. Gateway and credential boundaries

Implement a small local Node service using existing repository dependencies. Separate credential handling/provider adapters from normalized public response shaping. Do not build an arbitrary URL proxy.

The gateway:

- Binds to `127.0.0.1` and validates accepted Host/Origin values.
- Proxies only the configured local AEM development server for non-API content.
- Exposes explicit search, course, and Community operations under `/api/search/`.
- Accepts only validated query, locale, and bounded pagination input; not provider URLs, client IDs, authorization headers, or arbitrary filter objects supplied by the browser.
- Enforces the 10-chunk Cortex limit server-side.
- Authenticates to each provider server-side and caches tokens only in process memory until their provider-declared expiry, refreshing with a safety margin.
- Uses the IMS PAC authorization-code exchange: client ID, client secret, service code, and the configured IMS token endpoint. Do not use the earlier client-credentials assumption for Cortex.
- Uses token lifetimes from the actual provider contract; do not assume IMS and Community use identical expiry units.
- Does not log tokens, PACs, secrets, full upstream bodies, or full conversation content.
- Uses bounded timeouts and cancellation. Does not blindly retry synthesis, conversation turns, credential failures, or non-idempotent operations.
- Returns normalized, bounded errors and correlation IDs, distinguishing denied access, timeouts, rate limits, unavailable services, and malformed provider responses.
- Must not serve its credential file, even through the development proxy.

Load the external environment file at `~/.config/exlm-search/.env`; never put its contents into the repository. Its agreed keys are:

```dotenv
COMMUNITY_API_BASE_URL=
COMMUNITY_CLIENT_ID=
COMMUNITY_CLIENT_SECRET=
COMMUNITY_SCOPE=read
CORTEX_BASE_URL=
CORTEX_CLIENT_ID=
CORTEX_CLIENT_SECRET=
CORTEX_SERVICE_CODE=
IMS_BASE_URL=
```

Video-store, embedding, and other Cortex backend credentials stay in Cortex's own environment. The ExL gateway does not need database credentials.

Restrict gateway sources and tooling from EDS delivery through the repository's serving exclusions. Production packaging, external ingress, abuse controls, and an approved publicly reachable service are outside this local phase.

## 9. UX, safety, and accessibility

- Keep C's layout, typography, rounded search control, spacing, and restrained visual hierarchy.
- Keep the initial homepage uncluttered; do not prefill a fake search.
- Search is the default category after every new query.
- Show Search, Videos, and Community. Known issues is absent until its provider exists.
- Preserve keyboard tab navigation, selected-state semantics, labeled panels, visible focus, and appropriate loading announcements.
- Keep one visible conversation input and one active widget; no duplicate IDs, hidden focusable clone, or offscreen second client.
- The drawer traps focus, supports Escape, restores focus appropriately, and becomes full-screen on mobile using existing dialog behavior.
- Highlight query terms safely in search-result titles/snippets. Do not inject highlight HTML into raw provider content, URLs, or SDK-owned answer markup.
- Validate navigation/embed URLs and reject unsafe schemes. Retrieved content and source-authored links are not trusted executable UI.
- Keep legal and AI accuracy notices supplied by Concierge visible.
- Cancel or ignore stale search responses so an older query cannot replace the latest results.
- Do not automatically resubmit failed Concierge turns; make any retry an explicit user action with duplicate-submission protection.

## 10. Verification and acceptance

### Evidence already collected

Read-only checks on 2026-12-10 established:

- The supplied IMS PAC credentials exchange successfully.
- Staging Cortex retrieval returns HTTP 200.
- Staging Cortex synthesis returns HTTP 403 at the `allow_synthesis` gate. This no longer blocks the selected design because Concierge owns the answer.
- Staging advertises keyword/vector retrieval, not video-chapter retrieval.
- Community read-scoped authentication and a real `/search` request return HTTP 200.
- The local Cortex configuration contains LLM/cache settings, no enabled video-chapter block, and no matching entry for the supplied client.
- The existing ExL wrapper bootstraps a single widget, tracks conversation IDs, and provides the drawer.

These observations are not evidence that local Cortex, video retrieval, or widget relocation already works.

### Required checks

1. Pass the live Concierge feasibility gate before adopting the placement design.
2. Start local Cortex with real authentication, verify health, retrieve public results, retrieve actual courses, and prove that the video leg returns a real chapter for a representative query.
3. Verify that primary Cortex requests always use `limit: 10` and never request synthesis.
4. Test chunk deduplication, five-result pagination, fewer-than-five results, stale page state, label-based facets, and missing metadata.
5. Test course-filter relaxation and MCP HTTP-200 tool errors without fabricating course entries.
6. Test Community page loading, deduplication, missing totals, unsafe content/URLs, partial-page completion, and retry after a later-page failure.
7. Test each provider failure independently while confirming other sections remain usable.
8. Test stale-query cancellation and that tab/filter/page changes do not create AI turns.
9. Verify flag-off homepage behavior, non-homepage behavior, unchanged legacy search redirects, and unchanged Concierge behavior outside the opted-in page.
10. Exercise real Chrome at desktop and mobile widths, including tab visibility, vertical rows, focus, drawer reopen, and a new search.
11. Run focused Node tests plus ESLint, Stylelint, and Prettier on changed files. Run related shared-faceted-search tests if its behavior changes.
12. Run the repository's `npm run quality` gate before opening a PR. Use the documented Docker workflow for committed visual baselines; do not use host-rendered screenshots as replacement baselines.

The deliverable is a working local, feature-flagged homepage with real data, documented startup commands, passing scoped checks, and explicit evidence for conversation continuity. A mock-backed browser test alone does not satisfy live-integration acceptance.

## 11. Implementation boundaries and review handoff

Expected change areas:

- A new block under `blocks/` for the search homepage and its scoped CSS.
- A small feature-gated homepage bootstrap and same-origin API adapter under `scripts/`.
- Targeted extensions to the existing Concierge wrapper and styling for inline/drawer placement.
- Lower-level shared faceted-search integration where needed, without altering unrelated listing behavior.
- Local gateway tooling and focused tests under `tools/`, plus serving exclusions and directly related documentation.
- Local Cortex configuration changes only; no BCOS source modifications.

Use existing EDS decoration, placeholders/localization, dialog, configuration, and analytics conventions. Keep new dependencies out unless an implementation requirement cannot be satisfied by the existing toolchain.

The next step is review of this written specification. After approval, create an implementation plan with the live Concierge feasibility gate first, followed by local Cortex setup, gateway adapters, EDS integration, and end-to-end verification. Do not treat approval of this specification as proof that the feasibility gate has passed.
