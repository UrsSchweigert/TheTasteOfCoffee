# 0091 Test data in test builds is local-only

- Status: accepted; the tool itself was removed on 2026-12-25 (addendum below), the local-only mark stays
- Date: 2026-12-10
- Decided by: lead (under ADR 0014; owner request of 2026-12-10; no cloud cost)
- Related: ADR 0025 (outbox), ADR 0044 and 0058 (device-only records), `docs/04-specification.md` (Settings)
- Task: M7-T144

## Context

The owner checks TestFlight builds on a phone with an empty shelf. To check Repeat, "Your usual notes", the statistics, "Your week" and "All bags" he needs bags with several rated brews, without typing anything and without these rows ever reaching the server or the community numbers.

## Decision

1. **A Settings row "Test data" exists only in a Debug, TestFlight or sandbox-receipt build** (`TestDataGate`: Debug, or the receipt file is named `sandboxReceipt`; an App Store build has `receipt`, so it is closed; no receipt or any other name is closed). It pushes one screen with "Add test bags and brews" and "Remove test data" (after a confirmation).
2. **The rows are local-only.** Store schema 12 adds the entity `LocalOnlyMark` (lightweight migration; it names its item by the item's `localID`, no relationship, no text). Every bean, shelf entry and brew the action makes carries a mark. The rows are inserted as `synced` with no server id, so no create is queued. `AccountStore` queues nothing for a marked item or for a brew of a marked bag: no update (an edit, a rating, finishing, a position change), no coffee change, no delete (a delete removes the row at once). A brew the person adds to a test bag is local-only too.
3. **What it makes** (`TestDataPlan`): three bags (two current, one finished), 13 rated brews, at least three per bag, some in the last week. Methods, criteria scores (on the scale's half steps, varied), flavour notes, origins, processes, roast levels, bag sizes and price bands come from the generated vocabulary types; there is no photo and no typed text. A coffee the account already has from the catalogue is used for a bag (and kept when the test data is removed); the other bags get a bean described by vocabulary picks. There is no bundled catalogue list in the app (the catalogue is read from the server), so no coffee id or name is invented.
4. **Adding twice adds nothing** (a marked bag is the memory; marks left over from rows the person deleted by hand, such as a test bean without bags, are cleared before an add, and Remove stays possible while any mark exists, so the screen cannot get stuck). **Removing** deletes exactly the marked rows and the brews on marked bags (with their notes and photos, as any removal), then the marks; the account's own rows stay.
5. Nothing is sent: no outbox operation, no pull change (a row without a server id is never removed by a pull), no consent or aggregate effect. The rows are never on the server, so they are not in the export either (the export is the server's `GET /export` CSV; the app has no on-device export), and they show no "changes waiting" (the sync issues and counts read the outbox, which is empty for them).

6. **What still goes to the server.** Local-only covers the marked rows and brews on a marked bag. Other actions of the person are not blocked: a recipe kept with a test brew queues a recipe create, and putting a test bag on a scanned or described bean queues that bean's look-up or create. Neither carries a rating or any test row.

## App Review risk

TestFlight and the review of the App Store build both carry a sandbox receipt, so a reviewer may see the "Test data" row (App Review guideline 2.2, no test features in a store build). `AppTransaction.environment` does not separate the two (both read `sandbox`), so the gate cannot hide the row for review. Decision: record the risk and remove the row (gate, screen, strings) before the public launch, as the offer preview is removed by M2-T176: backlog task M7-T145.

## Alternatives

- A list of ids kept outside the store (a file or defaults): not atomic with the rows, and lost when only one of them is removed.
- A `isTestData` column on three models: three copies of the models in a new schema version; a separate entity changes none of them.
- Queueing the rows and letting the server drop them: invariant 4 and the community numbers would see made-up raters.

## Consequences

A store change (schema 12); an older build opening a schema-12 store is not supported (the usual rule). The marks also give a place for future local-only items (`LocalOnlyTag`).

## Addendum 2026-12-11 (M7-T154): the "Bag looks" row

The Test data screen also shows one read-only row, "Bag looks" (identifier `test-data-looks`): counters of the bag looks since the app started (pictures read and not read, looks good, fallback, poor and could not run, and the last stage with a problem). It is in memory only, holds no picture, name or id, sends nothing and is local-only like the rest of the screen. It goes with the screen when M7-T145 removes it.

## Addendum 2026-12-11 (M7-T155): the look log and "Copy log"

The Test data screen has one more button, "Copy log" (identifier `test-data-copy-log`), below the "Bag looks" row. It puts a plain-text look log on the clipboard: a header (app version and build, iOS version, the device's hardware identifier such as `iPhone17,3`, the rule version, the Test 100 row's counts, the Bag looks counters) and one line per look attempt, the daily fetch of the row, and the reports. The log is in memory for the session only (at most 300 lines, the oldest dropped). It holds ids (catalogue coffee and picture) and numbers only, never a name, a picture, a URL or a typed text; its words are English diagnostic tokens. Nothing is persisted and nothing is sent: the clipboard is written only when the owner taps the button, which is a user action. The server's answers are kept as a status class ("2xx", "4xx", "5xx", "failed"), never its text. The row is removed with the screen (M7-T145).

## Addendum 2026-12-14: proper bags in the marketing screenshots (Debug only)

The marketing screenshots of the companion site (`scripts/marketing/take-screenshots.sh`, `MarketingScreenshotsUITests`) showed the test bags as stock art with the coffee's pick-list words, which looked unfinished. In a Debug build only (`#if DEBUG`, so not in a TestFlight or App Store build), the launch argument `-CupmarkMarketingBags <folder>` makes "Add test bags and brews" also give the three test bags a made-up own name and maker (`MarketingBags.texts`: "Sunrise Ridge" by Hollowpine Roasters, "Night Orchard" by Kestrelfield Coffee, "Copper Bloom" by Velmora Roastery; no real brand) and an own photo from that folder, so the app makes their looks as it does from a person's photo. The photos are `scripts/marketing/bags/bag1.jpg` to `bag3.jpg`, made by `scripts/marketing/make-bag-photos.py` from three one-colour drawings of `fal-ai/flux/schnell` and type set with the Mac's system fonts; they live outside `ios/` and are not in the app. Only the marketing UI test passes the argument. The texts are fixed in code, nothing is typed (invariant 1), and like every own name and photo they stay on the device (ADR 0058); the test bags stay local-only.

## Addendum 2026-12-25: the test tools are removed

Decided by the owner: remove the tools now, as folders, not behind a build flag.

- Gone: the "Test data" row and screen (`Settings/TestData/`), its gate, "Test 100 coffees", "Bag looks", "Copy log" and the look log, the marketing bags and their screenshot script (retired, see `scripts/marketing/README.md`), and the hidden offer preview (`OfferPreview/`).
- Kept: `LocalOnlyMark` and `AccountStore+LocalOnly.swift`. Phones of the owner that already hold test rows keep them local-only; they are removed by deleting the bags and brews by hand. A test bean left without a bag stays in the store, unseen.
- The kept bag looks of CoffeeDB pictures used the Test data gate. They are now off in every build, as in the App Store build before (ADR 0072 addendum).
- Guard: `scripts/ios-source-rules.test.mjs` fails when a Release build reads the receipt name or holds one of the tools. Two files are listed as exceptions because they are not test tools but build switches of the sharing screens (`LawyerPreviewConsent`, `SharingAlwaysOn`); whether they may stay in the submitted binary is open (backlog M6-T3).

## Addendum 2026-12-31: no receipt reader left (ADR 0126, M6-T12)

The two listed exceptions are gone: `LawyerPreviewConsent` is on and `SharingAlwaysOn` off in every build, neither reads the receipt. The guard's exception list is empty, and App Review's install sees what TestFlight and the App Store see.
