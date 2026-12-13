# BlockRank · Feature guide

Text BlockRank in the authorized iMessage conversation. It checks a shop’s visibility, shows who appears ahead of it and suggests what to investigate.

## Start here

> Where does Sushi Tokyo at 627 Kings Highway, Brooklyn, NY 11223 rank for sushi?

The default search is one 3×3 Google Maps grid, half a mile between adjacent points. Say “on Apple Maps” to choose Apple instead. Ask for an estimate to check the price without a search.

### Use the saved result

| Text | What comes back |
| --- | --- |
| Audit pack | Heatmap, PDF, CSV and dashboard. The new PDF caption includes up to four keyword ideas. |
| Map again | The latest map with the original observation time |
| Dashboard | An interactive HTML file. Save and open it in a modern browser to select pins. If the channel blocks HTML, request the PDF. |
| PDF | A shareable report with tappable points and links to open the search coordinates |
| PDF branded Acme Studio | The same saved report with a custom name for this export only |
| CSV | Available listing rows, coordinates, ranks, ratings and review counts |
| Plan | A competitor comparison and three actions worth trying |
| Rivals | Competitors by top-three appearances and wins |
| Trend | Changes between the last two comparable observations, when available |
| Profile changes | Observed address, category, rating and review count changes when returned |
| Keywords | Suggested phrases from the shop, category and city, with no claims about popularity |
| Audit | A concise, client-ready visibility assessment |
| Portfolio | Recent results by location and keyword in this conversation |
| Analytics | A combined CSV for up to 500 saved summaries |
| Draft a reply to this review… | A draft based on the text supplied. The agent never publishes. |

These commands do not start new Monid searches. The dashboard contains the requested shop’s snapshot, competitors and history. The analytics file can include other shops. Check it before sharing it with a client.

### Request new data

| Example text | Maximum Monid data charge |
| --- | ---: |
| Run a single-point Google scan at the shop | 0.4¢ |
| Check Google Maps on a 3×3 grid with quarter-mile spacing | 2¢ |
| Check Google Maps on a 5×5 grid without the four corners | 4.4¢ |
| Check Google Maps on a full 5×5 grid | 5¢ with a verified matching Google storefront less than 24 hours old |
| Check Apple Maps on a 3×3 grid | 1¢ |
| Check Apple Maps on a 5×5 grid | 2.6¢ |
| Do ChatGPT, Gemini and Google AI Mode mention the shop? | 1.2¢ total, or 0.4¢ for one engine |
| Analyze my recent Google reviews | 0.014¢ for one sample of up to ten |
| Check Google Local Finder | 0.2¢ |
| Get live Google autocomplete suggestions | 0.2¢ |
| Look for possible local citation sites | 0.2¢ |

For Maps questions supply the name, street address and phrase, or refer to the saved report. Grid sizes are 1, 3 and 5 per side. Choose 0.1–5 miles between pins, with optional exclusions except the shop. For example, “Check Apple Maps for the same shop and phrase, 5×5, half-mile spacing, skip the corners.” Results sample up to 20 listings per point on grids of nine or fewer active positions, and five on larger grids. Each request checks the price and restricts the charge to the chosen operation. A missing receipt or incomplete response can leave a charge unconfirmed.

AI checks use a saved US Maps report. The four other research checks require a saved Google listing. AI name matches may refer to another branch. A domain in an answer might support a different business. Local Finder is a single nearby query. Review topics describe occurrences in a small sample.

### Optional scheduling

> Repeat my last Google scan every Monday at 9 am New York time for four weeks.

The agent should quote the location, phrase, timing and total. Only reply with the exact approval code if you want the series. A regular nine-point series has a maximum Monid data cost of 8¢ across four runs. Text “Schedule status” or “Stop my schedule” to manage it. One active series at a time, one to four daily, weekly or monthly checks, up to 24 points. The scheduled turn must carry the authorized owner’s identity. A missing identity blocks the scan. No scheduled run has been started or tested on a real line.

## Comparison with Local Falcon

This review uses the public [plan list](https://www.localfalcon.com/pricing/), [feature descriptions](https://www.localfalcon.com/answers/) and [terms](https://www.localfalcon.com/terms-of-use). No trial account was created or audited. Local Falcon restricts competitive access and automation. The capabilities below are independently implemented and do not promise the same data or scores.

| Workflow | BlockRank’s coverage | Remaining limits |
| --- | --- | --- |
| Local search grids | Google and Apple Maps, adjustable spacing and masked pins, mobile image, street detail where available | Storefront-centered, US-oriented. No large arbitrary polygons or nationwide bulk scans. |
| Reports and history | Top-three and top-five coverage, clickable reports, observed competitors, ratings, changes over time | Each metric excludes points lacking enough evidence. History builds as reports are processed in the same workspace. |
| Campaigns | Owner-approved scheduled Google scans, multiple location and keyword summaries | One short series at a time. No unlimited recurring campaigns. |
| AI tracking and suggestions | Three AI search services, source domains, local keywords and evidence-based recommendations | Single-area name checks. No volume estimates, full AI grids or guaranteed recommendations. |
| Reputation and profile monitoring | Recent review summaries, drafts, observed profile differences | No Google account edits, posting, autonomous review replies or continuous profile watch. |
| Agency sharing | Custom report name, sales brief, local HTML dashboard, PDF and analytics CSV | No hosted public URLs, full agency logo system, team accounts or automatic distribution. |
| Integrations | Keiki and Monid. CSV for spreadsheets and manual import | No connected Looker Studio, Zapier or n8n account and no public reporting API. |

## Real example and costs

At 8:38 p.m. Eastern on December 12, 2026, Sushi Tokyo was #1 at the shop and #4 half a mile west for “sushi.” Fuji led to the west. The top three were measurable at eight points and the top five at seven. A short result list may support one cutoff but leave the other unclear. The separately generated sample replays two real snapshots. The PDF and dashboard returned on iMessage each have one comparable observation. Repeated exports of a saved observation never count as new scans.

Local Falcon lists Starter at $24.99 a month for 7,500 credits and offers 100 introductory credits. The original Brooklyn scan cost 2¢ in Monid data for the lookup and nine Google searches. [Keiki hosting and messaging](https://onkeiki.com/pricing) are separate. This is an on-demand alternative for a shop’s neighborhood checks. Total savings depend on frequency, provider costs and hosting.

The new integrations passed local tests with simulated provider responses and hosted readiness checks. No new paid search, profile change or external post was performed. Actual results depend on each provider returning matching evidence. The December 12 iMessage test delivered all four saved attachments. A separate keyword message was blocked. The new PDF caption passed offline testing. Its delivery to an iPhone, new provider paths and scheduling still need live confirmation.
