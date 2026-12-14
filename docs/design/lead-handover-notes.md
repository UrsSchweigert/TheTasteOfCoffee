<!-- Moved word for word from CLAUDE.md, section "Lead working notes (handover, 2026-12-10)" (M19-T8, 2026-12-14). The text below the line is unchanged, including its headings and its date. -->

---

## Lead working notes (handover, 2026-12-10)

These are the habits and facts the lead session built up. A new session reads them after the invariants above. The owner is not an expert and writes English or German: talk in plain, short English.

### Standing owner rules

- Say "create a build now" only when there is app code worth testing and the newest full UI run is green. Xcode Cloud also builds every merge to main on its own; that build is not the one the owner is asked to create.
- If a dev deploy waits for approval, the lead approves it (owner, 2026-12-10). Prod deploys of the app and server (`deploy.yml -f stage=prod`) are approved by the owner each time. The companion site upload to prod (`site-prod.yml`) the lead may start and approve itself (owner, 2026-12-10).
- Never use `--admin`, change branch protection or edit `.claude/settings.json` (the owner edits it; the lead may commit the owner's change when asked). If a permission is denied, do not work around it: ask the owner. The owner removed and added several permissions on 2026-12-10: at the start of a session read `.claude/settings.json`, then ask the owner whether the permission lists still match what they want.
- Only the `cupmark-operator` AWS profile. Root only when the owner says so for that action; the owner runs root commands themselves when the classifier refuses.
- Decisions go to the owner one at a time (AskUserQuestion). Agents use the model named in their file under `.claude/agents/` (`sonnet` for backend-engineer, infra-engineer, contract-keeper, ios-engineer and planner; `opus` for reviewer); ask the owner before using Opus where the file says Sonnet, and before using Fable or Haiku (owner, 2026-12-14). Legal questions go to `docs/design/privacy-lawyer-checklist.md`.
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
