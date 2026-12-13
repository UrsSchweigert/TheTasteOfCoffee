# Cupmark

Coffee bean rating and lookup app for iOS with a serverless AWS backend. Free tier for personal logging, paid tier for aggregated community data.

Read `docs/03-project-brief.md`, `docs/04-specification.md` and `docs/05-system-design.md` before changing anything. They are the source of truth. If code and docs disagree, stop and raise it; do not silently pick one.

## Invariants (never break these)

1. **No free text.** No control in the app accepts typed text. No API field accepts an arbitrary string. Every string field is an id from `contracts/vocabulary/` or a server-generated id. `scripts/check-no-free-text.sh` must pass. One exception, decided by the owner on 2026-11-30 (ADR 0043): the feedback message, typed on one screen (`ios/Cupmark/Feedback/`), sent to one write-only API field with a length limit, never shown to any other user, never in an aggregate; a second exception (ADR 0044, paid tier): private notes typed in the note editor (`ios/Cupmark/Notes/`), kept only in the app's local store and never sent to the API, synced or exported; a third exception (ADR 0058, free, owner 2026-12-03 and 2026-12-04): a person's own name and own maker (roaster) for a bag, short single lines typed in `ios/Cupmark/BagName/`, kept only in the app's local store and never sent to the API, synced, exported, aggregated, logged or shown to anyone else. a fourth exception (ADR 0084, owner 2026-12-09): operator-written text the server sends to the app, namely a coupon code and an editorial list's title and short text, written by the operator on the server, response only, a fixed pattern for codes, marked in the contract, never typed by a user and never accepted from the app; a fifth exception (ADR 0078, owner 2026-12-09): the AI coach's generated answer text, written by the model on the server from a request of ids and numbers only, response only, at most 600 characters in a fixed answer form, marked as model-generated in the contract, always shown labelled as written by AI, never typed by a user and never accepted from the app, never in an aggregate; kept on the server only for people who switched on the coach session review (off by default), for at most 30 days, without a user id, readable only on the admin panel; a sixth exception (ADR 0088, owner 2026-12-10): the name and maker read off a bag by the capture analysis, written by the model on the server, response only, shown read-only on the operator's review card on the admin page, never accepted from any client, never shown to any other user, never in an aggregate, kept at most 30 days; a seventh exception (ADR 0082 amendment, owner 2026-12-10): the tutorial step texts written by the operator on the admin page, English and German, with a length limit, sent to the app in responses only, shown to all users, never typed in the app and never accepted from an app user, with the texts shipped in the app as the seed and the offline fallback; an eighth exception (ADR 0093, owner 2026-12-10): a curated deal's shop name, title and short text, written by the operator on the admin page, with a length limit, response only, shown to people who switched offers on or opened the Deals list, never typed in the app and never accepted from an app user, never in an aggregate. a ninth exception (ADR 0097, owner 2026-12-13): a filter string typed on the "Roasters near you" screen (`ios/Cupmark/Nearby/NearMeSearchField.swift`, one short line of at most 40 characters), used only to filter the list already on the phone, never stored, restored, sent to any API, logged, put in analytics or exports, and cleared when the screen closes. Nothing else changes.
2. **Closed vocabulary lives in one place.** `contracts/vocabulary/v<N>/` is the only definition of methods, criteria, notes and ranges. App and backend generate or load from it. Never hard-code a list elsewhere. Never edit a published version; add a new version.
3. **User id comes from the token.** Never from the request body, path or query.
4. **Aggregates need 3 distinct raters** before any endpoint returns them. One exception, decided by the owner on 2026-12-09 (ADR 0086): the operator-only per-coffee shelf statistics on the admin panel, exact numbers also below 3 people, no user ids or names, a boxplot of days on the shelf, never in the app or any user-facing endpoint; built dark until the lawyer check and the consent text are done.
5. **Pay-per-use only.** No resource with a fixed monthly fee (WAF, NAT gateway, RDS, OpenSearch, ElastiCache, customer-managed KMS keys, Secrets Manager, provisioned concurrency) without an approved ADR.
6. **Region is eu-central-1.** No data leaves the EU. One exception, decided by the owner on 2026-12-08 (ADR 0078): the AI coach's model calls and, by a second decision of the owner on 2026-12-10 (ADR 0088), the capture analysis's model calls may be processed in other EU regions through the EU inference profile (never a global, non-EU profile); resources and stored data stay in eu-central-1; a further exception, decided by the owner on 2026-12-10 (ADR 0094): the one TLS certificate for the companion site's domain may live in us-east-1, because CloudFront can only use one from there (public pages only, no personal data, a certificate is not data; prod only).
7. **No third-party SDKs** for analytics, ads, crash reporting or subscriptions.
8. **No secrets in the repo.** Not in code, tests, fixtures or docs.
9. **Never touch existing infrastructure.** The AWS account is shared with other projects (for example DerSchweigert). This repo may only create, change or delete resources that it owns: every resource it creates is named with the `cupmark-` prefix (or `Cupmark` for IAM) and tagged `project=cupmark`. Never read, modify, import, look up for reuse, or delete any other bucket, site, Route 53 zone or record, CloudFront distribution, Lambda, role, table or stack. No new Route 53 hosted zones. No `fromLookup`, `fromBucketName`, `importValue` or `CfnInclude` against resources this repo did not create. The only exception is the shared CDK bootstrap stack, which is used as is and never modified. Owner decision 2026-12-02 (ADR 0054): the lead session on the Mac may use AWS (read, change, `cdk deploy`) for the dev stage of `cupmark-` resources only, with the guardrails of that ADR. A second exception, decided by the owner on 2026-12-10 (ADR 0094 addendum): the owner's project domain for the companion site (registered by the owner in this AWS account; its name is kept out of the repo and reaches the lead in chat and in the `SITE_DOMAIN` secret) and everything that serves it are part of this project. The lead may read and change that domain's Route 53 hosted zone and records, the certificates for it, and every resource of the companion site and its hosting, in dev and in prod, with the `cupmark-operator` profile inside its guardrails (the owner applies changes to the guardrail policy files). Still reserved to the owner: deleting the zone or the domain, transfers, renewals and payments of the registration, any other zone, record or resource of the account, a second hosted zone, and anything that adds a fixed monthly fee beyond the zone the owner already has.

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

