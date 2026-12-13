# 0070 Only offered coffees in the lists, Explore on the title screen with "Browse roasters", and "Roasters near me" on the device

- Date: 2026-12-06
- Status: accepted (lead, ADR 0014, on his recommendation; no cloud cost beyond pay-per-request cents). Owner points are listed under "For the owner" at the end. None of them blocks the dev work.
- Decided by: owner (the three requests below, 2026-12-06, after he tried the CoffeeDB pick flow on his phone in dev); lead (the design, ADR 0014).
- 2026-12-10: [ADR 0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md) makes "Browse roasters" (point 2.3) and the CoffeeDB part of the roasters near you paid; free people get Apple Maps only and a locked teaser.
- Amends: ADR 0067 point 2 (one narrow addition, point 3.3 below), the ADR 0046 addendum of 2026-12-06 (reversed, point 2), and the location part of ADR 0053 (point 3, under ADR 0067's direct lookup).

## Context

The owner's words (2026-12-06):

1. "i would like to see only coffees that are still offered. most of the entries i just saw were not offered anymore."
2. "i want the explore that is now in settings as a section in the title screen and it should allow me to browse specialty roasters."
3. "i am certain that 100 km around me there are a few roasters. why are they not showing?"

Facts this builds on:

- **Lists today.** `GET /roasters/{roaster_id}/coffees` (contract 0.22.0) lists coffees the roaster no longer offers with `available: false` and leaves out archived ones. The app tags them "no longer offered" and lets them be picked (ADR 0067 addendum M7-T27). CoffeeDB's `GET /v1/roasters/{slug}/coffee-lots` takes an `available` filter (ADR 0067 addendum of 2026-12-06, the table). The probe of 2026-12-01 counted 26,326 lots, of which 10,590 were available (ADR 0053 context), so about 60% of what a roaster's list shows today is not on sale.
- **Explore today.** A row in Settings under Statistics (ADR 0046 addendum M4-T25, lead): "the title screen and the shelf stay free of paid entries." It opens the paid community screens (rankings and the bean page); free users see the locked state.
- **Why no roaster near the owner shows.** Two different things exist, and neither does what he expected:
  - the title screen's Nearby section (ADR 0045) searches **Apple Maps**, not CoffeeDB, with a fixed phrase, at most 25 results, within the roaster radius he chose (default 50 km). A roaster Apple Maps does not tag or name as a roastery does not show;
  - the CoffeeDB part has **no "near me" at all**. ADR 0067 dropped the 100 km presentation of ADR 0053 point 10 with the import, because it needed the whole roaster list on the phone. The pick flow lists a country's roasters A to Z only.
- **CoffeeDB gives a roaster a city and a country code only**, no coordinates and no address (ADR 0053, location question). Lists stop at 1,000 results (`offset + limit` at most 1,000) and a page holds at most 200 (ADR 0067 addendum). The 2026-12-01 probe counted 753 roasters in 87 countries in total.
- **The owner's consent to location (checked 2026-12-06 at the coordinator's request).** What the owner agreed to is the iOS "when in use" permission of the Nearby feature. Its prompt (`NSLocationWhenInUseUsageDescription`, en and de, `ios/Cupmark/InfoPlist.xcstrings`) reads: "Cupmark uses your location while the app is open to show roasters and coffee shops near you. The search runs with Apple Maps; your position is not saved and not sent to Cupmark." The privacy policy ("Nearby places", `site/index.html`, en and de) says the position goes to Apple for the search and "is not sent to our servers; we never receive them". The privacy manifest declares no collected location. The onboarding asks nothing about location. So the consent covers: the position used on the phone, and sent to **Apple** for the Apple Maps search. It does **not** cover sending the position, rounded or not, to Cupmark's server. It says the opposite. Sending it to our server would need new prompt text, a new privacy text, a changed App Privacy answer and the lawyer's look, and it would reverse the owner's option C of ADR 0045 and the rejection in ADR 0053 ("Sending the user's rounded position to our API: rejected").

## Decision

### 1. Only offered coffees in the lists (owner request 1)

