# 0074 Design review quick wins: repeat on Add Brew, Brew Shot only when usable, one tap opens a bag, welcome once, location on demand, one word per action

- Status: accepted
- Date: 2026-12-07
- Decided by: agent (lead), ADR 0014, task M14-T1; costs nothing. Source: the designer and HCI review of 2026-12-07 (proposals Q1, Q4, Q5, Q6, Q7, Q9). The review read the code and did not see the app running; the owner's phone look at the end of each app batch is the check of looks and feel.

## Context

The review found that the key path of the product (repeat the usual brew, "under 30 seconds" in docs/03) is not what the home screen offers, that the home screen carries a switched-off main button with a permanent note, that opening a bag costs two taps for a menu with one useful entry, that a pricing sheet shows at every start, that the location prompt fires before the person has done anything, and that one action has up to four names. The other proposals (Q2, Q3, Q8, Q10 and the next batch) need no decision and are plain backlog tasks. This ADR records the six that change an earlier decision. Home screen order (M14-T19) and Settings headings (M14-T22) are owner decisions of 2026-12-07 and get their own ADRs; nothing here depends on them.

## Decision

### (a) Add Brew repeats the last brew of the target bag (Q1; extends ADR 0028)

- The home "Add Brew" opens the brew form prefilled from the newest brew of the target bag (the bag the carousel is on, else the primary bag; unchanged rule of M2-T70). The prefill is the one "Repeat Last Brew" already makes (ADR 0028: every parameter, brew time included, timer stopped), with the existing "copied from" line; every field stays editable; the rating is not copied (the rating screen offers the last rating, ADR 0026).
- A bag with no brew of its own opens the blank form. This differs on purpose from ADR 0028's "last brew" of a bag without brews (newest brew on the device): that fallback stays for "Repeat Last Brew" on the bag screen and the shelf swipe, which the person asks for by name; Add Brew is not a repeat button, and a blank form is the honest first brew of a new bag (the reference recipe seeds it, M14-T4). One pure function chooses `.lastBrew` or `.blank`.
- Repeat with the last numbers from the home screen: 4 taps (Add Brew, Save, last rating, Save), where the home path gave a blank form without numbers before.
- Superseded: ADR 0028's wording that Add Brew "starts the form" blank is replaced for a bag that has a brew. Nothing else in ADR 0028 changes.

### (b) Brew Shot only in the 20 minutes after a brew, Add Brew names its bag (Q4)

