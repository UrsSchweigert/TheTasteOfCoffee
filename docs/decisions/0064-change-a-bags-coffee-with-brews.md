# 0064 A bag's coffee can be changed although it has brews

- Status: accepted (server built: M2-T150; dev deploy: M2-T151; app: M2-T152); superseded in part by ADR 0079 (see the dated lines below)
- Date: 2026-12-04
- Decided by: owner for the change itself (2026-12-04: allow it with existing brews, even if that means recalculation); lead (ADR 0014) for everything else
- Changes: the bean lock of D14 (docs/07, ADR 0012). The delete lock stays.
- 2026-12-07: superseded in part by [ADR 0079](0079-minimum-of-3-distinct-raters.md): the minimum number of distinct raters is 3, not 5. The text below is unchanged.

## Context

Since D14, `PUT /shelf/{shelf_entry_id}` answers 409 when `bean_id` would change while brews reference the entry, so a wrong scan that was only noticed after the first brew cannot be corrected. The owner wants "Wrong coffee?" to work with brews: the bag's brews and ratings move to the new coffee, and the community numbers are recalculated.

What the data holds today (`backend/src/repository/`, `contracts/openapi.yaml`):

- A brew in the API names its bag only (`BrewInput.shelf_entry_id`). It has no coffee id, and neither has a recipe. The export is the same: the coffee is on the shelf entry's row.
- The brew **item** also holds an internal `beanId`, a copy of the entry's coffee at the time of the write (ADR 0012). It was added for the stream aggregator, which was never built (ADR 0035).
- The nightly rebuild takes each cup's coffee from the **shelf entry**, not from the brew.
- The only reader of the brew's copy is give-to-get (`hasRatedBrewOfBean`, ADR 0046 point 4).

A DynamoDB transaction holds at most 100 items and a bag has no upper number of brews, so rewriting the copies cannot be atomic.

## Decision

### The server does not move brews

1. **A brew's coffee is its bag's coffee, and nothing else.** Changing a bag's coffee is one write of the shelf entry; every brew and rating of the bag belongs to the new coffee at that moment. No brew item is rewritten, however many there are.
2. **Order of writes: there is one.** `PUT /shelf/{shelf_entry_id}` with the new `bean_id` is the one transaction it is today (the new coffee is in the catalogue and not rejected, the entry is updated, the account tombstone check). The condition on the entry becomes "it exists"; the `brewCount` clause goes. There is no partial failure, no second step, no marker, no job and no new resource. The work does not grow with the number of brews, so it stays far inside the 10 s timeout. A retry sends the same full body and gives the same state.
3. **Give-to-get reads the bags.** "The caller has a rated brew of this coffee" becomes: (a) a strongly consistent Query of the caller's `SHELF#` items for the entries whose `beanId` is the coffee (none: no); then (b) the Query of the caller's `BREW#` items as today, filtered on a rating and on `shelfEntryId` being one of those ids (an `IN` takes at most 100 values: group them, or filter in code), stopping at the first match. Both Queries page to the end. One Query more than today, of the caller's own partition only. The two reads are not atomic; a change between them only affects that one answer.
4. **The brew item's `beanId` is no longer read.** It keeps being written as it is today, so the item schema does not change and an older server build could still read every item after a rollback. It means "the coffee of the bag when this brew was last written", may differ from the entry's coffee, and no code may decide anything from it. A test pins that give-to-get follows the entry.
5. **`brewCount`, the delete lock and the 409 on `DELETE /shelf/{shelf_entry_id}` stay** (ADR 0012). `ShelfEntryBeanLockedError` goes. The rules for the new coffee stay: unknown or rejected is 404, and a bag may keep a coffee that was rejected after it was shelved (M1-T11).
6. **The contract** (`openapi.yaml` 0.18.0): the 409 of `PUT /shelf/{shelf_entry_id}` is removed. No request or response field changes. The user is the token's subject, as before.

### Concurrent and offline writes

