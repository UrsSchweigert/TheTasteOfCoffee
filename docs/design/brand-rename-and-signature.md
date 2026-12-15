# The rename to Mokiva, the signature and the status word (batch ios-brand-1: M7-T129, M14-T51)

Status: design note, 2026-12-11, written before any code. The engineer of the batch works from it; where it and the backlog differ, this note is the newer one and the backlog entries point here.

The app's public name becomes **Mokiva** (owner, 2026-12-08 and 2026-12-11; the name may now appear anywhere in the repository). Three things change in one batch:

1. every name a person sees says Mokiva (M7-T129);
2. where the app writes its name as a title, the name is the handwritten signature picture, not letters (M14-T51; owner 2026-12-11: "Mokiva shall be the signature");
3. after the signature, a small status word: **Trial** or **Premium**, nothing on the free tier (M7-T129, owner 2026-12-11).

Everything below was read from `origin/main` at 1378f8ac.

## 1. Where the old name is, and what changes

### 1.1 App strings (`ios/Cupmark/Localizable.xcstrings`, en and de)

30 keys carry "Cupmark" in their English and German value. In each, "Cupmark" becomes "Mokiva" and nothing else changes (German compounds keep their hyphen: "Mokiva-Konto", "Mokiva-Team", "Mokiva-Katalog"). The meaning of no sentence changes.

| Key | Where it shows |
| --- | --- |
| `app.title` | Home title (VoiceOver label of `shelf-title`), the back button of every screen pushed from Home, the root's inline title |
| `sign_in.title`, `sign_in.message` | sign-in screen (title: see 2.2) |
| `welcome.title`, `welcome.ways.title`, `settings.welcome.row.hint` | the welcome sheet (navigation bar title, the ways card) and its Settings row hint |
| `onboarding.consent.message` | the community-sharing consent step (privacy text) |
| `account.sign_out.confirm_title` | the sign-out alert |
| `account_deletion.progress.message`, `account_deletion.retrying`, `account_deletion.sign_in_note`, `account_deletion.what.sign_in` | account deletion |
| `bean.source.operator`, `bean.verified.message`, `bean.unverified.message` | the verified / unverified mark of a coffee |
| `lookup.confirm.message`, `lookup.no_product.message` | scanning a barcode |
| `scanner.permission_denied.message` | camera denied |
| `nearby.permission.message`, `nearby.permission.hint_settings`, `near.permission.ask`, `near.permission.denied`, `settings.nearby.footer`, `sources.geonames.data` | location texts (privacy promises: "not sent to Mokiva") |
| `settings.feedback.footer`, `feedback.operator_reads` | feedback (ADR 0043 text) |
| `paywall.notice.not_confirmed`, `paywall.notice.refused` | purchase notices |
| `rating.read_only` | a brew saved by a newer app version |
| `shelf.store_error.message` | the store error card |

Two more keys mention the old name only in their translator comment (`bean.verified`, `bean.unverified`): change the comment, not the value.

### 1.2 Info.plist texts and the name under the icon

| What | File | Change |
| --- | --- | --- |
| Name under the icon, in Settings, Spotlight, the camera and location prompts, the "wants to use ... to sign in" prompt of the sign-in web sheet | `ios/Cupmark.xcodeproj/project.pbxproj`, `INFOPLIST_KEY_CFBundleDisplayName = Cupmark;` (app target, Debug and Release) | `Mokiva` |
| Camera prompt | `INFOPLIST_KEY_NSCameraUsageDescription` in the project and `NSCameraUsageDescription` in `ios/Cupmark/InfoPlist.xcstrings` (en, de) | "Mokiva uses the camera ..." / "Mokiva verwendet die Kamera ..."; the English in both files must stay equal (`scripts/check-ios-strings.mjs` checks it) |
| Location prompt | `INFOPLIST_KEY_NSLocationWhenInUseUsageDescription` and `NSLocationWhenInUseUsageDescription` (en, de) | "Mokiva uses your location ... not sent to Mokiva" |

The display name is the same word in both languages, so `InfoPlist.xcstrings` gets no `CFBundleDisplayName` entry.

### 1.3 Other things a person sees

