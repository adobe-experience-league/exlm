# Local search-home preview

This work is an unfinished, local-only integration. Do not enable the feature in production or expose the gateway
publicly. Known issues has a clearly labeled, not-connected placeholder tab until the support API is available.

Voice search (mic, `vpctl` install, secrets, run order): see [VOICE.md](./VOICE.md).

The gateway reads `~/.config/exlm-search/.env`. It requires `CORTEX_BASE_URL`, `IMS_BASE_URL`,
`CORTEX_CLIENT_ID`, `CORTEX_CLIENT_SECRET`, `CORTEX_SERVICE_CODE`, `COMMUNITY_API_BASE_URL`,
`COMMUNITY_CLIENT_ID`, and `COMMUNITY_CLIENT_SECRET`. Do not copy credentials into this repository.
Community authentication uses only its `read` scope. The gateway binds to loopback and proxies the local AEM
server at `http://127.0.0.1:3001`.

The local Cortex instance must use real IMS authentication and admit the gateway client for public, retrieval-only
access. **Do not start it with the unchanged `.env.dev`**: that file currently enables development authentication.
Use a private runtime environment with the existing admitted clients preserved and `AUTH_DEV_MODE=false`, then remove
that temporary file after stopping Cortex. Its `video_chapters` configuration must point to the populated video
collection. The configured content and media hosts are explicitly allowlisted in the gateway.

Once that environment has been prepared, start Cortex on `127.0.0.1:8000`, AEM with
`aem up --port 3001 --no-open --no-stop-other`, and the gateway with `npm run search:preview` at
`http://localhost:3418/`. The explicit AEM port avoids the CLI's automatic worktree port, which conflicts with the
gateway. Port 3418 reuses the already-approved Concierge surface configuration.
The gateway activates the experimental homepage; it remains an incomplete implementation preview, not a release.
The existing standalone prototype on port 4173 is separate. Stop each process explicitly when finished.

Use the preview without `martech=off` to exercise the AI overview. That testing flag disables Concierge,
as it does elsewhere on the site; document, course, video and Community retrieval remain available.

The local gateway adds the `search-home` feature flag only to successful homepage HTML. Cortex counts describe the
retrieved set, not the full corpus; Community results are scoped to the query rather than Cortex facets. Concierge
and Cortex use separate knowledge sources. The Concierge SDK's current-session reset has not yet been verified when
an unrelated session was already active. A live homepage check exercised Cortex, videos, Community, the AI overview,
and a same-conversation follow-up. If an initial Concierge submission is not acknowledged, later submissions are
disabled until page reload because the SDK does not identify its submission events. This prevents a late event from
being mistaken for a new search; it does not establish isolation of an unrelated active session. Complete
URL/navigation behavior and final visual comparison still require further verification.

## Search presentation

The landing headline is “Unified search. Intelligent answers.” with the second line using the same
gradient as the search-focus border. The supporting line connects the experience to Adobe expertise, learning
and community; there is no redundant eyebrow.