7. **A brew write racing the change** stays as ADR 0012 built it: it is conditional on the coffee it read, so one of the two transactions fails, wrote nothing and is retried (up to three attempts in all).
8. **Offline brews cannot carry the old coffee.** A brew sends `shelf_entry_id` only, so a brew logged before the change, on this or another device, and sent after it is stored on the bag and counts for the new coffee. The bag is the physical pack, so this is the intended result. No conflict answer, no client work.
9. **A stale replace of the bag can undo the change.** A `PUT` is a full replace and the last write to reach the server wins (ADR 0025). A second device with an unsent edit of the same bag (finished, order, dates), made before it learned of the change, sends the old `bean_id`, and the coffee goes back, with all brews. Any shelf edit the second device makes before its next pull does this too (a reorder sends a `PUT` for every bag), and nothing tells the person. Accepted for builds that exist today: nothing is lost, the bag shows the coffee after the next pull, and the person can change it again. Until now the 409 refused such a write when the bag had brews. **New builds close the gap (M2-T152, no contract change):** the app marks a shelf operation that changes the coffee; before sending a shelf `PUT` that does not, it reads `GET /shelf/{shelf_entry_id}` and sends the server's `bean_id` if it differs (one extra read per such write).

### How other devices learn it

10. **Through the pull that exists.** `GET /shelf` returns the new `bean_id`; the app fetches a coffee it does not know (`GET /beans/{bean_id}`) and links the bag to it. Brews, their photos and notes hang on the bag, so statistics, "My brews of this coffee", the averages and the brew list follow without any brew changing. `GET /brews` answers the same bytes as before. A bag with an unsent or parked operation keeps its local coffee until that is resolved (then point 9 applies).

### What happens to what belongs to the bag

11. The change is an edit of **the same bag** (same shelf entry), never "add a new bag, remove the old one" (the M2-T110 path, "Scan or describe another bean", changes too: with brews it could not work, and without brews it should behave the same).

| Belongs to the bag | On a change | Why |
| --- | --- | --- |
| Brews, ratings, brew photos, private notes | Stay, and now count for the new coffee | Owner decision; they hang on the bag or the brew |
| Purchase date, roast date, bag size, price band, finished, order | Stay | They describe the pack |
| Own name and own roaster (ADR 0058, device only) | Stay, as already decided in its addendum | Typed by the person for this pack; shown on the screen where the coffee is changed, and can be edited there. A new coffee without name and brand does not force a name: the composed name is shown |
| Own characteristics (`attribute_overrides`, ADR 0052) | Stay; the app keeps sending them | The person's own statement about this pack; each can be removed with "Use the coffee's value"; they never feed an aggregate |
| Own package photo (M2-T129, device only) | Removed, as today; a label photo taken while describing the new coffee becomes the bag's photo | The app cannot know whether the old photo shows the new coffee |
| Label photos already uploaded (ADR 0016) | Stay with the old coffee | They are review records of the coffee they were sent for; the server does not link them to a bag. The operator reviews or rejects them. Unsent ones of a pending coffee that is dropped are dropped, as today |
| Recipes | Unchanged | A recipe has no bag or coffee; reference recipes are bundled per method |
| Taste reference, "days since roast" | Computed again from the new coffee and the unchanged dates and characteristics | Nothing stored |

The old coffee stays in the shared catalogue with its barcode. The change corrects one person's bag, not the catalogue (a wrong barcode entry stays the operator's job).

### Community numbers

12. Nothing is adjusted at the time of the change (ADR 0035). The next successful nightly run rebuilds everything from the shelf entries: the bag's cups count for the new coffee, for their original days, and no longer for the old one, in all aggregates, method items, top recipes and rankings (the price band follows the bag; process, roast level and origin follow the new coffee's operator attributes). The plausibility rules and consent apply as on every run.
13. **The 5-rater rule is unchanged** and applies to each night's items: the old coffee may fall below 5 raters and stop being served (or its items are deleted), the new one may reach 5. Until the run, both show the old numbers (at most the age limit of ADR 0035 if runs fail). Comparing numbers before and after can hint at one person's part, as a consent change or a deletion already can (ADR 0035 point 10).
14. **Give-to-get follows at once**: the rated brews unlock the new coffee and no longer the old one (unless another bag does). A free user could move one rated bag from coffee to coffee to see overall scores; adding a bag with one rated brew already does the same, so nothing is added against it.