1. **Lists show only offered coffees.** `GET /roasters/{roaster_id}/coffees` asks CoffeeDB with `available=true`, and the server also leaves out anything archived or not available that still arrives. That applies to the pick flow and to "Browse roasters" (point 2), which use the same route. In a list answer, `available` is always `true`. The field stays so that clients built on 0.22.0 still decode.
2. **The single-coffee read is unchanged.** `GET /catalogue_coffees/{id}` still answers a coffee that is no longer offered, or archived but still answered by CoffeeDB, with `available: false`. This is how a saved bean keeps its name and how the 409 path of `POST /beans` finds the existing bean. `GET /beans/{bean_id}` is unchanged.
3. **No short pages.** The filter runs at the source, so a page of offered coffees is full unless the list ends. The server reads CoffeeDB in pages of 200, as it already does, and sorts each page A to Z. If something still has to be dropped after the source's filter (archived but marked available, which should not happen), the answer would be short even though more coffees follow. In that case the server reads the next source page in the same request, **at most two extra source calls per request**, until the page is full or the list ends. The log line counts what was dropped (a count, no names). A page may be shorter than `limit` only at the end of the list, or when the two extra calls are used up. In that last case `next_cursor` is set, so nothing is lost.
4. **The cache key changes.** Offered-only pages are cached under a new sort key (`OFFERED#<offset>`), so a page cached before the change, with coffees that are no longer offered, is never served as offered-only. The old items expire by their TTL (at most 24 hours).
5. **A roaster with nothing on offer.** It stays in the roaster lists. It is a roaster, and the roaster list cannot know without one call per roaster. Its coffee list says "This roaster offers no coffees at CoffeeDB right now." and, in the pick flow, offers "Describe the coffee instead". Hiding such roasters needs a count of offered coffees on the roaster record. Whether CoffeeDB's roaster fields carry one ("lot counts", ADR 0053 context) is checked by the backend task. Using it is a proposed addition, not part of this decision.
6. **Budget.** The same or fewer source calls than today: one call per 200 offered coffees instead of per 200 coffees, plus at most two extra calls in the rare short-page case. Nothing new in AWS.
7. **The app.** The "no longer offered" tag goes from the lists (the field is always true there). Saved beans of coffees that are no longer offered keep their name and credit, as now.

### 2. Explore is a section of the title screen, with "Browse roasters" (owner request 2)

1. **The ADR 0046 addendum of 2026-12-06 is reversed.** The owner asked for Explore on the title screen. The reason of the addendum (no paid door in the free logging flow) gives way to the owner's request. The paid part stays behind the same locked state and paywall entry as today, and the logging flow (scan, add, brew, rate) still shows no paid door.
2. **Where.** In the title screen's list (`ios/Cupmark/Shelf/ShelfScreen.swift`), directly under the Nearby section (ADR 0045) and above "Your bags" (`shelf-bags-header`). Nearby and Explore are the two "out in the world" parts, so they sit together. It is a `ThemeSectionHeader` "Explore" / "Entdecken" on the marble plate (`docs/design/title-screen-look.md`, header token), not collapsible, with up to three card rows (`cardRow()`, `ThemeRowIcon`):
   - **Browse roasters** (free): only while `GET /roaster_countries` answered `ok` with at least one country, the same rule as the pick flow's entry (ADR 0067 addendum M7-T27). Otherwise it is hidden.
   - **Roasters near me** (free): under the same rule (point 3).
   - **Rankings and community numbers** (paid): the existing Explore screen (`ExploreRoute`), unchanged, with the locked state for free and expired users. This row is always shown, so the section never disappears.
   The order of the rows and the exact place are checked by the owner on the phone. Moving the section is a small change, not a new decision.
