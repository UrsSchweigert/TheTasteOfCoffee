# Bag pop-in: a ghost while the look is made, then the label pops in (M14-T60)


## Owner decisions (2026-12-11) - these override the text below

1. **No particles.** The effect is one short **pulse of light** (a soft glow that sweeps or swells once over the label as it pops in), not coffee beans or sparkles. Everything below that talks about particles, the burst, the particle cap, the burst budget and `-CupmarkNoParticles` is replaced by the light pulse (one pulse per bag, at most two pulses on screen at a time, no extra drawing work off screen). Reduce Motion: the plain 0.25 s fade, no pulse.
2. **While a bag is still loading, only the ghost outline with the shimmer shows.** M14-T59 does not show the whole picture first; the picture or the label pops in when ready.
3. **The bag screen's big bag pops in too**, the same as the shelf and the coffee page.

## Visible ghost (M14-T62, owner's phone check on build 116)

The first build showed the ghost and the pulse in cream over the bag's own cream label, so they were nearly
invisible; the coffee name stayed drawn under the ghost; the body changed from kraft to silver at the moment of the
pop and hid the growing label; the ghost was up only 0.4 to 0.6 s. The fix, in this order:

1. **No label and no name while the look is made.** In the waiting and ghost states the bag is drawn without its
   label, the name and the score (`BagPopInMachine.isMaking`). The label and the body appear with the pop.
2. **The ghost is dark.** Fill: `Theme.ghostFill` (espresso at 35 %). Outline: `Theme.ghostOutline` (`Theme.busy`,
   2 pt). Shimmer: `Theme.busy` at 55 % at its peak (`Theme.ghostShimmerOpacity`). It reads on cream and on kraft bags.
3. **The pulse is brighter and wider.** Cream with the `plusLighter` blend, peak 85 % (`pulsePeakOpacity`), running
   12 % of the label's size past each edge (`pulseOutset`).
4. **The body fades with the pop.** While the look is made the stock art the bag was drawn with stays
   (`BagFigure.priorArt`); the look's body fades in over the pop's reveal, with the label. A bag shown finished (no
   pop, e.g. the look came within the grace) still changes at once.
5. **The ghost minimum is 0.8 s**, and it applies only to a ghost that showed. A look that arrives within the grace
   (0.15 s) is still shown at once with no ghost, so a ready bag is never delayed.

Reduce Motion is unchanged: a still outline, no shimmer, no pulse, a 0.25 s fade for the label and the body.
The colours and gradients live in `Theme.swift` only. Known limit: the stock art's own printed label is not
painted over; the dark ghost fill covers it, and the name and score are not drawn while the look is made.

Owner, 2026-12-11: "instead of showing an incomplete bag and completing it later, an animation of where something
should be and then popping it in, preferably with particle effects."

Today a bag whose look is still being made stands as the stock bag (or, after M14-T59, with the whole picture first)
and changes to its look later, with no transition. This note says what replaces that. Pure SwiftUI, no new
dependency, no new asset, no new text, no new colour. It builds on M14-T59 (finished looks come from a 24 h cache).

## What the person sees

1. **Ghost.** While a bag's look is really being made, its label spot shows a soft outline with a slow shimmer
   running across it. The rest of the bag (the body, the name strip on the shelf, the score) is drawn as now. The
   ghost says "something is coming here", not "this bag is broken".
