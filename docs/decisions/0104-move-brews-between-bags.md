# 0104 Brews can be moved from one bag to another

- Status: accepted (the app is built by M2-T192, M2-T193 and M2-T194; the backend is pinned by tests in M2-T191)
- Date: 2026-12-17
- Decided by: owner for the goal (2026-12-07: the "Wrong coffee?" row goes; "find a mechanism that supports the user moving bagless brews"); lead (ADR 0014) for everything else. Task M2-T190.
- Changes: replaces the app part of [ADR 0064](0064-change-a-bags-coffee-with-brews.md) (the "Wrong coffee?" control). Builds on ADR 0012 and ADR 0025.

## Context

The owner removed "Wrong coffee?" from the bag screen (M2-T189). A person who scanned the wrong bag, or who logged brews on a bag that is not the right one, still needs a way out. Moving the brews to the right bag does that, and it needs no new server feature.

A brew names its bag with `shelf_entry_id`. `PUT /brews/{brew_id}` already accepts another `shelf_entry_id`. The server checks that the new bag exists in the caller's own data (404 if not) and moves the brew count from the old bag to the new bag in the same transaction (ADR 0012). So a move is an edit of the brew. There is no new route, no new field and no vocabulary change, so `contracts/` does not change.

In the app, a brew is linked to its bag. A change of that link is saved like any other edit of a brew and sent as one `PUT` (ADR 0025). The pull already re-links a brew to the bag the server names. A bag can be removed only while it has no brews, so a bag whose brews have moved can be removed with what exists. A brew's photos, private notes (ADR 0044) and rating belong to the brew on the phone, not to the bag, so they move with it. The server holds no photos and no notes.

## Decision

1. **One `PUT` per moved brew.** The body is the brew's own body with the target bag's `shelf_entry_id`. Nothing else changes. In particular `vocabulary_version` stays the brew's own: a move never raises it. The app writes only a version it bundles, so a brew stored with a newer version than the app is read-only and cannot be moved.
2. **Several brews are several queued operations.** Each one is safe to send twice. There is no batch route: that would be a contract change for a rare action.
3. **Offline first.** The link to the new bag and the queued operations are saved together in one save on the phone (ADR 0025). No network call is needed to move.
4. **Last write wins, as in ADR 0025.** A move that has not been sent is not undone by a pull. An old edit of the same brew from another device (for example a rating made before that device learned of the move) must not move the brew back. So new builds read `GET /brews/{brew_id}` before they send a brew `PUT` that is not a move, and send the server's `shelf_entry_id` if it differs from the local one (the same idea as the answer of ADR 0064 point 9, one extra read per such write). Older builds can still move a brew back. This is accepted.
5. **The target bag must exist.** If the target bag is still waiting to be created (`pendingCreate`), the move waits for that create. If the server refuses the target or has lost it, the operation is parked and shown on the sync issues screen. The brew stays where the server has it until then.
6. **An empty bag is not removed by itself.** Deleting data is the person's own act. The person removes the bag with the existing "Remove", which now works because the bag has no brews.
7. **Free and paid are the same.** Moving is part of the personal log and needs no entitlement.
8. **Community numbers and give-to-get.** The nightly rebuild takes each cup's coffee from the bag (ADR 0064 point 12). A moved brew therefore counts for the target bag's coffee at the next successful run, for its original day. Nothing is recomputed at the time and no task is needed. If both bags have the same coffee, no aggregate changes. The minimum of 3 distinct raters (ADR 0079) applies to the items as before. Give-to-get reads the bags (ADR 0064 point 3) and follows at once.

## What replaces "Wrong coffee?"

Nothing is put in its place. A wrong coffee is fixed by moving its brews to the right bag, an existing one or a new one made through the add flow, and then removing the empty bag. For a bag without brews: "Remove", then add the right coffee. The owner accepted this on 2026-12-07.

ADR 0064 gets one line: the app part (M2-T152) is withdrawn by this ADR; the server part stays.

## Taps

No step types text.

- All brews of a bag to an existing bag, from the bag screen: "Move brews" (1), "Select all" (2), "Next" (3), the target bag (4), "Move" in the confirmation (5). Tested by M2-T193.
- One brew from the brew's own screen to an existing bag: "Move to another bag" (1), the target bag (2), "Move" in the confirmation (3). Tested by M2-T194.
- To a new bag for the right coffee: the same, but the target step is "New bag" and then the existing add flow (scan or search, about three taps for a catalogue coffee). After it the person lands on the confirmation with the new bag chosen.

## Consequences

- Backend: no code change. M2-T191 adds tests that pin the behaviour (counts, 404 for another user's bag, repeating a request, many brews, delete of the old bag, give-to-get, a race).
- App: M2-T192 (store and sync), M2-T193 and M2-T194 (screens).
- The "Remove" reason text under a disabled Remove on a bag with brews points to "Move brews".
- Open Food Facts, vocabulary, API schemas, privacy and cost: no change. No new resource, so no cost.

## Alternatives not taken

- A batch route that moves many brews in one call: a contract change for a rare action.
- A "Wrong coffee?" that changes the bag's coffee (ADR 0064): withdrawn by the owner on 2026-12-07.
- Removing the old bag automatically when it is empty: deleting is the person's act.
