# Proposed CLAUDE.md changes (M19-T8; M19-T20 adds invariant 1)

Status: applied by the lead on 2026-12-14 (changes 1 to 3). CLAUDE.md is edited only by the lead; the moves below were approved by the owner on 2026-12-14 (moving the handover notes to docs and fixing stale lines). The invariants stay exactly as they are; the invariant 1 wording belongs to M19-T20 and is not part of this file yet. Line numbers are those of CLAUDE.md on 2026-12-14.

The current "Lead working notes" section is kept word for word in [lead-handover-notes.md](lead-handover-notes.md).

## 1. Remove a stale line (line 33)

Before:

```
`backend/`, `infra/` and `ios/` do not exist yet. Milestone M0 creates them.
```

After: the line and the blank line after it are deleted. All three folders exist (the layout block above it stays).

## 2. Replace the notes section by a link (lines 81 to 122)

Before: the whole section from `## Lead working notes (handover, 2026-12-10)` to the end of the file.

After:

```
## Lead working notes

The lead's habits, deploy steps and handover facts are in `docs/design/lead-handover-notes.md`. Read that page after the invariants at the start of a session. If it disagrees with this file, this file wins.
```

Note for the lead: the moved section holds standing owner rules that apply to every session (never `--admin`, never edit `.claude/settings.json`, the `cupmark-operator` profile only, the deploy approvals). They stay in force when read from the new page; if you want them to be impossible to miss, keep only the "Standing owner rules" block in CLAUDE.md and link the rest.

## 3. Replace the model rule (line 91, now inside the moved page)

Before (line 91 of CLAUDE.md, and the same line in `docs/design/lead-handover-notes.md`):

```
- Decisions go to the owner one at a time (AskUserQuestion). Agents run on Opus, never Fable (Haiku only when the owner asks). Legal questions go to `docs/design/privacy-lawyer-checklist.md`.
```

After (apply in `docs/design/lead-handover-notes.md`; CLAUDE.md no longer holds the line once change 2 is applied):

```
- Decisions go to the owner one at a time (AskUserQuestion). Agents use the model named in their file under `.claude/agents/` (`sonnet` for backend-engineer, infra-engineer, contract-keeper, ios-engineer and planner; `opus` for reviewer). Ask the owner before using Opus where the file says Sonnet, and before using Fable or Haiku. Legal questions go to `docs/design/privacy-lawyer-checklist.md`.
```

Why: the agent files do not say "Opus for everything", and the owner's new rule (2026-12-14) is default models, ask before Opus or Fable. The old line also conflicts with the memory note "Opus, not Fable"; the lead may want to update that note too (it is outside the repo).

## 4. Other stale statements found in the notes (for the lead to refresh when moving)

- "Where things stood on 2026-12-10" is a dated snapshot; the lead may replace it with the current state or drop it. It is moved as it is.
- "The app is called Mokiva (owner, 2026-12-13)" is current.

## 5. Invariant 1 wording (M19-T20)

Status: exception (8) names who sees the deal texts as ADR 0123 decided (owner yes, 2026-12-30, applied with the deals shelves). It also carries the wording of ADR 0122 point 8 (owner yes, 2026-12-30), applied to CLAUDE.md in the pull request of the deal bags contract. Before that, it got the wording of ADR 0121 point 7 (M12-T77), applied to CLAUDE.md in that pull request (owner yes, 2026-12-29). The rest is applied (owner yes, 2026-12-14, including the sentence that names the curated name and maker and the catalogue texts). The lead applied it to CLAUDE.md in the pull request of M19-T20. The text below follows CLAUDE.md: exceptions (5) and (10) carry the wording of ADR 0115 (owner yes, 2026-12-22), with the screen name "How to brew" (owner, 2026-12-23), and the rewording of ADR 0117 that ends the session review (owner yes, 2026-12-24; the lead applies it to CLAUDE.md with M22-T22). Exception (11), the coach rating reason of ADR 0117 (owner yes, 2026-12-24), and "eleven" are applied by the lead with M22-T25.

