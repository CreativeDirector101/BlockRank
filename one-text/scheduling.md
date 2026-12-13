# Opt-in Google Maps schedules

The scheduling capability is available with no jobs configured by default. One campaign at a time can use the latest verified Google Maps location and search term. An owner can choose one to four daily, weekly or monthly checks. The first must be five minutes to 32 days ahead. Monthly runs use days 1–28. Use an IANA time zone such as America/New_York.

A nine-point scan plus the storefront lookup costs at most 2¢ in Monid data at the configured per-call ceiling. Four of these are capped at 8¢ in total. The maximum is 5¢ per run including the lookup, so the full 25-point grid cannot be scheduled. Keiki model, hosting and message charges are separate.

## Keiki instructions to merge into the agent prompt

Only a direct owner request to schedule the last Google scan can start a schedule quote. No schedule on deployment, from a report suggestion or from a loop. Only schedule_* actions may be used during setup, management and dispatch. Do not use scan as a substitute for a scheduled dispatch.

1. Call blockrank_maps with action schedule_quote, cadence daily/weekly/monthly, first_local YYYY-MM-DD HH:MM, timezone (Brooklyn defaults to America/New_York), occurrences (1–4, default 4) and any lower limit_cents. Ask about a missing schedule time. Repeat back the exact shop, address, term, grid, first local time, timezone, frequency, run count, limit_cents per run and total_cents for all runs. Explain Keiki costs are separate. Request the returned required_reply within 15 minutes. No bare yes, automatic agreement or permission inferred from earlier scans.
2. Only upon receiving that exact owner reply invoke schedule_start with schedule_id and approval set to the verbatim reply. Only on active create one quiet create_loop named BlockRank-<schedule_id> using its returned cron and timezone. Use the actual built-in schema. Loop prompt contains only this instruction with the ID substituted. “Call blockrank_maps once with action schedule_run and schedule_id <id>. Never call scan, alter arguments, schedule more work or retry. For a complete or partial result use the usual PNG and caption delivery program with that schedule_run as INPUT. Deliver once. If schedule_finished, off, expired or canceled, delete this named loop. Stay quiet for duplicate and not-due turns. If owner identity is missing, fail closed and never switch identities.” Verify via list_loops. On setup failure revoke with schedule_stop, remove any orphaned copy of this named loop and report the failure. Never run_loop to test.
3. On status, compare schedule_status with list_loops. On cancel, get the current ID via schedule_status, invoke schedule_stop with schedule_id before removing its matching loop with delete_loop, and verify. No edits or renewals without a new quote and approval. A dispatched request already in progress may still finish.

## Controls

The authored router checks the caller before accessing the schedule. The owner’s per-user state stores a frozen query, Google Place ID, approved maximum, calendar dates, time zone and receipt markers. The ID is never used for authentication. Only a due occurrence within its first 20 minutes can request a scan. Late slots and skipped daylight saving hours are not replayed. Attempts are reserved before the provider call. The Maps scanner rechecks ownership, price and listing identity and uses stable provider idempotency keys. A missing authorized identity or mismatched location cannot authorize a different scan. The quoted total is an upper bound, not an advance charge.

[Keiki loop tools](https://onkeiki.com/docs/capabilities) · [Personal schedules and time zones](https://onkeiki.com/blog/how-to-build-a-personal-assistant-on-imessage) · [Per-user state](https://onkeiki.com/docs/sdk)
