# 0043 Typed feedback (a narrow exception to invariant 1) and placement counters

- Status: accepted (the typed-text exception by the owner, 2026-11-30, in chat: "allow typed text. this does not change the invariant in spirit as the typed text is not shown to other users"); the counter design is the lead's default (ADR 0014), open to the owner's change; superseded in part by ADR 0079 (see the dated lines below)
- Date: 2026-11-30
- Decided by: owner (the exception); agent (lead) for the rest
- 2026-12-07: superseded in part by [ADR 0079](0079-minimum-of-3-distinct-raters.md): the minimum number of distinct raters is 3, not 5. The text below is unchanged.

## Context
The owner asked for (1) a way to see how often placed and affiliate entries (premium roasters and shops, affiliate popular roasts, ADR 0039, docs/08) are shown and tapped, and (2) a way for users to send feedback and wishes from inside the app. Invariant 1 says no control in the app accepts typed text and no API field accepts an arbitrary string. The reason for the invariant is that user text must never reach other users (abuse, moderation, privacy). Feedback written to the operator is not shown to anyone else.

## Decision
### Typed feedback: one exception to invariant 1
- There is exactly one place in the app where text may be typed: the feedback screen (one `TextEditor`, in `ios/Cupmark/Feedback/`), reached from Settings. Everything else stays as invariant 1 says.
- The API has exactly one free-text field: the feedback message, in a request to one write-only route. It has a `maxLength` (at most 1,000 characters) and nothing else in the API gains an arbitrary string. The lint of `contracts/openapi.yaml` allows it only under an explicit marker (`x-free-text: feedback`) and fails if the field is in any response schema or in the CSV export of other users' data.
- The text is write-only for users: no route returns it to any user, it is not in aggregates, rankings, placements or the community numbers, and it is never shown to another user. The owner reads it on the admin page (M4). The user's own CSV export includes the user's feedback (it is their personal data) and account deletion deletes it.
- Each message is stored with the user id from the token (invariant 3), a server timestamp, the app version, a pick-list `topic` (id from the vocabulary: wish, problem, praise, other) and, optionally, a satisfaction score; never a device id. Rate limit: a small number per user per day, enforced by the backend. Retention: the owner decides in the M4 ADR; the default is 12 months, then the message is deleted automatically.
- The text is personal data: the privacy text, the companion page and the App Privacy answers say so before the feature ships (feedback text collected, linked to the account, used for improving the app only), the consent text states that the message is read by the operator, and the screen shows a short notice ("Do not write personal data you do not want me to read"), in en and de.
- Any automated reading of the text by a model (M4: the small on-demand model) runs in eu-central-1 or on a model that sends nothing outside the EU, and its decisions are listed on the admin page (the audit rule of the M4 request).
- `scripts/check-no-free-text.sh` is changed once: it allows the typed-text controls only in the named feedback file, and fails if any other file has one; the API lint allows the marked field only. CLAUDE.md invariant 1 is reworded to name this exception.

### Placement counters (the lead's default, pending the owner's answer)
- The counters are anonymous: per placement id and day, the numbers of times it was shown, tapped and opened in the store or the affiliate link. No user id, no device id and no timestamp finer than the day are stored, so nothing identifies a person and the 5-rater rule does not apply (it is about ratings). The app sends one batched, id-only write (the placement id and an event id from the vocabulary), at most once a day per placement and event.
- One line in the consent text says that taps on placed entries are counted anonymously. No third-party SDK (invariant 7): the app calls the Cupmark API only; affiliate networks' own reports are read by the owner outside the app.
- If the owner wants per-user counts (repeat taps, conversion), that is a new decision with an opt-in and new privacy answers.

## Alternatives
- Pick lists only for feedback: no rule change, but the owner wants wishes in the users' own words.
- A mail link: the text is typed in Mail, but the user's email address reaches the owner.
- Counters per user: more insight, but personal data and an opt-in.

## Consequences
- New tasks (M4, after the planner's pass): contract (the feedback route, the counter route, the vocabulary ids for topics and counter events), backend (write-only routes, rate limit, retention job, export and deletion), infra (no new fixed-cost resource; the tables are on-demand), the iOS feedback screen and the placement event batching, privacy and consent text, and the admin page views for both.
- Costs: a few on-demand writes per user per day; no fixed monthly fee.
- Revisit if the volume of feedback needs moderation, or if the owner wants users to see replies (that would show operator text to users, not user text to users).

## Addendum M4-T28 (2026-12-05): the app's batcher, and the consent it waits for

- `PlacementEventBatcher` (`ios/Cupmark/Placement/`) holds id-only events (placement id, event id); the UTC day of each stays on the device for the once-per-day rule and the 7-day limit and is never sent. One batch of at most 20, oldest first, at most one try per UTC day on the next foreground; a failed batch is kept for the next day; what was sent and accepted today is remembered until the UTC day changes, so the same placement and event is not counted twice on one day; at most a week of full batches (140) is held.
- Decided here: before the consent line of M4-T29 is accepted, nothing is recorded either, not only nothing sent, so no event from before the consent is ever counted. A consent that is declined or withdrawn drops what is held. Until M4-T29 stores the person's choice, the app's answer is "not asked" (`PlacementCountingConsent.app`), so the batcher does nothing in this build.
- Held in one defaults key (`placementEventsHeld`, privacy manifest reason CA92.1), not in the SwiftData store; "Remove local data" and account deletion forget it. No placement surface is built and the batcher is not wired into the app yet: the first placement surface records through it and calls its send on the foreground.

## Addendum (2026-12-09): ADR 0087
ADR 0087 concerns the aggregates consent (and the shelf statistics flag); the consent line of this ADR is unchanged.

## Addendum 2027-01-02: "Mokiva Team" in the feedback notices

The notices on the feedback screen and in Settings now say "Mokiva Team" where they said "the operator of Mokiva", and "you do not want Mokiva Team to read" where they said "you do not want me to read" (German likewise). Where this ADR says "operator" for who reads a message, that is Mokiva Team. Nothing else changed.