Why: invariant 1 has grown to one paragraph of nine owner-decided exceptions. The list now lives in one checked place, `contracts/free-text-exceptions.json` (M19-T19), and `scripts/check-no-free-text.sh` reads the allowed Swift files from it (M19-T20). The register also lists text the prose never named: the curated name and maker that a trusted contributor types and the app sends in `POST /contributions` (ADR 0060, 0069; the one place where text typed by a person reaches the API, accepted since contract 0.23.0), the published curated text, and the catalogue text of Open Food Facts (ADR 0005) and CoffeeDB (ADR 0053, 0067, 0076). The proposal says this openly, keeps the conditions of each exception (they are also in each register entry's `limit.note` and `visible_to`), and says which statement wins. `scripts/check-no-free-text.test.mjs` compares the ADR numbers of the current invariant 1 and of the whole register with this section. The owner is asked to confirm the sentence about the curated name and maker.

Before: the whole current text of invariant 1 in CLAUDE.md (item 1 of "Invariants"), not repeated here.

After (exact text, replaces item 1):

```
1. **No free text.** No control in the app accepts typed text. No API field accepts an arbitrary string. Every string field is an id from `contracts/vocabulary/` or a server-generated id. `scripts/check-no-free-text.sh` must pass. The only exceptions are the eleven decided by the owner below, plus the catalogue and curated texts named after them. The full list, with the ADR, limit, direction, contract path, Swift files and visibility of each, is `contracts/free-text-exceptions.json` (the register); if this summary and the register disagree, stop and raise it. A new exception needs an owner decision, an ADR and a register entry in the same change; nothing else changes. The eleven: (1) the feedback message, typed on one screen, sent to one write-only API field with a length limit, never shown to any other user, never in an aggregate; the operator reads it on the admin page (ADR 0043, 0048); (2) private notes in the note editor, paid tier, kept only in the app's local store and never sent to the API, synced or exported (ADR 0044); (3) a person's own bag name and own maker, short single lines, local only, never sent, synced, exported, aggregated, logged or shown to anyone else (ADR 0058); for a bag added from a deal, where the coffee has no name or maker of its own they start as the shop's product name and brand, cut to the same limit (ADR 0124); (4) operator-written text the server sends to the app, a coupon code in a fixed pattern and an editorial list's title and short text, marked in the contract, response only, never typed by a user and never accepted from the app (ADR 0084, 0081); (5) the AI coach's generated answer, written by the model on the server from a request of ids and numbers only (on the brew step route also the typed question of exception ten), response only, at most 600 characters in a fixed answer form, marked as model-generated in the contract, always shown labelled as written by AI, never typed by a user, never accepted from the app (the one case: unchanged, inside the sealed memory of exception ten, which only the server can make and open), never in an aggregate; never kept on the server (ADR 0117 ended the session review of ADR 0078); (6) the name and maker the capture analysis reads off a bag, written by the model on the server, response only, shown read-only on the operator's review card on the admin page, never accepted from any client, never shown to any other user, never in an aggregate, kept at most 30 days (ADR 0088); (7) the tutorial step texts, English and German, written by the operator on the admin page with a length limit, sent to the app in responses only and shown to all users, never typed in the app and never accepted from an app user, with the texts shipped in the app as the seed and the offline fallback (ADR 0082, 0092); (8) a deal's shop name, title, short text and coupon code (fixed pattern) as the merchant wrote them at Awin, read by a daily scan, cut to a length limit set in the contract, response only, shown as plain text to signed-in people on the deals shelves and the Deals list (except subscribers who switched Deals off, ADR 0123), to people who switched offers on in the other offer cards, and to Mokiva Team on the admin page, never typed by anyone here, never accepted from any client, never in an aggregate (ADR 0093, ADR 0121); and, for the bags of the deals shelf, each shown coffee's product name and brand as written in the merchant's Awin product feed, cut to a length limit set in the contract, response only, shown only (except that for a bag the person adds to their shelf from a deal the app keeps that name, brand and picture on the phone, to use where the coffee has none of its own, never sent, synced, exported, uploaded, aggregated or shown to anyone else, ADR 0124), never typed by anyone here, never accepted from any client, never in an aggregate (ADR 0122); (9) the filter string typed on the "Roasters near you" screen, one short line of at most 40 characters, used only to filter the list already on the phone, never stored, restored, sent to any API, logged, put in analytics or exports, and cleared when the screen closes (ADR 0097). (10) the questions a person types at a brew step in "How to brew" (`ios/Cupmark/Coach/BrewQuestionField.swift`, at most three per step: a question and two follow-ups, each one line of 1 to 300 characters, no control characters), sent in the brew step request field `question` to the model only. So that a follow-up is understood, the server returns the step's earlier questions and answers (at most two pairs) to the app as a sealed block it encrypts with a random key of that brew session; the app holds the block in memory, returns it unchanged in the field `memory` and forgets it when the step is left, and can neither read nor make it. The questions are never kept by the server (not stored, logged, put in analytics, counts, exports or crash data) and are never stored by the app; they are in no response except inside that sealed block, and never in an aggregate; only in How to brew (not the Explain card, not the shop ranking, no free chat); the answer is the coach's answer of exception (5), labelled as written by AI, with the fixed form and checks, and must not repeat a question (ADR 0109, owner 2026-12-21; ADR 0115, owner 2026-12-22). (11) the reason a person types after rating a coaching conversation as not helpful (`ios/Cupmark/Coach/CoachRatingReasonField.swift`, 1 to 300 characters, no control characters except newlines, skippable), sent with the rating to the one write-only route `POST /coach/ratings`, never stored on the phone, never sent to a model, never logged, returned only by the person's own CSV export and the admin page, never shown to another user, never in an aggregate or community number; Mokiva Team reads it on the admin page without a user id; the screen says not to type personal or health data; people in local-only mode are asked too and are told it goes to Mokiva Team; rating and reason are deleted after 12 months and with the account (ADR 0117, owner 2026-12-21 and 22). Also in the register, not among the eleven: the curated name and maker that a trusted contributor types in the app and the app sends in `POST /contributions` (ADR 0060, 0069), the one place where text typed by a person reaches the API, which the owner confirms; the published curated text; and the read-only catalogue text of Open Food Facts (ADR 0005) and CoffeeDB (ADR 0053, 0067, 0076), shown as plain text.
```



## 6. No other project's name in invariant 9 (M19-T32)

Status: applied (owner yes, 2026-12-15). Names of other projects are kept out of the repo: `scripts/repo-domains.test.mjs` fails on a listed name in any tracked file outside `docs/`, `backlog/` and `.github/`. The list is `docs/design/other-project-names.sha256` (hashes only). CLAUDE.md names one project in invariant 9.

Change, first sentence of invariant 9:

- Before: `The AWS account is shared with other projects (for example <the named project>).`
- After: `The AWS account is shared with other projects.`

When this is applied, remove `KNOWN_UNTIL_CLAUDE_MD` from `scripts/repo-domains.test.mjs`, so CLAUDE.md is scanned too.