`backend/`, `infra/` and `ios/` do not exist yet. Milestone M0 creates them.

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

## Lead working notes (handover, 2026-12-10)

These are the habits and facts the lead session built up. A new session reads them after the invariants above. The owner is not an expert and writes English or German: talk in plain, short English.

### Standing owner rules

- Say "create a build now" only when there is app code worth testing and the newest full UI run is green. Xcode Cloud also builds every merge to main on its own; that build is not the one the owner is asked to create.
- If a dev deploy waits for approval, the lead approves it (owner, 2026-12-10). Prod deploys of the app and server (`deploy.yml -f stage=prod`) are approved by the owner each time. The companion site upload to prod (`site-prod.yml`) the lead may start and approve itself (owner, 2026-12-10).
- Never use `--admin`, change branch protection or edit `.claude/settings.json` (the owner edits it; the lead may commit the owner's change when asked). If a permission is denied, do not work around it: ask the owner. The owner removed and added several permissions on 2026-12-10: at the start of a session read `.claude/settings.json`, then ask the owner whether the permission lists still match what they want.
- Only the `cupmark-operator` AWS profile. Root only when the owner says so for that action; the owner runs root commands themselves when the classifier refuses.
- Decisions go to the owner one at a time (AskUserQuestion). Agents run on Opus, never Fable (Haiku only when the owner asks). Legal questions go to `docs/design/privacy-lawyer-checklist.md`.
- The app is called Mokiva (owner, 2026-12-13): the name may appear everywhere in the repo, issues and PRs. The companion site's domain still stays out of backlog text, issues and PRs; it may appear in `site/` pages.

### Flow of a batch

1. Builder agent in its own worktree, then an independent Opus `reviewer` (static), fixes.
2. Merge `origin/main` into the branch, plain push, open the PR with `--body-file` (body ends with the attribution line), then `node scripts/wait-checks.mjs <sha>`.
3. `gh pr merge <n> --squash --match-head-commit <sha> --subject ... --body ...`. The PR often goes BEHIND when others merge: merge main again, push, wait again. If the remote branch has agent commits, `git checkout -B <branch> origin/<branch>` first.
4. After an app batch: run `scripts/local-check.sh --only ios --ui-smoke` on the merged code, mark tasks `needs-mac-verification`, open one `human` issue with the phone checks.
5. Test-only fixes merge directly after green CI. Never `git commit -a` in the main checkout; commit named files. If GitHub's API fails (HTTP 503, GraphQL error), wait and retry; do not give up.

### Deploys

- Server and app: `gh workflow run deploy.yml -f stage=dev|prod`; the gate needs CI success on the tip of main. Approve a waiting run with `gh api -X POST repos/<owner>/<repo>/actions/runs/<id>/pending_deployments -F 'environment_ids[]=<env id>' -f state=approved` (environment ids: dev 28478998021, prod 28567593876).
- Companion site: `gh workflow run site-prod.yml --ref main -f allow_drafts=true` (the pages still carry draft markers, see the open issue about draft pages); dev uses `scripts/deploy/site-sync.sh dev`. Smoke test: `scripts/smoke/site.sh <url>`.
- Prod site: stack `cupmark-prod-core` (CloudFront, bucket, alias records in the owner's Route 53 zone, certificate in us-east-1, ADR 0094). The two ACM validation CNAMEs in the zone must stay.
- Lesson: CloudFront checks the certificate's KMS key with the caller's permissions, so the guardrail policies (`scripts/aws/cupmark-cfn-execution*.json`, applied by the owner with `scripts/aws/apply-guardrails.sh --apply` from a checkout with the current script) allow `kms:DescribeKey` and `kms:CreateGrant` for the ACM key in us-east-1.
- Failed first-create stacks leave retained resources; clean them only with the owner's yes, after checking they are empty.

### Tests and the nightly run

- Smoke set `scripts/local-check.sh --ui-smoke`; full set `--ui-full` (about two hours, 268 tests); the nightly run starts at 02:30 (`scripts/nightly/full-ui-run.sh --status`). Read the status at the start of a session and before any build request. A failure becomes a GitHub issue.
- One UI test: `xcodebuild test-without-building ... -only-testing:CupmarkUITests/<Class>/<test>`. `pgrep -f` can match the lead's own waiter command; check `xcodebuild` elapsed time or the log instead.
- Site tests: `node --test scripts/site.test.mjs scripts/site-sync.test.mjs scripts/site-smoke.test.mjs scripts/repo-domains.test.mjs`. The site list counts and the coming-soon rules are pinned in `scripts/site.test.mjs`; change both together.
- Art tools for the site: `scripts/art-site/` (the image key is in `.env`, never print it).

### Where things stood on 2026-12-10

- Merged: the Home screen batch (M14-T48, M14-T49) with the smoke set passed; the companion site is live on its prod domain with the subscription list, the coach, deals and roaster texts; the bean app icon is the favicon.
- Open: the Home phone checks (GitHub issue 563, needs a build); the rename (M7-T129) and the signature wordmark (M14-T51) as batch `ios-brand-1`; then M14-T50 (faster full UI run).
- Open owner items: the `human` issues (go through them with the owner "later"), the draft site pages, the trademark and other-domain checks, the Awin application, German "du" versus "Sie", the App Store badge, privacy and terms text for ADR 0093 before publication. Special deals are a paid feature; plain deals stay free. The "shopping helper" the owner mentioned has no spec yet; ask what it should do.
- Later: retire the old page on the old site (M18-T12).
