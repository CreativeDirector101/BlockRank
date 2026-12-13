# BlockRank’s hosted Maps scan

Keiki’s authored tool `blockrank_maps` handles the one-text scan for the authorized owner in a direct iMessage conversation. The tool verifies the listing and runs the same keyword at nine positions by default. Use the [feature guide](../FEATURES.md) for optional grid settings, coverage and caps.

| Action | Inputs | Result |
| --- | --- | --- |
| `scan` | `business`, full `address`, `keyword`, optional `limit_cents` | Listing, grid, competitor ranks, sampling time, verified coverage and available Monid charge |
| `last` | None | The owner’s last saved report, free of new searches |
| `check` | None | Credential availability and configured limits, free of searches |

Each verified cell shows the shop’s observed rank. Absence from all ranks 1–20 yields `>20`. When coverage through 20 is incomplete, absence from all ranks 1–5 yields `>5`. An absent shop with incomplete coverage of the first five gets `?`. `queries_completed` counts valid location pages and `checked_count` counts locations with a verified rank or lower bound. Competitor names and positions come from each point’s `leaders` field.

## Additional tools

[Apple Maps](apple.md) uses `blockrank_apple`. [AI search](ai_search.md) and [local research](research.md) use `blockrank_research`. [Schedules](scheduling.md) are managed by `blockrank_maps`. All require the original authenticated owner. Each tool has a no-search check, and no runtime argument can select the identity, provider URL or credential.

## Keiki setup

1. Assemble the three hosted tools with `await buildTools(ownerDigest)` from `hosted.mjs`. Generate the owner digest with the exported `contactHash` function and the authorized US phone number including country code. Supply that number privately during setup. The published function contains the digest. The array contains each tool’s name, source, description and input schema. Do not log or commit the generated payload. Each source must stay within 24,000 characters.
2. Register each payload on the intended Keiki agent. Enable the loops capability for opt-in schedules. Do not create a loop during setup. It uses Keiki’s authenticated contact context, contact-scoped `ctx.userState`, hosted `ctx.fetch` and `ctx.secrets.get`. Monid requests go to `https://api.monid.ai` and use a credential scoped for this integration.
3. Save that credential in the agent’s Keiki secrets as `BLOCKRANK_MONID_API_KEY`. Keep it out of chat, source files and tool arguments. Use `action:"check"` to confirm the agent sees the secret. A successful check confirms configuration only. For an end-to-end test, send the scan request from the authorized iMessage contact, match the completed grid to its receipts, then confirm that a follow-up returns the same result with `action:"last"`.

## File delivery

Use a Keiki build script targeting `files` on BlockRank only. Run `python3 one-text/package_renderer.py` from the project root and use its output as the script content. The generated script installs a single-purpose Python executable under the sandbox home, with an atomic rename after a readiness check. It expects Linux, Python 3.11+, Pillow 10.1+, timezone data and DejaVu Sans or Liberation Sans. The renderer uses the standard Python SQLite module. It works offline and needs no credential. Street detail is optional. Include the absolute executable path `/home/daytona/.blockrank-visual-v1/blockrank-render-v1` and its basename `blockrank-render-v1` in the agent's command allowlist. Keep existing command restrictions. Verify that the executable with argument `check` reports all five file modes and seven text analyses. The offline HTML dashboard uses native form controls with CSS. It has no remote assets or scripts. Browser support for :has() is required.

Use the prompt in `AGENT.md`. The default program calls the hosted scan and passes its response directly to the renderer as percent-encoded JSON. It encodes shell punctuation, restricts the format to a fixed set, and limits the argument to 125,000 characters. If it cannot safely render the result it returns the verified text. The agent uses `send_file` for a conversation-relative path and a short caption. A denial stops processing before a file is produced. The owner must initiate a live test in iMessage. Keiki's private tester has a separate identity.

The north-up grid uses half-mile spacing. Dots represent returned listing coordinates. For eligible US points the packaged renderer requests public road geometry from [Census TIGERweb](https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation_LargeScale/MapServer) for a rounded geographic rectangle. It sends no keyword, listing, contact or credential. A missing response, unsupported region or network problem leaves an honest grid. The local renderer defaults to no network. Set `BLOCKRANK_STREETS=1` to opt in locally.

Tapping a PDF pin opens the corresponding detail page. The map links open the sampled coordinates in Google Maps, where results can change. The third page from the end counts each distinct competitor by Google Place ID once per pin. Top-three and top-five denominators exclude points without evidence for that particular cutoff. Four returned results can rule out the top three while leaving the top five unknown. The second-to-last page offers suggested checks based on the available shop category, ratings and positions. Rankings alone cannot explain the reasons for a result.

The final page shows up to five recent matching scans. The renderer keeps up to twelve summaries per shop, search phrase and exact grid in a conversation-local SQLite file. The key hashes the Place ID, normalized phrase and all nine coordinate pairs. Only timestamps, positions, bounds and visibility counts go into the summaries. A repeat file export does not count as another scan. Rebuilding or clearing the workspace may clear the history. The saved Maps tool result is stored separately. The trend comparison excludes uncertain rank changes and uses the shared measurable points for top-three coverage. No scheduled search runs before owner activation.

CSV exports include the observation time, search term and coordinates, target rank or bound, and the available listing details for each observed row. A missing search yields no listing rows. Legacy saved scans may contain only leaders and lack coordinates. Exports of such scans are limited to the saved fields. A saved result keeps its original date and has no new Monid search cost.

## Budget and duplicate requests

The maximum owner allowance is 5¢ of Monid data per scan. A lower limit in the request takes precedence. At the current Google Maps cap of $0.002 per one-page query, the default ten Monid operations cost at most 2¢ including the listing lookup. A budget below that quote or a higher live price stops new spending. Keiki model, hosting and messaging charges are separate.

The hosted operation uses the owner, normalized query and a 30-minute reuse window to identify duplicate requests. It reuses stable Monid idempotency keys across retries. The last report is saved in Keiki's contact-specific state. Incomplete receipts stay unverified. [Monid run API](https://monid.ai/docs/api-reference/runs/start-an-endpoint-run)

## Offline tests

From the project directory with Node 22+, Python 3.11+ and Pillow 10.1+, run `node --test` and `python3 -m unittest discover -s one-text -v`. The integration test executes the prompt’s actual delivery program against a simulated owner request and the local renderer, then checks saved PDF and CSV exports and the saved text analyses and dashboard. The tests use simulated Monid responses and check budget enforcement, repeated requests, response loss, receipt matching and the distinction between a partial page, a verified top-five exclusion, and full top-20 coverage.


## Retention and privacy

Contact-scoped state retains matching results for replay. The private renderer stores up to 12 summaries per comparable grid and up to 500 observation summaries for the portfolio in the conversation workspace. It records each observation once. Dashboard exports contain only the selected report and its matching history. Analytics CSV can contain many shops. Generated exports are attachments, never publicly published by this code. Clear the workspace to remove local history according to the host retention policy.
