# 0073 "New today": three fresh German coffees a day, as bag cards on the title screen

- Date: 2026-12-07
- Status: accepted (lead, ADR 0014, on the planner's recommendation; the cost is a few CoffeeDB calls and one small DynamoDB item a day, no new resource). Production use waits for the lawyer (#37) and CoffeeDB's written reply (#242), as the lookup and the pictures do (ADR 0067, ADR 0072).
- Decided by: owner (request of 2026-12-07: "reuse the shelf, pick 3 at random from Germany every day and create bags; clicking them leads to the coffee page"); lead (the design, ADR 0014).
- 2026-12-10: [ADR 0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md): "Highlight of the day" is paid; free people see a teaser card with no CoffeeDB data; the free slot may become a "Deal of the day" by a later owner decision.
- Amended in part by [ADR 0095 addendum (2026-12-11, M7-T160)](0095-highlight-prepared-on-the-server.md): the first-request pick of this ADR is no longer served as checked cards; an empty day is built from the good flags instead.
- Builds on: ADR 0067 (lookup behind a switch, 24-hour cache, budget), ADR 0070 (offered coffees only, Explore and the Nearby section on the title screen), ADR 0072 (pictures as `image_id`, the coffee page, "Add to shelf"). Amends ADR 0070 point 2.2 by one section (point 5).

## Context

- The title screen has the Nearby strips, then Explore, then "Your bags" (ADR 0070 point 2.2). The owner wants a daily reason to open the app: three new German coffees, shown like bags, a tap leading to the coffee page.
- Facts of CoffeeDB's API (description and assessment `docs/design/coffeedb-api-assessment-2026-12-01.md`): `GET /v1/coffee-lots` sorts by `-released` (newest first, the default), filters `available=true`, `country`, `updated_since`, pages up to 200, and carries `released_at`, `created_at`, `updated_at`; each lot carries its roaster (id, slug, name, city, country). 148 of the 753 roasters are German; 10,590 lots are offered.
- **The `country` filter of the lots list is, on the evidence of the assessment ("No filter by roaster country"), the coffee's origin, not the roaster's country.** A German roaster selling a Kenyan coffee is "Germany" for the owner and "Kenya" for that filter. The design therefore does not use `country` on the lots call; it filters the roaster's country from the roaster object each lot carries (point 1.2). The lead confirms this on one live dev read in the T100 step (one call, `fields` with the roaster's `country_code`; only the shape is noted, no record data) and notes it in an addendum. If a lot's roaster does not carry the country, the fallback is the cached German roaster list (the one "Browse roasters" already reads, `GET /v1/roasters?country=de`, 24 hours) used as a set of slugs.
- The coffee lists the server caches today are per roaster. The newest-coffees pages are a new list, so "no new CoffeeDB cost" is read as: no new kind of cost and no cost per user; a few source calls a day (point 2).

## Decision

### 1. How the three are picked

1. **A day is a UTC day.** `date` is `YYYY-MM-DD` in UTC. The answer says which date it is for and `next_change_at` (the next 00:00 UTC). The same three for everyone on that date, whatever their time zone. The app shows them as "today" without a calendar of its own.
2. **The pool.** Once per UTC day and stage (and country, point 1.8) the server reads the newest offered coffees: `GET /v1/coffee-lots?available=true&order=-released&limit=200&fields=…` (the same `fields` as the lookup plus `released_at`, `image_url` and the roaster's `country_code`), page by page, and keeps the lots whose roaster's country is Germany. It stops when it has 40 German lots or after 3 pages (600 lots scanned), whichever comes first: at most **3 source calls a day**. A lot is a candidate if it is offered, not archived, has a name and a roaster, and passes the same mapping as the lists (ADR 0070 point 1).
3. **What counts as new.** A candidate is *fresh* when `released_at` lies within the last 30 days. The pick uses fresh candidates first. If fewer than three roasters are left among them, the rest is filled from the other candidates, newest `released_at` first ("else the newest"). A lot with no `released_at` is never fresh and is used only as the last fill.
4. **Fair and one per roaster.** At most one coffee per roaster (by roaster slug). Order of choice: (a) a coffee with a picture (`image_url` present and accepted by the M7-T93 check) before one without; (b) a coffee whose weekly slot is today before the others; (c) a seeded random order. The weekly slot is `hash(coffee id) mod 7 = dayNumber mod 7`, where `dayNumber` is days since 1970-01-01: it means a coffee is preferred on one day in seven, so a coffee is not shown again within a week **without storing a list of shown ids** (a 14-day list would keep CoffeeDB ids beyond 24 hours, which ADR 0067 does not allow for unsaved records, and needs a table; so the 14-day rule of the task text becomes this 7-day preference, and it is a preference, not a promise: a small pool may repeat). The greedy walk takes the first candidate of each roaster not yet used until three are chosen.
5. **The seed.** A small generator (mulberry32) seeded from a 32-bit hash (FNV-1a) of the text `cupmark-daily|<country>|<date>`; the same date always gives the same order for the same pool. A tie within the sort uses the coffee id. Randomness never comes from the clock at request time or from the user.
6. **Why the pick is stored, not just recomputed.** The pool changes during the day (new lots arrive, lots sell out), so the same seed on a later pool could give another three and different people would see different coffees. The pick is therefore computed once and stored (point 3); the seed makes it reproducible in tests and gives every cold start the same result when the pool is the same.
7. **Fewer than three.** With fewer than three candidates (or roasters) the answer has fewer coffees; with none it has an empty list. Never an error for that. The section is hidden when the list is empty (point 6).
8. **Other countries, not built.** The key and the contract carry a country (Germany for now). A later choice would take the person's country from the roaster countries list (`GET /roaster_countries`, ADR 0067) or from Nearby, as an optional `country_id` query on the same route; it needs no schema change and is a proposed addition.

### 2. What the endpoint returns

`GET /catalogue_daily` (contract M7-T99): token required (it is the same API gate as every route; the user id is not read, not stored and not needed beyond the token check and the rate counters), no request body, no personalisation. Response:

- `date` (the UTC day), `next_change_at` (RFC 3339), and `coffees`: up to three `CatalogueCoffee` objects exactly as the coffee read returns them (our `catalogue_coffee_id`, the name, the roaster's name, city and country, `prefill_attributes`, `coffeedb_url`, `image_id` of ADR 0072 when there is a picture), each with its roaster. Nothing about any user, rating, bag or count. Response only, no free text in (invariant 1): the strings are CoffeeDB's, handled like the lists'.
- 503 when the lookup is off or paused, or CoffeeDB cannot be asked and no pick exists (the app treats every non-200 the same: it hides the section). 429 as the other CoffeeDB routes.
- The first request after midnight UTC builds the pick (up to 3 source calls); every other request is a read of a stored item.

### 3. Caching and the 24-hour rule

1. **What is stored.** One item `CDB#DAILY#<country>#<date>` / `PICK` in the existing table: the date, up to three entries each with **our coffee id, CoffeeDB's UUID and the roaster's slug** (identifiers only, as the "way back" items of ADR 0067 are), `source: coffeedb`, `built_at`. **No name, picture address or other CoffeeDB text is stored in it.**
2. **TTL.** The DynamoDB TTL is the end of that UTC day. The build is always on that same day, so the item lives at most 24 hours after the source answers that built it, and the 24-hour rule of the terms holds. The server also ignores an item whose `date` is not today's, so a late TTL sweep changes nothing.
3. **How the data is shown without keeping it past 24 hours.** The display data of each pick comes from the ordinary coffee cache item `CDB#COFFEE#<id>` (24 hours from its own fetch, ADR 0067). When it is expired or missing, the server rebuilds it with one `GET /v1/coffee-lots/{id}` using the stored UUID (and the roaster's slug for the roaster, as the coffee read does): at most 3 calls once per 24 hours of cache life. A coffee that CoffeeDB no longer returns (404), archived or no longer offered is dropped from the answer for the rest of the day (the answer has fewer coffees; no replacement is drawn, so the three do not change during the day for anyone who has seen them). The pool pages are cached as list items with a 24-hour TTL like the other lists, so a retry within the day does not call again.
4. **One builder per day.** The pick is written with a conditional put (`attribute_not_exists`): the first writer wins and the others read its item, so concurrent cold starts never give two different days' picks. A failed build writes nothing (so the next request tries again), but a build that found no candidates writes an empty pick for one hour (TTL), so a quiet source is not asked on every opening.
5. **The pictures.** Each pick's picture is its `image_id` of ADR 0072; the app loads `GET /catalogue_pictures/{image_id}` through the API client (memory cache only). The 24-hour copy and its fetch budget (200 pictures a UTC day per caller, apart from the lookup caps) are as in ADR 0072; three pictures a day come from the build, not from each user's call: the server makes the copies when it builds the pick, so the first user's opening is not slowed and the user caps are not used for it.
6. **Budget.** The build counts as real source calls against the shared hourly budget (800 of ADR 0067) and against a daily cap of 10 for this job, not against any user's 100 a day. Cache hits cost nothing. Addendum (M7-T156, ADR 0095 addendum points 5 and 6): the cap is `DAILY_JOB_CALL_CAP`, 10 unless set; dev 40 for the test phase, prod stays 10 until reviewed. A cold item that the cap refuses is dropped from the list, not a 503.

### 4. The switch

A server-side setting turns the feature off without an app update: the Parameter Store value `/cupmark/<stage>/coffeedb-daily-enabled`, on only when it is exactly `on` (a standard parameter, no fee, re-read at most 60 seconds later), as the lookup switch. The route works only when **both** this parameter and `/cupmark/<stage>/coffeedb-enabled` are on. Turning the lookup off turns "New today" off with it; turning only this one off hides the section and leaves everything else of CoffeeDB working. Off, the route answers 503 and makes no call to CoffeeDB. The pictures have their own `pictures-enabled` switch (ADR 0072): with it off the cards show the placeholder tile. The 429 pause of ADR 0067 also pauses the build. A stored pick already built that day is not served while the lookup switch is off (the switch means "no CoffeeDB data on screen", as in ADR 0067 point 4).

### 5. Where it sits and how it looks

1. **Place.** A section "New today" / "Neu heute" in the title screen's list (`ios/Cupmark/Shelf/ShelfScreen.swift`), **directly under the Nearby section and above Explore**; "Your bags" stays last. Why there: Nearby, "New today" and Explore are the "out in the world" parts and sit together (ADR 0070), and "New today" has the cards the person looks at, while Explore is three text rows; cards first, then the entry rows, keeps the rows next to "Your bags". Putting it directly above "Your bags" was rejected: three bag-like cards next to the real bags are the easiest thing to mistake for the person's own shelf. Putting it inside Explore was rejected: Explore is a list of navigation rows, and a paid, locked row sits there. This amends ADR 0070 point 2.2 ("directly under Nearby") by one section; Explore stays under the new one and above "Your bags".
2. **The header.** `ThemeSectionHeader` "New today" / "Neu heute", the same style as "Explore"; not collapsible. With no cards there is no header (point 6).
3. **The cards.** The shelf's bag card component, reused, not copied: the coffee's picture (the tile of ADR 0072 when there is none), the name and the roaster. They carry **no rating, brew count, date, edit or swipe action** (they are not bags), so the person can tell them from "Your bags": the section header, and the card gets no shelf context menu. Text uses `Text(verbatim:)` (CoffeeDB's), "Data by coffeeDB" stays one tap away on the coffee page and the once-per-app "Powered by coffeeDB" is as in ADR 0067. Up to three; with fewer the strip shows what there is.
4. **The tap.** One tap anywhere on a card opens the coffee page (`CatalogueCoffeePageScreen`, ADR 0072 point 3), which shows the picture, name, roaster, details, credit and "Add to shelf". Only "Add to shelf" creates a bag, by the pick flow's own code (ADR 0072 point 4); it ends back on the title screen with the bag on the shelf. The page makes no request of its own: the daily answer is its value.
5. **Accessibility.** Each card is a plain button; VoiceOver reads "<coffee>, <roaster>, new today"; Dynamic Type grows the card and wraps text; at accessibility sizes the cards stack (as the shelf does); strings en and de through the catalogue; the picture is decorative (hidden from VoiceOver), as in ADR 0072.

### 6. The empty and failing state

The section is hidden, never an error and never an empty frame, when: the answer is empty; the answer is 503, 429, a timeout or no network; the lookup switch or the daily switch is off. No retry loop: the app reads once per day per sign-in (the session keeps the answer; it reads again when the session's date is not the answer's `date` or after `next_change_at`, at most once a minute), never at every opening and not ahead of any screen. Nothing of it goes to the store, the outbox, the sync or an export.

### 7. Invariants checked

- **No free text (1):** no field is sent; the response strings are CoffeeDB's, response only, as the lists; no new control; `scripts/check-no-free-text.sh` stays green.
- **Vocabulary (2):** `prefill_attributes` are our vocabulary ids as the lists have them.
- **User id (3):** never read, never needed beyond the token.
- **Aggregates (4):** none involved.
- **Pay per use (5):** no new resource; one small item a day and a handful of source calls; the pictures' piece is ADR 0072's.
- **Region (6):** DynamoDB and Lambda in eu-central-1; the phone talks only to our API (the pictures too, ADR 0072 A2).
- **No third-party SDK (7):** none.
- **Secrets (8):** the CoffeeDB key stays in Parameter Store as today.
- **Existing infrastructure (9):** only `cupmark-` resources.

### 8. Privacy wording

No new data is collected or sent: no user is involved in the pick and the phone sends nothing but the normal request. The privacy policy (en, de) and the lawyer checklist get **one line** in the CoffeeDB paragraph, as the planner's task text asked: the server asks CoffeeDB once a day for new coffees; no user is involved. en: "Once a day our server asks CoffeeDB which coffees are new and shows three of them to everyone alike; no information about you is sent." de: "Einmal am Tag fragt unser Server bei CoffeeDB nach neuen Kaffees und zeigt allen dieselben drei; es werden keine Angaben über dich gesendet." The App Privacy answers do not change.

## Cost

| Item | Estimate |
| --- | --- |
| CoffeeDB calls | at most 3 a day for the pool, at most 3 more a day for display data of a pick whose cache ran out; about 0.7 % of one hour's budget a day |
| DynamoDB | one item a day per stage and country; a read per opening of the app that asks (one on-demand read, about 1 KB) |
| Lambda | the existing API function; the build adds under a second once a day, the picture copies (ADR 0072) three a day |
| New resources | none; no fixed fee (invariant 5) |

No owner cost decision is needed.

## Alternatives

- **Seed only, no stored pick.** Rejected: the pool moves during the day (point 1.6).
- **A scheduled job at midnight that builds the pick.** Rejected: a fixed schedule is a new resource and calls CoffeeDB even when nobody opens the app; build on first request is cheaper and the switch is simpler.
- **A 14-day no-repeat list.** Rejected: it keeps CoffeeDB ids for 14 days, beyond the 24-hour cache rule for unsaved records; replaced by the weekly slot (point 1.4). If CoffeeDB's reply (#242) allows it, a proposed addition.
- **`country=de` on the lots call.** Rejected on the evidence of the assessment (origin, not roaster); to be confirmed on the dev read.
- **Store the three coffees' data in the pick for a day.** Rejected: it is a copy of CoffeeDB text with a TTL tied to our build, not to the source's fetch; the pick stores identifiers only and the data comes from the 24-hour cache.
- **A per-user "new for me" list.** Rejected: personalisation needs user data and a per-user store; the owner asked for the same coffees for everyone.
- **"New today" inside Explore, or above "Your bags".** Rejected (point 5.1).
- **Using CoffeeDB's `is_new` field.** Not used: it is returned but undocumented (assessment); `released_at` is documented.

## Consequences

- **M7-T99 (contract):** `GET /catalogue_daily`, response `date`, `next_change_at`, `coffees[]` (the existing `CatalogueCoffee` with roaster and `image_id`); 503 and 429; optional `country_id` is not added now (point 1.8); no request body.
- **M7-T100 (backend):** the pool walk (up to 3 pages, German roasters filtered from the lot's roaster; the lead's dev read first), the pick (fresh within 30 days, one per roaster, picture first, weekly slot, mulberry32 seed), the conditional-put item `CDB#DAILY#<country>#<date>`, display data from the coffee cache or `GET /v1/coffee-lots/{id}`, the second switch, the job's own daily cap, picture copies at build time, docs/05 (the item in the table list) and the backend README. Tests: same date and same pool give the same three; another date other ones; changing the pool after the pick does not change an existing pick; one per roaster; pictures first; fresh before older; fewer than three and none; two concurrent builds give one pick; a pick item holds ids only (no name or address in it); the TTL is the end of the UTC day; a dropped (404) coffee leaves two; the switch off or paused makes no source call and answers 503; the weekly slot is respected when the pool allows and the walk never loops; source calls counted as real calls only.
- **M7-T101 (infra):** the route; and the parameter name `/cupmark/<stage>/coffeedb-daily-enabled` in the IAM read grant of the API function if parameters are granted one by one; no new resource.
- **M7-T102 (iOS):** the section between Nearby and Explore, the reused bag card, once per day per sign-in, hidden on every failure; strings, privacy wording, docs/04 and `docs/design/title-screen-look.md`.
- **M7-T103 (device):** adds setting the daily parameter to `on` in dev before the phone check.
- Docs: docs/04 F1 (the section), docs/05 (route, item, switch), the privacy policy en and de, the lawyer checklist, `docs/design/title-screen-look.md`, ADR 0070 gets a pointer line.
- Revisit: when CoffeeDB answers (#242) or the lawyer does (#37); when the pool is too small to give three different roasters often; when a country choice is wanted.

## For the owner

1. **Owner decisions needed: none.** No cloud cost beyond a few cents.
2. **Before release,** the lawyer gets the one privacy line (#37), and #242 gets one more sentence: the server reads the newest offered coffees of all roasters, at most 3 calls a day, and shows three of them to all users with the credit.
3. **On the phone, when the build comes:** whether the section sits right between Nearby and Explore, whether the cards are clearly not your bags, and whether the same three show after reopening.

## Not decided here (proposed additions, not in the backlog)

1. A country choice for "New today" (point 1.8).
2. A 14-day no-repeat list, if CoffeeDB permits keeping ids that long.
3. A "NEW" mark on the roaster page's coffees released within 30 days.
4. A notification when a favourite roaster releases a coffee (needs a push service and user data; not this feature).

## Addendum, 2026-12-07 (M7-T100, after review)

- A stored pick whose display data is still in the 24-hour cache is served while the source is paused; a call is needed (and so 503) only when the cache has run out. Either switch off still gives 503 with no read.
- The cache items seeded at build time carry the fetch time of the pool page each lot came from, not the time of the request, so a build retried hours after page 0 was read cannot keep CoffeeDB data longer than 24 hours from its fetch (point 3.3 holds for partial builds too).
- An empty pick lives one hour, but the pool pages are cached for the day, so a rebuild reads the same pages: in effect it ends at the day's end. After a parse fix the cached `CDB#DAILYPOOL#<date>` items must be deleted, or the next UTC day awaited.
- The roaster's country is read leniently (a code, a name such as "Germany" or "Deutschland", or an object); a lot whose roaster cannot be read stays a candidate and is simply not German by that source.
- The first request makes picture copies within a budget of about 4 seconds from its start and up to the job's picture cap; the rest is left to the picture route.
- A lot with no release date comes last in the fill.


## Addendum, 2026-12-07 (M7-T102)

- Point 5.3 said the shelf's bag card component is reused and that a coffee without a picture shows the ADR 0072 tile. The built card is a new view (`NewTodayCardView`) that uses the shelf's art (`HomeBagArt`, the three bag pictures in turn) and the shelf's `themeCard` plate. The carousel's bag tile is not reused because it is private to `HomeCarouselView` and tied to the scene's scaling, the tile menu, the popover and the swipe and drag handling, and its label is about 40 pt wide, too small for a coffee and a roaster.
- A coffee without a picture shows the bag art (not the neutral tile); a coffee with a picture shows its 40 pt picture tile (a neutral tile while it loads), in the same 72 pt frame height so the cards in one row line up.
- The app holds the answer until the earlier of `next_change_at` and 24 hours after the request that got it, so a wrong `next_change_at` cannot keep CoffeeDB text beyond the 24-hour rule.
- A card's page whose answer is no longer held shows one line ("This coffee is not shown any more") instead of an empty page.

## Addendum, 2026-12-08 (M7-T108)

- A card no longer shows the picture tile: it draws a bag as the shelf does (`BagFigure`), with the bag look made on the phone, in memory only, from the coffee's own picture by the shelf's maker (M2-T156); the stock bag shows while the picture loads, without a picture, with `pictures-enabled` off and for a poor look. Nothing of the picture or the look is written to disk (ADR 0072), and it is dropped with the title screen.

## Addendum, 2026-12-08 (M7-T111, owner: "Photo on the bag")

- A card always shows the coffee's picture once it is read: the cut front as the bag's label; where no front can be cut, the whole picture (aspect fit, not distorted) where the label is, on the bag in the package's colour; where the look is poor, the whole picture on the stock bag. The bare stock bag stands only while the picture loads, without a picture and for unreadable data. The coffee page a card opens (and the one reached from the roaster page) shows the same bag, bigger, in place of the plain picture; the credit line stays. Still memory only: nothing of the picture or the look is written to disk (ADR 0072). The shelf and the bag screen are unchanged.
