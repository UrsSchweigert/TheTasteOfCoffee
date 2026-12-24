# 0117 A coach rating with a typed reason replaces the session review (eleventh exception to invariant 1)

- Status: accepted (owner, 2026-12-21 and 22: the decisions under "Owner decisions"); the wording of invariant 1 in CLAUDE.md is proposed here and was confirmed by the owner on 2026-12-24 (exceptions 5, 10 and 11); built dark, dev only; prod stays off
- Date: 2026-12-24
- Decided by: owner (the points under "Owner decisions"); lead under ADR 0014 (everything under "Design")
- Task: M22-F4, broken into M22-T21 to M22-T37
- Supersedes: ADR [0078](0078-ai-coach-with-claude-haiku.md), addendum of 2026-12-09 section 7 (the session review), its implementation decisions of M15-T19, and point 1 of those of M15-T17
- Read with: ADR 0043 and 0048 (the feedback message, whose shape the reason follows), ADR 0112, 0114, 0115, 0116

## Context

The session review keeps the request and the generated answer of people who opted in, for 30 days. The owner scrapped it on 2026-12-21: instead of the server keeping answers, the person says whether a conversation helped, and why not.

## Owner decisions (2026-12-21 and 22)

1. The coach session review is removed.
2. When a coaching conversation is done, the app asks the person to rate it. For a bad rating it asks why, and the person types the reason.
3. The reason is at most 300 characters and can be skipped.
4. Rating and reason are kept 12 months, then deleted.
5. People in local-only mode are asked too and may type, with a note that it goes to Mokiva Team and never into community numbers.
6. The reason is write-only, never shown to another user, never in an aggregate. Mokiva Team reads it on the admin page. The screen warns not to type personal or health data.
7. This is a new, eleventh free-text exception.

## Design (lead, ADR 0014)

### When a conversation is done

| Surface | Done when | How it asks |
| --- | --- | --- |
| How to brew | the person taps Close or Done, and at least one answer with a text was shown in this visit of the guide (all steps together) | one sheet before the guide closes: "Was the coach helpful?", Helpful, Not helpful, Not now |
| Explain card | the one answer is shown | a row under the answer, no pop-up |
| Shop help | the coach's one text is shown | a row under the text, no pop-up |

A `not_coffee` answer, a failed or a dropped answer does not ask. Nothing asks after the app was ended or a screen was left by the system. Each conversation is asked once; the app remembers this in memory only.

### What is sent

`POST /coach/ratings`, id-only except one field:

| Field | Value |
| --- | --- |
| `surface` | `brew_guide`, `explain` or `shop` (contract enum, as `CoachTopic`) |
| `rating` | `helpful` or `not_helpful` |
| `method` | optional method id of the vocabulary (brew guide and Explain) |
| `vocabulary_version` | as on the other coach routes |
| `reason` | optional, only with `not_helpful`: 1 to 300 code points after trimming, no control characters except newline, the refused characters of the feedback message |

**No answer id and no answer text**, and no question, step, recipe, bag, app version or device id. Not storing answers is the reason for the change: an id would need a stored answer to point at, and the text would bring it back through the app. Price of this choice: Mokiva Team cannot read the answer that was rated; it has the surface, the method, the model and the person's own words.

"Not helpful" opens the sheet with the reason field. One request is sent when the sheet ends: with the reason on Send, without it on Skip or dismissal. "Helpful" sends at once. The app never stores, queues or logs the rating or the reason, so nothing changes in the local store or in sync; if sending fails the screen says so and the person may try again while it is open. The typed text is cleared when the app goes to the background.

### Server

- The user id comes from the token. The item is `USER#<sub>` / `COACH_RATING#<random id>`, listed for the operator through the existing index partition `COACH_RATING#ALL`. It holds the fields above, the model id the coach is set to (added by the server) and the UTC day, no time of day. `expires_at` is the start of that day plus 12 months; reads skip expired items.
- At most 10 ratings per user and UTC day (429). No idempotency key; the app does not retry by itself.
- The route needs a signed-in user, not the paid tier and not the AI-terms answer (a person who just lapsed or withdrew may still rate). It is closed (503, nothing written) unless `/cupmark/<stage>/coach-enabled` is `on`, so prod stays gated with no new switch.
- Never logged, never sent to a model, never read by the nightly job or any aggregate.
- **Export and deletion** as for feedback: the person's own CSV export holds their rows (the reason in the existing `message` column), and account deletion removes them.
- **Admin:** `GET /admin/coach_ratings` behind the operator authorizer, newest day first, paged, read only, no user id, no counts or averages. The page shows the reason as text content only.