2. **Pop.** When the look is ready, the ghost fades out and the label (the package's front) springs in from 60 %
   to full size with a small overshoot. As it reaches full size, a short burst of 14 small coffee beans flies out
   from the label and fades. Once per bag per app session.
3. **Picture pop.** When no front can be cut (a fallback or poor look, the whole picture on the bag, M7-T161), the
   picture springs in the same way from 85 %, without the burst. A burst is a small reward for a good look only.
4. **Nothing.** A bag whose look is already finished (from the M14-T59 cache, or made earlier in this session) is
   drawn finished in its first frame: no ghost, no pop, no burst. A bag with no picture at all keeps its stock bag
   and never shows a ghost.

With Reduce Motion: the ghost is a still outline (no shimmer) and the label or picture fades in over 0.25 s. No
spring, no burst.

## Where a bag is drawn, and which places animate

Every bag is `BagFigure` (`ios/Cupmark/BagLook/BagFigure.swift`). The ghost and the pop are one modifier around it,
so every place gets the same behaviour from one switch.

| Place | View | Look comes from | Ghost and pop |
| --- | --- | --- | --- |
| Home carousel (title shelf) | `HomeCarouselView.bagFace` | `BagLookLibrary` (own photo or catalogue picture) | yes |
| Highlight of the day board ("New today" cards, M14-T49) | `HomeShelfBoard.bag` | `NewTodayLooks` | yes |
| Community board | `HomeShelfBoard.bag` | `NewTodayLooks` | yes |
| Coffee page | `CatalogueCoffeeBag` | `NewTodayLooks` | yes |
| Bag screen, top box | `BagGraphicView` | `BagLookLibrary` | yes (rare: the look is nearly always finished by then) |
| Bag screen, blurred backdrop | `BagBackdrop` (`Theme.swift`) | `BagLookLibrary` | no ghost, no pop: it follows the top box and changes with a plain 0.3 s cross-fade |
| Add-to-shelf confirm screen | `CatalogueCoffeeConfirmScreen` | draws `CataloguePictureView`, not a bag | not touched |
| All bags list, Add Brew bag choice | `ShelfBagRowView`, `BrewBagChoiceScreen` | no look (symbols, stock art) | not touched |

The add-bag burst of the shelf (M2-T101, `Home/BagAddedBurst.swift`) stays as it is. The pop's burst reuses its bean
drawing, smaller and with fewer beans, so the two read as one family but the add-bag burst stays the bigger event.

## The state machine

One small value type, `BagPopInState`, decides; the view only draws it. It lives in
`ios/Cupmark/BagLook/BagPopIn.swift`, with the timing constants (below) in the same file and nowhere else.

Input from the look source, per bag (one lookup per bag, never the whole dictionary, so the Home body does not
re-render per look, M14-T56):

- `finished(.label)`: a look with a front.
- `finished(.picture)`: the whole picture on the bag (fallback, poor or colours-only look, M7-T161).
- `making`: the picture is being read or the look made (the cache missed). Set by `BagLookLibrary` and
  `NewTodayLooks` and published in the same 250 ms groups as the looks (`LookBatch`), not one change per start.
- `none`: no picture, no look possible, or the load failed: the stock bag.

States:

| State | Drawn | Leaves to |
| --- | --- | --- |
| `waiting` | the bag without its label and name, ghost not yet visible (the first 0.15 s) | `shown` if `finished` arrives in time; `ghost` after 0.15 s; `plain` on `none` |
| `ghost` | the bag without its label and name, with the ghost on the label spot | `popping` on `finished` (after the ghost has been visible at least 0.8 s); `plain` on `none` (ghost fades out 0.2 s) |
| `popping(label or picture)` | the pop (and, for a label, the burst) | `shown` when the pop ends |
| `shown` | the finished bag | final |
| `plain` | the stock bag | `shown` with a pop if a later retry finishes while on screen; never back to `ghost` |

The first frame decides the entry:

- Key already in the session's popped set, or input `finished`: `shown` at once.
- Input `none`: `plain` at once.
- Input `making`: `waiting`.

Rules that keep it calm:

- **No flicker.** The 0.15 s grace before the ghost shows means a look that arrives from the cache or the batch
  quickly is shown at once, with no ghost flash. Once the ghost is visible it stays at least 0.8 s, so it never
  blinks. A bag never goes from shown back to ghost, and a retry after a failure never brings the ghost back.
- **Once per session.** The key goes into the popped set when the pop starts (not when it ends), so a pop cut short
  by scrolling, a screen change or the app going to the background is never replayed. Coming back shows the
  finished bag.
- **No animation off screen.** A look that arrives while the bag is off screen (scrolled away, another page of the
  carousel, another screen on top, the app in the background) is marked popped and shown finished when the bag
  comes back. A pop is never saved up for later.
- **One key per picture.** The key is the look's source: `picture:<image id>` for a CoffeeDB picture (so the
  Highlight card, the coffee page and the shelf bag of the same coffee share it: popped on one, finished on all,
  M7-T158), the library's source key (`own:<hash>`, `catalogue:<id>`) for other bags. A new own photo is a new key,
  so its new look pops once.
