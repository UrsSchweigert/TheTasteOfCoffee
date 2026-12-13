# Bag pop-in: a silhouette while the look is made, then one reveal (M14-T60, reworked in M14-T63)

Owner decisions that shape this note:

1. **No particles, no pulses of other kinds.** The effect is a silhouette with a glow while the look is made, and one
   reveal with one flash of light when it is ready (owner, 2026-12-11).
2. **Only the silhouette while a bag is still loading.** The picture or the label comes in when ready, never as a
   stock bag with a box first (owner, 2026-12-11).
3. **The bag screen's big bag pops in too**, the same as the shelf and the coffee page.
4. **One effect, everywhere, once** (owner, M14-T63): the glow encloses the whole bag, not a small rectangle; the flash
   happens only once, when the bag is really ready (the body and its label, or its whole picture, together).

Pure SwiftUI, no new dependency, no asset, no new text except the release note, no new colour name (teal is
`Theme.busy`, the loading accent, ADR 0032 amendment; cream is `Theme.cream`).

## What the person sees

1. **Making.** A bag whose look is being made is drawn as its **silhouette**: the shape of its stock bag, dark (the
   espresso base hides the printed label, with a teal tint over it), with a teal shimmer sweeping across it. From the
   first frame of making the bag is this silhouette; it is never the stock bag with a box.
2. **Glow.** After a grace of 0.15 s, a teal glow of the same shape encloses the whole bag: the silhouette blurred by
   8 pt, breathing slowly. It says "something is coming", not "this bag is broken". The silhouette has a grain (M14-T64):
   a fine speckle in a lighter teal, drifting slowly sideways, so it looks alive; still under Reduce Motion.
   The silhouette shows for 15 s at most (M14-T64): a look that is not ready by then turns the bag into the stock
   bag, and a look that comes later still reveals once.
3. **Ready.** When the look is ready, the bag and its label come in together as one layer (from 92 % size to full,
   with a small spring), the silhouette fades out, and **one** cream flash passes: a copy of the silhouette in cream,
   added to what is under it (`plusLighter`), that swells once and fades. Then the bag is just the bag.
4. **Nothing.** A bag whose look is already finished (from the 24 h cache, or made earlier in this session, also by the
   coffee page or a "New today" card for the same picture, M14-T64) is drawn finished in its first frame: no silhouette,
   no reveal. A bag with no picture at all keeps its stock bag and never shows a silhouette.
5. **Adding a bag** (M14-T64). The carousel goes to the page of the bag just added at once. The Home screen scrolls back
   to the shelf 0.7 s after the save (the add flow has closed), over 0.35 s (no animation under Reduce Motion). The
   burst of beans and sparkles starts only after that, so it flies on the new bag once it is in view. It is drawn on
   the carousel and follows the bag's place on the page. No burst while the bag is off its page.

With Reduce Motion: a still silhouette with a still glow, no shimmer; the look fades in over 0.25 s with the silhouette;
no spring and no flash.

## Where a bag is drawn

Every bag is `BagFigure` (`ios/Cupmark/BagLook/BagFigure.swift`). The pop-in is inside it, so every place gets the same
behaviour.

| Place | View | Look comes from | Pop-in |
| --- | --- | --- | --- |
| Home carousel (title shelf) | `HomeCarouselView.bagFace` | `BagLookLibrary` (own photo or catalogue picture) | yes |
| Highlight of the day board ("New today" cards, M14-T49) | `HomeShelfBoard.bag` | `NewTodayLooks` | yes |
| Community board | `HomeShelfBoard.bag` | `NewTodayLooks` | yes |
| Coffee page | `CatalogueCoffeeBag` | `NewTodayLooks` | yes |
| Bag screen, top box | `BagGraphicView` | `BagLookLibrary` | yes (rare: the look is nearly always finished by then) |
| Bag screen, blurred backdrop | `BagBackdrop` (`Theme.swift`) | `BagLookLibrary` | no: it follows the top box and changes with a plain cross-fade |
| Add-to-shelf confirm screen | `CatalogueCoffeeConfirmScreen` | draws `CataloguePictureView`, not a bag | not touched |
| All bags list, Add Brew bag choice | `ShelfBagRowView`, `BrewBagChoiceScreen` | no look (symbols, stock art) | not touched |

The add-bag burst of the shelf (M2-T101, `Home/BagAddedBurst.swift`) stays as it is.

## What makes "ready"

The look and its picture are published **in one group**, never one after the other:

- `BagLookLibrary` and `NewTodayLooks` publish a `BagMade` (`BagLookBatching.swift`: the look, the whole picture where
  the look has none or is a fallback, and whether the look is still being made) through one `LookBatch`. Before, the
  look and the picture had two batches and a bag could be ready for half of them.
- The machine input of a bag (`BagPopInSource.input`) is `finished(.label)` when the look has its label,
  `finished(.picture)` when there is only the whole picture, `making` while it is made, `none` for a stock bag.

