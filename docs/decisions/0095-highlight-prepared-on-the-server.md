# 0095 The Highlight of the day is prepared on the server from a vetted pool

- Status: accepted (owner choice "v1", 2026-12-11; lead under ADR 0014 for the design below)
- Date: 2026-12-11
- Decided by: owner (the server prepares the Highlight per country from coffees whose pictures are known to make a good bag; the phone only shows it; the server-drawn bag image "v2" was not chosen). Agent (contract-keeper) for the contract.
- Task: M7-T146. Amends ADR 0073 points 1 and 2 (who picks, and from what) and its point 1.8 (the country). Builds on ADR 0072 (no picture is stored on our side beyond the small tile copy), ADR 0093 (entitlement), ADR 0048 and ADR 0051 (the admin API).

## Context

Since build 103 the phone makes a bag look from each Highlight picture, one at a time; many CoffeeDB pictures give no good look and the shelf was empty or plain. The owner wants the server to offer only coffees known to make a good bag.

## Decision

1. **The pool.** One flag per catalogue coffee, `good` or `poor` (a closed two-value id, not text), set by the operator on the admin page from what the phone's look showed. Stored on the server only, keyed by our `catalogue_coffee_id`, with the time it was set. Admin-only routes, never in an app response, never in an aggregate, no user data, no picture, no name stored (the admin read shows the coffee's name from the cache, as CoffeeDB text, response only). The pool is the coffees flagged `good`; `poor` is kept so the operator sees what was judged. ADR 0072 stays true: no derived or drawn picture is stored.
2. **Countries.** A pool coffee belongs to the country of its roaster, as the `country_id` of `GET /roaster_countries` (server-generated; no vocabulary change, no new list). The request may name one `country_id` (optional query on `GET /catalogue_daily`, the addition proposed in ADR 0073 point 1.8). The app takes it from the device region it already uses for "Roasters near you" and "More Artisans" (region code to `country_id` through the country list it already reads); it adds no new personal data and sends no position. Without it, or when that country has no pool coffee, the server answers with the default list, the one for Germany (`de`), which is today's behaviour. The user id still comes only from the token.
3. **The daily choice.** A fixed rule, the same for everyone in a country for the whole UTC day: the country's `good` coffees, one per roaster, ordered by FNV-1a of `cupmark-highlight|<country_id>|<UTC date>|<coffee id>` (ties by coffee id), the first three. Never the clock at request time, never the caller. A scheduled job (one EventBridge Scheduler rule, shortly after 00:00 UTC) writes one item per country and day holding ids only; the endpoint serves it with one read (ADR 0073 points 3 and 4 apply: ids only, TTL the end of the UTC day, display data from the 24-hour caches). Up to three cards, as the app shows today. A country with no `good` coffee has no item and takes the default list; if that is empty too, the answer is an empty list, a normal 200. The first-request build of ADR 0073 stays only as the fallback while the pool is empty.
4. **Entitlement.** ADR 0093 is unchanged: `GET /catalogue_daily` stays paid, 403 `entitlement_required` before any lookup.
5. **Cost.** One scheduled job a day and a few small items a day, on-demand DynamoDB and Lambda, eu-central-1 only. No fixed-fee resource (invariant 5), no new switch (the daily switch of ADR 0073 gates it).
6. **Older apps.** Additive only (API 0.29.0): an app that sends no `country_id` and ignores the new response fields keeps working and gets the default list.
7. **Licence.** No derived picture is stored. Whether the server may draw finished bag images from CoffeeDB pictures ("v2") is one question for the lawyer in `docs/design/privacy-lawyer-checklist.md`; v2 is not built.
8. **Invariants.** 1: the flag is a closed id and the response adds only ids and a boolean; 3: no user id in a request; 4: no aggregate; 5 and 6: as point 5. The admin page is the only place the pool is written.

## Contract (API 0.29.0, admin API 0.7.0)

- `GET /catalogue_daily` gains the optional query `country_id` (`Id`) and the optional response fields `country_id` (the country the list is for) and `is_default_list` (true when the default list was served).
- `GET /admin/highlight_pool` (one page: `items` of `{catalogue_coffee_id, quality, set_at, country_id?, name?}`; optional filters `quality`, `country_id`) and `PUT /admin/highlight_pool/{coffee_id}` with body `{quality}`, answering the stored item. The write changes only the flag of one coffee (reversible, idempotent, no other record), so it is an own-record write without a dry run (`ADMIN_OWN_RECORD_WRITES`, ADR 0051).

## Follow-up

Backend (job, endpoint, admin routes), infra (the schedule, the admin routes), admin page, iOS (send `country_id`; reduce the client filter and wait of M14-T57 and M14-T58 to a safety net). All under M7-T146.
