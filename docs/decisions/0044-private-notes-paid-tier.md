# 0044 Private notes on recipes, brews and places (paid tier, on the device only)

- Status: accepted (the owner's request and decision of 2026-11-30: users may type notes for themselves; they are not shared with anyone and stay on the local machine)
- Date: 2026-11-30
- Decided by: owner (the feature and the second exception to invariant 1); agent (lead) for the details below

## Context
After the feedback exception (ADR 0043) the owner asked for a paid-tier feature: users type notes of their own on a recipe, a brew or a location. The notes are for the user only: not shared, not sent to Cupmark, kept on the device. Invariant 1 forbids a control that accepts typed text; the owner has decided that text that never leaves the device and is never shown to anyone else does not break the invariant's purpose.

## Decision
- **What:** a private note (plain text, at most 2,000 characters) can be attached to one recipe, one brew or one place. A recipe, a brew and a place each have at most one note. "Place" means a roaster or coffee shop from the nearby list (M2-T73) or one the user has put on a list; only an identifier the system allows to be stored for a place is kept with the note (Apple's `MKMapItem.Identifier`), never the place's name, address or other map data (Apple's terms, M2-T73). The owner confirmed on 2026-11-30 that "location" means a roaster or coffee shop.
- **Where:** only in the app's local store (a new schema version, a model that has no sync field). It is never sent to the API, never in the sync outbox, never in the pull, never in a log, a crash report or a diagnostic, and never in the CSV export (which is made by the server). No API field or contract change is needed, so invariant 1's API half is untouched.
- **Backup:** the notes are in the app's own store, so they follow the user's device backup (iCloud or a computer) like the rest of the local data, unless the user turns off the backup of the store; the settings text says so. They are not in the brew-photo backup switch's scope.
- **Deletion:** "Remove local data" and account deletion delete all notes; sign-out keeps them (they are local), like the rest of the local data.
- **Paid tier:** the notes are a paid feature. The entitlement check is on the device (StoreKit 2 and the account's first-month trial, ADR 0039). A user whose subscription ends keeps reading and deleting the notes already written and cannot add or edit; the notes are never deleted because of an expired subscription.
- **Where text may be typed (second exception to invariant 1):** the note editor, a `TextEditor` in `ios/Cupmark/Notes/`, in addition to the feedback screen. `scripts/check-no-free-text.sh` allows typed-text controls in exactly these named files (the feedback screen and the note editor) and fails anywhere else; CLAUDE.md invariant 1 names both exceptions and the rule that typed text is either write-only to the operator (feedback) or never leaves the device (notes). The API half is unchanged except for the feedback field.
- **Privacy:** because the notes never leave the device, the App Privacy answers stay "not collected" for them and the privacy text says so in one sentence (en, de); the companion page lists the feature in the paid tier.
- **Strings and accessibility:** the editor's labels go through the catalogue (en, de); the typed text itself is user data and is shown as typed (no translation); Dynamic Type, VoiceOver and the keyboard behave as the system's; the note is a row of the recipe, brew or place screen, shown on a card.

## Alternatives
- Sync the notes with the account (survive a new phone): rejected by the owner (local only); a user who replaces the phone relies on the device backup.
- Notes in the free tier: not chosen; the owner wants them in the paid tier.

## Consequences
- New tasks (M4, after the planner's pass): the entitlement (M4), the store schema version and note model with tests (store tasks run on the stronger model), the editor and the note rows on the recipe, brew and place screens, the check script allowance, the privacy and companion texts, and a deletion test (remove local data, account deletion).
- No cloud cost, no contract change, no backend work.
- Revisit if users ask for notes to follow them to a new phone (a sync field, end-to-end encrypted, would be a new ADR).

## Addendum M4-T19: the store (lead, ADR 0014)

- **Schema.** Local schema version 8 adds `PrivateNote` (`localID`, `kindRaw`, `subjectKey`, `text`, `createdAt`, `updatedAt`) and changes no other model, so version 7 migrates with one lightweight stage. The subject is a key, not a relationship: a recipe's or brew's local id, or a place's `MKMapItem.Identifier` raw value. No sync field.
- **Limits in the model.** The setters are private to the model's file; a note is made and changed only through functions that refuse a text over 2,000 characters (`String.count`, what the user sees) and a blank text. A longer text is refused, never cut; removing a note is a delete, not an empty save.
- **Place identifier.** Opaque, but refused when empty, over 256 characters or outside printable ASCII (a space included), so a place's name or address passed by mistake is not stored.
- **Entitlement.** The store's add and edit ask "can add or edit paid content", read and delete ask "can read or delete what exists" (ADR 0046); the caller passes the entitlement it has.
- **Removal.** Every path that removes a brew or a recipe from the device (the user's delete, also while it waits as `pendingDelete`, and every removal by sync) removes its note in the same save. A place note stays until the user deletes it. Sign-out keeps the notes; account deletion and "Remove Data of Other Accounts" delete the store file with them.
- **Entitlement cache.** Every sign-out and account deletion's cleanup forget the cached entitlement (M4-T18 left it unwired).

## Addendum M4-T20: the editor, the rows and the place sheet (lead, ADR 0014)

- **Editor.** One sheet with the only `TextEditor` of the feature, a visible counter, Save, and Delete behind a confirmation. A text over 2,000 characters is not cut: Save stays off and the counter says by how much. A blank text is never saved; the user deletes instead.
- **Entitlement on the device.** The entitlement reaches the rows through the app's environment, fed by the pull's own `GET /profile` (no second request) and, for a new user whose profile does not exist at the first pull, by one read after onboarding saved it. The rows follow every change of the cached value.
- **Place sheet (changes M2-T73b's tap, owner-specified: "a tap opens the place in Apple Maps, no separate screen").** The place screen the notes need did not exist. A nearby tile now opens a small sheet (name, city, "Open in Apple Maps", the note row) only where the sheet has a purpose: the place has a `MKMapItem` identifier (iOS 18 and later) and the user either may write notes (trial, subscribed) or already has a note for the place. In every other case (free or expired without a note, iOS 17, no identifier) the tap opens Apple Maps directly, as before, and the tile's VoiceOver hint says which of the two the tap does. The owner should confirm the sheet on a device (a device-check item).
- **Settings.** One sentence: the notes stay on this iPhone, are included in the device backup and are never sent anywhere.

