# 0087 Sharing consent on by default, switchable off by anyone (planned, pending the lawyer)

- Status: superseded by ADR 0102 on 2026-12-16 (sharing always on for free people, opt-out for subscribers); was: proposed, built dark; nothing ships and the default stays off until the lawyer check passes (M16-T20)
- Date: 2026-12-09
- Decided by: owner (2026-12-09). The owner first asked that free users could not turn sharing off; after the warning below that consent must be a free choice, the owner chose: on by default, and anyone, free or paid, can still switch it off.
- Related: ADR 0017 and D1 (opt-in to aggregates), ADR 0043 and ADR 0059 (consent text that names the receivers), ADR 0086 (shelf statistics).

## Context
Today the consent to community aggregates (`contribute_to_aggregates`) is an opt-in: false until the person agrees on onboarding screen two (M14-T21). The owner wants more data and asks that the consent is on by default. ADR 0086 adds a second flag, `contribute_shelf_statistics`, that should follow the same default as the lawyer approves.

## Legal risk, in plain words
A box that is already ticked is generally not valid consent under the GDPR (the CJEU's Planet49 ruling of 2019 and the guidance after it): consent needs a clear, active act. If the sharing runs only on a pre-set switch, the data may be processed without a valid legal basis, which can mean fines and an order to delete the data collected that way. Data protection authorities and the app stores look at this. So this ADR does not make the change; it plans it and stops at a lawyer.

The lawyer must decide one of three outcomes:
1. The pre-set switch is acceptable as it is described (unlikely for consent).
2. The sharing rests on another legal basis (for example legitimate interest, with a balancing test and an objection right) and the screen is a notice with an easy "turn off", not a consent.
3. It must stay an active tick (what the app does today) and this ADR is withdrawn.

## Decision (when the lawyer says yes, in the shape the lawyer approves)
1. **New people.** The onboarding consent page shows the switch pre-set to on, with the short text of what is shared, who sees it and what never is, and a clear way to turn it off on that same page (one tap, no extra screen). The wording and whether it is called consent are the lawyer's.
2. **Settings.** A Settings row shows the state and switches it off or on at any time, for free and paid people alike. Turning it off removes the person's ratings from the community numbers at the next nightly run (ADR 0035, unchanged).
3. **Existing people.** Everyone who already has a stored choice keeps it. No stored value is ever flipped silently, in the app or on the server. A person whose account was created before the change is asked again only if the lawyer says so; then the question is shown once as a real choice. An older app build still does a full replace of the profile, so it sets `contribute_shelf_statistics` to false (the safe direction); it never sets a flag to true.
4. **The shelf statistics flag** (`contribute_shelf_statistics`, ADR 0086) follows the same default only if the lawyer approves that exactly; until then it stays off by default as ADR 0086 says. It is a separate purpose and may need a different answer.
5. **Built dark.** The change sits behind a switch that is off in every stage and in every build until M16-T20 is done. The default stays off until then, so no one is shared by default before the lawyer's answer. A server-side old value is never rewritten by the change.
6. No change to which data is shared, to the minimum of 3 raters (ADR 0079) or to any invariant. The consent text and the privacy page change (they must say the default and how to turn it off). No new resource and no cloud cost.

## The reason shown on the onboarding page (owner, 2026-12-09)
Onboarding screen two lists both sharing choices (ratings in community numbers, and shelf contents in combined statistics seen by the operator) as short plain lines, each with the reason: the combined numbers help us evaluate coffees and negotiate deals and discounts with roasters, which benefits the people who use the app. Both switches are pre-set as this ADR says and are clearly changeable on that page.

Honesty rule: the text never says that sharing is mandatory or "necessary" to use the app. Everything works with both switches off, so it says "helps us", never "required" or "needed". The commercial purpose (negotiating deals with roasters using combined data) is named in this text, in the full text behind the info icon and on the privacy page.

Data rule: no personal or per-person data is passed to roasters, ever. Only combined numbers leave the operator, and only with at least 3 distinct people (ADR 0079). The exact admin-only shelf numbers of ADR 0086 never leave the operator.

Text proposals (not in the app; the lawyer approves the final words; the screen keeps the three short lines of M14-T21):
- en, ratings: "Share my ratings in combined numbers. This helps us compare coffees and negotiate deals and discounts with roasters. No names, no single ratings."
- en, shelf: "Count my shelf in combined statistics. Only we see them, without your name. They help us negotiate deals and discounts with roasters."
- en, line under both: "Everything works with these off. You can change this any time in Settings."
- de, ratings: "Meine Bewertungen in gemeinsamen Zahlen teilen. Das hilft uns, Kaffees zu vergleichen und Angebote und Rabatte mit Röstereien auszuhandeln. Keine Namen, keine einzelnen Bewertungen."
- de, shelf: "Mein Regal in gemeinsamen Statistiken mitzählen. Nur wir sehen sie, ohne deinen Namen. Sie helfen uns, Angebote und Rabatte mit Röstereien auszuhandeln."
- de, line under both: "Alles funktioniert auch ohne. Du kannst das jederzeit in den Einstellungen ändern."

## Alternatives
- Free users cannot turn sharing off: rejected by the owner after the warning; consent must be a free choice, and a forced share is not valid consent.
- Keep the active opt-in: the safest, kept until the lawyer answers.
- Flip existing people to on silently: rejected, it is the clearest breach.

## Consequences
More people share by default if the lawyer allows it; fewer if people turn it off. The App Privacy answers and the privacy and terms pages follow the lawyer's text. Addendum lines are added to ADR 0043 and ADR 0059 (below their bodies); their texts are not edited. Tasks M16-T16 to M16-T20 in `backlog/BACKLOG.md`.
