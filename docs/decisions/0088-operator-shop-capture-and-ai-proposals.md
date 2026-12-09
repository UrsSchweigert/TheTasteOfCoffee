# 0088 Operator shop capture and AI proposals

- Status: accepted for the capture path (points 1 to 8, including retention); the analysis path (points 9 to 13) is designed and decided but not built or deployed until the capture path has run. The points under "Open for the owner" are not decided.
- Date: 2026-12-09
- Decided by: owner (the request of 2026-12-07; the answers of M11-T2, issue #397, 2026-12-07; the order of work, 2026-12-09); lead (the design below, under ADR 0014)
- Related: ADR 0048 (admin page, audit records, point 9 amended here), ADR 0051 (admin contract, dry run), ADR 0054 (dev deploys), ADR 0060 and 0069 (operator, curated entries, picture rules), ADR 0016 and 0011 (photo upload and metadata strip), ADR 0078 (the coach: Bedrock and the EU inference profile), ADR 0072 (catalogue picture copy)

## Context

The owner asked (2026-12-07) to walk through a shop, photograph many coffee bags in a row on the phone-first admin page, and later press one button so that a Claude model reads the photos and proposes catalogue information for the operator to review. On 2026-12-09 the owner asked to start going out and scanning coffees, so the work is split in two halves with a deliberate gap between them:

- **Capture** (no model, no search, cents of storage): sign in, start a visit, photograph, queue, upload, keep for a limited time.
- **Analysis** (a model reads the photos; cost, EU and review rules): built later, after the walk, on the same stored photos.

The capture half must be useful alone. The owner may stop there.

## Owner's answers (decided, M11-T2, issue #397, 2026-12-07)

1. Money: the costs are acceptable. Our own cap is 15 EUR a month per stage, a hard stop in the code, a warning at 80 percent, and at most 100 photos per run.
2. EU: Claude through Amazon Bedrock, in eu-central-1 or an EU-only route. DeepSeek was offered and declined (it breaks invariants 6 and 7).
3. No web search at first.
4. Packaging only. A photo with a person is deleted and counted and is never shown to app users. Once the lawyer (M8-T29) has said that packaging photos are fine and the operator approves each one, a photo may become the catalogue picture copy of a bag (ADR 0072 server copy). Not before.
5. No typed note.
6. The name and maker read off the pack are shown as text on the operator's review card only.
7. Photos are deleted 30 days after a visit is decided (90 days at the latest); proposals are kept 90 days.

Since then (ADR 0078, 2026-12-08) the owner accepted that a Bedrock call may be processed in other EU regions through an EU inference profile. This ADR uses that rule and no wider one.

## Decision: the capture path (built and deployed first, no model)

1. **Who.** The operator only: the operator pool and authorizer of ADR 0048 and its addendum (M4-T38), on the admin API `cupmark-<stage>-admin-api`. No app route, no app user, no app-pool token (an app token fails the authorizer). The operator id comes from the token only (invariant 3).
2. **A visit.** `POST /admin/visits` takes one closed `shop_kind` id and returns a server-generated `visit_id`. Example ids: `supermarket`, `discounter`, `roaster_shop`, `cafe`, `other`. The final list is the contract-keeper's, in `contracts/` (an `audit/v4` file or the vocabulary), pinned by a test. No typed shop name, no address, no location. The server stores the visit's time.
3. **Photos in a row.** The page opens the phone camera (a file input with `capture`, no media-stream permission and no third-party library) and takes one photo after another. The page resizes each photo on the phone to a long edge of at most 1600 px as JPEG (as the app does for contributions, ADR 0069) and puts it into a queue in the browser (IndexedDB; never `localStorage`; no server state).
4. **Upload.** For each queued photo the page asks `POST /admin/visits/{visit_id}/photos` for an upload target and sends the JPEG straight to S3, then calls `POST /admin/captures/{capture_id}/complete`. The target is a presigned POST like ADR 0016, not a PUT, because only a POST policy can enforce the size range: exact key `uploads/operator/<capture_id>.jpg` (the raw staging prefix of ADR 0016, whose lifecycle deletes the object after 1 day and its noncurrent versions 1 day after that; the bucket's CORS rule for the admin origin allows `POST`), `Content-Type: image/jpeg`, 1 byte to 8 MiB, short expiry. The final key `operator-captures/<visit_id>/<capture_id>.jpg` and the staging key live in the existing photo bucket (`cupmark-<stage>-photos-<account>`): no new bucket. (The backlog text of M4-T39, M11-T3 and M11-T5 says "presigned PUT"; it is corrected to POST in the same change.)
5. **No signal in the shop.** The queue is the source of truth until the server has answered "complete". Photos stay in the browser through a closed tab, a lost connection or a reload; the page retries with a growing pause, keeps its place per capture, and shows counts (queued, uploading, uploaded, failed) with plain words and no error screen. A repeat of `complete` for the same capture is a no-op (retry safe). A queued photo is removed from the browser only after the server confirmed it. If the browser clears its storage, unsent photos are lost; the page says so near the queue count, and the operator keeps the page open until the count reads zero. A service worker may cache the page shell only (the content security policy allows a same-origin worker), never a photo or a token.
6. **Server checks on completion.** The object exists, is a JPEG, is within the size limit; all metadata (EXIF, GPS, maker notes) is stripped with the existing rewriter (`backend/src/images/jpeg.ts`, ADR 0016, D12) and the stripped copy is written as a new object under `operator-captures/<visit_id>/<capture_id>.jpg`; the raw object is never written to that prefix, so no version of an `operator-captures/` key ever holds metadata (test over every version, with a GPS fixture). The raw object stays only in the staging prefix and is gone after about 2 days (1 day, then its noncurrent version 1 day later); an upload that is never completed expires the same way. Only then is the capture stored with state `uploaded`. Anything else is refused.
7. **Reading and deleting.** The operator sees a visit's photos through the admin photo route (ADR 0069 point 5, extended to `operator-captures/`). No app route returns these photos (test over the app routes). `DELETE /admin/captures/{capture_id}` deletes every version of the object (this needs the delete permission of Open item 2); deleting the last capture keeps the visit record. Visits and captures carry ids, state ids, counts and times only.
8. **Retention (owner answer 7).** A photo is deleted 30 days after its visit is fully decided; an S3 lifecycle rule on the prefix `operator-captures/` expires objects 90 days after upload and their noncurrent versions 1 day after that (about 91 days at the latest) as the backstop. The 30-day deletion is done by a scheduled sweep (a small daily function, planned with the analysis tasks; M11-T19 or its own task) that deletes the objects and capture items of visits decided 30 days ago; a TTL on the table item alone does not delete the S3 object, which is why the sweep and the lifecycle both exist. A visit that is never analysed therefore loses its photos after 90 days: the operator analyses a visit within that time or the photos expire. Capture items in the table carry a TTL of 91 days. Audit records keep 24 months (ADR 0048).

## Decision: the analysis path (later, separate tasks, same photos)

9. **One button per visit.** First a dry run (ADR 0051's sibling route): photo count, the per-run cap, the estimated cost range as integers in a closed unit, and whether the month's cap would be exceeded. It starts nothing. Only after the operator confirms (`confirmation_id`) does the server start a job and return a server-generated `run_id`. A run takes at most 100 photos (owner answer 1), a fixed number of model turns per photo, and a deadline; a run over any limit stops and the rest stays unanalysed.
10. **The job proposes, it never publishes.** A model reads each photo and returns, per photo, only: ids from the closed vocabulary (origin, process, roast level and so on), a barcode if one is printed, a closed flag `person_in_photo`, and the name and maker as text (point 12). The result is a proposal: an audit record `mode = proposed`, a reason id, a model and rule version. The operator confirms or rejects it on the page, which writes the `decided` record (ADR 0048 points 3 and 4). Nothing changes in the catalogue until a confirmed proposal is written by the operator's own entry form (M8-T17 path) or the confirmed-proposal write of M11-T9.
11. **Mapping rule (invariants 1 and 2).** Every field of a proposal is a vocabulary id or is dropped. A value that does not fit becomes a vocabulary proposal: a `contracts/` change that the operator reviews and that the contract-keeper makes as a new version; the job never changes the vocabulary and never stores the unknown string in API or app-facing data. Web text is never copied into an entry (ADR 0069); there is no web search at first (owner answer 3).
12. **Name and maker (owner answer 6).** They are read off the pack and shown as text only on the operator's review card, read-only in the response, never stored in an app-facing field, never in the app API, never sent anywhere else. The operator types them into the entry form if the proposal is accepted. They are not stored after the proposal's 90 days. This is why the admin response schema has two read-only free-text fields; the invariant 1 check below covers it.
13. **Model, region, cost.** Claude through Amazon Bedrock, called from a Lambda of the operator side only, with `bedrock:InvokeModel` on the one chosen model, no API key, no SDK other than the AWS SDK, on demand only. The region rule is that of ADR 0078: resources and stored data stay in eu-central-1; the model call goes to eu-central-1 or to an EU-only inference profile; the global profile is never used; if the chosen model is available in neither, the work stops and the owner is asked (checked in M11-T14). Photos are sent to the model and nothing else about the operator or any user is. Bedrock invocation logging stays off (an account setting that the repository never changes). The cap: a month-to-date spend counter in the table per stage, reserved before a call at the worst case and settled after; a job past 15 EUR a month is refused (hard stop), a spend alarm warns at 80 percent. If the model, the budget or the queue fails, the capture stays `uploaded`, the proposal is not written, the operator sees the reason id (`model_unreadable`, `budget_stopped`) and can retry; nothing is lost and nothing is published.

## People and privacy

- The page says before the first photo and on the camera screen: packaging only, no people. Phone cameras can catch a bystander; this is handled in three layers.
- The operator can delete any photo at once from the visit view (point 7); the version history goes with it.
- The analysis job asks the model for the closed flag `person_in_photo` (a face, a body, a name tag or a person's document in the frame). A flagged photo is deleted by the job at once, counted on the run (`person_removed`), and never proposed from. No face is stored, matched, described or analysed beyond that one flag. A model miss is possible: the photos stay private in `operator-captures/` and expire as above, which is why they are never served to the app.
- No GPS or other metadata survives in any stored version (point 6: staging prefix, stripped copy, 1-day lifecycle on the raw object). The visit has no location and no shop name.
- Photos are not published. A catalogue picture still comes only from a contributor's photo (ADR 0069 point 6). Owner answer 4 allows an operator-approved copy of a packaging photo as the picture of a bag only after the lawyer's yes (M8-T29); this ADR builds nothing for it.
- Whether photographing packaging in shops and using it to build a catalogue needs the lawyer is added to the questions of M8-T29 and to `docs/design/privacy-lawyer-checklist.md` (section 3). The capture path publishes nothing, so it does not wait for that answer. Shop photos incidentally showing shelf price tags, staff or customers are the reason for the three layers above; the owner and any helper are told to photograph the pack close and to avoid people.

## Invariant checks

1. **No free text.** The capture path adds no typed control and no string field: the request fields are a closed `shop_kind` id, server-generated ids, state ids and the image body. A photo is not text. No note field exists (owner answer 5; M11-T16 is removed). The analysis adds exactly one narrow case, the name and maker read off the pack: response-only, read-only, operator-only, never an input to any API, never shown to an app user, never in an aggregate, kept at most 90 days, and sent nowhere. That is a new exception of the same kind as ADR 0078's response text; because the owner decided it in answer 6, it is recorded here, and CLAUDE.md invariant 1 is not edited by this ADR: the lead names it there when the analysis is built (open for the owner, below). `scripts/check-no-free-text.sh` must pass and the contract lint allows the two named read-only fields only.
2. **One vocabulary.** The shop kind list and every proposal id come from `contracts/`; unknown values become reviewed vocabulary proposals, never hard-coded lists. A published version is never edited; the audit ids are appended in `audit/v4`.
3. **User id from the token.** The operator id comes from the token; no body, path or query field names an operator or a user.
4. **Aggregates.** Capture and proposals read no aggregate and add none.
5. **Pay per use.** S3 storage and requests, Lambda, DynamoDB on demand, SQS requests (analysis), per-token Bedrock use. No fixed fee. Nothing from the forbidden list.
6. **Region.** All resources and stored data are in eu-central-1. The only departure is the model call's EU inference profile (ADR 0078's rule), and only if the owner's answer 2 and M11-T14 confirm it.
7. **No third-party SDK.** The browser page uses the platform (camera input, IndexedDB, `fetch`, a same-origin worker); the backend uses the AWS SDK only. No analytics, crash or ad code; no search service.
8. **No secrets in the repo.** Nothing new; no API key (IAM).
9. **Existing infrastructure untouched.** Every resource is `cupmark-` named and tagged `project=cupmark`, made by this repo's CDK app; no lookup or import. The photo bucket is this repo's own; the changes to it (CORS for the admin origin, the lifecycle rule, a delete permission on one prefix) are changes to a resource this repo owns, made through CDK and shown in `cdk diff` before a dev deploy (ADR 0054).

## Resources and cost (all `cupmark-` named and tagged `project=cupmark`; ESTIMATES, not measured, prices not checked; replace by the first dev bill)

| Resource | Name | Cost model |
| --- | --- | --- |
| Capture objects | prefix `operator-captures/` of `cupmark-<stage>-photos-<account>` (existing bucket, lifecycle 90 days) | S3 storage and requests |
| Browser upload | CORS on that bucket for the admin hosting's origin only | none |
| Visits, captures, spend counter, proposals | items in the existing on-demand table | per request |
| Capture routes | Lambda `cupmark-<stage>-admin-capture` on the existing admin API `cupmark-<stage>-admin-api` (M11-T10) | per request |
| Analysis queue and worker (later, M11-T19) | `cupmark-<stage>-capture-analysis` SQS queue, its dead-letter queue `cupmark-<stage>-capture-analysis-dlq`, and Lambda `cupmark-<stage>-admin-capture-worker` | per request |
| Model use (later) | Bedrock on demand, one model | per token |
| Spend alarm (later) | one CloudWatch alarm at 80 percent of the cap | about 0.40 USD a month |

Capture: a visit of 60 photos at 0.2 to 0.5 MB is 12 to 30 MB; storage for 90 days is a fraction of a cent, requests a few cents at most. Analysis: per bag, photo only, one small-model call, about 0.003 to 0.02 EUR; one 60-bag visit about 0.2 to 1.2 EUR. With web search the estimate would be 0.05 to 0.30 EUR a bag, but that step is off. The cap of 15 EUR a month bounds the worst case. The admin hosting is 0 to 1 EUR a month (ADR 0048, approved 2026-12-01).

## Audit

Operator writes are audited as ADR 0048 requires, with ids only (visit, capture, run and proposal ids, decision and reason ids; no photo content, no text). `contracts/audit/v3/audit.json` has no visit or capture subject kinds and no capture decision ids, so `audit/v4` is created by the capture contract (M11-T3) with: process `capture`; subject kinds `visit`, `capture`; decision ids `visit_started`, `capture_deleted`. The analysis contract (M11-T4) appends to v4: process `capture_analysis`; decision ids `proposed_catalogue_entry`, `proposed_vocabulary_value`; reason ids `read_from_pack`, `no_barcode_found`, `unknown_value`, `person_in_photo`, `model_unreadable`, `budget_stopped`. Confirming and rejecting a proposal reuse the existing `confirm_proposal` and `reject_proposal` (no `capture_confirmed` or `capture_rejected`). The contract-keeper may adjust names; v1 to v3 stay unchanged. `web_supported` is not added while there is no search.

## Amendment of ADR 0048 point 9

Point 9 allowed no model step and listed limits: the AWS SDK only, a per-run item cap, a monthly ceiling, and input of ids and catalogue strings that no user typed, output a decision id and a reason id only. This ADR allows one model step: reading photos the operator took, for the capture analysis only. The other limits stay: AWS SDK only (invariant 7), a per-run cap (100 photos) and a monthly ceiling with a hard stop (15 EUR), model access switched on by the owner in the console (an owner action), and the output is a proposal that the operator decides. The input is no longer only ids and strings: it is the operator's own photos, which no user typed or took. The output now carries vocabulary ids, a flag and the read-only name and maker. The rules-only bean validation of M4-T41 is unchanged and does not use a model.

## Alternatives rejected

- **A new bucket for captures:** extra resource and policy; a prefix with its own lifecycle and an own IAM scope is enough.
- **Upload from the page straight to the model, no storage:** loses the photos when the model or budget fails, and cannot be retried or reviewed.
- **Native app screen for capture:** needs an iOS build and a Mac run for every change, and the operator page already exists; a phone browser is enough.
- **Typed shop name, note or address:** breaks invariant 1; the closed shop kind answers the question the owner needs.
- **Web search in the first version:** adds a third-party service, a key and cost; declined by the owner (answer 3).
- **DeepSeek or any model maker's direct API:** breaks invariants 6 and 7 (owner declined).
- **On-device recognition in the browser:** large downloads, weaker results, no review trail.
- **Presigned PUT:** cannot limit the size (ADR 0016's reason).
- **Delete the photo when the proposal is decided at once:** the owner chose 30 days after the visit is decided so that a mistake can be re-checked.

## Consequences

- The ADR is the source for M11-T3 to T19. Docs 04 and 05 are updated when each part is built, not now, because no behaviour changes yet.
- The bucket's current guardrail boundary allows no S3 delete (ADR 0016) and ADR 0048 gives the admin Lambdas no photo bucket write. The capture routes need a narrow write and delete permission on the prefix `operator-captures/` only, and the lifecycle rule needs no delete permission of ours. This is a change to a policy in a shared account: it is shown in `cdk diff` and approved before the dev deploy (M11-T17); it is not assumed here.
- The admin hosting's content security policy names the photo bucket's regional endpoint in `connect-src` (M4-T39).
- A privacy policy line is needed only if the lawyer wants one (the photos are not personal data by design, but may catch a person by chance).

## Open for the owner (not decided; recommendation first)

1. **Cost approval of the first deploy** (separate human item, M11-T17): the admin hosting (0 to 1 EUR a month) and capture storage (cents). Nothing is deployed before this yes.
2. **The delete permission** (`s3:DeleteObject` and `s3:DeleteObjectVersion`, which the guardrail boundary does not allow today, ADR 0016) on `operator-captures/` only, a write on `uploads/operator/` and `operator-captures/` for the capture function, and the bucket's CORS rule for `POST` from the admin origin. Without the delete permission the delete route and the 30-day sweep cannot work and only the 90-day lifecycle removes photos. Recommended: yes, narrow, shown in `cdk diff` first.
3. **CLAUDE.md wording** when the analysis is built: (a) name the read-only name and maker text as a response-only exception to invariant 1; (b) invariant 6 now limits the EU inference profile exception to the AI coach (ADR 0078), so using the profile for the capture analysis needs the same wording change ("the AI coach's and the capture analysis's model calls") or a call in eu-central-1 itself. Recommended: yes to both, as for ADR 0078. Until then the ADR does not edit CLAUDE.md and no model is called.
4. **Model access in the AWS console**, the model choice and whether the EU profile is available (M11-T14, a human step; nothing calls a model before it).
5. **The lawyer** (M8-T29): packaging photos in shops, and the later catalogue picture copy.
6. **Prod.** Nothing here is deployed to prod; prod needs its own yes and its own cap.
