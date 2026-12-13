# Optional checks on a saved Google Maps listing

Each check requires an explicit request from the authorized owner in a direct conversation. BlockRank reads the most recent verified Google Maps shop and keyword. No tool can write to the business profile or publish a reply.

| Ask | Action | What comes back | Monid data ceiling |
| --- | --- | --- | --- |
| Check recent reviews | `reviews` | Up to ten recent reviews, summarized by sample average, low ratings, missing replies and frequent topic words. | 0.014¢ |
| Get live Google suggestions | `suggest` | Up to seven Google autocomplete ideas for the saved phrase. Search volume is unavailable. | 0.2¢ |
| Check my citations | `citations` | Candidate sites from one organic results page for the business name and address. Check each candidate before treating it as a citation. | 0.2¢ |
| Check Google Local Finder | `local` | One Local Finder page near the storefront. A rank requires an exact Google Place ID or a matching verified CID. A missing match stays unverified. | 0.2¢ |

The review summary excludes reviewer names, links and raw text. Topic counts indicate mentions, which can be positive or negative. These numbers describe a sample. Local Finder is the extended list behind the local pack, distinct from the Google Maps grid.

Each action inspects its price before submitting the request and uses a fixed per-call cap. Repeating an identical check within 30 minutes reuses the saved result or originating request. The Monid key must allow these checks. Keiki usage is separate.

Run `node --test one-text/research.test.mjs` from the project root. Tests use simulated receipts and do not incur data charges.

## Provider references

- [Crawl4AI Maps reviews](https://crawl4ai.com/tools/google-maps-reviews)
- [Google autocomplete](https://docs.dataforseo.com/v3/serp/google/autocomplete/live/advanced/)
- [Google organic](https://docs.dataforseo.com/v3/serp/google/organic/live/advanced/)
- [Google Local Finder](https://docs.dataforseo.com/v3/serp/google/local_finder/live/advanced/)
