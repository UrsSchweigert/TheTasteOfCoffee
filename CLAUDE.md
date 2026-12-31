# Cupmark

Coffee bean rating and lookup app for iOS with a serverless AWS backend. Free tier for personal logging, paid tier for aggregated community data.

Read `docs/03-project-brief.md`, `docs/04-specification.md` and `docs/05-system-design.md` before changing anything. They are the source of truth. If code and docs disagree, stop and raise it; do not silently pick one.

## Invariants (never break these)

1. **No free text.** No control in the app accepts typed text. No API field accepts an arbitrary string. Every string field is an id from `contracts/vocabulary/` or a server-generated id. `scripts/check-no-free-text.sh` must pass. The only exceptions are the eleven decided by the owner below, plus the catalogue and curated texts named after them. The full list, with the ADR, limit, direction, contract path, Swift files and visibility of each, is `contracts/free-text-exceptions.json` (the register); if this summary and the register disagree, stop and raise it. A new exception needs an owner decision, an ADR and a register entry in the same change; nothing else changes. The eleven: (1) the feedback message, typed on one screen, sent to one write-only API field with a length limit, never shown to any other user, never in an aggregate; the operator reads it on the admin page (ADR 0043, 0048); (2) private notes in the note editor, paid tier, kept only in the app's local store and never sent to the API, synced or exported (ADR 0044); (3) a person's own bag name and own maker, short single lines, local only, never sent, synced, exported, aggregated, logged or shown to anyone else (ADR 0058); for a bag added from a deal, where the coffee has no name or maker of its own they start as the shop's product name and brand, cut to the same limit (ADR 0124); (4) operator-written text the server sends to the app, a coupon code in a fixed pattern and an editorial list's title and short text, marked in the contract, response only, never typed by a user and never accepted from the app (ADR 0084, 0081); (5) the AI coach's generated answer, written by the model on the server from a request of ids and numbers only (on the brew step route also the typed question of exception ten), response only, at most 600 characters in a fixed answer form, marked as model-generated in the contract, always shown labelled as written by AI, never typed by a user, never accepted from the app (the one case: unchanged, inside the sealed memory of exception ten, which only the server can make and open), never in an aggregate; never kept on the server (ADR 0117 ended the session review of ADR 0078); (6) the name and maker the capture analysis reads off a bag, written by the model on the server, response only, shown read-only on the operator's review card on the admin page, never accepted from any client, never shown to any other user, never in an aggregate, kept at most 30 days (ADR 0088); (7) the tutorial step texts, English and German, written by the operator on the admin page with a length limit, sent to the app in responses only and shown to all users, never typed in the app and never accepted from an app user, with the texts shipped in the app as the seed and the offline fallback (ADR 0082, 0092); (8) a deal's shop name, title, short text and coupon code (fixed pattern) as the merchant wrote them at Awin, read by a daily scan, cut to a length limit set in the contract, response only, shown as plain text to signed-in people on the deals shelves and the Deals list (except subscribers who switched Deals off, ADR 0123), to people who switched offers on in the other offer cards, and to Mokiva Team on the admin page, never typed by anyone here, never accepted from any client, never in an aggregate (ADR 0093, ADR 0121); and, for the bags of the deals shelf, each shown coffee's product name and brand as written in the merchant's Awin product feed, cut to a length limit set in the contract, response only, shown only (except that for a bag the person adds to their shelf from a deal the app keeps that name, brand and picture on the phone, to use where the coffee has none of its own, never sent, synced, exported, uploaded, aggregated or shown to anyone else, ADR 0124), never typed by anyone here, never accepted from any client, never in an aggregate (ADR 0122); (9) the filter string typed on the "Roasters near you" screen, one short line of at most 40 characters, used only to filter the list already on the phone, never stored, restored, sent to any API, logged, put in analytics or exports, and cleared when the screen closes (ADR 0097). (10) the questions a person types at a brew step in "How to brew" (`ios/Cupmark/Coach/BrewQuestionField.swift`, at most three per step: a question and two follow-ups, each one line of 1 to 300 characters, no control characters), sent in the brew step request field `question` to the model only. So that a follow-up is understood, the server returns the step's earlier questions and answers (at most two pairs) to the app as a sealed block it encrypts with a random key of that brew session; the app holds the block in memory, returns it unchanged in the field `memory` and forgets it when the step is left, and can neither read nor make it. The questions are never kept by the server (not stored, logged, put in analytics, counts, exports or crash data) and are never stored by the app; they are in no response except inside that sealed block, and never in an aggregate; only in How to brew (not the Explain card, not the shop ranking, no free chat); the answer is the coach's answer of exception (5), labelled as written by AI, with the fixed form and checks, and must not repeat a question (ADR 0109, owner 2026-12-21; ADR 0115, owner 2026-12-22). (11) the reason a person types after rating a coaching conversation as not helpful (`ios/Cupmark/Coach/CoachRatingReasonField.swift`, 1 to 300 characters, no control characters except newlines, skippable), sent with the rating to the one write-only route `POST /coach/ratings`, never stored on the phone, never sent to a model, never logged, returned only by the person's own CSV export and the admin page, never shown to another user, never in an aggregate or community number; Mokiva Team reads it on the admin page without a user id; the screen says not to type personal or health data; people in local-only mode are asked too and are told it goes to Mokiva Team; rating and reason are deleted after 12 months and with the account (ADR 0117, owner 2026-12-21 and 22). Also in the register, not among the eleven: the curated name and maker that a trusted contributor types in the app and the app sends in `POST /contributions` (ADR 0060, 0069), the one place where text typed by a person reaches the API, which the owner confirms; the published curated text; and the read-only catalogue text of Open Food Facts (ADR 0005) and CoffeeDB (ADR 0053, 0067, 0076), shown as plain text.
2. **Closed vocabulary lives in one place.** `contracts/vocabulary/v<N>/` is the only definition of methods, criteria, notes and ranges. App and backend generate or load from it. Never hard-code a list elsewhere. Never edit a published version; add a new version.
3. **User id comes from the token.** Never from the request body, path or query.
4. **Aggregates need 5 distinct raters** before any endpoint returns them (ADR 0111, which supersedes the number of ADR 0079). One exception, decided by the owner on 2026-12-09 (ADR 0086): the operator-only per-coffee shelf statistics on the admin panel, exact numbers also below 5 people, no user ids or names, a boxplot of days on the shelf, never in the app or any user-facing endpoint; built dark until the lawyer check and the consent text are done.
5. **Pay-per-use only.** No resource with a fixed monthly fee (WAF, NAT gateway, RDS, OpenSearch, ElastiCache, customer-managed KMS keys, Secrets Manager, provisioned concurrency) without an approved ADR.
6. **Region is eu-central-1.** No data leaves the EU. One exception, decided by the owner on 2026-12-08 (ADR 0078): the AI coach's model calls and, by a second decision of the owner on 2026-12-10 (ADR 0088), the capture analysis's model calls may be processed in other EU regions through the EU inference profile (never a global, non-EU profile); resources and stored data stay in eu-central-1; a further exception, decided by the owner on 2026-12-10 (ADR 0094): the one TLS certificate for the companion site's domain may live in us-east-1, because CloudFront can only use one from there (public pages only, no personal data, a certificate is not data; prod only).
7. **No third-party SDKs** for analytics, ads, crash reporting or subscriptions.
8. **No secrets in the repo.** Not in code, tests, fixtures or docs.
9. **Never touch existing infrastructure.** The AWS account is shared with other projects. This repo may only create, change or delete resources that it owns: every resource it creates is named with the `cupmark-` prefix (or `Cupmark` for IAM) and tagged `project=cupmark`. Never read, modify, import, look up for reuse, or delete any other bucket, site, Route 53 zone or record, CloudFront distribution, Lambda, role, table or stack. No new Route 53 hosted zones. No `fromLookup`, `fromBucketName`, `importValue` or `CfnInclude` against resources this repo did not create. The only exception is the shared CDK bootstrap stack, which is used as is and never modified. Owner decision 2026-12-02 (ADR 0054): the lead session on the Mac may use AWS (read, change, `cdk deploy`) for the dev stage of `cupmark-` resources only, with the guardrails of that ADR. A second exception, decided by the owner on 2026-12-10 (ADR 0094 addendum): the owner's project domain for the companion site (registered by the owner in this AWS account; its name is kept out of the repo, except the app's two legal links in `ios/Config/*.xcconfig` (owner, 2026-12-24), and reaches the lead in chat and in the `SITE_DOMAIN` secret) and everything that serves it are part of this project. The lead may read and change that domain's Route 53 hosted zone and records, the certificates for it, and every resource of the companion site and its hosting, in dev and in prod, with the `cupmark-operator` profile inside its guardrails (the owner applies changes to the guardrail policy files). Still reserved to the owner: deleting the zone or the domain, transfers, renewals and payments of the registration, any other zone, record or resource of the account, a second hosted zone, and anything that adds a fixed monthly fee beyond the zone the owner already has.