- The "Brew Shot" pill and the explanatory note under it exist only while a brew of the last 20 minutes exists (the rule is unchanged; only the visible disabled state is dropped). Otherwise Add Brew takes the full width. The layout follows when the window opens or closes without a relaunch.
- Add Brew shows the target bag as a second line (the person's own name, else the catalogue coffee name). It is shown on the phone only and never sent, logged, aggregated or put in a share image (ADR 0058 stays: own names stay local). VoiceOver reads "Add Brew, <bag>"; with no bag there is no second line.
- Superseded: the permanent "add a brew first (within the last 20 minutes)" note and the disabled pill. M2-T172 (cup photo limit text) is not touched; only its wording around the 20-minute note is dropped from the home screen, noted there.

### (c) A tap on a bag tile opens the bag (Q5; reverses part of ADR 0041 and M2-T123)

- A tap on a bag tile on the shelf scene opens the bag screen directly. The small menu ("Set as primary", "More" / "Mehr") is removed. "Set as primary" lives on the bag screen (M2-T178) and stays a VoiceOver and Voice Control custom action on the tile ("Open bag", "Set as primary", "Move up", "Move down"); it writes through the same store path (`ShelfModel.makeDefault`).
- Kept: the swipe paging and finger-following of the shelf (ADR 0041, M2-T123, M2-T143), arrows, dots, the scan tile's one tap, the swipes on the list rows below.
- Cost in taps: opening a bag from its tile goes from 2 back to 1; repeating a brew through a tile goes from 6 to 5.
- Superseded: the tap menu of "Swipe and tap menu replace the long press" in ADR 0041 and acceptance bullet 2 of M2-T123. The reason (a tap meant only to host one action) is gone since M2-T178.

### (d) The welcome sheet shows once (Q6; changes M2-T124)

- The welcome sheet (M2-T124, ADR 0039) shows once after onboarding, and stays reachable from a row in Settings, in the subscription group, with the same content. The "Do not show again" switch is removed. A person who had switched it off stays off (the existing per-account flag is reused and read as "already seen"; no store or sync change; if one turns out to be needed, stop and split).
- Never in front of a running brew or another sheet, as today. The pricing statement itself is unchanged and is not shown as if the trial were still running (M2-T124 rules stay).
- Superseded: "again at every later app start until the person sets Do not show again" of M2-T124.

### (e) The system location prompt only after a tap on the nearby tile (Q9; ADR 0045 unchanged in substance)

- ADR 0045 said the permission is asked "once at the first showing of the title screen after onboarding". It is now asked after the person taps the nearby tile's button. Nothing is read before the tap. The tile shows one short sentence and the button; the long explanation moves behind its (i). With the permission already granted or refused, the tile follows the known state as before.
- Same data, same consent text, same "when in use only", one position per search, nothing stored or sent; only the moment is later. The "asked" flag keeps its meaning (the prompt was shown once). "Roasters near me" (ADR 0070) uses the same tile and the same rule.
- Superseded: "asked once at the first showing of the title screen after onboarding" in ADR 0045 and the matching rule in `Nearby/NearbyRules.swift` (`shouldAsk` is false until the tap).
- The privacy wording (site, Sources page, lawyer checklist) says "when you tap" instead of "at the first start of the home screen"; M14-T8 updates it and keeps the lawyer-checklist entry current.

### (f) One word per action (Q7)

The word table is in `docs/04-specification.md`, section "One word per action". The lead's choices:

- Start a brew: "Add Brew" / "Brew hinzufügen" everywhere (home pill, bag action, swipe, VoiceOver, form title). Retired: "Log a Brew", "Brew erfassen", "Brew" and "Erfassen" as the action label, "New Brew", "Neuer Brew".
- Plans: "Plans" / "Abos". German "Abo" is what the app already says for the subscription ("Abo-Status", "Abos werden über deine Apple-ID verwaltet"). Retired: "Pläne", "Tarife", "Abo-Tarife".
- Empty bag: "Finished" / "Leer". Retired: "aufgebraucht", "aufgebrauchte Packung", "Als aufgebraucht markieren".
- Voice: second person, "Your" / "Deine". Retired: "My" / "Meine" and "Mein" in labels ("Meine Brews", "Meine Daten exportieren").
- Home: "Home" / "Start" in user text. Retired: "title screen", "Startbildschirm", "Titelbildschirm" ("Startbildschirm" is what Germans call the iPhone's own).
- Photos: "Brew Shot" is the picture taken from the home pill, "Gallery" the list of them. Retired for these: "brew photos", "Fotos von Brews".
- The bag menu word "More" / "Mehr" / "Details" disappears with (c). "Details" stays as the name of the group on the bag screen.

Code, ids, file names, comments and the backlog keep "title screen" and "Log a Brew"; the table governs what people read.

## Alternatives

- **Add Brew with the device-wide last brew for a bag with no brew** (the ADR 0028 fallback). Rejected: a first brew of a new bag of another coffee would arrive with another coffee's numbers, and the person did not ask for a repeat.
- **Keep the tile menu and only hide "More" for the primary bag.** Rejected: the menu hosts one action that the bag screen now has.
- **Keep "Do not show again" and default it on.** Rejected: a pricing text at every start is the finding; a once-only sheet with a Settings row is simpler and has no switch to explain.
- **Ask for location at first start but with a better explanation.** Rejected: any prompt before value is the finding.
- **"Pläne" for plans.** Rejected: "Abo" is the word already in use for the thing bought; one more German word for it is the finding.

## Consequences

- Tasks M14-T2 (a), T3 (b), T6 (c), T10 (d), T8 (e), T11 (f) implement this ADR; UI tests that opened the tile menu or looked for a retired string follow the new path, not weakened.
- Taps: repeat from home 4 (was a blank form); open a bag 1 (was 2); first launch to first rated brew one tap fewer (no welcome close after the first start, no location prompt).
- The legal text of the welcome and the location sentences changes in wording only; the wording goes to the lawyer checklist with M14-T8 and M14-T10 (not a blocker).

## Invariant check

1. No free text: nothing typed is added; the bag name on the second line is the person's own name of ADR 0058, read from the local store and shown only on the phone. Holds.
2. Closed vocabulary: no list added or changed; the word table is interface text, not vocabulary. Holds.
3. User id from the token: no API change. Holds.
4. Aggregates need the community threshold: untouched. Holds.
5. Pay-per-use only: no resource. Holds.
6. Region eu-central-1: no data moves. Holds.
7. No third-party SDKs: system APIs only (location, haptics are a separate task). Holds.
8. No secrets: none. Holds.
9. Existing infrastructure: none touched. Holds.

No cost: no backend, no cloud resource, no store schema, no contract change.

## Addenda written in this task

- ADR 0028: "Addendum 2026-12-07 (ADR 0074 a)".
- ADR 0041: "Addendum 2026-12-07 (ADR 0074 c)".
- ADR 0045: "Addendum 2026-12-07 (ADR 0074 e)".
- ADR 0039 is not edited: M2-T124 carries the note for (d).
- Backlog: notes on M2-T123, M2-T124 and M2-T172.

## Addendum 2026-12-13 (ADR 0074 a, M14-T66): Add Brew always uses the primary bag

- Owner's phone check, 2026-12-12: the bag the carousel was scrolled to won over the primary one. Owner's decision, 2026-12-13: "Add Brew" always brews on the primary bag, the first bag of the shelf (the one "Set as primary" makes first). Scrolling the carousel moves the tiles only.
- This supersedes the rule "the bag the carousel is on, else the primary bag" in (a) above and the M2-T70 rule in ADR 0041. The pill's second line and its VoiceOver label name the same bag. The repeat-brew path keeps its four taps.
- Backlog: M14-T66 (batch ios-brew-1).

## Addendum 2027-01-02: Add Brew keeps its place (design review, approved by the owner)

Add Brew is the first pill, full width and equally high in every state of Home. "Same again" and "Brew Shot" stand in a row under it. This replaces "side by side with Add Brew" in (b) and the rule of M14-T35 that Add Brew and Brew Shot are equally high: the two pills of the second row are.