| What | File | Change |
| --- | --- | --- |
| Export file name, seen in the share sheet and in Files | `ios/Cupmark/Export/ExportFileStore.swift` (`namePrefix = "cupmark-export-"`, and its doc comments; `ExportModel.swift` comment) | `mokiva-export-YYYY-MM-DD.csv`; the temporary folder `CupmarkExport` is not seen and stays; `ExportTests` follow |
| The bag look log the owner shares for a report | `ios/Cupmark/BagLook/BagLookDiagnostics.swift` ("Cupmark look log") | "Mokiva look log"; its unit test follows |
| "What's new" | `ios/Cupmark/WhatsNew/WhatsNewNotes.json` and the catalogue | a new release entry with a line such as "The app is now called Mokiva." / "Die App heißt jetzt Mokiva." (`scripts/check-whats-new.mjs` requires a new entry anyway) |
| StoreKit test configuration | `ios/StoreKit/Cupmark.storekit`, subscription group `"name" : "Cupmark Explore"` | "Mokiva"; the file name stays (the scheme points to it); the products' display names ("Explore, yearly (test)") have no app name |

There are no share or export cards with the name drawn on them, no widgets, no App Intents or App Shortcuts, no local or push notifications and no About screen with the name (Settings "About" holds "What's new" and "Sources", neither shows the name). The paywall's header is "Subscription" / "Abo" and its intro title has no name; the onboarding header is the bean badge without a name.

### 1.4 Tests and scripts that assert the old name

| File | What to change |
| --- | --- |
| `ios/CupmarkUITests/HomeScreenUITests.swift` (lines about 46, 351 to 394) | back-button label and `shelf-title` label "Cupmark" become "Mokiva"; the title now has a value (the status word, section 3) |
| `ios/CupmarkUITests/WelcomeUITests.swift` (lines about 32, 87) | `navigationBars["Welcome to Cupmark"]` becomes "Welcome to Mokiva" |
| `ios/CupmarkTests/WhatsNewTests.swift` (line about 150) | delete the assertion "the new app name stays out of the app" |
| `ios/CupmarkTests/RetiredWordsTests.swift` | add `Cupmark` (case-insensitive) to the English and the German lists: "the app is called Mokiva" (this is the "no old name in user-facing strings" test, see 4.2) |
| `scripts/ios-localisation.test.mjs` (the InfoPlist fixture) | a test fixture with `CFBundleDisplayName = Cupmark`; it is fixture text for the parser, may stay; change it to Mokiva only if a new check reads it |
| UI-test fixture place names `"Cupmark Potsdam Roastery"` (`UITestSupport/UITestFixtures.swift`, `UITestNearby.swift`) and `RoastersNearMeUITests` (line about 42) | made-up place names in UI-test launches only; rename to "Mokiva Potsdam Roastery" / "Mokiva Potsdam Kaffeerösterei GmbH" together with the test, so a screenshot never shows the old name |

### 1.5 Docs that change in the batch

