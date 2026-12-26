# App Privacy answers for App Store Connect (draft)

Status: draft of 2026-12-26 for the owner and the lawyer. Not legal advice, not yet checked by a lawyer. Based on the code in this repository on that day. The live settings in AWS and App Store Connect were not looked at.

Apple's rules: <https://developer.apple.com/app-store/app-privacy-details/> (read 2026-12-26). In short:

- **Collected** means the data leaves the phone and we (or a partner) can read it for longer than it takes to answer the request. Data that stays on the phone is not collected.
- **Linked** means tied to the account or device.
- **Tracking** means joining it with other companies' data for targeted ads or ad measurement, or giving it to a data broker.

**Before you type anything in.** These answers are for the App Store version, which talks to the **prod** server with the prod switches **off**. Today's code is not there yet: the Release build still uses the dev server (ADR 0023), and `ios/Config/Prod.xcconfig` holds placeholders. Check this table again against the build you submit. You can change the answers later without a new app version.

## 1. What to type in

First question, "Do you or your third-party partners collect data from this app?": **Yes**.
Tracking: **No** for every row.

| Apple category: type | Purposes | Linked to the user | Tracking | What it is in Mokiva |
|---|---|---|---|---|
| Identifiers: **User ID** | App Functionality | Yes | No | The account id from Sign in with Apple (no name, no email) |
| User Content: **Photos or Videos** | App Functionality | Yes | No | Label photos taken while describing a coffee |
| User Content: **Other User Content** | App Functionality | Yes | No | Shelf, brews, ratings, recipes, bean descriptions (picks and barcode), settings and consent choices, language |
| User Content: **Customer Support** | App Functionality | Yes | No | The feedback message, with topic, optional score and app version |
| Purchases: **Purchase History** | App Functionality | Yes | No | The signed subscription transaction: product, expiry, refund date, Apple's transaction id |
| Diagnostics: **Other Diagnostic Data** (recommended, see question 1) | App Functionality | No | No | Server log line per request: operation, result, random request number, error code; kept 2 weeks |

Notes:

- Apple does not let us treat the feedback message as "optional to disclose": the app shows no name next to it.
- Label photos of coffees that were verified stay in the shared catalogue until 90 days after verification, also if the account is deleted earlier; the link to the person is removed.
- "Linked: No" for the server log line does not mean no linked records are kept: the audit trail (export, deletion, consent withdrawal; 24 months) and the deletion log (400 days) hold the account id. User ID covers them.
- A new bean in the shared catalogue is stored without a user id. The person's shelf entry points to it, so the row above stays "linked".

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

The server switches are created as "off" by the code. I did not read their live values.

| Feature | In the first App Store build | If it is turned on or shipped |
|---|---|---|
| AI coach (server switch; paid or trial) | Off. Nothing sent | Consent and usage counters: already covered by User ID and Other User Content. Ids, numbers and typed questions go to Amazon Bedrock (EU regions) and are not stored by us, so not "collected", if AWS keeps nothing either (not verified) |
| Coach rating and reason (comes with the coach) | Off | Stored 12 months with the account: keep **Other User Content**, add purpose **Analytics** (used to improve the coach) |
| Three sharing boxes, offers switch, AI terms box, local-only mode (ADR 0112 to 0114) | **Not in App Store builds** (build switch is on only in debug and dev TestFlight). The App Store build has the older single sharing switch, off by default | Same data types. Choosing local-only reduces what is sent |
| Shelf statistics for Mokiva Team (server switch) | Not calculated. The app does show the opt-in and stores the choice | Add purpose **Analytics** to Other User Content |
| Combined numbers for talks with roasters | Preview only | Ask the lawyer whether "Other Purposes" or "Developer's Advertising or Marketing" is needed |
| CoffeeDB screens (server switches; paid) | Off | No change: CoffeeDB receives ids and a country filter from our server, nothing about the person. We count lookups per person for about 2 days (limit) |
| Offers, Deals, Highlights with ads | No offer list in the app. No Awin code in app or server | Likely **Usage Data: Advertising Data**, not linked, if counters are switched on. Purpose Developer's or Third-Party Advertising (lawyer). Tracking stays No as long as nothing about the person goes to Awin or a shop |
| Contributors (own coffee database) | No screen in the app to submit; server routes exist | Typed names and photos: Other User Content and Photos, linked (already in the table) |
| Shop capture photos, admin page | Mokiva Team tool, not part of the app | Not app user data; no answer changes |
| Tutorials from the server | Off (app uses its built-in texts) | No change: download only |

In an App Store build the coach asks with the older single coach switch, not the AI terms box. Also in an App Store build, shelf, brews and ratings upload to the server whatever the single sharing switch says; the switch only controls whether they count in community numbers. The public page says that with no box ticked the app works only on your phone, which becomes true only when the new screens are on in the store build.

## 4. Differences found (not fixed)

Privacy manifest (`ios/Cupmark/PrivacyInfo.xcprivacy`) against this draft:

1. **Purchase History is missing**, although the server stores subscription data linked to the account.
2. **Customer Support and Other Diagnostic Data are missing.** Feedback may be counted under Other User Content, which is there; then choose one way and use it in both places.
3. **Analytics is not listed** as a purpose. Needed once coach ratings or shelf statistics are on.
4. Tracking off, no tracking domains, User ID, Other User Content and Photos agree with this draft.

Public privacy page (`site/privacy`, version of 21 December 2026) against the code. I checked the English page only.

5. It says the released app shows **three unticked sharing boxes**, an offers switch, local-only mode and an AI terms box ("from the first release"). As coded, an App Store build shows none of these; the switch is off for App Store builds.
6. It says **more coaching credits can be bought**. The app has only the monthly and yearly subscription products.
7. It describes **offers from a daily Awin scan**. No such scan or offer list is built.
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
8. Should the privacy manifest and the public page be changed to match before submission (items 1 to 9)?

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
| Sharing and build switches | `ios/Cupmark/Sharing/LawyerPreviewConsent.swift`; ADR 0112; ADR 0023; `ios/Config/*.xcconfig` |
| Server switches | `infra/src/coach.ts`, `sharing.ts`, `shelf-stats.ts`, `tutorials.ts`, `api.ts` |
| Coach | `ios/Cupmark/Coach/`; `backend/src/coach/`; ADR 0078, 0109, 0115, 0117 |
| Open Food Facts | `backend/src/openfoodfacts/client.ts`: barcode and a User-Agent with an operator contact, sent by our server |
| Apple revocation | `backend/src/account/apple-revoke.ts`; `APIClient.deleteAccount` (sends no code) |
| Privacy and earlier notes | `docs/design/privacy-lawyer-checklist.md`; `site/privacy/index.html` |