Design C uses one paginated result list, with two-line titles and snippets. One query-scoped Recommended
courses rail uses the original mockup's illustrated cards and “Go from knowing to doing” heading. It remains visible
on Search, Videos, Community and Known issues: alongside content on desktop and above it
on mobile. The rail starts 16px below the tabs on every category; filters live with the results column so they do not
shift the course rail. Search-to-overview spacing is 16px, and tab headings do not inherit large global top margins.
Search results override the shared hub's top border, result-column padding and side gutters. The first result starts
12px after the compact retrieved-set note, without an extra card-top padding. Known issues keeps its accessible
tab/panel name and honest placeholder copy, without repeating the tab title as a content heading.
Document facets do not hide course recommendations. Real single-slug and nested course URLs are accepted,
while course indexes, documentation and unsafe destinations are excluded. Try **Administer and maintain Adobe Workfront**
to retrieve the **Administer and maintain Adobe Workfront I** course.
Video and course cards show up to three returned tags and a two-line cleaned excerpt when usable.
The decorative “LEARN / PRACTICE / GROW” label is centered; course titles remain left-aligned.
The rail and cards retain the mockup's warm beige/cream palette. Illustration colors follow structured difficulty:
Beginner uses lavender, Intermediate sage and Advanced sand, regardless of recommendation order.
Missing, unrecognized or mixed levels use a neutral treatment rather than implying a difficulty. Authored-level
enrichment updates the treatment without replacing the card. Repeated labels are removed case-insensitively, and level appears once in the course metadata
row rather than repeating as a tag. That row uses middle dots: “Beginner · 30 min · 6 modules,” omitting unavailable
fields. Level comes from Cortex when supplied, with authored page metadata as a fallback; a free-course label is not invented.
Course trailing-slash and tracking variants share one destination. Courses with matching normalized titles,
product sets, level sets and language are grouped even when Cortex returns different version URLs; a title alone
is insufficient. Validated alternative URLs remain available: if the first authored lookup fails, the next is tried
within the same eight-second bound. A successful alternative updates the existing course link without replacing it
or losing focus; if every lookup fails, the course remains visible with an explicit notice.
Converter tables and missing metadata are omitted; descriptions and durations are not invented.
Courses prefer an authored description field from returned converter metadata, including a primary-search passage
with the exact same course URL, over a partial excerpt.
Duration and module count load independently from each recommended course's same-origin authored page,
using the shared course metadata extractor. Duration uses the course breakdown's total time; module count uses
its unique nonempty module links. These details do not come from Cortex, delay search, or replace a focused card.
Missing fields are omitted. Failed or timed-out lookups show a course-details notice without hiding the course;
new queries cancel pending lookups and ignore stale responses.
Snippets extract readable text from common Markdown, HTML and converter-generated ASCII tables without exposing
formatting delimiters; code identifiers and readable link labels are preserved. Result metadata shows a destination-derived
content badge and returned product/level labels without fabricating missing values.
Only query-matched product, feature, subfeature and topic phrases verified by returned metadata receive bold emphasis.
The verified Experience Manager product family also admits its established AEM acronym; unrelated products do not.
Longer phrases take precedence, with at most two distinct matches per result and one emphasis per phrase, snippet first
so the bold text stands out against regular body copy. Title-only matches still receive emphasis.
Unverified query words receive no emphasis. Section loaders respect reduced-motion settings.
All filters shows the selected count and opens grouped facets in a desktop side sheet
or mobile bottom sheet. The sheet resets the shared sidebar backdrop and border so its title and actions remain
visible without horizontal scrolling. Up to four common returned feature/level/topic chips share the same filter state
and display current retrieved-set counts. Duplicate labels across groups use the most common returned facet; the group
is identified in the accessible label and hover title. Their order stays stable for the query; unavailable choices are disabled.
Search and Videos retain separate suggestion lists: video choices and disjunctive counts come only from returned videos,
while selections remain shared. Clearing conflicting filters restores suggestions when no choices were available.
Quick selections are not duplicated as active chips; other selected filters remain visible after the sheet closes.
All filters includes a sliders icon. It, suggested filters and additional selected filters use fully rounded,
compact 32px pills with regular-weight 12px text and subdued borders. Try asking retains the earlier light
12px regular text, border and 8px by 12px padding with rounded corners, without a forced height.
All filters, enabled suggestions and additional selected pills share Try asking's lavender hover background and
border. Selected suggestion text remains blue and its selected fill returns on pointer exit; disabled suggestions
do not receive the actionable hover style.
Clickable chapter ranges remain rounded 44px controls.
The mobile chip row scrolls independently without making the page overflow. Unsupported price, rating or editorial
filters are not fabricated.

