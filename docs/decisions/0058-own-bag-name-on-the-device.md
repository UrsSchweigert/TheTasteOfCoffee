# 0058 A person can give a bag their own name, kept on the phone only

- Date: 2026-12-03
- Status: accepted
- Decided by: owner

## Context
A scanned or catalogued name can be wrong or unhelpful, and invariant 1 allows typed text only for feedback and private notes. The owner asked to edit a package's name.

## Decision
A third exception to invariant 1: the person's own name for a bag, typed in one place, kept only in the app's local store, never sent to the API, synced, exported, aggregated or shown to anyone else. Free for everyone. The shared catalogue and its names do not change (ADR 0006). Nothing else changes.

## Alternatives
A synced name (the API would accept an arbitrary string: not chosen). No renaming (the earlier state).

## Consequences
The name is lost on reinstall and does not appear on a second device. `CLAUDE.md` and the no-free-text check change with the implementation (M2-T128).

## Addendum 2026-12-04: the person's own roaster too (owner, relayed by the lead session)

The owner extended the decision: the person can also type their own maker (roaster) for a bag. It follows the name's rules: free, a short single line with a length limit, edited and cleared by the person, kept only in the app's local store, never sent, synced, exported, aggregated, logged or shown to others, and removed in the same cases. It is never required. Where a maker is shown, the person's own wins over the catalogue's; the catalogue's stays visible on the bag screen. Both fields are edited from the bag screen, next to the photo and the name. The third exception to invariant 1 is therefore "the person's own name and maker for a bag". This replaces "the person's own name for a bag, typed in one place" above.

## Addendum 2026-12-04: how M2-T128 does it (agent, ADR 0014; the owner should confirm on the phone)

- **Store.** One new entity `OwnBagText` (`localID`, `shelfEntryLocalID`, `name?`, `maker?`), local schema version 9, one lightweight stage. No model that sync reads changes, and the record is not a synced model, so it cannot enter the outbox. A record exists only while one value is set.
- **Limits.** 40 characters each (what the person sees as characters), one line: line breaks and control characters become spaces, the ends are trimmed. A longer text is refused, never cut.
- **Where typed.** One `TextField` in `ios/Cupmark/BagName/BagNameField.swift`, the only file of that directory the check script allows (no `TextEditor` there).
- **Maker of the catalogue.** The Open Food Facts brand. Where a bean has a brand and no name, the brand is the title, and the own maker takes that place.
- **Required name.** Asked in the add flow whenever the bean has neither a name nor a brand: a described bean, a barcode not answered yet (offline), an Open Food Facts hit without both. The roaster is not asked there. A bag of this kind that has a name can have it changed, not removed; one without (added before, or seen on another device) shows the composed name and is not blocked.
- **Another bean.** A bag put on another bean keeps its own name and roaster (the package photo, by contrast, goes). The person sees them on the screen where they change the bean and can clear them. Scanning a different bean (M2-T110) is different: it saves a new bag and removes the old one, so the old bag's own name and roaster go with it (to be looked at again with M2-T152).
- **Removal.** Every path that takes the bag off the device removes them in the same save, as for the notes (also while the removal waits for the server).
- **Not shown.** The statistics screen's "best bean" and the list of beans for "Different Bean" name beans, not bags, and keep the catalogue's text.
- **Backup.** The values are in the app's store, so they follow the device backup like the rest of it; a reinstall without a backup loses them.
- **Privacy.** App Privacy answers stay "not collected" for them; the privacy manifest needs no change; the companion pages say it in en and de.
