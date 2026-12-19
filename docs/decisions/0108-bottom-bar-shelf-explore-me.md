# 0108 A bottom bar with Shelf, Explore and Me

- Status: accepted (the yes is the owner's, 2026-12-07; the design is the lead's under ADR 0014); no cost, no invariant changed. Two readings the owner may change are listed at the end. The app is built by M14-T28.
- Date: 2026-12-19
- Decided by: owner (2026-12-07: yes to a bottom bar with Shelf, Explore and Me, the shelf staying the first and branded screen; build it after the shorter home has been seen on the phone, which it has: M14-T20 and the element system M14-T39 and T40); lead (ADR 0014) for what lives where. Task M14-T27, design review B2.
- Replaces in part: [ADR 0070](0070-offered-coffees-explore-on-the-title-screen-and-roasters-near-me.md) (its alternative "Explore as a tab bar", rejected on 2026-12-06 because the owner then wanted a section) and the line of `docs/design/title-screen-look.md` that says the title screen has no bar. Amends [ADR 0089](0089-home-screen-diet-and-your-week.md) point 1 (the order of blocks; point 6 below).
- Note: the backlog says "ADR 0070 (replaced in part)"; this ADR is the replacement.

## Context

The home screen holds the shelf, the nearby roasters, a daily coffee, the community entry and rows to the gallery and the bags (ADR 0089). Statistics, the coffee year, rankings and the export are reached from different corners. The owner wants three places with a bar, and the shelf as the first, branded screen. The owner's request of 2026-12-08 (ADR 0070 addendum) is that the roaster strip stays on the home screen and the home has no section called Explore; this ADR keeps it (point 3).

## Decision

