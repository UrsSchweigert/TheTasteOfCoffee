# Community numbers on your own bags, and rankings that are community only (M4-T45)

Owner request of 2026-12-07, adjusted the same day: "put this display and information on my coffees on the title screen, where all my coffees are listed anyway, and use the community rankings for community ratings only". The decision is ADR [0098](../decisions/0098-community-on-your-bags-and-community-only-rankings.md); this note is the spec the follow-up tasks build from (M4-T46 contract, M4-T47 server, M4-T48 app, M12-T18 empty state).

Sources read: `CLAUDE.md`, docs/03, docs/04 F4, docs/05, ADR 0035, 0046, 0047, 0049, 0057, 0058, 0064, 0072, 0079, 0083, 0089, 0093; `contracts/openapi.yaml` (`getBeanCommunity`, `listRankings`, `Community`, `RankingItem`, `ShelfEntry`); `backend/src/repository/aggregate-read.ts` and `aggregate-repository.ts`; `infra/src/routes.ts` and `api.ts`; `ios/Cupmark/Home/HomeCarouselView.swift`, `Community/CommunityState.swift`, `Community/CommunityLoader.swift`, `Explore/ExploreScreen.swift`, `Explore/ExploreNames.swift`; `title-screen-look.md`, `home-element-system.md`, `home-shelf-boards.md`.

## 1. What changed since the task was written

The task (2026-12-07) assumed a list "Your bags" of bag cards on the title screen. Since M14-T20 (ADR 0089, 2026-12-09) the title screen has no bag cards: the person's current bags stand on the **shelf scene** at the top (three per page, `home-bag-tile`), and the full list is one tap away behind "All bags". So "where all my coffees are listed" is now the shelf scene. The community information goes there, as a small tag under each bag. Nothing is added to "All bags" (see owner question 1).

The task also says 5 raters. ADR 0079 made it 3 for every aggregate and every part, and ADR 0111 made it 5. This note uses 5 everywhere.

## 2. The title screen: a community tag under each bag

### What the person sees

Under the shelf scene, before the page arrows and dots, one row of small tags: one tag under each bag of the visible page, as wide as that bag and centred under it, like a price label on a shop shelf. The scan tile has no tag (an empty slot). The tags belong to their bags: they page with the bags, and the tags of another page are hidden like their bags.

A tag is a small `Cream` label with `Espresso` text (13.5:1, the same pair as cream on espresso, one new entry for the tag in `scripts/check-ios-colours.mjs`), corner radius 4 (part of the shelf scene, whose own pieces keep their shapes, `home-element-system.md`), 4 pt padding, the `IconGroup` glyph (inline family) at the start. Font `.caption2` semibold, scaled with Dynamic Type. The row is always two text lines high (reserved), so nothing below moves when the tags fill in, when the page turns, or when a tag needs two lines.

| State (from the server) | Tag shows | Tappable |
| --- | --- | --- |
| `ok` (paid access, 5 or more raters) | `[group] 4.2 (23)`: the community overall, one decimal in the locale's format, and the number of raters in brackets | yes: unfolds the panel (below) |
| `overall_only` (free, a bean the person rated, 5 or more raters: give-to-get, ADR 0046 point 4) | the same `[group] 4.2 (23)` | yes: unfolds the short panel with the upgrade entry |
| `not_enough_ratings` (fewer than 5 raters, paid, or free and rated) | nothing: an empty slot, no sentence, no number, no count, no bar; decided by the owner 2026-12-18 (changes ADR 0083 a for this tag only) | no |
| `locked` (free or expired, a bean the person has not rated) | "Rate it to see" | no |
| `not_available` (numbers too old), offline, a failed read, a bag not synced yet (no server bean id), a local-only test bag (ADR 0091), a bean beyond the 50 of the answer | an empty slot, no error | no |

The person's own score stays where it is, on the bag's label just above the tag (`HomeBagScore`). That is the "own rating beside it" that ADR 0083 (a) asks for. The tag never shows the person's own score, and the bag label never shows the community's.

