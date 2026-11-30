# 0045 Nearby roasters and coffee shops with MapKit, on the device

- Status: accepted (owner's option C of 2026-11-29; privacy policy changes accepted by the owner on 2026-11-30)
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