- `docs/04-specification.md`: the three places that quote the name on screen (for example the offer preview's "a triple tap on 'Cupmark'") say Mokiva; one line near the top: "The app's public name is Mokiva; Cupmark stays the project's internal name (ADR 0096)".
- `docs/03-project-brief.md` and `README.md`: the same one line.
- `docs/design/title-screen-look.md` (the M2-T60 and M2-T123 paragraphs), `docs/design/home-element-system.md` (row 1 "Cupmark plate") and `docs/design/icon-system.md` (the "Cupmark" plate rows and the brand family table: add `BrandSignature`): say "the title plate (bean and signature)".
- `docs/design/privacy-lawyer-checklist.md`: one item for the lawyer letter: the app's name changed in the consent and location texts; the operator (the controller) is unchanged, so no new consent is asked (assumption to confirm).
- Older ADRs, backlog history and design notes are history and are not rewritten.

### 1.6 What stays Cupmark (ADR 0096 records this)

Write `docs/decisions/0096-public-name-mokiva-internal-name-cupmark.md`: the app's public name is Mokiva; everything internal keeps Cupmark, because changing it would sign everybody out, break purchases, or touch live AWS resources for no visible gain.

| Stays | Why |
| --- | --- |
| Bundle id `app.cupmark.Cupmark` (and the test bundles) | the App Store record, the purchases and the server's transaction check (`backend/src/apple/signed-data.ts`, `APP_BUNDLE_ID`) are tied to it; it cannot change for a published app |
| Xcode project, target, scheme, module `Cupmark` (`PRODUCT_NAME`), folders `ios/Cupmark*`, `Cupmark.storekit` file name | not seen by anyone; renaming breaks every path, script and `@testable import` |
| Keychain services `app.cupmark.Cupmark.auth.<stage>`, `...deletion.<stage>`, the notification names, the `Logger` subsystem, launch arguments `-Cupmark...`, Info.plist keys `Cupmark...`, the multipart boundary | a new keychain name would sign every person out and lose a pending deletion |
| URL scheme `cupmark://auth`, `cupmark://signout` | the Cognito callback URLs; not seen; a change needs an infra deploy |
| All `cupmark-` AWS resources, `Cupmark` IAM names, the `/cupmark/<stage>/...` parameters, the `project=cupmark` tag | invariant 9 and the guardrails are written against them |
| The repository name, `contracts/` titles ("Cupmark API"), the admin page (operator only) | not seen by app users |
| The server's User-Agent to Open Food Facts and the picture fetcher (`Cupmark/<version>`) | not seen by app users; may change later in a backend task once the name is public |

### 1.7 The site and the store

- The companion site already says Mokiva and shows the signature (`site/`, pinned by `scripts/site.test.mjs`): nothing to do in this batch.
- App Store Connect (owner, `human` issue): the App Store name (at most 30 characters), the subtitle, the en and de descriptions and keywords, the subscription group's display name and the subscription display names, new screenshots (`scripts/marketing/take-screenshots.sh` after the batch). The Sign in with Apple "Services ID" description in the Apple Developer account, if it says Cupmark, is what Apple's sign-in sheet shows: the owner checks and changes it.

## 2. The signature

### 2.1 The picture and the asset

- Source: `site/assets/brand/mokiva-signature.png`, 852 by 324 px (aspect 2.63 : 1), white strokes with soft alpha edges on transparent, already cropped with a 24 px margin by `scripts/art-site/finish-signature.py`. It is raster art from an image model; there is no vector source. A PDF that wraps the PNG adds nothing, and tracing it to a vector would be new art, which needs the owner. So: **the PNG, as it is, no new art.** The webp is for the site only (asset catalogues do not take webp reliably).
- Asset: `ios/Cupmark/Assets.xcassets/BrandSignature.imageset/` with the PNG copied byte for byte as `brand-signature.png`, one universal image (no 1x/2x/3x split, as `BrandAppBean`), `"template-rendering-intent": "original"`. The name is neutral (no app name in it), the `Brand*` prefix puts it under the rule of `docs/design/icon-system.md`: a brand mark is never recoloured, redrawn or stretched. Add `.signature` to `Theme.Brand` and draw it only through one small view, `BrandSignatureView`, never by `Image("...")` at a call site. Sharpness: the largest use below is 105 pt wide, 315 px at 3x, so the 852 px file is only ever scaled down.
- Colour: the file's white, unchanged. In the app the signature only ever stands on an espresso plate or opaque espresso (the app is always dark, ADR 0040, and the light colour values are fallback only). White on the marble plate over the lightest marble pixel is at least the 8.7 : 1 of cream, so the pairing "White signature on the marble plate" is added to `scripts/check-ios-colours.mjs` and `ThemeColourTests` (graphic, at least 4.5 : 1 kept as the margin). `accessibilityIgnoresInvertColors()` as for the other brand marks.
- On a light ground (cream, the amber pill, a light bag): **none in this batch.** If one is ever needed, a dark tint is drawn from the same asset with `.renderingMode(.template)` and `Theme.espresso` (no second file); that is an exception to the brand rule and needs a line in ADR 0096 first. Dark mode: the app is always dark, so there is one look.

### 2.2 Where the name is written as a title, and what each place shows

| # | Place | Today | Signature | Size | Ground | VoiceOver |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Home title plate (`ShelfScreen.titleRow`, `shelf-title`) | the brand bean and the word "Cupmark" (`.title3` semibold, `TextPrimary`) on the espresso plate (`marblePlate`, radius 16, at least 40 pt high) | the bean stays (the app's mark, unchanged, owner may drop it later with one line); the word is replaced by the signature, then the status word (section 3) | 30 pt high (79 pt wide) at the default text size, `@ScaledMetric(relativeTo: .title3)`, at most 40 pt high (105 pt wide); the plate grows to the image plus 5 pt above and below | espresso plate 0.75 over the marble (opaque with Reduce Transparency) | one element, header trait: label "Mokiva" (`app.title`), value the status word ("Mokiva, Premium"); identifier `shelf-title` kept; `accessibilityShowsLargeContentViewer` with "Mokiva Premium" |
| 2 | Sign-in screen (`Auth/SignInView`) | the bean badge on the marble, then the card titled "Welcome to Cupmark" (`themeTitle`) | the signature replaces the bean badge above the card, on an opaque espresso rounded plate (radius 16, 16 pt padding), and the card's title becomes "Welcome" / "Willkommen" (`sign_in.title`), so the name is not written twice | 56 pt high (147 pt wide), `@ScaledMetric(relativeTo: .largeTitle)`, at most 84 pt high (221 pt wide) | opaque `Espresso` plate on the marble | the image is a header with the label "Mokiva" (identifier `sign-in-signature`); the card's title follows |

Every other use of the name stays plain text, by the rule of M14-T51: the system alerts (sign out), the navigation bar titles ("Welcome to Mokiva", the back button "Mokiva"), the share sheet, the name under the icon, the permission prompts and every sentence of the catalogue. The paywall, the onboarding, the welcome sheet's cards and Settings write no name as a title today and get no signature.

Layout of place 1 on the small phone (375 pt wide, `HomeColumn.inset` 16 each side, so 343 pt for the row; the gear 44 pt and the row spacing 8 pt leave 291 pt for the plate):

| Text size | Plate: 12 + bean + 6 + signature + 6 + word + 12 | Fits 291 pt |
| --- | --- | --- |
| Large (default) | 12 + 28 + 6 + 79 + 6 + "Premium" `.caption` semibold about 52 + 12 = 195 | yes |
| Accessibility XXXL | 12 + 40 + 6 + 105 + 6 + "Premium" capped at `.accessibility1` about 95 + 12 = 276 | yes |

The status word is capped with `.dynamicTypeSize(...DynamicTypeSize.accessibility1)`, keeps one line and may scale to 0.8 (`minimumScaleFactor`); the Large Content Viewer shows it in full. The row's height stays the reserved 44 pt row of M2-T64 with the plate's 40 pt at the default size; at the largest sizes the plate may grow to 50 pt, and the gear row grows with it (the shelf starts below, as the M2-T64 test checks). German uses the same word, so the German width is the same.

### 2.3 The write-in (optional, once)

As on the site (a left-to-right reveal of 2.2 s): on place 1 only, the first time Home appears after a cold start, the signature is revealed from left to right by a mask (`Rectangle` width from 0 to the full width, 1.2 s, ease-in-out); the status word fades in after it (0.2 s). Not again on returning to Home in the same run, never in a UI-test launch with `-CupmarkUITestDisableAnimations`, and **off with Reduce Motion** (the signature is simply there; a 0.2 s cross-fade at most). It changes no layout: the full frame is reserved from the start and only the mask moves. If it costs more than a small view modifier, leave it out; it is optional.

## 3. The status word: Trial, Premium, nothing

- **What:** after the signature on the Home title plate (place 1 only; it is the only place that shows the name as a title), plain text, `.caption` semibold, `Theme.cream` (the pinned cream-on-plate pairing, 8.7 : 1), its first baseline on the signature's writing line (the engineer measures the line once from the PNG, the lowest row of the lowercase letters, and keeps it as a fraction in `HomeSceneLayout`; until it is measured, vertically centred). Not part of the picture.
- **Words:** two new keys, `app.status.trial` = "Trial" and `app.status.premium` = "Premium", the same word in English and German, in the catalogue so the owner can change them. No price, no date, no count of days (the trial banner already says those).
- **Source of truth:** the existing entitlement, `Entitlement.state` (`ios/Cupmark/Entitlement/Entitlement.swift`, the contract's `EntitlementState`), read through the environment's `EntitlementProvider` (`current()`), cached by `ServerEntitlementProvider` in the defaults for one account, and lapsed offline on its own date by `Entitlement.asOf`. Mapping: `trial` → Trial; `subscribed` → Premium; `expired` and `free` → nothing. One pure function, `AppTitleStatus(entitlement:) -> Word?`, unit-tested. No new API field, no StoreKit call.
- **Trial is known today, but it is not a StoreKit offer.** "Trial" is the server's free month (`trial`: "not subscribed and inside the 30 days after the profile was first written", `contracts/openapi.yaml`); the products have no introductory offer (`introductoryOffer: null` in `Cupmark.storekit`). If the owner later adds an App Store free trial to the products, a person in it is `subscribed` on the server and would read "Premium"; showing "Trial" then needs the transaction's offer type (`Transaction.offer` / `offerType == .introductory`) or a server state. Not needed now.
- **Live, without a restart:** Home already reloads the trial banner on `ServerEntitlementProvider.didChangeNotification` (`ShelfScreen.swift`, about line 705), which is posted when the cached answer is written or forgotten: by `GET /profile` on launch and pull, by a posted purchase or restore, by sign-out, and by the offer preview. The status word reads the provider in the same handler. A trial that lapses while the app stays open changes at the next refresh or the next day's `asOf`, as the banner does.
- **No flash, no jump:** Home's top is drawn only after the cached entitlement is in (M14-T48, `HomeLoadGate`), so the word is there from the first frame. When the state changes, only the plate's trailing edge moves (the row is left-aligned, the gear is pinned right, the row height is fixed): nothing below moves. The word changes with a 0.2 s cross-fade, none with Reduce Motion.
- **Offer preview (non-App Store builds):** the preview's paid view shows "Premium", its free view nothing, because it answers through the same provider. That is correct for judging the offer.

## 4. Order of work and tests (one engineer, one branch `task/m7-t129-rename-mokiva` or the batch's branch)

### 4.1 Order

1. ADR 0096 (public name Mokiva, internal Cupmark; the brand rule for the signature; the list of 1.6).
2. Strings: the 30 catalogue keys, `sign_in.title` "Welcome" / "Willkommen", the two Info.plist texts in both files, the display name, the two status keys, the What's new release. Run `scripts/check-ios-strings.mjs` and `node scripts/check-whats-new.mjs`.
3. Export file name, the look log, the StoreKit group name, the UI-test fixture place names.
4. The asset `BrandSignature`, `Theme.Brand.signature`, `BrandSignatureView` (sizes, the optional write-in with its Reduce Motion variant), the colour pairing in `check-ios-colours.mjs` and `ThemeColourTests`, the brand list in the icon test.
5. Home title plate: signature and status word, VoiceOver, Large Content Viewer, the live update.
6. Sign-in header.
7. Tests (4.2), the docs of 1.5, the backlog statuses.

### 4.2 Tests

Unit tests:
- `RetiredWordsTests`: no catalogue value in English or German contains "Cupmark" (case-insensitive); a second test reads `InfoPlist.xcstrings` and the app target's `INFOPLIST_KEY_*` lines in `project.pbxproj` for the same (the "no old name in user-facing strings" test).
- `AppTitleStatusTests`: `trial` → Trial, `subscribed` → Premium, `expired` and `free` → nothing; a cached `trial` past its end date reads nothing (through `asOf`); the two keys exist in en and de with the same value.
- The asset test: `UIImage(named: "BrandSignature")` loads, is 852 by 324 px, its set is `original`; the `Brand*` list of the icon test includes it; no image set name contains "mokiva" or "cupmark".
- A static test (in `scripts/ios-project.test.mjs`, which already reads Swift): `ShelfScreen.titleRow` and `SignInView` contain no `Text(L10n.appTitle)` and use `BrandSignatureView` (no styled-letter name view is left in the two places).
- `HomeSceneLayoutTests` (`ios/CupmarkTests/HomeScreenTests.swift`) and `HomeColumnTests` unchanged and passing; a new layout test computes the plate width at 375 pt for Large and AX XXXL and both words (the table of 2.2).
- `ExportTests`, the look log test, `WhatsNewTests` follow their changes; `ThemeColourTests` with the new pairing.

UI tests (run individually, then the smoke set):
- `HomeScreenUITests`: `shelf-title` label "Mokiva", the back button "Mokiva"; with `-CupmarkUITestEntitlement trial` the value is "Trial", `subscribed` "Premium", `free` and `expired` no value; one launch with `subscribed` that switches through the offer preview (or a posted change) shows the value change without a relaunch, and the shelf's `shelf-scan` frame is the same before and after (no layout jump).
- `SmallPhoneLayoutUITests.testTheTitleRowFitsAndATileOpensTheBagWithSetAsPrimaryInReach` at L and AX XXXL with `subscribed` (the longest word): the title does not reach the gear; also in German.
- A sign-in UI test: `sign-in-signature` exists, is a header with label "Mokiva", the title reads "Welcome", nothing visible reads "Cupmark".
- `WelcomeUITests` ("Welcome to Mokiva"), `RoastersNearMeUITests` (fixture name), `OfferPreviewUITests` (still finds `shelf-title`).

Checks: `scripts/check-no-free-text.sh`, `scripts/check-ios-strings.mjs`, `scripts/check-ios-colours.mjs`, `scripts/check-whats-new.mjs`, `node --test scripts/ios-*.test.mjs`, then `scripts/local-check.sh --only ios --ui-smoke` and the UI tests above. A last `grep -rn Cupmark ios/Cupmark/*.xcstrings` shows comments only.

## 5. Risks

- **App Store name and the name under the icon differ.** Apple asks that the name under the icon be close to the App Store name (App Store Connect help; guideline 2.3.7 limits the App Store name to 30 characters and to no keyword stuffing). If the store says "Mokiva: Coffee Diary" and the icon "Mokiva", that is fine; if the owner cannot get "Mokiva" in App Store Connect (taken, or the trademark check fails), the app must not ship with the new display name. The build is held until the owner confirms the App Store name.
- **Trademark.** The trademark check (M7-T129 `needs`) is the owner's; building and testing on dev goes ahead, a prod build waits for it.
- **"Premium" against "Explore".** The subscription is called "Explore" in the StoreKit test file ("Explore, yearly (test)") and the contract's product ids (`explore_annual`, `explore_monthly`; ids, never shown); the paywall shows the product display names App Store Connect sends (`PaywallSheet`, `product.displayName`), so whatever the owner names the products there is what people read. The title will say "Premium". Two names for one thing confuse people and a reviewer (guideline 3.1.2 asks that the subscription be clearly described). The App Store subscription display names should match the status word.
- **Reviewer and "Trial".** "Trial" must only show during the server's free month, which costs nothing, so it cannot read as a paid trial; no price or date is shown next to it.
- **The bean plus the signature** may look busy at 30 pt; it is checked on the phone (owner's device check).
- **Signature sharpness at 30 pt** (soft alpha strokes may look thin on a 2x screen): checked in the simulator on an SE-class 2x device; if thin, the next step is the 40 pt cap, not new art.
- **Old screenshots and texts** outside the app (TestFlight "What to test", the old site page M18-T12) still say Cupmark until they are redone.

## 6. Open questions for the owner

1. **Free tier:** the title shows "Mokiva" alone on the free tier and after a subscription has ended. Keep it that way, or a word there too (for example "Free")?
2. **Sign-in screen:** the signature replaces the bean badge and the title becomes just "Welcome" / "Willkommen". Yes, or keep the bean and "Welcome to Mokiva" in letters?
3. **The subscription's name:** the title says "Premium", but the subscription's working name is "Explore" (the test products, the placeholder plans). Name the subscriptions "Premium" when you create them in App Store Connect (for example "Mokiva Premium, yearly"), or keep "Explore" and use that word after the name instead?