3. **"Browse roasters" is read-only and free.**
   - Country list, then roaster list, then a roaster page with the roaster's **offered** coffees.
   - It reuses the pick flow's lists and the same four routes, and adds nothing to the contract beyond point 1.
   - The roaster page shows the name, city, the country (the system's region name) and the coffees (name and the mapped attributes as vocabulary labels: origin, process, roast level), each with "Data by coffeeDB" linked to its `coffeedb_url`, opened only on a tap.
   - Nothing is picked, saved, stored or queued. Lists stay in memory for the session, as in the pick flow.
   - There is no website link: no route returns one roaster's website outside a bean, and a new route is not needed for this request.
   - **Free, recommended**, for three reasons. Picking from CoffeeDB is already free (ADR 0053 point 7), and browsing is the same data without the save. The ADR 0046 matrix keeps the community numbers paid, not catalogue data. And putting CoffeeDB data behind our paywall is the use that most needs CoffeeDB's written agreement for a paid app (#242).
   - No search field, no typed text (invariant 1). The country list has the A to Z index of the pick flow. The other lists have none (ADR 0067 point 2).
4. **What stays in Settings.** Statistics (first row, M2-T59), the Nearby switch and its two radii, the Sources page (the credits, now with GeoNames, point 3.6) and everything else. Only the Explore row (`settings-explore`) leaves Settings. The `ExploreRoute` and its screens are unchanged.

### 3. "Roasters near me": CoffeeDB roasters within 100 km, computed on the phone (owner request 3)

Two designs were compared (the coordinator's request of 2026-12-06):

| | (a) Distance on the device (**chosen**) | (b) A coarse position to our server |
| --- | --- | --- |
| What leaves the phone | nothing new: the app asks our server for lists by `country_id`, as the pick flow does | a rounded position (about 10 km) with the person's token, to our API |
| City coordinates | a GeoNames table bundled in the app | a GeoNames table bundled in the API Lambda |
| CoffeeDB calls | the same in both: see 3.4 | the same |
| AWS cost | a few API requests per opening (lists), cents | one API request per opening, plus a larger Lambda bundle and cold start; cents |
| Consent and privacy | covered by today's permission text and policy (on the phone; Apple only for Maps). One added sentence (3.7) | **not covered** (Context). New prompt text, new policy text, a changed App Privacy answer (location sent to a server; Apple's "collected" depends on whether we keep it beyond the request), a GDPR basis for processing a location tied to an account, a lawyer check, and the owner reversing ADR 0045 option C |
| Logs | no position anywhere on the server | the coordinate must be kept out of API Gateway access logs, Lambda logs and error reports, and tested |
| App size, updates | about 2 to 4 MB more in the app (measured by the converter task); a better table needs an app update | no app size; the table changes with a deploy |
| Borders (Munich: Austria is within 100 km) | the app reads each country that has a place within 100 km | the server does the same |

**Recommendation and decision: (a).** It is as cheap as (b) in CoffeeDB calls and in AWS. It needs no new consent and no lawyer question beyond one sentence. It keeps the owner's own decisions (ADR 0045, ADR 0053) and invariant 3's spirit that the server knows no more than it needs. Its only costs are a few megabytes of app size and table updates that come with app releases. If the owner still wants (b), that is his decision: it reverses his option C of ADR 0045. The consent point and the privacy delta for (b) are listed under "For the owner", so it can be decided without a second analysis.

How (a) works:

1. **Permission.** The existing "when in use" permission of the Nearby feature (ADR 0045): one position when the person opens "Roasters near me", no background location, no region monitoring, no notification, no new permission level. If the permission is not determined, the system prompt shows on the first opening. If it is denied, the screen says so in one sentence with a button to the Settings app. The Nearby switch in Settings (which hides the Nearby section) does not hide this screen, because the person opens it on purpose.
2. **The radius.** A fixed 100 km, the commitment to CoffeeDB of ADR 0053 point 10 (owner, 2026-12-01). It is a constant in `ios/Cupmark/Nearby/NearbyRules.swift`, pinned by a unit test to the meters of `km_100` in `roaster_radii` of the current vocabulary (v6, the same entry as v4), so it is not a second definition (invariant 2). The person's roaster radius setting stays the Apple Maps strip's.
3. **Which countries.** From the bundled table, the app takes the country codes of every place within 100 km of the position and keeps those that `GET /roaster_countries` lists (by `country_code`). Requests carry only their `country_id` (ADR 0053 point 3). For each such country the app reads `GET /roasters?country_id=…` **to the end of the list**, page by page, in memory, for this screen and session only. Nothing is written to disk, and the read is never made in the background or ahead of time.
   - **This is the narrow amendment of ADR 0067 point 2.** ADR 0067 forbids paging to collect the catalogue. Reading one country's roaster list to its end, only when a person opens this screen, is the same set of answers that person gets by scrolling the pick flow's list to the end. It is held only for the screen and goes through the same 24-hour server cache.
   - It is not an offline index (ADR 0053 question 4) and not a copy: nothing is stored on the phone, and nothing more is stored on the server than the existing cache.
   - CoffeeDB's terms are read the same way as for the pick flow. Production waits for CoffeeDB's written reply (#242) anyway, and this use is added to the questions there (For the owner, point 3).
4. **CoffeeDB calls** (the same for (a) and (b)):
   - The server reads roasters from CoffeeDB in pages of 200 at fixed offsets (0, 200, 400 …) and caches each source page for 24 hours, shared by all users. App requests of any `limit` are cut from those pages.
   - So a country with N roasters costs **ceil(N / 200) source calls per country per day**, shared by everyone who opens the pick flow, the browse list or "Roasters near me" for that country that day. Because of the 1,000-result cap that is at most 5 calls.
   - A country of more than 1,000 roasters would be cut at 1,000. None is known (753 roasters in all, 2026-12-01). The screen then says the list is incomplete.
   - Plus the country list as today (about 200 probes once a day, ADR 0067 addendum), plus **one call per roaster whose coffee list a person opens**, also cached 24 hours and shared.
   - Munich, cold cache: Germany and Austria, about 1 to 2 calls each, so at most about 4 calls for every Munich user that day.
   - Against the limits: the shared budget is 800 an hour per stage, the per-user cap 100 a day (ADR 0067 addendum). One opening on a cold cache costs the person at most 10 of their 100. All 87 countries cold in one day would be about 87 to 100 calls, an eighth of one hour's budget.
   - The contract lets `/roasters` take `limit` up to 200, so one app request is one source call (the contract task).
5. **The city table (bundled, GeoNames).**
   - **Source and licence.** GeoNames `cities1000` (about 150,000 places worldwide with at least 1,000 people, or seats of administrative divisions), Creative Commons Attribution 4.0 as published on geonames.org.
     - Before the file is committed, the converter task records the licence text, the date and the exact file it read (ADR 0053 open item 5: the lead's check). If the licence is not CC BY 4.0 on that day, the task stops and asks.
     - Credit: "Contains data from GeoNames (geonames.org), CC BY 4.0", linked, on the Sources page in Settings.
     - The downloaded dump stays outside the repository; only the converted table is committed.
   - **What the table holds.** Per place: the name, the ASCII name, the country code, latitude and longitude rounded to 0.01 degrees (about 1 km; the precision is a city's anyway), and the population (to pick between places of the same name). Alternate names in Latin script are kept for places of 50,000 people or more, where exonyms matter ("Munich", "Nuremberg", "Cologne", "Vienna"). For smaller places only the name and the ASCII name are kept.
   - **Countries covered.** All of them, because roasters and people travel.
   - **Size.** The target is 4 MB or less in the app bundle; the converter task measures and reports it. Over 6 MB, it drops the alternate names below 100,000 people first. The app reads the table lazily, off the main thread, only when the screen opens.
   - It is reference data, not vocabulary (like `contracts/reference/`). It defines no pick list, and a new GeoNames file is a new versioned table (`cities.v1` to `v2`), never an edit.
6. **Matching a roaster's city** (pure, unit-tested, on the device). Only within the roaster's own country (the country whose list it came from):
   1. Normalise: trim, fold case and diacritics (`NearbyRules.normalizedName`), "ß" to "ss", drop digits (postcodes) and parentheses with their content, collapse spaces and hyphens.
   2. Look up the normalised name against the name, the ASCII name and the kept alternate names.
   3. If there is no hit and the city has a separator (",", "/", " - ", "-"), try the part before it ("Berlin-Kreuzberg" to "Berlin", "München, Schwabing" to "München"), then the part after it.
   4. "St." and "Sankt" are treated as the same word.
   5. If several places match, the one with the most people wins (Frankfurt am Main over Frankfurt (Oder)).
   6. Anything else is a miss. Nothing is guessed by similarity.
   7. **Addendum (2026-12-06, M7-T87 and M7-T88: what the code does under points 2 and 4).**
      - (a) Lookup has two tiers. The name and the ASCII name are tried first, the alternate names only when that misses. Otherwise "Kreuzberg", an alternate name of Berlin, would go to Berlin although a smaller place of that name exists; the smaller place wins.
      - (b) Parentheses are tried twice. First the text with their content kept, then with it dropped. So "Frankfurt (Oder)" and "Halle (Saale)" are not sent to Frankfurt am Main or Halle (Westfalen), and "Berlin (Mitte)" still finds Berlin.
      - (c) "Saint" is the same word as "St." and "Sankt" (point 4 extended to the French and English spelling, so "St. Denis" finds "Saint-Denis"). Nothing else is folded.
      - (d) The city shown on a row is the roaster's own text from CoffeeDB when it has one (so a German roaster's "München" is not shown as GeoNames' "Munich"), else the matched place's name.
      - (e) The table is not turned into objects as a whole: the app keeps the file's bytes, finds the country sections in one scan, keeps only latitude and longitude per place for "the countries within 100 km" and "the nearest country", and makes the places of a country only when the screen needs it.
7. **What the screen shows.**
   - **"Within 100 km":** the matched roasters whose city lies within 100 km, nearest first. Ties go by name. Each row has the name, "<city>, about 12 km" (whole kilometres; under 5 km "in or near <city>"; the units of `NearbyRules.distanceText`) and "Data by coffeeDB". A tap opens the roaster page of "Browse roasters" (its offered coffees). One line says the distance is to the city centre, not to the shop. There is no map pin.
   - **"Town not recognised":** roasters of the person's own country (the country of the nearest place in the table) whose city did not match, or that have no city. They are listed A to Z without a distance, under the line "We could not place these roasters' towns, so they may or may not be near you." Neighbouring countries' misses are not listed, since that would be noise.
   - **The honest line**, always shown: "Only roasters that CoffeeDB lists. Apple Maps finds others in the Nearby section." With nothing within 100 km the screen says "CoffeeDB lists no roaster within 100 km of you." and still shows the unrecognised ones.
   - **What we cannot know.** Whether the owner's local roasters are in CoffeeDB at all. CoffeeDB lists 753 roasters worldwide (2026-12-01), and many small German roasters may not be among them. The app cannot tell a roaster CoffeeDB lacks from one that is not there. The owner can check today, before this is built: in the dev app, "No barcode? Pick the roaster", then Germany, then scroll the A to Z list.
8. **Privacy text delta (design (a); issue #37).** One sentence is added to "Nearby places" (`site/index.html`, `site/de/index.html`): "The app also uses your position on your phone to sort the roasters CoffeeDB lists by their distance from you; for that it asks our server only for the lists of the countries around you, never sending your position." The CoffeeDB paragraph names "Roasters near me" and "Browse roasters" among the moments our server asks CoffeeDB. The Sources page gets the GeoNames credit. The permission prompt stays true as it is ("to show roasters … near you; … not sent to Cupmark") and is not changed. The App Privacy answers and the privacy manifest are unchanged (location used on the device only). `docs/design/privacy-lawyer-checklist.md` gets these lines for #37.

## Cost

Estimate, pay per use only, no fixed fee (invariant 5), eu-central-1 (invariant 6):

| Item | Estimate |
| --- | --- |
| API requests: up to about 10 a cold opening of "Roasters near me" (pages of two countries), 1 to 3 per list in browse | cents a month at any plausible use |
| Lambda time and DynamoDB cache reads and writes for those requests | cents a month |
| CoffeeDB calls | not AWS. At most ceil(N/200) per country per day, plus one per opened roaster. Inside the shared 800 an hour, and fewer than today for coffee lists |
| GeoNames table | 0 (bundled, CC BY 4.0) |
| Amazon Location or another geocoder | not used |

No owner cost decision is needed.

## Alternatives

- **(b) a coarse position to our server.** See the table in point 3. It is not chosen: it needs consent the owner has not given (his consent says "not sent to Cupmark"), it costs the same in CoffeeDB calls, and it saves only app size.
- **Geocoding each roaster's city with Apple on the phone** (`CLGeocoder`): rejected again (ADR 0053). There are hundreds of geocodes per opening, Apple throttles them, results may not be stored, and it sends every roaster's city to Apple from the person's device.
- **Amazon Location on the server**: not needed. It would add a paid service, and the server does not need coordinates under (a).
- **Hiding coffees that are no longer offered only in the app**: rejected. The pages would be short and the calls wasted. The source can filter.
- **Explore as a tab bar or a top-bar icon**: rejected. The title screen has no tab bar and no bottom bar (`title-screen-look.md`), and the owner asked for a section.
- **Paid "Browse roasters"**: not recommended (point 2.3).

## Consequences

- Contract (one standalone task first): the coffees list's offered-only wording, `available` always true in lists, and `/roasters` `limit` up to 200 (its own parameter; `RoasterPage` `maxItems` 200). The version is the next minor after whatever is on `main` when the task runs (the M8-T1 contract is being written in parallel).
- Backend: offered-only coffee lists with page filling; roaster pages read from CoffeeDB at fixed offsets of 200; new cache sort keys (docs/05 Data model).
- App: the Explore section on the title screen, the Settings row removed, "Browse roasters", the city table and its matcher, "Roasters near me", the GeoNames credit, the privacy lines, strings en and de.
- docs/04 F1 (offered only in the pick flow) and F4 (Explore on the title screen; browse and near-me as free parts) are updated by the tasks that build them.
- Revisit: when CoffeeDB exposes coordinates (the table then goes); when a country passes 1,000 roasters; when the owner wants (b); when CoffeeDB's roaster record gives a count of offered coffees (point 1.5).

## For the owner

1. **Nothing is needed to start.** The lead accepted this under ADR 0014; it adds only pay-per-request cents.
2. **Your location consent** covers the position on your phone and the Apple Maps search, not sending it to Cupmark (Context). Design (a) needs nothing more from you. If you want (b) instead, say so. It reverses your option C of ADR 0045 and needs:
   - a new permission text ("… your approximate position, rounded to about 10 km, is sent to Cupmark's server to find roasters near you and is not stored");
   - a new "Nearby places" paragraph in the privacy policy (en, de) saying the rounded position is sent with your account's request, used only to answer it, never stored or logged, and never sent to CoffeeDB;
   - a changed App Privacy answer (coarse location, possibly "not collected" if never kept beyond the request; Apple's definition to check);
   - and for #37: the legal basis for processing a coarse location tied to an account (consent through the permission, or legitimate interest), whether the iOS prompt is enough as consent or an in-app consent step is needed, and the retention statement (none).
3. **CoffeeDB (#242)** gets one more question with the next message: may the app read one country's full roaster list when a person opens "Roasters near me" (held for that screen only, through our 24-hour cache)? Production waits for #242 anyway (M7-T77).
4. **On the phone, when the build comes**, check where the Explore section sits and whether the near-me list helps. Also check today, in the dev app's pick flow, whether your local roasters are in CoffeeDB's Germany list at all.

## Addendum, 2026-12-07 (M7-T102)

- ADR 0073 point 5 puts the "New today" section directly under Nearby and above Explore; Explore is still above "Your bags". Point 2.2 reads with that one section in between.

## Addendum (2026-12-07, M7-T106): towns the table cannot place

Cause (phone check of the near-me list): two German roasters had no distance, "Rheinmünster" and "Emmerich am Rhein". GeoNames cities1000 has "Emmerich" but neither name (municipalities whose parts carry their own names). Read-only check against CoffeeDB's German list (148 roasters): exactly these two were not recognised.

1. **Deterministic rule first.** A town text that misses the table is also tried up to its first qualifier word ("am", "an der", "im", "bei", "ob der", "in", "i.", "a."): "Emmerich am Rhein" is "Emmerich". It is accepted only when exactly one place of the country carries that name, so it is never a choice between towns of the same name ("Neustadt im Schwarzwald" stays unplaced). A leading postcode and a "(part of town)" were already ignored.
2. **Apple Maps for what a rule cannot place.** "Rheinmünster" is in no table row, and no rule can derive a position from its text. For such towns only, the phone asks Apple Maps (`MKLocalSearch`, address results) for "<town>, <country>", at most 20 towns per opening of the screen that need a request to Apple (towns already in the cache do not count), one after the other, after the list is already shown; the list is arranged again when answers arrive. Apple receives the roaster's town text as CoffeeDB lists it and the country name. The app adds no position to the request (no region is set); Apple still sees the phone's IP address, as with any MapKit call. When several results come back, one in the roaster's country whose locality or name is the town's base name is preferred, else the first one in that country. No answer (offline, no result, wrong country) means the roaster stays in the unrecognised group.
3. **Kept on the phone only.** A found coordinate of a town is cached in the app's defaults on the phone (key `nearby.townCache.v1`, at most 300 towns, then cleared), never sent to our server, never synced or exported, not part of the account. It is a place's coordinate from Apple, not CoffeeDB data; what the app keeps from CoffeeDB stays within 24 hours. The cache key is the country code and the normalised town name (so the town name is kept next to its coordinate, for up to 300 towns, but no roaster). The cache is not cleared at sign-out or account deletion; it holds no personal data.
4. **Wording.** The privacy pages (en, de) and the Sources page say it; line added to `docs/design/privacy-lawyer-checklist.md`. Apple's own privacy policy applies to the search, as for the existing nearby search.

## Addendum (2026-12-08, M7-T121 to T126): one set of roasters near you, no Explore section

Owner request of 2026-12-08 (quoted in the backlog). Confirmed by the owner: "More Artisans" opens the longer list of roasters further away (the 50/100 km lists). Everything else below is the lead's reading and is **to be confirmed by the owner** (M7-T126). It also amends ADR 0045 (Apple results are mixed with another source).

1. The home roaster strip, "Roasters near you" / "Röstereien in der Nähe", holds Apple Maps results and CoffeeDB roasters within the person's roaster radius.
2. The 50/100 km list holds Apple Maps results too. Apple returns about 25 results by relevance per search, so the list is never complete.
3. A roaster found in both is shown once and the CoffeeDB entry wins. Matching is on the phone, by normalised name and town; in doubt both are shown. A matching town text counts only if Apple's pin is within 50 km of the CoffeeDB town, which keeps same-named towns apart.
4. A matched entry takes its distance from Apple's pin, in memory only; otherwise the distance is to the town centre.
5. Amends point 3.3: a nearby country's roaster list is also read when the home screen shows nearby roasters (permission given, Nearby switch on), held in memory for the session, never in the background. Our API gets more requests (pay per use, cents); CoffeeDB calls stay bounded by the shared 24-hour cache.
6. Amends point 3.7: the "only roasters that CoffeeDB lists" line goes.
7. Replaces point 2.2 and 2.4: the Explore section goes. "More Artisans" and the globe sit under the roaster strip. "Rankings and community numbers" gets its own home-screen section, "Community" (owner, 2026-12-08).
8. The position still never reaches our server. The privacy pages and the lawyer checklist are updated (M7-T125). CoffeeDB's terms, as recorded, say nothing about mixing sources; the question goes to #242.


## Addendum (2026-12-13, M14-T77): the website of a CoffeeDB roaster on the roaster summary

Owner request: a CoffeeDB roaster on "Roasters near you" links to its website, as an Apple Maps place does.

1. `RoasterSummary` (the `GET /roasters` list item) gets an optional `website` (contract 0.33.0). It is the website of the CoffeeDB record the server already stores for the list; there is no new request to CoffeeDB, and no per-roaster read is added.
2. The server includes it only if the value, trimmed, is at most 200 characters (a longer one is dropped, not cut) and is an https URL with a host and no user name or password. Anything else (http, `javascript:`, userinfo, empty, too long) leaves the field out. The value is never logged.
3. The contract has no `pattern` on the field: the free-text lint (`scripts/check-no-free-text.sh`) forbids `pattern` together with `x-free-text-from`. The https rule is the server's, with the same check in the app before the link is shown.
4. The field is untrusted CoffeeDB text, response only, shown read-only; the app opens it in Safari only on a tap and loads nothing from it. No affiliate tag.
