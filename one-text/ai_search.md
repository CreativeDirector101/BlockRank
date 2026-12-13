# AI search checks

Once the owner has a verified Maps report, they can text “Do ChatGPT, Gemini and Google AI Mode mention me?” The tool uses the saved shop, search phrase and US city, state and ZIP. It asks each service the same question without adding the shop’s name or street address. Requesting one engine narrows the sample.

For a Brooklyn coffee shop, the question might be “Which places do you recommend for coffee in Brooklyn, NY 11223?” Each answer receives a name-found, name-absent or unverified label. The check looks for the full normalized business name in answer text. A branch with the same name can match, and nicknames can be missed. A name match alone establishes neither an endorsement nor a ranking. Source domains refer to the overall answer. Unused search results are excluded. The tool discards the raw answer.

## Requests and spending

* Use `action="ai"` with `engine` set to `all`, `chatgpt`, `gemini` or `google` for a separate explicit AI check. The default is all three.
* Use `action="ai_last"` to retrieve the last saved AI result for the same shop and phrase. This makes no Monid request.
* The owner’s smaller `limit_cents` takes precedence. Monid listed each DataForSEO call at $0.004 on December 12, 2026, putting the maximum at 0.4¢ per engine or 1.2¢ for three. Inspection runs before new searches and each request sets a hard maximum. A price change above that cap stops new work.
* The tool caches results per engine for 30 minutes and keeps the same Monid idempotency key for duplicate requests during that window. A timed-out or unverifiable response may still be billable. Never infer a zero charge from a missing receipt. A saved answer carries the original observation time.
* Missing Maps data, another contact, a group thread, a mismatched listing or a malformed allowance stops the AI check. Maps exports and the Maps scan itself never trigger an AI check.

## Verification

The offline suite uses simulated receipts for all three response formats. Run `node --test one-text/ai_search.test.mjs` from the project root. Tests cover pricing, contact isolation, stale or mismatched receipts, a lost response and duplicate searches. A paid live AI sample is separate from these tests.

[ChatGPT Search response fields](https://docs.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced/) · [Gemini Search response fields](https://docs.dataforseo.com/v3/ai_optimization/gemini/llm_scraper/live/advanced/) · [Google AI Mode response fields](https://docs.dataforseo.com/v3/serp/google/ai_mode/live/advanced/)
