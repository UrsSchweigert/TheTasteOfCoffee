# 0066 A bag's photo can be taken after saving, and a photo is checked for the shelf label

- Status: accepted (app: M2-T166)
- Date: 2026-12-05
- Decided by: owner (a photo "after the fact", and "instructions or a check on the picture taking screen"); lead (ADR 0014) for everything else
- Changes: M2-T129 (the own photo came only from the describe screen); ADR 0065 (adds the check).

## Context

Until now a bag had an own photo only if one was taken while describing its coffee. On the owner's phone a photo with the package running out of the top gave no shelf label, one with the whole package did, and nothing said why.

## Decision

1. **Where:** the bag screen's "Information" group, above "Wrong coffee?": full-width labelled buttons that work without a photo, outside the title area, so the swipe between bags is untouched. Removing asks first.
2. **At once, not with "Save"**, like "Finished" and the own name: the photo is a file on the phone, not a value of the bag's draft. While another coffee is chosen and not saved the camera button is off, since saving the coffee removes the photo.
3. **On the phone only.** The photo is written straight to `BagLabelPhotoStore`. No upload, no queue record, no outbox operation, not exported, not in the backup. It is therefore not offered for catalogue review; that stays the describe screen's photo.
4. **Instruction:** "Get the whole package in, with some space around it." under the camera button and as an overlay on the system camera that takes no touches.
5. **Check after the shot** with the steps of ADR 0065 on the copy the look is made from. No package or no usable front: a note beside "Retake Photo". It never blocks and never discards the photo. A system request that fails says nothing.

## Consequences

- The check repeats Vision work the look does anyway, once per taken photo, on the device; no cost.
- The check tells whether a photo label can be made, not whether the photo is good; a photo of another side of the package can pass.
- The instruction on the camera is drawn over the system camera, also over its "Retake / Use Photo" step. It was seen in the iOS 27.2 simulator's camera before the shot; the step after the shot and its place on a phone are not confirmed yet.
- The website privacy text names both kinds of photo.

## Addendum M2-T167 (2026-12-05)

From the owner's phone check of #358 and the review of M2-T166:

- **The name on the photo label's strip has the strip's full width** and up to two lines; the score moved to a small cream plate in the photo's top trailing corner. What VoiceOver reads for a bag is unchanged (the bag's face is decorative).
- **The instruction names the four rules** of a shelf label: the front of the package, all of it in view, some space around it, the words sharp and readable. It replaces the sentence of point 4, on the same places, and is now also on the camera of the extra label photos of a saved coffee.
- **The note names the rule that failed**, taken from the existing reasons only: no words on the package (front), a word at the photo's border (all in view), the package larger than the accepted share of the photo (space around it), the package smaller than that share or too few pixels (readable). An irregular outline, a word the label's shape would cut and no package found keep the general note. There is no separate sharpness check; "sharp" is part of the rule only.
- **VoiceOver reads the note once**, when the check's answer arrives (the model posts it), not each time the row scrolls back into view.
- **A line under the bag screen's photo button** says that the photo is saved at once and "Save" is not needed.
- **A coffee change during the write wins.** Every coffee change (saved by the person or pulled) stages the photo's removal; the store counts those removals per bag, and a photo whose bag had one since the photo was taken is removed again when it is written. A bean merged by sync is the same coffee and does not count.

## Addendum M2-T168 (2026-12-05)

ADR 0068: a stored bag writes every change at once, so the camera button is never off for an unsaved coffee and the line under it about "Save" is gone. The rest stands.
