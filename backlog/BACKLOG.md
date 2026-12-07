# Backlog

The work queue for the agent team. `/next-task` takes the first task with `status: todo` whose dependencies are `done`.

Status values: `todo`, `in-progress`, `done`, `blocked`, `needs-mac-verification`.

Owners: `contract-keeper`, `backend-engineer`, `infra-engineer`, `ios-engineer`, `planner`, `human`.

Milestones M0 to M4 are broken into tasks. M5 to M6 are planned with `/plan-milestone` when their turn comes, so the plan can use what was learned before. M7 (CoffeeDB by direct lookup, ADR 0067) is broken into tasks and sits after M6 in this file; the lead may start its unblocked tasks before M5 and M6 (see the M7 header). M12 (early appeal and offers, built dark) and M13 (roaster outreach research) sit at the end of this file.

---

## M0 Foundations

Goal: the repo builds, tests and checks itself; the shared contract exists.

### M0-T1 Vocabulary v1
- status: done
- owner: contract-keeper
- depends: none
- implements: docs/04-specification.md, sections Input model, F2, F3
- acceptance:
  - `contracts/vocabulary/v1/` holds methods, criteria, intensities, water types, milk types, processes, roast levels, bag sizes, price bands, numeric ranges and flavour notes (two levels, about 80 terms, marked `draft` until the owner approves).
  - `contracts/i18n/en.json` and `de.json` have a label for every id; a test fails when one is missing.
  - A JSON Schema validates every vocabulary file; a test runs it.

### M0-T2 OpenAPI skeleton
- status: done
- owner: contract-keeper
- depends: M0-T1
- implements: docs/05-system-design.md, Data model
- acceptance:
  - `contracts/openapi.yaml` defines the routes for barcode lookup, bean create, shelf, brews, recipes, profile, export and delete account.
  - A lint test fails on any string property without `enum`, `pattern` or `format`, and on any number without bounds.

### M0-T3 Backend workspace
- status: done
- owner: backend-engineer
- depends: M0-T2
- acceptance:
  - `backend/` is a strict TypeScript project with Vitest, ESLint and an esbuild bundle script.
  - zod schemas and types are generated from `contracts/`; generation is checked in CI (no drift).
  - A health handler with a passing test exists.

### M0-T4 Infra workspace
- status: done
- owner: infra-engineer
- depends: M0-T3
- acceptance:
  - `infra/` is a CDK v2 app with `dev` and `prod` stages in eu-central-1 that synthesises.
  - An assertion test fails if the template contains a forbidden resource type (see CLAUDE.md, invariant 5).

### M0-T5 Continuous integration
- status: done
- owner: infra-engineer
- depends: M0-T3, M0-T4
- acceptance:
  - `.github/workflows/ci.yml` runs on pull requests: contract tests, backend tests and lint, `cdk synth`, infra tests, `scripts/check-no-free-text.sh`.
  - Third-party actions are pinned; the workflow has read-only permissions.

### M0-T6 iOS project skeleton
- status: done
- owner: ios-engineer
- depends: M0-T1
- acceptance:
  - `ios/` holds an Xcode project (iOS 17, SwiftUI) with app and test targets, a String Catalog with German and English, and the vocabulary bundled and loaded through generated types.
  - A unit test loads every vocabulary file and resolves every label in both languages.
  - A macOS CI job builds and tests the app.

### M0-T7 Accounts and secrets
- status: done (2026-12-01: the deploy role and stack work, deploys run through GitHub OIDC; issue #203 closed on that evidence; the owner stores the `.p8` in Parameter Store when needed for Cognito sign-in: if that is still open, reopen #203)
- owner: human
- depends: none
- acceptance:
  - Apple Developer Program membership active (done, 2026-11-25). App ID `app.cupmark.Cupmark` with Sign in with Apple and the App Store Connect app record created (done, 2026-11-25). Services ID `app.cupmark.signin` and the Sign in with Apple key created (done, 2026-11-25). The owner holds the `.p8`, and stores it in Parameter Store as a SecureString when M1-T2 is deployed.
  - In the shared AWS account (ADR 0009), checked read-only by the owner on 2026-11-25:
    - root MFA is on (done);
    - `CupmarkBoundary` and `CupmarkCfnExecution` match `scripts/aws/*.json` (done);
    - `CDKToolkit-cupmark` is bootstrapped with qualifier `cupmark`, version 34 (done);
    - the GitHub OIDC provider exists, so `reference` is used (done);
    - `CupmarkGitHubDeploy` exists, created by hand (done);
    - `cupmark-github-oidc` (M1-T9) has been deployed once by hand, importing that role (open).
  - Branch protection on `main` requires `ci-ok` (done).
  - Repository secrets set for the Claude GitHub workflow.


### M0-T8 Harden the existing workflows
- status: done
- owner: infra-engineer
- depends: M0-T5
- acceptance:
  - `claude.yml` and `aws-oidc-check.yml` pin every action to a commit SHA with a version comment, set top-level permissions, keep job-level write scopes only where the action needs them, and use `persist-credentials: false`. Both are added to `STRICT_FILES` in `scripts/check-workflows.mjs`.
  - From the M0-T5 review:
    - the version-comment check covers every `uses:` line, not only the first occurrence;
    - the ci.yml concurrency comment, or the push group, matches GitHub's single-pending-run behaviour.
  - A Dependabot config for `github-actions` keeps the pinned SHAs current.


### M0-T9 Harden the iOS checks
- status: done
- owner: ios-engineer
- depends: M0-T6
- acceptance:
  - `scripts/check-ios-strings.mjs` also catches `Text(verbatim:)` with a literal, literals on the line after the call, and literals passed through a variable. Tests show each case failing.
  - The generator renames the milk id `none` to a Swift case that cannot be confused with `Optional.none`, for example `noMilk`, while the raw value stays `none`.
  - `Localizable.xcstrings` entries carry `extractionState: manual`, so Xcode does not mark them stale.
  - The `ios` CI job is skipped on changes that cannot affect the app, and `ci-ok` still passes when it is skipped.


### M0-T10 Licence allowlist in CI
- status: done
- owner: infra-engineer
- depends: M0-T8
- acceptance:
  - A CI step checks every package in the contracts, backend and infra lockfiles against an allowlist of permissive licences, plus the MPL-2.0 dev-only exception from ADR 0008, and fails on anything else, including an unknown licence.
  - A test shows the check failing on a lockfile entry with a GPL or unknown licence.
  - This guards the Dependabot npm updates from M0-T8, which can bring in new transitive dependencies.

### M0-T11 TypeScript 7 for backend and infra
- status: blocked (2026-12-01, lead: the newest `typescript-eslint` (8.74.0) declares the peer range `typescript >=4.8.4 <6.1.0`, so `npm ci` fails with ERESOLVE on TypeScript 7.0.2 (Dependabot PRs #182 and #184, closed unmerged). Do not force it with `--legacy-peer-deps` or an override. Unblock: a `typescript-eslint` release whose peer range allows TypeScript 7; Dependabot opens the PRs again by itself.)
- owner: infra-engineer (backend and infra together, one PR; contracts has its own lockfile, check it too)
- depends: none
- implements: Dependabot review of 2026-12-01 (the minor and patch updates #180, #181 and #183 were merged the same day)
- acceptance:
  - `typescript` is raised to 7.x in `backend/` and `infra/` with `npm ci` clean (no peer overrides), `tsc`, lint, tests and `cdk synth` passing, and the generated-code checks unchanged.
  - Any compiler option or type change that TypeScript 7 requires is listed in the PR, with the strict-mode rules of CLAUDE.md kept (no `any`).
  - The licence allowlist check (M0-T10) passes on the new lockfile.

---

## M1 Personal log, backend

Goal: a signed-in user can store and read their own shelf, brews and recipes through the API, in the dev account.

### M1-T1 Table, buckets and safety properties
- status: done
- owner: infra-engineer
- depends: M0-T4
- implements: docs/05-system-design.md, Data model, Persistence and recovery
- acceptance:
  - The DynamoDB table and both buckets exist in the stack with the properties in the design doc.
  - Assertion tests pin: on-demand billing, PITR, deletion protection, stream enabled, RETAIN, public access blocked, versioning, TLS-only policy.

### M1-T2 Identity and API shell
- status: done
- owner: infra-engineer
- depends: M1-T1, and the Apple items of M0-T7 (done 2026-11-25). The repository secrets in M0-T7 are needed only for M1-T7.
- implements: docs/05-system-design.md, Components, Security
- acceptance:
  - Cognito user pool (Lite plan, Sign in with Apple only) and an HTTP API with JWT authorizer and throttling are in the stack.
  - A test asserts every route except the App Store notifications route has the authorizer.
  - The Cognito domain prefixes are exactly `cupmark-dev` and `cupmark-prod`, and the Apple identity provider uses the Services ID `app.cupmark.signin`. The Sign in with Apple key id is `3WKKAZFM6M`. The Apple Team ID is `2F695PTZC6`. This is configuration, not a secret; the `.p8` private key goes only into a Parameter Store SecureString created by the owner. The owner registered both in Apple's portal with the return URL `https://cupmark-<stage>.auth.eu-central-1.amazoncognito.com/oauth2/idpresponse`. A test pins the prefixes.
  - From the M1-T1 review: the user pool is RETAIN with `DeletionProtection: ACTIVE`, and `AWS::Cognito::UserPool` joins the stateful guard. Losing the pool would orphan every `USER#<sub>` partition.
  - From M1-T8: the API Lambda gets outbound HTTPS to the Open Food Facts image host as well as its API, and `s3:GetObject` and `s3:PutObject` on `catalogue/*` in the photo bucket. infra/README.md notes that the photo bucket also holds catalogue images that never expire.
  - From the M1-T5 review (ADR 0013):
    - the HTTP API uses the `$default` stage, because the router matches on `rawPath`;
    - the API Lambda gets `TABLE_NAME` and `CURSOR_KEY_PARAMETER=/cupmark/<stage>/cursor-key`, plus `ssm:GetParameter` on exactly that parameter ARN;
    - the owner creates the SecureString by hand (at least 32 random bytes, base64), because CloudFormation cannot create a SecureString, and the README gives the exact command. Done for dev and prod on 2026-11-25, together with the Apple key parameters.
  - From the M1-T8 review: the table gets `TimeToLiveSpecification` on a named attribute (`expires_at`), docs/05 names it, and the "no TTL" assertion in `infra/test/data.test.ts` changes accordingly. The API Lambda gets outbound HTTPS to Open Food Facts, with no VPC and no NAT.
  - From the M1-T1 review: a test snapshots the logical ids of the table, the buckets and the pool, so a construct rename that would replace them fails at test time.

### M1-T3 Repository module
- status: done
- owner: backend-engineer
- depends: M0-T3
- implements: docs/05-system-design.md, Data model
- acceptance:
  - One module builds every key format in the data model and exposes typed reads and writes.
  - Tests against DynamoDB Local cover each item type and prove one user cannot address another user's partition.
  - Unverified bean `META` items set the sparse index keys documented in `infra/README.md`: `gsi1pk=REVIEW#UNVERIFIED`, and `gsi1sk=<createdAt>#<beanId>` with `createdAt` always fixed-width UTC (`toISOString()`). Verifying or rejecting a bean removes both.

### M1-T4a Bean catalogue and barcode lookup
- status: done
- owner: backend-engineer
- depends: M1-T3, M1-T8
- implements: docs/04-specification.md, F1
- acceptance:
  - `GET /barcodes/{barcode}` looks up the canonical EAN-13. `POST /beans` creates an unverified bean from pick-list attributes (including origin, species and variety from vocabulary v2), with the source tagged per field. `GET /beans/{bean_id}` returns it. All three follow the contract.
  - Tests cover known, unknown and malformed barcodes, and a bad check digit.
  - `createBean` can throw `WriteConflictError`, so the route retries it like the other writes. Operator verify and reject also use `rethrowConflict` (from the M1-T5 review).
  - Rejecting a bean frees its barcode: the `BARCODE#` pointer is removed in the same write, so the next scan can submit a fresh entry. The rejected bean stays recorded for the operator (owner decision, 2026-11-25).
  - `POST /beans` with `open_food_facts_confirmed` returns 409 until M1-T4b provides the cache.

### M1-T11 Rejected beans on shelves; catalogue contract wording
- status: done
- owner: contract-keeper, then backend-engineer
- depends: M1-T4a
- implements: follow-ups from the M1-T4a review; decided by the lead under ADR 0014
- acceptance:
  - Creating or replacing a shelf entry with a rejected bean answers 404 (`BeanNotFoundError`). The condition is `status <> rejected`, in the same transaction. Shelf entries that already reference a bean rejected later keep working. Unit and DynamoDB Local tests cover both cases.
  - `contracts/openapi.yaml`: `NotFound` no longer says "in the caller's partition" for the shared catalogue routes (it also covers a rejected bean), and `BadRequest` mentions a bad barcode check digit. No schema change.

### M1-T4b Server-side Open Food Facts lookup
- status: done
- owner: backend-engineer
- depends: M1-T4a
- implements: docs/decisions/0005, docs/05 Barcode lookup
- acceptance:
  - `GET /barcodes/{barcode}/open_food_facts` fetches with User-Agent `Cupmark/<version> (<contact>)`, with the contact taken from a Lambda environment variable, never Secrets Manager.
  - Results are cached in `BARCODE#<ean>`/`OFF`, and a miss expires by TTL (`expires_at`). A per-user daily cap in `USER#<id>`/`LOOKUPS#<date>` returns 429, and the route returns 409 or 503 as the contract says. Whether a 409 or 400 counts against the cap is decided, and docs/05 matches it. Repository keys exist for both items.
  - Name and brand are trimmed and cut in code points, and never logged.
  - `POST /beans` with `open_food_facts_confirmed` copies from the cache, and returns 409 when there is no cached hit.
  - Tests use a stubbed HTTP client; no test calls Open Food Facts.

### M1-T4c Open Food Facts image copy
- status: done
- owner: backend-engineer
- depends: M1-T4b
- implements: docs/decisions/0011, D12
- acceptance:
  - The server follows only an Open Food Facts image-host URL for the same canonical EAN-13. It copies the image once to `catalogue/<image_id>.jpg` in the photo bucket: JPEG only, size-limited, all metadata stripped. If the copy fails, the hit is cached without an image.
  - `GET /catalogue_images/{image_id}` serves the bytes with `X-Content-Type-Options: nosniff` and long-lived caching, under the Lambda response limit.
  - Any metadata-stripping dependency has a permissive licence and passes the licence check.

### M1-T4d Label photo upload
- status: done
- owner: backend-engineer
- depends: M1-T4a
- implements: docs/04-specification.md, F1; D10 to D12
- acceptance:
  - A presigned upload URL for a label photo, limited in size and content type.
  - The uploader of each photo is recorded, so account deletion (M1-T6) can find that user's photos. Metadata is stripped before the photo is stored for review or shown (D12).
  - A contract change, if one is needed, goes to contract-keeper first.

### M1-T5 Shelf, brew and recipe routes
- status: done
- owner: backend-engineer
- depends: M1-T3, M0-T2
- implements: docs/04-specification.md, F2, F3
- acceptance:
  - Create, list, update and delete for shelf entries, brews with ratings, and recipes.
  - Every field is validated against the vocabulary version sent with the request; unknown properties are rejected.
  - Tests cover range limits, half-step scores and the five-note maximum. The method-dependent rule hook exists and is tested, but holds no rules until the spec defines them (D13). Acceptance reworded by the owner on 2026-11-25.

### M1-T6 Profile, consent, export and deletion
- status: done
- owner: backend-engineer
- depends: M1-T5
- implements: docs/05-system-design.md, Security; docs/07-open-questions.md D1, D2
- acceptance:
  - Profile holds consent and locale; export returns all of a user's items as CSV; delete removes the whole user partition and the label photos.
  - From M1-T4b: the user partition also holds `LOOKUPS#<day>` counters (the daily Open Food Facts lookup cap). Deletion removes them with the partition. Export leaves them out: they are rate-limit state, not the user's data.
  - From M1-T4d (ADR 0016, D10): export lists `PHOTO#` items (photo id and bean id). Deletion removes `PHOTO#`, `PHOTO_PENDING#`, `BEANPHOTOS#` and `PHOTO_UPLOADS#`. For photos of unverified beans, it also removes the bean-side `PHOTO#` item and every version of `labels/<id>.jpg` and `uploads/<id>.jpg`. See backend/README.md.
  - Tests prove nothing of the user remains after deletion.
  - From the M1-T2 review: deleting the account also deletes the Cognito user (`cognito-idp:AdminDeleteUser` on the stage pool). That needs a boundary change, and the owner re-applies the guardrails.
  - Deleting photos removes every object version, not just adding a delete marker, and a test asserts no version remains (see D10).
  - The boundary policy lacks `s3:DeleteObject`, `s3:DeleteObjectVersion` and `s3:ListBucketVersions` on the photo bucket. The policy change goes into `scripts/aws/`, and the owner re-applies it before deploy.

### M1-T7 Deploy pipeline to dev
- status: done (the owner approved and ran the first dev deploy on 2026-11-26; `cupmark-dev-core` is up, `GET /health` answers 200 and `scripts/smoke/post-deploy-checks.sh dev` passes; infra/README.md, "If the first deploy fails", records what the first deploy taught)
- owner: infra-engineer
- depends: M1-T2, M0-T5, M1-T9
- needs: human (approve the first deployment)
- acceptance:
  - A workflow deploys to dev through OIDC on merge to `main`, and to prod only through a manually approved environment.
  - From M1-T9 review (ADR 0018): the deploy jobs declare the GitHub environments `dev` and `prod` (the role `CupmarkGitHubDeploy` trusts only `environment:dev` and `environment:prod`; both environments are limited to `main`). The prod job requires the owner's approval (required reviewer on `prod`). The stage stacks are named explicitly (`-c stage=<stage>`, `cupmark-<stage>-core`), never `--all`. `scripts/check-workflows.mjs` fails a job that runs `configure-aws-credentials` without the literal environment `dev` or `prod`; the deploy workflow is added to its strict files.
  - A smoke test calls the health route after deploy.
  - From M1-T4b: the API function gets `OFF_CONTACT` (the operator's mailbox, as a plain environment variable) and optionally `OFF_LOOKUP_CAP`. Without them, uncached Open Food Facts lookups answer 503.
  - From M1-T4b review: after the first deploy to dev, look up one known barcode and one unknown one, and check that the answers match the response shape the client expects (`status`, `product.product_name`, `product.brands`). A shape mismatch answers 503 and caches nothing.
  - From M1-T4c review: in the same check, a known barcode with a front image must return `image_id`, and `GET /catalogue_images/{image_id}` must serve it. A hit is never overwritten, so a missing or wrong `PHOTO_BUCKET` would leave every new hit without an image for good.
  - From M1-T4d: in the same check, call `POST /beans/{bean_id}/label_photos` for an unverified bean, upload a small JPEG to the presigned POST and complete it. The presigner is bundled (3.1177.0) and signs with the runtime's S3 client, so a 500 here would point to version skew.
  - From M1-T9 review: add `.github/workflows/<deploy>.yml` to `STRICT_FILES` in `scripts/check-workflows.mjs`, so the environment rule fails the build there. Add the provider audience check (`ClientIDList` contains `sts.amazonaws.com`) to `scripts/aws/check-github-deploy-role.sh`.

### M1-T8 Contract update for D7 to D9
- status: done
- owner: contract-keeper
- depends: M0-T3
- implements: docs/decisions/0005, 0006, 0007
- acceptance:
  - Vocabulary v2 adds `origins` and `varieties` (with `other` and `unknown`, labels in en and de), follows the publishing steps in `contracts/README.md`, and is locked. v1 is unchanged.
  - `contracts/openapi.yaml`:
    - bean requests take origin and variety from v2;
    - bean responses carry the Open Food Facts name, brand and image reference as response-only, length-limited fields with their source;
    - `GET /health` is declared with `security: []`.
  - The OpenAPI lint allows response-only Open Food Facts text and the one health route as explicit, documented exceptions. Any other text field or route without the bearer token still fails, and tests prove both.
  - docs/05 Barcode lookup describes the server-side lookup (User-Agent, catalogue cache, per-user cap), and docs/04 F1 step 3 matches it.
  - The backend regenerates its schemas, and the no-drift check passes.
  - Status: done on 2026-11-25 in two parts. Part 1: D7 and D9, plus draft v2. Part 2: v2 published and locked with the owner's ADR 0011 amendments; origin, species and variety bound in the contract; Open Food Facts images referenced by `image_id`; health route and raw-body lint hardened; backend and iOS on v2.

### M1-T9 GitHub OIDC deploy stack and IAM policy guards
- status: done
- owner: infra-engineer
- depends: M0-T4
- implements: docs/decisions/0009
- acceptance:
  - A separate stack `cupmark-github-oidc` creates the role `CupmarkGitHubDeploy`, which GitHub Actions in this repository may assume, and the prod stage only from `main`. The role may assume only the `cdk-cupmark-*` bootstrap roles.
  - The context flag `cupmark:githubOidcProvider` is `create` or `reference`, and the committed default is `reference`, because the provider already exists in the shared account. With `create`, the stack makes the provider for `token.actions.githubusercontent.com`. With `reference`, it trusts the existing provider by ARN and never modifies it. Tests cover both modes.
  - The role `CupmarkGitHubDeploy` already exists (created by hand on 2026-11-25). Its trust is the existing provider, `aud` `sts.amazonaws.com`, and `sub` set to this repository's `environment:dev` and `ref:refs/heads/main`. Its inline policy `AssumeCdkBootstrapRoles` allows `sts:AssumeRole` on the four `cdk-cupmark-*` roles. It has no boundary and no tags.
    - The stack defines this role so that it matches what exists, and it is imported with `cdk import` and a resource mapping file. This is the owner's preferred option, because it keeps the role ARN.
    - The README documents the import. Any drift the import would cause, such as adding the boundary or tags, is listed for the owner before the deploy. Deleting the role instead needs the owner. The stack never creates a second role under another name. A test pins the role name and its trust policy.
  - `scripts/aws/apply-guardrails.sh` step 3 (`put-role-policy` on `CupmarkGitHubDeploy`) is reconciled with ADR 0009, because the stack owns the role and the script must no longer write its policy.
  - The stack deploys with the caller's credentials, not through `CupmarkCfnExecution`. The README gives the one-time manual deploy steps, including how to check whether a provider or a role named `CupmarkGitHubDeploy` already exists.
  - The guards add the M0-T4 review findings: IAM policies with `*` actions or resources, or with ARNs outside `cupmark-`, fail, and so do stateful resources without RETAIN. Tests show each guard failing.


### M1-T10 Block changing the bean of a shelf entry that has brews
- status: done
- owner: contract-keeper, then backend-engineer
- depends: M1-T5
- implements: docs/07-open-questions.md D14
- acceptance:
  - `contracts/openapi.yaml`: `PUT /shelf/{shelf_entry_id}` documents a 409 response when `bean_id` would change while brews reference the entry. The lint and drift tests pass.
  - The backend replaces the entry conditionally, so a `bean_id` change fails when `brewCount` > 0 and the API answers 409 with no body. Any other change, and a `bean_id` change with no brews, still succeeds.
  - Unit and DynamoDB Local tests cover both cases, plus the race with a concurrent brew create.

---

## M2 Personal log, iOS

Goal: scan, shelf, brew, rate and personal statistics work offline and sync.

Scope: Sign in with Apple, barcode scanner, Open Food Facts lookup, pick-list bean entry with label photo, shelf, brew form per method, timer, rating screen, recipes and one-tap repeat, local store and sync outbox, personal statistics, CSV export, account deletion, onboarding with consent, accessibility pass.

Planning notes (planned 2026-11-25):

- **Order.** Contract and backend first (M2-T2 to M2-T5), then CI (M2-T6), then iOS. The iOS tasks follow the vertical slice sign in (T11), scan and lookup (T13, T14), store and sync (T15 to T17), shelf (T18), brew (T19), rate (T20). Everything else builds on that slice.
- **Backend gaps.** The only contract and backend change M2 needs is D13 (M2-T2 to M2-T5). The app needs no review-queue listing route: the review queue belongs to the operator (D3, M5 CLI), and the app reads its own unverified beans with `GET /beans/{bean_id}`, which carries `verified`. Paging already exists on `/shelf`, `/brews` and `/recipes` (`cursor`, `limit` up to 100), and that is enough for a full pull. Possible additions are listed in the M2 plan report and are not in this backlog.
- **Mac verification.** The CI job `ios` (macos-15, Xcode 16.4, iOS Simulator, signing off) builds the `Cupmark` scheme and runs its tests: `CupmarkTests`, plus `CupmarkUITests` from M2-T33. On a pull request it runs only when a path under `ios/`, `contracts/vocabulary/` or `contracts/i18n/` changes, or `scripts/generate-ios-vocabulary.mjs`, `scripts/check-ios-strings.mjs` or `ci.yml`. From M2-T6 on, `contracts/openapi.yaml` and `scripts/generate-ios-api.mjs` trigger it as well. Every iOS task below proves its acceptance with tests in that scheme, so it can end `done` when `ci-ok` passes with `ios` = success. The exceptions are the parts no simulator can check: the real sign-in (M2-T11), Xcode Cloud and TestFlight (M2-T12), the camera scanner (M2-T13), camera capture (M2-T23) and the real S3 upload (M2-T24). Those tasks end `needs-mac-verification` until the owner's checks in M2-T12 or M2-T34 pass.
- **ADRs due in M2.** They are taken by the lead under ADR 0014 and none of them adds cloud cost: the local-only log (T1), D13 (T2), the Swift API generator (T7), the build stage (T9), Xcode Cloud (T12), the sync rules (T16), the personal statistics set (T28), and deletion when the token cannot be refreshed (T31).

### M2-T1 Decide: optional local-only log without sign-in
- status: done (ADR 0020, D16: not in M2; sign-in required)
- owner: planner (the lead decides under ADR 0014)
- depends: none
- implements: docs/03-project-brief.md, In scope ("Sign in with Apple only"); docs/04-specification.md, Input model ("Identity comes from Sign in with Apple"); raised by the owner earlier
- acceptance:
  - An ADR records the lead's decision as "decided by: lead (ADR 0014)", and docs/07 gets an answered row for it (next free id, D16).
  - Cloud cost: none. A local-only log keeps everything on the device and calls no route. The ADR states this and also what follows from it. Every route except `GET /health` needs a token, so without sign-in there is no barcode lookup, no Open Food Facts hit, no catalogue bean, no label photo, no CSV export through the API, and no sync or backup.
  - The ADR answers these questions:
    - Is a local-only mode offered at all?
    - If so, what works without sign-in? At most: pick-list beans kept on the device, shelf, brew, timer, rating, recipes and statistics.
    - What happens on a later sign-in? Either the local items are uploaded (their pick-list beans then become new unverified beans) or they stay apart.
    - Consent stays opt-in (D1).
  - The lead's default, if nothing else is decided before M2-T15 starts: sign-in is required, as docs/03 says, and local-only is a later addition. If the answer is yes, the planner adds the tasks, and M2-T15 (the store keyed by account) and M2-T29 (onboarding) change before they start.

### M2-T2 Vocabulary v3 draft: method-dependent brew fields, grinders and grind setting (D13)
- status: done
- owner: contract-keeper
- depends: none
- implements: docs/04-specification.md, F2 (Grinder, Grind setting, "Fields depend on the method"); docs/07-open-questions.md D13; ADR 0004
- acceptance:
  - The lead records the D13 decision under ADR 0014 in this pull request: an ADR, and the D13 row in docs/07 answered. The recommended default below is the starting point.
  - `contracts/vocabulary/v3/` is copied from v2, with `"version": 3` and `"status": "draft"`. v1, v2 and their locks are unchanged, and the lock test passes.
  - v3 adds:
    - a `grinders` list. Each entry names its own scale (a range `{ minimum, maximum, multipleOf }`) or none. It includes `pre_ground` (no scale) and, as recommended, `other` (no scale).
    - the method field rules: for each brew field that only some methods allow, the methods that allow it.
  - Both use a shape that `contracts/README.md`, "File shapes", allows. If a new attribute shape is needed, the README, the schemas, `lib/vocabulary.mjs` and their tests are extended, as was done for `country` (ADR 0011).
  - Every new id has a label in `en.json` and `de.json`, and the existing missing-label test covers them.
  - New tests:
    - every rule names a known method and a known `BrewParameters` field (never `method`);
    - every grinder scale sits on its step, and the step is exact in binary floating point (ADR 0004);
    - `pre_ground` and `other` have no scale.
  - `vocabulary/CHANGELOG.md` has a v3 (draft) entry. `openapi.yaml` does not change yet, because a draft is not in the API.
  - Recommended default (from F2; the lead may change it). A field not allowed for a method must be absent, and the server answers 400 (M2-T5):
    - `water_temp_special` (`cold`): `cold_brew` only. `cold_brew` does not allow `water_temp_c`, because its range starts at 80 °C.
    - `water_temp_c`: every method except `cold_brew`, `moka_pot` and `cezve`. On the stove the water heats in the pot, so a set temperature means nothing, and it would skew the temperature ranges of top recipes (F4).
    - `grinder` and `grind_setting`: every method except `fully_automatic`, because its grinder is built in and F2 lists no machine models. `grind_normalised` stays allowed with every method, so a fully automatic brew still records coarseness.
    - `grind_setting` needs a `grinder` that has a scale, and must lie on that grinder's scale. It is absent for `pre_ground` and `other`.
    - `dose_dg`, `water_g`, `brew_time_s`, `water_type` and `milk`: every method. For `espresso`, the app labels `water_g` "yield" (F2: "Water or yield"); that is an app string, not a rule.
    - Grinders: a curated list of common home hand and electric grinders, each with the numbers on its own dial as its scale, in steps of 1 or 0.5. The contract-keeper proposes the list, and the owner approves it when v3 is published (M2-T4).

### M2-T3 Swift vocabulary generator: grinders and method field rules
- status: done (verified by the macOS `ios` job in its pull request; the v3 Swift output is first compiled at M2-T4)
- owner: ios-engineer
- depends: M2-T2
- implements: docs/04-specification.md, F2; CLAUDE.md invariant 2; ios/README.md, Vocabulary
- acceptance:
  - From the M2-T2 review: the generator today throws on v3 (`grinders.<id>.scale is neither a scalar nor an id list`) and would turn `field_rules` into Bool constants. Handle both explicitly: `Vocabulary.Grinder` with an optional `scale`, and a typed method-rules table. The Swift `VocabularyStore` would record scales under index paths such as `brew.grinders.0.scale`; the app reads scales through the generated types only. Reuse `ENTRY_RANGES`, `SCALED_FIELDS` and `isExactStep` from `contracts/lib/vocabulary.mjs`.
  - `scripts/generate-ios-vocabulary.mjs` emits:
    - `Vocabulary.Grinder` with a typed `scale: VocabularyRange?`;
    - the method field rules as a typed lookup, for example `Vocabulary.Method.allows(_: Vocabulary.BrewField) -> Bool`.
  - Both are read from the vocabulary files. No list is written in the script.
  - `scripts/ios-scripts.test.mjs` runs the generator on the v3 draft. The tests fail on a rule that names an unknown method or field, and on a scale off its step.
  - The output for the bundled v2 is unchanged (`--check` passes). The app keeps bundling v2 until M2-T4.
  - Mac: the script tests run on Linux, and the `ios` job runs because the generator changed.

### M2-T4 Publish vocabulary v3 and follow it in the API
- status: done (merged in #68; the v3 Swift and the pbxproj folder reference compiled and passed in the macOS `ios` job)
- owner: contract-keeper
- needs: human (the owner approves the v3 draft, in particular the grinder list and the method field rules; contracts/README.md, Publishing a version, step 3)
- depends: M2-T2, M2-T3
- implements: contracts/README.md, Publishing a version; docs/04-specification.md, F2; ADR 0004
- acceptance:
  - From M2-T22 (lead, ADR 0014): v2 does not offer `other` and `unknown` in every bean list (roast levels have neither, processes lack `unknown`, species lack `other`). The app treats "Not set" as unknown, which is enough. When reviewing the v3 draft, decide whether processes gain `unknown` and species gain `other` for consistency; roast level stays a scale without either.
  - From the M2-T2 review, for the owner's check before publishing: the uncertain scales in the CHANGELOG; the three grinders without a scale (Fellow Ode Gen 2, Fellow Opus, Eureka Mignon); a 0.5 step for `df64`; the `sage_` ids (the EU brand name, permanent once published). Also make `checkFieldRules` run for every version from 3 on, and share one exact-step helper between `lib/vocabulary.mjs` and `lib/openapi.mjs`.
  - After the owner approves, every v3 file is set to `published`, and `npm run lock -- 3` writes `v3.lock.json`.
  - `openapi.yaml` 0.6.0 adds:
    - a `Grinder` enum (`x-vocabulary: grinders`);
    - optional `grinder` and `grind_setting` in `BrewParameters`. `grind_setting` is bounded by the widest grinder scale, with a step that is exact or scaled per ADR 0004, and has `dependentRequired: { grind_setting: [grinder] }`;
    - the v3 rules in the `BrewParameters` description, replacing "not defined in vocabulary v1 yet";
    - `VocabularyVersion.maximum: 3`;
    - the export columns `grinder` and `grind_setting` in `x-csv-columns`, the description list and the table. The lint keeps all three in step.
  - The lint and drift tests pass. Tests that used 3 as an unpublished version now use 4.
  - `backend/` is regenerated (`npm run check:generated` passes). Rules and export are M2-T5, but any minimal backend change needed to keep its tests green goes in this pull request.
  - The Xcode folder reference moves to `vocabulary/v3`, and `Generated/Vocabulary.swift` is regenerated (`--check` passes). The `ios` job passes.

### M2-T5 Backend: method field rules and grinder scales from v3
- status: done (rules read from the generated v3 data; backend tests pass; the backend CI job is the final check)
- owner: backend-engineer
- depends: M2-T4
- implements: docs/04-specification.md, F2; docs/07 D13; the M1-T5 rule hook (`backend/src/vocabulary/method-rules.ts`)
- acceptance:
  - `methodRulesFor(3)` reads the rules from `src/generated/vocabulary.ts`, and no list is written in the backend. Versions 1 and 2 still have no rules, so existing brews and recipes stay valid.
  - `POST` and `PUT` on `/brews` and `/recipes` answer 400 for:
    - a field the method does not allow under v3;
    - `grind_setting` outside the grinder's own scale or off its step;
    - `grind_setting` with a grinder that has no scale;
    - `grinder` with `vocabulary_version` 1 or 2.
  - Unit tests cover every rule with an allowed and a disallowed method.
  - `GET /export` writes `grinder` and `grind_setting`. The export test pins the header against the contract.

### M2-T6 CI: run the ios job when the API contract changes
- status: done
- owner: infra-engineer
- depends: none
- implements: CLAUDE.md, Definition of done; M0-T9 (path filter)
- acceptance:
  - `IOS_PATHS` in `.github/workflows/ci.yml` gains `contracts/openapi.yaml` and `scripts/generate-ios-api.mjs`, the Swift API generator of M2-T7. Without them, a contract change that the app is generated from would skip the `ios` job.
  - A test in `scripts/check-workflows.test.mjs` fails if `IOS_PATHS` lacks any of the paths the iOS generators read.
  - ios/README.md, "Build and test", lists the new paths.

### M2-T7 Swift API types generated from the contract
- status: done (built and tested by the macOS `ios` job in its pull request; merged only with that job green)
- owner: ios-engineer
- depends: M2-T6
- implements: docs/05-system-design.md, Components (client); CLAUDE.md invariant 2 and Style; ADR 0004
- acceptance:
  - From M2-T6: the test `IOS_PATHS covers every path the iOS generators read` follows the generator's imports. If `scripts/generate-ios-api.mjs` imports `contracts/lib/openapi.mjs`, add it to `IOS_PATHS` in `.github/workflows/ci.yml` and to ios/README.md in the same pull request.
  - From the M2-T6 review: every iOS generator, and every module it imports, exports each path it reads as a `*_DIR` or `*_FILE` constant; literal paths are not detected by the coverage test.
  - An ADR (lead, ADR 0014) records the choice.
    - Chosen: an in-repo Node generator, `scripts/generate-ios-api.mjs`, writes `ios/Cupmark/Generated/API.swift` from `contracts/openapi.yaml`. It needs no Swift package and runs on Linux, like the vocabulary generator.
    - Rejected: Apple's swift-openapi-generator, because it adds Swift packages and a package fetch to CI against the README's "no third-party packages".
  - The generated file holds:
    - Codable types for every request and response schema the app uses;
    - `x-vocabulary` enums mapped to the existing `Vocabulary.*` types, so no list exists twice;
    - `dose_dg` as an integer with a grams helper;
    - `CalendarDate` as a day without a time zone, and timestamps as RFC 3339 with fractional seconds;
    - the water temperature as one enum, so `water_temp_c` and `water_temp_special` cannot both be set.
  - The contracts CI job runs `node scripts/generate-ios-api.mjs --check`, which fails on drift. Script tests are in `scripts/ios-scripts.test.mjs`.
  - XCTests:
    - a JSON round trip for every generated type;
    - 18.5 g encodes as `dose_dg` 185;
    - no unknown property is ever encoded;
    - a response item with an id that the bundled vocabulary does not know fails to decode as that item only, never as a trap.
  - Mac: the `ios` job.

### M2-T8 API client
- status: done (verified by the macOS `ios` job in its pull request)
- owner: ios-engineer
- depends: M2-T7
- implements: contracts/openapi.yaml 0.5.0 (0.6.0 after M2-T4); docs/05-system-design.md, Security
- acceptance:
  - From the M2-T7 review: cache the `ISO8601DateFormatter`s used by `API.Timestamp` (one per format), and add a script test that `generate-ios-api.mjs --check` exits 1 on a stale file.
  - `APIClient` (async/await, URLSession, no packages) has one method per operation the app uses. The base URL is injected; M2-T9 provides it.
  - Every call sends the bearer token from a `TokenProvider`. No call puts a user id in a path, query or body (invariant 3).
  - Each route's documented statuses (400, 401, 404, 409, 429, 503, 5xx) map to typed errors. Error bodies are not parsed, and no response body is logged, so Open Food Facts text is never logged (docs/05).
  - On a 401 the client asks the token provider to refresh once and retries once.
  - A paging helper follows `next_cursor` with `limit=100` until it is absent.
  - `GET /catalogue_images/{image_id}` is loaded with the token, not through `AsyncImage`, and cached on disk by id (the image is immutable).
  - Tests use a `URLProtocol` stub. They check each route's method, path, headers and body; every listed status; refresh and retry once; and paging over three pages.
  - Mac: the `ios` job.

### M2-T9 Stage configuration
- status: done (built and tested by the macOS `ios` job in #57)
- owner: ios-engineer
- depends: M2-T8
- implements: docs/05-system-design.md, Components, Security; infra/src/identity.ts (`cupmark://auth`, `cupmark://signout`); infra/README.md (stack outputs)
- acceptance:
  - `ios/Config/Dev.xcconfig` and `Prod.xcconfig` set:
    - the hosted domain `https://cupmark-<stage>.auth.eu-central-1.amazoncognito.com`;
    - the app client id;
    - the API URL;
    - the redirect `cupmark://auth` and the sign-out URL `cupmark://signout`.
  - The values reach the app through Info.plist keys and are read into a typed `StageConfig`. They are not secrets: the app client is public and has no secret (infra/src/identity.ts). Until M2-T10 they are placeholders.
  - An ADR (lead, ADR 0014) records that Debug builds and the TestFlight builds of M2 use dev, until prod is deployed in M6.
  - Missing or malformed values, or any region other than eu-central-1 (invariant 6), show a "not configured" screen and never crash. Tests cover valid, missing, malformed and wrong-region values.
  - Mac: the `ios` job.

### M2-T10 Dev stage values in the app
- status: done (merged in #77; the `ios` job runs `StageConfigTests` against the built app with the dev values)
- owner: ios-engineer
- needs: human (after the first dev deploy, the owner reads the outputs `AppClientId`, `ApiUrl` and `HostedDomain` of `cupmark-dev-core` and posts them on the task's issue)
- depends: M1-T7, M2-T9
- implements: infra/README.md, stack outputs
- acceptance:
  - `Config/Dev.xcconfig` holds the owner's values, and the `StageConfig` tests accept them.
  - Nothing else changes. The values are configuration, not secrets (invariant 8 holds).

### M2-T11 Sign in with Apple through the Cognito hosted UI with PKCE
- status: done (unit tests in #58; the real sign-in against dev passed on a device in M2-T34)
- owner: ios-engineer
- depends: M2-T8, M2-T9
- implements: docs/03-project-brief.md (Sign in with Apple only); docs/05-system-design.md, Security (60-minute access tokens, refresh token in the Keychain); infra/src/identity.ts (public client, `openid`, `cupmark://auth`)
- acceptance:
  - The sign-in screen has one control, a Sign in with Apple button in Apple's style. There is no other input.
  - The button opens `ASWebAuthenticationSession` on `/oauth2/authorize` with:
    - `identity_provider=SignInWithApple`, `response_type=code`, `scope=openid`;
    - `redirect_uri=cupmark://auth`, and the callback scheme `cupmark`;
    - an S256 code challenge and a random `state`.
  - The code is exchanged at `/oauth2/token` with the verifier, and no client secret is sent. The web flow goes through the Services ID, so the app needs no Sign in with Apple entitlement.
  - Token storage:
    - the refresh token goes in the Keychain (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`);
    - the access and id tokens are kept in memory only;
    - refreshing is single-flight, before expiry and on a 401.
  - Sign-out revokes the refresh token at `/oauth2/revoke` and clears the Keychain.
  - The app reads no name and no email. It uses the token's `sub` only on the device, to key the local store (M2-T15), and never sends it.
  - Tests:
    - the RFC 7636 appendix B test vector;
    - the authorize URL's parameters;
    - a state mismatch, a missing code and a user cancel are rejected;
    - token response decoding;
    - a single refresh when two callers ask at once;
    - a Keychain round trip.
  - Mac: the unit tests run in the `ios` job. The task ends `needs-mac-verification` until the real sign-in against dev passes in M2-T34.

### M2-T12 Development team and TestFlight through Xcode Cloud
- status: done (the team is set in the project; the owner set up Xcode Cloud and build 6 was accepted by TestFlight and installed on a device, 2026-11-26; Xcode Cloud numbers its builds itself, no script; README "TestFlight (Xcode Cloud)" and ADR 0036)
- progress (2026-11-26, lead): the first Xcode Cloud build (1) was refused with ITMS-90022 and ITMS-90713, both because the app had no icon. Done in the app-icon PR: `Assets.xcassets/AppIcon.appiconset` with one 1024-point icon (a placeholder bean, to be replaced by a real design) and `ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon`. Also done there: `INFOPLIST_KEY_ITSAppUsesNonExemptEncryption = NO` and `PrivacyInfo.xcprivacy` (no tracking; collected data: user id, other user content, photos, all linked and for app functionality; file timestamp API, reason C617.1). Still to do here: the team setting, the build number, the README and the ADR (Release uses Dev.xcconfig on purpose: the internal TestFlight build talks to the dev stage).
- owner: ios-engineer
- needs: human. On the owner's Mac, in Xcode: Integrate, then Create Workflow. Grant Xcode Cloud access to the GitHub repository. Pick team `2F695PTZC6` and the App Store Connect app of `app.cupmark.Cupmark`. Create an internal TestFlight group. Start the first build and report its build number once it is installed from TestFlight.
- depends: M2-T11
- implements: docs/03-project-brief.md, Suggested order of work (docs/07, step 4: ship to TestFlight); M0-T7 (Team ID)
- acceptance:
  - From the M2-T11 review: before the first App Review submission, check the hand-drawn Sign in with Apple button against Apple's guidelines for custom buttons (Apple's downloadable logo artwork and title-to-height proportions), not only the `apple.logo` symbol.
  - `project.pbxproj` sets `DEVELOPMENT_TEAM = 2F695PTZC6` on the app and test targets, with automatic signing. The Team ID is configuration, not a secret, and M1-T2 already names it. CI keeps `CODE_SIGNING_ALLOWED=NO` and still passes. The ios/README.md "Signing" section no longer says the team is set only locally.
  - The upload is accepted by App Store Connect:
    - `ITSAppUsesNonExemptEncryption` is `NO` (system HTTPS only);
    - `PrivacyInfo.xcprivacy` declares no tracking and the required-reason APIs the app uses, for example `UserDefaults`.
  - The build number comes from Xcode Cloud itself (build 6 was the first accepted), as documented.
  - ios/README.md, "TestFlight (Xcode Cloud)", documents the workflow:
    - start condition: manual, or a tag on `main`;
    - action: Archive iOS, scheme `Cupmark`, Release;
    - post-action: TestFlight internal testing;
    - stage: dev (M2-T9);
    - no secrets in the workflow or the repository.
  - ADR due (lead, ADR 0014): Xcode Cloud is the TestFlight route, and GitHub Actions stays the CI. Apple builds from the repository with read access that the owner grants. There is no AWS cost, and the compute is within the hours included in the Developer Program membership.
  - Mac: ends `needs-mac-verification` until the owner reports a TestFlight build installed on a device.

### M2-T13 Barcode scanner
- status: done (unit tests in #57; the camera scan passed on a device in M2-T34)
- owner: ios-engineer
- depends: M0-T6
- implements: docs/04-specification.md, F1 step 1, Input model (camera scan, EAN-13 and UPC-A)
- acceptance:
  - The scanner wraps VisionKit's `DataScannerViewController` for SwiftUI. It reads EAN-13 and UPC-A only, and runs on the device only.
  - `NSCameraUsageDescription` is localised in en and de through `InfoPlist.xcstrings`.
  - When scanning is not supported or not available (no camera, the simulator, permission denied), the screen offers the pick-list entry (M2-T22) and a link to Settings. It never offers a text field.
  - Normalisation: UPC-A becomes 13 digits with a leading 0, and the check digit is checked before any request. Invalid codes are ignored.
  - After the first valid code the scan stops, and it reports the code once.
  - Tests use a fake barcode source and cover valid and invalid codes, 12 and 13 digits, non-digits and duplicate reports.
  - Mac: the unit tests run in the `ios` job. The task ends `needs-mac-verification` until camera scanning passes on a device in M2-T34.

### M2-T14 Lookup and confirm flow
- status: done (built and tested by the macOS `ios` job in #59)
- owner: ios-engineer
- depends: M2-T8, M2-T11, M2-T13
- implements: docs/04-specification.md, F1 steps 2 and 3; docs/05-system-design.md, Barcode lookup; ADR 0005, ADR 0011
- acceptance:
  - A known barcode (`GET /barcodes/{barcode}`) shows the bean:
    - its verified state;
    - picked and operator attributes, with the operator's value winning;
    - the Open Food Facts name, brand and image, if present.
  - A 404 leads to `GET /barcodes/{barcode}/open_food_facts`. A 200 there shows:
    - name and brand as plain text (`Text(verbatim:)`, never markup);
    - the image through `GET /catalogue_images/{image_id}`;
    - a localised Open Food Facts attribution (ODbL).
  - Confirming sends `POST /beans` with the barcode, `open_food_facts_confirmed: true`, optional picks and the bundled `vocabulary_version`. Rejecting leads to the pick-list entry (M2-T22).
  - Other answers:
    - Open Food Facts 404: pick-list entry.
    - 409 from either route: `GET /barcodes/{barcode}` again, and use that bean.
    - 429: a localised "daily lookup limit reached" message, and pick-list entry offered.
    - 503: retry later, or pick-list entry.
  - The app never contacts Open Food Facts. A test asserts that the stub transport sees only the API host.
  - Tests cover every path with a stubbed client. Until M2-T18 the flow ends at the bean; from M2-T18 on it continues to the shelf entry.
  - Mac: the `ios` job.

### M2-T15 SwiftData local store
- status: done (built and tested by the macOS `ios` job in #58)
- owner: ios-engineer
- depends: M2-T1, M2-T7
- implements: docs/04-specification.md, Non-functional (Offline: "the device holds a full copy of the user's own data"); docs/05-system-design.md, Components (SwiftData local store)
- acceptance:
  - `@Model` types for cached beans, shelf entries, brews with ratings, recipes and the profile. Each holds:
    - a local id and an optional server id;
    - its `vocabulary_version`;
    - a sync state: synced, or pending create, update or delete;
    - its values as vocabulary ids, decoded through the `Vocabulary` types.
  - There is one store per account, keyed on the device by the token's `sub`. One account never sees another's data.
  - A `VersionedSchema` starts at 1, so later migrations are explicit.
  - The derived values are computed in one place:
    - ratio: `water_g` / (`dose_dg` / 10);
    - days since roast: from `roast_date` to `brewed_at`, in the device calendar.
  - Tests use an in-memory `ModelContainer`. They cover create, update, delete, brews newest first, ratio and days since roast across a time-zone change.
  - Mac: the `ios` job.

### M2-T16 Sync outbox and conflict rules
- status: done (built and tested by the macOS `ios` job in #59)
- owner: ios-engineer
- depends: M2-T8, M2-T11, M2-T15
- implements: docs/04-specification.md, Non-functional (Offline, Durability); ADR 0012 (brew counts, `WriteConflictError`); docs/07 D14; ADR 0017, Addendum
- acceptance:
  - An ADR (lead, ADR 0014) records the rules below, and docs/05 gets a short "Client sync" paragraph.
  - Every local write adds an outbox operation in the same SwiftData save. Operations go out in order, one at a time per account. That also avoids two of the user's own brew writes racing on one shelf entry (ADR 0012).
  - An operation that names a local id (a shelf entry's bean, a brew's shelf entry) waits until the referenced item has its server id, and is then rewritten with that id.
  - How each answer is handled:
    - 2xx: the server id and values are stored, and the operation is removed.
    - Network failure, 429 or 5xx: retried with exponential backoff and jitter.
    - 401: one refresh, then a retry. If the refresh fails, the user is asked to sign in, and the operations are kept.
    - 400: the operation is parked as failed and the item is flagged. It is never retried.
    - 404 on `DELETE`: counts as done.
    - 404 on `PUT`: the item is gone on the server, and the local item is removed.
    - 409 on a shelf `DELETE`: brews still reference the entry, so it is restored locally.
    - 409 on a shelf `PUT`: the bean change is reverted (D14).
  - Two devices editing the same item: the last write to reach the server wins, because `PUT` replaces the whole item and the contract carries no version. The next pull (M2-T17) shows the winner.
  - A create that fails ambiguously (sent, then no answer) is checked before it is retried. The client lists the resource and adopts a matching server item that has no local counterpart:
    - a brew: the same `shelf_entry_id` and `brewed_at`;
    - a shelf entry: the same bean and values;
    - a recipe: the same parameters.
    So a retry does not create a duplicate, with no contract change.
  - Sign-out stops the outbox. Nothing is sent with another account's token.
  - Tests cover each status rule, ordering, the rewrite across bean, shelf entry and brew, the adoption after an ambiguous create, and an outbox that survives a restart.
  - Mac: the `ios` job.

### M2-T17 Pull and reconcile
- status: done (built and tested by the macOS `ios` job in #60)
- owner: ios-engineer
- depends: M2-T16
- implements: docs/04-specification.md, Non-functional (Offline); docs/05-system-design.md, Persistence and recovery ("each phone keeps a full copy")
- acceptance:
  - A pull runs on sign-in, when the app comes to the foreground and after the outbox drains. It fetches, to the last page:
    - `GET /shelf`, `/brews` and `/recipes`;
    - `GET /profile`;
    - `GET /beans/{bean_id}` for each shelf bean that is not cached, and again for each unverified one.
  - The merge:
    - a server item with no local item is inserted;
    - a synced local item that the server no longer has is removed (deleted on another device);
    - an item with a pending operation keeps its local values until that operation is answered.
  - On a new device, an empty store ends with a full copy. The test uses 250 brews over three pages.
  - An item that fails to decode, for example one with an id from a newer vocabulary, is skipped and counted, not fatal.
  - Mac: the `ios` job.

### M2-T18 Shelf
- status: done (built and tested by the macOS `ios` job in #61)
- owner: ios-engineer
- depends: M2-T14, M2-T17
- implements: docs/04-specification.md, F1 step 5; docs/07 D14; ADR 0012
- acceptance:
  - From the M2-T14 and M2-T16 reviews: a 401 in the lookup flow shows a sign-in message instead of a generic retry; a parked or flagged item (400, 404-then-200, a reverted bean change, a restored delete, a rejected delete that is still `pendingDelete`) is shown with a way to redo or discard it; screens edit drafts and write through `AccountStore`; add a test that `BeanAttributeField` covers `API.BeanAttributes.propertyNames`; tighten the node check so Open Food Facts `name` and `brand` reach views only through `Text(verbatim:)`.
  - After a bean is found or confirmed, the user adds a shelf entry, which is saved locally and through the outbox. Its fields:
    - purchase date: a date picker, default today;
    - roast date: optional;
    - bag size and price band: pick lists.
  - The shelf list comes from the local store and works offline. Each row shows the bean (the Open Food Facts name and brand, or else its picked attributes), the roast date, days since roast and the brew count.
  - While brews reference an entry, its bean cannot be changed (D14) and the entry cannot be deleted. Both controls are disabled, with a localised reason.
  - Tests cover the mapping to `ShelfEntryInput`, the disabled states while the brew count is above 0, and days since roast.
  - Mac: the `ios` job.

### M2-T19 Brew form per method
- status: done (built and tested by the macOS `ios` job in #62)
- owner: ios-engineer
- depends: M2-T18
- implements: docs/04-specification.md, F2
- acceptance:
  - A brew is started from a shelf entry. The fields:
    - method: a pick list, required;
    - dose: a stepper from 5.0 to 100.0 g in steps of 0.1 g, sent as `dose_dg`;
    - water or yield: a stepper from 10 to 1,500 g;
    - temperature: a stepper from 80 to 100 °C, or `cold`, never both;
    - water type and milk: pick lists;
    - normalised grind: a stepper from 1 to 10 in half steps.
  - Everything except the method is optional. Every range comes from `Vocabulary.Ranges`, and none is written in the view.
  - The form shows the ratio and days since roast as values change. `brewed_at` is recorded on the device, and a save works offline through the outbox.
  - Tests cover the mapping to `BrewInput`, 18.5 g as 185, the exclusive temperature, the ratio formatting, and `vocabulary_version` equal to the bundled version. `scripts/check-no-free-text.sh` passes.
  - Mac: the `ios` job.

### M2-T20 Rating screen
- status: done (built and tested by the macOS `ios` job in #63; decisions in ADR 0026)
- owner: ios-engineer
- depends: M2-T19
- implements: docs/04-specification.md, F3
- acceptance:
  - Eight sliders from 1 to 10 in half steps, each with its criterion's question from contracts/i18n. A rating is saved only when all eight are set, because `Scores` requires them.
  - Optional intensity of acidity, body and bitterness, each low, medium or high (segmented).
  - Flavour notes in two levels, category then note. Up to `flavour_notes.max_picks` (5) can be picked, read from the vocabulary; further picks are disabled.
  - A buy-again toggle.
  - A brew can be rated straight after it is brewed, or later from the brew list (`PUT /brews/{brew_id}` through the outbox).
  - Tests cover the mapping to `Rating`, half-step snapping, the limit from the vocabulary constant, and that an incomplete set of scores cannot be saved.
  - Mac: the `ios` job.

### M2-T21 Brew timer
- status: done (built and tested by the macOS `ios` job in #64)
- note: from the review, the start instant lives only in memory, so a long timing (cold brew) is lost if iOS ends the app or the phone restarts. Persisting a wall-clock start is a possible follow-up after the M6 TestFlight round.
- owner: ios-engineer
- depends: M2-T19
- implements: docs/04-specification.md, Input model (Timer), F2 (brew time)
- acceptance:
  - Start, stop and reset. The elapsed time is measured from the start instant, so it keeps counting while the app is in the background or the phone is locked.
  - Stop fills `brew_time_s`, clamped to its vocabulary range.
  - The readout follows Dynamic Type, and VoiceOver announces start and stop and reads the elapsed time.
  - Tests use an injected clock: 30 s in the background counts as 30 s, and the clamp and reset work.
  - Mac: the `ios` job.

### M2-T22 Pick-list bean entry
- status: done (built and tested by the macOS `ios` job in #60)
- owner: ios-engineer
- depends: M2-T14
- implements: docs/04-specification.md, F1 step 4; ADR 0006, ADR 0011
- acceptance:
  - From the M2-T13 review: when the pick-list screen is pushed over the scanner, the camera must stop. Today a cancelled `.task` returns without `source.stop()`, so the camera would keep running off screen. Stop the source on cancellation (`withTaskCancellationHandler`) or in `.onDisappear`, with a test.
  - Pick lists for origin, species, process, variety and roast level (segmented). All are optional, and `other` and `unknown` are offered. In the origin list, regions are grouped under their country through `Vocabulary.Origin.country`.
  - There is no roaster list (ADR 0006) and no search field (`.searchable` is typed text, invariant 1).
  - Saving sends `POST /beans` with the bundled `vocabulary_version`, and the barcode if one was scanned.
    - 409: the app looks up the barcode's bean and uses it.
    - 400: shown as an error and not retried.
  - Tests cover the body with no picks and with all picks, with and without a barcode, and the region grouping.
  - Mac: the `ios` job.

### M2-T23 Label photo: JPEG on the device
- status: done (encoder tests in #61; a real capture passed on a device in M2-T34)
- owner: ios-engineer
- depends: M2-T22
- implements: docs/04-specification.md, F1 step 4; ADR 0016 (HEIC to JPEG on the device, at most 4096 px a side and 8 MiB); D12
- acceptance:
  - The label is photographed with the camera.
  - The capture is converted to a baseline JPEG through ImageIO:
    - the orientation is applied to the pixels;
    - the longest side is at most 4096 px;
    - the file is at most 8 MiB, lowering the quality until it fits;
    - it carries no EXIF, GPS or XMP properties.
    The server strips all metadata again (D12).
  - Tests draw their images in code:
    - 4032 × 3024 keeps its size;
    - 5000 × 3000 becomes 4096 px on its longest side;
    - the output starts with `FFD8` and is at most 8 MiB;
    - `CGImageSource` finds no EXIF or GPS dictionary;
    - an input with orientation 6 comes out rotated.
  - Mac: the conversion is tested in the `ios` job. The task ends `needs-mac-verification` until a real HEIC capture passes on a device in M2-T34.

### M2-T24 Label photo: presigned upload and completion
- status: done (unit tests in #62; a real upload to dev passed on a device in M2-T34)
- owner: ios-engineer
- depends: M2-T23
- implements: ADR 0016; contracts/openapi.yaml, `createLabelPhotoUpload`, `completeLabelPhoto`
- acceptance:
  - For an unverified bean, the user adds up to 3 photos. Each one runs these steps:
    1. `POST /beans/{bean_id}/label_photos`.
    2. A `multipart/form-data` POST to `upload.url`, with every field under its S3 form field name (`key`, `bucket`, `Content-Type`, `Policy`, `X-Amz-*`) and `file` last.
    3. `POST /label_photos/{photo_id}/complete`.
  - The app uploads only to a URL that matches the contract's pattern (a `cupmark-` bucket in eu-central-1).
  - How each case is handled:
    - `expires_at` passed, or a 404 on completion: a new upload is started.
    - 400 on completion: the photo was rejected, and a retake is offered.
    - 409: no more photos for this bean.
    - 429: a "try again tomorrow" message.
  - After the 204 the photo file is deleted from the device. In this task an upload needs the network; queuing offline follows in M2-T25.
  - Tests cover the multipart layout (field names, `file` last, the boundary) and every status path, with a stub transport.
  - Mac: the unit tests run in the `ios` job. The task ends `needs-mac-verification` until a real upload to dev passes in M2-T34.

### M2-T25 Offline scan and pending beans
- status: done (built and tested by the macOS `ios` job in #63; decisions in the ADR 0025 addendum)
- owner: ios-engineer
- depends: M2-T18, M2-T24
- implements: docs/04-specification.md, Non-functional (Offline: "Scan, brew and rate work offline and sync later")
- note: from the M2-T24 review, `LabelPhotoUploadJob` must become `Codable` and live in the per-account outbox; a sign-out today deletes the account's not-yet-uploaded photos, which queued jobs must survive. Point the SyncHost tests at a temporary `LabelPhotoFolders` root.
- acceptance:
  - A barcode scanned offline is kept as a pending bean. It can be put on the shelf, and brews can be logged against it, at once.
  - When the device is back online, the outbox resolves the pending bean:
    - A barcode is looked up with `GET /barcodes/{barcode}`, then Open Food Facts.
    - A known bean is used, and a bean entered offline from pick lists is created, without asking.
    - An Open Food Facts hit needs the user's confirmation. The app asks the next time it is opened, and the operations that depend on the bean wait.
  - Label photos taken offline are queued, and upload once the bean has a server id.
  - Tests cover offline scan, shelf and brew, followed by each lookup result (known, hit confirmed, hit rejected, miss). In every case the brew ends up on the server under the right shelf entry.
  - Mac: the `ios` job.

### M2-T26 Brew form: method fields and grinder (vocabulary v3)
- status: done (merged in #74; the `ios` job built it and ran the schema migrations and the method rules tests)
- owner: ios-engineer
- depends: M2-T4, M2-T5, M2-T19
- implements: docs/04-specification.md, F2; the D13 decision (M2-T2)
- acceptance:
  - The form shows only the fields that the method allows under the generated rules (M2-T3). Changing the method clears fields that are no longer allowed.
  - A grinder pick list, including `pre_ground`. A grind setting stepper on the grinder's own scale, with the range and step from the vocabulary. The stepper is hidden for a grinder without a scale, and the normalised grind stays.
  - Editing an old brew keeps its `vocabulary_version`, unless the edit sets a field that only v3 has.
  - Tests:
    - for every method, the visible fields match the generated rules;
    - `BrewInput` never holds a disallowed field;
    - the grind setting stays within each grinder's scale.
  - Mac: the `ios` job.

### M2-T27 Recipes and one-tap repeat
- status: done (built and tested by the macOS `ios` job in #65; ADR 0028, ADR 0026 addendum M2-T27)
- owner: ios-engineer
- depends: M2-T20, M2-T21
- implements: docs/04-specification.md, F2 ("A brew can be saved as a recipe and repeated with one tap"); docs/03-project-brief.md, Goals (a repeat brew in under 30 seconds)
- acceptance:
  - A brew's parameters can be saved as a recipe (`POST /recipes`). Recipes can be listed, replaced and deleted, offline through the outbox.
  - A recipe has no name (invariant 1). It is shown by method, dose, ratio, temperature and grind.
  - One tap on a recipe, or on "repeat last brew", opens a new brew for the chosen shelf entry, prefilled and with the timer ready. Saving it goes on to the rating.
  - Tests:
    - a repeat gives a `BrewInput` with the recipe's parameters, a new `brewed_at` and the chosen shelf entry;
    - in the flow model, a repeat can be saved without any further input.
  - Mac: the `ios` job.

### M2-T28 Personal statistics
- status: done (built and tested by the macOS `ios` job in #65; the set is in ADR 0027)
- owner: ios-engineer
- depends: M2-T20
- implements: docs/03-project-brief.md, Tiers ("Own statistics and taste profile"); docs/04-specification.md, F2 and F3
- acceptance:
  - Before the task starts, the lead confirms the set of statistics under ADR 0014, because the spec does not list it.
  - The default set uses the F4 measures on the user's own brews:
    - brews in total and per week;
    - the mean per criterion, overall and per method (the taste profile);
    - the most-picked flavour notes;
    - the best-rated method and bean, by mean overall score;
    - the share of buy again.
  - The statistics are computed on the device from the local store and work offline. No new route.
  - Tests with fixture data cover the means, the empty state, and that unrated brews are excluded.
  - Mac: the `ios` job.

### M2-T29 Onboarding with consent (D1)
- status: done (built and tested by the macOS `ios` job in #66; ADR 0025 addendum M2-T29)
- owner: ios-engineer
- depends: M2-T1, M2-T11, M2-T16
- implements: docs/07 D1; ADR 0017 (opt-in); docs/03-project-brief.md, Risks ("Plain consent at onboarding; an opt-out that keeps the personal log working"); contracts `Profile`
- acceptance:
  - After the first sign-in, a 404 from `GET /profile` starts onboarding. It is a few intro screens, then a consent screen with a plain explanation and an explicit agree control. Not agreeing is the default, and skipping sends false.
  - Onboarding ends with `PUT /profile`, through the outbox when offline. It carries:
    - `locale`: de if the preferred language is German, else en;
    - `consent.contribute_to_aggregates`.
  - Onboarding is not shown again once a profile exists, locally or on the server.
  - Settings has the consent toggle. Turning it off keeps every personal feature working.
  - If M2-T1 decides for a local-only mode, onboarding offers it as decided there.
  - Tests cover a 404 leading to onboarding and a 200 skipping it, the false default, the locale mapping, and the toggle sending `PUT`.
  - Mac: the `ios` job.

### M2-T30 CSV export
- status: done (#67; built and tested by the macOS `ios` job. The share sheet and the temporary file are checked on a device in M2-T34)
- owner: ios-engineer
- depends: M2-T16
- implements: docs/03-project-brief.md, Tiers (export own data); docs/05-system-design.md, Security (Export); ADR 0017
- acceptance:
  - From the M2-T16 review: after an account is deleted on another device, this device keeps that account's store and outbox. Remove a store whose account can no longer sign in (for example on the tombstone 401), or offer it in a "remove local data" setting.
  - Settings, then Export:
    1. The app tries to drain the outbox. If changes are still pending, it says they are not in the file.
    2. It calls `GET /export`.
    3. It writes the bytes unchanged to a temporary `cupmark-export-<YYYY-MM-DD>.csv` and offers it with `ShareLink`.
    4. The file is deleted afterwards.
  - A 500 (an export over 5 MiB) and being offline each show a localised message.
  - Tests cover the request, the file name, the bytes written unchanged, and the error states.
  - Mac: the `ios` job.

### M2-T31 Account deletion
- status: done (#79; the macOS `ios` job built it and ran the deletion tests; a real `DELETE /account` against dev and the Keychain on a device are checked in M2-T34; ADR 0031)
- owner: ios-engineer
- depends: M2-T16
- implements: docs/04-specification.md, Non-functional (account deletion in the app); ADR 0017 and its Addendum; contracts `deleteAccount`
- note: from the M2-T24 and M2-T25 reviews, account deletion must also remove the account's `Application Support/LabelPhotos/<account>` folder, including its `Queued` label photos, together with the store.
- acceptance:
  - From the M2-T16 review: a 401 from the ADR 0017 tombstone signs the user out without a reason. Give `AuthModel` a way to show "this account was deleted or its session ended" when sync asks for sign-in.
  - Settings, then Delete account. Two steps confirm with buttons only, and they say what is deleted: the data, the label photos of unverified beans, and the sign-in.
  - The outbox stops, and nothing more is sent. The app refreshes the token, then calls `DELETE /account`.
  - 500, 429 and network failures are retried with backoff until a 204. The state "deletion in progress" is persisted and resumed after a restart. Until the 204, the user stays signed in.
  - Never sign out or discard tokens before a 204 (ADR 0017).
  - After the 204, the app deletes the local store, the outbox, the Keychain items and cached images, then signs out.
  - If the token cannot be refreshed before a 204, the user is asked to sign in again, and the deletion is retried with the new token. If Cognito had already deleted the user, the new sign-in is a new, empty account; deleting it again answers 204 and leaves nothing. The lead records this rule (ADR 0014).
  - Tests:
    - three 500s, then a 204: the app signs out exactly once, and the store is empty;
    - no sign-out on a 500;
    - the deletion resumes after a restart;
    - the refresh-failure path.
  - Mac: the `ios` job.

### M2-T32 Localisation pass (en, de)
- status: done (merged in #81; the macOS `ios` job ran the formatter, language rule and localisation tests; the timer readout is m:ss, h:mm:ss from an hour: decided and pinned; the German strings still want a native read in M2-T34)
- owner: ios-engineer
- depends: M2-T25, M2-T26, M2-T27, M2-T28, M2-T29, M2-T30, M2-T31
- implements: docs/04-specification.md, Non-functional (Localisation); docs/03-project-brief.md, In scope (German and English)
- note: from the M2-T19 review, the ratio's `1:` prefix is written in `BrewFormat.ratio`; move it to a catalogue format key if a locale writes ratios differently.
- acceptance:
  - `scripts/check-ios-strings.mjs` also checks `InfoPlist.xcstrings`: both languages, and `extractionState` manual. A test shows it failing on a missing language.
  - Numbers, units, dates and durations go through Foundation formatters in the device locale. Tests check "18,5 g" in de and "18.5 g" in en, the ratio, dates, and the timer as mm:ss.
  - Vocabulary labels use the same language rule as the profile locale (M2-T29), with en as the fallback.
  - A test resolves every `L10n` key in both languages.
  - Mac: the `ios` job.

### M2-T33 Accessibility pass
- status: done (#83; the macOS `ios` job passed on ca89c18, the audit findings are reported, not gated; M2-T34 reads the `AUDIT-ISSUE` lines in the job log and judges them on a device)
- owner: ios-engineer
- depends: M2-T32
- implements: docs/04-specification.md, Non-functional (Accessibility: Dynamic Type and VoiceOver on every control)
- acceptance:
  - A UI test target, `CupmarkUITests`, is in the `Cupmark` scheme's test action, so the `ios` job runs it.
  - The app has a launch argument, compiled only in Debug, that starts it with an in-memory store, fixture data and a stub API.
  - `performAccessibilityAudit()` runs at the default text size and the largest accessibility size on these screens: sign-in, scanner fallback, lookup result, pick-list entry, shelf, brew form, timer, rating, recipes, statistics, onboarding and settings. It reports its findings in the log (`AUDIT-ISSUE` lines) and does not fail the build: the owner decided on 2026-11-26 that the app needs the essentials (labels, values, 44-point targets, text that scales and nothing cut off), not a full accessibility certification. The remaining findings are judged on a device in M2-T34.
  - Every slider, stepper and pick list has a VoiceOver label and value, for example "Aroma, 7.5 of 10". Scores and steppers support the adjustable action.
  - Mac: the `ios` job. The VoiceOver walk-through on a device is in M2-T34.
  - Note (ADR 0037): the audits no longer run on pull requests. The `AUDIT-ISSUE` lines are in the weekly or manual run of `.github/workflows/ios-audits.yml`, not in the `ios` job log. The smoke tests in `AccessibilityVoiceOverTests` gate that each screen appears and the timer starts.

### M2-T34 Device run against dev
- status: done (the owner ran the device flow against dev and reported it passed, 2026-11-26)
- owner: human
- needs: human. On a device, with a TestFlight build (M2-T12) or a build from Xcode, and a test Apple ID, the owner runs the flow below and reports the result on the task's issue.
- depends: M1-T7, M2-T10, M2-T12, M2-T33
- implements: docs/03-project-brief.md, Goals; docs/04-specification.md, F1 to F3 and Non-functional
- acceptance:
  - From the M2-T13 review: confirm the camera starts on the first appearance of the scanner (`startScanning()` is called from `updateUIViewController`), and that UPC-A bags arrive as 13 digits under `.ean13`.
  - The flow passes:
    1. Sign in.
    2. Scan one known and one unknown barcode, and confirm an Open Food Facts hit.
    3. Enter a bean from pick lists with a camera label photo.
    4. Add a shelf entry.
    5. Brew with the timer, then rate the brew.
    6. Repeat a recipe.
    7. Log a brew in flight mode, then let it sync.
    8. Export the data.
    9. Delete the account. The app signs out only after the deletion succeeds, and signing in again shows an empty account.
  - A VoiceOver and largest-text walk-through of the main flow passes.
  - When their parts pass, M2-T11, M2-T13, M2-T23 and M2-T24 move from `needs-mac-verification` to `done`.

### M2-T38 Companion page: overview, tester call, terms and privacy (draft in the repo)
- status: done (the draft is in `site/`; publishing is M2-T39; updated 2026-12-01 for ADR 0043 to 0053)
- owner: lead
- depends: M2-T29
- implements: docs/07-open-questions.md D1, D2, D10, D11, D12; issue #37
- acceptance:
  - `site/index.html` (English) and `site/de/index.html` (German) with the sections overview, become a tester, privacy policy and terms of use, and `site/style.css`.
  - Static only: no script, no form, no font or file loaded from another host, no analytics (invariant 7). A test (`scripts/site.test.mjs`) keeps it so, and keeps the two languages in step.
  - The privacy text follows the decisions: opt-in contribution (D1), subtraction on deletion (D2), photo deletion (D10), backups of 35 days and about 13 months with the deletion log (D11), metadata stripped (D12), EU region, no name and no email, no tracking, two weeks of server logs. It is marked as a draft.
  - Open items are marked `TODO` in the page and listed in M2-T39: operator name and address, contact email, publication date, TestFlight link, governing law and Impressum.

### M2-T39 Publish the companion page at derschweigert/cupmark
- status: done (2026-11-29: the owner marked it done; the page is up at https://www.derschweigert.de/cupmark and the owner completes the TODOs, the lawyer review and the App Store Connect URL in a separate offline work stream, outside this repo)
- owner: human
- needs: human. The page lives on the owner's existing DerSchweigert site, which this repo must not touch (CLAUDE.md invariant 9: no change to any resource this repo did not create, no new Route 53 zone). So the owner copies `site/` into the DerSchweigert site themselves, from their own checkout, and deploys it there.
- depends: M2-T38
- acceptance:
  - The owner fills in every `TODO` of the page (operator name and address, contact email, publication date, TestFlight link, what the host of the page logs, governing law, Impressum) and has a lawyer review the privacy text and the terms, in particular the liability clause (issue #37, issue #38 for the Open Food Facts licence).
  - The page is reachable at derschweigert/cupmark with its German version. The relative links `de/` and `../` still work at that path.
  - The URL (with `#privacy`) is entered as the privacy policy URL in App Store Connect before App Review. TestFlight external testing also asks for it.
  - If the owner would rather have a Cupmark-owned site (S3 and CloudFront named `cupmark-`), that is a cost and DNS decision: ask first, record an ADR.
  - When M4 adds the paid tier, its terms are added to the page first.

### M2-T40 Back from a brew's rating shows an empty screen with a warning triangle
- status: done (the owner verified the fix on a device, 2026-11-29)
- owner: ios-engineer
- depends: M2-T20
- acceptance: the brew list is pushed and the rating is pushed with destinations registered at the stack root; back from a rating shows the brew list; a UI test covers it; no other pushed destination registers a value destination inside a pushed view.
- Mac: the `ios` job; the owner re-checks on the device in M2-T34.

### M2-T41 The coffee look: palette, named colours and warmer headings
- status: done (#89; the macOS `ios` job passed on d8015e3, including the contrast tests; the look on a device is judged by the owner)
- owner: ios-engineer
- depends: M2-T40
- implements: owner decision of 2026-11-26 ("the taste looks good"); docs/04-specification.md, Non-functional (Accessibility: Dynamic Type); docs/03-project-brief.md, Goals
- note: the owner accepted the lead's proposal: a warm espresso-brown accent colour (a lighter caramel variant in dark mode), cream backgrounds behind forms and lists in light mode and a dark-roast brown in dark mode, rating sliders and scores in the accent colour, slightly warmer heading styles on system fonts. The app icon stays the placeholder bean; it is redrawn later and is not part of this task. If this task turns out larger than one pull request, split the colour sets and the ADR from the screen changes.
- acceptance:
  - An ADR (lead, ADR 0014) records the palette: each colour's name, its light and dark value, and the contrast ratio it was checked at. Text on its background passes WCAG AA (4.5:1; 3:1 for large text and for the slider track and thumb). The ADR is written before the colour sets.
  - All colours are named colour sets in `ios/Cupmark/Assets.xcassets`, each with a light and a dark (`appearances`) value: at least `AccentColor` (espresso brown; caramel in dark), `FormBackground` and `ListBackground` (cream; dark-roast brown in dark), and any surface or secondary colour the ADR names. The set names are the only place a colour is defined.
  - Screens read colours only through these names (the asset's generated symbols or one `Theme` file). No `Color(red:`, `Color(white:`, `UIColor(red:`, hex literal or system colour used as a brand colour remains in a screen. A static check in `scripts/` (run by the `ios` job and `npm test` alongside the other script checks) fails on such a literal outside the `Theme` file, with a test that shows it failing on a fixture that has one.
  - Forms and lists use the cream and dark-roast backgrounds (`scrollContentBackground(.hidden)` with the named background). Rating sliders, scores and the selected state of pick lists use the accent colour. Headings use a slightly warmer style by weight and design (for example `.rounded` design for titles) on system fonts only: no bundled or downloaded font, so Dynamic Type works unchanged.
  - A unit test reads each named colour set from the asset catalogue JSON and checks the contrast of every text and background pairing the ADR lists, in both appearances, against 4.5:1 (3:1 where the ADR says large text or a control). It fails when a value is changed to a failing one.
  - The accessibility static checks (`scripts/check-ios-accessibility.mjs`) still pass. The UI test audits (M2-T33) still run on every screen at both text sizes and still only report; this task does not turn them into a gate. The findings count in the job log does not rise compared with the previous run on `main`.
  - No new dependency, no third-party SDK (invariant 7), no text typed by the user (invariant 1).
  - Mac: the `ios` job. Marked `needs-mac-verification` until it passes; the look on a device is judged by the owner in M2-T34.

### M2-T42 Brew photos: the local model, the files and their deletion
- status: done (#90; the macOS `ios` job passed, including the migration from a real version 3 store)
- owner: ios-engineer (run on the opus model: it touches `ios/Cupmark/Store`)
- depends: M2-T40, M2-T31, M2-T23
- implements: owner decision of 2026-11-26 (brew photos stay on the device); docs/05-system-design.md, Security and Data (local store); docs/04-specification.md, Non-functional (account deletion in the app); ADR 0030 (how a local schema version is added); ADR 0031 (the account deletion cleanup, point 6); invariants 1 and 6
- note: from the owner's decision: stored on the device only. Nothing is uploaded, nothing goes to the CSV export, there is no cloud cost and no change to the App Privacy answers. No captions or any typed text (invariant 1): a photo has no title, no note. No endpoint, no contract change, no outbox operation. If this task turns out larger than one pull request, split the schema and the store API from the cleanup paths.
- acceptance:
  - An ADR (lead, ADR 0014, like 0030) records: local schema version 4 with one new model, `StoredBrewPhoto`; a lightweight stage from version 3; photos are files in `Application Support/BrewPhotos/<account id>/` (next to `LabelPhotos`, one folder per account like the store, ADR 0020); a photo is linked to its brew by the brew's `localID` (a `UUID` attribute, no SwiftData relationship, so `StoredBrew` and its hash do not change); an iCloud device backup includes the files, so they are not excluded from backups, in contrast to the label photos, and the privacy text says nothing contrary; files are written with `.completeFileProtection` like the label photos.
  - `CupmarkSchemaV4` lists version 3's models unchanged plus `StoredBrewPhoto` (`localID` unique, `brewLocalID`, `fileName`, `createdAt`; no `serverID`, no sync state, no `vocabularyVersion` since it holds no vocabulary value). `CupmarkMigrationPlan` gets the lightweight stage 3 to 4, and the typealiases move. `StoredBrewPhoto` is not part of any API type, the outbox or the CSV export.
  - A brew holds up to 6 photos (`BrewPhotoLimits.maxPerBrew = 6`). Adding a seventh is refused with a typed error and writes no file and no record.
  - Metadata is stripped on the device by reusing `LabelPhotoEncoder` (orientation applied to the pixels, a fresh bitmap, only the allowed JPEG segments). It is called with its own `Limits` value for local photos (a smaller longest side and file size than the upload limits, named in the ADR). A test encodes a fixture with EXIF, GPS and TIFF segments and checks that none of them is in the stored file.
  - `AccountStore+BrewPhotos`: `addBrewPhoto(to:jpeg:)` (writes the file, then the record in one `write { }`; a failed save removes the file), `brewPhotos(of:)` newest first, `allBrewPhotos()` newest first, `deleteBrewPhoto(_:)` (record and file), and a file URL lookup by record. A photo whose file is missing is reported, not a crash.
  - Deleting a brew deletes its photos: every path that removes a `StoredBrew` from the device (the user's delete, a pull that drops a brew deleted on another device, discarding a sync issue that removes the brew) also deletes its records and files. A test per path.
  - An orphan sweep at store open: records whose brew is gone, and files in the account's folder that no record lists, are deleted. Tests cover both.
  - Account deletion removes all of them: the cleanup after the 204 (ADR 0031, point 6) also deletes `BrewPhotos/<account>/` for each listed account, before the sign-out, and is safe to repeat. "Remove Data of Other Accounts" (M2-T30) removes the other accounts' brew photo folders. A test proves that after a deletion run, with brews that hold photos, no file and no folder of `BrewPhotos` is left for the account, and a second run changes nothing. Signing out alone keeps the photos with the account's store, as it keeps the store (ADR 0020).
  - Tests: the migration from a real version 3 store file to version 4 keeps every brew and adds an empty photo list (in `StoreMigrationTests`); the limit of 6; delete one photo; delete a brew; the sweep; the account cleanup; the encoder strips metadata. `StoreFixtures` ids stay valid ULIDs.
  - Privacy manifest: any file API the new code uses is checked against the required-reason list. File timestamps are already declared with C617.1; the task states in the ADR whether anything else (disk space, user defaults, system boot time) is used, and adds an entry only if it is. `scripts/check-no-free-text.sh` passes.
  - Mac: the `ios` job. Marked `needs-mac-verification` until it passes.

### M2-T42b Brew photos: take or pick a photo on a brew
- status: done (#93; the macOS `ios` job passed on 579be04, including the UI tests; the real camera and picker are checked on a device in M2-T34)
- owner: ios-engineer
- depends: M2-T42
- implements: owner decision of 2026-11-26 (brew photos); docs/04-specification.md, F2 (brew log); invariants 1 and 7
- acceptance:
  - On a brew (the rating screen from M2-T20 and the brew list's detail), a "Photos" section shows the brew's photos as small thumbnails with a control to add one. Two ways, both optional: take a picture with the camera (reusing `LabelPhotoCamera` and its availability check; the step is hidden without a camera, and a denied permission shows the Settings link as for label photos), or pick one from the photo library with the system picker (`PhotosPicker`, out of process, so no photo library permission and no `NSPhotoLibraryUsageDescription`). No captions or any text field (invariant 1). No third-party SDK.
  - A capture or a pick is encoded off the main actor by the M2-T42 store API (metadata stripped). A failure (unreadable image, too large, the limit of 6) shows a localised message and keeps the brew as it was. When the brew has 6 photos the add control is disabled and says why.
  - A photo can be deleted from the brew's section with a confirmation; deleting it deletes the file.
  - The camera usage description in `InfoPlist.xcstrings` (en and de) and the matching `INFOPLIST_KEY_NSCameraUsageDescription` in `project.pbxproj` also say that the camera photographs a brew. `scripts/check-ios-strings.mjs` still passes. The ADR of M2-T42 or a short note records that the photo picker needs nothing else and that the privacy manifest needs no change (checked against the required-reason APIs).
  - The companion page (`site/index.html` and `site/de/index.html`) gets one added sentence in the privacy text: brew photos stay on the device and are never uploaded. `scripts/site.test.mjs` is updated so that the sentence is required in both languages and the two pages stay in step. The page remains a draft owned by the owner for publishing (M2-T39); this task only edits the repo files.
  - Every control has a VoiceOver label and value through the localisation catalogue (for example "Brew photos, 2 of 6"), and the 44-point targets and Dynamic Type hold; the static accessibility checks pass.
  - Tests: unit tests of the section's model with a fake camera environment and a fake picker result (add, limit, failure, delete with confirmation); a UI test with the harness (M2-T33) that adds a fixture photo to a brew through a debug-only stub of the picker, sees the thumbnail, and deletes it.
  - Mac: the `ios` job; the camera and the real picker are checked on a device in M2-T34. Marked `needs-mac-verification` until the job passes.

### M2-T43 Brew photo gallery from the shelf, with pick-list filters
- status: done (#97; the macOS `ios` job passed on 1e9ab07, including the gallery UI test and the strengthened navigation test)
- owner: ios-engineer
- depends: M2-T42
- implements: owner decision of 2026-11-26 (photo browsing); docs/04-specification.md, F2; M2-T40 (the route registration rule); invariant 1 (no search box)
- note: M2-T42b is where photos are added in the app; the gallery is built and tested with fixture photos, so it does not wait for it, but merging it first lets the owner try both together.
- acceptance:
  - A toolbar button (or a row) on the shelf screen opens the gallery: a grid of all brew photos of the account, newest first (the store's `allBrewPhotos()`), with an empty state. The grid uses adaptive columns (`GridItem(.adaptive(minimum:))`) so Dynamic Type and the width change the column count; at the largest accessibility size it is one column.
  - Filters are pick lists only: method (from the vocabulary) and bag (the user's shelf entries, shown by bean attributes and purchase date like the rest of the app). No search box and no text field (invariant 1). A filter can be cleared. Filtering changes the grid and its count in the VoiceOver value.
  - Each photo's accessibility label is built from method, bag and date through the localisation catalogue with formatters (no typed text), for example "Espresso, Ethiopia washed bag, 12 Nov 2026". `scripts/check-ios-strings.mjs` passes (en and de).
  - Navigation: the gallery is reached by a value route registered at the stack root with the other routes in `ShelfScreen.swift` (or a file added to the allow-list on purpose, with the reason in a comment). Photos load as downsampled thumbnails off the main actor, not the full file in the grid.
  - From the M2-T40 review: strengthen the static test for navigation destinations. Every type `X` used in `NavigationLink(value: X(...))` anywhere in `ios/Cupmark` must have a matching `navigationDestination(for: X.self)` in the allowed files. A test of the check shows it failing on a fixture with a link whose type has no destination, and passing when the destination exists. The allow-list stays `Shelf/ShelfScreen.swift` and `Brew/BrewRoutes.swift`, plus a file added here only on purpose.
  - Tests: unit tests of the gallery model (order, each filter alone and both, clear, empty, photos of another account never shown, the VoiceOver label parts in en and de); a UI test with the harness (M2-T33) that opens the gallery from the shelf with fixture photos, applies a method filter, and sees the count change.
  - Mac: the `ios` job. Marked `needs-mac-verification` until it passes.

### M2-T43b Brew photo viewer: details, links back and delete
- status: done (#98; the macOS `ios` job passed on 79f7e05, including the viewer unit and UI tests)
- owner: ios-engineer
- depends: M2-T43
- implements: owner decision of 2026-11-26 (photo browsing); docs/04-specification.md, F2; M2-T20 (the rating screen), M2-T27 (recipes and `AccountStore.recipe(matching:)`)
- acceptance:
  - Tapping a photo in the gallery opens a viewer by a value route registered at the stack root with the others (the static test of M2-T43 passes). It shows the photo full size and the brew's key details: method, dose, ratio, temperature, grind, and the overall score if rated, formatted in the device locale.
  - Links from the viewer:
    - to the brew: its rating screen from M2-T20 (`BrewRatingRoute`), which the brew list also uses;
    - to its bag: the shelf entry screen (`ShelfEntryRoute`); no link when the brew has no shelf entry;
    - to the recipe: a brew does not store which recipe it came from, so the link shows the saved recipe whose parameters equal the brew's, found with `AccountStore.recipe(matching:)` (parameters conformed to the method rules, as for saving a recipe). When no saved recipe has those parameters the link is not shown; there is no "create recipe" here.
  - A photo can be deleted from the viewer, after a confirmation with buttons only. It deletes the file and the record, returns to the gallery, and the grid updates. Deleting does not touch the brew.
  - VoiceOver: the image has the same label as in the grid; the links and the delete button have labels; the viewer works at the largest text size (the details scroll), and a drag or pinch is not the only way to anything.
  - Tests: unit tests of the viewer model (details, the three links present and absent, the recipe match by parameters and no match, delete); UI tests with the harness for each link (brew, bag, recipe) landing on the right screen, and for delete with its confirmation.
  - Mac: the `ios` job. Marked `needs-mac-verification` until it passes.

### M2-T44 My averages for one coffee: the dimensions over all my brews of it
- status: done (#100; the macOS `ios` job passed on 6e65d8d, including the averages unit and UI tests)
- owner: ios-engineer
- depends: M2-T28, M2-T40
- implements: owner request of 2026-11-26 ("if I click on a coffee, I want to see the averages of all my brews, the dimensions, for that coffee, and later also the community ones"); docs/04-specification.md, F2 and F3; ADR 0027 (personal statistics, computed on the device)
- note: ADR 0027 gives the taste profile overall and per method, but not per shelf entry. This task adds that view. "A coffee" is a line item on the user's shelf (a shelf entry, one bag), as the owner clarified on 2026-11-26, so the averages cover the brews of that one entry, not every bag of the same bean. The screen says how many rated brews it rests on. No cloud cost: computed on the device from the local store, offline, like the other statistics. The community numbers come with M4 and are not part of this task, but the screen is laid out so they can sit next to the user's own. Note for M4: community aggregates are per bean, so they sit next to the user's averages as "this bean, all raters" while the user's own numbers are for this bag. A view of all of the user's bags of one bean can be added later if wanted (not part of this task).
- acceptance:
  - Tapping a line item on the shelf opens its screen (the shelf entry screen, as today, with Brews, the bean and the bag); it gains a "My brews of this coffee" section: the mean of each rating criterion (the dimensions from the vocabulary, in their vocabulary order) over the rated, not removed brews of that shelf entry, plus the mean overall score and the number of rated brews. One decimal, device locale. An optional breakdown by method, shown once a method has at least 2 rated brews (the same threshold as ADR 0027).
  - The rule set is added to ADR 0027 as an addendum (lead, ADR 0014) and to docs/04 and ios/README.md: which brews count (rated, not removed, of this shelf entry), the threshold, the rounding, the empty state ("Rate a brew to see your averages here", no zeros), and what a single rated brew shows (the values, labelled as one brew, no "average").
  - The averages come from one function in the statistics code (`StatisticsRules`), with tests on fixtures: brews of two shelf entries of the same bean (each entry counts only its own brews); a removed brew; an unrated brew excluded; a brew rated with an older vocabulary version (read-only, still counted); one rated brew; none; the order of the dimensions; the method breakdown threshold.
  - The view shows the dimensions as rows with the value and a simple bar (no chart library; SwiftUI shapes in the theme's accent colour). VoiceOver reads "Aroma, 7.5 of 10" through the existing value formatting; 44-point targets and Dynamic Type hold; strings through the catalogue (en and de).
  - The layout leaves room for a second value per dimension (the community mean and its number of raters, M4): the row's model has an optional community value and the view hides it while it is nil. No server call and no contract change here.
  - Tests: unit tests of the rules and the row model; a UI test with the harness (M2-T33) that opens a shelf entry with brews and sees the dimension rows and the count.
  - Mac: the `ios` job. Marked `needs-mac-verification` until it passes.

### M2-T45 A setting: include brew photos in the device backup
- status: done (#99; the macOS `ios` job passed on acac882, including the resource-value tests)
- owner: ios-engineer
- depends: M2-T42, M2-T42b
- implements: owner decision of 2026-11-26 ("the iCloud backup should include the photos if the user wishes, to be toggled in the options"); ADR 0033 (brew photos on the device; its first version left them in the backup, as iOS does by default); invariant 6 and the privacy policy (nothing leaves the device on our initiative)
- decision (lead, ADR 0014, no cloud cost; the owner can flip the default in one line): the default is OFF. The app's promise is that brew photos stay on the device, and an iCloud device backup copies them to Apple. The user turns it on in Settings, with a footer that says what each state means. The setting is per device and is not synced to the server (it is not part of the profile, so no contract change).
- acceptance:
  - Settings gets a toggle "Include brew photos in the device backup" (en and de, through the catalogue) with a footer: off, brew photos stay on this phone only and are not restored from a backup when the phone is replaced; on, they are included in the backup of this phone that the user already has with Apple (iCloud or a computer). Default off. 44-point target, a VoiceOver label and value (on, off), the theme's accent tint on the toggle.
  - The setting is applied by `isExcludedFromBackup` on the per-account `BrewPhotos/<account>/` folder (and every file inside, so a photo that moved or was written earlier follows), set again whenever a folder is created, when the setting changes, and at store open (so a restored install or an older folder that was backed up before the setting existed is corrected). Excluded is the default state for a new folder. A test with a temporary folder checks the resource value for both states, for a new photo written after the change, and that the sweep and the account deletion are unaffected.
  - Where the setting is stored: the simplest robust choice for a per-device flag (for example `UserDefaults` with its required-reason entry `CA92.1` added to `PrivacyInfo.xcprivacy`, with the privacy manifest test of #84 extended, or a field in the local store if that is cleaner; say which in the ADR addendum). Not in the profile and not sent to the server.
  - ADR 0033 gets an addendum: the default off, what the backup contains in each state, and that nothing changes for the other app data (the store and label photos keep their current backup behaviour, unchanged by this task).
  - The companion page (`site/index.html` and `site/de/index.html`) says in the privacy text: brew photos stay on the device and are not uploaded; if the user turns on the backup setting, Apple includes them in the backup of that phone (iCloud or a computer), which is Apple's service under Apple's terms. `scripts/site.test.mjs` requires the sentence in both languages. docs/04 gets a line.
  - Tests: unit tests of the setting and its application; a UI test with the harness (M2-T33) that opens Settings and flips the toggle, seeing its value change.
  - Mac: the `ios` job. Marked `needs-mac-verification` until it passes.

### M2-T46 Reference recipes: the dataset from the owner's table
- status: done (the set and its converter are in the repo; tests run in CI)
- owner: lead
- depends: M2-T4 (vocabulary v3)
- implements: owner request of 2026-11-26 (a table of recipes as the basis for the community section); ADR 0034
- acceptance:
  - `scripts/reference-recipes/convert.mjs` reads the owner's table (not in the repo) and writes `contracts/reference/recipes.v1.json`: method ids and the numeric v3 parameters, `inferred` lists, typical ranges per method; no name, link, text, bean, flavour or rating.
  - Rules as in ADR 0034: only the methods the vocabulary has, unclear water bases and out-of-range rows dropped, duplicates collapsed, missing numbers from the method's median and marked inferred, grind words mapped, no jitter, no ratings.
  - `scripts/reference-recipes.test.mjs` (in CI) tests the rules on synthetic rows and the committed set against vocabulary v3.

### M2-T47 Starting-point recipes in the recipe list
- status: done (#101; the macOS `ios` job passed on 32071f3, including the starting-point unit and UI tests; the owner confirms the rights to the compiled table before a release)
- owner: ios-engineer
- depends: M2-T46, M2-T27
- implements: ADR 0034 (reference recipes), ADR 0028 (recipes); owner request of 2026-11-26
- needs: human before a release: the owner confirms the rights to the compiled table (ADR 0034, point 3). Development and TestFlight builds can use the set.
- acceptance:
  - The recipe list gets a "Starting points" section (reference recipes, bundled as a resource from `contracts/reference/recipes.v1.json`, no network, no cost), by method, labelled as reference recipes from published sources, never as community data and never counted as raters. The wording is in the catalogue (en and de).
  - Tapping a starting point shows its numbers (dose, water, ratio, temperature, time, grind) with the inferred ones marked; one action copies it into the user's own recipes (the existing save path of M2-T27, no name, one tap to brew from it). A copied recipe is an ordinary recipe and syncs like one.
  - Only starting points of methods the user can brew are offered, and a recipe whose fields the method's rules do not allow is not shown (the same field rules as the brew form).
  - Typical ranges per method are available to the app for the paid Explore screens (M4) with the label "reference"; not shown to free users in this task.
  - The bundled set is checked in CI against vocabulary v3 (the Node test of M2-T46) and by a unit test that decodes it in the app; a newer vocabulary version needs a regenerated set.
  - VoiceOver labels and values, 44-point targets, Dynamic Type, theme colours, no free text.
  - Mac: the `ios` job. Marked `needs-mac-verification` until it passes.

### M2-T48 Averages in context: markers on the rating sliders, a summary at the top of the coffee, averages on the brew list
- status: done (#103; macOS run green, reviewer approved)
- owner: ios-engineer
- depends: M2-T44, M2-T20
- implements: owner feedback of 2026-11-26 after testing the TestFlight build ("I would want the community ratings and my ratings to be visible as an indication on the slider or right next to where I look at my things, rather than having to scroll down and lose the context"); M2-T44 (the averages of one coffee), ADR 0027 addendum
- decisions (owner, 2026-11-26): the averages appear (1) on the rating sliders, (2) at the top of the coffee's screen, (3) on the brew list rows; on the sliders the marker is shown only after the user has moved that slider (so the average does not anchor the rating); it is for comparison afterwards.
- note: the community numbers do not exist before M3 and are paid beyond the overall score (M4); this task shows the user's OWN averages and leaves the community slot (optional value, hidden while nil) where M4 attaches the community mean. Anchoring is the reason for "after the slider has been moved".
- acceptance:
  - **Rating sliders** (`RatingScreen`): each criterion slider gets a marker (a small tick or diamond in a Theme colour distinct from the thumb, never the system blue) at the mean of the user's OTHER rated, not removed brews of the same shelf entry (the brew being rated is left out), with its number next to the slider ("Your average for this coffee 7.5"), only once the user has set a score for that criterion in this rating, and only when at least one other rated brew has that criterion. Editing an existing rating shows the markers at once (the score is set). The marker updates when the user moves the slider no further (it is a fixed average, not the live score). It never changes the slider's value or behaviour.
  - A community marker slot: the same row model gets an optional community value (mean and number of raters), drawn as a second marker with its own label while non-nil and hidden while nil (M4; free users see only the overall, ADR 0027 addendum and M4 scope). No server call, no contract change here.
  - **Top of the coffee screen** (`ShelfEntryEditorScreen`): a compact summary row at the very top for a stored entry with rated brews: the mean overall score and the number of rated brews ("Overall 7.4, rated brews 3"), a tap scrolls to or expands the dimension section of M2-T44 (which stays as it is). Empty and one-brew states as in M2-T44, no zeros.
  - **Brew list rows** (`BrewListScreen`): each rated row shows its own overall score and, next to it, the coffee's average overall ("avg 7.4") so a brew is read against the others at a glance; unrated rows show neither; one rated brew shows no average.
  - All numbers come from the existing pure function `StatisticsRules.coffeeAverages` (extend it with an "excluding this brew" parameter; no second implementation) and are tested with fixtures: the brew being rated is excluded; a removed brew; an unrated brew; an older vocabulary version; two bags of the same bean (each own brews only); one other rated brew; none.
  - VoiceOver: the slider keeps its label and value ("Aroma, 7 of 10"); the marker is one extra element or the slider's hint, read as "Your average for this coffee, 7.5 of 10", available after the score is set; the summary row and the brew list averages have labels and values; 44-point targets, Dynamic Type (marker labels stack or move under the slider at accessibility sizes), colours only from Theme, strings through the catalogue in en and de (no plural forms), no typed text.
  - Tests: unit tests of the pure function change and of the rating model's marker state (hidden before the score is set, shown after, shown when editing, excluded brew); UI tests with the harness (M2-T33, Debug-only) for the marker after moving a slider, for the summary row, and for the brew list averages. The strengthened navigation test stays green.
  - Mac: the `ios` job. Marked `needs-mac-verification` until it passes.

### M2-T49 Averages on the shelf list: per bag and per product
- status: done (#108; macOS run green)
- owner: ios-engineer
- depends: M2-T44, M2-T48
- implements: owner feedback of 2026-11-26 after testing the build ("I am missing the averages for a Packung"; chosen: on each bag in the shelf list, and across all bags of the product); ADR 0027 addenda
- note: "bag" is a shelf entry (one Packung); "product" is the bean (catalogue id) across all the user's bags of it. Own numbers only; the community slot of M4 stays where it is.
- acceptance:
  - Each row of the shelf list (`ShelfRowView`) shows, under the bag's name, the bag's mean overall score and its number of rated brews ("Overall 7.4, 3 rated brews") when the bag has at least one rated brew; nothing (no zeros) otherwise.
  - When the user has more than one bag of the same bean, each of those rows also shows the product's mean over all those bags ("All bags 7.1, 5 rated brews"); with one bag the product line is not shown (it would repeat the bag line). The coffee's screen (`CoffeeSummaryRow`) shows the same product line under the bag summary under the same rule.
  - Numbers come from `StatisticsRules` (extend `coffeeAverages` or add one pure function next to it; no second implementation): removed and unrated brews are left out, brews of other beans never count, two bags of one bean combine for the product line and stay apart for the bag line.
  - One batched read for the whole list (not one fetch per row); the list stays responsive with 200 bags.
  - VoiceOver: each row reads name, bag average and product average; Dynamic Type (lines wrap, no truncation at accessibility sizes); colours from Theme; strings through the catalogue in en and de; no typed text.
  - Tests: unit tests of the pure function and of the shelf model rows (none, one rated brew, two bags of one bean, a removed brew, an older vocabulary version); a UI test with the harness for the row text. Mac: the `ios` job; `needs-mac-verification` until it passes.

### M2-T50 Statistics: a method drop-down instead of one long screen
- status: done (#109; macOS run green)
- owner: ios-engineer
- depends: M2-T28
- implements: owner feedback of 2026-11-26 ("build a drop down switcher for the preparation types, the screen scrolls far too long"; chosen screen: Statistics); ADR 0027
- acceptance:
  - The statistics screen has a menu picker at the top (a `Picker` with the menu style) with "All methods" and every method that has rated brews, labelled from the vocabulary; the choice filters the per-method sections: the screen shows the taste profile, flavour notes, best bean and buy-again numbers of the chosen method only, and all of them for "All methods". The per-method sections that listed every method one after another are replaced by this switcher.
  - The choice is kept while the screen is open and across launches (UserDefaults, one method id or "all"; an unknown or no-longer-present id falls back to "All methods"). Nothing is typed.
  - The method thresholds of `StatisticsRules` (enough rated brews for a per-method profile) apply unchanged; a method below the threshold shows the empty state of that section, not zeros.
  - The numbers for a method come from the existing `StatisticsRules` functions with a method filter, not a second implementation; tests: filter on each method, "all" equals today's output, a method without rated brews, a removed brew, an older vocabulary version, the saved choice and the fallback.
  - VoiceOver (the picker has a label and value), Dynamic Type, Theme colours, en and de strings, 44-point target, a UI test that picks a method and sees the sections change. Mac: the `ios` job; `needs-mac-verification` until it passes.

### M2-T51 Sign out moves into the settings
- status: done (#107; macOS run green)
- owner: ios-engineer
- depends: M2-T29, M2-T31
- implements: owner feedback of 2026-11-26 ("move the sign-out button into preferences, it does not belong on the main screen")
- acceptance:
  - The "Sign out" toolbar button that `AuthGate` adds to every signed-in screen is removed. The settings screen gets a "Sign out" row (in its account section, next to the account deletion) with the same confirmation dialog and the same behaviour (`auth.signOut()`), identifier `settings-sign-out`.
  - No other screen shows a sign-out control; the navigation bars of the shelf and the other screens have only their own items.
  - Existing tests that tap `sign-out` are moved to the settings route; a static or UI test fails if `sign-out` is back on the shelf toolbar.
  - VoiceOver, Dynamic Type, en and de strings (existing keys reused), no typed text. Mac: the `ios` job; `needs-mac-verification` until it passes.

### M2-T52 The bag's averages: one section with a method switcher
- status: done (#111; macOS run green)
- owner: ios-engineer
- depends: M2-T44, M2-T50
- implements: owner feedback of 2026-11-26 (the bag screen still has two kinds of rating sections, one over all ratings and one more per method; the owner wants ONE section with a drop-down switcher, "All methods" or one specific method); ADR 0027 addendum M2-T52
- acceptance:
  - The bag screen has one averages section: a menu `Picker` row ("Method"; "All Methods" plus each method with at least `StatisticsRules.minimumRatedBrews` rated brews of this bag, vocabulary labels, vocabulary order) above the criterion rows. The separate per-method sections are removed.
  - The rows, the rated-brew count and the footer follow the choice: "All Methods" equals today's all-ratings numbers; a method shows that method's rows and its rated-brew count.
  - The choice is view state only (resets when the screen is left; not persisted, no UserDefaults); an option that disappears (a brew removed) falls back to "All Methods".
  - The summary row at the top of the screen and its scroll anchor `coffee-averages-section`, the community slot for M4, the empty and one-brew states and `coffee-averages-count` keep working; 44-point target, VoiceOver label and value for the picker, Dynamic Type, Theme colours, en and de strings from the catalogue (orphaned keys removed), nothing typed.
  - The numbers come from `CoffeeAverages.methods`, no second implementation. Tests: unit tests of the options, the fallback, "All" equals the unfiltered rows, a method equals its entry; a UI test with the harness that picks a method and sees the count change and the per-method sections gone. Mac: the `ios` job; `needs-mac-verification` until it passes.

### M2-T53 Consent texts follow the nightly rebuild
- status: done (#127; macOS run green)
- owner: ios-engineer
- depends: M2-T29
- implements: owner decision of 2026-11-26/27 (ADR 0035): withdrawing sharing removes the user's ratings from the community numbers at the next successful nightly update, the personal log is untouched; re-consent counts all rated brews again, ratings made before the first consent too; deleting a brew or the account removes its ratings at the next successful nightly update; community numbers are up to about a day old
- acceptance:
  - Strings only, en and de, same keys: `settings.consent.footer`, `onboarding.consent.message`, `account_deletion.confirm.message`, `account_deletion.settings_footer`, with their comments; the companion pages `site/index.html` and `site/de/index.html` (privacy section) say the same. No typed text controls, no plural variations.
  - The old phrases ("already counted stay counted", "bereits gezählte bleiben gezählt") appear nowhere under `ios/` or `site/`; a static test in `scripts/ios-scripts.test.mjs` fails if they return, and `scripts/site.test.mjs` pins the new site wording.
  - `scripts/check-ios-strings.mjs` passes. Mac: the `ios` job; `needs-mac-verification` until it passes.

### M2-T54 Faster UI tests on the macOS runner
- status: done (#134; macOS run green, the `ios` job 20.5 min against about 31; per-class sums not yet compared with the estimates)
- owner: ios-engineer
- depends: M2-T52
- implements: owner request of 2026-11-27 (the macOS CI runs are too slow). Measured on the last green run: the `ios` job's Test step took 35.5 minutes and the 32 UI test cases summed to 1,666 s: `BrewPhotoViewerUITests` 584 s (5 tests), `BrewPhotoUITests` 407 s (2), `StatisticsMethodPickerUITests` 172 s (1), the accessibility tests 142 s (14), `CoffeeAveragesSwitcherUITests` 77 s, `CoffeeAveragesUITests` 70 s (2), `StartingPointsUITests` 69 s, `AveragesInContextUITests` 65 s (3).
- cause (read from the code, not yet measured on a Mac): the scroll helpers swiped 12 to 25 times (slow swipes, about 3 to 4 s each with the wait for the app to be idle) for an element that can never reach the middle band of the window because it sits at the end of the list (the photo section of the rating form, the first photo of the gallery at the top, the starting points at the end of the recipe list), or for an element that is not in the list at all (the "absent" checks of the statistics, the empty state in the wrong bag, the no-per-method-headers loop); the confirmation dialog helper waited 5 s for an action sheet before looking for the button (up to 4 times per test) where the dialog is not an action sheet; animations ran and each query waited for them.
- acceptance:
  - No test loses an assertion: every test keeps what it proves. A list is still scrolled to its end before something is believed absent (two swipes in a row that move nothing are the end, since one can be swallowed), a tap still happens on a hittable element, and the lessons stay (a List builds only rows near the window, menu option identifiers may not survive on iOS 17+, main-actor test classes, no `try` in assert messages).
  - `CupmarkUITests/UITestKit.swift` holds the shared launch (with `-CupmarkUITestDisableAnimations`), the scroll helpers that stop at the end of the scroll (`scrollToMiddle`, `scrollUntilHittable`, `swipeUpIfPossible`, `scrollToTop`) and the dialog button lookup, which waits once for whichever button shows first.
  - `-CupmarkUITestDisableAnimations` (Debug only, inside `UITestSupport/`, optional beside `-CupmarkUITestScreen`): `UIView.setAnimationsEnabled(false)` and no SwiftUI animation in `UITestRootView`. Without it the app animates as always; a unit test checks the flag. `scripts/check-ios-accessibility.mjs` and `scripts/ios-scripts.test.mjs` stay green.
  - `StatisticsMethodPickerUITests` scans the list once per state for both rows (three scans instead of six) and returns to the top with the status bar tap.
  - Estimated saving (to be confirmed by the per-class sums in the next macOS run's job log): `BrewPhotoViewerUITests` 584 s to about 200 s, `BrewPhotoUITests` 407 s to about 90 s, `StatisticsMethodPickerUITests` 172 s to about 60 s, `CoffeeAveragesSwitcherUITests` 77 s to about 35 s, `CoffeeAveragesUITests` 70 s to about 40 s, `StartingPointsUITests` 69 s to about 40 s, `AveragesInContextUITests` 65 s to about 50 s, the accessibility tests 142 s to about 120 s; about 1,666 s to about 900 s (the Test step from about 35 to about 22 minutes).
  - Not done, as follow-ups if the next run is still slow: one launch for several viewer tests (a launch screen that opens the gallery or the viewer directly), and typed element queries instead of `.any` descendants.
  - Mac: the `ios` job; `needs-mac-verification` until the run is green and the per-class sums are compared with the estimates above.

### M2-T55 The mockup look: shared look and the title screen
- status: done (the owner verified it on a device, 2026-11-29)
- owner: ios-engineer
- depends: M2-T54
- implements: owner request of 2026-11-27 ("I made a mockup of the title screen; design the screens the app has to match the mockup"); extends the coffee look of M2-T41 (ADR 0032)
- reference: `docs/design/title-screen-mockup.webp` (the owner's mockup of the title screen, German) and the promo art in `site/assets/promo/` (`marble.jpg` page background, `crema.jpg` button texture, `cup.svg`; AI-generated for Cupmark, rights in its README, marketing material that the app may reuse). The mockup is a picture of the intended look, not a pixel specification: match its mood and structure, keep what the app already does.
- what the mockup shows: a dark marble background; the app icon and the name "Cupmark" at the top; a shelf with a horizontal carousel of bag tiles (the first tile "Packung scannen", then the user's bags, previous and next arrows, page dots); two large pill buttons with a crema texture ("Cup Shot" with a camera, "Brew hinzufügen"); a section "Dein Regal" with a bean glyph and a rounded card per bag (photo, name, "Gesamt 6,9 (Zubereitungen: 4)", roast date or "Kein Röstdatum", brew count, chevron); a row of four photo tiles (the last four brew photographs); a bottom bar "Statistik | Einstellungen". Colours: espresso browns, cream, amber.
- acceptance:
  - A design pass first, written down in `docs/design/` (short, with the tokens): the shared look as Theme tokens (marble background, crema pill button style, card style, section header with the bean glyph, shelf carousel tile, bottom bar), light and dark, and for every screen of the app (list them) what changes. The marble and crema images go into the asset catalogue (check the app size; one image set each, JPEG, no text in any image).
  - Implement the shared look and the title screen (home) to match the mockup: the carousel with the scan tile first and the user's bags, the two pill buttons, "Dein Regal" with cards that keep today's content and navigation, the bottom bar with Statistik and Einstellungen. Every existing identifier, route and behaviour stays (the UI tests keep passing unchanged unless a layout moved an element, then the test follows the element and keeps its assertion).
  - The two other elements of the mockup are existing product functions (owner, 2026-11-27): **"Cup Shot"** is the "take a picture of a brew" function (M2-T42b), reachable from the title screen; **the four tiles** are the last four photographs taken (the brew photos stored on the device, M2-T42, newest first). Build them as such, with no new data and no network: the tiles read the device's photo store, show fewer than four when there are fewer (nothing when there are none, no placeholder pictures of coffee), and a tap opens that photo in the brew photo viewer (M2-T43b; the tap target is the lead's assumption, confirm it in the pull request). Cup Shot opens the camera flow of M2-T42b; which brew the picture belongs to when it is started from the title screen is the one open point: default to the brew just added or, if none today, the newest brew, with a way to choose another, and say so in the pull request. Photos stay device-only (owner decision, no upload).
  - No regressions of the standing rules: text on the marble and on the pills passes the contrast check (`scripts/check-ios-colours.mjs`, 4.5:1, both appearances; use scrims where needed), Dynamic Type up to the accessibility sizes (no clipped or overlapping text), VoiceOver labels and order, Reduce Motion and Reduce Transparency, 44-point targets; all strings from the catalogue, en and de (the mockup is German; check the German strings match), nothing typed; the carousel works without the arrows (swipe, VoiceOver adjustable action).
  - Mac: the `ios` job; `needs-mac-verification` until it passes. Also check on a device (the owner) and attach screenshots to the pull request. Serialize with other iOS pull requests.

### M2-T56 The mockup look on the other screens
- status: done (T56a, T56b and T56c work on a device; the look of the other screens falls short of the title screen and is task M2-T79, the owner verified it on a device, 2026-11-30)
- owner: ios-engineer
- depends: M2-T59 (the shared look and its art come from T55, T58 and T59)
- implements: owner request of 2026-11-27 (every screen of the app matches the mockup look)
- note: parent task, split on 2026-11-29 into three serialized pull requests (each one macOS run, in this order): M2-T56a, M2-T56b, M2-T56c. The per-screen changes are the table "Every screen and what changes" in `docs/design/title-screen-look.md`. The parent is `done` when all three are `done`.
- sub-tasks: M2-T56a (shared blocks, onboarding, sign-in, lookup, scanner states), M2-T56b (bag screen, brew form, rating, brew list), M2-T56c (recipes, gallery, viewer, statistics, settings, sync issues).
- standing rules for every sub-task (the same as M2-T55 and M2-T59): text on marble only on `marblePlate()` or a solid `Espresso` bar; contrast of every new pairing measured by `scripts/check-ios-colours.mjs` (4.5:1, both appearances, worst pixel) and rerun; Dynamic Type up to the accessibility sizes without clipping; VoiceOver labels and order; Reduce Motion and Reduce Transparency; 44-point targets; strings only through the catalogue, en and de; nothing typed; pictures are `Image(decorative:)` with `.allowsHitTesting(false)` and a button around one has an explicit `.contentShape` (ios/README.md, "Lesson (macOS runs 1 to 7)"); every existing identifier, route and behaviour stays, and a UI test follows a moved element and keeps its assertion. Forms and long lists stay plain and readable: the marble goes behind the screen, not behind dense text. Open Food Facts text stays verbatim.

### M2-T56a Look, part 1: shared blocks, onboarding, sign-in, lookup and scanner states
- status: done (the owner verified it on a device, 2026-11-29)
- owner: ios-engineer
- depends: M2-T59
- implements: owner request of 2026-11-27; `docs/design/title-screen-look.md` ("Every screen and what changes", rows: not configured and vocabulary error, sign in, onboarding and consent, scanner, lookup/confirm/bean detail, bean entry, label photo)
- acceptance:
  - Shared building blocks first, in one place, used by all three sub-tasks: whatever the table needs beyond `marbleBackground()`, `marblePlate()`, `.titlePill`, `ThemeSectionHeader`, `themeCard()`/`cardRow()` and `formBackground()`/`listBackground()` (for example a message-card view for a full-screen state and a chip style on `Surface`) is added to `Theme` once, with a unit test of its tokens. No second copy of a style in a screen.
  - Screens: not-configured and vocabulary-error states (marble, text in a card); sign in and sign in again (marble, pill for the main action, Apple's own button unchanged); onboarding and consent (marble header with the bean glyph picture, a card per step, pill "continue"; consent choices and their defaults unchanged); scanner (camera stays full screen; the fallback and denied-access states on marble with cards and pills); lookup, confirm, bean detail and found-bean sync (card for the bean, pills for Confirm and Reject, header style, Open Food Facts text verbatim); bean entry (plain list, header style, pill for Save); label photo section and uploads (cards and pill buttons inside the form).
  - Tests: unit tests for the new Theme tokens and any layout rule (for example the limit of a pill label at accessibility sizes); existing UI tests for onboarding, sign-in, scan, lookup, confirm and bean entry pass unchanged or follow a moved element with the same assertion; every existing accessibility identifier on these screens is still present (a test lists them); `scripts/check-no-free-text.sh` passes and no `TextField` or `TextEditor` appears.
  - Contrast: `scripts/check-ios-colours.mjs` extended for any new pairing (card on marble, text on the message card, pill labels in these screens) and rerun, both appearances, all at least 4.5:1; the numbers go into `docs/design/title-screen-look.md`.
  - Strings in en and de for every new string; the string-catalogue check passes.
  - Mac: the `ios` job; status `needs-mac-verification` until it passes, then the owner's device check with screenshots in the pull request. Serialize with other iOS pull requests.

### M2-T56b Look, part 2: bag screen, brew form, rating and brew list
- status: done (the owner verified it on a device, 2026-11-29)
- owner: ios-engineer
- depends: M2-T56a
- implements: owner request of 2026-11-27; `docs/design/title-screen-look.md` (rows: bag screen with averages section and method switcher, brew form, rating screen with photos section, brew list)
- acceptance:
  - Screens: bag screen (shelf entry editor: card summary on top with days since roast and the averages, method switcher as chips on `Surface`, brew list link, the form below stays plain on `formBackground()`); brew form (form stays plain, section headers with the bean glyph picture, the timer as a card, Save as a pill); rating screen (form stays plain, score header card, slider tint and `AverageMarker` unchanged, brew photos section keeps its controls and the delete button of M2-T57); brew list (a card per brew on `listBackground()`, the swipe actions and delete confirmation of M2-T57 unchanged).
  - The 5-rater rule, the averages and markers, the timer, sliders and every vocabulary-driven list behave exactly as before (existing unit tests unchanged); no value is hard-coded in a view.
  - Tests: the existing UI tests for the bag screen, brew form, rating, brew list and brew deletion pass unchanged or follow a moved element with the same assertion; a test lists the identifiers of these screens and finds them all; a layout unit test covers the chips and the summary card at an accessibility text size (no clipping; the label limit rule); sliders keep a 44-point target.
  - Contrast: any new pairing (summary card, chips, score header card) added to `scripts/check-ios-colours.mjs` and rerun, both appearances, at least 4.5:1; the numbers go into `docs/design/title-screen-look.md`.
  - Strings in en and de for every new string; nothing typed; `scripts/check-no-free-text.sh` passes.
  - Mac: the `ios` job; status `needs-mac-verification` until it passes, then the owner's device check with screenshots in the pull request. Serialize with other iOS pull requests.

### M2-T60 Title screen: no title bar, Cup Shot picks the brew after the photo, arrow circles not clipped
- status: done (the owner verified it on a device, 2026-11-29)
- note: the visible name "Cup Shot" was renamed to "Brew Shot" in M2-T86 (owner, 2026-11-30); the text below keeps the old name.
- owner: ios-engineer
- depends: M2-T59
- implements: owner device feedback of 2026-11-29 on M2-T59 (screenshot); `docs/design/title-screen-look.md`, `ios/README.md` (Title screen)
- acceptance:
  - **No title bar:** the "Cupmark" navigation title and the solid espresso bar of the title screen are gone. The gear (`shelf-settings`, `IconSettings`, 44 pt target) sits alone at the top right inside the safe area, over the marble. Contrast of the gear's circle on the marble is measured (`scripts/check-ios-colours.mjs`). The scene, pills and lists move up; VoiceOver order stays top to bottom, and the screen keeps an accessible title for VoiceOver.
  - **Cup Shot picks the brew after the photo:** the menu under the pills (`home-cup-shot-target`) is removed. Cup Shot opens the camera first. Candidate brews are only those brewed in the last 20 minutes (`CupShotModel`, a pure function of the brew time and an injected clock; exactly 20 minutes counts as in). After Use Photo: one candidate gets the photo at once; several candidates show a choice (a sheet or confirmation dialog listing them, labelled like the gallery, newest first) before the photo is saved; cancelling the choice saves nothing. With no brew in the last 20 minutes Cup Shot is dimmed with the hint "Add a brew first (within the last 20 minutes)" (en and de strings), and no camera opens. The 6-photo limit, metadata stripping and device-only store of M2-T42b are unchanged. Result notes (`home-cup-shot-saved`, `home-cup-shot-error`) stay.
  - **Arrow circles not clipped:** the carousel's previous and next arrows (`HomeCarouselView.controls`) show their whole outline at both ends of the row. Find the clip that cuts the outline (the row or list inset, a `.clipped()`, or the borderless button style) and fix it; check every other circle and outline on the title screen for the same fault. A layout test shows the arrow frames, outline included, lie inside the row's visible bounds at the common phone widths.
  - Tests: unit tests for the 20-minute rule (just inside, exactly at, just outside, none, several, order) and the Cup Shot states; UI tests that used the old menu or the navigation title follow the new flow with the same assertions; no hit-testing regression (art images stay decorative with hit-testing off).
  - Standing rules of M2-T55 and M2-T59 hold (identifiers and routes, Dynamic Type, VoiceOver, strings in en and de, nothing typed).
  - Mac: the `ios` job; `needs-mac-verification` until it passes, then the owner's device check.

### M2-T56c Look, part 3: recipes, gallery, viewer, statistics, settings and sync issues
- status: done (merged in #150; the owner verified it on a device, 2026-11-30: the screens work, but their background, iconography and colours are wrong, see M2-T79)
- owner: ios-engineer
- depends: M2-T56b
- implements: owner request of 2026-11-27; `docs/design/title-screen-look.md` (rows: recipes, starting points and recipe detail, photo gallery, photo viewer, statistics, settings with export, account deletion and local data, sync issues and pending beans)
- acceptance:
  - Screens: recipes, starting points and recipe detail (cards; "Brew from this recipe" as a pill); photo gallery (marble behind the grid, filter menus as `Surface` chips, rounded tiles with the title screen's shadow, still reached from the "Galerie" link); photo viewer (details in a card, links as cards, delete stays a destructive button with its confirmation); statistics (a card per block on `listBackground()`, charts keep their colours, the 5-rater rule and the "removed brews count nowhere" rule untouched); settings, export, account deletion and local data (plain form, header style, destructive actions keep the system red, the Statistics row first); sync issues and pending beans (cards, pills for the actions).
  - Tests: existing UI tests for these screens (including the Settings to Statistics route and account deletion) pass unchanged or follow a moved element with the same assertion; a test lists the identifiers of these screens and finds them all; a layout unit test covers the gallery grid and the filter chips at an accessibility text size (columns drop, nothing clipped); the photo tiles stay device-only (no network call is added, existing tests unchanged).
  - Contrast: new pairings (gallery chips on marble, viewer card, statistics cards, sync-issue cards and pills) added to `scripts/check-ios-colours.mjs` and rerun, both appearances, at least 4.5:1; the numbers go into `docs/design/title-screen-look.md`. With this task the table of that document is marked done for every row.
  - Strings in en and de for every new string; nothing typed; `scripts/check-no-free-text.sh` passes.
  - Mac: the `ios` job; status `needs-mac-verification` until it passes, then the owner's device check with screenshots in the pull request; M2-T56 becomes `done` with this one. Serialize with other iOS pull requests.

### M2-T57 Bug: a brew cannot be deleted from the app
- status: done (the owner verified it on a device, 2026-11-29)
- owner: ios-engineer
- depends: M2-T55
- implements: owner bug report of 2026-11-29 ("I believe I cannot remove / delete brews, I cannot find the button"); docs/04-specification.md, F2 and the personal statistics ("removed brews count nowhere")
- acceptance:
  - First find out whether the function exists and is only hidden, or is missing: `BrewListScreen` has a leading swipe action but no delete, while the store, outbox and sync already handle brew deletion (`DELETE /brews/{id}` exists in the contract). Report which it is in the pull request.
  - A brew can be deleted from the brew list (trailing swipe, destructive, with a confirmation) and from the brew's detail or rating screen (a visible delete button), with the same wording as the other delete flows. Strings in the catalogue, en and de, nothing typed, a VoiceOver action, a 44-point target.
  - Deleting writes through the existing local store and outbox, so it syncs like other deletes and works offline. The brew's device-only photos are removed with it (M2-T42). The shelf entry's brew count, the bag averages and the personal statistics update.
  - Unit tests cover the local delete, the outbox entry and the photo cleanup; a UI test covers the confirmation (cancel keeps the brew, confirm removes it).
  - Mac: the `ios` job; `needs-mac-verification` until it passes, then the owner's device check. Serialize with other iOS pull requests; this task goes before M2-T56 if M2-T56 has not started, because it is a bug.

### M2-T58 Title screen art: marble, shelf, bags and button textures (generated with fal.ai)
- status: done (the owner verified it on a device, 2026-11-29)
- owner: ios-engineer
- needs: human
- depends: none
- implements: owner device feedback of 2026-11-29 ("render proper art for the marble brown background", "for the shelf and bags", "for the buttons"; "use fal.ai to get the art; you can use a model with reference images to generate closely matching art")
- reference: `docs/design/title-screen-mockup.webp` (the owner's mockup: dark brown veined marble, a wooden shelf with kraft-paper and black bags, crema-textured pill buttons) and `site/assets/promo/` (marble.jpg, crema.jpg; the existing AI art and its README with the rights statement and seeds).
- acceptance:
  - The owner provides the fal.ai key through the environment's credential form (`request_credential` for the fal.ai hosts), and approves the spend. The lead states the expected cost first: a few dozen image generations, at most a few euro in total at the model's list price; the lead reports the real count and cost. No key, token or prompt secret goes into the repo.
  - A reproducible generation script `scripts/art/generate-title-art.mjs` (Node, no new dependency, no key in the file: the key is read from the environment by the credential mechanism, never printed) with the prompts, the model id, the seeds and the reference image recorded in `scripts/art/README.md`; the generated files are committed under `art/title-screen/` together with the originals' sizes. Use a model that takes a reference image (image-to-image or an edit model) with the mockup as the reference so the result stays close to the mockup's look.
  - As built (2026-11-29): instead of one `generate-title-art.mjs` the tooling is a per-call wrapper (`scripts/art/fal.mjs`, `run.sh`, `rembg.sh`) plus the Pillow scripts, and the 20 calls are listed with prompts, seeds and references in `scripts/art/README.md`; the raw model outputs are not committed (they would double the size), only what ships in the catalogue, and `art/title-screen/` holds the rights README. The pill images have no 9-slice settings: use `resizable(capInsets:)` with about 90 px ends (M2-T59).
  - The art, each as its own asset-catalogue image set (no text, no logo, no readable label in any image, no real person; check the rights statement of the model and write it into the README like `site/assets/promo/README.md` does):
    - a dark brown veined marble background, seamless enough to cover the whole screen (portrait, about 1290x2796 source scaled down to what is needed; the runtime multiply tint of the current cream marble goes away);
    - a wooden shelf board (a transparent PNG or HEIC with alpha), and two or three bag illustrations (kraft paper, dark, and a plain one) as transparent images, each sized so the whole shelf scene is **at most 20 % of the screen height** (about 170 pt on a 852 pt screen), with the bag label area left plain so the app draws the bag's name on it;
    - textures for the two pill buttons (a dark crema pill and an amber pill) as 9-slice or stretchable images, and the plain bar/card plate if the mockup needs one.
  - App size: the added assets total at most 1.5 MB (HEIC or optimised JPEG/PNG, one image set each, no @3x duplicates that are not needed); the task reports the size.
  - A static test keeps the rules: every art image set exists in the catalogue, nothing is larger than its budget, no image set has a filename with text in it. The licence/rights README exists.
  - The art is judged by the owner on a device; the task is `needs-mac-verification` for the catalogue to build, and `done` when the owner accepts the look.

### M2-T59 Title screen rework after the device test
- status: done (the owner verified it on a device, 2026-11-29)
- owner: ios-engineer
- depends: M2-T58, M2-T57
- implements: owner device feedback of 2026-11-29 on M2-T55; `docs/design/title-screen-look.md` (update it)
- acceptance:
  - **Gallery icon:** the Photo Gallery button leaves the navigation bar of the title screen.
  - **Settings:** Settings becomes a gear button alone at the top right of the screen, inside the safe area (below the status bar and the notch or island), a 44-point target, with its identifier `shelf-settings`. The bottom bar is gone. **Statistics moves into Settings** (a row in the Settings screen, identifier `shelf-statistics` kept for the link, so tests find it); the routes stay.
  - **Photo shots at the bottom of the scroll:** the last-photos strip is part of the scrolling content, at the bottom of the title screen's list (no pinned inset any more, so nothing floats over the cards), with a section header label ("Letzte Fotos" / "Latest photos", strings in en and de) and each tile labelled (a short caption under the tile or on it: the method and the day, from the existing tile label), and a "Gallery" / "Galerie" link in the header that opens the photo gallery (the way to the gallery now that the icon is gone). The Cup Shot target stays as is. At accessibility text sizes the strip becomes a vertical list or two columns, so it is not left out any more.
  - **Shelf and bags:** the carousel uses the new art from M2-T58: the shelf and the bag illustrations, the whole scene at most 20 % of the screen height (a limit read from the screen height, not a fixed number, so it holds on the small phones too), the scan tile as the first item as now; swipe, arrows, page dots and the VoiceOver adjustable action stay. The bag's name is drawn by the app on the plain label area (never in the image).
  - **Buttons:** Cup Shot and Add Brew use the new button art; the font scales down with `minimumScaleFactor` and `lineLimit` so no label is clipped at the larger text sizes (tested at the accessibility sizes in a UI test or a snapshot-free layout unit test). The pill images are 700x180 with round ends and no slice settings: draw them with `Image(...).resizable(capInsets: EdgeInsets(top: 0, leading: 90, bottom: 0, trailing: 90), resizingMode: .stretch)` (or a capsule clip) so the ends do not distort at other widths.
  - **Button text (owner, 2026-11-29):** the pill texts are **dark** espresso on the amber pill (worst-pixel contrast at least 4.5:1, measured by `scripts/check-ios-colours.mjs`; flatten the pill's edge shading if needed), cream on the calm dark pill; on both pills the icon is on the left and the text is **right next to the icon** (icon and text as one centred group, text leading-aligned beside the icon, never far apart), and the **scan tile (bag icon) has its text centred** under the icon; the scan icon is **scaled down** (owner: too large): at most about 40 % of the tile's width, so the tile stays calm next to the bags (the icon scales with Dynamic Type only up to a cap). Art decisions (owner): marble B, bag set A standing on shelf B (layers: shelf back, shadow, bag, shelf front lip), the calm dark pill (mid), the bright amber pill, and the art-rendered icon set replace the SF Symbols (chevrons stay system symbols).
  - **Background:** the marble background uses the new dark marble art; the runtime tint goes away; the contrast check (`scripts/check-ios-colours.mjs`) is updated to the new art (worst pixels), both appearances; Reduce Transparency keeps an opaque plate.
  - The standing rules of M2-T55 hold (identifiers and routes, 44-point targets, Dynamic Type, VoiceOver, strings in en and de, nothing typed), and the lessons recorded in ios/README.md ("Lesson (macOS runs 1 to 7)": decorative images take no touches). The UI tests that used the bottom bar follow the new place of Statistics and Settings and keep their assertions. Because nothing floats over the list any more, `UITestKit.scrollShelfRowIntoReach` may go back to the plain hittable check; keep the helper if a pinned control remains.
  - Mac: the `ios` job; `needs-mac-verification` until it passes, then the owner's device check. If the first macOS run fails in a way the log does not explain, start the Fable investigation at once (next-task skill).

### M2-T62 Trial: run the UI tests on two simulators in parallel
- status: done (trial reverted: see the outcome)
- owner: infra-engineer
- depends: none
- implements: owner request of 2026-11-29 ("the iOS tests really take forever ... I want both"; the owner lifted "leave CI alone" for this change only). Data: the last green `ios` job took 28 min; the UI step 20 min 42 s, of which the 46 UI tests are 985 s, the simulator and runner start-up 244 s, and every test relaunches the app (5 to 6 s each); the unit tests are 47 s.
- acceptance:
  - The `UI tests` step of the `ios` job runs with xcodebuild's parallel testing on two simulator clones (`-parallel-testing-enabled YES -parallel-testing-worker-count 2`, and `-maximum-parallel-testing-worker-count 2` if the flag name needs it: check against Xcode 16.4), the unit tests stay serial, the AccessibilityAuditTests skip and every other flag stay. The scheme is not changed (the command line overrides `parallelizable = NO`), unless the flags need it.
  - Time limits: the step timeouts and the job timeout are re-derived (each step still has its own `timeout-minutes`; the sum is at most the job timeout; the test in scripts/check-workflows.test.mjs follows). A parallel run that stalls still fails fast and the diagnostics step still prints the state of both clones.
  - Measured, not guessed: the lead records in the PR (and in this task) the UI step time before (20 min 42 s) and after, the per-class sums, any test that failed or flaked, the runner's CPU count if the log shows it, and whether the two clones start correctly. The trial counts as good when the UI step is at least 25 percent faster and there is no new failure in two consecutive runs (the PR run and the next run on main or a re-run); a flake or a slowdown means it is reverted in a follow-up commit, with the numbers kept in ios/README.md.
  - ios/README.md describes the parallel run, the worker count and the measured numbers.
  - Mac: the `ios` job.
  - **Outcome (2026-11-29):** the trial ran once (run 46291179369, job 141434949058, head aa595a5) and failed its own rule. The UI step ran 26 min 14 s (the step timeout) and ran 0 of 46 tests: xcodebuild went silent 6 s into the step and no simulator clone was ever created (no booted simulator in either device set, no CupmarkUITests-Runner or testmanagerd). Runner: macos-15-arm64 image 20261123.0558.1, hw.ncpu 3, 7 GiB, Xcode 16.4 (16F6), destination iPhone 16 iOS 26.2. Unit tests passed (1128 tests; the simulator took 2 min 28 s to boot). Step times: checkout 5 s, Available simulators 37 s, Build 1 min 32 s, Unit 5 min 17 s, UI 26 min 14 s, diagnostics 31 s. The same silence after the unit tests happened on a serial run (run 46253630447), so it is a hazard of the image, not proven to be the parallel flags. Serial UI baseline: 19 min 10 s to 22 min 2 s. Decision: the parallel flags are reverted; the runner logging and the improved diagnostics (testing device set, clone loop) stay; guard tests forbid `parallel-testing` in ci.yml. A retry needs the points in ios/README.md. M2-T63 (fewer launches, less scanning) is the better lever.

### M2-T63 Faster UI tests without losing assertions
- status: done (2026-12-04: merged; its checks have run on the macOS runner)
- owner: ios-engineer
- depends: M2-T62
- implements: owner request of 2026-11-29; the per-test timings of the last green run (job 141371031882)
- acceptance (reworded 2026-11-30 to what this task delivers):
  - No test loses an assertion; fewer launches. Measured by the per-class sums of the next macOS run against these (seconds): AccessibilityVoiceOverTests 17 tests 186, BrewPhotoViewerUITests 5 tests 171, HomeScreenUITests 9 tests 139, AveragesInContextUITests 5 tests 130, BrewPhotoUITests 2 tests 100, StatisticsMethodPickerUITests 1 test 74.
  - The four strictly subsumed smoke tests are deleted (the `shelf-scan` check kept in the back-from-rating test); the two `CoffeeAveragesUITests` bag tests are one test; the brew-row label test is folded into the swipe-delete test.
  - The five `BrewPhotoViewerUITests` share one launch (one walk to the viewer through the shelf, five named steps, the delete last); a launch screen that opens the gallery directly is not part of this task.
  - The total number of `XCTAssert`/`XCTFail`/`XCTUnwrap` lines across the UI test classes does not go down except for duplicated set-up checks of a removed launch path; the before and after counts per class are stated below.
  - Mac: the `ios` job; the per-class sums are compared in the PR.
- **Analysis (Fable, 2026-11-29, from the iOS 18.6 run of PR #152: 48 tests, 1090 s; the numbers are estimates from that log):** only 4 tests are strictly subsumed by a longer one (testRatingAppears in the score test, testBrewFormAppears in the stepper test, testPickListEntryAppears in the pick-list test, testShelfAppears in the home tests; about 32 s, no assertion lost, keep one `shelf-scan` line in the back-from-rating test). All merges together are worth about 200 to 220 s (about 20 %). Ranked by seconds per risk: (1) delete the four subsumed smoke tests, 32 s; (2) one bag-screen test in CoffeeAveragesUITests (the rated and the empty bag), 25 s, or 35 s with the summary row; the cheap variant (open bag 2 first) 19 s without merging; (3) read the brew-row labels inside the swipe-delete test, 15 s; (4) the five photo viewer tests on one launch (the delete test last), 45 to 60 s, the largest, with the risk that a failing step hides the later ones; (5) fold the settings, statistics and recipes smoke tests and the photo-section test into their longer tests, about 31 s, which needs an edit of the guard at `scripts/check-workflows.test.mjs:613-627`. Then the home-screen read-only tests on one launch (26 to 30 s, worst diagnostics), back-from-rating with the rating delete test (11 s), the two photo tests and the two slider tests (about 16 s). Cross-class merges lower one class's `XCTAssert` count: reword the criterion below to a total count or keep merges inside a class. Not mergeable: the sign-in, not-configured, onboarding, scanner, lookup and timer smoke tests (each is the only gate that its screen starts). Option for the owner (CI policy, not decided): run the heavy tests that duplicate unit tests (statistics method picker, starting points, coffee averages, the six-photo limit, the largest text size, three of four delete flows, about 360 s) on `main` only and the rest on every PR.

- **Done (2026-11-30, needs a Mac run):** (1) the four subsumed smoke tests are deleted (`testShelfAppears`, `testPickListEntryAppears`, `testBrewFormAppears`, `testRatingAppears`); the shelf's `shelf-scan` check moved into `testBackFromARatingShowsTheBrewList` and the three other tests' first wait now has a failure message; the guard at `scripts/check-workflows.test.mjs` still finds a launch of each audited screen in the gating class. (2) `CoffeeAveragesUITests`: one test, one launch, the rated bag then the empty bag, as two named activities. (3) The brew-row label test is folded into `testSwipingABrewAsksFirstCancelKeepsItAndConfirmRemovesIt` (it reads the labels before the first swipe); that test runs on pull requests, so the label checks now do too, and the skip-list entry of the removed test is gone. (4) `BrewPhotoViewerUITests`: one test on one launch, five named steps (every failure message carries the step; the delete is last; step 4 closes the brew sheet with its Cancel before going Back); the old skip-list entry for the delete test is gone, so the one test runs on pull requests as a whole. No launch screen was added. Moved to M2-T76: the statistics picker scan, the VoiceOver smoke merges, the home-screen, slider and photo merges.
- **XCTAssert/XCTFail/XCTUnwrap lines before and after, per class:** AccessibilityAuditTests file (VoiceOver class) 35 to 36 (the four smoke tests held no assertion of their own; they shared the `appears` helper; one `shelf-scan` assertion added), AveragesInContextUITests 68 to 61 (the seven fewer are the shelf-search and navigation checks that the removed test repeated and `openBrewList` still makes; all 5 label and count assertions moved), BrewPhotoViewerUITests 18 to 19, CoffeeAveragesUITests 14 to 15 (the Back check), StatisticsMethodPickerUITests 17 to 17. Total 152 to 148 in the five classes touched; launches removed: 4 + 1 + 1 + 4 = 10.

### M2-T64 Title screen: pull everything up, less empty space on top
- status: done (the owner verified it on a device, 2026-11-29)
- owner: ios-engineer
- depends: M2-T60
- implements: owner device feedback of 2026-11-29 on the title screen after M2-T60 ("title looks almost good now. pull everything up by a bit. there is now too much empty space on top")
- acceptance:
  - The empty band above the shelf scene is reduced by about 40 to 50 points on a 393x852 phone, measured and written into `docs/design/title-screen-look.md` (the numbers before and after: status bar, the gear's row, the list's own top padding or section spacing, the scene's top). The whole content moves up; nothing is cut off, nothing overlaps the gear's 44-point target or the status bar, and the first bag and the scan tile stay fully visible.
  - Find where the space comes from (the top safe-area inset row for the gear, the List's default first-section top padding, `listSectionSpacing`, the scene row's insets, the marble plate padding) and remove it at the source, not with a negative offset that clips. If the gear can sit over the status-bar band or in the same row as another control without covering a tap target, say so; the lesson stands: nothing pinned over the list swallows touches, art images stay decorative with hit-testing off, no clipped outlines.
  - Layout unit tests for the new top offsets (the scene's top at most N points below the gear row at the default and at the largest text size, and on an iPhone SE height); the UI tests (gear above the content, the scene at most a fifth of the screen, the standing line) keep their assertions and follow the moved elements.
  - Mac: the `ios` job; `needs-mac-verification` until it passes, then the owner's device check (screenshot).

### M2-T65 A score on each bag of the shelf scene
- status: done (the owner verified it on a device, 2026-11-29)
- owner: ios-engineer
- depends: M2-T64
- implements: owner request of 2026-11-29 ("also add a score to a bag in the shelf please"; read as: the bags standing on the shelf scene of the title screen show their score; the lead's assumption, to confirm on the device)
- acceptance:
  - Each bag tile in the title screen's shelf scene shows the user's own average overall score of that coffee (the same number the shelf cards show as "Overall x", `ShelfAveragesModel` or the model behind M2-T49; no new data, no network, no new route) on the bag's plain label area under the name, e.g. "6,9" in the locale's number format, one decimal; a bag with no rated brews shows no score (no placeholder). The score is the user's own data, so the 5-rater rule of the community aggregates does not apply (invariant 4 concerns aggregates only).
  - The name and the score fit the label area at the default and at the largest text size (the name scales down and wraps; the score keeps a minimum size) with no clipping; contrast of the score on the label plate pinned in `scripts/check-ios-colours.mjs` (both appearances, at least 4.5:1); the VoiceOver label of the tile includes the score ("Overall 6.9") and keeps its identifier `home-bag-tile`; the tile's tap target and the carousel logic are unchanged.
  - Tests: a unit test for the score text (rounding, locale, none when unrated) and the tile's accessibility label; a UI test that the seeded bag with rated brews shows its score and the unrated bag shows none, keeping every existing assertion.
  - Mac: the `ios` job; `needs-mac-verification` until it passes, then the owner's device check.

### M2-T66 A bag can be finished: the contract and the backend
- status: done (the owner verified it on a device, 2026-11-30, with M2-T67 and M2-T68)
- owner: contract-keeper, then backend-engineer
- depends: M2-T62
- implements: owner request of 2026-11-29 (current bags on the shelf, finished bags in the shelf section); ADR 0038
- acceptance:
  - `contracts/openapi.yaml` (next minor version): a boolean `finished` (optional, default false, never a string) on the shelf entry values in the request and the response; the export column `finished` (x-csv-columns, the description list and the table; the lint keeps the three in step); the drift tests and `npm run check:generated` pass; no vocabulary change.
  - The backend stores and returns it on create, read, list and replace (`PUT`), keeps the 409 and the other rules of M1-T10 and M1-T11 unchanged, writes it in `GET /export`, and an entry without the field stays without it in the responses (absent means false; the API returns the value as stored, clients treat absent as false) and exports as `false`. Unit and DynamoDB Local tests cover each route and the CSV header, and that the nightly aggregates (M3) are unchanged by it.
  - No AWS resource changes; no secrets. Docs: docs/05 (data model) and docs/04 (F2 shelf) mention the flag.

### M2-T67 A bag can be finished: the app's store, sync and API types
- status: done (the owner verified it on a device, 2026-11-30, with M2-T66 and M2-T68)
- owner: ios-engineer (start it on the stronger model, as it changes the store and sync)
- depends: M2-T66
- implements: ADR 0038
- acceptance:
  - The body of every create and replace reflects the current `finished` (PUT is a full replace: an omitted `finished` clears the stored flag, also from an older app build, so a finished bag must send `true`; `false` may be sent or omitted, decide and test). A server value that is absent counts as false. The shelf comparisons use plain `!=` on `ShelfEntryInput` (`Puller.swift` ~289 and the adoption match after an unanswered create, `SyncEngine.swift` ~354, ADR 0025): if the app sends `false` explicitly or an older build leaves a server `true` that the local value lacks, compare with a helper that treats absent as false, and test both spots with a fake server that echoes the stored values (including an entry the server holds with `finished: true` and a local value without it, which must not be re-applied on every pull).
  - `scripts/generate-ios-api.mjs` output carries `finished`; the local store gets a schema version for the new optional attribute (default false) with a migration test from the previous schema; the outbox and sync send and pull it with the shelf entry (conflict rules of ADR 0025 unchanged); `AccountStore` has a function that sets it and queues the update.
  - Unit tests: the migration keeps every item and the outbox; the set function queues one update; a pull of an entry with and without the field; offline set and sync later.
  - Mac: the `ios` job.

### M2-T68 A bag can be finished: the screens
- status: done (the owner verified it on a device, 2026-11-30)
- owner: ios-engineer
- depends: M2-T67
- implements: ADR 0038; owner request of 2026-11-29
- acceptance:
  - Editor note (M2-T67 review): `ShelfEntryEditorModel` reads `finished` once when it opens; if a pull or the swipe action changes it while the editor is open, saving another edit writes the old value back (last write wins, like every other field). The switch on the bag screen should write through `AccountStore.setFinished` at once, not through the draft, or the draft must be refreshed when the flag changes.
  - The shelf scene of the title screen shows only the bags that are not finished (after the scan tile); with no current bag it shows the scan tile only (no arrows or dots). The "Dein Regal" list shows all bags: the current ones first, then a group "Finished" / "Aufgebraucht" (dimmed, with the score, the chevron and the same navigation). The brews, averages and personal statistics of a finished bag are unchanged.
  - The bag screen has a switch "Finished" (identifier, VoiceOver label, 44 pt target); the cards have a swipe action "Mark as finished" / "Put back on the shelf" (a plain tinted button, no row-removal animation); both write through the store function of M2-T67; the carousel selection moves to a valid bag when the selected one is finished.
  - Strings in en and de; nothing typed; contrast of the dimmed group pinned in `scripts/check-ios-colours.mjs`; unit tests for the split (current, finished, none) and the carousel selection; UI tests (mark finished: the bag leaves the scene and appears under Finished; put it back).
  - Mac: the `ios` job; `needs-mac-verification`, then the owner's device check.

### M2-T70 Add Brew: change the bag before the brew starts
- status: done (the owner verified it on a device, 2026-11-30)
- owner: ios-engineer
- depends: M2-T68
- implements: owner request of 2026-11-29 ("when i tap add brew i want to be able to change the package selection")
- acceptance:
  - Add Brew on the title screen starts with the selected bag (carousel selection or, from M2-T71, the default bag). Before the brew form opens, or on its first screen, the user can change the bag to any current bag of the shelf (not finished ones, M2-T68), by tapping the bag: a pick list of the shelf bags as cards with the same name, score and photo cue as the shelf, never typed text; one tap changes the bag and returns to the form; the previous bag is not lost if the user goes back.
  - No new route that swallows the Cup Shot flow (Cup Shot still asks for the brew after the photo, M2-T60); the brew form keeps its identifiers; the chosen bag is the bag the brew is saved on (`AccountStore.addBrew` shelf entry), checked by a unit test on the model and a UI test (change the bag, save, the brew is on the other bag's list).
  - Strings in en and de; 44 pt targets; VoiceOver says which bag is selected and that it can be changed; contrast pinned in `scripts/check-ios-colours.mjs` if a new pairing is used.
  - Mac: the `ios` job; `needs-mac-verification`, then the owner's device check.

### M2-T71a Bag order: the contract (position on the shelf entry)
- status: done (merged in #162; the macOS `ios` job passed on the third run)
- owner: contract-keeper
- depends: M2-T68
- implements: ADR 0041 (contract step of M2-T71)
- acceptance:
  - `contracts/openapi.yaml` 0.8.0 (minor, not breaking): an optional integer `position` (minimum 0, maximum 9999) on the shelf entry values; no vocabulary change, no free text; the export column `position` after `finished` (the contract lint requires every shelf field to be a column; an entry without a position exports an empty cell); the regenerated zod and Swift types are committed (`npm run check:generated` in `backend/`, `scripts/generate-ios-api.mjs`); contract tests accept 0 and 9999 and reject -1, 10000, 1.5, a string and null; docs/04, docs/05 and ADR 0041 mention it.

### M2-T77 Bag order: backend passes position through
- status: done (CI passed: the DynamoDB Local cases ran green in #163)
- owner: backend-engineer
- depends: M2-T71a
- implements: ADR 0041
- acceptance:
  - The backend stores and returns `position` on create, read, list and replace (PUT) as given (absent stays absent), keeps every other rule unchanged, and the nightly aggregates are unaffected; unit and DynamoDB Local tests cover each route. The export has the column (M2-T71a); add a test that an entry without a position exports an empty cell. No AWS resource changes.

### M2-T78 Bag order: store, sync and screens
- status: done (2026-12-02: the owner confirmed on the phone that the bag order works, the drag and the move actions; #174 and the in-carousel gesture fix)
- owner: ios-engineer (model: opus for the store and sync)
- depends: M2-T77
- implements: ADR 0041
- follow-up (2026-11-30, owner's device report): a long press on a tile lifted the whole shelf list row and the order could not be changed, because `.draggable` / `.dropDestination` on a tile inside a `List` row make the list cell the drag source. Replaced by an in-carousel gesture (`LongPressGesture(0.35 s)` sequenced before `DragGesture`, `BagReorder` arithmetic with `BagReorderTests`, ADR 0041 note); the status stays needs-mac-verification. The owner re-checks on device: long press a tile, drag sideways, the others make room, drop reorders; swiping the carousel still scrolls; a tap still opens the bag. Known risk: on iOS 18 a gesture on scroll content can block the scroll pan; if swipes die, use `simultaneousGesture` and suppress the link while dragging; the fallback is to drop the drag and keep the buttons and the accessibility actions. Seen on the first macOS run: a plain `.gesture` on the tiles stopped the carousel swipe (`testSwipingReachesTheLastBagAndThePageValueFollows`); the gesture is now `.simultaneousGesture` and the link is disabled while a bag is lifted.
- acceptance:
  - The store (new schema version, migration test), sync (always send the current `position`, absent read as none; conflict rules of ADR 0025) and the screens of M2-T71 below: the order in the shelf scene by drag and drop and by "Move up" / "Move down", the default bag for Add Brew, new bags at the front, finished bags leave the order. Mac: the `ios` job.

### M2-T71 Order the bags on the shelf; the first bag is the default for Add Brew
- status: done (2026-12-02: the contract M2-T71a, the backend M2-T77 and the app M2-T78 are done; the owner confirmed the order of the bags on the phone)
- adr: docs/decisions/0041-bag-order-on-the-shelf.md (accepted 2026-11-30): optional integer position, synced, new bags at the front, finished bags leave the order; next step contract-keeper (minor version), then backend, then ios (opus) as separate PRs
- owner: ios-engineer (store and sync on the stronger model if it changes them)
- depends: M2-T78
- implements: owner request of 2026-11-29 ("tap/drag/change the order of bags on my shelf in order to set the default brew selected when the button is pressed")
- acceptance:
  - The user can change the order of the current bags in the shelf scene by drag and drop (long press, then drag) and by a VoiceOver and keyboard alternative (a "Move up" / "Move down" action; no drag-only control); the first bag is the default bag that Add Brew uses (M2-T70 lets the user change it for one brew). The default is visible on the title screen (the first bag in the scene carries a small mark, with a VoiceOver hint) and the order has no effect on the shelf section list unless the lead decides otherwise in the ADR.
  - Decision to record as an ADR first (lead, ADR 0014): where the order lives. Recommended: an integer `position` per shelf entry, stored in the local store (schema version) and synced as a number in the contract (a minor contract version, contract-keeper first) so the order survives a new device; without sync the order is local only. No free text, no vocabulary change, no cloud cost (one number on an existing item).
  - New bags join at the front or the back (decide in the ADR; the default for a newly scanned bag is the front, because the user is about to brew it). Finished bags (M2-T68) leave the order and return at the end when put back.
  - Tests: store tests for order changes, new bags and finished bags; sync tests if the field is synced; a UI test that dragging or the move action changes which bag Add Brew opens with. Layout of the carousel and the "standing on the shelf" scene unchanged.
  - Mac: the `ios` job; `needs-mac-verification`, then the owner's device check.
  - Follow-up for the next contract patch (contract-keeper): the `position` description in `contracts/openapi.yaml` says a client sorts on (position, creation time, id); the app sorts on (position, purchase date newest first, local creation time newest first, local id), ADR 0041 "Store and sync notes" (M2-T78). Align the wording; no schema change.
### M2-T69 Pin the CI simulator to iOS 18.6 and add a stall watchdog
- status: done (2026-12-04: merged; its checks have run on the macOS runner)
- owner: infra-engineer
- depends: M2-T62
- implements: owner request of 2026-11-29 (the owner lifted "leave CI alone" for this change only); the stalls after the unit tests in runs 46253630447 and 46291179369, both on iOS 26.2 (`OS=latest`)
- acceptance:
  - `SIMULATOR_DESTINATION` in `ci.yml` (and `ios-audits.yml`, which a test keeps equal) is `platform=iOS Simulator,name=iPhone 16,OS=18.6`: the newest 18.x of runner image macos-15 20261123 (Xcode 16.4); iOS 17 is the app minimum. The first run on 18.6 is a trial: the UI layout checks were verified on 26.2; if one fails on layout, investigate, do not revert blindly.
  - `scripts/ci/xcodebuild-watchdog.sh <silence-seconds> <max-attempts> -- <command...>` kills a command that prints nothing for the silence window (whole process group), runs `WATCHDOG_RECOVER`, retries up to the attempt limit, then exits 1; a command that ends on its own returns its own code with no retry. Tests with fake commands in `scripts/ci/xcodebuild-watchdog.test.mjs`, run in the `contracts` job; `scripts/ci/` is in the `ios` path filter.
  - `Unit tests` runs under it with 300 s and 2 attempts (step timeout 16), `UI tests` with 360 s and 2 attempts (step timeout 34); the job timeout is the sum, 74. `scripts/check-workflows.test.mjs` follows. ios/README.md describes the watchdog and how to read its log lines.
  - Mac: the `ios` job; `needs-mac-verification`. Neither the script on macOS bash 3.2 nor the pinned simulator could be tried on Linux.

### M2-T72 Lock the app to dark mode
- status: done (the owner verified it on a device, 2026-11-30: always dark with the phone on Light and on Dark, status bar text readable; the VoiceOver gear order was not tested)
- owner: ios-engineer
- depends: M2-T69
- implements: owner device feedback of 2026-11-29 ("i just turned light mode on... the boxes are very light. can you lock the app to permanently be in dark mode?"). A product decision without cloud cost, taken by the lead (ADR 0014): the app is dark in both system appearances.
- acceptance:
  - The app always renders in its dark appearance, whatever the system setting: `UIUserInterfaceStyle = Dark` in the app's Info.plist (so the status bar, system sheets, pickers, keyboards, alerts, the share sheet and the launch screen follow) and, as a belt and braces, `.preferredColorScheme(.dark)` at the root. Not offered as a setting. Short ADR (next number): why, what it costs (the light values of the colour sets are no longer shown; they stay in the catalogue as the fallback of the colour sets, so a later light mode needs no art or contrast work, and `scripts/check-ios-colours.mjs` keeps checking both).
  - Everything that reads `colorScheme` (scan icon choice in `HomeCarouselView`, the Sign in with Apple button colours) is checked: with the scheme always dark the code paths still look right; no dead light-only branch is added.
  - Tests: a static test that Info.plist has `UIUserInterfaceStyle` = `Dark` and the root applies `.preferredColorScheme(.dark)`; the UI tests run as before (they already run in the simulator's default appearance, check that none assumes light); `docs/design/title-screen-look.md` and ios/README.md updated (the appearance rule; the light values of the colour sets are fallback only).
  - Mac: the `ios` job; `needs-mac-verification`, then the owner's device check with the phone set to Light and to Dark (the screens, the keyboard-free pickers, the share sheet for export, the Sign in with Apple sheet, the status bar).

### M2-T73a Vocabulary v4: the nearby search radii
- status: done (2026-12-04: merged; its checks have run on the macOS runner)
- owner: contract-keeper
- depends: M2-T68
- implements: the first acceptance bullet of M2-T73
- acceptance:
  - Vocabulary v4 is published and locked: `roaster_radii` (`km_10`, `km_25`, `km_50` default, `km_100`) and `coffee_shop_radii` (`m_250`, `m_500`, `m_1000` default, `m_2000`) in `shelf.json`, each entry with `meters` and `is_default`; labels in en and de; v1 to v3 untouched. The lists are never in the API (`UNBOUND_LISTS`); `VocabularyVersion.maximum` is 4 and the backend accepts versions 1 to 4. Swift and TypeScript regenerated (`Vocabulary.RoasterRadius`, `Vocabulary.CoffeeShopRadius`); the Xcode project bundles v4. Tests: contracts, generators, backend.
  - `setEditedParameters` (BrewParameterRules.swift) treats a brew of v3 or later as having method rules, so an edited v3 brew keeps v3 and is conformed; a v2 brew has none (test for both).
  - Mac: the `ios` job builds the app against the regenerated files and runs the unit tests; `needs-mac-verification` until it has passed, then `done`.
  - Deploy order: the backend (it accepts `vocabulary_version` 1 to 4) must be deployed to dev before a v4 app build is installed. Merge, confirm the dev deploy of the merge commit, and only then install the app.

### M2-T73 Nearby roasters and coffee shops (MapKit, free tier)
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- owner: ios-engineer (umbrella: the radius vocabulary is M2-T73a, the app work is M2-T73b)
- depends: M2-T73a
- implements: owner request of 2026-11-29 (nearby roasters within 50 km and coffee shops within 1 km, both radii configurable in Settings; MapKit, free tier); the entry "Owner request for M4 (2026-11-29)" above holds the limits found
- acceptance:
  - Umbrella: done when M2-T73a (the radius vocabulary, v4) and M2-T73b (the app work) are done. The acceptance text is in those two tasks.
  - Note (M2-T73b written, unverified until the macOS run): the app work is in `ios/Cupmark/Nearby/`; the strips sit between the pills and the bag sections of the title screen; the owner's device check judges the real MapKit results, the roaster quality over a large radius, and the App Privacy answers.

### M2-T73b Nearby roasters and coffee shops: the app
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- owner: ios-engineer
- depends: M2-T73a
- implements: M2-T73 (owner request of 2026-11-29); the entry "Owner request for M4 (2026-11-29)" above holds the limits found
- acceptance:
  - Two pickers in Settings, one per list, that pick ids (`Vocabulary.RoasterRadius`, `Vocabulary.CoffeeShopRadius`; no typed number), default `.isDefault`, the search distance is `.meters`; the choice is stored on the device only (never sent to a server). Labels from the catalogue (en and de). `scripts/check-no-free-text.sh` passes.
  - No separate screen (owner, 2026-11-29): the nearby places are two horizontally scrolling strips of tiles (film strips) on the title screen, in their own section directly above the shelf section ("Dein Regal", all bags): the roasters in the top strip, the coffee shops in the strip below it, each sorted by distance, each with a small heading (vocabulary label, en and de). Location is asked "when in use" once at startup (owner, 2026-11-29): the first time the title screen is shown after sign-in and onboarding, so the app is never blocked behind the prompt and the prompt comes with the explanation text (`NSLocationWhenInUseUsageDescription`, en and de); iOS remembers the answer, so the app asks only that once and reads the saved authorisation status afterwards. Allowed: the strips load straight away, with no button. Refused or not determined later: one tile with a button ("Show places near me", en and de) that explains and links to the system Settings (iOS shows the system prompt only once; after a refusal only Settings can change it); no nagging; no background location. A switch in Settings hides the section (the lead's recommendation, no typed text).
  - The search runs through `MKLocalSearch` on the device behind a protocol (a fake in tests): cafés with `MKPointOfInterestCategory.cafe` within the coffee shop radius; roasters with a fixed natural-language phrase per language (app-side constants, not typed by the user) within the roaster radius, results sorted by distance, at most the number MapKit returns; results are shown, never stored, cached or sent to any server (Apple's terms; invariant 1: no place string in the API).
  - Tiles in the app's own look (cards with the generic generated art per kind, name, address, distance, a tap opens the place in Apple Maps), each tile at least 44 pt, the strip scrolls horizontally inside the list row without taking the vertical scroll (lesson: nothing pinned over the list, images decorative with hit-testing off, no clipped outlines; scroll before asserting in UI tests); the title screen keeps its layout (the gear row, the shelf scene, the pills) and the UI tests that measure the gap on top and the scene height keep their assertions; no "Sponsored" label and no logos; nothing affects any rating or ranking. VoiceOver labels; 44 pt targets; contrast pairings pinned; an empty state; a state while searching; an error state (offline, throttled).
  - Privacy: the privacy policy text, the App Privacy answers (location used on the device for the search, not collected by Cupmark: the lawyer confirms) and the privacy manifest are updated; the companion page's "no location" claim is changed (the owner's offline stream is told in the task's report).
  - Tests: unit tests for the radius ids, the search with the fake (order, limits, empty, error, denied), the distance text; UI test with the fake location and the fake search; Mac: the `ios` job, `needs-mac-verification`, then the owner's device check of the real results (roaster quality over a large radius is judged there: if thin, the owner decides whether OpenStreetMap through the backend, option B, is worth its cost).

### M2-T74 Pull requests run the lighter UI tests; the full suite runs on main
- status: done (2026-12-04: merged; its checks have run on the macOS runner)
- owner: ios-engineer
- depends: M2-T69
- implements: owner decision of 2026-11-29 ("please do the heavy tests on main only and the lighter version in every pr"); the analysis in M2-T63
- acceptance:
  - A list `scripts/ci/pr-skipped-ui-tests.txt` (one `Class` or `Class/testMethod` per line, with a comment saying why) of the tests that pull requests skip: StatisticsMethodPickerUITests, StartingPointsUITests, CoffeeAveragesSwitcherUITests, CoffeeAveragesUITests; AveragesInContextUITests/testTheSummaryRowIsAtTheTop, testRatedBrewRowsShowTheirOverall, testTheRatingScreenHasAVisibleDeleteButton; BrewPhotoUITests/testAFixturePhotoIsAddedShownAndDeleted, testTheAddControlIsDisabledAtSixPhotos; BrewPhotoViewerUITests/testDeletingAfterAConfirmation; HomeScreenUITests/testAtTheLargestTextSize (about 500 s of the 1090 s). `AveragesInContextUITests/testSwipingABrewAsksFirst` stays as the one delete-confirmation flow every pull request runs. Everything else, including every smoke test and the whole home screen and gallery path, runs on every pull request.
  - In `ci.yml` the UI tests step adds a `-skip-testing:CupmarkUITests/<entry>` for each line when `github.event_name` is `pull_request`; on `push` to `main` (and any other event) the step runs the full suite exactly as now. The step logs which mode it is in and how many entries it skipped. No other flag changes; the watchdog wraps the same command.
  - Guard tests: every entry names a class or method that exists in `ios/CupmarkUITests` (a rename or a typo fails the Linux check instead of silently running or skipping the wrong test); the file has no duplicates; `check-workflows.test.mjs` pins that the skip applies only to `pull_request`, and that the `main` push runs without any `-skip-testing` for these entries; the heavy tests are not added to ios-audits.yml's weekly run unless it already runs them.
  - Docs: `ios/README.md` (CI section) says what a pull request skips, why (the unit tests cover the numbers and rules; the heavy UI tests only show the screen wiring), that the post-merge run on `main` is the full suite, and that a failure there is a regression to fix at once. ADR 0037's wording is updated if it says every run is the full suite.
  - Mac: the `ios` job on the pull request (lighter) and the run on `main` after the merge (full, first time with the list); `needs-mac-verification` until the post-merge run has passed.

### M2-T75 CI: boot the simulator before the tests, and capture diagnostics inside the watchdog
- status: done (merged in #209; the post-merge main run 46567983983 passed on ios and ios-newest on 2026-12-01; the stall record in ios/README.md still waits for the next real stall)
- owner: ios-engineer (CI only; the lead decides when, only after the next stall)
- depends: M2-T69
- implements: Fable investigation of PR #156 (run 46321692166, 2026-11-29): both attempts of the unit step stalled before any test started (the app launch was still pending after 5 minutes: `Failed to launch app ... "wait_for_debugger" = 1 ... (ipc/mig) server died`); the watchdog's recovery (`simctl shutdown all`, killing CoreSimulatorService) did not clear it, and the diagnostics step ran after everything was dead, so it could not show the stalled state.
- note (2026-11-30, second sighting): the same watchdog test failed again on `main` (run 46407178884, the T80 merge; a timing race: `sleep 2.5` against a 3 s limit on a loaded runner) and the `Available simulators` step (`xcrun simctl list devices available`) hung for 2 minutes on `main` (run 46414511153, the T81 merge, no build had started); both passed on one re-run. Fix the test's timing margin and look at the simulator-list stall here. Earlier note: the watchdog test "a command that exits inside the last poll keeps its exit code, no retry" (`scripts/ci/xcodebuild-watchdog.test.mjs`) failed once on a docs-only pull request (run 46371503674, job `contracts`) and passed on the re-run: it is timing dependent. Make it deterministic (no wall-clock race) as part of this task, or earlier if it fails again.
- note (2026-12-01, done on Linux, unverified on macOS): the flaky watchdog test is deterministic now (a fake `sleep` replaces the poll wait; mutation-checked: removing the "ended during the sleep" guard makes it fail). New `scripts/ci/bounded.sh` (limit and retries, exit 124) bounds the `Available simulators` step (30 s, 2 tries, clear message). New `scripts/ci/boot-simulator.sh` (UDID from the pinned destination, `simctl boot`, `simctl bootstatus <udid> -b` under 180 s) runs in a new `Boot simulator` step before the unit and UI steps (job timeout 74 to 79). `WATCHDOG_DIAGNOSE` in the watchdog runs `scripts/ci/xcodebuild-diagnose.sh` before the kill. Tests with fake commands in `scripts/ci/`; ios/README.md has the section. Left for the Mac run: the three scripts on macOS bash 3.2 and the real `simctl` output format. The third bullet (record the stall) waits for the next stall.
- acceptance:
  - Before the unit and UI steps, boot the pinned simulator explicitly and wait for it (`xcrun simctl bootstatus <udid> -b`, with a timeout of its own), so the boot time is not part of the 300 s silence window and a boot that does not finish fails early with a clear message.
  - The watchdog runs a diagnostics command (an env var `WATCHDOG_DIAGNOSE`, same style as `WATCHDOG_RECOVER`) before it kills anything: `ps` of xcodebuild, the simulator and the test processes, `simctl list devices booted`, a short `log show`, the newest crash reports; its output goes into the step log. Tests with fake commands; macOS bash 3.2 rules.
  - Only if it stalls again: record in ios/README.md what the stall looks like and which step catches it. No change to the pin or the retry count without a new owner decision.

### M2-T85 Long press makes the bag the default
- status: superseded (2026-12-04: the long press was replaced by the tap menu of M2-T123)
- owner: ios-engineer
- depends: M2-T78
- implements: owner request 2026-11-30 (the drag of the bags did not work on the device: a long press makes the bag the default instead)
- acceptance:
  - The drag gesture, `BagReorder` and `BagReorderTests` are removed; a long press (0.5 s) on a bag tile that is not first calls `onMakeDefault`, which `ShelfModel.makeDefault` writes through `moveShelfEntry(_:to: 0)` (same `MoveOutcome`; first bag and unknown id: `nothingToMove`); the bag gets the star, moves first and a haptic is given. On the first bag a long press does nothing.
  - The tile is a `Button` (same label, identifiers, hint, 44 pt) that opens the bag through `onOpen` (the root path); the tile's `BagTileButtonStyle` (a `PrimitiveButtonStyle`) tells a tap from a long press itself, so a long press never opens the bag; the carousel does not swipe (owner decision 2026-11-30: the tiles are a row clipped to the scene and moved by an offset, the arrows page it, VoiceOver users page with the arrows, the page dots and the actions; HomeScreenUITests pages with the next arrow); the arrows and the dots work in pages (tilesPerPage = tiles that fit, from `HomeSceneLayout`; pageCount, selectedPage, `select(page:)` in `HomeCarouselModel`; one page shows neither arrows nor dots; UI tests launch with `-CupmarkTilesPerPage 2` so the two seeded bags still page; Add Brew keeps the default bag on page 1 and the first bag of the page elsewhere; unit tests in `HomeCarouselModelTests`); "Move up", "Move down" and "Make default bag" (en and de) are accessibility actions.
  - Tests: `ShelfOrderTests` (makeDefault), UI test `BagOrderUITests` (long press makes the second bag first without opening it, a tap opens), the guard test in `ios-scripts.test.mjs`, ADR 0041 note.
  - Device check: long press a tile, it gets the star and moves first; a swipe on the carousel does nothing, the arrows page it; a tap still opens the bag; a long press held a long time and released does not open the bag; swipe through the tiles with VoiceOver and confirm the page follows (tiles of another page are hidden, use the page dots and the arrows); check once with the Right-to-Left pseudolanguage that the page offset moves the right way (the manual flip may double); tap and long press on iOS 26 (CI covers iOS 18.6 only); VoiceOver: swipe through the bag tiles; the reading order must be left to right (the UI tests found the accessibility order of the tiles reversed on iOS 18.6; if it is reversed on the phone, fix it with accessibilitySortPriority and a containing element or by dropping the zIndex and drawing the shadows in a separate row).

### M2-T83 The failed-write rollback crashes on the newest iOS (SwiftData)
- status: done (2026-12-01: PR #234 merged as 2452e9c, pinned `ios` job passed; owner re-ran unit tests on the Mac with Xcode 27.2 / iOS 27.2 on main b05d3c9: 1335 tests, 0 failures, no crash, issue #235 stays open only for a runner image with Xcode 27. Earlier notes: lead on the owner's Mac, Xcode 27.2 / iOS 27.2 simulator: reproduced on main 8ecfe49, 2 crashes and 1 failure; the probe E1 to E9, run on the Mac and not in `ios-newest`, says H2; fixed by one fetch of every captured model right after `rollback()` (a refetch, not gated by OS version); with the fix 1295 unit tests, 0 failures, no crash on iOS 27.2. ADR 0025 Addendum M2-T83. Done when the pull request's pinned `ios` job passes on iOS 18.6. Was blocked 2026-11-30: no runner image has Xcode 27.)
- owner: ios-engineer (opus: it changes the store), `reviewer` (opus); ADR 0025 addendum
- depends: M2-T78, M2-T84
- implements: owner's Mac run of 2026-11-30 (Xcode 27.2, iOS 27.2 simulator; CI is Xcode 16.4, iOS 18.6 and passes): 714 unit tests, 1 failure and 3 crashes of the test app, all in the failed-save rollback. The owner's phone runs iOS 26.7.3 (whether iOS 26 is affected is not yet known).
- evidence: `FailedWriteTests.testABrewAddedInsideAFailedWriteLeavesTheOuterChangesAsTheyWere` and `testAShelfEntryAddedInsideAFailedWriteLeavesTheBeanAndTheOuterChangesAsTheyWere` crash: SwiftData fails to cast `DefaultStoreSnapshotValueFuture` to `Array<StoredBrew>` / `Array<StoredShelfEntry>` in the `StoredShelfEntry.brews` / `StoredBean.shelfEntries` getter, called from `repairAfterRollback` (`AccountStore+Write.swift:240-256`, `:651-696`). The third crash is probably `testABrewAddWhoseStagedStepThrowsLeavesNothingBehind` (:616). `RecipeTests.testAFailedBrewSaveKeepsNoRecipeEither` (`RecipeTests.swift:325`) fails on `hasChanges`.
- hypotheses (static analysis, Fable): H1 (most likely) the explicit to-many assignment before `rollback()` (`AccountStore+Write.swift:256`) comes back as an unresolved snapshot value on the new OS; H2 attribute-dirty plus inverse-dirty on the same model, independent of the assignment; H3 any to-many read after a rollback (unlikely: it would crash far more tests). ADR 0025 (line 92) records that on iOS 18 `rollback()` did not restore changed properties at all, so the workaround never met a restored value before.
- risk: a failed save (disk full, SQLite I/O error, a file unreadable while the device is locked) could crash the app instead of showing "save failed" on the newest iOS; low likelihood, no corruption (the failed write was not stored). In production `capturePendingSave` lists the inverse-dirty owner without an attribute change, so a plain failed "add brew" is exposed under H1.
- acceptance:
  - Step 1, the probe: five temporary tests E1 to E5 (inverse only, attribute plus inverse, assignment only, attribute plus assignment, refetch first; a sketch is in the lead's notes: each prints the brew count and `hasChanges` after `rollback()`) run in the `ios-newest` job (M2-T84) say which hypothesis holds on the newest iOS, and on an iOS 26 runtime if the runner image has one.
  - Step 2, the fix: under H1, do not assign to-many relationships before `rollback()` on the affected OS (gate with `#available`, the older path stays byte for byte as CI verified it); under H2, re-fault the models after `rollback()`. Failed-write tests pass on iOS 18.6 (CI) and on the newest simulator (Mac); assertions on `hasChanges` are relaxed only where ADR 0025 allows a change equal to disk. ADR 0025 addendum. Own pull request (store change).
  - The `ios-newest` job passes the failed-write tests (that, not only the pinned job, is part of done). Changed by the lead on 2026-12-01 (ADR 0025 Addendum M2-T83): while no runner image has Xcode 27, a unit-test run on a Mac with Xcode 27 stands in for it; `ios-newest` takes over when the image arrives. A static guard (`scripts/ios-scripts.test.mjs`) keeps the fetch in its place meanwhile.

### M2-T84 A non-blocking CI job on the newest Xcode and iOS
- status: done (2026-12-04: merged; its checks have run on the macOS runner)
- owner: infra-engineer (CI only) with ios-engineer, the lead decides when (after M2-T83)
- depends: M2-T69
- implements: owner question of 2026-11-30 ("why do you require the tests on such an old version of Xcode?"): CI is pinned to Xcode 16.4 and iOS 18.6 because runs on `OS=latest` (iOS 26.2) stalled twice (M2-T69); the pin hides problems the owner's phone (iOS 26.7.3) can meet, as M2-T83 shows.
- acceptance:
  - A second job `ios-newest` runs the unit tests only (not the UI tests) on the newest Xcode and iOS simulator of the runner image, on `main` and nightly (not on pull requests), with its own step timeouts and the watchdog; it is not part of `ci-ok`, so a stall or a failure never blocks a merge; its result is read by the lead after every main merge and nightly (failures become backlog tasks, not silent).
  - Document in `ios/README.md` which runtime each job uses and why; a guard test keeps the two destinations explicit. No change to the blocking pin without a new owner decision.

### M2-T86 Calmer section headers
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- owner: ios-engineer
- depends: M2-T82
- implements: owner request of 2026-11-30 (device check of M2-T82): "The calm title screen looks almost good. Make it even more calm: 1) the headers 'Deine Packungen', 'Aufgebraucht' and 'Deine Tassen' ('Deine Cup Shots') one line only; also make the Aufgebraucht font a tad smaller. 2) Use the cup icon rather than the photos icon at the Deine Cup Shots section."
- acceptance:
  - `ThemeSectionHeader` titles are one line at normal text sizes where `singleLine: true` is passed (opt-in: both collapsible headers and the photos header; every other header keeps wrapping to two lines) (`lineLimit(1)`, `minimumScaleFactor(0.7)`, `layoutPriority(1)`; the rule shrinks first); at accessibility sizes up to two lines. The header height does not grow; the collapsible headers keep their 44 pt target.
  - `ThemeSectionHeader` takes an optional `titleStyle` (default `.title2`); the finished bags header ("Aufgebraucht") uses `.title3`.
  - `home.photos.header` is "Deine Brew Shots" (en "Your Brew Shots"; the owner replaced the name "Cup Shot" by "Brew Shot" on 2026-11-30, in en and de, also for the pill `home.cup_shot` "Brew Shot"; identifiers and code names are unchanged); the gallery link in that header shows `IconCupShot` (24 pt) instead of `IconGallery`; the word "Galerie", the label and `shelf-photo-gallery` are unchanged. `IconGallery` stays elsewhere.
  - Tests and docs updated; guard tests in `scripts/ios-scripts.test.mjs`.
  - Device check: headers one line at the normal size and at the largest non-accessibility size; Aufgebraucht smaller; the Brew Shots header has the cup icon and the new name, the pill reads "Brew Shot" on one line; largest non-accessibility size: the Brew Shots header with the Galerie link stays on one line and the link word is not cut off; other screens' headers still wrap. Unverified here: no Xcode; the `ios` job and the owner's device check remain.

### M2-T87 Animate the bags changing places
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- owner: ios-engineer
- depends: M2-T85
- implements: owner request of 2026-11-30 (device check of M2-T85, which works): "the reorder is an instant jump, a bit rough just with the click"
- acceptance:
  - In `HomeCarouselView` the bags slide to their new places (about 0.3 s, `.snappy`) on a long press, Move up and Move down; the default star moves with its bag. Tiles keep their identity (the bag's UUID, `HomeCarouselItem`). The animation is driven by `HomeCarouselModel.reorderCount` (counts updates that only change the order of the same tiles), placed before the page offset: the first load, added or removed bags and paging are not affected.
  - Reduce Motion: no animation.
  - Tests: `HomeScreenTests.testOnlyAChangeOfOrderCountsAsAReorder`; the UI tests that read tile geometry are unchanged (0.3 s is far inside their polling). `ios/README.md` (shelf scene) updated.
  - Device check: long press a tile: the bag slides to the front, the others shift right, no jump; with Reduce Motion on it jumps without animation. Unverified here: no Xcode; the `ios` job and the owner's device check remain.

### M2-T88 Title-screen headers: written out in full, one size
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- owner: lead (small change; the owner's screenshot of 2026-11-30 21:21)
- depends: M2-T86
- implements: owner request: the section headers showed "Deine Packun..." and "Deine Brew..." (cut off); they must be written out, one line, and all three the same size ("Deine Packungen", "Aufgebraucht", "Deine Brew Shots" all `.title3`).
- acceptance:
  - `ThemeSectionHeader`: the title's `layoutPriority` is the last modifier (a wrapper above it hid the priority from the stack, so the title got only half of the width and the rule beside it stayed wide) and the rule has `layoutPriority(-1)` in singleLine headers, so the rule gives way first. The three headers use `.title3`.
  - Device check: all three headers read in full on one line at normal and the largest non-accessibility text size, same size; German and English.

### M2-T89 Nearby tiles: name and city, 50 roast backgrounds
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T73b
- implements: owner request of 2026-12-01; ADR 0045 addendum
- acceptance:
  - The tile shows only the place name and the city (two lines; one line when the city is empty) next to the amber bean icon (`IconBeanAmber`, roasters and coffee shops); no distance and no address on the tile; the VoiceOver label and hint keep name, city, address and distance. `NearbyPlace.city` is the MapKit placemark's locality, display-only untrusted text (`Text(verbatim:)`), never stored or sent. 44 pt minimum, Dynamic Type, identifier `nearby-tile`, no new literal strings.
  - Background: one of 50 close-up roast photos (`NearbyRoast01` to `NearbyRoast50` in `Assets.xcassets`, index 0 is `NearbyRoast01`) chosen from the name by `NearbyRules.backgroundIndex`: normalised name (trim, fold diacritics and case, lower case, collapse white space), FNV-1a 64 over the UTF-8 bytes, modulo 50; fixed expected indices in `NearbyRulesTests` (computed with an independent Python implementation), variants of one name map to one index, an empty name does not crash, the index is in range for random names. The photo fills the tile (`scaledToFill`, clipped, no effect on its size) under an espresso scrim (`Theme.nearbyScrimOpacity` 0.72 to 0.9) with cream text above 4.5:1 on any photo (pinned in `check-ios-colours.mjs`); Reduce Transparency: a solid espresso plate, no photo.
  - Duplicates: places with the same normalised name are listed once; the closer one stays, across both strips together, the roaster on an exact tie; the limit of 25 applies after that (`NearbyRules.arranged`, `arrangedStrips`, unit-tested).
  - Empty strips: a strip whose search worked and found nothing is not shown (no heading, no `nearby-empty` card); both empty: the section shows nothing; searching, error with Retry, the permission tile stay (`NearbyModel.showsRoasters`, `showsCoffeeShops`, `showsStrips`; `NearbyModelTests`, `NearbyUITests` by identifier).
  - Guard: all 50 image sets exist (`scripts/ios-scripts.test.mjs`); `ThemeArtTests` loads them on a Mac.
  - Mac: the `ios` job; `needs-mac-verification`.
  - Device check: a tile shows name and city and a roast background that stays the same for the same name after a relaunch; two tiles with the same name appear once; a strip with no places is gone; VoiceOver reads name, city and distance; Reduce Transparency shows a plain plate.

### M2-T90 Title screen: Finished below the cup shots, two rows of cup shots, bigger bag labels
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T88
- implements: owner request of 2026-12-01 (title screen).
- acceptance:
  - Order: nearby strips, "Your bags", the cup shots section, then "Finished" (`shelf-finished-header`, collapsed by default, only while a bag is finished) at the bottom.
  - The cup shots section shows at most two rows of tiles: a grid whose columns are what fit the row's width (4 columns, 8 tiles on a 393 pt phone at the default size), and at accessibility sizes at most two photo rows. More photos only through the gallery link; the empty note stays. `RecentPhotosModel.limit` is now 32 (the most any width needs); the view shows the first ones.
  - The name on the shelf-scene bags is 12 pt (was 10), cap 16 pt (was 14), still scaled by Dynamic Type with the same shrink and line limits and colour (`HomeSceneLayout.bagNameSize`); the bag lists' rows are unchanged.
  - Tests: `HomeRecentPhotosLayoutTests`, the bag name size test, the model's `limit` parameter; UI tests `testTheFinishedSectionIsBelowTheBrewShots`, `testWithManyPhotosTheTitleScreenShowsTwoRowsOfTilesAtMost`, `testAtTheLargestTextSizeAtMostTwoPhotoRowsShow` (fixture launch arguments `-CupmarkUITestFinishedBag`, `-CupmarkUITestManyPhotos`).
  - `testAtTheLargestTextSizeAtMostTwoPhotoRowsShow` is intentionally not in the PR skip list (one more launch on pull requests). The dependency M2-T88 is `needs-mac-verification`; accepted, because this is an owner request. The bag name's minimum scale is 0.6 at both line limits (16 x 0.6 = 9.6 pt, not below the old floor), pinned by `testFourLinesOfTheShrunkBagNameFitTheLabel`.
  - Device check: the order; two rows at most with many photos, at the default and at the largest text size; the gallery link still opens the gallery; the bag labels are bigger and not clipped at the largest sizes; VoiceOver unchanged; a long name (for example "Ethiopia Yirgacheffe Kochere") on a bag with no score at xxxLarge and at AX5 is not cut off.

### M2-T91 Taste reference data (CQI ranges and roast tendencies)
- status: done (2026-12-01; Node only)
- owner: backend-engineer (data and script work, no Swift, no backend code)
- depends: none
- needs: human before a release: answered by the owner's statement of 2026-12-01 (issue #214, closed): the CQI-derived aggregates, the roast tendency table as an estimate and the swatch colours are accepted; not verified by the project (the scrape has no stated licence; no expert review yet), see ADR 0050 "Owner statement"
- implements: owner request 2026-12-01; ADR 0050
- acceptance:
  - `scripts/reference-taste/convert.mjs <arabica.csv> <robusta.csv>` maps CQI rows to vocabulary v4 ids (country and process maps documented and checked against the vocabulary; unmapped countries listed and dropped), drops missing or implausible scores, and writes per group n and p10, median, p90 per criterion to one decimal, for groups of at least 15 rows only. No raw row, text, minimum or maximum is committed.
  - `contracts/reference/taste.v1.json` holds the group table (most specific first), the hand authored `roast_tendencies` (all 5 roast levels x 3 dimensions, robusta override, `status: estimate_pending_expert_review`) and the `roast_scale`, ids and numbers only.
  - `scripts/reference-taste.test.mjs` runs in CI (converter rules on synthetic rows; the committed file against vocabulary v4).

### M2-T92 Reference values on the bag screen and the confirm-a-bag screen
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T91
- implements: ADR 0050; owner requests of 2026-12-01 (the bag screen, with a screenshot; the confirm-a-bag screen too)
- acceptance:
  - The app bundles `contracts/reference/taste.v1.json` as a resource like `recipes.v1.json` (ADR 0034's defensive decoding): a file that is missing, not JSON, of another kind or format version, or made for a newer vocabulary gives no reference (one fixed log line, nothing crashes); an entry with an unknown id or a broken number is left out alone. `TasteReferenceSet.match(for:)` is pure: the most specific published group by the fallback order (species, origin, process), (species, origin), (species, process), (species) with its level and n; the acidity and bitterness tendencies of the roast level (a tendency flagged `roast_independent`, body, is never shown; the robusta override applies), and the roast scale. No species, or a species with no group (other, unknown, blend, liberica, excelsa): nothing. An origin or process with no group (an Indonesian island id) falls back and the caption says which level matched ("any origin").
  - Bag screen, on the user's own averages rows: for each criterion with a range (aroma, flavour, aftertaste, acidity, body, balance, overall; not sweetness) a band from p10 to p90 with a median tick on the same 0 to 10 track as the user's bar (`TextSecondary` at 0.28, 1 pt edge, 14 pt tall as an overlay so the row height is unchanged; more solid with Reduce Transparency or Increase Contrast). The band is its own VoiceOver element after the row's ("Aroma, reference range 7.0 to 8.0", device decimals). A row with a community value shows the community marker as before and no band.
  - A card at the top of the averages section (only when something matches): "Reference", a caption naming the matched level and n, the note that these are quality scores graders gave to the green coffee (not ratings, not intensity, not what a home cup tastes like), the roast scale with the bag's roast level marked (only with a known roast level), and the acidity and bitterness tendency rows as low/medium/high segments (a span highlights two), labelled an estimate and set apart under a divider. Robusta is labelled "Standard robusta" and its caption is the species-level one (never an origin or process match). No roast level: no scale and no tendency rows, the ranges stay. Nothing matches: no card, no bands, the screen as before.
  - Confirm-a-bag screen (`OpenFoodFactsConfirmView`, the Open Food Facts hit): the same card (`TasteReferenceCard`, `showsRanges: true`) under the pick lists, with one plain range row per criterion (the same track and band, no own bar), the roast scale and the tendencies when the roast level is known. It reads the picks (species, process, roast level; origin cannot be picked there) so it follows each change; absent while nothing matches. The pick-list entry for a bean that was not found (`BeanEntryScreen`) can reuse the card later.
  - With no roast level the whole roast scale is hidden (there is no marker on a bar), as well as the tendency rows.
  - The owner's 2026-12-01 requests replaced two criteria of the first draft: bands on the user's own 0 to 10 bars (instead of separate range bars on a zoomed axis) and the "Standard robusta" label (instead of "few samples").
  - Reference values are never ratings: no store, no sync, no API, never counted. English and German through the catalogue; identifiers `reference-card`, `reference-band-<criterion>`, `reference-roast-scale`, `reference-tendency-acidity`, `reference-tendency-bitterness`.
  - Tests: unit tests for the lookup (every fallback level, the island case, robusta, unknown species, missing roast level, body not shown, malformed file and entries, the committed file); UI tests on the fixture bag (arabica, washed, an origin without a group, light roast: card, roast scale, tendencies, the aroma band, no sweetness band, no card on the bag without a species) and on the confirm screen (launch argument `-CupmarkUITestOpenFoodFactsHit`: card, range rows, scale, tendencies).
- **Done (2026-12-01, needs a Mac run):** `Statistics/TasteReference.swift` (decoder and lookup), `Statistics/TasteReferenceCard.swift` (card, range row, tendency row), the band in `AverageBar`, `ShelfEntryEditorModel.tasteReference` (reads the bean's attribute rows, the operator's value winning over a picked one), the card in `OpenFoodFactsConfirmView` (reads the picks), `Theme.swatch` and the band opacities, the file in the Xcode project, 13 catalogue keys, `TasteReferenceTests`, `ReferenceConfirmUITests` and a reference check inside `CoffeeAveragesUITests`. The roast scale is labelled with the vocabulary's roast level labels, not the file's `label_id`s (no second list of names). No new colour pairing: the card is `TextPrimary` and `TextSecondary` on `Surface`.
- Device check (owner, after the Mac run): (1) a bag with a roast level: scale marked, acidity and bitterness rows; (2) a bag without a roast level: ranges and bands only, no scale, no tendency rows; (3) a bag from an origin with no group (an Indonesian island): the caption says "any origin", no origin named; (4) a robusta bag: "Standard robusta", acidity low and bitterness high; (5) a bag with no species: no card, no bands, the screen as before; (6) German and English; (7) Dynamic Type up to the accessibility sizes: the card wraps, the rows stack, nothing is cut off; (8) Reduce Transparency and Increase Contrast: the band is more solid; light and dark appearance: the band and the dark roast swatches are visible; (9) VoiceOver: the card reads as one summary, a row reads "Aroma, 4.6 of 10" and then "Aroma, reference range 7.0 to 8.0", the scale reads "Roast level, Medium", a tendency reads "Acidity, typical tendency, estimate, Medium to High"; (10) the confirm screen of a scanned Open Food Facts hit: pick a species, then a process and a roast level: the card appears and changes, and is gone again with the species set back to "not set".
- Open: the roast tendency table and the CQI-derived numbers still need the owner's confirmation before a release (ADR 0050, point 7).

### M2-T76 More UI test merges
- status: done (2026-12-04: merged; its checks have run on the macOS runner)
- owner: ios-engineer
- depends: M2-T63
- implements: the parts of M2-T63 that were not delivered; the Fable analysis in M2-T63
- acceptance:
  - `StatisticsMethodPickerUITests` (74 s for one test): a smaller fixture list for the statistics screen, or another way to believe an absent row, so the scan to the end of the lazy list is short; the absence assertions stay (a straight scroll to the element alone would drop them; fast swipes were tried and rejected in review).
  - The one-screen `AccessibilityVoiceOverTests` smoke checks that are safe to merge (not the sign-in, not-configured, onboarding, scanner, lookup and timer smoke tests, each the only gate that its screen starts); the recipes, statistics and settings smoke tests only into their longer tests, which needs an edit of the guard at `scripts/check-workflows.test.mjs:613-627`.
  - The home-screen read-only tests on one launch (26 to 30 s, worst diagnostics), back-from-rating with the rating delete test (11 s), the two photo tests and the two slider tests (about 16 s). No assertion lost; the total `XCTAssert` count does not go down except duplicated set-up checks; the before and after counts are stated. Keep `scripts/ci/pr-skipped-ui-tests.txt` and its guard consistent.
  - Optional, a launch screen that opens the gallery or the viewer directly (the follow-up named in M2-T54).
  - Mac: the `ios` job; `needs-mac-verification` until it passes.
- **Done (2026-12-01, needs a Mac run):**
  - Statistics picker: `scan` now stops at an anchor row, `statistics-best-bean` (the row that follows `statistics-best-method` in its section), when it is on the screen, instead of walking to the end of the list (the buy-again section and the two swipes that prove the end); the absence assertions stay, and every scan now asserts that it reached the anchor (3 new assertions). No fast swipes, no app change.
  - Home screen: five read-only tests (scan tile and paging, next arrow to the last bag, Cup Shot and Add Brew, arrows not cut off, scene at most a fifth) are one test `testTheTitleScreenReadOnlyChecksOnOneLaunch`, five named activities, the geometry first, the paging next, Add Brew (leaves the screen) last. 4 launches fewer.
  - Back-from-rating and the rating delete: `AveragesInContextUITests.testTheRatingScreenHasAVisibleDeleteButtonThatAsksFirst` moved into `AccessibilityVoiceOverTests.testBackFromARatingShowsTheBrewList` (the delete flow continues from the open brew list); the confirmation helpers moved to `UITestKit`; its skip-list entry is gone (the flow now runs on pull requests).
  - Photos: the two `BrewPhotoUITests` tests are one (add, show, delete, then six photos and the limit); one skip-list entry.
  - Sliders: the marker test moved into `testARatingScoreHasALabelAndAValueOnItsScale` (same launch of the rating screen; the duplicated set-up checks are gone).
  - VoiceOver smoke tests: `testSettingsAppear` and `testStatisticsAppear` are checked inside `HomeScreenUITests.testTheGearOpensSettingsAndStatisticsIsARowInSettings` (the consent switch and the brew total), which runs on pull requests; the guard in `scripts/check-workflows.test.mjs` checks that and that the six gate-only smoke tests stay. `testRecipesAppear` is NOT merged: its only longer test (`StartingPointsUITests`) is skipped on pull requests, so a merge would remove the recipes screen's gate from them.
  - Launches fewer: 9 (4 + 1 + 1 + 1 + 2). Tests 66 to 57. XCTAssert/XCTFail/XCTUnwrap lines in the UI test classes 485 to 484: the one fewer is the duplicated set-up wait for `rating-save` in the second photo test (the marker test's four duplicated set-up checks were counted against 3 new anchor assertions, 2 new smoke assertions and the others that moved). Not done: the optional launch screen.

### M2-T79 The marble look behind every screen
- status: done (2026-12-04: all three sub-tasks done)
- owner: ios-engineer
- depends: M2-T79c
- implements: owner feedback of 2026-11-30 ("none of the screens other than the main screen has the brown marble background, iconography, colors. no other screen")
- note: M2-T56a/b/c built the shared blocks and put cards, pills, headers and the bean glyph on the other screens, but kept forms and long lists on the plain `FormBackground`/`ListBackground` colours ("the marble goes behind the screen, not behind dense text", `docs/design/title-screen-look.md`). In code `marbleBackground()` is used only by the title screen, so the owner sees no marble, no brown and little iconography anywhere else. The owner's feedback overrides that rule: every screen gets the marble and the title screen's brown look. The decision costs nothing in the cloud (lead, ADR 0014; record it in a short ADR that supersedes the "forms stay plain" rule).
- acceptance:
  - Every screen of the app (sign in, onboarding, scanner states, lookup, bean entry, bag screen, brew form, rating, brew list, recipes, gallery, viewer, statistics, settings, export, deletion, sync issues, the not-configured and error states) has `TitleMarble` behind it (`marbleBackground()` or `marbleScreen()`), with Reduce Transparency flat `Espresso`. Forms and lists keep readable text: rows and cards stay `themeCard()`/`cardRow()` plates on the marble (cream text only on `marblePlate()`), never text on bare marble; the same contrast rule as before (`scripts/check-ios-colours.mjs`, 4.5:1, both appearances, worst pixel), rerun for every new pairing.
  - The brown palette and the title screen's iconography reach every screen: navigation bars, section headers, rows, toggles, pickers and buttons use the same espresso/cream/amber tokens and the `Theme.Art` icons (bean glyph, gear and the pill art) where the title screen has an equivalent; no screen keeps the system's plain white or grey grouped look. Dynamic Type, VoiceOver order and labels, 44-point targets and every accessibility identifier stay.
  - The list of screens is checked against the code by a test (no screen file is left on `formBackground()` or `listBackground()` without a recorded reason) and the owner's device check replaces screenshots (decided by the lead on 2026-11-30: no CI screenshot path exists, a CI change needs the owner's approval; a CI screenshot path remains an option the owner may ask for).
  - Split into at most three serialized pull requests (one macOS run each), screens grouped as in M2-T56a/b/c; each sub-task `needs-mac-verification`, then the owner's device check.
- sub-tasks: M2-T79a (shared modifiers, every screen inherits the marble), M2-T79b (account-side screens and iconography), M2-T79c (brew-side screens and iconography, device check). Serialized, one macOS run each; ADR 0042. Take the sub-tasks, not this parent.

### M2-T79a Marble: shared modifiers and the screens that inherit them
- status: done (merged in #164; the owner checked it on a phone on 2026-11-30: the background and the icons are consistent across all screens)
- owner: ios-engineer
- depends: M2-T63
- implements: M2-T79 (ADR 0042)
- acceptance:
  - ADR 0042 and the design note; `marbleScreen()` is the only screen background modifier (`formBackground()`, `listBackground()`, `screenBackground()` removed) and every screen file inherits it: sign in, onboarding, scanner states, lookup, confirm, bean detail, bean entry and pick lists, bag screen, brew form, rating, brew list, bag choice, recipes, starting points, recipe detail, gallery, viewer, statistics, settings, export, account deletion, sync issues, not configured and error states.
  - Footers and plain headers are `sectionNotePlate()`; the A to Z index sits on a plate; no text on bare marble.
  - The guard test lists every screen file and fails on a plain background or a missing marble without a recorded reason; the colour checks pass; identifiers unchanged. `needs-mac-verification` until the `ios` job passes.

### M2-T79b Marble: account-side and entry screens, icons and brown
- status: done (merged in #166; the owner checked it on a phone on 2026-11-30: the background and the icons are consistent across all screens; no CI screenshot path exists, so the device check is the visual check)
- owner: ios-engineer
- depends: M2-T79a
- implements: M2-T79 (owner feedback of 2026-11-30)
- acceptance:
  - Settings, Statistics, Export, Account deletion (list and progress), Sync issues, Onboarding and Sign in use the `Theme.Art` icons instead of SF Symbols where the set has one, the amber bean glyph in headers, dark and amber pills for main actions, and toggles and pickers in the espresso/amber tokens; no plain white or grey grouped look remains.
  - Every new pairing is in `scripts/check-ios-colours.mjs` and `ThemeColourTests` (4.5:1, both appearances); Dynamic Type, VoiceOver and 44-point targets hold; identifiers unchanged.
  - Each of these screens is checked at the owner's device check (no CI screenshot path exists; adding one is a CI change that needs the owner's approval). `needs-mac-verification`.
- done in code: `ThemeBeanBadge(icon:)` and `ThemeBeanFormHeader(icon:)` take any art icon, `ThemeRowIcon` draws an art icon in `Accent` on a card; Settings (gear badge, privacy header with the bean, Statistics row icon, the delete row keeps the system red by M2-T56c's standing rule), Statistics (header with the statistics glyph), Export, Sync issues (bean badge), Account deletion (art icons for data and photos, dark pill for Continue, the progress screen's buttons are title pills, bean badge) and Onboarding (cup shot picture on page 1, Skip is a dark pill). Sign in and sign-in again already had the bean badge and pills. New pairings in `scripts/check-ios-colours.mjs` and `ThemeColourTests` (40 image pairings).
- art gaps (no picture in the `Theme.Art` set, so the SF Symbol stays; generating art costs money and is the owner's call): export/share, sign out, delete account (the person with a cross), warning triangle, lock (onboarding page 2), group (onboarding page 3), Apple's own button (stays by Apple's rules).
- screenshots: the repo has no screenshot artifact path for these screens (the UI tests attach nothing of Settings, Statistics, Export, deletion, sync issues, onboarding or sign in); adding one is a CI change and needs the owner's approval, so none was added.

### M2-T79c Marble: brew-side screens, icons and the device check
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- owner: ios-engineer
- depends: M2-T79b
- implements: M2-T79 (owner feedback of 2026-11-30)
- acceptance:
  - Bag screen and averages, brew form, rating, brew list, bag choice, recipes, starting points, recipe detail, gallery, viewer, bean entry and pick lists, lookup, bean detail and the scanner states get the same iconography and brown as T79b: `Theme.Art` icons where the set has one, dark and amber pills for the main actions, the system's segmented controls in the espresso and amber tokens, no system button style or colour left.
  - Every new pairing is in `scripts/check-ios-colours.mjs` and `ThemeColourTests` (4.5:1, both appearances); Dynamic Type, VoiceOver and 44-point targets hold; identifiers unchanged.
  - Each of these screens is checked at the owner's device check (no CI screenshot path exists; adding one is a CI change that needs the owner's approval, so none was added; the lead decided on 2026-11-30 that the device check replaces the screenshots, and a CI screenshot path remains an option the owner may ask for). `needs-mac-verification`.
- done in code: see `docs/design/title-screen-look.md`, "Icons and pills on the brew-side screens (M2-T79c)": the bag screen's Brew pill and bean headers, the timer's three pills, the rating's headers and "use last" pill, badge rows on the brew list, recipes, bean entry and bean detail, art icons on the scanner, gallery, lookup and viewer links, the amber "Add to Shelf" pill, `Theme.applyControlAppearance()` for the segmented controls, `ThemeBeanBadge` on opaque espresso. The guard test in `scripts/ios-scripts.test.mjs` pins it (no system button styles or colours, the expected icons and pills).
- bars: the bottom bars of "Add to Shelf", the bean entry save and the Open Food Facts confirmation keep `.regularMaterial` behind their pills (recorded gap, the owner decides).
- art gaps (SF Symbol stays; generating art costs money and is the owner's call): play, stop, reset, the list of brews and the list entry, star, bookmark, trash, warning triangle, the cloud-with-issue marks, checkmarks, the offline clock, the verified seal, the lookup reasons (hourglass, raised hand, cloud-slash), the camera and photo symbols, the slider clear cross.

### M2-T80 The missing icons, rendered with fal.ai
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- result (2026-11-30, Linux, nothing compiled): 21 icons rendered or drawn and wired (list in `docs/design/title-screen-look.md`, "The function icons (M2-T80)"; contact sheet `docs/design/icons-t80-preview.png`). Six fal.ai Kontext calls, 0.24 USD at list price (about 0.22 EUR) in total, 0.04 USD each, logged in `scripts/art/README.md`; the cap was 5 EUR. Kept as SF Symbols with the reason: check marks, camera and photo symbols, the swipe actions' bookmark and trash, retry and undo arrows, question marks, chevrons (same document). Pairings added to `scripts/check-ios-colours.mjs` (44 to 52: accent, secondary and error colours on cards) and `ThemeColourTests`, all 4.5:1; exception: the delete icons keep the system red on `Surface` (3.44:1 light, 4.75:1 dark), held only to a documented 3:1 lower bound for non-text graphics, not pinned at 4.5; the guard tests are updated; the Swift was re-read, not built. To run on a Mac: `ThemeArtTests`, `ThemeBlocksTests`, `ThemeColourTests`, then the owner's device check of the icons at 24 pt.
- owner: ios-engineer (art generation with `scripts/art/`), reviewer for the result
- depends: M2-T79c
- implements: owner decision of 2026-11-30 ("if you need art rendered, use fal.ai"); the icon gaps recorded by M2-T79b and M2-T79c
- note: the art set has no picture for these, so the screens keep an SF Symbol: export and share, sign out, delete account, the warning triangle, the lock and the group of onboarding, the "what is deleted" row, play, stop, reset, the list of brews and the list entry, star, bookmark, trash, the cloud with an issue, check marks, the offline clock, the verified seal, the hourglass, the raised hand and the cloud-slash of the lookup reasons, the camera and photo symbols, and the clear cross of the sliders. The exact list is the gap list in `docs/design/title-screen-look.md` after M2-T79c.
- acceptance:
  - A set of one-colour icons (cream `#F3E3C8` and amber `#E8942A` like the existing `Icon*` sets, transparent background, no text in any picture) in the style of the existing title screen icons, made with the pipeline in `scripts/art/` (fal.ai through the proxy that holds the key; no key in the repository, not in `log.md`); only the finished images are committed, each as an image set with a name in `Theme.Art`; the calls, prompts, seeds, models and costs are added to `scripts/art/README.md` and `art/title-screen/README.md` (rights statement: same as the existing art).
  - Cost: the owner approved fal.ai on 2026-11-30 without a cap; the lead keeps the total at most 5 EUR (the title screen set cost about 0.6 EUR for 20 calls) and says the real total in the pull request. Functional symbols where a system symbol is the right thing (check marks, play and stop, the clear cross, the camera glyph in the system's photo picker) stay SF Symbols if the generated picture is unclear at 24 pt; the pull request lists each icon replaced and each kept, with the reason.
  - Every icon is checked at 24 pt, in both appearances, against the plate it sits on (`scripts/check-ios-colours.mjs` and `ThemeColourTests`, 4.5:1); `Image(decorative:)` with the same accessibility labels as before; the screens use the new icons (no changed identifier, label or tap target); the guard tests that list expected icons are updated.
  - A contact sheet of the new icons (`scripts/art/sheet.py`) is attached to the pull request description as a file in `docs/design/`. `needs-mac-verification`, then the owner's device check.

### M2-T81 Blue tint and tappable-looking badges
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- result (2026-11-30, Linux, nothing compiled): `.tint(Theme.accent)` at the app root and the UI-test root; `Theme.applyControlAppearance()` moved out of `App.init` (a precaution, not a proven cause) into `Theme.applyControlAppearanceOnce()`, called from the root view's `onAppear`; the implicit tint made explicit (BrewSummaryView title and method text `TextPrimary`; the Zubereitungen link icon, the export, share, sign-out, scan, photo and label-photo Label icons `Accent`; toolbar buttons `.tint(Theme.accent)`; the "Clear" buttons `Accent`); the lone badge rows are gone (Settings and Export have a `ThemeBeanFormHeader` with text on their first section; Sync Issues, Bean Entry, Bean Detail, Recipe list and Brew list lost the badge, their navigation title and existing section headers name them; sign in, onboarding and the deletion progress screen keep it above a title); guard tests in `scripts/ios-scripts.test.mjs` updated and a new one added.
- owner: ios-engineer
- depends: M2-T80
- implements: owner report of 2026-11-30, from the phone: "blue text and icons have started appearing; it breaks the visual language"; on the Bag screen the method text of the "Letzte Zubereitung wiederholen" row and the icon of the "Zubereitungen" link were system blue; the cup-shot badge on the "Zubereitungen" screen looked tappable and inactive, with no text.
- note: investigation hypothesis (unproven): both rows relied on the inherited tint (a default-style Button in a Form row, a Label icon in a NavigationLink) and the root had no `.tint`, so the only source was `ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME=AccentColor`; if that accent does not reach SwiftUI on the phone, those render system blue. Candidate causes: `Theme.applyControlAppearance()` ran in `App.init` before UIKit started, or the accent was lost with the always-dark change (#154). The fix does not depend on which.
- acceptance:
  - The root has `.tint(Theme.accent)`; text and icons that took the inherited tint name a Theme token (TextPrimary for row text, Accent for icons, values and deliberate actions); the system destructive roles and the red cue stay; identifiers, labels and 44 pt targets unchanged.
  - No list or form starts with a lone badge row; a header with text replaces it, or the row is gone.
  - A guard test pins the root tint, the summary text colours, no lone badge outside sign in, onboarding and the deletion progress, and an explicit foreground on the Labels in buttons and links of the listed screens (best effort, text window).
  - `needs-mac-verification`, then the owner's device check. Check these elements, which still rely on the tint only: the toolbar buttons Sichern and Abbrechen, the date picker, "Ändern" on the brew form's bag row, "Clear" beside the segmented pickers, the photo picker label, the export share row, alerts and confirmation dialogs. If any is still blue, the tint is lost at a different layer: tell the lead.
  - Owner's observations on the build without this fix: Save and Cancel are cream (fine); the date picker text is cream until tapped, then the opened calendar is blue (the two DatePickers now have `.tint(Theme.accent)`, plus `UIDatePicker.appearance().tintColor` as the UIKit fallback); the unverified icon and "Ändern" are light brown (fine); the photo picker label is cream and small (fine); blue were the icons of "Meine Daten exportieren", of remove-local-data and of sign out in Settings (now explicit: Accent, system red dimmed when nothing can be removed, Accent). Check these again, and the opened calendar.

### M2-T82 A calmer title screen: collapsible bag sections, new section names
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- owner: ios-engineer
- depends: M2-T80, M2-T81 (same screens; avoids conflicts)
- implements: owner request of 2026-11-30 (device check: "the title screen is too cluttered")
- acceptance:
  - The bag section header "Dein Regal" (`shelf.header`, en "Your shelf") is renamed "Deine Packungen" (en "Your bags"; the lead's wording, the owner may change it). The section is collapsible: the header is a button (44 pt, VoiceOver "expanded"/"collapsed" state, a chevron icon from the art set or a template glyph in the accent colour) that shows or hides the current bag cards; collapsed by default at every launch of the title screen; the state is per launch (not stored, nothing synced).
  - The finished bags group ("shelf.finished.header") is collapsible the same way and collapsed by default; it keeps its dimmed cards and navigation when expanded. Both groups stay reachable by VoiceOver and the UI tests (expand first, then assert).
  - The photos section "Letzte Photos" (`home.photos.header`) is renamed "Deine Tassen" (en "Your cups"; M2-T86 renamed it again to "Deine Cup Shots" / "Your Cup Shots", and the owner replaced "Cup Shot" by "Brew Shot" on 2026-11-30: now "Deine Brew Shots" / "Your Brew Shots"); its gallery link and tiles are unchanged.
  - The carousel, the pills and the other sections do not move; empty and error states ("shelf is empty", store error) still show when collapsed or are not hidden by the collapse (the lead's choice: the empty and error notes are always visible). Strings in en and de through the catalogue; tests: a unit test for the collapse state (default collapsed, toggles), UI tests expand before they look at bag rows (existing UI tests that read bag rows need the expand step), guard tests updated. Mac: the `ios` job, `needs-mac-verification`, then the owner's device check.
  - Result (2026-11-30): "Deine Packungen" and "Deine Tassen" (was "Letzte Fotos") renamed; both bag groups are `CollapsibleSectionHeader` buttons (`SectionCollapse`, collapsed by default, `@State`, template chevron in Accent) with ids `shelf-bags-header` / `shelf-finished-header`; empty and error notes stay visible; UI tests call `UITestKit.expandBags` / `expandFinished` first, plus one collapse/expand UI test. Unverified: no Xcode here; the `ios` job and the owner's device check remain.

### M2-T93 The newest-Xcode job must not hide its failures
- status: done (2026-12-04: merged; its checks have run on the macOS runner)
- owner: infra-engineer (CI only)
- depends: M2-T84
- implements: CI duration assessment of 2026-12-01 (`docs/design/ci-duration-assessment-2026-12-01.md`): the nightly `ios-newest` run 46570066087 failed on a `simctl` timeout and showed as green, because the job uses `continue-on-error`; nobody was told.
- acceptance:
  - A failure of `ios-newest` (on `main` and nightly) is visible without reading step logs: the job stays out of `ci-ok` and does not block, but its conclusion is not hidden (for example by moving it to its own workflow, or by a final step that opens or updates one GitHub issue "ios-newest failed" with the run link and closes it when it passes). A stall (a `simctl` timeout) is told apart from a test failure in the message.
  - The workflow guards in `scripts/check-workflows.test.mjs` pin the new behaviour. Mac: the `ios` job; `needs-mac-verification` until it passes.
  - Result (2026-12-01): `ios-newest` keeps `continue-on-error` in `ci.yml` (deploy.yml deploys only after a CI run that concluded `success`, and `ci.yml` may not grant job permissions). The new strict workflow `.github/workflows/ios-newest-report.yml` runs after every CI run on `main` from a push or the nightly, reads the job's steps and log with the read-only API, and opens or comments on the one issue "ios-newest failed" (run link, commit, failed step, kind: stall, build failure, test failure or setup failure; stall = step or job timeout, `simctl` timeout, watchdog gave up) and closes it when the job passes; job permissions `actions: read` and `issues: write` only, gh CLI, no checkout, no third-party action. Guards pinned in `scripts/check-workflows.test.mjs` (including the classifier run against sample steps and logs). Unverified: the workflow_run trigger, the job-log API and the stall patterns need a real run; the first nightly or `main` run after the merge shows it (note: a `workflow_run` workflow only runs once the file is on `main`).

### M2-T94 Full regression in its own workflow (the owner's idea of 2026-12-01)
- status: removed (owner, 2026-12-04: the UI tests left CI with ADR 0056)
- owner: infra-engineer (CI only)
- depends: M2-T93
- implements: CI duration assessment of 2026-12-01, step 2: the full UI suite and `ios-newest` move into a separate workflow that runs on every push to `main` with one fixed concurrency group (coalesced, nobody waits for it), nightly at 03:23 UTC and on demand (`workflow_dispatch`); `ci.yml` skips the `ios` job on pushes to `main`. A failure points at 1 to 3 commits within about 50 minutes (a pure nightly leaves about 15 candidates). Schedules run only on the default branch, can be delayed and stop after 60 days of repository inactivity.
- acceptance:
  - The owner has decided that pushes to `main` run only the light subset and the full suite runs coalesced and nightly. The new workflow reports failures as in M2-T93. About five guard tests in `scripts/check-workflows.test.mjs` change with it. Measure after it: the dev deploy starts about 22 minutes sooner; the cycle time of the next 10 app merges.

### M2-T95 Shard the pull request iOS job (an experiment)
- status: removed (owner, 2026-12-04: it sped up UI tests that no longer run on CI, ADR 0056)
- owner: infra-engineer (CI only)
- depends: M2-T94
- implements: CI duration assessment of 2026-12-01, step 3: split the PR `ios` job into a build-for-testing job, a unit job and two UI shards on separate runners (each runner stays serial with one simulator, unlike the reverted M2-T62), about 13 to 14 minutes instead of about 23 (an estimate; one trial run settles the fixed cost of a shard). Optional later: three shards that run the full suite on every PR (the skip list goes), and a unit-only tier for PRs that change only generated code and unit tests.
- acceptance:
  - The owner approves more than one macOS job per run. One trial run measures the real time and the stall rate with overlapping jobs; the plan is kept only if the PR cycle drops by at least 5 minutes with no rise in stalls.

### M2-T100 Shelf scene: the scan-bag tile further left so four bags fit
- status: superseded (2026-12-04: the shelf layout was replaced by M2-T107)
- owner: ios-engineer
- depends: none
- implements: owner request of 2026-12-01 (screenshot of the title screen on an iPhone with a 750 pt wide screen): "move the scan bag tile more to the left so that 4 bags fit onto the shelf".
- acceptance:
  - The scan tile on the shelf scene sits further left (its left edge at the shelf's left edge or the smallest margin that keeps the shelf scene's look), so that on the 4.7 inch class (375 pt) and larger iPhones the first page shows the scan tile and four whole bags without the fourth being cut off; the bags keep their size and spacing. The page arrows and dots, the page count and the bag order logic (M2-T85) stay as they are (the first page holds four bags, adjust the paging constants if the page size is derived from the layout); smaller widths may show fewer bags but never a cut-off bag.
  - A test pins the geometry (the tile's left edge and that four bag frames fit inside the shelf at 375 pt and at the widest phone), and the existing title-screen UI tests still pass (identifiers unchanged).
- Done note (2026-12-01): `Scene.endInset` 110 -> 55 art pixels (ios/Cupmark/Theme/ThemeArt.swift), so the first tile (the scan tile) starts at about 16 pt on a 343 pt row instead of 31 pt. Bag size (250) and gap (30) unchanged. Geometry: scan tile plus four bags cannot fit a 1200 px shelf without shrinking bags (5 x 250 + 4 x 30 = 1370 px); "four bags" is read as the four tiles of a page (scan tile and three bags, `tilesPerPage` = 4 at every width, formula unchanged), which now end 55 px before the shelf's right end instead of flush with it. New pure `HomeSceneLayout.tileFrame(index:)` and `testTheFirstPageTilesLieWholeInsideTheShelf` pin it at 343, 375, 393 and 430 pt; the old margin assertion is updated. Arrows, dots, page count and bag order untouched; identifiers unchanged. Unverified: not compiled (Linux); needs the macOS CI run and an owner look. Open point (lead, 2026-12-01): the owner's screenshot shows the scan tile and four bags with the fourth cut by a few pixels, and the bags there measure about 120 px at about 118 px spacing, which the code's numbers (142 px, 159 px) do not explain; this change moves every tile about 16 pt left, which should make that fourth bag whole if the screenshot is right. Device check: the fourth bag on the first page is whole and nothing is flush at the shelf's right end; if it is still cut, send a screenshot and the build, and the engineer logs the `home-bag-tile` frames at 375 pt (a UI test or debug dump) before changing any size.

### M2-T96 Bag screen: characteristics below the bean picker, editable while brews exist
- status: superseded by ADR 0052 and M2-T102 to T104 (the layout half is in M2-T101)
- owner: ios-engineer
- depends: none
- implements: owner feedback of 2026-12-01 (device check of the reference values): "on the package screen, i want the characteristics below the bean picker, not above; i want to be able to edit the bean characteristics even if there are brews".
- acceptance:
  - On the bag screen (`ShelfEntryEditorScreen`) the bean characteristics (species, origin, process, roast level, and the reference card) come below the bean picker, not above it.
  - The characteristics stay editable while brews reference the entry. Only the bean change and the removal stay locked (D14, ADR 0012); the lock reason text says so. First read how the attributes are stored and synced (on the bean or on the entry, which write and outbox operation carries a change, and what the server does with an attribute change on a bean other users also have): if editing them with brews needs a store, sync or contract change, stop and raise it (CLAUDE.md: such a task stands alone and the lead decides).
  - Tests: the model allows an attribute edit with `brewCount` > 0 and still refuses the bean change and the delete; a UI test finds the characteristics after the picker.
- **Finding (2026-12-01, read-only investigation, nothing implemented): editing the characteristics needs a contract and store change, so this task must stand alone and the lead decides.**
  - Where they live: on the bean, not on the shelf entry. `StoredBean` holds `pickedAttributeIDs` and `operatorAttributeIDs` (`ios/Cupmark/Store/StoredValues.swift`); the contract's `Bean` has `picked_attributes` and `operator_attributes` (`contracts/openapi.yaml`). A bean is a catalogue entry shared by every user who has the same barcode; the bag (`ShelfEntry`) only points at it by `bean_id`. The bag screen reads them through `ShelfBeanSummary.attributes` and shows them read-only (`beanSection`); the picks can be written only once, when the bean is created (`POST /beans`, sync operation `(.bean, .create)`, or described offline, M2-T25).
  - Write and outbox operation: none exists for changing them. `SyncEngine` knows only `bean.create`, `bean.lookUp`, `bean.awaitConfirmation` and `bean.awaitDescription`; the contract has `GET /beans/{id}` and `POST /beans`, no `PUT` or `PATCH` on a bean. The only bean change a bag can make is pointing at another bean (`entry.bean = chosen`, `PUT /shelf/{id}` with a new `bean_id`).
  - What blocks it with brews: the attributes do not. D14 (ADR 0012) locks only the `bean_id` change and the delete while `brewCount` > 0 (`ShelfEntryEditorModel.lockReason`, 409 from the server). Attributes are simply not editable at any time today, with or without brews.
  - Needed: yes, a contract change and a store and sync change. Options for the lead: (a) a per-user override of the five attributes on the shelf entry (new optional field group on `ShelfEntryInput`, new stored fields, replaced by the existing `PUT /shelf/{id}`; no effect on other users; the aggregator would have to decide whether it reads the bean's or the override, ADR 0012 and M3); (b) a `PUT /beans/{id}/picked_attributes` that changes the shared bean (every user of the barcode sees the change; needs an abuse rule, a conflict rule between users and the operator's values, and a re-aggregation story). Option (a) fits the "my bag" wording and the aggregates; it still needs an ADR. The layout part (characteristics below the bean picker) needs no contract change and can be done first.

### M2-T97 Confirm-a-bag screen: roast level as the swatch slider; more bags get reference values
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T92
- implements: owner feedback of 2026-12-01: "in the scan package add bean process, i would have expected the swatch slider; i added a bean and it didn't have reference values".
- acceptance:
  - On the confirm-a-bag screen (`OpenFoodFactsConfirmView`) and on the bag screen the roast level is chosen on the five-swatch scale of the reference card (a slider or a row of the five swatches with the vocabulary's labels), not a plain picker; the process picker sits next to it. VoiceOver reads "Roast level, <label>" and adjusts by swipe; "not set" stays possible.
  - A bag whose species is not set still gets a reference: it shows the arabica reference, labelled "Assumed arabica" (most coffee is arabica; the owner changes the species and the label goes). A bag with another species (liberica, excelsa, blend, other) shows no card and a one-line caption that no reference exists for it. Robusta stays "Standard robusta". The caption of the card says which group it is (species, origin, process).
  - Tests in `TasteReferenceTests` for the assumed-arabica fallback and the no-reference caption; a UI test on the confirm screen for the slider.
  - Owner follow-up (2026-12-01, an arabica, light roast bean showed no reference): the reference shows wherever the bean's attributes are shown or edited: the confirm screen, the manual bean entry (live from the picks), the bean detail, the add-bag screen (every mode that has a bean) and the saved bag before any brew exists (the card lists the ranges itself when there are no averages). A unit test: exactly arabica and light with no origin or process matches the species-level group, and the bundled set is non-empty.
- **Done (2026-12-01, needs a Mac run):** `RoastLevelPicker` (`BeanEntry/PickListViews.swift`) is now a row of the five swatches of the reference scale (colours from the bundled file via `Theme.swatch`, names from the vocabulary) plus a "Not set" button; the chosen swatch has a thick edge, a triangle and the selected trait, its name is written beside the title (not colour alone); each swatch is a button with the level's label (identifiers `roast-swatch-<id>`, `roast-swatch-none`, group `roast-level-picker`); without the reference file it falls back to the plain pick list. Used on the confirm screen and the manual bean entry. For VoiceOver the swatch row is one adjustable element ("Roast level", value the level or "Not set"; up steps from Not set to Light and stops at Dark, down steps back to Not set); the swatches are touch-only buttons; "Not set" is its own button. The species `unknown` counts as not set (assumed arabica); the assumed note names how to set the species only where it can be set (confirm, manual entry); the ranges are read "assumed arabica reference range x to y". Review round: ADR 0050 addendum of 2026-12-01. `TasteReferenceSet.match(for:)` treats no species as arabica (`assumedArabica`: "Assumed arabica" first in the card, with a note, in the card's VoiceOver summary); `unavailableSpecies(for:)` gives the one-line "There are no reference values for <species>" for liberica, excelsa, a blend, other and unknown (`reference-unavailable`); new `TasteReferenceSection` used on the confirm screen, `BeanEntryScreen`, `BeanDetailView` and the add-bag screen; the saved bag lists the ranges itself while there are no averages. 3 new catalogue keys. Tests: `TasteReferenceTests` (assumed arabica, no-reference, bundled set loads, arabica and light species-level match), `ReferenceConfirmUITests` (swatches and Not set), `CoffeeAveragesUITests` (the empty bag now shows the assumed card).
- Cause of "no reference for my arabica, light roast bean" (found by reading, to be confirmed on the Mac): not the data. `taste.v1.json` is in the Xcode project's Resources phase, is valid (kind, format 1, vocabulary 4, 37 groups, arabica species group n 1307), and a species-only query matches the species level in `bestGroup`. The card was drawn only on the confirm screen and inside the averages section of a saved bag opened with a brew route, so a bag being added, the manual bean entry and the bean detail never drew it.
- Device check (owner): (1) confirm screen and manual bean entry: tap each roast swatch, the mark and the card move; "Not set" clears; (2) add an arabica light bean by hand: the card appears while picking and on the saved bean; (3) the add-bag screen and a saved bag with no brew: card with range rows; (4) a bag with no species: "Assumed arabica"; a liberica bag: the one-line note; (5) VoiceOver on the swatches and at the largest text size.

### M2-T98 Photo viewer title: bag and bean, then the photo
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: none
- implements: owner feedback of 2026-12-01: "on the screen that appears when you open a photo the titles shall indicate what bag and what bean followed by the photo".
- acceptance:
  - The viewer (`BrewPhotoRoute`) shows a title that names the bag and the bean first, then the photo (for example "Ethiopia Yirgacheffe, Kochere" and below or after it the photo position), from the brew's shelf entry and bean (vocabulary labels and the bean's catalogue name, no free text). A photo whose brew was removed shows what is known. Long names truncate or wrap without clipping at the largest text sizes; VoiceOver reads the title first.
  - A UI test opens a cup shot from the title screen and checks the title text.
- **Done (2026-12-01, needs a Mac run):** `BrewPhotoViewerContent` has `title` (the bag's bean as the shelf names it, or "Brew without a bag") and `caption` (method and day); the viewer shows both as its first row (headline, wraps, header trait, identifiers `gallery-viewer-title` and `gallery-viewer-caption`) and the bar title is the bean line. A removed bag gives the plain title. Catalogue key `viewer.title.no_bag`. Tests: two in `BrewPhotoViewerModelTests`, and the title and caption checked in the home-screen photo-tile test of `HomeScreenUITests`.
- Device check (owner): open a cup shot from the title screen: the first row names the bag and bean, then the method and day; at the largest text size the title wraps and nothing is cut; VoiceOver reads the title first.

### M2-T99 Nearby tiles: equal height
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T89
- implements: owner feedback of 2026-12-01: "on the title screen make the tiles equally tall (for roasters and locations)".
- acceptance:
  - All tiles in the nearby strip have the same height whatever the name length (two-line name and city, one-line name, large Dynamic Type): the height is the tallest tile's, or a fixed height per text size, with text truncated at the largest sizes only after wrapping to two lines. No clipping of the bean icon or the distance.
  - A unit or UI test with a short and a long name checks both tiles report the same height.
- **Done (2026-12-01, needs a Mac run):** `NearbyTile` measures its natural height (a preference), `NearbyTiles` takes the tallest and gives every tile of the strip that minimum, so a one-line and a two-line name stand level at any text size; the background photo fills the stretched tile. UI-test mode `-CupmarkUITestNearby uneven` (a short and a long name in each strip); `NearbyUITests.testTilesWithShortAndLongNamesAreEquallyTall`. No new unit test (the rule is layout, not logic).
- Device check (owner): roaster and coffee shop strips with short and long names, at the default and the largest text size: all tiles in a strip are as tall as the tallest.

### M2-T102 Contract: per-bag attribute override on the shelf entry
- status: done (2026-12-01: `ShelfEntryInput.attribute_overrides` (`BeanAttributes`), returned in `ShelfEntry.values`; `info.version` 0.14.0, not 0.13.0, because M4-T6 had already taken 0.13.0; the CSV export gains five `attribute_overrides_<field>` columns after `position` (`CSV_EXPORT.prefixed`), the backend export oracle test names them; backend and iOS generated types regenerated; contract tests, lint, `check-no-free-text.sh`, backend tests and `check:generated` pass; no vocabulary change. M2-T103 and M2-T104 can start)
- owner: contract-keeper
- depends: none
- implements: ADR 0052 (the owner's wish of 2026-12-01 to edit bean characteristics even when brews exist). Stands alone: it changes the contract.
- acceptance:
  - `ShelfEntryInput` gets the optional property `attribute_overrides` of the existing `BeanAttributes` schema (process, roast level, origin, species, variety: ids only); the description says that absent means no override, a present attribute replaces the bean's value for this bag only, the field never feeds an aggregate, and a PUT must send the current value. `info.version` becomes 0.13.0. No vocabulary change.
  - The generated app and backend types are regenerated; `contracts/README.md` is updated.
  - Contract tests: a valid override passes; an unknown key and a free string fail; the lint passes unchanged.

### M2-T103 Backend: store and validate the shelf entry's attribute override
- status: done (2026-12-01: the shelf routes and `ShelfItem` already used the generated `ShelfEntryInputSchema` from M2-T102, so no source change was needed; proven by `backend/test/api/shelf-attribute-overrides.test.ts` (round trip, v1 rejection of origin/species/variety, unknown ids, clear on PUT, another user 404, export columns, rebuild unchanged by overrides); `docs/05-system-design.md` names the field)
- owner: backend-engineer
- depends: M2-T102
- implements: ADR 0052. Stands alone: it touches the shelf write path.
- acceptance:
  - `POST /shelf` and `PUT /shelf/{id}` validate `attribute_overrides` against the request's vocabulary version (generated zod schema; origin, species and variety need version 2 or later, as for `POST /beans`) and store it in the shelf item; `GET` and the export return it; the user id still comes from the token.
  - No new resource, route handler beyond the two, table or index (invariant 5).
  - Tests: round trip; an unknown id and a version-1 request with a version-2 field are 400; another user's entry is 404; a PUT without the field clears the override; the aggregation rebuild gives the same output with and without overrides (they never feed aggregates; invariant 4 untouched). `docs/05-system-design.md` names the field.

### M2-T104 iOS: edit the bag's bean characteristics, brews or not
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- owner: ios-engineer
- depends: M2-T102, M2-T103, M2-T101
- implements: ADR 0052; replaces the model half of M2-T96. Stands alone: it changes the store schema and the sync body. Ends `needs-mac-verification` until a Mac run opens a V6 store.
- acceptance:
  - `CupmarkSchemaV7` adds one optional attribute on `StoredShelfEntry` for the override ids, with a lightweight stage V6 to V7; the aliases move. A test opens a V6 store and finds the override `nil`.
  - The shelf entry's sync body (`PUT` and the create) carries the override from the item's current values; the answer is stored back; an entry with no override sends none. No new outbox operation.
  - On the bag screen the characteristics (species, origin, process, roast level swatches, variety) are editable below the bean picker with `brewCount` > 0 and without; each shows the value in use, marks an own value, and has "Use the bean's value" to clear it. Only the bean change and the delete stay locked; the lock reason says the characteristics can still be changed. Closed pick lists only, no text.
  - The reference card and the "Assumed arabica" fallback read the effective attributes: the override, then the operator's, then the picked ones.
  - Tests: the model allows an attribute edit with `brewCount` > 0 and still refuses the bean change and the delete; the effective-attributes order; the sync body with and without an override; the V6 to V7 migration; a UI test edits the roast level on a bag with a brew and sees the card change. VoiceOver and the largest text size as for M2-T97.
- **Done (2026-12-01, needs a Mac run):**
  - Store: `CupmarkSchemaV7` (7.0.0) copies V6's bean, entry and brew and adds `StoredShelfEntry.attributeOverridesData: Data?` (nil default), a JSON-encoded `BeanAttributeIDs` (now `Codable`) read and written through `attributeOverrideIDs` (empty is stored as nil, undecodable bytes read as empty); lightweight stage V6 to V7; the three aliases and `AccountStore.schema` move to V7; `restoredProperties` of the entry lists the new attribute (`FailedWriteTests` checks every stored property). Why `Data` and not a composite `Codable` attribute or five columns: ADR 0052 addendum.
  - Sync: `StoredShelfEntry.apiInput()` sends `attribute_overrides` from the stored value on every create and PUT (also the PUTs of `setFinished` and the position moves), none when empty, and throws `unknownVocabularyID` for an id the bundle does not know (as for every other list value); `apply(_:)` stores the server's answer and pulled values (absent or `{}` is none); `hasSameValues(as:)` counts `{}` as absent. No new outbox operation, no engine or puller change (both go through `apiInput`/`apply`).
  - Model: `ShelfEntryDraft.attributeOverrides` (ids; unknown ids kept, counted in `keepsUnknownIDs`; `input(beanID:)` sends the known ones, none when empty); `ShelfEntryEditorModel.canEditAttributes` (independent of `brewCount`; false only for a missing or removed entry and for `addConfirming`), `attributeID(for:)`, `beanAttributeID(for:)`, `isOwnAttribute(_:)`, `setAttribute(_:for:)` (the bean's value or nil removes the own value), `useBeanValue(for:)`, `effectiveAttributes` (`BeanAttributeRow.effective`: own, then operator, then picked; new source `.own`, "Your value for this bag" in `BeanDetailView`'s source title); `tasteReference`, `tasteReferenceQuery`, `tasteReferenceUnavailableSpecies` read it. `lockReason`, `canChangeBean`, `canDelete`, `save()`'s bean check and `delete()` are unchanged.
  - Screen: `Shelf/ShelfEntryCharacteristicsSection.swift` right below the bean section of `ShelfEntryEditorScreen`: origin and variety (`IndexedPickListRow`, A to Z), species and process (`OptionalVocabularyPicker`, navigation link), roast level (`RoastLevelPicker`, five swatches, VoiceOver adjustable); per field, while it holds the bag's own value, the mark "Your value for this bag. The bean's: <value>." and a borderless "Use the bean's value" button with a 44 pt target and the VoiceOver name "Use the bean's <field>"; stacked vertically so nothing is cut at the largest text size; contrast from `Theme.textPrimary` on the surface row. Identifiers: `shelf-entry-attribute-origin|species|process|variety`, `roast-swatch-row`/`roast-swatch-<id>`/`roast-swatch-none`, `shelf-entry-attribute-own-<origin|species|process|variety|roast-level>`, `shelf-entry-attribute-use-bean-<same>`. The lock reason (`shelf.entry.locked_reason`, en and de) now says the characteristics can still be changed. 11 new catalogue keys (en, de). Also shown while a bag of an existing bean is added (the bag screen as the one confirm screen); not on the Open Food Facts confirm screen. Tap counts unchanged (no flow gained a step; an attribute edit on a saved bag is: open the bag 1, a swatch 2, Save 3).
  - Tests: new `ShelfAttributeOverrideTests` (edit with a brew while the bean change and the removal stay refused; without brews; the bean's value, Not set and Use the bean's value remove the own value; `addConfirming` has none; a new bag of a catalogue bean starts with one; the effective order; the reference and the assumed-arabica fallback follow; stored round trip, empty as nil, undecodable bytes; an unknown id kept and not sent; `{}` counts as none; every PUT carries the override, also the finished PUT, and clearing sends none; the create with and without; the pull and a second pull); `StoreMigrationTests.testAVersion6StoreOpensWithVersion7AndKeepsEveryItemAndTheOutboxWithoutOverrides`; `AccountStoreTests` (schema 7, 7 schemas, 6 stages, the new attribute); `FailedWriteTests` (V7 models); `ShelfEntryDraftTests` (the full draft now sends `attribute_overrides`; only `position` is subtracted from the contract's key set); UI test `BagCharacteristicsUITests` (the bag with brews: lock reason, change-bean disabled, the darkest swatch, the mark, Save enabled, the card's roast scale follows, "Use the bean's value" brings back the bean's level on the swatches and the card, Save disabled again).
  - Not verified on Linux: compiling, the V6 store opening through the new stage, the UI test (the swatch tap by position, as in `ReferenceConfirmUITests`), VoiceOver and the largest text size on a device. Node checks pass: `check-ios-strings`, `check-ios-accessibility`, `check-ios-colours`, `scripts/ios-scripts.test.mjs`, `ios-colours.test.mjs`, `generate-ios-api --check`, `generate-ios-vocabulary --check`, `check-no-free-text.sh`.
- Device check (owner): (1) a bag with brews: below the bean, change the roast level on the swatches; the reference card follows; the row says "Your value for this bag"; Save; reopen: kept; (2) "Use the bean's value": back to the bean's; (3) set a species on a bag whose bean has none: "Assumed arabica" goes; (4) a second device after a sync shows the same; finishing the bag keeps it; (5) VoiceOver on the rows and the "Use the bean's ..." button, and the largest text size: nothing cut.

### M2-T106 Review the rollback-crash fix (PR #234, the owner's M2-T83 branch)
- status: done (2026-12-01: opus review of #234 head 7ebde8f approved with no blocking findings, verdict in issue #204; the pinned `ios` job needed three attempts (two runner stalls, one flake of `FinishedBagsUITests`) and passed; #234 merged as 2452e9c after `main` was merged into the owner's branch. Left to the owner: the ADR wording, the M2-T83 status and the device check)
- owner: reviewer (opus: it changes the store)
- depends: none
- implements: owner request of 2026-12-01 ("there should be a PR open that addresses the crash from the issue; put its review on the backlog"). The fix is the owner's own (fetch every captured model right after `rollback()` in `AccountStore+Write.swift`, ADR 0025 addendum); the macOS `ios` job is the only CI that runs it, on iOS 18.6, and `ios-newest` (iOS 26.2) does not run on pull requests, so neither CI nor the reviewer can see iOS 27.2.
- acceptance:
  - The review checks the fix against all three OS versions (18.6, 26.x, 27.2), every other path that uses the same rollback and repair pattern, the guard test in `scripts/ios-scripts.test.mjs` (is it more than a string match), the ADR addendum, and interaction with M2-T104 (store schema V7).
  - Findings go back to the owner as PR comments or issue #204; the lead does not push to the owner's branch except a merge of `main` when the branch is behind (strict branch protection).
  - After approval and a green `ios` job the lead merges #234 (owner's wish: merge once green) before M2-T104 opens its pull request, because both change the store.
  - Device check for the owner after the merge: the failed-write paths on the phone (iOS 26.7.3) and, if available, on the iOS 27.2 simulator.

### M2-T107 Shelf scene: three tiles per page, bigger bags, no bag peeking in at the page edges
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- owner: ios-engineer (layout: opus `reviewer`)
- depends: M2-T100
- implements: owner request of 2026-12-01 (device screenshots of the title screen at 17:19, an iPhone with a 750 px wide screen, after M2-T100/T101): "the scan button is even smaller, the rightmost bag is cut off and when the page is changed it is partially there. Let's do 3 items on one shelf page (including the scan tile on the first page); that should allow you to make the bags bigger."
- acceptance:
  - A shelf page holds exactly three tiles at every phone width: the first page is the scan tile and two bags, every following page is three bags. The paging, the arrows, the page dots, the page count and `select(page:)` follow (`HomeSceneLayout.tilesPerPage` is 3 and no longer derived from the width; the UI-test override `-CupmarkTilesPerPage` stays). The bag order logic (M2-T85) is untouched.
  - The bags and the scan tile are drawn bigger so three of them fill the shelf with an even margin on both ends (derive size and gap from the shelf width; the scan tile has the same footprint as a bag, so it is no smaller than before), and no tile is cut off by the shelf's ends at any page.
  - On a page change no tile of the neighbouring page is visible at the shelf's edge (nothing "partially there"): tiles outside the selected page are hidden or clipped away, with the change of page animating cleanly; VoiceOver still pages with the arrows, the dots and the actions.
  - A geometry test pins it at 320, 375, 393 and 430 pt (three tile frames fit inside the shelf with equal margins; the bag size is larger than the 142 px of M2-T100 at 375 pt) and a UI test or unit test shows that a tile of page 2 is not hittable or not visible on page 1 and the other way round; the existing title-screen UI tests pass (identifiers unchanged).
  - Device check: three tiles per page, nothing cut off, nothing peeking in at the page edges, the scan tile and the bags clearly larger than before, the page arrows and dots work.
- Done note (2026-12-01, needs a Mac run): `Theme.Art.Scene` (ios/Cupmark/Theme/ThemeArt.swift): `tilesPerPage` 3, `endInset` 60 (was 55; now the same at both ends), `tileGap` 40 (was 30), and derived `tileWidth` = (1200 - 2 x 60 - 2 x 40) / 3 = 333.3 px, `tileFactor` 4/3 over the art's own 250 px (`bagWidth`/`bagHeight` stay the images' pixel size, `ThemeArtTests` unchanged), `tileHeight` 453.3, `sceneHeight` = tileHeight - bagBase + frontTop + frontHeight = 497.3 (`height` 384 stays the art's own, so `ThemeArtTests` 340 - 56 + 100 = 384 still holds). Why: with equal margins and no tile peeking in, three tiles per 1200 px shelf can be a third larger than the 250 px art without a shelf redraw; the shelf layers keep their pixel size (bag base 56 on the back layer, front layer 10 over it, a bag's foot 6 px behind the lip, as before), only the scene is taller. `HomeSceneLayout`: `bagWidth`/`bagHeight` are the drawn tile, `scale` divides the fifth-of-the-screen limit by `sceneHeight`, `scanHeight` = `bagHeight` (same footprint), `shadowWidth` x 4/3 and `shadowHeight` unchanged (it must stay inside the scene), `static tilesPerPage` = 3 replaces the width-derived property, `static isOnPage(index:selectedIndex:perPage:)`. `HomeCarouselView`: tiles off the page get `opacity(0)`, `allowsHitTesting(false)` and `accessibilityHidden` (the fade runs with the existing 0.25 s slide; Reduce Motion: none), the page size is set once in `onAppear` (`-CupmarkTilesPerPage` still wins); scan icon 34 pt and a `.footnote` label. Consequence to check on the device: the scene is about 150 pt high on a 393 by 852 phone (a 361 pt row; it was 115), within the 20 % limit; on a 667 pt screen the height limit decides and the scene is a little narrower than the row, centred. The fixture's two bags are three tiles: exactly one page, so tests that need paging use `-CupmarkTilesPerPage 2` (as before). Tests: `HomeScreenTests` (`testAPageIsThreeTilesAtEveryWidth`, `testOnlyTheTilesOfTheShownPageAreOnThePage`, `testThreeTilesFillTheShelfWithEqualMargins` at 320, 343, 375, 393 and 430 pt replace the width-derived page-size test and M2-T100's first-page test; the standing-line test now expects 60 px and the scan footprint), `HomeScreenUITests.testATileOfAnotherPageIsNotThereAndNothingPeeksIn` (new), the scene-height step of the read-only test (ratio (tile + 44) / tile instead of 384 / 340); `scripts/ios-scripts.test.mjs` (hidden-tile rule). CI round 1 (PR #241): off-page tiles are now not built (placeholder `Color.clear` of the tile size, `.transition(.identity)`), because an `accessibilityHidden` button was still found by XCUITest queries; `UITestKit.scrollUntilHittable` uses the band 0 to 0.9 so a row under the home indicator no longer counts (the taller scene pushed the last rows there); `T107 TILES` and `T107 TAP` prints stay for the next run. Unverified: nothing compiled or run (Linux).

### M2-T105 CI: the first macOS step stalls too often (`simctl list`)
- status: done (2026-12-04: merged; its checks have run on the macOS runner)
- owner: infra-engineer (CI only)
- depends: none
- implements: lead record of 2026-12-01: `xcrun simctl list devices available` timed out (30 s, two tries) at the first macOS step on four runs in one afternoon (PR #231 at three heads, then the post-merge run of `main` 8ecfe49); no build had started, one re-run cleared it each time. M2-T75's bounded retry gives up cleanly but does not clear the stall.
- acceptance:
  - Before the `Available simulators` step gives up, the job tries to clear the stuck simulator service (for example `xcrun simctl shutdown all` and restarting `com.apple.CoreSimulator.CoreSimulatorService` with a bounded wait), then tries the list again; only then does it fail with the existing message. The retry count and the 30 s limit are measured, not guessed: the job log shows which attempt succeeded.
  - Tests with fake commands in `scripts/ci/` (macOS bash 3.2 rules); `ios/README.md` records what the stall looks like and which step recovers it.
  - Mac: the `ios` job; `needs-mac-verification` until a real stall is seen to recover (or the stall rate drops over the next ten runs).
- done note (2026-12-01): `scripts/ci/simulator-ready.sh list` (3 tries x 30 s; between tries `simctl shutdown all`, `killall -9 com.apple.CoreSimulator.CoreSimulatorService`, 5 s pause, all failure-tolerant and bounded; logs which try answered) is used by the `ios` `Available simulators` step, the `ios-newest` selection step and `boot-simulator.sh`, which now boots in 2 rounds with a reset between. Step timeouts: Available simulators 2 to 4, Boot simulator 5 to 12, ios-newest selection 2 to 4; job timeouts 79 to 88 and 40 to 42 (budget comments and `scripts/check-workflows.test.mjs` updated). Tests in `scripts/ci/bounded.test.mjs`; record in `ios/README.md`.

### M2-T101 One flow to add a bag: describe with swatches, one confirm screen, a particle effect on save
- status: done (2026-12-04: merged, tests green, confirmed by the owner on the phone)
- owner: ios-engineer
- depends: M2-T97 (the swatch picker), M2-T100 (the shelf)
- implements: owner request of 2026-12-01: "i want to be able to click the add package/bean; if i need to describe the bean i want the swatches; then one more screen only (not two) to confirm and make adjustments/enrichments; when i save i want the bag to appear with a particle effect."
- acceptance:
  - Entry: the scan/add tile of the shelf scene starts the flow. A found bag (barcode hit) goes to ONE screen that confirms the bean and lets the user adjust and enrich it (species, origin, process, roast level on the swatches, the reference card, purchase date, price band, finished, as the add-bag screen has today); no second screen after it. A bag that is not found (or when the user chooses to describe it) first shows the describe screen with the swatches, then the same one confirm screen. Count the screens and taps before and after in the PR (rule: tap counts), and a UI test follows the whole flow and fails if a third screen appears.
  - Save: the bag appears on the shelf with a real particle effect (an emitter with many small particles, for example coffee beans and sparkles bursting from the new bag's place on the shelf and falling or fading, about one to two seconds; built on Apple's own frameworks: `CAEmitterLayer` in a `UIViewRepresentable`, or SpriteKit `SKEmitterNode`/`SKView`, or a SwiftUI `Canvas` with `TimelineView` if that looks as good; no third-party SDK (invariant 7); particle images from the existing art or drawn shapes, no art generation without the owner's OK). Reduce Motion: no particles, a plain fade or highlight. VoiceOver: the new bag is announced ("Bag added, <name>") and focus moves to it. The effect never blocks input and is skipped in UI tests (a launch argument) so tests stay stable.
  - The characteristics sit below the bean picker (the layout half of M2-T96). Editing them after the bean exists is NOT part of this task (it needs the contract and store change of M2-T96).
  - Stands alone if it touches the add flow's models or the store; no contract change.

- **Flow before and after (read 2026-12-01, taps from the title screen, scan tile = tap 1):**
  - Before, bag found by Open Food Facts: scan tile (1) -> scanner (scans by itself) -> confirm screen, Confirm (2) -> bean detail with "Add to Shelf" (3) -> add-bag sheet, Save (4). 4 taps, 3 screens after the scanner (confirm, bean detail, add-bag sheet).
  - Before, bag already in the catalogue: tile (1) -> scanner -> bean detail, Add to Shelf (2) -> add-bag sheet, Save (3). 3 taps, 2 screens.
  - Before, not found / "describe it": tile (1) -> scanner, "Describe instead" or the lookup's pick list (2) -> describe screen, Save bean (3) -> bean detail, Add to Shelf (4) -> add-bag sheet, Save (5). 5 taps, 3 screens.
  - After, found: tile (1) -> scanner -> ONE confirm-and-adjust screen, Add to Shelf (2). 2 taps, 1 screen. The one button creates the bean and the bag (`LookupModel.confirm()`, then `ShelfEntryEditorModel.save(confirmedBean:)`).
  - After, in the catalogue: tile (1) -> scanner -> the bag screen as the one confirm screen, Save (2). 2 taps, 1 screen.
  - After, not found / describe: tile (1) -> scanner, describe (2) -> describe screen with the swatches, Next (3) -> the one confirm screen, Save (4). 4 taps, 2 screens (describe, confirm).
  - No store, sync or contract change was needed: the bean is still created with `POST /beans` (sync `bean.create`) and the bag with the one `AccountStore` write of ADR 0025; only the screens were merged.

- **Done (2026-12-01, needs a Mac run):** the merge above; `ShelfEntryEditorModel.Mode.addConfirming` and `save(confirmedBean:)` (one write, the old `save()` path unchanged); the dates and the bag size and price band moved to `ShelfEntryDatesSection` and `ShelfEntryBagSection` (`Shelf/ShelfEntryBagFields.swift`), used by the bag screen and by `OpenFoodFactsConfirmView(bag:)`; `ShelfEntryEditorScreen(isEmbedded:)` pushed in place by `LookupScreen` and `BeanEntryScreen` (no Cancel, no dismiss; the save calls `ShelfAddContext.onSaved`); the bean section now stands above the reference card on the bag screen (layout half of M2-T96); the describe screen's button reads "Next" in the add flow. The effect: `Home/BagAddedBurst.swift` (72 drawn beans and sparkles in a `Canvas` in a `TimelineView`, 1.7 s, from the new bag's tile in `HomeCarouselView`; Reduce Motion a fading outline; `-CupmarkNoParticles` skips it, and `UITestKit.launch` passes it; VoiceOver focus moves to the tile through `@AccessibilityFocusState` and `ShelfScreen` announces "Bag added, <name>"; no hit testing). Not kept in the add flow: the extra label photos of the saved bean screen after a description (the form's own photo still uploads) and the "picks not kept" note after an offline description. Tests: `AddBagFlowTests` (the mode, the one write, the particle maths), `AddBagFlowUITests` (the three flows, failing if the old bean screen or a second Save shows up; `UITestAddFlowHost` marks the save), the audit tests use `shelf-entry-save`; stub API: `POST /beans` answers 201 under `-CupmarkUITestBeanCreated` or the Open Food Facts hit.
- Device check (owner): (1) scan a bag Open Food Facts knows: one screen with the picks, the swatches, the reference, dates, size and price band; one tap on "Ins Regal legen" and the shelf shows the bag with a burst of beans and sparkles from its tile; (2) scan a bag already in the catalogue: the bag screen, Save; (3) "Describe instead": swatches, Next, the confirm screen, Save; (4) Reduce Motion on: an outline fades, no particles; (5) VoiceOver: focus lands on the new bag, "Bag added, <name>" is read; touching the shelf during the burst still works; (6) offline: describe and add still work; (7) the burst is not clipped by the shelf row and VoiceOver focus lands on the new tile before the announcement (timing).


### M2-T112 iOS: a removed row animates, the rows below move up (a rule for every list)
- status: done (2026-12-02: Opus review, changes fixed; local Mac run green on iOS 27.2 incl. UI suite; owner to see the animation and icons on the phone)
- owner: ios-engineer
- depends: M2-T110
- implements: owner decision 2026-12-02 (device check: a deleted brew is gone after the confirmation, but the rows below jump): **a rule for the whole app: whenever something is deleted from a list, the filling and moving up of the rows below is animated** (a short, calm slide; Reduce Motion: a plain fade or none). Applies to every future list too; the rule is in the next-task skill "Lessons" and the reviewers check it.
- acceptance:
  - Audit every place where a row, tile, card or photo can disappear: brews (swipe and the confirmation), bags (remove, finish, swap, the shelf scene), notes, brew photos, recipes, the Settings and account lists, any list a server answer can shrink. List what was found in the task note, with the screen, and whether it already animated.
  - Each removal animates the rows below moving up (and, in a carousel or scene, the neighbours closing the gap); one shared modifier or helper, so the look is the same everywhere (about 0.25 s; Reduce Motion: a fade, no movement). A list that is rebuilt from the store must keep stable row identities so the move is a move and not a redraw (check the `ForEach` ids).
  - A removal that fails (the write fails and rolls back) does not animate the row away and back wrongly: the row stays or returns without a jump.
  - Tests: a unit test for the helper's Reduce Motion rule; a UI test that deletes a brew (swipe, confirm) and sees the next row take its place (frame of the row below moves up, not a disappearance and reappearance), one for a bag removal; the existing delete tests stay green.
  - Mac: the local check and the `ios` job.

- note (2026-12-02, batch `task/m2-t112-ui-batch2`): helper `Theme/RemovalMotion.swift` (see ios/README.md): `RemovalMotion.animation(reduceMotion:)` (0.25 s eased, none with Reduce Motion: a List cannot fade a row without moving the rows below, so "none"), `animatesRemovals(of:)` keyed on the set of ids, `RemovalTracker` for the title screen's list. **Audit, where a row, tile, card or photo can disappear (and whether it animated):** brew list, swipe and confirmation (`BrewListScreen`; did not animate, owner saw the jump; now animates), the title screen's bag cards (`ShelfScreen`; explicitly `.animation(nil)` since M2-T68 so finishing a bag is instant; now only a removal animates, a finish or put back stays instant), the carousel tiles (`HomeCarouselView`; went at once; now the neighbours close the gap, also when a bag is finished), recipes in the entry screen's repeat section and the recipe list (`onDelete`, `RecipeViews`; system default, now explicit), sync issues after a discard (`SyncIssuesScreen`), brew photos in the rating screen (`BrewPhotosSection`) and the gallery grid (`BrewPhotoGalleryScreen`), the last photos on the title screen (`HomeRecentPhotosView`), label photo uploads (`LabelPhotoUploadSection`), the note row (`NoteRow`: a deleted note goes, the add row takes its place). Lists a server answer can shrink (the brew list, shelf, recipes after a pull) are the same lists. **Not changed, and why:** the bag removal and the brew delete in the rating screen leave their screen (the list animates on return); Settings "remove other accounts" and the sync issue count keep their row (it is disabled, not removed); flavour note chips on the rating (a selection toggle, not a removal from a list); the nearby strips and pick lists (replaced by a new answer, not a removal by the user). **Ids:** every list is `ForEach` over `Identifiable` rows with the store's `UUID`, no index ids; the carousel's `ForEach` uses the item itself (`HomeCarouselItem`, hashable by bag id). A failed removal changes no ids (the model reloads from the store), so nothing animates away and back (`RemovalMotionTests.testTheTrackerSeesARemovalAndOnlyARemoval`). Tests: `RemovalMotionTests` (the Reduce Motion rule, the tracker), `ShelfModelTests.testTheListAnimatesARemovedBagAndNothingElse`, and the brew delete UI test now asserts that the brew below takes the removed one's place (same label, at the removed row's top); the bag removal UI test asserts the other bags are unchanged. The slide itself cannot be seen in UI tests (animations are off there): for the owner's eye on the phone.

### M2-T113 iOS: explicit Cancel on every delete confirmation, whole-row pickers, and the UI-test harness for iOS 26 and 27
- status: done (2026-12-02: Opus review, changes fixed; local Mac run green on iOS 27.2 incl. UI suite; owner to see the animation and icons on the phone)
- owner: ios-engineer
- depends: M2-T110
- implements: the diagnosis of issue #275 (Fable agent, 2026-12-02) and the owner's answers from the phone (iOS 26.7.3): the delete confirmation has no Cancel button (the owner: "you can add one"); the radius pickers react only to a tap on the value, the owner wants the whole row to be the target. Batch with M2-T112 and M2-T114.
- acceptance:
  - **Cancel everywhere:** every `confirmationDialog` and alert of the app that confirms a deletion or another irreversible step gets an explicit Cancel button (`Button(role: .cancel)`); audit all of them (brews, bags, notes, brew photos, account deletion, sign-out, anything else), list them in the task note. The popover form of iOS 26 and 27 must show the button; tapping outside still cancels.
  - **Whole-row pickers:** the two radius pickers in Settings (roasters within, coffee shops within) and any other menu picker of the same pattern become whole-row targets of at least 44 points (the row is the label of a `Menu`, with a content shape), still pick lists, identifiers unchanged. Also check the rating sliders' reported 31-point frame (`rating-score-*`) for the touch target: fix it if a finger cannot reach it in a 44-point band, or say in the note why not.
  - **Test harness (the five test problems of the diagnosis), no assertion weakened:** (1) `UITestKit.waitForConfirmation` and `cancelConfirmation` find the confirmation by its Cancel button and, as a fallback, by the popover (`PopoverDismissRegion`), cancel by the Cancel button first; (2) the `swipeToDelete` retry in `AveragesInContextUITests` can never tap the confirm button (`brew-list-delete-confirm`); (3) `BrewPhotoViewerUITests.backToViewer` and step 5 use any row of the viewer as the marker, not the lazy photo row; (4) the scroll helpers (`swipeUpIfPossible`, `scrollToMiddle`) drag in the right margin (x about 0.945), outside every slider; (5) `NoteEditorUITests.reach()` waits for `rating-save`, not for a row a lazy form never builds. The six tests of #275 pass on the Mac (run each alone, then the classes), or the note says which does not and why.
  - Tests: a UI test per Cancel path (cancel keeps the item, confirm removes it) for brews and bags; picker taps on the row label and 20 points above the centre open the menu; the existing tests stay green.
  - Mac: the local check and the `ios` job.

- note (2026-12-02, batch `task/m2-t112-ui-batch2`): **Finding that changed the plan:** on iOS 26 and 27 a `confirmationDialog` on iPhone is a popover and it DROPS its `Button(role: .cancel)` (proved on the Mac, iOS 27.2: the tree has the destructive button and the `PopoverDismissRegion` only, a UI test for the Cancel button failed first). So the explicit Cancel could not be had with `role: .cancel` in a dialog; the confirmations are now `.alert`s, which always show Cancel on every iOS (17 to 27). **Audit, the confirmations found (11):** brew list swipe delete (`BrewListScreen`), rating screen "Delete Brew" (`RatingScreen`), bag removal (`ShelfEntryEditorScreen`), note delete (`NoteEditor`), brew photo delete in the rating screen (`BrewPhotosSection`) and in the viewer (`BrewPhotoViewerScreen`), sync issue discard (`SyncIssuesScreen`), sign-out and "remove other accounts' local data" (`SettingsScreen`), account deletion (`AccountDeletionScreen`): all ten are alerts with Cancel now. Not changed: the Cup Shot's choice of a brew (`ShelfScreen`): a choice that saves nothing when dismissed, with its own Cancel (`home.cup_shot.choose_cancel`); no other `.alert` exists. **Pickers:** new `MenuPickerRow` (whole row, 44 points); used by the two radius pickers, the statistics method picker and the two feedback pickers (the same pattern; identifiers unchanged). **Rating sliders:** not changed: the reported 31-point frame is the UISlider's own; the `frame(minHeight: 44)` gives the row its height and the thumb's touch area is the control's, which a finger reaches in the 44-point band; unverified on a device (a drag test that starts above the track would need a real finger). **Harness:** the five fixes of the diagnosis; the six tests of #275 pass on the Mac (iOS 27.2) each. In `BrewPhotoViewerUITests` the "photo still exists" checks after Cancel became "the viewer is still shown" (any viewer row; the lazy photo row is not always built); the later confirm and the gallery count of 2 still prove that Cancel kept the photo. The scroll helpers drag with a press-drag in the right margin. New tests: `NearbyUITests.testAWholeRowOfARadiusPickerOpensItsMenu` (the row label and 20 points above the centre both open the menu and pick), `BagScreenUITests.testCancelOnTheBagRemovalKeepsTheBag`, the existing brew and note Cancel tests, and a script test that fails for a `confirmationDialog` or an alert without Cancel.

### M2-T114 iOS: info icons done right, one-line headers everywhere, small-phone layout, the describe screen opens its characteristics
- status: done (2026-12-02: Opus review, changes fixed; local Mac run green on iOS 27.2 incl. UI suite; owner to see the animation and icons on the phone)
- owner: ios-engineer
- depends: M2-T109, M2-T110
- implements: the owner's device check of the UI batch build, 2026-12-02 evening (screenshots from an iPhone of the size 750 x 1334, an iPhone SE or 8 class phone, iOS 26.7.3): (a) the info icon floated alone below the Subscription card, not inside what it explains; (b) the consent text of "Share ratings anonymously" is a wall of about 20 lines with no icon; (c) the note card under "Private notes" is four lines and stayed visible; (d) the headers "Private notes" and "Places nearby" wrap onto two lines in Settings; (e) when a bean is described, the characteristics group should start open. Batch with M2-T112 and M2-T113.
- acceptance:
  - **The icon sits inside what it explains:** at the trailing end of the section header or in the row the text belongs to, never alone under a card; one placement rule in the shared `InfoButton` component, used everywhere. Check every one of the 15 moved texts of M2-T109 on the smallest supported phone.
  - **The rule counts lines, not characters:** a note or footer that takes more than two lines at the default text size on the smallest supported phone (the iPhone SE class, 375 points wide) goes behind the icon, in en and de. Replace the character thresholds of `checkExplanations` (110 and 130) by a check that measures the text, or by a stricter, lower threshold derived from the SE width, with a test; list in the task note which texts moved or were shortened.
  - **The consent text (owner decision 2026-12-02):** in Settings, "Share ratings anonymously" shows ONE short summary sentence next to the toggle with the info icon in that row; the full text opens from the icon. The onboarding consent screen, where people agree, keeps the full text. The privacy summary in the task note asks the owner's lawyer (issue #37) to confirm that the short form is acceptable; the full text stays unchanged.
  - **One-line headers on every screen** (not only the bag screens): Settings, the paywall, the statistics, the account screens; shorten a title or reduce the header style, never two lines at the default text size on the SE-class phone and in German; `LocalizationTests` checks the length of every header string of the app (en and de), not only the bag screens'. Accessibility sizes may stack as before (M2-T86).
  - **The describe screen:** when a bean is described (`BeanEntryScreen`), the characteristics group starts open; the builder's earlier choice to start it closed is overruled.
  - **Small-phone layout check:** the UI tests of this task run on an iPhone SE-sized simulator (install one if missing: `xcrun simctl create` with the SE device type of the installed runtime) for the screens named above (Settings, the bag screens, the paywall); a test fails if a header is two lines or an info icon is outside the frame of its section.
  - Tests: unit tests for the line rule and header lengths; UI tests for the icon placement (the icon is inside the section frame) and for the open characteristics; strings en and de; the accessibility audit stays as it is.
  - Mac: the local check and the `ios` job.

- note (2026-12-02, batch `task/m2-t112-ui-batch2`): **Placement rule (one place: `Theme/InfoButton.swift`, `InfoSpec`, `InfoRow`, `ThemeFormHeader(info:)`, `ThemeBeanFormHeader(info:)`):** the icon is at the trailing end of the header of its section; a section with no header carries it as the last row of the card (`InfoRow`) or beside its control. `InfoNote` (a footer icon) is no longer used. **The 15 texts of M2-T109 and the ones the new rule moved, with their new place:** header icon: `export.footer` (Export), `label_photo.uploads.footer`, `settings.nearby.footer`, `settings.subscription.footer`, `settings.photo_backup.footer_on` and `_off` (Settings, Brew Photos), `rating.scores.footer`, `brew.timer.footer`, `starting_points.footer` (list), `viewer.links.footer` (the links header; it was in three footers), `recipe.footer` (the recipe header of the brew form, off while the values are another recipe), `brew.repeat.footer` (the recipe list), `local_data.footer` (Settings, only while another account's data exists), `settings.notes.footer` (the note of Private Notes: four lines on the SE is now the header's icon; the section has no rows); in the card (`InfoRow`): `label_photo.footer`, `shelf.entry.attributes.footer` (characteristics), `shelf.entry.locked_reason` (the bean card, next to the two disabled actions), `starting_points.footer` (the group's rows), `starting_point.footer` and `.inferred.footer`, `account_deletion.settings_footer` (Settings), `bean_entry.picks.footer` (describe screen), `coffee_averages.footer_single` and `_many`, `reference_card.note`, `shelf.entry.finished.footer`, `shelf.entry.scan_different.footer`, `brew.repeat.footer` (the entry's repeat section); beside the control: `rating.use_last.footer`. Not shortened: no text was shortened except three header titles (below). **The line rule:** `checkExplanations` now counts lines on 375 points (`wrappedLines`, 47 characters a line from (375 - 64) / 6.5, a footnote glyph; more than 2 lines in English or German goes behind an icon; only `paywall.terms` stays visible), tested in `ios-scripts.test.mjs`; the estimate is a coarse one, the SE-class UI tests below measure the screen. **Consent (owner decision):** Settings shows `settings.consent.summary` ("Counts your ratings anonymously in community figures." / "Zählt deine Bewertungen anonym in den Community-Werten mit.") under the switch's title and the icon `info-settings-consent` in that row; the full text `settings.consent.footer` is unchanged and opens from the icon; the onboarding consent screen is untouched. **For the owner's lawyer (issue #37):** please confirm that the one-sentence summary beside the switch, with the full text one tap away in the same row, is acceptable for Settings; the full text itself did not change and onboarding, where people agree, still shows it in full. **Headers:** `singleLine` is the default of `ThemeSectionHeader` (title shrinks to 70 % before it wraps, accessibility sizes stack as before); `checkHeaders` fails a header title over 24 characters in en or de for every `ThemeFormHeader`, `ThemeBeanFormHeader`, `ThemeSectionHeader`, `CollapsibleSectionHeader` and `CollapsibleFormSection`; three titles were shortened (`statistics.notes.header` "Top Flavour Notes" / "Häufigste Aromen", `bean_entry.picks.header` de "Packung (optional)"). The check is a script test, not `LocalizationTests`: the strings and sources are read most cheaply there, and `LocalizationTests` keeps its bag-screen list. Headers built from other views (the paywall, the account deletion and sign-in screens use navigation titles and their own title views) are not in the check: unchecked. **Describe screen:** `CollapsibleFormSection(startsOpen:)`; the picks group of `BeanEntryScreen` starts open (`AddBagFlowUITests.testTheDescribeScreenOpensItsCharacteristics`); the confirm screen's groups still start closed. **SE-sized checks:** `SmallPhoneLayoutUITests` (headers of Settings one line, icons inside their headers and the window, the consent row) passed on a cloned iPhone SE (3rd generation), iOS 27.2 simulator (375 x 667); the same class also runs on the large phone. Not covered on the SE: the bag screens and the paywall (the info icons there are in the bag screens' groups and rows as before; checked by the existing tests on the large phone only): tracked as M2-T115. Export's header is no longer hidden from VoiceOver (it carries the icon), so the title is read twice there. Unsure: how the info icon looks on the dark header plate (accent amber on espresso, the same colours as the chevron of the collapsible headers) is for the owner's eye.

### M2-T108 iOS: the shelf page change animates
- status: done (2026-12-02: Opus review approved; local Mac run on iOS 27.2: unit tests green, lighter UI suite 66 of 71 passed, the 5 failures are known-red tests of issue #275 that fail the same way on a clean main; follow-ups in issue #286)
- owner: ios-engineer
- depends: M2-T107
- implements: owner request 2026-12-02 (device check of the M4-T22 build): "animate the shelf page change". Batch with M2-T109, M2-T110 and M4-T44 in one pull request (all iOS UI, different files).
- acceptance:
  - The change from one shelf page to the next animates (a short, calm transition; Reduce Motion gives a plain cross-fade or none). First find out what the owner means: the swipe between the carousel's pages, or the content switch when the page changes after a reorder or a filter. If the swipe already animates, name what is abrupt in the task note and animate that.
  - Tests: a UI test that the page change still lands on the right page (the animation must not break the existing reorder and paging tests); a unit test for the Reduce Motion path if there is logic.
  - Mac: the local check and the `ios` job.
- note (2026-12-02): built in the batch `task/m2-t108-ui-batch`. What the owner meant: the carousel does not swipe (M2-T85), so the page change is the arrows, the dots' adjustable action and the content switch after a reorder or a finish. The reorder already slid the tiles (0.3 s). What was abrupt was the paging itself: the row slid by 0.25 s, but the tiles of the leaving page were swapped for empty placeholders in the first frame (`.transition(.identity)`, M2-T107), so the shelf slid by empty, and the tiles of the arriving page were there at full opacity from the first frame. Now the leaving page fades out and the arriving page fades in while the row slides (0.35 s eased, fade 0.25 s), all in `HomeCarouselMotion`; with Reduce Motion there is no slide and only the 0.25 s cross-fade, so a page never swaps in one frame. The tiles of the off pages still leave the tree, so the M2-T107 rule (nothing of another page is there, hittable or read) holds once the fade is over. Not changed: a bag that is added, removed or finished (no page change) still appears and goes at once. Tests: `HomeScreenTests.testAPageChangeSlidesAndFadesAndReduceMotionOnlyFades` (the Reduce Motion rule), `HomeScreenUITests.testAnAnimatedPageChangeLandsOnTheRightPage` (animations ON, both directions land on the right page), and the 12 existing title-screen tests (animations off) still pass. The motion itself (how calm it looks) is for the owner's eye on a device.

### M2-T109 iOS: long explanation texts move behind an info icon
- status: done (2026-12-02: Opus review approved; local Mac run on iOS 27.2: unit tests green, lighter UI suite 66 of 71 passed, the 5 failures are known-red tests of issue #275 that fail the same way on a clean main; follow-ups in issue #286)
- owner: ios-engineer
- depends: M2-T101
- implements: owner request 2026-12-02. Batch with M2-T108, M2-T110 and M4-T44.
- acceptance:
  - Audit the whole app (every screen and sheet, both languages, at the default text size) for explanation texts longer than two small lines: headers' sub-lines, footers, hints, empty states, the paywall and settings texts. List what was found in the task note, with the screen and the text key.
  - Each such text is replaced by a small (info) icon; the full text shows only as an overlay (popover or sheet, closes on tap outside) when the icon is pressed. One shared component, so the look is the same everywhere. Texts that carry a required legal statement (the paywall's renewal and cancellation terms, the consent text) stay visible and are named in the task note.
  - Accessibility: the icon has a label and a hint, a 44-point target, and the overlay is read by VoiceOver and works at the largest text size. Strings stay in the catalogue (en, de); no new free text.
  - Tests: a unit or script check that fails when a catalogue text marked as explanatory exceeds the limit without the info component, if that can be made cheap; a UI test that the icon opens and closes the overlay on one screen; the accessibility audit still passes.
  - Mac: the local check and the `ios` job.
- note (2026-12-02): built in the batch `task/m2-t108-ui-batch`; component `InfoButton` and `InfoNote` in `ios/Cupmark/Theme/InfoButton.swift` (see ios/README.md). Rule used for "longer than two small lines": over 110 characters in English or 130 in German as a footer or note (about two lines of footnote text on a 6.1-inch phone). **Audit** (the catalogue has 75 texts over 85 characters; each was placed): moved behind the icon, 14 footers: `export.footer` (Export), `label_photo.footer` (bean description, label photo group), `label_photo.uploads.footer` (bean detail), `account_deletion.settings_footer`, `settings.nearby.footer`, `settings.subscription.footer` (Settings), `shelf.entry.attributes.footer` (bag screen, characteristics), `shelf.entry.locked_reason` (bag screen, next to the two disabled actions; the UI tests read it through the overlay), `starting_point.footer`, `starting_point.inferred.footer`, `starting_points.footer` (starting points), `rating.scores.footer`, `rating.use_last.footer` (rating), `viewer.links.footer` (photo viewer), `brew.timer.footer` (brew form). Shortened instead, because they were only a little over: `reference_card.note`, `settings.photo_backup.footer_on`, `local_data.footer`, `lookup.not_coffee.message`, and the German of `brew.repeat.footer`, `coffee_averages.footer_single`, `settings.photo_backup.footer_off`, `shelf.entry.finished.footer`. **Stay visible, named:** the consent text (`settings.consent.footer`, `onboarding.consent.message`, `onboarding.consent.not_shared`), the paywall's renewal and cancellation terms (`paywall.terms`), and, my own decisions for the owner to overrule: the paywall's description of what the subscription gives (`paywall.intro.body`, `paywall.situation.free`; the store asks for it), the account deletion screen (`account_deletion.what.data`, `.what.photos`, `.confirm.message`, `.different_account.message`, `.unreadable_record.message`, `.sign_in_note`, `.progress.message`: what is deleted is a disclosure), `lookup.confirm.message` (says the confirmed bean joins the shared catalogue), the onboarding pages (`onboarding.private.message`, `onboarding.log.message`: they are the screen's content), and the main message of state cards (`lookup.*.message`, `bean_entry.*.message`, `scanner.*.message`, `not_configured.message`, `sync_issues.*.message`, `export.failed.too_large`, `paywall.notice.*`, `nearby.permission.message`, `sign_in.message`): the text of an error, empty or permission state is the content of that screen, not an explanation of a control. Not audited: texts that appear only in system alerts (`account_deletion.confirm.message`, `local_data.confirm.message` are alert messages) and accessibility hints. Check: `scripts/check-ios-strings.mjs` (`checkExplanations`) fails for a footer or note key over the limit that is shown as plain text and is not in `STAYS_VISIBLE`; tested in `scripts/ios-scripts.test.mjs`. UI test: `BagCharacteristicsUITests` opens and closes the overlay of the lock reason (Close button and tap outside), checks the label "More information" and the 44-point target. The same commit also carries the fixes of two script guards that M2-T110 broke (`ios-scripts.test.mjs`: the bag screens' headers are now `CollapsibleFormSection`s).

### M2-T115 iOS: small-phone checks for the bag screens, the paywall and the account screens; header lengths of every screen
- status: done (2026-12-04: merged; its checks have run on the macOS runner)
- owner: ios-engineer
- depends: M2-T114
- implements: the two acceptance gaps the reviewer found in M2-T114 (2026-12-02): `SmallPhoneLayoutUITests` covers Settings only, and the header-length check skips headers built from navigation titles or own title views.
- acceptance:
  - `SmallPhoneLayoutUITests` also covers the bag screens (add, confirm, edit) and the paywall on an iPhone SE class simulator: no header is two lines, every info icon sits inside its section and the window.
  - The headers of the paywall, the account deletion screen, the sign-in screen and the statistics are one line at the default text size in English and German (a test, or a script check that reads their title keys).
  - The test no longer skips a header it does not reach (a missing header fails).
  - Export's header title is hidden from VoiceOver again (title only; the icon stays), and each info icon's VoiceOver label names its section ("More about <section>").
  - Mac: the local check and the SE run.

### M2-T116 iOS: the info icon goes in the header plate (never alone in a row), "Reference Recipes", no "(optional)" on the describe header
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T115
- implements: owner feedback from an iPhone 8 class phone (750 x 1334, iOS 26.7.3, German), 2026-12-03.
- acceptance:
  - The info icon sits in the header plate, at the right end next to the bean glyph ("Bean ---- (i) glyph"); a card with no header plate gets a small header line of the same style that carries it (bean card, repeat-brew card, Settings account card, reference card, averages, reference recipes, choose-a-bean card). The `InfoRow` pattern is removed wherever a header can carry the icon; no icon sits alone in a row (an icon may sit beside its own switch in the switch's row). Every `InfoRow` and card-end icon of the app is audited.
  - The describe screen's picks header has no "(optional)" in English and German.
  - "Starting Points" / "Ausgangspunkte" is "Reference Recipes" / "Referenzrezepte" in every string the user sees (titles, headers, info texts, accessibility labels, section names passed to the icons); identifiers and key names stay. UI tests, `docs/04-specification.md` and `ios/README.md` follow. Header titles stay at most 24 characters.
  - A script check fails for `InfoRow`/`InfoNote` in the app sources; `SmallPhoneLayoutUITests` checks on an iPhone SE class simulator that every info icon of Settings, the bag screen, the describe and confirm screens and the reference recipe screens lies inside a header frame (or is one of the three beside its switch).
  - Mac: the local check, the touched UI classes, and the SE run.

### M2-T110 iOS: the add-bag screen, tidied (one swatch entry, one-line headers, sections collapsed, a wrong scan can be fixed)
- status: done, except one bullet that moved to M2-T111 (2026-12-02: Opus review approved the rest; local Mac run on iOS 27.2: unit tests green, lighter UI suite 66 of 71 passed, the 5 failures are known-red tests of issue #275; follow-ups in issue #286)
- owner: ios-engineer
- depends: M2-T101, M2-T104
- implements: owner request 2026-12-02 (device check: "the add package flow is much better"). Batch with M2-T108, M2-T109 and M4-T44. Invariant 1 holds: there is NO rename, no typed text.
- acceptance:
  - The swatch colour chosen in the upper part of the add-bag screen is not shown again, read only, in the results below. One place to set it, no repeat (the characteristics section of M2-T104 keeps the editable swatches only where they are the control).
  - Every section header on the bag screens (add flow, confirm screen, edit screen) is one line: shorten the text or move the rest into a footer or the info icon of M2-T109; check at the default and the largest text size, in en and de.
  - All sections start collapsed by default (the user opens what they need); the state is not remembered across opens of the screen unless that already is the behaviour. UI tests that look for rows inside a section expand it first (`UITestKit.expandBags` style helper).
  - A wrong scan (the owner scanned a package of orange juice and could neither change nor remove it): from a bag with no brews the screen offers a visible "Remove this bag" and "Choose a different bean" (picked from the lists or by scanning again). Check what the screen offers today and make both reachable without a hidden gesture; with brews the existing rules of M2-T104 stay (bean change and delete refused, explained). If the barcode lookup returned a product that is not coffee, say so on the confirm screen ("This does not look like coffee") with the same two actions. Names stay catalogue values: no rename. Tell the owner that a catalogue name can be corrected only by the operator (ADR 0006).
  - Tests: a model test for the actions with and without brews; a UI test that a scanned test product can be removed or swapped; the section header and collapsed-default checks; strings in en and de.
  - Mac: the local check and the `ios` job.
- note (2026-12-02): built in the batch `task/m2-t108-ui-batch`; see ios/README.md "The bag screens, tidied". (1) The swatches: the repeat was the reference card's read-only roast scale under the editable `RoastLevelPicker`; the card now has `showsRoastScale: false` on the confirm, bag and description screens (the tendencies still follow the roast level); `BeanDetailView` keeps it (no picker there). (2) Headers: `CollapsibleFormSection` with one-line headers (`.title3`, shrinks before it wraps); the long ones were shortened ("Characteristics", "My brews", "Details (optional)", "On the Bag (Optional)"); `LocalizationTests` fails when a bag-screen header exceeds 26 characters in en or de. (3) Collapsed by default: confirm (picks, reference, dates, bag), bag screen (characteristics, reference or averages, dates, bag, order), description (picks, reference, label photo). Decision: the question and the product of the confirm screen, the bean group of the bag screen (what was found, and the two actions), the Finished switch and the error notes stay open, because a closed group would hide what the owner needs to see to spot a wrong scan. The summary row of the bag screen opens "My brews" and scrolls to it. The state is not remembered. UI tests expand first (`UITestKit.expandFormSection`). (4) A wrong scan: found that the bean change offered only the beans already on the device (so a lone orange juice had no alternative) and that the removal sat at the very bottom. Now the bean group has "Choose a different bean" (the device's beans plus "Scan or describe another bean", which opens the scan flow and removes the old bag only when the new one is saved) and "Remove this bag" (asks first), both off with brews and the D14 reason below. No rename anywhere; a catalogue name can be corrected only by the operator (ADR 0006), which the owner should be told. The new bag does not take over the old bag's dates, size or price. (5) "This does not look like coffee": the notice and its two actions ("Not My Coffee", "Don't add this bag") are built and driven by `LookupModel.looksLikeCoffee`, but the contract's `OpenFoodFactsProduct` has name, brand and image only, so nothing sets it yet and the notice never shows. It needs a contract field and a backend rule (a follow-up for contract-keeper and backend-engineer); the app must not guess from the untrusted name. Tests: `ShelfModelTests` (actions with and without brews, the replaced bag), `SectionCollapseTests`, `LocalizationTests`, UI `BagScreenUITests` (closed groups with one-line headers, remove after asking, swap by scanning again keeps the bag, brews keep both off) and the changed `AddBagFlowUITests`, `ReferenceConfirmUITests`, `BagCharacteristicsUITests`, `CoffeeAveragesUITests`, `CoffeeAveragesSwitcherUITests`, `BagOrderUITests`, `AccessibilityVoiceOverTests`. Taps: remove a wrong bag from the shelf: bag tile 1, scroll, Remove 1, confirm 1.

### M2-T143 iOS: the shelf follows the finger
- status: done (2026-12-04: merged in #340 with the full local check and the `ios` job; the owner confirmed on the phone that the shelf follows the finger; the slow finish is M2-T158)
- owner: ios-engineer
- depends: M2-T131
- implements: the owner's device check, 2026-12-04 (issue #310): the slide reacts slowly and starts only after the gesture ends. Owner agreed to the proposal.
- acceptance:
  - During a horizontal drag the shelf page moves with the finger, the neighbouring page coming in beside it.
  - On release the page turn finishes quickly, or springs back after a small movement; a short quick flick turns the page. At the first and last page the shelf gives and springs back.
  - Vertical scrolling from a bag or the scan tile still works, a drag opens no menu, hidden pages are not hittable or read by VoiceOver (M2-T107), arrows still work, and with Reduce Motion the page changes without a slide.
  - Strings en and de where text changes; tests; small-phone run. Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04, ios-engineer, branch `task/m2-t143-shelf-follows-finger`, one batch with M2-T155 and M2-T119): built; see ios/README.md "The shelf follows the finger". A drag that starts clearly horizontal moves the row with the finger, the neighbouring page coming in beside it; release turns from 30 % of a page's width or on a quick flick, else the row springs back; at the ends it gives and springs back; Reduce Motion changes the page at once on release. No text changed, no tap count changed. The start distance stays 15 pt (10 pt stopped the list from scrolling from the scene, caught by `ShelfSwipeUITests`). Waits for review, the local check and the owner's look on the phone.

### M2-T144 iOS: swipe on the bag screen's title area to the previous or next bag
- status: done (2026-12-04: merged in #341 with the full local check; the owner confirmed it on the phone, issue #310)
- owner: ios-engineer
- depends: M2-T143
- implements: the owner's device check, 2026-12-04 (issue #310).
- acceptance:
  - On a stored bag's screen a left or right swipe on the title area (photo, name, score) opens the next or previous bag in the shelf's order, with the same finger-following feel as M2-T143. No wrap-around unless the shelf wraps.
  - Unsaved changes are never lost by a swipe; the back button returns to where the person came from; vertical scrolling is unaffected; VoiceOver has actions for previous and next.
  - Strings en and de where text changes; tests; small-phone run. Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04, ios-engineer, branch `task/m2-t144-bag-screen-swipe`, one batch with M2-T145, T146, T148 and T157): built (`Shelf/BagPaging.swift`). Decisions taken, to be confirmed by the owner's check: (1) with unsaved changes the title gives, springs back and says why in a popover (nothing is saved or dropped by itself); (2) the order is the title screen's shelf, so a finished bag's screen turns to no other bag; (3) only the title area moves during the drag, the rest of the screen changes when the turn ends. No wrap-around. No tap count changed. `BagSwipeUITests` passed on the large and the small phone simulator (iOS 27.2). VoiceOver actions and Reduce Motion were not tried on a screen. Waits for review, the local check and the owner's look on the phone.

### M2-T145 iOS: a faint layer in the bag's shelf colour behind the bag screen
- status: done (2026-12-04: merged in #341; the owner saw it on the phone and wants it a bit stronger: M2-T160)
- owner: ios-engineer
- depends: M2-T118
- implements: the owner's device check, 2026-12-04 (issue #310).
- acceptance:
  - Between the screen background and the content, an almost transparent layer in the colour this bag has on the title screen's shelf.
  - Text and controls keep the contrast the accessibility audit asks for, in every bag colour and appearance; with Reduce Transparency or Increase Contrast it is dropped or solid and subtle.
  - Strings en and de where text changes; tests; small-phone run. Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04, ios-engineer, same branch as M2-T144): built (`BagTint` and `bagBackdrop` in `Theme/Theme.swift`, colour sets `BagTintKraft`, `BagTintBlack`, `BagTintCream`). Strength: kraft 0.16, black 0.35 (a faint black barely shows on the dark marble), cream 0.12; one constant each, for the owner to tune after the look on the phone. Dropped with Reduce Transparency or Increase Contrast. `scripts/check-ios-colours.mjs` now computes the plates' text over the marble under each tint (4.5:1 holds); cards are opaque, so their text is unchanged. No text added, so no strings. The screen was seen on the small phone simulator in the cream tint; Reduce Transparency and Increase Contrast are covered by a unit test only; the accessibility audit has no bag screen and was not run. Waits for review, the local check and the owner's look on the phone.

### M2-T146 iOS: photo and data credits move to a Sources page in Settings
- status: done (2026-12-04: merged in #341; the owner confirmed the Sources page on the phone, issue #310)
- owner: ios-engineer
- depends: M2-T129
- implements: the owner's device check, 2026-12-04 (issue #310): move the photo credit to Settings.
- acceptance:
  - Settings has a row "Sources" ("Quellen") that credits Open Food Facts (pictures and data) with the licence names and links the current credit lines give.
  - No credit line stands under a photo (bag screen, confirm screen, bean details).
  - ADR 0011 and docs/04 and docs/05 updated. Whether a central page is enough attribution is added to the lawyer item (issue #37) and checked before a release.
  - Strings en and de where text changes; tests; small-phone run. Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04, ios-engineer, same branch as M2-T144): built (`Settings/SourcesScreen.swift`, row "Sources" below Export); the credit lines under the bag screen photo and under the product section of the confirm screen and the bean details are gone; ADR 0011 addendum, docs/04 and docs/05 updated. The old in-app line named the ODbL for data and picture and gave no link. The page names the ODbL for the data and CC BY-SA 3.0 for the pictures (what Open Food Facts states, and what M2-T156 says) and links the two licence texts; there is no link to Open Food Facts, because the app names none of its hosts (ADR 0011, `ios-scripts.test.mjs`). Open: the comment on issue #37 (is a central page enough; the website and terms still name only the ODbL for data and images). Waits for review, the local check and the owner's look on the phone.

### M2-T147 iOS: why a button is off shows when it is tapped
- status: done (2026-12-04: merged in #333 with the full local check and the `ios` job; the owner confirmed it on the phone, issue #310)
- owner: ios-engineer
- depends: M2-T130
- implements: the owner's device check, 2026-12-04 (issue #310).
- acceptance:
  - The info icon at the end of the bag screen's button row is removed. A tap on a greyed-out button shows the reason; VoiceOver reads the reason on the button.
  - Strings en and de where text changes; tests; small-phone run. Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04): the info icon at the end of the button row is gone. "Remove" and "Different Bean" stay greyed out while the bag has brews but take the tap, which shows the same reason as before in a popover; their VoiceOver value is "Not available." and the reason (they are no longer announced as dimmed). "Different Bean" keeps its own info icon (the task names only the row's); M2-T148 reworks that line. Move up, Move down and Save are unchanged. No tap count of a flow changes. Built on branch `task/m2-t153-small-phone-fixes` (one batch with M2-T153, T147, T154). Waits for the `ios` job (iOS 18.6) and the owner's look on the phone.

### M2-T148 iOS: one word each for bag, coffee and brew; tidy the Information section
- status: done (2026-12-04: merged in #341; the owner confirmed the wording on the phone, issue #310)
- owner: ios-engineer
- depends: M2-T128, M2-T147
- implements: the owner's device check, 2026-12-04 (issue #310), and the owner's wording decision of the same day (replaces "product" with "coffee").
- wording (owner, 2026-12-04):
  - **Bag** / "Packung": the pack the person owns (shelf, price, size, photos, own name, used up). German never says "Beutel".
  - **Coffee** / "Kaffee": the product inside, the same for everyone (name, roaster, origin, roast, community values). "Bean" / "Bohne" is not used for it.
  - **Brew**: German says "Brew" too ("der Brew", "die Brews"), not "Zubereitung", "Brühung" or "Brühvorgang". "Zubereitungsart" for the method may stay where it means the method.
- acceptance:
  - The "Bean" line is removed from Information; the name at the top says it.
  - "Different Bean" becomes "Wrong coffee?" ("Falscher Kaffee?") at the bottom of Information; while it is off, a tap shows why (until M2-T152). It has no info icon of its own: every greyed-out button works the same way.
  - The catalogue's name and maker show on the bag screen only when the person typed their own (M2-T128).
  - All strings follow the wording above (for example "Describe the Coffee", "Save Coffee", "Choose a Coffee", "Best coffee", "Buy This Coffee Again?", "Use the coffee's origin"), en and de, with the website and docs/04 updated and the three words noted there.
  - Strings en and de where text changes; tests; small-phone run. Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04, ios-engineer, same branch as M2-T144): built. The strings and the website follow the three words (en and de); docs/04 has a section "Three words" and keeps "bean" for the data model, the API and the code. The row naming the coffee and the lock icon beside "Different Bean" are gone; "Wrong coffee?" is the last row of "Information", greyed out with brews, where a tap shows why. The catalogue name and maker already showed on the bag screen only with the person's own name or roaster (M2-T128), so nothing changed there. Open for the owner: "product" stays in the not-coffee notice (`lookup.not_coffee.message`, "coffee ... coffee" reads badly) and for the subscription product on the website; German keeps the verbs "brühen"/"zubereiten", "Zubereitungsart" and the date label "Zubereitet". Taps: "Wrong coffee?" needs a scroll and one tap; no other flow changed. Waits for review, the local check and the owner's look on the phone.

### M2-T149 Contract and decision: change a bag's product although it has brews
- status: done (2026-12-04: ADR 0064 and contract 0.18.0; reviewer approved; the full local check is in the pull request)
- owner: contract-keeper
- depends: none
- implements: owner decision, 2026-12-04: allow the change with existing brews, even if that means recalculation. Replaces the product lock of D14 (ADR 0012); the delete lock stays.
- acceptance:
  - A new ADR: the bag's brews and ratings move to the new product; community values are corrected by the next nightly rebuild. It decides how the server moves the brews' product id (a bag can have more brews than one DynamoDB transaction holds), what happens on a conflict with offline brews, and what happens to the bag's own name, maker, characteristics and photo. No new cloud resource.
  - `contracts/openapi.yaml` follows (the 409 for a product change goes); contract tests.
- note (2026-12-04, contract-keeper, branch `task/m2-t149-change-coffee-contract`): written, waits for review. ADR 0064; `openapi.yaml` 0.18.0 (the 409 of `PUT /shelf/{shelf_entry_id}` is gone, no field changes); two contract tests; docs/04, 05, 07 (D14) say decided, not built. The server moves no brew: a brew's product is its shelf entry's, so the change is one write. For M2-T150: drop the `brewCount` condition and `ShelfEntryBeanLockedError`, give-to-get through the caller's shelf (ADR 0064 point 3), `backend/README.md`. For M2-T152: ADR 0064 points 11 and 16 to 18 (same bag on every path, M2-T110's add-and-remove goes; confirmation counts; pending product).

### M2-T150 Backend: a bag's coffee can change although it has brews
- status: done (2026-12-04: reviewer approved; backend, infra and DynamoDB Local tests green; not deployed until M2-T151)
- owner: backend-engineer
- depends: M2-T149
- implements: the ADR of M2-T149.
- acceptance:
  - `PUT /shelf/{id}` accepts a new product with brews, as ADR 0064 says: one write on the shelf entry, no brew is rewritten; give-to-get looks through the caller's shelf (point 3, both Queries paged to the end); repeating the request gives the same result; the user id comes from the token; tests, including many brews, a concurrent brew write and the rebuild's result.
- note (2026-12-04, backend-engineer, branch `task/m2-t150-change-coffee-backend`): built, waits for review. The shelf replace needs only that the entry exists; `ShelfEntryBeanLockedError` is gone; give-to-get goes through the caller's shelf. Backend only, no IAM or infra change, not deployed (M2-T151).

### M2-T151 Dev: deploy the product change
- status: done (2026-12-04: deploy run 47425460598 succeeded with its health check; approved by the lead at the owner's request; no signed-in check of the new behaviour yet, that comes with M2-T152)
- owner: infra-engineer
- depends: M2-T150
- implements: ADR 0054; CLAUDE.md invariants 6 and 9.
- acceptance:
  - Dev stage deployed and checked; not inside the no-deploy window between the merges of M2-T132 and M2-T134. Prod is not touched.

### M2-T152 iOS: change the product of a bag with brews
- status: done (2026-12-05: merged in #349 with the full local check; the owner tested the build and said everything looks good, issue #310)
- owner: ios-engineer
- depends: M2-T148, M2-T151
- implements: owner decision, 2026-12-04.
- acceptance:
  - "Wrong coffee?" works with brews. A confirmation says how many brews and ratings move to the new product.
  - The store, outbox and pull handle the move, also offline; personal statistics follow. Stands alone in its batch (store and sync).
  - A second device with old data does not silently undo the change: before sending a shelf change that does not itself change the coffee, the app takes the server's `bean_id` (ADR 0064 point 9).
  - Strings en and de where text changes; tests; small-phone run. Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04, ios-engineer, branch `task/m2-t152-wrong-coffee-app`): built. "Wrong coffee?" works with brews: an alert (Cancel, "Choose a Coffee") names the brews and ratings that move; the choice and Save, or the scan flow ("Scan or describe another coffee"), put the SAME bag on the new coffee (the M2-T110 add-and-remove is gone). One store write and one queued operation, marked as the new outbox action `change_bean` (a raw value of the existing `actionRaw`: no schema change, no migration); the brews queue nothing; statistics follow. A plain shelf `PUT` first reads `GET /shelf/{id}` and takes the server's coffee (point 9); the 409 revert stays. "Remove" stays off with brews, its reason no longer says the coffee cannot change. Unit tests (`CoffeeChangeSyncTests` and the shelf, failed-write, photo and sync tests) and the covering UI tests pass on the Mac (iPhone 18 Pro, iOS 27.2; small phone SE in en, the German pass opened a bag without brews so its alert was not shown). Taps with brews: bag, scroll, "Wrong coffee?", "Choose a Coffee", a coffee, Save (5). Waits for review, the lead's full local check, the `ios` job and the owner's look on the phone.

### M2-T153 iOS: after "Set as primary" the shelf goes to the first page
- status: done (2026-12-04: merged in #333 with the full local check and the `ios` job; the owner confirmed it on the phone, issue #310)
- owner: ios-engineer
- depends: M2-T131
- implements: the owner's device check, 2026-12-04 (issue #310): the bag becomes primary but the view stays on the old page.
- acceptance:
  - After "Set as primary" the shelf slides to the first page, where the bag now stands first; with Reduce Motion it changes without a slide. VoiceOver focus follows or stays on a visible element.
  - Tests. Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04): after "Set as primary" (menu or VoiceOver action) the shelf goes to the first page; from a later page it slides there (Reduce Motion: at once) and the tiles' own reorder animation is left out; VoiceOver focus is moved to the bag (not checked with VoiceOver; Reduce Motion not tried on a screen, only in unit tests). A simulator recording shows the slide; for about 0.1 s before it the old page already shows the new order. No tap count changes. Built on branch `task/m2-t153-small-phone-fixes` (one batch with M2-T153, T147, T154). Waits for the `ios` job (iOS 18.6) and the owner's look on the phone.

### M2-T154 iOS: for espresso the water field says "In the cup"
- status: done (2026-12-04: merged in #333 with the full local check and the `ios` job; the owner confirmed it on the phone, issue #310)
- owner: ios-engineer
- depends: M2-T127
- implements: the owner's device check, 2026-12-04 (issue #310).
- acceptance:
  - For the espresso method only, the water field is labelled "In the cup" ("In der Tasse") wherever it is shown or entered: reference recipes, saved recipes, the brew form and a brew's details. VoiceOver says the same.
  - Other methods keep "Water" ("Wasser"). Stored values, the contract and the export do not change.
  - Strings en and de; tests; docs/04 if it names the field. Mac: the local check and the `ios` job.
- note (2026-12-04): for espresso the brew form and the reference recipe screen say "In the cup" / "In der Tasse". Saved recipes, brew details and the photo viewer show no water amount (dose and ratio only), so nothing changed there. The brew form said "Water or Yield" for every method; the others now say "Water" / "Wasser". Not changed: the headers "Dose and Water" and "Water" and the ratio's "Set dose and water" and "Grams of water per gram of coffee". Built on branch `task/m2-t153-small-phone-fixes` (one batch with M2-T153, T147, T154). Waits for the `ios` job (iOS 18.6) and the owner's look on the phone.

### M2-T155 iOS: the same smaller section titles on the other screens
- status: done (2026-12-04: merged in #340; the owner confirmed the smaller titles on the phone, ADR 0062)
- owner: ios-engineer
- depends: M2-T121
- implements: the owner's decision, 2026-12-04 (issue #310).
- acceptance:
  - Rating, photo viewer, brew form, recipe list, choose-a-bean and describe screens use the type hierarchy of the bag screen: section titles smaller than the screen's name, text in sections smaller again. The system's navigation bar title does not count as the screen's name (ADR 0062).
  - Dynamic Type and the accessibility audits still pass; small-phone run. Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04, ios-engineer, same branch as M2-T143): built. `bagTypeHierarchy()` (`Theme/BagTypeScale.swift`) gives a form or list the bag screen's text style (`.subheadline`) and section titles (`.title3`). Applied to the rating, photo viewer (its bag and bean name is now the largest text, `.title`), brew form, recipe list, the two reference recipe screens pushed from it, both choose lists (another bean from the bag screen, another bag from the brew form) and the describe screen. The other screens' headers are unchanged (statistics, settings, export, paywall, account deletion, lookup result). The navigation bar titles are the system's and did not change. Waits for review, the local check and the owner's look on the phone.

### M2-T156 iOS: the shelf bag looks like the real package
- status: done (2026-12-05: reviewer approved and the full local check with all UI tests passed; the owner's check on the phone is open, issue #310. Not shown by any test: the package finder on a real device, which does not run in the simulator)
- owner: ios-engineer
- depends: M2-T129
- implements: owner request, 2026-12-04.
- acceptance:
  - The faint background of the bag screen (M2-T145) reflects the bag's colours or graphic as a pattern (owner, 2026-12-04, issue #310), with text still readable.
  - A bag with a photo (own label photo first, else the Open Food Facts picture) is drawn on the shelf so that it resembles the package: its main colours on the bag, and the front of the package (cut out and straightened) as its label where that works well.
  - Only on the device, with what iOS includes (for example Vision and Core Image): no generative AI, no service, no SDK, nothing uploaded, no cost. Without a photo, or when the result would be poor, the bag looks as today.
  - A first step shows the owner samples from real photos (colour only, colour and label) before the shelf changes.
  - Contrast, VoiceOver and scrolling speed hold. Whether a changed Open Food Facts picture is covered by its licence (CC BY-SA) and the Sources page is added to the lawyer item (#37).
  - Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-05): the owner saw samples (six Open Food Facts pictures) and chose **colour and label** right away. With a photo label the name and score move to a cream strip under it (owner: yes). The bag screen background is not striped: it keeps the package's colours where they are on the package (owner, 2026-12-05); which rendering is chosen from a second sample. Known from the samples: the automatic poor-result check missed a cut-off brand name; the foreground mask may not work in the simulator; compute once per photo off the main thread, cache, and delete with the bag and the account.
- note (2026-12-05): background chosen (owner): the **soft blur** (sample A): the package alone on a coarse grid stretched to the screen (top stays top, left stays left), blurred, and only as dark as the cream text needs (at least 4.5 : 1 everywhere). On the device; the fal.ai samples are not used.
- note (2026-12-05, ios-engineer, branch `task/m2-t156-bag-looks-like-package`): built (`ios/Cupmark/BagLook/`, ADR 0065, ios/README.md "The bag that looks like its package"). Colour and label on the shelf, the soft blur behind the bag screen, made on the device once per photo and cached outside the store (no schema, API or contract change; not synced or exported). The label is refused when in doubt; run as a macOS command-line tool on the six sample photos (real Vision) it gives labels for 1 to 4, refuses 6 (cut brand) by itself and refuses 5 (brand under a clip), which the samples had shown with a label. Differences from the samples: the label is a little wider than it is tall (166 by 176 of the 250 by 340 art, the strip below it 66) and the name on the strip is at most 11 pt in two lines beside the score. Tap counts unchanged (no control added or removed). Added to the lawyer item (#37, 2026-12-05), whether the credit covers a changed Open Food Facts picture. Waits for review, the local check and the owner's look on the phone.
- note (2026-12-05, ios-engineer): simulator results (iOS 27.2): unit tests 1669 run, 5 skipped, 0 failures; large phone: the BagScreen, BagSwipe, ShelfSwipe, HomeScreen, BagOrder, BagLook UI tests and the package-photo layout test pass (BagLook, HomeScreen and the layout test again on the final code); small phone: the BagLook UI tests and the package-photo layout test pass. Fixed on the way: the name on the cream strip was cut on the small phone at the largest German text size. The live Vision mask does not work in the simulator: every bag falls back to the look of today, so the real pictures were checked with looks made by real Vision on the Mac. Not run: the full UI suite and iOS 18.6.
- note (2026-12-05, ios-engineer, review fixes): a catalogue picture that fails to load, or a make that cannot run, is now remembered and tried again only at the next start or return to the foreground; a photo replaced while its look is made is noticed by its contents; tests added for both, for removing the bag or closing the store during a make and for a coffee change. Unit tests 1674 run, 0 failures; BagLook UI tests on the large phone pass.

### M2-T157 iOS: "Details" instead of "Mehr" in the bag's menu (German)
- status: done (2026-12-04: merged in #341; the owner confirmed "Details" on the phone, issue #310)
- owner: ios-engineer
- depends: M2-T153
- implements: the owner's device check, 2026-12-04 (issue #310).
- acceptance:
  - In German, the entry of the bag tile's menu that opens the bag screen (`home.bag_tile.more`, the menu that also has "Set as primary") reads "Details". English stays as it is.
  - Tests that read the label are updated; the accessibility label and hint still say what the entry does.
  - Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04, ios-engineer, same branch as M2-T144): built: the German value of `home.bag_tile.more` is "Details"; English stays "More". The entry has no accessibility label or hint of its own, so VoiceOver reads the same word. No test read the German label (the UI tests find the entry by `home-bag-menu-more`). Waits for review, the local check and the owner's look on the phone.

### M2-T158 iOS: the shelf finishes the swipe at the finger's speed
- status: done (2026-12-04: merged in #341 with the full local check; the owner confirmed it on the phone, issue #310)
- owner: ios-engineer
- depends: M2-T143, M2-T144
- implements: the owner's device check of #340 (issue #310); owner approved 2026-12-04: following the finger is nice, but on lifting there is a pause and then a slower slide.
- acceptance:
  - After a finger lifts, the row starts moving at once: no perceptible pause.
  - The finishing movement carries on at the finger's speed and then slows down, without overshooting past the page in a way that shows an unbuilt page; spring-back too.
  - The finish is quick: shorter than before, and shorter still when little distance is left; no long tail.
  - Arrows and "Set as primary" keep the calm slide; Reduce Motion unchanged; the bag screen's title swipe (M2-T144) feels the same as the shelf.
  - Unit tests for the pure parts (initial velocity and duration from distance and speed); the existing swipe UI tests pass; no small-phone run needed.
- note (2026-12-04, ios-engineer, branch `task/m2-t144-bag-screen-swipe`): built (`HomeShelfRelease`, ios/README.md "The finish of a swipe"): a spring without bounce of 0.14 to 0.24 s that starts at the finger's speed, in place of 0.28 s from standstill; the shelf's release no longer goes through `runSlide`'s build pause. Simulator recordings (iOS 27.2): the row moved within 20 to 50 ms of the last drag frame both before and after, so the simulator shows no long pause; the finish took about 0.15 to 0.2 s after, against about 0.3 to 0.37 s before. The bag screen's turn (M2-T144) did not animate before this task (the title stood still, then the next bag); it does now. Only the owner's phone can judge whether the pause is gone and the feel. Waits for review, the local check and the owner's look on the phone.

---

### M2-T159 iOS: the whole bag screen follows the finger when turning to another bag
- status: done (2026-12-05: merged in #348 with the full local check; the owner tested the build and said everything looks good, issue #310)
- owner: ios-engineer
- depends: M2-T144, M2-T158
- implements: the owner's device check, 2026-12-04 (issue #310): after a title swipe the rest of the screen just changes. The owner chose "the whole screen follows" over "the rest slides in afterwards".
- acceptance:
  - A swipe that starts on the title area moves the whole bag screen (title, buttons, sections, background tint) with the finger, the neighbouring bag's screen coming in beside it; release finishes or springs back as in M2-T158. Nothing pops in at the end.
  - The swipe still starts on the title area only; vertical scrolling, unsaved changes (M2-T144), the back gesture and VoiceOver's actions behave as before. With Reduce Motion the bag changes at once.
  - If preparing the neighbouring screen makes the drag stutter, say so in the task note; the fallback is that the rest slides in after release.
  - Tests; small-phone run. Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04, ios-engineer, branch `task/m2-t159-bag-screen-batch`): built as the full version, not the fallback (`BagScreen`, `BagTurnMotion` in `Shelf/BagPaging.swift`; ios/README.md "The bag screen follows the finger"). The whole screen under the navigation bar follows the finger, with the neighbouring bag's screen beside it; the marble stays still and each screen carries its own tint; the same screen stays after the turn. The swipe still starts on the title area; with unsaved changes the whole screen gives and springs back. Simulator recording (iPhone 18 Pro, iOS 27.2): the neighbour was complete while held and nothing changed after the finish. No stutter seen on the simulator; only the phone can tell. Not tried on a screen: Reduce Motion, VoiceOver, a bag with a package photo or community numbers during a drag (both load as the neighbour is built and could arrive late). No tap count changed. Waits for review, the local check and the owner's look on the phone.

### M2-T160 iOS: a somewhat stronger bag colour behind the bag screen
- status: done (2026-12-05: merged in #348 with the full local check; the owner tested the build and said everything looks good, issue #310)
- owner: ios-engineer
- depends: M2-T145
- implements: the owner's device check, 2026-12-04 (issue #310): the colour can be a bit stronger.
- acceptance:
  - The three tint strengths (kraft, black, cream) are visibly stronger; text on the background keeps its contrast (`check-ios-colours`); Reduce Transparency and Increase Contrast still drop the tint.
  - Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-04, ios-engineer, branch `task/m2-t159-bag-screen-batch`): kraft 0.16 to 0.26, black 0.35 to 0.50, cream 0.12 to 0.20. Lowest cream-on-plate contrast over the tint: kraft 8.7:1, black 11.2:1, cream 8.2:1 (needs 4.5:1). Reduce Transparency and Increase Contrast still drop the layer. Waits for the owner's look on the phone.

### M2-T161 iOS: the shelf arrows dim when they cannot be used
- status: done (2026-12-05: merged in #348 with the full local check; the owner tested the build and said everything looks good, issue #310)
- owner: ios-engineer
- depends: none
- implements: the handover of 2026-12-04 (issue #342), small follow-up; owner, 2026-12-04.
- acceptance:
  - A disabled shelf arrow looks disabled, and keeps its contrast rules and VoiceOver state; a test.
  - Mac: the local check and the `ios` job.
- note: one batch with M2-T159 to M2-T164 (owner, 2026-12-04).
- note (2026-12-04, ios-engineer, branch `task/m2-t159-bag-screen-batch`): an arrow that cannot be used is drawn at 0.4 (`HomeSceneLayout.arrowOpacity`), seen on the simulator; it stays disabled for VoiceOver. A disabled control is exempt from the contrast minimum; enabled arrows are unchanged. Unit test. Waits for the local check and the `ios` job.

### M2-T162 iOS: info popovers are not cut off on the smallest phone
- status: done (2026-12-05: merged in #348 with the full local check; the owner tested the build and said everything looks good, issue #310)
- owner: ios-engineer
- depends: none
- implements: the handover of 2026-12-04 (issue #342), small follow-up; owner, 2026-12-04.
- acceptance:
  - Every plain info popover shows its whole text on a 375 by 667 screen in German and at large text sizes (it wraps or scrolls); a small-phone test.
  - Mac: the local check and the `ios` job.
- note: one batch with M2-T159 to M2-T164 (owner, 2026-12-04).
- note (2026-12-04, ios-engineer, branch `task/m2-t159-bag-screen-batch`): cause: a popover takes its height from the text at the overlay's ideal width (340), wider than the popover on the small phone, so it came out too low (110 to 195 points for the Settings texts) and cut them. The ideal width is now 280 for every info icon (also on large phones). UI test on the SE class in German at XXXL (`testTheInfoPopoversShowTheirWholeTextInGermanAtALargeTextSize`, the six Settings icons): failed on four before, passes now. The accessibility sizes use the scrolling sheet as before and have no new test. Waits for the local check and the `ios` job.

### M2-T163 iOS: follow-ups of the UI batch review (accessibility, tests, docs)
- status: done (2026-12-05: merged in #348 with the full local check; the owner tested the build and said everything looks good, issue #310)
- owner: ios-engineer
- depends: none
- implements: issue #286; owner, 2026-12-04.
- acceptance:
  - Each point of issue #286 is done, or the task note says why it no longer applies; the issue is closed with the merge.
  - Mac: the local check and the `ios` job.
- note: one batch with M2-T159 to M2-T164 (owner, 2026-12-04).
- note (2026-12-04, ios-engineer, branch `task/m2-t159-bag-screen-batch`): points of issue #286: (1) the second info icon of a reference recipe is now "More about Estimated Numbers" / "Mehr zu geschätzten Zahlen"; (2) the Reduce Motion "cross-fade" wording no longer applies (M2-T131: the page changes at once, as the README says); (3) the closed `form-picks` group no longer applies (M2-T117 removed the group); (4) noted: header length is checked only at the default text size (26 characters, `LocalizationTests`), and at the accessibility sizes headers may stack on two lines (M2-T86); (5) UI test of the full swap added; (6) positive roast-scale check added on `BeanDetailView`, with a Debug-only UI-test screen `bean-detail`; (7) `forgetCachedEntitlement()` is its own named call; (8) comment on what `checkExplanations` skips; (9) stale comment fixed; (10) addendum to ADR 0039; (11) the account deletion text is for the owner's information only, nothing to do; (12) issue #276 is still open: close it, and #286, with the merge.

### M2-T164 iOS: the StoreKit renewal and refund test that sometimes fails
- status: done (2026-12-05: reviewer approved; full local run with all UI tests: unit tests passed, 147 of 148 UI tests passed, the one failure passed on rerun (#360); merged once ci-ok is green; the cause of the StoreKit test was not found, the note says what was ruled out, #281 stays open; #275 closed)
- owner: ios-engineer
- depends: none
- implements: issue #281; replaces "the six red UI tests" (issue #275), which passed in the full run of 2026-12-04 on the Mac (127 UI tests, 0 failures), so nothing was left to fix there.
- acceptance:
  - The cause of the slow `testARenewalAndARefundArriveThroughTheUpdates` is found and removed; no skip and no longer allowance without a cause; the test stays a Mac-only check (ADR 0055); the issue is closed with the merge, or the note says what was ruled out.
  - Issue #275 is closed and the list of known-red UI tests in the next-task skill is removed.
  - Mac: the local check and the `ios` job.
- note: one batch with M2-T159 to M2-T164 (owner, 2026-12-04).
- note (2026-12-04, ios-engineer, branch `task/m2-t159-bag-screen-batch`): cause NOT found, task not done. The failures on record (runner iOS 18.6 once, Mac three times or more) are all the first wait after `forceRenewalOfSubscription`: no renewal reached the store within 60 s. Did not reproduce on iOS 27.2: 8 repetitions in one process, one full unit run after a fresh install and the prime (1613 tests, 0 failures), 40 repetitions each in a new process. In every good run the renewal had reached the API when the call returned. So not ruled out: whether StoreKitTest made the transaction at all in a failing run, or made it and `Transaction.updates` did not deliver it. The test now says which on a timeout (session transactions, posts, owed ids, in the failure message only; nothing skipped, no longer allowance). Next: read that message at the next failure; keep issue #281 open. Not done here: removing the known-red list from `.claude/skills/next-task/SKILL.md` (and the same sentence in the header of `scripts/local-check.sh`) and closing #275: the lead does it.
- note (2026-12-05, ios-engineer, branch `task/m2-t167-bag-photo-followups`): the known-red list is removed from the next-task skill (it now says no UI test is known red) and the sentence from the header of `scripts/local-check.sh` (its tests pass); #275 is not closed here (the lead's). The cause of the slow renewal is still NOT found; no skip, no longer allowance, the test is unchanged and stays Mac-only. Ruled out, with evidence:
  - StoreKitTest not making the renewal: a failure with the diagnosis of M2-T159 is on record (a Mac run of 2026-12-05, `session ["0:1", "1:1"], posted 1, recorded 1, owed []`): the session had made the purchase and the renewal, both purchased, and the store had neither posted nor kept an owed id for the renewal. So the transaction existed and `Transaction.updates` did not hand it to the test's listener within 60 s.
  - Another listener taking the update: the unit-test host makes no StoreKit listener (`CupmarkApp.isUnitTestHost`), and a throwaway probe (12 rounds, run twice, not committed) showed that `Transaction.updates` hands a forced renewal to every live listener (two at once, each got it, every round, within seconds) and nothing to a cancelled one, so the listeners that earlier tests of the class leave behind cannot take it.
  - Not reproduced on iOS 27.2 here (the probe's 24 renewals all arrived; the earlier 40 and more runs of M2-T159 passed).
  - Left: a late or lost delivery of `Transaction.updates` inside StoreKitTest itself, seen on the runner's iOS 18.6 once and on the Mac a few times. The app does not depend on it: a renewal missed by the listener is sent by the next launch's pass (`currentEntitlements`). Next: if it fails again, the message already says whether the session made the transaction; keep #281 open.

### M2-T166 iOS: take or replace a bag's photo after the bag is saved
- status: done (2026-12-05: reviewer approved; the full local check with all UI tests passed; the owner's check on the phone is open, issue #310. Not shown by any test: a real capture)
- owner: ios-engineer
- depends: M2-T156
- implements: owner, 2026-12-05, during the phone check of M2-T156 (issue #310): "give the user the ability to take a picture/replace a picture after the fact".
- acceptance:
  - A stored bag's screen offers "Add Photo" (no own photo yet) or "Retake Photo" and "Remove Photo" (own photo), with the camera only, as on the describe screen; camera denied offers Settings; no camera, nothing is shown. Finished bags too.
  - The photo is the bag's own photo on the device (`BagLabelPhotoStore`): never uploaded, queued, synced or exported, excluded from backup, deleted as today. It does not change the coffee.
  - The bag screen's photo, the shelf look (M2-T156) and the background follow at once; after removing, the bag falls back to the catalogue picture or none.
  - At most 3 taps to add a photo from the bag screen (open it, shutter, "Use Photo"). Strings en and de, VoiceOver, tests, small-phone run. Mac: the local check and the `ios` job; the owner checks it on the phone.
  - Added (owner, 2026-12-05, "can you add instructions or a check on the picture taking screen?"): wherever the bag's photo is taken (describe screen, bag screen; on the camera itself where the existing camera allows it) it says "Get the whole package in, with some space around it." (en and de).
  - Added: after the shot, an on-device check with the M2-T156 steps (package found, front usable as label). If not, a short non-blocking hint with "Retake"; the photo can be kept and nothing else is blocked (the describe flow's photo is used as before). Off the main actor, no hint when the check cannot run, tests through `PackageVision`, nothing uploaded because of the check.
- note (2026-12-05, ios-engineer, branch `task/m2-t166-bag-photo-later`): built; ADR 0066. Control in "Information" above "Wrong coffee?"; applies at once. Unit tests and the task's UI tests pass on the Mac (iPhone 18 Pro and the small phone). Not verified: the real camera, the instruction's place on it and the check with real photos (owner's phone); the `ios` job. The website privacy text changed and is not published by this task. On this Mac the iOS 27.2 simulator reports a camera: the instruction was seen on its camera, but it takes no picture there; one icon added to the small-phone test's list of icons beside their control.

- note (2026-12-05, review of M2-T166, minor, not done): a coffee change saved or pulled while a retaken photo is still being written can leave the old package photo on the bag (short window; `BagLabelPhotoKeeper.keep` does not compare the coffee); VoiceOver repeats the "no shelf label" note when its row scrolls back into view; the extra label photos on the saved-bean screen open the camera without the instruction.

### M2-T167 iOS: the name on a bag's photo label strip gets the full width
- status: done (2026-12-05: reviewer approved; full local run with all UI tests: unit tests passed, 147 of 148 UI tests passed, the one failure passed on rerun (#360); merged once ci-ok is green; the owner's phone check is open, #310)
- owner: ios-engineer
- depends: M2-T156
- implements: owner, 2026-12-05: on the phone the name was cut to "Kaffee Crema G..." beside the score.
- acceptance:
  - On a shelf bag with a photo label, the name has the full width of the strip and up to two lines; the score moves out of its way (above the name, or in a corner of the label).
  - Checked on the small phone and at large text sizes; what VoiceOver reads is unchanged.
  - Tests; Mac: the local check and the `ios` job; the owner checks it on the phone.
  - Added by the lead from the owner's phone check of #358 (2026-12-05, issue #310), in this task so the batch stays at six:
    - The camera instruction of a package photo (and the same line on the bag screen and the describe screen) names the rules for a shelf label: front of the package, all of it in view, some space around it, words sharp and readable. It covers no camera control, in German and English.
    - The note after a photo that gives no label says which rule failed, from the existing rejection reasons; where no reason is known the general text stays. The photo is kept as before.
    - Under the photo button of the bag screen a line says that the photo is saved at once (the owner expected the greyed "Save" to save it).
- note (2026-12-05, ios-engineer, branch `task/m2-t167-bag-photo-followups`): built. The name on a photo label has the strip's full width (two lines, centred); the score moved to a small cream plate in the photo's top-right corner, so it never takes the name's room. VoiceOver reads as before. The camera instruction (describe screen, bag screen and the extra label photo of the upload section, which lacked it) now names the four rules: front of the package, all of it in view, some space around it, words sharp and readable. The "no label" note says which rule failed where the check knows (no text: front; cut off: all in view; too small or too large in the frame: readable or space around); otherwise the general text stays; the photo is kept as before. A line under the bag screen's photo button says the photo is saved at once. Review findings of M2-T166: a coffee change while a photo was being written no longer keeps the photo on the new coffee (a per-bag removal mark is taken before the write and checked after it; ids are not compared, since sync merges beans); VoiceOver announces the note once when the check answers, not again on every appearance; the extra label-photo camera has the instruction. Decisions in ADR 0066, addendum M2-T167. Run on the Mac (iPhone 18 Pro, iOS 27.2): BagOwnPhotoTests, LabelPhotoDraftTests, BagLookPictureTests pass; UI tests BagOwnPhoto (5), BagLook (2) pass, and the German large-text BagOwnPhoto test on the small phone. Not shown by any test: a real capture (the simulator has no camera). Owner, on the phone: the strip and score plate on the shelf, the instruction's place on the camera, the rule notes with real photos.

### M2-T165 Infra tests: leave no cdk.out folder in the system temporary folder
- status: done (2026-12-05: merged in #353; the cause was `new App()` without `outdir`; a test run now uses one temporary folder and removes it; reviewer approved)
- owner: infra-engineer
- depends: none
- implements: found on 2026-12-05 on the Mac: every run of the infra tests leaves `cdk.out*` folders in the system temporary folder (about 15,000 folders, 76 GB).
- acceptance:
  - The cause is confirmed and named in the task note. Suspected, not yet confirmed: `new App(...)` without an `outdir`, which makes the CDK create a temporary folder that nothing removes (`infra/test/helpers.ts`, also `infra/test/nightly.test.ts` and the apps built through `buildApp` in `testApp`).
  - A full `npm test` in `infra/` leaves nothing behind in the system temporary folder, also when a test fails. A check shows it (the test run uses a temporary folder of its own that is removed at the end, or the folders are counted before and after).
  - `cdk synth` of the app and the deploy scripts write where they did before; no assertion is dropped or weakened.
  - `npm test` in `infra/` and `cdk synth` pass.
  - The folders already on the Mac are not deleted by this task; the note says how the owner can remove them.

### M2-T168 iOS: a stored bag saves every change at once
- status: done (2026-12-06: reviewer approved; full local run with all UI tests: unit tests passed, 148 of 149 UI tests passed, the one failure is a known flaky test that also fails without this change (#364); merged once ci-ok is green; the owner's phone check is open, #310)
- owner: ios-engineer
- depends: M2-T140
- implements: owner, 2026-12-05 ("add it", to the lead's proposal): on the bag screen some things saved at once and others waited for "Save".
- note: stands alone, as it changes when the store and the outbox are written. Record the decision as an ADR.
- acceptance:
  - On a stored bag every change takes effect as it is made, offline too: purchase date, roast date, bag size, price band, the bag's characteristics and another coffee. There is no "Save" button and no unsaved state there.
  - Another coffee still asks first when brews move with it (ADR 0064) and applies after the confirmation; Cancel changes nothing. Removing a bag or its photo still asks first.
  - Adding a new bag keeps its "Save"; nothing is created before it.
  - Swiping to another bag is never refused for unsaved changes; the related hint and its strings are removed, as is the line "The photo is saved at once" (M2-T167).
  - Leaving the screen without a change writes and queues nothing. Several changes in a row, offline, reach the server with the last values, in order, with none lost; a failed write says so and shows the stored value. Tests for each, and for a value of a newer vocabulary being kept until the person picks another.
  - docs/04 and the strings (en and de) are updated; unit, UI and small-phone tests. Mac: the local check and the `ios` job; the owner checks it on the phone.
- note (2026-12-05, ios-engineer, branch `task/m2-t168-bag-autosave`, stacked on M2-T140): built. On a stored bag every setter of `ShelfEntryEditorModel` writes at once through `change(_:)`: it reads the bag from the store, changes only that field, writes nothing when the value is the same, else one write with one queued update (`markUpdated`); another coffee is `AccountStore.changeCoffee` at once, after the existing confirmation with brews. The screen reads the bag back after every write and every store save, so a pulled value is never overwritten by an older screen value. "Save" exists only while adding (the add flow, "Wrong coffee?" by scan or description, unchanged); the bag name sheet keeps its own Save (typed text). The swipe's refusal, its hint (`bag.swipe_unsaved`), the line "The photo is saved at once" (`bag_photo.saved_at_once`) and the camera's "save the new coffee first" (`bag_photo.save_first`) are gone. A roast date switched off and on again on the same screen comes back. No contract, backend, schema or outbox change: the outbox already carries changes in a row in one unsent update and queues a second one behind an update on its way. Decision in ADR 0068 (addendum in ADR 0066). Run on the Mac (iPhone 18 Pro, iOS 27.2): all unit tests (1,772, StoreKit session tests skipped as in CI), new `BagAutosaveTests` (11: no write without a change, each change at once offline, several offline changes as one PUT with the last values, a change while a PUT is on its way sent after it, a pulled value kept, a failed write, a parked operation, a newer vocabulary id, the add flow's Save, the roast date switch); UI tests BagSwipe, BagScreen, BagCharacteristics, BagOwnPhoto, AddBagFlow, BagText (29) pass; on cupmark-se the bag screen tests of SmallPhoneLayoutUITests, BagSwipe, the German large-text photo control and Wrong coffee with brews; all script tests and repo checks. Owner, on the phone: change a date, size, price, characteristic and the coffee of a stored bag, leave at once or swipe on, and see each kept after a sync and on a second device. Review fixes (2026-12-05): a characteristic of a newer vocabulary, shown as "Not set", is no longer removed (and sent) by a tap on that "Not set", in every characteristic control; "Use the coffee's value" still removes it. The remembered roast date is for a stored bag only. A bag whose stored purchase date cannot be read says why a change springs back (new string `shelf.entry.needs_purchase_date`, en and de). Three more `BagAutosaveTests`; all 1,775 unit tests pass; BagCharacteristics and BagSwipe UI tests rerun.

### M2-T173 iOS: the finished (used up) bags are a subsection of "Your bags"
- status: done
- note (2026-12-07): built. The "Finished" group is a sub-header with the count (`FinishedSubheader`) inside "Your bags", under the last current bag and above the cup shots; `FinishedBagsUITests` follows it (checks the order and the 44 pt target).
- owner: ios-engineer
- batch: ios-community (the same title screen list as M4-T48), or the next app batch
- depends: none
- implements: owner request of 2026-12-07 ("add the section for used up bags as a subsection to my bags"); supersedes the placement of M2-T90 (finished bags at the bottom of the list, under the photo section)
- acceptance:
  - On the title screen the "Finished" group moves from the bottom of the list (under "Your cup shots") to directly under the current bags, inside the "Your bags" section: after the last current bag card a smaller sub-header "Finished" (collapsed by default as now, with its count) that expands to the finished bag cards; it shows only while at least one bag is finished, as now. It is visibly a part of "Your bags" (indented or a lighter header, the ADR-0032 colour pairings; no new pairing without the colour audit).
  - Everything else of M2-T68, T82 and T90 stays: a finished bag leaves the shelf scene, swipe actions "Mark as finished" and "Put back on the shelf", the selection moving to the bag now at its place, group changes without row animation, expansion state kept as now. The community strip of M4-T48, if built, shows on finished bags too.
  - Tests: the shelf model / section order test (finished subsection comes after the current bags and before the cup shots), `FinishedBagsUITests` follows the new place (it no longer needs the long scroll; do not weaken what it proves). VoiceOver: the sub-header is a button with expanded or collapsed state and the count. docs/04, `docs/design/title-screen-look.md` (finished bags section) updated. Mac: the `ios` job and the touched UI tests.

## M3 Aggregation

Goal: community aggregates per bean and per method, and the rankings, are rebuilt every night from the source of truth, so they converge on create, edit, delete, consent change and account deletion with no incremental bookkeeping. A failed run changes nothing.

Scope: contract for plausibility reason ids and histogram buckets; ADR; one pure rebuild core (consent filter, plausibility rules, daily one-vote weights with a cap of 10, exact integer sums, distinct raters, rankings); the nightly job handler and its persistence; the single read path with the 5-rater threshold; infra for the schedule, permissions, timeout and memory; a replay/load test; post-deploy checks; the owner's dev deploy; the weekly export to S3; docs updates.

Planning notes (re-planned 2026-11-26 around the owner-approved redesign; this replaces the stream-based incremental aggregator):

- **Owner decisions (2026-11-26).**
  1. Nightly Scan: one scheduled job Scans the table and rebuilds all aggregates from scratch. The Scan reads the whole table anyway, so the rebuild adds compute, not read cost.
  2. Withdrawal removes contributions: withdrawing consent costs one profile write and takes effect at the next successful nightly run (up to about a day). It removes the user's ratings from the community numbers only; the personal log is untouched. Re-consent counts all the user's rated brews again from the next run. Account deletion, brew deletion and edits converge on their own because the rebuild starts from current data.
  3. Daily one-vote weights: every cup counts. A user's plausible cups of one bean on one UTC day share one vote, each cup weighing 1/n. Distinct raters count users, never weights.
  4. Cap 10: at most 10 cups of one bean per user per UTC day count; the excess is ignored.
- **Removed from the plan** (superseded by the nightly rebuild): the DynamoDB stream mapping and aggregator Lambda trigger, day-slot items, rater-marker maintenance (`RATER#` items), difference-apply logic, the consent-change handling task (M3-T18) and the live-consent read mechanism. The table's stream stays enabled (M1-T1 pins it; unread, it costs nothing). Whether to switch it off is a Proposed addition for the owner, not part of this milestone.
- **What is built today (read before planning).** Not present in `backend/` or `infra/`: any scheduled Lambda, any `Scan` in production code (the only `ScanCommand` is in a test), any Scheduler schedule (the weekly export is not built either; `infra/src/guards.ts` only allows the resource types). Present: key builders `aggregateAllKey`, `aggregateMethodKey`, `raterMarkerKey` and `rankingKey` in `backend/src/repository/keys.ts` (unused); the profile item `USER#<id>`/`PROFILE` with `consent.contribute_to_aggregates` under `values`; brew items carrying their shelf entry and bean (ADR 0012); the boundary policy `scripts/aws/cupmark-boundary-policy.json`, which allows `dynamodb:Query`, `GetItem`, writes and `ExportTableToPointInTime`, but not `dynamodb:Scan`. So "the scheduled job that already Scans" is new in this milestone; the owner's cost acceptance still holds.
- **Weights, exactly.** Scores are integer half-points (1 to 10 in half steps: 2 to 20). A cup that counts with n cups in its group has weight `L / n`, with `L = lcm(1..10) = 2520` as the fixed common denominator, so every weight is an integer and every sum is an exact integer. Bound: one cup contributes at most 20 x 2520 = 50,400 per criterion; with at most 10 counted cups per user-bean-day, 200 users and a history of 20,000 brews the sums stay far below 2^53, and the code asserts the bound (`Number.isSafeInteger`) and fails the run rather than lose precision. The mean is `sum / (L x votes)`, computed only on read. Groups: bean-level aggregates group by (user, bean, UTC day) with n = that user's counted cups of that bean that day; method-level aggregates group by (user, bean, method, day) with n = counted cups of that bean and method that day. A day's vote is 1 per group (L in total), so a user cannot move a bean's mean more than one vote per day.
- **Plausibility rules, fixed order.** A brew is judged by the first rule that rejects it: not consented; unrated; brewed in the future; brewed before the roast date; burst; bag dose over the bag weight; straight-lining; over the daily cap. The proposed starting bounds, all in one config constant set (M3-T3) and tuned by the owner from the per-reason counts: future = more than 5 minutes after the run time (clock skew); before roast = brew UTC day earlier than the shelf entry's roast date; burst = more than 5 brews of one user within any 60 seconds (the earliest 5 count); bag dose = the running dose of one shelf entry's brews, oldest first, may not exceed the bag weight (from the shelf entry's bag size) x 1.10; straight-lining = a user with at least 10 rated brews whose eight scores are all one and the same value in every brew (all of that user's brews are rejected); cap = the first 10 cups of a user-bean-day by `brewedAt`, then brew id. A rejected brew is left out of the numbers and is never deleted, edited or flagged on the user's item. There is no human review queue.
- **Staleness.** Community numbers are up to about a day old. Own-log numbers are unaffected.
- **Scale trigger.** One Lambda invocation does the whole scan. When a run needs more than half of its timeout on the real table, a new ADR splits the scan into parallel segments (`Segment`/`TotalSegments`) with a merge step. M3-T10 measures the margin and M3-T8 logs the run's duration so the owner can see it coming.
- **Order.** ADR and contract first (T1, T2), then the pure core (T3 to T6), persistence and handler (T7, T8), infra (T9), load test (T10), the weekly export (T11), docs (T12), post-deploy checks (T13), then the human steps (T14, T15). The critical path is T1, T2, T3, T4, T5, T6, T7, T8, T9, T14, T13, T15. T10, T11 and T12 run beside it.
- **M4 reads, M3 never serves.** No route returns aggregates in M3. The one read function (T7) exists so M4's paid routes have exactly one path to aggregate keys.

- follow-up found by the reviewer (not in this task): the carousel arrows (`ios/Cupmark/Home/HomeCarouselView.swift` ~279-290) draw a fixed `Theme.textPrimary` while the button can be `.disabled(!isEnabled)`, so a disabled arrow does not dim (since #149). Fix it with the next change to the title screen.
- **Moved (owner told 2026-12-02):** the bullet "If the barcode lookup returned a product that is not coffee, say so on the confirm screen" is not met here: the notice and its two actions are built (`LookupModel.looksLikeCoffee`, `OpenFoodFactsViews.swift`) but nothing sets the flag, because the contract's `OpenFoodFactsProduct` has no field for it and the app does not guess from the untrusted name. It is now task M2-T111. The orange-juice case itself is fixed by "Remove this bag" and "Choose a different bean".

### M2-T117 iOS: the describe screen leads with the label photo and the bean description
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- note (2026-12-03): built. The describe screen now starts with "Photograph the label" (with the scan-package icon), then the bean description, both without a heading; the taste reference and the barcode come below. The info icons sit next to the photo button and in the Origin row. The photo button appears only on a phone with a camera, as before, and the photo is handled as before. The order of the picks is unchanged (origin, species, process, variety, roast level). Still open: the `ios` job and the owner's look on the phone (the real camera and the photo preview cannot be tested on the simulator).
- owner: ios-engineer
- depends: M2-T116
- implements: owner request from the phone, 2026-12-03: on the describe screen the photo of the label is at the very bottom, hidden in a collapsed section, and the picks section carries an "optional" header.
- acceptance:
  - The describe screen (`BeanEntryScreen`) starts with two rows or cards WITHOUT section headers: taking the picture of the label (the scan-package icon, a label that fits the action, e.g. "Photograph the label") and the bean description (origin, variety, species, process, roast level, open as in M2-T114). Everything else follows below, in the existing collapsible sections.
  - No "(optional)" in any header (M2-T116 removes it from the picks header; check the rest of the screen).
  - Existing tests that open the label photo group first are updated; small-phone UI test (iPhone SE class) for the new top of the screen; strings en and de; the line and header rules of M2-T114 hold.
  - Mac: the local check and the `ios` job.

### M2-T118 iOS: the bag screen, in the order score and name, actions, information
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T116
- implements: owner request from the phone, 2026-12-03.
- acceptance:
  - Top of the bag screen: the score and the name (the bean), first. Then the actions as ONE row of buttons (add brew, choose a different bean, remove this bag, mark finished, and whatever other actions the screen has today; no action stays buried in a section). Then the information.
  - The information is smaller: the section header uses the small section-head font of the title screen (the one the title screen's lists use), not the large one of the form groups.
  - Sections are collapsed by default, except three that start open: the information, the actions (the button row above) and the description. A new section "Photos of this bag" lists the brew photos of the brews of this bag (collapsed by default, like the others); tapping a photo opens the viewer already built (M2-T66/T70), nothing new is stored.
  - The existing groups keep their content; their collapsed state is not stored (as in M2-T110). A one-tap path to Add Brew stays at least as short as today (tap count in the task note).
  - Tests: unit tests for the photo list of a bag (only that bag's brews); UI tests for the order, the button row, the open/collapsed defaults and the photo section on a large and an SE-class phone; strings en and de; M2-T112 (removals animate) and M2-T113 (Cancel on confirmations) still hold.
  - Mac: the local check and the `ios` job.
- note (2026-12-03, ios-engineer, branch `task/m2-t118-t121-bag-confirm`, one batch with M2-T121): built. The bag screen now shows the name (largest) with the score under it, then one row of buttons (Brew, Repeat, Finished, Different Bean, Remove), then the groups: "Information" and "Characteristics" open; "Repeat" (recipes), "My brews", the new "Photos of this Bag", "Dates", "Bag and price" and "Order on the shelf" closed. A photo tile opens the viewer. Taps before and after: Add Brew from the bag, 1 and 1; repeat the last brew from the bag, 1 and 1; a recipe from the bag, 1 and 2 (open "Repeat", then the recipe); whole repeat-brew path (app icon, bag, repeat or recipe, Save, use last rating, Save) 6 and 6 with the last brew, 6 and 7 with a recipe (limit 8). Choices to confirm on the phone: (1) "description" was read as the "Characteristics" group, "information" as a new compact "Information" group; (2) "Repeat Last Brew" is a button of the row, the recipes are in the closed "Repeat" group; (3) the "Brews" list is the first line of "Information"; (4) "Move up" and "Move down" stay in their closed group, not in the row; (5) "Finished" is a button that stays on or off, with its explanation in the "Status" line; (6) the reason why "Different Bean" and "Remove" are off is behind an info icon at the end of the row; (7) while adding a bag there are no buttons and no "Bean" card, only the name and the groups. The room for the package photo of M2-T129 is left to the left of the name. Run on the Mac (iOS 27.2, 2026-12-03, both tasks): unit tests 1506 run, 5 skipped, 0 failures; script tests 408, 0 failures; 13 touched UI classes and three accessibility tests, 66 of 66 on the large phone; SmallPhoneLayout, BagScreen and AddBagFlow 27 of 27 on an iPhone SE (3rd generation) clone. Open: the `ios` job and the owner's look on the phone (German captions are small on the SE).

### M2-T119 iOS: Add Brew without section headers, sorted by the workflow of a brew
- status: done (2026-12-04: merged in #340; the owner confirmed the order on the phone)
- order (2026-12-04, written before the code, checked against docs/04 F2 and the form): (1) the start note of a repeat or recipe ("Copied from ..."), the bag with "Change", days since roast; (2) method; (3) dose, water ("In the cup"), ratio; (4) grinder, grind setting, grind; (5) water temperature, temperature value, water type; (6) timer and brew time; (7) milk (goes in after brewing); (8) "Also Save as a Recipe" with the offline note under it; (9) Save, then an error if any. Two points differ from the wording of the acceptance and add nothing: the form has no control that picks a recipe or reference recipe (they are picked before it, on the bag screen; the form only says what it was copied from), and it has no notes or photo (they belong to the saved brew, on the rating screen that follows Save).
- owner: ios-engineer
- depends: M2-T116
- implements: owner request from the phone, 2026-12-03: take out the section headers of the add-brew screen and sort the remaining elements according to the workflow.
- acceptance:
  - The add-brew form shows no section headers. The elements follow the order in which a person brews: the recipe or reference recipe to start from, then the method, then the amounts (dose, water, ratio), the grind, the water temperature, the timer and brew time, and last the notes and the photo, then Save. The builder writes the final order (checked against `docs/04-specification.md` and the current screen) in the task note before changing the code; the owner confirms it on the phone.
  - Elements that belong together are still visually grouped (spacing or a divider), without a header; every control keeps its accessibility label and identifier; no control is lost; info icons follow the M2-T116 rule (in a header plate or in the row they explain, never alone).
  - The rating's "use last" and the repeat-last-brew paths work as before; the tap count of repeat-brew and scan-to-rated-brew does not grow (counted in the task note).
  - UI tests that read section headers of the brew form are updated; the small-phone check covers the form; strings en and de.
  - Mac: the local check and the `ios` job.
- note (2026-12-04, built on the same branch as M2-T143 and M2-T155): the section headers are gone and the groups follow the order above, set apart by compact spacing. A group the method leaves empty is not shown. The timer's info icon is at the end of its readout line, which got a small "Brew time" caption (an existing string; VoiceOver reads it as before from the readout); the recipe's info icon is beside its switch. The offline note moved to under the recipe switch. Six header strings are removed. Tap counts, counted from the code: repeat the last brew 6 as before (app icon, bag, "Repeat Last Brew", Save, "use last rating", Save), limit 8; scan to rated brew unchanged (no control was added, removed or hidden; Save stays in the bar). Waits for review, the local check and the owner confirming the order on the phone.

### M2-T120 iOS: icon right of the bean glyph, German method names, centred "don't add" text, leftovers of M2-T117
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer (contract-keeper first for the names in `contracts/i18n/de.json`)
- depends: M2-T117
- implements: the owner's device check, 2026-12-03.
- acceptance:
  - Every header with a bean glyph and an info icon puts the icon to the RIGHT of the glyph, as "Meine Zubereitungen" already does; collapsible headers follow the same order where it applies. One rule in the shared header component.
  - German method labels: espresso is "Siebträger", moka_pot is "Moka". English stays "Espresso" and "Moka pot". `contracts/i18n/de.json` only; no vocabulary version changes (ids are unchanged); tests that quote the old labels are updated.
  - The "Diese Packung nicht hinzufügen" / "Don't add this bag" text on the not-coffee notice is centred.
  - Leftovers of the M2-T117 review: VoiceOver names of the info icons on the describe screen do not name headers that are no longer shown (and the catalogue comments follow); the stale `ios/README.md` lines about `startsOpen` and the beside-the-control icons are corrected.
  - Mac: the local check and the `ios` job.
- note (2026-12-03, ios-engineer, branch `task/m2-t120-t122-icons-settings`): built. (a) In a header with a glyph the info icon is now to the right of the glyph (one rule in `ThemeBeanFormHeader`; the collapsible header "My brews" already had that order). (b) German labels: espresso "Siebträger", moka_pot "Moka" (`contracts/i18n/de.json`; ids and vocabulary version unchanged, nothing generated changed). (c) "Don't add this bag" is centred. (d) The icons of the describe screen now read "More about Photographing the Label" / "Mehr zu Etikettfotos" and "More about Bean Details" / "Mehr zu Angaben zur Bohne"; the two unused header strings are gone, `CollapsibleFormSection` lost its unused `startsOpen`, the stale README lines are corrected. Run on the Mac (iOS 27.2, 2026-12-03): unit tests 1501 run, 5 skipped, 0 failures; script tests 408 and contracts tests 259, 0 failures; UI classes SmallPhoneLayout, Paywall, ReferenceConfirm, BrewPhotoBackup, Nearby, AddBagFlow, BagCharacteristics, BagScreen, StartingPoints, Feedback, HomeScreen and the Settings accessibility audit: 62 run, one wrong assertion in a new test fixed, then SmallPhoneLayout 10 of 10 on the large phone and on an iPhone SE (3rd generation) clone. Still to do: the `ios` CI job on the pushed head and the owner's look on the phone.

### M2-T121 iOS: the confirm screen in the order product name, bean, details; one type hierarchy
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T117
- implements: the owner's device check, 2026-12-03. Batch with M2-T118.
- acceptance:
  - Confirm screen order: the product name first, then the "Bean" section, then "Details". "Details" is NOT collapsible any more: it is always open.
  - Type sizes: the product name is the largest text on the screen, section titles are smaller, the text inside sections smaller again. The same hierarchy on the bag screen (M2-T118). Dynamic Type still scales all three and the order holds at accessibility sizes.
  - Check the other screens for places that break the hierarchy; list them in the task note and ask the owner before changing screens not named here.
  - Tests: UI test for the order and for Details being open; small-phone run; strings en and de; the accessibility audit stays green.
  - Mac: the local check and the `ios` job.
- note (2026-12-03, ios-engineer, branch `task/m2-t118-t121-bag-confirm`): built. The confirm screen shows the product's name (largest), then the section "Bean" (the question, picture, brand, attribution), then "Details", always open; the reference, dates and bag groups follow, closed. The not-coffee warning, when there is one, is right under the name. Sizes: name `.title`, section titles `.title3` (the title screen's small head font), text in sections `.subheadline`, on this screen and the bag screen; the order is unit-tested at every text size. Taps: the same to add a bag; choosing a detail is one tap fewer. Places elsewhere that break the order, not changed, for the owner to decide: the rating screen (the bag name and the "Overall" line are smaller than the section titles, the score is the largest); the brew photo viewer (the title is smaller than "Details"); the brew form, rating, recipe list, "Choose a bean" and describe screens still use the large section titles; the saved-bean detail screen has no product name at the top. Open: the `ios` job and the owner's look on the phone.

### M2-T122 iOS: Settings without headings
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T120
- implements: the owner's device check, 2026-12-03.
- acceptance:
  - The first "Settings" row is removed (the screen title already says it).
  - Settings has no section headings at all; the grouped boxes are the grouping.
  - The info icons that sat in those headings move to the right end of the row they explain (owner's choice, 2026-12-03); none sits in a row of its own.
  - "Status" in the subscription group reads "Abo-Status" (de) / "Subscription Status" (en).
  - Tests and `SmallPhoneLayoutUITests` follow; VoiceOver labels of the icons name the row, not a removed heading; strings en and de.
  - Mac: the local check and the `ios` job.
- note (2026-12-03, ios-engineer, same branch): built. Settings has no "Settings" row and no section headings. Each info icon is at the right end of its row: the consent switch, the nearby switch (its text is about the whole box), the photo backup switch, "Manage subscription" (its text is about managing and cancelling), "Delete Account", and "Remove Data of Other Accounts" while there is such data. Private notes had a heading and no row, so it now has a row "Private Notes" / "Private Notizen" with the icon: please confirm on the phone. "Status" reads "Subscription Status" / "Abo-Status". Not covered by a UI test: the icon in the other-accounts row (no fixture has another account's data). Still to do: the `ios` CI job and the owner's look on the phone.

### M2-T123 iOS: the shelf swipes again, a tap opens a small menu, Cupmark logo beside the gear
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T118
- implements: the owner's request and decision from the phone, 2026-12-03. Supersedes the "no swiping" and the long press of M2-T85 (ADR 0041 gets a new section).
- acceptance:
  - A left or right swipe on the shelf scene turns one page, with the same animation as the arrows; the arrows, the page dots and the VoiceOver adjustable action stay. No dragging to sort.
  - The long press is removed. A tap on a bag tile opens a small menu at the tile with "Set as primary" ("Als Hauptpackung") and "More" ("Mehr"); "More" opens the bag. The primary bag's menu shows only "More". A tap outside closes it. The scan tile keeps its one-tap action. "Set as primary" writes through the same store path as before (`ShelfModel.makeDefault`).
  - The bag cards in the list below still open with one tap. The VoiceOver actions (open, make primary, move up and down) stay.
  - The gear's row shows the Cupmark logo and the word "Cupmark" at the left; the gear stays at the right; the shelf starts below the row, nothing sits under the gear.
  - ADR 0041 records the new decision. Tap counts of opening a bag from the shelf (1 before, 2 now) are in the task note.
  - Tests: UI tests for swipe paging, the menu's two items, the primary bag's single item, and that a swipe never opens a bag or the menu; unit tests as needed; small-phone run; strings en and de. The gesture is done only after the owner has tried it on the phone (gestures passed in the simulator and failed on the phone before).
  - Mac: the local check and the `ios` job.
- note (2026-12-03, ios-engineer, branch `task/m2-t123-shelf-swipe`): built. A left or right swipe on the shelf turns one page; arrows and dots stay. A tap on a bag opens a small menu at the bag ("Set as primary" / "Als Hauptpackung", "More" / "Mehr"; the primary bag only "More"); the long press is gone; the scan tile still acts on one tap. The top row shows the bean mark and "Cupmark" at the left, the gear at the right. The logo drawn is the amber bean already in the app (`IconBeanAmber`, as on the sign-in screen): there is no separate logo picture, and the app icon (cream bean on brown) cannot be drawn by name; say if you want the icon's own look instead. VoiceOver: a double tap opens the menu; "Open bag", "Set as primary", "Move up", "Move down" are actions; the old wording "default bag" on the tiles is now "primary". Taps: opening a bag from the shelf was 1, is 2. Add Brew (1), the scan tile (1) and a bag card of the list (unchanged) do not grow. Repeating a brew through a bag's tile grows by 1: last brew then rate and save, 6; a saved recipe, 7; the limit is 8. Still to do: the `ios` CI job (iOS 18.6, the Mac only has iOS 27.2) and the owner's try on the phone. The task is not done before that: gestures have passed in the simulator and failed on the phone before. Run on the Mac (iOS 27.2, 2026-12-03): unit tests 1512 run, 5 skipped, 0 failures; script tests 408, 0 failures. UI on the large phone: ShelfSwipe, BagOrder, HomeScreen, FinishedBags, ShelfAverages, the shelf accessibility audit and the back-from-rating test, 0 failures. UI on an iPhone SE (3rd generation) clone: SmallPhoneLayout 15 of 15, ShelfSwipe, BagOrder and two HomeScreen tests; one old check ("gear more than 20 points down") was wrong for the SE status bar, now "20 or more", and passes. The other UI classes were not run.
- note (2026-12-03, lead): the owner chose the app icon for the top row (not the amber bean): `IconAppBean` is a 256 pt copy of the app icon. The `ios` job runs unit tests only (ADR 0056), so the swipe and the menu are not tested on iOS 18.6 or 26: the owner's phone is the test, and records its iOS version.

### M2-T124 iOS: a welcome screen that explains the first month and what comes after, with a link to the explainer video
- status: done (2026-12-05: reviewer approved; full local run with all UI tests: unit tests passed, 147 of 148 UI tests passed, the one failure passed on rerun (#360); merged once ci-ok is green; the video address is still to come, the owner's look is open, #310)
- owner: ios-engineer
- depends: M2-T122
- implements: owner request, 2026-12-03.
- acceptance:
  - A welcome screen appears the first time the app is opened or a person signs in, and again at every later app start until the person sets "Do not show again" ("Nicht mehr anzeigen"). The setting is stored on the device only, per account. It appears after onboarding (consent) and never in front of a running brew or a deep link.
  - It explains in short, plain text: for the first month everything is included (the trial of ADR 0039, 30 days from when the profile was created); afterwards there are two ways to go on: free use (personal logging) or the subscription, monthly or yearly (community data). It says the same only as the paywall and the terms do; what each tier includes is checked against `docs/04-specification.md`. Prices are not written in the text; if shown they come from StoreKit. It offers "View plans" and a way to close.
  - For a person past the trial or already subscribed, the text about the first month is not shown as if it were still running.
  - A link "Watch how it works" opens the explainer video in the browser. The address is a build setting (like the terms and privacy addresses), no player or SDK is embedded (invariant 7). The same link is a row in Settings. The video does not exist yet: until the owner has published it, the link is hidden in release builds or shows a page the owner provides (decided when the address is known); it never points to a page that does not exist.
  - Tests: unit tests for when it shows (first time, unticked, ticked, another account, trial running and over, subscribed); UI tests for the screen, the tick and the Settings row; small-phone run; strings en and de.
  - Release gate: the subscription offer is not shipped before M4-T24 to T26 (#276); this screen follows the same gate for its subscription wording.
  - Mac: the local check and the `ios` job.
- note (2026-12-05, ios-engineer, branch `task/m2-t167-bag-photo-followups`): built (`ios/Cupmark/Welcome/`). A sheet over the title screen, once per app start or sign-in (a new title screen each time), after onboarding, until "Do not show again" is set; never over a brew, the scanner, a pushed screen or another sheet, and the pending-bean confirmation waits until it is closed. The app has no deep links, so none can be covered. Kept per account on the device as the account id's hash (one defaults key), kept at sign-out, forgotten when the account is deleted. Text: the first month (everything included) and the two ways (free: logging, rating, photos, own statistics, export; subscription, monthly or yearly: community averages, rankings, private notes), in the paywall's words, with its coverage sentence, no price; "View plans" opens the paywall. Before the server's first answer the month is described, not said to run; after it, or subscribed, it is never said to run, and a subscribed person sees no "View plans". "Watch how it works" (welcome and a Settings row) opens the video in the browser; its address is the new build setting `CUPMARK_EXPLAINER_VIDEO_URL` (Info.plist `CupmarkExplainerVideoURL`), empty in Dev and Prod, so both are hidden (decided: hidden, not a placeholder page; a script test keeps it empty until the owner gives the address). The release gate of #276 is a release step for the whole subscription offer; this screen adds no switch of its own. Tests: `WelcomeTests` (13: first time, unticked, ticked, another account, switched off, account deletion, trial running and over, subscribed, not known yet, strings en and de without a price, the hidden video); UI tests `WelcomeUITests` (6: trial screen with View plans and the video, the tick kept across a relaunch, after the trial and subscribed, none without the launch argument, the Settings row with and without a video, German XXXL), on the large and the small phone. Decisions in ADR 0039, addendum M2-T124; docs/04 F4. Owner: the wording on the phone; the video address when it exists.

### M2-T125 iOS: describe screen fine tuning (smaller photo card, reference without a heading, no icon on the Origin row)
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T122
- implements: the owner's device check of M2-T117, 2026-12-03 (retake and remove work).
- acceptance:
  - The first card is smaller: a smaller picture preview and compact "Foto neu aufnehmen" and remove buttons (still at least 44 points to tap).
  - The reference ("Referenz") has no section heading and no collapsing: its content shows directly.
  - The info icon on the Origin ("Herkunft") row is removed together with its explanation, so the row's value and chevron line up with the rows below.
  - Tests follow; small-phone run; strings en and de. Mac: the local check and the `ios` job.
  - Added 2026-12-03 (leftovers of M2-T122): the paywall's cancellation text (`paywall.terms`, en and de) and the pages in `site/` name the row "Manage subscription" / "Abo verwalten" (files only, nothing deployed). The "Delete Account" row of Settings, which shares its line with the info icon, has a full-width label of at least 44 points, so a tap on its blank part opens it and not the explanation; a UI test covers it.
- note (2026-12-03, ios-engineer, branch `task/m2-t125-describe-polish`): built. With a photo attached the first card is one row: a small preview, "Retake Photo" and "Remove Photo" one above the other, the info icon at the right. The reference shows directly on the describe screen (the confirm and bag screens still have it as a closed group); the card's own word "Reference" stays, because its info icon sits there: please confirm on the phone. It does not draw the roast scale again. The Origin row lost its icon and explanation. "Delete Account" opens from the blank part of its row too. The paywall text and both pages in `site/` name "Manage subscription" / "Abo verwalten" (nothing deployed). Wording note: the owner's message said "entwerfen", which was read as "entfernen" (remove). Run on the Mac (iOS 27.2): unit tests 1501 run, 5 skipped, 0 failures; script tests 408, 0 failures; SmallPhoneLayout 13 of 13 on an iPhone SE (3rd generation) clone and on the large phone; AddBagFlow, ReferenceConfirm, Paywall, BrewPhotoBackup, Feedback and four accessibility tests (pick list, paywall, Settings, pick-list label), 0 failures. After a last text-alignment change the photo card test was run again on both phones; the unit tests were not. Still to do: the `ios` CI job on the pushed head and the owner's look on the phone (a real photo: the simulator has no camera).


### M2-T126 Ratings in beans (1 to 5) instead of 1 to 10 sliders
- status: todo (umbrella, split 2026-12-03 into M2-T132 to M2-T142; never taken by itself, set to done when they are)
- owner: contract-keeper first, then backend-engineer, infra-engineer, ios-engineer (per sub-task)
- depends: M2-T123, M2-T132, M2-T133, M2-T134, M2-T135, M2-T136, M2-T137, M2-T138, M2-T139, M2-T140, M2-T141, M2-T142
- implements: owner request, 2026-12-03; ADR 0057.
- acceptance:
  - As in `docs/design/bean-rating-proposal.md` (ADR 0057): vocabulary v6, no published version edited, no stored rating rewritten, 5-rater rule unchanged, indicators and reference converted.
- plan:
  - Queue order: after M2-T127 (the sub-tasks stand below M2-T131). Critical path: T132, T133, T134, T135, T136, T140, T141, T142; T137 then T138 and T139 can be built beside the backend and must also be done before T140.
  - Batches: T132, T135, T136, T137 and T140 each stand alone (contract, deploy, store and sync, the switch). T133 with T134 may share one pull request, and so may T138 with T139.
  - Two gates. (1) From the merge of T132 until T134 is merged, nothing is deployed from `main` to dev: the API would accept v6 and the old rebuild would read a v6 score as a score of 10. (2) From the dev deploy (T136) until T140 is merged, no build is given to the owner or TestFlight as correct on community numbers: a build that bundles v5 shows the new means as "of 10".
  - Compatibility with older app builds (accepted by ADR 0057, TestFlight only): they show community means on the wrong scale; a v6 rating synced from another device shows as, for example, "4 of 10" and enters their own averages; they cannot edit it. Every device of a tester is updated together. Once v6 ratings exist, the backend cannot be rolled back to a version before T134.
  - Not changed: intensities, buy again, flavour notes, grind coarseness, the feedback satisfaction score, the 5-rater threshold, rankings' format, cloud resources and cost.

### M2-T127 Reference recipes for espresso (Siebträger)
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer (research of the numbers first)
- depends: M2-T125
- implements: owner request, 2026-12-03: "add espresso recipes (if you cannot find anything, please infer)".
- acceptance:
  - `contracts/reference/recipes.v1.json` (and its checks) gets espresso recipes within the vocabulary's ranges and field rules: dose, water (the yield in the cup), temperature, grind, time. Published numbers where reliable sources can be found, noted as in ADR 0034 (numbers only, no names, links or text in the app); where a number or a whole recipe cannot be found, it is inferred and marked as inferred. ADR 0034 gets a short addendum for the owner's permission to infer whole recipes.
  - Sources and what was inferred are listed in the task note.
  - The recipe list shows the espresso group with the label "Siebträger" (de) / "Espresso" (en).
  - `scripts/reference-recipes.test.mjs` and the app tests pass; no network use added.
  - Mac: the local check and the `ios` job.
- note (2026-12-03):
  - 16 espresso recipes (`ref0229` to `ref0244`), input in `scripts/reference-recipes/espresso.json`. Dose and yield are published for all; no whole recipe is inferred. Pages were read through a summarising fetch tool, so the owner or reviewer may spot-check them.
  - Order below is the file's: dose/yield in g (temperature C, time s); "~" marks inferred. Grind is 3 ("fine") everywhere, published only for ref0231, ref0232, ref0242, ref0243 and inferred for the rest.
  - 229: 7/21 (~94, ~29) https://home.lamarzoccousa.com/brew-ratios-around-world/
  - 230: 18/36 (~94, 30) https://counterculturecoffee.com/pages/quick-easy-espresso
  - 231: 18/36 (93, ~28 of 25-30) https://3fe.com/pages/espresso-brew-guide
  - 232: 18/36 (~94, 32) https://methodicalcoffee.com/blogs/brew-guides/how-to-pull-a-shot-of-espresso
  - 233: 19/38 (93, 27) https://coffeecollective.dk/pages/brew-guide/espresso-brew-guide
  - 234 to 236: 20/40 (93, ~29), 19.5/37 (92, ~29), 19/34 (90, ~29), each of 27-30 s https://brotherofmine.com.au/blogs/ground-level/dial-in-espresso
  - 237 to 240: 22/39 (95, 29), 21/42 (95, 26), 21.5/46 (95, ~29 of 28-30), 21.5/48 (94.5 rounded to 95, 29) https://fivesenses.com.au/pages/espresso-recipes
  - 241: 20/40 (201 F = 94, ~25 of 24-26; the page also allows 36 g) https://www.klatchcoffee.com/blogs/brew-guides/brew-guide-espresso
  - 242, 243: 18/45 and 18/54 (~93 of 91-94, ~28 of 25-30) https://kaffeemacher.de/espresso-zubereiten/
  - 244: 18/18 ristretto (~94, ~18 of 15-20; the page's worked example uses 14 g) https://coffeebros.com/blogs/coffee/most-popular-espresso-shot-ratios-or-recipes
  - Espresso now has typical ranges too, and is the first group of the list (vocabulary order). The "Estimated" explanation text (de, en) now covers the middle of a published span.
  - Open: the rights confirmation of ADR 0034 point 3 also covers these numbers (human step before a release). Xcode tests not run here.


### M2-T128 iOS: your own name and roaster for a bag, kept on the phone only (ADR 0058)
- status: done (2026-12-04: merged, `ios` job green, confirmed by the owner's phone checks, #310)
- owner: ios-engineer
- depends: M2-T118
- implements: owner request and decision, 2026-12-03, extended 2026-12-04 with the roaster (maker); ADR 0058. The one change of the store goes alone in its batch.
- acceptance:
  - On the bag screen the person can give the bag a name of their own and a maker (roaster) of their own (each a short single line, length limited), edit and clear them. Both are edited from the bag screen, next to the photo and the name. Free for everyone. The bag then shows that name (shelf, list, bag screen, brew screens); where a maker is shown, the own maker wins over the catalogue or Open Food Facts one; the catalogue's name and maker stay visible on the bag screen.
  - A bag with no catalogue or Open Food Facts name (a bean the person described) REQUIRES a name when it is added (owner, 2026-12-03): the add flow asks for it and cannot be saved without it, so a composed string of bean details is never the title. On another device, where the local name is absent, the composed name is the fallback. The maker is never required.
  - Name and maker are kept ONLY in the app's local store: never sent to the API, never synced, never in the export, never in an aggregate or a log; removed with the bag and with account deletion and "remove other accounts' data". One store migration with tests.
  - `CLAUDE.md` invariant 1 names this third exception (name and maker); `scripts/check-no-free-text.sh` allows exactly the one new input directory (both fields) and has a test that neither field can reach the API client or the outbox.
  - docs/04 and ADR index updated; the privacy texts (app privacy answers, site) are checked and the owner's lawyer item (#37) gets a line.
  - Strings en and de; UI and unit tests. Mac: the local check and the `ios` job.
- note (2026-12-04):
  - Built with schema version 9 (`OwnBagText`); the input is `ios/Cupmark/BagName/BagNameField.swift`. Choices are in ADR 0058's addendum.
  - Mac (Xcode 27.2, iOS 27.2): the local check is green (25 steps; 1574 unit tests, 5 skipped; 112 UI tests of the lighter suite), the 7 UI tests that suite skips pass, and 29 layout, bag name and bag screen UI tests pass on an iPhone SE. Waits for the `ios` job.
  - `CLAUDE.md` invariant 1 names the third exception (wording approved by the owner, 2026-12-04).
  - Needs the `ios` CI job; line for issue #37 added by the lead.

### M2-T129 iOS: the package photo on the bag screen
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T118
- implements: owner request and decision, 2026-12-03.
- acceptance:
  - The bag screen shows a photo of the package at the size of the bags on the title screen's shelf: the person's own label photo if they took one, else the Open Food Facts picture (through our API, ADR 0011, with its attribution), else none.
  - The app keeps a copy of the own label photo on the device for this (today it is deleted after the upload); it is never shown to other users, is removed with the bag and the account, follows the device-backup rule of the brew photos or is excluded (say which, with the reason, in the task note), and nothing new is uploaded.
  - Bags added before this change have no own copy; no error, the fallback applies.
  - Tests for the order of the three sources and for removal; strings en and de; small-phone run. Mac: the local check and the `ios` job.
- note (2026-12-03, ios-engineer, branch `task/m2-t129-package-photo`): built. The bag screen shows the package photo left of the name and score (above them at the accessibility text sizes), fitted into the size of a bag on the title screen's shelf for the same screen (`HomeSceneLayout`; about 100 by 136 points on a large phone, 89 by 121 on the SE). Sources in order: the own label photo of this bag; else the bean's Open Food Facts picture through `GET /catalogue_images/{image_id}` (ADR 0011), only for a bean whose Open Food Facts data is shown, with the attribution line under the card; else none, and the name keeps the whole width. A photo that cannot be read falls back to the next source, without an error. **Store schema: unchanged** (still version 8, no migration): the own copy is linked to the bag by its file name, `Application Support/LabelPhotos/<account id>/Bags/<bag local id>.jpg`, so a bag added before this change has no file and simply falls back. The copy is the describe screen's photo, kept in memory from the bean's save and written when the bag is saved on the one confirm screen (describing a pending bean later gives its bags the photo too), re-encoded small on the device (1024 px, 512 KiB, no metadata), `.completeFileProtection`. **Device backup: excluded**, like the rest of `LabelPhotos`, and not tied to the brew photo switch: that switch names brew photos and was the owner's decision for them, and a copy missing after a restore only means the bag falls back to the catalogue picture. Removed with the bag on every path (the user's removal, also while it waits as `pendingDelete`, and the bag "Different Bean" replaces; the engine's, the pull's and a discarded sync issue's removals), when the bag is put on another bean here or by a pull from another device, by a sweep at every store open, and with account deletion and "Remove Data of Other Accounts"; a sign-out keeps it with the store. Nothing new is uploaded (the upload of the label photo is unchanged), no API or contract change, not in the export, never shown to others. Privacy: the app's privacy text (`site/index.html` and `site/de/index.html`, "Label photos") says a label photo "is never shown to other users, not even back to you"; the server copy still is not, but the app now shows the person their own device copy, so that sentence was changed in the same branch (EN and DE); the owner has the lawyer check it (comment on issue #37). The App Store privacy answers do not change (nothing new is collected or sent). Taps: unchanged everywhere (the photo is not a control). Run on the Mac (iOS 27.2, 2026-12-03): unit tests 1553 run, 5 skipped, 0 failures (31 new in `BagPackagePhotoTests`); script tests 408, 0 failures; check-no-free-text, strings and accessibility checks pass; UI classes BagScreen, AddBagFlow and SmallPhoneLayout on the large phone: 32 run, two failures in the new tests that were test-side (a lazy list counted 3 of 4 cards; the name's text width read as its column), fixed, then both new tests pass; on an iPhone SE (3rd generation) clone SmallPhoneLayout and BagScreen 27 of 27. Not covered: a real camera capture on the phone, the `ios` CI job, the owner's look on the phone.

### M2-T130 iOS: bag screen fine tuning from the device check
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T123
- implements: the owner's device check of M2-T118, 2026-12-03.
- acceptance:
  - "Different Bean" ("Andere Bohne") is not in the button row; it sits in the Information section, next to the bean.
  - All captions of the button row have the same size: the one the longest caption needs.
  - "Information" also shows the last brew, or the recipe it used.
  - The reference box leaves "My brews" and sits directly under Information, without a section header.
  - The rules of M2-T118 hold (confirmations, disabled states and their reason, tap counts, small phone, en and de). Mac: the local check and the `ios` job.
- note (2026-12-03): built on branch `task/m2-t130-bag-polish`. In plain words: "Different Bean" now sits beside the bean in "Information" (greyed out with its own info icon while the bag has brews); the four captions of the button row are all one size (on the smallest phone in German that is 8.5 points, set by "Aufgebraucht"); "Information" shows the bag's own last brew with its recipe, and a tap opens that brew; the reference box, until now inside the closed "My brews", stands directly under "Information" without a header and lists its ranges itself. Run on the Mac (iOS 27.2): unit tests 1515 run, 5 skipped, 0 failures; touched UI classes 43 of 43 and one home screen test; on an iPhone SE (3rd gen) simulator BagScreenUITests 10 of 10 and SmallPhoneLayoutUITests 15 of 15 (after one test-side fix of how the reference card's heading is measured); script checks and no-free-text pass. Still to do: review, the `ios` CI job on the pushed head, the full UI suite, and the owner's device check.

### M2-T131 iOS: the shelf pages slide, they do not fade
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: ios-engineer
- depends: M2-T123
- implements: the owner's device check of M2-T123, 2026-12-03 (swiping works; the fade is wrong). Replaces the fade of M2-T108.
- acceptance:
  - A swipe slides the page in the direction of the finger (the old page leaves on one side, the new one enters from the other); the arrows slide the same way. With Reduce Motion there is no slide.
  - No tile of a hidden page is hittable or read by VoiceOver once the slide has ended (the rule of M2-T107).
  - Tests follow. Mac: the local check and the `ios` job; the owner checks the animation on the phone.
- note (2026-12-03, ios-engineer, branch `task/m2-t131-shelf-slide`): why it faded: each tile was swapped between the real button and an empty placeholder in the same moment the row moved, so the old tiles faded where they stood and the new ones faded in where they ended up; nothing moved. Now both pages are put in place first, then slide together by one shelf width (the pages stand a shelf width apart), and the old page is taken away after the slide. Swipe and arrows use the same path. With Reduce Motion the page changes at once: no slide, and no longer the short cross-fade of M2-T108. A first version still jumped on most page changes; the move is now animated explicitly. Simulator recordings (iOS 27.2) of the final animation code, driven by a temporary timer that was removed again: 19 of 19 changes slid, and with Reduce Motion 11 of 11 changed in one frame. Still open: the `ios` job and the owner's check on the phone (iOS 26.7.3), which has not been tried.

### M2-T132 Contract: vocabulary v6 (scale 1 to 5), conversion cases, API version 6
- status: done (2026-12-05: contract-keeper built, reviewer approved; contracts, backend and script tests passed; ci-ok with the `ios` job is the merge gate. Gate 1: no dev deploy from `main` from this merge)
- owner: contract-keeper
- depends: none
- implements: M2-T126; ADR 0057; `docs/design/bean-rating-proposal.md`, "Converting old ratings"; docs/04 Input model and F3; CLAUDE.md invariants 1, 2 and "contract first".
- acceptance:
  - `contracts/vocabulary/v6/` is published and locked (`v6.lock.json`): v5 except `version`, `status` and `criteria.json` `scale` `{ minimum 1, maximum 5, multipleOf 0.5 }`. No file of v1 to v5 changes (the lock tests pass). CHANGELOG and `contracts/README.md` record it. No list, id or label changes.
  - The lint of `contracts/lib/openapi.mjs` today refuses a range that differs between published versions. It now accepts this for `criteria.scale` only: the API bounds of `Score` are the widest over all published versions (1 to 10, step 0.5), and the version sent decides. Tests: any other differing range still fails.
  - `VocabularyVersion.maximum` is 6; contract version bumped; `npm run generate` in `backend/` committed. Backend tests: a rating with `vocabulary_version` 6 accepts 1, 1.5 and 5 and rejects 0.5, 5.5 and 8; version 5 still accepts 8 and 7.5; version 7 is rejected. Only what these tests need changes in `backend/`.
  - The conversion rule is written once in `contracts/README.md`: a score made on an older scale shows on the newer one as `max(newer minimum, score x newer maximum / older maximum)`, scales taken from each version's `criteria.json`, never rounded to a half step for averaging (7.5 of 10 is 3.75). A numbers-only file of cases in `contracts/` (at least 1, 1.5, 2, 2.5, 7.5, 8, 10 from v5, and v6 values unchanged) is checked by a contract test; backend and iOS tests read the same file.
  - Descriptions in `openapi.yaml` say: a rating's scale is the one of its brew's `vocabulary_version`; community means and spreads are on the scale of the latest version (beans); the export's score columns hold the stored values on the scale of the row's `vocabulary_version`. Bounds of `ScoreMean` and `ScoreSpread` are not tightened here (T135).
  - `contracts/README.md`, aggregate item shapes: scores are summed in integer quarter beans (4 to 20); `AGG#ALL` and `AGG#METHOD#` carry the integer `score_units_per_bean` (4); `cut_overall` is in quarter beans; the per-cup bounds stay 50,400 and 1,008,000.
  - The iOS app stays on v5: `scripts/generate-ios-vocabulary.mjs` gets a pinned app version (5), `--check` and the Xcode folder reference agree with the pin, a script test covers it, and README publishing step 5 says the pin ends with M2-T140. `generate-ios-api.mjs --check` passes. The `ios` job passes (the generated API file changes).
  - `contracts` tests, `backend` `npm test` and `check:generated`, script tests and `check-no-free-text.sh` pass. ADR 0057 gets an addendum with: union bounds in the API, the unit of the stored sums, the app pin, the export keeping stored values. docs/04 "latest published" is corrected.
  - Gate 1 of M2-T126 (no dev deploy from `main`) starts with this merge; the pull request body says so.
- note (2026-12-05, contract-keeper, branch `task/m2-t132-vocabulary-v6`): v6 published and locked; API 0.20.0; lint takes the union for `criteria.scale` only (`UNION_RANGES`); conversion rule in `contracts/README.md`, cases in `contracts/conversion/score_cases.json`; app pinned to v5 (`APP_VOCABULARY_VERSION`); ADR 0057 addendum. Backend: only generated files and tests. `API.swift` changed in doc comments, the contract version and nothing else (`swiftc -parse` with Xcode 27.2; no app build or simulator run here, the `ios` job decides). For later tasks: the CI `ios` job's path list does not hold `contracts/conversion/`, so once the iOS tests read the cases file (M2-T138), add it there. The pull request body says that gate 1 of M2-T126 starts with the merge: nothing is deployed from `main` to dev until M2-T134 is merged.

### M2-T133 Backend: one score conversion by vocabulary version, used by the plausibility rules
- status: done (2026-12-05: reviewer approved; backend, DynamoDB Local, infra, contracts and script tests passed; not deployed, M2-T136 deploys)
- owner: backend-engineer
- depends: M2-T132
- implements: M2-T126; ADR 0057; ADR 0035 point 4 (plausibility); docs/05, Aggregation pipeline.
- acceptance:
  - The scale of each published vocabulary version is generated from `contracts/` (as `BAG_SIZE_GRAMS` is); no scale number is typed in `backend/src/` (a test greps).
  - One pure function turns a brew's scores into integer quarter beans by the brew's `vocabulary_version`; it passes every case of the contract's file; v6 half steps give even numbers 4 to 20; a v5 value below 2 gives 4; a score off its version's grid or range, or an unknown version, fails the run (as `RebuildInputError` today).
  - Straight-lining compares converted values: tests for 10 brews mixing v5 all-8 and v6 all-4 (rejected), the same with one differing value (counted), and raw-equal but converted-different values, v5 all-4 with v6 all-4 (counted). All other rules and their order are unchanged.
  - The export is unchanged: a test pins that a v5 and a v6 brew export their stored scores and their own `vocabulary_version`, and that no route that returns a brew converts or rewrites its rating.
  - `npm test` and `cdk synth` pass.
- note (2026-12-05, backend-engineer, branch `task/m2-t133-beans-rebuild`, one batch with M2-T134): built. The scales are generated into `SCORE_SCALES` (`generated/vocabulary-facts.ts`); `backend/src/aggregation/score.ts` converts a rating to integer quarter beans by the brew's version; the plausibility rules judge the converted values; the export and the brew routes are unchanged and pinned by `test/api/score-export.test.ts`. Waits for review and CI. Gate 1 of M2-T126 still holds until M2-T134 is merged.

### M2-T134 Backend: the nightly rebuild and the community reads work in beans
- status: done (2026-12-05: reviewer approved; backend, DynamoDB Local, infra, contracts and script tests passed; not deployed, M2-T136 deploys)
- owner: backend-engineer
- depends: M2-T133
- implements: M2-T126; ADR 0057; ADR 0035 points 6 to 10 and 14; ADR 0047 (top group); docs/04 F4; CLAUDE.md invariant 4.
- acceptance:
  - The rebuild sums converted quarter beans (T133) with the same integer weights and safe-integer assertions; `AGG#ALL` and `AGG#METHOD#` items carry `score_units_per_bean` 4; no stored brew is written.
  - `readAggregate` derives mean and spread on the 1 to 5 scale, in tenths, exactly (BigInt). Golden tests: a set of only v5 ratings gives the old mean and spread divided by 2 (values from 2 up); a mixed v5 and v6 set matches a hand calculation; a v5 score of 1 counts as 1 bean.
  - An item without `score_units_per_bean` (written before this change) is read as "not available" by every read path, never converted by guess; the rebuild accepts it as existing and rewrites it. Tests for both.
  - Fewer than 5 distinct raters still returns nothing, counted over users of both versions together (4 gives nothing, 5 gives numbers); per-part thresholds unchanged.
  - Rankings and the top-quarter group order by the converted `overall`; a test with mixed versions pins the order and that ties are not split.
  - The community, rankings and give-to-get route tests expect means of at most 5. docs/05 (data model and aggregation pipeline) says quarter beans instead of half points; ADR 0035 gets a one-line pointer to the ADR 0057 addendum.
  - `npm test` in `backend/` and `infra/` and `cdk synth` pass. No new resource.
- note (2026-12-05, backend-engineer, same branch as M2-T133): built. The rebuild sums quarter beans, `AGG#ALL` and `AGG#METHOD#` carry `score_units_per_bean` 4, `readAggregate` gives mean and spread on 1 to 5 in tenths, and an item without the unit is "not available" (below 5 raters it stays "not enough raters", as with a stale item) and is rewritten by the next run. `AGG#TOP#` items carry no unit in the contract, so their read is not gated; they hold recipe buckets only and serve no score. No contract, infra or resource change. Waits for review and CI. Gate 1 of M2-T126 ends when this is merged.

### M2-T135 Contract: tighten the community score bounds to beans
- status: done (2026-12-05: API 0.21.0; reviewer approved; contracts, backend, infra and script tests passed)
- owner: contract-keeper
- depends: M2-T134
- implements: M2-T126; ADR 0057 ("spread is halved too"); docs/04 F4.
- acceptance:
  - `ScoreMean` is 1 to 5 and `ScoreSpread` 0 to 2; a contract test ties both to the latest version's `criteria.scale`; contract version bumped.
  - `backend` types are regenerated; the served-response checks reject a mean of 7.5 and a spread of 2.1 in tests.
  - `scripts/generate-ios-api.mjs` is run and `--check` passes; `Score` stays 1 to 10.
  - All contract, backend, infra and script tests pass.
- note (2026-12-05, contract-keeper, branch `task/m2-t135-bean-bounds`): built. API 0.21.0: `ScoreMean` 1 to 5, `ScoreSpread` 0 to 2, tied to the latest `criteria.scale` by a contract test; `Score` unchanged (1 to 10). Backend: only the generated file and tests (community and rankings answer 500 with no body for a mean of 7.5 or a spread of 2.1). `API.swift` differs in doc comments and the contract version only. An installed app does not check response bounds (both are plain `Double`), so nothing changes for it with this task; what it shows once the bean backend is deployed is gate 2 of M2-T126 (beans labelled "of 10" until M2-T140). Not breaking. Waits for review and CI.

### M2-T136 Dev: deploy the bean-rating backend and rebuild the aggregates
- status: done (2026-12-06: run by the lead under ADR 0054. `cdk diff` of the dev stage, read before the deploy, showed only the code of the two `cupmark-` dev functions (API and nightly job) changing, no resource added, replaced or removed. The deploy run 47554043999 (main 9cd6215) was approved by the lead and finished at 03:36 UTC with the health smoke test green; the nightly job's dry run on dev then logged status OK with counts only. The deployed commit holds the v6 contract and backend of M2-T132 to M2-T135 (their tests passed in ci-ok); the token-based API smoke check was not run. An old never-approved deploy run (47510738690) blocked the queue and was cancelled by the owner. Prod is not touched)
- owner: infra-engineer (run by the Mac lead under ADR 0054)
- depends: M2-T133, M2-T134, M2-T135
- implements: M2-T126; the proposal, "Compatibility" (backend first, dev, one step); CLAUDE.md invariants 6 and 9.
- order (lead, 2026-12-05, ADR 0014; told to the owner): the deploy waits until the app tasks before the switch are done (T137, T138, T139), and T136 and T140 then run back to back. App batches meanwhile: T137 on its own; then T138, T139, T167, M2-T164, M2-T124 and M4-T28 together.
- acceptance:
  - `cdk diff` of the dev stage shows only `cupmark-` code and configuration changes, no new, replaced or deleted table, bucket or other resource; it is recorded in the task note. Anything else stops the task.
  - `cdk deploy` of the dev stage succeeds; the nightly rebuild function is then invoked once and its log shows a successful run (counts only, no user data read or copied).
  - The deployed version is shown to accept version 6 (the existing dev smoke check or the deployed contract version; no personal data); the task note records the commit, the time and the result.
  - Before the deploy the open `human` issues are updated: from now until the new build, an installed build shows community numbers on the wrong scale, and all devices must be updated together.
  - Must be done before M2-T140 is merged. Prod is not touched.

### M2-T137 iOS: ratings keep their own scale in the store and the outbox
- status: done (2026-12-05: merged in #359 after the reviewer's approval, the full local check with all UI tests, and `ci-ok`)
- owner: ios-engineer
- depends: M2-T132
- implements: M2-T126; ADR 0057 (old ratings not rewritten, converted on reading); docs/04 F3 and Non-functional (offline); ADR 0025.
- note: changes store and sync rules, so it stands alone in its batch. No store schema change is expected (a rating's scale is its brew's `vocabularyVersion`); if one is needed, say so and add a migration with tests.
- acceptance:
  - The generator emits the score scale of every published version (v6 too, although the app still bundles v5); no scale number is typed in Swift.
  - One conversion function (stored scores and brew version to a target scale) passes every case of the contract's file; it returns a copy and changes nothing stored.
  - A pending create and a pending update of a v5 rating, queued before an app update that bundles v6, are sent with `vocabulary_version` 5 and the unchanged values (test with the target version injected).
  - No write raises a rated brew's `vocabularyVersion` across a change of score scale unless the same write replaces the rating with scores on the new scale: tests for `setEditedParameters` (a rated v1 or v2 brew gaining a v3-only field) and every other write that raises the version.
  - A rating is validated against the scale of the version it is sent with: v6 with a score of 8 never reaches the outbox; a pulled v5 or v6 rating is stored as received; a pulled brew of a newer version stays read-only as today.
  - Unit and script tests pass. Mac: the local check and the `ios` job.
- note (2026-12-05, ios-engineer, branch `task/m2-t137-rating-scale-store`): built. **Store schema: unchanged** (still version 9, no migration); a rating's scale is its brew's `vocabularyVersion`. In plain words: nothing the person sees changes; the store and the sync now know that a rating belongs to the scale of its own version and keep it there.
  - The generator writes `Vocabulary.scoreScales`, the scale of every published version (v1 to v6) from each `criteria.json` (`publishedScoreScales`, checked against the bundled one); the app still bundles v5. `RatingScale` (`ios/Cupmark/Store/RatingScale.swift`) has the one conversion (copies only) and the check against a version's scale; no scale number is typed (script test).
  - Checked against the version it goes with: before a local write queues a brew (create or edit) and when the body is built; an off-scale rating that got into the queue anyway is parked as not sendable, never sent. Pulled ratings are stored as received; the pull compares without that check, so a brew of a version this build does not know is not taken again at every pull.
  - The rating write sets the brew to the app's version (it replaces the whole rating on that scale) and now refuses a brew of a newer version in the store too (was only blocked on the screen; the old test that rated one is changed). `setEditedParameters` (no screen uses it) throws `ratingScaleWouldChange` and changes nothing when a rated v1 or v2 brew would gain a v3-only field on a build with another scale. A script test pins the five files that set a stored `vocabularyVersion`. Decisions in ADR 0057, addendum M2-T137; docs/05 "Client sync" has one sentence.
  - `contracts/conversion/` is added to the CI `ios` job's paths (the iOS tests read the cases file); check-workflows test updated.
  - Tests: `RatingScaleTests` (14): contract cases, generated scales against `contracts/vocabulary`, no conversion back or guess, a converted copy changes nothing stored, validation, v6 with 8 never queued (rating write, new brew, in-place edit), a forced off-scale operation is parked, a v6 rating moves the brew and goes out with 6, newer brew refused, the edit rule for rated v1 and v2 brews, pending create and update of v5 ratings sent offline first, then after a restart as a build with v6 injected with version 5 and unchanged values, the pull (v5, v6 and an unknown version), and stores of every earlier schema (1 to 8) with pending rated brews of v1 to v5 that open, keep each rating byte for byte and are sent with their own version. Mutation check: removing the queue check, the edit rule or the pull change each fails these tests.
  - Run on the Mac (Xcode 27.2, iPhone 18 Pro, iOS 27.2): unit tests 1704 run, 5 skipped, 0 failures; UI tests AveragesInContext, CommunityNumbers, BrewPhoto, the rating audit and the two VoiceOver rating tests, 14 of 14; script tests 466 of 466; check-no-free-text, both generators' `--check` and the strings check pass. Not run: the full UI suite (the lead's), the `ios` job (older compiler).
  - For M2-T140: the frozen schemas' `vocabularyVersion` default is `Vocabulary.version`, so it changes from 5 to 6 with the switch; earlier vocabulary bumps did the same without trouble, but the switch should open a store written by this build in its tests.

### M2-T138 iOS: every shown number is converted to the app's rating scale
- status: done (2026-12-05: reviewer approved; full local run with all UI tests: unit tests passed, 147 of 148 UI tests passed, the one failure passed on rerun (#360); merged once ci-ok is green)
- owner: ios-engineer
- depends: M2-T137
- implements: M2-T126; ADR 0057; docs/04 F3 (Personal statistics, My brews of this coffee, Averages in context); ADR 0050 (taste reference).
- acceptance:
  - All reads of a stored score for display or calculation go through the T137 function, converted per brew before averaging; a script test fails on a direct read outside it and the editing code. While the app bundles v5 nothing visible changes.
  - With the target version 6 injected, unit tests cover mixed v5 and v6 brews for: statistics (taste profile, per method, best method and best bean, their thresholds and ties), "My brews of this coffee" and its method breakdown, the average on the rating screen, "Overall" at the top of the coffee, the brew list ("avg 3.7"), the title screen and shelf score, the bag screen, the bag choice screen and the brew photo viewer.
  - Bars have the target scale's maximum, and VoiceOver says "of 5" there (one decimal, device locale). Bars and numbers stay as they are; no new bean pictures in averages.
  - The published cupping numbers (the taste reference card and the bands on the average bars) are converted from the reference file's `vocabulary_version` by the same function (a median of 7.6 shows 3.8); `contracts/reference/` is not edited; the texts still call them cupping reference, never community; sweetness still has none.
  - Community values are never converted by the app (the server sends them on its scale).
- note (2026-12-05, ios-engineer, branch `task/m2-t167-bag-photo-followups`): built. Nothing visible changes while the app bundles v5. Every shown or averaged stored score is read through `StoredBrew.shownRating` (the T137 conversion, per brew, to `RatingScale.shownVersion`, a task-local that is the bundled version in the app and is set to 6 in tests); a brew of a newer version than the target counts in no number. Bars divide by the shown scale's maximum and VoiceOver says "of" that maximum (`RatingFormat.shownScore`, `spokenShownScore`). The taste reference's numbers are converted from the reference file's `vocabulary_version` by the same function; `contracts/reference/` is not edited. Community values are not converted. A script test fails on a direct read of a stored score outside the conversion and the editing code. `ShownScaleTests` (12) cover mixed v5 and v6 brews with 6 injected: statistics (taste profile, per method, best method and bean, thresholds and ties), My brews of this coffee and its method breakdown, the rating screen's average, Overall at the top of the coffee, the brew list, the title screen and shelf score, the bag screen, the bag choice and the photo viewer, and the reference (7.6 shows 3.8). Decisions in ADR 0057, addendum M2-T138 and M2-T139. Run on the Mac (Xcode 27.2, iPhone 18 Pro, iOS 27.2) on the batch's last commit: unit tests 1751 run, 5 skipped, 0 failures; script tests (`ios-scripts`) 148 of 148.
  - Unit tests pass. Mac: the local check and the `ios` job.

### M2-T139 iOS: the bean rating control
- status: done (2026-12-05: reviewer approved; full local run with all UI tests: unit tests passed, 147 of 148 UI tests passed, the one failure passed on rerun (#360); merged once ci-ok is green; not used by a screen until M2-T140; VoiceOver double tap on the row to be checked on a device then)
- owner: ios-engineer
- depends: M2-T132
- implements: M2-T126; ADR 0057; the proposal, "Proposed input" and "Indicators"; docs/04 Input model and Accessibility.
- note: a component of its own, not yet used by a screen. Decided here: a second tap on bean n gives n minus 0.5, a third gives n again; on the first bean it stays 1 (1.5 is two taps on the second bean).
- acceptance:
  - Five beans, values 1 to 5 in half steps (range and step passed in from the vocabulary), with an unset state that shows no value. Unit tests cover the tap rule above for every bean and that no input gives less than 1 or more than 5.
  - Dragging across the row sets the value in the same steps, and a vertical drag still scrolls the screen (UI test).
  - Every bean's touch target is at least 44 by 44 points on the iPhone SE; at accessibility text sizes the row does not clip (small-phone and accessibility-audit tests).
  - VoiceOver: one adjustable element per row, labelled by the criterion, value "3.5 of 5" or "not rated", swipe up and down by one half step, first swipe on an unset row gives a value as the slider does today.
  - Optional inputs for the own average (thin marker) and the community mean (ring) are drawn at their exact position and never change the value; with Reduce Motion nothing animates. Colour is not the only difference between the two (colour check passes).
  - No text input; strings en and de. Mac: the local check and the `ios` job.
- note (2026-12-05, ios-engineer, branch `task/m2-t167-bag-photo-followups`): built, used by no screen yet (`Rating/BeanRatingControl.swift`; a UI-test screen `bean-rating` shows it). The scale comes from `Vocabulary.scoreScales` (v6), never typed. Taps follow the rule above; a drag across the row sets the value in half steps. A vertical drag scrolls the screen: from iOS 18 a SwiftUI drag inside a scroll view kept it from scrolling (the UI test found it), so there the row uses a UIKit pan that begins only when the finger moves more sideways than vertically; iOS 17 keeps the SwiftUI drag. Each bean is a 44 by 44 point target and the row keeps its width at every text size. VoiceOver: one adjustable element, labelled by the criterion, valued "3.5 of 5" or "Not rated"; swipe up and down move half a step, and the first swipe on an unset row starts from the middle as the slider does. Own average is a thin upright bar, the community mean a ring (shape and colour differ); nothing animates with Reduce Motion. Tests: `BeanRatingControlTests` (7: tap rule for every bean, bounds, drag, VoiceOver steps, fill and markers, texts en and de); UI tests `BeanRatingUITests` (3: taps, drag and vertical scroll, 44-point targets and German XXXL, also on the small phone) and an accessibility audit entry. XCUITest cannot drive VoiceOver's adjustable swipes on iOS, so those are unit tests only. Owner, later on the phone (with M2-T140): how the taps and the drag feel.

### M2-T140 iOS: switch to vocabulary v6 and rate with beans
- status: done (2026-12-05: reviewer approved; full local run with all UI tests passed (149 of 149) at 2c14ad8; merged after the M2-T136 deploy and a green ci-ok; the owner's phone check is open)
- owner: ios-engineer
- depends: M2-T136, M2-T137, M2-T138, M2-T139
- implements: M2-T126; ADR 0057; docs/04 Input model, F3 and F4.
- note: stands alone. Decided here: when an older rating is opened or copied ("use last rating"), each converted value is rounded to the half step, halves up (3.75 gives 4, 3.25 gives 3.5); it is stored only if the person changes and saves.
- note (review of the M2-T167 batch, 2026-12-05): "Start from the last rating" (`RatingFormModel.latestEarlierRating` and `offeredRating`, `ios/Cupmark/Rating/RatingFormModel.swift` about lines 149, 168 and 176) copies the stored rating of another brew into the draft as it is, on that brew's scale. At the switch to v6 it must be converted (and rounded as decided above) to the draft's scale before it is offered; a test with a v5 rating offered to a v6 draft.
- acceptance:
  - The pin of T132 is removed; the app bundles v6; both generators' `--check` pass; new brews, ratings, shelf entries and recipes say `vocabulary_version` 6.
  - The rating screen uses the bean control for all eight criteria, with the same rules as today: save only when all eight are set; intensities, notes and buy again unchanged; the header score shows on the 1 to 5 scale.
  - Markers appear only after the criterion is set (at once for a brew opened with a rating): "Your average 3.8" and "Community 3.6 (12 raters)", the community part only with the paid rules and 5 raters or more, as today; VoiceOver reads each "of 5".
  - Opening a v5-rated brew and leaving it saves nothing and sends nothing; changing and saving stores all eight on the v6 scale with version 6. "Use last rating" from a v5 rating gives valid v6 values. Tests for each, and for 8, 7.5, 6.5 and 1.
  - A community answer is accepted only within 1 to 5; community values on the bag screen and rating screen say "of 5".
  - The export entry says in one short sentence that older ratings are exported on the scale they were made with (en and de); the file itself is not changed.
  - No string, UI fixture or test still speaks of sliders or "of 10" for a rating (the grind scale keeps its own). The tap count of rating does not exceed the limit used for the repeat flows and is written in the task note.
  - docs/04 is updated (Input model row, F3 criteria text, statistics and averages examples, VoiceOver wording).
  - UI tests including small phone; strings en and de. Mac: the local check and the `ios` job.
- note (2026-12-05, ios-engineer, branch `task/m2-t140-rating-switch`): built. The pin is gone (`generate-ios-vocabulary.mjs` and `generate-ios-api.mjs` read the latest published version; the Xcode folder reference is `contracts/vocabulary/v6`); both `--check` pass and print v6. The rating screen has one `RatingBeanRow` (wrapping `BeanRatingControl`) per criterion with the question under the title and as the VoiceOver hint; save needs all eight; intensities, notes and buy again are untouched; the header and every shown score are on the 1 to 5 scale. Markers keep their texts ("Your average for this coffee 3.8", "This coffee, all raters: 3.6 (raters: 12)"), now "of 5" for VoiceOver, and appear only after the criterion is set (at once for a rated brew). Older ratings: opened and offered ("Start from the last rating") converted and rounded to the half step, halves up (`RatingDraft.editableScore`; 8 gives 4, 7.5 gives 4, 6.5 gives 3.5, 1 gives 1); leaving or saving without a change writes and queues nothing (`openedDraft`); a change and Save store all eight on the bean scale with version 6; a rating that cannot be converted is not offered. A community answer with any mean off 1 to 5 is hidden as a whole. Export: one sentence under the button (`export.scale_note`, en and de). VoiceOver: a double tap on a row sets nothing (empty default action, button trait removed), verified by `BeanRatingControlTests.testAVoiceOverDoubleTapOnTheRowSetsNothing`, which hosts the row with accessibility automation on and calls `accessibilityActivate()`; without the fix it fails (the activation is not handled, so VoiceOver would touch the middle, bean 3). Reference recipes and the cupping reference stay on `vocabulary_version` 5 and are converted when read. Tests: `BeanRatingSwitchTests` (rounding, open and leave, change and save, last rating from v5, every published version's criteria equal the bundled ones so `apiRating` completeness holds for pending v1 to v5 ratings), `V5BuildStoreTests` (a store written by the v5 build at b73b8b7, `CupmarkTests/Fixtures/v5-build.store`: opens with every rating, version and queued write unchanged, leaving writes nothing, the pending update and create are sent with version 5 and their own values), the export sentence in both languages, and the existing rating, averages, community, accessibility and photo viewer tests moved to the bean scale; UI tests read "of 5" and tap beans. Found by the UI test: while a row is unset, its accessibility element has the frame of the whole Form cell (370 by 128 points), so the UI tests tap the 44-point beans inside it (`AccessibilityVoiceOverTests.beans(of:)`); and a tap in the cell beside the beans or on the title or question reached the row and set a value (the cell passes it on). Fixed after review: a tap off the row, or a drag that starts off it, sets nothing (`BeanRatingRules.isOnRow`; unit test `testATouchOffTheRowFindsNoBean`, UI test `RatingOffRowTouchUITests`, which fails without the fix). The unset row's element still has the cell's frame (SwiftUI, unchanged by the fix). New shelf entries and recipes carry version 6 (`testANewShelfEntryAndANewRecipeCarryVersion6`). The VoiceOver double-tap unit test skips, rather than fails, where the private automation switch or the accessibility tree is missing (CI's iOS 18.6). Taps: repeat brew unchanged at 6 (app, bag, repeat, Save, use last rating, Save), 7 with one bean changed, within 8; rating from scratch 8 bean taps and Save, as with 8 slider drags. Owner, on the phone: how the taps and the drag on the beans feel; that old ratings show converted, and stay as they were (no sync) when opened and left; a VoiceOver double tap on a row does nothing; the export sentence. Community numbers stay hidden until the backend answers on the bean scale (M2-T136).

### M2-T141 iOS: the cupping reference as text under each criterion
- status: done (2026-12-06: reviewer approved; full local run with all UI tests passed (166 of 166, unit tests included) at 2151cd7; merged once ci-ok is green; the owner's phone check is open, #310)
- owner: ios-engineer
- depends: M2-T140
- implements: M2-T126; ADR 0057; the proposal, "Indicators under each criterion"; ADR 0050.
- acceptance:
  - Under a criterion of the rating screen, after it is set and when the bag has a matching reference: "Cuppers: 3.8 (3.6 to 4.0)" (median, then p10 to p90, converted by the T138 function, one decimal, device locale). Text only: no marker, ring or beans.
  - It is labelled as reference and never as community or raters; it shows for free and paid users, offline; sweetness and a criterion or bag without reference show nothing; the assumed arabica case is said as the card says it.
  - It stays hidden before the criterion is set (test), and VoiceOver reads it with the scale.
  - docs/04 F3 and ADR 0050 (one line) are updated; strings en and de; unit, UI and small-phone tests. Mac: the local check and the `ios` job.
- note (2026-12-06, ios-engineer, branch `task/m2-t141-reference-and-community`): built. `RatingReferenceLine` (`Rating/RatingReferenceLine.swift`) holds the line and its texts; `RatingFormModel.referenceLine(for:)` gives it only once the criterion is set, from `RatingFormModel.reference`, the bundled set's match for the bag's attributes in use (own value, then operator's, then picked, as the bag screen), read at open and on every store save; `TasteReferenceMatch.range(for:)` converts (v5 file, so 7.6 shows 3.8). Text under the bean row (`rating-reference-<criterion>`), footnote, secondary colour, no marker: "Cuppers: 3.8 (3.6 to 4.0)" / "Cupper: 3,8 (3,6 bis 4,0)"; without a species "Cuppers (assumed arabica): ..." / "Cupper (Arabica angenommen): ..."; VoiceOver "Cupping reference, 3.8 of 5, range 3.6 to 4.0" (de "Cupping-Referenz, 3,8 von 5, Bereich 3,6 bis 4,0"). Decision (lead's, ADR 0014; one line in ADR 0050): on the rating the line stands beside the community ring and is not replaced by it, because the task asks for it whenever the bag has a reference and the line says which kind of number it is. No entitlement, client or store write is involved, so it is the same for free and paid users and offline. Tests: `RatingReferenceLineTests` (conversion and one decimal en and de, VoiceOver with the scale, assumed arabica, no word of raters or community, hidden before set, only the set row, sweetness, a rated brew at once, a bag whose own species has no reference, unknown species gives the assumed arabica, community values change nothing) and `RatingReferenceUITests` (hidden before, shown after a bean tap, read with "of 5", one row only; sweetness none), run on iPhone 18 Pro (iOS 27.2) and `cupmark-se`. Taps unchanged. Owner, on the phone: the line under a criterion after a tap, its wording in German, and that it reads as the cuppers' reference and not as a rating.

### M2-T142 Bean ratings: the owner's check on the phone
- status: todo
- needs: human (the owner installs the build on the phone and checks it)
- owner: ios-engineer (prepares the build and the GitHub `human` issue)
- depends: M2-T140, M2-T141
- implements: M2-T126; CLAUDE.md, Owner action items.
- acceptance:
  - A GitHub issue with label `human` links M2-T126 and the pull requests and has a checklist: tap, second tap for the half, drag, scrolling over the rows; VoiceOver on one criterion; an old rating shows halved and stays unchanged until saved; averages, brew list and title screen score; community and reference lines; update every device before rating.
  - A UI test cannot stand in for the gestures: the task is done only when the owner has confirmed them, with the phone's iOS version in the task note.

### M2-T111 Lookup: say when a scanned product is not coffee
- status: done (2026-12-04: merged, tests green, confirmed by the owner's phone checks, #225 or #310)
- owner: contract-keeper first, then backend-engineer, then ios-engineer
- depends: M2-T110
- implements: the bullet moved out of M2-T110 (owner request 2026-12-02: a scanned package of orange juice must be recognised, not only removable). Stands alone: it changes the contract.
- acceptance:
  - Contract: `OpenFoodFactsProduct` (the barcode lookup answer) carries a server-decided flag that says whether the product looks like coffee (an enumerated value or a boolean, no free text; decided from Open Food Facts' category tags, never from the product name); `contracts/openapi.yaml` and the generated types change first (contract-keeper), version bumped.
  - Backend: the rule that sets the flag from the category tags, with tests for coffee, tea, juice, a product with no category (unknown, not "not coffee") and a tag list with both; nothing about the user is stored.
  - iOS: `LookupModel.looksLikeCoffee` is set from the answer; the confirm screen shows "This does not look like coffee" with "Not My Coffee" and "Don't add this bag" (no "Add anyway": it would add the very product the notice calls not coffee; owner request: a wrong scan is recognised and removable), already built in M2-T110; unit tests for the model, a UI test that draws the notice for a fixture product.
  - Mac: the local check and the `ios` job; the backend deploy to dev comes first (the app must not read a field the dev API does not send).
- note (2026-12-03): contract and backend done on branch `task/m2-t111-not-coffee` (contract 0.17.0, additive). `OpenFoodFactsProduct.looks_like_coffee`, optional, `LooksLikeCoffee` enum `yes | no | unknown` (`x-api-enum: looks_like_coffee`). Rule in `backend/src/openfoodfacts/coffee.ts`, from the Open Food Facts `categories_tags` only (asked for in the lookup fields): a tag whose words include coffee/coffees = coffee; a tag with a word of a fixed list of other foods and drinks (tea, juice, soda, milk, creamers, ...) = other; coffee only = yes, other only = no, anything else (no tags, tags that say nothing, both) = unknown. Absent on entries cached before this change: read as unknown. iOS still to do: `LookupModel.looksLikeCoffee = (looks_like_coffee == no)`; regenerate `ios/Cupmark/Generated/API.swift` (`node scripts/generate-ios-api.mjs`, not done here); deploy the backend to dev first.
- note (2026-12-03, iOS): `LookupModel.looksLikeCoffee` is now set from the lookup answer: only `no` shows "This does not look like coffee"; `yes`, `unknown` and a missing field (an entry cached before the change) show nothing. The notice keeps the two actions M2-T110 built, "Not My Coffee" (describe the bean) and "Don't add this bag"; the task text says "Add anyway", but adding a non-coffee bag anyway would contradict the notice and the description path already covers a real coffee, so the M2-T110 wording stays. Tests: `LookupModelTests` (no, yes, unknown, a cached product without the field, the mapping) and the UI test `ReferenceConfirmUITests.testANotCoffeeHitShowsTheNoticeAndAnOrdinaryHitDoesNot` (launch argument `-CupmarkUITestNotCoffee`). Run on the Mac (iOS 27.2, 2026-12-03): unit tests 1501 run, 0 failures; UI classes ReferenceConfirmUITests, AddBagFlowUITests, BagScreenUITests 12 of 12 passed. Still to do: the `ios` CI job on the pushed head, and the owner seeing it on a real orange-juice scan against the dev API.

### M3-T1 ADR: nightly rebuild replaces the incremental aggregator
- status: done
- owner: planner (the lead writes it under ADR 0014; the owner already decided the four points below, so it is recorded, not re-decided)
- depends: none
- implements: docs/05-system-design.md, Aggregation pipeline; docs/07-open-questions.md D1, D2; the owner decisions of 2026-11-26
- acceptance:
  - `docs/decisions/0035-nightly-rebuild-of-community-aggregates.md` supersedes the incremental stream design (ADR 0010 stays for key and ranking facet formats; the ADR says which parts of 0010 and 0017 it replaces: the "subtract on delete" mechanism of D2 and the "consent at write time" rule of D1).
  - It records:
    - the owner decisions of 2026-11-26 (nightly Scan, withdrawal removes contributions at the next run, daily one-vote weights, cap 10);
    - the weight definition exactly as in the planning notes: groups per (user, bean, UTC day) for bean-level and per (user, bean, method, UTC day) for method-level, `L = 2520`, the integer bound and the fail-closed assertion, distinct raters as distinct users;
    - the plausibility rules, their order and their proposed starting bounds, and that rejected brews are never deleted or flagged;
    - staleness of up to a day, and that withdrawal affects community numbers only;
    - the cost note: the Scan is already accepted by the owner and adds compute, not read cost; no fixed-fee resource is added (invariant 5);
    - the failure rule: a partial or failed scan writes nothing and fails the run;
    - the scale trigger: when one invocation can no longer finish the scan within half of its time budget, a new ADR splits the scan into segments;
    - the single read path with the 5-rater threshold (invariant 4) and ADR 0034: nothing aggregation-related reads `contracts/reference/`;
    - alternatives rejected: the stream aggregator with difference-apply and rater markers; per-user recompute on consent change.
  - No code and no other doc changes in this task (docs follow in M3-T12).

### M3-T2 Contract: plausibility reason ids and histogram buckets
- status: done
- owner: contract-keeper
- depends: M3-T1
- implements: ADR 0035; docs/04-specification.md, F4 (recipe parameters); docs/05-system-design.md, Data model (aggregate items); CLAUDE.md invariants 1 and 2
- acceptance:
  - A closed list of reason ids lives in `contracts/` (location chosen by the contract-keeper under `contracts/README.md` and recorded there; no new published vocabulary version is needed if the files sit outside `contracts/vocabulary/v<N>/`, otherwise a new draft version is added and no published version is edited). Ids: `no_consent`, `unrated`, `brewed_in_future`, `brewed_before_roast`, `burst`, `bag_dose_exceeded`, `straight_lining`, `daily_cap_exceeded`. A JSON Schema validates the file and a test runs it.
  - Histogram bucket definitions for the recipe parameters the aggregates keep (dose-to-water ratio, grind coarseness, water temperature, brew time; the exact parameter set is the one docs/04 F4 names), each as an ordered list of bucket ids with exact numeric edges, per method where the method field rules (v3) differ. Edges are exact in binary floating point or scaled integers (ADR 0004). Tests: buckets are contiguous, non-overlapping, cover the vocabulary range of their field, and every id is unique.
  - The aggregate item shapes are documented in `contracts/README.md` (not in `openapi.yaml`, since no route returns them in M3): per criterion the integer half-point sum and weighted count, intensity and note counts, buy-again counts, bucket counts, distinct-rater count; no string field other than ids from the vocabulary or this file.
  - `scripts/check-no-free-text.sh` passes; backend regenerates its types and `npm run check:generated` passes.
  - Item shapes also carry, per criterion, the integer sum of squares (weight x half-points squared; bound 1,008,000 per cup, ADR 0035), the run day stamp, and a distinct-rater count for each optional part: buy-again, each intensity dimension, the flavour notes and each recipe parameter histogram. The eight criteria need none (all are required, ADR 0026).

### M3-T3 Rebuild configuration and exact arithmetic
- status: done
- decision (loading): the backend generates, it does not read the JSON at run time. `backend/scripts/codegen/aggregation.ts` writes `backend/src/generated/aggregation.ts` (`REASON_IDS`, `ReasonId`, `HISTOGRAM_PARAMETERS`) from `contracts/aggregation/v1/`; `npm run generate` writes it and `npm run check:generated` and a test fail on drift. The Lambda bundle needs no file outside itself, and the ids and edges are written once, in the contract. Later tasks import from `src/generated/aggregation.ts`.
- built: `backend/src/aggregation/config.ts` (all thresholds, the per-cup bounds, `MAX_AGE_DAYS`, `REFRESH_AFTER_DAYS`), `arithmetic.ts` (`weightOf`, checked `safeAdd`/`safeMul`, `WeightedAccumulator`, BigInt variance, mean and spread), `age.ts` (age of a stamp, servable, stamp refresh); tests in `backend/test/aggregation/`. The bag-dose margin is kept as an integer percentage (110) so no float is involved.
- owner: backend-engineer
- depends: M3-T2
- implements: ADR 0035 (weights, thresholds); docs/05-system-design.md, Aggregation pipeline
- acceptance:
  - One module, `backend/src/aggregation/config.ts`, holds every threshold as a named constant: weight denominator `L = 2520`, daily cap 10, minimum raters 5 (invariant 4), future skew 5 minutes, burst window 60 s and burst count 5, bag dose margin 1.10, straight-lining minimum 10 brews, rated score range in half-points. No threshold is written anywhere else (a test greps `backend/src/aggregation/` for the literal numbers outside the config).
  - Exact helpers: `weightOf(n)` returns `L / n` for 1 to 10 and throws for any other n; a test proves `n x weightOf(n) === L` for every n and that no division leaves a remainder.
  - An integer accumulator adds weighted half-point scores and asserts `Number.isSafeInteger` after every addition; overflow fails the run. A test pushes sums to the stated bound (200 users x 10 cups x 20 half-points x L) with room to spare, and a test with a forced overflow fails closed.
  - Property test: adding the same weighted values in any order gives the same sum.
  - A named constant `MAX_AGE_DAYS = 3` (age limit of a stamped aggregate, ADR 0035 point 7a) and the sum-of-squares bound (400 x L per cup) beside the sum bound, with the same safe-integer assertion; the bound test covers both.
  - Decide whether the backend loads `contracts/aggregation/v1/` directly at runtime or generates types from it (if generating, extend `backend/scripts/generate-contract.ts` and its `--check`); one runtime source, no copy of the ids or edges elsewhere.

### M3-T4 Plausibility rules (pure)
- status: done
- owner: backend-engineer
- depends: M3-T3
- implements: ADR 0035 (plausibility); the reason ids of M3-T2
- acceptance:
  - `judgeBrews(brews, shelfEntries, consentByUser, runTime)` is pure (no I/O, no clock reads) and returns, for every input brew, `counted` or exactly one reason id from the contract, applying the rules in the fixed order of the planning notes.
  - Table-driven tests, each with a brew just inside and just outside its bound: no consent (absent profile and `false` are both no consent); unrated; future (exactly +5 minutes counts, +5 minutes 1 ms does not); before roast date (same UTC day counts); burst (5 in 60 s count, the 6th does not; a sliding window, not fixed minutes); bag dose (running dose exactly at the limit counts, the next brew does not; a bag without a known size is not judged by this rule, which a test pins); straight-lining (9 identical brews count, 10 do not; one differing brew breaks it); daily cap (the 10th cup counts, the 11th does not, ordered by `brewedAt` then brew id).
  - Property tests: the verdicts do not depend on the input order; flipping consent changes only that user's verdicts; removing a rejected brew changes no other verdict, except through the rules that count (cap, burst and dose are stated and tested explicitly).
  - Every reason id of the contract is produced by at least one test, and a test fails if the contract gains an id the judge never emits.
- decision (resolved ambiguities, inherited by T5 and T6):
  - Sequential model: each rule sees the brews that passed the rules before it. A brew rejected by rules 1 to 5 takes no place in any later rule. A brew rejected by rule 6 still held a place in the burst window (rule 5 runs first); a brew rejected by rule 7 or 8 still used the bag in rule 6.
  - Burst: half-open window (a brew exactly 60 s after another is outside it), ordered by `brewedAt` then brew id, across all beans of one user; the earliest 5 count and rejected brews take no place in the window.
  - Bag dose: integer test `(running + dose) x 100 > grams x 10 x 110`; a brew over the limit adds nothing, so a smaller later brew that fits counts; no dose or no bag size means not judged.
  - Straight-lining: the history is the user's brews that passed rules 1 to 6; 10 or more with all scores one single value reject all of them.
  - Orphans: a brew whose shelf entry is missing never throws. A non-consenting or profile-less user's orphan is `no_consent`; a consenting user's orphan is left out of every rule and returned as `orphanBrews` (a count), never given a contract reason id. Only duplicate brews or shelf entries throw `PlausibilityInputError`.

### M3-T5 Rebuild core (pure)
- status: done (code and tests; reviewer approved)
- built: `backend/src/aggregation/rebuild/` (`rebuild.ts`, `item-builder.ts`, `buckets.ts`, `types.ts`); `backend/scripts/codegen/vocabulary-facts.ts` generates `src/generated/vocabulary-facts.ts` (`BAG_SIZE_GRAMS` and `ORIGIN_COUNTRY`, both keyed by vocabulary version, from the published versions only; `check:generated` covers it). Tests: `test/aggregation/rebuild.test.ts`, `vocabulary-facts.test.ts`, fixtures in `rebuild-fixtures.ts`.
- decision (inputs and outputs): the input is decoded contract items with the user id taken from the key (`RebuildBrew`, `RebuildShelfEntry`, `Bean`), a consent map and the run time in epoch ms. The output uses the snake_case attribute names of contracts/README.md (`AggregateItem`, `RankingItem`) and no keys: M3-T7 maps them to keys. `RankFacet` is its own type here (it has `origin`); `keys.ts` gains it in M3-T7.
- decision (ranking order): not stated in ADR 0035, so the lead's choice (ADR 0014): best first by the exact mean of the criterion `overall` (cross-multiplied in BigInt), ties by bean id; every bean that has the minimum raters in the facet is listed, no top-N cut. Method facets use the bean-and-method item, attribute facets the bean's `all` item, price band facets the per-band totals. A ranking item holds `bean_ids` and `run_day` only. No rater count is stored: it would let a reader compare band counts with the bean's `all` count; M4 gets a bean's rater count from `readAggregate`. contracts/README.md says the same.
- decision (boundary): bag grams are resolved against the shelf entry's own `vocabulary_version` (an unknown version or id gives `undefined`, so rule 6 does not judge); origin countries against the bean's `vocabulary_version` (v1 has no origins). Scores become half-points once, in `decodeHalfPoints`; the judge still gets the points (it only compares them for equality). A timestamp that does not decode, a repeated bean or a score off the grid throws `RebuildInputError`.
- owner: backend-engineer
- depends: M3-T4
- implements: ADR 0035 (weights, distinct raters, rankings); docs/04-specification.md, F4; docs/05-system-design.md, Data model
- acceptance:
  - `rebuild(input)` is pure and returns the full desired set of aggregate and ranking items plus per-reason counts. Input: brews, shelf entries, bean `META` attributes needed for facets, consent by user, run time.
  - Per bean and per bean-and-method: integer weighted half-point sums and weighted counts per criterion; intensity counts; note counts; buy-again counts; recipe parameter histogram bucket counts (buckets from the contract); distinct-rater count of distinct users with at least one counted cup. Weights follow the planning notes: n over (user, bean, day) at bean level and over (user, bean, method, day) at method level; the cap is applied before n is computed.
  - Rankings per facet (`all`, method, process, roast level, price band) using only beans with at least the minimum distinct raters; ties break by bean id so the output is deterministic. Ranking and aggregate items carry no user id and no rater list (distinct raters are a number only).
  - Beans below the minimum raters still get their aggregate item (so M4 can say "not enough raters yet" without a second read path), but no ranking entry; the read function of M3-T7 is the only gate.
  - Unit tests: a user with 3 cups of one bean on one day weighs 1/3 each and the day totals exactly one vote; two methods on one day give different n at bean and method level (state the numbers in the test); two users on the same bean give 2 raters; one user across 30 days gives 1 rater.
  - Exactness test: a hand-picked set whose naive floating-point mean would differ in the last digits gives an exact integer sum and the exact rational mean.
  - Per criterion the sum of squares is kept as well; each optional part (buy-again, each intensity dimension, notes, each recipe histogram) carries its own distinct-rater count. Every item is stamped with the run day.
  - The ranking facets are `all`, method, process, roast level, price band and origin (`RANK#ORIGIN#<id>`, by country; region beans roll up to their country; `blend`, `other`, `unknown` unranked). Origin, process and roast level rank only beans with operator-verified attributes. The price band facet uses weight groups (user, bean, band, day) and the 5-rater minimum within the band.
  - Tests: the spread (mean and variance from sums) is exact against a BigInt reference; a bean with 5 raters of whom one logged buy-again carries a part count of 1.
  - Bag size grams: a generated `BAG_SIZE_GRAMS` map from the published `contracts/vocabulary/*/shelf.json` versions (extend the codegen; `check:generated` covers it). An unknown or absent id maps to `undefined`, so rule 6 does not judge. Resolve against the shelf entry's own `vocabulary_version`, or check that the grams are identical across versions.
  - Boundary conversions before `judgeBrews`: scores are converted to half-points at one boundary, and timestamps are decoded through the schemas (a NaN `brewedAtMs` is outside the judge's contract). Brews are mapped to `PlausibilityBrew` and shelf entries to `PlausibilityShelfEntry`; `judgeBrews` returns `{ verdicts, orphanBrews }`.
  - `users_seen` is counted over all scanned brews, including rejected and orphan ones.

### M3-T6 Oracle fixture and property tests for the rebuild
- status: done
- owner: backend-engineer
- depends: M3-T5
- implements: ADR 0035; CLAUDE.md, Definition of done (tests demonstrate acceptance)
- acceptance:
  - An oracle fixture under `backend/test/aggregation/` with a small history (about 8 users, 4 beans, 2 methods, 40 brews) and the expected aggregates computed by hand and written out in the fixture file with the arithmetic shown in comments (no output of the code under test). The test compares the whole output, item by item.
  - Property tests (seeded, reproducible, at least 200 generated histories each):
    - order independence: shuffling brews, shelf entries and profiles gives byte-identical output;
    - consent flips: withdrawing consent removes exactly that user's contributions (the output equals the output of a history without that user's brews); re-consenting restores the original output exactly;
    - deleted brews: removing a brew from the input equals the output of a history that never had it;
    - edited brews: changing a score gives the same output as a history created with the new score;
    - weights: the sum of weights per (user, bean, day) is exactly `L` or 0;
    - cap: with 11 or more cups, the output equals that of the first 10 only;
    - each plausibility rule: a brew rejected by the rule leaves the output equal to a history without it;
    - exact arithmetic: all sums are safe integers and the rational mean `sum / (L x votes)` matches a BigInt reference computation.
  - A test that the rebuild of an empty history is empty and does not throw.
  - The oracle fixture includes a bean with 5 raters where only one carries buy-again and one intensity, with the part counts written out, and a price band case with weight groups per band.
  - The per-rule property "a brew rejected by the rule leaves the output equal to a history without it" is stated per rule and holds for rules 1 to 5 only (no consent, unrated, future, before roast, burst). It does not hold for bag dose (a dose reject still holds a place in the burst window), straight-lining (judges the whole history) or the daily cap (a cap reject still used the bag in rule 6); those three are tested with explicit examples instead.

### M3-T7 Repository: paged scan reader, aggregate persistence, single read path
- status: done (merged; the DynamoDB Local suite runs in the backend CI job)
- owner: backend-engineer
- decision: undecodable OLD `AGG#`/`RANK#` items do not fail the Scan (kept as key-only entries, then overwritten or deleted; `readAggregate` still throws `CorruptItemError` on them) because failing would block the run that repairs them. A deliberate departure from the literal ADR 0035 point 7 text.
- M4 note: map `CorruptItemError` to a generic 500 that carries nothing about the bean. The threshold is per part (ADR 0035 point 10), so a served note, intensity or bucket may come from one user among 5 or more raters; per-value suppression, if wanted, is an M4 decision.
- depends: M3-T5
- implements: docs/05-system-design.md, Data model, Aggregation pipeline; ADR 0035; ADR 0034; CLAUDE.md invariant 4
- acceptance:
  - In `backend/src/repository/` only: `scanForRebuild()` pages through the table with `Scan` (`ExclusiveStartKey`, a fixed page size, consistent reads off), and returns the brew, shelf entry, profile and bean `META` items the core needs, decoded through the existing schemas. A page error, a throttle that exhausts its retries or a corrupt item that cannot be decoded throws, and the caller gets nothing (no partial list is ever returned). Account tombstones, counters, photo items and every other item type are skipped by prefix.
  - `replaceAggregates(items)` writes the rebuilt aggregate and ranking items with `BatchWriteItem` (retrying unprocessed items with a bound) and deletes aggregate and ranking items that the new set no longer contains, so a bean that lost its raters disappears. It is idempotent: running it twice with the same input leaves the table unchanged. A failure part way throws; the next run repairs it. A test states what a reader may see in between (each item is self-consistent, and the read function applies the threshold to each item).
  - `readAggregate(beanId, method?)` is the one function that returns aggregate data. It returns a "not enough raters" result when the distinct-rater count is below 5 and never returns counts or sums in that case. Test at 4 raters (nothing), 5 (data), and for a bean with no item.
  - Structural tests: (a) no file outside `backend/src/repository/` and `backend/src/aggregation/` mentions the aggregate or ranking key builders; (b) within the repository, only `readAggregate` reads aggregate keys; (c) nothing under `backend/src/aggregation/` or the job handler imports or reads `contracts/reference/` (ADR 0034).
  - The unused rater-marker key builder and its prefix are removed from `keys.ts`, and the comment "written by the aggregator, M3" is corrected.
  - DynamoDB Local tests: a scan over more than one page returns every relevant item once; an injected failure on page 2 returns nothing; the replace deletes stale items and is idempotent.
  - The Scan also returns the existing aggregate and ranking items (skipped by no prefix), so the writer can compare. `replaceAggregates` writes only new or changed `AGG#` items (an unchanged one is rewritten only when its run-day stamp is 2 or more days behind), plus the deletes. Ranking items are keyed by the run day, so each night all are new and yesterday's are deleted (a cost bounded by ranked beans x facets); the changed-only rule does not apply to them. A test shows a second run on the same day with the same input writes nothing.
  - `keys.ts` gains the origin ranking facet (`RANK#ORIGIN#<id>`).
  - Origin lookup resolves `ORIGIN_COUNTRY` by the bean's own `vocabulary_version`, so a v1 bean (which has no origin list) silently gets no origin ranking if an operator sets an origin later. The future operator tool must bump the bean's version, or the lookup must resolve against the operator value's version; decide it when the operator tool is planned and pin it with a test.
  - `readAggregate` withholds each optional part (buy-again, each intensity dimension, notes, each recipe histogram) whose own distinct-rater count is below 5, while returning the rest; tests at 4 and 5 for each part, with an item that has 5 overall raters and 1 for a part. It returns "not available" for an item with (UTC day of the read) - (stamp day) > `MAX_AGE_DAYS`, the stamp being the UTC day of the run's single run-time read (tests with an injected now: stamp day D, read on D+3 served, read on D+4 not available). M4 serves only rounded means, spreads and shares, never raw sums or weighted counts.

### M3-T8 Nightly job handler
- status: done (merged; handler tests and the DynamoDB Local suite green in CI)
- built: `backend/src/handlers/nightly-aggregates.ts` (export `handler`, bundle `backend/dist/nightly-aggregates/index.mjs`, so the Lambda handler string for M3-T9 is `index.handler` and `BackendHandler` in `infra/src/functions.ts` needs the name `nightly-aggregates`); tests `backend/test/handlers/nightly-aggregates.test.ts`. Environment: `TABLE_NAME` (region from the Lambda runtime). `createNightlyHandler(deps)` is the testable core.
- decision (duration and share): the wall clock is read once (the run time). Duration and share of the timeout come from `context.getRemainingTimeInMillis()` at start and end (share = used / remaining at start, which is approximately the configured timeout), so M3-T9 needs no timeout environment variable.
- decision (SDK retries): the client is created with `maxAttempts: 10` (`SDK_MAX_ATTEMPTS`) for throttled Scan pages.
- decision (failure line): a failed run also logs one line with fixed keys (`status: FAILED`, `stage` scan, rebuild or write, the error class name, never its message) and rethrows.
- owner: backend-engineer
- depends: M3-T7
- implements: ADR 0035; docs/05-system-design.md, Components (Jobs)
- acceptance:
  - `backend/src/handlers/nightly-aggregates.ts` (bundled like the other handlers): scan, then `rebuild`, then `replaceAggregates`. The run time is taken once at the start and passed in (no clock reads in the core).
  - Fail closed: if the scan, the rebuild (including the integer-bound assertion) or the write throws, the handler throws, so the run is reported as failed; when the scan fails, nothing is written (a test counts writes and asserts zero). No partial scan result ever reaches the writer.
  - One structured log line per run with fixed keys only, no user ids and no free text: duration, items scanned, users seen (`users_seen`: the count of distinct users with a brew in the scan, a number only, so the owner can tell when the app passes 100 users, ADR 0035 Addendum 2), brews seen, brews counted, per-reason counts (every contract reason id present, zero included), beans with aggregates, beans ranked, and the share of the timeout used (for the scale trigger). A test fails if the line contains a user id or a bean id, and a test checks `users_seen` on a history with a known number of users (including users whose brews are all rejected, and an empty table giving 0). The numbers go to the log only: no custom CloudWatch metrics (they bill per metric). A failed run is announced by the alarms of M3-T9 (ADR 0035, Addendum 2026-11-27).
  - A dry-run event (`{ "dry_run": true }`) does the scan and the rebuild, logs the same line and writes nothing, so the owner can tune thresholds on dev data (M3-T15) without changing the table.
  - The handler takes no input that selects users or beans (invariant 3 does not apply to it, since it is not a user route, and a test shows an event carrying a user id is ignored).
  - Tests with a fake repository: success, scan failure, rebuild failure, write failure, dry run, an empty table.
  - A test with an injected now using `readAggregate`: last success on day D, a read on D+3 is still served and a read on D+4 is "not available" (the scan failing on the nights between), so a withdrawn or deleted user's ratings stop being served.
  - The log line also has the fixed key `brews_orphaned` (a count of brews of consenting users whose shelf entry was missing in the scan; no ids). An orphan is expected now and then (an interrupted account deletion, a brew moved while the Scan paged) and never fails the run (ADR 0035 point 7 fails only on page errors, exhausted throttles and undecodable items).

### M3-T9 Infra: nightly schedule, permissions, timeout and memory
- status: done (code and tests; the guardrail re-apply was done 2026-11-27; the first dev deploy then refused the schedules, so the scheduler roles' trust policy became account-only, see ADR 0035 Addendum 3 and PR for branch task/M3-T9b-scheduler-trust)
- owner: infra-engineer
- depends: M3-T8
- needs: human (this task adds two narrow statements to `scripts/aws/cupmark-boundary-policy.json`, because the boundary lacked both actions and the roles would be denied at run time: `NightlyAggregatesScan` (`dynamodb:Scan` on `arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/cupmark-*-main` only; the `-main` ending keeps it off index and stream ARNs, since IAM `*` also matches `/`) and `NightlySchedulerInvokesCupmarkFunctions` (`lambda:InvokeFunction` on `function:cupmark-*` of this account and region, for the Scheduler role). Owner steps, before M3-T14: 1. review the diff of `scripts/aws/cupmark-boundary-policy.json`; 2. run `scripts/aws/apply-guardrails.sh` (dry run) and read its output; 3. run `scripts/aws/apply-guardrails.sh --apply` with an admin or SSO identity, not root. Agents never run it. No other file needs a change: the execution policy already allows `scheduler:*`, `cloudwatch:*` and `sns:*` on `cupmark-*`. After the first dev deploy, check that the schedule fires at 02:00 UTC and that `AWS::Scheduler::Schedule` accepted the 15 minute window; when the alarm flag is turned on, check that CloudWatch accepts the 25 hour alarm period)
- implements: ADR 0035; docs/05-system-design.md, Components (Jobs: EventBridge Scheduler); CLAUDE.md invariants 5, 6 and 9
- acceptance:
  - A Lambda `cupmark-<stage>-nightly-aggregates` (names, tags and the log group with retention as the other functions), eu-central-1, no VPC, timeout 300 seconds, memory 512 MB (both are stage constants in `infra/src/config.ts`, with a comment on how M3-T10 chose them), reserved and provisioned concurrency absent, one retry at most.
  - Its role: `dynamodb:Scan` on the table ARN only (no `index/*`, no `stream/*`), `dynamodb:BatchWriteItem` and `dynamodb:PutItem` and `DeleteItem` on the table ARN only, and the log permissions of the existing helper. No other permission, no `*` resource, nothing outside `cupmark-`. The role carries the boundary like the others.
  - An EventBridge Scheduler schedule in the stack's `cupmark-<stage>-jobs` group, once a day at 02:00 UTC, with a flexible time window of 15 minutes, a role that may only `lambda:InvokeFunction` this function, and a dead-letter-free configuration (no new queue; a failed run is visible in the logs and raises the alarm below). The schedule is created disabled on `prod` until the owner enables it (stage flag).
  - Failure alarms (ADR 0035, Addendum 2026-11-27, owner decision; gated by ADR 0035 Addendum 2): a stage flag `failureAlarms: { enabled: boolean }` in `infra/src/config.ts`, default `false` for `dev` and `prod`. When `false` the stack creates no alarm and no topic. When `true`: two CloudWatch alarms per stage and an SNS topic `cupmark-<stage>-alerts`. Alarm 1: `AWS/Lambda` `Errors` for `cupmark-<stage>-nightly-aggregates`, Sum, `>= 1` over a 1-day period. Alarm 2: `Invocations`, Sum, `< 1` over a period of 25 hours (a named stage constant), treat-missing-data `breaching`; on `prod` it exists only while the schedule is enabled (same stage flag). Both alarm actions publish to the topic. Names start with `cupmark-<stage>-`, tagged `project=cupmark`. The topic policy allows only `cloudwatch.amazonaws.com` of this account to `sns:Publish` (conditioned on `cupmark-*` alarm ARNs). The stack creates no `AWS::SNS::Subscription` and holds no email address or phone number (invariant 8); the `AWS::SNS::Subscription` allowance in `infra/src/guards.ts` is removed so a subscription fails the guard.
  - Boundary check: `scripts/aws/cupmark-boundary-policy.json` has no `cloudwatch:*` or `sns:*` action and none is needed (alarms and the topic are created by CloudFormation under `scripts/aws/cupmark-cfn-execution-policy.json`, which already allows `cloudwatch:*` and `sns:*` on `cupmark-*` alarm and topic ARNs only; the job's role never touches them). If the implementer finds the deploy needs an action that neither file allows, they list exactly which (for example `cloudwatch:PutMetricAlarm`, `sns:CreateTopic`, `sns:SetTopicAttributes`, `sns:TagResource`) in the task for the owner to add, as in the Scan note, and do not add one silently.
  - The stack no longer describes the stream as "for the aggregator": the `TableStreamArn` output description and the comment on the table's `stream` property are reworded; the `AWS::Lambda::EventSourceMapping` allowance in `infra/src/guards.ts` is removed or its reason updated, so a stream mapping now fails the guard. The assertion that the stream is enabled stays.
  - Assertion tests: the function's timeout and memory; the exact action list and resource of the role (Scan on the table ARN and nothing on indexes); the schedule expression and target; no event source mapping; no resource type that the forbidden list names; every resource is named `cupmark-` and tagged `project=cupmark`; `cdk synth` succeeds for `dev` and `prod`.
  - Alarm assertion tests, run for both flag states. Flag off: the template has no `AWS::CloudWatch::Alarm` and no `AWS::SNS::Topic`, and the default config of `dev` and `prod` is off. Flag on: both alarms exist with the `cupmark-<stage>-` prefix and the tag; the exact namespace, metric, dimension (the function name), statistic, period (86,400 and the 25-hour constant), threshold, comparison operator and evaluation periods; `TreatMissingData` is `breaching` on the Invocations alarm; both alarm actions are the topic and nothing else; the topic is named `cupmark-<stage>-alerts`; its policy allows only CloudWatch alarms to publish; there is no `AWS::SNS::Subscription` and no endpoint string (no `@`, no phone number) anywhere in the template; apart from the two alarms per stage, no resource with a monthly fee (counted against the forbidden list), and no custom metric. In both states the guard against `AWS::SNS::Subscription` stays.
  - infra/README.md documents the job, the dry-run event, how to disable the schedule, the flag (turn it on in a pull request when `users_seen` or the Cognito console shows more than 100 users), the alarms, and the owner's one-time subscription step.

### M3-T10 Replay and load test of the rebuild
- status: done (#135: the replay tests run in the backend CI job against DynamoDB Local)
- owner: backend-engineer
- follow-up: the code and tests exist (in-memory half run; the DynamoDB Local half and the 60 s budget on a CI runner have not run). Add the CI step to the backend job after the integration step: `Replay and load test (DynamoDB Local)`, env `DYNAMODB_ENDPOINT: http://localhost:8000` and `REQUIRE_DYNAMODB_LOCAL: "1"`, run `npm run test:replay` (about 20 s), together with the docs-rebuild test step, in one small ci.yml change after #122 merges. The task is done when that step has passed in CI.
- depends: M3-T8
- implements: ADR 0035 (scale trigger); docs/05-system-design.md, Non-functional
- acceptance:
  - A seeded generator builds a history of 20,000 brews across 200 users, 300 beans and all methods, including consent flips, edits, deletions, and a fraction of implausible brews for every rule, and loads it into DynamoDB Local.
  - The full job (scan, rebuild, write) finishes within 60 seconds on the CI runner with a Lambda-like heap limit of 512 MB (the stated time budget; the Lambda timeout is 300 seconds, so the margin is at least five times). The limits are named constants, and a test fails above them.
  - Deterministic: two runs on the same history produce byte-identical aggregate and ranking items; a run on a shuffled load order produces the same items.
  - Memory: peak heap during the run stays below the stated bound (measured with `process.memoryUsage`), which is what supports the memory setting of M3-T9.
  - A run that fails halfway (an injected scan error at page 40) leaves the table byte-identical to before.
  - The test reports the scan page count and duration so the owner can extrapolate; the ADR's scale trigger text is updated with the measured numbers, in this same pull request.
  - This test runs in the nightly or on-demand CI job, not on every pull request, if it takes more than 60 seconds; the workflow change is part of this task.

### M3-T11 Weekly export to S3
- status: done (code and tests; the owner's guardrail re-apply and first-run check below are open before the deploy in M3-T14)
- owner: infra-engineer
- depends: M1-T1
- needs: human (the boundary lacked `s3:AbortMultipartUpload` and `s3:PutObjectAcl`, which AWS lists for the caller of an export. This task adds the narrow statement `WeeklyTableExportWrites` for them on `arn:aws:s3:::cupmark-*-backups-*/exports/*` to `scripts/aws/cupmark-boundary-policy.json`. The owner reviews that diff, then runs `scripts/aws/apply-guardrails.sh` (dry run) and `scripts/aws/apply-guardrails.sh --apply` with an admin or SSO identity, not root, before M3-T14; agents never run it. After the first run the owner checks the real key layout under `exports/` (no trailing slash in the prefix) and fixes the restore paths in infra/README.md if needed. The schedule group `cupmark-<stage>-jobs` is created here; M3-T9 must reuse it, not create it again)
- implements: docs/05-system-design.md, Persistence and recovery; unchanged from the earlier plan
- acceptance:
  - A weekly EventBridge Scheduler schedule uses the universal target `ExportTableToPointInTime` (no Lambda) for the stage's table, writing to `cupmark-<stage>-backups-<account>` with a dated prefix, full export, DynamoDB JSON.
  - The schedule's role may only call `dynamodb:ExportTableToPointInTime` on the table ARN and write to the backup bucket's export prefix. No other permissions, nothing outside `cupmark-`.
  - Assertion tests pin the schedule, the target, the role's exact statements, the bucket lifecycle (archive after 30 days, expire after 365 days, already tested) and that no Lambda is added.
  - infra/README.md gives the restore-from-export outline for M5's restore drill.

### M3-T12 Docs: rebuild, withdrawal wording, privacy
- status: done
- owner: planner (docs only; the lead applies it under ADR 0014)
- depends: M3-T1
- implements: ADR 0035; docs/05-system-design.md; docs/07-open-questions.md D1, D2; docs/04-specification.md F4
- acceptance:
  - docs/05: the components diagram and text no longer show a stream-driven aggregator (the nightly job replaces it); Data model drops the rater-marker row and describes the aggregate items as rebuilt nightly; "Aggregation pipeline" is rewritten (scan, filters, weights, cap, plausibility, write, failure rule, staleness, scale trigger); the TTL paragraph no longer says the aggregator ignores TTL deletes and tombstones.
  - docs/07 D1: consent withdrawal removes the user's contributions from the community numbers at the next successful nightly run; re-consent counts all rated brews again; the personal log is untouched. D2: no subtraction; account deletion removes the user's brews and the next run no longer counts them. Both rows cite ADR 0035 and stay "decided by: lead (ADR 0014)".
  - docs/04 F4: every cup counts, one vote per bean per day (weights), at most 10 cups of a bean per day, automatic plausibility rules with the closed reason list, numbers are up to a day old.
  - Privacy wording for M6 (privacy policy, App Privacy answers, companion page): "If you withdraw sharing, your ratings are removed from the community numbers at the next successful nightly update. Your own log is not changed." The M6 scope line in this file gets the same sentence.
  - A grep test or review check: no remaining doc says the aggregator subtracts, "counts only brews whose author had consent at write time", or "one rating per user-bean-day".
  - The doc-grep test excludes `docs/decisions/` (ADR text is history: ADR 0034 says deleted brews "are subtracted (D2)").
  - docs/05 data model lists the sum of squares per criterion, the run-day stamp and the per-part rater counts; docs/05 and docs/04 F4 say give-to-get is decided in M4 from the user's own shelf or brews (no rater marker); docs/06 and the "three small workers" text follow ADR 0035 point 14.
  - docs say rule 6 (bag dose) is skipped when the brew has no `dose_dg` or the shelf entry has no bag size, a known evasion the owner may close later by tuning.
  - docs/05 (Data model, rater marker row) and `.claude/agents/backend-engineer.md` ("Give-to-get checks the `RATER#` item") still mention `RATER#`; fix both.
  - docs/05 documents the nightly log line's extra keys beyond ADR 0035 point 13 (`operation`, `status`, `dry_run`, `items_written`, `items_deleted`) and the failure line (`status: FAILED`, `stage`, `error`).
  - Follow-ups found in review (not done here): `contracts/openapi.yaml` lines ~812-813 and ~1635-1637 still say the aggregator subtracts / counts only brews written while consent was true: reword (contract-keeper) in the next change that touches the iOS path list anyway. `site/index.html:77` is fixed by M2-T53. `scripts/docs-rebuild.test.mjs` is not yet a CI step (`ci.yml` runs each script test explicitly): add the step in the next change to `ci.yml` (it is in the iOS path list).

### M3-T13 Post-deploy checks for the nightly job
- status: done
- owner: infra-engineer
- needs: human (M3-T14 and M3-T15 run it; the owner, after the dev deploy, with their own AWS CLI credentials and no token: `scripts/smoke/post-deploy-checks.sh dev --nightly-only` for the read-only checks, then `scripts/smoke/post-deploy-checks.sh dev --dry-run-job` for the one dry-run invocation; `scripts/smoke/nightly-checks.sh prod` works too, read-only; the dry run is dev only)
- depends: M3-T9
- implements: M1-T7 (`scripts/smoke/post-deploy-checks.sh`); ADR 0035
- acceptance:
  - The nightly checks (`scripts/smoke/nightly-checks.sh <stage>`) run through `scripts/smoke/post-deploy-checks.sh dev --nightly-only` or `--dry-run-job`; they need no token, and the default token run of `post-deploy-checks.sh` is unchanged. They check, read-only: the function exists with the expected timeout, memory and no VPC; the schedule exists in `cupmark-<stage>-jobs`, has the expected expression, window and state; the function's role (its name is compared with `cupmark-<stage>-nightly-aggregates` before any IAM call, so a foreign role is never read) has no `dynamodb:*` and no wildcard resource (`iam get-role-policy`, read-only and scoped to this function's role, reads the inline policy, which is compared with the expected statements; `simulate-principal-policy` is not used); only when the stage's `failureAlarms.enabled` is true: the two alarms exist and their state is readable (`cloudwatch describe-alarms`; `OK` or `INSUFFICIENT_DATA` is reported, `ALARM` fails the check), and the topic `cupmark-<stage>-alerts` exists (`sns get-topic-attributes`; it never lists or reads subscriber endpoints). It invokes nothing and writes nothing.
  - A flag `--dry-run-job` (off by default, used by the owner in M3-T15) invokes the function once with `{ "dry_run": true }`, prints its log line and fails on a function error or on a log line without the fixed keys. It never runs the writing job, and it is allowed on dev only (prod gets the read-only checks).
  - The script's tests (`scripts/nightly-checks.test.mjs`, a stubbed `aws` command) cover the pass and each failure.
  - Follow-up (small `ci.yml` change, by the owner of CI): `scripts/nightly-checks.test.mjs` is not a CI step yet (`ci.yml` runs each script test by name); add it in the same change as the replay test and docs-rebuild test steps.
  - It touches only `cupmark-` resources (invariant 9), and a test fails if it names any other.

### M3-T14 Owner dev deploy of the nightly job
- status: done (owner, 2026-11-27: dev deployed by the pipeline, Deploy run 89; all nightly checks and the dry run passed after the boundary policy was re-applied from an up-to-date checkout; first measure: 26 items scanned, 178 ms, 138 MB of 512 MB)
- owner: human
- needs: human (the owner re-applies the guardrails with the `dynamodb:Scan` change from M3-T9, approves and runs the dev deploy; agents never run `cdk deploy`)
- depends: M3-T9, M3-T11
- implements: M1-T7 (deploy pipeline)
- acceptance:
  - The owner has re-applied `scripts/aws/apply-guardrails.sh` with the updated boundary, and the new stack changes of M3-T9 and M3-T11 appear in the `cdk diff` for `cupmark-dev-core` and no other stack or resource.
  - The owner approves and the deploy to dev succeeds; `scripts/smoke/post-deploy-checks.sh dev` passes.
  - When `failureAlarms.enabled` is on (default off until more than 100 users, ADR 0035 Addendum 2), after the deploy the owner subscribes their own email address to the topic `cupmark-dev-alerts` (AWS console or `aws sns subscribe --protocol email`) and confirms the subscription mail. The address is typed by the owner only and is never written into the repository (invariant 8).
  - The prod stage is not deployed in M3.

### M3-T15 Owner checks the first dev runs and tunes thresholds
- status: todo (owner: after the first dev runs)
- owner: human
- needs: human (the owner runs `scripts/smoke/post-deploy-checks.sh dev --dry-run-job`, reads the per-reason counts and the share of the timeout used, and decides whether to change a bound in `backend/src/aggregation/config.ts`)
- depends: M3-T13, M3-T14
- implements: ADR 0035 (thresholds are tuned from the counts; no review queue)
- acceptance:
  - A dry run on dev completes and logs every reason id; the share of the timeout used is recorded in the task.
  - After the first real scheduled run, the aggregate items exist for beans with data and no bean with fewer than 5 raters is readable through `readAggregate`.
  - A threshold change, if any, is a separate pull request through `backend-engineer` with its tests updated.
  - When the flag is on (or temporarily on dev, if the owner wants to verify early, then turned off again), the owner triggers a test failure once on dev and confirms the alert mail arrives: invoke the function with a payload that makes the handler throw (a test-only event the handler of M3-T8 rejects, if the owner wants the real error path), or put the alarm in ALARM with `aws cloudwatch set-alarm-state --alarm-name cupmark-dev-<errors-alarm> --state-value ALARM --state-reason test` (the alarm returns to `OK` by itself at its next evaluation). The result is recorded in the task.

### M3-T16 Removed: stream aggregator, rater markers, difference-apply
- status: removed (superseded by the nightly rebuild, 2026-11-26)
- reason: the DynamoDB stream mapping and aggregator Lambda trigger, day-slot items, rater-marker maintenance and difference-apply logic are replaced by the nightly rebuild (M3-T5, M3-T7, M3-T8). Nothing is built for them; the earlier plan's ids for these tasks were not in this branch's backlog and are not reused.

### M3-T18 Removed: consent-change handling
- status: removed (superseded by the nightly rebuild, 2026-11-26)
- reason: withdrawal and re-consent are one profile write that the next successful nightly run applies; there is no consent-change task, no subtraction, no per-user recompute and no live-consent read.

## M4 Paid tier

Goal: subscribers see Explore; free users see the give-to-get teaser. Planned 2026-11-30 into M4-T1 to M4-T42 below (the owner's cost decisions come first); the first free tasks are T1 to T9.

### Decisions for the owner (M4 planning, 2026-11-30)

**Answered by the owner on 2026-12-01:** (1) S3 + CloudFront on the default domain; (2) a separate Cognito operator pool, one user, TOTP; (3) audit records in the existing table, kept 24 months, feedback 12 months; (4) rules-only validation first, no model for now (T41's model step is not approved); (5) the community, rankings, subscription and notification routes go into the existing API, pay per request (deploys still need the owner's approval); (6) prices 19.99 / 2.99 (ADR 0039, as ADR 0046); (7) the app-side 30-day trial only, no App Store introductory offer; (8) the anonymous counters and the batcher now, the placement shelf after launch (not in M4). The text of each item below is kept as asked.

Each item likely adds cloud cost or touches a real account, so it is the owner's (CLAUDE.md, "Stop and ask the human"). Estimates are the planner's reasoning at the sizes of docs/06 (hundreds of users), not measured; every figure is an ESTIMATE until the first dev bill. None of these is a fixed monthly fee (invariant 5). The tasks that depend on an answer are marked `blocked` and say which item they wait for. Everything not listed here is free and can be built now.

1. **Admin page hosting.** Recommendation: a static page in a private S3 bucket behind CloudFront with origin access control, on the CloudFront default domain (no Route 53 zone, no custom domain), all resources `cupmark-` prefixed and tagged. Pay per use. Cost: about 0 to 1 EUR a month at one operator (S3 storage in cents, CloudFront within its free monthly allowance). Alternative: serve the page from the API Gateway the app already uses (no extra service, slightly mixes the operator page with the public API). Decides: M4-T33, T38, T39, T40.
2. **Operator login.** Recommendation: a second Cognito user pool `cupmark-<stage>-operator` with exactly one operator user, TOTP multi-factor (no SMS, which costs per message), sign-in separate from the app's users. Cost: 0 EUR at one user (inside the Cognito free allowance; to be checked against the current Cognito price table). Alternative: a group in the app's pool (no new pool, weaker separation). Decides: T33, T38.
3. **Audit store and retention.** Recommendation: audit records and counters as items in the existing on-demand table, audit retention 24 months with a TTL attribute, feedback retention 12 months (ADR 0043 default). Cost: a few cents a month of on-demand writes and storage. Decides: T33, T35, T15.
4. **A small model for bean validation (on demand).** Recommendation: build rules-only validation first (free, deterministic, listed on the admin page) and make the model a later, optional step (T41) that only proposes decisions, runs only when the owner presses a button, and has a per-run item cap. If wanted: a small Claude model on Amazon Bedrock, region eu-central-1 or an EU-only inference profile (invariant 6: the owner confirms an EU profile counts as "no data leaves the EU"), no third-party SDK (the AWS SDK call, invariant 7). Cost: per token only, roughly 1 to 5 EUR for a run over a thousand beans at a small-model price; model access in the AWS console is an owner action. Decides: T41 only; T33 to T40 do not need it.
5. **New aggregate read routes and the notification route.** Recommendation: add them to the existing API (Lambda and API Gateway, pay per request; no provisioned concurrency, no WAF, no NAT). Cost: reads at DynamoDB on-demand prices, cents a month at launch scale; the full estimate is re-run in T17's note against docs/06. Decides: T17, T31 (the deploy).
6. **Prices.** ADR 0039 (owner, 2026-11-29): 19.99 EUR a year and 2.99 EUR a month. docs/08 suggests 29.99 and 3.99. Recommendation: keep ADR 0039 for the launch build (changing a price later is possible in App Store Connect; the code reads no price). No cloud cost; confirm so T30 creates the right products. Decides: T30.
7. **Trial overlap.** ADR 0039's app-side 30-day trial is recommended unchanged (no App Store introductory offer, so no card is asked). Free to build. Confirm only that you do not want the introductory offer as well.
8. **Placements and counters.** Recommendation: build the anonymous counters and the batcher now (cents a month), and plan the placement shelf itself after launch, as docs/08 sequences it ("after at least one region has enough ratings"). Decides: whether a placement shelf belongs in M4 at all (see "Proposed additions").

Total new run cost expected after M4 at launch scale: about 1 to 3 EUR a month (admin hosting, audit and counter writes, extra reads), plus 1 to 5 EUR a run if the optional model is chosen. A subscriber nets about 1.19 EUR a month at 19.99 a year [docs/08, ESTIMATE].

Pull-request batches (at most 3 per PR, contract, store and sync tasks alone): {T1, T4}; {T2}; {T3}; {T5}; {T6, T7}; {T8, T9}; {T10}; {T11, T12}; {T13}; {T14, T15}; {T16, T17}; {T18}; {T19}; {T20}; {T21}; {T22}; {T23, T24}; {T25, T26}; {T27, T28}; {T29}; the human tasks T30 to T32 are not PRs; admin tasks T33 onwards each in their own PR, T35 to T37 may share one.

Plan to follow (owner, 2026-11-27): [docs/08-monetization-strategy.md](../docs/08-monetization-strategy.md). When M4 is planned, the planner reads it first and turns its recommendation into tasks. Before any price, tier or revenue line is built: check the claims marked REPORTED, ESTIMATE or ASSUMPTION, record each decision as an ADR (cost-adding ones go to the owner, ADR 0014), and keep the invariants (StoreKit 2 only, no analytics or ad SDKs, aggregates only with 5 raters, no fixed monthly AWS fee). Open owner-side items from the document: price points (it suggests 29.99 a year and 3.99 a month; docs/03 and issue #39 have 19.99 and 2.99), legal and tax checks.

Owner requests for M4 (2026-11-27), both show the community's numbers to someone who has not rated the bean yet, to know what to expect:
1. **Bag screen** (the "Packung" screen reached by tapping a bag on the shelf): the community markers on the rating sliders (the second marker of M2-T48) and the community averages are shown there **before the user has rated or brewed anything**, not only after. The M2-T48 rule "shown after the user has set their own score, so it does not anchor the rating" needs a decision for the rating form itself (the owner's wish is for the bag screen; whether the rating form keeps the after-own-score rule is open).
2. **Confirm-a-bag screen** (the screen where the user confirms a looked-up or described bean before it goes on the shelf): show the bean's community rating there (overall mean and the number of raters, per the 5-rater rule).
Both read only what `readAggregate` already serves (rounded means and spreads, at least 5 distinct raters per part, up to about a day old); a bean with fewer than 5 raters shows "not enough ratings yet", never a number. Open decisions for M4 planning, taken with docs/08-monetization-strategy.md: (a) are these free or paid? The current M4 scope has free users see the community overall only for beans they rated; showing it before rating is the strongest "what to expect" feature and may be the better paid hook, or the better free hook for the give-to-get loop; (b) does an unverified bean get community numbers (a user-added bean has no operator check); (c) the confirm screen runs before the bean exists on the shelf, so it needs the aggregate read by bean id (a paid or free route, as decided in (a)).

Owner request for M4 (2026-11-29): **roasters and coffee shops near the user, from OpenStreetMap, until the operator's curated roaster catalogue exists.** Roasters within 50 km, coffee shops within 1 km, shown to the user; the user is asked for the location permission. Status: needs the owner's choice among the options below (it changes the privacy policy, the App Privacy answers and the privacy manifest, ADR 0039 and the placements section of docs/08, and it sends a place to a third party). Not built before an ADR.
- **What collides:** the app has never used location (privacy text, companion page); a user's position sent to a third party service (invariant 7 forbids third-party SDKs that send data; an HTTP query is not an SDK, but it is data to a third party and needs the owner's explicit yes); OpenStreetMap is ODbL (attribution, share-alike on a derived database, like Open Food Facts, D5); the public Overpass and Nominatim servers have fair-use limits and are not meant for an app's every user request; place names from OSM are strings that no user typed (response-only display data, like the Open Food Facts name, ADR 0005: allowed, never stored as a user's own string).
- **Options (lead recommends B):**
  - A. The app asks Overpass directly. No backend, no cost, but the user's IP and position go straight to a third party and the public server's limits apply to every user. Not recommended.
  - B. A backend function `cupmark-<stage>-places` (Lambda, pay per use) takes a rounded position (numbers, about 500 m cells computed on the device so the exact position never leaves the phone) and a kind (roaster or coffee shop, a vocabulary id), asks Overpass in Germany (EU) and caches the answer per cell in the existing table with a TTL (a week), so many users share one query. No position is logged or stored beyond the cell key; the response is names, kind and a coordinate, display only; ODbL attribution on the screen. Cost: a few cents a month at the sizes of docs/06, no fixed fee; the public server's fair use is respected by the cache; if it ever is not enough, a self-hosted extract is an ADR with a cost estimate (invariant 5).
  - C. Apple's MapKit (a first-party framework, `MKLocalSearch` with point-of-interest categories): no backend, no cost, no ODbL, the position goes to Apple as for every map app, but it is not OpenStreetMap and the results are Apple's.
- **Both radii are settings (owner, 2026-11-29):** Settings has two pick lists, the roaster radius (default 50 km) and the coffee shop radius (default 1 km). No typed number (invariant 1): closed lists of ids in the vocabulary (a new published vocabulary version, never an edit of one; contract-keeper first), for example roasters 10, 25, 50, 100 km and coffee shops 250 m, 500 m, 1, 2 km; the choice is stored on the device and is a request parameter only as a vocabulary id. The largest values are the cap of the query size and the cache cell design in option B, so they are limited on purpose; the owner can ask for more steps.
- **Always:** the permission "when in use" only, asked when the user opens the nearby screen (never at launch); no background location; the screen works with the permission denied (an explanation, no nagging); the privacy policy, the App Privacy answers and the privacy manifest say what is collected; a coffee shop within 1 km and a roaster within 50 km as the owner asked; the list never affects a rating or a ranking and is not a placement (docs/08) unless the owner decides so.
- **Decisions:** all taken: option C, free tier, radii in Settings. Nothing is sent to a Cupmark server.
- **Owner decision, updated (2026-11-29, later): option C (MapKit); the nearby list is part of the FREE tier** (it costs nothing: no backend, no data of ours). This replaces the earlier "paid, with the first month free" in this entry: points (4) and (5) below no longer apply (no paywall, no entitlement, no dependency on M4), so it can be built now as task M2-T73. Earlier text, kept for the limits:  Consequences and limits found by the lead: (1) no backend, no cloud cost, no OSM licence terms, no position leaves the phone for a Cupmark server; the App Privacy answers stay "location not collected" if the position is used only on the device for the search (the lawyer and the manifest check confirm); `NSLocationWhenInUseUsageDescription` is a required string in the Info.plist. (2) MapKit has a cafe category (`MKPointOfInterestCategory.cafe`) but no roaster category: roasters need a natural-language search ("coffee roaster", a fixed app-side phrase per language, not typed by the user) and its quality in a 50 km region must be tried on a device before the task is accepted; a search returns a limited number of results (about 25) and Apple may throttle an app; so a 50 km list can be thin and the radius setting may reach less than promised. (3) Apple's terms limit storing map data: results are shown, never stored or cached, and never sent to the Cupmark backend (so no place is ever in the API: invariant 1). (4) The paywall is enforced on the device only, because the data comes from Apple: the entitlement (subscribed, or the first-month trial from the backend, ADR 0039) is read from StoreKit and the account; a determined user could bypass it, which is accepted for a list of public places. (5) It can only ship together with the paid tier (M4: StoreKit, the trial); it is built after M4's entitlement exists, not before. (6) UI tests cannot use a real position: the search and the location are behind a protocol with a fixed fake in tests; the owner's device check judges the real results.

Note, to explore at M4 planning (owner, 2026-11-27): agent-driven ways to engage (1) the places where potential users meet (coffee communities, forums, social groups, events, home-brewing and specialty-coffee spaces) and (2) roasters (the supply side of the bean catalogue and a possible revenue line). Explore means a research task first, not a build: what agents could do, which channels exist, what is allowed by each platform's rules and by the invariants (no third-party SDKs, no data leaves the EU, nothing posted or sent in the owner's name without the owner's approval), and what it would cost. The result is a short document and, if worthwhile, tasks.

Scope: StoreKit 2 purchase and restore, transaction verification, App Store Server Notifications route, entitlement on the profile, paid API routes, Explore screens (bean page, method breakdown, top recipes, rankings), paywall; the community mean and number of raters per dimension appear next to the user's own averages on the shelf entry screen of M2-T44, labelled as the bean's community numbers and as a second marker on the rating sliders of M2-T48 (shown after the user has set their own score, so it does not anchor the rating) (free users see the community overall only for beans they rated, the rest is paid); the privacy manifest gains a purchase-history entry when StoreKit 2 lands (from the review of #84).

Owner request for M4 (2026-11-30): **an admin interface to manage and administer the service**, a small web page, with most of the work automated and every automated step visible.
- **Scope (owner: all of it):** (1) placements (premium local roasters and shops, affiliate popular roasts; docs/08, ADR 0039); (2) subscriptions and trials (entitlements, trial status, refunds, App Store state); (3) users and data requests (account lookup, deletion and export requests, consent withdrawal); (4) aggregates and moderation (plausibility thresholds, hidden or blocked beans, nightly rebuild status and health).
- **Automation first:** most user requests (deletion, export, consent withdrawal) are handled automatically, without a person in the loop; the page shows them, it does not gate them. The validation of beans (and similar checks) is done by a small AI model that the owner can start on demand (not running all the time), with its decisions listed on the page.
- **Transparency (owner):** every automated process leaves an audit record the admin page shows: what ran, on what, the decision and the reason id, when, and which model or rule version made it; nothing is decided silently, and the owner can override a decision. The records hold ids only (invariant 1: no free text), and no user content leaves the EU.
- **Form (owner): a small web page.** Only the owner can open it (login through the existing Cognito setup or a separate operator pool, to be decided in the ADR); read operations first, writes with a confirmation and an audit record.
- **Decisions the planner and the lead must settle before building (ADR first):** hosting (S3 and CloudFront or API Gateway only, pay-per-use, every resource `cupmark-` prefixed and tagged `project=cupmark`, no new Route 53 zone, no touching DerSchweigert; the page's address is the CloudFront default domain unless the owner supplies a record); the operator login and its separation from the app's users; which small model and how it is started on demand (cost per run, an on-demand endpoint or a batch job, region eu-central-1, no third-party SDK that sends data, invariant 7); what the model may decide alone and what it only proposes; the retention of the audit records. **This adds cloud cost (hosting, the model's runs, the audit store): the owner approves the cost before anything is built or deployed** (CLAUDE.md, "Stop and ask the human").

Owner request for M4 (2026-11-30, later): **(a) monitor the clicks on affiliate and placed entries (stores, roasters, popular roasts), and (b) a way for users to give feedback and wishes in the app.** Decided in ADR 0043: (a) anonymous counters per placement id and day (shown, tapped, opened in store), one id-only batched write from the app, one line in the consent text, no third-party SDK; per-user counts only if the owner asks (opt-in, new privacy answers). (b) typed feedback is allowed as the one exception to invariant 1 (the owner: the text is not shown to other users): one screen, one write-only API field with a length limit, topic and satisfaction as pick lists, rate limit, retention (default 12 months), part of the user's export and deleted with the account, readable by the owner on the admin page. Tasks for the planner: contract (routes, vocabulary ids, the marked free-text field and its lint rule), `scripts/check-no-free-text.sh` allowing the typed-text control in the feedback file only, backend (write-only routes, rate limit, retention, export, deletion), the iOS feedback screen and placement event batching, privacy and consent texts and App Privacy answers (feedback text, linked to the account), admin page views for counters and feedback. No fixed monthly fee; on-demand writes only.

Owner request for M4 (2026-11-30, third): **private notes in the paid tier.** Users may type notes, for themselves only, on a recipe, a brew or a location; the notes are shared with no one and stay on the local machine. Decided in ADR 0044: a second exception to invariant 1 (the note editor, a `TextEditor` in `ios/Cupmark/Notes/`), notes in the local store only (a new schema version, no sync field, no API, not in the CSV export), at most 2,000 characters, one note per recipe, brew or place (a place is kept only by the identifier Apple allows to store, never its name or address); deleted by "Remove local data" and account deletion, kept on sign-out; an expired subscription keeps reading and deleting but not adding or editing; paid-tier entitlement checked on the device (M4). Tasks for the planner: the entitlement, the store model and migration with tests (stronger model), the editor and note rows on the recipe, brew and place screens, the check-script allowance for the two named files, the privacy and companion texts, deletion tests. No cloud cost, no contract change, no backend work. Confirmed by the owner (2026-11-30): "location" means a roaster or coffee shop (of the nearby list, M2-T73).

### M4-T1 ADR: the paid tier design
- status: done
- owner: planner (the lead writes it under ADR 0014; no item in it adds cloud cost, those are the owner decisions above)
- depends: none
- implements: docs/08-monetization-strategy.md; ADR 0039; docs/04-specification.md F4; docs/05-system-design.md, Subscriptions
- acceptance:
  - One ADR (`docs/decisions/0046-...`) records: the entitlement states (`trial`, `subscribed`, `expired`, `free`) and how each is computed (server time only; `subscribed` from a verified transaction, `trial` while account age < 30 days, ADR 0039); the free and paid matrix of ADR 0039 and docs/08 (free: log, export, give-to-get overall for beans the user rated; paid: community numbers for every bean, per-criterion markers, method breakdown, rankings, reference ranges, notes); that a lapsed subscriber loses paid features only and nothing free.
  - It answers the open points of the owner requests of 2026-11-27: (a) the bag screen and confirm screen are paid (ADR 0039 point 2), free users see the give-to-get teaser; (b) whether a user-added (unverified) bean gets community numbers (recommendation: yes, labelled "not verified", the 5-rater rule is the only gate); (c) the confirm screen reads by bean id through the same route; and whether the rating form keeps "markers only after the user set their own score" (recommendation: keep it on the rating form, show them at once on the bag screen).
  - It records the give-to-get rule: one rated brew of the bean in the user's own log (derived on the server from the user's own shelf and brews, never a client claim, never tied to consent) plus 5 distinct raters.
  - It states that paid reads go only through `readAggregate` (invariant 4), return rounded means, spreads and shares only (never sums or counts), and what a paid response says for "not enough ratings yet" and for a withheld part.
  - It records the subscription flow without a third-party SDK (invariant 7): the app sends the signed transaction; the backend verifies the JWS chain against Apple's root certificate with the platform crypto library; notifications version 2 on an unauthenticated route that accepts only payloads with a valid signature; replay and ordering rules (notification uuid and `signedDate`, newest wins); sandbox and production environments are separate values.
  - It lists alternatives rejected (a third-party subscription service; Family Sharing at launch; lifetime and tip jar, later) and the revisit points.
  - No code, no contract change in this task.

### M4-T2 Contract: entitlement and subscription routes
- status: needs-mac-verification (2026-12-01: contract 0.10.0, backend and generated Swift done and checked on Linux; the Swift generated file and `APITypesTests` need a macOS run)
- owner: contract-keeper
- depends: M4-T1
- implements: ADR 0046 (T1); docs/05-system-design.md, Subscriptions
- acceptance:
  - `contracts/openapi.yaml`: `Profile` gains a read-only `entitlement` object (`state` enum `trial`, `subscribed`, `expired`, `free`; `trial_ends_on` and `expires_on` as `date` format, optional); `PUT /profile` ignores it (a test: the request schema has no entitlement field, so a client cannot set it; invariant 3 and ADR 0046).
  - `POST /subscription/transactions` (authenticated; body: the signed transaction as one string with a `pattern` for the compact JWS form and a `maxLength`; response: the new `entitlement`). `POST /apple/notifications` (no authentication, security `[]` like `/health`; body: the signed payload with the same `pattern` and `maxLength`; 200 with an empty body). Error responses use the existing error schema; a bad signature is 400 and never echoes the input.
  - The API lint passes with no new exception: the signed strings are bounded by pattern and length, not free text; a test lists them as the only new string fields.
  - Backend and Swift types regenerate; `npm run check:generated` and the iOS generator check pass; `scripts/check-no-free-text.sh` passes.
  - Stands alone (contract).
  - Note (2026-12-01): added the 409 for an original transaction owned by another account on `POST /subscription/transactions` (ADR 0046 point 7; the bullets above omit it). Other points the bullets did not say: `PUT /profile` takes the new `ProfileInput` and `Profile` carries the optional `entitlement` (also with `subscription`: product, expiry, source, environment); the closed lists are `x-api-enum` lists in `contracts/lib/openapi.mjs`, not a vocabulary version (ADR 0049); the lint gained the notification route as a second unauthenticated route (ADR 0049), so "no new exception" holds only for free text; the routes are contract only until M4-T10 and M4-T17.

### M4-T3 Contract: community and Explore read routes
- status: needs-mac-verification (2026-12-01: contract 0.11.0, backend and generated Swift done and checked on Linux; the Swift generated file and `APITypesTests` need a macOS run)
- owner: contract-keeper
- depends: M4-T1, M4-T2
- implements: docs/04-specification.md F4 (bean page, method breakdown, rankings); ADR 0035; ADR 0046
- acceptance:
  - `GET /beans/{bean_id}/community`: per criterion the rounded mean and spread, the overall mean, the rater count, the buy-again share, the intensity means (became per-level shares, ADR 0049 addendum), the most-picked flavour notes (ids) and the per-method overall (the method breakdown); every optional part is optional in the schema because it can be withheld (below 5 raters for that part). A bean with fewer than 5 raters returns a typed "not enough ratings" body with no number.
  - `GET /rankings`: query parameters are vocabulary ids only (origin country, process, roast level, method, price band); response items hold a bean id and the overall mean, in rank order, paged by the existing cursor.
  - Numbers are decimals with `minimum` and `maximum`, never counts or sums of a criterion; a test fails if any response schema has a property named `sum`, `count`, `weighted_count` or `sum_squares` (rater count excepted by name).
  - Responses carry an `entitlement_required` error (403) for a free user, except the overall for a bean the user rated (give-to-get), which returns only the overall and the rater count.
  - Generated types updated; lint, `check-no-free-text.sh` pass. Stands alone (contract).
  - Note (2026-12-01): the typed answers need no `oneOf` (the generators reject it): `Community` is one object with a required `status` (`x-api-enum: community_status`: `ok`, `overall_only`, `not_enough_ratings`, `not_available`) and optional parts. Rater count is `raters` (5 to 10,000,000), served only with numbers. Means have no `multipleOf` (one-decimal rounding is the server's). `findAggregateCounters` in `contracts/lib/openapi.mjs` is the forbidden-name test and runs in `checkOpenApi`. The rankings page has a `status` (`ok` or `not_available`) so a stale ranking is not an empty list. 403 `entitlement_required` is a bodiless response, like every error. The routes are contract only (`CONTRACT_ONLY_PATHS`, `CONTRACT_ONLY`) until M4-T11 and M4-T12 (backend) and M4-T17 (infra).

### M4-T4 ADR: top recipes from the community
- status: done (2026-12-01: docs/decisions/0047-top-recipes-from-the-community.md; the quarter is computed per bean and method in the nightly rebuild on `overall`, stored as a separate `AGG#TOP#<method>` item of bucket counts, needs 20 raters in the method and 5 per part, range = middle half of the top group from bucket edges; no new resource and no fixed fee)
- owner: planner (the lead writes it under ADR 0014)
- depends: M4-T1
- implements: docs/04-specification.md F4 (Top recipes, deferred to M4); ADR 0035 point 14
- acceptance:
  - An ADR settles the design the specification defers: M3 keeps bucket counts of recipe parameters over all counted cups, which cannot give the parameter ranges of the top-scoring quarter. The ADR chooses how the nightly rebuild also keeps buckets for high-scoring cups (for example a second histogram per parameter for cups at or above a fixed overall threshold, in vocabulary-defined buckets), the weights (the daily one-vote weight of ADR 0035), ties, the minimum number of distinct raters for the part (5, per part), the shape of the answer (a range from bucket edges, never a single user's value), and the extra storage and compute of the rebuild (expected: a few more items per bean, no new resource).
  - It states how this interacts with the reference ranges (ADR 0034): reference ranges per method come from published recipes and are shown labelled "reference" until the community range for that method and bean exists, then both are labelled; they never mix.
  - No code. If the design needs a new vocabulary or aggregate item shape, T5 and T13 carry it.

### M4-T5 Contract: top recipes route and aggregate item shape
- status: needs-mac-verification
- owner: contract-keeper
- depends: M4-T3, M4-T4
- implements: ADR 0047 (T4); docs/04-specification.md F4 (Top recipes); `contracts/README.md` (aggregate item shapes)
- acceptance:
  - `GET /beans/{bean_id}/recipes/top?method=<id>`: ranges (low and high from bucket edges) for ratio, temperature, grind and time, each optional because each is its own part with its own rater minimum; "not enough ratings" typed body like T3.
  - `contracts/README.md` documents the new `AGG#TOP#<method>` item (ADR 0047 point 6: `run_day`, `weight_denominator`, `raters`, `histograms`, `raters_by_part.histograms`, `cut_overall`; integers only) and the bucket definitions stay in `contracts/` (invariant 2; ADR 0047 reuses `aggregation/v1/histogram_buckets.json`, so no new aggregation version); a test checks that every bucket edge is exact in binary floating point or scaled integers (ADR 0004).
  - The response has a typed `status` (`ok`, `not_enough_ratings`, `not_available`), parts with optional `low` and `high` in the bucket file's scaled integer unit (an outer edge of a set is omitted, ADR 0047 point 7), 403 `entitlement_required` for a free user with no give-to-get exception, and no property named `sum`, `count`, `weighted_count`, `sum_squares` or `cut_overall`.
  - Lint, generation checks and `check-no-free-text.sh` pass. Stands alone (contract).
- note: done on Linux (openapi 0.12.0, `x-api-enum: top_recipes_status`, `cut_overall` forbidden name, README `AGG#TOP#<method>`, backend and Swift types regenerated). Needs a Mac run: the client method `APIClient.getBeanTopRecipes(_:method:)`, its `Route` entry in `APIClientTests` and the type and decode tests in `APITypesTests` are written (on Linux, not compiled); the `ios` job compiles them first. The response carries no rater count (decided here, see contracts/README.md).

### M4-T6 Contract: vocabulary v5 (feedback topics and counter events), feedback and counter routes, free-text marker
- status: needs-mac-verification
- owner: contract-keeper
- depends: M4-T1
- implements: ADR 0043; CLAUDE.md invariant 1
- acceptance:
  - A new vocabulary version v5 is added and locked (v1 to v4 untouched): `feedback_topics` (`wish`, `problem`, `praise`, `other`), `feedback_satisfaction` (1 to 5, optional), `placement_events` (`shown`, `tapped`, `opened_in_store`); labels in en and de; the lists are in the API only as ids; `VocabularyVersion.maximum` is 5 and the backend accepts versions 1 to 5 (the deploy order note of M2-T73a applies: backend before app).
  - `POST /feedback` (authenticated, write-only): body `topic`, optional `satisfaction`, `app_version` (a pattern), and `message` with `maxLength` 1000 and the marker `x-free-text: feedback`. `POST /placement_events` (authenticated or not as ADR 0046 decides; recommendation: authenticated to allow a rate limit, the user id is not stored): a list of at most 20 items of `placement_id` (pattern) and `event` (enum). No response schema returns a message.
  - The API lint (`contracts/bin/lint-openapi.mjs`) accepts a free string only with `x-free-text: feedback` and only in that one request field; it fails if the marked field appears in any response schema, in the export schema of another user's data, or if a second field carries the marker (tests for each).
  - Must keep the `feedback_topics` and `placement_events` ids identical to `contracts/audit/v1/audit.json` (a mirror test exists), or drop them from the audit lists in `audit/v2`.
  - Generated types updated (backend and Swift); `check-no-free-text.sh` still passes (the iOS allowance is T7). Stands alone (contract).
- note: done on Linux; the Swift (generated files, the two `APIClient` methods and the test samples) first compiles on the macOS run. The route is `/placement_events`, not `/placement-events`: the lint allows only snake_case path segments (like `/label_photos`). Both requests carry the required `vocabulary_version` (every request with vocabulary values does, and the lists exist from v5), so T14 and T16 reject a version below 5 through `conformsToVocabulary`. `feedback_topics` and `placement_events` stay in `audit/v1/audit.json` as a mirror (`checkMirroredLists` plus a vocabulary test). The Xcode project bundles `v5`, and the reference recipe and taste sets are re-stamped `vocabulary_version` 5 (the app tests need them equal to the bundled version). Deploy order (M2-T73a): backend before app. `POST /feedback` answers 204 with no body. Contract 0.13.0 (minor, not breaking).

### M4-T7 Check script: typed text only in the two named files
- status: done
- owner: contract-keeper
- depends: M4-T6
- implements: ADR 0043, ADR 0044; CLAUDE.md invariant 1 (already names both exceptions)
- acceptance:
  - `scripts/check-no-free-text.sh` allows a typed-text control (`TextEditor`, `TextField`) only in exactly `ios/Cupmark/Feedback/FeedbackScreen.swift` and `ios/Cupmark/Notes/NoteEditor.swift`; it fails for any other file and for a second control type or a search field in those two files; the exception paths are listed in one place in the script.
  - A node test (next to `scripts/*.test.mjs`) builds a temporary iOS tree and checks: a `TextEditor` in each allowed file passes, in any other file fails, `.searchable(` fails everywhere, a `SecureField` in an allowed file fails.
  - No iOS code is added by this task (the two files come with T19 and T27).
- note: done on Linux. The allowed paths are the array `allowed_text_files` in `scripts/check-no-free-text.sh`; in those two files only `TextEditor` and `TextField` are tolerated. `CHECK_NO_FREE_TEXT_ROOT` overrides the repo root (used by `scripts/check-no-free-text.test.mjs`). No iOS code added.

### M4-T8 Backend: entitlement computation and paid-route guard
- status: done
- owner: backend-engineer
- depends: M4-T2
- implements: ADR 0046, ADR 0039; docs/05-system-design.md, Subscriptions ("Paid endpoints read the entitlement from the profile on each call")
- acceptance:
  - A pure function computes the entitlement from the profile's stored subscription fields, the account creation time and an injected `now`: `trial` while `now - created < 30 days` (tests at 29 days 23 h, 30 days, a clock before creation), `subscribed` while an expiry is in the future, `expired` after a lapsed subscription, otherwise `free`; subscribed wins over trial. The creation time is server-set once on the first profile write and never accepted from a request; if the account already has no stored creation time, the first write after deploy sets it from the identity pool's value or the first profile write time (decision recorded in the task note).
  - `GET /profile` returns the computed `entitlement`; `PUT /profile` keeps the subscription fields (an update that does not overwrite them; a test with a profile that has an active subscription).
  - A guard (`requirePaid(userId, now)`) returns 403 `entitlement_required` with no data for `expired` and `free`; the user id comes from the token (invariant 3; a test that a body or query user id is ignored).
  - Account deletion removes the subscription fields (existing deletion test extended).
  - `npm test` in `backend/`, lint and `check:generated` pass.
- note (done): `backend/src/entitlement/entitlement.ts` (pure `computeEntitlement(input, now)`), `backend/src/api/paid.ts` (`requirePaid(store, user, now)`, 403 with no body, log code `entitlement_required`), `Repository.getProfileRecord`, the router's `now` dependency. The subscription record is the profile item's `subscription` attribute (the contract's Subscription plus an optional `revoked_at`; the grace period is folded into `expires_at`), which M4-T10 writes. Creation time: the existing `createdAt = if_not_exists(createdAt, :now)` of the first `PUT /profile` (server time, never from a request); an item without one has no trial clock (reads `free` or `expired`), and the first write sets it; the identity pool's sign-up date is not used (ADR 0046). A clock before the creation time reads as `trial`, never beyond creation plus 30 days. No paid route exists yet, so the guard is tested directly; M4-T3/T10 routes must call it.
- note: no cloud cost; reads a value the profile read already returns. Found in the M4-T2 review: `SyncEngine.resolvedProfile` (`ios/Cupmark/Sync/SyncEngine.swift`, near line 1016) builds an `API.Profile` without an entitlement and the onboarding code compares it with the server's profile (`resolved == server`); once the backend returns `entitlement` that is never true and onboarding sends a redundant PUT. The iOS entitlement task (M4-T18) must compare locale and consent only and move `APIClient.putProfile` to `API.ProfileInput`.

### M4-T9 Backend: Apple signed-data verification (no SDK)
- status: done (2026-12-02: the owner supplied the Apple Root CA - G3 certificate and fingerprint, issue #236; the fail-closed gap is closed)
- owner: backend-engineer
- depends: M4-T1
- implements: ADR 0046; docs/05-system-design.md, Subscriptions; CLAUDE.md invariants 7 and 8
- acceptance:
  - A pure module verifies an App Store signed transaction or notification (JWS, ES256) with `node:crypto` only: it checks the `x5c` chain up to Apple's root certificate (the public Apple Root CA G3 certificate is embedded as a test-and-runtime constant with its SHA-256 fingerprint checked; no secret), the signature, the leaf's Apple marker extensions, the `bundleId` equal to `app.cupmark.Cupmark`, and the `environment` (`Sandbox` or `Production`) against the stage's configured value.
  - Tests use a throwaway chain generated in the test (root, intermediate, leaf) and sign payloads with it: a valid one passes; a wrong root, an expired leaf, a tampered payload, an `alg` other than ES256, `alg: none`, a missing chain, a wrong bundle id and a wrong environment each fail with a typed error that carries nothing of the input.
  - It decodes the fields the backend needs (original transaction id, product id, expires date, revocation date, type and subtype, notification uuid, signed date) into a typed object with zod; unknown fields are ignored; no field is logged.
  - No new dependency (no third-party SDK); the licence check passes.
- note: implemented in `backend/src/apple/signed-data.ts` (`verifyTransaction`, `verifyNotification`, `verifyRenewalInfo`) with tests (throwaway chain, every check mutation-tested). Blocked only on owner input (human issue #236): BOTH the bytes of the public Apple Root CA G3 certificate (AppleRootCA-G3.cer from https://www.apple.com/certificateauthority/, `base64 -w0`, into `APPLE_ROOT_CA_G3_DER_BASE64`) AND its SHA-256 fingerprint (into `APPLE_ROOT_CA_G3_SHA256`, copied from Apple's published value; no recalled value is kept) must be supplied and checked there. Until then verification fails closed (`root_not_configured`). Then add tests for `wrong_root` and for the embedded bytes hashing to the fingerprint. The marker OIDs (leaf 1.2.840.113635.100.6.11.1, intermediate 1.2.840.113635.100.6.2.1) match Apple's App Store Server Library (reviewer-confirmed).
- note (2026-12-02, owner input wired in): `APPLE_ROOT_CA_G3_DER_BASE64` and `APPLE_ROOT_CA_G3_SHA256` (63343abf...e9179, recomputed with openssl and shasum from the owner's AppleRootCA-G3.cer and equal to the value the lead checked against macOS's system roots) are set. Tests: the embedded bytes hash to the fingerprint and are a self-signed `CN=Apple Root CA - G3`; a throwaway chain checked against the embedded root gives `wrong_root`; a root is accepted by its own fingerprint and refused (`root_not_configured`) with a wrong or empty one. Not confirmed by the owner on issue #236: the two marker OIDs against Apple's documentation (the reviewer confirmed them against Apple's library).
- note for M4-T10: (1) certificate validity is checked at the injected `now`; Apple's library checks at `signedDate`; T10 must decide deliberately (an old cached StoreKit JWS fails after a leaf rotation). (2) zod-validate that the request body is a string before calling. (3) After a valid signature, map `wrong_bundle_id`, `wrong_environment` and `bad_payload` (summary notifications have no `data`) to 200 with no write; every other code to 400. (4) `signedTransactionInfo` and `signedRenewalInfo` returned by `verifyNotification` are UNVERIFIED: run `verifyTransaction` / `verifyRenewalInfo` on them before trusting anything. (5) Renewal info has no bundle id in Apple's payload: it relies on chain, signature and environment; the bundle check comes from the transaction.

### M4-T10 Backend: subscription routes
- status: done
- owner: backend-engineer
- depends: M4-T2, M4-T8, M4-T9
- implements: ADR 0046; docs/05-system-design.md, Subscriptions
- acceptance:
  - `POST /subscription/transactions`: verifies the signed transaction (T9), maps the product id to a plan from a stage configuration value (the product ids are owner-chosen in T30; a placeholder is used until then), writes `subscription` (plan, expiry, original transaction id, environment) on the caller's profile and returns the computed entitlement. A transaction of another environment, an unknown product id or an already revoked one is 400 or 409 with no change. An original transaction id already tied to another user is 409 (one subscription, one account).
  - `POST /apple/notifications`: unauthenticated, accepts only a payload that verifies (T9); finds the profile by the original transaction id (an index item written by the route above); applies renewal, expiry, refund and revoke by `signedDate` (an older notification never overwrites a newer state, tested with out-of-order and duplicate uuids); an unknown transaction is 200 with no write (so Apple stops retrying) and no data in the log; a bad signature is 400.
  - A consumed-notification marker with a TTL makes replays no-ops.
  - `npm test` passes with the fixtures of T9; no real Apple call is made.
- note: the notification URL is registered in App Store Connect by the owner after the dev deploy (T30, T31).
- note (done, 2026-12-01): `backend/src/api/subscription.ts` (both handlers, `environmentsFromEnv`, `productsFromEnv`), `backend/src/repository/subscription-repository.ts` (`claimSubscription`, `applyNotification`), key builders in `keys.ts`, the router's public route list (`PUBLIC_ROUTES`: the notification route never reads the authorizer) and `Repository.deleteUserPartition` (deletes the Apple owner items first, each conditional on naming the account). Decisions: (1) a revoked transaction, an unknown product, another environment, a signedDate more than 5 minutes ahead and a caller without a profile item are 400 (the contract has no other status; the profile is needed for the trial clock and the update never creates one); (2) after a valid signature `wrong_bundle_id`, `wrong_environment` and `bad_payload`, an unknown product, a non-subscription type, no expiry, an inner environment unlike the envelope's, a renewal info of another transaction and a uuid that is not a uuid are 200 with no write, everything else that fails is 400 (T9's note 3); (3) certificate validity is checked at the server's time, not the payload's signedDate (T9's note 1): an old cached StoreKit JWS fails once the leaf rotated, and the app posts the current transaction at every launch; (4) ordering is Apple's `signedDate` (the notification's own for a notification), strictly later wins, in a read plus a conditional write, so a race is retried by the router and ends stale; (5) the Apple product ids and the environments are stage settings (`SUBSCRIPTION_PRODUCTS`, `APPLE_ENVIRONMENTS`, defaults: placeholders, Sandbox only); infra must pass them (M4-T17, M4-T30); (6) no per-user rate limit on the two routes (the contract lists 429; none is implemented, the unauthenticated route checks the signature before any table access; throttling, if wanted, is an infra setting for M4-T17). Tests use a generated chain (`backend/test/apple/chain.ts`, shared with T9) and an in-memory table that evaluates the condition expressions (`backend/test/repository/condition-table.ts`); the pinned Apple root is still empty, so production verification fails closed until human issue #236 is done.
- note (review follow-ups, 2026-12-01): the app route keeps the later expiry of the same original transaction (grace period) and applies a revoked transaction for an id the caller owns; the notification path compares the renewal info's environment with the envelope's; ADR 0046 has an addendum with the status mappings. For later tasks: M4-T17 must pass `APPLE_ENVIRONMENTS` and `SUBSCRIPTION_PRODUCTS` to the API function and its stage throttle must cover `POST /subscription/transactions` as well as `POST /apple/notifications`; run a DynamoDB Local pass of `SubscriptionRepository` (`npm run test:integration`, a test to add) before the first deploy; follow-up: include the subscription record in `GET /export` (GDPR access); the contract description of `POST /subscription/transactions` should later mention the 400 for a caller without a profile.

### M4-T11 Backend: community read for one bean, with give-to-get
- status: done
- owner: backend-engineer
- depends: M4-T3, M4-T8
- implements: docs/04-specification.md F4 (bean page, give-to-get); ADR 0035 (single read path); ADR 0046; CLAUDE.md invariant 4
- acceptance:
  - `GET /beans/{bean_id}/community` calls `readAggregate` only (a test fails if the handler imports the table layer for aggregate keys). Output is rounded (one decimal) means and spreads, shares and note ids; never a sum, count or weighted count.
  - Boundaries: a bean with 4 distinct raters returns the "not enough ratings" body with no number; 5 returns the overall; each optional part is withheld below 5 raters for that part (tests at 4 and 5 per part, with 5 overall raters and 1 for a part); an item older than `MAX_AGE_DAYS` is "not available".
  - Entitled users (trial or subscribed) get everything the item allows. A free user gets the overall mean and rater count only when the user has at least one rated, not removed brew of that bean in their own log (derived server side from the user's own shelf and brews; a client claim is not read; consent is not read); otherwise 403 `entitlement_required`. Tests: free and rated, free and unrated, free and only an unrated brew, expired, trial.
  - An unverified bean follows the ADR 0046 answer; the response says whether the bean is verified (a boolean).
  - The 404 for an unknown bean and the "not enough ratings" body have the same timing-insensitive shape as other routes (no oracle on how many raters a bean has below the threshold).
  - `CorruptItemError` maps to a generic 500 that carries nothing about the bean (note of M3-T7).
  - Note (2026-12-01, from M4-T3): the response is `Community` (contract 0.11.0): intensities are per-level shares (`IntensityShares`, keys from `intensity_levels`), not means; the 404 is checked before the entitlement. A test pins the exact key set of the body per status (`ok`, `overall_only`, `not_enough_ratings`, `not_available`), so no field can leak below the threshold (invariant 4 guard). A bean page reads up to 12 `AGG#METHOD` items besides `AGG#ALL`: update docs/05 and the cost line of ADR 0046 (point 7, "Cost") in this task.
- note (2026-12-01, done): `src/api/community.ts`, wired in the router and `handlers/api.ts` (an `AggregateRepository` on the same client); give-to-get is `Repository.hasRatedBrewOfBean` (a COUNT Query of the caller's own `BREW#` items, filter on `beanId` and a rating). The method breakdown (`methods`, each method withheld below 5 raters of that method, best first) is in this response already, so M4-T12 only needs the rankings route. Tests: `test/api/community.test.ts` (key set per status, 4/5 boundaries overall and per part and per method, MAX_AGE_DAYS, the entitlement and give-to-get matrix, 404 before the entitlement, no oracle, CorruptItemError 500, structural import check), `test/integration/community.test.ts` (DynamoDB Local, CI only). Not reachable through API Gateway until M4-T17 adds the route.

### M4-T12 Backend: method breakdown and rankings
- status: done (backend tests only; 2026-12-01: `src/api/rankings.ts`, `AggregateRepository.readRanking` and `src/repository/ranking-read.ts`, wired in the router; tests `test/api/rankings.test.ts`, the fake table gained Query; docs/05 and the cost line of ADR 0046 updated. Not reachable through API Gateway until M4-T17 adds the route)
- owner: backend-engineer
- depends: M4-T3, M4-T8, M4-T11
- implements: docs/04-specification.md F4 (method breakdown, rankings); ADR 0035 point (ranking items)
- acceptance:
  - The method breakdown is part of T11's response (per-method overall, each method withheld below 5 raters for that method). `GET /rankings` reads the precomputed ranking items through the one read path, entitled users only; free and expired users get 403 `entitlement_required`.
  - Facets: origin by country, process, roast level (only operator-verified beans for these three, as F4), method, price band; every facet value is a vocabulary id and an unknown id is 400. Paging uses the existing cursor; a bean below 5 raters is never listed.
  - Tests with 4 and 5 raters at each facet, an empty facet, paging across the cursor, a stale item (not listed).
  - Note (2026-12-01, from M4-T3): at most one filter per request, more than one is 400 (the nightly rebuild stores one ranked list per single facet, `backend/src/aggregation/rebuild/types.ts` `RankFacet`); no filter reads `RANK#ALL`. `RankingItem.overall` is the bean's all-methods overall (`AGG#ALL`), for the price band and method facets too, and the order follows the stored list; no rebuild change. Blend, other and unknown origin and other and unknown process or roast level return an empty `ok` page (ADR 0035 point 14). `RankingPage.status` is `ok` or `not_available` (a stale list). A page reads up to 100 aggregates: update docs/05 and the cost line of ADR 0046 here.

### M4-T13 Backend: top recipes (rebuild extension and route)
- status: done
- owner: backend-engineer
- depends: M4-T5, M4-T11
- implements: ADR 0047 (T4); docs/04-specification.md F4 (Top recipes); ADR 0035
- acceptance:
  - The nightly rebuild also builds the high-score histograms of ADR 0047 under the same plausibility rules, weights and fail-closed arithmetic; the oracle fixture and property tests of M3-T6 are extended (the extension agrees with a straightforward reference implementation on the same fixtures).
  - `GET /beans/{bean_id}/recipes/top` serves ranges from bucket edges through `readAggregate` only; each parameter is a part with its own 5-rater minimum (tests at 4 and 5); entitled users only (give-to-get does not cover recipes).
  - Old aggregate items without the new parts still read (a part missing is withheld, not an error); the rebuild's runtime stays inside the budget of M3-T10 (replay test on the load fixture; the result is noted).
  - Stands alone (changes the aggregate store shape).
  - Review notes of M4-T5 (2026-12-01): the omitted outer edges follow the general rule of `contracts/README.md` (every outer edge of a bucket set is omitted: ratio from 0 and to 3001, grind from 2 and to 21, temperature from 80 and to 101, time from 1 and to 172801), pinned in tests, not the shorter list in ADR 0047 point 7. ADR 0047 says a single user never sets an edge, but ADR 0035 gives one vote per user per day, so one user with many days can hold most of a 5-rater part: limit each user to one vote inside the top group (a test with one user on many days) or soften the ADR wording. The docs/04 F4 and docs/05 (`AGG#TOP#` item) updates are part of this task.
- note: a deployed rebuild change takes effect at the next successful nightly run; the owner deploys in T31.
- result: replay on the M3-T10 load fixture (19,599 brews, 20,765 items scanned), re-measured after the one-vote cap: first run about 1.4 s (1.05 to 1.4 s over runs; 1.3 s before the change), share_of_timeout 0.005, peak heap 145.8 MB (146.6 MB first measure), top_items=12, second run on the same day wrote 0.

### M4-T14 Backend: feedback route, write-only, rate limited
- status: done (backend branch task/m4-t14-feedback-route: route, repository write with the atomic daily counter, tests; the 429 carries `retry-after` in whole seconds to the next UTC midnight (the contract's 429 does not declare the header yet: M4-T43); `FEEDBACK_DAILY_LIMIT` env; infra route and env are M4-T17, export and deletion are M4-T15)
- owner: backend-engineer
- depends: M4-T6
- implements: ADR 0043; docs/05-system-design.md
- acceptance:
  - `POST /feedback` stores one item per message under the user (user id from the token), with a server timestamp, the app version, the topic id, the optional satisfaction and the message; the message is length-checked (1 to 1,000 characters, trimmed; control characters other than newline refused; 400 otherwise) and never logged (a test over the logger's captured output).
  - No route returns a message to a user; no aggregate, ranking or placement reads feedback items (a test greps the repository layer: only the admin read of T36 and the user's export read them).
  - Rate limit per user per day (default 5, a stage configuration value; the 6th is 429 with a retry-after in whole days, tested with an injected clock across the UTC day boundary); the counter is an atomic conditional write, so two parallel requests cannot pass the limit.
    - Note (review, 2026-12-01): 'retry-after in whole days' became whole seconds to the next UTC midnight, the standard HTTP unit (RFC 9110).
  - A TTL attribute (retention, default 12 months from the timestamp) is set on each item (the deletion itself is T15 and infra T17).
  - No device id is stored.

### M4-T15 Backend: feedback in the export, deletion and retention
- status: done (backend branch task/m4-t15-feedback-export-retention: the export's `feedback` rows with the contract's message quoting and reverse rule, the TTL-aware read, deletion and retention tests, the DynamoDB Local scenario in `backend/test/integration/feedback.test.ts` (needs a run with DynamoDB Local); docs 04 and 05)
- owner: backend-engineer
- depends: M4-T14
- implements: ADR 0043 (export, deletion, retention); ADR 0017
- acceptance:
  - The user's CSV export includes the user's own feedback (timestamp, topic, satisfaction, message) as its own file or section, escaped like other text so a leading `=`, `+`, `-` or `@` cannot run as a spreadsheet formula (tests); other users' feedback never appears.
  - Account deletion deletes the user's feedback items and the rate-limit counters (tests extend the deletion test; a failure part way is retried, as ADR 0017); the deletion log still holds no message.
  - Retention: items past the retention are removed by the table's TTL; a test checks that every feedback item written has the TTL attribute and that the read paths ignore an item whose TTL has passed but which is not yet physically removed.
  - Docs: docs/05 and docs/04 list the new data and routes.
  - Note (review of T14): add a DynamoDB Local scenario for `createFeedback` (limit, TTL attribute, deletion) when extending the deletion integration test.
  - Note (2026-12-01): done so far: deletion tests (API-level, with a failure part way and a retry; the deletion log holds no message), the DynamoDB Local scenario (`backend/test/integration/feedback.test.ts`, not run here: no DynamoDB Local) and the TTL tests. The export part and the read paths that ignore an expired item wait on a contract task (feedback item type, columns created_at/topic/satisfaction/message, `x-free-text: feedback` marker for the user's own export, CSV quoting including newlines, formula-prefix neutralisation) that contract-keeper does after PR #251 merges. Status stays todo.
  - Note (contract part landed, contract 0.16.0, branch task/m4-t43-feedback-contract): `x-csv-item-types` now ends with `feedback` and `x-csv-columns` with `created_at`, `topic`, `satisfaction`, `message`; `EXPORT_CSV_*` are regenerated and `rowsByType` in `backend/src/api/export.ts` has a placeholder `feedback: () => []` for T15 to fill (and the structural test of `test/repository/feedback.test.ts` now allows `api/export.ts` to name feedback). Rows sorted by ascending `created_at`; the app version is not exported. Quoting is stated in the `/export` description and contracts/README.md: only `message` is quoted for content: first character `=`, `+`, `-` or `@` gets a single quote `'` in front, then `"` is doubled, then the value is enclosed in double quotes; LF stays inside; rows end with CRLF; the exporter must also lift the "no value contains a quote, comma, CR or LF" assumption for that column only. The ORACLE in `backend/test/api/export.test.ts` already lists the four feedback columns.

### M4-T16 Backend: anonymous placement counters
- status: done (backend tests only; unit and handler tests, no DynamoDB Local run)
- owner: backend-engineer
- depends: M4-T6
- implements: ADR 0043 (placement counters)
- acceptance:
  - `POST /placement_events` adds the counts of a batch to one item per placement id and UTC day with an atomic add (tests: two parallel batches sum correctly); the item holds the placement id, the day and one counter per event id and nothing else: no user id, no device id, no time finer than the day (a test asserts the stored attribute names).
  - A batch over 20 items, an unknown event id or a malformed placement id is 400; a placement id the operator has not registered is accepted silently with no write (so a client cannot create items); the registry is read from one configuration item (the admin page's placement view, T36, edits it later).
  - A per-user daily cap on events is enforced without storing the user in the counter item (the cap counter is a separate, TTL-limited item keyed by user and day, deleted with the account); tests at the cap.
  - Counter items are deleted after the retention in ADR 0046 (default 24 months) by TTL.
  - Nothing returns counters to an app user; only the admin read (T36) does.
  - Note (review): the registry item `CONFIG#PLACEMENTS` / `META` holds `placementIds: string[]` for now; T36/T37 must migrate the reader (`Repository.registeredPlacementIds`) to ADR 0048's richer shape (id, kind, region, active flag) and drop inactive ids. A DynamoDB Local scenario for the counters (parallel batches sum, cap at the limit, like T15's) is not written yet; add it with T15's or T36's integration tests.

### M4-T17 Infra: routes, permissions and TTL for the M4 backend
- status: done (2026-12-01: infra only, nothing deployed; M4-T31 is the owner's)
- owner: infra-engineer
- depends: M4-T10, M4-T11, M4-T12, M4-T14, M4-T16
- implements: docs/05-system-design.md; CLAUDE.md invariants 5 and 9
- acceptance:
  - The CDK app wires the new routes to the API function (or new `cupmark-` prefixed functions with the same boundary), `/apple/notifications` with no authorizer and a throttle, the others with the Cognito authorizer; the Lambda role gets only the actions the new code needs (table items, the stage's parameter for the environment value); the TTL attribute is enabled on the existing table if it is not yet (no cost).
  - `npm test` in `infra/` (assertions on the template: no resource from the invariant 5 list, no provisioned concurrency, every resource named `cupmark-` and tagged `project=cupmark`, no `fromLookup`) and `cdk synth` pass.
  - A short cost note in the task: the new routes are pay per request; the estimate of docs/06 is re-run for the paid reads and the result is written in the PR.
  - Nothing is deployed by this task (T31 is the owner's).
  - Note (2026-12-01, from M4-T3): the community and rankings routes (M4-T11, M4-T12) leave `CONTRACT_ONLY` in `infra/test/api.test.ts` here; the cost note counts up to 13 aggregate reads per bean page and up to 100 per ranking page.
  - Note (2026-12-01, done): `infra/src/routes.ts` has the seven new routes; `POST /apple/notifications` is the only new route with no authorizer (`UNAUTHENTICATED_ROUTES`) and has its own route throttle (`NOTIFICATION_THROTTLE`: dev 2/5, prod 5/10 per second and burst, in `api.ts`); `POST /subscription/transactions` and the rest stay under the stage default throttle (pinned by a test). `CONTRACT_ONLY` in `infra/test/api.test.ts` is empty. All seven routes go to the one `cupmark-<stage>-api` function, so the role needed no new action: the repository uses GetItem, Query, PutItem, UpdateItem, DeleteItem, ConditionCheckItem, BatchWriteItem and (via TransactWriteItems) the per-item ones, all already in `API_TABLE_ACTIONS`; the Scan stays the nightly function's only. No new parameter is read. Environment: `APPLE_ENVIRONMENTS` fixed per stage in `STAGE_SETTINGS` (dev `Sandbox`, prod `Sandbox,Production`); `SUBSCRIPTION_PRODUCTS`, `PLACEMENT_DAILY_CAP`, `FEEDBACK_DAILY_LIMIT` only from the optional context keys `cupmark:subscriptionProducts`, `cupmark:placementDailyCap`, `cupmark:feedbackDailyLimit` (validated, the synth fails on a bad value; absent means the backend default, which for the products are the placeholder ids until M4-T30). The TTL attribute `expires_at` was already enabled on the table (M1). Cost: the new routes are pay per request, no fixed fee; docs/06 re-run for the paid reads (up to 13 aggregate reads a bean page, up to 100 a ranking page): about 2 USD a month more at 50,000 users (0.6 to 1.2 USD of read units doubled for large items, plus under 0.5 USD API Gateway and Lambda), under 0.5 USD at 10,000; the docs/06 DynamoDB line and total are updated. Owner (M4-T31): pass the products context key in the deploy workflow once the App Store products exist.

### M4-T18 iOS: entitlement on the device
- status: done
- owner: ios-engineer
- depends: M4-T2
- implements: ADR 0046, ADR 0044 (entitlement checked on the device); docs/05-system-design.md, Subscriptions
- acceptance:
  - An `Entitlement` value (trial, subscribed, expired, free, with trial end and expiry dates) and an `EntitlementProvider` protocol with two implementations: the real one reads `GET /profile`'s `entitlement` (server time, so a changed device clock cannot extend a trial) and caches the last answer with its fetch time; a fixed fake for tests and UI tests. Offline: the cached value is used; an expired cached value past its own expiry date counts as the lesser state (a test with an injected clock), never a more generous one.
  - The "can add or edit paid content" rule (trial or subscribed) and the "can read or delete what exists" rule (always) are two separate functions with tests for all four states; features ask the functions, not the state.
  - No store or sync change; no network call except the existing profile read; nothing is stored beyond the cached value in the app's defaults.
  - A 403 from the paid routes (`entitlement_required`, M4-T3) gets its own `APIError` case instead of `unexpectedStatus(403)`: update `APIError(status:)`, every exhaustive switch over `APIError` (`isRetryable`, `LookupModel`, `SyncEngine`, `ExportModel`) and the tests that pin 403 (the documented-status table in `APIClientTests` and the test that asserts `APIError(status: 403)`).
  - Mac: the `ios` job. `needs-mac-verification` until it passes.
- note (done, 2026-12-01): `ios/Cupmark/Entitlement/`: `Entitlement` (the contract's state, `trialEndsOn`, `expiresOn`; a profile without one is `free`) with `canAddOrEditPaidContent()` and `canReadOrDeleteExistingContent()`, and `asOf(_:)` for a cached value on a later UTC day (lesser state only); `EntitlementProvider` with `ServerEntitlementProvider` (reads `APIClient.getProfile` only, keeps the answer, its fetch time and account under one `UserDefaults` key, offline and on a failed read uses the cache, 404 is `free`, the device day is never before the fetch day) and `FixedEntitlementProvider` (unit tests; UI-test launches with `-CupmarkUITestEntitlement <state>`). `APIError.entitlementRequired` for 403: `APIError(status:)`, `isRetryable`, `LookupModel`, `SyncEngine.mayHaveActed` (false), `ExportModel` (unavailable) and `APIClientTests` updated. The M4-T8 review point: `SyncEngine` compares the merged profile with the server's by locale and consent only (`API.Profile.input`), the `Puller` likewise, and `APIClient.putProfile` takes `API.ProfileInput`; two `OnboardingTests` pin it. The temporary `T107 TILES` / `T107 TAP` prints are removed. No screen uses the provider yet (T19 onwards) and nothing calls `forget()` yet. Written on Linux; the `ios` job has not run.

### M4-T19 iOS: private notes, store and migration
- status: done
- owner: ios-engineer (the stronger model, as store tasks are)
- depends: M2-T73b, M4-T18
- implements: ADR 0044; ADR 0027 addendum; docs/04-specification.md
- acceptance:
  - A new local schema version (the next after the current one; a migration test from the previous version with data in it) adds a `PrivateNote` model: kind (recipe, brew or place), the subject's key (a recipe or brew local id, or the place's `MKMapItem.Identifier` raw value), the text (at most 2,000 characters, enforced in the model; longer input is refused, never truncated silently), created and updated times. It has no sync fields, no `SyncState`, and is not referenced by the outbox, the puller or any API type (a test fails if `PrivateNote` appears in the sync, Networking or Export sources).
  - One note per subject (a second write updates it; tested for each kind). A place stores the identifier only: a test asserts that no property holds a name, address or coordinate.
  - "Remove local data" and account deletion delete all notes; sign-out keeps them (three tests). Deleting a brew or recipe deletes its note. An expired state reads and deletes but does not add or edit (uses T18's two functions; test).
  - The CSV export (server side) and the sync payloads contain no note (a test over a built export request and the outbox).
  - Mac: the `ios` job. Stands alone (store).
- note (done, 2026-12-01): schema version 8 (`CupmarkSchemaV8`, lightweight stage from 7) adds `PrivateNote` (`Store/PrivateNoteModel.swift`: kind, subject key, text, created and updated; setters private to the file; `make`/`replaceText` refuse over 2,000 characters and blank text; `PlaceIdentifier` keeps only an identifier-shaped raw value) and `Store/AccountStore+PrivateNotes.swift` (one note per subject, add/edit through `canAddOrEditPaidContent()`, read/delete through `canReadOrDeleteExistingContent()`). The user's delete of a brew or recipe and every removal by sync (`deleteFromDevice`, now also for recipes in the pull and a discarded sync issue) remove its note. Tests: `PrivateNoteTests`, `PrivateNoteIsolationTests` (source check, outbox and sync requests, export request), `StoreMigrationTests` (V7 with data to V8), `AccountDeletionTests` (deletion removes, sign-out keeps), `FailedWriteTests`, `AccountStoreTests`; the source check also runs on Linux in `scripts/ios-scripts.test.mjs`. M4-T18's cached entitlement is now forgotten at every sign-out (`AuthModel`) and in account deletion's cleanup (`AccountLocalData.removeCaches`), with tests. ADR 0044 addendum. Written on Linux; the macOS `ios` job passed (PR #261).

### M4-T20 iOS: note editor and note rows
- status: done
- owner: ios-engineer
- depends: M4-T7, M4-T19
- implements: ADR 0044; docs/04-specification.md
- acceptance:
  - `ios/Cupmark/Notes/NoteEditor.swift` holds the only `TextEditor` of the notes feature (T7's allowance); a note row sits on the recipe screen, the brew screen and the place screen of M2-T73b, on a card, showing the note or "Add a note"; the text is shown as typed, everything else through the catalogue (en and de, orphaned keys removed).
  - Limit 2,000 characters with a visible counter; Save and Delete with a confirmation for delete; for an expired subscription the row reads and deletes but the add and edit actions are replaced by the existing upgrade entry point (T22) (a unit test of the model for the four entitlement states).
  - Accessibility: 44-point targets, VoiceOver label and value for the row and the counter, Dynamic Type, theme colours, keyboard dismissal; a UI test adds, edits and deletes a note with the fake entitlement.
  - The settings text says the notes follow the device backup and are never sent anywhere (one sentence, en and de).
  - `scripts/check-no-free-text.sh` passes; Mac: the `ios` job.
- note (written on Linux, 2026-12-01; the Swift is first compiled and run by the `ios` job): `Notes/` holds `NoteEditor` (the only `TextEditor`), `NoteRow` (`NoteRowSection`), `NoteRowModel`, `NoteRules` (`NoteActions`, `NoteDraft`, `PlaceNoteSubject`) and `PlaceSheet`. The place screen of M2-T73b did not exist (a tile opened Apple Maps), so a tile with a `MKMapItem` identifier opens a small sheet with "Open in Apple Maps" and the note row only when the user may write notes or the place already has a note (`PlaceNoteSubject.opensSheet`); otherwise, on iOS 17, or without an identifier, the tap opens Apple Maps as before (`NearbyPlace.mapItemIdentifier`, iOS 18 and later; the tile's hint says which). This changes M2-T73b's owner-specified tap and is recorded in an ADR 0044 addendum; DEVICE CHECK for the owner: confirm the sheet (a `human` issue is needed once the batch is merged). The brew screen is `RatingScreen` (the saved brew). `ServerEntitlementProvider` is now made in `ShelfRoot` (kept per account) and fed by the pull's own profile (`PullReport.entitlement`, no extra `GET /profile`); a new user's first pull finds no profile, so one `refresh()` runs when onboarding's profile is saved; the rows follow `ServerEntitlementProvider.didChangeNotification`. TODO M4-T22: T22's upgrade entry point does not exist, so for an expired or free user the add and edit actions are replaced by a plain line, `note-upgrade`, with nothing to tap; M4-T22 must turn it into the entry that opens the paywall (`NoteRow.swift`, `NoteEditor.swift`). Tests: `NoteRowModelTests`, `NoteEditorUITests`; the marble list in `scripts/ios-scripts.test.mjs` names the two new screens.

### M4-T21 iOS: StoreKit 2 purchase layer
- status: done (merged 2026-12-02 in #265 and #268; the `ios` job ran the `StoreKitTest` suite on iOS 18.6, the first transaction read is slow once per simulator and the prime step absorbs it; real products wait for M4-T30)
- owner: ios-engineer
- depends: M4-T10, M4-T18
- implements: docs/05-system-design.md, Subscriptions; CLAUDE.md invariant 7
- acceptance:
  - A `SubscriptionStore` behind a protocol: loads the two products by id (configuration values; a local `.storekit` file defines test products for the simulator and tests), purchase, restore (`AppStore.sync`), `Transaction.updates` listener started at launch, finishes a transaction only after the API accepted it (`POST /subscription/transactions` with the signed transaction string); a failed send is retried at next launch and never lost (a test with a failing client).
  - Verification result `unverified` from StoreKit is never treated as paid; a pending (ask to buy) purchase leaves the state unchanged; a user cancel is silent.
  - Only Apple's `StoreKit` framework is added: no third-party package (the licence and dependency checks pass; the privacy manifest entry for purchase history is T29).
  - Unit tests with `StoreKitTest` (or the protocol's fake where `StoreKitTest` is not available to the runner): purchase, renewal, expiry, refund through `Transaction.updates`, restore.
  - Real products need App Store Connect (T30); until then only the local test configuration works. Mac: the `ios` job.

### M4-T22 iOS: paywall, trial banner and the subscription settings
- status: done
- owner: ios-engineer
- depends: M4-T21
- implements: ADR 0039 (trial, honest wording); docs/08 (paywall placement: contextual, never at onboarding, never in the logging flow)
- acceptance:
  - A paywall sheet shows both plans with the prices from StoreKit (never hard-coded), the renewal and cancellation terms, Restore Purchases, a link to the terms and to the privacy policy (the pages themselves are T29), and "Not now"; it is opened only from a paid feature's locked state (never at launch or onboarding, a UI test).
  - A trial banner shows the days left from the server entitlement; near the end (last 5 days) it offers the choice between staying free and subscribing; after the trial a free user sees the give-to-get teaser (T23) and the locked states, never a number.
  - Settings gains a "Subscription" row: state, expiry, "Manage subscription" (`AppStore.showManageSubscriptions` or the `itms-apps` link), restore.
  - All strings through the catalogue (en and de); VoiceOver, Dynamic Type, 44-point targets; no analytics or purchase event is sent anywhere but the transaction to the API.
  - From M4-T20: the note row and the note editor show a plain, untappable line (`note-upgrade`, `Notes/NoteRow.swift`, `Notes/NoteEditor.swift`) where an expired or free user would add or edit a note; replace it with the entry that opens this paywall, and extend `NoteEditorUITests` (the free and expired test) to tap it. The entry must not open the paywall from the rating screen's `.afterBrew` mode (the logging flow, docs/08: never in the logging flow); there the plain line may stay as text.
  - Mac: the `ios` job.
- note (2026-12-02): `Subscription/` gains `PaywallSheet` and `PaywallModel`, `PaywallAccess` and `UpgradeEntry`, `TrialBannerSection` and `TrialChoice`, `SubscriptionSettingsSection` and `SubscriptionRowModel`, and `LegalLinks` (`CUPMARK_TERMS_URL` and `CUPMARK_PRIVACY_URL`, empty until M4-T29); see ios/README.md. The paywall states coverage only as the sentence "at least 5 raters"; docs/08's coverage as a number belongs to M4-T23 or M4-T25. The trial banner's "Subscribe" in the last 5 days is the one entry to the paywall besides a locked state, a stretch of "opened only from a paid feature's locked state" that the trial banner bullet asks for; it is not a precedent for more entry points. No UI test covers the trial banner yet (follow-up; `TrialBannerState` is unit-tested). The locked-note UI tests use the launch routes `note-row-later` and `note-row-after-brew` (the rating's note row with each mode's access), because on iOS 27.2 the row below the rating's sliders was not reliably reachable by scrolling. Five existing UI tests fail on a clean main on iOS 27.2 (issue #275), unchanged by this task.
- **Device bug, fixed 2026-12-02 (branch task/m4-t22-settings-state-fix):** on the owner's phone Settings > Abo > Status said "Kostenlos" for a subscribed account (server entitlement was subscribed). Cause, proven by a UI test that failed on the old wiring: `ShelfRoot` injected `\.entitlementProvider` inside the root `NavigationStack`, and screens pushed with `.navigationDestination` (Settings, the rating opened from the brew list, the recipe screen, photo-viewer links) get the stack's environment, so they read nil = free; the note rows and the paywall's situation line on those screens were wrong too. The UI tests hid it because the test root injected a fixed provider above the stack. Fix: `RootView` makes the account's provider (or takes the UI-test override `entitlementProviderOverride`) and injects it above the stack; `ShelfRoot` only feeds it. Test: `PaywallUITests.testSettingsOpenedFromTheShelfShowsTheAccountsEntitlement`. The M4-T20 note "`ServerEntitlementProvider` is now made in `ShelfRoot`" is superseded by this.

### M4-T23 iOS: community numbers next to the user's own averages
- status: done (2026-12-02: two Opus reviews and a Sonnet review of the rebase approved; local Mac run on iOS 27.2: unit tests green, lighter UI suite 79 tests, 75 passed, the 4 failures are known-red tests of issue #275; community UI tests 8 of 8; the real dev route was not exercised, only the fake client: check on the phone)
- owner: ios-engineer
- depends: M4-T11, M4-T18, M4-T22, M2-T44, M2-T48
- implements: docs/04-specification.md ("My brews of this coffee", "Averages in context"); ADR 0046; the M3 note "M4 reads, M3 never serves"
- acceptance:
  - The optional community value of the row model (mean and number of raters) is filled from `GET /beans/{bean_id}/community` and shown as "This bean, all raters" next to the user's "This bag" value; it stays hidden while nil. The numbers are for the bean, the user's own are for the bag (labelled so, en and de).
  - Entitled users see every criterion the server returned; a free user sees the overall only for a bean they rated (give-to-get, T11) and the locked state with the paywall entry otherwise; "not enough ratings yet" shows for a bean under 5 raters, never a number.
  - The second marker on the rating sliders appears only after the user has set that slider (the M2-T48 rule, kept by ADR 0046), with its own VoiceOver text ("Community average 7.4 of 10, from 12 raters").
  - Offline or a failed read: the community values stay hidden, the screen still works; a successful read is cached for the session only (nothing community is stored in the local store).
  - Tests: row model for nil, free, entitled, withheld part, 4-rater body; UI test with a fixed fake client; Mac: the `ios` job.
- note (2026-12-02, written and run on the Mac, not yet reviewed): `Community/` holds `CommunityState` (what a 200 answer or a failed read lets a screen show: numbers, `not_enough_ratings`, locked on 403, hidden otherwise; a body with fewer than 5 raters or a mean off the scale shows nothing; a user the device does not know to be entitled gets the overall only), `CommunityLoader` (one read per bean, the 200 answers kept in memory for the session, keyed by bean and by whether the device may read paid content; nothing stored; made per account by `RootView` above the navigation stack, `\.communityLoader`) and `CommunityModel` (per screen). `CoffeeAverages.withCommunity` fills the existing `CoffeeAverageRow.community` slot; the shelf entry screen's rows show "This bag" for the user's value and "This bean, all raters: 7.4 (raters: 12)" under it, with one VoiceOver element; the rating's `RatingFormModel.setCommunityValues` slot is filled after the read (the ring still appears only after the slider is set, M2-T48), read as "Community average 7.4 of 10, from 12 raters". Locked: a button to the paywall on the shelf entry screen (`UpgradeEntry(.allowed)`), plain text on the rating in `.afterBrew`. UI-test support: `-CupmarkUITestCommunity full|overall-only|not-enough|forbidden`. Tests: `CommunityNumbersTests`, `CommunityNumbersUITests`. Not in this task: the bag screen without brews and the confirm screen (T24), the "not verified" label.
- note (2026-12-02, review round 1, `changes-required`): in `.afterBrew` a locked read now shows nothing at all (no line, no button; the logging flow has no purchase prompt and rating the bean unlocks the overall), the button stays for `.later` (new UI launch `rating-later`); the locked wording is a give-to-get line ("Rate a brew of this bean to see the community's overall, or subscribe for all criteria."); the rating screen reloads on `ServerEntitlementProvider.didChangeNotification`; `RootView` drops the loader and its cache when signed out (`CommunityLoaderCache.reset()`, unit test); German spoken text "Community-Durchschnitt 7,4 von 10, bei 12 Bewertenden".

### M4-T24 iOS: community rating on the bag screen and the confirm screen
- status: done (2026-12-06: reviewer approved; full local run with all UI tests passed (166 of 166, unit tests included) at 2151cd7; merged once ci-ok is green; the owner's phone check is open, #310)
- owner: ios-engineer
- depends: M4-T23
- implements: owner requests of 2026-11-27 (1) and (2); ADR 0039 point 2; ADR 0046
- acceptance:
  - The bag screen shows the community markers and averages before the user has rated or brewed anything, for entitled users; free users see the give-to-get teaser (rate a brew of this bean to see the overall).
  - The confirm-a-bag screen shows the bean's community overall mean and number of raters by bean id before the bean is on the shelf (entitled users); a bean with fewer than 5 raters says "not enough ratings yet"; an unverified bean is labelled as ADR 0046 decides.
  - The rating form keeps the after-own-score rule for its markers.
  - Nothing community is written to the local store or the outbox; tests for entitled, free, trial, expired, 4 and 5 raters, offline; Mac: the `ios` job.
- note (2026-12-06, ios-engineer, branch `task/m2-t141-reference-and-community`): built. The bag screen reads the bean's community for a stored bag (its server bean id) and for a catalogue confirm (the looked-up bean id) through the existing session-cached `CommunityLoader`; nothing goes to the store or the outbox (a script test now fails if `Community/` or `Explore/` mentions the store, SwiftData, the outbox, UserDefaults or files). Bag screen: `CommunityOverallLine` under the score at the top ("Community average 3.7 of 5, from 12 raters", `bag-community-overall`), and in "My brews of this coffee" before any rated brew a community row per criterion (ring marker on the bar, `community-average-row`) with the caption "This coffee, all raters (raters: 12)"; once there are own brews each own bar now also carries a ring at the community mean (new in this task, `AverageBar(community:)`, docs/04 F3), beside the community mean and raters next to each value. Confirm screen (catalogue hit, `ShelfEntryEditorScreen` in add mode; Open Food Facts hit, `OpenFoodFactsConfirmView`): `CommunityConfirmSection` after the characteristics, with the overall and raters, or "not enough ratings yet", or the give-to-get teaser. An unverified bean (ADR 0046) carries "Not verified" (`community-not-verified`) and VoiceOver adds ", not verified". The rating form keeps its after-own-score rule (untouched; `CommunityNumbersUITests` still pass). Decisions (lead's, ADR 0014): the free teaser on the confirm screen is plain text, not a paywall entry, because adding a bag is logging (`PaywallAccess.notInLoggingFlow`); on the bag screen it stays the existing button inside "My brews of this coffee"; an Open Food Facts hit has no catalogue bean yet, so an entitled user sees "not enough ratings yet" without a request and a free user the teaser. Tests: `CommunityBeforeRatingTests` (entitled, free, trial, expired, 4 and 5 raters, overall-only, offline, unverified, no catalogue bean) and `CommunityBeforeRatingUITests` (8: bag without brews entitled, free, not enough; confirm entitled, free teaser, not enough, Open Food Facts hit, offline), with `CommunityNumbersUITests`, run on iPhone 18 Pro (iOS 27.2); `CommunityBeforeRatingUITests` also on `cupmark-se`. Taps unchanged. Owner, on the phone: the line at the top of a bag you have not brewed yet, the rows in "My brews of this coffee", the confirm screen after a scan, and the "Not verified" wording.

### M4-T25 iOS: Explore, the bean page, the method breakdown and rankings
- status: done (2026-12-06: reviewer approved; full local run with all UI tests passed (166 of 166, unit tests included) at 2151cd7; merged once ci-ok is green; the owner's phone check is open, #310; no test ran against real server data, the Explore audit only reports (shared header contrast, text size))
- owner: ios-engineer
- depends: M4-T12, M4-T22, M4-T23
- implements: docs/04-specification.md F4
- acceptance:
  - An Explore entry (paid) with: the bean page (rater count, mean and spread per criterion, most-picked flavour notes, buy-again share, each shown only if the server returned it), the method breakdown, and rankings with the facet pickers built from the vocabulary (origin country, process, roast level, method, price band; no typed search).
  - Each part the server withheld is simply absent, with one line "Shown when at least 5 people rated" for the whole screen; the number of rated brews or raters is the server's, never computed on the device.
  - A free or expired user sees the locked state with the paywall entry and, where F4 allows, the give-to-get overall.
  - A ranking never reorders or marks a placement; no placement code exists in this task.
  - Strings in en and de, VoiceOver ("Rank 1, Ethiopia Guji, overall 8.4"), Dynamic Type, 44-point targets; a UI test with the fake client; Mac: the `ios` job.
- note (2026-12-06, ios-engineer, branch `task/m2-t141-reference-and-community`): built in `ios/Cupmark/Explore/`. `ExploreReading` (rankings, community, bean; `APIClient` conforms, tests use a fake) feeds `ExploreRankingsModel` and `ExploreBeanModel`; both keep their answers in memory only (the script test from M4-T24 fails if `Explore/` mentions the store, SwiftData, the outbox, UserDefaults or files; `ExploreCoffee.list` reads the shelf from `Shelf/`). Explore is a row in Settings under Statistics (`settings-explore`), open to everyone (lead's decision, ADR 0046 addendum: the shelf stays free of paid entries; revisit when the paid tier launches). Rankings: facet "Ranked by" (all coffees, origin, process, roast level, method, price band) and one value picker from the vocabulary; origin uses the A to Z pick list (new `PickListSections.alphabetical(_ items:)`), countries only; blend, other and unknown origin and other and unknown process are not offered because the contract says they are never ranked. 20 places a page, "Show More" with the cursor; places in the server's order, ranks counted from it, never sorted or marked (no placement code); a page with an overall off the bean scale is not shown. Names (`ExploreNames`, in memory for the signed-in session, held by the title screen): a coffee on the shelf takes the shelf's title with no request; other names are read by `GET /beans/{id}` at most 2 at a time, once per session; a failed read shows "Coffee" and is tried once more with the next page, then not again (the stage-wide API throttle, and the client does not retry). A reload after an entitlement change or Try Again replaces the running read (the task id), never doubles it. Bean page: overall and the server's raters (and "Not verified"), mean ± spread per criterion, most-picked notes, buy-again share, the intensities returned, the method breakdown in the server's order; each part absent when the server left it out; a body with fewer than 5 raters or a number off its bounds shows no number. One line per screen: "Shown when at least 5 people rated." and "Updated every night." Free or expired: locked state with the paywall entry (no request is made for rankings), the bean page of a rated coffee shows the overall only with the paywall entry under it, a 403 shows the locked bean page. VoiceOver "Rank 1, Cupmark Test Blend, overall 4.2 of 5" (on the beans scale of ADR 0057, so "of 5", not the acceptance's 8.4). Tests: `ExploreModelTests` (19: at most 2 name reads in flight, reads per page, no read for the shelf's coffees, one retry of a failed name, none on a reload, the bean page reads no known name; locked without a request for free, expired and unknown; 403; server order and names; Show More; facet waits for its value and sends one filter; facet values; empty, not available, offline, off scale; full, withheld parts, overall only, 4 and 5 raters, off-bounds bodies; bean page reads; the shelf's coffees; the A to Z list; the spoken row) and `ExploreUITests` (6: entitled ranking and bean page, free locked and give-to-get, free 403, facet then value, empty and too old, the Settings row), plus an audit and smoke launch `explore` in `AccessibilityAuditTests`. Run on iPhone 18 Pro (iOS 27.2) and `cupmark-se`. Owner, on the phone: Settings, Explore; the German wording ("Entdecken", "Rangliste nach", "Gezeigt, sobald mindestens 5 Personen bewertet haben."); a free account's locked state; and a coffee's bean page once the dev stage has numbers.

### M4-T26 iOS: Explore, top recipes and reference ranges per method
- status: done (2026-12-06: reviewed twice, fixes applied; unit tests, the tests of the screen and the full local UI run passed; owner phone check on the next build)  — before: in-progress
- owner: ios-engineer
- depends: M4-T13, M4-T25, M2-T47
- implements: docs/04-specification.md F4 (Top recipes); ADR 0034 point 8; ADR 0047
- acceptance:
  - The bean page's recipe section shows the community ranges (T13) for the parameters the server returned, labelled "Community, top quarter", with the footer "at least 5 raters" (the contract serves no rater count, ADR 0047 addendum; changed from "Community, from N raters", accepted by the lead 2026-12-06).
  - Reference ranges per method come from the bundled `typical_ranges` of `contracts/reference/recipes.v1.json` and are shown labelled "reference" (published recipes, never community data, never counted as raters), for paid users in the recipe section directly under the method breakdown (its methods are the breakdown's; accepted by the lead 2026-12-06); a method without ranges (cold brew has none, ADR 0034) shows nothing.
  - When both exist for the same method and bean, both are shown with their own labels and never merged; a unit test over the display model.
  - Free users do not see reference ranges here (they keep the M2-T47 starting points); the paywall entry is shown.
  - Mac: the `ios` job.
- note (2026-12-06, ios-engineer, branch `task/m7-t16-catalogue-on-screens`): a "Top Recipes" section on the bean page of Explore, under the method breakdown, for paid access only (`ExploreBeanModel.recipeMethods` is empty for the overall only, a locked page or a page without a breakdown, so no request is made and no reference shows for free or expired users; they keep the M2-T47 starting points and the existing paywall entry, whose text now names the recipe ranges). A menu picker offers the breakdown's methods in the server's order (the best preselected); `GET /beans/{bean_id}/recipes/top?method=` is read for the picked method only, once per page (a failed read is tried again on the next pick, a cancelled one leaves nothing behind; a 403 shows the paywall entry and no range). `RecipeRangesDisplay` (`Explore/ExploreRecipeRanges.swift`) builds, per parameter (ratio, temperature, grind, time, F4 order), a community range from the server's parts (status `ok` only; tenths and half steps scaled; an open side reads "from"/"up to"; a part that is not a range is left out) and a reference range (p10 to p90 of the bundled `typical_ranges`), each its own row with its own label, never merged; a parameter is decided on its own; a method with neither (cold brew) shows "No ranges for this method." and no row. **Deviation, for the lead:** the acceptance's label "Community, from N raters" cannot be met without inventing a number: `TopRecipes` serves no rater count (ADR 0047 addendum of M4-T5), and the bean's raters would overstate who set a range. The row says "Community, top quarter" and the footer says each community range is from at least 5 raters; recorded as an addendum to ADR 0047; a count would need a contract change first. Strings en and de; VoiceOver "Ratio, Reference", "15.1 to 16.7" (ratio as a plain number, time in words). Tests: `ExploreRecipeRangesTests` (8: both sources apart, each parameter on its own, reference only until ok, community only, cold brew in the bundled set shows nothing, a non-range left out, texts, labels) and 5 new in `ExploreModelTests` (best method read once, pick reads once and a method with nothing shows nothing, failed read keeps the reference and reads again, 403 shows no range, free and expired make no read); `ExploreUITests.testTheRecipeSectionShowsCommunityAndReferenceApart` plus two assertions in the free test. Run on iPhone 18 Pro (iOS 27.2): the Explore and reference unit suites (56) and `ExploreUITests` (7) pass. Taps: none of the logging paths change; on the bean page, a method is 2 taps (picker, method). Owner, on the phone (subscribed or trial): Settings, Explore, a coffee, scroll to "Top-Rezepte"; the German wording; that "Referenz" and "Community, bestes Viertel" read as two different things.

### M4-T27 iOS: feedback screen
- status: done
- owner: ios-engineer
- depends: M4-T7, M4-T14
- implements: ADR 0043; CLAUDE.md invariant 1 (first exception)
- acceptance:
  - `ios/Cupmark/Feedback/FeedbackScreen.swift` is reached from Settings, holds the only typed-text control of this feature (one `TextEditor`, limit 1,000 characters with a counter), the topic pick list and the optional satisfaction control from vocabulary v5, the notice "Do not write personal data you do not want me to read" (en and de) and the statement that the operator reads the message.
  - Send is disabled for an empty message; success and the daily-limit answer (429) have their own messages; an offline send is refused with a retry message (feedback is never queued in the sync outbox, so the text is not kept in the store); the typed text is cleared after a successful send; nothing is logged.
  - Note (review of T14): normalise `\r\n` and `\r` to `\n` and a tab to a space before sending; the route refuses `\r` and tab (400). Read the optional `Retry-After` header (seconds, M4-T43) of the 429.
  - The model has tests for validation, limit, the 429 mapping and offline; a UI test with a fixed fake client; accessibility as elsewhere; `check-no-free-text.sh` passes.
  - Mac: the `ios` job.

### M4-T28 iOS: placement event batching
- status: done (2026-12-05: reviewer approved; full local run with all UI tests: unit tests passed, 147 of 148 UI tests passed, the one failure passed on rerun (#360); merged once ci-ok is green; sends nothing until the consent text of M4-T29)
- owner: ios-engineer
- depends: M4-T16
- implements: ADR 0043 (placement counters)
- acceptance:
  - A `PlacementEventBatcher` collects id-only events (placement id, event id from vocabulary v5), de-duplicates per placement and event per day, and sends one batch of at most 20 items at most once a day, on the next foreground, through the API client; failures keep the events for the next day, with a cap on what is held (older than 7 days dropped).
  - No user id, device id or timestamp is part of the event; the held events are in memory plus one defaults key (not the SwiftData store, so they are not part of backup of the log or the export); removed by "Remove local data" and account deletion.
  - Consent: the batcher sends nothing until the consent text of T29 has been accepted (a state of the onboarding consent, tested).
  - No placement surface is built here (see "Proposed additions"); the batcher is tested with a fake client and a fake clock.
  - Mac: the `ios` job.
- note (2026-12-05, ios-engineer, branch `task/m2-t167-bag-photo-followups`): built (`ios/Cupmark/Placement/PlacementEventBatcher.swift`), not wired into the app (no placement surface yet). Events are a placement id (the contract's pattern) and a vocabulary event id; the UTC day of each stays on the device and is never sent. One per placement, event and day; one batch of at most 20, oldest first, at most one try per UTC day on the next foreground (`sendIfDue`); a failed batch is kept for the next day; older than 7 days dropped; at most 140 held. Consent: decided that nothing is recorded either, not only nothing sent, before the M4-T29 line is accepted, and a declined or withdrawn consent drops what is held; until M4-T29 stores the choice the app's answer is "not asked" (`PlacementCountingConsent.app`), so this build never records or sends. One defaults key (`placementEventsHeld`), forgotten by "Remove local data" and account deletion. An event sent and accepted today is remembered until the UTC day changes, so recording it again that day does not count it twice (review). Tests: `PlacementEventBatcherTests` (12, fake client and clock). Decisions in ADR 0043, addendum M4-T28; docs/04 F4. M4-T29 wires the consent; the first placement surface wires `record` and the foreground send.

### M4-T29 Texts: privacy policy, consent, companion page, terms and the privacy manifest
- status: todo
- owner: ios-engineer (app strings, `PrivacyInfo.xcprivacy`, the consent screen) with the docs; the policy wording is the owner's lawyer's (offline work stream)
- depends: M4-T20, M4-T21, M4-T27
- implements: ADR 0043, ADR 0044, ADR 0039, ADR 0035 (withdrawal sentence); docs/08; the review of #84
- acceptance:
  - `PrivacyInfo.xcprivacy` gains the purchase-history entry for StoreKit 2 (collected: no, or linked to the account as the check of the real data flow says; the choice is recorded in the PR); a test (`scripts/check-ios-*` or a plist test) fails if an App Privacy data type is declared that the code does not use.
  - The consent text gains one line: taps on placed entries are counted anonymously; the feedback screen text and the notes sentence of T20 are present in en and de; the companion page and `docs/` list: the paid tier and its trial honestly (30 days, no card), notes (device only), feedback (collected, linked to the account, read by the operator, 12 months), counters (anonymous), and the nightly-withdrawal sentence of M3.
  - A draft list of the App Privacy answers is added to `docs/` for the owner to enter in App Store Connect (T30); no claim in the draft that code does not support.
  - The terms and privacy URLs used by the paywall (T22) are settings values; the pages are the owner's.
  - Mac: the `ios` job for the manifest and strings.

### M4-T30 Human: App Store Connect subscription products, agreements and App Privacy answers
- status: blocked (owner action; issue #39)
- owner: human
- needs: human. Create one subscription group "Cupmark Explore" in App Store Connect with two auto-renewing products at the prices the owner confirms in decision 6 (default 19.99 EUR a year and 2.99 EUR a month, ADR 0039), with localisations in en and de and the review screenshot and notes Apple asks for; choose the product ids and write them on the issue so the stage configuration of T10 and T21 can use them; accept the Paid Apps agreement and enter tax and bank details; join the Small Business Program (15% commission; docs/07); create sandbox tester accounts; enter the App Privacy answers from T29's draft (feedback text linked to the account, purchase history as decided). Do not enable Family Sharing (it cannot be undone). Expected cost: no cloud cost; Apple's 15% commission on sales under the Small Business Program; the developer programme fee is already paid.
- depends: M4-T29 (answers); the rest can start at once
- acceptance:
  - The owner reports the two product ids and that the products are "Ready to Submit" (or approved with the first build); the Paid Apps agreement is active; the Small Business Program enrolment is confirmed; sandbox testers exist.
- note (2026-12-02, owner input): the owner created the products in App Store Connect and gave the values: product ids `cupmpark_explore_yearly` (explore_annual) and `cupmpark_explore_monthly` (explore_monthly); the extra "p" is real. Wired in on branch `task/m4-t30-wire-subscription-values`: `SubscriptionProductIDs.current` (iOS), `cupmark:subscriptionProducts` in `infra/cdk.json` (both stages; it takes effect with the dev deploy of T31), Apple's root in the backend (M4-T9), and the terms and privacy address `https://www.derschweigert.de/cupmark` (one address for both) in `Dev.xcconfig` and `Prod.xcconfig`. Still open for the owner: Apple's review of the products ("Ready to Submit" or approved with the first build), the Paid Apps agreement, the Small Business Program, sandbox testers, the App Privacy answers (T29) and the purchase check on a device (M4-T32, after T31). The companion page itself is M4-T29. This task stays blocked.
- note: App Store Server Notifications version 2 URLs (sandbox and production) are set after the dev deploy of T31; they point at the API's `/apple/notifications`.

- note (M4-T17 review): once the App Store products exist, make `cupmark:subscriptionProducts` required in deploy mode for prod (`checkDeployMode` in `infra/src/app.ts`); since 2026-12-02 `infra/cdk.json` carries the owner's real ids for both stages (M4-T30), so the key is set by default; a hard requirement in deploy mode can follow if a stage should ever deploy without it.

### M4-T31 Human: deploy the M4 backend to dev
- status: blocked (the owner approved decision 5 on 2026-12-01; waits for T10, T13, T14, T16, T17; the deploy run still needs the owner's approval)
- owner: human
- needs: human. Approve and run the dev deploy of the merge commit that contains T17 (`cdk deploy` through the existing pipeline of M1-T7 and M1-T9, as for earlier deploys); confirm `cdk diff` shows no resource outside `cupmark-` and no resource with a fixed monthly fee; deploy order: backend before any app build that uses vocabulary v5. Then register the dev notification URL in App Store Connect (T30). Expected cost: pay per request, about 0 to 1 EUR a month at dev volume.
- depends: M4-T17, M4-T30 (for the product ids)
- acceptance:
  - The owner reports the deploy result and the post-deploy checks of M3-T13 style pass; `GET /health` and an unauthenticated `POST /apple/notifications` with a bad body answer 400.

### M4-T32 Human: sandbox purchase check on a device
- status: blocked (owner action; waits for T21, T22, T31, T30)
- owner: human
- needs: human. On the owner's phone with a TestFlight build: buy the monthly product with a sandbox tester, check that the entitlement turns to subscribed, that the dev notification route receives the renewal (sandbox renewals come every few minutes), that a refund or cancel is applied, that Restore works on a second install, that the trial banner counts days from the account, that a free account sees only the give-to-get overall and the paywall, and that notes and the feedback screen behave as the acceptance texts say. Report what failed. Expected cost: none (sandbox).
- depends: M4-T21, M4-T22, M4-T24, M4-T31
- acceptance:
  - The owner's list of checks above reported pass or a fix task for each failure.

### M4-T33 ADR: the admin page, its login, hosting, audit records and the validation model
- status: done (ADR 0048, `docs/decisions/0048-admin-page-login-hosting-audit-and-validation.md`; owner answered decisions 1 to 4 on 2026-12-01: S3 + CloudFront default domain; separate Cognito operator pool with TOTP; audit in the existing table, 24 months, feedback 12 months; rules-only validation first)
- owner: planner (the lead writes it under ADR 0014 after the owner's answers)
- depends: M4-T1
- implements: owner request of 2026-11-30 (admin interface); ADR 0043; CLAUDE.md invariants 1, 5, 6, 7, 9
- acceptance:
  - The ADR records the owner's answers, the resources (every one `cupmark-` prefixed, tagged `project=cupmark`, no new Route 53 zone, nothing of DerSchweigert touched), a cost line per resource, the operator login and how it is separated from the app's users, what an automated process may decide alone and what it only proposes, the audit record shape (ids only: what ran, on what, decision id, reason id, rule or model version, time, and who overrode it), the retention, and what the page shows for the four scopes (placements, subscriptions and trials, users and data requests, aggregates and moderation).
  - It states that user requests (deletion, export, consent withdrawal) stay automatic and the page only shows them; every write on the page has a confirmation and an audit record; the owner can override any automated decision, and the override is itself an audit record.
  - It states that a user lookup is by opaque user id (no email, no name), and that feedback text is shown to the operator only on the feedback view.

### M4-T34 Contract: admin API and audit record vocabulary
- status: done (contract only, no deploy; `contracts/admin.openapi.yaml`, `contracts/audit/v1/audit.json`, `contracts/lib/admin.mjs`, `contracts/bin/lint-admin.mjs`, `contracts/test/admin.test.mjs`; ADR 0051: audit lists outside the vocabulary, dry run as a sibling `/dry_run` route)
- owner: contract-keeper
- depends: M4-T33
- implements: ADR 0048 (T33)
- acceptance:
  - A separate `contracts/admin.openapi.yaml` (the operator API, never part of the app's contract, a separate Swift generation is not needed) and the closed lists as a vocabulary version if a new one is needed (audit process ids, decision ids, reason ids; rule or model version as pattern-bounded strings), so the audit records hold ids only. The API lint runs on it, with the feedback message as the one marked field, read-only.
  - Routes (read first): counters per placement and day, feedback list (topic, satisfaction, timestamp, message), subscription and trial state per user id, data request status, nightly rebuild status and health, audit log, moderation lists; writes: hide or block a bean, override an automated decision, plausibility thresholds within the bounds of `backend/src/aggregation/config.ts`, placement registry edits. Every write requires a `confirmation_id` returned by a preceding dry-run call (tests in the lint: no write route without it).
  - Stands alone (contract).

### M4-T35 Backend: audit log and visibility of automated steps
- status: done (2026-12-04: audit writer, TTL and calls in place; the nightly role's `PutItem` on `AUDIT#*` is its own statement `WriteAudit`; backend and infra tests, synth and the nightly script tests pass; reviewer approved. Deferred by owner decision of 2026-12-04: the metric and alarm for a failed audit write come with the admin page (M4-T40); until then a failure is one fixed log line only (ADR 0048 addendum))
- owner: backend-engineer
- depends: M4-T34
- implements: ADR 0048; owner request of 2026-11-30 ("every automated step visible")
- acceptance:
  - A small audit writer (one function) records process id, subject id, decision id, reason id, rule version and time as ids only; called from the nightly rebuild (run, outcome, plausibility counts as numbers), account deletion, export, consent withdrawal and the subscription routes, without changing their behaviour (their existing tests pass unchanged; a failing audit write never fails the user's request but raises the existing alerts topic's metric).
  - A test asserts no audit item holds a string outside the vocabulary or a server-generated id; no message, name, email or free text.
  - Items expire by TTL after the ADR's retention.

### M4-T36 Backend: admin read routes
- status: done (2026-12-07: ten GET routes of admin API 0.4.0 in `backend/src/admin/` with their own entry `handlers/admin-read.ts`, reads in `repository/admin-repository.ts`, feedback list through `gsi1` (`FEEDBACK#ALL`, set by `createFeedback`, no new resource); admin zod schemas generated to `src/generated/admin.ts`; infra wiring, the operator authorizer and the `Query` grant on `gsi1` are M4-T38. Not in this task, left to their own tasks: the brand, roaster, review-queue, photo, curated and contributor reads of the same contract (M7, M8). No aggregate is read by any admin route, so the 5-rater rule is held by a structural test)
- owner: backend-engineer
- depends: M4-T35, M4-T14, M4-T16
- implements: ADR 0048
- acceptance:
  - Read routes of T34 behind the operator authorizer (T38): counters per placement id and day, feedback (paged, newest first; the only place a message is returned), per-user subscription, trial and data-request state by user id, nightly rebuild status from the audit log, audit log paging, moderation lists. No aggregate below 5 raters is returned even to the operator (they read through `readAggregate`).
  - A request without the operator claim is 403 for every route (table test); the app's pool tokens never pass (a test with an app-pool token).
  - No write exists in this task.
  - Note (review of T14): decide BEFORE the first deploy (T31) whether each feedback item gets a `gsi1` key (existing index, no new resource; projection ALL copies the message into the index and it is removed with the base item), so the newest-first list needs no backfill.

### M4-T37 Backend: admin write routes with confirmation and audit
- status: done (2026-12-07: ten POST routes (five actions, each with `/dry_run`) in `backend/src/admin/write-api.ts`, own entry `handlers/admin-write.ts`, writes in `repository/admin-write-repository.ts`; single-use 10-minute confirmation bound to operator, action and body hash, spent in the same transaction as the change and its audit record; stale guard; hidden beans leave `readAggregate`, top recipes and rankings, blocked beans take no new shelf entry. Not deployed: needs infra follow-up M4-T50, a function and role for `dist/admin-write` with `GetItem`, `PutItem`, `DeleteItem`, `ConditionCheckItem`, see backend README. Not in this task: the nightly rebuild still reads the constants of `config.ts`, not the stored thresholds; `suggest_verify` is not confirmed here)
- owner: backend-engineer
- depends: M4-T36
- implements: ADR 0048
- acceptance:
  - Dry-run then confirm for each write (hide or block a bean, override a decision, change a threshold inside its bounds, edit the placement registry); every confirmed write writes an audit record naming the operator action; a replayed or expired `confirmation_id` is refused; an out-of-bound threshold is 400.
  - Hiding a bean removes it from rankings and community reads at the next read, without deleting user data; tests.
  - User-facing behaviour of the app's routes does not change for a bean not hidden.

### M4-T38 Infra: operator login and admin API authorizer
- status: done (2026-12-07: `infra/src/admin.ts`, built and tested, not deployed. Separate pool `cupmark-<stage>-operator` with TOTP and the group `admins`, a separate admin HTTP API with a JWT authorizer on that pool and client only, the ten T36 GET routes, the `admin-read` Lambda with a read-only role, no access logs (they would need a wider execution policy), tests in `infra/test/admin.test.ts`. Owner, after a dev deploy: create the admin users with TOTP. See ADR 0048 addendum of 2026-12-07)
- owner: infra-engineer
- needs: human to deploy only (T31 style approval); building and `cdk synth` need no approval once the cost is approved.
- depends: M4-T33
- implements: ADR 0048
- acceptance:
  - A separate user pool `cupmark-<stage>-operator` (sign-up disabled, admin-created users, one per admin, a group the owner or a named deputy changes (ADR 0060 addendum), TOTP required, no SMS) and an authorizer for the admin routes that accepts only that pool's tokens; template tests: no fixed-fee resource, tags and prefix present, the app pool untouched.

### M4-T39 Infra: admin page hosting
- status: blocked (decision 1 approved by the owner 2026-12-01; waits for T33 and T38; the deploy still needs the owner's approval)
- owner: infra-engineer
- needs: human to deploy (the owner approves the cost and the deploy; expected 0 to 1 EUR a month).
- depends: M4-T33, M4-T38
- implements: ADR 0048
- acceptance:
  - A private S3 bucket and a CloudFront distribution with origin access control on the default CloudFront domain, response headers for a strict content security policy (no inline script from other origins), no WAF, no custom domain, no Route 53; bucket and distribution `cupmark-` prefixed and tagged; template tests assert no WAF, no fixed-fee resource and that the bucket is not public.
  - Deploys the files of T40 from `admin/` through the existing pipeline's rules (no new deploy role; if one is needed it is an owner action, ADR 0009).

### M4-T40 Admin web page
- status: blocked (waits for T36, T39)
- owner: backend-engineer (plain HTML and TypeScript compiled by the existing toolchain; no framework or third-party script loaded at run time, invariant 7)
- depends: M4-T36, M4-T37, M4-T39
- implements: ADR 0048; owner request of 2026-11-30
- acceptance:
  - A failed audit write raises a metric and an alarm on the existing alerts topic (deferred from M4-T35 by the owner on 2026-12-04; ADR 0048 addendum). The log metric filter is a billed custom metric: state the cost in the pull request.
  - A static page in `admin/` with sign-in through the operator pool, and views: placements and counters, subscriptions and trials, users and data requests, aggregates and moderation, nightly health, the audit log; every write shows the dry-run result and asks for confirmation; every automated decision shows its reason id, version and an override button.
  - Phone first (owner, 2026-12-07): the page is built for a phone screen and works as well on a desktop. A viewport meta tag, one column that widens on larger screens, tap targets of at least 44 px, lists as stacked cards instead of wide tables, a bottom or top menu that fits a thumb, confirmation dialogs that fit a small screen, text readable without zooming (16 px minimum for inputs so iOS does not zoom), light and dark mode, safe areas respected, and no horizontal scrolling at 360 px width. Tests check the viewport tag, the absence of fixed widths over 360 px in the built CSS and the card layout; the owner checks it on the phone before M4-T39 goes live.
  - Tests (Vitest with jsdom) for each view's rendering from fixed responses and for the confirm flow; a test that the built page loads no external script or style; labels are ids mapped from the contract's vocabulary, not free text, except the feedback message (text content only, never HTML-injected: a test with a message containing markup).
  - Not deployed by this task.

### M4-T41 On-demand bean validation (rules first, optional model)
- status: blocked (owner chose rules only first on 2026-12-01: build the rules part when T35 and T37 are done; the optional model step stays unapproved and is not built)
- owner: backend-engineer
- needs: human. If the owner wants the model: enable model access in the AWS console for the chosen model in the EU region, confirm the EU inference profile counts as inside the EU, set the per-run item cap and the monthly cost ceiling. The rules part needs no approval and can be built first.
- depends: M4-T35, M4-T37
- implements: owner request of 2026-11-30 (validation by a small model started on demand); ADR 0048
- acceptance:
  - Adds the confirmation of a `suggest_verify` proposal to `POST /admin/proposal_decisions` (M4-T37 answers 400 for it, because verifying a bean is a catalogue write): the verify, the closing marker and the audit record in one transaction, tests for dry run, stale and replay.
  - Rules-only validation of unverified beans (catalogue plausibility: ids valid, attribute combinations possible, duplicate barcode) produces decisions with reason ids and a rule version, written as audit records and listed on the admin page; the owner starts a run from the admin page (one button, a dry-run count first); nothing runs on a schedule.
  - If approved: the model step only proposes (a decision id plus reason id), never writes a catalogue change itself; the input is the bean's ids and catalogue strings from Open Food Facts that are not user text; the call goes to the EU region with the AWS SDK (no third-party SDK that sends data), a per-run cap and a stage-configured monthly ceiling that stops runs; a test with a fake model client for cap, ceiling and proposal-only behaviour.

### M4-T42 Research: engagement channels and roasters (document, no build)
- status: todo
- owner: planner
- depends: M4-T1
- implements: the note of 2026-11-27 ("agent-driven ways to engage"); docs/08 section on roaster-driven onboarding
- acceptance:
  - A short document (`docs/09-engagement-research.md`) lists, for communities and for roasters, what agents could do, which channels exist, what each platform's rules allow, how each fits the invariants (no SDK, data stays in the EU, nothing posted or sent in the owner's name without the owner's approval), and the cost; each claim is marked as docs/08 marks them (V, R, E, A). No account is touched and nothing is posted.
  - If a build is worthwhile it is proposed as tasks for the owner to approve, not added to the queue.

### M4-T43 Contract: Retry-After header on the feedback 429
- status: done (contract 0.16.0: `components.responses.FeedbackTooManyRequests` with the optional `Retry-After`, used by the `/feedback` 429 only)
- owner: contract-keeper
- depends: M4-T6
- implements: ADR 0043; M4-T14 review
- acceptance:
  - `contracts/openapi.yaml` declares an optional `Retry-After` header (integer, seconds) on the `/feedback` 429 response only (additive); must land before the iOS feedback screen (M4-T27) reads it.

### M4-T50 Infra: the admin write Lambda and its ten POST routes
- status: todo
- owner: infra-engineer
- needs: human to deploy only (T31 style approval); building and `cdk synth` need no approval.
- depends: M4-T37, M4-T38
- implements: ADR 0048; M4-T37 notes
- acceptance:
  - A function `cupmark-<stage>-admin-write` from `backend/dist/admin-write/index.mjs` (`TABLE_NAME`, `OPERATOR_CLIENT_ID`), reserved concurrency set (not provisioned), no access logs beyond what the read function has; the ten POST routes of the admin contract (`/admin/bean_states`, `/admin/thresholds`, `/admin/placements`, `/admin/proposal_decisions`, `/admin/overrides`, each with `/dry_run`) on the admin HTTP API behind the operator authorizer; no route of another task.
  - Its own role, never the read role widened, on the table ARN only: `dynamodb:GetItem`, `PutItem`, `DeleteItem`, `ConditionCheckItem`; no `Query`, `UpdateItem`, `Scan`, `BatchWriteItem` or index. `dynamodb:LeadingKeys` tightening (`ForAllValues:StringLike`): `PutItem` and `DeleteItem` on `ADMIN_CONFIRM#*`, `ADMIN_CLOSED#*`, `MODERATED_BEANS`, `CONFIG#PLACEMENTS`, `CONFIG#THRESHOLDS`, `AUDIT#*`, `AUDIT_SUBJECT#*`; `GetItem` on those and `BEAN#*`; `ConditionCheckItem` on `BEAN#*` and `MODERATED_BEANS`.
  - Template tests: the read function's role is unchanged and read-only, the write role has exactly these actions and keys, no fixed-fee resource, tags and prefix present.

### M4-T51 Backend and infra: the nightly rebuild reads the stored thresholds
- status: todo
- owner: backend-engineer (with infra-engineer for the role)
- depends: M4-T37
- implements: ADR 0048 point 6 (a threshold change must take effect); M4-T37 notes
- acceptance:
  - The nightly job reads `CONFIG#THRESHOLDS` (one `Query` of that partition) at the start of the run and passes the values to the plausibility rules and the arithmetic instead of the constants of `aggregation/config.ts`; absent items mean the constant; a value outside its bounds or a failed read fails the run closed (nothing written). A run on the same day with the same input stays idempotent.
  - The nightly role gets a key-limited read (`dynamodb:Query` with `dynamodb:LeadingKeys` `CONFIG#THRESHOLDS`) and nothing else new; template test.
  - ADR 0048 (the line "Reversible by the next run and by changing a threshold") and docs/05 say the change is in force from the next run; the "not yet in force" notes of M4-T37 are removed. Tests: a stored value changes a rule's outcome; absent value equals today's result (differential against the constants).

### M4-T52 Contract: the admin write answers 409 and 400 in full
- status: todo
- owner: contract-keeper
- depends: M4-T37
- implements: M4-T37 review
- acceptance:
  - `ConfirmationRefused` (409) of `contracts/admin.openapi.yaml` also says "the state moved since the dry run" (a stale confirmation), and the write routes document that a write that changes nothing (the same bean state, threshold value or placement) is 400. Description only, no schema change; admin API version bumped as `contracts/README.md` asks.

### M4 Proposed additions (not in the queue; the owner or lead decides)
- **A placement shelf in the app** (premium roasters and shops, affiliate popular roasts; ADR 0039, docs/08 "two kinds of placements"): the counters and the batcher are planned (T16, T28), the shelf, the region pick list (a new vocabulary list) and the placement catalogue editing are not, because docs/08 sequences placements after launch and after a region has enough ratings, and they need the owner's answers listed at its end (who sees which placement, fees, regions). Plan it with `/plan-milestone` when decided.
- **Family Sharing, lifetime purchase and a tip jar** are deferred by docs/08; not planned.
- **Per-user placement counts** need an opt-in and new privacy answers (ADR 0043); not planned.

### M4-T44 iOS: the trial banner collapses to the hourglass chip
- status: done (2026-12-02: Opus review approved; local Mac run on iOS 27.2: unit tests green, lighter UI suite 66 of 71 passed, the 5 failures are known-red tests of issue #275 that fail the same way on a clean main; follow-ups in issue #286)
- owner: ios-engineer
- depends: M4-T22
- implements: owner request 2026-12-02 (device check of M4-T22: "can it reduce to the egg timer when clicked, as an animation?"); the owner agreed to the rules below. Batch with M2-T108, M2-T109 and M2-T110.
- acceptance:
  - Tapping the trial banner collapses it with a short animation into a small chip with the hourglass icon (`IconHourglass`) at the same place on the shelf; tapping the chip expands it again. The chip's VoiceOver label carries the days left; Reduce Motion gives no movement.
  - **Owner decision 2026-12-02 (replaces the earlier rule that the banner cannot collapse in the last 5 days):** the banner always offers two choices: "View plans" (opens the paywall; replaces the earlier "Subscribe" label, because it opens the plans, not a purchase) and "Hide" (collapses the banner to the hourglass chip, at any time, also in the last 5 days). In the last 5 days the banner also keeps "Stay free". The chip stays visible and tapping it expands the banner again, so nothing disappears completely and View plans stays one tap away.
  - Settings > Subscription also has a "View plans" button while the user is not subscribed (task `task/m4-t30-view-plans`, owner-approved 2026-12-02); the banner's "View plans" is the second owner-initiated way to the paywall, next to the locked-state entry; no other entry points.
  - The collapsed state is remembered per trial (stored locally against the trial end date, like "Stay free", cleared by `forgetCachedEntitlement`), so it does not reopen on every launch.
  - Tests: unit tests for the collapse rules (collapsible before the last 5 days, never in them, remembered per trial end date, cleared at sign-out); a UI test for collapse and expand, which also adds the trial-banner UI test from issue #276.
  - Mac: the local check and the `ios` job.
- note (2026-12-02): built in the batch `task/m2-t108-ui-batch`. The banner (`TrialBannerSection`) has "View plans" (`trial-banner-view-plans`, opens the paywall, replaces "Subscribe") and "Hide" (`trial-banner-hide`) before and in the last 5 days, and "Stay free" only in the last 5. Hide collapses to a hourglass chip (`trial-banner-chip`, VoiceOver label = days left, hint "Shows the banner again"; the whole row is the target) with a short scale-and-fade (0.25 s), none with Reduce Motion. `TrialChoice` keeps the collapse against the trial end date (`trialBannerCollapsed`), `forgetCachedEntitlement` clears it. Found: the banner never appeared in the UI-test launch, because its `.task` and `.onReceive` sat on a view that is empty until the entitlement is read, and a modifier on an empty view does not run (this is very likely issue #276). The state now lives in `TrialBannerModel`, loaded by the title screen's list. Also found: a plain button in a list row fills the row, so the chip needs a content shape to take taps over its blank part. UI-test launches get a trial end date with `-CupmarkUITestTrialDaysLeft <n>` and forget the banner's choices at launch. Tests: `PaywallTests` (collapsible in every shown state, per end date, cleared at sign-out), `UITestSupportTests`, `PaywallUITests.testTheTrialBannerHidesToTheChipAndExpandsAgainAndViewPlansOpensThePaywall` (20 days and 3 days left).

### M4-T45 Design: community information on the user's own coffees on the title screen, rankings for community ratings only
- status: todo
- owner: planner
- batch: alone (design)
- depends: M7-T91
- implements: owner request of 2026-12-07, adjusted the same day ("put this display and information on my coffees on the title screen, where all my coffees are listed anyway, and use the community rankings for community ratings only")
- acceptance:
  - ADR 0074 decides the layout. Today the Explore screen lists "Your coffees" and the rankings as text rows; each row pushes a bean page with the community numbers (`ExploreBeanScreen`). Decision to record: (1) **Title screen, "Your bags":** each of the user's coffees keeps its shelf bag card, with the picture at the left (the CoffeeDB picture of M7-T94 for a catalogue coffee, the server's stored catalogue image of ADR 0011 for an Open Food Facts coffee, else the shelf's bag artwork) and gains the community headline: the overall score with stars, the number of raters and, when at least 5 raters contributed to that part, the buy-again share and the three most-picked flavour notes as chips. A tap on the card's community strip (a chevron button, not the whole card, so the card keeps its present tap) unfolds the rest of the bean page in place: criteria bars, method breakdown, top recipes and notes; one card open at a time, a second tap closes it, no screen is pushed. The detail is read when the card unfolds and kept for the session. Paid users see all of it; a free user sees the overall score for beans they have rated themselves (give-to-get, ADR 0046) and the strip stays closed with the upgrade entry otherwise. (2) **Explore, "Rankings and community numbers":** the "Your coffees" section is removed; the screen is only the rankings, with the filters, as cards with the picture, rank, name, roaster and overall score; a tap on a ranking card opens the community page of that coffee (the existing `ExploreBeanScreen`, one push, because those coffees are not the user's own). (3) The headline numbers come with the lists (the shelf read and `listRankings`), so a list costs no extra request per card; only unfolding costs one read. A bean without 5 raters shows no number.
  - It states the alternative not chosen (a swipe pager) and why, the 5-rater rules of ADR 0035 and 0047 (headline fields are served only when the part has 5 distinct raters), the shelf card's height and density on the title screen (the strip is one line, collapsed by default; how the shelf carousel and the "Add Brew" path stay unchanged), accessibility (the strip is one element with a combined label; the unfold control is a button with expanded or collapsed state; Dynamic Type: the picture shrinks first, chips wrap), Low Data Mode (no picture), and cost (aggregate reads unchanged in number; picture bytes only from the sources named; no new resource).
  - It names which screens read the headline: the shelf's list of the user's coffees reads the server per coffee? The ADR fixes where the numbers for the user's own beans come from (a batch read for the shelf's bean ids, one request per screen opening, cached for the session), and states the privacy effect (none: the server already knows the bags).

### M4-T46 Contract: headline community numbers for the user's coffees and the ranking rows
- status: todo
- owner: contract-keeper
- batch: alone (contract)
- depends: M4-T45
- implements: ADR 0074
- acceptance:
  - Ranking rows gain the optional headline fields the ADR fixes (rater count bucket as the bean page serves it, buy-again share, up to 3 flavour note ids, a picture reference: the catalogue image id or the CoffeeDB picture address of M7-T92), each present only under the 5-rater rule; a batch read for the headline of up to 50 of the user's own bean ids (the ADR names the route; no list of other users, no per-user data); response only; API version bumped; generated types updated; the aggregate-counter lint (`findAggregateCounters`) and all tests pass.

### M4-T47 Backend: headline numbers for the rankings and for the user's own coffees
- status: todo
- owner: backend-engineer
- batch: server-community
- depends: M4-T46, M7-T93
- implements: ADR 0074; invariants 3, 4 and 6
- acceptance:
  - `listRankings` and the batch headline read answer the new fields from the nightly aggregates (no new scan; tests with fake aggregates for 0, 4 and 5 raters, a part below 5 raters is absent, the order of rows unchanged, the user id from the token, only bean ids the user has a bag of are answered, others are left out). docs/05 and backend README updated; backend tests pass.

### M4-T48 iOS: the community strip on the title screen's bag cards, and ranking cards
- status: todo
- owner: ios-engineer
- batch: ios-community
- depends: M4-T47, M7-T94
- implements: ADR 0074
- acceptance:
  - The bag cards of "Your bags" show the community strip and unfold in place as the ADR says (one open at a time, no push); `ExploreBeanScreen`'s content is reused as the unfolded view; the card's own tap and the Add Brew path are unchanged (tests); free-tier give-to-get and the paid gate are unchanged. One batch read per screen opening, kept for the session (test: no request per card; a request when a card unfolds).
  - The Explore screen drops "Your coffees" and shows the rankings as cards with the picture; a tap opens the existing bean page.
  - Pictures load by the ADR's order of sources, nothing is stored by the app, none in Low Data Mode; VoiceOver: one combined label for the strip ("overall 4.2 of 5, 23 raters") and the unfold button with its state; Dynamic Type at the largest sizes; strings en and de.
  - Tests over the card model (which parts show for 0, 4 and 5 raters), UI tests with fixtures: a bag card unfolds and folds on the title screen with no screen pushed; the rankings card opens the bean page; the existing Explore and shelf UI tests follow the new layout without weakening what they prove. docs/04 F4 and the title screen and Explore design notes updated.

### M4-T49 Human: check the community strip and the rankings on the phone
- status: blocked (owner action; waits for M4-T47 deployed to dev and the ios-community batch)
- owner: human
- depends: M4-T48
- acceptance:
  - One at a time: the picture and the community strip show on a bag card of the title screen; a card unfolds in place with criteria, methods and top recipes and no extra screen opens; the card's own tap still works; a coffee with fewer than 5 raters shows no numbers; the rankings show only rankings, as cards.

## M5 Hardening

Goal: ready for strangers. Not yet planned.

Scope: App Attest, per-user write caps, budgets and the other alarms (the nightly job's failure alarms and the `cupmark-<stage>-alerts` topic already exist from M3-T9, ADR 0035 Addendum 2026-11-27; M5 reuses that topic and decides each further alarm separately), operator CLI for the review queue and catalogue curation, restore drill from point-in-time recovery and from the S3 export, privacy review, performance against the 300 ms target, Swift 6 readiness (about 55 warnings today, mostly SwiftData `#Predicate` key paths that are not `Sendable`, plus test and sync isolation warnings).

From M1-T4d (ADR 0016, D10): the operator CLI reads label photos from `labels/<photo_id>.jpg` (it needs `s3:GetObject` on `labels/*`) by following the bean's `PHOTO#` items. On verification it copies the photo to `verified/`, where it expires after 90 days, and removes the user-side `PHOTO#` link, so the verified photo is no longer tied to the user.

## M6 Launch

Goal: TestFlight, then App Store. Not yet planned. Mostly human tasks.

Launch checklist (from M3, 2026-11-27): decide the `failureAlarms.enabled` flag before launch, and turn it on when the users exceed 100 (`users_seen` in the nightly log line or the Cognito console; ADR 0035 Addendum 2).

Privacy wording (from M3, 2026-11-26): the privacy policy, the App Privacy answers and the companion page say: "If you withdraw sharing, your ratings are removed from the community numbers at the next successful nightly update. Your own log is not changed."

Scope: App Store listing, screenshots, privacy nutrition labels, privacy policy and terms (with the sentence above: "If you withdraw sharing, your ratings are removed from the community numbers at the next successful nightly update. Your own log is not changed."), TestFlight round with the persona interviews, production deployment, launch checklist.

### M2-T35 Failed saves put edited fields back
- status: done (built and tested by the macOS `ios` job in #64; ADR 0025 addendum M2-T35)
- owner: ios-engineer
- depends: M2-T25
- implements: docs/04-specification.md, Non-functional (Durability: no loss of a confirmed write, and no write sent that was not confirmed); ADR 0025
- acceptance:
  - From PR #63: `ModelContext.rollback()` does not restore an attribute changed on a model that was already saved. The rating write now keeps a `BrewRatingSnapshot` and puts the fields back itself.
  - Do the same at every other `rollback()` after an edit of a saved model: `ShelfEntryEditorModel`, `BrewFormModel`, `SyncIssuesModel` (redo, discard), `Puller` and `AccountStore.save()`. Otherwise a failed edit stays in memory with no operation queued, and the next unrelated save stores it without ever sending it.
  - From the M2-T25 round 2 review, the M2-T25 sites too: `describePendingBean` and `skipDescription` (AccountStore+PendingBeans.swift), the existing-bean branch of `addOfflineBean`, `settleQuestion`, and `askForDescription` (SyncEngine.swift). Today a failed describe leaves `create` in memory, and a retry deletes the queued photo and reports success. Correct the comment in PendingBeanConfirmation.swift that says `save()` rolled the change back.
  - Also from that review:
    - moving the last shelf entry off a pending bean (ShelfEntryEditorModel) drops the bean as `markDeleted` does, so a bean waiting for an answer cannot stay in the outbox forever;
    - `BeanEntryModel` never calls `createBean` while `describing` is set, even without an offline store;
    - add tests that a failed `.addScanned` save leaves nothing behind and that a parked dependency does not loop.
  - From PR #63: some `StoreFixtures` ids are not valid contract ids (`shelfEntryID` has an `L`, `recipeID` an `I`), so the engine parks any operation that names them. Make every fixture id a valid ULID.
  - Prefer one shared mechanism in `AccountStore` (for example, a write that snapshots the changed models' sync state and fields and restores them on failure) over a snapshot per screen.
  - Each site has a test like `RatingTests.testAFailedSaveLeavesNothingBehind`: a write that throws after changing a saved model leaves the model as it was and queues nothing.
  - Mac: the `ios` job.

### M2-T36 Harden the failed-write mechanism
- status: done (#66; the macOS `ios` job passed on 6574b43, including the real save-failure test)
- handover (2026-11-26, lead): `FailedWriteTests.testASaveThatFailsInTheStoreUndoesADeletionWithRelationships` fails at line 509, every run since `d7df43e`.
  - The setup is now deterministic. The store is written, the writable container is released, the store is copied, its WAL is checkpointed with `sqlite3_wal_checkpoint_v2`, and the copy is opened with `allowsSave: false`. Part 1 passes: a deleted brew is restored.
  - Part 2 deletes a scanned bag's shelf entry and, with it, its pending bean. The real `ModelContext.save()` fails (Code 513). After `discardUnsavedChanges()`, `store.bean(localID: pendingBeanID)` returns nil, although no inserted or deleted models are left and the following assertions pass.
  - So SwiftData's rollback after a real failed save does not bring back a deleted model whose inverse relationship was also deleted. The repair pass (`AccountStore+Write.swift`) cannot resurrect it.
  - Only a real store write failure (disk full, read-only store) triggers it. The `willSave` path and every other test pass (712 of 713).
  - Next step, an iOS store task (run `ios-engineer` on Opus): for such a write, either re-insert a deleted model from its saved copy when it is gone after the rollback, or reload the context from disk after a failed `save()`, e.g. throw the context away and open a new `ModelContext` on the container. Then rerun the job at least twice.
  - Fix (2026-11-26, ios-engineer): the job's log shows only line 509 failing; the same fetch at line 513 finds the bean, and the held instances are right, so the bean is not lost, only the first fetch after the repair misses it. `discardUnsavedChanges()` now ends each repair pass with `processPendingChanges()` and fetches every restored model again by its key (a miss is tried once more, then an `assertionFailure` and a fault). Re-insert and a new context were not taken (ADR 0025 Addendum M2-T36). Unverified: rerun the `ios` job at least twice.
- owner: ios-engineer
- depends: M2-T35
- implements: ADR 0025 (addendum M2-T35)
- acceptance:
  - These come from the M2-T35 review (PR #64), none of them blocking.
  - A test where `ModelContext.save()` itself fails on a deletion with relationships, not just the `willSave` hook. If that cannot be forced, the limit is documented.
  - `addShelfEntry` and `addBrew` run inside `write { }`, as `markUpdated` does.
  - When `savedCopy` cannot read the store, `discardUnsavedChanges` falls back to a bare `rollback()` without saying so. It should raise a debug assertion and log a fixed message.
  - A comment in `LabelPhotoQueue` says that a failed save after an upload repeats the S3 POST, and why that is safe.
  - Describing without a store shows a state that does not offer a retry.
  - The schema test also compares each property's key path, not only its name.
  - Mac: the `ios` job.

### M2-T37 Failed-write repair: the remaining review notes
- status: done (#87; the macOS `ios` job passed on cbde39d, including the real failed-save test: ADR 0025 Addendum M2-T37)
- owner: ios-engineer
- depends: M2-T36
- implements: ADR 0025 (addenda M2-T35 and M2-T36)
- acceptance:
  - These come from the reviews of PR #66, none of them blocking.
  - An `.attribute` restore reports whether it changed anything, by comparing values where they are `Equatable`, or the doc says it always reports a change.
  - Done in #66: the "not settled" and "unresolved" outcomes log a fixed fault and raise an `assertionFailure`; a fetch error is logged apart from "not on disk". What remains: a test of the "not settled" path needs the assertion to be injectable, or it crashes Debug test runs.
  - In the real save-failure test, `changedModelsArray` holds only the models of the failed write, and each equals its copy on disk.
  - Tests cover the "not settled" path (see above) and a repair run twice: an engine discard after a repaired discard.
  - An unresolved relationship left as the failed save's delete rule set it stays a pending change, and the next save would store it. Consider refusing `save()` until the context is reloaded, as `innerWriteFailed` does.
  - Two consent footer notes from the M2-T29 round 2 review:
    - the ADR 0025 addendum M2-T29 and the code agree on parked profile operations in the merge and adopt branches;
    - a test covers an edit made during the GET while `sentWithoutAnswer` is already true.
  - Mac: the `ios` job.

## M7 CoffeeDB catalogue

**Re-planned 2026-12-05 (owner, ADR 0067): direct lookup only, behind a server-side switch, with no copy of the catalogue.** This replaces the import plan of ADR 0053 and the import parts of the ADR 0061 addenda. Owner, 2026-12-04 (still valid): CoffeeDB comes before the own database (M8), and its data wins over own entries and Open Food Facts; the person's own values on the phone win over everything (ADR 0061 addendum). Research: `docs/design/coffeedb-api-assessment-2026-12-01.md` (its notes on the terms are older than ADR 0067).

Goal: a person with a bag without a barcode picks country, then roaster, then coffee. Our API asks CoffeeDB at that moment; the app never calls CoffeeDB. With the switch off there is no CoffeeDB path.

What must exist at the end (traced):
- A per-stage switch, off until set; no key means off (ADR 0067 point 4). The key is a SecureString in Parameter Store (ADR 0053 point 4, ADR 0013).
- A lookup client with a cache of at most 24 hours in our existing table and request limits inside the shared quota (ADR 0067 points 1, 2 and 6).
- Our own ids for CoffeeDB records, and mapping of their values to vocabulary ids (ADR 0053 points 2 and 5; M7-T19).
- The four pick-flow reads and `POST /beans` with `catalogue_coffee_id` (ADR 0067 point 5; M7-T20).
- A saved coffee keeps CoffeeDB's id and name, plus the attributes the person confirmed (ADR 0067 point 3).
- The app's pick flow, hidden when not available, with the credits (ADR 0053 points 6 and 7; ADR 0067 consequences; docs/04 F1).

Order (critical path first): T71, T72, then T73, T74, T75, then T22, T23, T13, then T25 (only after M2-T136), T76, T28. The app (T26, T16, T27, T17) can be built beside the backend once T72 is merged. T2 (owner) runs beside everything and gates T28.

**Deploy hold (M2-T136).** Nothing of M7 is deployed to dev before M2-T136 has run: after an M7 merge the waiting `deploy dev` job is not approved. T25 (new routes) is not merged before M2-T136 is done, because M2-T136 stops on any new resource in `cdk diff`. Until T25 the backend code on `main` behaves as before: no permission or no switch reads as off (tested in T74).

**Switch and data.** Until CoffeeDB's written reply is on #242: made-up fixtures only; no call for catalogue data, no key stored, no CoffeeDB data in the repository, the app or a stage; the switch stays off (ADR 0061 addendum of 2026-12-05, ADR 0067).

Rules for every task: the user id from the token (invariant 3); nothing about a user is sent to CoffeeDB, only ids and country filters; no CoffeeDB id in our API, only our server ids; every CoffeeDB item under `CDB#` with `source: coffeedb`; no import, walk or prefetch of lists; CoffeeDB text is response-only and never logged; nothing from CoffeeDB inside an aggregate; no affiliate links; pay-per-use only, eu-central-1; no secrets in the repository; nothing is deployed by an engineering task.

Pull-request batches (up to six related tasks, ADR 0063; contract, store and sync tasks alone; never a human or deploy task): {T71}; {T72}; {T73, T74, T75}; {T22}; {T23}; {T13}; {T25}; {T26}; {T16, T27, T17}. T2, T28, T76 and T77 are not pull requests.

Done and still used: T1 (the decision record), T3 (response-only text, `Bean.roaster`), T5 (client, key loader, schemas: reused by T73 and T74), T19 (mapping tables: used by T22), T20 (the pick-flow contract and the app's client methods). Done and unused for now: T4 and T70 (admin contract for brand links).

Removed on 2026-12-05 (each says why; entries are kept): T6 to T10, T18, T21, T24, T37 to T39, T44 to T49, T51, T57, T59 to T63, T65 to T69. Parked (not built until re-planned; their text and dependencies still describe the import and must be rewritten first): T11, T12, T14, T15 (operator brand links), T29 to T36 ("roaster says", roaster rankings), T40 to T43 (new vocabulary values; the number v6 is meanwhile taken by the bean ratings), T50, T52 to T56, T58 (offers), T64 (affiliate).

### M7-T1 ADR: CoffeeDB as a second catalogue source
- status: done (2026-12-01: `docs/decisions/0053-coffeedb-as-a-second-catalogue-source.md`, accepted by the owner's decision of 2026-12-01 with the follow-up on geocoding and offers; the one-line note in docs/04 F1 step 4)
- owner: planner (the lead under ADR 0014)
- depends: none
- implements: owner decisions of 2026-12-01; CLAUDE.md invariants 1 to 9
- acceptance:
  - The ADR records: the scheduled import (never live); source tagging and the 30-day purge; response-only text; the key in Parameter Store as ADR 0013; the mapping tables; the credits; the 30-day refresh; no affiliate links; never inside aggregates; what happens if access ends; the location decision; the highlights and offers; the alternatives; the cost estimate; and the open items.
  - No code and no contract change.

### M7-T2 Human: CoffeeDB written answer and credits
- status: blocked (owner action; issue #242)
- owner: human
- needs: human. The owner does the following (rewritten 2026-12-05 for ADR 0067; the keys moved to T28 and T77).
  1. Get CoffeeDB's own reply in writing and attach it to #242. It has to answer:
     - the agreement for an app that charges money, even for lookups only;
     - may a saved coffee's name show to other users in our shared catalogue;
     - the quota: the free plan is 1,000 requests an hour, shared by all users. Is it per key or per account, and may development and testing use it before the agreement;
     - our cache keeps answers for at most 24 hours, but the table's backups keep deleted items longer (point-in-time recovery 35 days, weekly export about a year). Is that acceptable;
     - may the name of a saved coffee's roaster be kept as well (the plan keeps the coffee's name only);
     - what happens to kept ids and names if access ends.
  2. Tell CoffeeDB that there is no stored copy, and that showing roasters within 100 km (ADR 0053 point 10) is not built.
  3. Accept the credit wording and placement: "Data by coffeeDB" as linked words next to each record, "Powered by coffeeDB" once on the Sources page.
  - Expected cost: no AWS cost. The CoffeeDB plan is whatever the written answer says.
- depends: M7-T1
- acceptance:
  - The written answer is on #242 and quoted by the lead in an addendum to ADR 0067.
  - The owner reports the credit wording as accepted or corrected.
  - If an answer forbids or narrows something planned here, the lead has fix or removal tasks before T28.

### M7-T3 Contract: CoffeeDB as a response-only text source; the roaster on a bean
- status: done (2026-12-01: `FREE_TEXT_SOURCES` gains `coffeedb` (same rules as `open_food_facts`); optional `Bean.roaster` (`Roaster`: `roaster_id`, `coffeedb` text `name`/`city`/`website`, `country_id` with `country_code` (`CountryCode`), `coffeedb_url` (`CoffeeDbUrl`), `link_source` (`x-api-enum: roaster_link_source`)); `RESPONSE_ONLY_FIELDS` and `checkResponseOnlyFields` keep `country_code` out of every request; tests for the source, the request walk, the UUID and id grep and the unchanged CSV export; `info.version` 0.15.0; backend zod and Swift types regenerated, the backend generator accepts `coffeedb`, Swift round-trip samples and the backend differential fixture cover `Roaster`; no vocabulary change)
- owner: contract-keeper
- depends: M7-T1
- implements: ADR 0053 points 2, 3 and 6; ADR 0005; `contracts/README.md` "Exceptions"
- acceptance:
  - The lint:
    - `FREE_TEXT_SOURCES` gains `coffeedb`, with the same rules as `open_food_facts` (readOnly, `maxLength` 1 to 200, no request reaches it).
    - Tests: a marked field in a response passes; the same field reachable from a request fails; an unknown source fails.
  - `Bean` gains an optional read-only `roaster` object:
    - `roaster_id` (the ULID `Id`);
    - `name`, `city` and `website` (response-only text, source `coffeedb`);
    - `country_id` (a server ULID) and a read-only `country_code` (`^[a-z]{2}$`, response only, for the device's localised region name);
    - `coffeedb_url` (the anchored pattern of ADR 0053 point 3);
    - `link_source` (`x-api-enum`: `operator`, `catalogue`).
    - A lint test: no request body, parameter or query reaches `country_code` (requests carry only `country_id`).
    - Absent means no roaster known. No CoffeeDB id appears anywhere in the contract (a test greps for UUID patterns and for `slug`).
  - The CSV export is unchanged (the roaster is catalogue data, not the user's; `CSV_EXPORT` does not list it, and a test pins it).
  - `info.version` gets the next minor. Backend and Swift types regenerate. `check-no-free-text.sh` passes.
  - Stands alone (contract).

### M7-T4 Contract: admin routes for brand-to-roaster links; audit/v2
- status: done (2026-12-04: contract only; reviewer approved; the roaster-countries follow-up is M7-T70)
- owner: contract-keeper
- depends: M7-T1, M4-T34
- implements: ADR 0053 point 6; ADR 0048 points 3, 4 and 6; ADR 0051
- acceptance:
  - `contracts/audit/v2/audit.json` (v1 untouched) adds:
    - processes `coffeedb_import`, `brand_roaster_matching`;
    - subject kinds `brand`, `roaster`;
    - decisions `suggest_roaster_link`, `link_roaster`, `unlink_roaster`;
    - their reason ids.
    - The admin lint binds v2.
  - `admin.openapi.yaml` gains:
    - `GET /admin/brands`: paged; brand id (server ULID), the normalised brand as response-only Open Food Facts text, the number of beans, the current link, any open proposal;
    - `GET /admin/roasters`: paged, filter `country_id` (a server id from the import, never an ISO code); roaster id, name, city as `coffeedb` text, read-only `country_code`;
    - `POST /admin/brands/{brand_id}/roaster_link` and its `/dry_run` sibling: body `roaster_id` or `unlink: true`, plus `confirmation_id` on the write.
    - Ids only in every request.
  - The admin lint, the contract tests and `scripts/check-no-free-text.sh` pass. Stands alone (contract).

### M7-T70 Contract: admin roaster countries, and one way to apply a link proposal
- status: done (2026-12-04: contract only; reviewer approved)
- owner: contract-keeper
- depends: M7-T4
- implements: the review of M7-T4 (2026-12-04).
- acceptance:
  - A paged admin route lists the countries that have roasters (`country_id`, read-only `country_code`, roaster count), so M7-T15's country filter does not page through every roaster. M7-T12 builds it with the other routes.
  - The contract says whether `POST /admin/proposal_decisions` with `confirm: true` applies or refuses a `suggest_roaster_link` proposal: exactly one way applies a link.

### M7-T5 Backend: CoffeeDB client and the key from Parameter Store
- status: done (2026-12-04: reviewed; backend lint, 2689 tests and build pass; no caller yet. Open: CoffeeDB's API description forbids copying the catalogue, #242)
- note (2026-12-05, ADR 0067): reused for direct lookup: the transport (fixed origin, no redirects, deadline, body limit, typed 429 and 403), `key.ts`, `errors.ts` and the record parsers. T73 replaces its import calls with lookup calls.
- owner: backend-engineer
- depends: M7-T1
- implements: ADR 0053 points 1 and 4; ADR 0013
- acceptance:
  - `backend/src/coffeedb/client.ts`, using Node's `fetch` and no new dependency:
    - fixed origin `https://www.coffeedb.pro/api/v1`; paths built in code; no redirects followed (a 3xx is an error);
    - a 10 s deadline and a 2 MiB body limit per call;
    - zod schemas for the fields used (unknown keys ignored);
    - `X-RateLimit-Remaining` exposed to the caller, and 429 with `Retry-After` returned as a typed stop, never a sleep loop;
    - `403 access_withdrawn` as its own typed error.
  - The key:
    - `COFFEEDB_KEY_PARAMETER` names the SecureString, read once per cold start with decryption;
    - the value is checked against `^cdb_live_[0-9a-f]{64}$`; a missing, wrong-type or malformed value is a typed configuration error;
    - the key is sent only as `X-API-Key`, and never logged (a test over captured log output with a fake key).
  - Text cleaning reuses `openfoodfacts/text.ts` (moved to a shared module if needed, with its tests).
  - Tests with a fake fetch: success, 3xx, 401, 403 `access_withdrawn`, 429, a slow body, an oversized body, bad JSON.

### M7-T6 Backend: CoffeeDB item store with source tagging; the roaster import
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: no import and no stored copy; the `CDB#` key rule moves to T74 and T75.
- owner: backend-engineer
- depends: M7-T3, M7-T5
- implements: ADR 0053 points 1, 2 and 6
- acceptance:
  - Key builders in `backend/src/repository/keys.ts` for:
    - the roaster item (our ULID; name, city, country code, website, `coffeedb_url`, fetch time, `source: coffeedb`);
    - the reference mapping from the CoffeeDB id to our ULID;
    - a per-country A-to-Z roaster index item.
    - Every partition starts with `CDB#`. A structural test fails if a CoffeeDB item builder does not, and if any other module writes a `CDB#` key.
  - The roaster import:
    - pages `/v1/roasters` with `limit` 200 and `offset`, or `updated_since` after a first run;
    - upserts by CoffeeDB id, keeping our ULID for life;
    - rebuilds the country index items;
    - stores no logo, price range or Instagram handle (a test asserts the stored attribute names). The description and its German text are added by T61.
  - Tests with recorded fixtures (synthetic, no real CoffeeDB text committed): first run, changes run, a renamed roaster, a roaster that changed city.
  - docs/05 Data model gains the items.

### M7-T7 Backend: the import job handler
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: there is no import job.
- owner: backend-engineer
- depends: M7-T6
- implements: ADR 0053 point 1
- acceptance:
  - `backend/src/handlers/coffeedb-import.ts` runs:
    - the daily changes walk;
    - the weekly reconcile (wired for lots in T21);
    - a full walk when the last full walk is 25 or more days old (state kept in one `CDB#STATE` item).
  - It stops before 90% of the hourly quota and leaves a resumable state. `{ "dry_run": true }` does everything but write.
  - The run log: one structured line with fixed keys and counts only (no name, text or key), in the style of the nightly job (docs/05 "Run log"). A failed run logs a class name only and fails.
  - `403 access_withdrawn` logs `status: ACCESS_WITHDRAWN`, writes nothing and fails, so the owner sees it.
  - Tests: quota stop and resume, dry run, the failure classes, and the run-log key set pinned.

### M7-T8 Backend: purge of all CoffeeDB data (dry run first)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: no stored copy to purge; the cache expires by itself within 24 hours (what happens to kept ids and names if access ends is asked in T2).
- owner: backend-engineer
- depends: M7-T6
- implements: ADR 0053 points 2 and 12 (30 days after access ends)
- acceptance:
  - `{ "purge": true, "dry_run": true }` on the import function counts:
    - every `CDB#` item;
    - every object under `catalogue-coffeedb/`.
  - Without `dry_run` it deletes them in pages and is safe to repeat. It never touches `USER#`, `BEAN#`, `BARCODE#`, `CATCOFFEE#`, `BRAND#`, `AGG#` or `RANK#` items, nor any other prefix of the bucket (tests with a mixed fixture).
  - Our own ids stay: the beans' `roaster_link`, the coffee pointers and the brand links. Reads then show no roaster (tested in T13).
  - A runbook section in `backend/README.md` says the real run is the owner's action (CLAUDE.md, deleting data).

### M7-T9 Infra: the import function, its schedule and its permissions
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: no import function or schedule; the permissions for lookups and the cost lines are in T25.
- owner: infra-engineer
- depends: M7-T7, M7-T8
- implements: ADR 0053 points 1, 2 and 4; CLAUDE.md invariants 5, 6, 8 and 9
- acceptance:
  - `infra/src/coffeedb-import.ts`, following `nightly.ts`:
    - the function `cupmark-<stage>-coffeedb-import` (arm64, 512 MB, 10 min timeout, Lambda retries off, no VPC, no reserved or provisioned concurrency);
    - a schedule in the existing jobs group (daily, flexible window), `DISABLED` unless the stage setting `coffeedbImportEnabled` is true (false in both stages);
    - a scheduler role that can invoke only this function.
  - Permissions:
    - `ssm:GetParameter` on exactly `/cupmark/<stage>/coffeedb-api-key`;
    - table `GetItem`, `PutItem`, `DeleteItem`, `BatchWriteItem` and `Query` with `dynamodb:LeadingKeys` `CDB#*` only;
    - S3 `DeleteObject` and `ListBucket` on `catalogue-coffeedb/*` only, for the purge.
    - The parameter itself is not created by CDK (the owner's, T2).
  - Template tests: names and tags; no forbidden resource; no NAT, no Secrets Manager, no customer-managed key; no `fromLookup`; the leading-key condition. `cdk synth` passes. docs/05 Components lists the fourth worker.
  - docs/06 gains the M7 cost lines (the import Lambda, the schedule, the extra writes, storage and nightly scan reads, the image copies), taken from the ADR 0053 cost table and labelled ESTIMATE.
  - Nothing is deployed.

### M7-T10 Human: dev deploy of the import and its first run
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: there is no import run; deploy and switching on are T76 and T28.
- owner: human
- needs: human.
  - Approve and run the dev deploy of the merge commit containing T9, through the existing pipeline. Confirm that `cdk diff` shows only `cupmark-` resources and no fixed-fee resource.
  - Set `coffeedbImportEnabled` for dev (a config change in a PR, then a deploy).
  - Invoke once with `{ "dry_run": true }`, then let the schedule run. Report the run-log line (counts only).
  - Expected cost: cents a month (ADR 0053 cost table).
- depends: M7-T2, M7-T9
- acceptance:
  - The owner reports a successful dry run and a successful scheduled run, with the counts of roasters and calls used.

### M7-T11 Backend: brand register and roaster name-match proposals
- status: blocked (parked 2026-12-05, ADR 0067: the name-match proposals need the whole roaster list, which is dropped; operator links by lookup need an owner decision and a new plan)
- owner: backend-engineer
- depends: M7-T4, M7-T6, M4-T35
- implements: ADR 0053 point 6; ADR 0048 point 3 (automation only proposes)
- acceptance:
  - A brand register:
    - one `BRAND#<ulid>` item per distinct normalised Open Food Facts brand found on bean `META` items (NFC, case-folded, diacritics folded, white space collapsed);
    - each holds the bean ids of that brand;
    - it is updated when a bean with an Open Food Facts brand is created (a hook in `POST /beans`) and rebuilt by an operator-started run.
  - A rules matcher proposes `suggest_roaster_link` when the normalised brand equals a roaster's normalised name, or its name without common suffixes (a fixed list in code, tested).
    - Each proposal is an audit record with `mode = proposed` and audit/v2 ids.
    - Nothing is linked by the matcher (a test).
  - The register holds no text beyond the Open Food Facts brand already in the catalogue (ADR 0005).

### M7-T12 Backend: admin routes for brand-to-roaster links
- status: blocked (parked 2026-12-05, ADR 0067: operator brand links are not part of the direct-lookup path; owner decision and new plan needed)
- owner: backend-engineer
- depends: M7-T11, M4-T36, M4-T37, M7-T70
- implements: ADR 0053 point 6; ADR 0048 point 6; ADR 0051
- acceptance:
  - Decide and test what an override of a rejected roaster proposal (a `reject_proposal` record on a brand) does; it must not link (review of M7-T70).
  - The T4 routes behind the operator guard: list brands, list roasters by country, dry run, then confirmed link or unlink.
  - `GET /admin/roaster_countries` (M7-T70) lists the countries that have roasters with their counts.
  - The brand link route is the only way to apply a link: `proposal_decisions` with `confirm: true` for a `suggest_roaster_link` proposal, and `overrides` of a `suggest_roaster_link`, `link_roaster` or `unlink_roaster` record, are 400 on dry run and write (tests; ADR 0051 addendum).
  - A confirmed link writes the link on the brand item and sets `roaster_link` (`roaster_id`, `link_source: operator`) on every bean `META` of that brand, in pages. It is idempotent and writes one audit record with the confirmation.
  - An unlink removes those `roaster_link`s that came from this brand. A link from a catalogue coffee (T23) is never touched.
  - Tests: confirmation replay and expiry refused; an app-pool token refused; a bean created after the link inherits it (with T13).

### M7-T13 Backend: the kept coffee name and the roaster on bean reads
- status: done (2026-12-06, reviewed, not yet deployed)
- owner: backend-engineer
- depends: M7-T23
- implements: ADR 0067 points 3, 4 and 6; ADR 0053 points 3 and 6 (response-only text, `link_source: catalogue`)
- note: re-planned 2026-12-05 for direct lookup; operator brand links (`link_source: operator`) are parked.
- acceptance:
  - Every bean read (`GET /beans/{bean_id}`, `GET /barcodes/{barcode}`, the answer of `POST /beans`) of a bean made from a catalogue coffee carries `catalogue_coffee` (T72). Its name is the one from a lookup inside the 24-hour cache, else the kept name; a successful lookup with a new name updates the kept name (tests).
  - `roaster` is added only from a live or cached lookup. With the switch off, a source error, a spent budget or a source 404, the bean is answered with 200, the kept name and no `roaster` (one test each).
  - A bean without a catalogue coffee causes no source call, no switch read and no extra item read beyond what T75 and T23 need (test).
  - The user's daily lookup cap never turns a bean read into an error.
  - No CoffeeDB text is written to the bean `META` (test over the stored attributes). Text is cleaned and never logged. The CSV export is unchanged.
  - Responses with CoffeeDB text are not cacheable by intermediaries or the client's HTTP cache (`Cache-Control: private, no-store`).
  - docs/05 Data model updated.

### M7-T14 Infra: admin link routes and the API's read permissions
- status: blocked (parked 2026-12-05 with T12, ADR 0067)
- owner: infra-engineer
- depends: M7-T12, M7-T13, M4-T38
- implements: ADR 0053 point 6; ADR 0048
- acceptance:
  - Also wires `GET /admin/roaster_countries` (M7-T70).
  - The T4 routes are wired to the admin functions with the operator authorizer.
  - The admin write role gets `BRAND#*` and bean `META` updates (leading keys).
  - The API function gets `GetItem` on `CDB#*` (read only).
  - Template tests (prefix, tags, no forbidden resource, app pool unchanged) and `cdk synth` pass. Not deployed.

### M7-T15 Admin page: brands and roaster links
- status: blocked (parked 2026-12-05 with T12, ADR 0067)
- owner: backend-engineer
- depends: M7-T12, M4-T40
- implements: ADR 0053 point 6; ADR 0048 point 8
- acceptance:
  - Confirming a `suggest_roaster_link` proposal calls the brand link route with its `roaster_id`, not `proposal_decisions`; it has no override button; the country filter uses `GET /admin/roaster_countries` (M7-T70).
  - A view in `admin/` lists brands with their bean count, current link and open proposal. Proposals have confirm and reject; a manual link has a pick list of roasters filtered by country (no typed search; invariant 1, ADR 0048 point 10).
  - Every write shows the dry-run effect and asks for confirmation.
  - Brand and roaster names are rendered as text content, never HTML (a test with markup).
  - jsdom tests. Not deployed.

### M7-T16 iOS: the catalogue name and roaster on the bean screens, with the per-record credit (free)
- status: done (2026-12-06: reviewed twice, fixes applied; unit tests, the tests of the screen and the full local UI run passed; owner phone check on the next build)  — before: in-progress (2026-12-06: built on `task/m7-t16-catalogue-on-screens`, first task of a six-task iOS batch; display model `Catalogue/CatalogueRecord`, the roaster read when shown (`CatalogueRoasterReader`, at most once a minute per bean), the section on the bag, confirm and bean detail screens; ADR 0067 Addendum M7-T16. Unit tests of the touched areas and the T16 UI tests passed on the Mac; waits for review and the lead's full UI run)
- owner: ios-engineer
- depends: M7-T26
- implements: ADR 0053 points 3 and 6; ADR 0067 points 3 and 4; ADR 0061 addendum (order of precedence); ADR 0058
- note: re-planned 2026-12-05; a roaster reaches a bean only through a picked coffee (operator links are parked).
- acceptance:
  - A bean with `catalogue_coffee` shows that name wherever a bean's name is shown; the person's own name and own roaster (ADR 0058) win over it, and it wins over Open Food Facts text. Such a bean never demands an own name.
  - With no `roaster` in the answer (switch off, not reachable) the screens show the kept coffee name and its credit, and no roaster, without an error.
  - The bag screen, the confirm-a-bag screen and the bean detail show the roaster name, city and country (the system's localised region name from the code), all with `Text(verbatim:)` for CoffeeDB text.
  - The website link and "Data by coffeeDB" (catalogue words, linked to `coffeedb_url`) open in Safari only on a tap. The app loads nothing from coffeedb.pro by itself (a test that the view builds no remote image URL).
  - A bean without `roaster` and without `catalogue_coffee`: the screens are as before.
  - Free tier, for every user (ADR 0046 matrix, first row).
  - Strings in en and de; VoiceOver reads "Roaster, <name>, <city>"; 44-point targets.
  - Unit tests of the display model; a UI test with the fixture API. Mac: the `ios` job.

### M7-T17 iOS and texts: the app credit in Settings and the privacy lines
- status: done (2026-12-06: reviewed twice, fixes applied; unit tests, the tests of the screen and the full local UI run passed; owner phone check on the next build)  — before: in-progress (2026-12-06: built on `task/m7-t16-catalogue-on-screens` after T16; "Powered by coffeeDB" and a CoffeeDB paragraph on the Sources page, the CoffeeDB paragraph of `site/` en and de rewritten (offers dropped; no import, Translate or 100 km text was left there), the lawyer checklist without Amazon Translate and the roaster list on the phone. Sources unit and UI tests passed on the Mac; waits for review, the lead's full UI run and the changed privacy lines on #37)
- owner: ios-engineer (app strings and the Settings row) with the docs
- needs: human, at the device check of T28 only: the owner accepts the credit wording and placement (T2); building does not wait. The changed public privacy text goes on the owner's lawyer issue (#37).
- depends: M7-T16
- implements: ADR 0067 points 1 to 3 and consequences (credits); ADR 0053 point 6
- acceptance:
  - The page "Sources" in Settings (`Settings/SourcesScreen.swift`, M2-T146) gains "Powered by coffeeDB", linked to coffeedb.pro and opened only on a tap. No new Settings row and no GeoNames or OpenStreetMap placeholder.
  - The privacy text and the companion page (`site/`, en and de, and the app's texts) say: coffee information can come from CoffeeDB; our server asks it only when the person uses the pick flow or opens such a coffee; only ids and country filters are sent, nothing about the person; the person's saved coffee keeps its name; a tapped link opens their page. Remove what is no longer planned: the import "from time to time", offers, Amazon Translate, and roasters within 100 km.
  - `docs/design/privacy-lawyer-checklist.md` drops Amazon Translate and the roaster list on the phone.
  - Strings en and de; tests of the Sources page. Mac: the `ios` job.

### M7-T18 Human: deploy part 1 to dev and check it on a device
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it checks operator brand links over imported roasters; the one device check is T28.
- owner: human
- needs: human.
  - Approve the dev deploy containing T14.
  - On the admin page, confirm one or two brand links.
  - On the phone, check that a bean of a linked brand shows its roaster and the credits, and that the links open in Safari.
  - Accept or correct the credit wording (ADR 0053 open item 2).
  - Expected cost: pay per request, cents.
- depends: M7-T10, M7-T14, M7-T15, M7-T16, M7-T17
- acceptance:
  - The owner reports the checks, and fix tasks exist for each failure.

### M7-T19 Contract: CoffeeDB mapping tables to vocabulary v5 ids
- status: done (2026-12-04: tables, schemas, `lib/mappings.mjs` and `test/mappings.test.mjs`; contract tests pass; reviewer approved. Mapped: processes 20 of 43, varieties 52 of 152, countries 41 of 87, roast levels 5 of 6; no vocabulary or API change)
- owner: contract-keeper
- depends: M7-T1
- implements: ADR 0053 point 5; CLAUDE.md invariant 2
- acceptance:
  - `contracts/mappings/coffeedb/v1/` holds, each naming `vocabulary_version` 5:
    - processes (43 CoffeeDB ids to `processes` ids or `unmapped`);
    - varieties (152 to `varieties` ids or `unmapped`);
    - countries (ISO-2 to `origins` country ids or `unmapped`);
    - roast levels (`omni` unmapped);
    - tasting-note keywords to the 13 `flavour_categories`.
    - Plus a snapshot of the CoffeeDB reference ids (ids only; no names, descriptions or other CoffeeDB text).
  - A JSON Schema per file, and tests: every target id exists in the named vocabulary version; every snapshot id is mapped or `unmapped`; no id is mapped twice; keywords are lowercase single words or short phrases with no duplicates.
  - `contracts/README.md` documents the directory (not vocabulary, like `aggregation/`).
  - No API change. Stands alone (contract).

### M7-T20 Contract: pick-flow routes and a bean from a catalogue coffee
- status: done (2026-12-05: contract 0.19.0 with the four read routes, `catalogue_coffee_id` on `POST /beans`, the `checkPickFlowRequests` lint, generated files and the iOS client methods; reviewer approved; the full local check with all UI tests passed. Follow-ups: T22 and T25 empty the contract-only lists in `backend/test/api/router.test.ts` and `infra/test/api.test.ts`; until T23 the server answers 404 to a `POST /beans` with `catalogue_coffee_id` and writes nothing, no client sends it)
- owner: contract-keeper
- depends: M7-T3, M7-T19
- implements: ADR 0053 point 7; docs/04 F1 step 4 (the M7 note)
- acceptance:
  - `GET /roaster_countries`: the countries that have roasters, without counts. Per country: `country_id` (a server-generated ULID, kept for life by the import), `label` (response-only `coffeedb` text, CoffeeDB's English country name) and a read-only `country_code` (`^[a-z]{2}$`, response only, for the device's localised region name).
  - `GET /roasters?country_id=<id>`: A to Z, paged by the cursor; `roaster_id`, `name`, `city`, `coffeedb_url`. The filter is the server `country_id`, never an ISO code (ADR 0053 points 2 and 3; invariant 1).
  - `GET /roasters/{roaster_id}/coffees`: paged; `catalogue_coffee_id` (our ULID), `name`, `available`, prefill `BeanAttributes` (vocabulary ids only), `image_id` if copied, `coffeedb_url`.
  - `GET /catalogue_coffees/{catalogue_coffee_id}`: the same, plus `bean_id` when a bean already exists.
  - `POST /beans` gains an optional `catalogue_coffee_id`. It cannot be combined with a barcode (a `not required` rule). A 409 for an existing bean names nothing (the client reads the coffee again to get `bean_id`).
  - Imported text is marked `coffeedb`. All requests take ids only. A lint test fails if any request parameter or body of these routes is a country code or another pattern string that is not an `Id`, a vocabulary id, a barcode or a date.
  - Generated types updated; the contract lint and `scripts/check-no-free-text.sh` pass. Stands alone (contract).

### M7-T71 Decision: how the direct lookup works (addendum to ADR 0067)
- status: done (2026-12-06: addendum to ADR 0067 from CoffeeDB's public API description. All four reads have a source call and the roaster list sorts by name at the source; coffees of a roaster have no stated sort, so the server sorts them. No source call lists the countries that have roasters: the default is the countries call plus one probe per country, once a day, cached; the question of a facet goes to CoffeeDB with #242. No code, no contract change)
- owner: planner (the lead, ADR 0014)
- needs: human, only if CoffeeDB's public API description cannot be read from the Mac without a key; then the owner supplies the file (it is not committed).
- depends: M7-T20
- implements: ADR 0067 points 1 to 6
- acceptance:
  - From CoffeeDB's public API description (no key, no catalogue data), an addendum to ADR 0067 names for each of the four reads and `POST /beans` the source call, its parameters and its page size: roasters of one country, coffees of one roaster, one coffee, one roaster.
  - It says where "the countries that have roasters" and their English names come from without paging the roaster list. If no source call gives them, or none filters roasters by country, the lead asks the owner before T72.
  - It says whether the source can sort by name. If not, the contract's A-to-Z promise changes (T72).
  - It settles, with these defaults unless the description forbids them:
    - our ids are 26-character `Id` values derived from the kind and CoffeeDB's id by a hash, so they are the same for life without a stored list; the way back (our id to theirs) is a cache item of at most 24 hours, kept for good only for a saved coffee;
    - the switch is the Parameter Store value `/cupmark/<stage>/coffeedb-enabled`, on only when it is exactly `on`, re-read at most 60 seconds later, so no deploy or app update is needed;
    - the lookups run in the existing API function with a 3 s source deadline;
    - limits: a shared budget of 800 source calls per clock hour per stage, 100 per user and UTC day, and a pause as long as `Retry-After` after a 429.
  - It records that cached items also reach the table's backups (the question of T2) and that no images are copied.
  - No code and no contract change.

### M7-T72 Contract: the pick flow follows direct lookup
- status: done (PR, reviewed)
- note (2026-12-06, contract-keeper, branch `task/m7-t72-contract-direct-lookup`): built. API 0.22.0: optional `Bean.catalogue_coffee` (`BeanCatalogueCoffee`: `catalogue_coffee_id`, `name` as `coffeedb` text with the bounds of `CatalogueCoffee.name`, `coffeedb_url`; all required); `RESPONSE_ONLY_FIELDS` gains `catalogue_coffee` and `coffeedb_url` (the admin contract passes its own table with `CoffeeDbRoasterUrl`); 503 `CoffeeDbUnavailable` and 429 `CatalogueTooManyRequests` on the four reads and `POST /beans`, pinned by the new lint `checkPickFlowResponses` (refused on every other operation, so bean reads never 503); descriptions without an import; `not_available` = off or not set up (empty roaster page, 404 for the coffee reads and the create); roasters in CoffeeDB's A-to-Z order, coffees sorted by the server A to Z per page; countries built by the server; ids derived by the server, way back 24 h (for good for a saved coffee); archived coffees; `Bean.roaster` from a lookup or the cache only; `image_id` never set. CSV export unchanged (test). No vocabulary change. Backend zod and `API.swift` regenerated; `scripts/ios-scripts.test.mjs` lists the new struct. Contract, backend, infra and script tests and `check-no-free-text.sh` pass. Not breaking. Waits for review and CI.
- owner: contract-keeper
- depends: M7-T71
- implements: ADR 0067 points 3 to 6; ADR 0053 point 3; CLAUDE.md invariants 1 and 2
- acceptance:
  - `Bean` gains an optional read-only `catalogue_coffee`: `catalogue_coffee_id`, `name` (`coffeedb` text, the length of `CatalogueCoffee.name`) and `coffeedb_url`. No request schema reaches it (lint test). The CSV export is unchanged (test).
  - The four reads and `POST /beans` document 503 for "CoffeeDB could not be asked" (down, slow, over our shared budget, or 429 from it); 429 stays the caller's own limit.
  - Descriptions stop speaking of an import. `status: not_available` means lookups are off or not set up; then `/roasters` answers an empty page, the coffee reads 404 and `POST /beans` with `catalogue_coffee_id` 404.
  - Ordering, the meaning of `country_id`, archived coffees and `Bean.roaster` say what T71 decided; `image_id` of a catalogue coffee says that it is not set.
  - `info.version` gets the next minor; backend and Swift types regenerate; `contracts/README.md` follows; the contract lint and `scripts/check-no-free-text.sh` pass. Stands alone (contract).

### M7-T73 Backend: the CoffeeDB lookup calls
- status: done (2026-12-06, reviewed, not yet deployed)
- owner: backend-engineer
- depends: M7-T5, M7-T71
- implements: ADR 0067 points 1 and 2
- acceptance:
  - `backend/src/coffeedb/client.ts` keeps the transport of M7-T5 and offers only the calls T71 names, each for one page or one record. The import calls (`updated_since`, cursor walk, `by-ids`) are removed with their tests.
  - Requests are built from a country filter, CoffeeDB ids and a page position only; a test over the sent URLs and headers shows nothing else and no user data.
  - A source 404 is its own result. The deadline is 3 s. Schemas read only the fields the contract and the mappings need.
  - Made-up fixtures only. Tests with a fake fetch: each call, 404, 429, 403, timeout, oversized and malformed bodies; the key never in a log or error.

### M7-T74 Backend: the switch, the 24-hour cache and the request limits
- status: done (2026-12-06, reviewed, not yet deployed)
- owner: backend-engineer
- depends: M7-T73
- implements: ADR 0067 points 2, 4 and 6; ADR 0053 point 4; ADR 0013
- acceptance:
  - One module is the only caller of the client. Off (no switch value, any value but `on`, an unreadable parameter, no usable key): no source call and, when the switch is off, no key read; callers get "not available" (tests for each).
  - Switching takes effect within 60 s without a deploy (test with a fake clock).
  - Cache items live under `CDB#` with `source: coffeedb`, hold only parsed fields, and carry `expires_at` at most 24 h after the fetch. An expired item that is still in the table is never served (test). A cache hit makes no source call. A failed call caches nothing; a source 404 may be cached for at most 1 h.
  - Limits as T71 set them, counted only for real source calls, with atomic conditional writes so parallel calls cannot overshoot: the shared hourly budget, the per-user daily cap, and the pause after a 429. Distinct results for "caller's cap" and "not reachable". No retry loop and no sleep.
  - Only what was asked is fetched: no prefetch of a next page or of other records (test).
  - One log line per source call with fixed keys and counts (outcome, quota left, duration); no id of a user, no name, text, URL or key.
  - A structural test fails if a CoffeeDB item key does not start with `CDB#`. The nightly rebuild still skips them (test). docs/05 Data model updated.

### M7-T75 Backend: our ids for CoffeeDB records
- status: done (2026-12-06, reviewed, not yet deployed)
- owner: backend-engineer
- depends: M7-T71
- implements: ADR 0053 point 2; ADR 0067 points 2 and 3
- acceptance:
  - A pure function gives the same `Id` for the same kind and CoffeeDB id, different ids across kinds, and values that pass the contract's `Id` pattern (property tests).
  - The way back is an item under `CDB#` holding ids only (and the roaster's slug if a call needs it), with `expires_at` at most 24 h after it was last listed; expired or unknown is "not found".
  - Listing the same record twice, also in parallel, is safe.
  - No CoffeeDB id or slug reaches a response; `coffeedb_url` is built by the server and matches the contract's pattern (tests).

### M7-T21 Backend: coffee lot import, changes walk and weekly reconcile
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: no import, walk or reconcile; loading the T19 mappings through generation moves to T22.
- owner: backend-engineer
- depends: M7-T6, M7-T7, M7-T19
- implements: ADR 0053 points 1, 2 and 5
- acceptance:
  - The import walks `/v1/coffee-lots?enriched=true` with the cursor (full run) or with `updated_since` (daily).
  - Each lot is stored as a `CDB#` item under its roaster: our ULID, name, `available`, `archived`, `coffeedb_url`, mapped attribute ids, mapped flavour category ids, CoffeeDB `image_url` (for T24 only, never returned), fetch time.
  - Unmapped ids are counted per kind and id in the run log.
  - The weekly reconcile sends the stored CoffeeDB ids to `/v1/coffee-lots/by-ids` (200 a call) and deletes the lots that do not come back. A lot that a bean points to is kept as archived (test).
  - Archived lots are kept and excluded from the pick lists.
  - The mapping is loaded from `contracts/mappings/coffeedb/v1` through generation, as for the vocabulary (`check:generated`).
  - Tests: mapping, an unmapped id, a reconcile drop, quota stop mid-walk.

### M7-T22 Backend: pick-flow read routes (free)
- status: done (2026-12-06, reviewed, not yet deployed)
- owner: backend-engineer
- depends: M7-T19, M7-T72, M7-T74, M7-T75
- implements: ADR 0067 points 1, 2, 4, 5 and 6; ADR 0053 points 5 and 7
- note: re-planned 2026-12-05 for direct lookup.
- acceptance:
  - The four read routes of T20 are served through the T74 module, free for every signed-in user, with the user taken from the token only for the cap.
  - Paging uses our signed cursor; one request of ours causes at most the source calls T71 names (test with a counting fake). Order as the contract says after T72. Archived coffees are left out of a roaster's list.
  - `prefill_attributes` come from `contracts/mappings/coffeedb/v1` through generation (`check:generated`), with the mapping's `vocabulary_version`; an unmapped value is left out.
  - Off: `GET /roaster_countries` answers `not_available` with no items, `/roasters` an empty page, the other two 404, and no source call is made (tests).
  - Not reachable is 503; the caller's cap is 429; an unknown or expired id is 404. A failure here changes no other route (test).
  - `bean_id` is set when the pointer of T23 exists. No `image_id`.
  - CoffeeDB text is never logged; responses are `private, no-store`.
  - `CONTRACT_ONLY_PATHS` in `backend/test/api/router.test.ts` is emptied. `backend/README.md` and docs/05 updated.

### M7-T23 Backend: create a bean from a catalogue coffee
- status: done (2026-12-06, reviewed, not yet deployed)
- owner: backend-engineer
- depends: M7-T22, M7-T72
- implements: ADR 0067 points 3 and 4; ADR 0053 point 7; ADR 0005 pattern
- note: re-planned 2026-12-05. It replaces the "no catalogue coffee yet" 404 of `backend/src/api/catalogue.ts`.
- acceptance:
  - `POST /beans` with `catalogue_coffee_id` looks the coffee up (cache first) and creates, in one transaction:
    - an unverified bean with the request's `attributes` as its `picked_attributes` (the user's confirmed values), and the catalogue coffee reference with `link_source: catalogue`;
    - the kept record under `CDB#`, without `expires_at`: CoffeeDB's coffee id (`coffee_id`), the roaster's slug (`roaster_slug`, CoffeeDB's identifier of the roaster), our roaster id, the coffee's name, our ids and `source: coffeedb`, and nothing else from CoffeeDB: not CoffeeDB's roaster UUID or the roaster's name (test over the attribute names);
    - a pointer `CATCOFFEE#<catalogue_coffee_id>` / `BEAN` with our ids only.
  - The answer carries `catalogue_coffee`. A second create for the same coffee is 409.
  - Switch off or unknown id: 404. Not reachable: 503. In each case nothing is written (tests).
  - Rejecting such a bean frees the pointer, so no client gets 409 for a coffee without a `bean_id` (test).
  - No user id in the kept record or pointer; account deletion and the export are unchanged (test). The user id comes from the token. A body with a barcode and a catalogue coffee is 400.
  - The test of today's 404 in `router.test.ts` is replaced.
  - Stands alone (bean store).

### M7-T24 Backend: lazy image copy for catalogue coffees
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: a stored image copy keeps CoffeeDB content longer than the 24 hours the terms allow; catalogue coffees have no picture (a 24-hour image cache is a proposed addition).
- owner: backend-engineer
- depends: M7-T23
- implements: ADR 0053 point 7; ADR 0011; docs/05 "Image copy"
- acceptance:
  - The first `GET /catalogue_coffees/{id}`, or a bean create from it, copies the lot's image once:
    - only from CoffeeDB's image mirror host (an exact allowlist; never the roaster's own host, never a redirect);
    - `Content-Type: image/jpeg` only, 1 MiB, 2.5 s;
    - the same JPEG rewriter strips metadata;
    - stored as `catalogue-coffeedb/<imageId>.jpg`, and the id is saved on the lot item.
  - A PNG or other format is "no image" and is not retried for 30 days.
  - `GET /catalogue_images/{image_id}` serves it behind the token with `Cache-Control: private`.
  - Tests mirror the Open Food Facts image-copy tests.

### M7-T25 Infra: pick-flow routes and the lookup's permissions
- status: done (2026-12-06, reviewed; merged after the dev deploy of T73 to T75, T22, T23 and T13 had run) — before: in-progress (2026-12-06, branch `task/m7-t25-infra-lookup`: routes, the `CoffeeDbParameters` statement on the API role, the two environment names, template tests and docs/05, docs/06 written; tests and `cdk synth --no-lookups` pass; nothing deployed. The lead sets done at merge, which waits for M2-T136.)
- owner: infra-engineer
- depends: M7-T22, M7-T23, M7-T13, M2-T136
- implements: ADR 0067 points 4 and 5; ADR 0053 point 4; ADR 0013; CLAUDE.md invariants 5, 6, 8 and 9
- note: re-planned 2026-12-05. Not merged before M2-T136 is done (new routes would stop that deploy).
- acceptance:
  - The four routes are wired with the app authorizer; the contract-only list in `infra/test/api.test.ts` is emptied.
  - The API role may `ssm:GetParameter` on exactly `/cupmark/<stage>/coffeedb-api-key` and `/cupmark/<stage>/coffeedb-enabled` (decryption as for the cursor key); no other function may (template test). The function gets the two parameter names in its environment.
  - CDK creates neither parameter, so a deploy never turns the switch on or off.
  - No new function, schedule, table, bucket or fixed-fee resource besides the routes and their integrations (template test); no S3 permission added. `cdk synth` passes in eu-central-1 with `cupmark-` names and tags.
  - docs/05 (components, security, outbound hosts: `www.coffeedb.pro`) and docs/06 (ESTIMATE: Lambda time, cache reads and writes, parameter reads; no fixed fee) are updated.
  - Not deployed.

### M7-T26 iOS: types, store and sync for a bean from a catalogue coffee
- status: done (2026-12-06: schema version 10, catalogue create with 409 adoption, 404 parking, 503 and 429 back-off without holding the queue; reviewed; unit tests and the full local UI run passed)
- owner: ios-engineer (the stronger model, as store and sync tasks are)
- depends: M7-T72
- implements: ADR 0067 points 3 and 4; ADR 0053 point 7; ADR 0025
- note: re-planned 2026-12-05. 2026-12-06: built on `task/m7-t26-catalogue-bean-store` (store schema 10, `CatalogueSession`, the engine's 409/404/503/429 rules, ADR 0025 Addendum M7-T26); unit tests of Store, Sync and API types run on the Mac; waits for review and the lead's full `--ui-full` run.
- acceptance:
  - Generated types include `Bean.catalogue_coffee`.
  - The cached bean in the store keeps `catalogue_coffee` (id, name, `coffeedb_url`), in a new schema version with a migration test. `Bean.roaster` and the pick lists are held for the session only, never written to disk (test).
  - The bean create operation in the outbox can carry `catalogue_coffee_id` instead of a barcode.
  - A 409 reads `GET /catalogue_coffees/{id}` and adopts the existing `bean_id`, with the same adoption rules as a barcode bean.
  - A 503 or 429 backs off as ADR 0025 says. A 404 (switched off, or the id is no longer known) parks the operation on the sync issues screen; discard works, and nothing else in the queue is blocked beyond what depends on that bean (test).
  - Offline: the pick flow needs the network, so no offline create path is added.
  - Stands alone (store and sync). Mac: the `ios` job.

### M7-T27 iOS: pick a country, a roaster and a coffee into the confirm screen (free)
- status: done (2026-12-06: reviewed twice, fixes applied; unit tests, the tests of the screen and the full local UI run passed; owner phone check on the next build)  — before: in-progress (2026-12-06, branch `task/m7-t16-catalogue-on-screens`: entry check, country/roaster/coffee screens with paging and credits, confirm screen with create, 409 read-then-use, 404 and offline paths, ADR 0067 addendum M7-T27; `CataloguePickTests` (31) and the related unit suites pass on the Mac, `CataloguePickUITests` (2) and the two describe tests of `AddBagFlowUITests` pass with the fixture API; waits for review and the lead's UI run. Taps from the shelf: 6, screens 5.)
- owner: ios-engineer
- depends: M7-T26, M7-T16, M2-T101
- implements: ADR 0067 points 4 and 5; ADR 0053 point 7; docs/04 F1; owner request of 2026-12-01
- note: re-planned 2026-12-05.
- acceptance:
  - In the add flow, "No barcode? Pick the roaster" sits beside "Describe instead". It is shown only when the device is online and `GET /roaster_countries` answered `ok`; with `not_available`, an error, 503, 404 or a timeout it is not shown, and the rest of the add flow works as before and is not delayed (tests for each).
  - The screens:
    - a country list from `GET /roaster_countries` (the device's localised region name from the read-only `country_code`, the `label` as a fallback, sorted for the locale); the next request carries the server `country_id` only;
    - the roaster list of that country, in the order T72 fixes, with further pages loaded only as the person scrolls;
    - the roaster's coffee list, loaded the same way (name, a tag for not available);
    - then the existing ONE confirm screen of M2-T101, with the attributes prefilled and editable, and the roaster and credits shown.
  - A coffee with a `bean_id` uses that bean and creates none.
  - A list that fails or turns unavailable mid-flow says so in one sentence, offers to try again or describe the bag instead, and loses nothing.
  - Count taps and screens in the PR; a UI test covers the whole flow with made-up fixtures.
  - No picture of a catalogue coffee. Every record shows "Data by coffeeDB", linked and opened only on a tap.
  - No text field or search field (`check-no-free-text.sh`).
  - Free tier.
  - en and de; VoiceOver; Dynamic Type. Mac: the `ios` job.

### M7-T28 Human: key, switch on in dev and check on a device
- status: blocked (waits for T2, T76, T27, T17)
- owner: human
- needs: human, only after CoffeeDB's written reply is on #242 and allows it.
  - Create the dev key on the CoffeeDB account page and store it as SecureString `/cupmark/dev/coffeedb-api-key` in eu-central-1 (standard tier, AWS-managed `aws/ssm` key; never in the repository, a chat or a log). Revoke the exploration key of 2026-12-01.
  - Set `/cupmark/dev/coffeedb-enabled` (String) to `on`.
  - On the phone (a build with T27 and T17): add a bag without a barcode by country, roaster and coffee; check the prefill, the credits, the links, and a second account picking the same coffee. Then set the switch to `off` and check, after a few minutes and a restart of the app, that the pick flow is gone and the saved bag keeps its name. Leave the switch as you want it.
  - Expected cost: pay per request, cents.
- depends: M7-T2, M7-T76, M7-T27, M7-T17
- note: re-planned 2026-12-05. The lead opens the `human` issue when this becomes actionable.
- acceptance:
  - The owner reports the checks, with the switch on and off; the lead reports the lookup log's counts and the quota left; fix tasks for failures.

### M7-T76 Dev: deploy the lookup with the switch off
- status: done (2026-12-06: the server code deployed to dev at f711125 and the infra at ffb76af, both Deploy runs successful; `cdk diff` showed only cupmark- changes: four routes with invoke permissions, one IAM statement on the two parameter names, two environment values, code. Neither CoffeeDB parameter exists in dev (checked with a read-only describe), so the lookup is off. Not run: a call to `GET /roaster_countries` with a token, as the lead has no test token; the off state follows from the missing parameters and is covered by tests. Prod untouched.)
- owner: infra-engineer (run by the Mac lead under ADR 0054; approval of the Deploy run as the owner allowed on 2026-12-05)
- depends: M7-T25, M2-T136
- implements: ADR 0067 point 4; ADR 0054; CLAUDE.md invariants 6 and 9
- acceptance:
  - `cdk diff` of the dev stage shows only `cupmark-` changes: routes, integrations, IAM statements, environment values and code. Anything else stops the task.
  - Neither CoffeeDB parameter exists or is created. After the deploy `GET /roaster_countries` answers `not_available`, and the existing smoke checks pass.
  - The task note records the commit, the time and the result. Prod is not touched.

### M7-T77 Human: prod key, switch and release
- status: blocked (waits for T28 and the production launch, M6)
- owner: human
- needs: human.
  - Only with a written agreement that covers an app that charges money.
  - Approve the production deploy; create the prod key and SecureString `/cupmark/prod/coffeedb-api-key`; set `/cupmark/prod/coffeedb-enabled` to `on`.
  - Publish the privacy and companion texts of T17; list the App Store page on the CoffeeDB account page.
  - Expected cost: pay per request, cents. The CoffeeDB plan is whatever the agreement says.
- depends: M7-T28
- implements: ADR 0067; CLAUDE.md "Stop and ask the human"
- acceptance:
  - The owner reports the pick flow working in the released app, or the switch left off.

### M7-T29 Contract: "roaster says" and roaster rankings (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: contract-keeper
- depends: M7-T20, M4-T3
- implements: ADR 0053 point 8; ADR 0046
- acceptance:
  - `GET /beans/{bean_id}/roaster_notes` (paid): `flavour_categories` (ids), `roast_level`, `process`, `coffeedb_url`. 404 when the bean has no catalogue coffee; 403 `entitlement_required` for free and expired users. No number of any kind.
  - `GET /rankings` gains the `roaster_id` and `roaster_country_id` filters (server ids only; one filter per request, as now).
  - `GET /rankings/roasters`: optional `country_id` (the server id of `GET /roaster_countries`, never an ISO code); items `roaster_id` and `overall` in rank order; paged; `status` `ok` or `not_available`.
  - `findAggregateCounters`, the contract lint and `scripts/check-no-free-text.sh` pass. Stands alone (contract).

### M7-T30 Backend: "roaster says" route (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: backend-engineer
- depends: M7-T29, M7-T21, M4-T8
- implements: ADR 0053 point 8
- acceptance:
  - The route calls `requirePaid` (403 for free and expired, 200 for trial and subscribed, tested with a fixed clock).
  - It reads the bean's catalogue coffee and returns the mapped ids. It never reads an aggregate and is never read by the rebuild (structural test).

### M7-T31 Backend: nightly rebuild with roaster aggregates and ranking facets
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: backend-engineer
- depends: M7-T29, M7-T13, M4-T13
- implements: ADR 0053 point 8; ADR 0035
- acceptance:
  - The rebuild groups counted cups by the bean `META`'s `roaster_link`, operator or catalogue sources only. `roaster_link` carries our `roaster_id` and the roaster's server `country_id`, written by T12 and T23; both are our ids, not CoffeeDB data.
  - It writes `ROASTER#<id>` / `AGG#ALL` (the same item shape as a bean's) and the ranking facets `roaster` (a roaster's beans), `roaster_country` keyed by the server `country_id` (beans of roasters in a country) and `roasters` (best-rated roasters, optionally per country id).
  - Five distinct raters per item and per facet.
  - It never reads a `CDB#` item (structural test). Hiding a roaster whose `CDB#` item is gone (after a purge) is the read route's job (T32).
  - The oracle fixture and property tests of M3-T6 are extended. The run time on the M3-T10 load fixture is noted.
  - Stands alone (aggregate store shape). docs/05 updated.

### M7-T32 Backend: roaster ranking routes (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: backend-engineer
- depends: M7-T31, M4-T12
- implements: ADR 0053 point 8
- acceptance:
  - The new filters and `GET /rankings/roasters` read through `readAggregate` and the ranking items only. A roaster whose `CDB#` roaster item is gone (purged) is left out of the page.
  - Paid only (403 for free and expired).
  - Tests at 4 and 5 raters per facet; a stale list is `not_available`.

### M7-T33 Infra: paid routes and the nightly write to ROASTER#
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: infra-engineer
- depends: M7-T30, M7-T32, M4-T17
- implements: ADR 0053 point 8
- acceptance:
  - Routes wired.
  - `NIGHTLY_WRITE_PARTITIONS` gains `ROASTER#*` (a test pins the list).
  - `cdk synth` and template tests pass. Not deployed.

### M7-T34 iOS: "Roaster says" beside the community numbers (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: ios-engineer
- depends: M7-T30, M4-T23
- implements: ADR 0053 point 8; ADR 0034 point 2 style
- acceptance:
  - On the bag screen and the bean page, entitled users see a "Roaster says" card (flavour category labels from the vocabulary, roast level swatch, process, credit) beside the community numbers, never inside them and never merged into a marker.
  - Free and expired users see nothing there (no teaser text beyond the existing paywall entry).
  - Session-only cache.
  - Tests of the display model for the four entitlement states. Mac: the `ios` job.

### M7-T35 iOS: Explore, best-rated roasters and filters by roaster or country (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: ios-engineer
- depends: M7-T32, M4-T25
- implements: ADR 0053 point 8; docs/04 F4
- acceptance:
  - Explore gains "Roasters": the best-rated roasters (optionally per country, from the `GET /roaster_countries` pick list; requests carry the server `country_id` only), a roaster's beans ranked, and the rankings filter "roaster".
  - The five-rater rule as the server returns it; no number computed on the device.
  - Free and expired users see the locked state.
  - VoiceOver ("Rank 1, <roaster>, overall 8.4"). Mac: the `ios` job.

### M7-T36 Human: deploy part 3 to dev and check it on a device
- status: blocked (parked until the own database is in use, ADR 0061); before: blocked (waits for T33, T34, T35, M4-T31)
- owner: human
- needs: human.
  - Approve the dev deploy containing T33.
  - After the next nightly run, check "Roaster says" and the roaster rankings with a sandbox or trial account, and their absence for a free account.
  - Expected cost: cents.
- depends: M7-T33, M7-T34, M7-T35, M4-T31
- acceptance:
  - The owner's report; fix tasks.

### M7-T37 Script: fetch the English reference descriptions (varieties and processes)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it collects whole CoffeeDB lists to keep and bundle their text, which is a copy.
- owner: backend-engineer
- needs: human, to run it only. The script needs a CoffeeDB key from the environment (the owner's, or the lead's with the owner's OK); the key never enters the repo or a log.
- depends: M7-T5, M7-T19
- implements: ADR 0053 point 9 (owner decision of 2026-12-01: bundled, translated once at development time)
- acceptance:
  - `scripts/coffeedb-reference/fetch.mjs`:
    - reads `/v1/varieties` and `/v1/processing-methods` with the T5 client rules (fixed origin, deadline, no redirects);
    - maps each id to our variety or process id through `contracts/mappings/coffeedb/v1`;
    - writes the English texts with their sha256 to a path outside the repository (the input of T38). An unmapped id is listed and skipped.
  - `--check <file>` compares the current English texts with the hashes in `contracts/reference/descriptions.v<N>.json` and prints the changed, added and removed ids (the lead runs it monthly; a change means a new file version).
  - Tests with a fake fetch; no CoffeeDB text is committed by this task.

### M7-T38 Translate the reference descriptions into German and bundle them
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: bundling CoffeeDB text keeps it longer than 24 hours.
- owner: a general agent (translation), with contract-keeper for the file's schema and tests
- depends: M7-T37, M7-T66, M7-T67
- implements: ADR 0053 points 9 and 9b; ADR 0034 and ADR 0050 (reference data)
- acceptance:
  - The plaintext `contracts/reference/descriptions.v1.json` (`kind`, `format_version` 1, `vocabulary_version` 5, `source: coffeedb`, the credit "Data by coffeeDB"; per variety id and per process id the English source, the German text and the sha256 of the English source; only ids of the mapping) is made and reviewed locally and is **never committed**. Only these are committed:
    - `descriptions.v1.json.age`, encrypted to the public recipient of T66;
    - `descriptions.v1.json.sha256` (the plaintext's hash);
    - `descriptions.v1.sha256.json` (ids and English-source hashes, for T37's `--check`).
    - The English source text of the 195 descriptions is never in the repository in plaintext. T67's guard passes.
  - Review evidence in the PR body: the plaintext sha256, the reviewer agent, its findings and the schema test's result on the plaintext.
  - The app works without the decrypted file (T39: a card without descriptions).
  - Every description has a German text. Terms are consistent with the labels in `contracts/i18n/de.json` (for example the process and variety names), and German coffee terms are used (Aufbereitung, gewaschen, Naturaufbereitung, Röstgrad, and so on).
  - A second agent reviews the German and records the review in the PR. The translation is done once, at development time: no Amazon Translate and no runtime translation.
  - A schema and a test (`scripts/reference-descriptions.test.mjs` or in `contracts/test/`) that runs on the plaintext when present (locally, and in the decrypting jobs) and skips with a notice when not: every id exists in vocabulary v5; both texts are non-empty; no markup; the credit is present.
  - Licence note in the PR: CoffeeDB's terms do not mention translations; the owner's reported approval covers "more information about bean and roasting characteristics" (ADR 0053 Context); the credit is kept.
  - Stands alone (contract data).

### M7-T39 iOS: descriptions on the reference card (free)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it shows the bundled descriptions of T38, which are not built.
- owner: ios-engineer
- depends: M7-T38, M7-T69
- implements: ADR 0053 points 9 and 9b; ADR 0050
- acceptance:
  - The app bundles the decrypted `descriptions.v1.json` only when it exists: a script build phase copies it (T69), never a file reference, so builds without the key still pass. Decoding is defensive, as for `taste.v1.json`: a broken or newer file shows nothing.
  - The reference card shows the bag's variety and process descriptions (the effective attributes of ADR 0052): German for a German locale, English otherwise where the file has it, with "Data by coffeeDB". A missing file, or a missing language for the locale, shows the card without descriptions (tests for both).
  - No route and no network: it works offline.
  - Free tier. Mac: the `ios` job.

### M7-T40 Contract: vocabulary v6 draft from CoffeeDB frequencies
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: contract-keeper
- depends: M7-T21
- implements: ADR 0053 point 9; `contracts/README.md` "Publishing a version"
- acceptance:
  - From the unmapped counts of the dev import (T21's run log, or a local dry-run report), a draft `vocabulary/v6/` (status `draft`; v1 to v5 untouched) proposes:
    - a decaf attribute (a list, for example `caffeine`: `regular`, `decaf`, `unknown`);
    - the process and variety ids that cover the most unmapped lots;
    - labels in en and de.
  - A `CHANGELOG.md` entry with the counts behind each id. A draft `mappings/coffeedb/v2/` naming version 6.
  - Not published. No API change yet.

### M7-T41 Human: approve vocabulary v6
- status: blocked (parked until the own database is in use, ADR 0061); before: blocked (waits for T40)
- owner: human
- needs: human. The owner reviews the draft lists and labels and approves them or asks for changes. No cost.
- depends: M7-T40
- acceptance:
  - The owner's approval is recorded on the issue and in the CHANGELOG.

### M7-T42 Contract: publish v6 and follow it in the API
- status: blocked (parked until the own database is in use, ADR 0061); before: blocked (waits for T41)
- owner: contract-keeper
- depends: M7-T41
- implements: `contracts/README.md` "Publishing a version"
- acceptance:
  - v6 published and locked. `VocabularyVersion.maximum: 6`. `BeanAttributes` gains the decaf field if approved. Enums extended. Mapping v2 published.
  - The backend regenerates and accepts 1 to 6.
  - Deploy order note: backend before app.
  - Stands alone (contract).

### M7-T43 iOS: bundle v6 and the new pickers
- status: blocked (parked until the own database is in use, ADR 0061); before: blocked (waits for T42)
- owner: ios-engineer
- depends: M7-T42
- implements: ADR 0053 point 9
- acceptance:
  - The app bundles v6.
  - The describe and confirm screens and the bag override (ADR 0052) offer the new ids and the decaf picker.
  - The reference card handles the new ids (no group: nothing shown).
  - Mac: the `ios` job.

### M7-T44 Backend: city coordinates from a bundled GeoNames table
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: city geocoding of all roasters needs the whole list.
- owner: backend-engineer
- depends: M7-T6
- implements: ADR 0053, location decision (b)
- acceptance:
  - The lead first records in the PR the GeoNames licence text (CC BY 4.0) and the file used (`cities500` or `cities1000`), as checked on geonames.org.
  - `scripts/geonames/convert.mjs <dump>` writes a compact table: name, ASCII name, alternate names in the Latin script, country code, latitude and longitude rounded to 0.01. Only the countries that have roasters, so the table stays small. The GeoNames dump itself is never committed (it stays outside the repository, like the CQI and recipe sources).
  - The converted table lives at `backend/data/geonames-cities.v1.json` with a header naming the source file, its download date and the licence. It is bundled into the import Lambda only (not the API Lambda, not the app). A test checks its shape and that it holds no other field.
  - The GeoNames credit ("Contains data from GeoNames, CC BY 4.0", linked) is shown on the Settings "Data sources" row of T17 (its placeholder is switched on here or in the iOS task that ships the location list, T49).
  - The import matches each roaster's city plus `country_code` (normalised, alternate names) and stores the rounded coordinate on the roaster item, with `coordinate_source: geonames`.
  - Misses are counted in the run log, and a dry-run report lists the match rate for DE, AT and CH.
  - Tests: Nürnberg and Nuremberg, a district, an ambiguous name within one country (the most populous wins), a miss.

### M7-T45 Backend: Nominatim fallback for unmatched cities (flag off)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: a fallback of T44, which needs the whole list.
- owner: backend-engineer
- depends: M7-T44
- implements: ADR 0053, location decision (b2)
- acceptance:
  - Behind the stage setting `nominatimFallbackEnabled` (default false).
  - For a city GeoNames did not match, the import calls the public Nominatim search once:
    - at most 1 request a second, a few dozen per run at most;
    - a User-Agent that identifies the application with the operator contact from configuration;
    - city plus country only; no user data.
    - The result is cached on the roaster item with `coordinate_source: nominatim` and asked again only when the city changes.
  - The PR records the reading of the OSMF Geocoding Guideline and the Nominatim usage policy. Turning the flag on in a stage is a deploy (human), and only after that record says stored results are acceptable (ADR 0053 open item 5; share-alike UNVERIFIED until then).
  - Tests with a fake server: rate limit, caching, a miss, a 429.

### M7-T46 Contract: the roaster index route (free, no parameters)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: the index is the whole roaster list.
- owner: contract-keeper
- depends: M7-T3
- implements: ADR 0053, location decision (d), point 11 (highlight flag); ADR 0045
- acceptance:
  - `GET /roasters/index` takes no query or path parameter. A test fails if a parameter is ever added, so no position can be sent.
  - Each item: `roaster_id`, `name` and `city` (`coffeedb` text), `country_id` (server id) and a read-only `country_code` (response only), `lat_e2` and `lon_e2` (integers, hundredths of a degree, bounded, optional when unmatched), `has_offers` (boolean).
  - The contract lint and `scripts/check-no-free-text.sh` pass. Free. Stands alone (contract).

### M7-T47 Backend: roaster index route
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: serves the whole roaster list.
- owner: backend-engineer
- depends: M7-T44, M7-T46
- implements: ADR 0053, location decision (d)
- acceptance:
  - Served from precomputed index items written by the import (at most a few item reads), with a cache header of one day.
  - `has_offers` is true when the roaster has an available, not archived lot.
  - Tests: the shape, an unmatched roaster with no coordinates.

### M7-T48 Infra: the index route
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: wires the removed index route.
- owner: infra-engineer
- depends: M7-T47
- implements: ADR 0053
- acceptance:
  - The route is wired with the app authorizer.
  - Template tests and `cdk synth` pass. Not deployed.

### M7-T49 iOS: "Roasters near you" by city distance (free)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: needs the whole roaster list on the phone.
- owner: ios-engineer
- needs: human. CoffeeDB allows the roaster index on devices (T2, question 4).
- depends: M7-T48, M7-T16, M7-T2
- implements: ADR 0053, location decision; ADR 0045
- acceptance:
  - The app downloads the index (refreshed at most daily, kept in the app's caches, deleted by "Remove local data" and account deletion).
  - It computes distances on the device from the one position the nearby search already uses, filters by the roaster radius setting (vocabulary v4), and always lists roasters in the user's own city.
  - It shows "<city>, about N km" (whole kilometres; under 5 km "in or near <city>"), never a map pin.
  - A tap opens the roaster view (T55) with "Find on the map", which runs the existing MapKit search for the name near the city.
  - No request carries a position (a test over the API client calls).
  - Free. Mac: the `ios` job.

### M7-T50 Contract: roaster offers routes (free and paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: contract-keeper
- depends: M7-T20, M7-T46
- implements: ADR 0053 point 11 (owner request of 2026-12-01, later); ADR 0046
- acceptance:
  - Free: `GET /roasters/{roaster_id}/offers`, paged. Each offer has:
    - `catalogue_coffee_id`, `name` (`coffeedb` text), prefill `BeanAttributes` ids;
    - optional `price` (a decimal 0.01 to 10,000, no `multipleOf`), `currency` (`^[A-Z]{3}$`) and `price_as_of` (date), always together or none;
    - `product_url` (response-only `coffeedb` text, the roaster's own link);
    - `coffeedb_url`.
  - `Bean.roaster` and `GET /roasters/{roaster_id}` (a new read of one roaster for the roaster view) carry `has_offers`.
  - Descriptions (ADR 0053 point 9a): `GET /roasters/{roaster_id}` and each offer carry an optional `description` object: `source_text` (the roaster's own text), optional `german_text`, and, with it, `translation` (`x-api-enum`: `reviewed` for Claude's reviewed roaster translations, `machine` for Amazon Translate's lot translations). Both texts are response-only `coffeedb` text with a `maxLength` set here; the lint's per-source limit is raised for these two fields only, with a test.
  - Paid: `GET /roasters/{roaster_id}/offers/community`, paged with the same order. Per offer, `catalogue_coffee_id` and, when a bean exists and has 5 or more raters, `overall` and `raters`; otherwise a per-item `status` `not_enough_ratings`. 403 `entitlement_required` for free and expired users.
  - Only server ids in requests. The contract lint and `scripts/check-no-free-text.sh` pass. Stands alone (contract).

### M7-T51 Backend: offer fields in the coffee import
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it only adds fields to the import; offers by lookup would be re-planned with T50.
- owner: backend-engineer
- depends: M7-T21, M7-T50
- implements: ADR 0053 points 3 and 11
- acceptance:
  - For available, not archived lots only, the import stores price, currency, `product_url` and our fetch date.
  - It drops the price (keeping the link) when the currency is missing, the price is 0, or the price is outside a plausible range per currency. That table is a constant in backend code (`backend/src/coffeedb/`), tested; it is not vocabulary and not a contract file, and it stays out of `contracts/`.
  - It clears the fields when a lot becomes unavailable or archived.
  - `product_url` is stored unchanged, never rewritten; a test that no code path alters it (no affiliate or tracking parameters).

### M7-T52 Backend: free offers route and the roaster read
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: backend-engineer
- depends: M7-T51
- implements: ADR 0053 point 11
- acceptance:
  - `GET /roasters/{roaster_id}` and `/offers` are served from `CDB#` items; free for every signed-in user.
  - A price fetched more than 7 days ago is omitted (the link stays). Tested with an injected clock.
  - No aggregate is read by these routes (structural test).

### M7-T53 Backend: paid offers with community scores
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: backend-engineer
- depends: M7-T52, M4-T11
- implements: ADR 0053 point 11; ADR 0046 points 5 and 6; invariant 4
- acceptance:
  - `requirePaid` first (403 for free and expired).
  - For each offer of the page, the bean is found by the catalogue-coffee pointer (T23) and its overall is read through `readAggregate` only. At 4 raters: `not_enough_ratings` and no number; at 5: `overall` and `raters`. Tests at 4 and 5, stale, and no bean.
  - Up to one aggregate read per offer (at most 100 a page); the cost line goes in the PR.

### M7-T54 Infra: offers and roaster routes
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: infra-engineer
- depends: M7-T52, M7-T53
- implements: ADR 0053 point 11
- acceptance:
  - Routes wired.
  - Template tests and `cdk synth` pass. Not deployed.

### M7-T55 iOS: the roaster view with the CoffeeDB highlight and current offers (free)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: ios-engineer
- depends: M7-T52, M7-T16, M7-T61
- implements: ADR 0053 points 9a and 11
- acceptance:
  - A roaster view opens from a bean's roaster (T16) and, later, from the index (T49).
  - Roaster and offer descriptions: the German text first for a German device locale, otherwise the roaster's own text. A `machine` translation is labelled "Machine-translated" and a `reviewed` one "Translated" (catalogue strings), the source text is one tap away, and "Data by coffeeDB" sits beside every description. All of it is shown with `Text(verbatim:)`.
  - It shows: name, city, country, website, the CoffeeDB highlight (a badge or accent from the theme with the words "Data by coffeeDB" linked), and the current offers.
  - Each offer shows its name and attributes, and the price with its currency and "as of <date>" when present, otherwise only "At the roaster's shop" opening `product_url` in Safari. Each offer carries its "Data by coffeeDB" credit.
  - No price conversion and no affiliate link.
  - Free tier for every user.
  - en and de; VoiceOver reads "<coffee>, 18.60 euros, as of 30 November". Mac: the `ios` job.

### M7-T56 iOS: community scores beside the offers (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: ios-engineer
- depends: M7-T55, M7-T53, M4-T18
- implements: ADR 0053 point 11; ADR 0046
- acceptance:
  - For trial and subscribed users the roaster view reads the paid route and shows "rated 8.1 by 14 drinkers" beside each offer that has one, and "not enough ratings yet" otherwise.
  - Free and expired users see only the offers (no score, and the existing paywall entry at most once per screen).
  - The score is never merged with the roaster's data.
  - Tests of the display model for the four entitlement states. Mac: the `ios` job.

### M7-T57 iOS: highlight CoffeeDB roasters in the nearby section (free)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: matching roasters in the nearby list needs the whole list.
- owner: ios-engineer
- needs: human. CoffeeDB allows the offline index (T2, question 4).
- depends: M7-T49, M7-T55
- implements: ADR 0053 point 11; ADR 0045 (results never stored or sent)
- acceptance:
  - The nearby roaster tiles of ADR 0045 are matched on the device against the downloaded index: normalised name (the ADR 0045 rule) plus the placemark's locality and country.
  - A matched tile gets the CoffeeDB highlight (and an "offers" mark when `has_offers`) and opens the roaster view. Unmatched tiles are unchanged.
  - Nothing about a MapKit result is stored or sent (a test over the API client calls and the store).
  - VoiceOver says "known to coffeeDB". Mac: the `ios` job.

### M7-T58 Human: deploy location and offers to dev and check them on a device
- status: blocked (parked until the own database is in use, ADR 0061; its location checks are dropped by ADR 0067, only the offers could be re-planned)
- owner: human
- needs: human.
  - Approve the dev deploy containing T48 and T54.
  - On the phone, check "Roasters near you" (distances, the city wording, the MapKit step), the highlight, the offers with dated prices or links, and the paid scores with a trial account and their absence with a free one.
  - If the GeoNames match rate for DE, AT and CH is below 90%, decide on the Nominatim flag (after the lead's OSMF record) or on Amazon Location (a cost decision).
  - Expected cost: cents.
- depends: M7-T48, M7-T49, M7-T54, M7-T55, M7-T56, M7-T57
- acceptance:
  - The owner's report; fix tasks.

### M7-T59 Experiment: prefill after a barcode scan (idea D), measured, no app change
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it measures against the imported coffees.
- owner: backend-engineer
- depends: M7-T21, M7-T12
- implements: ADR 0053 point 10
- acceptance:
  - A dry-run report (an operator-invoked mode of the import function or a script against a table export) matches the Open Food Facts product names of catalogue beans whose brand is linked against that roaster's imported coffees. It reports counts of high (0.75 or more), medium and low matches on the same scale CoffeeDB describes.
  - Counts only, no names in the output.
  - A short note in the PR proposes whether to build the prefill. Nothing in the app changes.

### M7-T60 Later: Explore list of coffees on sale from German roasters (paid)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: a cross-roaster list means walking the catalogue.
- owner: planner
- depends: M7-T58
- implements: ADR 0053 point 10
- acceptance:
  - A plan (tasks in this milestone) for a cross-roaster list of current offers from roasters in DE in the paid Explore. Prices only with their date, or the `product_url` link only; no affiliate links; no currency conversion. It reuses the offer fields of T51.

### M7-T61 Backend: import roaster and lot descriptions; Amazon Translate for lots only
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: imports and stores CoffeeDB text.
- owner: backend-engineer
- depends: M7-T6, M7-T21, M7-T50
- implements: ADR 0053 point 9a (owner, 2026-12-01, about 18:40; the lot translation cost is approved)
- acceptance:
  - The import stores each roaster's and each enriched lot's description in its source language (cleaned like other `coffeedb` text, length-limited, never logged), with the sha256 of the source text.
  - Roasters (no Amazon call ever, a test):
    - the German text comes from the roaster file of T65, looked up by CoffeeDB roaster id and source hash. The file is committed only encrypted and decrypted into the import bundle by the deploy (T68, ADR 0053 point 9b);
    - **a missing roaster file is a normal state.** No German roaster text is stored, roasters show their own text, and nothing fails. The tests cover the no-file case, so T61 and T55 work without T65;
    - on a hash match it is stored with `translation: reviewed`;
    - on a mismatch (the roaster changed its text) the German text is marked stale and not served, so the app shows the roaster's own text;
    - the run log counts stale and missing roaster translations.
  - Lots, the Amazon Translate step:
    - calls Amazon Translate `TranslateText` (AWS SDK, eu-central-1, target `de`) only for a text that is new or whose hash changed;
    - skips text that is already German (the roaster's country is DE, AT or CH, or a simple language check) and empty text;
    - stores `german_text`, `translation: machine` and the hash it was made from beside the source.
    - It is idempotent: a second run on unchanged data makes no call (test).
  - Caps: a per-run character cap and a monthly character cap (stage configuration). The monthly count is kept in `CDB#STATE`. At a cap the run stops translating, logs a fixed status and leaves the texts untranslated (shown in the source language). Tests at each cap and across the month boundary.
  - The run log gains `characters_translated`, `texts_translated` and `texts_skipped` (counts only).
  - It changes stored item shapes (the `CDB#STATE` monthly counter, the new description fields), so it is reviewed together with its docs/05 Data model update and is its own PR (not batched with T62).
  - Lot text is not personal data. The PR notes that AWS may use Translate content to improve the service unless the owner sets an AWS Organizations AI opt-out policy, which is an account-level owner setting, not this repository's (invariant 9).
  - Tasting notes are not translated (they map to categories).
  - Tests with a fake translator client; no real call.
  - docs/05 Data model updated.

### M7-T62 Infra: Translate permission for the import role; cost line
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: there is no import role and nothing to translate at import.
- owner: infra-engineer
- depends: M7-T61, M7-T9
- implements: ADR 0053 point 9a; CLAUDE.md invariants 5 and 6
- acceptance:
  - The import Lambda's role (only that role) gets `translate:TranslateText` on resource `*`, because the action supports no resource-level ARN. The policy's comment says why. It has the condition `aws:RequestedRegion` = `eu-central-1`.
  - Template tests: no other role has any `translate:` action; the statement has the region condition; no fixed-fee resource is added.
  - The caps of T61 are stage settings with defaults in `infra/src/config.ts`.
  - docs/06 gains the Amazon Translate line for lot descriptions only (owner-approved; one-off about USD 9 for the EUR enriched lots to about USD 27 for all enriched lots, then about USD 1 a month expected; roaster descriptions cost nothing, Claude translates them, T65; price about USD 15 per million characters UNVERIFIED; the free allowance on the shared account unknown) and notes that AWS Budgets (docs/06: alerts at 10, 25 and 50 USD; M5 scope; only a naming guard exists in `infra/src/guards.ts`) should include it when M5 builds them.
  - Nothing is deployed (the owner's deploys stay gated).

### M7-T63 iOS: roasters within 100 km shown first and highlighted, with their offers (free)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: needs the whole roaster list on the phone; CoffeeDB is to be told (T2).
- owner: ios-engineer
- depends: M7-T49, M7-T55, M7-T57
- implements: ADR 0053 point 10 (the 100 km commitment to CoffeeDB, "presented", owner clarification of 2026-12-01 at about 18:50); ADR 0045
- acceptance:
  - Roasters known to CoffeeDB within 100 km of the user (city-level distance) are shown first and highlighted, with "Data by coffeeDB" and their offers (T55), in the nearby section and the roaster list.
  - The distance is computed on the device from the downloaded roaster index and one device position, only while the app is open. It uses the existing "when in use" permission of the nearby feature: no push or local notification, no background location, no region monitoring, no new permission or App Privacy answer. No request carries a position (a test over the API client calls).
  - The 100 km radius is a constant in `ios/Cupmark/Nearby/NearbyRules.swift`. A unit test pins it to the meters of the 100 km entry of vocabulary v4's `roaster_radii`.
  - Text (en, de) says the distance is to the roaster's city. Free tier. Mac: the `ios` job.

### M7-T64 Affiliate links on CoffeeDB offers
- status: blocked (parked until the own database is in use, ADR 0061); before: blocked (owner: written affiliate terms with CoffeeDB)
- owner: human first, then planner
- needs: human. The owner reports CoffeeDB granted an affiliate system in principle, with the commission and the terms to be negotiated. Needed: the written agreement attached to #242 (commission, which links, tracking parameters allowed, disclosure). docs/03 lists affiliate links as out of scope for version 1, so the owner changes that line. Until then no affiliate link or tracking parameter is put on any CoffeeDB coffee link, and `product_url` stays unchanged (T51's test).
- depends: M7-T2, M7-T55
- implements: ADR 0053 point 10
- acceptance:
  - The written terms are on #242 and quoted in ADR 0053 (an addendum), and docs/03 is changed by the owner. Then the planner plans the tasks: the link format, the disclosure in the app, the counters (ADR 0043 placements) and the privacy text.

### M7-T65 Translate the roaster descriptions into German (reviewed data file)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: translating all roaster descriptions needs the whole list and keeps their text.
- owner: a general agent (translation), with a second agent reviewing; backend-engineer for the file's schema and test
- needs: human, only to fetch the English texts with a CoffeeDB key (as T37).
- depends: M7-T6, M7-T37, M7-T66, M7-T67, M7-T68
- implements: ADR 0053 points 9a and 9b (owner, 2026-12-01: stable texts are translated by Claude as reviewed, versioned data files, committed encrypted)
- acceptance:
  - The T37 script gains a roaster mode. It writes the CoffeeDB roaster id, the English description and its sha256 to a path outside the repository.
  - The translator writes `roaster-descriptions.de.v1.json`: per CoffeeDB roaster id, the sha256 of the English source and the German text. The English text is never committed.
  - A second agent reviews the German in plaintext, before encryption (coffee terms, consistency with `contracts/i18n/de.json`, nothing added or dropped). The PR body records the plaintext sha256, the reviewer and the findings.
  - A schema and a test that run on the plaintext when present and skip otherwise: every entry has a 64-hex hash and non-empty German text with no markup.
  - The repository is public (a recorded fact, checked 2026-12-01). Only these are committed:
    - `backend/data/roaster-descriptions.de.v1.json.age` (encrypted to T66's public recipient);
    - its `.sha256` (the plaintext's hash).
    - The plaintext path is git-ignored, and T67's guard passes.
  - T68 decrypts the file in the deploy and bundles it into the import Lambda only.
  - The import (T61) still treats a missing file as normal.
  - The stale rule (ADR 0053 point 9a) is applied by T61. A periodic translation PR (monthly, or when the run log's stale count passes 25) makes the next encrypted version (`v2`, and on).

### M7-T66 Human: create the age key pair for the encrypted data files
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: no CoffeeDB-derived files are committed, so nothing needs a key.
- owner: human
- needs: human.
  - Create one `age` key pair (`age-keygen`) on the owner's machine.
  - Give the lead only the public key (`age1...`). The lead commits it as `scripts/encrypted-data/recipient.txt`.
  - Store the private key as the GitHub Actions environment secret `CUPMARK_DATA_AGE_KEY` in `dev` and in `prod`, and as an Xcode Cloud workflow environment variable of the same name, marked secret.
  - Keep a backup in the password manager. Never put the private key in the repository, a chat, an issue or a log.
  - Losing it is cheap: re-encrypt the translations to a new key.
  - Rotation means re-encrypting; old versions in git history stay readable with the old key (ADR 0053 point 9b).
  - No cost.
- depends: M7-T1
- acceptance:
  - The public key is on the issue (or in a PR). The owner reports that the three secrets exist (names only).

### M7-T67 Guard: no plaintext CoffeeDB-derived text in the repository
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it guards the derived files of T38 and T65, which are not made.
- owner: infra-engineer
- depends: M7-T1
- implements: ADR 0053 point 9b; CLAUDE.md invariant 8
- acceptance:
  - `.gitignore` lists the plaintext paths: `contracts/reference/descriptions.v*.json`, `backend/data/roaster-descriptions.de.v*.json`, and the decrypted outputs.
  - `scripts/check-encrypted-data.mjs` runs in CI (`ci.yml`). It fails if:
    - a plaintext file of those names is tracked;
    - a `*.age` file lacks the age header (`age-encryption.org/v1`);
    - a `*.age` file has no `.sha256` beside it;
    - `scripts/encrypted-data/recipient.txt` is not a single valid `age1` recipient;
    - any file holds something that looks like an age private key (`AGE-SECRET-KEY-`).
  - A node test builds a temporary tree for each case.
  - `scripts/encrypted-data/encrypt.sh <plaintext>` encrypts to the committed recipient and writes the `.sha256`. It needs no secret.

### M7-T68 CI: decrypt in the deploy workflow before the backend bundle
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: there are no encrypted CoffeeDB files and no import bundle.
- owner: infra-engineer
- depends: M7-T67
- implements: ADR 0053 point 9b
- acceptance:
  - In `.github/workflows/deploy.yml`, the dev and prod jobs get a step before "Build backend bundles" that runs `scripts/encrypted-data/decrypt.sh`:
    - it installs `age` from a pinned release checked against its sha256;
    - it decrypts every `backend/data/*.age` with `CUPMARK_DATA_AGE_KEY`, from the job's environment;
    - it checks each plaintext against its `.sha256`.
  - `backend/scripts/build.ts` copies the decrypted `backend/data/roaster-descriptions.de.v*.json` into the `coffeedb-import` bundle only. A test checks that no other bundle gets it.
  - Rules:
    - no `.age` files: nothing happens;
    - in the deploy jobs, `.age` files with a missing secret, a failed decryption or a hash mismatch fail the job loudly before anything is built or deployed;
    - `ci.yml` never decrypts, and the backend tests pass without the plaintext.
  - A script test uses a throwaway key pair made in the test (never committed): the success path, the wrong key, a tampered file, the missing secret.
  - The secret is never echoed (`::add-mask::`); third-party actions stay pinned.
  - Nothing is deployed by this task.

### M7-T69 CI: decrypt in the Xcode Cloud build; copy the file into the app only if present
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: there is no encrypted file to put into the app.
- owner: infra-engineer (with ios-engineer for the build phase)
- depends: M7-T67
- implements: ADR 0053 point 9b; ADR 0036 (Xcode Cloud is the TestFlight route)
- acceptance:
  - `ios/ci_scripts/ci_post_clone.sh`, which Xcode Cloud runs from the `ci_scripts` folder next to `ios/Cupmark.xcodeproj`:
    - installs `age` (pinned release, checked against its sha256);
    - decrypts `contracts/reference/descriptions.v1.json.age` with `CUPMARK_DATA_AGE_KEY` and checks the `.sha256`;
    - fails the build loudly on a missing secret, a decryption failure or a mismatch when the `.age` file exists.
  - The app target has a script build phase that copies the decrypted `descriptions.v1.json` into the bundle only if it exists. No Xcode file reference to it, so the GitHub `ios` job, forks and Dependabot builds pass without the key.
  - Tests: the script on Linux with a throwaway key; a unit test that the app works without the file (T39).
  - `needs-mac-verification` until a macOS run passes. The first Xcode Cloud build with the secret is checked by the owner (the next TestFlight build).

### M7 Proposed additions (not in the queue; the owner or lead decides)
- **A picture for a catalogue coffee** from a cache of at most 24 hours (it replaces the removed T24; needs a new decision).
- **A "hide" setting for one roaster or coffee** for a roaster's takedown request: the cache expires by itself, but a kept coffee name stays.
- **A roaster on a scanned coffee by lookup** (operator brand links without the name matching of T11; the contract of T4 and T70 exists).
- **One roaster's current offers by lookup** (a smaller re-plan of T50 and T52 to T56).
- **Roaster logos:** not used; they belong to the roasters.
- **Hide roasters with nothing on offer** if CoffeeDB's roaster record carries a count of offered coffees (ADR 0070 point 1.5; M7-T81 reports whether it does).
- **The roaster's website on the browse roaster page** (needs a one-roaster route; ADR 0070 point 2.3).
- **"Put on my shelf" from "Browse roasters"** (the pick flow's confirm screen from a browsed coffee; browse is read-only by ADR 0070).

### M7 Offered coffees, Explore on the title screen, browse and near me (owner, 2026-12-06; ADR 0070)

The owner's three requests of 2026-12-06, after the pick flow on his phone in dev: only offered coffees; Explore as a section of the title screen that browses specialty roasters; roasters within 100 km. Design: ADR 0070 (lead, ADR 0014; pay-per-request cents, no owner cost decision). Every task names its batch (`- batch:`), as in M8 (ADR 0063):

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (contract) | M7-T80 | first; everything below waits for it |
| server-browse | M7-T81, T82, T83 | offered-only coffee lists, roaster pages of 200, the GeoNames city table |
| alone (deploy) | M7-T84 | dev deploy of the server by the Mac lead (ADR 0054) |
| ios-browse | M7-T85 to T88, M7-T79, M2-T171 | one full UI run for the batch (`scripts/local-check.sh --ui-full`) |
| alone (store and sync) | M7-T78 | unchanged, not in a batch |
| alone (human) | M7-T89, T90 | the phone check; #37 and #242 |

### M7-T80 Contract: offered-only coffee lists; roaster pages up to 200
- status: in-progress
- note: contract-keeper, 2026-12-06: API 0.24.0 on `task/m7-t80-contract-offered`. Offered-only wording on `GET /roasters/{roaster_id}/coffees`, `GET /catalogue_coffees/{id}` keeps `available: false` and says so, `GET /roasters` takes its own `RoasterLimitQuery` (1 to 200, default 50), `RoasterPage.items` `maxItems` 200; `LimitQuery` unchanged. Backend zod and Swift types regenerated. Additive, no vocabulary change. Waits for the `reviewer`. The server's `parseLimit` and the app's `APIClient.limitRange` still stop at 100 until M7-T82 and the ios-browse tasks.
- owner: contract-keeper
- batch: alone (contract)
- depends: none
- implements: ADR 0070 points 1.1, 1.2 and 3.4
- acceptance:
  - `GET /roasters/{roaster_id}/coffees`: the description says only coffees the roaster offers are listed (not available and archived are left out), pages are full except at the end of the list or after the server's bounded read-on (ADR 0070 point 1.3, with `next_cursor` set), and `available` is always `true` in a list answer (kept so 0.22.0 clients decode). A roaster with nothing on offer answers an empty page.
  - `GET /catalogue_coffees/{id}` keeps answering `available: false` for a coffee no longer offered or archived; its wording says so explicitly.
  - `GET /roasters` takes its own `limit` parameter, 1 to 200 (default 50); `RoasterPage.items` `maxItems` 200. The shared `LimitQuery` is unchanged for every other route.
  - The version is the next minor after `main` (M8-T1 took 0.23.0); `CHANGELOG` entry; the contract lint, `findAggregateCounters` and `scripts/check-no-free-text.sh` pass. Generated types (backend zod, iOS) regenerated with `check:generated`. Stands alone (contract).

### M7-T81 Backend: only offered coffees in a roaster's list, pages filled
- status: done
- owner: backend-engineer
- batch: server-browse
- depends: M7-T80
- note: backend-engineer, 2026-12-06 (CoffeeDB offered-count answer, from the published API description at https://www.coffeedb.pro/api/openapi.json, read 2026-12-06): yes. The `Roaster` schema has `coffee_lot_count` and `coffee_lot_available_count` (integers), but both are described as "Single-record endpoint only": `GET /v1/roasters/{slug}`, not the country list. So hiding roasters with nothing on offer would need one call per roaster (or a `fields=` request on the list that the description says does not carry them; the build did not test that against the live service). Nothing is built on it.
- implements: ADR 0070 points 1.1 to 1.4 and 1.6; ADR 0067 addendum of 2026-12-06 (the `available` filter of the source)
- acceptance:
  - The source call of a roaster's coffee list sends `available=true` (test with a fake source asserting the query). Anything archived or `available: false` that still arrives is dropped; every listed item has `available: true` (test).
  - Page filling: when dropping leaves a page short and the source says more follow, the server reads the next source page in the same request, at most two extra source calls; the answer is then full, or ends the list, or carries `next_cursor` after the two extra calls (tests for each with a counting fake). No call beyond that and no prefetch (test).
  - Cache: offered-only pages under the sort key `OFFERED#<offset>` (fixed offsets of 200), never the old `COFFEES#…` items (test that an old item is not served); TTL at most 24 h as before.
  - The log line gains a `dropped` count (a number only; no name or id).
  - The PR says, from CoffeeDB's published API description, whether the roaster record has a field with a count of offered coffees (input for the proposed addition "hide roasters with nothing on offer"); nothing is built on it here.
  - `GET /catalogue_coffees/{id}` and `POST /beans` with a catalogue coffee are unchanged (`available: false` still answered; existing tests pass).
  - docs/05 Data model (the cache rows) and `backend/README.md` updated.

### M7-T82 Backend: roaster pages read at fixed offsets of 200 and cut for any limit
- status: done
- owner: backend-engineer
- batch: server-browse
- depends: M7-T80
- implements: ADR 0070 point 3.4; ADR 0067 addendum of 2026-12-06 (limits and the 1,000 cap)
- acceptance:
  - `GET /roasters` reads CoffeeDB only in pages of 200 at offsets 0, 200, 400, 600 and 800 (`order=name`), cached per source page under `CDB#COUNTRY#<code>` / `ROASTERS200#<offset>` for at most 24 h; app pages of any `limit` 1 to 200 and any cursor are cut from them (tests: limit 50, 100 and 200 over a fake country of 450 roasters make 3 source calls in all, and the same request twice makes none).
  - A country with more than 1,000 roasters ends at 1,000 without an error (test); nothing beyond offset 800 is asked.
  - The order across pages stays CoffeeDB's A to Z (test); the cursor stays signed and opaque.
  - `parseLimit` becomes specific to each route: `LIMIT_QUERY` stays at 100 for every other route (router.test.ts:497 holds). The tests that pin `/roasters?limit=101` to 400 and the source call at offset 990 change (201 becomes the new 400 case); the `planPage` comment in catalogue-coffees.ts and backend/README.md ("`limit` 1 to 100") are updated. The per-user cap and the hourly budget count only real source calls (test).
  - docs/05 Data model updated (the old `ROASTERS#<offset>#<limit>` row replaced).

### M7-T83 Data: the GeoNames city table for "Roasters near me"
- status: done
- owner: infra-engineer (scripts and data)
- batch: server-browse
- depends: none
- implements: ADR 0070 point 3.5; ADR 0053 open item 5 (licence check before commit)
- acceptance:
  - Before anything is committed, the PR body records the GeoNames licence text as published on geonames.org (CC BY 4.0), the date read and the exact file (`cities1000.zip`, its size and sha256). If the licence is not CC BY 4.0, the task stops and asks the lead.
  - `scripts/geonames/convert.mjs <path-to-cities1000.txt>` (the dump stays outside the repository) writes `contracts/reference/cities.v1.tsv` (or a compact JSON, chosen and justified in the PR): per place name, ASCII name, country code, latitude and longitude rounded to 0.01 degrees, population; Latin-script alternate names only for places of 50,000 people or more, deduplicated after normalisation. A header line names the source, licence and credit.
  - Size reported in the PR; at most 6 MB (else alternate names below 100,000 people are dropped, and the PR says so). The converter is deterministic (same input, same bytes) and has a node test over a small made-up sample (rounding, the alternate-name rule, deduplication, the header).
  - `contracts/reference/README.md` (or the nearest index) lists the file as reference data, not vocabulary; a new GeoNames file becomes `cities.v2`, never an edit.

### M7-T84 Dev: deploy the offered-only lists and the roaster pages
- note: backend-engineer, 2026-12-06: after the deploy, a coffee list that is already open with an old numeric cursor may show Try Again until it is reopened (the cursor format is now `<source page offset>-<items served>`).
- status: done (2026-12-06: deploy run 47706110359, diff showed only Lambda code)
- owner: infra-engineer (run by the Mac lead under ADR 0054)
- batch: alone (deploy)
- depends: M7-T81, M7-T82
- implements: ADR 0054; CLAUDE.md invariants 6 and 9
- acceptance:
  - `cdk diff` of the dev stage shows only `cupmark-` code changes (no new route or resource); anything else stops the task. Any deploy hold the lead has recorded applies.
  - After the deploy the existing smoke checks pass; with the switch as the owner left it, a roaster's list in the dev app shows no "no longer offered" coffee (checked on the phone in M7-T89).
  - The task note records the commit, the time and the result. Prod is not touched.

### M7-T85 iOS: Explore as a section of the title screen; its row leaves Settings
- status: done
- owner: ios-engineer
- batch: ios-browse
- depends: M7-T80
- implements: ADR 0070 points 2.1, 2.2 and 2.4; reverses the ADR 0046 addendum of 2026-12-06 (owner request 2)
- acceptance:
  - In `Shelf/ShelfScreen.swift`, between `NearbySection` and the "Your bags" header: a `ThemeSectionHeader` "Explore" / "Entdecken" (`home-explore-header`) and card rows "Browse roasters" (`home-explore-browse`), "Roasters near me" (`home-explore-near`) and "Rankings and community numbers" (`home-explore-community`, opens `ExploreRoute`, unchanged locked state for free and expired users).
  - The first two rows show only when `GET /roaster_countries` answered `ok` with at least one country (the pick flow's rule and its session answer, no second request); `not_available`, an error or no answer within 8 s hides them and nothing waits (tests per case). The community row is always shown.
  - Settings no longer has the Explore row (`settings-explore` gone; Statistics stays first). Existing Explore UI tests start from the title screen.
  - VoiceOver order top to bottom, 44 pt targets, Dynamic Type, Reduce Transparency; no new colour pairing (or it is pinned in `check-ios-colours.mjs`). `docs/design/title-screen-look.md` (layers list) and docs/04 F4 ("In the app") updated.
  - UI test `ExploreSectionUITests.testTheTitleScreenHasExploreAndSettingsDoesNot`. Strings en and de.

### M7-T86 iOS: "Browse roasters", and offered-only lists in the pick flow
- status: done
- owner: ios-engineer
- batch: ios-browse
- depends: M7-T80, M7-T85
- implements: ADR 0070 points 1.5, 1.7 and 2.3; docs/04 F1 and F4
- acceptance:
  - An empty page that carries `next_cursor` means "read on", not "nothing on offer" (the server's bounded read-on can end short with a cursor).
  - "Browse roasters" opens the pick flow's country and roaster lists (`Catalogue/`, reused, not copied) in a browse mode; a roaster opens a read-only roaster page: name, city, the country (system region name), and its offered coffees, each with name, the mapped origin, process and roast level as vocabulary labels and "Data by coffeeDB" linked to its `coffeedb_url` (Safari only on a tap). Nothing is picked, saved, stored or queued (test over the store and the outbox).
  - Pick flow: the "no longer offered" tag is gone from coffee lists; a roaster with no offered coffee says "This roaster offers no coffees at CoffeeDB right now." with "Describe the coffee instead" (pick flow) or nothing more (browse). A saved bean of a coffee no longer offered keeps its name and credit (existing tests pass).
  - Paging, failures and "Try Again" as in the pick flow; no search field (`check-no-free-text.sh`).
  - Tests: `CatalogueBrowseTests`; UI test `CatalogueBrowseUITests.testBrowseACountryARoasterAndItsOfferedCoffees` with made-up fixtures. Strings en and de; VoiceOver reads "Roaster, <name>, <city>". docs/04 F1 says the pick flow lists offered coffees only.

### M7-T87 iOS: the city table and the roaster-city matcher (pure)
- status: done
- owner: ios-engineer
- batch: ios-browse
- depends: M7-T83
- implements: ADR 0070 points 3.2, 3.5 and 3.6
- acceptance:
  - `contracts/reference/cities.v1.*` is bundled like the other reference files; a loader reads it lazily off the main thread, once per session, and an unreadable file means "near me not available" without a crash (test).
  - `Nearby/RoasterCityMatcher.swift` (pure, no CoreLocation, no UI): the normalisation and lookup rules of ADR 0070 point 3.6 (case and diacritics, ß, digits and parentheses dropped, the separator rule both ways, St./Sankt, most people wins, no fuzzy guess), only within the given country. Unit tests over a small fixture table: München/Munich/Muenchen, Nürnberg/Nuremberg, "Berlin-Kreuzberg", "80331 München", "Frankfurt" (most people), "St. Gallen"/"Sankt Gallen", a miss, a city in the wrong country.
  - The loader parses the `=XX` country sections as described in the header of `cities.v1.tsv`. Lookup has two tiers: name and ASCII name first, alternate names only when that misses; a fixture case where a big city's alternate name equals a smaller place's name (the smaller place wins, test).
  - `NearbyRules` gains the 100 km constant, pinned by a unit test to `km_100` of `roaster_radii` in the bundled vocabulary (invariant 2), and "the countries within 100 km of a position" from the table (test: a Munich point gives DE and AT).
  - Performance: matching 1,000 roasters takes under 200 ms on the simulator (test with a measured bound).

### M7-T88 iOS: "Roasters near me"
- status: done
- owner: ios-engineer
- batch: ios-browse
- depends: M7-T82, M7-T85, M7-T86, M7-T87
- implements: ADR 0070 points 3.1, 3.3, 3.7 and 3.8; ADR 0045 (when in use only); ADR 0053 point 10 (100 km)
- acceptance:
  - Opening the screen takes one position through the existing location service (when in use; the system prompt if not determined; denied shows one sentence and a button to the Settings app; no background location, no region monitoring, no notification). The Nearby switch does not hide it.
  - `APIClient.limitRange` and the `pageQuery` guard allow 200 for `listRoasters` only and keep 100 elsewhere (APIClientTests unchanged for other routes).
  - It reads `GET /roasters` with `limit` 200 to the end of the list for each country within 100 km that `GET /roaster_countries` lists, requests carrying only `country_id`; nothing is written to disk and nothing is read in the background or ahead (tests). A test over every API request made fails if any carries a coordinate or anything derived from the position.
  - Shows "Within 100 km", nearest first, "<city>, about 12 km" (under 5 km "in or near <city>"), the city-centre line, "Data by coffeeDB" per row; a tap opens the roaster page of M7-T86. Then "Town not recognised": the own country's unmatched roasters and those without a city, A to Z, no distance. Always the line "Only roasters that CoffeeDB lists. Apple Maps finds others in the Nearby section."; with none within 100 km "CoffeeDB lists no roaster within 100 km of you."; a list cut at 1,000 says it is incomplete (tests over the display model).
  - The privacy wording (`site/index.html`, `site/de/index.html`, `docs/design/privacy-lawyer-checklist.md`) also says our server asks CoffeeDB when the title screen opens (the Explore section's country check, M7-T85). `RoastersNearMeTests` asserts `ExploreSectionModel.hasNearMeScreen` is true; M7-T88 flips it.
  - The Sources page gains "Contains data from GeoNames (geonames.org), CC BY 4.0", linked. `site/index.html` and `site/de/index.html` get the sentence of ADR 0070 point 3.8 and name browse and near-me in the CoffeeDB paragraph; `docs/design/privacy-lawyer-checklist.md` gets the lines for #37. The permission prompt is unchanged.
  - Tests: `RoastersNearMeTests`; UI test `RoastersNearMeUITests.testNearMeListsMatchedRoastersByDistanceAndTheUnrecognisedApart` with a fake position and fixtures. Strings en and de; VoiceOver reads "<name>, <city>, about 12 kilometres". docs/04 F4 updated.

### M7-T89 Human: check browse, near me and offered-only lists on the phone
- status: blocked (owner action; waits for M7-T84 and the ios-browse batch)
- owner: human
- batch: alone (human)
- needs: human. On a TestFlight build with the dev switch on: the Explore section's place on the title screen and its three rows; "Browse roasters" to a roaster's offered coffees; a pick-flow coffee list without "no longer offered" entries; "Roasters near me" in Munich (Germany and Austria read; distances; the unrecognised group); Settings without Explore; en and de. Also say whether your local roasters are in CoffeeDB's Germany list at all. Also: swipe back from the left edge, starting on the bag title, still goes back (M2-T171). A `human` issue with this checklist is opened when actionable.
- depends: M7-T84, M7-T85, M7-T86, M7-T88
- implements: ADR 0070
- acceptance:
  - The owner reports each step as pass, or a fix task exists for each failure.

### M7-T90 Human: the privacy delta to the lawyer (#37) and the near-me question to CoffeeDB (#242)
- status: blocked (owner action; actionable when M7-T88 is merged)
- owner: human
- batch: alone (human)
- needs: human. (1) Pass the lines of `docs/design/privacy-lawyer-checklist.md` added by M7-T88 (the near-me sentence, browse and near-me in the CoffeeDB paragraph, the GeoNames credit) to the lawyer on #37. (2) Add to the next message to CoffeeDB on #242: may the app read one country's full roaster list when a person opens "Roasters near me", held for that screen only, through our 24-hour cache (ADR 0070 point 3.3)? Neither blocks dev work; both are needed before the production switch (M7-T77).
- depends: M7-T88
- implements: ADR 0070 points 3.3 and 3.8
- acceptance:
  - The lawyer's answer and CoffeeDB's reply are recorded on the issues and in ADR 0070; each change they ask for becomes a task.

### M7-T98 Design: "New today", three fresh German coffees a day as bags on the title screen
- status: done (ADR 0073, 2026-12-07: UTC day; pool of the newest offered lots, up to 3 source calls a day, German roasters filtered from each lot's roaster because the lots `country` filter is the origin; fresh = released within 30 days, else newest; one per roaster, pictures first, weekly slot instead of a 14-day list; the pick is stored once a day as ids only with the day's end as TTL; its own switch beside the lookup switch; section between Nearby and Explore; no owner decision)
- owner: planner
- batch: alone (design)
- depends: M7-T91
- implements: owner request of 2026-12-07 ("build that: reuse the shelf, pick 3 at random from Germany every day and create bags; clicking them leads to the coffee page")
- acceptance:
  - ADR 0073 fixes the feature. Facts from CoffeeDB's API description: `GET /v1/coffee-lots` sorts `-released` (newest first, the default), filters `available=true` and `country`, and carries `released_at`, `created_at`, `updated_at`. Proposal to confirm in the ADR: once a day the server takes the newest offered coffees of roasters in Germany (for example the 60 most recently released, one source call, cached for the day), picks 3 at random with a generator seeded by the date (so every user sees the same three that day, the cost stays one source call a day, and no one's choice is stored), preferring coffees with a picture and at most one per roaster. The country is Germany as the owner asked; the ADR says how a later country choice would work (the user's country from the Nearby or the roaster countries list), not built now.
  - The three show as bag cards of the shelf look in a "New today" section of the title screen (between Nearby and Explore, or inside Explore: the ADR places it after a look at the screen). They are not bags on the user's shelf: nothing is saved, synced or counted; they are a picture of a bag with the coffee's name and roaster. A tap opens the coffee page of M7-T91/T95 (picture, details, credit, "Add to shelf"); only "Add to shelf" creates a real bag.
  - Cost and privacy: one CoffeeDB call per day per country at most (inside the hourly budget of ADR 0067; paused by the lookup switch and by the 429 rule), cache for the day only (24 h cap), no user data to CoffeeDB; the privacy wording gets one line (the server asks CoffeeDB once a day for new coffees; no user is involved). When the source has no answer the section is hidden, never an error.
  - It says what "random" means for fairness to roasters (at most one per roaster; a coffee shown today is not shown again within 14 days, which needs a small stored list of ids for 14 days, or is left out if it costs a table: ADR decides), and the default taken for each open point.

### M7-T99 Contract: the daily coffees
- status: done
- owner: contract-keeper
- batch: alone (contract)
- depends: M7-T98, M7-T92
- implements: ADR 0073
- acceptance:
  - `GET /catalogue_daily` (token required; no query parameter now, Germany only; a later `country_id` is a proposed addition, ADR 0073 point 1.8): answers up to three `CatalogueCoffee` items with their roaster and `image_id` (as M7-T92), the UTC date they are for (`date`), and `next_change_at` (next 00:00 UTC); 503 when CoffeeDB cannot be asked, 429 like the pick flow. Response only, no request body. API version bumped, generated types updated, lints and tests pass; the route is in the infra route list as not yet wired until M7-T101.

### M7-T100 Backend: pick and serve the daily coffees
- status: done (not deployed: the route and the parameter are wired by M7-T101; the German-lot source is `GERMAN_LOT_SOURCE` in `backend/src/coffeedb/daily.ts`, `lot_roaster` until the lead's one live read, fallback `roaster_list`; the lot's roaster field names are in `parsePoolLot` and `FIELDS.newestLots` and are to be confirmed by that read)
- owner: backend-engineer
- batch: server-daily
- depends: M7-T99, M7-T93
- implements: ADR 0073; ADR 0067 (budget, 24 h cache, switch)
- acceptance:
  - First, the lead confirms on one live dev read that a lot carries its roaster's country (the lots `country` filter is the origin, so it is not used); fallback: the cached German roaster list as a slug set (ADR 0073). The handler walks the newest offered lots (`order=-released`, `available=true`, up to 3 pages of 200, stop at 40 German lots), keeps lots of German roasters, and picks 3 as ADR 0073 point 1 says: fresh (released within 30 days) first else newest, one per roaster, pictures first, weekly slot, mulberry32 seeded from `cupmark-daily|<country>|<date>`. The pick is stored once per UTC day by a conditional put as `CDB#DAILY#<country>#<date>` holding ids, UUIDs and roaster slugs only, TTL the end of the UTC day; display data comes from the 24 h coffee cache or `GET /v1/coffee-lots/{id}`; a 404 coffee is dropped. Tests with a fake source: the same date and pool give the same three, another date other ones, a changed pool does not change a stored pick, two concurrent builds give one pick, the item holds no name or address, TTL is the day's end, fewer than three gives fewer, none gives an empty list (an hour's TTL). Costs counted as real source calls only (shared hour budget and a daily cap of 10 for this job, not the user's 100). A second switch `/cupmark/<stage>/coffeedb-daily-enabled` (on only when exactly `on`) next to the lookup switch; either off, or paused, gives 503 and no source call, as the pick flow does. Picture copies are made at build time.
  - Picture addresses pass the M7-T93 check; the log line carries counts only. docs/05 and backend README updated; backend tests pass.

### M7-T101 Infra: route for the daily coffees
- status: done (not deployed; the lead sets `/cupmark/<stage>/coffeedb-daily-enabled` by hand)
- owner: infra-engineer
- batch: server-daily
- depends: M7-T99
- implements: ADR 0073
- acceptance:
  - Names from M7-T100: environment variable `COFFEEDB_DAILY_SWITCH_PARAMETER` on the API function with the value `/cupmark/<stage>/coffeedb-daily-enabled` (a name matching `^/cupmark/(dev|prod)/coffeedb-daily-enabled$`), and `ssm:GetParameter` on exactly that parameter's ARN; no other new environment variable, resource or permission (the job's counters and the pick are items in the existing table).
  - The route is wired to the API function (token required) in `infra/src/routes.ts`; the CONTRACT_ONLY list in `infra/test/api.test.ts` loses it; the API function may read `/cupmark/<stage>/coffeedb-daily-enabled` (test); no new resource, no fixed cost (invariant 5); `cdk synth` and infra tests pass; docs/05 and docs/06 updated.

### M7-T102 iOS: the "New today" section with bag cards
- status: done (verified on the Mac simulator: NewTodayTests, APIClientTests, NewTodayUITests and ExploreSectionUITests pass; the full UI suite is run by the batch; the phone check is M7-T103)
- owner: ios-engineer
- batch: ios-daily
- depends: M7-T100, M7-T94, M7-T95
- implements: ADR 0073
- acceptance:
  - The title screen shows "New today" / "Neu heute" directly under Nearby and above Explore (ADR 0073 point 5; ADR 0070 gets a pointer line) with up to three bag cards in the shelf's look, without rating, count, date or shelf actions (the shelf's bag art and card plate in a new card view, see the ADR 0073 addendum of M7-T102; picture from M7-T94 when there is one), read once per day per sign-in from `GET /catalogue_daily` (not at every opening; the session keeps the answer); nothing is stored in the store, outbox or export (test). The section is hidden when the lookup is off, the answer is empty or fails (tests for each).
  - A tap on a card opens the coffee page (M7-T95); "Add to shelf" there creates the bag as the pick flow does. The cards are plain buttons with VoiceOver "<coffee>, <roaster>, new today"; Dynamic Type; strings en and de; the privacy wording (site en/de, lawyer checklist) gets the once-a-day line.
  - Tests over the display model; UI test with fixtures: three cards, tap opens the coffee page, add puts a bag on the shelf. docs/04 and `docs/design/title-screen-look.md` updated.

### M7-T103 Dev deploy and phone check of "New today"
- status: blocked (needs the dev deploy by the Mac lead after M7-T100 and T101; then owner action)
- owner: human
- depends: M7-T101, M7-T102
- acceptance:
  - Read-only `cdk diff`, dev deploy (ADR 0054); the lead sets `/cupmark/dev/coffeedb-daily-enabled` to `on` (standard parameter, no fee). Then one at a time on the phone: three German coffees show; the same three after reopening; a tap opens the coffee page; Add to shelf works; the section is gone when the lookup is off.

### M7-T91 Design: CoffeeDB pictures next to coffees, and an Add to shelf button
- status: done (ADR 0072, 2026-12-07: option A kept; the roaster logo is left out; the picture host is learned by the lead from a live dev read and starts as an empty allowlist; the brand page could not be fetched by the planner and is read in the T93 step)
- owner: planner
- batch: alone (design)
- depends: M7-T88
- implements: owner request of 2026-12-07 ("most coffee pages have pictures: show them next to the coffee with a button Add to shelf")
- acceptance:
  - ADR 0072 decides how a picture reaches the screen. Facts: CoffeeDB's API gives `CoffeeLot.image_url` ("the image to render") and `Roaster.logo_image_url`; our server drops them today. Options: (A) the app loads the picture directly from the address CoffeeDB gives (https only, host checked by the server against CoffeeDB's published image hosts, shown in memory and the system URL cache only, never stored in the bag, the store, the outbox or an export; the phone's address reaches CoffeeDB's picture host, which the privacy text must say, issue #37); (B) our server fetches and serves a copy (extra storage, cost and a licence question; ADR 0011 does this for Open Food Facts, but the CoffeeDB terms allow answers to be kept 24 hours only). Recommendation: A, with the privacy line and a reading of https://coffeedb.pro/brand (credit "Data by coffeeDB" stays next to each picture).
  - It fixes where pictures show (roaster page coffee rows, pick-flow coffee lists, the confirm screen; not the shelf or bag), the size and placeholder, VoiceOver (decorative: the coffee name is read, not the picture), Dynamic Type, and the data saver rule (no picture when Low Data Mode is on).
  - It fixes the Add to shelf button: on the roaster page (browse) each coffee row gets "Add to shelf", which opens the same confirm screen as the pick flow (`CatalogueCoffeeConfirmScreen`), and then saves the bag as the pick flow does (no new API; `POST /beans` with the catalogue coffee id). Browse stays read only until the button is tapped.
  - It fixes the row: a coffee row is no longer one big tap target. It has two buttons, "Learn more" (opens a coffee page in the app: picture, name, roaster, origin, process, roast level, the credit "Data by coffeeDB" linked to the coffee's CoffeeDB page; read only) and "Add to shelf". Owner request, 2026-12-07.
  - Names the privacy delta for the lawyer and for CoffeeDB (#37, #242) and the default taken if they object (switch the pictures off with the lookup switch).

### M7-T92 Contract: the picture of catalogue coffees (option A2)
- status: done
- owner: contract-keeper
- batch: alone (contract)
- depends: M7-T91
- implements: ADR 0072 and its addendum of 2026-12-07
- acceptance:
  - `CatalogueCoffee` (list and detail answers) gains `image_id` (optional, a server-generated id, response only; the picture address never reaches the app). New route `GET /catalogue_pictures/{image_id}` (token required): answers the small picture (`image/jpeg` or `image/webp`, about 30 KB), 404 when the copy has expired or never existed, 503 when it cannot be made, 429 like the pick flow. No roaster logo. API version bumped; generated backend and iOS types updated; lints and tests pass; the route is listed as not yet wired until M7-T104 (CONTRACT_ONLY).

### M7-T93 Backend: fetch, shrink, keep for a day and serve the pictures
- status: done
- owner: backend-engineer
- batch: server-images
- depends: M7-T92, M7-T104
- implements: ADR 0072 addendum of 2026-12-07; ADR 0067; ADR 0011 (metadata stripped); invariants 1, 3, 5
- acceptance:
  - The CoffeeDB mapping asks for `image_url`; the server derives `image_id` (an opaque id from a hash of the address plus a secret-free salt) and fetches the picture only when `GET /catalogue_pictures/{image_id}` is asked and no copy exists: https only, no redirect to a private or link-local address (SSRF guard, tests for IPv4/IPv6 private ranges, redirects, DNS to private), 3 s timeout, 3 MB cap, image types only (checked by content, not by name), resize to a small tile, metadata stripped, stored in the S3 bucket of M7-T104; the copy is never served after its record's cache (24 h) has expired; the address itself is never sent to the app and never logged. The per-user cap and the hourly budget do not count picture fetches (they are not CoffeeDB calls) but a separate per-user daily picture cap does (tests with fakes).
  - A `pictures-enabled` parameter (default off in prod) turns the whole thing off: the field and the route answer as if no picture exists. docs/05 and backend README updated; backend tests pass.
  - needs: lead, after the code: read https://coffeedb.pro/brand credit rules are already recorded in the ADR 0072 addendum of 2026-12-07 (text credit "Data by coffeeDB"); nothing more to read.

### M7-T94 iOS: pictures next to coffees
- status: done
- owner: ios-engineer
- batch: ios-images
- depends: M7-T93
- implements: ADR 0072 and its addendum of 2026-12-07
- acceptance:
  - Coffee rows of the roaster page and the pick lists, the confirm screen and the coffee page show the picture (rows 56 pt square, 44 pt at accessibility sizes, placeholder tile while loading, on failure, in Low Data Mode and when the coffee has no `image_id`; sizes per ADR 0072 point 2), loaded with the existing API client from `GET /catalogue_pictures/{image_id}` (token, our server only; the app contacts no other host and names none), memory-only cache for the session; nothing is written to the store, outbox, export or disk; no request before a row is on screen (tests with a stub: a request only for visible rows, none in Low Data Mode, a 404 shows the placeholder).
  - "Data by coffeeDB" stays next to each coffee; accessibility: the picture is hidden from VoiceOver. Strings en and de. docs/04 F1 updated; the Sources and privacy texts (site en and de, lawyer checklist) get the lines of ADR 0072 point 6, changed to the A2 wording (pictures come from the roasters' own shops through our server).

### M7-T95 iOS: Add to shelf on the roaster page
- status: done
- owner: ios-engineer
- batch: ios-images
- depends: M7-T91
- implements: ADR 0072; owner request of 2026-12-07
- acceptance:
  - The coffee page is one reusable screen `CatalogueCoffeePageScreen` (takes a `CatalogueCoffee`, an optional roaster and a context; makes no request of its own; picture, name, roaster, Origin / Process / Roast level rows, the credit, and a full-width "Add to shelf" at the end; ADR 0072 point 3), reused by M7-T98 and M4-T45. "Add to shelf" ends with the whole browse stack closing to the title screen and the bag on the shelf, through the pick flow's own completion (ADR 0072 point 4).
  - Each coffee row on the roaster page has two buttons side by side (stacked at accessibility sizes), "Learn more" (opens the read-only coffee page of the ADR; VoiceOver "Learn more, <coffee>") and "Add to shelf"; the row itself is not a button. In the pick lists the row keeps its one tap (it is a choice). The "Add to shelf" button (min 44 pt, VoiceOver "Add to shelf, <coffee>") that opens the confirm screen of the pick flow and saves the bag exactly as that flow does (same outbox item, same 409 and 404 handling). Browse remains GET only until the button is tapped (test: the existing read-only test still passes for browsing; a new test for the add path).
  - UI test: from the title screen to Browse roasters, a roaster, Add to shelf, confirm: the bag is on the shelf. Strings en and de.

### M7-T96 Human: check pictures and Add to shelf on the phone
- status: blocked (owner action; waits for M7-T94, T95 and a dev deploy of M7-T93)
- owner: human
- depends: M7-T94, T95
- acceptance:
  - One at a time on the phone: pictures show next to coffees; none in Low Data Mode; Add to shelf puts the bag on the shelf; the credit is next to each picture.

### M7-T97 iOS: one row for roasters near me and browse all (the globe)
- status: done
- owner: ios-engineer
- batch: ios-images (or the next app batch)
- depends: M7-T85, M7-T86, M7-T88
- implements: owner request of 2026-12-07, revised the same day after a screenshot ("I want these two rows merged": "Röstereien durchstöbern" and "Röstereien in meiner Nähe"; "for explore all use a globe and 20% of the space")
- acceptance:
  - In the Explore section of the title screen the two rows "Browse roasters" and "Roasters near me" become one row. The left part (about 80% of the width) is "Roasters near me" (its icon and text as today) and opens the near-me screen. The right part (about 20%) is a globe button, "Explore all", and opens the browse of all roasters (country, roaster, roaster page), as the old "Browse roasters" row did. The community Explore row (paid tier, its paywall) is not changed.
  - Two separate buttons, each at least 44 pt high and wide, a thin divider between them; VoiceOver reads "Roasters near me" and "Explore all, browse roasters by country"; Dynamic Type: at the largest sizes the globe button keeps at least 44 pt and the label wraps. The globe is an SF Symbol; strings en and de ("Alle erkunden" / "Alle Röstereien durchstöbern" for VoiceOver). The existing show rules stay: the whole row hides when the roaster lookup gave no answer or no countries; the near-me part never depends on the Nearby switch.
  - Tests: `ExploreSectionTests` for the layout rules (which parts show), a UI test that each button opens its own screen; `docs/04` F4 and `docs/design/title-screen-look.md` updated.

### M7-T104 Infra: the picture bucket and route
- status: done
- owner: infra-engineer
- batch: server-images
- depends: M7-T92
- implements: ADR 0072 addendum of 2026-12-07 (option A2); invariant 5 (pay-per-use only)
- acceptance:
  - A private S3 bucket `cupmark-catalogue-pictures-<stage>` (tag `project=cupmark`, no public access, server-side encryption with the default key, a lifecycle rule that expires objects after 1 day, retained in every stage like the other buckets, versioned as the stateful guard requires), the API function's read and write permission on it, the route `GET /catalogue_pictures/{image_id}` (token required) in `infra/src/routes.ts`, a `pictures-enabled` parameter statement like the CoffeeDB switch; no fixed monthly cost; `cdk synth` and infra tests pass; docs/05 and docs/06 updated. A dev deploy follows as its own task (read-only `cdk diff` first, ADR 0054).

## M8 Own coffee database

Goal: coffees the operator maintains, with trusted contributors, reach every user and supersede Open Food Facts (ADR 0060, `docs/design/own-coffee-database-proposal.md`). Queue order (owner, 2026-12-04): after M2-T128 the small phone fixes (M2-T153, T143, T147, T154, T155), then the admin chain M4-T35 to T40 with this milestone, then the bean ratings (M2-T132 to T142). The other new M2 tasks follow the small fixes as they unblock.

Admins (owner, 2026-12-04, ADR 0060 addendum): the operator is a group of admins that can be changed, not one user. M4-T36 to T38 and T40 and M8 are built for several admins; only the owner or a deputy the owner names adds and removes them (owner, 2026-12-04).

Re-planned 2026-12-06 for batches of six (owner, 2026-12-06: "include 6 tasks in every batch, especially when they need iOS tests"; ADR 0063). The coarse tasks M8-T2 to T7 are superseded by M8-T8 to T29; their ids stay so references hold. Every new task names its batch (`- batch:`):

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (contract) | M8-T1 | the design ADR and the contract; everything below waits for it |
| backend-1 | M8-T8 to T13 | storage, reads by precedence, operator writes, pictures, contributor role, submissions and account deletion |
| server-2 | M8-T14, T15 | the no-barcode find route and the infra wiring of all M8 routes |
| admin-1 | M8-T16 to T18 | the admin page views (after M4-T40) |
| alone (store and sync) | M8-T19 | the app's store and sync for curated entries |
| ios-1 | M8-T20 to T25 | the app screens; one full UI run for the batch (`scripts/local-check.sh --ui-full`) |
| alone (deploy) | M8-T26 | dev deploy of the server, by the Mac lead (ADR 0054) |
| alone (human) | M8-T27 to T29 | admin page deploy and logins, the check in dev and on the phone, the lawyer |

A batch starts when every dependency outside it is done; inside it the tasks are built in id order, each with its own acceptance, tests, review and status. "As M8-T1 settles" marks a point that M8-T1's ADR decides (the user code, consent, account deletion, the no-barcode path, where picture sizes are made, how a submission travels). If that design needs a store, sync or contract change that no task below foresees, that part becomes a task of its own that stands alone and comes before its batch; it is not folded into a batch.

### M8-T0 Review: what of M7 (CoffeeDB) is still wanted beside the own database
- status: done (2026-12-04: `docs/design/m7-review-2026-12-04.md`; the owner's answers are ADR 0061)
- owner: planner
- depends: none
- implements: owner, 2026-12-04; ADR 0053, 0060.
- acceptance:
  - A short note in plain words for the owner: for each open part of M7, keep, change, or drop, given the own coffee database and its trusted contributors; the licence question (#242) and the effort and cost of each choice; a recommendation.
  - Nothing of M7 is changed or removed without the owner's answer. No M7 task is built before the answer.
  - Done before M8-T1.

### M8-T1 Design and contract: curated entries, contributor role, review
- status: done (2026-12-06: ADR 0069, API 0.23.0, admin API 0.4.0, audit v3; two independent reviews, all blocking findings fixed; contract, backend, infra, script and iOS generated-type checks pass) — before: in-progress (2026-12-06: ADR 0069, API 0.23.0, admin API 0.4.0, audit v3 on task/m8-t1-design-contract; first and second review findings fixed (export, refresh, photo retention, M8-T8 to T29 references, infra contract-only list); awaiting re-review)
- owner: contract-keeper
- depends: M4-T34, M8-T0
- implements: ADR 0060.
- acceptance:
  - A design ADR settles the points ADR 0060 leaves open and the precedence per field. It also says how a person finds a curated coffee that has no barcode (gap found in M8-T0).
  - `contracts/openapi.yaml` and `contracts/admin.openapi.yaml`: the `curated` group, the text source, the contributor submission route, the review, edit, publish and role routes; the two typed fields are marked and length limited, and the lints allow only them.

### M8-T2 Backend: curated entries, review queue and publishing
- status: superseded (2026-12-06, by M8-T8, T9, T10, T11, T14 and the infra part of T15)
- owner: backend-engineer
- depends: M8-T1, M4-T37
- implements: ADR 0060.
- acceptance:
  - Operator creates, edits, overwrites and publishes entries and pictures, with dry run and audit; reads follow the precedence; tests.

### M8-T3 Backend: trusted contributor role and submissions
- status: superseded (2026-12-06, by M8-T12, T13 and the infra part of T15)
- owner: backend-engineer
- depends: M8-T2
- implements: ADR 0060.
- acceptance:
  - Only the operator sets the role; submissions are accepted only from it, stay invisible to others until published, and are deleted or detached on account deletion as the design says; the user id comes from the token; tests.

### M8-T4 Admin page: review queue, coffee entries, contributor switch
- status: superseded (2026-12-06, by M8-T16, T17, T18)
- owner: backend-engineer
- depends: M4-T40, M8-T3
- implements: ADR 0060.
- acceptance:
  - Review, edit, publish and reject; add a coffee; switch the role on a user code. Text is shown as text, never as markup; tests.

### M8-T5 iOS: show curated entries by precedence
- status: superseded (2026-12-06, by M8-T19, T20, T25)
- owner: ios-engineer
- depends: M8-T2
- implements: ADR 0060.
- acceptance:
  - Name, maker, picture and properties follow the precedence; the Open Food Facts credit applies only when its data is shown; entries refresh; tests, local check and `ios` job.

### M8-T6 iOS: trusted contributor code, consent and entry screen
- status: superseded (2026-12-06, by M8-T21, T22, T23, T24)
- owner: ios-engineer
- depends: M8-T3, M8-T5
- implements: ADR 0060.
- acceptance:
  - The app shows the code, and the contributor screens only with the role and after consent; the typed fields live in one directory allowed by the no-free-text check; `CLAUDE.md` invariant 1 names the exception; tests, local check and `ios` job.

### M8-T7 Dev deploy of the admin page and database; operator login
- status: superseded (2026-12-06, by M8-T26, T27, T28)
- owner: infra-engineer
- depends: M4-T39, M8-T4
- implements: ADR 0060.
- acceptance:
  - The owner approves the deploy and creates the operator login (human; a `human` issue is opened when it is actionable). Prod is not touched.

### M8-T8 Backend: curated entries storage and revision
- status: todo
- owner: backend-engineer
- batch: backend-1
- depends: M8-T1
- implements: ADR 0060; M8-T1's ADR; `docs/design/own-coffee-database-proposal.md` (Data model and precedence; Pictures and updates); docs/05 Data model
- acceptance:
  - `backend/src/repository/` stores the bean's `curated` group (product name, maker, picture id, revision) apart from `open_food_facts`, `operator_attributes` and the CoffeeDB fields, tagged with its source as the contract says; a curated entry without a barcode is stored as M8-T1 settles. Only the repository writes it (structural test, as for the `CDB#` prefix).
  - Every write raises the revision by one on the condition of the revision it read; a stale write is refused (test). A new picture always gets a new image id; no image id is reused.
  - Name and maker follow ADR 0069 point 4: ends trimmed, NFC; empty text, text over the contract's limit (counted in code points) and any control character are refused with 400, never removed or cut (unlike Open Food Facts text, `backend/src/openfoodfacts/text.ts`); never logged (test of the log lines).
  - Nothing is read from the `open_food_facts` group or from CoffeeDB data to write `curated` (test; proposal, Licences; ADR 0061).
  - The nightly job still takes community numbers from `operator_attributes` only: its tests pass unchanged, plus one with a curated bean.
  - Tests: `backend/test/repository/curated-store.test.ts`, `backend/test/integration/curated-store.test.ts` (DynamoDB Local). docs/05 Data model updated.

### M8-T9 Backend: app reads follow the precedence
- status: todo
- owner: backend-engineer
- batch: backend-1
- depends: M8-T8
- implements: ADR 0060; ADR 0061 addendum of 2026-12-04 (order of precedence); M8-T1's ADR (precedence per field)
- acceptance:
  - `GET /barcodes/{barcode}` and `GET /beans/{bean_id}` (also as the pull calls it) carry the `curated` group of a published entry with its revision; an unpublished entry or a pending submission is in no app answer (table test).
  - Every shelf entry the server answers (`GET /shelf`, `GET /shelf/{shelf_entry_id}`, the `POST` and `PUT` answers) carries `curated_revision` of its bean's published entry, read with one eventually consistent `BatchGetItem` per page whose `UnprocessedKeys` are retried with backoff until answered or the request fails (ADR 0069 point 7); absent when there is none (test, including after an unpublish).
  - The groups stay apart in the answer; where M8-T1 has the server pick a field, it follows the order per field (name and maker: CoffeeDB, own database, Open Food Facts; properties: CoffeeDB mapping, operator, user picks; picture: operator, Open Food Facts copy). The person's own values (ADR 0052, 0058) stay on the phone. One test per field.
  - A curated value never replaces a CoffeeDB value (test with a bean made from a catalogue coffee).
  - Tests: `backend/test/api/curated-reads.test.ts`; the existing tests of `catalogue.test.ts` and `catalogue-coffees.test.ts` pass unchanged. docs/05 Barcode lookup updated.

### M8-T10 Backend: operator creates, edits, overwrites, publishes and rejects entries
- status: todo
- owner: backend-engineer
- batch: backend-1
- depends: M8-T8, M4-T37
- implements: ADR 0060 (and its addendum: a group of admins); ADR 0048; ADR 0051 (dry run as a sibling route); M8-T1's ADR
- acceptance:
  - The admin routes of `contracts/admin.openapi.yaml` (M8-T1) behind the operator authorizer: list the review queue (`GET /admin/unverified_beans` and `GET /admin/contributions`, oldest first, paged; `GET /admin/photos/{photo_id}` serves their photos as ADR 0069 point 5 says), create an entry (with or without a barcode as M8-T1 settles), edit, overwrite any field including one a contributor typed, publish and reject.
  - Each write is a dry run first, then a confirm with its `confirmation_id` (M4-T37); a replayed or expired id is refused; each confirmed write writes one audit record with ids only, naming the admin by opaque `operator_id`, never the typed text (test).
  - Every admin may do every write; a request without the operator claim is 403 and an app-pool token never passes (table test).
  - Typed text is accepted only in the two marked fields (name, maker) within their limits; any other string not from the vocabulary or a server id is 400 (validation test).
  - A published entry is in the app's reads at the next read (test with M8-T9). Unpublishing keeps `operator_attributes` and `verified`; both raise the revision (ADR 0069 point 1).
  - Deciding a submission (accept through the entry save, reject) deletes every version of its photos after any promoted copy is made (ADR 0069 point 8; test with the S3 fakes).
  - Tests: `backend/test/admin/curated-entries.test.ts`.

### M8-T11 Backend: pictures of curated entries
- status: todo
- owner: backend-engineer
- batch: backend-1
- depends: M8-T10
- implements: ADR 0060; ADR 0011, 0016; proposal, Pictures and updates and Licences; M8-T1's ADR
- acceptance:
  - An admin sets an entry's picture only by promoting a photo of a contributor's submission (ADR 0069 point 6; a label photo is refused, 404): the server copies the stripped photo (D12) under a new image id to `catalogue/` in the photo bucket, one size only; a photo with a long edge over 1600 px is refused (409), read from the JPEG header, with no resizer and no new dependency. Only then is the image id set on the entry with a revision raise; dry run, confirm and audit as M8-T10.
  - `GET /catalogue_images/{image_id}` serves it with the existing headers (test).
  - No Open Food Facts image is ever copied into `curated` (test; proposal, Licences).
  - What happens to a picture taken by a contributor who deletes the account follows M8-T1 (test in M8-T13).
  - Tests: `backend/test/admin/curated-pictures.test.ts` with the fakes of `backend/test/s3-fakes.ts`.

### M8-T12 Backend: trusted contributor code and role
- status: todo
- owner: backend-engineer
- batch: backend-1
- depends: M8-T1, M4-T37
- implements: ADR 0060 (to settle: how a user is named to the operator, consent); CLAUDE.md invariant 3; M8-T1's ADR
- acceptance:
  - Each account gets a code on its first `GET /contributor` (ADR 0069 point 4; never the user id, an email or a name). The route returns the caller's own code, role and consent state; the user id comes from the token only (test: ids in the body, path or query are ignored).
  - `GET /admin/contributors/{contributor_code}` answers one code's role and consent state (404 for an unknown code). Admin routes give and take back the role by code, dry run then confirm, with an audit record naming the admin and the account (`AUDIT_SUBJECT#`) (test). No app route can change the role (test over every app route).
  - The contributor's consent to publication is stored and withdrawn as M8-T1 settles; it never covers ratings or private notes (ADR 0060).
  - Taking back the role stops new submissions at once (test with M8-T13's route once it exists; until then a repository test).
  - Tests: `backend/test/api/contributor.test.ts`, `backend/test/admin/contributor-role.test.ts`. docs/05 Data model updated.

### M8-T13 Backend: contributor submissions and account deletion
- status: todo
- owner: backend-engineer
- batch: backend-1
- depends: M8-T10, M8-T12
- implements: ADR 0060 (nothing shown before review; account deletion); ADR 0017; CLAUDE.md invariants 1 and 3; M8-T1's ADR
- acceptance:
  - The submission route of `contracts/openapi.yaml` (M8-T1) accepts a submission only from an account with the role and given consent (403 otherwise); the user id comes from the token only; typed text only in the two marked fields within their limits, every other field a vocabulary id or a server id (400 otherwise); the day cap is 30 (ADR 0069 point 4). Photos use the contribution photo upload of the contract (the presigned upload and completion of ADR 0016), stored under `contributions/`.
  - A submission is in the admin review queue (M8-T10) and in no app answer to another account until an admin publishes it (test with a second account).
  - `DELETE /account` deletes the code, role and consent, every submission of the account (pending or decided) and every version of their photos, and keeps published entries and promoted pictures without a link, as ADR 0069 point 8 and the contract's `deleteAccount` say; withdrawing a submission deletes it with its photos; withdrawing consent deletes the pending and rejected submissions with their typed text and photos and the records of accepted ones (ADR 0069 points 4 and 8); a retry repeats every step safely (tests in `backend/test/api/account.test.ts`). `GET /export` fills the `contributor`, `contribution` and `contribution_photo` rows of the contract, `name` and `maker` by `messageCell`'s rule (test in `backend/test/api/export.test.ts`).
  - The submission route is not enabled in prod until the export rows and the deletion steps above pass (ADR 0069 point 8).
  - A submission and its publication are audit records with ids only.
  - Tests: `backend/test/api/contributor-submissions.test.ts`. docs/05 Security (account deletion, export) updated.

### M8-T14 Backend: find a curated coffee without a barcode
- status: todo
- owner: backend-engineer
- batch: server-2
- depends: M8-T9
- implements: M8-T1's ADR (the gap of `docs/design/m7-review-2026-12-04.md`); ADR 0013 (signed cursor); CLAUDE.md invariant 1
- acceptance:
  - The app route that M8-T1 defines answers published curated entries only, picked from lists with no typed search, paged with the signed cursor, in the order M8-T1 states (test).
  - A picked entry's bean id goes on a bag through the existing shelf route (test).
  - If M8-T1's contract has no such route, this task stops and a contract task (contract-keeper, stands alone) comes first.
  - Tests: `backend/test/api/curated-find.test.ts`.

### M8-T15 Infra: routes and permissions of the own database
- status: todo
- owner: infra-engineer
- batch: server-2
- depends: M8-T10, M8-T11, M8-T12, M8-T13, M8-T14, M4-T38
- implements: ADR 0060; ADR 0048; CLAUDE.md invariants 5, 6, 8 and 9
- acceptance:
  - The new app routes use the app authorizer and the new admin routes the operator authorizer only (template test: no admin route on the app authorizer and the reverse); `CONTRACT_ONLY` in `infra/test/api.test.ts` (the eight curated and contributor operations of contract 0.23.0) is emptied again, as `CONTRACT_ONLY_PATHS` in `backend/test/api/router.test.ts` is by M8-T12 to T14.
  - The function that writes curated pictures may write only under `catalogue/` and read only what M8-T11 needs in the existing photo bucket (template test). The admin function may read `labels/` and `contributions/` (`GET /admin/photos/{photo_id}`) and may `DeleteObject` and `DeleteObjectVersion` on `contributions/*` (deletion on decision, withdrawal and account deletion, ADR 0069 point 8); the account deletion function gets the same delete rights on `contributions/*` (template test). Contribution photos go under `contributions/`, with a lifecycle rule that expires them 180 days after the upload and their noncurrent versions 1 day later (ADR 0069 point 8; template test). No new bucket, table or fixed-fee resource; `cupmark-` names and `project=cupmark` tags (template test).
  - docs/05 (components, security) and docs/06 (cents a month for about 1,000 pictures, proposal) updated. `cdk synth` passes. Not deployed.

### M8-T16 Admin page: review queue
- status: todo
- owner: backend-engineer (plain HTML and TypeScript, as M4-T40)
- batch: admin-1
- depends: M4-T40, M8-T10, M8-T13
- implements: ADR 0060; ADR 0048; proposal, Entering and maintaining
- acceptance:
  - A queue view (unverified beans and submissions) and an item view: properties as labels from the contract's vocabulary, the label photos, and a contributor's name and maker as text only (`textContent`, never HTML; test with markup in the name).
  - Edit any field, publish and reject; each shows the dry-run result and asks for confirmation; the audit record shows in the audit log view.
  - Open Food Facts text is shown apart and labelled with its source; no control copies it into an entry (test; proposal, Licences).
  - Tests: Vitest with jsdom, `admin/test/review-queue.test.ts`; the test that the page loads no external script still passes.

### M8-T17 Admin page: add and edit a coffee
- status: todo
- owner: backend-engineer (plain HTML and TypeScript, as M4-T40)
- batch: admin-1
- depends: M4-T40, M8-T10, M8-T11
- implements: ADR 0060; proposal, Entering and maintaining, Pictures and updates
- acceptance:
  - A form for a new or existing entry: a barcode as M8-T1 settles, name and maker as two single-line inputs with the contract's limits (the only typed inputs of the form), properties as pick lists from the vocabulary, the picture chosen from the photos of the submission being accepted (ADR 0069 point 6; label photos are never offered); dry run, then confirm.
  - A refused stale revision says so and reloads the entry (test).
  - Tests: `admin/test/coffee-entry.test.ts`, including that the form has exactly the two text inputs and that their limits hold.

### M8-T18 Admin page: contributor switch
- status: todo
- owner: backend-engineer (plain HTML and TypeScript, as M4-T40)
- batch: admin-1
- depends: M4-T40, M8-T12
- implements: ADR 0060 (the operator gives and takes back the role)
- acceptance:
  - A view that takes a user code, normalised first as ADR 0069 point 4 says (upper case, I and L to 1, O to 0, no spaces or hyphens; only the code's pattern is accepted), shows that account's role and consent state (`GET /admin/contributors/{contributor_code}`), and gives or takes back the role with dry run and confirmation; the audit record shows in the audit log view.
  - Tests: `admin/test/contributor-switch.test.ts` (pattern refused, confirm flow, rendering from fixed responses).

### M8-T19 iOS: types, store and sync for curated entries
- status: todo
- owner: ios-engineer (the stronger model, as store and sync tasks are)
- batch: alone (store and sync)
- depends: M8-T9
- implements: ADR 0060; ADR 0025; proposal, Pictures and updates ("the app re-reads shelf beans during sync"); M8-T1's ADR
- acceptance:
  - Generated types include `curated` and the other M8 types of the contract.
  - The cached bean keeps the `curated` group (name, maker, picture id, revision) in a new local schema version with a migration test (`CuratedBeanStoreTests`).
  - The pull re-reads a shelf bean when the shelf entry's `curated_revision` is present while the cached bean has no `curated`, absent while it has one, or higher than the cached revision (ADR 0069 point 7; today only beans not cached or not verified are re-read, docs/05 Pull); an equal or lower value changes nothing (`CuratedBeanSyncTests`).
  - A new picture id replaces the cached picture and the bag's look is made again (ADR 0065) (test). The person's own name and maker (ADR 0058) are never touched (test).
  - ADR 0025 addendum written. Stands alone (store and sync). Mac: the `ios` job.

### M8-T20 iOS: show curated entries by precedence
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T19
- implements: ADR 0060; ADR 0061 addendum of 2026-12-04; proposal, Data model and precedence; M8-T1's ADR
- acceptance:
  - Name and maker on the shelf, the lists, the bag screen and the brew screens: the person's own (ADR 0058), then CoffeeDB, then curated, then Open Food Facts. Properties: the bag's override (ADR 0052), the CoffeeDB mapping, the operator's, the person's picks. Picture: the own label photo, then curated, then the Open Food Facts copy. Unit tests per field (`CuratedPrecedenceTests`).
  - Curated text is shown with `Text(verbatim:)` and not translated.
  - A curated coffee's bag screen has "Report a problem with this entry", which opens the feedback screen with the topic `problem` and a hint to name the coffee (ADR 0069 point 9) (test).
  - The Open Food Facts credit for a bean is shown only while a field of its `open_food_facts` group is shown (test).
  - UI test `CuratedEntryUITests.testACuratedNameMakerAndPictureShowOnTheShelfAndTheBagScreen` with a fixture launch argument. Strings en and de. Mac: the batch's full UI run.

### M8-T21 iOS: the user code in Settings
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T12
- implements: ADR 0060 (a code the app shows); M8-T1's ADR
- acceptance:
  - The Settings entry "Help build the coffee database" is the only place that calls `GET /contributor` (ADR 0069 point 4: the code is made on that first call, so an account that never opens it has no code); no other screen, launch step or sync calls it (test).
  - Settings shows the account's code from the route of M8-T12, read-only, with one sentence of what it is for; held in memory for the session, not stored (test); offline or a failure says so in one sentence with "Try Again".
  - Tests: `ContributorCodeTests`; UI test `ContributorUITests.testSettingsShowsTheCode`. Strings en and de.

### M8-T22 iOS: contributor consent
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T12, M8-T21
- implements: ADR 0060 (consent to publication; ratings and private notes are never shared); M8-T1's ADR
- acceptance:
  - Only an account with the role sees the contributor entry point. Before first use it shows the consent text M8-T1 settles and sends the consent; without consent no contributor screen opens; withdrawing works as M8-T1 settles (tests).
  - A role taken back hides the contributor screens at the next read (test).
  - Tests: `ContributorConsentTests`; UI test `ContributorUITests.testConsentComesBeforeTheEntryScreen`. Strings en and de.

### M8-T23 iOS: typed name and maker for contributors
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T13
- implements: ADR 0060 (the narrow exception to invariant 1, owner-decided 2026-12-04); CLAUDE.md invariant 1
- acceptance:
  - Two single-line fields, name and maker, with the contract's limits counted in code points, in one new file of `ios/Cupmark/ContributorText/` (ADR 0069 point 4); the text goes only into the submission's two marked fields: never into the store, the outbox, a log or any file the app writes; it comes back only in the person's own server export (test that neither field reaches another API field or the outbox).
  - `CLAUDE.md` invariant 1 names this exception as ADR 0060 decided, and `scripts/check-no-free-text.sh` allows exactly that file (`TextField` only), with its test.
  - The fields are reachable only with the role and consent; general users get no new field (test).
  - Tests: `ContributorTextFieldTests` (limits, trimming). Strings en and de.

### M8-T24 iOS: contributor entry screen
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T13, M8-T22, M8-T23
- implements: ADR 0060 (contributors may enter everything the app offers for a coffee); M8-T1's ADR
- acceptance:
  - From a scanned barcode (the known bean's id, or the new barcode) or from a bag on the shelf (its bean id), as ADR 0069 point 4 settles, a contributor picks the properties from the vocabulary as the describe screen does, adds photos through the contribution photo upload, scaled to a long edge of at most 1600 px first (ADR 0069 point 6), types name and maker (M8-T23) or picks a curated maker, and sends the submission. Submissions are sent online only and never enter the outbox (ADR 0069 point 4).
  - 403 hides the contributor screens; 400 marks the field; 429 says to try tomorrow; offline says so and keeps what was entered on screen (tests).
  - Tests: `ContributorSubmissionTests` (the body has no string field but the two marked ones and ids); UI test `ContributorUITests.testAContributorSendsAnEntry` with a stubbed API. Strings en and de.

### M8-T25 iOS: pick a curated coffee without a barcode
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T14, M8-T20
- implements: M8-T1's ADR (the gap of `docs/design/m7-review-2026-12-04.md`); CLAUDE.md invariant 1
- acceptance:
  - One "no barcode" entry in the add flow, not a second one (ADR 0069 point 3): the existing "No barcode? Pick the roaster" entry beside "Describe the coffee instead" gets, on its first screen, a section of curated makers above the CoffeeDB roaster countries when `GET /curated_makers` has any; the entry shows when either source has something and reads "No barcode? Find the coffee" when only curated makers exist. The curated lists come from the routes of M8-T14: picks only, no search field (`.searchable` is refused by the check). The picked coffee goes on a bag through the existing shelf flow.
  - Lists read the next page as the last row shows; a failure says so with "Try Again"; offline hides the entry (tests).
  - Tests: `CuratedPickTests`; UI test `CuratedPickUITests.testACoffeeWithoutBarcodeIsPickedAndPutOnABag`. Strings en and de.

### M8-T26 Dev: deploy the own database server
- status: todo
- owner: infra-engineer (run by the Mac lead under ADR 0054)
- batch: alone (deploy)
- depends: M8-T15
- implements: ADR 0054; CLAUDE.md invariants 6 and 9
- acceptance:
  - `cdk diff` of the dev stage shows only `cupmark-` changes (routes, integrations, IAM statements, environment values, code); anything else stops the task. Any deploy hold the lead has recorded applies.
  - After the deploy the new app routes answer 401 without a token and the admin routes refuse an app-pool token; the existing smoke checks pass.
  - The task note records the commit, the time and the result. The admin page hosting is not part of it (M8-T27). Prod is not touched.

### M8-T27 Human: the admin page in dev and the admins' logins
- status: blocked (owner action; waits for M8-T16 to T18 and T26)
- owner: human
- batch: alone (human)
- needs: human. The owner approves the cost (0 to 1 EUR a month, ADR 0048) and the first dev deploy of the admin page hosting (M4-T39) with the files of M4-T40 and M8-T16 to T18; the owner, or the deputy the owner named, creates one login per admin in `cupmark-dev-operator` (TOTP). A `human` issue is opened when this is actionable.
- depends: M4-T39, M8-T16, M8-T17, M8-T18, M8-T26
- implements: ADR 0048; ADR 0060 addendum (admins are a group)
- acceptance:
  - The owner reports that each admin signs in with TOTP and the queue view loads. Prod is not touched.

### M8-T28 Human: check the whole path in dev and on the phone
- status: blocked (owner action; waits for M8-T27 and the ios-1 batch)
- owner: human
- batch: alone (human)
- needs: human. On the dev admin page and a TestFlight build: give the role to a test account by its code, give consent, send an entry with name, maker and a photo, see it in the queue and not on a second account, publish, see it on the second account (name, maker, picture), add a coffee without a barcode on the admin page and pick it on the phone, take the role back; the new screens in English and German. A `human` issue with this checklist is opened when actionable.
- depends: M8-T27, M8-T20, M8-T21, M8-T22, M8-T24, M8-T25
- implements: ADR 0060
- acceptance:
  - The owner reports each step as pass, or a fix task exists for each failure.

### M8-T29 Human: licence and content questions for the lawyer
- status: blocked (owner action)
- owner: human
- batch: alone (human)
- needs: human. The owner asks the lawyer (the lawyer item #37 gets the lines; docs/07 D5): entries typed from the package beside Open Food Facts data (ODbL share-alike), own photos of packs whose design belongs to the brand, contributor text and photos published to other users, the App Store rules for user-submitted content as ADR 0069 point 9 records them, and whether consent (Art. 6(1)(a) GDPR) is the right legal basis for contributions when published content stays after the consent is withdrawn (ADR 0069 points 4 and 8). From the proposal, "What the owner can do now".
- depends: M8-T1
- implements: ADR 0060; proposal, Licences; docs/07 D5
- acceptance:
  - The answers are recorded in docs/07 (D5) and M8-T1's ADR; each change they ask for becomes a task. Blocks no dev work; it is needed before any production release of M8, which is not planned here.

---

## Later ideas (not planned, not scheduled)

Owner ideas of 2026-11-26 for after launch or between M4 and M6. Each is planned with `/plan-milestone` when its turn comes. The notes list what a plan has to settle first, so nothing here is decided yet.

### L1 A widget to record a brew
- status: idea (owner, 2026-11-26)
- owner: ios-engineer, after a design decision by the lead
- goal: start or record a brew from the Home Screen or Lock Screen without opening the app.
- to settle before planning:
  - **What the widget does.** The shortest useful path is repeating the last brew or a saved recipe in one tap (docs/04 F2, M2-T27), and starting the timer. An interactive widget (iOS 17, App Intents) can run an intent without opening the app; a Live Activity could show a running timer. Pick one or two of these.
  - **No typed text (invariant 1).** A widget has no text input either; everything it records must be a pick from the vocabulary or a copy of an earlier brew.
  - **A second target and a shared store.** A widget extension is its own process. It needs the store, so the SwiftData store (and the per-account folders, ADR 0020) must move into an App Group container, with a migration for existing installs. That touches `ios/Cupmark/Store` and the account deletion cleanup (ADR 0031), so it needs an ADR and the Opus engineer.
  - **A human step.** The App Group and the widget's App ID are created in the Apple Developer account (the owner, as for Sign in with Apple); the entitlement goes in the project. No cloud cost.
  - **Sign-in state and the token.** The widget must not hold a token; it writes through the app's outbox and the app syncs later. Check that this keeps invariant 3.
  - **Privacy.** On-device only; the privacy manifest and the App Privacy answers need no change unless a new required-reason API is used (check).
  - **Accessibility and localisation** (en, de) as for the app.

### L2 Rate coffees from restaurants and other places of purchase
- status: idea (owner, 2026-11-26); needs the owner before anything is built
- owner: lead (design), then contract-keeper and the engineers
- goal: rate a coffee that is not a bag from the shelf: a cup in a café or restaurant, or beans bought somewhere without a barcode.
- why this is not a small task: it conflicts with three standing rules, so it needs decisions, an ADR and probably an invariant discussion with the owner:
  - **Identifying the place without typing (invariant 1).** No free text and no arbitrary strings in the API. Options to compare: (a) pick a place from the system's map search (MapKit points of interest, a first-party Apple framework, not a third-party SDK) and store only a server-generated id for it; (b) a closed list of place types (café, restaurant, bakery, roastery, shop, market, other) with no name; (c) a place the user saved earlier. A place name coming from Apple is a string that is not in the vocabulary, so storing it needs an explicit decision on invariant 1 (ADR) or must stay on the device.
  - **Location.** Finding nearby places needs the location permission. The privacy policy and the companion page say the app uses no location; the App Privacy answers (coarse or precise location) and the privacy manifest change, and the text must say so. Decide between coarse location only, location used on the device and never stored or sent, or no location at all (option b).
  - **What is being rated.** A cup has no barcode and often an unknown bean. The rating needs its own small shape: a drink type from a closed list (espresso, flat white, filter, and so on), the place (see above), the same criteria or a subset, and optionally the bean when it is known. Decide whether it reuses the brew record or is a new `Outing` model (contract change, vocabulary version bump: contract-keeper first, a new published vocabulary version, never an edit of a published one).
  - **Community data (invariants 4 and 6).** Decide whether cup ratings feed aggregates, and per place (a place's page would be a new aggregate: five distinct raters, subtract on delete, EU only) or not at all. A place is also personal data of where a person drinks coffee: the policy, the deletion cascade and the export have to cover it.
  - **Cost (invariant 5).** A server-side place table and any aggregates per place add DynamoDB items; estimate against docs/06 before deciding (pay-per-use only). Ask the owner if it adds cost.
  - **Photos.** A photo of the cup could reuse the brew photo store (M2-T42) with the same local-only rule.
- **Artfulness (owner, 2026-11-26).** The owner wants an "artfulness" score for a cup (latte art, presentation) that OTHER people can see, but at the level of the place, not the coffee:
  - It is not one of the eight bean criteria (those are about how a bean tastes and stay as they are in vocabulary v3). No vocabulary change for beans, no ninth bean criterion. It belongs to the cup-at-a-place rating of this idea, as a score of its own with the same 1 to 10 scale in half steps (a new published vocabulary version when this is built, never an edit of v3; contract-keeper first).
  - It is shown per place as an aggregate, never as one person's rating: at least five distinct raters before it is returned (invariant 4), subtracted when an account is deleted, EU only (invariant 6). The photo of the cup stays on the device (M2-T42 and ADR 0033); only the score would be shared, so the privacy text, the App Privacy answers and the manifest need the update this idea already lists.
  - It needs the place to exist first: identifying a place without typing, the location question and the cost are the same open points as above, and artfulness cannot ship before them. Until then, brew photos (M2-T42 and the gallery) stay personal and carry no score.
  - Who sees place averages (free or paid) is a product decision for the owner when the idea is planned; it affects the business model.
- first step when it is planned: a design note (ADR) answering the points above, with the owner's decision on location and invariant 1, before any contract or code.

### Share package photos with Open Food Facts (deferred by the owner, 2026-12-04)
- Photos first, no typed text; an explicit tap per upload; sent through our server with an anonymous per-user id; only barcoded products; metadata stripped.
- Before it: privacy policy and terms (#37), the CC BY-SA licence in them (irrevocable), where their servers are (invariant 6), an Open Food Facts account and API usage form (human), the secret stored in AWS.

### Retailer listing and opt-in offers (direction: ADR 0059; not planned)
- Plan in `docs/08-monetization-strategy.md`, "Retailers". Nothing is built before a chain or merchant shows interest, except a consent text that names retailers.

### M2-T169 iOS tests: the brew water stepper test no longer flakes
- status: done (2026-12-06: reviewed twice, fixes applied; unit tests, the tests of the screen and the full local UI run passed; owner phone check on the next build)  — before: in-progress
- owner: ios-engineer
- depends: M2-T168
- implements: issue #364 (owner, 2026-12-06: batches of six, especially when they need iOS tests)
- acceptance:
  - `AccessibilityVoiceOverTests.testABrewStepperHasALabelAndAValueAndIncrements` finds the water stepper's buttons reliably: after scrolling, it waits until the button is hittable (or scrolls it into view) instead of failing at once.
  - Cause found and written in the PR: the test, or the app (a real accessibility problem would be fixed in the app).
  - The test passes 20 runs in a row on the Mac (`-test-iterations 20`). No other test is weakened.
  - Mac: the `ios` job and the UI run.
- note (2026-12-06, ios-engineer, branch `task/m7-t16-catalogue-on-screens`): cause, in the test, not the app. On iOS 27.2 the accessibility tree of a launch sometimes lists the minus and plus of every stepper as plain elements with no button and no identifier, for the whole launch (the failure's hierarchy snapshot: `Stepper 'brew-dose'` with two `Other` children; seen in 1 of 4 and 1 of 20 launches). VoiceOver is not affected: the stepper itself is the adjustable element with its label and value. The test checked `brew-dose-Increment` once and then fell back to `app.steppers.firstMatch.buttons.element(boundBy: count - 1)`, queries that are resolved again at every use, so it named the water stepper's decrement and the scroll chased it ("brew-water-Decrement exists but is not hittable after scrolling"). Fix: the dose stepper by its identifier; the label and "Not set" are asserted as before; the increment button is waited for (5 s) and tapped, and when the launch has no stepper buttons the plus is tapped at the trailing quarter of the stepper's control after asserting the control is inside the window; the dose must still read with " g" afterwards. Reproduced before the fix (1 failure in 4 iterations, run stopped), then 20 of 20 passed with `-test-iterations 20` on iPhone 18 Pro (iOS 27.2), 19 by the button and 1 by the fallback. A first attempt (wait, then a button by index) passed 19 of 20: the index button does not exist in such a launch, which showed the cause. No other test changed.

### M2-T170 iOS tests: the shelf swipe test no longer flakes
- status: done (2026-12-06: reviewed twice, fixes applied; unit tests, the tests of the screen and the full local UI run passed; owner phone check on the next build)  — before: in-progress
- owner: ios-engineer
- depends: M2-T168
- implements: issue #360 (owner, 2026-12-06)
- acceptance:
  - The shelf swipe UI test (a vertical swipe from a bag must scroll the shelf) is reliable: the cause is found (the test's start point, a gesture that begins on a tile, or the app) and written in the PR.
  - The test passes 20 runs in a row on the Mac (`-test-iterations 20`). No other test is weakened.
  - Mac: the `ios` job and the UI run.
- note (2026-12-06, ios-engineer, branch `task/m7-t16-catalogue-on-screens`): cause, in the app (a real gesture problem, not the test's start point). From iOS 18 a SwiftUI drag inside a scroll view keeps the scroll view from scrolling once it has begun, even when it is a `simultaneousGesture` (the finding of M2-T140 for the bean rows). The shelf scene's page swipe was such a drag with a 15-point minimum: when the first move of a vertical swipe already passes 15 points, the drag begins and the list does not scroll. A probe on iPhone 18 Pro (iOS 27.2), vertical drags of 220 points from a bag: at 300 and the default speed 16 of 16 scrolled; at 1,500 points a second, `.fast` and 5,000, 0 of 24 scrolled (every quick flick from the shelf was lost, on a phone too). The test's default-speed swipe sits near that edge, so it failed only under load (full runs); unchanged it passed 20 of 20 alone. Fix: `Home/ShelfPageSwipe.swift`, on iOS 18 a UIKit pan (`UIGestureRecognizerRepresentable`, the pattern of `BeanRatingControl`) that begins only when the finger moves clearly sideways (the shelf's own `HomeShelfSwipe.horizontalDominance`), feeding the same handlers (follow, release, spring back on cancel); iOS 17 keeps the SwiftUI drag. The pan starts its translation at zero when it begins, so the first move decides the direction. After the fix the probe scrolled 40 of 40 at every speed. The test is stronger, not weaker: the vertical swipe from a bag and from the scan tile is now made at the default speed and as a quick flick (`.fast`). Results: `testAVerticalSwipeThatStartsOnTheSceneStillScrollsTheList` 20 of 20 with `-test-iterations 20`; `testASwipeTurnsOnePageAndNeverOpensABagItsMenuOrTheScanner` (page turns, short drags spring back, flick, pull past the last page, arrows, a tap after swipes) passed 5 of 5 (`-test-iterations 5`) and the class once more alongside. Follow-up for the lead: the bag screen's title swipe (`Shelf/BagPaging.swift`, M2-T144) uses the same SwiftUI drag and likely loses quick vertical flicks too (not changed here). Owner, on the phone: on the title screen, flick up quickly from a bag on the shelf (the list scrolls); swipe sideways (the page turns, the row follows the finger); a tap still opens the menu.

### M2-T171 iOS: the bag screen title swipe keeps quick vertical flicks
- status: done
- owner: ios-engineer
- batch: ios-browse (ADR 0070 plan, 2026-12-06; its own files, `Shelf/BagPaging.swift`)
- depends: M4-T26, M2-T169, M2-T170, M7-T16, M7-T17, M7-T27
- implements: review of M2-T170 (2026-12-06); stands alone
- acceptance:
  - The title area's swipe of the bag screen (`BagPaging.swift`, M2-T144) uses the same SwiftUI drag the shelf scene used before M2-T170, so from iOS 18 a quick vertical flick that starts there can begin the drag and the screen does not scroll. Apply the same fix: from iOS 18 a UIKit pan that begins only by the horizontal-dominance rule (`HomeShelfSwipe.panBegins`) and marks the drag horizontal at its start (`ShelfDragClock.begin`); iOS 17 keeps the simultaneous drag.
  - A UI test flicks quickly (1,500 points a second and faster) and slowly from the title area: the screen scrolls, and a sideways swipe still moves to the neighbouring bag. Passes 20 runs in a row (`-test-iterations 20`). No other test is weakened.
  - The script guard pins the design, as the M2-T78 guard does for the shelf.
  - Mac: the `ios` job and the UI run.


### M2-T172 iOS: the "limit reached" text of cup photos shows on a tap of the inactive button
- status: done
- note (2026-12-07): built. The always-visible line is gone; at 6 photos the buttons are dimmed (opacity, not disabled) and a tap shows the sentence in a popover and adds nothing (`BrewPhotosModel.requestAdd`). VoiceOver: value "Not available" with the sentence (SwiftUI has no dimmed trait; M2-T147 pattern) instead of a hint.
- owner: ios-engineer
- batch: ios-images (or the next app batch)
- depends: none
- implements: owner request of 2026-12-07 ("hide the explanation text why a cup shot cannot be recorded; display it when the inactive button is pressed")
- acceptance:
  - In the cup photo section of the brew form (`BrewPhotosSection`) the always-visible line "At 6 photos ... " (`brew-photos-limit`) is gone. At the limit the "Take photo" and "Choose photo" buttons keep their dimmed look but are not `.disabled`: a tap on one shows the same sentence (a short alert or a message that disappears after a few seconds, the app's existing pattern for short messages) and does nothing else. No photo is added at the limit (test).
  - VoiceOver: the buttons are announced as dimmed ("Take photo, dimmed") with the sentence as the hint, so a VoiceOver user hears why without tapping; a tap reads or shows the sentence. Strings reuse `brewPhotosLimitReached`; en and de unchanged.
  - The "camera access denied" text with its "Open Settings" button is a different case and stays as it is.
  - Tests: `BrewPhotosModel`/section model test (a tap at the limit adds nothing and raises the message), the existing limit UI tests follow the new behaviour without weakening what they prove. Mac: the `ios` job and the touched UI tests.
### M2-T174 iOS: photos are stored small (JPEG at a sensible size), the bag look is no longer a large PNG
- status: todo
- owner: ios-engineer
- batch: ios-images (with M2-T172, M2-T173) or the next app batch; store format change: check with the store and sync rules before batching
- depends: none
- implements: owner request of 2026-12-07 ("photos taken get stored and sized efficiently rather than as large pngs")
- acceptance:
  - Findings to confirm first (put them in the pull request): cup photos (`BrewPhotoLimits.encoding`, 2048 px, up to 2 MiB) and label photos (`LabelPhotoEncoder.Limits.upload`, 4096 px, up to 8 MiB) are already baseline JPEGs without metadata; the large PNGs are the bag look made from the package photo (`BagLookMaker`: the tinted bag and the backdrop are encoded `.png`, the label `.jpeg`).
  - Bag look: the bag and the backdrop are stored as lossy files at the pixel size they are shown at (the display's pixel size, at most 1200 px on the long side), HEIC or JPEG with the alpha where the cut-out needs it (WebP or HEIC with alpha, or a PNG only where a transparent edge cannot be kept otherwise, at a reduced size and 8 bit); a test shows the stored size of a typical bag look is at most 25 percent of today's.
  - Cup photos: longest side 1600 px and at most 600 KB (qualities 0.8 down to 0.45); label photos keep what the server accepts (contract, ADR 0016) but are encoded at 2048 px and at most 1 MiB, which stays readable for the label check. State the numbers and the reason in the pull request.
  - Existing files stay readable and are not rewritten on open; an optional one-time background re-encode on the free-space clean-up may shrink old files (a decision for the pull request, only if it is safe offline and idempotent; never delete an original before the new file is verified).
  - Backup and export carry the smaller files; the privacy wording does not change.
  - Tests: encoder size limits with fixed fixture images, orientation and metadata stay stripped, old large files still load, bag look size test.
  - Mac: the `ios` job.

### M2-T175 iOS: hidden offer preview, a triple tap on "Cupmark" switches the free and the paid view
- status: done
- owner: ios-engineer
- batch: none (own branch `task/m2-t175-offer-preview`)
- depends: none
- implements: owner request of 2026-12-07 ("a hidden mechanic, that we will remove later: a triple tap on 'Cupmark' switches the free view and the paid view, so I can evaluate the offer"); removed by M2-T176
- acceptance:
  - A triple tap on the "Cupmark" title of the title screen switches a LOCAL preview between the paid view and the free view (the first tap sequence shows the view the person is not seeing). It changes only what the app shows (the entitlement the screens read, through a wrapper of the entitlement provider in `RootView`); it makes no server call of its own, creates no token or entitlement the server would honour, sends nothing and changes no stored data. The server keeps enforcing the real tier: paid screens show the server's real answer or the usual empty or locked state, nothing is faked.
  - Only in a build that is not an App Store build: Debug (every UI-test build is Debug) or a build with the sandbox receipt (TestFlight); closed in any other case (`OfferPreviewGate`). An App Store Release build has neither the Debug signal nor a sandbox receipt, so the title takes no touches and has no extra accessibility action.
  - While the preview is on, a banner says "Preview: paid view" or "Preview: free view" (en, de, String Catalog). The preview is kept in memory only: every cold start is off.
  - Accessibility: the title keeps its heading label; the action "Switch preview" exists only while the gate is open.
  - No new SDK, no free text. Tests: `OfferPreviewTests` (gate with injected environment, toggle, provider), `OfferPreviewUITests` (triple tap, banner, Settings shows Subscribed and no "View plans", then Free and "View plans").
- note (2026-12-07, ios-engineer): built on the Mac; test results are in the pull request.

### M2-T176 iOS: remove the hidden offer preview before the public launch
- status: todo (owner-triggered: when the owner says the offer is decided or the public launch is near; and in every case before the first App Store or App Review submission, because App Review builds carry a sandbox receipt and would open the gate, guideline 2.3.1)
- owner: ios-engineer
- depends: M2-T175
- implements: M2-T175
- acceptance:
  - Delete the folder `ios/Cupmark/OfferPreview/` (`OfferPreviewGate.swift`, `OfferPreviewModel.swift`, `OfferPreviewViews.swift`), `ios/CupmarkTests/OfferPreviewTests.swift` and `ios/CupmarkUITests/OfferPreviewUITests.swift`.
  - Remove the wiring: in `ios/Cupmark/RootView.swift` the `offerPreview` state, `.environment(\.offerPreview, ...)`, `.offerPreviewBanner(...)` and `offerPreview.provider(over:)` (back to `.environment(\.entitlementProvider, entitlementProvider)`); in `ios/Cupmark/Shelf/ShelfScreen.swift` the `offerPreview` environment value, `.offerPreviewSwitch()`, the `.allowsHitTesting(offerPreview?.isAvailable ?? false)` (back to `false`) and `.underlyingProvider` in `serverProvider()`; in `ios/Cupmark/Welcome/WelcomeModel.swift` the `PreviewEntitlementProvider` unwrap; the keys `preview.paid`, `preview.free`, `preview.switch` in `Localizable.xcstrings` and `L10n.swift`.
  - Remove the note in docs/04 (title screen, "Offer preview") and the section in `ios/README.md`.
  - A search for `OfferPreview`, `offerPreview` and `PreviewEntitlementProvider` finds nothing; the string, colour and accessibility audits and the `ios` job pass. Mac: the full UI run.

### M2-T177 iOS: the top box of the bag screen shows the bag graphic, not the photo taken
- status: done
- owner: ios-engineer
- batch: ios-bag-1 (with M2-T178, M2-T179, M2-T180; same screen, one macOS run)
- depends: none
- implements: owner request of 2026-12-07 ("do not display the picture taken but the bag graphic"); docs/04 bag screen; `docs/design/title-screen-look.md` (bag look, M2-T156)
- reading (checked in the code): today the left of the top box (`BagTitleView.photo` in `ShelfEntryEditorScreen.titleView`) is `BagPackagePhotoView` (M2-T129): the own label photo, else the catalogue picture. "The bag graphic" is what the shelf draws for the same bag (`HomeCarouselView.bagPicture`): the generated bag look (`store.bagLookLibrary.look(of:)?.bag`, M2-T156) once it exists, else the stock art `HomeBagArt.name(for: localID)` (kraft, black or cream).
- acceptance:
  - The top box shows that bag graphic at the size of a shelf bag (`BagPackagePhotoSize.bagSize`), decorative for VoiceOver (the name beside it says it), identifier `shelf-entry-bag-graphic`. The name, score and maker are not drawn on it (they are beside it, as now). While the look is not made yet, or for a bag without a photo, the stock art shows; when the look arrives (`AccountStore.didSaveNotification`, `bagLabelPhotoDidChangeNotification`) the graphic switches without reopening the screen.
  - Decided (owner, 2026-12-07): the soft blurred backdrop stays, but its source changes: it shows the bag graphic as it would sit on the shelf (the same choice as above: the look, else the stock art), NOT the owner's photo. The own photo is therefore shown nowhere on the bag screen, except through the generated look (M2-T156). The blur, the dimming for contrast, Reduce Transparency and dark mode behaviour of the backdrop stay as they are; the backdrop is decorative for VoiceOver and switches with the graphic when the look arrives. A unit test of the backdrop source (look, else stock art, never the photo) and a UI test that no photo view exists on the bag screen.
  - The own photo and the catalogue picture are no longer shown on the bag screen (`shelf-entry-package-photo-own` and `-catalogue` do not exist) and `loadsPackagePhoto` no longer runs there, so the screen makes no catalogue-image request of its own. The own photo stays stored and used for the bag look (M2-T156), and "Add Photo", "Retake Photo", "Remove Photo" in "Information" (M2-T166) are unchanged. Nothing in the store, the sync or the contract changes; the credits for the catalogue picture stay on the Sources page (M2-T146).
  - At accessibility text sizes the graphic stays above the texts as the photo did; the layout of a small phone (SmallPhoneLayoutUITests) is not wider than before.
  - Tests: a unit test of the choice (look, else stock art by local id, same art as the shelf for the same bag); UI tests: the graphic exists on a bag with and without a look (fixtures), the package-photo identifiers are gone, the existing own-photo tests (`BagOwnPhotoUITests`) still pass with the identifiers they use; the old package-photo UI tests are changed to the graphic, not deleted without a replacement.
  - Mac: the `ios` job and the touched UI tests; one full UI run for the batch.

### M2-T178 iOS: "Set as primary" button in the top box, "Order in shelf" is removed
- status: done
- owner: ios-engineer
- batch: ios-bag-1 (with M2-T177, M2-T179, M2-T180)
- depends: none (the top box is also edited by M2-T177: build in the same branch, T177 first)
- implements: owner request of 2026-12-07 ("take out order in shelf but add a small make primary button to the top box"); ADR 0041, M2-T78, M2-T123
- reading (checked in the code): "primary" is the first current bag of the shelf, the one Add Brew uses by default (`ShelfOrder.Place.isFirst`, `AccountStore.defaultBrewBag`); on the shelf a bag's menu has "Set as primary" / "Als Hauptpackung" (`L10n.homeBagMakeDefault`, `ShelfModel.makeDefault`, which moves the bag to place 0 with `AccountStore.moveShelfEntry(_:to: 0)`). The control to remove is the section "Order in shelf" / "Reihenfolge im Regal" (`orderSection`, `form-order`, buttons `shelf-entry-move-up` and `shelf-entry-move-down`). Move up and Move down stay on the shelf (drag, menu, VoiceOver actions of the tiles).
- acceptance:
  - The section `form-order` and its two buttons are gone from the bag screen (also the strings `shelf.entry.order.header` and `.hint`, if nothing else uses them).
  - The top box of a stored bag has a small button with the existing text "Set as primary" (en) / "Als Hauptpackung" (de), identifier `shelf-entry-make-primary`, at least 44 pt tall, under the maker line (beside the name at accessibility text sizes it wraps below, never cut). It is shown only for a current bag that is not first and has another current bag (`shelfPlace.canMoveUp`); for the primary bag it is replaced by a small non-button label "Primary" / "Hauptpackung" (new string pair, en and de) so the person sees the state; finished bags and a bag alone on the shelf show neither.
  - A tap writes at once through the same path as the shelf (`ShelfModel.makeDefault` or `moveShelfEntry(_:to: 0)`, one store write, outbox as before), the button turns into the label, a failed write shows the existing save-failed message and changes nothing. No new sync field or contract change (the `position` field exists, ADR 0041). VoiceOver: label "Set as primary", hint says that Add Brew will start with this bag; after the tap the label reads "Primary".
  - The tap of the button does not turn the page or start the swipe of the title area (`swipeClock.allowsTap`, own tap as the pencil).
  - Tests: model test (makePrimary moves to place 0, the others shift, idempotent, failed write leaves the order); `BagOrderUITests` and the other tests that used `shelf-entry-move-up` or `-down` are changed to the new button (the shelf order after a tap, Add Brew defaulting to this bag) and nothing is weakened; a UI test that the button is absent for the first bag.
  - Mac: the `ios` job and the touched UI tests.

### M2-T179 iOS: the purchase date appears once, size and price move into a collapsed "Details" group
- status: done
- owner: ios-engineer
- batch: ios-bag-1 (with M2-T177, M2-T178, M2-T180)
- depends: none
- implements: owner request of 2026-12-07 ("kaufdatum is double, only use the first one. size and prize can go into details"); docs/04 bag screen
- reading (checked in the code): on a stored bag "Kaufdatum" is shown twice: as a read-only row in "Information" (`shelf-entry-info-purchase-date`, first on the screen) and as a date picker in "Dates" (`ShelfEntryDatesSection`, `shelf-entry-purchase-date`, last group). "Only use the first one": keep the one in "Information", which stays the place of the date. Because the picker is the only way to change the date, the kept row becomes the editable one (a compact date picker in that row, the existing `model.setPurchaseDate`, written at once as now) and the second one is removed. Decided (owner, 2026-12-07): the single purchase date stays editable, as planned here. The roast date is handled the same way, see the last acceptance bullet of the first group below. Size and price are `ShelfEntryBagSection` ("Packung und Preis"), plus the read-only rows `shelf-entry-info-bag-size` and `-price-band` in "Information".
- acceptance:
  - A stored bag shows the purchase date once, in "Information", with a date picker (same bounds as now, `latestDate`; accent tint) under the identifier `shelf-entry-purchase-date`; `shelf-entry-info-purchase-date` and the picker in "Dates" are gone on the stored bag. Changing it still writes at once and changes the order key as before. The add and confirm screens (`ShelfEntryDatesSection` with `isAdding`) keep their one picker, unchanged.
  - A new group "Details" / "Details" (header string, en and de) starts collapsed (`CollapsibleFormSection`, `form-details`), holds the two pick lists bag size and price band (identifiers `shelf-entry-bag-size`, `shelf-entry-price-band` kept) and replaces the group "Bag and price" on the stored bag; the read-only size and price rows in "Information" are removed (they were the same facts twice). While adding, "Bag and price" stays as it is.
  - The offline note and `showsOfflineNote` behaviour of the add screen are unchanged. No value, store field or contract field changes; the vocabulary pick lists come from the bundle.
  - The roast date duplicate is removed the same way (owner, 2026-12-07): on a stored bag the roast date is shown once, editable. Check in the code where it is shown twice (a read-only row in "Information" and the toggle with picker in "Dates"); keep the one in "Information" as an editable row (toggle "Roast date known" and a compact date picker, same bounds and the same model call as now, written at once, identifiers `shelf-entry-roast-date` and its toggle kept), remove the read-only row and the one in "Dates". When "Dates" is then empty on the stored bag, the group is removed there; the add and confirm screens keep theirs unchanged. A UI test that the roast date exists once (count = 1), can be set, cleared and is kept after reopening; the model writes once and queues one update.
  - Tests: UI tests expand `form-details` by its header, pick a size and a price band and see them kept after reopening; `shelf-entry-purchase-date` exists once on a stored bag (count = 1), the old identifiers are gone; the add flow tests pass unchanged; existing tests that used `form-bag` or the date picker in "Dates" are changed, not weakened. A unit test of the model: the purchase date set from "Information" writes once and queues one update.
  - Mac: the `ios` job and the touched UI tests.

### M2-T180 iOS: the photos group is always shown and open, the groups of the bag screen come in the new order
- status: done
- owner: ios-engineer
- batch: ios-bag-1 (with M2-T177, M2-T178, M2-T179)
- depends: M2-T179
- implements: owner request of 2026-12-07 ("the merkmale need to sit above the characteristics ... always show the photos (default expanded)"); docs/04 bag screen
- reading (checked in the code): "Merkmale" is the group `ShelfEntryCharacteristicsSection` (`form-characteristics`; German header "Merkmale", English "Characteristics": origin, species, process, variety, roast level of the bag). The owner's "characteristics" below it are, as I read it, the taste criteria (the "My brews" group with the bars of the criteria, `CoffeeAveragesSection`, redone by M2-T181 and M2-T182). Today the order is: top box, actions, Information, catalogue record, taste reference card, Merkmale, recipes, "My brews", photos, dates, bag. The photos group (`BagPhotosSection`, `form-photos`, "Photos of this bag") starts closed and shows an empty line when there are none.
- acceptance:
  - Order on the stored bag, top to bottom (owner, 2026-12-07): top box, actions, Information, Merkmale (`form-characteristics`, starts open as now; decided: it sits directly under the top box and its "Information"), catalogue record, recipes, taste reference card (moved down, directly above "My brews": it is the reference of the criteria, so it stands next to the spider diagram of M2-T182), "My brews" (the criteria), photos, Dates (only where it still holds something, see M2-T179), Details. A UI test reads the vertical positions of the headers and asserts this order (Merkmale directly below Information, the reference card directly above "My brews", photos below it).
  - The photos group is always in the list for a stored bag (also with no photos, and while the list is loading) and starts expanded (`startsOpen: true`); it can still be collapsed; the empty line shows when there are none. The group's state is not stored (as every group).
  - Nothing else changes in the groups; the add and confirm screens keep their order (a test shows it).
  - Tests: the UI test of the order, a UI test that the photos group is expanded on opening (header value "Expanded") with and without photos; the tests that expanded `form-photos` first are changed to not tap when it is already open; the small-phone and Dynamic Type layout tests pass.
  - Mac: the `ios` job and the touched UI tests; one full UI run for the batch (`scripts/local-check.sh --ui-full`).

### M2-T189 iOS: the own photo is a small button on the bag graphic; the photo rows leave "Information"
- status: done
- owner: ios-engineer
- batch: ios-bag-1 (with M2-T177, M2-T178, M2-T179, M2-T180)
- depends: M2-T177
- implements: owner request of 2026-12-07 ("retake picture as a small button on the bag graphic"); M2-T166, ADR 0066
- acceptance:
  - The top box shows a small button (44 pt, `BagOwnPhotoButton`) at the bottom trailing corner of the bag graphic: "Add Photo" (`bag-photo-add`) while the bag has no own photo, else a menu (`bag-photo-menu`, VoiceOver "Photo of this bag") with "Retake Photo" (`bag-photo-retake`) and "Remove Photo" (`bag-photo-remove`, asks first). No button without a camera, with access denied or while a photo is prepared. The hint says the photo stays on this phone.
  - The rows Add, Retake, Remove, the instruction and the info icon are gone from "Information"; it still shows what needs saying: the Settings link when access is denied, the progress line, the failed note and the "no shelf label" hint. The own photo stays on the device only; nothing in the store, sync or contract changes.
  - "Wrong coffee?" (M2-T148) is removed too (owner, 2026-12-07): the row, the coffee list, the scan-or-describe route and the strings. The store, sync and outbox code of the coffee change stays (ios/README.md, addendum of ADR 0064).
  - Tests: `BagOwnPhotoUITests` changed to the button and menu; the string audit and the accessibility audit pass.

### M2-T196 iOS: remove the dead UI-side code left by the bag-screen redesign
- status: todo
- owner: ios-engineer
- batch: next app batch
- depends: M2-T189
- implements: reviewer finding on M2-T177 to M2-T189
- acceptance:
  - Remove, with their tests: `ShelfEntryEditorModel.chooseBean`, `beanChoices`, `coffeeChangeMoves`, `canChangeBean`, the `replacing` add-mode and `ShelfAddContext.replacing` (and its plumbing through the lookup, catalogue and bean-entry screens), `BagPackagePhotoModel` / `BagPackagePhoto.swift`, `PackagePhotoInstruction` and `PackageBackdrop` and `BagLook.backdrop` (the photo-derived backdrop, unused since M2-T177; the record field may stay for old stores) if nothing else uses them.
  - Also remove, with their tests and the colour sets: `Theme.bagTintKraft/Black/Cream` and `bagTintKraftOpacity/BlackOpacity/CreamOpacity` and `BagTint.colour`/`.opacity` (only `BagTint.isShown` and `BagTint(art:)` are live; keep or rename those), `BagLook.backdrop` and `PackageBackdrop` if nothing else uses them, and update `scripts/check-ios-colours.mjs` (`BAG_TINTS`) to describe what the bag screen really draws.
  - Fix stale text: docs/04 line ~48 (M2-T168: "written as picked", "asks first when brews move", "Wrong coffee? scans or describes"), `ios/README.md` lines ~300 to 303 (tests that no longer exist), the docs/04 sentence "dimmed only as far as cream text needs" (the backdrop dims by a fixed amount), and give the order test a catalogue fixture so it covers the catalogue record.
  - Keep what `SyncEngine`, `AccountStore.stageCoffeeChange`, the pull and the `change_bean` outbox operation need, with their tests.
  - The audits, the unit tests of the touched classes and the touched UI tests pass.

### M2-T181 iOS: a spider (radar) diagram of the criteria, as a view and a pure geometry
- status: done
- owner: ios-engineer
- batch: ios-bag-2 (with M2-T182, M2-T183)
- depends: none
- implements: owner request of 2026-12-07 ("maybe a spider diagram and the sliders as details to unfold"); docs/04 (criteria, ranges), `docs/design/title-screen-look.md`, ADR 0027 addendum (averages)
- reading (checked in the code): there are no sliders on the bag screen; the "sliders" are the bars of the criteria in "My brews" (`CoffeeAverageRowView`: label, value, bar with the reference band and the community ring). The diagram draws the same numbers as those bars, from the same `CoffeeAveragesShown.rows`, one axis per criterion in vocabulary order (`Vocabulary.Criterion`, from `contracts/vocabulary/`, never a list of names in the code).
- acceptance:
  - A view `CriteriaRadarView` and a pure `CriteriaRadarGeometry` (axis angles from the first axis at the top, clockwise; point of a value on its axis as a share of the scale's top; polygon; ring radii). Inputs: rows (criterion, label, mean), the scale top from the vocabulary range of the criterion, optional reference bands per criterion (`ReferenceSpread`) drawn as a light band polygon, and (owner, 2026-12-07) an optional second series of community means per criterion drawn as a second shape, nothing else. The community shape is passed in only when the community threshold is met (M2-T184: at least 3 distinct raters, the server's answer; the app never draws a number the server withheld, and a criterion the server left out has no point on the second shape). The community shape has a different edge style from the own shape (for example a dotted edge and a different mark at the points), so it is not colour alone, and a small legend ("You", "Community") with the same two styles. No typed text, no new vocabulary, no free string: labels are vocabulary labels in the app's language.
  - Drawn with shapes in the app's palette (accent polygon with a solid edge; rings in secondary colour; the reference band as a lighter fill with a dashed edge so it is not colour alone). A criterion with no value has no point on its axis and the polygon skips it; fewer than 3 axes with a value: no diagram (the caller shows the bars, see M2-T182).
  - Accessibility: one element with the label "Your ratings of this coffee, as a diagram" (new string, en and de) and a value that lists every criterion with its value and the scale ("Aroma 3.5 of 5, Acidity 4.0 of 5 ..." using `RatingFormat.spokenScore`) and, where there is one, the reference range, and, where the community shape is shown, the community value of each criterion ("Community Aroma 3.7 of 5"; same sentence form as `CommunityState` VoiceOver values); the axis labels are decorative for VoiceOver (the value says them). Dynamic Type: the axis labels scale and wrap, the diagram grows in height with the text size (at accessibility sizes it is at least 320 pt wide drawn and the labels stack outside, never cut); minimum 44 pt for anything tappable (the diagram itself is not a button). Reduce Motion: no animation. Dark mode and increased contrast: colours from `Theme`, audited by the existing colour audit.
  - Tests: geometry tests with fixed numbers (angles for 3, 5, 8 axes, value zero, value at top, a missing value, clamping above the top), a snapshot-free structure test of the view's accessibility value for a fixture, the string audit and the colour audit pass.
  - Mac: the `ios` job.

### M2-T182 iOS: "My brews" shows the diagram first and the bars as an unfoldable "Details" group
- status: todo
- owner: ios-engineer
- batch: ios-bag-2 (with M2-T181, M2-T183)
- depends: M2-T181, M2-T180
- implements: owner request of 2026-12-07 ("a spider diagram and the sliders as details to unfold"); docs/04 bag screen, ADR 0027 addendum
- acceptance:
  - In `CoffeeAveragesSection` (group `form-averages`, still opened by the summary row at the top, anchor kept) the order is: method chips (as now), the rated-brews count, the diagram of the shown choice (`CriteriaRadarView`; the chips switch it too), then a nested group "Details" (new header string "Details" reuses the string of M2-T179 where the text is the same) collapsed by default, identifier `form-averages-details`, which holds the bars (`CoffeeAverageRowView` rows with the reference band and the community lines) exactly as today. The unfold state is view state only (not stored, not synced), like every group.
  - With fewer than 3 criteria with a value (see M2-T181), and with no rated brew, there is no diagram: the group shows what it shows today (the empty line or the bars, and the Details group is not nested then), so no information is lost.
  - The community numbers (M4) stay in the bars and, decided by the owner on 2026-12-07, also appear in the diagram as a second shape (from the same `withCommunity` numbers the bars use), only when the community threshold is met (the server returned the numbers; at least 3 raters after M2-T184, see M2-T185 for the app side); below it the diagram shows the person's own shape and the reference band only, with no empty second shape and no legend entry for the community. The accessible value names the community numbers. A UI or model test with a bean above and below the threshold. The one-brew footer sentence and the many-brews sentence stay in the header's info (as now).
  - No change to what is computed (`StatisticsRules.coffeeAverages`, `withCommunity`), to the store, the sync or the contract.
  - Existing identifiers are kept (`coffee-averages-count`, `coffee-averages-method-*`, `coffee-averages-empty`, the row identifiers); tests that read the bar rows first expand `form-averages-details-header`.
  - Tests: model tests of when the diagram is offered (0, 1, 2, 3 and more criteria, one brew, a method choice), UI tests: the diagram exists after a rated brew, the bars are not visible until Details is opened and then are, the chips change the diagram's accessibility value, a bag with no rated brew shows the empty line and no diagram; the averages UI tests are changed for the extra step, not weakened.
  - Mac: the `ios` job and the touched UI tests; one full UI run for the batch.

### M2-T183 iOS: less text on the bag screen, the explanations move into the info (i) of their group
- status: todo
- owner: ios-engineer
- batch: ios-bag-2 (last: after the groups have their final shape; with M2-T181, M2-T182)
- depends: M2-T177, M2-T178, M2-T179, M2-T180, M2-T182
- implements: owner request of 2026-12-07 ("too much text please put more in the info"); the info placement rule of M2-T114, M2-T116, M2-T122 (`InfoSpec`, `CollapsibleFormSection(info:)`, `RowWithInfo`)
- acceptance:
  - First list, in the pull request, every sentence a stored bag shows now without being opened or tapped, and what it becomes. The default state of the screen is the measure. The candidates found in the code, to be moved into an info icon in the header or row they explain (the same text, en and de, no new wording unless a sentence is shortened; no text is lost):
    - the second line under a Merkmale row that holds the bag's own value ("Your value for this bag. The bean's: Light.", `shelf-entry-attribute-own-*`) becomes a short marker (an accent dot or the word "Own" with the bean's value in the row's value) and the full sentence moves into the info of the group (`info-shelf-entry-attributes-footer` is extended or a second info on the row); the button "Use the coffee's value" stays visible and 44 pt;
    - the taste reference card's notes (`referenceAssumedHint`, `referenceAssumedSetHint`, `referenceLegend`, `referenceStandardRobusta`) go into the info of the reference (`info-reference-note`), only the ranges stay in the open;
    - the empty lines "Rate a brew to see your averages here" and "No brew photos of this bag yet." become one short line each (or an empty state without a sentence) with the full sentence in the group's info;
    - the "Status" row of "Information" and any other row that carries a sentence keeps its existing info.
  - Not moved: the legal credit of the catalogue (`catalogueCredit`, M7-T16, M2-T146), error and sync messages, the reason why an action is off (M2-T147), and the alerts.
  - Each moved sentence is reachable by its info button (44 pt, VoiceOver label names the subject, M2-T163) and opens the same sheet as the other info icons; no information that was on the screen is gone.
  - The count of body-size static sentences on a stored bag in the default state is lower and is stated in the pull request (before and after, on a 393 pt phone and at the largest accessibility size).
  - Tests: UI tests that the moved sentences are no longer visible in the default state and appear in the info sheet (by `info-*` identifiers); string audit (en and de complete), accessibility audit, small-phone layout; `shelf-entry-attribute-own-*` identifiers and every other existing identifier kept where the element still exists; docs/04 (bag screen) and `docs/design/title-screen-look.md` updated for the whole bag-screen batch (top box graphic and primary, order of the groups, Details, diagram).
  - Mac: the `ios` job and the touched UI tests; one full UI run for the batch (`scripts/local-check.sh --ui-full`); the shared UI-run rule: builders run only their own tests, the lead runs the full run once per batch.

### M2-T184 ADR and docs: aggregates and community numbers from 3 distinct raters instead of 5
- status: todo
- owner: contract-keeper (planner drafts nothing in code; the ADR and the wording are text only)
- batch: alone (changes invariant 4)
- depends: none
- implements: owner decision of 2026-12-07 (the threshold for every aggregate and community number is 3 distinct raters, not 5); supersedes the 5-rater rule of ADR 0035, ADR 0047 and the other ADRs that name it
- acceptance:
  - A new ADR (next free number) "Minimum of 3 distinct raters" recording: decided by the owner on 2026-12-07; supersedes the 5-rater rule of ADR 0035, ADR 0047 and every ADR that states it (list them from a search of `docs/decisions/`, mark each as superseded in part, do not edit their decision text beyond a status note); a minimum of 3 applies to every aggregate endpoint and every aggregate item without exception (bean, method, recipe ranges, top groups, rankings, community numbers, intensities, the diagram numbers on the phone). The ADR records the privacy trade-off in plain words: with 3 raters one person's rating is less hidden than with 5 (each rater is one third of a mean, and two colluding raters could infer the third), but it is still weaker identifiability than a single rating and the data stay pseudonymous ids with no free text; the quality floors that are not privacy rules (for example `TOP_MIN_METHOD_RATERS` = 20, ADR 0047 point 5) are not changed; the lawyer check is M2-T187 and does not block.
  - `CLAUDE.md` invariant 4 reads "Aggregates need 3 distinct raters before any endpoint returns them" (owner-approved wording change; the only edit to CLAUDE.md in this task); `docs/04-specification.md`, `docs/05-system-design.md` and `docs/08-*` (the document that names the threshold; find it with a search) say 3 wherever they say 5 for this rule; a search of `docs/` (outside `docs/decisions/` history and the superseded ADR texts) for "5 raters", "five raters", "fewer than 5" and "5 distinct" finds nothing left that means this rule. `.claude/agents/backend-engineer.md` and `.claude/agents/reviewer.md` follow (they restate the invariant).
  - `contracts/openapi.yaml` descriptions that name 5 are NOT edited here (they are contract text: M2-T185 does it, contract-keeper first).
  - Tests: `scripts/check-no-free-text.sh` passes; docs only.
  - Needs the owner's wording of invariant 4 to match the decision above; no cost, no deploy.

### M2-T185 Contract and backend: one minimum-raters constant, set to 3
- status: todo
- owner: contract-keeper first (contract text and generated files), then backend-engineer
- batch: alone (changes the contract text and the server behaviour)
- depends: M2-T184
- implements: M2-T184; docs/05 (aggregation), `backend/src/aggregation/config.ts`
- reading (checked in the code): `MIN_RATERS = 5` in `backend/src/aggregation/config.ts` is the one constant; places that mention or restate 5 (from a search, to be checked one by one): `backend/src/api/community.ts`, `rankings.ts`, `top-recipes.ts`, `backend/src/repository/aggregate-read.ts`, `backend/src/aggregation/rebuild/rebuild.ts`, `backend/test/**` (oracle, fixtures, replay history, config test), `contracts/openapi.yaml`, `contracts/lib/admin.mjs`, `contracts/README.md`, `backend/README.md`, and the generated `ios/Cupmark/Generated/API.swift` comments. `TOP_MIN_METHOD_RATERS` (20) and `BURST_COUNT` (5, an anti-abuse rule, not a privacy rule) are NOT this threshold and stay.
- acceptance:
  - contract-keeper: every description in `contracts/openapi.yaml` (and `contracts/lib/admin.mjs`, `contracts/README.md`) that says "5 raters" / "fewer than 5" for the privacy rule says 3; a patch version bump of the API with a changelog line; the generated files (`backend/` zod schemas, `ios/Cupmark/Generated/API.swift`) are regenerated and the contract tests pass. No field, status or enum changes (the response states `not_enough_ratings` keep their meaning).
  - backend-engineer: `MIN_RATERS = 3` stays the single source; every other place that hard-codes 5 for this rule (the list above, found by a search of `backend/src` for the literal and for "raters") reads the constant instead; a test fails if a second literal for the rule appears (or the existing config test is extended to assert the constant is the one the read paths and the rebuild import).
  - Tests at the boundary for every aggregate endpoint and for the nightly rebuild: 2 distinct raters = not enough ratings / no item written, 3 = returned, 4 = returned; the same user rating twice counts once; the oracle and replay fixtures are updated for 3; the give-to-get overall-only path and the top-group and recipe-range paths follow the same constant. `npm test` in `backend/` passes.
  - Deploy: a backend deploy to the dev stage needs the normal dev deploy approval (the lead may approve it, ADR 0054; the ratings deploy hold of M2-T136 is respected). After a deploy, the nightly rebuild (or a manual run on dev) must be run once so items stored under the old threshold are rewritten; say in the pull request whether stored aggregate items of 3 or 4 raters appear only after that run. needs: human only for any prod deploy (none planned).

### M2-T186 iOS: every place that names or hard-codes 5 raters follows the new number of 3
- status: todo
- owner: ios-engineer
- batch: alone (touches the community and explore screens and the strings; not batched with the bag-screen batches)
- depends: M2-T185
- implements: M2-T184; docs/04 (community numbers); ADR of M2-T184
- reading (checked in the code): `CommunityState.minimumRaters` (`ios/Cupmark/Community/CommunityState.swift`, used by `ExploreBeanModel` as `CommunityState.minimumRaters`) is the app's copy of the rule; comments and texts that name 5: `CommunityState.swift`, `CommunityViews.swift`, `Explore/ExploreBeanModel.swift` ("5 or more", "Fewer than 5 raters"), `Explore/ExploreRecipeRanges.swift`, `ExploreBeanScreen.swift` and `ExploreScreen.swift` (identifier `explore-five-raters`), the strings in `Localizable.xcstrings` and `L10n.swift` (the "not enough ratings" sentences and the progress text), `ios/README.md`, UI tests `ExploreUITests`, `CommunityNumbersUITests`, `CommunityBeforeRatingUITests`, and the generated `API.swift` comments (regenerated by M2-T185). A fresh `grep` for "raters", "5 ratings", "of 5", "five" over `ios/` at the start of the task is the list; do not trust this one.
- acceptance:
  - `CommunityState.minimumRaters` is 3 and is the only number in the app for this rule; every comment, string (en and de) and test that says 5 for this rule says 3; the progress text reads "x of 3 ratings" (de: "x von 3 Bewertungen"), where x is the server's count when the server gives one, else the existing sentence without a number (the app never invents a count); the identifier `explore-five-raters` is renamed to a neutral `explore-min-raters` in code and tests. The app still shows no number the server did not return: the client check against the minimum stays as a second guard (a body with 2 raters shows the sentence, with 3 the number).
  - Strings: the string audit passes (en and de complete, plural forms where a count is spoken); VoiceOver reads the new sentence; the diagram of M2-T181/T182 uses the same constant for its community shape.
  - Tests: model tests at 2, 3 and 4 raters for the bean page, the confirm screen, the give-to-get overall-only state and the recipe ranges; UI tests changed to the new number, not weakened; a search of `ios/` finds no remaining "5 raters" meaning this rule.
  - Mac: the `ios` job and the touched UI tests; one full UI run.

### M2-T187 Privacy text and lawyer checklist: the lower threshold of 3 raters (lawyer check, not blocking)
- status: todo
- owner: contract-keeper (text and docs only)
- batch: alone
- depends: M2-T184
- implements: M2-T184; `docs/design/privacy-lawyer-checklist.md`; the privacy text of the app and the web page (find them with a search for "5 raters", "five ratings" and "aggregate" in `docs/`, `ios/Cupmark/Localizable.xcstrings` and the privacy page source)
- acceptance:
  - The privacy text (app and the published privacy page source, en and de) says that community numbers are shown only when at least 3 different people have rated; no other change to the privacy text; the strings change together with M2-T186 or after it (if the string sits in `Localizable.xcstrings`, the change is made in the same pull request as M2-T186 instead and this task only records it).
  - A new entry in `docs/design/privacy-lawyer-checklist.md`: "Minimum of 3 distinct raters for aggregates (ADR of M2-T184)": the question for the lawyer (is a mean of 3 pseudonymous ratings, with no free text, anonymous enough under GDPR and the age and consent rules the checklist already covers; is "at least 3 people" wording sufficient in the privacy text), the facts (the data are ids from the closed vocabulary, a 3-rater mean, no free text, no other user ids), the old rule for comparison (5), and the status "open, lawyer check, not blocking".
  - needs: human (owner): the lawyer check is an owner action; open a GitHub issue with the label `human` when this task is done (checklist item, links to the task and pull request); it does not block the app or the deploy.
  - Tests: `scripts/check-no-free-text.sh` passes; docs and strings only.

### M2-T188 Tooling: the full UI run uses two simulators at the same time
- status: todo
- owner: ios-engineer (scripts only; no app code)
- batch: alone (tooling)
- depends: none
- implements: owner request of 2026-12-07 ("actually, do two simulators"): the full UI run took about 90 minutes on one simulator; split it over two.
- acceptance:
  - `scripts/local-check.sh --ui-full` splits the UI test classes into two groups of about equal expected time (a fixed list kept in one place in `scripts/`, with a test that fails when a UI test class is in neither group, so a new class cannot be forgotten) and runs the two groups at the same time, each on its own simulator (two named simulators created or reused by the script, each with its own derived data folder and `scripts/ci/prime-storekit.sh` run once per simulator), then merges the two results into one pass or fail with the failing tests named.
  - The unit tests stay on one simulator and run first. `--ui` (the lighter suite) may also use the two simulators. Clean up: both simulators are shut down and erased after the run (disk upkeep rule); a failed or interrupted run leaves no simulator running.
  - Measure and write down in `scripts/README` or the script help: time of the full run before and after on this Mac; if the run is not at least 30 percent faster, say so and keep the split only if it is not slower.
  - The AccessibilityAuditTests stay skipped as today. The run must give the same set of executed tests as one simulator (test: the two groups together equal the one-simulator list).
  - Tests: `scripts/local-check.test.mjs` covers the split (every class in exactly one group, the commands built for both simulators, the merge of two results including one failure); a real full run on this Mac is the demonstration. Docs: the next-task skill and CLAUDE.md "Environment notes" one line each.

### M2-T190 ADR and docs: move brews from one bag to another (replaces "Wrong coffee?" for a bag with brews)
- status: todo
- owner: contract-keeper (ADR and docs only; no `contracts/` change, see the reading)
- batch: alone
- depends: none (written next to M2-T189, whose part 2 removes the row)
- implements: owner decision of 2026-12-07 (the "Wrong coffee?" row goes, ADR 0064 describes the swap) and owner request "find a mechanism that supports the user moving bagless brews"; docs/04 (bag screen, brews); ADR 0012, ADR 0064, ADR 0025
- reading (checked in the code and contract, 2026-12-07):
  - A brew names its bag with `shelf_entry_id` in `BrewInput`, and `PUT /brews/{brew_id}` (`replaceBrew`) already accepts another `shelf_entry_id`: `replaceBrew` in `backend/src/repository/repository.ts` checks that the new entry exists in the caller's partition (404 otherwise) and moves `brewCount` from the old to the new entry in the same transaction (ADR 0012). So moving a brew is an edit of that brew; no new endpoint, no field, no vocabulary change, no contract change.
  - The app: `StoredBrew.shelfEntry` is the relationship; the pull (`Puller`) already re-links a pulled brew to the bag the server names; a local edit goes through `markUpdated(brew)` and one queued `PUT /brews/{brew_id}` (as `rateBrew` does). Remove of a bag is blocked only by `liveBrewCount > 0` (`AccountStore.markDeleted`, `ShelfEntryEditorModel.delete`), so a bag whose brews have moved can be removed with what exists.
  - Brew photos, private notes (ADR 0044) and the rating hang on the brew's local id, not the bag, so they move with it; the server holds no photos and no notes.
  - Aggregates: the nightly rebuild takes each cup's coffee from the shelf entry (ADR 0064 point 12), so a moved brew counts for the target bag's coffee at the next successful run, for its original day; nothing is recomputed at the time and no task is needed. If both bags have the same coffee nothing changes in any aggregate. Give-to-get reads the bags (ADR 0064 point 3) and follows at once.
- acceptance:
  - A new ADR (next free number) decides: (1) the mechanism is one `PUT /brews/{brew_id}` per moved brew with the target bag's `shelf_entry_id`, everything else of the body unchanged, in particular `vocabulary_version` stays the brew's own (a move never raises it; the pinned-vocabulary rule: the app only writes a version it bundles, and a brew stored with a newer version than the app is read-only and cannot be moved); (2) several brews are several queued operations, each idempotent, with no batch endpoint (a batch call would be a contract change for a rare action); (3) offline first: the local relationship changes in one save with the queued operations (ADR 0025); (4) conflict rules, last write wins as ADR 0025: a move not yet sent is not undone by a pull; a stale edit of the same brew from another device (for example a rating made before it learned of the move) must not move the brew back, so new builds read `GET /brews/{brew_id}` before sending a brew `PUT` that is not a move and send the server's `shelf_entry_id` if it differs (the answer of ADR 0064 point 9, one extra read per such write; older builds can still move it back, accepted); (5) the target must exist: a target bag still `pendingCreate` makes the move wait for the bag's create, a target that the server refuses or has lost parks the operation and shows it on the sync issues screen, and the brew stays where the server has it until then; (6) a bag with no brews left is not removed by itself (deleting data is the person's act); the person removes it with the existing Remove, which now works; (7) free and paid users are the same: moving is personal log and needs no entitlement; (8) aggregates and give-to-get as in the reading; the 3-rater (M2-T184) or 5-rater minimum applies to the nightly items as before.
  - The ADR says what replaces "Wrong coffee?" for a bag with brews and for one without: nothing. A wrong coffee is corrected by moving its brews to the right bag (an existing bag or a new one made through the add flow) and removing the empty bag. For a bag without brews: Remove, then add the right coffee. The owner accepted this on 2026-12-07; ADR 0064 gets a line "the app part (M2-T152) is withdrawn by the ADR of M2-T190; the server part stays".
  - docs/04 (bag screen and brews) describes the move (paths and tap counts below); docs/07 and `docs/design/` need no change unless they name "Wrong coffee?" (search and fix the sentence). `scripts/check-no-free-text.sh` passes.
  - Tap counts (written into the ADR, tested by M2-T193 and M2-T194): from the bag screen, to move all brews to an existing bag: "Move brews" (1), "Select all" (2), "Next" (3), the target bag (4), "Move" in the confirmation (5). One brew from the brew's screen to an existing bag: "Move to another bag" (1), the target bag (2), "Move" in the confirmation (3). To a new bag for the right coffee: the same, but the target step is "New bag" and then the existing add flow (scan or search, about three taps for a catalogue coffee), after which the person lands on the confirmation with the new bag chosen; no step types text.
  - Tests: docs only; links resolve.

### M2-T191 Backend: pin that a brew can move to another bag (tests, no new endpoint)
- status: todo
- owner: backend-engineer
- batch: alone (backend)
- depends: M2-T190
- implements: ADR of M2-T190; ADR 0012; ADR 0064 points 3 and 12; `replaceBrew` in `backend/src/repository/repository.ts`
- acceptance:
  - Tests (unit and, where DynamoDB Local runs, integration) that `PUT /brews/{brew_id}` with another `shelf_entry_id`: (a) answers 200 and `GET /brews/{brew_id}` and `GET /brews` show the new bag; (b) the old entry's `brewCount` goes down by 1 and the new one's up by 1, in one transaction, also when `brewed_at` changes in the same request (the delete-and-put branch); (c) a target that does not exist or belongs to another user answers 404 and changes nothing (the user comes from the token); (d) repeating the same request gives the same state and the same counts; (e) moving 120 brews one by one leaves both counts exact; (f) after the move `DELETE /shelf/{old}` succeeds when its count is 0 and still answers 409 when it is not; (g) give-to-get follows the entry: a rated brew moved to a bag of coffee B unlocks B and no longer A unless another bag of A has a rated brew; (h) a brew write racing the move ends with exact counts after the retries of ADR 0012.
  - A test that the nightly rebuild (the existing aggregation test harness) counts a moved brew's cup for the target bag's coffee with its original day, and no longer for the old coffee; the minimum-raters rule applies to both items.
  - If a test finds a defect, fix it in this task (small) and say so in the pull request; then the server needs a dev deploy before M2-T192's check on a device (the lead may approve it as before; mind the deploy hold of the ratings tasks). With no code change there is nothing to deploy.
  - `backend/README.md` names the move in the brew section; no change in `contracts/` (`npm test` in `backend/` passes).

### M2-T192 iOS store and sync: move brews to another bag (one write, queued updates, no revert)
- status: todo
- owner: ios-engineer
- batch: alone (store and sync; never batched)
- depends: M2-T190, M2-T191
- implements: ADR of M2-T190 points 1 to 5; ADR 0025; docs/04 brews
- acceptance:
  - `AccountStore.moveBrews(_ brews: [StoredBrew], to bag: StoredShelfEntry)`: in one `write` (one save on the caller's actor) every brew that is not removed gets `shelfEntry = bag` and `markUpdated(brew)`; the brews' ratings, `vocabularyVersion`, photos and notes are untouched. A brew already on the target bag is skipped. Throws and changes nothing when the target is removed or `pendingDelete`, when any brew is removed (`pendingDelete`), or when any brew was stored with a newer vocabulary than the app (`newerVocabulary`, read-only). An empty list does nothing.
  - Queue: a brew the server has gets `pendingUpdate` and one `PUT /brews/{brew_id}` (no second operation if an unsent update already exists, `enqueueEdit(of:)`); a brew whose create is unsent keeps that one create, which carries the new bag; the body is built from the stored brew when sent, so it names the target's server id.
  - Order: a move to a bag that is still `pendingCreate` (made offline, also with a pending coffee, M2-T25) is sent after that bag's create, whatever the operations' sequence numbers (the engine defers the brew operation, as it does for a brew on a pending bag, and does not park it as `missingServerID`); a test covers: new bag offline, brews moved, app killed and restarted, reconnect, all arrive in the right order and the server's counts are exact.
  - The pull does not undo a move that has not been sent (a brew `pendingUpdate` keeps its local bag, as today for other fields); after it is sent a pull shows the server's bag. A brew pulled onto a different bag (moved on another device) is re-linked, and its photos and notes follow (test).
  - No revert by a stale edit (ADR of M2-T190 point 4): a brew `PUT` that is not a move first reads `GET /brews/{brew_id}` and sends the server's `shelf_entry_id` if it differs from the local one and the local bag was not changed by an unsent move (an operation marker, as for the coffee change of ADR 0064 point 9, no new field in the API); a 404 on that read is handled as today. Tests with a fake server: device A moves, device B (stale) rates, the brew stays on A's bag.
  - Failures: a refused move (404 target, then parked) leaves the brew's local bag as chosen and shows on the sync issues screen with the existing wording; the existing "retry" and "discard" keep working, discard puts the brew back on the server's bag (test); a 409, 429 or network error is retried as for every brew `PUT`.
  - Remove of the source bag: after every brew has moved (`liveBrewCount` 0) `markDeleted` succeeds and the bag's DELETE is queued after the brews' updates, so the server's count is 0 when it arrives; if a brew the device did not know (logged elsewhere) makes the server answer 409, the existing 409 path restores the bag (test).
  - Free and paid: no entitlement check; no network call is needed to move.
  - Tests: `AccountStoreTests` (write, throws, rollback of the whole batch when one brew fails), `SyncEngineTests` (order, restart, idempotent resend, stale edit, discard), `PullerTests` (re-link and unsent move kept); the existing outbox, pull and store tests pass; no schema change (no new model version; if one is found necessary, stop and raise it).
  - Mac: the `ios` job (store and sync, one run, and no UI in this task).

### M2-T193 iOS: "Move brews" on the bag screen (several brews to another bag)
- status: todo
- owner: ios-engineer
- batch: ios-move (with M2-T194; the same macOS run; M2-T192 is merged first, since it changes the store)
- depends: M2-T192, M2-T189
- implements: ADR of M2-T190; docs/04 bag screen
- acceptance:
  - A "Move brews" row (de: "Brews verschieben") in the bag's menu and, when the bag has at least one brew that is not removed, in the "My brews" group; with no brews it is not shown (nothing to move). Tapping it pushes a list of the bag's brews (date, method, rating overall, newest first, one compact row each, the same row look as the brew list) with a checkbox per row and "Select all" at the top; "Next" is off until one is chosen. A brew that is read-only (newer vocabulary) is shown off with the reason, as every greyed-out button of the app explains itself.
  - Next pushes the target list: all the person's other bags (not removed), each with the same bag line as the shelf (name, coffee, roaster, brew count; most recent first), a search is not needed (the shelf has no search either: list only); and a first row "New bag for another coffee" (the add flow of M2-T194, which returns here with the new bag chosen).
  - A confirmation (a sheet, not typed) says "Move 3 brews (2 rated) to <bag>?" with plural forms (en and de), and for a target whose coffee differs from this bag's one more sentence "Ratings count for <coffee> from then on" (the app's own statement of ADR 0064 point 12; no number from the community is shown); then one "Move" button. After it the app returns to this bag's screen, with the brews gone from "My brews" and its statistics and the diagram (M2-T181) recomputed, a short confirmation line (a toast of the app's existing kind) with "Show bag" that opens the target; VoiceOver announces the result.
  - What happens to the empty bag: when the last brew leaves, the bag screen simply shows no brews and "Remove" is now enabled (it was blocked only by brews); the reason text under a disabled Remove ("This bag has brews") adds the way out: "Move the brews to another bag to remove it" (en and de), so the person finds the path from the place where they are stuck. Nothing is removed without the person's Remove tap and its existing confirmation.
  - The "Wrong coffee?" row stays gone (M2-T189 part 2); nothing is added in its place beyond the above. The string audit passes (en and de, plural forms); no control accepts typed text; `scripts/check-no-free-text.sh` passes.
  - Tap count (tested): bag screen, "Move brews" (1), "Select all" (2), "Next" (3), the target bag (4), "Move" (5) for all brews to an existing bag; one brew chosen instead of all is the same count. The test asserts 5.
  - Tests: model tests (selection, select all, none chosen, read-only brew, a target list without the source and without removed bags, the confirmation text for one, two and many, same coffee and different coffee); UI tests for the whole path with fixtures (two bags, three brews) offline in airplane mode: the brews are on the target at once, the source shows none, Remove then works, and after the sync stub runs the fake server holds the new bags; accessibility labels and Dynamic Type at the largest size.
  - Mac: the `ios` job and the touched UI tests; the full UI run once for the batch.

### M2-T194 iOS: "Move to another bag" on one brew, and "New bag for another coffee" through the add flow
- status: todo
- owner: ios-engineer
- batch: ios-move (with M2-T193)
- depends: M2-T192, M2-T189
- implements: ADR of M2-T190; docs/04 brews and the add flow (scan, describe, catalogue)
- acceptance:
  - On the brew's own screen (the one that shows the brew, its rating and photos and has its delete, `RatingScreen`) a "Move to another bag" row (de: "In andere Packung verschieben") in the same menu as delete; it opens the target list of M2-T193 (the same view, reused), then the confirmation ("Move this brew (rated) to <bag>?"), then returns to the brew, which now shows the new bag's name in its header, and the "Show bag" action. Off, with the reason, for a removed or read-only brew.
  - "New bag for another coffee" (both entry points): opens the existing add flow (scan, describe, catalogue pick) in a mode that creates the bag through the same path as today (`addShelfEntry`, offline, pending coffee allowed, M2-T25) and, when the person finishes it, returns to the confirmation with the new bag chosen; cancel at any point returns to the target list and leaves nothing behind (no bag is created before the add flow's own save). The bag is created in front of the shelf as for any new bag. No new typed field (the own name and own roaster of ADR 0058 are available as in the add flow, nothing more).
  - Tap count (tested): one brew to an existing bag: "Move to another bag" (1), the bag (2), "Move" (3). To a new bag for a catalogue coffee: "Move to another bag" (1), "New bag" (2), then the add flow's own taps to pick the coffee, then "Move" (the add flow's count is not changed by this task).
  - Sync: the new bag is `pendingCreate` and the brew's update waits for it (M2-T192); a UI test offline: add the new bag and move, kill and relaunch the app, still there; with the sync stub: the order of requests is bag create, then brew update, and the old bag's count on the server is one lower.
  - Tests: model tests for the single-brew path and the add-flow return (including cancel); UI tests for both paths; strings en and de; no typed text; check-no-free-text passes.
  - Mac: the `ios` job and the touched UI tests (with M2-T193 one full UI run for the batch).

### M2-T195 Device check of moving brews (owner)
- status: todo
- owner: lead (prepares), the owner checks
- batch: alone
- depends: M2-T193, M2-T194
- needs: human (owner): a TestFlight build on the owner's request (the owner triggers builds) and a device check. Open one GitHub issue with the label `human` as soon as the build exists, with this checklist: (1) a bag with two brews: "Move brews", select all, pick another bag, Move; the other bag shows both brews and their photos, the first bag shows none and Remove works; (2) one brew from its own screen to a new bag for another coffee (airplane mode on, then off): the order on the second device after a pull is the same; (3) the brew rated on a second device that has not pulled yet does not bring it back; (4) the next day, with a paid account that has 3 or more raters of the coffee, the community numbers of the old and new coffee follow (this needs the nightly run; informational); (5) the Remove reason text on a bag with brews points to "Move brews".
- acceptance: the issue exists and is current; the owner ticks the list or names the defects, which become tasks.

### M7-T105 iOS: "Roasters near me" has a 50 or 100 km setting, and the browse lists are dense
- status: done
- owner: ios-engineer
- batch: app batch (touches the same screens as M7-T94: build after it is merged)
- depends: M7-T94, M7-T97
- implements: owner request of 2026-12-07, after the phone check of the build with #402 ("a setting that switches between 50 and 100 km, 50 as the standard; the list is not information dense enough; the individual roaster boxes are too big and the coffee boxes are also much too big")
- acceptance:
  - A setting "Distance for roasters near me" with two choices, 50 km (the standard) and 100 km, kept on the phone only (the position never leaves the phone, ADR 0070); the near-me list uses it, and the screen says which distance is on, with a one-tap switch on the screen itself (a small segmented control at the top), so the setting is reachable without Settings. A test covers both distances with a fixed position and fixed city data.
  - Dense lists (all list screens of the browse flow: countries, roasters of a country, roasters near me, the roaster's coffees, the pick lists): one compact row per item instead of a card box: a single line of name plus city and distance, a second small line only where it adds something (for the roaster: the number of coffees offered when known; for the coffee: origin and process), no heavy borders or shadows, thin dividers, at least 44 pt tap height only where the row is a button (rows with two buttons keep the buttons small and in the text column, see M7-T94), around two to three times more items per screen than today. Set the target in the pull request (rows visible on a 393 pt phone before and after).
  - Dynamic Type: rows grow with the text and stay readable at accessibility sizes (lines wrap, buttons stack); VoiceOver reads one label per row with the same content as today.
  - Tests: row-model tests for the lines shown, a UI test counting visible rows on the fixture list, accessibility checks pass; docs/04 and `docs/design/title-screen-look.md` updated.
  - Mac: the `ios` job and the touched UI tests.

### M7-T107 iOS: polish of the dense browse lists (CoffeeDB mark, wrapped names, a little air, one-line credit)
- status: done
- owner: ios-engineer
- batch: the next app batch
- depends: M7-T105
- implements: owner phone check of 2026-12-07 on M7-T105
- acceptance:
  - Every roaster that comes from CoffeeDB shows a small mark left of its name in the browse lists (roasters of a country, roasters near me including the unrecognised ones, the roaster page header), as the amber bean marks a local place on the nearby strip: a glyph on an opaque espresso badge. The mark is a neutral SF Symbol, not CoffeeDB's logo (no logo file; the brand question stays open, #37). Decorative for VoiceOver; the row label is unchanged. Coffee rows keep their picture tile.
  - A name or line that wraps keeps every line on the same leading edge.
  - Dense rows get 3 pt above and below (6 pt per row); at least 8 roasters are still whole on a 393 x 852 pt screen; `DenseListsUITests`, docs/04, docs/design/title-screen-look.md and ios/README.md state the new counts.
  - "Data by coffeeDB" is on one line in a row, with the unshortened credit words (ADR 0072 point 7), its 44 pt target never covering text or another target at the default and a large text size.
  - Mac: `DenseListsUITests`, `CatalogueBrowseUITests`, `CataloguePickUITests`, `RoastersNearMeUITests`, `CatalogueCoffeeUITests`.

### M7-T78 iOS sync: drop the pull's once-per-session read of catalogue beans
- status: done
- owner: ios-engineer
- batch: alone (store and sync)
- depends: M4-T26, M2-T169, M2-T170, M7-T16, M7-T17, M7-T27
- implements: review of M7-T16 and M7-T27 (2026-12-06); store and sync, stands alone (not batched with other tasks)
- acceptance:
  - The pull no longer reads each catalogue coffee's bean once per session; the read when a saved coffee is shown replaces it (one way to refresh, fewer requests that can reach CoffeeDB).
  - Sync stays idempotent and survives app termination; the existing outbox and pull tests pass, and a test shows a pull makes no catalogue read.
  - The privacy wording (site/index.html, site/de/index.html, `sources.coffeedb.data` en and de) may then drop or narrow the "when the app refreshes a coffee you saved" sentence; if changed, a line in docs/design/privacy-lawyer-checklist.md for issue #37.
  - Mac: the `ios` job.

### M7-T79 iOS: shorter text for the CoffeeDB part of the Sources page
- status: done
- owner: ios-engineer
- batch: ios-browse (ADR 0070 plan, 2026-12-06; the same Sources page as M7-T88's GeoNames credit, built before it)
- depends: M7-T17
- implements: owner phone check of 2026-12-06 ("the text is very clunky. make it much shorter")
- acceptance:
  - `sources.coffeedb.data` is two short sentences at most, in en and de, plain wording. Proposal (en): "Coffee and roaster names can come from CoffeeDB. Our server asks it only for ids and a country, nothing about you, and keeps answers for 24 hours." (de): "Namen von Kaffees und Röstereien können von CoffeeDB stammen. Unser Server fragt dort nur Kennungen und ein Land ab, nichts über Sie, und behält Antworten höchstens 24 Stunden."
  - The longer account of when the server asks CoffeeDB stays on the privacy page (site/), which the lawyer reviews (issue #37); the app text must not contradict it. `SourcesTests` and `SourcesUITests` follow the new text.
  - Mac: the `ios` job.

## M9 Brew methods and machine brews

Goal (owner, 2026-12-07): the brew method list shows what people most often use, in order of likelihood, with the rarer methods behind a switch; and a fully automatic machine (Vollautomat) or a pod machine can be logged the way those machines are set, on their category wheels, not in grams.

Proposal for the owner (plain words; the ADR in M9-T1 settles it):

1. **Order and the basic list.** Default list, most likely first: Fully automatic (Vollautomat), Pod or capsule machine (Tab/Pad machine), Espresso (portafilter, Siebträger), Moka pot, Filter coffee, Cold brew. The pod machine is new in the vocabulary; the others exist (`fully_automatic`, `espresso`, `moka_pot`, `batch_filter`, `cold_brew`).
2. **Advanced brewing techniques.** Behind one switch "Advanced brewing techniques" (Settings > Brewing methods, off by default): V60, French press, AeroPress, Chemex, Kalita, Cezve, Siphon, in that order of likelihood. The same Settings page lists each advanced method, so one can be switched on alone. A method already used in a brew you are editing or looking at is always shown, switch or not. The switch only changes what the picker offers; it is stored on the phone, never sent, and changes no data or aggregate.
3. **Machine brews on the category wheel.** A Vollautomat or pod machine has no grams or grinder in the user's hands, only a wheel for strength and one for the amount of water. For these methods the brew form shows two wheels instead of dose, water and grind: **strength** (5 steps, mild to extra strong) and **amount** (5 steps: ristretto, espresso, coffee, long, extra long). They are closed vocabulary ids, so no typed number or text (invariant 1). Ratings, recipes and the community's top settings then count steps, not grams, for these methods. Dose and water in grams stay for the other methods. If the owner's machine has a different number of steps, a later vocabulary version adds more; the ids of old steps never change.
4. **Not done here:** per-machine models, brand names, or a free-text wheel label (all would need free text or a long closed list).

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (design) | M9-T1 | the ADR; the owner answers the two questions in it |
| alone (contract) | M9-T2 | vocabulary v7 and the API brew fields |
| backend | M9-T3 | accept, check, store and aggregate the new fields |
| alone (store and sync) | M9-T4 | the app's store and sync for the new fields |
| ios | M9-T5 to T9 | method order and switch, machine wheels, display, recipes and top settings; one full UI run |
| alone (deploy, human) | M9-T10, T11 | dev deploy; the phone check |

### M9-T1 Design: ADR for method tiers and machine brews
- status: done (ADR 0071)
- owner: planner
- depends: none
- implements: owner request of 2026-12-07
- acceptance:
  - ADR 0071 records points 1 to 3 of the proposal above, with the final order, the exact list in each tier, the wheel steps with en and de labels, and which fields each method shows (`fully_automatic` and `pod_machine`: strength and amount; no dose, water, grinder or grind setting; water temperature as today for `fully_automatic`, none for `pod_machine`).
  - It says what happens to old brews: unchanged. A `fully_automatic` brew logged before with grams keeps showing its grams; new ones use the wheels. Whether the grams of old ones still count in the recipe ranges.
  - It names the two questions for the owner and the default taken if unanswered: (a) does pour-over (V60, Chemex, Kalita) count as "Filter coffee" for the basic list, or only the filter machine (`batch_filter`)? Default: only `batch_filter`, pour-over stays advanced. (b) How many steps do the owner's machine wheels have, and what are their names? Default: 5 and 5 as above.
  - Cost: none (no new resource). Privacy: the switch is local only; the wheels are two ids in a brew, like the other brew fields.
  - Owner answers, 2026-12-07: (a) agreed, only `batch_filter` is "Filter coffee" in the basic list, pour-over stays advanced; (b) 5 steps. The names of the amount steps stay as proposed unless the owner's machine says otherwise at the phone check (M9-T11); the ADR records them and a later vocabulary version can add steps. No question is open.

### M9-T2 Contract: vocabulary v7 and brew fields for machine settings
- status: done (vocabulary v7, API 0.25.0; no aggregation/v2, see contracts/README.md "Vocabulary v7"; the app stays pinned to v6 until M9-T4 or M9-T6)
- owner: contract-keeper
- depends: M9-T1
- implements: ADR 0071
- acceptance:
  - `contracts/vocabulary/v7/` adds the method `pod_machine`, the scales `machine_strength` (5 steps) and `machine_amount` (5 steps), and for each method a `tier` (`basic` or `advanced`) and an `order` number as the ADR fixes; field rules: the two scales are allowed only for `fully_automatic` and `pod_machine`, and those two methods allow no `dose_g`, `water_g`, `grinder` or `grind_setting` for new brews (old brews are still valid). v6 is not edited; the lock file and CHANGELOG are added.
  - The API brew request and response gain `machine_strength` and `machine_amount` (optional, ids from the vocabulary), API version bumped, generated backend and iOS types updated, lints and tests pass.
  - The reference recipe ranges file (`recipes.v*`) has no gram range for the machine methods; the contract says what the recipe endpoints answer for them (steps).
  - Labels (en and de) for the new ids are in the app catalogue list the vocabulary generator checks.
  - As ADR 0071 settles: `grind_normalised` is also dropped for the two machine methods in new brews; the labels "Espresso (portafilter)" and "Filter coffee" change in `contracts/i18n/` (not in a published vocabulary file); the ADR leaves it to this task whether the step counts need `contracts/aggregation/v2`; check the generators cope with `espresso` as an id in both `methods` and `machine_amount`; `fully_automatic` keeps its reference gram ranges, shown only for old gram brews.

### M9-T3 Backend: machine settings in brews and aggregates
- status: done (steps counted in the nightly rebuild and the top item, served by `TopRecipes`; tests in `test/aggregation/machine-steps.test.ts`, `test/repository/machine-night.test.ts`, `test/repository/top-aggregate.test.ts`, `test/api/machine-brews.test.ts`, `test/api/top-recipes.test.ts`, `test/api/account.test.ts`)
- owner: backend-engineer
- depends: M9-T2
- implements: ADR 0071; invariants 2 to 4
- acceptance:
  - Brew create and update accept and validate the two new fields by the field rules of v7 (400 for a field the method does not allow); old brews read as before; the vocabulary version is stored with the brew as today.
  - The nightly aggregates and the recipe answers count the wheel steps for the machine methods (most chosen strength and amount among at least 5 distinct raters; invariant 4), and grams for the others. Export and account deletion include the new fields (tests).
  - Tests (storing, with the in-memory store): the step counts per bean and method in the nightly rebuild (keyed `machine_strength_<id>`, `machine_amount_<id>`), the `TopRecipes` step parts (most chosen step, tie to the smaller `order`, own 5-rater minimum, absent for a non-machine method), and the CSV export values of the two wheel columns for a brew and a recipe.
  - The endpoint rules of M9-T2 (wheels need vocabulary 7, machine methods take no grams, pod machine no temperature, old brews keep their rules) are in `backend/test/api/method-rules.test.ts`; keep them green.
  - docs/05 and backend README updated; backend tests pass.

### M9-T4 iOS store and sync: machine settings
- status: todo
- owner: ios-engineer
- batch: alone (store and sync)
- depends: M9-T2, M9-T3
- implements: ADR 0071
- acceptance:
  - The store (schema bump with a migration test from the last version) keeps `machineStrength` and `machineAmount` on a brew; the outbox sends them; the pull reads them; sync stays idempotent and survives app termination (tests).
  - Old brews open, show and sync as before.
  - Per-version rules: `setEditedParameters` (BrewParameterRules) and the form, repeat and edit paths use the rules of the brew's own `vocabulary_version`; a repeat and a keep-as-recipe of an old gram brew keep its grams and its version.
  - Release notes: an old app build (0.24.0) that rewrites a v7 wheel brew erases the wheels.
  - Mac: the `ios` job.

### M9-T5 iOS: method order and the advanced switch
- status: todo
- owner: ios-engineer
- batch: ios-methods
- depends: M9-T2
- implements: ADR 0071 points 1 and 2; owner request of 2026-12-07
- acceptance:
  - The method picker lists the basic methods first, in the vocabulary's order, and shows the advanced ones only when "Advanced brewing techniques" is on or that method is switched on alone in Settings > Brewing methods. A method that the brew being edited or shown already has is always listed (tests for each rule).
  - Settings > Brewing methods holds the master switch and one row per advanced method; stored in the app's local settings only, never sent or synced (test: no API request carries it). Strings en and de; VoiceOver; Dynamic Type.
  - The first start offers the basic list; the choice in Settings changes the picker at once. UI test: switch on, pick V60, switch off, the saved V60 brew still opens.

### M9-T6 iOS: the machine wheels in the brew form
- status: todo
- owner: ios-engineer
- batch: ios-methods
- depends: M9-T4, M9-T5
- implements: ADR 0071 point 3
- acceptance:
  - For `fully_automatic` and `pod_machine` the brew form shows two wheel pickers, strength and amount, in place of dose, water, grinder and grind setting; every other method is unchanged. Closed values only (no typed number). The previous brew's wheel positions are the start values.
  - Strings en and de; VoiceOver reads the step name; the repeat-brew path still takes the same number of taps (count in the PR).
  - UI test for each of the two methods; unit tests for the field rules in the form model.
  - Guard the `BrewDraft` setters for dose, water and grind (a machine method sets none) and restore the unconditional `fill` of `BrewMethodRulesTests`.
  - Lift the app pin (`APP_VOCABULARY_VERSION` to 7, here or in M9-T4; the folder reference, both generated files and the script tests follow) only after the dev deploy of M9-T3 is done. No TestFlight build between lifting the pin and the deploy.

### M9-T7 iOS: show machine settings on the bag, the brew and the shelf
- status: todo
- owner: ios-engineer
- batch: ios-methods
- depends: M9-T6
- implements: ADR 0071
- acceptance:
  - Brew details, the bag screen's brew list and the shelf show the step names ("Strong, long") instead of grams for a machine brew; old gram brews of `fully_automatic` still show their grams.
  - Tests over the display model, en and de.

### M9-T8 iOS: top settings for machine methods
- status: todo
- owner: ios-engineer
- batch: ios-methods
- depends: M9-T3, M9-T7
- implements: ADR 0071; ADR 0047 (Community, top quarter)
- acceptance:
  - Where the app shows recipe ranges or the community's top recipe for a method, a machine method shows the most chosen strength and amount (paid tier, aggregate rules unchanged: at least 5 raters), not grams. Free tier shows nothing new.
  - Tests over the display model; strings en and de.

### M9-T9 iOS: audits and docs for the methods batch
- status: todo
- owner: ios-engineer
- batch: ios-methods
- depends: M9-T5, M9-T6, M9-T7, M9-T8
- implements: ADR 0071
- acceptance:
  - docs/04 (brew logging) and the UI design notes updated; the colour, accessibility and string audits pass; the Sources and privacy texts need no change (state why in the PR).
  - Mac: the `ios` job and the full UI run (`scripts/local-check.sh --ui-full`) for the batch.

### M9-T10 Dev: deploy the machine settings
- status: todo
- owner: infra-engineer
- depends: M9-T3
- implements: ADR 0054
- acceptance:
  - Read-only `cdk diff` first; dev deploy by the Mac lead; the PR records the run.

### M9-T11 Human: check methods and machine wheels on the phone
- status: blocked (owner action; waits for M9-T10 and the ios-methods batch)
- owner: human
- depends: M9-T9, M9-T10
- implements: owner request of 2026-12-07
- acceptance:
  - A GitHub issue with the label `human` lists, one at a time: the order of the picker; the switch and the per-method rows; the wheels for the owner's own Vollautomat (do the steps match the machine?); an old brew still opens; a V60 brew stays visible with the switch off.

## M10 Brew tutorials

Goal (owner, 2026-12-07): when a brew is made, the person can open a tutorial for the preparation method they chose: step by step instructions with helpful pictures made with fal.ai.

Facts and defaults: fal.ai is already approved by the owner for the app's art (2026-11-30, D17; `scripts/art/README.md`, `art/title-screen/README.md`); the key is never stored in the repo (`FAL_KEY` in the environment or the proxy), and a flux call costs a few cents. The tutorial pictures are made offline by a script and shipped in the app's asset catalogue; the app calls no image service (invariant 7). The texts are written by us (original wording, no copied guides), kept in the app's string catalogue in en and de, one tutorial per method id of the vocabulary (basic methods first, the advanced ones and the machine methods of M9 after). No user text is involved (invariant 1). An owner budget cap for image calls is part of M10-T1.

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (design) | M10-T1 | the ADR: scope, format, picture style, budget cap |
| alone (content) | M10-T2 | the step texts en and de for every method, reviewed by the owner |
| tooling | M10-T3, T4 | the picture script and the first sample; the owner checks the style |
| ios | M10-T5 to T8 | the tutorial in the brew form, strings, pictures, tests; one full UI run |
| alone (human) | M10-T9 | the phone check |

### M10-T1 Design: tutorials per brew method
- status: todo
- owner: planner
- depends: M9-T1
- implements: owner request of 2026-12-07
- acceptance:
  - ADR 0075 decides: where the tutorial is offered in the brew form (a "How to brew" button under the method choice that opens a sheet or a pushed screen; it never blocks saving a brew, and the repeat-brew path keeps its tap count), the screen (one card per step, swipe or next, the picture above the text, a progress indicator, the amounts of the person's own recipe shown where the method has them, no timer in version 1), the content source (`contracts/reference/tutorials.v1.json`: per method id an ordered list of step ids with the picture name, the texts live in the string catalogue under `tutorial.<method>.<step>`; the single definition rule of invariant 2 applies to method ids, which come from the vocabulary), which methods (every method of vocabulary v7 after M9-T2: the six basic ones first, then the advanced ones and the machine methods: for a fully automatic and a pod machine the steps are about the wheels and cleaning, not grams), how many steps (about 5 to 8 per method), safety lines (hot water, steam), and that a tutorial is information only: nothing is stored, sent or counted.
  - Picture style (one style sheet): the same flat illustrated look as the title screen art, no person, no brand or logo, no text in the picture, each step one clear action; models and prompts follow `scripts/art/README.md`; every prompt and seed is kept in the repo like the title art; the pictures are reviewed by the owner before they ship (M10-T4); rights statement as in `art/title-screen/README.md`, with the licence-terms check noted as still open there.
  - Budget: an estimate (about 70 pictures, a few cents each, repeats allowed) and a hard cap for the whole milestone proposed to the owner (default 15 USD); the script stops at the cap.
  - Size: the pictures are shipped as compressed images; the ADR gives the expected app growth (target at most 8 MB) and, if more, the plan to fetch nothing from the network (the app stays offline-capable) and cut resolution instead.

### M10-T2 Content: the step texts for every method, en and de
- status: todo
- owner: planner
- depends: M10-T1, M9-T2
- implements: ADR 0075
- acceptance:
  - `contracts/reference/tutorials.v1.json` (step order and picture names) and the texts for every method of vocabulary v7, en and de, each step one or two short sentences in plain words, original wording, no brand names, quantities only as ranges the vocabulary or the recipe ranges already contain; safety lines where hot water or steam is used. A lint checks every method id has a tutorial, every step has both languages and a picture name, and no text is longer than the ADR's limit.
  - The owner reads the texts (a GitHub issue with the label `human`, one checklist per method group) before pictures are made; changes become edits of this task.

### M10-T3 Tooling: the tutorial picture script
- status: todo
- owner: infra-engineer
- depends: M10-T1
- implements: ADR 0075; D17 (fal.ai approved for the app's art)
- acceptance:
  - `scripts/art/tutorials/` with a script that reads the step list and a prompt file (one prompt and seed per picture, in the repo), calls the models of `scripts/art/README.md` through `scripts/art/fal.mjs` (key from `FAL_KEY` or the proxy, never printed or written), stops at the budget cap, writes the pictures to an empty work directory and then runs the finishing step (resize, compress, asset names) into `ios/Cupmark/Assets.xcassets/Tutorial*.imageset/`, and writes a contact sheet for review. A dry run prints the call count and the estimated cost without calling anything. Node tests for the cap, the dry run and the file names (no call to fal in tests).
  - `scripts/art/README.md` and `art/tutorials/README.md` (rights statement) updated.

### M10-T4 Pictures: the first sample for the owner, then all
- status: blocked (needs the owner's budget cap, and the owner's look at the sample)
- owner: human
- depends: M10-T2, M10-T3
- needs: human. (1) Confirm the budget cap proposed by the ADR. (2) Look at the sample contact sheet (one method, all its steps, and the first picture of two others) and say whether the style is right. Then the lead runs the whole set under the cap (ADR 0054 does not apply; this is the art tool, not AWS) and the owner looks at the full contact sheet; pictures that are wrong (a wrong gadget, a wrong pour) are made again.
- acceptance:
  - A GitHub issue with the label `human` holds the two checks and the contact sheets. The finished pictures are committed with their prompts and seeds; the cost of the run is written in `art/tutorials/README.md`.

### M10-T5 iOS: the tutorial screen
- status: todo
- owner: ios-engineer
- batch: ios-tutorials
- depends: M10-T4, M10-T1
- implements: ADR 0075
- acceptance:
  - A generic tutorial screen driven by the reference file and the method id: step card with the picture and the text, swipe or Next, progress dots, a Close button; the picture is decorative for VoiceOver (the step text is read); Dynamic Type: the picture shrinks, the text wraps and scrolls; Reduce Motion respected; strings en and de through the catalogue. Pure model tests (step order, first and last step, a method without a tutorial gives none).

### M10-T6 iOS: the "How to brew" entry in the brew form
- status: todo
- owner: ios-engineer
- batch: ios-tutorials
- depends: M10-T5
- implements: ADR 0075
- acceptance:
  - After a method is chosen, the brew form shows "How to brew" (a button of at least 44 pt) that opens the tutorial of that method; changing the method changes the tutorial; a method without a tutorial hides the button; nothing is saved or sent by opening it; the repeat-brew path and the Save button take the same taps as before (count in the PR). Where the person's recipe has amounts (dose, water), the matching steps show them (display only).
  - UI test: choose a method, open the tutorial, go to the last step, close; the brew can still be saved. Existing brew UI tests pass unchanged.

### M10-T7 iOS: the tutorials for all methods
- status: todo
- owner: ios-engineer
- batch: ios-tutorials
- depends: M10-T6, M9-T6
- implements: ADR 0075
- acceptance:
  - The pictures, texts and reference entries of every method of vocabulary v7 are in the app, including the machine methods; a test fails if a method id has no tutorial or a tutorial points to a missing picture. The app size effect is measured and written in the PR; the colour, accessibility and string audits pass.

### M10-T8 iOS: audits and docs for the tutorials batch
- status: todo
- owner: ios-engineer
- batch: ios-tutorials
- depends: M10-T7
- implements: ADR 0075
- acceptance:
  - docs/04 (brew logging) and the design notes updated; Sources lists the picture tool as the art's origin only if the rights statement says so; the privacy texts need no change (state why in the PR). Mac: the `ios` job and the full UI run (`scripts/local-check.sh --ui-full`) for the batch.

### M10-T9 Human: check the tutorials on the phone
- status: blocked (owner action; waits for the ios-tutorials batch)
- owner: human
- depends: M10-T8
- acceptance:
  - One at a time on the phone: the button appears after a method is chosen; the steps and pictures are right for two or three methods the owner knows well (a wrong picture or step is reported); Close and saving a brew work; nothing is slower.

## M11 Operator shop capture and AI proposals

Goal (owner request, 2026-12-07, verbatim): "for the admin panel: i want to be able to walk through the supermarket and photograph all bags and a button that makes use of claude to start agents to search the web to fill in information on the products." The operator walks through a shop, photographs many coffee bags in a row on the phone-first admin page (M4-T40), and presses one button that starts a server-side job: a Claude model reads each photo and, if the owner allows web search, looks the product up; the result is a set of proposals for the operator to review. Nothing is published automatically.

**Cost, EU and third-party decisions block the build.** This milestone sends photos to a model and may send search queries to a search service, so it adds cloud cost, may move data outside the EU (invariant 6), may involve a third party (invariants 7 and 8) and a new kind of input (photos) that ADR 0048 point 9 excluded for any model step. Under CLAUDE.md "Stop and ask the human" none of the build tasks that call a model or search the web (M11-T6 onward, except the plain upload of T5) starts until the owner has answered the decisions of M11-T2. The contract and the plain capture path (T3, T5, T10, T12) do not call a model and may be built after the ADR (T1) without the answers; the owner may also stop at "capture only". Nothing is deployed to prod; the dev deploy follows ADR 0054 and needs no model access until T14.

Design rules the ADR (T1) must keep (from the owner's request and CLAUDE.md):
- Owner-only (the operator group of ADR 0060's addendum), through the existing operator pool and authorizer (M4-T38); no app route, no app user, no user id from a body (invariant 3).
- Photos go to a private operator prefix of the existing photo bucket, never served to the app; metadata stripped (ADR 0016, D12); a visit groups photos by a server-generated visit id and a closed shop-kind id, never a typed shop name.
- "Use Claude" is a job, not a publisher: it reads the photo and proposes; every proposal is an operator-review item with a reason id and an audit record (ADR 0048 point 3: a proposal until confirmed). Every field of a proposal maps to the closed vocabulary or is dropped; a value that does not fit becomes a vocabulary proposal (a contract-keeper change the operator reviews), never a string in the API or in app-facing data (invariant 1).
- Web text is never copied into an entry (ADR 0069: type from the physical package only; no shop-website or Open Food Facts text in entries); web results may only support vocabulary ids.

Estimates (ESTIMATE, not measured, prices not checked online; to be replaced by the first dev bill). Per bag: photo only, one small-model call, about 0.003 to 0.02 EUR; photo plus web search (several model turns, search results read, 2 to 5 search queries), about 0.05 to 0.30 EUR. One shop visit of 60 bags: about 0.2 to 1.2 EUR photo only, 3 to 18 EUR with search. Proposed cap: 15 EUR a month per stage, a hard stop in the code (T6), an alarm at 80 per cent (T11), and a per-run cap of 100 photos; the owner sets the numbers in T2. No fixed monthly fee (invariant 5): S3 storage, SQS requests, Lambda, per-token model use and per-query search only.

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (design) | M11-T1 | the ADR; amends ADR 0048 point 9 |
| alone (human) | M11-T2 | the owner's decisions; blocks T6 onward |
| alone (contract) | M11-T3, then M11-T4 | contract-keeper first, one PR each |
| backend-1 | M11-T5, T6, T8 | upload, job runner, proposal store (fake model client in tests) |
| alone (backend) | M11-T7 | web search step, only after the owner's choice |
| alone (backend) | M11-T9 | writes to the catalogue path, so on its own |
| infra | M11-T10, T11 | storage and queue; then model permissions and the spend alarm |
| admin-page | M11-T12, T13 | capture view, then review view |
| alone (human) | M11-T14, T15 | model access and dev deploy; the phone check in a shop |

### M11-T1 ADR: operator shop capture and AI proposals
- status: todo
- owner: planner (the lead writes it under ADR 0014; the ADR number is the next free one, 0076 at the time of planning, as 0073 to 0075 are reserved)
- depends: M4-T33, M4-T34 (done), M8-T1 (done, ADR 0069)
- implements: owner request of 2026-12-07; ADR 0048 (amended: point 9 allowed no photo input to a model); ADR 0060; ADR 0069; ADR 0016 and 0011 (photo handling, metadata strip); CLAUDE.md invariants 1, 5, 6, 7, 8, 9
- acceptance:
  - The ADR records the design: (a) capture on the phone-first admin page with the phone camera, many photos in a row, a local queue in the browser (IndexedDB) and a resumable, retrying upload by presigned PUT to a private operator prefix `operator-captures/` of the existing photo bucket (no new bucket), and what happens with no signal in the shop; (b) a visit: a server-generated visit id plus a closed `shop_kind` id list (for example supermarket, discounter, roaster shop, cafe; a new list in `contracts/audit/` or the vocabulary as the contract-keeper decides), no typed shop name, no location; (c) "use Claude": one button per visit, a dry run first (photo count and the estimated cost range), then a server-side job with a per-run cap, a per-photo cap on model turns and queries, and a deadline; (d) what the job returns: proposals only, each with a reason id, a rule or model version and an audit record `mode = proposed`; the operator confirms or rejects on the page, which writes the `decided` record (ADR 0048 points 3 and 4); (e) the mapping rule: every field of a proposal is a vocabulary id or dropped; unknown values become vocabulary proposals (`contracts/` change reviewed by the operator, never applied by the job); the name and maker read from the package are text and follow the owner's answer in T2 (default: held only on the review item, shown as text, never in the app API; the operator types them into the entry form of M8-T17); (f) people and bystanders: the page tells the operator to photograph packaging only; the model call also returns a closed flag for a person visible or a barcode of a person, a photo with that flag is deleted at once and counted; no face is ever stored or analysed beyond that flag; no GPS or other metadata survives (strip on upload, test); (g) retention: photos deleted 30 days after the visit is fully decided, 90 days as a lifecycle backstop, proposals 90 days, audit 24 months.
  - The ADR lists every resource (`cupmark-` prefix, tag `project=cupmark`), its cost model, the estimate range per bag and per visit above as ESTIMATES, the monthly cap with the hard stop (a month-to-date spend counter in the table, refused jobs past the cap) and the alarm, and states that no resource has a fixed fee. It states how the job's model call and any search call stay in eu-central-1 or an EU-only inference profile, or that the search step is off until the owner chooses.
  - It states the invariant checks (1 to 9) one by one, the new audit ids (`audit/v4`), what happens when the model, the search or the budget fails (the item stays unanalysed, the operator can retry, nothing is lost), and amends ADR 0048 point 9 explicitly (photo input is allowed for this job only; the other limits of point 9 stay).
  - It lists the owner's decisions of M11-T2 with the lead's recommendation for each.

### M11-T2 Human: owner decisions for shop capture and AI proposals
- status: done (owner answered all seven questions on 2026-12-07, issue #397: (1) money: costs acceptable, our own cap of 15 EUR a month with a hard stop, warning at 80 percent, at most 100 photos per run; (2) EU: Claude through Amazon Bedrock in eu-central-1 or an EU-only route; DeepSeek was offered by the owner and declined after the lead pointed out that it breaks invariants 6 and 7; (3) no web search at first; (4) packaging only, photos with people are deleted and counted, never shown to app users; once the lawyer (M8-T29) has said packaging photos are fine and the operator approves each one, a photo may become the catalogue picture copy of a bag in the lookup (ADR 0072 server copy); (5) no typed note; (6) the name and maker read off the pack are shown as text on the operator's review card only; (7) photos deleted 30 days after a visit is decided (90 days at the latest), proposals kept 90 days; the waits of T1 and the ADR text still apply)
- owner: human
- depends: M11-T1
- needs: human. A GitHub issue with the label `human` (created by the lead when T1 is merged) with one checklist, each item with the lead's recommendation and the plain-words question:
  1. **Cost.** May the job call a model on each photo, and with web search? Per-bag estimate (ESTIMATE): photo only about 0.003 to 0.02 EUR, with web search about 0.05 to 0.30 EUR. Set the monthly cap (recommended 15 EUR a month for dev and again for prod) and the per-run photo cap (recommended 100). The code stops at the cap; the alarm warns at 80 per cent.
  2. **EU (invariant 6).** Recommended: Claude through Amazon Bedrock in eu-central-1, or an EU-only inference profile (the owner confirms that such a profile counts as "no data leaves the EU"; whether the chosen Claude model is offered there is not verified and is checked in T14). A direct call to a model maker's own API is not recommended and needs a separate yes.
  3. **Third party (invariants 7 and 8).** The AWS SDK call to Bedrock is not a third-party SDK. Web search is the open point: Bedrock offers no search tool of its own that we know of (not verified), so searching means a search service outside AWS, which receives the product words read off the pack (never a photo or a person's data) and needs an API key. Options: (A) no web search in version 1: the model reads the photo only (cheapest, stays in the EU, recommended first step); (B) a search service with an EU-hosted endpoint, called with a plain `fetch` (no SDK), the key kept as a Parameter Store SecureString in eu-central-1 like the CoffeeDB key of ADR 0067, never in the repo; the owner names the service and its terms; (C) the model maker's own search tool through its direct API (leaves the EU, not recommended). The owner picks A, B or C; T7 is built only for B or C.
  4. **Photos, rights and people.** Confirm: packaging only, no people; a photo that shows a person is deleted by the job and counted; photos are not published (a curated entry's picture still comes only from a contributor's photo, ADR 0069 point 6). Whether photographing packaging in shops and using it to build the catalogue needs the lawyer: add it to the questions of M8-T29 (D5 is open).
  5. **The operator note (invariant 1).** Default: no note, no typed field in the capture view; every field is an id. If the owner wants a short note per visit or per photo, that is a new exception to invariant 1: it needs the owner's approval of an ADR exception (length limit, one named file of `admin/`, operator-only, never in an app answer, never sent to the model, like ADR 0043 and 0044) before M11-T16 is built. Recommended: no note.
  6. **Text read from the pack.** May the job put the product name and maker it reads from the package into the review item as text, for the operator to copy into the entry (ADR 0060 allows the operator to type them)? Recommended yes, review item only, never in the app API and never from web text.
  7. **Retention** of capture photos (30 days after the visit is decided, 90 days backstop) and proposals (90 days): confirm or change.
- acceptance:
  - The issue shows each answer ticked; T1's ADR gets an addendum with the answers; tasks that depend on an answer are unblocked or dropped (T7 for A; T16 for no note).

### M11-T3 Contract: operator capture routes (visits and photos)
- status: todo (can start after T1; no model involved)
- owner: contract-keeper
- depends: M11-T1, M4-T34 (done)
- implements: M11-T1's ADR points (a), (b), (f), (g); ADR 0051 (dry run as a sibling route); CLAUDE.md invariants 1 and 2
- acceptance:
  - `contracts/admin.openapi.yaml` gains: `POST /admin/visits` (body: a closed `shop_kind` id; response: server-generated `visit_id`), `GET /admin/visits` (paged, newest first: id, shop kind, time, counts per capture state), `POST /admin/visits/{visit_id}/photos` (returns a presigned PUT target for one JPEG, the maximum size and the content type fixed, and a server-generated `capture_id`), `POST /admin/captures/{capture_id}/complete`, `GET /admin/visits/{visit_id}/captures` (paged: `capture_id`, state id such as `uploaded`, `analysed`, `person_removed`, `failed`, time; no text) and `DELETE /admin/captures/{capture_id}`. The photo itself is read through the existing `GET /admin/photos/{photo_id}` rule of ADR 0069 point 5 (extended to `operator-captures/` here).
  - The writes follow the dry-run and `confirmation_id` rule where they change the stored data of other records; the upload target and delete follow ADR 0051's pattern (the contract lint says which; no write route without it).
  - No string field outside the closed lists and server ids; the lint passes with no new `x-free-text` marker (a note field does not exist unless T16 is approved); the shop kind list is in `contracts/` (an `audit/v4` file or the vocabulary, per the ADR) and a test pins its ids. Operator id never in a request.
  - Tests: `contracts/test/admin.test.mjs` extended; the app's `openapi.yaml` and its lint untouched (test). Version bump noted in `contracts/README.md`.

### M11-T4 Contract: start analysis and review proposals; audit ids
- status: todo (can start after T1 and T3; the routes are contract only, no model is called by the contract)
- owner: contract-keeper
- depends: M11-T3
- implements: M11-T1's ADR points (c), (d), (e); ADR 0048 points 3, 4, 6; ADR 0051
- acceptance:
  - Routes: `POST /admin/visits/{visit_id}/analysis/dry_run` (returns photo count, the per-run cap, the estimated cost range as integers in a closed unit and whether the month's cap would be exceeded; starts nothing) and `POST /admin/visits/{visit_id}/analysis` with `confirmation_id` (starts the job; returns a server-generated `run_id`); `GET /admin/runs/{run_id}` (state id, counts, spend so far as an integer); `GET /admin/capture_proposals` (paged by visit and state, newest first: proposal id, capture id, decision id, reason id, version, a map of vocabulary ids per attribute, optional `name` and `maker` marked `x-free-text` read-only only if T2 item 6 is yes, vocabulary proposals as separate items); `POST /admin/capture_proposals/{proposal_id}/decision` (confirm or reject, dry run sibling, `confirmation_id`).
  - `contracts/audit/v4/audit.json` is v3 with ids appended, v3 not edited: process ids (`capture_analysis`), subject kinds (`visit`, `capture`), decision ids (`proposed_catalogue_entry`, `proposed_vocabulary_value`, `capture_confirmed`, `capture_rejected`), reason ids (`read_from_pack`, `web_supported`, `no_barcode_found`, `unknown_value`, `person_in_photo`, `model_unreadable`, `budget_stopped`). The admin contract and its lint bind v4.
  - Lint: the only free-text fields are the two read-only response fields named above (and none if T2 says no); no request carries text; every attribute value is a vocabulary id (the existing lint and a test that fails on a free string).
  - Tests: `contracts/test/admin.test.mjs`; the existing audit tests pass for v1 to v3 unchanged.

### M11-T5 Backend: visits, photo upload and the private prefix
- status: todo (waits for T3)
- owner: backend-engineer
- batch: backend-1
- depends: M11-T3, M4-T36, M4-T37
- implements: M11-T1's ADR points (a), (b), (f), (g); ADR 0016; CLAUDE.md invariants 1, 3 and 9
- acceptance:
  - The routes of T3 behind the operator authorizer (403 without the operator claim; an app-pool token never passes: table test). The operator id comes from the token only.
  - The presigned PUT is for one key under `operator-captures/<visit_id>/<capture_id>.jpg`, a fixed content type and size limit, short expiry; completion checks that the object exists and is a JPEG, strips all metadata (EXIF, GPS) through the existing strip function of the label photo path (test: a fixture with GPS has none afterwards), refuses another type or too large a file, and stores a capture item with state `uploaded`. A second completion of the same capture is a no-op (retry safe, as the upload queue retries).
  - Deleting a capture deletes every version of its object; deleting a visit's last capture keeps the visit record.
  - Photos are never returned by any app route (test over the app routes) and only through the admin photo route.
  - Tests with the S3 fakes of `backend/test/s3-fakes.ts`: `backend/test/admin/captures.test.ts`.

### M11-T6 Backend: the analysis job runner and the budget guard
- status: todo (decisions 1 and 2 of M11-T2 answered on 2026-12-07: Bedrock in the EU, cap 15 EUR a month; waits for its dependencies)
- owner: backend-engineer
- batch: backend-1
- depends: M11-T4, M11-T5, M11-T2
- needs: human. The owner's answers to M11-T2 items 1 to 3 (cost cap, EU region or profile, third party). Until then the task may only be built against a fake model client; it is not marked done and nothing calls a real model.
- implements: M11-T1's ADR points (c), (d), (f); ADR 0048 points 3 and 9 (as amended); CLAUDE.md invariants 5, 6, 7, 8
- acceptance:
  - A `ModelClient` port with one method (photo bytes and a fixed instruction in, a structured result out) and one adapter that calls Amazon Bedrock with the AWS SDK (no third-party SDK) in the configured region only; a test fails if the configured region is not an eu- region or the profile is not an EU profile (invariant 6). The model id and region come from stage configuration; no key exists (IAM role only).
  - The start route writes a run item and one queue message per photo (T10); the worker reads one photo from the private prefix, calls the model once with an output schema (a closed JSON of vocabulary ids, the closed person flag and the optional name and maker per T2), and stores the raw result only as the structured, validated output (no free model text is kept beyond the two named fields).
  - Per-run cap (photos), per-photo cap (model turns, queries), deadline per call, and a month-to-date spend counter in the table updated from the token counts the model returns; a run, or a photo, refused once the stage's monthly cap would be exceeded (a `budget_stopped` reason, item stays unanalysed and can be retried next month or after the owner raises the cap). A test with the fake client for: the cap stops runs, a retry after a failure does not double count, a photo with the person flag is deleted at once and counted, a model error leaves the item retryable.
  - Every run, and each stop, writes an audit record (ids and counts only, `mode = proposed`, version = the model id pattern-bounded); a failed audit write does not lose a proposal.
  - Tests: `backend/test/admin/capture-analysis.test.ts` with a fake client; no network call in tests.

### M11-T7 Backend: the web search step
- status: removed (owner, 2026-12-07: no web search at first; reopen as a new task if the owner later names an EU search service)
- owner: backend-engineer
- depends: M11-T6, M11-T2
- needs: human. The owner chooses option B or C of M11-T2 item 3, names the search service and its terms, and creates its API key (a Parameter Store SecureString in eu-central-1 by the owner or under ADR 0054's rules; never in the repo, tests or docs). With option A this task is closed as not needed.
- implements: M11-T1's ADR point (c); CLAUDE.md invariants 1, 6, 7, 8
- acceptance:
  - A `SearchClient` port with one method (a query of at most a fixed number of words built only from the product words read off the pack, never a photo, a user id or an operator id) and one adapter that calls the chosen service with `fetch` (no SDK); the key is read from the parameter at run time and never logged; no key means the step is off and the job continues without it (test).
  - The model may ask for a search only through this port; the results are passed to the model for support, and the job keeps from them only vocabulary ids and a closed `web_supported` reason; no web text is stored or copied into a proposal (test: a fake result containing text never appears in a stored item or an API answer; ADR 0069 rule).
  - Per-photo query cap, per-query cost added to the spend counter of T6, a search error leaves the proposal photo-only. Tests with a fake search client: `backend/test/admin/capture-search.test.ts`.

### M11-T8 Backend: the proposal store and mapping to the vocabulary
- status: todo (can start after T4 and T5 with a fake model output; no model call)
- owner: backend-engineer
- batch: backend-1
- depends: M11-T4, M11-T5
- implements: M11-T1's ADR point (e); ADR 0048 point 3; CLAUDE.md invariants 1 and 2
- acceptance:
  - A mapper from the model's structured output to a proposal: each attribute value is checked against the current vocabulary version (loaded from `contracts/vocabulary/`, never a list in code); a value that is a valid id is kept; a value that does not fit is dropped from the entry proposal and, if it recurs or the model marks it as new, stored as a separate vocabulary proposal item (kind, attribute, a proposed id slug that matches the id pattern, count) that the operator reviews; nothing from the model is applied to the vocabulary (test: the vocabulary files and the catalogue are unchanged after a run).
  - Proposal items in the table (`PROPOSAL#`), with TTL (90 days unless T2 changes it), listed by visit and state, each with decision id, reason id, version, capture id; the name and maker only if T2 item 6 is yes, and then only in the item, never in an audit record or a log (test).
  - A duplicate barcode or a bean already in the catalogue is marked on the proposal (a reason id, from the rules of M4-T41), not merged.
  - The audit writer is called for each proposal with ids only (test as in M4-T35: no string outside the closed lists and server ids).
  - Tests: `backend/test/admin/capture-proposals.test.ts`.

### M11-T9 Backend: confirm or reject a proposal into the catalogue
- status: todo (waits for T8 and for M8-T10 and M4-T41)
- owner: backend-engineer
- depends: M11-T8, M8-T10, M4-T41, M4-T37
- implements: M11-T1's ADR point (d); ADR 0048 points 3 and 6; ADR 0060; ADR 0069 points 1 and 5
- acceptance:
  - `POST /admin/capture_proposals/{proposal_id}/decision` is a dry run then a confirm (M4-T37's `confirmation_id`). Reject writes a `decided` audit record; confirm creates or updates a curated entry as a **draft** through the same handler and validation as M8-T10 (the rules of M4-T41 run on it first and their reason ids are shown in the dry run), never published: publishing stays its own step (ADR 0069 point 1) (test: after confirm the bean is unchanged for the app until published).
  - A vocabulary proposal is confirmed only by recording the decision and a task for the contract-keeper: no route changes `contracts/vocabulary/` (test), the operator opens the change as a normal contract task.
  - A replayed or expired confirmation is refused; a proposal already decided is 409; every decision writes an audit record naming the operator by opaque id, pointing at the proposal (`overrides`).
  - The name and maker (if present) are not applied by the route: the operator enters them in the entry form of M8-T17 (test: the confirm body has no text field).
  - Tests: `backend/test/admin/capture-decisions.test.ts`; the existing M8-T10 tests pass unchanged.

### M11-T10 Infra: capture prefix, analysis queue and routes
- status: todo (waits for T3 and T4; deploy later)
- owner: infra-engineer
- batch: infra
- depends: M11-T3, M11-T4, M4-T38, M8-T15
- implements: M11-T1's ADR (resources); CLAUDE.md invariants 5, 6, 9
- acceptance:
  - The new admin routes use the operator authorizer only (template test: none on the app authorizer). Captures go to the `operator-captures/` prefix of the existing photo bucket with a lifecycle rule (90 days, noncurrent versions 1 day later) and no public or app-role access (template test: the app functions have no permission on the prefix; only the admin functions read, write and delete it).
  - A standard SQS queue and a dead-letter queue `cupmark-<stage>-capture-analysis` (pay per request, retention and a visibility timeout set to the worker's deadline, a small maximum receive count), a worker Lambda `cupmark-<stage>-admin-capture-worker` with reserved concurrency of a small number (no provisioned concurrency), log group retention set. Template tests: no NAT, no VPC, no WAF, no fixed-fee resource, `cupmark-` names and `project=cupmark` tags, the app pool and routes unchanged, no other project's resource referenced.
  - docs/05 (components) and docs/06 (cost lines: S3, SQS, Lambda as estimates) updated; `cdk synth` and `npm test` in `infra/` pass. Not deployed.

### M11-T11 Infra: model permission and the spend alarm
- status: todo (decisions 1 and 2 of M11-T2 answered on 2026-12-07: Bedrock in the EU, cap 15 EUR a month; waits for its dependencies)
- owner: infra-engineer
- batch: infra
- depends: M11-T10, M11-T6, M11-T2
- needs: human. The owner's answers to M11-T2 items 1 and 2 (cap value, region or EU profile); model access enabled in the console is M11-T14.
- implements: M11-T1's ADR; ADR 0048 point 9 conditions; CLAUDE.md invariants 5, 6, 7, 8
- acceptance:
  - The worker role may `bedrock:InvokeModel` only on the named model or inference-profile ARNs in eu-central-1 (template test: no wildcard resource, no other region, no `bedrock:*`); with search option B or C it may read exactly one Parameter Store parameter `/cupmark/<stage>/capture-search-key` and nothing else (template test); no Secrets Manager, no customer-managed key.
  - The stage configuration holds the monthly cap, per-run cap and the on/off switch of the job (default off, like ADR 0067's switch); a CloudWatch alarm on the month-to-date spend metric the worker publishes (a custom metric, billed: state the cost in the pull request) at 80 per cent of the cap, to the existing `cupmark-<stage>-alerts` topic, and a second alarm on the dead-letter queue depth. Template tests for both; no billing-metric alarm in another region (invariant 6).
  - `cdk synth` and `npm test` pass. Not deployed.

### M11-T12 Admin page: the capture view (phone first)
- status: blocked (waits for M4-T40 and T39 and for T5; no model needed)
- owner: backend-engineer (plain HTML and TypeScript as M4-T40; no framework, no third-party script, invariant 7)
- batch: admin-page
- depends: M4-T40, M11-T5, M11-T10
- implements: M11-T1's ADR points (a), (b), (f); ADR 0048 (page rules); M4-T40's phone-first requirement
- acceptance:
  - A "Shop visit" view reached from the bottom menu: pick a shop kind from the closed list (large buttons, no typed field), start a visit, then one large capture button that opens the phone camera (`<input type="file" accept="image/*" capture="environment">`) and takes photo after photo in a row without leaving the view; a counter and a strip of thumbnails; a first-time notice "packaging only, no people" that must be acknowledged once per session (test).
  - A queue in the browser (IndexedDB, no server state, never in `localStorage`): each photo is resized on the phone to a long edge of at most 1600 px as JPEG before queueing, uploaded one at a time by the presigned PUT of T5 with retries and backoff, survives a page reload and a lost connection, resumes on `online`, shows per-photo state (waiting, uploading, uploaded, failed with a retry button), and a confirmed delete of a capture. The app shell works offline when already loaded (a same-origin service worker with no third-party code; the CSP of M4-T39 allows it, test).
  - Tap targets of at least 44 px, one column, no horizontal scroll at 360 px, safe areas, light and dark mode (the same tests as M4-T40).
  - Tests (Vitest with jsdom and a fake IndexedDB): queue order, retry with backoff, resume after a reload, no upload without the notice, resize limit, the view has no text input (`scripts/check-no-free-text.sh` passes with no allowance in `admin/`), the built page still loads no external script or style. Not deployed by this task.

### M11-T13 Admin page: the analysis button and the review view
- status: blocked (waits for T12 and T9; the owner's answers of T2)
- owner: backend-engineer (plain HTML and TypeScript as M4-T40)
- batch: admin-page
- depends: M11-T12, M11-T9, M8-T17
- implements: M11-T1's ADR points (c), (d), (e); ADR 0048 point 8; ADR 0069 point 5
- acceptance:
  - On a visit: a button "Analyse with Claude" that first shows the dry run (photo count, per-run cap, the cost range and whether the month's cap would be exceeded), asks for confirmation, then shows the run state (polling, count of photos done, spend so far); a stop reason such as `budget_stopped` is shown with its reason id label.
  - A review list of the visit's proposals as stacked cards: the photo, the picks as labels from the vocabulary, the reason id, the version, the web-supported flag, a duplicate marker; confirm and reject with the dry-run result and a confirmation dialog that fits a small screen; vocabulary proposals in a separate section, each with a note that confirming only records the decision and opens a contract task. Name and maker, if the owner allowed them, are shown as text (`textContent`, test with markup), with no copy button into an entry other than the operator typing them in the M8-T17 form.
  - A photo flagged as a person is not shown (placeholder with its reason id). Every decision appears in the audit log view.
  - Tests: Vitest with jsdom from fixed responses (`admin/test/capture-review.test.ts`): the dry-run and confirm flow, budget stop display, markup in a name, the vocabulary section; the page still loads no external script. Not deployed by this task.

### M11-T14 Human: model access, search key and dev deploy
- status: blocked (owner action; waits for M11-T2, T6, T10, T11 and T13)
- owner: human
- depends: M11-T2, M11-T11, M11-T13
- needs: human. In the AWS console (dev account, eu-central-1): enable model access for the chosen Claude model or EU inference profile (and fill in any use-case form the model maker requires); confirm the chosen region or profile shows only EU regions; with search option B or C create the key parameter (never in the repo, chat or an issue); confirm the cap numbers. The lead may then deploy the dev stage under ADR 0054 with the job switch still off and turn it on for the phone check; no prod deploy. A GitHub issue with the label `human` lists these steps.
- acceptance:
  - A one-photo dry run in dev (the owner's own packaging photo) returns a proposal; the audit record and the spend counter are written; with the cap set to zero the job refuses with `budget_stopped`. The first dev bill line for the model is noted in docs/06 against the estimate.

### M11-T15 Human: shop walk and phone check
- status: blocked (owner action; waits for M11-T14)
- owner: human
- depends: M11-T14
- acceptance:
  - A GitHub issue with the label `human` lists, one at a time on the phone in a shop: sign in with the code; start a visit; photograph at least 20 bags in a row (the page stays fast); switch the phone to flight mode for five photos and back (they upload by themselves); a photo with a person in it is removed and counted; press "Analyse with Claude", read the cost range, confirm; review the proposals (right bag? right picks? anything invented?); confirm one and reject one; the confirmed one is a draft and not in the app until published; the cost of the visit against the estimate. Findings become fix tasks.

### M11-T16 Admin page: operator note (only if the owner approves the exception)
- status: removed (owner, 2026-12-07: no typed note, invariant 1 stays intact)
- owner: backend-engineer (with contract-keeper first for the marked field)
- depends: M11-T13, M11-T2
- needs: human. The owner approves a new exception to invariant 1 as an ADR (length limit, one named file in `admin/`, operator-only, never in an app answer, never sent to the model). The lead then changes `CLAUDE.md` invariant 1 and `scripts/check-no-free-text.sh` in the same pull request, as ADR 0043, 0044, 0058 and 0060 did.
- implements: owner request of 2026-12-07 (the note, as an owner decision)
- acceptance:
  - A contract change marks one operator-only field with `x-free-text: operator_note`, request and read-only response, `maxLength` bounded, rejected by the app lint everywhere else; the page has exactly one new typed input in one named file, rendered as text only; the note is stored with the capture, deleted with it, never in an audit record, a log, an app answer or the model input (tests). `scripts/check-no-free-text.sh` allows exactly that file.

### Proposed additions (not in the backlog, for the owner or the lead)
- A barcode read from the photo with the phone's own barcode reader on the capture page (browser BarcodeDetector where available) so the proposal needs no model for the barcode; not planned, because support on iOS Safari is not verified.
- Using a captured package photo as a curated entry's picture: ADR 0069 point 6 allows only a contributor's photo, so this would need a new decision and the lawyer (D5).
- A per-visit "unpublish all drafts" button, if a bad run fills the review queue.
- Showing the month's model spend on the admin page's health view (a read route).

## M12 Early appeal and offers

Owner request (2026-12-07, verbatim): "please put your suggestions to make the app attractive in the early stage on the backlog. also prepare the app for points 1 and 2 regarding affiliates/advertisement. can you prepare a mechanism that will research a list of roasters in Germany with the proposal at a later date?" The basis is the research report of 2026-12-07 (affiliate options, legal and platform rules, a subscription worth paying for at zero community ratings). This milestone holds the app and server side of the first two parts; the roaster research mechanism is M13.

Owner decisions of 2026-12-07 (points 1 and 2 of the report): (1) the version 1 scope is reopened for affiliate links (docs/03 lists them as out of scope; M12-T1 changes that line); (2) the strict opt-in stays (ADR 0059 and its addendum: nothing paid is shown unless the user switched it on). Decisions 3 to 6 of the report are still open or taken by the lead under ADR 0014 (see the list at the end of the milestone).

**Built dark.** Everything in this milestone is built so that nothing paid can be seen until the owner decides, with three locks that all must be open: (a) the "Show offers" setting in the app, OFF by default; (b) a server-side offers switch per stage, OFF by default and off when unset, like ADR 0067's CoffeeDB switch; (c) the lawyer check (M12-T4, with M8-T29 and issue #37) and the owner's go in M12-T47 before the switch is turned on anywhere but a dev test. With the switch off the offers route returns nothing, the redirect answers 404 and the app never asks the person. Fixed rules for every task: no Amazon links and no Amazon price (the report, section B); a commission never influences a rating, an aggregate, a ranking, an order, a search result or the 5-rater rule (a repository-layer test greps that no aggregate or ranking code reads offers); an offer sits in its own card, labelled "Anzeige" (de) or "Ad" (en) on the card itself, never in a list, search result, widget or notification; a plain unpaid link to the roaster stays where there is one; the link goes through the server redirect `/go/{placement_id}` with no user id, no cookie, no IP address logged and only an anonymous day counter (ADR 0043, 0059); no third-party SDK (invariant 7), no secret in the repository (invariant 8), no fixed-fee resource (invariant 5), eu-central-1 (invariant 6). Nothing is deployed to prod by a task here.

ADR numbers: the next free numbers after 0076 (M11-T1) at planning time are 0077, 0078 and 0079; the lead takes the real next free number when a task is built.

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (design) | M12-T1, then M12-T2 | the offers ADR and the lawyer and wording list |
| alone (human) | M12-T3, M12-T4 | the operator-text decision; the lawyer check |
| alone (contract) | M12-T5, then M12-T6 | contract-keeper first, one PR each |
| backend-offers | M12-T7, T8, T9 | switch and read, redirect and counter, admin registry |
| alone (infra) | M12-T10 | the new unauthenticated route stands alone |
| alone (deploy) | M12-T11 | dev deploy with the switch off |
| ios-offers | M12-T12 to T15 | the setting, the card on two screens, audits; one full UI run |
| alone (human) | M12-T16 | phone check of the dark state |
| alone (design) | M12-T17 | the early-appeal ADR (empty state, paid personal features, trial order) |
| ios-appeal-1 | M12-T18, T19, T21, T22 | empty state, trial order, dial-in model and card |
| alone (contract) | M12-T20 | the dial-in reference file |
| ios-appeal-2 | M12-T23, T24, T25, T26, T29 | beans like yours, year, share image, reminders, first tutorial free |
| alone (human, then iOS) | M12-T27, M12-T28 | App Group, then the widget (project target change) |
| lists | M12-T30 (contract, alone), T31, T32, T33, T34 | curated lists; the contract and the backend stand alone |
| alone (human) | M12-T35, T36, T37 | founders' price, lifetime, App Store Connect |
| alone (design, human, iOS, tooling) | M12-T38 to T42 | seeding raters: QR code, link, share card |
| alone (human) | M12-T43 to T48 | Awin, roaster talks, tax, App Privacy, switch-on gate, phone check |

### M12-T1 ADR: affiliate and roaster offers (reopens the version 1 scope)
- status: todo
- owner: planner (the lead writes it under ADR 0014; ADR 0077 at planning time)
- batch: alone (design)
- depends: M4-T16 (done), M4-T28 (done)
- implements: owner decisions 1 and 2 of 2026-12-07; ADR 0039, 0043, 0059 and its addendum; docs/03, docs/08 sections on placements and affiliate links; the research report sections A to C
- acceptance:
  - The ADR records: (a) the scope is reopened: docs/03 line "A shop or affiliate links" under "Out of scope for version 1" is changed in the same pull request to say that labelled, opt-in offers are in scope and nothing else about a shop is; docs/08 (placements, "affiliate links until v1 scope is reopened") and docs/04 follow; (b) the opt-in of ADR 0059 stays: off by default, one switch in Settings, asked once after the first finished bag and only when the server says offers exist; (c) the labelling: "Anzeige" in German and "Ad" in English on the card itself (the teaser, not only after a tap), the sentence under the card "Cupmark may earn a commission. It never changes a rating or a ranking." in en and de, and that the exact wording is the lawyer's (M12-T4); (d) the offer kinds: `coupon_code` (roaster deal, the code is the proof, no cookie, no link parameter), `partner_link` (a network link such as Awin; the redirect target carries only our publisher id) and `own_shop_link` (a plain link, unpaid; never labelled as an ad and never counted as paid); (e) the independence rule: one neutral rule decides which offer is shown (the roaster's own shop first, else the partner that stocks it, never "the one that pays most"), offers never touch an aggregate, ranking, order or search result, a paying roaster's coffees are rated like any other and nobody is rewarded for rating them, the plain unpaid link stays where there is one; (f) Amazon is excluded (no link, no price, no PartnerNet application) until a new ADR; (g) the redirect `/go/{placement_id}`: a GET without sign-in, no token read, so no user id can reach it (invariant 3 by construction); the placement must be registered and active and the offers switch on, else 404 with no write; the target is read from the operator's registry, must be `https` and on a host allow-list set by the operator, never taken from the request (no open redirect); it adds one to the anonymous counter of placement and UTC day (the existing `opened_in_store` event of ADR 0043) and nothing else; no cookie, no IP address or user agent logged or stored (the access log of that route omits them), `Cache-Control: no-store`, no body; (h) the abuse limits of an unauthenticated route: stage and route throttling in the API's own settings (no WAF, invariant 5), a per-placement daily cap on counter writes so cost cannot be driven up, a 404 for an unknown id with no write, and an alarm on the route's request count to the existing alerts topic; the cost is stated (cents a month); (i) coupon codes: how invariant 1 is met is stated precisely: the code is an operator-held catalogue value entered on the admin page, never typed by an app user and never accepted from the app; its pattern is fixed (upper-case letters and digits, 4 to 20 characters); it is response-only to the app; the open point is whether that is covered by the operator-text rule of ADR 0060 or needs an owner-approved exception to invariant 1 in CLAUDE.md (flagged for M12-T3, nothing is built that returns the code before the owner answers); the discount itself ("10 percent") is a vocabulary id, not text; (j) the app opens the redirect in Safari with `openURL`, never in a web view (the Amazon rule and a clean referrer); (k) the question of showing a rater count below 5: the ADR decides, recommendation: show only "Not enough raters yet" and the person's own rating, never a count, because a count of 1 or 2 hints at who rated; (l) counters: the app's `shown` and `tapped` events use the existing batcher and its consent (M4-T28, M4-T29); the server's `opened_in_store` count comes from the redirect; (m) the alternatives (a card for everyone, an ad network, Amazon, a per-user count) and the revisit points.
  - The public promise is changed from "no ads" to "no ads, no tracking; clearly labelled offers only if you switch them on" in the drafts the repo holds (`docs/design/` wording and `docs/08`); the companion page is the owner's offline stream, so the ADR lists the exact new sentence in en and de for M12-T46.
  - It states the invariant checks 1 to 9 one by one and the cost (cents a month, no fixed fee).

### M12-T2 Docs: lawyer questions, App Privacy re-check and wording drafts
- status: todo
- owner: planner
- batch: alone (design)
- depends: M12-T1
- implements: ADR from M12-T1; the research report section B; `docs/design/privacy-lawyer-checklist.md`; M8-T29; issue #37
- acceptance:
  - `docs/design/privacy-lawyer-checklist.md` and the questions of M8-T29 gain one section "Offers" with the report's questions, each one line: the label wording ("Anzeige", "Werbung", "Bezahlter Link") and whether a paid listing is an ad; whether the label on the card itself is enough; whether the DSA ad transparency duty (Art. 26, who paid) applies to us; price statements (PAngV, none shown); joint responsibility for a plain link to a network (UWG and DDG, the publisher terms of Awin and a data annex); the privacy policy text; whether a redirect from our own domain is allowed by the network; Apple 3.2.2(iii) and 2.5.18 (no ads in widgets or notifications; a way to report an ad: the feedback screen); the coupon code deal as a written agreement (one page, M12-T44); and, for M13, whether a first contact with a roaster by email or phone needs prior consent (UWG section 7) or must go by letter or contact form.
  - A list of the App Privacy answers and privacy manifest lines to re-check before the switch is turned on (no tracking prompt expected: nothing is passed to anyone; no new data type collected; the anonymous counters already named in M4-T29) and the public sentences to change (companion page, privacy policy, App Store description), in en and de, for the owner's offline stream.
  - No code changes.

### M12-T3 Human: may the operator-entered coupon code and list titles stay inside invariant 1?
- status: blocked (owner action; stops M12-T5 from returning the code and M12-T30 from returning list titles)
- owner: human
- batch: alone (human)
- depends: M12-T1
- needs: human. One question (the lead's recommendation first): the coupon code of an offer (for example CUPMARK10) and the title and one-line blurb of an editorial list (M12-T30) are texts the operator types on the admin page and the app only displays; no app user types them and no app route accepts them. Is that covered by the operator-text rule of ADR 0060 (the catalogue's names and makers)? Recommended: yes, with fixed patterns (code: upper-case letters and digits, 4 to 20; list title and blurb: a length limit), both read-only in responses, marked in the contract like the catalogue's `x-free-text` fields, listed by name in the ADR. If the answer is no, the app shows the code only through a fixed list of codes in a vocabulary version per deal, which is slow; the owner decides. If a new exception is wanted, it is an ADR and the lead changes CLAUDE.md invariant 1 and `scripts/check-no-free-text.sh` in the same pull request, as for ADR 0043, 0044, 0058 and 0060.
- acceptance:
  - A GitHub issue with the label `human` holds the question and the answer; the ADR of M12-T1 gets an addendum with it; tasks that depend on the answer are unblocked.

### M12-T4 Human: lawyer check for offers (opens the lock for turning the switch on)
- status: blocked (owner action; the offers switch stays off until this is done)
- owner: human
- batch: alone (human)
- depends: M12-T2, M8-T29
- needs: human. The owner's lawyer (the same one as issue #37) answers the questions of M12-T2 and confirms the label wording and the sentence under the card. Nothing else of M12 waits for this; only M12-T47 (switch on) and M12-T43 (Awin) and any first contact with a roaster (M13) do.
- acceptance:
  - The answers are recorded in the issue and in the ADR of M12-T1 as an addendum; each change they ask for becomes a task (string, text or contract change). If the lawyer says the label wording differs, the strings of M12-T13 follow.

### M12-T5 Contract: offer kinds, the offers read routes and the redirect
- status: todo (the code field waits for M12-T3)
- owner: contract-keeper
- batch: alone (contract)
- depends: M12-T1
- implements: ADR from M12-T1 points (d), (g), (i); ADR 0043; CLAUDE.md invariants 1, 2, 3
- acceptance:
  - A new vocabulary version after v7 (v8 at planning; v1 to v7 untouched, a test pins them) adds `offer_kinds` (`coupon_code`, `partner_link`, `own_shop_link`) and `offer_discounts` (`pct_5`, `pct_10`, `pct_15`, `pct_20`), labels en and de; `VocabularyVersion.maximum` follows and the backend accepts the version (deploy order: backend before app, the note of M2-T73a).
  - `contracts/openapi.yaml` (the next minor version) gains: `GET /offers/status` (authenticated; `{ "available": boolean }`, true only when the server switch is on and at least one placement is active; no other field), `GET /beans/{bean_id}/offers` (authenticated; at most one offer: `placement_id` (server id pattern), `offer_kind` and optional `discount` (vocabulary ids), optional `code` (the operator-held coupon code: pattern `^[A-Z0-9]{4,20}$`, read-only, marked `x-free-text: offer_code` only if M12-T3 says it needs the marker; the field is not added before the answer), the shop's display name is the catalogue roaster name already in the bean answer, not a new field; an empty list when nothing applies) and `GET /go/{placement_id}` (no security scheme, answers 302 with a `Location` header and no body, 404 otherwise; a response header list that excludes `Set-Cookie`).
  - Lint and tests: no request or response field is a free string except the marked code; `/go` has no parameter named like a user, device or token and no request body (test); the schema of the offers answer has no aggregate, count, price or ranking field (test); the redirect target never appears in a schema (the app learns only the placement id); `contracts/test/` extended; `contracts/README.md` notes the version.

### M12-T6 Contract: the operator's placement registry with offer fields
- status: todo
- owner: contract-keeper
- batch: alone (contract)
- depends: M12-T5, M4-T35 (done), M4-T36, M4-T37
- implements: ADR from M12-T1 points (d), (g), (h); ADR 0048 (placement registry, richer shape), ADR 0051
- acceptance:
  - `contracts/admin.openapi.yaml` gains the read and the dry-run-then-confirm write of the placement registry entries: placement id (server-generated), the bean or roaster id it belongs to (server ids), `offer_kind`, `discount`, the active flag, an optional `from` and `until` day, the operator's coupon code and the target URL (operator-entered; both marked `x-free-text` and bounded: code pattern as in M12-T5, URL `https` only with a maximum length), the allowed host list as part of the stage settings, the per-day counter cap, and the read of counters per placement and day (`opened_in_store`, `shown`, `tapped`; integers). The operator id is never in a request.
  - Writes follow the dry-run and `confirmation_id` rule (the contract lint says which route lacks it). `audit` ids needed for a placement change (decision and subject kind) are appended in the next `audit/v<N>` file (earlier files untouched) if the existing ones do not fit. The app contract and its lint are untouched (test).
  - Tests: `contracts/test/admin.test.mjs` extended; the admin lint allows exactly the two named fields as free text.

### M12-T7 Backend: the offers switch, `GET /offers/status` and `GET /beans/{bean_id}/offers`
- status: todo
- owner: backend-engineer
- batch: backend-offers
- depends: M12-T5, M12-T6
- implements: ADR from M12-T1 points (b), (d), (e); ADR 0067 (the switch pattern); CLAUDE.md invariants 1, 3, 4
- acceptance:
  - A server-side setting per stage `offers_enabled`, off when unset or when the registry is missing. Off: `/offers/status` says `available: false` and `/beans/{id}/offers` returns an empty list, with no registry read beyond the switch (test).
  - The offer for a bean follows the neutral rule of the ADR in one pure function (own shop link first, else the partner that stocks it, else none; ties by the oldest placement id, never by commission or counter), unit-tested; inactive, not yet started and expired placements are ignored by day.
  - The user id from the token is used for authentication only and is stored nowhere by these routes (test: no write, no log of the id); the code is returned only if M12-T3 allows it.
  - A repository-layer test greps that no aggregate, ranking, nightly rebuild or search code imports the offers module (offers never influence ratings or rankings).
  - Tests: `backend/test/offers/read.test.ts`, with the switch on and off, expiry, a bean without a placement, a plain `own_shop_link`.

### M12-T8 Backend: the redirect `GET /go/{placement_id}` and the anonymous counter
- status: todo
- owner: backend-engineer
- batch: backend-offers
- depends: M12-T5, M12-T6, M4-T16 (done)
- implements: ADR from M12-T1 points (g), (h); ADR 0043 (anonymous counters); CLAUDE.md invariants 3, 5, 6
- acceptance:
  - A handler with no authorizer: it reads no `Authorization` header, cookie or body. An active registered placement with the switch on gives a 302 to the registry's target with `Cache-Control: no-store` and no `Set-Cookie`; everything else (switch off, unknown or malformed id, inactive, expired, a target that is not `https` or not on the host allow-list) gives a 404 with no write (table test, including `http://`, a `javascript:` value, a host not on the list and a redirect target with credentials).
  - The counter adds one to the item of placement and UTC day with an atomic add (the item of M4-T16: no user id, no device id, no time finer than the day; a test asserts the stored attribute names); the per-placement daily cap stops writes past the cap but the redirect still works (test); two parallel requests sum correctly.
  - Nothing about the caller is read or logged: a test captures all log output for a request with an IP address and a user agent in the event and finds neither; the log line holds only the placement id and the result id.
  - The partner link in the registry is never rewritten, no parameter is added or removed by the handler (test), so the only tracking is whatever the owner put in the target.
  - Tests: `backend/test/offers/go.test.ts`; DynamoDB Local scenario for the parallel add (skips silently when the local port is not available, the existing rule).

### M12-T9 Backend: the admin placement registry and the offers counters read
- status: todo
- owner: backend-engineer
- batch: backend-offers
- depends: M12-T6, M4-T36, M4-T37, M4-T38
- implements: ADR from M12-T1 points (d), (g), (h); ADR 0048, ADR 0051
- acceptance:
  - The admin routes of M12-T6 behind the operator authorizer (403 without the operator claim; an app token never passes: table test), with dry run then confirm for every write; the reader of `Repository.registeredPlacementIds` migrates to the richer shape and drops inactive ids (the note of M4-T16); a confirmed write writes an audit record naming the operator by opaque id; the coupon code and the URL are validated (pattern, `https`, allow-list) and never written to an audit record or a log (test).
  - Counters per placement and day are read by the operator only; no route returns a counter to an app user.
  - Tests: `backend/test/admin/placements.test.ts`; the existing M4-T16 tests pass unchanged.

### M12-T10 Infra: the route, throttling and the switch
- status: todo
- owner: infra-engineer
- batch: alone (infra)
- depends: M12-T7, M12-T8, M12-T9
- implements: ADR from M12-T1 points (g), (h); CLAUDE.md invariants 5, 6, 9
- acceptance:
  - `GET /go/{placement_id}` is added with no authorizer (template test: the only unauthenticated app route besides those that already exist is named in the test, and no other route lost its authorizer); the API access log format of the stage omits the source IP address and the user agent, or the route has no access log (template test); route-level throttling (rate and burst) is set in the API's own settings (no WAF); the Lambda has a small reserved concurrency (no provisioned concurrency) and a log retention.
  - The stage configuration holds `offers_enabled` (default false) and the daily cap; an alarm on the route's request count above a threshold to the existing `cupmark-<stage>-alerts` topic (a CloudWatch alarm: state the cost in the pull request).
  - Template tests: no NAT, no VPC, no WAF, no fixed-fee resource, `cupmark-` names and `project=cupmark` tags, the existing routes and authorizers unchanged, no other project's resource referenced. docs/05 (components) and docs/06 (cost lines as estimates) updated. `cdk synth` and `npm test` in `infra/` pass. Not deployed.

### M12-T11 Dev: deploy the offers server with the switch off
- status: blocked (waits for M12-T10; the ratings deploy hold of M2-T136 still applies, no server merge until a dev deploy has run)
- owner: human (the lead may approve and run the dev deploy under ADR 0054)
- batch: alone (deploy)
- depends: M12-T10
- needs: human. The lead's dev deploy approval (ADR 0054, dev stage, `cupmark-` resources only). The switch stays off. For the phone check of M12-T16 the lead turns it on in dev only, with one test placement the owner knows (a dummy code and a dummy target on the allow-list), and off again afterwards.
- acceptance:
  - In dev with the switch off: `/offers/status` says false, `/go/<id>` is 404 and writes nothing, the offers read is empty. With the switch on and a test placement: the redirect returns 302 and the counter of the day is 1; the log of that call has no IP address. Results noted in the issue.

### M12-T12 iOS: the "Show offers" setting, off by default, asked once
- status: todo
- owner: ios-engineer
- batch: ios-offers
- depends: M12-T7 (contract M12-T5), M4-T29, M4-T22
- implements: ADR from M12-T1 points (b), (l); ADR 0059 and its addendum
- acceptance:
  - A switch "Show offers" in Settings, off by default, kept only on the device (one defaults key; "Remove local data" and account deletion forget it; no sync, so no store or sync change). The row exists only when `GET /offers/status` (asked at most once a day, only when signed in) says `available`; with `available: false` or an error the row is absent and nothing else about offers appears. The info icon (shared `InfoButton`) explains in plain words: what offers are, that they are labelled "Ad" or "Anzeige", that Cupmark may earn a commission and that it never changes a rating or a ranking.
  - The one-time question after the first finished bag appears only when the server says `available`, once, with two plain choices; "Not now" keeps it off and does not ask again for 90 days; either choice is recorded on the device only.
  - Switching off drops every held offer and cancels pending offer events; switching on makes nothing visible until the card of M12-T13 finds an offer.
  - Tests: pure model tests (default off, availability false hides the row, the ask-once and 90-day rules with a fake clock, switching off clears state); a UI test with the launch argument that fakes the server's status; strings en and de through the catalogue; no network call to the offers route while the setting is off (fake client test).

### M12-T13 iOS: the labelled offer card and the coffee page
- status: todo
- owner: ios-engineer
- batch: ios-offers
- depends: M12-T12, M7-T91 (done), M4-T28 (done)
- implements: ADR from M12-T1 points (c), (d), (e), (j), (l)
- acceptance:
  - A shared `OfferCard`: title "Buy again" (de equivalent), the shop or roaster name from the bean, the discount "10 percent" from the vocabulary id and the code as selectable text with a "Copy code" button (copying to the pasteboard is not typing), a button "Open shop" of at least 44 pt that opens `https://<api host>/go/<placement_id>` with `openURL` (Safari, never an in-app web view), a tag "Ad" (en) or "Anzeige" (de) inside the card's own frame at the top, and under the card the sentence of the ADR; no price, no Amazon wording. The card for an `own_shop_link` has no tag and is not counted as paid.
  - It appears on the coffee page only when the setting is on, the server says available and the offers route returned an offer for that coffee; otherwise nothing is drawn and no space is kept. It is never in a list, a search result, a ranking, Explore, a widget or a notification (a test lists the views that may host the card: the coffee page and the bag screen).
  - Events: `shown` once per placement and day when the card is on screen, `tapped` on "Open shop", through the existing batcher and its consent (nothing recorded before consent, ADR 0043 addendum).
  - VoiceOver reads "Ad" first, then the card; Dynamic Type wraps and scrolls; light and dark; strings en and de.
  - Tests: model tests (every visibility rule above), snapshot-free UI test with a faked offer: the tag is inside the card; tapping "Open shop" asks the URL opener with the expected URL; with the setting off no card exists.

### M12-T14 iOS: the offer card on the bag screen
- status: todo
- owner: ios-engineer
- batch: ios-offers
- depends: M12-T13
- implements: ADR from M12-T1 point (c); ADR 0065 (the bag screen)
- acceptance:
  - The same card below the facts on the bag screen of a bag whose coffee has an offer, with the same rules and tests; it never appears on a finished-bag row or on the shelf tile; the repeat-brew path and the screen's scroll behaviour are unchanged (the existing UI tests pass without edits).

### M12-T15 iOS: audits and docs for the offers batch
- status: todo
- owner: ios-engineer
- batch: ios-offers
- depends: M12-T14
- implements: ADR from M12-T1
- acceptance:
  - docs/04 and the design notes updated; the Sources page needs no change (state why); the privacy manifest and `docs/design/privacy-lawyer-checklist.md` are checked and a line added only if something changed; the colour, accessibility and string audits pass; `scripts/check-no-free-text.sh` passes. Mac: the `ios` job and the full UI run (`scripts/local-check.sh --ui-full`) for the batch.

### M12-T16 Human: check the dark state on the phone
- status: blocked (owner action; waits for M12-T15 and M12-T11)
- owner: human
- batch: alone (human)
- depends: M12-T15, M12-T11
- needs: human. On the phone against dev, one at a time: with the server switch off nothing about offers is visible anywhere (Settings has no row, no question after a finished bag); with the lead's test placement on, the Settings row appears, off by default; switch it on, the card shows on the coffee page and the bag screen with the tag "Ad" or "Anzeige" on the card itself; "Open shop" opens Safari; switching off removes it; the card is not in any list or search.
- acceptance:
  - A GitHub issue with the label `human` holds the checklist; findings become fix tasks.

### M12-T17 ADR: early appeal, paid personal features and the empty state
- status: todo
- owner: planner (the lead writes it under ADR 0014; ADR 0078 at planning time)
- batch: alone (design)
- depends: M12-T1, M10-T1
- implements: owner request of 2026-12-07; the research report section D and E; docs/03 tiers; ADR 0039, 0046; docs/08
- acceptance:
  - The ADR records, one decision each with the lead's recommendation: (a) community data below 5 raters shows only "Not enough raters yet" next to the person's own rating, never a count, "3 of 5" included; (b) the trial month leads with personal features: dial-in assistant, "Beans like yours", the coffee year and trends, freshness reminders, and the paywall and trial banner list those first, the community features after; (c) which new features are paid: dial-in assistant, "Beans like yours", coffee year with the yearly review image, freshness reminders, the home-screen widget, curated lists (recommendation: the newest list free, older lists paid); "statistics, export and sync stay free" is kept and nothing free today moves behind the paywall (a free user keeps what they have); (d) the first tutorial (M10) is free, recommended: the tutorial of the method the person uses most often among the basic ones, the rest paid; if the owner keeps all tutorials free, M12-T29 is dropped; (e) the dial-in rules are a reference file (`contracts/reference/`), local to the phone, from the person's own brews and the reference recipes of ADR 0034, with no model call and nothing sent; (f) "Beans like yours" uses catalogue attributes only (origin, process, roast, notes) from the person's best-rated bags (4 or 5 beans, ADR 0057) against offered-only catalogue coffees (ADR 0070), with no community score read; (g) the coffee year: months, best bag per method, cost per cup only where the person entered a price, the yearly review as an image made on the phone with no free text and no own bag name or maker in it (ADR 0058); (h) freshness reminders: local notifications from the bag's roast date, a closed choice of days, the permission asked only when the person turns them on, the text generic (no bag name on a lock screen), no offer in a notification (Apple 2.5.18); (i) the widget approach: a read-only snapshot the app writes to an App Group container (days since roast of the open bag, the last brew), not a move of the store; the store move is the alternative and needs its own ADR (L1); no offers and no ads in a widget; (j) curated lists: an operator list is a title, a short blurb and an ordered set of catalogue coffee ids, marked "Editorial" on screen, never a community score or ranking.
  - It states the invariant checks 1 to 9, the cost (none beyond on-demand items for lists) and that every feature runs on the phone except the lists.

### M12-T18 iOS: the honest empty state for community data
- status: todo
- owner: ios-engineer
- batch: ios-appeal-1
- depends: M12-T17, M4-T23, M4-T24, M4-T48
- implements: ADR from M12-T17 point (a); ADR 0057; CLAUDE.md invariant 4
- acceptance:
  - Wherever a community number would show and the server answers "not enough raters" (the community strip on the bag card, the bag screen, the bean page, rankings), the screen shows "Not enough raters yet" in plain words with the person's own rating beside it; no count, no "x of 5", no bar that fills, in any language; the server answer is never asked for a count (test: the model has no field for one).
  - Strings en and de; VoiceOver reads the sentence; a test with a fake aggregate client for 0, 1, 4 raters (all show the sentence only) and for 5 (the number shows).
  - Existing community UI tests follow the new wording without weakening what they prove.

### M12-T19 iOS: the trial month and the paywall lead with personal features
- status: todo
- owner: ios-engineer
- batch: ios-appeal-1
- depends: M12-T17, M4-T22
- implements: ADR from M12-T17 point (b); docs/08 (paywall placement)
- acceptance:
  - The paywall and the trial banner list the personal features first and the community features after (a model test pins the order), in plain words, en and de; the paywall is still never shown at onboarding or in the logging flow (existing tests pass); where a free person meets a paid personal feature the sheet opens the same paywall, no new purchase path. No change to products, prices or the entitlement logic. StoreKit tests run on the Mac only (ADR 0055).

### M12-T20 Contract: the dial-in reference file
- status: todo
- owner: contract-keeper
- batch: alone (contract)
- depends: M12-T17
- implements: ADR from M12-T17 point (e); ADR 0034 (reference recipes); CLAUDE.md invariant 2
- acceptance:
  - `contracts/reference/dialin.v1.json` maps a rated criterion id and a direction (for example `acidity` too high, `bitterness` too high) to ordered change ids (`grind_finer`, `grind_coarser`, `water_hotter`, `water_cooler`, `time_longer`, `time_shorter`, `dose_more`, `dose_less`) per method id, ids from the vocabulary where they exist; no text (the phrases live in the app's catalogue). A lint checks every method id and criterion id exists in the current vocabulary and every change id is listed once; no machine-method entry has a grind change (M9 machine wheels). `contracts/README.md` notes it.

### M12-T21 iOS: the dial-in model (pure)
- status: todo
- owner: ios-engineer
- batch: ios-appeal-1
- depends: M12-T20, M9-T6
- implements: ADR from M12-T17 point (e)
- acceptance:
  - A pure `DialInAdvisor`: from a rated brew and the person's earlier brews of the same bean and method it returns at most two ordered change ids from the reference file (what has already been tried and rated worse is skipped; with no earlier brew it returns the reference recipe's direction); nothing is written to a brew and nothing leaves the phone. Tests with fixed brews: too sour then finer or hotter, too bitter then coarser or cooler, a change tried before is not repeated, a method without rules returns none, a machine method never suggests a grind change.

### M12-T22 iOS: the dial-in card after a rated brew (paid)
- status: todo
- owner: ios-engineer
- batch: ios-appeal-1
- depends: M12-T21, M12-T19, M4-T22
- implements: ADR from M12-T17 points (b), (c), (e)
- acceptance:
  - After a brew is rated, a card "Next time" shows the advisor's changes in plain words (strings en and de) for a subscriber or a person in the trial; a free person sees one line that names the feature and opens the paywall (never in the middle of logging; shown after saving only). The card never changes the saved brew and never blocks the next step. The existing brew UI tests pass unchanged; a new UI test covers a trial user and a free user. Mac: the `ios` job and the touched UI tests.

### M12-T23 iOS: "Beans like yours" (paid)
- status: todo
- owner: ios-engineer
- batch: ios-appeal-2
- depends: M12-T17, M7-T80 (done or planned), M7-T86, M12-T19
- implements: ADR from M12-T17 point (f)
- acceptance:
  - A pure `SimilarCoffees` model: from the person's best-rated bags (4 or 5 beans) it scores the offered coffees of the catalogue by shared origin, process, roast and note ids and returns at most five, with the shared attributes as the reason ("Washed, Ethiopia, floral"); no community score, aggregate or ranking field is read (test: the model's input type has none). If the offered-coffees answer lacks an attribute the model needs, this task stops and the planner adds a contract task first (the app reads only what ADR 0070's routes already return).
  - A section "Beans like yours" in Explore for subscribers and trial users; free people see the title and one locked line that opens the paywall; the section is absent when the person has no rated bag. It is not a placement and carries no offer. Tests: fixed shelves and a fixed catalogue give a fixed list; no rated bag gives none; strings en and de.

### M12-T24 iOS: coffee year and trends (paid)
- status: todo
- owner: ios-engineer
- batch: ios-appeal-2
- depends: M12-T17, M12-T19
- implements: ADR from M12-T17 point (g)
- acceptance:
  - A "My coffee year" screen reached from Statistics (the free statistics stay as they are): how taste shifted over months (the average per criterion per month from the person's own brews), the best bag per method, cups per month and cost per cup only where a price was entered; a pure model with fixed brews tests the months, a missing price and an empty year; subscribers and the trial see it, a free person sees the title and a locked line. Everything runs on the phone; Dynamic Type, VoiceOver summaries for charts, strings en and de.

### M12-T25 iOS: the yearly review and a rating card as share images
- status: todo
- owner: ios-engineer
- batch: ios-appeal-2
- depends: M12-T24
- implements: ADR from M12-T17 point (g); the research report (seeding raters: a share card)
- acceptance:
  - From the coffee year, the person shares a yearly review image (`ImageRenderer`, the system share sheet; nothing is uploaded and nothing is typed); and from a rated catalogue coffee a rating card image with the coffee and the person's own rating. Each image holds only vocabulary labels, numbers and the catalogue's own coffee and maker name; a test fails if the image model takes an own bag name, an own maker, a note or a photo (ADR 0058, 0044). No tracking link in the image; a small Cupmark mark only.
  - Tests: the image model with fixed data (the fields it accepts), a render smoke test; strings en and de.

### M12-T26 iOS: freshness reminders (paid)
- status: todo
- owner: ios-engineer
- batch: ios-appeal-2
- depends: M12-T17, M12-T19
- implements: ADR from M12-T17 point (h)
- acceptance:
  - A switch "Freshness reminders" in Settings (off by default) with a closed choice of days after the roast date (for example 7, 14, 21, 35); turning it on asks the system permission then, not before; a local notification is scheduled per open bag that has a roast date and removed when the bag is finished or deleted; the text is generic ("A bag is at its best now", en and de) with no bag name; nothing is sent to the server and no offer ever appears in a notification (test over the strings). "Remove local data" and account deletion cancel them.
  - Tests: a pure scheduler with a fake clock (the date for each choice, a bag without a roast date is skipped, a finished bag is cancelled), a fake notification centre; no UI test needs the permission dialog.

### M12-T27 Human: the App Group for the widget
- status: blocked (owner action; before M12-T28)
- owner: human
- batch: alone (human)
- depends: M12-T17
- needs: human. In the Apple Developer account the owner creates the App Group and the widget's App ID (as for Sign in with Apple); the lead adds the entitlements to the project.
- acceptance:
  - The identifiers are noted in the issue (never any key or profile in the repo).

### M12-T28 iOS: a read-only home-screen widget (paid)
- status: todo
- owner: ios-engineer (Opus, the project target changes)
- batch: alone (project target)
- depends: M12-T27, M12-T26
- implements: ADR from M12-T17 point (i); L1
- acceptance:
  - A widget extension showing the days since the roast of the open bag and the last brew's method and rating, from a small snapshot the app writes into the App Group container (not the store); no network, no token in the widget, no offer, no ad, no free text; paid features follow the entitlement the app writes into the snapshot (an expired person sees a plain "Open Cupmark" view). "Remove local data" and account deletion delete the snapshot. Tests: the snapshot model and its deletion; the extension's timeline provider with fixed snapshots. Mac: the `ios` job and a widget smoke run.

### M12-T29 iOS: the first tutorial is free
- status: todo (dropped if the owner keeps all tutorials free, M12-T17 point (d))
- owner: ios-engineer
- batch: ios-appeal-2
- depends: M12-T17, M10-T7, M12-T19
- implements: ADR from M12-T17 point (d); ADR 0075
- acceptance:
  - The tutorial of the one free method opens for everyone; the others open for subscribers and trial users and open the paywall for a free person; the "How to brew" button stays visible everywhere and the repeat-brew path keeps its tap count. A model test pins which methods are free; existing tutorial tests pass.

### M12-T30 Contract: curated lists
- status: todo (list titles and blurbs wait for M12-T3)
- owner: contract-keeper
- batch: alone (contract)
- depends: M12-T17, M12-T3, M8-T10
- implements: ADR from M12-T17 point (j); ADR 0060, 0069
- acceptance:
  - App contract: `GET /lists` (authenticated, paged: list id, title, blurb, number of coffees, a `free` flag) and `GET /lists/{list_id}` (ordered catalogue bean ids only, the app resolves them through its normal catalogue reads); title and blurb read-only and marked as operator text per M12-T3; no score, count of raters or ranking field; `editorial: true` is constant. Admin contract: create, edit, publish and unpublish a list (dry run then confirm, operator-entered title and blurb bounded and marked, coffee ids as server ids, the operator may only add published catalogue coffees). Lint and tests as for M12-T5; version bump noted.

### M12-T31 Backend: curated lists
- status: todo
- owner: backend-engineer
- batch: alone (backend; new store items and an admin write path)
- depends: M12-T30, M4-T37, M8-T10
- implements: ADR from M12-T17 point (j)
- acceptance:
  - The app routes read published lists only; the admin routes write with dry run, confirm and an audit record; a list may only hold published catalogue coffees and a coffee that is later unpublished drops out of the read with no error; no aggregate or ranking code reads lists (repository grep test); the newest published list has `free: true`, the others `false` (ADR); the user id comes from the token and is not stored. Tests: `backend/test/lists/`.

### M12-T32 Infra: curated lists routes
- status: todo
- owner: infra-engineer
- batch: lists
- depends: M12-T31
- implements: ADR from M12-T17 point (j); CLAUDE.md invariants 5, 6, 9
- acceptance:
  - The app routes on the app authorizer, the admin routes on the operator authorizer only (template tests); no new fixed-fee resource; `cdk synth` and `npm test` pass; docs/05 updated. Not deployed.

### M12-T33 Admin page: the lists view
- status: todo
- owner: backend-engineer (plain HTML and TypeScript as M4-T40)
- batch: lists
- depends: M12-T31, M4-T40, M8-T17
- implements: ADR from M12-T17 point (j); ADR 0048
- acceptance:
  - A phone-first "Lists" view: create, reorder and publish a list; the title and blurb are the only typed inputs of the view, in one named file allowed in the check script by the owner's answer of M12-T3 (otherwise the task keeps them out); the coffee picker is the existing catalogue search; the dry run and confirmation dialog as in the other views. Vitest with jsdom; the page loads no external script. Not deployed.

### M12-T34 iOS: curated lists in Explore
- status: todo
- owner: ios-engineer
- batch: lists
- depends: M12-T31, M12-T33, M12-T19
- implements: ADR from M12-T17 point (j)
- acceptance:
  - A "Picks" section in Explore: list rows with the tag "Editorial" on each; a list opens to its coffees (the normal coffee page); a locked list shows the paywall for a free person, the free list opens; no score, rater count or rank on a list row; strings en and de. Tests: model tests for the free and locked rules; UI test with a fake lists answer. Mac: the `ios` job and the touched UI tests.

### M12-T35 Human: the founders' price (one question)
- status: blocked (owner decision)
- owner: human
- batch: alone (human)
- depends: M12-T17
- needs: human. One question: should early subscribers get a locked first-year founders' price, and at what price? Lead's recommendation: yes, a first-year introductory price below the 19.99 EUR a year of docs/08, for example 14.99 EUR, available until a set date or a number of subscribers, then the normal price; it costs nothing in the cloud. Statistics, export and sync stay free unless the owner says otherwise in the same issue.
- acceptance:
  - The answer is recorded in the issue and docs/08; the next tasks follow it.

### M12-T36 Human: an optional lifetime purchase (one question)
- status: blocked (owner decision)
- owner: human
- batch: alone (human)
- depends: M12-T17
- needs: human. One question: is a one-off lifetime purchase offered, and at what price? Lead's recommendation: not now. docs/08 advised waiting six months because a lifetime sale hides the renewal signal; at zero community data early cash and goodwill may matter more, so if the owner says yes, an early-supporter lifetime at about 2.5 times the yearly price (about 50 EUR), for a limited time. Lifetime changes how the entitlement works (it never expires), so it is not a small switch.
- acceptance:
  - The answer is in the issue and docs/08; with "yes" the planner expands M12-T38; with "no" M12-T38 is closed.

### M12-T37 Human: App Store Connect products for the founders' price
- status: blocked (owner action; waits for M12-T35)
- owner: human
- batch: alone (human)
- depends: M12-T35
- needs: human. In App Store Connect the owner sets the introductory or promotional price and the dates as decided (a human step, ADR 0039; no code change if the product ids stay the same). Never any key in the repo.
- acceptance:
  - A GitHub issue with the label `human` lists the steps; the StoreKit test configuration in the repo is updated by an engineer to match; the paywall shows Apple's price strings, not hard-coded ones (existing test).

### M12-T38 Planner: expand the lifetime purchase (only if M12-T36 says yes)
- status: blocked (waits for M12-T36)
- owner: planner
- batch: alone (design)
- depends: M12-T36
- acceptance:
  - A short ADR and tasks for the entitlement change (a non-consumable product, the backend entitlement that never expires, refunds and revocation, the paywall, the privacy answers), each task with an owner agent and acceptance criteria. Closed as not needed if M12-T36 says no.

### M12-T39 ADR: the roaster QR code, the link and the share card
- status: todo
- owner: planner (ADR 0079 at planning time)
- batch: alone (design)
- depends: M12-T1
- implements: the research report (seeding first raters); ADR 0043; CLAUDE.md invariants 1, 3, 7
- acceptance:
  - The ADR records: a QR code on a roaster's bag or flyer that holds one https link of the companion site, `https://<site>/c/<coffee id>` (a server catalogue id; no user, no campaign or tracking parameter), which opens the coffee page in the app through a universal link and, when the app is not installed, shows the App Store page; the same QR may carry the roaster's offer code on a card printed by the roaster (the code is shown in the app's offer card, not in the link); no analytics on the site beyond what the owner's host already logs (the privacy text says so); the QR images are made by an operator script (M12-T42); the share card of M12-T25 carries no link. The ADR names what the owner's offline stream must host (the apple-app-site-association file) and the Associated Domains capability (human, M12-T40). Import from other apps is excluded (it would need typed text).

### M12-T40 Human: the link domain for coffee QR codes
- status: blocked (owner action; waits for M12-T39)
- owner: human
- batch: alone (human)
- depends: M12-T39
- needs: human. The owner hosts the apple-app-site-association file on the companion site's domain and adds the Associated Domains capability to the app's identifier in the Apple Developer account; the lead adds the entitlement. The file's content is prepared by the lead in the issue.
- acceptance:
  - A GitHub issue with the label `human`; a test link opens the app on the phone.

### M12-T41 iOS: open a coffee from its link
- status: todo
- owner: ios-engineer
- batch: alone (project entitlement)
- depends: M12-T40, M7-T91 (done)
- implements: ADR from M12-T39
- acceptance:
  - A universal link with a catalogue coffee id opens the coffee page (signed-in people; others go to onboarding first and then the page); an unknown or malformed id shows the app's normal not-found state; the link is read for its id only, nothing is stored or sent because of it, no parameter other than the id is read (test with fixed URLs, including extra parameters and a foreign host). Mac: the `ios` job and a UI test with the launch URL.

### M12-T42 Tool: the QR code maker for roasters
- status: todo
- owner: infra-engineer
- batch: alone (tooling)
- depends: M12-T39
- implements: ADR from M12-T39
- acceptance:
  - `scripts/qr/make-qr.mjs <coffee id> --out <dir>` writes an SVG and a PNG of the link of the ADR (a small MIT-licensed QR library or a self-written encoder, no network call, no SDK; the licence is checked and noted), refuses an id that does not match the id pattern and an output directory inside the repo's tracked paths other than an ignored one; Node tests for the pattern, the output names and that the encoded text equals the link exactly (a decoder in the test or a fixed module matrix). No secret, no network.

### M12-T43 Human: the Awin publisher account (only after the lawyer check)
- status: blocked (waits for M12-T4)
- owner: human
- batch: alone (human)
- depends: M12-T4, M12-T46
- needs: human. The owner opens an Awin publisher account: a website with imprint and privacy policy, bank details and the small refundable deposit; registers the App Store link as the promotional site; applies to one merchant at a time. Awin's terms and any data annex go to the lawyer before signing. The partner link goes into the admin page's registry (M12-T9), never into the repository, a chat or an issue.
- acceptance:
  - A GitHub issue with the label `human` holds the steps; the first approved merchant and its commission are noted (no account data).

### M12-T44 Human: roaster talks and the one-page deal
- status: blocked (owner action; waits for M12-T4 and the M13 proposal)
- owner: human
- batch: alone (human)
- depends: M12-T4, M13-T5, M13-T7
- needs: human. The owner talks to three to five roasters from the reviewed list of M13 using the proposal template, and signs a one-page agreement per roaster (coupon code, discount, commission or flat fee, what the roaster may say, that ratings are never influenced, an end date, no data exchange). The lawyer may look at one agreement (M12-T4's issue). Nothing is sent automatically (M13).
- acceptance:
  - Per roaster: a line in the issue (name only, no personal data), the agreement signed, the code and discount for the admin page; the first deal is entered by the operator in M12-T9's registry in dev, then prod after M12-T47.

### M12-T45 Human: tax adviser for commission income
- status: blocked (owner action)
- owner: human
- batch: alone (human)
- depends: M12-T1
- needs: human. The owner asks the tax adviser about commission and listing income (registration, VAT, invoicing, the income from Awin and from roasters) before the first payout.
- acceptance:
  - The answer is noted in the issue and docs/08 (no figures about the owner).

### M12-T46 Human: App Privacy answers and the public wording
- status: blocked (owner action; before the switch is turned on)
- owner: human
- batch: alone (human)
- depends: M12-T2, M12-T4
- needs: human. The owner (offline stream) changes the companion page, the privacy policy and the App Store description to the sentences of M12-T1, and re-checks the App Privacy answers in App Store Connect with the list of M12-T2.
- acceptance:
  - A GitHub issue with the label `human`, ticked; the lead checks `site/` copies in the repo for the same sentences (en and de).

### M12-T47 Human: the switch-on gate
- status: blocked (owner decision; waits for M12-T4, M12-T46, M12-T44 and M12-T16)
- owner: human
- batch: alone (human)
- depends: M12-T4, M12-T16, M12-T44, M12-T46
- needs: human. The owner says yes or no to turning the offers switch on in prod, with at least one signed roaster deal, the lawyer's check done, the public wording live and the phone check passed. A prod deploy and the switch are the owner's decision (CLAUDE.md); the lead does not turn it on alone.
- acceptance:
  - The issue holds the four ticked preconditions and the decision; the switch value is changed through the stage settings by the owner's approved deploy.

### M12-T48 Human: check the early-appeal features on the phone
- status: blocked (owner action; waits for ios-appeal-1, ios-appeal-2, the widget and the lists)
- owner: human
- batch: alone (human)
- depends: M12-T22, M12-T26, M12-T28, M12-T34
- needs: human. One at a time on the phone: "Not enough raters yet" with no count; the trial lists personal features first; the dial-in card after a rated brew; "Beans like yours"; the coffee year and a shared image (no own bag name in it); a freshness reminder; the widget; a list and its "Editorial" tag; the first tutorial free and a locked one.
- acceptance:
  - A GitHub issue with the label `human` holds the checklist; findings become fix tasks.

### M12 owner decisions that remain
- Report decision 3 (direct roaster deals first, Awin second, Amazon not now): the plan assumes yes (Amazon excluded in M12-T1).
- Report decision 4 (which new features are paid; "statistics stay free" final): the lead decides in M12-T17 under ADR 0014 unless the owner changes it; no cost.
- M12-T3 (operator-entered text inside invariant 1), M12-T35 (founders' price), M12-T36 (lifetime: yes or no and price).
- The human gates: lawyer (M12-T4), Awin (M12-T43), roaster deals (M12-T44), tax adviser (M12-T45), App Privacy and wording (M12-T46), switch-on (M12-T47).

### M12 proposed additions (not in the backlog, for the owner or the lead)
- A café or forum pilot (Kaffee-Netz, Home-Barista) to seed first raters: owner's time, no code.
- A neutral "equipment" offer kind (grinders, De'Longhi through Awin): the offer kinds already allow it; the question is only whether it appears on a method or machine screen.
- Showing the card to subscribers who asked to hide it is covered by the setting; a separate "hide for subscribers" is not needed.

## M13 Roaster outreach research

Owner request (2026-12-07, verbatim): "can you prepare a mechanism that will research a list of roasters in Germany with the proposal at a later date?" The mechanism does the research later, on the owner's trigger, and sends nothing: a read-only operator script that lists German roasters into a private file outside the repo, a playbook an agent follows, a one-page proposal template (coupon code deal, first-raters QR code, commissions never change ratings), and a human gate where the owner reviews the list before anyone is contacted.

**Built dark.** Nothing in this milestone contacts anyone. No email, form, message or call is automated; no agent may send anything (a rule in the playbook and a check in the tool: it has no send function and no network call except GET). The list is business contact data and is never committed: it lives outside the repository and the repository refuses it (a check). Only business, not personal, data: a roaster's name, city, shop address on the web, and the URL of a contact page; no person's name, no personal email address, no phone number. Dependencies: the offers ADR (M12-T1) defines the deal the proposal offers; the lawyer check (M12-T4) must be done before any first contact with a roaster (and answers whether first contact by email needs prior consent, UWG section 7; the playbook says first contact by letter, contact form or a personal introduction until then). The research and the review may happen earlier. Source terms: CoffeeDB's terms (updated 2 December 2026, ADR 0067) allow caching for 24 hours, forbid copying the catalogue, and free use is non-commercial; a one-off list of a country's roasters for business outreach may not be covered, so M13-T2 asks first. No secrets in the repository: the CoffeeDB key is read from the environment at run time and never printed or written.

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (design) | M13-T1 | the ADR and the source question |
| alone (human) | M13-T2 | CoffeeDB's answer or the fallback source |
| tooling | M13-T3, T4 | the list script and the list check |
| docs | M13-T5, T6 | the playbook and the proposal template |
| alone (human) | M13-T7 | the owner triggers the research run and reviews the list |

### M13-T1 ADR: the roaster outreach research mechanism
- status: todo
- owner: planner (ADR 0080 at planning time)
- batch: alone (design)
- depends: M12-T1
- implements: owner request of 2026-12-07; ADR 0067 (CoffeeDB terms), ADR 0061; CLAUDE.md invariants 6, 7, 8
- acceptance:
  - The ADR records: the purpose (find German roasters for the coupon-code deal of M12 and the first-raters idea); the data (business data only; the columns of M13-T3; no personal data; a status column); where it lives (a private folder outside the repo, default `~/Documents/cupmark-outreach/`, never committed, never in an issue, a chat or a pull request; the repo check of M13-T4); the sources in order: (1) the CoffeeDB roasters API if CoffeeDB's written answer allows a one-off business use, (2) our own catalogue's roaster list (M8, curated entries), (3) the owner's own list, (4) public pages found by an agent with web search under the playbook; what the agent may do (read public pages, fill columns, never send, never sign up, never fill a contact form, never create an account); what is never done (scraping behind a login, buying lists, emailing, phoning); retention (the file is kept while outreach runs and deleted when it ends; a roaster who says no is marked and not contacted again); and that GDPR applies to any personal data that slips in, so the check rejects it.
  - It lists the owner's open points (M13-T2, M13-T7) with the lead's recommendation.

### M13-T2 Human: CoffeeDB permission for a one-off research read, or the fallback
- status: blocked (owner action; may be answered in issue #242)
- owner: human
- batch: alone (human)
- depends: M13-T1
- needs: human. One question to CoffeeDB (in the existing written exchange, issue #242): may we make a one-off read of the German roasters' public list (name, city, shop url) for the owner's own business outreach and keep it in a private file for the length of that outreach? Without a yes, M13-T3 runs only on source (2) and (3) of the ADR and the agent's research fills the rest; the owner may also say to drop CoffeeDB as a source.
- acceptance:
  - The answer is in the issue and the ADR gets an addendum; M13-T3's default source follows the answer.

### M13-T3 Tool: `scripts/outreach/list-roasters.mjs`
- status: todo
- owner: infra-engineer
- batch: tooling
- depends: M13-T1, M13-T2 (the default source follows the answer)
- implements: ADR from M13-T1; ADR 0067 (the API facts: `GET /v1/roasters`, `country`, `limit` at most 200, `offset` at most 10000, `fields`, the key as a header)
- acceptance:
  - A read-only Node script (no dependency beyond Node's `fetch`, no SDK, no secret in the repo) that lists German roasters (`country=de`) page by page into a CSV outside the repo (`--out`, default `~/Documents/cupmark-outreach/roasters-de.csv`; it refuses an output path inside the repository, tested) with the columns `name`, `city`, `shop_url`, `has_affiliate_page` (empty: filled by the agent), `on_awin_or_network` (empty), `size_hint`, `specialty_focus`, `contact_page_url` (empty unless the source holds a public contact page; business contact only), `source` and `status` (`new`, `researched`, `approved_to_contact`, `contacted`, `declined`, `skip`). Only `GET` is possible (a test: the fetch wrapper throws for any other method); the key comes from the environment (`COFFEEDB_API_KEY`) and is never printed or written; with no key the script says what is missing and exits cleanly.
  - It respects the source's terms in code: it asks only for the fields it needs, pages at the documented limits, backs off on 429 using `Retry-After`, makes at most a stated number of calls per run and stops, keeps no response cache beyond 24 hours (raw pages in a temporary folder that is deleted at the end), a `--dry-run` prints the number of calls and writes nothing.
  - Re-running merges by shop url and never overwrites a row's `status` or the columns the agent or the owner filled (test with a half-filled file); a run summary prints counts only.
  - Node tests with fixture pages (no network): paging, the merge, the dry run, the refused path, GET only, no key. `scripts/outreach/README.md` explains how to run it on the owner's Mac.

### M13-T4 Tool: the outreach list check and the repository guard
- status: todo
- owner: infra-engineer
- batch: tooling
- depends: M13-T3
- implements: ADR from M13-T1
- acceptance:
  - `scripts/outreach/check-list.mjs <file>` validates a private list: the column names are exactly those of M13-T3, `status` is one of the allowed ids, urls are `https`, and no cell holds an email address, a phone number or a name-like personal field (a `mailto:` or `@` fails); it prints the first failing row number only, never the cell content. Node tests with fixtures.
  - `scripts/check-no-outreach-data.sh` fails if a tracked file under the repository matches `*roasters-de*.csv` or `*outreach*.csv`/`.xlsx`, or if `docs/outreach/` holds any file other than the playbook, the proposal template and a README; `.gitignore` lists the private folder name; the script is called from `scripts/local-check.sh` and CI, with a test that a planted file makes it fail.

### M13-T5 Docs: the research playbook
- status: todo
- owner: planner
- batch: docs
- depends: M13-T1, M12-T1
- implements: ADR from M13-T1; the research report sections A and C
- acceptance:
  - `docs/outreach/playbook.md`: how an agent researches the list on request, in steps: (1) read the private file, never copy its content into the repo, an issue or a pull request; (2) for each `new` row open the roaster's own shop and answer the columns: does the shop have an affiliate or partner page (look for "Partner", "Affiliate", "Partnerprogramm" in the footer), does the roaster appear on Awin, Adtraction, Daisycon or another network (public network pages or the roaster's own affiliate page; never sign up), a size hint (one small shop, a few products or a large range) and a specialty focus from the public site, and the url of the contact page; (3) sources: the roaster's own site, the public network listings, the roastmarket and Awin merchant pages; (4) what to skip: chains and supermarket brands, roasters with no shop, closed shops, anyone who refuses partners, personal pages and private persons; (5) the rules: never email, call, fill in a form, sign up or send anything; never record a person's name, email or phone number, only a business contact page; stop and ask when a page asks for a login; mark uncertain cells `unclear` instead of guessing; (6) the output is the private file only, the status moves to `researched`, and the agent reports counts in chat, no names. A short list of the report's rates as context (marked as estimates). The first contact rule (letter, contact form or personal introduction until the lawyer has answered, M12-T4).

### M13-T6 Docs: the one-page proposal template, German and English
- status: todo
- owner: planner
- batch: docs
- depends: M13-T1, M12-T1
- implements: ADR from M12-T1 (the coupon-code deal); the research report section E
- acceptance:
  - `docs/outreach/proposal-template.md` with a plain one-page proposal in German and in English: who Cupmark is (a free app for rating and logging coffee, no ads, no tracking, offers only if the user switches them on, labelled "Anzeige"/"Ad"); the proposal: a visible coupon code in the app for the roaster's coffees (a percentage the roaster sets), the roaster pays a commission or a flat fee per order that used the code (to be agreed; the template leaves the numbers as fields), no cookie, no tracking link, nothing about the customer reaches Cupmark; the first-raters idea: a QR code on the bag opens the coffee page in the app; the independence promise stated plainly: a commission never changes a rating, an aggregate, a ranking or a search result, the roaster's coffees are rated like every other and nobody is rewarded for rating them; what the roaster does not get: user data, individual ratings (averages only after five raters); end date and 14 days' notice; the contact is the owner by business address only. No claim about user numbers; placeholders for the owner's name and address are marked and never filled in the repo.
  - The wording is marked "draft until the lawyer has checked it (M12-T4)".

### M13-T7 Human: trigger the research run and review the list before any contact
- status: blocked (owner action; at a later date, on the owner's request)
- owner: human
- batch: alone (human)
- depends: M13-T3, M13-T4, M13-T5, M13-T6, M12-T4 (for any contact)
- needs: human. When the owner is ready, the owner (1) runs the list script on the Mac (or asks the lead to), (2) asks an agent to follow the playbook on the private file, (3) opens the file and reviews every row: ticks the roasters to approach (`approved_to_contact`), marks the others `skip`, and removes anything that looks personal, (4) decides how and when to make the first contact, after the lawyer's answer and with the signed-off proposal. No sending is automated by anything in the repository; each contact is the owner's own action.
- acceptance:
  - A GitHub issue with the label `human` holds the steps and counts only (no names, no contact data); the private file stays outside the repo; contact starts only after M12-T4 is done.

### M7-T106 iOS: "Roasters near me" places towns the city table does not know
- status: done
- owner: ios-engineer
- batch: alone (bug fix)
- depends: M7-T105
- implements: ADR 0070 addendum of 2026-12-07; owner phone check ("Rheinmünster" and "Emmerich am Rhein" showed no distance)
- acceptance:
  - A town text that misses the table is tried up to its first qualifier word ("am", "an der", "im", ...), accepted only when one place of the country has that name; "Emmerich am Rhein" is placed, an ambiguous "Neustadt im Schwarzwald" is not.
  - Towns still unplaced (at most 20 per opening, own country first) are looked up by the phone in Apple Maps with only the town text and the country; the position never goes with it; answers are cached on the phone only; offline, the roaster stays in the unrecognised group; the list is arranged again when answers arrive.
  - Privacy wording (site en/de, checklist, Sources page en/de) and the ADR addendum say it.
  - Tests: matcher rules with the real table and the real CoffeeDB city strings, arrange with resolved towns, the model with a fake locator (queries carry no position, offline unchanged).

