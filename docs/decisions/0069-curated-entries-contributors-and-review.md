# 0069 Curated coffee entries, trusted contributors and review: the design

- Date: 2026-12-06
- Status: accepted (lead, ADR 0014) for everything below except the cost points listed for the owner at the end; takes effect with M8-T2 to M8-T7
- Decided by: agent (contract-keeper, under the lead's delegation, ADR 0014). ADR 0060 (owner) decided that the database, the admin page and trusted contributors are built; this ADR settles what ADR 0060 leaves open (task M8-T1).
- Contract: `contracts/openapi.yaml` 0.23.0, `contracts/admin.openapi.yaml` 0.4.0, `contracts/audit/v3/audit.json`

## Context

ADR 0060 leaves open: how a person is named to the admins without email or name, the contributor's consent, what happens on account deletion, App Review rules for user-submitted content, and the order of precedence per field. M8-T0 (`docs/design/m7-review-2026-12-04.md`) found one more gap: a person cannot find a curated coffee that has no barcode. ADR 0061 (addendum of 2026-12-04, owner) puts CoffeeDB before the own database and forbids copying CoffeeDB data into own entries; ADR 0067 keeps CoffeeDB to direct lookup behind a switch. ADR 0058 keeps the person's own name and maker on the phone.

## Decision

### 1. What a curated entry is

- A curated entry is a published layer on a **bean** of the shared catalogue (ADR 0006), not a second kind of record. It adds `Bean.curated` (response only): `name`, `maker_id`, `maker`, an optional `image_id` and a `revision`. Its properties are the bean's `operator_attributes`; nothing new is needed for them.
- **Makers are their own records** (`maker_id`, `name`), so one maker is typed once and many coffees point to it. "Maker" is a name only: no city, website or address (M8-T0).
- An admin writes an entry as a **draft** (`POST /admin/curated_entries`). Nothing of a draft reaches the app. **Publishing** (`POST /admin/curated_publications`, `publish: true`) copies the draft into `Bean.curated` and `operator_attributes`, sets `verified: true` and raises `revision`. Unpublishing removes `Bean.curated` (the bean and the operator's properties stay). Every write is a dry run plus a confirmed write with an audit record (ADR 0048).
- An entry can be made on a bean that exists (scanned or described by users) or on a new bean, with or without a barcode. A barcode can be added to a bean that has none, if no other bean has it. Several admins can edit: a write that changes an existing entry sends `expected_revision`, and a stale one is refused (409).
- **CoffeeDB stays apart** (ADR 0061, 0067): a bean made from a catalogue coffee (`catalogue_coffee`) cannot get a curated entry (the server answers 409). CoffeeDB text is never copied into an entry, and contributors are told so on the consent screen.

### 2. Precedence per field

The app shows, first that exists wins:

| Field | Order |
| --- | --- |
| Name | the person's own name for the bag (ADR 0058) → the CoffeeDB kept name (`catalogue_coffee.name`) → `curated.name` → Open Food Facts `name` → the composed name of the picks (as today) |
| Maker | the person's own maker (ADR 0058) → the CoffeeDB roaster (`roaster`) → `curated.maker` → Open Food Facts `brand` |
| Picture | the person's own package photo of the bag (ADR 0065, 0066) → `curated.image_id` → the Open Food Facts copy (`open_food_facts.image_id`) → the drawn bag |
| Properties | the person's override for the bag (ADR 0052) → `operator_attributes` (published curated values live here) → `picked_attributes` |

- This is the owner's order of ADR 0061 (CoffeeDB before the own database). Because a bean with `catalogue_coffee` never has `curated` (point 1), the two never compete on one bean; the order between them is stated for completeness. The M8-T1 task text listed the curated entry before the CoffeeDB name; that would contradict the owner's addendum, so the owner's order stands.
- Where the person's own maker is shown, the catalogue's maker (curated, CoffeeDB or Open Food Facts, whichever is next) stays visible below it on the bag screen (ADR 0058 addendum).
- The Open Food Facts credit (ODbL) is shown only where Open Food Facts text or its picture is actually shown. A bean whose name, maker and picture all come from elsewhere shows no credit, though `open_food_facts` may still be in the answer.
- A curated name counts as "the bean has a name" for the required-name question of ADR 0058.
- Community numbers and rankings keep reading only `operator_attributes` (unchanged).

### 3. Finding a curated coffee without a barcode (the gap of M8-T0)

- A browse path, no search: `GET /curated_makers` (published makers, A to Z, paged) and `GET /curated_makers/{maker_id}/coffees` (that maker's published coffees as `Bean`s, A to Z by curated name, paged). A typed search would be a new free-text field for every user, which invariant 1 forbids.
- The picked coffee is already a bean, so the app adds the bag with `POST /shelf` and the `bean_id`; no `POST /beans` is needed.
- In the add flow, "No barcode? Find the coffee" (beside "Describe the coffee instead") opens the curated makers. When the CoffeeDB switch is on and `GET /roaster_countries` answers `ok` with countries, the same screen ends with a row to the CoffeeDB roaster countries (the existing pick flow, ADR 0067 addendum M7-T27). With the switch off, only the curated makers show. With neither, the entry is hidden as today. Every list ends with "Describe the coffee instead".
- Lists are small at the start (the owner's 30 to 50 coffees), so no country filter is needed; one can be added later as an optional query with an id, never a typed value.

### 4. The trusted contributor role

- **Code, not identity.** Every account can read its **contributor code** (`GET /contributor`): 10 characters of Crockford base32 (`^[0-9A-HJKMNP-TV-Z]{10}$`), random, made by the server on first read and kept with the account. It is not the account id, so an admin learns nothing else about the person. The person reads it out or sends it to an admin; the admin switches the role on with it (`POST /admin/contributors`). The app shows the code under Settings, "Help build the coffee database".
- **Only an admin sets the role**, on the server; the app only reads it. The user id of every app request still comes from the token (invariant 3).
- **Consent before the first submission.** With the role on, the app shows a one-time consent screen; `PUT /contributor/consent` stores `publication_consent` and its time. It says: what you submit (a name, a maker, picks and photos of the package) may be published to every user after an admin checks it, without your name or code; admins may change or reject it; published content stays after you withdraw or delete your account, without a link to you; your ratings, brews, private notes and own bag names are never shared this way; type from the physical package only, never copy from Open Food Facts, CoffeeDB or shop websites. Withdrawing consent (`false`) is always possible: pending submissions are deleted at once, and no new one is accepted until consent is given again.
- **Submitting.** `POST /contributions` (role and consent, else 403): an existing bean or a new barcode (never both), the typed `name` and `maker` (or an existing `maker_id` instead of a typed maker), the picks (`BeanAttributes`), and the vocabulary version. Up to 3 photos per submission through `POST /contributions/{contribution_id}/photos`, the same presigned upload and the same completion and stripping as label photos (ADR 0016: `POST /label_photos/{photo_id}/complete`). At most 30 submissions per person and UTC day (429). The contributor lists their own submissions (`GET /contributions`: ids, state, time, photo ids, no text) and withdraws a pending one (`DELETE /contributions/{contribution_id}`).
- **The two typed fields** are the only new free text (ADR 0060): the product name, at most 80 Unicode code points, and the maker, at most 60, each one line. The server trims the ends, normalises to NFC and refuses empty text and any control character (400); it never cuts. The app counts code points like the server. They are typed in exactly one place in the app (M8-T6 names the directory and the no-free-text check) and on the admin page. They are never logged.
- **Reachability** (the lint enforces it, `contracts/README.md`): in the app API the typed fields are request-only, in the body of `POST /contributions` alone; no app response returns a submission's text. Published text reaches users only as `Bean.curated.name`, `Bean.curated.maker` and `CuratedMaker.name`, marked as response-only text with the source `curated`. In the admin API the typed fields are returned only by the review, maker and entry reads, and taken only by the maker and entry writes.

### 5. Review states

- **Submission** (`contribution_state`): `pending` → `accepted` (an admin saved an entry draft that takes it over: `contribution_id` on `POST /admin/curated_entries`) or `rejected` (`POST /admin/contribution_rejections` with a reason id). Only `pending` can change. A submission the contributor withdraws (or that goes with withdrawn consent) is deleted, so it has no state.
- **Entry**: draft (saved, not published) → published → unpublished (published again later is allowed). Accepting a submission never publishes; publishing is a separate admin step. So nothing from a contributor is seen by others before an admin has checked it (ADR 0060), and an admin can overwrite any field before or after.
- Admins see the queue oldest first (`GET /admin/contributions?state=pending`), with the contributor code, the typed text, the picks and the photo ids; photos are fetched with `GET /admin/photos/{photo_id}` (JPEG). The page shows text as text, never as markup.
- Audit (new ids in `audit/v3`): subject kinds `curated_maker`, `contribution`; decisions `curated_maker_saved`, `curated_entry_saved`, `curated_entry_published`, `curated_entry_unpublished`, `contribution_rejected`, `contributor_granted`, `contributor_revoked`; reasons `copied_text`, `not_coffee`. An entry's subject is its bean; a role change's subject is the account (`user`, opaque id).

### 6. Pictures

- A curated picture is a **contributor's photo promoted by an admin** (`picture_photo_id` on the entry write). The server makes a new catalogue image from it (new `image_id`, metadata stripped, a display copy with the long edge at most 1600 px), served by the existing `GET /catalogue_images/{image_id}` like the Open Food Facts copies (ADR 0011). A new picture always gets a new id, so caches never show an old one.
- Ordinary users' label photos (ADR 0016) are review material and stay that way: they are never promoted, because their senders gave no consent to publication (the owner left photo uploads as they are, 2026-12-05).
- An admin who wants to add a picture gives their own app account the role and submits like any contributor. A direct upload on the admin page is not part of this design (a later decision; it would need a presigned upload in the admin API).
- Only front photos of the package, taken by the contributor. Brand or shop images are never used (`docs/design/own-coffee-database-proposal.md`, Licences).

### 7. Updates reach the app

`Bean.curated.revision` grows with every publish. The app reads shelf beans as it does today (once per session, ADR 0025 addendum M7-T26, and when a bag screen is shown) and replaces the cached bean when the revision differs; a changed `image_id` loads the new picture.

### 8. Account deletion and consent withdrawal

Account deletion (ADR 0017) gains, before the sign-in account is deleted:

1. pending submissions of the caller are deleted with their photos (every version, as for label photos of unverified beans);
2. decided submission records of the caller are deleted (accepted or rejected); what an admin already took into an entry, and promoted pictures, belong to the catalogue and stay, with no link to the person (entries and catalogue images never store a user id, as verified label photos under D10);
3. the contributor code, role and consent are deleted;
4. the deletion log gets the ids of the deleted submissions and photos (ids only).

Withdrawing consent runs step 1 only. Decided submission records expire 90 days after the decision, pending ones 180 days after submission (table TTL), so the server keeps no submission longer than it needs.

The person's own CSV export (ADR 0017) must include their submissions. That is a further contract change (a new item type with the two typed columns, which the export lint allows only for feedback today); it is made before M8-T3 is done (open point below). Until then the backend does not accept submissions in prod.

### 9. App Review (guideline 1.2, user-generated content)

- Pre-moderation: nothing a contributor sends is shown to anyone before an admin publishes it, and only people an admin named can send anything.
- Report: every curated coffee's bag screen has "Report a problem with this entry", which opens the feedback screen with the topic `problem` (ADR 0043). Admins unpublish within a few days.
- Block: an admin revokes the role, which stops new submissions at once; pending ones stay in the queue for rejection.
- Contact: the support address of the app's pages, as today.

### 10. Privacy statement (for the companion pages, en and de)

- **What:** for people with the contributor role only: the contributor code, the role and its time, the consent and its time, and each submission: the typed name and maker, the picks, up to 3 photos of the package (metadata removed), its time and state.
- **Why:** to build the shared coffee catalogue. Legal basis: consent (Art. 6(1)(a) GDPR), withdrawable at any time in the app.
- **Who sees it:** the admins, who see the code but no name or email. After an admin publishes an entry, its name, maker, picture and properties are shown to every user, without any reference to the contributor.
- **Never shared this way:** ratings, brews, recipes, private notes, own bag names, feedback.
- **Where and how long:** AWS eu-central-1 (invariant 6). Pending submissions until decided or withdrawn, at most 180 days; decided records 90 days; published content stays as catalogue data without a link to the person.
- **Deletion and access:** withdrawing consent deletes pending submissions; deleting the account deletes everything linked to the person (point 8). The export includes the person's submissions (point 8).
- **App Privacy answers:** "User Content: Photos or Videos" and "Other User Content", linked to the user, not used for tracking, for contributors only. Changing them in App Store Connect is the owner's step.

### 11. Costs (pay-per-use only)

No new resource type, no fixed fee (invariant 5). Everything runs in the existing API function, table and photo bucket: per-request Lambda and API Gateway, on-demand DynamoDB items with TTL, S3 storage and requests for photos and pictures. ESTIMATE at the owner's start size (30 to 50 coffees, a few contributors): cents a month (about 100 MB for 1,000 pictures, proposal); the admin page stays at 0 to 1 EUR a month (ADR 0048).

## Alternatives

- **Text search for curated coffees:** a free-text field for every user; refused by invariant 1.
- **The account id as the contributor code:** tells the admins more than they need and cannot be read out easily.
- **Publishing on accept:** one step fewer, but an admin could not correct a submission before others see it.
- **Promoting ordinary users' label photos:** no consent to publication; not chosen.
- **Curated entries on CoffeeDB beans:** would let an own value override CoffeeDB, which the owner ruled out (ADR 0061).

## Consequences

- `CLAUDE.md` invariant 1 and `scripts/check-no-free-text.sh` change with M8-T6, which adds the app's typed fields (ADR 0060). The contract lint already allows exactly the two fields in the places above, and fails anywhere else.
- Backend (M8-T2, T3), admin page (M8-T4) and iOS (M8-T5, T6) follow this contract. The browse path of point 3 needs backend reads and an iOS screen that the coarse M8 tasks do not name yet.

## For the owner (cost or account decisions; nothing here is built before the answer)

1. **Running cost of the curated pictures and the contributor data** (S3 storage and requests, DynamoDB items, Lambda per request): pay-per-use, estimated at cents a month at the start size, no fixed fee. This is within the estimate of the proposal that ADR 0060 accepted; please confirm, or set a limit (for example a maximum number of pictures).
2. **App Store Connect privacy answers** (point 10) change when M8-T6 ships: your step.
3. **Lawyer check** of the consent text, the privacy statement and the use of package photos (D5 is open).

## Open points (lead)

- The export item type for submissions (point 8): a contract change before M8-T3 is done.
- Backlog: the browse path (point 3) and the "Report a problem" entry (point 9) need tasks or must be named in M8-T2, T5 and T6.
