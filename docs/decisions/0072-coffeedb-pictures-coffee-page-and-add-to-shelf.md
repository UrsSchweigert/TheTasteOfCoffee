# 0072 CoffeeDB pictures loaded by the app from CoffeeDB's own address, a coffee page, and "Add to shelf" on the roaster page

- Date: 2026-12-07
- Status: accepted (lead, ADR 0014, on the planner's recommendation; no cloud cost). Production use waits for the lawyer (#37) and CoffeeDB's written reply (#242), as the lookup itself does (ADR 0067). Owner points are under "For the owner". None blocks the dev work.
- Decided by: owner (the requests below, 2026-12-07); lead (the design, ADR 0014).
- 2026-12-10: [ADR 0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md): the coffee page, "Add to shelf" and `GET /catalogue_pictures/{image_id}` need paid access; the picture function checks the entitlement too.
- Amends: ADR 0067 (the addendum of 2026-12-05 "Coffees picked from CoffeeDB have no picture for now", and "No image is copied or re-hosted" stays true) and ADR 0070 point 2.3 (the roaster page is no longer one tap target per coffee and is no longer without a way to save).

## Context

The owner's words (2026-12-07): "most coffee pages have pictures: show them next to the coffee with a button Add to shelf", and for the row: it is no longer one big tap target; it has two buttons, "Learn more" and "Add to shelf".

Facts:

- **The source gives an address.** CoffeeDB's API description has `CoffeeLot.image_url` ("the image to render") and `Roaster.logo_image_url`. The server asks CoffeeDB with `fields=` and does not ask for either today (`backend/src/coffeedb/client.ts`, `FIELDS`), so the contract carries no picture. ADR 0067 point "pictures belong to the roasters" and its addendum of 2026-12-05 said no pictures for now.
- **The terms.** Responses may be cached for 24 hours; the catalogue and the pictures must not be copied (ADR 0067). ADR 0011 copies Open Food Facts pictures into our bucket, which is allowed there by that source's licence and does not carry over.
- **The host of the pictures is not known to this repo.** The description names the field, not the host. It is not hard-coded anywhere here and a guess would be wrong. Point 1.3 says how the server learns it.
- **The brand page.** `https://coffeedb.pro/brand` and `/brand/manifest.json` hold CoffeeDB's rules for credit and marks. The planner session had no web tool and could not read them. Point 5 fixes a default and says who reads them and when.
- **Today's screens** (read, `ios/Cupmark/Catalogue/`): `CatalogueRoasterPageScreen` (browse) shows each coffee as a name, a line of vocabulary labels and a "Data by coffeeDB" link, not tappable; `CatalogueCoffeeListScreen` (pick flow) uses `CataloguePickRecordRow`, one button for the whole row with the credit link under it; `CatalogueCoffeeDestinationView` and `CatalogueCoffeeConfirmScreen` do the pick (a bean on the device is used at once, else the coffee is read and the confirm screen saves with `POST /beans` and `catalogue_coffee_id`).

## Decision

### 1. How a picture reaches the screen: option A, from CoffeeDB's address

**Option A (chosen).** The server passes CoffeeDB's `image_url` through, checked; the app loads the picture straight from that address.
**Option B (not chosen).** The server fetches and serves a copy.

1. **Server (M7-T93).** The server asks for `image_url` (coffees only; the roaster's logo is not used, point 1.7) and keeps it only when all of these hold: scheme `https`; a host that is an exact entry of the allowlist; no userinfo; no port other than the default; no fragment; no whitespace or control characters; at most 500 characters. Anything else, and null, is dropped: the coffee is answered without a picture, never with an error. The address lives only in the 24-hour cache item of the record and in the response. It is never stored for a saved coffee, never written to a log line (the line counts "dropped" and "kept" only), never in the outbox or an export.
2. **Response only, no free text in.** `image_url` is a response field of `CatalogueCoffee`. No request field is added (invariant 1). It is not a user's text; it is CoffeeDB's, handled like `coffeedb_url`.
3. **The allowlist, and how T93 learns the host without guessing.** The allowlist is a constant in `backend/src/coffeedb/image-hosts.ts`: exact lower-case host names, no wildcard, no IP address, no scheme. It starts **empty, which means no picture is passed (fails closed)**. It is filled from facts, in this order:
   1. the lead, on the Mac, in the dev stage (ADR 0054, the key stays in Parameter Store), reads one coffee and one roaster through the existing client with `fields` including `image_url` and records **only the host names** of the answers in an addendum to this ADR (no record data, no URL path), and notes whether `/brand/manifest.json` or the API description lists picture hosts;
   2. T93 puts those names in the constant and tests every entry is exact, lower-case and wildcard-free.
   If the picture host is a third-party CDN, the addendum says so (it changes the privacy sentence, point 6). A host that appears later is a new entry with an addendum, never a pattern.
4. **App (M7-T94).** The app loads only the address the server gave: `https` only, a plain `GET` through one `URLSession` made for this (no cookies, no credentials, no `Referer`; a redirect is followed only to another `https` address; the answer must be an image type and at most 3 MB or it is dropped). The cache is the system's `URLCache` in memory only (disk capacity 0) plus an in-memory thumbnail cache; the picture is shown from there. **Nothing is written to the store, the outbox, an export, a file or the photo library.** The app does not name any CoffeeDB picture host in code (it only checks `https`); the server's allowlist is the one place.
5. **Loading is lazy.** A picture is requested only when its row (or page) is on screen, and cancelled when it leaves. Browse makes no picture request before a row appears. A failed, slow (8 s) or refused picture shows the placeholder and is not retried in a loop; one try again per screen opening.
6. **Why A and not B.** B stores a copy and so conflicts with the terms (24 hours, no copy), adds S3 storage and a fetch Lambda cost (cents, but not zero), and needs a licence answer from every roaster whose picture it is (ADR 0067: pictures belong to the roasters). A costs nothing in AWS and keeps nothing. Its price is a privacy delta (point 6).
7. **No roaster logo in this step.** `logo_image_url` is not asked for. The roaster page keeps its text header. A logo is a proposed addition.
8. **Open Food Facts coffees are not touched.** Their pictures stay the server's stored copy (ADR 0011). The picture view takes an address and shows it; where a bean's picture comes from for the shelf is for ADR 0074 (M4-T45).

### 2. Where pictures show

| Place | Picture |
| --- | --- |
| Roaster page (browse), coffee rows | yes, left of the text |
| Pick flow, coffee list rows | yes, left of the text |
| Pick flow, confirm screen | yes, at the top of the form, the same size as on the coffee page's small variant |
| Coffee page (point 3) | yes, large |
| Shelf, bag screen, roaster rows, country rows | no |

- **Size.** Rows: 56 x 56 pt square, corner radius 8, `scaledToFill` and clipped. The picture is the first thing to shrink: at accessibility Dynamic Type sizes it goes to 44 pt and the text keeps the width. Coffee page: full width, at most 280 pt high, `scaledToFit` on the surface colour. Confirm screen: 120 pt high, centred.
- **Placeholder.** A neutral tile of the same size with a monochrome SF Symbol (`cup.and.saucer`) in the secondary colour, shown while loading, on failure, in Low Data Mode and when the coffee has no picture. In rows the tile is always there, so rows do not jump when a picture arrives. On the coffee page the block is left out when there is no address (no empty frame), and shown as the placeholder while loading and in Low Data Mode.
- **Animation.** A short cross-fade (0.2 s), none with Reduce Motion.

### 3. The coffee page ("Learn more")

One reusable screen, `CatalogueCoffeePageScreen`, that takes a `CatalogueCoffee` value, its roaster (optional) and a context. It makes **no request of its own**: everything shown is in the value the list already read. M7-T98 ("New today") and ADR 0074 (M4-T45) reuse it.

Layout, top to bottom, in a list on the marble screen like the roaster page:

1. The picture (point 2), or nothing.
2. **Name** (headline), CoffeeDB text with `Text(verbatim:)`.
3. **Roaster**: name, city, country (the system's region name), as the roaster page header does. Plain text; from a screen that came from the roaster page there is no second path to it.
4. **Details**, as label and value rows, vocabulary labels in the app's language, a row absent when the server could not map it: "Origin", "Process", "Roast level" (the three attributes of `prefill_attributes`, as `CatalogueBrowse.attributeLabels`). Nothing else is invented: no description, no tasting notes, no price, no availability (not in the contract; the terms say these go stale).
5. **Credit**: "Data by coffeeDB", the link to the coffee's `coffeedb_url` (https on coffeedb.pro only, Safari opens it only on a tap), at least 44 pt high.
6. **"Add to shelf"** (point 4), a full-width prominent button at the end of the list, not in the toolbar.

Navigation title: the coffee's name (inline). VoiceOver reads the page top to bottom; the picture is hidden from it.

### 4. "Add to shelf"

1. **What it is.** The pick flow's "pick this coffee", offered where browsing is. It uses the same code as the pick flow: it ends in `CatalogueCoffeeDestinationView` and so in the same confirm screen (`CatalogueCoffeeConfirmScreen`) and the same save. No new API, no new outbox item type.
2. **On tap.**
   1. Nothing is requested while browsing. The tap starts the pick flow's own steps: a bean of that coffee on the device is used at once; otherwise the coffee is read (the session's answer first, `GET /catalogue_coffees/{id}`) and, with `bean_id`, that bean is read.
   2. The confirm screen opens, pushed on the browse stack, with the picks prefilled from `prefill_attributes`.
   3. Its one button sends `POST /beans` with `catalogue_coffee_id` as the pick flow does: a 409 makes the two reads and puts the bag on that bean; a 404 says the coffee is not available and offers "Describe the coffee instead" with the picks; a failure that may pass saves the bean and bag on the device and the outbox sends them later (ADR 0067 addendum M7-T27).
   4. When it is saved, the whole browse stack closes back to the title screen and the bag shows on the shelf, as the pick flow ends. The completion is the pick flow's closure, not a copy.
3. **While it works** the button shows a progress indicator, is disabled, and the row's other button stays usable. A failed read says so in one sentence with "Try Again" (the pick flow's problem section).
4. **A coffee already on the shelf** is added again as a new bag, as in the pick flow. A mark "already on your shelf" is a proposed addition.
5. **Browse stays GET only until the button is tapped**, and the existing read-only test still holds for browsing; a new test covers the add path.

### 5. The row

**Browse (roaster page).** A coffee row is not a button. It is a block in the list row:

1. Top: the picture tile at the left, the text at the right (name, the line of labels). The picture and the text are one accessibility element (point 7), not tappable.
2. Under it, two buttons side by side, each at least 44 pt high, in an `HStack` of equal widths: **"Learn more"** (secondary, bordered, opens the coffee page) at the left and **"Add to shelf"** (prominent) at the right. At accessibility Dynamic Type sizes they stack, "Add to shelf" first, under the text (`ViewThatFits`).
3. Under them, the credit link "Data by coffeeDB" as today, its own target. `.buttonStyle(.borderless)` on every button so a list does not make the whole row one target.

**Pick lists (roasters, coffees).** The row keeps its one tap, because a pick list row is a choice. The picture is added at its left, inside the button; the credit link stays under it. No "Learn more" there: the confirm screen shows the picture and the same facts before anything is saved.

### 6. Privacy delta (issue #37, #242)

What changes: the phone now contacts CoffeeDB's picture server (or the CDN behind it) directly to load pictures. Until now the phone talked only to our API, Apple (Maps) and, on a tap, Safari.

- **What that server sees:** the phone's IP address, the picture address asked for, the time, and the technical headers every request carries (including the app's name and version and the system version in the user agent). **It does not receive:** an account or user id, a token, a cookie, the bag, the rating, a location, anything else. The app stores nothing it loads. We do not log the address.
- **What it does not change:** the ratings, the bags and the account stay as they were; the App Privacy "data collected" answers and the privacy manifest: no change proposed (nothing is collected by us). Whether a direct request from the app to a third party's server must be named in the App Privacy answers is a question for the lawyer. The app uses no third-party SDK (invariant 7): it is a plain `URLSession` request to an address our server vouched for.

Wording proposal for the privacy policy (`site/index.html`, `site/de/index.html`), in the CoffeeDB paragraph, and for `docs/design/privacy-lawyer-checklist.md` (#37):

- en: "When you look at a coffee from CoffeeDB, the app loads its picture directly from CoffeeDB's picture server (the address comes from our server). That server sees your device's IP address and the picture asked for, as any website does; the app sends it nothing else and does not keep the picture. With Low Data Mode on, no pictures are loaded."
- de: "Wenn du dir einen Kaffee von CoffeeDB ansiehst, lädt die App sein Bild direkt vom Bildserver von CoffeeDB (die Adresse kommt von unserem Server). Dieser Server sieht die IP-Adresse deines Geräts und das angefragte Bild, wie jede Website; die App sendet ihm nichts weiter und speichert das Bild nicht. Bei eingeschaltetem Datensparmodus werden keine Bilder geladen."
- The "Sources" page in Settings gets a line that coffee pictures belong to CoffeeDB and the roasters, and are shown with CoffeeDB's credit (en: "Coffee pictures: shown from CoffeeDB, with the credit CoffeeDB asks for." / de: "Kaffeebilder: von CoffeeDB angezeigt, mit dem von CoffeeDB gewünschten Hinweis.").

Questions for the lawyer (the checklist gets them): the legal basis for the request to a third party's server that the app starts on its own when a coffee is shown (legitimate interest or consent); whether the IP address reaching that host is a transfer that needs naming beyond the sentence above; whether the host is inside the EU (point 1.3 records where it is known; invariant 6 concerns our data, and this is the person's own phone talking to CoffeeDB).

**Default if CoffeeDB or the lawyer objects:** pictures are switched off, nothing else. The lookup switch (`/cupmark/<stage>/coffeedb-enabled`) turns all of CoffeeDB off, pictures included; emptying the allowlist constant (a deploy) turns off pictures only and leaves lookups on. The app then shows the placeholder tile everywhere and needs no update, because the server just stops sending addresses. A faster pictures-only switch is a proposed addition (item 1 of "Not decided here").

### 7. Low Data Mode, accessibility, the credit

- **Low Data Mode.** With Low Data Mode on (the system path is constrained, `NWPath.isConstrained`), the app makes **no picture request** and shows the placeholder. The picture session also sets `allowsConstrainedNetworkAccess = false`, so a request cannot slip through. Text lists and everything else load as today. There is no setting of our own (no new control).
- **VoiceOver.** The picture is decorative: hidden from VoiceOver (`accessibilityHidden(true)`); CoffeeDB gives no description and we do not invent one. A row's text block reads "<coffee>, <labels>" as today. Buttons read "Learn more, <coffee>" and "Add to shelf, <coffee>". Pick-list rows read as today. The credit link keeps its hint.
- **Dynamic Type.** Texts wrap and are never cut (`fixedSize(horizontal: false, vertical: true)`); the picture shrinks first (point 2); buttons keep 44 pt and stack at accessibility sizes. Strings en and de through the catalogue ("Learn more" / "Mehr erfahren", "Add to shelf" / "Zum Regal hinzufügen", "Origin" / "Herkunft", "Process" / "Aufbereitung", "Roast level" / "Röstgrad"; the labels follow the vocabulary where it already has a word).
- **Credit.** "Data by coffeeDB" stays next to every coffee, a link to its `coffeedb_url`; on the coffee page it stands directly under the details, which is directly under the picture. Default until the brand page is read: that text, no logo or mark.
  - **Brand rules (not read).** The planner could not fetch `https://coffeedb.pro/brand` or `/brand/manifest.json`. The lead reads both with a web tool in the T93 step (point 1.3.1) and records what they require (the exact credit text, any mark, where it must stand, whether a picture needs its own line) in an addendum. If they require more than the default, T94 follows them; if they need an asset (a logo file) or an agreement, that is an owner item and the default stays until it is answered.
  - "Powered by coffeeDB" once per app (ADR 0067 addendum) is not changed.

## Cost

Pay per use only, no fixed fee (invariant 5), eu-central-1 (invariant 6):

| Item | Estimate |
| --- | --- |
| Picture bytes | not AWS and not through our servers: phone to CoffeeDB's host. Thumbnails of rows load only while on screen; cap 3 MB each; none in Low Data Mode |
| API responses | about 100 to 150 bytes more per coffee; a 200-coffee page about 25 KB more, far below the 6 MB and the 400 KB item limit (T93 tests the cached page still fits) |
| Lambda, DynamoDB | no extra request; the same reads and cache items |
| S3, CloudFront, new Lambda | none (option B is the one that would add them) |
| CoffeeDB API calls | none extra: `image_url` is a field of the same calls. Whether picture hosts count against the 1,000 an hour is unknown; the lead notes it in the addendum |

No owner cost decision is needed.

## Alternatives

- **B, our server fetches and serves a copy.** Not chosen (point 1.6).
- **A with a proxy that streams without storing.** Rejected: it adds Lambda time and bytes per picture, hides the phone's address from CoffeeDB (which may be what they want, or not), but costs more and is still a copy in flight. It is the fallback if the lawyer says the direct request is not acceptable and CoffeeDB agrees to a proxy: a new decision, not this one.
- **A host pattern in the contract** (`image_url` limited to named hosts in the OpenAPI): not possible, the host is not known yet. The contract carries a general https pattern and a length limit; the host check is the server's.
- **Roaster logos** now: left for later (point 1.7).
- **The whole row as a button and "Add to shelf" inside the coffee page only:** rejected by the owner's request (two buttons on the row).
- **Pictures on the shelf or bag:** not in this step (ADR 0074 decides the shelf).

## Consequences

- **M7-T92 (contract):** `image_url`, optional, on `CatalogueCoffee` (list and detail), https pattern and a 500 length limit, response only; no logo; no host in the pattern.
- **M7-T93 (backend):** `FIELDS` gain `image_url`; the checked mapping; the empty-by-default allowlist constant filled from the lead's addendum; the cache and log rules of point 1.1.
- **M7-T94 and T95 (iOS):** `CatalogueCoffeePicture` (view and loader), the coffee page, the two-button row, the pick-list picture, Add to shelf, strings, docs/04 F1.
- **M7-T98 and M4-T45** reuse the coffee page and the picture view; ADR 0073 and 0074 name them and do not redo this.
- Docs: docs/04 F1 and F4, docs/05 (the `image_url` rule and the allowlist), the privacy policy en and de, the Sources text and `docs/design/privacy-lawyer-checklist.md`.
- Revisit: when CoffeeDB answers (#242) or the lawyer does (#37); when a picture host changes; when roaster logos are wanted.

## For the owner

1. **Nothing is needed to start.** No cloud cost.
2. **Before release, #37:** the lawyer gets the sentence of point 6 and its three questions. #242 gets one more question for CoffeeDB: may the app show `image_url` pictures loaded directly by the phone, and what credit do you require next to them (the brand page and its manifest are the source; the lead reads them)?
3. **If either says no:** the default of point 6 applies (no pictures, placeholders, no app update).
4. **On the phone, when the build comes:** whether the 56 pt tile and the two buttons feel right, and whether the picture host is reachable on your networks.

## Not decided here (proposed additions, not in the backlog)

1. A separate pictures-only server switch (`/cupmark/<stage>/coffeedb-images-enabled`, a standard parameter, no fee).
2. The roaster's logo on the roaster page (`logo_image_url`).
3. A mark "already on your shelf" on a coffee row.
4. A proxy (alternatives) if the direct request is refused.

## Addendum, 2026-12-07 (lead): what the lead found when reading CoffeeDB's pages

- **Credit.** `https://coffeedb.pro/brand/manifest.json` (updated 2026-11-28) confirms the default of this ADR: next to a coffee, "Data by coffeeDB" linked to that record's `coffeedb_url`; once per app, "Powered by coffeeDB" linked to https://coffeedb.pro. A badge image is offered (SVG and PNG, light, dark and busy variants) but the text is enough; the brand rules say everything on the brand page is free to use as described and never needs a request. The text credit stays; a badge is optional.
- **Where the pictures live.** The public coffee pages of coffeedb.pro show pictures hosted by the roasters' own shops and their content networks (for example `cdn.shopify.com`, `static.wixstatic.com` and many single shop hosts), not on one CoffeeDB host. If `CoffeeLot.image_url` is that same address (the API description only says "the image to render"; to be confirmed on one live record in dev), then the exact-host allowlist of point 3 cannot work (hundreds of hosts, changing), and option A means the phone's address reaches whichever shop hosts the picture.
- **Consequence.** Option A as written is not acceptable until this is settled. M7-T93 to T95 and everything that reuses the picture (M7-T98 "New today", M4-T45 community cards) wait for the owner's decision between: (A1) load directly from any https host the source names (simplest, the phone's address reaches many shops: a bigger privacy line for the lawyer, #37); (A2) the server fetches each picture once, resizes it small, keeps it for at most 24 hours (the CoffeeDB cache limit) in S3 under a lifecycle rule and serves it from our own API (one more small pay-per-use piece: storage, requests and transfer; the pictures belong to the roasters, and a 24-hour copy is within CoffeeDB's rule but the roasters' own rights are the open licence question, #242); (A3) no pictures, the placeholder tile only. The lead's recommendation: A2 if CoffeeDB answers the licence question in #242 kindly, otherwise A3; A1 only with the lawyer's agreement.
- The coffee page, the two buttons ("Learn more", "Add to shelf") and the row layout do not depend on the picture and can be built first (M7-T95 minus the picture).

## Addendum, 2026-12-07 (owner decision): the server keeps a small copy (option A2)

- **Decision.** The owner chose A2: our server fetches a picture once, makes it small, keeps it, and serves it from our own API; the app never contacts the roasters' shop hosts, so no phone address reaches them (no change to the privacy line of the app beyond "pictures come from the roasters' own shops via our server").
- **How long the copy lives: 24 hours stays.** The owner asked whether, because the pictures do not come from CoffeeDB, they could be kept longer. The lead's answer: not as a matter of right. CoffeeDB's 24-hour rule is about its data (the answers of its API, which include the picture address). The picture itself belongs to the roaster, and we have no licence from the roaster to store it at all, for a day or for longer. A copy that lives a day and is only shown beside the coffee is the smallest step; a longer copy makes us a keeper of third-party works. Longer would save almost nothing (the fetch and resize cost is about 1 USD a month, see the cost estimate in the PR), so there is no reason to take the risk. Revisit only if the lawyer (#37) or CoffeeDB (#242) says in writing that longer is fine. Rule for T93: the S3 lifecycle expires a copy after 1 day; the cache item that maps a picture address to its copy expires after at most 24 hours; a copy is never served after its record's cache has expired.
- **Shape (for T92, T93, T104).** `CatalogueCoffee.image_id` (a server-generated id, not the address; the address never reaches the app) and `GET /catalogue_pictures/{image_id}` returning the resized picture (about 30 KB, JPEG or WebP, metadata stripped as ADR 0011 does for catalogue images). The server fetches with a short timeout, a 3 MB cap, https only, no redirects to private addresses (SSRF guard), image types only, and resizes before storing. A pay-per-use S3 bucket `cupmark-catalogue-pictures-<stage>` with a 1-day lifecycle rule and no public access; CloudFront in front of it is a later cost step (own ADR) if serving grows.
- **Tasks changed.** M7-T92 returns `image_id` instead of an address; M7-T93 does the fetch, resize and store (the host allowlist is no longer needed: the SSRF guard replaces it); M7-T104 (new, infra) adds the bucket and the route; M7-T94 loads `GET /catalogue_pictures/{image_id}` through the API client (token, memory cache only). The open point of the first addendum (which host) is gone.
- **Rights.** The roasters' picture rights stay an open question, recorded in #242 (to CoffeeDB) and #37 (to the lawyer); the default if either objects is to switch pictures off with a server parameter (T93 adds one `pictures-enabled` switch next to the lookup switch) and the app shows the placeholder tile, with no app update.

## Addendum, 2026-12-07 (backend, M7-T93): how the server makes the copy

- **`image_id`** is a hash of the checked picture address (`ids.ts`, kind `picture`), not of the coffee: a changed address is a new picture, the same address is the same picture on every release, and the id never holds the address. The way back (`CDB#PICTURE#<id>`) lives 24 hours after the record that named the address was fetched; after that the route answers 404 and no copy is served.
- **Library.** No `sharp`: its libvips binaries are LGPL (not permissive, CLAUDE.md) and native, which the single-file esbuild bundle cannot carry. The tile is made with `jpeg-js` (BSD-3-Clause) and `pngjs` (MIT), both pure JavaScript, and `@jsquash/webp` (Apache-2.0, libwebp as WebAssembly, decoding only). The output is always a JPEG of at most 320 pixels and about 30 KB, with only pixels kept (no EXIF, XMP, ICC, IPTC or comment).
- **Limits.** A source picture over 4 million pixels (read from its header) or 3 MB is refused, so the function's memory is not at risk; a refused or failed copy is 503 and the app shows its placeholder. Decoding is CPU-bound: about a second of a full vCPU per 2 megapixels, so the API function (256 MB) may need more memory before large pictures work; this is for the infra follow-up of M7-T104, not a decision here.
- **Caps.** The caller's picture cap is 200 fetches per UTC day, its own count apart from the CoffeeDB lookup cap and the hour budget; copies that exist are free.

## Addendum, 2026-12-07 (backend, M7-T109): larger pictures, and what a decode costs

- **Why.** A "New today" card had no picture (owner, 2026-12-07): the coffee's picture, a Shopify PNG of 1705 x 2557 pixels and 4.7 MB, was over both limits of M7-T93 (4 million pixels, 3 MB) and the route answered 503 `image_too_big`. Shop pictures are often this size.
- **New limits.** A file of at most **8 MiB** (`MAX_PICTURE_BYTES`, `pictures/fetcher.ts`) and a picture of at most **9 million pixels**, 3000 x 3000 (`MAX_PIXELS`, `pictures/image.ts`). Every other guard is as it was: https only, a host name, the SSRF check after DNS and on each of at most 2 redirects, one 3 s deadline, the type by the first bytes, the size read from the header before anything is decoded, an interlaced PNG refused, a header that disagrees with the content refused.
- **Measured** (`backend/test/pictures/large.test.ts` decodes a 3000 x 3000 PNG, JPEG and WebP each in a process of its own and prints the table; it is not part of `npm test`, because resident memory differs between machines and runs, and is run with `npm run test:measure` when the limits, the decoders or the guard's numbers change; the figures below are from that test and from the same measurement on other files, on a development Mac, one core, Node 24). "Added" is the peak resident memory over what the process held before the decode.

  | Picture | CPU | Added memory |
  |---|---|---|
  | PNG, 9 million pixels | 0.5 to 0.7 s | 190 to 225 MB (22 to 25 bytes a pixel) |
  | JPEG 4:4:4, 9 million pixels | 0.8 to 1.5 s | 245 to 400 MB (up to 45 bytes a pixel) |
  | JPEG 4:2:0 (what shops mostly serve), 9 million pixels | 0.8 s | 240 MB (27 bytes a pixel) |
  | WebP, 9 million pixels (lossy, lossless) | 0.3 to 0.8 s | 95 to 160 MB (up to 18 bytes a pixel) |
  | PNG, 1705 x 2557 (the picture of the report) | 0.3 s | 110 MB |
  | JPEG 4:4:4, 2000 x 2000 (the old limit) | 0.6 s | 195 MB |
  | PNG with 16 bits a sample, 9 million pixels | 1.6 to 2.1 s | 320 to 345 MB (36 to 38 bytes a pixel) |

  The process itself held 85 to 100 MB before the decode. One cheap saving was taken (the PNG's pixels are no longer copied a second time, about 4 bytes a pixel); the rest is inside `jpeg-js` and `pngjs`.
- **Finding: 9 million pixels do not fit the API function as it is (256 MB, 10 s).** A decode at the limit needs 300 to 500 MB in all, and the old limit was already at the edge for a JPEG. The function also gets CPU in proportion to its memory, about a seventh of a core at 256 MB, so a 9-megapixel decode would take longer than the 10 seconds (estimated, not measured on Lambda: 7 to 20 s, taking a Lambda core as half as fast as the Mac's).
- **So the limit is lowered where the function is small, and only there** (the task's "or lower the pixel limit and say why"). When Lambda's `AWS_LAMBDA_FUNCTION_MEMORY_SIZE` is set, `pixelBudget` (`image.ts`) allows a picture only as many pixels as fit: the function's memory, less 110 MB for the function itself, less twice the file (the fetch holds its pieces and the joined copy for a moment), divided by a number of bytes a pixel for its kind. More than that is `too_big` from the header, before decoding, exactly as a picture over 9 million pixels is: a clean 503 and the app's placeholder, not a killed function.
- **The bytes a pixel (second review: measured at the edge too, and raised).** The table above is of 9-megapixel pictures. Smaller pictures cost more a pixel, because 20 to 30 MB of every decode do not depend on the size; the pictures a 256 MB function's budget just lets in (2 to 4 megapixels) showed the highest figures. The guard uses the highest seen, rounded up:

  | Kind | Highest seen, bytes a pixel | The guard assumes |
  |---|---|---|
  | PNG, 8 bits a sample | 33 | 32 (see below) |
  | PNG, 16 bits a sample (IHDR byte 24) | 60 | 68 |
  | WebP | 17 | 22 |
  | JPEG grey (load 1) | 28 | 35 |
  | JPEG 4:2:0 (load 1.5) | 36 | 42.5 |
  | JPEG 4:2:2 (load 2) | 40 | 50 |
  | JPEG 4:4:4 (load 3) | 57 | 65 |
  | JPEG, four components (load 4) | 56 | 80 |

  A JPEG is `20 + 15 x load`, the load read from the sampling factors of its frame header; these figures are above the highest seen because of the decoder's memory limit (fourth review, below), not because more was measured. The 8-bit PNG is the one number not above the highest seen: 33 was a picture whose file was 11.8 MiB, more than the fetch allows; with the file of the report's size (4.7 MiB) it was 24 to 26. With 33 the picture of the report (4.36 million pixels) would be refused at 256 MB (the budget would be 4.35 million), and this task exists for that picture. `npm run test:measure` decodes the largest picture of each kind that the 256 MB budget lets in, and the picture of the report, each in a process of its own: in four runs the whole process peaked at 180 to 221 MB, on the Mac. These are measurements with a spread of 20 to 30 MB from run to run, not bounds; the margin at 256 MB is the 35 MB between those peaks and the function's memory, and what Lambda's Linux shows is the open point below.

  | Function memory | PNG | PNG 16-bit | JPEG 4:2:0 | JPEG 4:4:4 | JPEG four components | WebP |
  |---|---|---|---|---|---|---|
  | 256 MB (today) | about 4.5 million pixels (4.7 MB file) | about 2.2 million | about 3.5 million (1 MB file) | about 2.3 million | about 1.9 million | about 6.6 million |
  | 512 MB | 9 million | about 6 million | 9 million | about 6.2 million (8 MiB file) | about 5.1 million | 9 million |
  | 1024 MB | 9 million | 9 million | 9 million | 9 million | 9 million | 9 million |

  At 256 MB the picture of the report (4.36 million pixels, PNG, 4.7 MB) is inside the budget, by 3 %, and gets its tile; its decode is estimated at about 4 seconds there, plus the fetch, so it is within the 10 seconds but not by much. JPEGs get fewer pixels at 256 MB than the old limit of 4 million let through: a 4:2:0 JPEG above about 3.5 million and a 4:4:4 JPEG above about 2.3 million (which the old limit let through to a decode of up to about 290 MB in all) are refused there until the function has more memory.
- **CMYK JPEGs at 256 MB.** A JPEG with four components (CMYK) is counted at the worst load (4: 80 bytes a pixel), so at 256 MB it is refused above about 1.9 million pixels. A JPEG whose sampling factors cannot be read is no longer counted at all: it is refused as no picture (next point).
- **A JPEG must hold exactly one frame header (first and second review).** `jpeg-js` takes every frame header it meets, allocates for each, and decodes the last, so a file with a 100 x 100 frame header followed by a 3000 x 3000 one passed the size check as small and was decoded as large (measured: about 200 MB taken before the decoder refused it), and a frame header naming 40 components made it allocate for each. The first fix read the header only up to the first scan and relied on limits given to the decoder for what came after; the second review showed that this was not enough: a second frame header of the same size behind the scan made the decoder allocate a second time within those limits (20 to 60 MB more than the clean picture), and the ADR's words that it stopped "with nothing allocated" and that the rest was "inside the reserve's rounding" were wrong. Now the whole file is walked, through the scans (in entropy-coded data FF 00, FF D0 to FF D7 and FF FF are data, any other FF and code is a marker), up to EOI, after which the decoder reads nothing. Refused as `not_image`, before anything is decoded: a second frame header anywhere, before or after the first scan; a frame header that comes only after a scan; no component or more than four; a component list longer than its segment; a sampling factor that is not 1 to 4. The reviewer's four probe files (a same-size frame after the scan; a four-component header with more frames behind it; factors of 15; factors of 15 with 255 components behind) are refused with no memory taken.
- **The walk steps where the decoder steps (third review).** The walk skipped every segment by its declared length; `jpeg-js` does that only for APPn and COM, and reads the others by their content, taking what follows as the next marker whatever the length says. So a frame header could sit in the unused rest of a segment (a frame header segment longer than its component list, a restart-interval segment longer than 4 bytes, a quantization table segment shorter than its table), unseen by the walk and read by the decoder. Now a segment whose length is not what the decoder reads is refused as `not_image`: a frame header is exactly 8 + 3 a component, a scan header exactly 6 + 2 a component, DRI and DNL exactly 4, DQT whole tables (65 or 129 bytes each) and DHT whole tables (17 and the sum of the 16 counts) ending exactly at the length. Where a marker is due there must be one (the decoder would otherwise try to recover, in one case by taking an FF at the end of the segment before as the marker's first byte), and a segment may not run past the file. The reviewer's five probe files of this kind are refused with no memory taken; thirteen real JPEGs (baseline, 4:2:2, grey, progressive, optimised, restart intervals, CMYK, an EXIF thumbnail, bytes after EOI) pass the walk, and twelve give a tile; the thirteenth, progressive with restart intervals, is one `jpeg-js` itself cannot decode.
- **The decoder's own limits stay, as a second line only.** `jpegDecoderLimits` gives jpeg-js the checked picture's pixel count as the most a frame may have, and a limit on the memory it counts: what a picture of that size and load needs (`8 + 5.5 x load` bytes a pixel; it counts about 10 for grey, 14.7 at 4:2:0, 17.3 at 4:2:2, 22.3 at 4:4:4 and 28 for four components), never more than the function's free memory divided by 2.8, never more than 288 MB. They are for the case that the decoder still steps somewhere the walk did not (the walk follows `jpeg-js` 0.4.4 as read for this task; inside entropy-coded data the decoder stops by its own count and has two recovery paths for malformed markers, which the walk covers only by treating every FF and frame code there as a frame header). The process takes up to about 2.6 times what the decoder counts (57 against 22 bytes a pixel at 4:4:4), so a decoder that stops at a limit of the free memory over 2.8 has taken about the free memory: the reviewer measured about 2.9 at the edge, 3 MB over the free memory, for a hidden frame the decoder reaches by its repair jump past the end of the picture (a clean file there peaks under 256 MB in total); it is a measured ratio, not a proof.
- **After the first scan, nothing may look like a frame header (fourth review).** The decoder can leave the walk's path after a scan: it ends a scan by its own count of blocks, and it recovers from a malformed marker (the bytes 00 E0 or 00 E1 where a marker is due) by jumping ahead by a length it reads there, which can land it inside a segment the walk skips by its length. The reviewer's file did that: a restart code, 00 E0 and a length behind the scan, and a same-size frame header inside the APP2 that followed; the decoder allocated a second time (156 MB added at 256 MB, where the clean picture adds 131). Two changes. First, from the first scan's data to the walk's end (EOI), FF and a frame-header code (C0 to CF but C4, C8 and CC) next to each other are refused as `not_image` wherever they stand, inside a segment's content too. Real files do not have them there (in entropy-coded data FF is followed by 00 or a restart code; an EXIF thumbnail comes before the frame header); bytes after EOI are not looked at, because phones append a second picture there and the decoder stops at EOI. Second, the decoder's memory limit is the free memory over 2.8 (was 2.3), and so that every picture the budget lets in still decodes under it, the JPEG bytes a pixel went up to `20 + 15 x load`, at least 2.8 times what the decoder counts for each kind. The price is fewer JPEG pixels at 256 and 512 MB (table above).
- **Known residual risks, not closed here.** (1) The walk follows `jpeg-js` 0.4.4 as read for this task; a path through a file that neither the walk nor the frame-code search foresees would be stopped only by the decoder's limits, after at most one more allocation for a frame of the checked size. (2) The decoder's recovery jump takes a 16-bit length, so it can land up to 64 KB ahead, also behind the walk's EOI, where bytes are not searched; the decoder's limits are the only line there. (3) All memory figures are from a Mac and vary by 20 to 30 MB from run to run; the margin at 256 MB is small. (4) Time is not guarded: a picture near the budget can run into the function's 10 seconds. (5) A progressive JPEG with restart intervals is one `jpeg-js` cannot decode at all (503, placeholder). Grey, 4:2:0, 4:2:2, 4:4:4, progressive, optimised and CMYK files from another encoder (libjpeg), at five sizes, were decoded under the walk and these limits by hand: none was refused but by the budget.
- **Not decided here (infra, a cost question).** For all of the 9 million pixels, and for time to spare, the API function needs more memory: 512 MB holds a 9-megapixel PNG, WebP or 4:2:0 JPEG; 1024 MB holds every kind at the limit and also brings a 9-megapixel JPEG to an estimated 5 seconds. Lambda bills by memory times time, so this raises the price of every API request's milliseconds (the picture decode itself costs about the same, since it runs faster); there is no fixed fee. It is the infra follow-up M7-T93 already named; this task changes no infrastructure. The code needs no change when the memory is raised: the budget follows the variable.
- **Unknowns to check in dev.** The reserve (110 MB) and the bytes per pixel are from a Mac, not from Lambda's Linux; the function's log line `Max Memory Used` after a large picture shows whether they hold. The time figures for Lambda are estimates.

## Addendum 2026-12-09: the coffeeDB mark on the roaster rows (owner decision)

- **Decision (owner, 2026-12-09, after phone check #462):** rows that come from coffeeDB show coffeeDB's white logo mark; rows that come from Apple Maps show the roaster icon. This replaces the earlier default of "no logo or mark" (ADR 0053 point on credits, and this ADR's picture rules) for these rows only.
- **Basis:** coffeeDB's brand page (https://www.coffeedb.pro/brand) says its logos are free to use without asking. The mark is bundled in the app as supplied, in white on the espresso tile, never recoloured or stretched, with clear space of its own height, and is never fetched from the network. The credits stay words: "Data by coffeeDB" on each coffeeDB record, "Apple Maps" on each Apple row and "Powered by coffeeDB" on the Sources page.
- **Where it may appear:** the More Artisans rows and the country roaster list. Anywhere else needs a new decision.
- **Open:** the use of a third party's trademark in the app is added to the lawyer check list of issue #37 (no change to the above until the lawyer answers).

## Addendum 2026-12-09 (M7-T109 follow-up): pictures of any size, in a function of their own, with sharp

- **Finding.** In the dev logs of the last 24 hours 27 of 61 `getCataloguePicture` calls (44 %) were 503 `image_too_big`: the memory guard of the M7-T109 addendum above refuses from the header what the API function's 256 MB cannot decode in pure JavaScript (about 4.5 million pixels of PNG, 3.5 million of 4:2:0 JPEG). The fetch was not the cause (a file over the limit logs `fetch_too_large`).
- **Owner decision (2026-12-09).** A CoffeeDB picture is accepted at any realistic size; only a user's uploaded photos are size-limited (they are resized on the phone; their limits are not touched). The owner approved `sharp`, unmodified, as a prebuilt binary, for the CoffeeDB picture function only (CLAUDE.md asks for the owner for a non-permissive dependency).
- **What changed (ADR 0090).** `GET /catalogue_pictures/{image_id}` moves to its own function (`cupmark-<stage>-pictures`, arm64, 1024 MB, 20 s), which fetches up to 50 MiB within 8 s and makes the tile with sharp (libvips shrink-on-load) for pictures up to 200 million pixels. The API function stays at 256 MB (a plain raise would have cost every API request four times as much per millisecond; docs/06 assumes 256 MB). The pure-JavaScript maker and its memory guard stay in the API function and the nightly job for the "New today" warm-up, and as the fallback of ADR 0090. Everything else of option A2 (the switch, the 24-hour rule, the cap, the SSRF guard, the tile of 320 pixels and about 30 KB, the stripping) is unchanged; the contract is unchanged.
- **Expected effect.** `image_too_big` only above 200 megapixels (practically never); what remains are `fetch_too_large` (over 50 MiB), `fetch_timeout`, `image_decode` and `image_not_image`. Measured after the dev deploy.

## Addendum (2026-12-11): dev picture cap

- **Owner decision.** The daily per-account CoffeeDB picture cap is 1000 on the dev stage, for testing; prod stays at the default 200. Set per stage as `PICTURE_DAILY_CAP` on the API function (`STAGE_SETTINGS.dev.pictureDailyCap`); prod sets no such variable. An invalid value falls back to 200.

## Addendum 2026-12-11 (M7-T161): the shelf bag shows the whole picture, and a 404 re-reads the coffee once

Lead, under ADR 0014, on the owner's build 111 report (a catalogue coffee with a fallback look showed no picture on the shelf). No change to what is stored: nothing of a picture is written to the device or the store, and no field is added to the API.

1. **The shelf bag of a catalogue coffee** draws the whole picture on the stock bag when its look has no front, is a fallback look or is poor (no look at all, or colours only), as the coffee page and the "New today" cards already do. A good look keeps its front. The whole picture is held in memory by the bag library (`BagLookLibrary.photo(of:)`), ends with the store and is never written.
2. **The page's whole picture is taken over** by the shelf bag, as its good look already was (M7-T158), so the picture is not read a second time.
3. **A 404 for a held picture id** (the server's copy expired, the id is gone): the held coffee answer is dropped and the coffee is read once more for a fresh id, and that picture is asked once more. At most once per coffee per session. Still 404 is the stock bag; a later app start asks again.
4. **Limits unchanged**: 24 hours for a held coffee answer, the picture copy lives at most 24 hours on the server, paid access as ADR 0093.


## Addendum 2026-12-11 (M14-T59): the look of a CoffeeDB picture kept on the phone for 24 hours

- Decided by: owner (2026-12-11, "cached bags": the shelf took about 10 s to show 10 CoffeeDB bags, because the phone made each bag's look one at a time). Built by the lead under ADR 0014.
- **The exception to point 4.** The memory-only rule of ADR 0072 (no CoffeeDB picture or look on the device's disk) gets one exception: the finished look of a CoffeeDB picture (`BagLookRecord`: colours, outline numbers, the cut label as a small image, the fallback flag) and, where the look has no front, the whole picture decoded small (JPEG, at most 320 pixels on its longest side). Nothing else of the picture is kept.
- **Where and how long.** One entry per CoffeeDB coffee (named by a hash of the coffee id, with the picture id inside), in `Caches/CatalogueBagLooks`. Used for at most 24 hours from when it was made (the same limit as the server's copy and CoffeeDB's way-back reference); an older entry is deleted on the next read. The folder keeps to 30 MB, oldest first. Excluded from backup (folder and files), complete file protection. The system may purge the folder at any time; a miss makes the look again.
- **Never in** the store, the outbox, a sync, an export, a log line or an API call. Deleted on sign-out, on account deletion (the account's caches) and by a fresh install.
- **Switch.** `CatalogueBagLookCache.keepsLooksInTheApp` is off in every build of the app (since 2026-12-25; before, `live` was on for Debug and TestFlight builds through the Test data gate, ADR 0091, which is removed). While it is off the app also deletes a folder an earlier test build filled. It stays off until the lawyer answers the question in `docs/design/privacy-lawyer-checklist.md` (section "Kept bag looks on the phone"); switching it on is a decision of its own.
- **Read order.** A bag of a CoffeeDB coffee reads the kept entry before any network read: a valid entry is shown at once, with no picture request and no look work.
- **Not changed.** Open Food Facts bags and own photos keep their paths (`BagLookStore`, in Application Support); no picture of CoffeeDB is copied to the server or to our bucket; ADR 0067 and 0093 apply as before.
- **Key deviation, recorded.** The kept entry is named by the coffee id and holds the picture id it was made from. A shelf bag cannot know its picture id without a read, so the cache is read by coffee. A coffee whose picture changed within 24 hours keeps the old look until the entry expires (the server's own copy of the old picture id expires on the same clock).
