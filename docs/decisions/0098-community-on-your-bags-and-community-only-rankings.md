# 0098 Community numbers on your own bags, and rankings that are community only

- Status: accepted (lead, ADR 0014); three points are open for the owner as preferences (below), none changes cost
- Date: 2026-12-14
- Decided by: lead (ADR 0014), task M4-T45, on the owner's request of 2026-12-07 ("put this display and information on my coffees on the title screen, where all my coffees are listed anyway, and use the community rankings for community ratings only")
- Note: the backlog said "ADR 0074 decides the layout"; 0074 is the design review quick wins, so this is 0098.
- Spec: [`docs/design/community-on-your-bags.md`](../design/community-on-your-bags.md)

## Context

The Explore screen lists "Your coffees" and the rankings as text rows. The owner wants the community numbers on their own coffees on the title screen and the rankings to be about community ratings only. Since ADR 0089 the title screen has no bag cards: the person's current bags stand on the shelf scene, and the full list is behind "All bags". ADR 0079 set the minimum to 3 distinct raters for every aggregate and every part.

## Decision

1. **A community tag under each bag of the title shelf.** One row of small cream labels under the visible page of the shelf scene, one per bag: the community overall and the number of raters (`4.2 (23)`) for paid access or give-to-get; "Not enough raters yet" below 3 raters (ADR 0083 a, no count); "Rate it to see" for a free person's unrated bag; empty when offline, failed, too old or not synced. The own score stays on the bag label above it. The row is drawn only for paid access or a person with a rated current bag, and its height is reserved, so nothing jumps.
2. **The tag unfolds a panel in place.** One at a time, under the shelf's page controls; paid: name, overall, raters, buy-again share and up to three notes, then "Details" with the rest of the bean page (`ExploreBeanScreen`'s sections); free give-to-get: the overall and the locked outline with "View plans". No screen is pushed; the bag's own tap and Add Brew are unchanged.
3. **Explore is rankings only.** "Your coffees" leaves; each place is a card with the picture, rank, name, roaster and the community overall with raters; a tap opens the existing community page. A ranking card never shows the person's own score or any own-rating mark.
4. **One batch read for the shelf.** A new route `GET /shelf_community` with no parameters answers, for the distinct beans of the caller's current shelf entries (at most 50, the user from the token), a status per bean (`ok`, `overall_only`, `not_enough_ratings`, `not_available`, `locked`) and, where allowed, the overall, raters, verified, buy-again share and up to three notes, each part under its own 3-rater rule. Never 403; `locked` for a free person's unrated bean, whatever it holds. `RankingItem` gains an optional `raters`. The app reads once per title screen opening and session, again only when the set of bags or the paid flag changes, and stores nothing.
5. **Pictures on ranking cards** come from the bean the app already reads: the curated picture, else the stored Open Food Facts picture, else the stock bag; none in Low Data Mode; no CoffeeDB picture from a list.

## Invariant checks

1. No free text: ids, numbers, booleans and fixed statuses; the own bag name is drawn on the phone only.
2. Vocabulary: notes are vocabulary ids; the app hard-codes no list.
3. User id from the token; the route takes no parameter, the beans come from the caller's own shelf.
4. 3 distinct raters per bean and per part, applied in `aggregate-read.ts` only; no count below 3 is ever sent or shown.
5. Pay-per-use: one route on the existing API function, on-demand reads; no new resource.
6. Region unchanged. 7. No SDK. 8. No secret. 9. No existing infrastructure touched.

## Alternatives

- A swipe pager of community cards under the shelf: two stacked sideways gestures, easy to confuse. Rejected.
- The community number on the bag label next to the own score: too small, easy to mix up. Rejected.
- The numbers inside `GET /shelf`: that is the store's sync pull; paid nightly numbers do not belong in the store or sync. Rejected.
- One `getBeanCommunity` per bag: one request per bag on every opening, against the shared throttle. Rejected.
- Community lines on the "All bags" cards: kept as owner question 1.

## Open for the owner (preferences, no cost difference except 3)

1. Tags under the shelf's bags (recommended) or community lines on the "All bags" cards.
2. "Rate it to see" on a free person's unrated bags (recommended) or an empty slot.
3. Ranking pictures without CoffeeDB pictures (recommended) or with them (more picture requests and server work, uses the daily picture allowance).

## Consequences

M4-T46 (contract), M4-T47 (server and the route line), M4-T48 (app), M12-T18 (empty state) and M4-T49 (phone check) follow this ADR; their acceptance was adjusted in the backlog on 2026-12-14. A free person keeps everything (give-to-get moves from Explore's own list to the title tags and stays on the bag screen).
