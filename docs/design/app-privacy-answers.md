# App Privacy answers for App Store Connect (draft)

Status: draft of 2026-12-27 for the owner and the lawyer. Not legal advice, not yet checked by a lawyer. Based on the code in this repository on that day. The live settings in AWS and App Store Connect were not looked at.

Apple's rules: <https://developer.apple.com/app-store/app-privacy-details/> (read 2026-12-26). In short:

- **Collected** means the data leaves the phone and we (or a partner) can read it for longer than it takes to answer the request. Data that stays on the phone is not collected.
- **Linked** means tied to the account or device.
- **Tracking** means joining it with other companies' data for targeted ads or ad measurement, or giving it to a data broker.

**Before you type anything in.** These answers are for the App Store version, which talks to the **prod** server with the prod switches **off**. Today's code is not there yet: the Release build still uses the dev server (ADR 0023), and `ios/Config/Prod.xcconfig` holds placeholders. Check this table again against the build you submit. You can change the answers later without a new app version.

## 1. What to type in

First question, "Do you or your third-party partners collect data from this app?": **Yes**.
Tracking: **No** for every row.

`ios/Cupmark/PrivacyInfo.xcprivacy` says the same as the next table and the table in 1b. `scripts/privacy-manifest.test.mjs` fails when they differ, so change both in one commit.

<!-- checked: data-types -->
| Apple category: type | Manifest key (after `NSPrivacyCollectedDataType`) | Purposes | Linked to the user | Tracking | What it is in Mokiva |
|---|---|---|---|---|---|
| Identifiers: **User ID** | `UserID` | App Functionality | Yes | No | The account id from Sign in with Apple (no name, no email) |
| User Content: **Photos or Videos** | `PhotosorVideos` | App Functionality | Yes | No | Label photos taken while describing a coffee |
| User Content: **Other User Content** | `OtherUserContent` | App Functionality | Yes | No | Shelf, brews, ratings, recipes, bean descriptions (picks and barcode), settings and consent choices, language |
| User Content: **Customer Support** | `CustomerSupport` | App Functionality | Yes | No | The feedback message, with topic, optional score and app version |
| Purchases: **Purchase History** | `PurchaseHistory` | App Functionality | Yes | No | The signed subscription transaction: product, expiry, refund date, Apple's transaction id |
| Diagnostics: **Other Diagnostic Data** (recommended, see question 1) | `OtherDiagnosticData` | App Functionality | No | No | Server log line per request: operation, result, random request number, error code; kept 2 weeks |

Notes:

- Apple does not let us treat the feedback message as "optional to disclose": the app shows no name next to it.
- Label photos of coffees that were verified stay in the shared catalogue until 90 days after verification, also if the account is deleted earlier; the link to the person is removed.
- "Linked: No" for the server log line does not mean no linked records are kept: the audit trail (export, deletion, consent withdrawal; 24 months) and the deletion log (400 days) hold the account id. User ID covers them.
- A new bean in the shared catalogue is stored without a user id. The person's shelf entry points to it, so the row above stays "linked".

### 1a. What the app sends, route by route

Read from `contracts/openapi.yaml`. The test fails when a route that writes (POST, PUT or DELETE) has no row here, or when a row marked "launch" names a data type that is not in the table above. Every request also carries the sign-in token (User ID) and causes the server log line (Other Diagnostic Data). "Type" uses the manifest key.

