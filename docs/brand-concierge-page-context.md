# Brand Concierge article-context pilot

This opt-in pilot implements the web-agent callback from the **Ambient Context
Client Integration Guide**, sections 6.1 and 6.2. It does not configure BCOS or
enable page context in production.

## Enable on stage or the approved branch preview

Use an existing documentation article, for example:

```text
https://experienceleague-stage.adobe.com/en/docs/experience-manager-cloud-service/content/overview/introduction?bc-page-context=on
```

The approved branch preview also supports documentation/tutorial articles:

```text
https://bc-page-context--exlm--adobe-experience-league.aem.page/en/docs/experience-manager-learn/sites/page-authoring/page-authoring-overview-feature-video-use?bc-page-context=on
```

The callback runs only with `bc-page-context=on` on the stage CDN, ExL stage
`aem`/`hlx` preview/live hosts, or the local development hosts `localhost`,
`127.0.0.1` and `experienceleague-local.adobe.com`, plus the exact branch hostname
`bc-page-context--exlm--adobe-experience-league.aem.page`. It does nothing on production
CDN or production preview hosts, even with the parameter. Other development
preview hosts and the homepage are not enabled. The parameter is not automatically carried across
navigation: opt in again on each test page.

The existing Web SDK 2.31.1 and `stickyConversationSession: true` are unchanged.
Local testing must use an approved test datastream/concierge; a local hostname
alone does not select a stage backend.

## Content contract

Proposed namespace: **`_exlm.brandConcierge`**. The BC owner must approve these
names and configure matching paths before an end-to-end test.

| Field              | Source                                                                      | Maximum characters |
| ------------------ | --------------------------------------------------------------------------- | ------------------ |
| `pageUrl`          | Current origin and path, without query or fragment                          | 512                |
| `pageName`         | Document title                                                              | 180                |
| `product`          | Existing `solution` metadata, then `product`                                | 120                |
| `productVersion`   | Existing `version` metadata; blank when unavailable                         | 120                |
| `language`         | Canonical BCP 47 document language; blank with a console warning if invalid | 35                 |
| `pageContent`      | Current authored documentation text                                         | 2400               |
| `contentTruncated` | String `true` or `false`                                                    | 5                  |

Page name also populates `web.webPageDetails.name`. A valid language populates
`environment._dc.language`. Existing identity, typed `data`, other tenant fields,
and conversation fields are preserved.

Only pages with `theme=docs`, `type=Documentation` or `type=Tutorial`, and the decorated documentation
column are eligible. Text comes from ExL's authored main-content DOM because these
pages have no article render store. This is intentionally narrower than a generic
whole-page scraper: it excludes hidden content, forms, editable regions,
navigation, sidebars, icons, final-section widgets, and blocks other than static
list, note, code and table blocks. Some article text in other block types is
therefore omitted. Off-screen article text is eligible; CSS-hidden text is not.
There are no new authoring fields, selection tracking, cross-page memory, or
turn-zero suggestions.

The synchronous callback rereads the current DOM and metadata on each BC event;
it holds no prior-page text. If `og:url` still points to a different path during
navigation, it sends no custom context. Empty article text stays blank and is
explicitly identified as unavailable by the manifest template.

Only the proposed `pageUrl` field is sanitized. Alloy's existing automatic URL and
referrer collection is unchanged; do not test with sensitive URL parameters.

## BC manifest handoff

Ask the concierge owner to add this under `controls` in the **test concierge**.
This is a handoff example, not a deployed manifest:

```json
{
  "ambient_context": {
    "fields": {
      "page_name": "_exlm.brandConcierge.pageName",
      "page_url": "_exlm.brandConcierge.pageUrl",
      "product": "_exlm.brandConcierge.product",
      "product_version": "_exlm.brandConcierge.productVersion",
      "language": "_exlm.brandConcierge.language",
      "truncated": "_exlm.brandConcierge.contentTruncated",
      "page_content": "_exlm.brandConcierge.pageContent"
    },
    "template": "Current article context (blank fields are unavailable):\nPage: {page_name}\nURL: {page_url}\nProduct: {product}\nProduct version: {product_version}\nLanguage: {language}\nArticle text truncated: {truncated}\nArticle text (blank means unavailable; not the full page when truncated):\n{page_content}",
    "use_when": "_exlm.brandConcierge.pageUrl",
    "max_chars": 4000
  }
}
```

The compile API uses `ambientContext`, `useWhen` and `maxChars` instead. Paths are
case-sensitive. No manifest changes can be made from this repository.

## Validation and release boundary

Run the focused JavaScript lint check:

```sh
npx eslint scripts/brand-concierge/brand-concierge-page-context.js scripts/brand-concierge/brand-concierge.js
```

On the configured test concierge:

1. Inspect `brand-concierge/conversations`: `events[0].xdm` must contain the
   proposed fields; typed `data` and identity must remain unchanged.
2. Use a harmless unique article fact/canary and ask about it. Ask the BC owner
   for the matching rendered model context and request ID. A successful network
   response alone does not establish that the manifest used the fields.
3. Navigate to another article with opt-in enabled, then ask about its product
   and version. Check that the payload contains no previous article text.
4. Test missing version/content and an explicitly different user topic. The
   assistant must not invent missing fields or override the explicit request.
5. Verify production remains unchanged even with `bc-page-context=on`.

The known backend history bias on vague topic changes is not fixed here; no
conversation reset is introduced. Model behavior and grounding still need the
BC-side tests above.

Before any production rollout, obtain the required privacy/security and legal
approvals, agree on consent behavior and namespace, and have the AEP owner verify
schema/ingestion behavior. Custom XDM reaches BCOS regardless of AEP consent and
can also be retained in AEP and model traces. This opt-in pilot is not consent
management and must use approved public documentation only.