## The state machine

One value type, `BagPopInMachine` (`ios/Cupmark/BagLook/BagPopIn.swift`), decides; the view only draws the phase.
The timing numbers are in `BagPopInTiming` in the same file and nowhere else.

| State | Drawn | Leaves to |
| --- | --- | --- |
| `waiting` | the silhouette, no glow (the first 0.15 s) | `ghost` after the grace; `revealing` on ready; `plain` on failure |
| `ghost` | the silhouette with its glow | `revealing` on ready; `plain` on failure or after the 15 s limit (`ghostTimedOut`, M14-T64) |
| `revealing` | the bag and its label in one layer, the silhouette fading, one flash | `shown` when the reveal is over (0.6 s, or 0.25 s under Reduce Motion) |
| `shown` | the finished bag | final |
| `plain` | the stock bag and its name | `revealing` when a retry finishes while on screen; never back to a silhouette |

The first frame decides the entry:

- Key already in the session's ledger, or input `finished`: `shown` at once (a finished look needs no silhouette).
- Input `none`: `plain` at once.
- Input `making`: `waiting`.

Rules that keep it calm:

- **One reveal.** Every ready bag goes through `revealing` once, whether its silhouette had its glow or not (a look
  ready within the grace too). There is no minimum time to wait for: the silhouette is the bag itself, so nothing
  blinks.
- **Once per session.** The key goes into the ledger when the reveal starts, so a reveal cut short (scrolling, another
  screen, the app in the background) is never replayed. Coming back shows the finished bag.
- **The key is known from the queue.** A bag is queued under its own key (`queued:<bag id>`, `BagLookLibrary.popKey`)
  until its look's key (`picture:<image id>` for a CoffeeDB picture, `own:<hash>` or `catalogue:<id>` otherwise) is
  known. So a second view of a bag that is still made does not reveal it again. A bag of a CoffeeDB picture shares its
  key with the Highlight card and the coffee page (M7-T158): revealed on one, shown finished on all.
- **No animation off screen.** A look that is ready while the bag is off screen (scrolled away, another carousel page,
  another screen on top, the app in the background) is shown finished when the bag comes back. A reveal is never saved
  up for later.
- **Two places at once.** If one key is drawn twice (a Highlight card under the coffee page), the one that starts first
  reveals; the other is shown finished.
- **Background and foreground.** Going to the background changes nothing in the ledger. A load cancelled by backgrounding
  is not a failure (M14-T57): the bag stays in silhouette and the load resumes when the bag is on screen again.
- **Failure.** A failed bag goes `plain` and a later `making` never brings the silhouette back.

### Where the ledger lives

`BagPopInLedger`: a main-actor class holding a `Set<String>` of keys, in memory only, one per app process. It is not
`@Observable`. It is never written to disk, the store, the outbox or an export, and it is emptied when the store closes
(sign-out, account deletion). A new launch starts with an empty set; with the 24 h cache the looks are then finished at
first draw, so nothing reveals again.

## Layers and geometry

Every layer of `BagFigure` has the bag's frame (`layout.bagWidth` by `layout.bagHeight`) and sits in one
`ZStack(alignment: .topLeading)`. There is no offset arithmetic for the silhouette, the glow or the flash, so they cannot
land off the bag (the M14-T62 ghost did, by half the margin, because it set a size but not an alignment).

- **Subject**: the bag (the look's body, or the stock art) with its labels. Not drawn while the look is made. In the
  reveal it is one layer with a scale and fade (`BagPopRevealEffect`).
- **Silhouette** (`BagSilhouetteLayer`): the alpha of the bag's stock art (the look's own bag picture where the bag has
  no stock art) is the mask. Inside: an opaque espresso base, `Theme.ghostTint` (busy at 40 %), and the shimmer band
  (`GhostShimmerBand`, `Theme.busy` at 55 % peak, sweeping across in 1.6 s). Behind it, the glow: the same mask in
  `Theme.ghostGlow`, blurred by 8 pt inside a `compositingGroup`, opacity breathing between 35 % and 85 % over 1.6 s (60 %
  at rest under Reduce Motion). The silhouette's opacity follows the reveal.
- **Flash** (`BagFlash`): the silhouette's mask filled with `Theme.cream`, `plusLighter`, scaled from 100 % to 106 % and
  with an opacity that rises and falls once (`sin(pi p)`, peak 85 %) over 0.6 s.

Clipping: the glow spreads about 16 pt past the frame. The Home carousel's row is clipped to its width (the paging) and
grows up and down by `BagPopInTiming.glowReach` (12 pt) (`BagGlowReachClip`), so a glow at the top or bottom of the row
is not cut. The Highlight board and the coffee page have no clip of their own. The bag screen's scroll view clips at its
top edge; a glow there may be cut (to check on the phone).

## Timings (`BagPopInTiming`)