<!-- checked: routes -->
| Route (operationId) | What leaves the phone | Type | When |
|---|---|---|---|
| `lookupBarcode` | A scanned barcode | Not collected | launch |
| `lookupOpenFoodFacts` | A scanned barcode; our server asks Open Food Facts | Not collected | launch |
| `createBean` | Picked characteristics, barcode, coffee id | `OtherUserContent` | launch |
| `createShelfEntry` | Bag: coffee, dates, size, price band, own characteristics | `OtherUserContent` | launch |
| `replaceShelfEntry` | The same, changed | `OtherUserContent` | launch |
| `deleteShelfEntry` | The id of a bag | `OtherUserContent` | launch |
| `createBrew` | Brew: time, settings, rating | `OtherUserContent` | launch |
| `replaceBrew` | The same, changed | `OtherUserContent` | launch |
| `deleteBrew` | The id of a brew | `OtherUserContent` | launch |
| `createRecipe` | Recipe settings | `OtherUserContent` | launch |
| `replaceRecipe` | The same, changed | `OtherUserContent` | launch |
| `deleteRecipe` | The id of a recipe | `OtherUserContent` | launch |
| `putProfile` | Language and consent choices | `OtherUserContent` | launch |
| `createLabelPhotoUpload` | The coffee id; the photo then goes straight to our storage | `PhotosorVideos` | launch |
| `completeLabelPhoto` | The id of the uploaded photo | `PhotosorVideos` | launch |
| `postSubscriptionTransaction` | StoreKit's signed transaction | `PurchaseHistory` | launch |
| `postFeedback` | Feedback message (typed), topic, score, app version | `CustomerSupport` | launch |
| `deleteAccount` | The request to delete (no Apple code yet, M6-T7) | Not collected | launch |
| `postAppleNotification` | Nothing from the app: Apple calls our server about subscriptions | `PurchaseHistory` | launch (Apple, not the app) |
| `postCoachExplanation` | Recipe numbers, taste readings, ids | Not collected (question 7) | coach switch |
| `postCoachShopExplanation` | Scanned candidates and taste as ids and numbers | Not collected (question 7) | coach switch |
| `postCoachBrewStep` | The **typed coach question**, recipe numbers, the sealed memory of the step | Not collected (question 7) | coach switch |
| `postCoachRating` | Rating and the **typed reason** after "not helpful"; stored 12 months with the account | `OtherUserContent` (add Analytics) | coach switch |
| `putCatalogueCoffeeLookResult` | Coffee id and whether its bag picture works; stored without the person, plus a daily count per account | `OtherUserContent` | CoffeeDB switch |
| `putContributorConsent` | Yes or no to publication | `OtherUserContent` | contributor row (M6-T12) |
| `createContribution` | **Typed** coffee and maker name, picks, barcode | `OtherUserContent` | contributor row (M6-T12) |
| `createContributionPhotoUpload` | Photos of the bag | `PhotosorVideos` | contributor row (M6-T12) |
| `deleteContribution` | The id of a submission | `OtherUserContent` | contributor row (M6-T12) |
| `postPlacementEvents` | Placement and event ids, no user data stored | Not sent: counting consent is always "not asked" | not sent by the app |

