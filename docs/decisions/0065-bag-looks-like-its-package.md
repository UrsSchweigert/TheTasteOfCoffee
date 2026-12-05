# 0065 The shelf bag looks like its package, made on the phone

- Status: accepted (app: M2-T156)
- Date: 2026-12-05
- Decided by: owner for the look (2026-12-04 and 2026-12-05: colour and label, a cream strip under a photo label, the soft blur behind the bag screen, on the device only, today's bag without a photo or with a poor result); lead (ADR 0014) for everything else
- Changes: M2-T145's coloured layer stays only for bags without a look.

## Context

The owner wants a bag with a photo to resemble its package (issue #310), with what iOS 17 includes: no generative AI, no service, no SDK, nothing uploaded, no cost. Samples from six Open Food Facts pictures showed that an automatic quality check can miss a cut-off brand name, and that the Vision foreground mask may not work in the simulator.

## Decision

1. **Source:** the first source of the bag screen's package photo (M2-T129): the own label photo, else the Open Food Facts picture. A poor own photo does not fall back to the catalogue picture, so the shelf never shows another picture than the bag screen.
2. **Levels.** No package mask (the request fails, finds nothing, or the package is under 8 % or over 95 % of the photo): the bag as before. With a mask: the bag art tinted in the main colour, and the blurred background. With a front that passes the checks: also the photo label.
3. **The photo label is refused when in doubt:** package under 15 % or over 94 % of the photo; a large word (at least 60 % of the tallest line) at any border; where the package runs over the top, any word within 8 % of it; where it runs over another border, a large word near it; fewer than two level lines of text; an irregular outline; a large word the label's shape would cut; too few pixels; the text request failing. On the six samples this gives labels for four, refuses the shop-shelf photo (cut brand) by itself, and refuses the clipped glossy bag, which the samples had shown with its brand partly hidden.
4. **Text recognition is used for places only.** `VNRecognizeTextRequest` gives the boxes of lines; no recognised string is read, kept or sent. It is not an input of the person's, so invariant 1 is not touched.
5. **Background:** the package alone on a 66 by 143 grid, stretched, blurred, toned so that cream has 4.7 : 1 against the brightest pixel, and checked: below 4.5 : 1 there is no background. Reduce Transparency and Increase Contrast drop it, as they drop the layer of M2-T145. The app is always dark (ADR 0040), so there is one appearance.
6. **Cache:** one file per bag in the account's label photo folder (`Looks/`), with a version number of the picture work. Not in the SwiftData store (no schema change), not backed up, synced or exported. Also a photo that gives no look is recorded, so it is not worked on again; a failed request (the picture did not load, or the work could not run) is not recorded on disk; it is remembered in memory and tried again when the app is next started or comes to the foreground.
7. **Testing:** the system requests sit behind `PackageVision`; unit and UI tests give a known mask and word places.

## Consequences

- The shelf asks our API for the catalogue picture of each bag without an own photo until it has a result, and at most once per start or return to the foreground while that fails.
- The shelf and the background show a changed (cut, straightened, blurred) Open Food Facts picture, licensed CC BY-SA 3.0. Whether the credit on the Sources page covers an adaptation is for the lawyer item (issue #37).
- The own label photo may be of a side or the back of the package; then the bag looks like that side.
- How well the mask and the checks work on the person's own photos is only known from a phone.