**When the row is there at all.** The row is drawn when the person has paid access (the cached entitlement, as the trial banner reads it), or has at least one rated, not removed brew of a current bag (from the store). Both are known at the first draw, so the row's place is fixed from the start (M14-T48: no jump). A free person who has rated none of their current bags gets no row: no teaser row on every launch.

**Stars.** The task said "with stars". The app rates in beans (ADR 0057), and a row of beans does not fit a 100 pt tag. The group glyph says "community" and the number says the score. No stars and no beans on the tag.

### The panel that unfolds in place

A tap on an `ok` or `overall_only` tag unfolds one panel under the shelf's page arrows and dots, before Add Brew. One panel at a time: a tap on the same tag closes it, a tap on another tag switches to that bag, turning the page closes it. No screen is pushed. The bag's own tap (opens the bag screen), its long-press and accessibility actions, and Add Brew are unchanged; while the panel is open Add Brew moves down by the panel's height. The open state is kept in memory only and is gone after a restart.

The panel is a kind D card (`Surface`, accent hairline, `HomeColumn.cornerRadius`, column width, `HomeColumn.contentPadding`):

- Paid (`ok`):
  1. A small head: the bag's name (the person's own name first, ADR 0058, on the phone only) and "Community"; "Not verified" when the server says so.
  2. The overall, large, with "from 23 raters" (`explore.raters`).
  3. When the server sent them: "Would buy again: 64 %" and up to three most-picked flavour notes as display chips (the chip look, no button trait).
  4. A nested group "Details" (`NestedGroupHeader`, closed at first) that holds the rest of the bean page, reused from `ExploreBeanScreen`'s sections: criteria with mean and spread, intensities, the method breakdown, top recipes with the method picker and the reference ranges.
  5. The line "Shown when at least 5 people rated. Updated every night." (`explore.min_raters`).
- Free with give-to-get (`overall_only`): items 1, 2 and 5, then the locked outline and its "View plans" entry, as on the bag screen (`coffee_averages.community.upgrade`; ADR 0046 point 4: the prompt shows only where data was just shown). No other part.

The full community read (`GET /beans/{bean_id}/community`) and the first top-recipes read are made when the panel unfolds (paid only) and kept for the session by the existing `CommunityLoader`. A free person's panel needs no extra read.

### Alternatives not chosen

