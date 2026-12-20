# 0045 Nearby roasters and coffee shops with MapKit, on the device

- Status: accepted (owner's option C of 2026-11-29; privacy policy changes accepted by the owner on 2026-11-30); superseded in part by ADR 0074 (the place permission is asked at the first tap, not at the first showing)
- Date: 2026-11-30
- Decided by: owner (option C, the free tier, the privacy text); agent (lead) for the details below

## Context
The owner asked for roasters within 50 km and coffee shops within 1 km of the user, both radii configurable. Options were OpenStreetMap through the backend (B) and MapKit on the device (C). The owner chose C, in the free tier.

## Decision
- **Search:** `MKLocalSearch` on the device behind a protocol. Coffee shops use the `cafe` points-of-interest category; roasters use a fixed natural-language phrase per language (a catalogue string, never typed by the user), because MapKit has no roaster category. Results are sorted by distance, at most 25.
- **Location:** when in use only, asked once at the first showing of the title screen after onboarding, one position per search, no background location. The app reads the saved status afterwards and does not nag; a refusal shows one tile with a button to the Settings app. Not-determined after "Allow Once" ends shows the system prompt again when the user taps the button: that is iOS's own behaviour.
- **Data:** results are shown from memory only; never stored, cached on disk or sent to a Cupmark server (Apple's terms for map data; invariant 1). The two radius ids (vocabulary v4), a switch and an "asked" flag are kept on the device only.
- **Privacy:** location is used on the device for the search and is not collected by Cupmark. The search itself goes to Apple's map service, and the privacy policy says so. The privacy manifest declares no collected location; `NSLocationWhenInUseUsageDescription` is set (en, de). The owner accepted the policy text on 2026-11-30; the App Privacy answers are set by the owner and checked by the lawyer.
- **Cost:** none. No backend, no cloud resource, no third-party SDK.

## Consequences
- A 50 km roaster list may be thin (MapKit returns about 25 results and may throttle); the owner's device check judges it. If too thin, option B is reconsidered with its cost.
- The companion page's "no location" claim is replaced (site, en and de).

## Addendum 2026-12-07 (ADR 0074 e, M14-T8): the prompt on demand

- The system location prompt appears only after a tap on the nearby tile's button, no longer at the first showing of the title screen. Same data, same consent text, same when-in-use rule, nothing stored or sent; only the moment is later, and no location is read before the tap. The tile shows one short sentence, the rest behind its (i). Costs nothing.

## Addendum 2026-12-01 (owner request, M2-T89): tile content, background, duplicates, empty strips
- **Tile:** the place name and the city, two lines, next to the amber bean icon (`IconBeanAmber`, for roasters and coffee shops alike; the cup shot icon is no longer used on tiles). No distance and no address on the tile; VoiceOver still reads name, city, address and distance, and the hint is unchanged. `NearbyPlace.city` is the placemark's locality: untrusted map text like the name, shown with `Text(verbatim:)`, never stored or sent; when it is empty the name is on one line.
- **Background (the scrim part is superseded, see the addendum of 2026-12-12):** each tile has one of 50 close-up photos of the roasting process (`NearbyRoast01` to `NearbyRoast50`), chosen from the name only: normalise the name (trim, fold diacritics and case, lower case, collapse white space), take FNV-1a 64 bit over its UTF-8 bytes, index = hash modulo 50 (0 is `NearbyRoast01`). The same name gets the same photo on every launch and device (Swift's `hashValue` is random per launch and is not used). The photo fills the tile (`scaledToFill`, clipped, no effect on the tile's size) under an espresso scrim of 72 % (leading) to 90 % (trailing); cream text on a white pixel under the weakest end is above 5:1, pinned by `scripts/check-ios-colours.mjs`. With Reduce Transparency the tile is a solid espresso plate. The photos are decoration and hold no text; they are static app assets (no network, no cost).
- **Duplicates:** places with the same normalised name are listed once. Within a strip the closer one stays; across both strips (a roastery with a cafe often appears in both searches) the strip where the place is closer keeps it, and on an exact tie the roaster wins. The limit of 25 is applied after this.
- **Empty strips:** a strip whose search worked and found nothing is not shown (no heading, no note); with both empty the whole nearby section shows nothing. Searching, error with Retry, the permission tile and the switched-off state are unchanged. The two "no ... found" strings are removed from the catalogue.

## Addendum 2026-12-12 (M14-T65): the colour of the tile photos comes back
- **Why:** the owner found the tiles dark and nearly colourless: the 72 % to 90 % espresso scrim over the roast photos killed their colour.
- **What changed:** the photo has no scrim and no plate and keeps its colour, under the tile's own 14 pt corners. The cream name and town carry a soft dark text shadow instead (`nearbyTextShadow()`, `Theme.swift`: two stacked shadows, black at 60 % with a radius of 3 and at 35 % with a radius of 8). This shadow is the lead's choice of 2026-12-12, not an owner decision; the owner may ask for a plate or another treatment later.
- **Icon:** the bean or roaster icon on a nearby tile is about 70 % of its former size (`ThemeIcon.nearbyTileShare`). The whole tile scales, so the mark keeps its clear space; the tile keeps its size, and the touch area is the whole tile.
- **Reduce Transparency:** the special case is removed. The tile always shows its photo, with the same shadow.
- **Legibility:** on bright photos the cream text relies on the shadow. A plate was built and tested first (espresso at 75 % behind the text, about 6:1 over a pure white pixel) and was not kept. Text over a photo cannot be computed from the pixels, so `scripts/check-ios-colours.mjs` lists no pairing for it; the legibility is judged on the device.
- **Photos:** the 50 photos are not grey (median mean chroma about 0.16 on a 0 to 1 scale; a few, such as `NearbyRoast46`, are dark slate with little colour, which is the photo itself). They are not regenerated, and no tint or darkening is added.
- **Unchanged:** the photo choice by name, the sizes, the accessibility labels and hints, and the tile's touch area.