## Repository layout

```
docs/          product and design documents (source of truth)
docs/decisions ADRs: one file per decision
backlog/       BACKLOG.md: milestones and tasks, the work queue
contracts/     vocabulary JSON and openapi.yaml, shared by app and backend
backend/       TypeScript Lambda handlers, Vitest tests
infra/         AWS CDK app (TypeScript)
ios/           Xcode project, SwiftUI app, XCTest
scripts/       repo checks and operator tools
.claude/       agents, skills and settings for the agent team
```

## How work happens

- The queue is `backlog/BACKLOG.md`. Take the first task whose status is `todo` and whose dependencies are `done`. Run `/next-task` to do that.
- One branch (`task/<id>-<slug>`, named for the first task) and one pull request per batch of up to six related tasks (owner, 2026-11-29: fewer macOS runs; raised from three to six on 2026-12-04, ADR 0063). The UI check of a batch is the smoke set (`scripts/local-check.sh --ui-smoke`, about 25 tests; ADR 0075, owner 2026-12-08), plus the UI tests of what the batch changed. The full UI suite (`scripts/local-check.sh --ui-full`) runs only when the smoke set fails, before every build the owner is told to create, and every night on the Mac (`scripts/nightly/`). Each task keeps its own acceptance criteria, owner agent, tests and backlog status; every task in the batch gets the `reviewer`'s approval; the pull request body lists each task id. Batch only tasks that are unblocked, touch different files or one area, and can be reviewed together (typically iOS tasks that share one macOS run); never batch a task that needs a human decision, spends money or touches a real account, and keep a task that changes the store, sync or the contract on its own. Never commit to `main`.
- The lead session delegates to the specialist agent named in the task, then to `reviewer`. The agent that wrote the code never reviews it.
- Contract first: if a task changes the API or the vocabulary, `contract-keeper` changes `contracts/` first, then the engineers follow.
- Every app PR carries a What's new release entry (`ios/Cupmark/WhatsNew/`). The release number is assigned at merge: pull requests merge in order, and a branch whose number is taken renames its `release`, its `whats_new.rN.*` keys and its L10n accessors together before it merges (`scripts/check-whats-new.mjs` must pass).
- Tests are written with the code. A task without passing tests is not done.
- Update the task status in `backlog/BACKLOG.md` in the same pull request.
- The nightly full UI run is checked: at the start of every session and before telling the owner to create a build, run `scripts/nightly/full-ui-run.sh --status` and read the summary. Report a failure to the owner in plain words and open a GitHub issue for a real failure (label `human` only when the owner must act). A missed night (`!!! NIGHTLY UI RUN MISSED`) is looked into, and replaced by `scripts/local-check.sh --ui-full` before a build. No build is requested while the newest full run failed.

