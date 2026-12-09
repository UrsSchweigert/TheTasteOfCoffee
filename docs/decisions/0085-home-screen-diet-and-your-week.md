# 0085 The home screen diet and "Your week"

- Status: accepted (lead, ADR 0014); no cost, no invariant changed
- Date: 2026-12-09
- Decided by: lead (ADR 0014), task M14-T19, on the owner's answers of 2026-12-07 (design review N2 and N3) and the owner's request of 2026-12-08 (ADR 0070, addendum: the roaster strip stays on the home screen, no Explore section)

## Context
The home screen grew to eleven blocks: the shelf, Add Brew, the nearby strips, "New today", "Community", the whole list of bags with its finished group, the last photos and several explanatory notes. The design review (N2, N3) found that Statistics, the one screen that shows a person what their brewing adds up to, sits two taps deep in Settings, while a long list of bags sits in the way of everything below it. The owner said yes on 2026-12-07 to a shorter home screen with a fixed order and a "Your week" card. On 2026-12-08 the owner asked for the roaster strip to stay on the home screen with no Explore section (ADR 0070, addendum); that request wins over the part of the 2026-12-07 decision that moved the strips into an Explore card. The owner's 2026-12-08 wish for "Community" as a section of its own stays too.

## Decision
1. **The fixed order** (a person with at least one bag or brew), top to bottom:
   1. the shelf scene;
   2. Add Brew (with the Brew Shot pill while a brew is recent);
   3. **"Your week"** (new, point 3);
   4. "Roasters near you" with "More Artisans" and the globe (ADR 0070 addendum; unchanged inside);
   5. "Highlight of the day" (ADR 0073, renamed by M7-T137);
   6. "Community" (ADR 0070 addendum point 7; unchanged inside);
   7. one row "Your Brew Shots" that opens the Gallery;
   8. one row "All bags" that opens the full list of bags.
   Sync notes, bags to check and the trial banner stay above the shelf whenever there is something to say. The first-run home screen (M14-T13) is unchanged: the invitation and "Highlight of the day" only.
2. **What moves where.** The list of bags with its finished sub-group leaves the home screen and is one tap behind "All bags" (a pushed screen, "All bags"): current bags first, then "Finished" as before, with the same rows, the Repeat icon, the swipe actions and the same identifiers. The grid of last Brew Shots leaves; the row "Your Brew Shots" opens the Gallery (which opens the viewer), so a photo is two taps from the home screen instead of one. The nearby strips stay where they are (point 1). There is no Explore card: the 2026-12-07 plan for one is dropped by the owner's request of 2026-12-08. The rankings stay in "Community". Nothing is removed that has no way in: every old destination is reachable (test).
3. **"Your week".** A card of three numbers from the person's own brews of the last seven days (a rolling window ending now, so it needs no calendar or locale rule): the number of brews, the average Overall score of those that have one (shown in the rating scale of the app, ADR 0057, one decimal), and the most used flavour note (ties go to the first in vocabulary order; the label comes from the vocabulary). The numbers are computed on the phone from the local store; nothing is sent, stored or aggregated, so the 3-rater rule (ADR 0079) does not apply. With no brew in the window the card is an invitation ("No brews this week yet. Start one."), not zeros. A tap anywhere on the card opens Statistics. The card is free: statistics stay free (ADR 0083 c).
4. **Statistics in one tap.** The Statistics row leaves Settings (M14-T22 builds Settings without it); the card is the way in, and the card is shown whenever the home screen is not first-run, also with an empty week, so Statistics is always one tap away once there is a bag or brew.
5. **Tap counts.** Statistics: 2 before (gear, Statistics), 1 after. Rankings: unchanged, in "Community" (no longer behind a long scroll, since the list of bags above it is gone). All bags: 1. Add Brew repeat from the shelf: 4, unchanged (Add Brew, Save, last rating, Save). Repeat from the list: 5 before (unfold, Repeat, Save, last rating, Save), 5 after (All bags, Repeat, Save, last rating, Save). A bag's screen from the list: 2 (All bags, the row); from the shelf scene: 1. A Brew Shot photo: 1 before, 2 after (Your Brew Shots, the photo). The Gallery: 1 before and after.
6. **No store, sync or contract change.** The card reads brews already on the phone.

## Invariant checks
1. No free text: cards, rows and links only.
2. Vocabulary: the top note's label and the scale come from the bundled vocabulary and rating scale; no list in Swift source.
3. User id: nothing changes.
4. Aggregates: the card is the person's own numbers and is never sent.
5. Pay-per-use: no resource.
6. Region: nothing changes.
7. No third-party SDK.
8. No secrets.
9. No existing infrastructure touched.

## Alternatives
- The 2026-12-07 plan (one Explore card with near me, all roasters and rankings): dropped by the owner's request of 2026-12-08.
- Keep the list of bags on the home screen, collapsed: it is the long block the review found; the collapsed header still has to be scrolled to.
- A calendar week for "Your week": needs a first-weekday rule per locale and gives an empty card on Mondays; a rolling window is stable.
- Show zeros for an empty week: reads as a reproach; an invitation reads as help.

## Consequences
The home screen is shorter by the bags and the photo grid. UI tests that expanded "Your bags" on the home screen open "All bags" instead. M14-T27 (bottom bar) later decides what the home keeps once the bar exists.