- **Background and foreground.** Going to the background changes nothing in the set. A load cancelled by
  backgrounding is not a failure (M14-T57): the input stays `making`, the ghost stays, and the load resumes when the
  bag is on screen again. No reload is started by returning, by switching screens or by scrolling back; loads keep
  the rules of `BagLookLibrary` and `NewTodayLooks` unchanged.
- **Two places at once.** If one key is drawn twice (a Highlight card under the coffee page pushed over it), the
  visible one pops; the other is marked by the shared set and shown finished.

### Where the popped set lives

`BagPopInLedger`: a main-actor class holding a `Set<String>` of keys, in memory only, one per app process. It is not
`@Observable` (writing to it re-renders nothing). It is never written to disk, the store, the outbox or an export,
and it is emptied when the store closes (sign-out, account deletion). A new launch starts with an empty set; with the
M14-T59 cache the looks are then finished at first draw, so nothing pops again.

## Timings (constants, all in `BagPopInTiming`)

| What | Value |
| --- | --- |
| Grace before the ghost shows | 0.15 s, then the ghost fades in over 0.2 s |
| Ghost shortest visible time | 0.8 s (M14-T62; only for a ghost that showed) |
| Shimmer period | 1.6 s per sweep (1.2 s moving, 0.4 s rest), linear, repeating |
| Ghost fade out | 0.15 s, at the start of the pop |
| Label pop | scale 0.6 to 1.0, opacity 0 to 1 in the first 0.12 s |
| Picture pop | scale 0.85 to 1.0, same opacity |
| Spring | `.spring(duration: 0.4, bounce: 0.3)`: settles in about 0.4 s, overshoot about 6 % |
| Burst start | 0.08 s after the pop starts (as the label passes full size) |
| Burst length | 0.7 s; each bean fades over its last 40 % |
| Stagger | looks that arrive in one batch pop 0.12 s apart, in reading order |
| Body fade (stock art to the look) | with the pop, over the same reveal as the label (M14-T62) |
| Pulse | `plusLighter`, peak 85 %, 0.7 s, 12 % past the label's edge |
| Reduce Motion fade | 0.25 s ease-out, no scale |
| Ghost fade out on failure | 0.2 s |

## The ghost

- A rounded rectangle on the label spot (`HomeSceneLayout.labelOrigin` and `labelSize`, or the photo label's frame
  for a bag that will carry a front), corner radius 6 % of the label's width.
- Outline: `Theme.ghostOutline` (`Theme.busy`, 2 pt), a soft edge (no dashes). Fill: `Theme.ghostFill` (espresso at
  35 %), so the ghost reads on cream labels and on kraft bags (M14-T62; the first build used cream and was invisible).
- Shimmer: a diagonal band (20 degrees) of `Theme.busy`, clear at both ends, peak 55 % (`Theme.ghostShimmerOpacity`), 40 %
  of the label's width, masked to the ghost's shape, sweeping left to right.
- Colour (owner, 2026-12-11, M14-T62): the outline and the shimmer are `Theme.busy`, the one teal of the palette
  (`#008287`), which means **loading or waiting only, never decoration** (ADR 0032 amendment). It is a non-text
  graphic: 3:1 or more on espresso and on cream, checked in `scripts/check-ios-colours.mjs`. Kraft is not reached (about
  1.7:1), so the dark fill under the outline carries the contrast there.
- The light pulse stays cream with `plusLighter` (bright, whitish). It does not carry a teal rim: a rim would be
  decoration in `Theme.busy`, which the owner's rule forbids. Owner to decide if a rim is wanted.
- Other spinners and loading indicators are not converted to `Theme.busy` yet (follow-up).

## The burst

- **Shape: coffee beans** (proposal). Reason: a bean is the app's own mark (`IconBean`, the rating beans, the
  add-bag burst), so the burst says "your coffee" and not "you won something"; sparkles feel like a game reward and
  compete with the add-bag burst, which already has them. The bean is the existing oval with its crease
  (`BagBurstView.drawBean`), drawn in code.
- **Count:** 14 beans per burst, hard cap 16 (`BagPopInTiming.maxParticles`); `make(count:)` clamps any request.
- **Colours:** `Theme.amber` (dark `#E8942A`) and `Theme.cream` (`#F3E3C8`), alternating, each with a crease in
  `Theme.espresso` (`#2A1810`); two of the fourteen are espresso with a cream crease, for depth.