### Older app builds

15. They keep "Wrong coffee?" off for a bag with brews, so they do not offer the change. They show a change made elsewhere through the pull (point 10), including the removal of their own package photo, with no update. Two differences: a stale replace now succeeds (point 9), and a bag change on a device that does not yet know of brews logged elsewhere now succeeds where it used to be reverted, without a count being shown. Their 409 handling for a shelf `PUT` is simply no longer reached.

### The app (M2-T152)

16. "Wrong coffee?" works with and without brews. With brews, a confirmation first says how many brews and how many ratings move: the bag's brews on this device that are not removed, and those of them that are rated. Brews logged on another device and not yet pulled move too, so the number is what this device knows. "Remove" stays off with brews, and its reason text no longer says that the coffee cannot be changed.
17. The change is one local write of the bag and one queued update (ADR 0025), offline too; the brew records do not change and queue nothing. A coffee that is still pending (scanned offline, M2-T25) makes the bag's update wait for it; the test must cover an existing bag with brews moved to a pending coffee, and a brew logged while it waits (it is sent at once, belongs to the old coffee on the server until the update lands, and then follows). A refused update (new coffee unknown or rejected: 404, then parked) leaves brews on the bag and is shown by the sync issues screen.
18. The app keeps its 409 revert for a shelf `PUT` (it covers a server that does not have this change yet, or was rolled back).

### Deploy order

19. Server before app: M2-T150, then the dev deploy (M2-T151), then M2-T152; on prod likewise before an app release that offers it. The contract change alone (this task) changes no behaviour: until M2-T150 is deployed the server still answers 409. No infrastructure, IAM, table or data migration change. A rollback of the server after changes were made leaves bags and numbers right; only give-to-get would read the stale brew copies again.

## Alternatives

- **Rewrite the brews' `beanId` in batches** (the entry first, then up to 99 brews per transaction, a marker on the entry until done, resumed by a repeated `PUT`): keeps the copy true, but it can fail half way, needs a marker and a resume path, can pass the 10 s timeout for a large bag, and races brew writes, all to maintain a value that one read replaces.
- **A background job or a stream consumer to move the brews:** a new moving part, and nothing needs it.
- **Move the brews to a new shelf entry:** changes every brew and its count, needs the same batches, and changes ids other devices hold.
- **Keep the 409 unless the request states which coffee it replaces** (an optional field such as `replaces_bean_id`): would stop the stale replace of point 9 and let existing builds revert it by themselves. Not chosen: a request field and a 409 for a rare two-device case, against the existing rule that the last write wins. Revisit if it happens.
- **Clear the characteristics, name and roaster on a change:** throws away what the person typed or picked, which they can remove themselves.

## Consequences

- M2-T150 is small: one condition, one error class, give-to-get, tests (many brews, a concurrent brew write, a repeated request, the rebuild's result, give-to-get before and after) and `backend/README.md`.
- ADR 0012's sentence "a brew can never be stored under the wrong bean" now holds for the entry's coffee; the brew's copy may be old.
- ADR 0052's "only the bean change and the delete stay locked" now means only the delete. ADR 0025's 409 rule for a shelf `PUT` stays in the app as a fallback (point 18).
- The statements of this ADR about the app are requirements for M2-T152, not a description of the current build.

## Addendum, 2026-12-07 (owner, M2-T189)

The control that this ADR describes ("Wrong coffee?" on the bag screen, with the confirmation of point 16 and "Scan or describe another coffee") was removed from the app by the owner. The app no longer offers a change of a bag's coffee. The server's ability (`PUT /shelf/{id}` with a new `bean_id`, brews and ratings moving with the bag) and the store and sync code (`change_bean` outbox operation, `stageCoffeeChange`, the pull of a change made on another device) stay, so queued operations and other devices still work. Moving brews between bags is decided in ADR 0104. A bag with a wrong coffee is fixed by removing it while it has no brews.

The app part (M2-T152) is withdrawn by [ADR 0104](0104-move-brews-between-bags.md); the server part stays. Brews are moved between bags there.
