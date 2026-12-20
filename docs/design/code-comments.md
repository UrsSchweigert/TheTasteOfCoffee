# Code comments

The rule, agreed in the quality plan of December 2026 (assessment B11, task M19-T49):

**A comment says what is true now and why. The history of a change lives in git and in the ADRs.**

## What a comment holds

- What the code does not show: the reason, the limit, the trap, the contract or invariant it serves.
- The decision behind it, as an ADR number and point ("ADR 0088 point 12"), when a reader needs the full reasoning. The ADR is the place for the story.
- The document or contract it follows (`docs/05-system-design.md`, `contracts/admin.openapi.yaml`).
- A fact that is still true and that the reader would otherwise get wrong, even if it looks like history: "the old `ROASTERS#<offset>#<limit>` items are never read; they expire by their TTL" stays, because it explains why a key is not used.

## What a comment does not hold

- Task ids (`M<n>-T<n>`). The id says when the code was written, not what it does; `git log` and `git blame` find the task from the line, and the backlog finds the task from the id.
- Story: "now", "no longer", "used to", "added in", "the first version", "wired later by", "a follow-up will". If the sentence stops being true when the next task lands, it does not belong in a comment.
- Review notes ("review fix", "as the reviewer asked").
- Names of the people or agents who wrote the code.

A comment about work that is not done yet is allowed only as a `TODO` that names the reason it waits, in words, not by task id. Prefer an issue or a backlog entry.

## How it is checked

`scripts/check-comments.mjs` reads the diff of a change and fails on a NEW task id in a changed comment line (`//`, `/* */`, `/** */`, a `*` continuation line, and `#` in shell scripts). It is diff-based, so the old comments that still carry ids do not fail: only a change that adds an id does. A comment that is re-wrapped or edited with its old id kept passes, because ids removed from the same file cancel ids added. Ids in code, strings and tests' data are not comments and are not looked at.

- CI: the `contracts` job runs it on a pull request against the pull request's base commit (`COMMENT_BASE`); on a push there is nothing to compare.
- Local: `scripts/local-check.sh --only scripts` runs it against the merge base with `origin/main`.
- Scope: `backend/` and `ios/` (not generated files). In Swift the check reads `//`, `///` and `/* */` lines.

## Sweeping old comments

When you touch a comment for another reason, remove its task id and any story, and keep the reason. A sweep of a whole file must change no code. Prove it with `scripts/compare-stripped-sources.mjs`. For TypeScript it scans the file before (a git revision) and after into the leaf tokens of the TypeScript syntax tree, with comments and whitespace left out, and compares the two lists:

```
node scripts/compare-stripped-sources.mjs --base origin/main backend/src/api/router.ts ...
```

Every file must print `same code`. A single changed token, even a changed string, prints `CODE CHANGED` with its place.
