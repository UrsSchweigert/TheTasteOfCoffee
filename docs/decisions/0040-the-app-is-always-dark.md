# 0040 The app is always dark

- Status: accepted
- Date: 2026-11-29
- Decided by: lead (ADR 0014); no cloud cost

## Context

The owner turned the phone to light mode and reported (2026-11-29): "the boxes are very light. can you lock the app to permanently be in dark mode?" The look of the app (marble art, espresso plates, cream text; ADR 0032 and the title screen look) is designed dark; the light values of the colour sets were never the intended look.

## Decision

The app always renders in its dark appearance, whatever the system setting. `UIUserInterfaceStyle` = `Dark` in `ios/Config/Info.plist` makes the status bar, system sheets, pickers, alerts, the share sheet and the launch screen follow; `.preferredColorScheme(.dark)` at the root views is belt and braces. It is not offered as a setting.

## Alternatives

- Follow the system: rejected, the light appearance looks wrong and was never designed.
- An in-app setting (system, light, dark): rejected for now, it adds a screen and a light look to design and test.

## Consequences

- The light values of the colour sets are no longer shown. They stay in the catalogue as the fallback, and `scripts/check-ios-colours.mjs` keeps checking both, so a later light mode needs no art or contrast work.
- Code that reads `colorScheme` always takes its dark branch.
- A Settings switch is possible later without redoing the colours.