Sign-in goes to Cognito (Apple's `openid` scope only) and purchases to Apple; neither is a route of this API. The app has no App Attest code, so no device identifier is sent for it. If it is added, check this list again.

### 1b. Required-reason APIs

The test scans the Swift code of the app for all five of Apple's categories and compares the result with this table and the manifest. The app has one target and no third-party packages.

<!-- checked: required-reason-apis -->
| Category (after `NSPrivacyAccessedAPICategory`) | Reason | Where the app uses it |
|---|---|---|
| `FileTimestamp` | `C617.1` (files in the app's own container) | Picture caches and label photo files: `CatalogueImageCache`, `CatalogueBagLookCache`, `LabelPhotoFileStore` |
| `SystemBootTime` | `35F9.1` (time between events in the app) | `BagFigure`: spacing of the bag animations (`systemUptime`); never sent |
| `UserDefaults` | `CA92.1` (the app's own settings) | Settings and small on-phone memories; the files are listed in `scripts/ios-project.test.mjs` |
| `DiskSpace` | Not used | No free or total space call |
| `ActiveKeyboards` | Not used | No list of keyboards is read |

`ContinuousClock` (brew timer, Home loading) is not on Apple's list.

## 2. Answered "not collected"

| Type someone might expect | Why not |
|---|---|
| Name, email, phone, address | Sign in with Apple asks only for `openid`; the app asks for none of these |
| Precise or coarse location | Used on the phone and by Apple Maps only. Our server gets at most the ids of the countries around the user, to list roasters (CoffeeDB feature), used for those requests only. Apple's own map data is Apple's to declare |
| Contacts, browsing history | Not read |
| Search history | Barcodes are looked up, not stored per person. We keep only a short-lived count of lookups. The roaster filter stays on the phone |
| Device ID, advertising ID | Never read or sent |
| Product Interaction, Advertising Data | No analytics. The ad counter code exists but records nothing (consent is always "not asked") |
| Crash data, performance data | No crash or performance reporting of our own. What Apple collects through TestFlight and App Store Connect is Apple's |
| Health, fitness, sensitive info | None asked. Coffee logs are not health data (question 4) |
| Financial or payment info | Apple handles payment; we get no card data |
| Emails or messages, audio, gameplay | No such features |
| Private notes, own bag name and maker, brew photos, bag photos on saved bags | Stay on the phone (an iCloud device backup is Apple's service) |
| Environment scanning | Camera frames for barcodes and bag checks are processed on the phone |

## 3. Features that are off, unbuilt or dev only

The server switches for the coach, CoffeeDB, offers and shelf statistics stay off in prod at launch. The code creates them as "off"; the live values were not read. A server switch can be turned on without a new app version. App Store Connect can be changed at any time too, but the manifest inside the app only changes with a new build. So before a switch is turned on: change App Store Connect, and ship a build with the new manifest (or declare the purpose already at submission; owner and lawyer decide).

| Feature | In the first App Store build | If it is turned on or shipped |
|---|---|---|
| AI coach (server switch; paid or trial) | Off. Nothing sent | Consent and usage counters: already covered by User ID and Other User Content. Ids, numbers and typed questions go to Amazon Bedrock (EU regions) and are not stored by us, so not "collected", if AWS keeps nothing either (not verified). The answer for typed questions changes to Other User Content if AWS or the lawyer says otherwise |
| Coach rating and reason (comes with the coach) | Off | Stored 12 months with the account: keep **Other User Content**, linked, add purpose **Analytics** (used to improve the coach) |
| Screens the lawyer accepted: three sharing boxes, offers switch, AI terms box, local-only mode (ADR 0112 to 0114) | **In every build since M6-T12** (ADR 0126; the build switch reads no receipt). Nothing of the person's coffees, bags, brews, ratings, recipes or label photos is uploaded before all three sharing answers are yes, whatever the server's sharing switch says; a person who signed in before the screen existed is asked once and stays local-only until then | No new data type or purpose: the answers are settings (Other User Content). Local-only sends less. The offers box does not start ad counting. In prod the server's sharing switch stays off until the owner's go: the server then stores the answers and their dates but does not refuse uploads, and the app does not send them (item 5 in section 4). Deletes always go, also in local-only mode, so a deleted rating leaves the numbers. A contributor's submissions, coach requests and the Deals status read can still go out in local-only mode, each with its own basis (contributor consent, AI terms, no personal data) |
| Shelf statistics for Mokiva Team (server switch) | Not calculated. The app does show the opt-in and stores the choice | Add purpose **Analytics** to Other User Content |
| Combined numbers for talks with roasters | The third box is asked in every build since M6-T12; the answer is stored, and no roaster numbers are made in prod yet | Ask the lawyer whether "Other Purposes" or "Developer's Advertising or Marketing" is needed |
| CoffeeDB screens (server switches; paid) | Off | No new type: CoffeeDB receives ids and a country filter from our server, nothing about the person. We count lookups per person for about 2 days (limit). The app also reports whether a coffee's bag picture works (`putCatalogueCoffeeLookResult`), covered by Other User Content |
| Offers, Deals, Highlights with ads (server switch) | Server switch off in prod, so no deals. Every build (the App Store build too, since M6-T12 and ADR 0126) has the Deals row, list and bag shelves (ADR 0121, 0122), shown to signed-in people without the offers switch (ADR 0123), and asks our server for the status once a day; with the prod switch off the answer is "no deals", so nothing shows and no deal or bag picture is read. When deals exist it reads the deals and the bag pictures and opens our own redirect, and keeps only the day's yes or no, a yes or no per shelf, the Settings choice and cached pictures. No Awin code in the app | Turning the switch on changes nothing with this build. A later build with offer lists and ad counters: likely **Usage Data: Advertising Data**, not linked, purpose Developer's or Third-Party Advertising (lawyer). Tracking stays No as long as nothing about the person goes to Awin or a shop |
| Contributors (own coffee database) | The Settings row is in every build since M6-T12, for people with the role or the code | Typed names and photos are Other User Content and Photos, linked (already in the table) |
| Shop capture photos, admin page | Mokiva Team tool, not part of the app | Not app user data; no answer changes |
| Tutorials from the server | Off (app uses its built-in texts) | No change: download only |

Since M6-T12 (ADR 0126) an App Store build asks for the AI terms box before the first coach use (the coach's server switch is off in prod), and it uploads shelf, brews and ratings only after all three sharing answers are yes; deletes go in every mode, without waiting for the answers (after the earlier changes to the same item). The public page's "with no box ticked the app works only on your phone" is true for the store build.

## 4. Differences found

Privacy manifest (`ios/Cupmark/PrivacyInfo.xcprivacy`): it matches sections 1 and 1b since M6-T10, and a test keeps it so.

1. Added: Purchase History.
2. Added: Customer Support (the feedback message is declared there, not under Other User Content) and Other Diagnostic Data (not linked).
3. **Analytics is not listed** as a purpose, on purpose: it is needed only once coach ratings or shelf statistics are on (section 3).
4. Added: the system boot time reason (`35F9.1`), which was missing although the app reads `systemUptime`. Tracking off and no tracking domains agree.

Public privacy page (`site/privacy`, version of 21 December 2026) against the code, not fixed here. I checked the English page only.

5. It says the released app shows **three unticked sharing boxes**, an offers switch, local-only mode and an AI terms box ("from the first release"). Fixed in the app by M6-T12 (ADR 0126): every build shows them and uploads nothing before the three answers.
6. It says **more coaching credits can be bought**. The app has only the monthly and yearly subscription products.
7. It describes **offers from a daily Awin scan**. The scan and the list are built and the list is in every build since M6-T12, but the server switch is off in prod, so a store build shows no deals.
8. It announces **anonymous ad counters** "from the first release". The app never records them today.
9. It says nothing about Sign in with Apple being revoked at account deletion (ADR 0119). The server can do this; the app does not send Apple's one-time code yet.
10. The page and this draft agree on: location not collected, notes and own names on the phone only, feedback linked to the account for 12 months, logs without IP or account for 2 weeks, no tracking, no third-party SDKs.

## 5. Questions for the lawyer

1. Do our request logs (no IP, no account, 2 weeks) count as collected data? The draft declares them to be on the safe side. The alternative is to leave the row out.
2. We keep short-lived counters per account (lookups, writes per minute, coach credits). Are these only App Functionality under Other User Content, or also "Other Usage Data"?
3. Is App Functionality enough for the feedback message, or also Analytics (the privacy page says it is used to improve the app)?
4. Could coffee consumption logs be read as "Health" data? The draft says no.
5. Do community averages (at least 5 people) need a purpose beyond App Functionality? And the roaster talks?
6. Location: Apple Maps gets the position, and our server the ids of countries near the person. Is "not collected" right?
7. Coach: is a typed question "not collected" if we do not store it? This depends on AWS keeping nothing, which the repository cannot prove. A person may type personal or health data despite the warning.
8. Should the public page be changed to match before submission (items 5 to 9)? Should Analytics already be declared at submission for the switches that may be turned on later?

## Appendix: evidence

| Item | Files |
|---|---|
| User ID | `ios/Cupmark/Auth/HostedUI.swift` (scope `openid`); `infra/src/identity.ts` (no Apple scopes); `backend/src/auth/user-id.ts` |
| Photos | `ios/Cupmark/BeanEntry/BeanEntryScreen.swift`, `ios/Cupmark/LabelPhoto/`; `backend/src/api/label-photos.ts`; `infra/src/data.ts` (expiry rules); `backend/src/api/account.ts` (deletion) |
| Other User Content | `ios/Cupmark/Sync/`; `contracts/openapi.yaml` (`BeanCreate`, `ShelfEntryInput`, `BrewInput`, `ProfileInput`); `backend/src/repository/repository-beans.ts` (no user id on a bean) |
| Customer Support | `ios/Cupmark/Feedback/FeedbackModel.swift`; `backend/src/api/feedback.ts`; `repository-types.ts` (12 months) |
| Purchase History | `ios/Cupmark/Subscription/StoreKitService.swift`; `POST /subscription/transactions`; `backend/src/repository/subscription-repository.ts`; `site/privacy` "Subscription and trial" |
| Diagnostics | `backend/src/api/router.ts`, `backend/src/log/fingerprint.ts`; `infra/src/functions.ts` (2 weeks) |
| Location | `ios/Cupmark/Nearby/`; comment in `PrivacyInfo.xcprivacy` |
| Ad counters | `ios/Cupmark/Placement/PlacementEventBatcher.swift` (`PlacementCountingConsent.app`) |
| Local only | `contracts/free-text-exceptions.json` (notes, bag name, filter); `ios/Cupmark/BrewPhoto/` |
| Sharing and build switches | `ios/Cupmark/Sharing/LawyerPreviewConsent.swift`, `ios/Cupmark/Sharing/AgreementsSyncState.swift` (`OutboxGate`); ADR 0112; ADR 0126; ADR 0023; `ios/Config/*.xcconfig` |
| Server switches | `infra/src/coach.ts`, `sharing.ts`, `shelf-stats.ts`, `tutorials.ts`, `api.ts` |
| Coach | `ios/Cupmark/Coach/`; `backend/src/coach/`; ADR 0078, 0109, 0115, 0117 |
| Open Food Facts | `backend/src/openfoodfacts/client.ts`: barcode and a User-Agent with an operator contact, sent by our server |
| Apple revocation | `backend/src/account/apple-revoke.ts`; `APIClient.deleteAccount` (sends no code) |
| Privacy and earlier notes | `docs/design/privacy-lawyer-checklist.md`; `site/privacy/index.html` |