## Definition of done

- Acceptance criteria in the task are met and demonstrated by tests.
- `npm test` passes in `backend/` and `infra/`; `cdk synth` succeeds; where the task touched `ios/`: the unit tests, the UI tests of what it changed and the smoke set pass (`scripts/local-check.sh --ui-smoke`; ADR 0075). The full UI suite is not part of a task's definition of done; it must be green before a build is requested.
- `scripts/check-no-free-text.sh` passes.
- `reviewer` has approved, with no open blocking findings.
- Docs updated if behaviour changed; an ADR added if a decision was made.

## Stop and ask the human

Do not proceed on your own when a task needs any of these. Leave the task `blocked`, say exactly what is needed, and move on to the next unblocked task.

- A product or design decision that is likely to add cloud costs. Every other open decision, including those in `docs/07-open-questions.md`, is taken by the lead on its own recommendation and recorded as an ADR (ADR 0014).
- Anything that spends money or touches a real account: `cdk destroy`, prod deploys, App Store Connect, AWS console changes. Dev-stage AWS work and `cdk deploy` of the dev stage by the Mac lead are allowed under ADR 0054.
- Credentials, keys, certificates, provisioning profiles.
- Deleting data, tables or buckets; force-pushing; rewriting history.
- Adding a dependency with a non-permissive licence, or any SDK that sends data to a third party.
- Changing an invariant above.

