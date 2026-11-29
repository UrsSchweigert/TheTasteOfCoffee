# 0038 A bag can be marked finished; the shelf scene shows only the current bags

- Status: accepted
- Date: 2026-11-29
- Decided by: lead (ADR 0014); no cloud cost (one boolean in an item that already exists)

## Context

The owner asked (2026-11-29) to tell apart the bags that are on the shelf now from the bags that are not on it any more, to put only the current bags on the shelf scene of the title screen, and to list all bags, current and finished, in the shelf section ("Dein Regal"). Today a shelf entry has a bean, a purchase date, a roast date, a bag size and a price band; there is no state for a finished bag, and the title screen shows every bag on the shelf scene.

## Decision

- **A shelf entry gets a boolean `finished`** (absent or `false` = on the shelf). The user sets it by hand: a switch "Finished" on the bag screen and a swipe action on the cards ("Mark as finished" / "Put back on the shelf"). The app never sets it by itself (no guess from dates or brews).
- **A boolean, not a new vocabulary version:** it is not a pick-list, so contracts/vocabulary does not change and no vocabulary version needs the owner's approval. `contracts/openapi.yaml` gets a minor version with the field on `ShelfEntryValues` (request and response), and the export gets a column `finished`.
- **Where it shows:** the shelf scene (the carousel of bags) shows only bags that are not finished, after the scan tile. The "Dein Regal" list shows every bag: the current ones first, then a second group "Finished" (dimmed, with the same score, chevron and navigation). A finished bag keeps its brews, its averages and its place in the personal statistics; community aggregates are by bean and do not change.
- **Sync:** the field travels in the existing `PUT /shelf/{shelf_entry_id}`; the local store gets a schema version for it (a new optional attribute, default false) and the outbox and conflict rules of ADR 0025 apply unchanged.

## Owner confirmation (2026-11-29)

The finished flag stays a plain boolean. The owner wants no additional markings (no "gifted", no "thrown away").

## Alternatives

- **Automatic (finished after N days since the roast or after no brew for N days):** rejected: a guess that is often wrong (a bag that lasts two months, a bag put aside), and the user could not correct it.
- **A pick-list `shelf_state` (on shelf, finished, gifted, thrown away):** more than the owner asked for; a boolean can grow into a pick-list later with a new vocabulary version.
- **Deleting the entry when a bag is finished:** a shelf entry with brews cannot be deleted (ADR 0012), and the owner wants the finished bags kept.

## Consequences

- Tasks M2-T66 (contract and backend), M2-T67 (app store, sync and API types) and M2-T68 (the screens) in backlog/BACKLOG.md, in that order; the store change is the kind that produced subtle bugs before, so M2-T67 runs on the stronger model.
- Existing entries have no `finished` value and count as on the shelf: no data migration on the server.

## Contract and sync notes (2026-11-29, M2-T66)

- The API returns `finished` as stored: absent stays absent and means false, so a client treats absent as false. A PUT is a full replace, so a client always sends the current value; an older app build that omits it clears the flag when it edits the bag.
- The export writes an explicit `true` or `false` for every shelf entry.

## Store and sync notes (2026-11-29, M2-T67)

- The app always sends `finished` as a boolean, `false` included, in every create and replace, so what it sends and what the server returns are the same value.
- The local store's schema version 5 adds `finished` (default false) to the shelf entry; entries of older stores read as not finished.
- Shelf entry values are compared with an absent `finished` counted as false, in one helper used by the pull and by the adoption match after an unanswered create (ADR 0025). So an entry without the field is not rewritten on every pull, and the entry the app already created is still found. A synced local entry takes a server `true` once; an older build's edit on another device clears the flag on the server, and the app takes that like any other edit made elsewhere.
