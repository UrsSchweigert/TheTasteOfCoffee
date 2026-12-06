# 0068 A stored bag saves every change at once

- Status: accepted (app: M2-T168)
- Date: 2026-12-05
- Decided by: owner for the change itself (2026-12-05, "add it", to the lead's proposal); ios-engineer for how it is built (ADR 0014)
- Changes: M2-T18 (the bag screen's "Save" for a stored bag), M2-T144 (the swipe refused for unsaved changes), M2-T166 and M2-T167 (the camera button off while another coffee was chosen and not saved; the line "The photo is saved at once").

## Context

On the screen of a stored bag some things were written at once (Finished, the own photo, the own name and roaster, the order on the shelf, the removal) and others waited for "Save" (purchase date, roast date, bag size, price band, the bag's characteristics, another coffee). The owner expected "Save" to save the photo, and a swipe to the next bag was refused while changes were not saved. The owner has real data on the phone and syncs it, so the change must not lose, double or reorder a write, and leaving the screen without a change must write nothing.

What the outbox already does (ADR 0025, M2-T152): an update's body is built from the bag when it is sent; `enqueueEdit` adds no operation while a create, update or `change_bean` of the bag is not sent yet (it carries the new values); an operation on its way (`sentWithoutAnswer`) gets a new update behind it; a parked operation stops the queueing and the bag stays flagged; the engine takes the server's answer onto the bag only when no other operation of it is left (`complete`, `isLast`); the pull leaves a bag with any queued or parked operation as it is; a plain shelf `PUT` reads the server's coffee first (ADR 0064 point 9).

## Decision

1. **No "Save" on a stored bag.** Each control of the bag screen writes its value as it is picked, offline too: one `AccountStore` write that sets the value and queues the update in the same save (`markUpdated`), or, for another coffee, `changeCoffee` (one write, one `change_bean`, ADR 0064). The screen has no unsaved state; the "Save" button is shown only while a bag is added.
2. **A change is made on the stored bag, not on the screen's copy.** `ShelfEntryEditorModel.change(_:)` reads the bag from the store, builds its values (`ShelfEntryDraft(entry)`), changes only the one field the control set, and writes that. So a value that a pull, the engine, the swipe action or another write put on the bag while the screen was open is never written back over with what the screen showed before, even when the screen has not read it yet. After every write, and on every store save notification, the screen reads the bag again (`refresh()` → `take(_:)`), so it always shows the stored values, the coffee included.
3. **No change, no write.** When the changed values equal the stored ones (a picker handing back the same value, "Not set" on a list that holds an unknown id, the same coffee), nothing is saved and nothing queued. Opening and leaving the screen writes nothing.
4. **Several changes in a row** are what the outbox already handles: one queued update carries all of them and is sent with the last values; a change made while an update is on its way queues a second update behind it, and the first answer does not overwrite the bag (not the last operation). The order on the server is the order of the changes. A change of coffee after an unsent update turns it into `change_bean` (ADR 0064), and later changes ride on it.
5. **Failures.** A write the phone cannot save is undone (`AccountStore.write`), the screen says so (`shelf.entry.save_failed`) and shows the stored value again; the next pick tries again. A bag with a parked operation keeps each change on the device and queues nothing more, as every edit did before (ADR 0025); the bag and the sync issues screen still say so.
6. **A value of a newer vocabulary** (a bag size, price band or characteristic picked with a newer version on another device) is kept, with its version, until the person picks another value of that list: a change of another field leaves it as stored. Its control shows it as "Not set", so a tap on that "Not set" is no choice and writes nothing, in every list (bag size, price band, and each characteristic control: the pick lists, the navigation-link pickers, the roast swatches; all are single values). For a characteristic "Use the coffee's value" still removes it on purpose (review of M2-T168; before this task the same tap only changed the draft, now it would have been written and sent at once).
7. **Another coffee** still asks first when brews move with it (ADR 0064 point 16) and is written when a coffee of the list is tapped; Cancel, or going back from the list, writes nothing. Removing the bag or its photo still asks first.
8. **The roast date switch** writes at once on a stored bag, so a roast date switched off there is remembered while the screen is open and comes back when the switch is turned on again (instead of the purchase date). While adding, the switch works as before.
8a. **A bag whose stored purchase date cannot be read** (damaged data) takes no other change until a purchase date is picked: the value springs back and the screen says so (`shelf.entry.needs_purchase_date`).
9. **What stays as it was.** Adding a bag keeps its "Save", and nothing is created before it, also when "Wrong coffee?" scans or describes the new coffee and the flow's Save puts the same bag on it (M2-T152). The own name and roaster keep the "Save" of their sheet: they are typed, and a write per keystroke would be wrong. Finished, the photo, the order and the removal are unchanged.
10. **Removed:** the swipe's refusal and its hint (`bag.swipe_unsaved`), the line "The photo is saved at once" (`bag_photo.saved_at_once`) and the camera button's "save the new coffee first" state (`bag_photo.save_first`).

No contract, backend, store schema or outbox change: the outbox rules above were already there.

## Alternatives

- **Keep the draft and save it when the screen is left or swiped.** Fewer writes, but a pull arriving while the screen is open would be overwritten by the screen's older values, and an app ended in between would lose the changes.
- **Write the whole screen draft on each change.** Simple, but writes back every other field as the screen last read it, which can undo a pulled value or the swipe action's flag.
- **Coalesce writes with a delay (debounce).** Fewer saves while a date picker is turned, but a change could be lost when the app ends within the delay; the outbox already sends one update for many saves.

## Consequences

- More local saves (one per pick), each cheap; the number of requests does not grow, since queued changes share one update.
- With the device online, a pick can go out before the next one; the server then gets one `PUT` per change that was not carried, always ending with the last value. Each plain update reads the server's coffee first (ADR 0064 point 9), so a series of picks online costs a `GET` and a `PUT` each.
- A wrong pick is on the bag at once and is undone by picking again; there is no "discard changes".
