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

## Addendum 2026-12-11: the phones set the flag (owner decision)

Decided by the owner on 2026-12-11. Replaces the source of the flag in point 1 (the operator sets it from what the phone's look showed) with reports from the phones. Everything else stays: the pool is the coffees flagged `good`, the countries, the daily rule, entitlement, cost.

1. **The report.** After a phone has tried to make the bag look of a coffee's picture it reports one fact: the coffee id and `good` or `poor` (closed enum `HighlightQuality`), `PUT /catalogue_coffees/{catalogue_coffee_id}/look_result` with `{result}`, answer 204. Paid accounts only, as the Highlight is under ADR 0093: 403 `entitlement_required` before anything is read or written. The server stores per coffee only the latest result and its time. No user id and no device id is written with it (the token gives the user id for the entitlement check and the rate limit only); no text, no picture. The newest report wins, and one report from one phone is enough to put a coffee in the pool, so the pool works with a single phone. Idempotent; 404 for an unknown coffee.
2. **Rate limit.** At most 30 reports a day (UTC) per account; more answer 429 with the existing error shape. The counter is the caller's own rate-limit record, not part of the flag.
3. **The operator's flag stays as an override.** `PUT /admin/highlight_pool/{coffee_id}` sets the flag with `source: operator`. A flag with `source: operator` is not changed by phone reports (the report is answered 204 and ignored). A flag set by reports has `source: phones` (new optional field of `AdminHighlightPoolItem`, admin API 0.8.0; an item without it means `operator`). The admin write is the only way to change an operator flag.
4. **Phone budget.** Every phone tries the look of no more than 10 random coffees per local day: a budget on the phone, a random choice among the candidates, one at a time, in idle time, after the shown cards.
5. **Candidates.** `GET /catalogue_daily` gains the optional `look_candidates` (up to 30 of `{catalogue_coffee_id, image_id}`): today's new coffees of the country that nobody has flagged. The phone fetches the picture through the existing `GET /catalogue_pictures/{image_id}`. Until the pool has three `good` coffees for the country, the server tops the prepared list up with unflagged candidates, each marked `look_unchecked: true` on `CatalogueDailyItem`; the phone tries their look, leaves a failed one out and reports it `poor`. Ids and booleans only.
6. **Invariants.** 1: closed enum and ids only; 3: no user id in the request or the flag; 4: no aggregate, the flag is per coffee; 5, 6: on-demand DynamoDB and Lambda in eu-central-1, no fixed fee. A bad or hostile report can only flag one coffee, reversibly, and is limited by point 2; the operator override fixes any wrong flag.
7. **Contract.** API 0.30.0 (additive: the route, `look_candidates`, `look_unchecked`, a 403 on `/catalogue_daily` that ADR 0093 already stated) and admin API 0.8.0 (`source`). An older app ignores the new fields.

## Addendum 2026-12-11 (M7-T150): older candidates and a limit of 100

Decided by the lead under ADR 0014, on the owner's request of 2026-12-11: the owner's test phone got only 18 candidates of the "Test 100 coffees" row (M7-T147), and older coffees must be tested too (the Highlight lists a good older coffee with no date limit). Amends point 5 (the candidates) and point 7 (the contract). Everything else stays.

1. **What the source gives.** CoffeeDB lists the newest offered lots, pages of 200, up to 1,000 results (offsets 0 to 800). Each page is cached for the UTC day and costs one source call when it is first read. A lot already carries what a candidate needs (the picture id, the roaster's country, the release time), so no call is made per coffee. The daily job's cap (10 calls a day) and the shared hourly budget apply as before.
2. **The candidates reach back.** A look candidate is a German coffee with a picture and no flag (`good` or `poor`, either source), read from the same newest-first pages, all of them up to the 1,000 newest offered lots. The pick is unchanged: the three are still chosen from the first pages up to 40 German lots. Order: newest release first (today's new coffees come first, the older ones fill up behind), ties by our catalogue coffee id. The same pages give the same list.
3. **Bounded source calls.** At most five page calls a day for the candidates, shared with the pick (a page read once is read from the cache for the rest of the day). No call per coffee.
4. **The limit.** `GET /catalogue_daily` takes the optional query `look_limit`: an integer from 1 to 100, default 30. Anything else (a non-number, a fraction, 0, above 100, an empty or repeated value) is 400. It counts the candidates only; the list of three is not affected. The owner's test phone asks for 100 in the "Test 100 coffees" row.
5. **Contract.** API 0.31.0, additive: the query `look_limit` (`LookLimitQuery`), and `look_candidates` up to 100 items (was 30). An app that sends no `look_limit` gets 30, as before.
6. **Invariants.** 1: the query is an integer checked to 1 to 100; the response adds no text and no field, only more ids. 3: no user id is read; the token gives the entitlement check only, as before. 5 and 6: reads and writes on demand in eu-central-1, no fixed-cost resource. The candidates are still seeded per request (the way back of each one, so a report finds its coffee), so a request with 100 candidates makes about three times the writes of one with 30. Accepted for the test phase; seeding only the coffees not yet seeded is the follow-up if the writes show up on the bill.
7. **Not done.** The iOS side (send `look_limit=100` in the test row; regenerate the Swift API file for 0.31.0 on the Mac, because the CI check of `scripts/generate-ios-api.mjs` compares the committed file with the contract). Under M7-T150 in the backlog.

## Addendum 2026-12-11: manual replace on dev (M7-T151)

Decided by the lead under ADR 0014 for the owner's request (the owner invokes the job by hand after a pool change; a run on the same day kept the old list). No new resource, no IAM change (the replace is a PutItem on the table the job already writes).

1. **The event.** The job's Lambda (`cupmark-<stage>-highlight-daily`) accepts an optional invoke event of exactly `{"replace": true}`. It overwrites today's list of each country (the same item, by an unconditional put) and logs `replaced: <n>`.
2. **Dev only.** The stage is read from the table name (`cupmark-<stage>-main`). On prod the event is ignored: the write-once run happens as usual and one log line `outcome: replace-ignored` is written. Any other payload (the scheduler's `{}`, an unknown shape, `replace: "true"`) is the scheduled run, write-once.
3. **Nothing else changes.** Same rule, same ids, same TTL, same log fields and failure behaviour.

## Addendum 2026-12-11 (M7-T152): a fallback bag look that still counts as poor

Decided by the owner on 2026-12-11 (chosen from three options after the owner saw plain bags for coffees whose picture shows a pack on white or small on a dark square). No new resource, no contract change.

1. **The fallback.** When the bag-look maker finds no pack outline (no mask, or a mask outside 8 % to 95 % of the picture), it no longer gives nothing: it cuts the picture to the area that differs from its border colour and makes that the label on a bag coloured from those pixels. A uniform picture (under 2 % differs) still gives no look. Shelf bags and roaster-to-coffee bags draw the fallback; the cached look record is version 2, so earlier poor records are made again.
2. **Still poor for the Highlight.** A fallback look counts as `poor` everywhere a quality is decided: the Highlight card is hidden on that phone (M7-T149), and the idle test, the Test data row and the shelf report `poor` to the server. Only a clean outline counts as `good`. So the pool and the prepared list stay picky, while every coffee with a picture still gets a decent bag on the shelf.

## Addendum 2026-12-11 (M7-T154): what a good look is, and work that cannot run

Decided by the owner on 2026-12-11 (after the phone report of build 107: a pack photo on white still showed the stock bag and its raw photo on the Highlight).

1. **A good look needs a photo label.** A look counts as `good` for the Highlight, the idle test, the Test 100 row and the shelf report only when the pack's front was found (the look has a photo label). A look with colours only (the outline was found, but no front) is drawn where it is drawn today, and counts as `poor`: the card is hidden on that phone and reported `poor`. The fallback look (M7-T152) stays `poor` as before.
2. **A failed outline request is no outline.** A request that throws gives the fallback look, as a missing outline does. Only a picture that does not decode, or a missing bag art, is work that could not run. A bag that the bitmaps cannot tint or encode depends on the picture's colour, so it gives the empty, poor look (stage `pixels`).
3. **Work that cannot run is not poor.** It is never reported. After three tries for one picture on a phone in one session the Highlight card is hidden on that phone for the session (not reported); the shelf keeps the stock bag after three tries until the next start.
4. **A counter for the owner.** The Test data screen shows, on the phone and in memory only, how many pictures were read and not read, how many looks were good, fallback, poor and could not run, and the last stage that went wrong. No picture, no name, nothing sent.
