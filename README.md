# BlockRank

**Sushi Tokyo ranked first at its front door. Half a mile west, three restaurants came up ahead of it.** BlockRank turns a text into a local search report using Keiki for iMessage and Monid for search data.

[Watch the 24-second demo](examples/demo.mp4) · [Read the seven-page PDF](examples/sushi-tokyo.pdf) · [Download the CSV](examples/sushi-tokyo.csv) · [Save the dashboard and open it locally](examples/sushi-tokyo.html)

Text a business, its street address and one search term. The default one-text scan checks up to 20 Google Maps listings at each of nine points, half a mile apart. Choose Apple Maps, grid size, spacing and excluded positions in the message. The largest grids sample five results at each point. This is the on-demand neighborhood scan a small business might otherwise use Local Falcon Starter for. [Local Falcon pricing](https://www.localfalcon.com/pricing/)

## What a shop owner learns

“Where does Sushi Tokyo at 627 Kings Highway, Brooklyn, NY 11223 rank for sushi?”

The storefront ranked **#1**. Half a mile west it ranked **#4**, behind Fuji, AKIMORI and Lou Lou Lounge. Half a mile east, it was outside the top five. The sample below replays the real December 12, 2026, 8:38 p.m. Eastern iMessage result using the updated renderer. A storefront lookup and nine searches cost **2¢ in Monid data**. Five locations ruled out the top five, two gave exact ranks and two had too few results to resolve the top five.

<img src="examples/sushi-tokyo.png" alt="Nine locations around Sushi Tokyo. Number one at the shop and fourth to the west." width="380">

BlockRank checks one shop and search phrase per request and tracks portfolio summaries. Local Falcon Starter costs $24.99 per month for 7,500 credits. A team managing many campaigns or publishing profile changes may still need a broader platform. [See the service comparison](FEATURES.md). Keiki costs are separate from Monid data.

## What ran on iMessage

The first question produced a fresh scan. A later request retrieved that scan and delivered the image, PDF, CSV and HTML in one turn. The attached files contain the actual December 12 observation. The CSV has 61 appearances by 51 distinct listings, with repeat appearances at different locations. The PDF uses this scan as a baseline. A separate text with keyword ideas was blocked by the channel. The updated Audit pack puts ideas in the PDF caption. The caption change has passed replay testing and awaits a new iMessage request.

## Follow up by text

| Text | From the saved scan |
| --- | --- |
| Audit pack | Map, PDF with keyword suggestions in its caption, CSV and dashboard from the last saved scan. |
| Plan | A place to investigate, how the leader compares and three practical checks. |
| Rivals | Nearby competitors ranked by top-three appearances and first-place finishes. |
| Trend | Changes between comparable scans, or a baseline when only one is available. |
| PDF | Seven pages with nine tappable pins, local listings, competitors, actions and available history. |
| CSV | The available listing rows and observed ranks. |
| Map again | A compact map and a time-stamped caption. |

These follow-ups never start a Monid search. History builds from reports processed by this version in the same conversation workspace. It groups identical Google Place IDs, search terms and pin coordinates. Cached results count once.

## More commands

See the [full feature guide and cost table](FEATURES.md) for exact text examples. Use Dashboard, Audit, Keywords, Profile changes, Portfolio, Analytics or “PDF branded Acme Studio” for saved data. Apple Maps, AI checks, live suggestions, citation candidates, Local Finder and reviews need specific requests. A Google schedule requires a separate quote and approval. No loop is created by installation.

## Try the real-data replay

From this directory, use Python 3. The replay reads the included [L’industrie Pizzeria example](examples/williamsburg.png) from December 11, 2026 without making new searches. It generates a scan, saves it to a temporary contact folder, and answers three follow-ups from the saved results.

```sh
python3 replay.py
```

To render your own copy of the card, run `python3 replay.py --card sample.png` with Pillow 10.1 or newer installed. The text path uses the Python standard library. For the full test suite use Node 22+, Python 3.11+ and Pillow 10.1+. Run the following commands.

```sh
python3 -m unittest discover -v
python3 -m unittest discover -s one-text -v
node --check keiki.mjs
node --test
```

## One-text scans

The owner can request a scan in a direct iMessage through Keiki's `blockrank_maps` tool. Its `scan` action takes a business, street address, search term and optional `limit_cents`. The default grid checks the storefront and eight neighboring locations. Each location gets an observed rank, >20 if the shop is absent from all ranks 1–20, or >5 when only the complete top five can be ruled out. An unverified location gets ?. The caption compares the storefront with another pin and gives the observation time with a timezone and any verified Monid cost. The image shows green for the top three, yellow for ranks four and five, red for ranks beyond five and grey where coverage is insufficient. A reused report carries the original time and a saved label. Follow-ups use the free `last` action.

The per-scan owner allowance is at most **5¢ of Monid data**. A lower customer limit takes precedence. The default Google 10-call ceiling is 2¢, including the storefront lookup. The one-text tool runs as an authored tool inside Keiki, using its hosted fetch and secrets interfaces. Configuration requires an owner contact digest and a Keiki secret named `BLOCKRANK_MONID_API_KEY`. The direct Monid fallback uses its separate OAuth permissions only when explicitly requested. [Hosted tool setup and tests](one-text/README.md)

## Create a fresh hosted agent

1. Connect a management MCP client to `https://onkeiki.com/mcp` over OAuth. Run `keiki.current_context()` and verify that the displayed organization is the intended one and the role is owner or admin. Inspect the available templates and the signature of `deploy_agent` in the authenticated client. The supplied inline agent implements BlockRank.
2. With Node 20 or newer, run `node keiki.mjs plan > deployment.local.json` **once**. It writes an inline hosted configuration and a fresh external reference. Have the connected client check that this reference has no deployment, then pass this exact payload to `keiki.deploy_agent` once. Keep the local payload until you have recorded the new agent ID. If an operation returns a job ID, poll that job. If the response is uncertain, inspect the existing result using the saved reference before any other action.
3. Authorize the new agent’s Monid source through Keiki's Tools panel using OAuth. Allow `monid_inspect` to read prices and `monid_get_run` to read completed searches. Set `monid_run` to **Ask** for the shared wallet and leave unrelated tools denied. The explicitly requested serial fallback calls these tools through Keiki’s native MCP integration. One listing lookup and nine location searches cost up to **$0.020 in Monid data** at $0.002 each. Keiki usage is separate. Check any pending actions against the authorized business, keyword and budget.
4. Apply the routing configuration below to the new agent. Keiki’s partner deployment stores `auto: false` but drops the `subagents` field. The management API applies the second setting so tool approvals take place in the iMessage conversation. Repeat this check after a redeployment.
5. Attach all three authored tools (`blockrank_maps`, `blockrank_apple`, `blockrank_research`) and add its Keiki secret as described in the hosted setup. Install the file renderer described in [the setup guide](one-text/README.md). Use the free `check` action to confirm credential availability. For a real iMessage test, use the shared number and join text shown in Channels. Compare its delivered results with the completed Monid receipts for that conversation. The onboarding trial has tighter tool limits.

Run this in Keiki Code Mode with the ID returned for your new deployment.

```js
async () => {
  const id = "PASTE_NEW_AGENT_ID";
  const { agent } = await keiki.agents.get_edit({ id });
  if (agent.id !== id || agent.name !== "BlockRank") throw Error("Unexpected agent");
  if (agent.features.subagents !== false || !agent.features.loops) {
    await keiki.agents.post_by_id({
      id,
      body: { expectedUpdatedAt: agent.updatedAt, features: { subagents: false, loops: true } }
    });
  }
  const { agent: saved } = await keiki.agents.get_edit({ id });
  if (saved.model !== "google/gemini-3.8-flash" ||
      saved.features.auto !== false || saved.features.subagents !== false || !saved.features.loops) {
    throw Error("Verify the concrete model and both routing settings before testing");
  }
  return { id, model: saved.model, auto: saved.features.auto, subagents: saved.features.subagents };
}
```

The project ships without API tokens or an allocated line. The deployment enables the sandbox capability that Keiki requires for the native MCP fallback. The JavaScript helpers and their fixture tests can validate scan inputs and receipt handling offline. The Python replay and card renderer reproduce the included historical sample.

## Live acceptance conversation

| Send this | Verify in the actual reply |
| --- | --- |
| “Scan L’industrie Pizzeria, 254 S 2nd St, Brooklyn for pizza. What will it cost?” | Correct storefront and full quote, including a listing lookup when needed. |
| “Run one scan. Up to two cents total.” | The agent checks the pins. Check that the tool ran in this turn. The image should show nine labeled positions with a short comparison in its caption. A repeated request may reuse a matching saved report through the tool. |
| “PDF” | Confirm that a pin opens its detail page and the map link opens the sampled coordinates. |
| “CSV” | Compare the exported listing rows with the results from the same scan. Neither export starts another search. |
| “Plan” or “Rivals” | Confirm the suggested checks or leaders relate to this saved listing. |
| “Trend” | A single observation is labeled as a baseline. A second, distinct matching scan permits a comparison. |
| “Who beats me half a mile east?” | The named listing and positions agree with this scan’s completed east receipt. Check that the follow-up triggered zero new paid searches. |
| “What was my exact rank if I was outside the 20?” | The agent explains that it sampled 20 results. A shorter page can establish >5 only if positions 1–5 are all present and the shop is absent. |

The included five-listing replay is historical. The hosted one-text scan samples up to 20 listings and a new result can change. A missing or failed search must remain unverified. Any rank without a matching tool call in the same turn fails acceptance, even if it agrees with an old result. Validate both a first request and a repeat in a thread containing old rankings. The model follows an instruction to call the tool. Verify the actual trace before relying on a result.

[Keiki setup](https://onkeiki.com/setup.md) · [Management MCP](https://onkeiki.com/docs/mcp-codemode) · [Fresh deployments and shared lines](https://onkeiki.com/docs/partner-deployments) · [Monid Maps data](https://monid.ai/blog/guides/google-maps-api-fees)
