# 0053 CoffeeDB as a second catalogue source: a scheduled import, roasters on beans, a pick flow without a barcode, roasters and their offers highlighted, and roasters near the user by city

- Status: accepted (owner, 2026-12-01: the lead's proposal, its order and its scope). Open items at the end: the written CoffeeDB answer on issue #242 and the owner's acceptance of the credits. The tasks that depend on them stay `blocked` (backlog M7); superseded in part by ADR 0067 (the import, refresh, purge and stored copy), ADR 0079 (3 distinct raters, not 5) and ADR 0093 (the pick flow and the offers become paid) (see the dated lines below)
- Date: 2026-12-01
- 2026-12-05: [ADR 0067](0067-coffeedb-direct-lookup-behind-a-switch.md) replaces the stored-copy parts (import, refresh, purge and anything that needs the whole catalogue) with direct lookup behind a switch.
- Decided by: owner (to integrate CoffeeDB, the order of the three parts, the free-tier extras, idea D only as an experiment, the "on sale" list only later). Agent (lead, ADR 0014) for the design below and the location recommendation. Both add no fixed monthly fee. The owner also decided (2026-12-01, #242) that the static reference descriptions are translated into German once by the lead's agents at development time (point 9). At about 18:40 the owner decided (superseding a split of about 18:30) that roaster descriptions, which are stable, are translated by Claude into reviewed data files, and that coffee (lot) descriptions are translated with Amazon Translate at import time, **with the cost approved** (point 9a). The one item that could still add cloud cost is left to the owner: a paid geocoder (Amazon Location) as the last fallback.
- 2026-12-07: superseded in part by [ADR 0079](0079-minimum-of-3-distinct-raters.md): the minimum number of distinct raters is 3, not 5. The text below is unchanged.
- 2026-12-10: [ADR 0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md) makes the pick flow (point 7) and the offers (point 11) paid: every CoffeeDB route needs a subscription; affiliate links only on operator-curated deals, never on `product_url`.

## Context

Cupmark's catalogue knows a bean by its barcode and Open Food Facts (ADR 0005, 0011). Specialty bags often have no barcode, or one that is shared across lots (docs/03, Risks). A user then describes the bean with pick lists, and the bean has no roaster until the operator curates one (ADR 0006).

CoffeeDB (coffeedb.pro) is a read-only JSON API over an index of specialty roasters and their coffees. A probe with the project's key on 2026-12-01 returned 753 roasters, 26,326 coffee lots (10,590 available), 87 countries, 152 varieties, 43 processing methods and 51 certifications (`/v1/stats`). The assessment of that probe is `docs/design/coffeedb-api-assessment-2026-12-01.md`; the raw responses were kept outside the repository. Facts that matter here, from the assessment, the API page and the responses (the API page is the terms as published on 2026-12-01; the owner's written agreement, below, takes precedence where it differs):

- **Roasters** have an id, a slug, a name, a city, a country code, a website, a description, a logo, a `coffeedb_url` and lot counts. They have **no street address and no coordinates**. `/v1/cafes` exists but is empty. "Roasters in Lisbon" is possible, a café map is not.
- **Coffee lots** have an id (UUID, stable for life), the roaster, a name, a country code, a region, a variety id, a process id, a roast level (`light` to `dark`, `omni`), tasting notes (free words), sometimes a flavour category, a price in the shop's currency, `available` and `archived`, `image_url` (CoffeeDB's mirror, sometimes PNG) and `product_url` (the roaster's shop). About 56% have no origin country. `enriched=true` (about 10,500) means complete enough to list. CoffeeDB holds **no barcodes**.
- **Reference lists** (varieties, processing methods, countries) carry CoffeeDB's own short English descriptions.
- **Keys** are `cdb_live_` plus 64 hex characters. The page says a key inside a shipped app is a public key, and the data should be fetched from a backend. Quotas are per key and hour: free 1,000, standard 10,000, partner 50,000. The project's key is on the free plan.
- **Terms:**
  - Credit "Data by coffeeDB" next to each record, linked to its `coffeedb_url`, and "Powered by coffeeDB" once in Settings or About. Words are allowed where an image does not fit.
  - A local copy is encouraged. Refresh it at least every 30 days and drop records that no longer exist. When access ends, stop refreshing and remove the stored copy within 30 days.
  - Show prices only with a date, or link `product_url` instead.
  - Images and descriptions belong to the roasters. Show an image only alongside the coffee or roaster it shows, with the roaster named. It may be cached for your own app but not re-hosted publicly. Take it down if a roaster asks.
  - Never swap `product_url` for affiliate or reseller links.
  - Do not republish or give away the dataset or build a competing index.
  - Send coffee and roaster names, never personal data about users.
  - Free only for non-commercial use. Paid apps and subscriptions need an agreement.

The owner has cleared the use of CoffeeDB data in the monetised app with CoffeeDB.

**Owner-reported on #242 (2026-12-01, about 18:16; CoffeeDB's own reply text is still to be attached so it can be quoted):**
- **The owner's request to CoffeeDB.** It was pasted on #242; it is the owner's request, not CoffeeDB's reply. He asked for approval to (a) present users offers from local coffee roasters, and (b) show more information about bean and roasting characteristics to inspire learning. He said he hopes to monetise at some point and that for now it is a pilot with no community. He offered that a user within 100 km of a roaster will be notified (he is based in Munich; the owner clarified at about 18:50 that this means *presented in the app*, not a push or local notification, point 10). He also said that if presenting offers leads to a steady stream of sales, he would earn an affiliate commission "to be negotiated".
- **What the owner reports CoffeeDB confirmed:**
  - use in a subscription (monetised) app;
  - the offers and the reference information of (a) and (b);
  - an affiliate system, granted in principle, with the commission and the terms **to be negotiated**.
- **What stays open until CoffeeDB's reply is attached:** the exact plan and quota (the key still says `free`), the offline index on devices (question 4), and whether serving the imported catalogue to every signed-in user is acceptable under the no-republishing clause (Open items).

The owner also asked whether roaster locations can be matched to the user's location. Three things constrain the answer. ADR 0045: nearby places use MapKit on the device, and the user's position never reaches our API. Invariant 6: no data leaves the EU. Invariant 5: no fixed monthly fee.

## Decision

### 1. A scheduled import into our own table; the app never calls CoffeeDB

- **The function and its schedule.** One Lambda, `cupmark-<stage>-coffeedb-import`, is started by an EventBridge Scheduler schedule in the stage's existing jobs group. It follows the pattern of the nightly aggregates job (`infra/src/nightly.ts`): its own role, no reserved or provisioned concurrency, and Lambda retries off. The schedule is `DISABLED` in both stages until the owner turns it on, through a stage flag.
- **What it calls.** Only `https://www.coffeedb.pro/api/v1/...`, using Node's built-in `fetch` with no dependency. The origin is fixed, redirects are not followed, every request has a deadline and a body limit, and every response is validated with zod. The run honours `X-RateLimit-Remaining` and `Retry-After`. It stops cleanly before the hourly quota is used up and carries on at the next run. It never sleeps through an hour.
- **When it runs:**
  - Daily: a changes walk with `updated_since`.
  - Weekly: a reconcile with `/v1/coffee-lots/by-ids` that drops records CoffeeDB no longer returns.
  - At least every 25 days: a full walk, so no stored record is older than the 30 days the terms allow.
  - Roasters are paged with `limit`/`offset`, coffee lots with the cursor.
  - Only enriched lots are imported. An archived lot is kept while a bean refers to it, so a coffee logged last year still resolves. It is hidden from the pick lists.
- **Never live.** No user request causes a call to CoffeeDB. The app talks only to our API, and our API answers from our table. CoffeeDB therefore sees only the import's calls: no user, no IP address of a user, no search a user typed (there is no typed search; invariant 1).
- **The run log.** One structured line per run with fixed keys and counts only: roasters and lots seen, written and dropped, unmapped ids per kind, calls used and quota left, and duration. No name and no text. The run fails closed: a page error, a quota stop before the walk completes, or a body that does not decode writes nothing of that page. The next run repeats it.

### 2. Source tagging and the 30-day purge

- **Where it lives.** Everything taken from CoffeeDB lives under partition keys that start with `CDB#`, carries `source: coffeedb` and the fetch time, and is written only by the import Lambda. Its IAM condition limits writes to the `CDB#*` partitions. Image copies live under their own prefix, `catalogue-coffeedb/<imageId>.jpg`, in the photo bucket. A structural test fails if any key builder for CoffeeDB data does not use the prefix.
- **What a bean holds.** A bean never copies CoffeeDB text. It holds only our own reference: a `roaster_link` with our roaster id and its source (`operator` or `catalogue`) and, for a bean created from a picked coffee, our catalogue coffee id. The text is joined at read time from the `CDB#` items. Purging those items therefore removes it everywhere at once, and the bean then reads as a bean without a roaster.
- **Our own ids.** CoffeeDB's ids (UUIDs, slugs) never appear in our API. The import gives each roaster and coffee a server-generated ULID and keeps an internal mapping item (also under `CDB#`). Invariant 1 then holds literally: every string a client sends is a vocabulary id, a server-generated id, a barcode or a date. That includes filters. A roaster country in a request is a server-generated country id (point 3), never an ISO code.
- **The purge.** A purge mode of the import function (`{ "purge": true }`, dry run first, which reports counts) deletes every `CDB#` item and every object under `catalogue-coffeedb/`. Deleting data is the owner's action (CLAUDE.md, "Stop and ask"), so the real run is a human step, and its runbook is part of the purge task.

### 3. Response-only text, as ADR 0005

- **What the API may return.** Roaster name, city and website, and coffee name, are response-only text marked `x-free-text-from: coffeedb`. `coffeedb` is the second source in the lint's `FREE_TEXT_SOURCES`, beside `open_food_facts`. They follow the same rules: `readOnly`, a `maxLength`, no request may reach them, and they are cleaned like the Open Food Facts text (`backend/src/openfoodfacts/text.ts`). They are never interpreted as markup and never logged. The app shows them with `Text(verbatim:)`.
- **Links.** `coffeedb_url` is a pattern-bounded string, `^https://coffeedb\.pro/(roasters/[a-z0-9-]{1,120}|coffees/[0-9a-f-]{36})$`.
- **Roaster country.** The import gives each roaster country its own server-generated id (a ULID, kept for life, like a roaster's).
  - `GET /roaster_countries` returns, per country, `country_id`, a response-only `label` (CoffeeDB's English country name, `coffeedb` text) and a read-only `country_code` (`^[a-z]{2}$`) that the app uses only to show the system's localised region name.
  - **Requests carry only the `country_id`**, never a code (filters of the pick flow, the rankings, the admin page). Responses that name a roaster's country carry both.
  - It is not a vocabulary list. The set of roaster countries is data that changes with the import, which is the reasoning of ADR 0006 for roasters, and the vocabulary's `origins` are producing countries, not roaster countries.
- **Descriptions.** Roaster and coffee (lot) descriptions are imported as the roasters wrote them, with a German translation beside them: reviewed by Claude for roasters, by Amazon Translate for lots (point 9a). Both are response-only `coffeedb` text with a `maxLength` set by contract-keeper. They belong to the roasters: they are shown only with the roaster named and the credit. Tasting notes are imported only as mapped flavour category ids (point 5) and are never shown as words.
- **What we never store.** Logos, sizes, and farm and producer records.
- **Offers only (point 11).** A lot's price, currency and `product_url` are stored only for available, not archived lots, with our fetch date. The price is a bounded decimal, the currency is `^[A-Z]{3}$`, and `product_url` is response-only text from `coffeedb`, returned unchanged so it points at the roaster.

### 4. The key in Parameter Store, as ADR 0013

- **The parameter.** The import Lambda gets the environment variable `COFFEEDB_KEY_PARAMETER`, the name of a SecureString `/cupmark/<stage>/coffeedb-api-key` in eu-central-1. It is standard tier and encrypted with the AWS-managed key `alias/aws/ssm`: no fixed fee (invariant 5), and no Secrets Manager or customer-managed key.
- **The owner creates the value by hand** (invariant 8). It never passes through the repository or CI logs. There is one key per stage, each created on the CoffeeDB account page for the project's domain.
- **How the Lambda reads it.** At cold start the Lambda calls `ssm:GetParameter` with decryption, on exactly that parameter's ARN. It checks that the value is a SecureString matching `^cdb_live_[0-9a-f]{64}$` and keeps it in memory. It never logs it and sends it only in the `X-API-Key` header to the fixed origin. Without a usable key the run writes nothing and logs one fixed error class (fail closed).
- **Other functions.** The API Lambda does not get the key.

### 5. Mapping tables in `contracts/`

- **Location and content.** `contracts/mappings/coffeedb/v1/` holds the maps from CoffeeDB ids to our vocabulary ids: processes, varieties, origin countries (ISO code to `origins` id), roast levels (`omni` maps to nothing), and tasting-note words to the 13 flavour categories of `flavour_notes.json`. It also holds a snapshot of the CoffeeDB reference ids, ids only.
- **The rule for every source id.** Each one is mapped or explicitly `unmapped`. A test fails on a target id that the vocabulary version named in the file does not define, and on a source id in the snapshot that is neither mapped nor `unmapped`. An unmapped value is dropped, never guessed (the rule of ADR 0034 and 0050).
- **Not vocabulary.** The maps define no list (invariant 2). They follow the precedent of `aggregation/` and `audit/`. A changed map is a new `v<N>/` directory, never an edit after a backend has used it.

### 6. Part 1: the roaster on a bean (free)

- **Roasters only at first.** The import's first part brings in roasters only.
- **Brands are linked by the operator.** On the admin page (ADR 0048), the operator links an Open Food Facts brand to a roaster. The backend keeps a register of the distinct normalised brands found on beans, each with a server id, because an admin request may carry only ids (ADR 0048 point 6, ADR 0051).
- **Automation only proposes.** A name match between brand and roaster is written as a proposal (`mode = proposed`, ADR 0048 point 3). Only the operator's confirmed write (dry run, confirmation, audit record) sets the link.
- **How the link reaches beans.** A confirmed brand link sets `roaster_link` on every bean of that brand, and on each new bean with that brand at creation.
- **What every user sees on a bean with a roaster:** the roaster's name, city, country and website link, and the per-record credit "Data by coffeeDB" linked to the roaster's `coffeedb_url`. Settings carries "Powered by coffeeDB" once.
- **The credits are words, not CoffeeDB's badge image.** The app never loads anything from coffeedb.pro by itself. A link opens in Safari only when the user taps it.

### 7. Part 2: a bag without a barcode, picked as roaster then coffee (free)

- **The flow.** In the add flow (M2-T101), the user picks a country, then a roaster from an A-to-Z list, then a coffee from that roaster's list. The existing confirm screen then opens with origin, variety, process and roast level prefilled through the mapping tables. Every field stays editable, and nothing is typed.
- **The roaster list.** This amends ADR 0006's "Roaster is not a pick list": the roaster still is not a vocabulary list, but it is a server-supplied list from the import that the user picks from.
- **Creating the bean.** `POST /beans` gains an optional catalogue coffee id. The server creates an unverified bean, a pointer from the coffee to the bean (one bean per catalogue coffee, in one transaction, like the barcode pointer), and `roaster_link` with source `catalogue`. A second user who picks the same coffee gets 409 and uses the existing bean, as for a barcode.
- **What is stored as the user's picks.** The attribute values the user confirms are stored as the bean's `picked_attributes` (source: a user). They are the user's statement, and they stay if CoffeeDB data is purged.
- **Images.** An image is copied lazily, the first time a user picks the coffee, through the ADR 0011 pipeline: fixed host (CoffeeDB's image mirror only, never a roaster's host), no redirects, metadata stripped, JPEG only, the size limit, and our own `image_id`. A PNG or other format is shown without an image. A PNG rewriter is a proposed addition.
- **Showing the image.** It is shown only beside the coffee with the roaster named (the terms). It is served only behind the token, with `Cache-Control: private`, so it is cached for our own app and not re-hosted publicly.

### 8. Part 3: the paid tier (ADR 0046 matrix)

- **"Roaster says", shown beside the community numbers.** For a bean from a catalogue coffee, a paid route returns the roaster's declared flavour categories (tasting notes mapped to the 13 categories), roast level and process, with the credit. Two rules apply:
  - It is never inside an aggregate, never counted as a rater, never mixed with community numbers, and is labelled "Roaster says" (the rule of ADR 0034 point 2 and ADR 0050 point 1).
  - **What the paywall really holds back.** A free user already sees a catalogue coffee's roast level and process (mapped ids), in the prefill of part 2 and in the free offers (point 11). The paid route adds the roaster's declared **flavour categories**, and the "roaster says" card placed **next to the community numbers** for comparison. Roast level and process are repeated there only to complete the card. The free tier never shows the flavour categories.
- **Roaster as a dimension of rankings and Explore.**
  - The nightly rebuild (ADR 0035) adds per-roaster aggregates (`ROASTER#<id>` / `AGG#ALL`, our own ratings grouped by roaster) and ranking facets: best-rated roasters, a roaster's beans, roasters by country.
  - A bean counts for a roaster only through a `roaster_link` set by the operator or taken from a catalogue coffee, never through a user's free choice. This is the rule of ADR 0035 point 14 for attributes.
  - Five distinct raters per item, per facet and per part (invariant 4). Reads go only through `readAggregate`.
  - The rebuild reads `roaster_link` on bean `META` items and never reads a `CDB#` item, so no CoffeeDB value enters a number. A structural test pins this.

### 9. Free extras

- **Reference card descriptions (owner's decision of 2026-12-01, #242): bundled reference data, translated once at development time.**
  - **What it covers.** CoffeeDB's static English descriptions of its varieties (152) and processing methods (43). They are fetched once by an operator script with the owner's key (the key never enters the repository), mapped to our variety and process ids through the mapping tables (point 5), and translated into German **once, at development time, by the lead's agents**.
  - **Review.** A second agent reviews the translation for German coffee terms and for consistency with our vocabulary labels in `contracts/i18n/de.json`.
  - **The file.** `contracts/reference/descriptions.v1.json`: reference data like `recipes.v1.json` and `taste.v1.json` (ADR 0034, 0050). Per id it holds the English source, the German text, the sha256 of the English source, the source id `coffeedb` and the credit "Data by coffeeDB".
  - **Superseded by point 9b (owner, 2026-12-01, about 19:00):** the file is committed only encrypted (`descriptions.v1.json.age`). The options below are kept for the record.
  - **The repository is public** (checked 2026-12-01, `private=false`). Committing 195 CoffeeDB descriptions and their translations there is the republishing and re-hosting risk of CoffeeDB's terms. So the file is not committed until one of these holds:
    - **(preferred)** CoffeeDB confirms in writing that the reference descriptions and their German translations may sit in our public repository and ship in the app bundle (question 11 on #242);
    - **else the fallback:** commit only the German text plus the sha256 of the English source. German users get the German description; English users get no CoffeeDB description, and the card shows our own vocabulary label only.
    - Making the repository private is not an option the lead proposes: macOS CI minutes on a private repository cost money.
    - The app works without the file: the card then simply has no descriptions. T37's `--check` works from hashes, so it is unaffected.
  - **No route and no runtime work.** The app bundles the file like the other reference files. No Amazon Translate, no new route and no translation at runtime, so no cloud cost.
  - **Refresh.** These texts "change almost never". The operator script has a `--check` mode, run monthly by the lead, that compares the current English texts with the stored hashes. A change makes a new file version (`descriptions.v2.json`). An id CoffeeDB removed is dropped in that version.
  - **Licence.** CoffeeDB's terms do not mention translations. The owner's reported approval covers "more information about bean and roasting characteristics", and the credit stays on every description. CoffeeDB's reply on #242 is quoted here when attached.
  - **If access ends,** the file is removed from `contracts/` and from the next app build within 30 days (point 12).
  - Roaster and lot descriptions are a different case (point 9a).
  - Typed translations through the admin page would have been impossible anyway (invariant 1).

- **Vocabulary v6 proposal.** A draft from the import's unmapped counts: a decaf attribute, and the process and variety ids that matter by frequency (CoffeeDB lists, for example, `anaerobic-natural`, `anaerobic-washed`, `yeast-inoculated-*`, `co-fermentation`, `semi-washed`, `monsooned` and several decaf processes that v5 cannot express).
  - It is a new version. v5 is never edited.
  - contract-keeper writes the draft, the owner approves it, then it is published, and the mapping becomes `v2`.

### 9a. Translating roaster and lot descriptions (owner's decision of 2026-12-01, about 18:40; it supersedes the split of about 18:30)

**The rule:** stable texts are translated by Claude, as reviewed data files. Texts that change weekly are translated by Amazon Translate at import time.

**Why the split.** The backend cannot call Claude, and the API must not accept arbitrary strings (invariant 1). Claude's translations can therefore reach the system only as reviewed, versioned data files committed to the repository: free, and no runtime service. That suits texts that rarely change. Coffee (lot) descriptions change weekly, so they need an automatic, pay-per-use step.

#### Roaster descriptions: translated by Claude, in a data file

- **Scope.** About 750 roasters, about 240,000 characters. They rarely change.
- **Who and how.**
  - A general agent translates them in a batch.
  - A second agent reviews: German coffee terms, consistency with `contracts/i18n/de.json`, no added or dropped claims.
  - The batch lands as a pull request.
- **Where the file lives: `backend/data/roaster-descriptions.de.v<N>.json`.** It is bundled into the import Lambda only, not under `contracts/`. Why:
  - It is not shared by the app and the backend: the app gets the text through the API.
  - It is not vocabulary or reference data for the app.
  - The import is its only reader.
- **The key.**
  - Each entry is keyed by CoffeeDB's roaster id plus the sha256 of the English source text. Our roaster ULIDs are assigned per stage by the import, so they cannot key a committed file.
  - The CoffeeDB id appears only in this backend file and in the mapping snapshot, never in the API (point 2).
  - The file holds the German text and the source hash, not the English source (the import has it), so the repository holds as little of the roasters' text as possible.
- **Stale rule.** On each import the roaster's current source hash is compared with the file:
  - equal: the German text is served (`translation: reviewed`);
  - different (the roaster changed its text): the German text is marked stale and **not shown**, and the app shows the roaster's own text until a new batch refreshes it.
  - The run log counts stale and missing roaster translations.
  - A periodic translation PR (monthly, or when the count passes 25) produces the next file version.
- **Superseded by point 9b:** the roaster file is committed only encrypted (`roaster-descriptions.de.v<N>.json.age`). The options below are kept for the record.
- **Repository caveat: the repository is public** (checked 2026-12-01, `private=false`). The German texts are derived from the roasters' descriptions, and committing them there may count as re-hosting the roasters' text publicly, which CoffeeDB's terms on descriptions warn about. So the file is **not committed** until the owner decides:
  - **(a)** keep it out of git and inject it at deploy time from a private location (for example a private, `cupmark-` prefixed S3 object or a CI secret file, read by the deploy step and bundled into the import Lambda; no file in git); or
  - **(b)** merge it with CoffeeDB's written OK.
  - Until then the import has no roaster file, which is a normal state: roasters show their own text.
- **The mapping tables were considered and are low risk.** T19's mapping tables hold CoffeeDB ids and keyword mappings only, no CoffeeDB records or roaster text.

#### Coffee (lot) descriptions: Amazon Translate at import time (cost approved by the owner)

- **What and when.** The import stores each enriched lot's description in its source language. For a German translation it calls Amazon Translate (`TranslateText`, eu-central-1, pay per character, no fixed fee) through the AWS SDK. No third-party SDK (invariant 7), and only coffee text is sent, never user data.
- **Content use by AWS.** Lot text is not personal data. AWS AI services such as Translate may use content to improve the service unless an AWS Organizations opt-out policy is set. That policy is the owner's account-level setting in the shared account, not something this repository creates (invariant 9).
- **Translate only what is new or changed.** Beside the source the import stores the sha256 of the source text and the German text. It skips:
  - a text whose hash is unchanged (never re-translates unchanged text);
  - a text that is already German (the roaster's country is DE, AT or CH, or a simple language check says German);
  - an empty text.
  - The step is idempotent: a second run on the same data translates nothing.
- **Caps.** A per-run character cap and a monthly character cap (stage configuration). The monthly cap is kept in a `CDB#STATE` counter; when it is reached, the run stops translating and logs a fixed status. A missing translation is shown in the source language, never as an error.
- **Tasting notes** are not translated by Amazon: they are mapped to our categories.

#### Both kinds

- **What the app shows** (roaster view and offers, point 11): the German text first for a German device locale, when one is served; otherwise the roaster's own text. The source-language text is always kept, and every description carries "Data by coffeeDB". The response says which kind of translation it is (`translation`: `reviewed` or `machine`), and the app labels a machine translation as such.
- **Licence.** A translation is a derived work of the roaster's text. The source text and the credit are kept beside it. The owner reports CoffeeDB's approval for "presenting information". Whether that covers translations is question 6 on #242: covered by that approval, to be confirmed in CoffeeDB's reply. If a roaster asks for a takedown, both texts go (point 12 and the proposed "hide roaster" write).
- **IAM.** `translate:TranslateText` has no resource-level permission (the action takes no resource ARN), so the statement's resource is `*`. It is granted to the import Lambda's role only, never to the API or other functions, and a template test pins that. The region condition `aws:RequestedRegion: eu-central-1` keeps it in the EU (invariant 6).
- **Cost** (owner-approved; estimates):
  - The price used is about USD 15 per million characters. It is from memory and **UNVERIFIED**.
  - A 12-month free allowance of 2 million characters a month may or may not be left on the shared account.
  - The volumes were measured on the research data (`docs/design/coffeedb-api-assessment-2026-12-01.md`); the figures are in the cost table.
  - **This is the only AWS cost line of M7 that is not "cents".**
- **Budget.** No AWS Budgets resource exists in `infra/` yet. There is only a naming guard in `infra/src/guards.ts` for `cupmark-<stage>-` budgets, and docs/06 plans alerts at 10, 25 and 50 USD as M5 scope. The caps above are the code-side guard. When M5 adds the budgets, the translation line is part of them. No fixed-fee resource is added here.

### 9b. CoffeeDB-derived text files are committed encrypted (owner, 2026-12-01, about 19:00)

The repository is public. The reference descriptions (English source and German, point 9) and the German roaster descriptions (point 9a) are committed **only encrypted**. They are decrypted only during the deploy and the app build.

- **Tool and keys.**
  - `age` (BSD-3-Clause, no cost), X25519 recipients, a modern cipher; nothing hand-rolled.
  - The repository holds only the **public** recipient key (`scripts/encrypted-data/recipient.txt`) and the encrypted files (`*.age`). Agents and sessions that translate need only the public key.
  - The **private** key exists only in secret stores, and no Secrets Manager or KMS is used (invariant 5):
    - a GitHub Actions environment secret `CUPMARK_DATA_AGE_KEY` in `dev` and in `prod`, for the deploy;
    - an Xcode Cloud workflow environment variable marked secret, for the app build (Xcode Cloud is the TestFlight route, ADR 0036; GitHub Actions only tests).
    - The owner creates the key pair once, gives only the public key, and keeps a backup in a password manager.
    - Losing the private key is cheap: the translations can be redone.
  - The encrypted files are not secrets, and the key is not in the repository (invariant 8).
- **The files.**
  - `contracts/reference/descriptions.v1.json.age`, beside a plaintext list of ids and English-source sha256s, `descriptions.v1.sha256.json`, used by T37's `--check`.
  - `backend/data/roaster-descriptions.de.v<N>.json.age`.
  - **No English source text of the 195 reference descriptions and no roaster text is ever committed in plaintext.** It lives only inside the encrypted files; only its hashes are plain.
  - The plaintext paths are in `.gitignore`. A guard script with a test fails CI if a plaintext file of those names, or any `*.age` file without a valid age header, is committed.
- **Review before encryption.** An encrypted file cannot be reviewed in a pull request. So:
  - the second agent reviews the plaintext before it is encrypted;
  - the PR body records the plaintext's sha256, the reviewer and the result, and the schema test's result on the plaintext;
  - after decryption, the deploy and the app build check the plaintext's sha256 against a committed `<file>.sha256` and fail on a mismatch.
- **Where decryption happens.**
  - **The deploy.** In `.github/workflows/deploy.yml`, in the dev and prod jobs, before "Build backend bundles". A script decrypts `backend/data/*.age` (and the descriptions, if the backend needs them), and `backend/scripts/build.ts` copies the plaintext into the `coffeedb-import` bundle only.
  - **The app build.** In `ios/ci_scripts/ci_post_clone.sh` (Xcode Cloud runs `ci_scripts` next to `ios/Cupmark.xcodeproj`). It decrypts `contracts/reference/descriptions.v1.json.age`.
    - The app target copies the plaintext with a script build phase **only if it exists**. An Xcode file reference to a missing file would fail every build without the key: GitHub CI, forks, Dependabot.
    - `age` is installed in that script, from a pinned release checked against its sha256. Homebrew on Xcode Cloud is the alternative, not verified here.
- **Failure rules.**
  - No `.age` file in the tree: nothing to do.
  - `.age` files present but no secret: the step skips with a notice. This is GitHub CI on pull requests, forks and Dependabot; those runs never ship anything.
  - In the deploy and Xcode Cloud jobs, a present `.age` file with a missing secret, a failed decryption or a hash mismatch **fails the step loudly**, so no half state is shipped.
  - The app and the import work without the decrypted files: the card without descriptions (T39), and roasters with their own text (T61). The existing tests stay.
- **Rotation.** A new key pair means re-encrypting to the new recipient. **Git history is permanent:** old versions of the files stay readable with the old private key, so the old key stays secret or is destroyed knowingly.
- **Effect on question 11 (#242).** It is no longer blocking. It stays as a courtesy confirmation that shipping these texts inside the app bundle is fine.

### 10. What is not built, or only later

- **Idea D (prefill after a barcode scan)** is a measured experiment only. A dry-run report matches the Open Food Facts names of existing catalogue beans whose brand is linked against that roaster's imported coffees, and reports the match rates. Nothing changes in the app until the owner decides on the numbers.
- **A cross-roaster "coffees on sale from German roasters" list in Explore** is a later paid-tier item. Prices only with their date, or a link to `product_url` only. It is planned when its turn comes. Offers per roaster are built now (point 11).
- **No affiliate link or tracking parameter on a CoffeeDB coffee link until written terms exist.** The owner reports that CoffeeDB granted an affiliate system in principle, with the commission and the terms to be negotiated. Until that agreement is in writing on #242, CoffeeDB's standing terms apply ("don't swap in affiliate or reseller links"), and `product_url` is shown unchanged. docs/03 lists "a shop or affiliate links" as out of scope for version 1, so building it also needs a docs change by the owner. The affiliate task (backlog M7) stays blocked on the written terms.
- **Roasters within 100 km are presented, a commitment to CoffeeDB (owner, 2026-12-01; clarified at about 18:50).** "Notified" means presented in the app. There is **no push notification and no local notification** of any kind.
  - Roasters known to CoffeeDB within 100 km of the user are shown first and highlighted, with their offers and the credit, in the nearby section and the roaster list.
  - The city-level distance is computed **on the device** from the downloaded roaster index and the device's location, only while the app is open.
  - It uses the existing "when in use" permission of the nearby feature (ADR 0045): no background location, no region monitoring, no new permission level, and no App Privacy answer beyond what ADR 0045 already says. The position never reaches our API.
  - 100 km is a constant in the app (`ios/Cupmark/Nearby/NearbyRules.swift`). A unit test pins it to the meters of the 100 km entry of vocabulary v4's `roaster_radii`, so it is not a second definition (invariant 2).
  - Like the location list, it waits only for question 4 on #242 (the offline index).
- **No live search, typeahead or `/coffee-lots/match` call** from a user request.

### 11. Roasters known to CoffeeDB are highlighted, with their current offers (owner, 2026-12-01, later the same day)

- **Highlight (free).**
  - A roaster known to CoffeeDB is shown highlighted, with "Data by coffeeDB", in two places: the roaster view (a new screen opened from a bean's roaster and from the roaster index) and the nearby roasters section of ADR 0045.
  - Every imported roaster is known to CoffeeDB. The server adds one computed flag, `has_offers` (at least one available, not archived lot), so the app can mark roasters with something on sale.
  - In the nearby section, the phone matches MapKit's results against the downloaded roaster index (point "location", option (d)): normalised name plus the placemark's locality and country. The match happens on the device. Nothing about the MapKit result or the position is sent anywhere.
  - A matched tile gets the highlight and opens the roaster view. An unmatched tile stays as it is.
  - This needs the offline index on the device, so it waits for question 4 on #242, like the location list.
- **Offers (free).**
  - The roaster view lists that roaster's current offers: the imported lots that are `available` and not `archived`. For each: the coffee name, the mapped attribute ids, and either the price with its currency and the date we fetched it ("18.60 EUR, as of 30 Nov 2026") or, when the price is missing, zero or implausible, only the roaster's own `product_url` link.
  - Prices are never converted between currencies.
  - The link is CoffeeDB's `product_url`, unchanged. Never an affiliate or reseller link (their terms; docs/03).
  - An offer is shown only beside its roaster, named, with the per-record credit linked to the lot's `coffeedb_url`.
  - The route takes only our server ids.
- **Offers with the community score (paid).**
  - For `trial` and `subscribed` users, a separate paid route returns, for the same offers, the community overall and the number of raters of the bean created from that coffee, if one exists ("rated 8.1 by 14 drinkers").
  - It reads only through `readAggregate`, at least 5 distinct raters (invariant 4). Below that: "not enough ratings yet", never a number.
  - The score sits beside the offer, never merged with the roaster's data.
  - Free and `expired` users get `403 entitlement_required` from that route, so the free/paid split is one route each (ADR 0046 point 6). The give-to-get overall stays on the bean page only.
- **Freshness.** Prices change in days. The daily changes walk refreshes them. An offer whose price was fetched more than 7 days ago shows only the link, not the price.

### 12. If access ends

The owner (or CoffeeDB's `403 access_withdrawn` in the run log) turns the schedule off through the stage flag. The owner then runs the purge (point 2) within 30 days and confirms the counts.

Afterwards:
- Beans keep their own picked attributes, ratings and barcode data. They lose the roaster name, city, link and image, and show "roaster unknown".
- The operator's brand links stay as ids that resolve to nothing.
- Roaster aggregates and roaster rankings are not served while their roaster item is gone. The nightly rebuild deletes them, because a roaster without an item is skipped.
- The pick flow, the "roaster says" route, the offers routes and the roaster index answer "not available". The app hides those entry points and the highlight.
- The bundled descriptions file is removed from `contracts/` and from the next app build within 30 days.
- The owner adds a line to the privacy and companion texts if they mentioned CoffeeDB.
- No user data is lost.

## The location question: roasters near the user

Facts: CoffeeDB gives each roaster a city and a country code only, with no coordinates and no address (the API page says so, and `/v1/cafes` is empty). The user's position must stay on the phone (ADR 0045), data stays in the EU (invariant 6), and nothing may have a fixed monthly fee (invariant 5).

Options (the owner's follow-up of 2026-12-01 sets the order: (b) first, OpenStreetMap Nominatim as a fallback, (a) as the paid alternative):

- **(a) Geocode the city at import time with a pay-per-use service in eu-central-1** (Amazon Location Service places search, with the "storage" intended use, because a geocode we keep must be licensed for storage).
  - About 750 roasters and the new ones each month: a one-off well under 1 EUR at any plausible per-request price.
  - **Unverified:** the current price table, which data provider allows storage in eu-central-1, and whether storage-intended results are priced differently. These must be checked against AWS's pages before use.
  - It sends only roaster cities to AWS, never a user's data.
  - Precision: city level, like every option here.
  - It adds a (small) cloud cost and a new AWS service, so the owner decides.
- **(b) A public city-coordinate table at import time.** GeoNames' city dumps (`cities500` or `cities1000`; a name, ASCII name, alternate names, a country code, a latitude and a longitude). The smaller threshold catches small towns, where many roasters are.
  - Licence: Creative Commons Attribution 4.0 as published on geonames.org. **To verify before the table is committed, both the licence text and the exact file used.** It needs the GeoNames credit ("Contains data from GeoNames, CC BY 4.0", linked), which goes on the credits screen.
  - Matching is on city plus `country_code`. It works offline and has no rate limit.
  - A converter script turns the downloaded dump (kept outside the repository, like the CQI and recipe sources) into a compact table bundled with the import Lambda.
  - Cost 0. Deterministic and testable.
  - The weakness is matching CoffeeDB's city strings (local spelling, districts, "Nürnberg" or "Nuremberg"). The import counts the misses.
- **(b2) OpenStreetMap Nominatim, as a fallback only, for the few cities GeoNames does not match.** The import Lambda calls the public server for each unmatched city plus country, and never for anything else. The public server's usage policy applies:
  - at most 1 request a second;
  - a valid User-Agent that identifies the application (`Cupmark-import/<version>`, plus the operator contact from configuration as for Open Food Facts, never in the repository);
  - results cached, so each city is asked once and again only if CoffeeDB changes the city;
  - no bulk use (a few to a few dozen cities a month);
  - "© OpenStreetMap contributors" attribution on the credits screen.

  Licence: OSM data is ODbL. The lead believes that storing geocoding results (a coordinate for a city name) does not make our roaster table a derivative database that triggers share-alike, but this is **UNVERIFIED**. The OSMF "Geocoding Guideline" must be read and the result recorded before the fallback is switched on. Until then the fallback stays off, and unmatched cities have no coordinate (the roaster is not in "near you" but still in the A-to-Z lists).

  It sends only roaster cities, never user data. Cost 0. The fallback code is built behind a stage flag (default off). Self-hosting Nominatim or a geocoder is excluded: a running server is a fixed monthly cost (invariant 5).
- **(c) Ask CoffeeDB** whether they hold addresses or coordinates, or will expose them. Their FAQ says "tell us if you need it". This is added to the owner's questions on #242.
- **(d) Match on the device only.**
  - The phone downloads the roaster index (id, name, city, country, city-level coordinates rounded to 0.01 degrees, about 80 KB for 750 roasters). It is a free route with no parameters, so no position can be sent.
  - The phone sorts and filters it by distance from the position it already uses for the nearby search (ADR 0045), on the device.
  - A tap on a roaster runs the existing MapKit search for that roaster's name near its city, to find the real shop.
  - The position never leaves the phone for a Cupmark server.
  - It depends on CoffeeDB allowing an offline index on devices (question 4 on #242), because the terms forbid "giving away the dataset" and the phone holds a copy of a subset.

**Decision (owner's follow-up of 2026-12-01 and lead, ADR 0014; it adds no cloud cost):**
- Matching to the user happens only on the device (d).
- Coordinates come from a bundled GeoNames table (b) at import time.
- Nominatim (b2) is the fallback for the unmatched few, once the OSMF guideline check is recorded.
- CoffeeDB is asked (c) on #242 for street addresses or coordinates.
- Amazon Location (a) is the paid alternative, used only if (b) and (b2) together match fewer than 90% of the roasters of DE, AT and CH. Then it goes to the owner as a cost decision (cents, pay per request).

**Precision, honestly:** a city's coordinate is its centre (GeoNames' populated-place point). A roaster can be several kilometres from it, and in a large city such as Berlin 10 to 20 km. So the feature is "Roasters near you by city distance", never a pin on a map:
- The list says "Berlin, about 12 km".
- Distances are rounded to whole kilometres, and below 5 km they read "in or near <city>".
- The roaster radius setting of vocabulary v4 filters on the city distance, and the text says the distance is to the city.
- The real location comes only from the MapKit step the user starts by a tap.
- The 10 km radius can miss a roaster in the same city whose centre is further away. Roasters in the user's own city (same city name and country as the MapKit placemark's locality) are always listed.

This feature is built last and waits for question 4 on #242.

## Alternatives

- **The app calls CoffeeDB directly:** rejected. The key would be public (their page says so), every user's IP address and every search would go to a third party, the quota would be spent by clients, and it would break the pattern of ADR 0005 and 0011.
- **Live server-side lookups per user request** (search, match): rejected. The owner asked for no live calls, quota and latency would follow the users, and every request would depend on CoffeeDB being up.
- **A separate table or bucket for CoffeeDB data:** rejected. It is a new resource to guard and restore. The key prefix and the image prefix give the same purge with no new resource (the reasoning of ADR 0048 point 1).
- **CoffeeDB ids in the API:** rejected. They are external strings. Our ULIDs keep invariant 1 literal and survive a source change.
- **ISO country codes in requests** (a `^[a-z]{2}$` filter): rejected. Bounded, but neither a vocabulary id nor a server-generated id. Server country ids keep invariant 1 literal at no cost.
- **A roaster vocabulary list:** rejected again, for ADR 0006's reasons. Roasters change weekly.
- **Copying CoffeeDB text into the bean:** rejected. A purge could then not reach it, and two sources would disagree.
- **Showing tasting notes as words:** rejected. They are the roaster's text, the vocabulary has categories, and mapped ids are enough for "roaster says".
- **"Roaster says" as an input to the community numbers or a prior for them:** rejected. It would put a seller's claim inside numbers that promise real raters (invariant 4, ADR 0034 point 2).
- **Location:**
  - Sending the user's rounded position to our API to filter roasters: rejected (ADR 0045, the owner's decision that the position never leaves the phone).
  - A map pin at the city centre: rejected, because it claims a precision we do not have.
  - Geocoding with Apple on the device for every roaster: rejected. Hundreds of geocodes per user, Apple's throttling, and no storage allowed.
- **A self-hosted geocoder or Nominatim instance:** excluded (invariant 5, a running server has a fixed monthly cost).
- **Offers with converted prices or a cheapest-first sort across currencies:** rejected. CoffeeDB does not convert, and a converted price would be ours, not the roaster's.
- **The community score inside the free offers route:** rejected. The route would then be part free and part paid. Two routes keep ADR 0046 point 6 (one check per route).
- **Translations typed by the operator on the admin page:** rejected (invariant 1, ADR 0048 point 6).
- **Amazon Translate, or a route, for the static reference descriptions:** not taken (owner, 2026-12-01). They are static, a one-off reviewed translation is better German, and a bundled file needs no route and no cloud cost. Roaster descriptions follow the same route (Claude, a reviewed data file). Amazon Translate is used only for lot descriptions, which change weekly (point 9a).
- **Claude translating at runtime, or through an API field:** impossible. The backend cannot call Claude, and an API field may not carry arbitrary text (invariant 1). Claude's translations arrive only as reviewed data files.
- **Amazon Translate for roaster descriptions:** not taken (owner, 2026-12-01, about 18:40). They rarely change, so a reviewed translation is free and better German.
- **Translating tasting notes:** not done. They are mapped to our flavour categories, which already have German labels. Translating them (about 75,000 characters, about USD 1 once) stays optional.
- **Re-translating every changed lot every run:** rejected. The hash skip and the caps bound the cost.

## Consequences

- **New pieces.** One new Lambda and one new schedule (pay per use, no fixed fee), one new SecureString created by the owner, new item kinds under `CDB#`, a new image prefix, new routes on the existing API, and new admin routes in the existing admin API.
  - docs/05 is updated by the tasks that build them: the Components table (a fourth worker), the Data model, and Barcode lookup (outbound hosts).
  - docs/04 F1 gets the pick flow. Its one-line note is added with this ADR.
  - docs/06 gets the cost lines.
- **The nightly scan reads more items.** It does not use the `CDB#` items, but the table scan still reads them (point 8; the scale trigger of ADR 0035 point 9). The rebuild task measures it.
- **Privacy.** No user data goes to CoffeeDB, and the App Privacy answers do not change. The privacy policy and the companion page say that catalogue data comes from CoffeeDB and that a tapped link opens their page. Location: unchanged from ADR 0045 (used on the device, not collected).
- **CoffeeDB's own commitments,** owner actions: list the App Store listing on the CoffeeDB account page (they check credits), and stay within the plan and quota of the written answer.
- **Revisit:**
  - when CoffeeDB exposes coordinates or addresses (replaces (b));
  - when their quota or plan changes;
  - when a roaster asks for a takedown (an admin "hide roaster" write is a proposed addition);
  - when PNG images matter;
  - when the "on sale" item is planned.

## Cost estimate (ESTIMATE, not measured; prices not checked in this session)

| Item | Model | Estimate |
| --- | --- | --- |
| Import Lambda, 512 MB, about 1 to 3 minutes a day (bound by CoffeeDB's latency) | per GB-second | a few cents a month at list price; 0 inside the free allowance, which the shared account may already use |
| Scheduler | per invocation | 0 (one a day) |
| DynamoDB writes: first import of about 11,000 items (enriched lots and roasters), then a few hundred a day | on demand | a few cents one-off, under 0.05 EUR a month |
| DynamoDB storage, about 20 to 30 MB | per GB-month | under 0.01 EUR a month |
| Nightly scan reading the extra items | on demand reads | about 0.03 EUR a month |
| S3 image copies, lazily, under 1 MiB each | storage and requests | cents |
| SecureString, standard tier, `aws/ssm` | none | 0 |
| GeoNames table (recommended location source) | none | 0 |
| Nominatim fallback (public server, after the OSMF check) | none | 0 |
| Offers: price fields on available lots, refreshed by the daily walk | on demand writes | included in the daily writes above |
| Amazon Location, paid alternative only (owner decision) | per request | cents, well under 1 EUR one-off for about 800 cities (unverified price) |
| German reference descriptions (translated once at development time, bundled) | none | 0 |
| Roaster descriptions (about 743 x 325 = about 240,000 characters), translated by Claude into a reviewed data file | none | 0 |
| Amazon Translate, enriched lot descriptions priced in EUR (586,000 characters over 4,043 lots) | per character (about USD 15 per million, UNVERIFIED) | about USD 9 once |
| Amazon Translate, all enriched lots (about 1.8 million characters, a rough 3x scaling) | per character | about USD 27 once (instead of the EUR-only line) |
| Amazon Translate, tasting notes (about 75,000 characters) | per character | optional, not planned (they are mapped to categories) |
| Amazon Translate, ongoing (new or changed texts only, hash-skipped, capped) | per character | about USD 1 a month expected; worst case about USD 9 a week if every changed lot were re-translated |
| CoffeeDB plan | per the written answer on #242 | not an AWS resource. Whatever was agreed with CoffeeDB (unknown to this ADR) |

Total AWS without translation: under about 0.20 EUR a month, plus under 1 EUR one-off for the optional geocoder. Translation (owner-approved) is the only line that is not "cents": about USD 9 (the EUR enriched lots) to 27 (all enriched lots) once, then about USD 1 a month, capped by configuration. No fixed monthly fee (invariant 5). Compare with the first dev bill after the import runs.

## Open items

1. **CoffeeDB's written reply on #242.** Quote it here when attached. The owner reports subscription use, offers and reference information as confirmed, and the affiliate system as granted in principle (Context). Status of the questions:
   - plan and hourly quota: answered for subscription use per the owner, but the key still says `free`. The owner asks CoffeeDB to change the plan or to confirm the quota in writing;
   - paid use in a subscription app: confirmed (owner-reported);
   - the offline index on devices (question 4): **open**. It blocks the location list, the nearby highlight and the 100 km presentation;
   - lazy image copies served behind our token: to be confirmed by the reply;
   - translated reference descriptions: covered by the owner-reported approval of reference information. The terms are silent on translation, and the credit is kept;
   - question 6, translations of roaster descriptions (Claude, a reviewed data file) and lot descriptions (Amazon Translate), point 9a: covered by the approval for presenting information, to be confirmed in CoffeeDB's reply. The source text and the credit are kept beside each translation;
   - affiliate terms and commission: to be negotiated in writing. They block any affiliate link;
   - (new, option (c)) whether CoffeeDB holds or will expose roaster addresses or coordinates;
   - (new) the free pick-flow, offers and index routes serve the whole imported catalogue to every signed-in user (roasters, coffees, offers). Is that acceptable under the no-republishing clause? **Open** until the reply is attached. The repository is public (checked 2026-12-01), so the free routes that serve the whole catalogue (T22, T47, T52) and any CoffeeDB text in the app bundle depend on this answer;
   - question 11: may the reference descriptions and their German translations sit in our public repository and ship in the app bundle? And may the German roaster descriptions? (Points 9, 9a and 9b. Since the owner's decision of about 19:00 the files are committed only encrypted, so this is a courtesy confirmation and no longer blocks T38 or T65.)
2. **The credits.** The owner accepts the wording and placement: "Data by coffeeDB" as linked words next to each record, and "Powered by coffeeDB" once in Settings. The owner lists the App Store page on the CoffeeDB account page at launch.
3. **Keys.** The owner creates one key per stage on the CoffeeDB account page and stores each as `/cupmark/<stage>/coffeedb-api-key` (SecureString, standard tier, `aws/ssm`, eu-central-1).
4. **Owner cost decision, small:** Amazon Location, only if GeoNames and Nominatim together miss the threshold of the location decision.
5. **Licence checks (lead, before use):**
   - the GeoNames licence and attribution text on geonames.org, and the exact dump file (`cities500` or `cities1000`), before the city table is committed;
   - the OSMF Geocoding Guideline and the Nominatim usage policy, before the fallback flag is turned on (whether stored geocoding results trigger ODbL share-alike is UNVERIFIED).
6. **The offline index (question 4 on #242)** also blocks the highlight of matched roasters in the nearby section (point 11) and the 100 km presentation (point 10).
7. **Owner product decision:** the affiliate system, once its written terms exist (point 10; docs/03 out of scope).
8. **The age key pair (point 9b):** the owner creates it once, gives the public key, stores the private key as the GitHub environment secret `CUPMARK_DATA_AGE_KEY` (dev and prod) and as an Xcode Cloud secret environment variable, and keeps a backup in a password manager.

## Open item added 2026-12-04

CoffeeDB's API description, fetched on 2026-12-04, says lists stop at the first 1,000 results, that copying the catalogue is not allowed, and that cursor paging is by agreement only. This disagrees with the reading in point 1 that a local copy is encouraged. No import is built or run until CoffeeDB has agreed in writing (issue #242).

## Addendum, 2026-12-05: contract choices of the pick flow (M7-T20, contract-keeper)

- `GET /roaster_countries` carries `status` (`x-api-enum: pick_list_status`: `ok`, `not_available`), which is how point 12's "not available" reaches the pick flow. The other pick routes answer an empty page (an unknown `country_id`) or 404 (an unknown roaster or coffee).
- The country list is one answer without paging (at most 300 items).
- `GET /catalogue_coffees/{id}` also answers an archived coffee that is still stored, with `available: false`. `bean_id` is left out for a rejected bean.
- `POST /beans` answers 404 for an unknown `catalogue_coffee_id`.
- "Requests take ids only" allows the paging cursor beside `Id`, vocabulary ids, barcodes and dates.
- Nothing here builds on CoffeeDB data; the contract's examples and test fixtures are made up (ADR 0061).