Search and Videos tab counts describe the filtered retrieved set, not corpus totals. Community counts describe
loaded discussions, with `+` while another page may be available. Failed or pending retrieval does not imply a zero count.
The most recent completed primary response is retained while a replacement query is pending, so Back navigation
restores its videos and counts along with the cached document results instead of leaving a loading state.
Video rows use Adobe TV posters and chapter/time-range overlays. Relevant chapters and clickable range pills share one
wrapping row without a repeated timing sentence. Preview and timestamp controls open one reusable
16:9 modal with Close and Maximize/Restore controls. Playback starts only after an explicit action, using Adobe TV's
supported `t` parameter for the selected or first relevant chapter. Maximizing preserves playback; closing removes the
iframe and restores focus. Browser history navigation also closes playback, returning focus to the search input when
the original preview is hidden. Chapter end times are displayed when valid, not used to force an early stop.
Adobe TV URL variants are grouped by video ID, preserving their chapter timestamps and facets. Equal titles alone do
not imply the same video. Later duplicate passages fill missing duration and chapter end times without replacing
already-known timing.
Community cards display category, date and a textual Post, Question or Solved status, without repeating the Community
source label. Posts use pale blue excerpts, open questions neutral excerpts and solved questions green excerpts.
Public author credit, a blue title/rank badge and total likes received appear inside the excerpt when available.
Verified solved questions show the accepted-answer excerpt and its author, with separately labeled solution likes
and a Read answer link to the verified reply. Missing author, vote, view and accepted-answer metadata is not fabricated;
otherwise View discussion links to the original discussion.
Community sends the submitted query to `/search` and preserves the provider's ranked order, without a recent/popular
fallback. For solved questions, a read-only `/v2/questions/{id}?withBestAnswer=true` request verifies the accepted reply
and credits its public author, custom title or rank. Other supported questions, conversations and articles use their
read-only detail endpoints for public topic-author credit; a topic author is never presented as the solver.
Solution likes and the contributor's total community likes are
labeled separately. Raw liker IDs, private profile fields, and moderated or anonymous answers are not forwarded.
Missing contributor details leave the discussion visible with an explicit notice; cancelled requests still abort.
Each Community page requests at most five discussions, bounding the additional metadata lookups.

The idle homepage uses the gradient-accented unified-search headline, a compact
source-icon row and three clickable example searches. The supplied AI symbol appears at the beginning of the search input shell,
with an icon-only blue circular send button and the screen-reader label "Search Experience League".
The source row uses local 18px muted-gray Lucide Sparkles, Book Open, Circle Play, Graduation Cap and Messages Square
SVGs, without a runtime icon library. They remain decorative beside the text labels. Geometry comes from
[Lucide revision bc3f401](https://github.com/lucide-icons/lucide/tree/bc3f40176b3c9a1a1a926652a1c4de414d8d6356/icons);
only the stroke color is fixed to the row's gray. The upstream license is retained in
[lucide-LICENSE.txt](../../icons/lucide-LICENSE.txt). The separate search-input and overview symbols are unchanged.
Initial focus waits for EDS to reveal the section and does not override a control the user has already selected.
Example searches sit directly below the search box, followed by aligned source labels. The input and button share a
single focus-highlighted search shell with the Concierge pill's red-to-violet gradient border and a white autofill interior.
The redundant floating Concierge Ask a question entry is hidden only on this smart-search experience; inline follow-up and
drawer reopening remain available. Its large hero collapses when results appear; AI Overview is a flat page section
with the existing Concierge mount styled to blend into the page, not a separate purple card.
Preview-only extras (`blocks/search-home/search-home-extras.js`):

- **Recent searches** live in the browser's `localStorage` (`search_home_history`, newest 8). Clicking the box lists them,
  typing narrows them, and each can be removed or all cleared. Nothing leaves the device.
- **Suggestions as you type** start at three characters: matching recent searches first, then page titles from the same
  Cortex search the results use (after a 450 ms pause), keeping only titles that contain every typed word. They are
  retrieval-based, not popular or personalized suggestions, and there is no profile or next-best-action input yet.
- **Product shortcut:** when the typed text names a product (or a short alias such as AEP, AEM, CJA), the dropdown's first
  option is "Go straight to the product: Adobe <name> - Open the documentation hub". Choosing it opens the product's
  documentation hub in a new tab and leaves the search page as it was. The query-to-URL list is in
  `scripts/search-home/product-match.js`; a product without a verified hub URL is left out.
- **Feedback** thumbs under the AI Overview and under the results are stored locally (`search_home_feedback`) and also
  dispatched as a `search-home:feedback` event on the block. Nothing is sent to a server yet.
