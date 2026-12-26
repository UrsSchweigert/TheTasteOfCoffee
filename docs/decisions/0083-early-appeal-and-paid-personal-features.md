# 0083 Early appeal: paid personal features, the honest empty state and the trial order

- Status: accepted (lead, ADR 0014); no owner decision needed, nothing here spends money or changes an invariant. Point (d) (only the first tutorial is free) is superseded by [ADR 0116](0116-one-brew-guide.md) (2026-12-22).
- Date: 2026-12-09
- Decided by: lead (ADR 0014), task M12-T17, on the owner's request of 2026-12-07 and the research report sections D and E (report decision 4: which new features are paid); the owner may change any point
- Note: the backlog says "ADR 0078 at planning time"; 0078 is the coach, so this is 0083.
- 2026-12-10: [ADR 0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md) is one knowing exception to point (c), by the owner's decision: the CoffeeDB paths (free in dev only, off in prod) become paid; saved coffees keep their name.

## Context
At launch the community numbers are empty (ADR 0079: shown from 3 distinct raters) and the paid tier (3.99 EUR a month or 29.99 EUR a year, ADR 0077) is mostly community features. A subscriber in the first weeks would pay for nothing visible. The 30-day trial (ADR 0039, 0046) has to show value from the person's own brews. Docs/03 and docs/08 keep "own statistics, export and sync" free.

## Decision
**(a) The honest empty state.** Wherever a community number would show and the server answers "not enough raters" (below the minimum of ADR 0079, currently 3), the app shows only "Not enough raters yet" beside the person's own rating. Never a count, never "x of 3", no bar that fills, in any language. A count of 1 or 2 hints at who rated. The model of the app has no field for a count (task M12-T18).

**(b) The trial leads with personal features.** The paywall and the trial banner list the personal features first: dial-in assistant, "Beans like yours", the coffee year and trends, freshness reminders; the community features after. A model test pins the order. The paywall is never shown at onboarding or in the logging flow; no change to products, prices or the entitlement logic (M12-T19).
One exception (M12-T29, owner rule: the first tutorial is free): the locked "How to brew" link in the brew form opens the plans, only on the person's own tap, and the form stays as it was.

**(c) Which new features are paid.** Dial-in assistant ("Next time" card), "Beans like yours", the coffee year with the yearly review image, freshness reminders, the home-screen widget, and curated lists (the newest list free, older lists paid). The AI coach of ADR 0078 stays paid as decided there. "Statistics, export and sync stay free" is kept. Nothing free today moves behind the paywall: a free person keeps everything they have.

**(d) The first tutorial is free.** Recommendation: the tutorial (ADR 0082) of the basic method the person uses most often among their brews is free; the others are paid. If the owner prefers all tutorials free, task M12-T29 is dropped and nothing else changes. Open for the owner only as a preference; no cost either way.

**(e) The dial-in rules are a reference file.** `contracts/reference/dialin.v1.json` (M12-T20) maps a rated criterion and a direction to ordered change ids per method. It is bundled with the app, local to the phone, and works from the person's own brews and the reference recipes of ADR 0034. No model call and nothing sent. The phrases for the changes live in the app's string catalogue. The coach (ADR 0078) may only explain the changes this advisor chose.

**(f) "Beans like yours".** It uses catalogue attributes only (origin, process, roast level, flavour notes) from the person's best-rated bags (4 or 5 beans, ADR 0057) and compares them with offered-only catalogue coffees (ADR 0070). No community score is read, so it works at zero raters and never leaks anyone's rating.

**(g) The coffee year.** Months, best bag per method, cost per cup only where the person entered a price. The yearly review is an image made on the phone with no free text and no own bag name or own maker in it (ADR 0058: those never leave the store). Sharing the image is the person's action through the system share sheet.

**(h) Freshness reminders.** Local notifications from the bag's roast date, a closed choice of days; the permission is asked only when the person turns the reminders on. The text is generic (no bag name on a lock screen), and never carries an offer (Apple 2.5.18, ADR 0081).

**(i) The widget.** A read-only snapshot the app writes to an App Group container (days since roast of the open bag, the last brew), not a move of the store. Moving the store into the App Group is the alternative and needs its own ADR (L1: it changes the store and the sync). No offers and no ads in a widget. The App Group needs the owner (M12-T27, a signing capability).

**(j) Curated lists.** An operator list is a title, a short blurb and an ordered set of catalogue coffee ids, marked "Editorial" on screen, never a community score or a ranking. Title and blurb are operator-typed text, response-only; whether that is covered by ADR 0060 is the owner's question in M12-T3 (ADR 0081 point i). Until answered, nothing returns a list's title.

## Invariant checks
1. No free text: every feature uses ids and numbers; list titles are operator text pending M12-T3; the yearly image has no own name or maker.
2. Vocabulary: change ids and offer kinds from contracts; the app hard-codes none.
3. User id: from the token only; the phone-side features send nothing.
4. Aggregates: nothing here lowers or bypasses the minimum of raters (ADR 0079); the empty state hides counts below it; "Beans like yours" reads no score.
5. Pay-per-use: every feature runs on the phone except the lists, which are on-demand items. No fixed-fee resource.
6. Region: unchanged; no new data leaves the phone.
7. No third-party SDK: Swift Charts, WidgetKit and local notifications are Apple system frameworks.
8. No secrets.
9. No existing infrastructure touched.

## Alternatives
- Moving free features behind the paywall to raise conversion: rejected, it breaks the promise of docs/03.
- Showing a rater count to encourage rating: rejected (point a).
- Moving the store to the App Group for the widget: rejected for now (point i).
- A model for the dial-in choice: rejected, rules first (ADR 0078 point 1).

## Consequences
The paywall copy and order change (M12-T19); the tasks M12-T18 to T34 follow this ADR. Revisit after the first trial cohorts: which paid feature is opened most.

## Addendum (2026-12-21): ADR 0111
The number is 5 since ADR 0111 (owner, 2026-12-21).

## Addendum (2026-12-26): how point (j) is built (lead, M12-T31)
- "The newest list" is the one published last (see below for a list with no coffee left). Publishing an unpublished list again makes it the newest and free; changing a published list does not.
- A "published catalogue coffee" is one the catalogue shows to everyone and can name: not rejected, not a draft, not hidden or blocked, and with a published curated entry, a catalogue coffee or an Open Food Facts name. An unverified bean with such a name counts. A curated-only coffee drops out when its entry is unpublished.
- Both app reads answer from a copy that is at most one minute old.
- The free list is the newest published list that still has a coffee to show (app index, list detail and admin view use this one rule). A list whose coffees are all gone is left out of the index, and publishing a list with no coffee to show is refused.
- At most 200 lists, and no delete route: an old list is unpublished or changed.
