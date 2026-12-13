# Apple Maps scans

An explicit request for Apple Maps uses the authorized owner’s existing Monid connection. Example message.

> Where does Sushi Tokyo, 627 Kings Highway, Brooklyn, NY 11223 rank for sushi on Apple Maps?

The hosted action is `apple`. Required fields are `business`, `address` and `keyword`. It shares the Google grid parameters `size`, `spacing_miles`, `exclude` and `cut_corners`. Each scan verifies a single storefront by name and address on Apple Maps before checking the chosen points. A cached match from the last 30 minutes reuses the same observation. A different platform never supplies the storefront identity.

## Data and cost

Monid’s catalog lists EveryInfra `/apple_maps/search` at $0.001 per call. BlockRank checks the current per-call quote and sends each search through Monid with that fixed maximum and an idempotency key. The number of calls is the count of included points plus one lookup. A lower customer allowance takes precedence and the tool never accepts a limit above 5¢. Keiki costs are separate.

| Included points | Listing lookup plus searches | Maximum Monid charge | Search depth per point |
| --- | ---: | ---: | ---: |
| Storefront only | 2 | 0.2¢ | 20 |
| 3 × 3 | 10 | 1¢ | 20 |
| 5 × 5 without corners | 22 | 2.2¢ | 5 |
| 5 × 5 | 26 | 2.6¢ | 5 |

## Evidence and limits

[EveryInfra’s Apple Maps search reference](https://everyinfra.com/en/apple-maps-api/search) describes an ordered set of places around optional coordinates. The adapter uses a keyword and latitude/longitude for each search. A receipt must match the request, provider, endpoint, time window, HTTP status and run ID. Apple’s search radius and result order can differ from an individual's device. Repeated results across nearby points are possible. The provider supplies no separate confirmation of the actual search center beyond the recorded request.

The adapter expects either the documented results array inside an object or the rows directly. Missing ranks, duplicate IDs, mismatched ID formats and incomplete pages never establish an exclusion from the top five. IDs remain strings. A five-star rating may be a partner rating displayed by Apple. Ten-point ratings and Apple’s percentage scores are omitted from star comparisons.

The tests use simulated receipts derived from the provider's documented schema and the Monid catalog. No paid Apple searches were used to prepare them. Run `node --test one-text/apple.test.mjs` from the BlockRank project root.