### Screen texts

Under the field, shown to everyone: it goes to Mokiva Team; it never goes into community numbers; do not write personal or health data; it is deleted after 12 months. No new AI terms version: the rating has its own notice where it is given (the lawyer confirms).

### The old review

1. The server stops writing records and the admin list is removed first. Existing records are not deleted by anyone: they expire by their own time limit (at most 30 days; table backups up to 35 days more). Deleting data would need the owner.
2. Account deletion and switch-off deletion of records stay until 31 days after that dev deploy, then that code goes (M22-T36). No record was ever written in prod.
3. The app's switches leave onboarding and Settings. `consent.coach_review` stays in the contract as deprecated and ignored (old development builds still send it); the stored app property stays unused, so no store migration. The export column stays.
4. The switch parameter `coach-review-enabled` and its grants are removed.
5. The owner's sample read of answers (M15-T15) uses the evaluation report only. M15-T22 and M15-T34 are superseded.

### Cost

Pay per use only: a few on-demand writes per rating, at most 10 a day per person, one `GetItem` or cached switch read. No new table, index, function or fixed fee. The removal saves writes.

## Invariant checks

1: the eleventh exception, one field, one write-only route. 2: method ids from the vocabulary. 3: user id from the token. 4: no aggregate reads ratings. 5 and 6: existing table in eu-central-1. 7: none. 8: none. 9: own resources only.

## Proposed wording for CLAUDE.md invariant 1 (the lead edits it)

"the ten decided by the owner" becomes "the eleven decided by the owner", "The ten:" becomes "The eleven:", "not among the ten" becomes "not among the eleven". New, after exception ten:

> (11) the reason a person types after rating a coaching conversation as not helpful (`ios/Cupmark/Coach/CoachRatingReasonField.swift`, 1 to 300 characters, no control characters except newlines, skippable), sent with the rating to the one write-only route `POST /coach/ratings`, never stored on the phone, never sent to a model, never logged, returned only by the person's own CSV export and the admin page, never shown to another user, never in an aggregate or community number; Mokiva Team reads it on the admin page without a user id; the screen says not to type personal or health data; people in local-only mode are asked too and are told it goes to Mokiva Team; rating and reason are deleted after 12 months and with the account (ADR 0117, owner 2026-12-21 and 22).

With the removal of the review (M22-T22), in exception five replace "kept on the server only for people who switched on the coach session review (off by default), for at most 30 days, without a user id, readable only on the admin panel (ADR 0078)" with "never kept on the server (ADR 0117 ended the session review of ADR 0078)", and in exception ten delete "the coach session review, ".

## For the lawyer (with M15-T14; prod waits)

- Legal basis for storing the rating and the typed reason (sending as consent, or legitimate interest), and whether the notice at the field is enough.
- Health or other special data typed despite the warning (Art. 9): is warning, length limit and 12 months enough, and must Mokiva Team be able to delete one entry?
- People who declined sharing are asked too: is the note enough for this separate purpose?
- 12 months, and table backups up to 35 days beyond it.
- Access and export: is the CSV export with the reason right and complete?
- App Privacy answers: user content, linked to the account, for improving the app; privacy pages en and de.
- Is a new AI terms version needed?

## Alternatives

- Keep the review next to the rating: the owner scrapped it.
- Send the answer id or text with the rating: keeps or re-imports answers. Not chosen.
- A scale of 1 to 5: more data, no clear meaning of "bad". Not chosen.
- Ask after every answer in How to brew: interrupts the brew. Not chosen.
- Reuse `POST /feedback` with a new topic: stores a timestamp and app version, 1,000 characters, no surface or rating. Not chosen.

## Consequences

One more write-only text field to protect and explain. Weaker quality review than reading answers; the evaluation set stays the check before a switch-on. No prod change until the lawyer's check (M15-T14) and the owner's sign-off (M15-T15).