1. **Three places, always three.** A bottom tab bar with **Shelf** ("Regal"), **Explore** ("Entdecken") and **Me** ("Ich"), in this order, with the Shelf selected at launch. The labels are always visible next to the icons. Each place has its own navigation stack; a second tap on the selected tab goes back to its first screen. The selected tab is held in memory only; it is not stored or synced.
2. **The bar is shown on the three first screens and on the screens that browse from them. It is hidden in the logging flow** (the scanner, Add to Shelf, the brew form, the rating and its confirmation) and on any screen that has its own bottom action bar, so nobody switches place in the middle of a form and the action bars keep their room. Sheets (the paywall, the welcome sheet) cover the bar.
3. **What lives in each place.**
   - **Shelf** (the branded marble title screen, ADR 0040, 0042, 0089): the shelf scene with the community tags under the bags (ADR 0098), Add Brew with the Brew Shot pill, the scan tile, "Your week", **"Roasters near you" with "More Artisans" and the globe** (the owner's request of 2026-12-08), "Your Brew Shots", "All bags". Above the shelf, as today, the sync notes, bags to check and the trial banner. The gear for Settings stays in the title bar.
   - **Explore:** "Community" first (the row "Rankings and community numbers" and, for paid access, the top five of ADR 0098), "Beans like yours" (paid, locked line for free), "Highlight of the day" (ADR 0073, 0093) with the "Deals" row under it (ADR 0093 point 8, only when the server says deals exist and the offers switch is on), the editorial lists (ADR 0083 point j) and one row "Roasters near you" that opens the same "More Artisans" screen (a second way in, not a second copy). Nothing here is new content: it is what the home screen carried below the shelf, and what the paid Explore screen already had.
   - **Me:** the statistics, the coffee year, the export and Settings. Its first screen is the Statistics screen (ADR 0027, charts of ADR 0107) with the navigation title "Me". At its foot: "My coffee year" (paid, locked line for free, as built), "Export" (moved here from the "Your data" group of Settings; only that row moves) and "Settings" (a way in for people who look under Me for it; the gear on the Shelf stays, so Settings has two doors and one screen).
4. **Add Brew and the scanner stay one tap from the shelf.** Both live on the Shelf as today: Add Brew is a button on the first screen, the scan tile sits in the shelf scene, and the repeat path is unchanged (Add Brew, Save, last rating, Save: 4 taps). From Explore or Me, logging is the Shelf tab and then the same tap (2 for Add Brew). The bar does not get a centre button: a fourth control would be a new decision and would put a form entry on screens that are not the shelf.
5. **Home blocks after the bar (the settlement of ADR 0089 point 1).**

   | Block of ADR 0089 | Place now | Why |
   | --- | --- | --- |
   | Shelf scene, Add Brew, Brew Shot pill | Shelf | the first, branded screen |
   | "Your week" card | Shelf; a tap selects the Me tab, which is the Statistics screen (no second Statistics screen) | the card is a shortcut, the screen has one copy |
   | "Roasters near you", "More Artisans", globe | Shelf | the owner's request of 2026-12-08; Explore has a row that opens the same list |
   | "Highlight of the day" | Explore; on the first-run Shelf it stays (point 7) | discovery content; a new person sees it before there is anything else |
   | "Community" row and top five | Explore | rankings are discovery |
   | "Your Brew Shots", "All bags" | Shelf | they belong to the person's bags and photos; a photo stays 2 taps |
   | Sync notes, bags to check, trial banner | Shelf, above the shelf | unchanged |
   Nothing is shown twice except the two second doors named in point 3 (Settings, and the longer roaster list); each has its reason there. No destination is lost: a test walks every destination reachable before the bar.
6. **Deep links, widget and notification entries.** One routing value names a place and a destination. Every entry selects the place first and then pushes the destination on that place's stack, so back returns to that place's first screen.
   - The coffee link of ADR 0105 opens the catalogue coffee page on **Explore**.
   - The freshness reminder (M12-T26), the home-screen widget (M12-T28) and the Live Activity of the brew timer (M14-T26) open a bag or the brew on the **Shelf**.
   - "Your week" opens **Me**. The offers and sync notes open as before.
   - An entry never discards unsaved work: while a logging flow is open the entry waits until the flow ends.
   - No parameter other than ids is read (ADR 0105 point 3); nothing is stored because of an entry.
7. **First run (M14-T13).** The bar is shown with three places. The Shelf shows the invitation and, until the person has a bag, "Highlight of the day" (the only thing a new person has to look at). From the first bag it lives on Explore, never in both. Explore and Me show their empty states with one honest sentence each, never zeros.
8. **Tap counts.**

   | Action | Before | After |
   | --- | --- | --- |
   | Add Brew from the Shelf | 1 | 1 (2 from Explore or Me) |
   | Repeat from the shelf (Add Brew, Save, last rating, Save) | 4 | 4 |
   | Repeat from "All bags" | 5 | 5 |
   | Statistics | 1 (the card) | 1 (the card, or the Me tab) |
   | Coffee year | 2 (Statistics, the entry) | 2 (Me is Statistics, the entry) |
   | Export | 2 (gear, Export) | 2 (Me, Export) |
   | Settings | 1 (gear) | 1 (gear), 2 (Me, Settings) |
   | Rankings, the full screen | 1 (the row on the home screen) | 2 (Explore, the row); the top five are visible after 1 |
   | Browse roasters (globe) | 1 | 1 |
   | A Brew Shot photo | 2 | 2 |
   | A coffee from a link | n/a | 1 (the link) |

   The one longer path is the full rankings screen: 2 taps instead of 1, with the top five already on screen after the first. M14-T28's line "rankings 1: unchanged" is to be read that way.
9. **Look.** The bar is an espresso plate with the app's theme tokens (ADR 0040, `docs/design/title-screen-look.md`), amber for the selected place, glyphs from the icon system (`docs/design/icon-system.md`, three new entries with their contrast rows), at least 49 pt high with the 44 pt target kept at every text size. Contrast is checked by the existing audit test. Reduce Motion: no custom animation on switching; the system's own change is used. VoiceOver reads "Shelf, tab, 1 of 3, selected". The look is checked by the owner on the phone.
10. **No store, sync, contract or backend change.** The bar moves existing screens. It adds no route, no field, no setting and no stored value. Free and paid are as before: a locked state stays where it is, and no paywall appears at onboarding or in the logging flow.

## Invariant checks

1. No free text: tabs and rows only; labels come from the string catalogue.
2. Vocabulary: untouched.
3. User id: nothing changes.
4. Aggregates: unchanged; the bar shows the same numbers where they were.
5. Pay per use: no resource.
6. Region: nothing changes.
7. No third-party SDK: SwiftUI's tab view.
8. No secrets.
9. No existing infrastructure touched.

## Alternatives not taken

- Keep the title screen without a bar (ADR 0070's choice): the owner decided otherwise on 2026-12-07.
- A centre "+" button for Add Brew: a fourth control and a form entry from every place; the shelf keeps Add Brew.
- Moving the roaster strip to Explore: against the owner's request of 2026-12-08. It is one block to move if the owner changes mind.
- Statistics as its own fourth tab: the owner named three places.
- A bar on every screen including forms: switching place in the middle of a form loses state and hides the action bars.
- Two copies of "Highlight of the day": one place at a time (point 7).

## Consequences

- M14-T28 builds the bar and moves the blocks as above, with the tests of its acceptance (every old destination reachable, repeat path not longer, small phone, large text, Reduce Motion). Its tap line for rankings follows point 8. It is a navigation change that touches every screen's UI tests, so it is its own batch.
- docs/04 (the home screen), `docs/design/title-screen-look.md` and `docs/design/home-element-system.md` (the bar as a fifth kind of element: a navigation element of the bar, not a row) change in that task's pull request.
- Explore shows "Community" first and "Beans like yours" second (then "Highlight of the day", "Deals", the lists and the roaster row). The paid Explore screen of docs/04 (about line 255) put "Beans like yours" at the top of that screen; that line of docs/04 changes in M14-T28.
- Settings loses one row (Export) and Me gains it; the "every existing row appears exactly once" test of M14-T22 is updated.

## Open for the owner (readings, no cost)

1. **The roaster strip stays on the Shelf** (the owner's request of 2026-12-08), with a row on Explore that opens the longer list. If the owner wants the strip itself on Explore, the Shelf shrinks and Explore is richer; one block moves.
2. **Me opens on Statistics**, with the year, the export and Settings at its foot, so Statistics stays one tap. If the owner prefers Me to be a list with Statistics as a row, Statistics becomes 2 taps from Me (still 1 from the card).