- **A swipe pager of community cards** under the shelf (the task's named alternative): a second carousel right under the first one, with its own position that can disagree with the shelf's page. Two sideways gestures stacked on each other are easy to confuse (the shelf scene already pages by swipe, M2-T123). Rejected.
- **The number on the bag's label** next to the own score: the label is about 40 by 47 pt; two numbers there would be unreadable and easy to mix up (own versus community). Rejected.
- **Community lines on the "All bags" cards** instead of the title screen: not what the owner asked; kept as owner question 1.
- **Pushing the bean page from the tag**: the task decided "unfold in place, no push"; kept.

## 3. Explore: rankings only, community numbers only

- The section "Your coffees" leaves the Explore screen. The screen is the rankings with the facet filter, as today (`listRankings`, one facet, 20 places a page with "Show More").
- Each place becomes a card (kind D look on the Explore screen's marble, `Surface`, accent hairline): the picture on the left, then the rank, the coffee's name, the roaster or maker, and the community overall with the number of raters (`4.2 (23)`, the same format as the tag). A tap opens the existing community page (`ExploreBeanScreen`, one push), because these coffees are mostly not the person's own.
- **Community ratings only.** A ranking shows the community's numbers and nothing else: never the person's own score, no "you rated this" mark, no own-rating badge, also when the coffee is on the person's shelf. The order is the server's. (The person's own ratings count in the community numbers only as one rater among others, and only when they share, ADR 0035.)
- Name and roaster come from the bean the app already reads for the name (`ExploreNames`, `GET /beans/{id}`, the precedence of ADR 0069 point 2). The picture comes from the same bean: the published curated picture, else the server's stored Open Food Facts picture (`GET /catalogue_images/{image_id}`, ADR 0011), else the stock bag art (kraft, black, cream in turn). No CoffeeDB picture on a ranking card (owner question 3; M7-T148 keeps lists free of picture requests to save the daily picture allowance). Low Data Mode: no picture request, the stock bag. Nothing is stored by the app.
- A free or expired person sees the locked state with the paywall entry, as today. They lose nothing: the give-to-get overall of their rated coffees is on the title screen tags and on the bag screen (ADR 0046 point 2: nothing free moves behind the paywall).
- The title screen's community shelf (M7-T127, M14-T54) is unchanged.

## 4. What the contract must provide (M4-T46)

**The key is the bag's `bean_id`** (the catalogue bean of the shelf entry, `ShelfEntryInput.bean_id`). The aggregates are kept per bean (ADR 0035). It is not the CoffeeDB `catalogue_coffee_id`, which is a different id and has no aggregates.

### A new route: `GET /shelf_community`

- `operationId: getShelfCommunity`. **No parameters, no body.** The server takes the beans from the caller's own shelf (the user from the token, invariant 3): the distinct `bean_id`s of the caller's current (not finished) shelf entries, in the shelf's order (position, creation time, id), **at most 50 beans**; the rest are left out. A bean no longer in the catalogue is left out. So no request can ask about another person or about a bean the caller has no bag of.
- Paid and free use the same route; it never answers 403. Errors: 401, 429 (and the shared 5xx).
- Why not inside `GET /shelf`: that is the sync pull of the store (paginated, offline-first, written to SwiftData). Paid, nightly aggregate numbers do not belong in the store or in sync, and a contract change to the shelf would have to be its own store task. A separate read keeps the shelf and sync untouched.
- Path: `/shelf_community`, not `/shelf/community`, so it can never be mistaken for `/shelf/{shelf_entry_id}`.

Response `ShelfCommunity`:

```yaml
ShelfCommunity:
  type: object
  additionalProperties: false
  required: [items]
  properties:
    items:
      type: array
      maxItems: 50
      items: { $ref: ShelfCommunityItem }

ShelfCommunityStatus:          # x-api-enum: shelf_community_status
  enum: [ok, overall_only, not_enough_ratings, not_available, locked]

ShelfCommunityItem:
  type: object
  additionalProperties: false
  required: [bean_id, status]
  properties:
    bean_id:         { $ref: Id }
    status:          { $ref: ShelfCommunityStatus }
    verified:        { type: boolean }                 # ok and overall_only only
    overall:         { $ref: ScoreMean }               # ok and overall_only only (required there)
    raters:          { $ref: RaterTotal }              # ok and overall_only only (required there), minimum 5
    buy_again_share: { $ref: Share }                   # ok only, only when that part has 5 raters
    flavour_notes:                                     # ok only, only when the notes part has 5 raters
      type: array
      maxItems: 3
      uniqueItems: true
      items: { $ref: FlavourNote }                     # most picked first
```

- The statuses mean what they mean for `Community` (ADR 0049), plus `locked`: the caller is free or expired and has no rated, not removed brew of the bean. `locked` is answered whatever the bean holds, so it says nothing about whether data exists (as the 403 of `getBeanCommunity`).
- With `not_enough_ratings`, `not_available` and `locked` the item holds `bean_id` and `status` and nothing else: no count, no "x of 3".
- No user id, no per-rater data, no cup counts, no sums, no spread, no criteria, no method breakdown, no recipes (those stay on `getBeanCommunity` and `getBeanTopRecipes`). Response only; the free-text lint and `findAggregateCounters` must pass.
- Size: at most 50 items of about 200 bytes, so about 10 KB at most.
- Cache: `Cache-Control: private, no-store` (the answer is per person and per entitlement). The app keeps it in memory (section 6).

### Rankings: one optional field

- `RankingItem.raters` (`RaterTotal`, optional, additive): the bean's distinct raters, which the server already reads for each place (`aggregate-repository.readRanking` reads each bean's aggregate). No picture field: the picture comes from the bean (section 3).

API version 0.37.0 (additive). `infra/test/api.test.ts` lists `GET /shelf_community` in `CONTRACT_ONLY` until M4-T47 wires it. Generated types (backend schemas, `ios/Cupmark/Generated/API.swift`) updated.

## 5. What the server must do (M4-T47)

- Handler `getShelfCommunity` in the API function: one `Query` of the caller's shelf entries (the existing repository read), the distinct current beans, the cap of 50.
- **The 5-rater rule stays on the server and only there.** A batch variant `readAggregates` lives in `backend/src/repository/aggregate-read.ts` next to `readAggregate`, so the structural test ("one read path") keeps passing. It reads the `AGG#ALL` items with `BatchGetItem` (at most 100 keys per call, unprocessed keys retried) and applies exactly the rules of `readAggregate` per item: missing or fewer than 5 raters is `not_enough_raters`, too old is `not_available`, each part with its own 3 raters. The bean items (for `verified`, and to leave out a bean that is no longer in the catalogue, as `getBeanCommunity` answers 404 for it) are read in the same `BatchGetItem`: two keys per bean, so 50 beans are one call. The API role already has `dynamodb:BatchGetItem` on the table (`infra/src/api.ts`); no IAM change.
- Free or expired caller: one `Query` of the caller's own brews gives the set of beans with a rated, not removed brew (the rule of `hasRatedBrewOfBean`, the brew's coffee follows its entry, ADR 0064). Beans outside that set are `locked` and **their aggregates are not read** (no extra read, and nothing to leak). Beans inside it get `overall_only` (overall, raters, verified) or `not_enough_ratings` / `not_available`.
- Paid caller: `ok` with overall, raters, verified, and `buy_again_share` and the top three `flavour_notes` when their part has 5 raters (the same ordering as `getBeanCommunity`).
- `listRankings` adds `raters` from the read it already makes.
- Route: one line in `infra/src/routes.ts` (`api('GET', '/shelf_community')`), removed from `CONTRACT_ONLY`. No new function, table, index or role.
- Tests with fake aggregates: 0, 4 and 5 raters; a part at 4 raters is absent; free rated and unrated (unrated is `locked`, its aggregate not read); finished bags left out; two bags of one bean answered once; 51 beans give 50; the user only from the token (a query parameter changes nothing); too old is `not_available`; ranking order unchanged and `raters` present. docs/05 and `backend/README.md` updated.

## 6. Reads, caching and states in the app (M4-T48)

- **One read per title screen opening, kept for the session.** The app calls `GET /shelf_community` when the title screen first appears in a session, and again only when (a) the set of current bags' server bean ids changed (a bag added, finished, put back, synced), or (b) the paid flag of the entitlement changed (a purchase). Never one request per bag. A read that failed in a way that may pass by itself (offline, 429, a server error: the app start sends many reads at once and the server may turn one away) is tried again by the app on its own after 2, 4 and 8 seconds; after that, and after any other failure, a failed read is tried again at the next appearance of the title screen, at most once a minute. The answer is kept in memory for the signed-in account (like `CommunityLoader`) and dropped at sign-out; nothing goes into SwiftData, the outbox, the defaults, a file or the export.
- **Loading:** the tag row's reserved place is empty (no spinner, no skeleton); the tags fade in when the answer arrives (Reduce Motion: no fade).
- **Offline or failed:** empty slots, no error line on the title screen. The rest of the screen works as before.
- The app never decides a threshold. It shows what the server sent. As today (`CommunityState`), a body that breaks the contract (raters under 5, a mean off the 1 to 5 scale) shows nothing for that bag. The app's model has no field for a count below 3.

## 7. Accessibility

- **VoiceOver, one element per tag.** Reading order: each bag, then its tag (the tag follows its bag), then the next bag.
  - `ok` / `overall_only`: a button. Label "Community for <coffee>: 4.2 of 5, from 23 raters" (de: "Community für <Kaffee>: 4,2 von 5, bei 23 Bewertenden"); value "Collapsed" or "Expanded" (the system's expanded state); hint "Shows the community numbers here." (de: "Zeigt die Community-Werte hier an.").
  - `not_enough_ratings`: nothing (an empty slot, hidden from VoiceOver; owner, 2026-12-18).
  - `locked`: static text, "Community for <coffee>: rate it to see what the community thinks".
  - Empty slot: hidden from VoiceOver.
- The panel is a container named "Community for <coffee>"; when it opens, VoiceOver focus moves to its head; when it closes, focus returns to the tag. The display chips are text, not buttons.
- **Dynamic Type:** the tag grows with the text (two reserved lines; at the accessibility sizes the lines have no limit and the row grows; the score and the count may break onto two lines; the text shrinks to 80 % before it wraps). The bags themselves keep the scene's size limit (a fifth of the screen). In the panel the notes chips wrap (`ThemeChipFlow`), the nested group and the bean page sections behave as on the bean page. Ranking cards: at the accessibility sizes the picture shrinks first (to 40 pt), then moves above the text; no text is cut.
- **Targets:** a tappable tag is at least 44 by 44 pt (its content shape extends over the reserved row's height). The slots of two tags never touch (the scene's 40 px gap between bags).
- **Not by colour alone:** the group glyph and the words tell community from own; the own score stays on the bag label.
- Reduce Motion: the panel opens and closes without animation; the tags appear without a fade. Reduce Transparency: no change (the tag is opaque).

## 8. Wording (draft strings, en and de, German with "du")

| Key (proposed) | English | German |
| --- | --- | --- |
| `home.community_tag.value %@ %@` | `%1$@ (%2$@)` (score, raters) | `%1$@ (%2$@)` |
| `home.community_tag.locked` | Rate it to see | Bewerte ihn zuerst |
| `home.community_tag.spoken %@ %@ %@` | Community for %1$@: %2$@, from %3$@ raters | Community für %1$@: %2$@, bei %3$@ Bewertenden |
| `home.community_tag.spoken_not_enough %@` | Community for %@: not enough raters yet | Community für %@: noch zu wenige Bewertende |
| `home.community_tag.spoken_locked %@` | Community for %@: rate it to see what the community thinks | Community für %@: bewerte ihn, dann siehst du, was die Community denkt |
| `home.community_tag.hint` | Shows the community numbers here. | Zeigt die Community-Werte hier an. |
| `home.community_panel.title` | Community | Community |
| `home.community_panel.buy_again %@` | Would buy again: %@ | Würden wieder kaufen: %@ |
| `explore.rank_card.spoken %@ %@ %@ %@ %@` | Rank %1$@, %2$@, %3$@, community %4$@, from %5$@ raters | Platz %1$@, %2$@, %3$@, Community %4$@, bei %5$@ Bewertenden |

Reused: `explore.raters %@` ("from %@ raters" / "von %@ Bewertenden"), `explore.min_raters`, `coffee_averages.community.upgrade`, the "Not verified" string. The German uses "du" (owner, 2026-12-13). The builder may shorten a German line that does not fit the smallest tag at the default size; the meaning must stay.

## 9. Privacy check

- The 5-rater rule is applied by the server, per bean and per part, in `aggregate-read.ts` only. The client never filters by a count and never computes a community number.
- The new route takes nothing from the client: the beans come from the caller's own shelf, the user from the token. It cannot be used to probe a bean the caller has no bag of, or another person.
- A free person learns nothing more than today: for an unrated bean `locked` (like today's 403, whatever the bean holds); for a rated bean the overall and the count (today's give-to-get).
- The server already knows which bags a person has (it stores the shelf), so reading the numbers for them reveals nothing new to the server. No new log line carries bean ids with the user.
- No free text anywhere: ids, numbers, booleans and fixed statuses. The bag's own name (ADR 0058) is drawn on the phone only and never sent.

## 10. Cost (must stay pay-per-use)

- **Per title screen read:** 1 HTTP API request, 1 invocation of the existing API Lambda, 1 `Query` of the caller's shelf entries, 1 `BatchGetItem` of up to 50 beans with two items each, the bean and its aggregate (paid), or of only the rated beans (free), and for a free caller 1 `Query` of their brews. Estimate (not measured): a shelf of 6 bags reads about 10 to 25 read request units; with the request and the Lambda run that is a few US dollars per million screen opens at on-demand prices, and nothing while nobody opens the app. The 50-bean cap bounds the worst case at about 150 units.
- **Fewer requests than the alternative:** one request per screen opening and session instead of one `getBeanCommunity` per bag; the shared stage throttle (`ExploreNames` notes it) is spared.
- Rankings: `raters` costs no extra read. Unfolding a panel costs the existing reads (`getBeanCommunity`, one top-recipes read), kept for the session.
- No new resource: no table, index, function, cache, queue or fixed-fee service. One route on the existing HTTP API. Pictures only from the sources named in section 3, none in Low Data Mode, no CoffeeDB picture requests from lists.

## 11. Order of the follow-up tasks

1. **M4-T46** (contract-keeper, alone): `GET /shelf_community`, `ShelfCommunity`, `ShelfCommunityItem`, `ShelfCommunityStatus`, `RankingItem.raters`; API 0.37.0; generated types; the route in `CONTRACT_ONLY`.
2. **M4-T47** (backend-engineer, with the one route line for infra-engineer, batch `server-community`): the handler, `readAggregates`, the free derivation, `raters` on rankings, the route wired; then the dev deploy (the lead approves).
3. **M4-T48** (ios-engineer, batch `ios-community`, after the dev deploy): the tags, the panel, the Explore cards, "Your coffees" removed; docs/04 F4, `title-screen-look.md` and this note's "as built" line.
4. **M12-T18** (ios-engineer, batch `ios-appeal-1`): the honest empty state everywhere else; the tag already shows the sentence from M4-T48.
5. **M4-T49** (human): the phone check.

## 12. Questions for the owner

1. **Where on the title screen?** The title screen has no bag cards since the home screen diet; the coffees are on the shelf at the top. Recommendation: the small tag under each bag on the shelf (this note). The other choice is a community line on each card of "All bags" (one tap away, more room, but not on the title screen). No cost difference.
2. **Free people, unrated bags:** show "Rate it to see" on the tags of bags they have not rated (only when they have rated at least one current bag), or leave those slots empty? Recommendation: show it; it invites rating, not buying, and gives the give-to-get loop a visible reason. No cost difference.
3. **Pictures on ranking cards:** only the curated and Open Food Facts pictures with a stock bag otherwise (recommended), or also the CoffeeDB pictures? CoffeeDB pictures would add picture requests and server work per card and use the daily picture allowance that M7-T148 protects. Recommendation: not now.

## 13. As built (M4-T48)

- The tag row is part of the shelf scene, under the shelf board: each bag's column holds its tag, so the tag pages, slides and fades with its bag and VoiceOver reads it right after the bag. Its place is reserved (two lines, at least 44 pt, scaled with the text size, twice as high at the accessibility sizes) once the row is drawn at all (paid access from the cached entitlement, or a rated current bag).
- `ShelfCommunityModel` holds the answer and the open panel in memory (`Community/ShelfCommunity.swift`); `ShelfCommunityTag` turns each server status into a tag and refuses a body under 5 raters or off the scale. The panel is `Home/ShelfCommunityPanel.swift`; its "Details" group reuses `ExploreBeanSections`, the parts of the bean page.
- Explore: `ExploreRankCard`; the picture is read through the existing catalogue picture loader (none in Low Data Mode).
- Not as drafted: the card's spoken label is "Rank, coffee and maker, community score, from N raters" (four parts); the focus goes into the panel after a short pause when it opens, and stays on the tag when it closes (the tag is what was tapped).
- Owner decision 2026-12-18 (phone check): on the title screen the tag of a bag with too few raters (the server says `not_enough_ratings`, or a body names fewer than 5) is hidden: no sentence, no number, nothing spoken. The tag row keeps its reserved height, so nothing jumps. "Rate it to see" for an unrated bag is unchanged. The sentence "Not enough raters yet" with the person's own rating beside it still shows on the bag screen, the rating screen, the confirm screen and the bean page of Explore (M12-T18); the strings `home.community_tag.not_enough` and its spoken form were removed.
- Owner finding 2026-12-18 (phone check): the open panel had no visible way to close. The panel now has a "Close" text button in its head (`home-community-close`, at least 44 by 44 pt, spoken "Close"), which makes the same toggle as a second tap on the tag; the tag toggle and the close on a page turn stay. VoiceOver focus is not moved back to the tag yet. UI test: `CommunityTagUITests.testTheCloseButtonFoldsThePanel`.