| What | Value |
| --- | --- |
| Grace before the glow | 0.15 s, then the glow fades in over 0.2 s |
| Ghost time limit | 15 s in the glow; then the stock bag (M14-T64, `BagPopInTiming.ghostLimit`) |
| Grain | a 128 px tile, `Theme.ghostGrainColour` (busy at 25 %), drifts 24 pt back and forth over 4 s; still under Reduce Motion |
| Burst after an add | starts 1.15 s after the save (scroll 0.7 s + 0.35 s, plus 0.1 s) |
| Shimmer | one linear sweep per 1.6 s, repeating |
| Glow breathing | 1.6 s per half cycle, 35 % to 85 % opacity, repeating |
| Glow blur | 8 pt; the glow reach past the frame 12 pt |
| Reveal spring | `.spring(duration: 0.4, bounce: 0.3)` on the bag and its label, scale 0.92 to 1 |
| Silhouette fade | with the reveal (1 minus the reveal's progress) |
| Flash | 0.6 s, scale 1 to 1.06, opacity peak 85 % |
| Reveal length | 0.6 s (the flash); 0.25 s under Reduce Motion |
| Stagger | reveals of one batch start 0.12 s apart, in reading order |
| Budget | at most 2 flashes on screen at a time (`BagPopInBudget`); a third reveal has no flash |

## Reduce Motion

Read from `accessibilityReduceMotion` when the reveal starts. Silhouette still, glow still at its resting opacity, no
shimmer, no breathing, no spring, no flash. The look and the silhouette cross-fade over 0.25 s. All other rules (grace,
once per session, off screen) are the same.

## VoiceOver

Nothing is announced. The silhouette, the glow and the flash are decoration, hidden from accessibility and with no
touches. The bag keeps its label ("<coffee>, <roaster>" or the bag's name and score) in every state. No frame changes
around the bag.

## Colours

Every colour, gradient and opacity of the effect is in `ios/Cupmark/Theme/Theme.swift`: `ghostTintOpacity`,
`ghostShimmerOpacity`, the glow's opacities, `ghostTint`, `ghostGlow`, and `GhostShimmerBand`. Teal (`Theme.busy`) is for
loading or waiting only, never decoration (ADR 0032 amendment); the cream flash is the one light of the reveal. `Busy`
on `Espresso` and on `Cream` is 3:1 or more (`scripts/check-ios-colours.mjs`, `ThemeColourTests`).

## Tests

- `BagPopInTests` (unit): the first frame; the silhouette from the first frame of making and the glow only after the
  grace; the reveal from the glow and from the grace; a whole picture reveals like a label; once per key per session; a
  reveal cut short is not replayed; off screen is shown finished; failure goes plain and the silhouette never comes back;
  a stock bag whose look is made later gets its silhouette and reveals; the Reduce Motion style; the flash budget; the
  stagger; the input waits for the label or the picture; the glow reach clip; the glow opacities are ordered.
- `BagPopInUITests` (UI, Mac): a finished look shows no glow after the app comes back (the DEBUG marker
  `<prefix>-ghost`, shown only in the glow phase); a glow shows while a slow look is made and goes after it.
- `SmallPhoneLayoutUITests` and the smoke set keep passing.

## Mac checks (not in CI)

- Instruments, "Animation Hitches" and "SwiftUI", on an iPhone 12-class device with the look cache emptied and the Home
  opened so that ten bags make their looks: no hitch longer than one frame during the glow and the reveal; the body count
  of `ShelfScreen` not higher than before the change for the same run.
- A CoffeeDB roaster with 300 coffees and a coffee page (the M14-T56 path): no freeze, `RoasterCoffeeOpenUITests` green.
- The owner's phone check (a `human` issue): the silhouette covers the whole bag; the glow is seen round it and is not cut
  at the top or bottom of the Home carousel; the bag appears as one piece with one flash; no replay after switching apps
  or screens; with Reduce Motion only a plain fade.

## History

- M14-T60: a ghost outline on the label spot and a pulse of light over the label (owner, 2026-12-11: no particles).
- M14-T62: the ghost made visible (dark fill, teal outline, the label and name off while the look is made, a brighter
  pulse). On the owner's phone the ghost sat right and down of the label spot, the stock bag with its box stayed under
  it, and the body, the label and the pulse changed on separate clocks.
- M14-T63: the whole bag as a silhouette with a glow; one reveal when the look and its picture are ready
  together; one cream flash; the key known from the queue; no pending wait, no pulse rule, no separate body fade.
- M14-T64 (this note, owner's report after a Highlight add): the new bag stayed the flat ghost until the screen was
  paged. Cause: the carousel's read of a bag returned a change that waited in the batch and registered no dependency on
  the observed state, so the publish redrew nothing. Now every read registers the published state first
  (`BagLookLibrary.made`). A catalogue bag whose picture the session already made a look for is finished at once
  (`sessionLook`). The silhouette gives up after 15 s (`ghostTimedOut`). The carousel goes to the added bag's page and
  the shelf scrolls into view before the burst. The silhouette has a grain. Release note 21.
