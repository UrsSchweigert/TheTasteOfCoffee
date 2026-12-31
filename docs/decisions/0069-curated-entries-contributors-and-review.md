# 0069 Curated coffee entries, trusted contributors and review: the design

- Date: 2026-12-06
- Status: accepted (lead, ADR 0014) for everything below except the cost points listed for the owner at the end; takes effect with M8-T8 to M8-T29 (the re-planned M8; M8-T2 to M8-T7 are superseded)
- Decided by: agent (contract-keeper, under the lead's delegation, ADR 0014). ADR 0060 (owner) decided that the database, the admin page and trusted contributors are built; this ADR settles what ADR 0060 leaves open (task M8-T1).
- Contract: `contracts/openapi.yaml` 0.23.0, `contracts/admin.openapi.yaml` 0.4.0, `contracts/audit/v3/audit.json`

## Context

ADR 0060 leaves open: how a person is named to the admins without email or name, the contributor's consent, what happens on account deletion, App Review rules for user-submitted content, and the order of precedence per field. M8-T0 (`docs/design/m7-review-2026-12-04.md`) found one more gap: a person cannot find a curated coffee that has no barcode. ADR 0061 (addendum of 2026-12-04, owner) puts CoffeeDB before the own database and forbids copying CoffeeDB data into own entries; ADR 0067 keeps CoffeeDB to direct lookup behind a switch. ADR 0058 keeps the person's own name and maker on the phone.

## Decision

### 1. What a curated entry is

- A curated entry is a published layer on a **bean** of the shared catalogue (ADR 0006), not a second kind of record. It adds `Bean.curated` (response only): `name`, `maker_id`, `maker`, an optional `image_id` and a `revision`. Its properties are the bean's `operator_attributes`; nothing new is needed for them.
- **Makers are their own records** (`maker_id`, `name`), so one maker is typed once and many coffees point to it. "Maker" is a name only: no city, website or address (M8-T0).
- An admin writes an entry as a **draft** (`POST /admin/curated_entries`). Nothing of a draft reaches the app. **Publishing** (`POST /admin/curated_publications`, `publish: true`) copies the draft into `Bean.curated` and `operator_attributes`, sets `verified: true` and raises `revision`. **Unpublishing** (`publish: false`) removes `Bean.curated` and also raises `revision` (point 7); it leaves the bean, its `operator_attributes` and `verified: true` exactly as the last publish set them. Every write is a dry run plus a confirmed write with an audit record (ADR 0048).
- **Corrections.** The published properties change only by publishing: to fix wrong properties (for example after a "Report a problem", point 9) an admin saves the entry with the corrected properties and publishes it again. If the entry should also disappear, the admin publishes the correction first and then unpublishes; unpublishing alone keeps the wrong properties in `operator_attributes`.
- An entry can be made on a bean that exists (scanned or described by users, from the review queue of point 5) or on a new bean, with or without a barcode. A barcode can be added to a bean that has none, if no other bean has it. Several admins can edit: a write that changes an existing entry sends `expected_revision`, and a stale one is refused (409).
- **CoffeeDB stays apart** (ADR 0061, 0067): a bean made from a catalogue coffee (`catalogue_coffee`) cannot get a curated entry (the server answers 409). CoffeeDB text is never copied into an entry, and contributors are told so on the consent screen.

### 2. Precedence per field

The app shows, first that exists wins:

| Field | Order |
| --- | --- |
| Name | the person's own name for the bag (ADR 0058) → the CoffeeDB kept name (`catalogue_coffee.name`) → `curated.name` → Open Food Facts `name` → the composed name of the picks (as today) |
| Maker | the person's own maker (ADR 0058) → the CoffeeDB roaster (`roaster`) → `curated.maker` → Open Food Facts `brand` |
| Picture | the person's own package photo of the bag (ADR 0065, 0066) → `curated.image_id` → the Open Food Facts copy (`open_food_facts.image_id`) → the drawn bag |
| Properties | the person's override for the bag (ADR 0052) → the CoffeeDB mapping of a catalogue-coffee bean (M7-T19, where built) → `operator_attributes` (published curated values live here) → `picked_attributes` |

- This is the owner's order of ADR 0061 (CoffeeDB before the own database). Because a bean with `catalogue_coffee` never has `curated` (point 1), the two never compete on one bean; the order between them is stated for completeness. The M8-T1 task text listed the curated entry before the CoffeeDB name; that would contradict the owner's addendum, so the owner's order stands. M8-T9 (server) and M8-T20 (app) follow this table.
- Where the person's own maker is shown, the catalogue's maker (curated, CoffeeDB or Open Food Facts, whichever is next) stays visible below it on the bag screen (ADR 0058 addendum).
- The Open Food Facts credit (ODbL) is shown only where Open Food Facts text or its picture is actually shown. A bean whose name, maker and picture all come from elsewhere shows no credit, though `open_food_facts` may still be in the answer.
- A curated name counts as "the bean has a name" for the required-name question of ADR 0058.
- Community numbers and rankings keep reading only `operator_attributes` (unchanged).

### 3. Finding a curated coffee without a barcode (the gap of M8-T0)

- A browse path, no search: `GET /curated_makers` (published makers, A to Z, paged) and `GET /curated_makers/{maker_id}/coffees` (that maker's published coffees as `Bean`s, A to Z by curated name, paged). A typed search would be a new free-text field for every user, which invariant 1 forbids. M8-T14 serves them, M8-T25 is the app screen.
- The picked coffee is already a bean, so the app adds the bag with `POST /shelf` and the `bean_id`; no `POST /beans` is needed.
- **One entry, not two.** The add flow keeps its one "no barcode" entry beside "Describe the coffee instead" (today "No barcode? Pick the roaster", ADR 0067, "The entry", and its addendum M7-T27). Its first screen gets a section "Coffees in our database" listing the curated makers when `GET /curated_makers` has any, **above** the CoffeeDB roaster countries. Curated entries come first because the list is small and kept by the admins; this is list order on one screen only, not the field precedence of point 2 (a bean is never both). The entry shows when either source has something: curated makers, or `GET /roaster_countries` answering `ok` with countries (switch on). With only curated makers the entry reads "No barcode? Find the coffee"; with CoffeeDB countries it keeps its present label. With neither, it is hidden as today. Every list ends with "Describe the coffee instead". M8-T25 builds this.
- ADR 0070's "Browse roasters" (Explore on the title screen) may list curated makers later; that is not part of this design or of M8-T25.
- Lists are small at the start (the owner's 30 to 50 coffees), so no country filter is needed; one can be added later as an optional query with an id, never a typed value.

### 4. The trusted contributor role

- **Code, not identity.** Every account can read its **contributor code** (`GET /contributor`): 10 characters of Crockford base32 (`^[0-9A-HJKMNP-TV-Z]{10}$`), random, not the account id, so an admin learns nothing else about the person. The server makes it **lazily**, on the first `GET /contributor`, which the app calls only when the person opens Settings, "Help build the coffee database" (M8-T21); an account that never opens it has no code and no contributor data. The person reads the code out or sends it to an admin; the admin switches the role on with it (`POST /admin/contributors`).
- **Admins look codes up exactly.** The admin page normalises what an admin types before it matches (upper case; I and L read as 1, O as 0; spaces and hyphens removed, as Crockford base32 allows) and sends only a code that then matches the pattern, to `GET /admin/contributors/{contributor_code}` (the code's role and consent state) and `POST /admin/contributors` (M8-T18).
- **Only an admin sets the role**, on the server; the app only reads it. The user id of every app request still comes from the token (invariant 3).
- **Consent before the first submission.** With the role on, the app shows a one-time consent screen; `PUT /contributor/consent` stores `publication_consent` and its time. It says: what you submit (a name, a maker, picks and photos of the package) may be published to every user after an admin checks it, without your name or code; admins may change or reject it; published content stays after you withdraw or delete your account, without a link to you; your ratings, brews, private notes and own bag names are never shared this way; type from the physical package only, never copy from Open Food Facts, CoffeeDB or shop websites. Withdrawing consent (`false`) is always possible: pending and rejected submissions are deleted at once with their typed text and photos; accepted ones stay only as the published catalogue content an admin made from them, with no link to the person (their submission records are deleted too); no new submission is accepted until consent is given again.
- **Submitting.** `POST /contributions` (role and consent, else 403): an existing bean or a new barcode (never both), the typed `name` and `maker` or an existing `maker_id` instead of a typed maker (never both; the schema refuses both of either pair), the picks (`BeanAttributes`), and the vocabulary version. Up to 3 photos per submission through `POST /contributions/{contribution_id}/photos`, the same presigned upload and the same completion and stripping as label photos (ADR 0016: `POST /label_photos/{photo_id}/complete`). At most 30 submissions per person and UTC day (429). The contributor lists their own submissions (`GET /contributions`: ids, state, time, photo ids, no text) and withdraws a pending one (`DELETE /contributions/{contribution_id}`). A submission starts from a scanned barcode (a known bean's `bean_id`, or the new `barcode`) or from a bag on the shelf (its `bean_id`). Submissions are sent online only; the app does not queue them in the outbox (M8-T24).
- **The two typed fields** are the only new free text (ADR 0060): the product name, at most 80 Unicode code points, and the maker, at most 60, each one line. The server trims the ends, normalises to NFC and **refuses** empty text, text over the limit and any control character (400); it never removes characters and never cuts, so what the admin reviews is exactly what the person sent. Code points, not graphemes or UTF-16 units, are counted, as JSON Schema `maxLength` does; the generated server validation and the app count the same way. This differs from imported Open Food Facts text, which the server cleans and cuts (`backend/src/openfoodfacts/text.ts`): that text has no author to correct it. Admins' typed text on the admin page follows the same rule. The text is never logged.
- **In the app** the two fields live in exactly one file of one new directory, `ios/Cupmark/ContributorText/` (two single-line `TextField`s, nothing else; `scripts/check-no-free-text.sh` allows exactly that file, M8-T23). The typed text is held on screen only while the person edits it and goes only into the body of `POST /contributions`: never into the app's store, the outbox, a log or any file the app writes. The person gets it back only in their own server export (point 8). M8-T23 also writes the `CLAUDE.md` invariant 1 wording.
- **Reachability** (the lint enforces it, `contracts/README.md`): in the app API the typed fields are request-only, in the body of `POST /contributions` alone; no JSON response returns a submission's text, the sender's own included. The one place it comes back is the sender's own CSV export (`GET /export`, the `name` and `maker` columns of the `contribution` rows, point 8). Published text reaches users only as `Bean.curated.name`, `Bean.curated.maker` and `CuratedMaker.name`, marked as response-only text with the source `curated`. In the admin API the typed fields are returned only by the review, maker and entry reads, and taken only by the maker and entry writes.

### 5. Review states

- **Submission** (`contribution_state`): `pending` → `accepted` (an admin saved an entry draft that takes it over: `contribution_id` on `POST /admin/curated_entries`) or `rejected` (`POST /admin/contribution_rejections` with a reason id). Only `pending` can change. A submission the contributor withdraws (or that goes with withdrawn consent) is deleted, so it has no state.
- **Entry**: draft (saved, not published) → published → unpublished (published again later is allowed). Accepting a submission never publishes; publishing is a separate admin step. So nothing from a contributor is seen by others before an admin has checked it (ADR 0060), and an admin can overwrite any field before or after.
- **The queue** has two reads, both oldest first: the submissions (`GET /admin/contributions?state=pending`: contributor code, typed text, picks, photo ids) and the unverified beans users scanned or described (`GET /admin/unverified_beans`: picks, the cached Open Food Facts name and brand shown apart and labelled with their source, and the bean's label photo ids). `GET /admin/photos/{photo_id}` serves the stored, stripped JPEG of a submission's photo, of a label photo of a bean still in review (ADR 0016 keeps these for the admins' private review) or of a curated picture. The page shows text as text, never as markup (M8-T16).
- Audit (new ids in `audit/v3`): subject kinds `curated_maker`, `contribution`; decisions `curated_maker_saved`, `curated_entry_saved`, `curated_entry_published`, `curated_entry_unpublished`, `contribution_rejected`, `contributor_granted`, `contributor_revoked`; reasons `copied_text`, `not_coffee`. An entry's subject is its bean; a role change's subject is the account (`user`, opaque id).

### 6. Pictures

- A curated picture is a **contributor's photo promoted by an admin** (`picture_photo_id` on the entry write), and nothing else. Because a submission's photos are deleted when it is decided (point 8), the admin picks the picture in the same save that accepts the submission. The server copies the stripped photo to a new catalogue image under `catalogue/` (new `image_id`), served by the existing `GET /catalogue_images/{image_id}` like the Open Food Facts copies (ADR 0011). A new picture always gets a new id, so caches never show an old one.
- **One size, made on the phone.** The app scales a contribution photo so its long edge is at most 1600 px before the upload (the system's image APIs; no new dependency). The server keeps that one copy and adds no resizer: at promotion it reads the size from the JPEG header it already parses and refuses a photo with a long edge over 1600 px (409). The app makes any smaller size it needs locally. The proposal's "display and small size" is replaced by this.
- Ordinary users' label photos (ADR 0016) are review material and stay that way: an admin sees them in the queue (point 5) but never promotes them, because their senders gave no consent to publication (the owner left photo uploads as they are, 2026-12-05). The server refuses a label photo as `picture_photo_id` (404).
- An admin who wants to add a picture gives their own app account the role and submits like any contributor. A direct upload on the admin page is not part of this design (a later decision; it would need a presigned upload in the admin API).
- Only front photos of the package, taken by the contributor. Brand or shop images are never used (`docs/design/own-coffee-database-proposal.md`, Licences).

### 7. Updates reach the app

- `CuratedRevision` grows by one with every publish and every unpublish and never goes down. `Bean.curated.revision` carries it while the entry is published.
- **The pull sees it.** Every shelf entry the server answers carries `curated_revision`, the revision of its bean's published entry (absent when there is none), joined at read time. The pull (docs/05, Pull) already reads every page of `/shelf`; it now also re-reads `GET /beans/{bean_id}` for a shelf bean whose `curated_revision` is present while the cached bean has no `curated`, absent while it has one, or higher than the cached `curated.revision`. An equal or lower value changes nothing. This is the third re-read condition beside "not cached" and "not verified"; it does not depend on the per-session or bag-screen reads, which are for catalogue-coffee beans only.
- A changed `image_id` loads the new picture; the person's own name, maker and photo are never touched (M8-T19).
- **Cost.** The server reads the distinct beans of each shelf page with one eventually consistent `BatchGetItem` (at most 100 keys, projected to the revision), about 0.5 read request units per bean. The pull runs on sign-in, on return to the foreground and after every drain that finished an operation (logging a brew is one), so a person has a few to about ten pulls a day. ESTIMATE: 1,000 people with 20 shelf beans and 10 pulls a day are 200,000 bean reads a day, about 3 million read request units a month; at the eu-central-1 on-demand price of USD 0.1525 per million read request units (the list price as known to the author after the November 2024 price cut; not checked online for this ADR, M8-T15 confirms it in docs/06) that is about USD 0.46 a month, and cents at the start size; no fixed fee. Unprocessed keys of a `BatchGetItem` are retried (M8-T9). The pull's extra `GET /beans` calls happen only after a publish or unpublish.

### 8. Account deletion, consent withdrawal, retention and export

Account deletion (ADR 0017, `DELETE /account`) gains, before the sign-in account is deleted:

1. every version of every photo of the caller's submissions (pending or decided) is deleted; a curated picture made from one is a separate catalogue image without a link to the person and stays;
2. every submission of the caller (pending, accepted or rejected, with its typed text) is deleted; what an admin already took into an entry belongs to the catalogue and stays, with no link to the person (entries and catalogue images never store a user id, as verified label photos under D10);
3. the contributor code, role and consent are deleted;
4. the deletion log gets the ids of the deleted submissions and photos (ids only).

Withdrawing consent runs steps 1 and 2 for the caller's pending and rejected submissions and deletes the records of accepted ones as well, so no typed text of the person stays linked to them; what an admin took into an entry stays as catalogue content without a link. Code and role stay (the person may give consent again). Whether consent (Art. 6(1)(a) GDPR) is the right legal basis, given that published content stays after withdrawal, is a question for the lawyer (M8-T29).

**Retention.** Decided submission records expire 90 days after the decision, pending ones 180 days after submission (DynamoDB TTL, no stream reader). Photos are not table items, so they have their own rules:

- the server deletes every version of a submission's photos when an admin decides it (after any promoted copy is made), when it is withdrawn or its consent withdrawn, and with the account (M8-T10 for decisions, M8-T13 for withdrawal and account deletion);
- as a backstop for pending submissions that expire by TTL, contribution photos are stored under their own prefix `contributions/` in the existing photo bucket, with an S3 lifecycle rule that expires them 180 days after the upload and their noncurrent versions 1 day later (M8-T15; lifecycle rules are free, pay-per-use storage only).
- the permissions boundary allows `s3:DeleteObject` and `s3:DeleteObjectVersion` on `cupmark-*-photos-*/contributions/*` (`scripts/aws/cupmark-boundary-policy.json`); without it the deletions above are refused. The owner applies it with `scripts/aws/apply-guardrails.sh --apply` before the deploy that routes the submissions (M8-T15).

So a pending submission and its photos are kept at most 180 days and a decided record 90 days, plus the few days DynamoDB TTL and S3 lifecycle may take. A table backup restored later re-applies the deletion log (D11), and items past their TTL are removed again by TTL.

**Export.** The person's own CSV export (`GET /export`, ADR 0017) holds, since 0.23.0:

- a `contributor` row (at most one, none while the person has no code): `contributor_code`, `contributor` (the role), `publication_consent`, `role_granted_at`, `consent_given_at`;
- a `contribution` row for each kept submission (pending, or decided less than 90 days ago): `contribution_id`, `state`, `created_at`, `vocabulary_version`, `bean_id` or `barcode`, the typed `name` and `maker`, `maker_id`, and the picks (`attributes_process` to `attributes_variety`). `name` and `maker` are written by the quoting rule of the feedback `message`;
- a `contribution_photo` row for each photo still stored: `photo_id` and `contribution_id` (no image bytes).

A curated entry an admin made from a submission is catalogue data and not in the file. The submission route is not enabled in prod before M8-T13's export rows and deletion steps pass their tests.

### 9. App Review (guideline 1.2, user-generated content)

- Pre-moderation: nothing a contributor sends is shown to anyone before an admin publishes it, and only people an admin named can send anything.
- Report: every curated coffee's bag screen has "Report a problem with this entry", which opens the feedback screen with the topic `problem` (ADR 0043); M8-T20 adds it. `FeedbackRequest` has no bean id, so the person names the coffee in their message, which the screen's hint asks for; an optional `bean_id` on feedback is a later contract change if reports turn out hard to match. Admins correct (point 1) or unpublish within a few days.
- Block: an admin revokes the role, which stops new submissions at once; pending ones stay in the queue for rejection.
- Contact: the support address of the app's pages, as today.

### 10. Privacy statement (for the companion pages, en and de)

- **What:** for people who open "Help build the coffee database" in Settings: the contributor code (made when the person first opens it). For people with the contributor role, in addition: the role and its time, the consent and its time, and each submission: the typed name and maker, the picks, up to 3 photos of the package (metadata removed), its time and state.
- **Why:** to build the shared coffee catalogue. Legal basis: consent (Art. 6(1)(a) GDPR), withdrawable at any time in the app.
- **Who sees it:** the admins, who see the code but no name or email. After an admin publishes an entry, its name, maker, picture and properties are shown to every user, without any reference to the contributor.
- **Never shared this way:** ratings, brews, recipes, private notes, own bag names, feedback.
- **Where and how long:** AWS eu-central-1 (invariant 6). Pending submissions and their photos until decided or withdrawn, at most 180 days; photos are deleted when the submission is decided; decided records 90 days; the code, role and consent until the account is deleted; published content stays as catalogue data without a link to the person. Automatic deletion may take a few days after these limits.
- **Deletion and access:** withdrawing consent deletes pending and rejected submissions and their photos, and the records of accepted ones (their published content stays without a link); deleting the account deletes everything linked to the person (point 8). The in-app export includes the code, role, consent and kept submissions with their typed text (point 8).
- **App Privacy answers:** "User Content: Photos or Videos" and "Other User Content", linked to the user, not used for tracking, for contributors only. Changing them in App Store Connect is the owner's step.

### 11. Costs (pay-per-use only)

No new resource type, no fixed fee (invariant 5). Everything runs in the existing API function, table and photo bucket: per-request Lambda and API Gateway, on-demand DynamoDB items with TTL, S3 storage and requests for photos and pictures, one more lifecycle rule. ESTIMATE at the owner's start size (30 to 50 coffees, a few contributors): cents a month for storage (about 100 MB for 1,000 pictures, proposal), plus the refresh reads of point 7 (about USD 0.5 a month at 1,000 active people, cents before); the admin page stays at 0 to 1 EUR a month (ADR 0048).

## Alternatives

- **Text search for curated coffees:** a free-text field for every user; refused by invariant 1.
- **The account id as the contributor code:** tells the admins more than they need and cannot be read out easily.
- **Publishing on accept:** one step fewer, but an admin could not correct a submission before others see it.
- **Promoting ordinary users' label photos:** no consent to publication; not chosen.
- **Curated entries on CoffeeDB beans:** would let an own value override CoffeeDB, which the owner ruled out (ADR 0061).
- **Cleaning and cutting typed text like Open Food Facts text:** the admin would review something other than what the person sent; refusing lets the app show the reason at once.
- **A server-side resizer for pictures:** needs an image library in the Lambda; the phone already has one.
- **A change feed instead of `curated_revision`** (`GET` the beans changed since a time): cheaper reads at large scale, but needs its own index or partition and a fallback after a long absence; not needed at this size.

## Consequences

- Backend: M8-T8 (storage, revision, the text rule above), M8-T9 (reads, `curated_revision` on shelf entries), M8-T10 (admin writes, the unverified-bean queue, photo deletion on decision), M8-T11 (promotion, the 1600 px check), M8-T12 (code, role, consent, the code lookup), M8-T13 (submissions, export rows, withdrawal and account deletion), M8-T14 (browse). Infra: M8-T15 (routes, the `contributions/` lifecycle rule). Admin page: M8-T16 to T18. App: M8-T19 (store and the pull rule of point 7), M8-T20 (precedence, the report entry), M8-T21 to T25.
- `CLAUDE.md` invariant 1 and `scripts/check-no-free-text.sh` change with M8-T23, which adds the app's typed fields (ADR 0060) in `ios/Cupmark/ContributorText/`. The contract lint already allows exactly the two fields in the places above, and fails anywhere else.

## For the owner (cost or account decisions; nothing here is built before the answer)

1. **Running cost** of the curated pictures and contributor data (S3 storage and requests, DynamoDB items, Lambda per request) and of the refresh reads (point 7): pay-per-use, ESTIMATE cents a month at the start size and about USD 0.5 a month at 1,000 active people, no fixed fee. Please confirm, or set a limit (for example a maximum number of pictures).
2. **App Store Connect privacy answers** (point 10) change when the contributor screens ship (M8-T22 to T24): your step.
3. **Lawyer check** of the consent text, the privacy statement, the legal basis (consent, while published content stays after withdrawal) and the use of package photos (D5 is open; M8-T29).

## Open points (lead)

- An optional `bean_id` on feedback for "Report a problem" (point 9), if reports are hard to match.
- A direct picture upload on the admin page (point 6), if submitting through the app is too slow for admins.

## Addendum 2026-12-26: the app keeps the contributor parts out of App Store builds (lead, ADR 0014)

The consent text of point 4 is not checked by the lawyer yet (`docs/design/privacy-lawyer-checklist.md`). As other unchecked texts, it is kept from prod users by the build switch of ADR 0112 point 8 (`LawyerPreviewConsent`): the Settings row "Help build the coffee database" shows only in Debug builds and dev TestFlight builds, so an App Store build never asks for a code, never shows the consent and has no typed field. Removing the gate after the lawyer's answer is a one-line change in `ios/Cupmark/Settings/SettingsScreen.swift`. The pick of a published curated coffee without a barcode (point 3) is not gated: it only shows what an admin published.

## Addendum 2026-12-31: the contributor row is in the store build (ADR 0126)

The lawyer accepted the contributor consent (owner report of 2026-12-26). The build switch is on in every build since ADR 0126, so the Settings row "Help build the coffee database" shows in an App Store build too, to people with the role or the code, as described above.