## Owner action items (owner, 2026-12-01)

Everything only the owner can do (device checks of a build, accounts and secrets, approvals of a deploy, App Store Connect, lawyer checks, decisions) gets a GitHub issue with the label `human`, created as soon as the item becomes actionable, without waiting to be asked. One issue per item or per device-check batch, with a checklist of what to do and why; link the task and the pull request. Keep them current (tick, comment, close when the owner reports it done) and check the open `human` issues at the start of every session and before every handover, so the owner's list is always in GitHub and not only in chat. Do not duplicate an existing issue.

## Environment notes

- iOS code only builds on macOS with Xcode. On Linux (cloud sessions, default GitHub runners) write and review Swift, but mark the task `needs-mac-verification` instead of `done` until tests have run on a Mac or a macOS runner.
- Backend and infra work anywhere with Node 22.
- Use `npm ci`, never `npm install`, in CI and in agents once a lockfile exists.

## Style

- TypeScript: strict mode, no `any`, zod schemas generated from `contracts/`.
- Swift: SwiftUI, Swift concurrency, no force unwraps, strings only through the localisation catalogue.
- Pull requests that stay reviewable (a batch is at most six tasks; about 2,000 changed lines is a soft goal, not a limit). Plain commit messages that say what changed and why.

## Lead working notes

These are the habits and facts the lead session built up. A new session reads them after the invariants above. The owner is not an expert and writes English or German: talk in plain, short English.

### Standing owner rules

- Say "create a build now" only when there is app code worth testing and the newest full UI run is green. Xcode Cloud also builds every merge to main on its own; that build is not the one the owner is asked to create.
- If a dev deploy waits for approval, the lead approves it (owner, 2026-12-10). Prod deploys of the app and server (`deploy.yml -f stage=prod`) are approved by the owner each time. The companion site upload to prod (`site-prod.yml`) the lead may start and approve itself (owner, 2026-12-10).
- Never use `--admin`, change branch protection or edit `.claude/settings.json` (the owner edits it; the lead may commit the owner's change when asked). If a permission is denied, do not work around it: ask the owner. The owner removed and added several permissions on 2026-12-10: at the start of a session read `.claude/settings.json`, then ask the owner whether the permission lists still match what they want.
- Only the `cupmark-operator` AWS profile. Root only when the owner says so for that action; the owner runs root commands themselves when the classifier refuses.
- Decisions go to the owner one at a time (AskUserQuestion). Agents use the model named in their file under `.claude/agents/`; ask the owner before using Opus where the file says Sonnet, and before using Fable or Haiku. Legal questions go to `docs/design/privacy-lawyer-checklist.md`.
- The app is called Mokiva (owner, 2026-12-13): the name may appear everywhere in the repo, issues and PRs. The companion site's domain still stays out of backlog text, issues and PRs; it may appear in `site/` pages and, for the app's two legal links only, in `ios/Config` (owner, 2026-12-24).

### More notes

The batch flow, the deploy steps, the test notes and the handover facts are in `docs/design/lead-handover-notes.md`; read that page after the invariants at the start of a session. If it disagrees with this file, this file wins.