- **Size:** 5 to 9 pt on the Home shelves, scaled with the bag's width (up to 12 pt on the coffee page's 200 pt bag).
- **Motion:** thrown outward in all directions from the label's centre, speed 0.6 to 1.2 label widths per second,
  light gravity (0.8 label heights per second squared), a slow spin, start delays of 0 to 0.06 s.
- **Drawing:** one `Canvas` in a `TimelineView(.animation)`, as an overlay 24 pt larger than the bag on each side,
  no touches, hidden from VoiceOver. The overlay is removed when the burst ends, so no timeline runs afterwards. On
  the carousel the row is clipped to the scene, so beans at its edge are cut there; that is accepted.
- **At most two bursts at a time** on screen, app-wide (`BagPopInBudget`, a main-actor counter). A third pop in that
  time pops without its burst.

## Reduce Motion

Read from `accessibilityReduceMotion` at the time of the pop. Ghost: the still outline and fill, no shimmer.
Arrival: a 0.25 s fade of the label or picture, no scale, no spring, no burst; the ghost fades out in the same 0.25 s.
All other rules (grace, once per session, off screen) are the same.

## VoiceOver

Nothing is announced. The ghost and the burst are overlays hidden from accessibility; the bag keeps its label
("<coffee>, <roaster>" or the bag's name and score) whether it is in ghost, pop or shown state. No frame changes:
the ghost and the burst do not move anything around them, so the small-phone layouts are not touched.

## Performance budget and how it is checked

- At most 16 beans per burst and at most 2 bursts at a time: at most 32 small paths per frame.
- A ghost's shimmer is one masked gradient with a repeating offset animation; no `TimelineView` for ghosts. At most
  the bags on screen have a ghost (three on the carousel page, three on the Highlight board, the visible part of the
  community board).
- No animation runs for a bag off screen (`onDisappear` stops it, the off-screen rule marks it shown); nothing runs
  in the background.
- The main actor does only the state change per arrival (a set lookup, a few values) and the drawing. No new work is
  added to the look making, which stays behind `BagLookWorkGate`, off the main actor (M14-T56). The `making` input
  is published in the same `LookBatch` groups as the looks; the Home body still reads looks only through per-bag
  lookups.
- **Unit test:** the particle cap (no burst ever makes more than 16 beans; a third concurrent burst is refused).
- **Mac check with Instruments** (in the task's report, not in CI): an iPhone 12-class device (or the oldest phone
  at hand), a build with the look cache emptied, the Home opened so that 10 bags make their looks. Template
  "Animation Hitches" plus "SwiftUI": no hitch longer than one frame (16.7 ms) during ghosts and pops, hitch ratio
  under 5 ms per second, the SwiftUI body count of `ShelfScreen` not higher than before the change for the same run.
  Then open a CoffeeDB roaster with 300 coffees and a coffee page (the M14-T56 path): no freeze,
  `RoasterCoffeeOpenUITests` green.

## Tests

- Unit tests of `BagPopInState`: making to ghost after the grace; finished within the grace is shown with no ghost;
  ghost to popping to shown; picture pop has no burst; once per key per session (a second view of the same key is
  shown at once); a pop cut short is not replayed; background and foreground do not restart anything; arrival off
  screen goes straight to shown; failure goes to plain and never back to ghost; the Reduce Motion path (fade only,
  no shimmer, no burst); the burst budget (two at a time).
- UI test: a bag with a finished look (cache filled by the UI-test fixture) shows no ghost in its first frame and
  none after the app goes to the background and comes back (a DEBUG-only marker `<prefix>-ghost`, like the
  existing `-look` marker). The existing `-CupmarkNoParticles` launch argument also skips the pop's burst, so UI
  tests stay stable.
- `SmallPhoneLayoutUITests` and the smoke set keep passing.

## Open questions for the owner

1. **Beans or sparkles?** The proposal is beans only (amber, cream and a few espresso). Sparkles are possible, but
   the add-bag burst already uses them.
2. **The ghost replaces "whole picture first".** M14-T59 shows the whole picture on the bag while its front is cut.
   This note replaces that in-between step with the ghost, so a bag shows either the ghost or its finished look.
   Is that what you want?
3. **The bag screen.** The top box pops like the shelf (it rarely happens there); the blurred background behind it
   just cross-fades. Fine, or should the bag screen show the finished bag only?
