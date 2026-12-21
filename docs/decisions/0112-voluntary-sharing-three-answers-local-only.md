# 0112 Voluntary sharing: three separate answers and a local-only mode

- Status: accepted for the dev-stage lawyer preview (M22); built dark; prod stays as today until the lawyer check passes (M20-T11)
- Date: 2026-12-21
- Decided by: owner (2026-12-21); enforcement split and the held-ratings rule are the lead's recommendation under ADR 0014, the second open for the owner
- Supersedes: ADR [0102](0102-sharing-always-on-with-paid-opt-out.md) in the preview (the always-on and paid opt-out model), the shelf opt-in switch of ADR [0086](0086-operator-shelf-statistics.md) point 4 in the preview, and the "mandatory sharing, no opt-out" idea of the same day. The mandatory-agreement ideas of 2026-12-21 are dead and are not built.

## Context
The owner wants sharing to be the core of the app ("we all find better coffee when we learn from each other") without locking anyone out. ADR 0102 made sharing always on with an opt-out for subscribers; on the same day an idea of a mandatory agreement came up. Both are replaced by a voluntary choice that is made once, in plain words, before sign-in, and can be changed at any time.

## Decision
1. **One screen before Sign in with Apple**, "Coffee gets better together" / "Kaffee wird gemeinsam besser": the mission, five explanation lines, **three separate unticked boxes**, a separate unticked offers switch (ADR 0113) and a Continue button that is always enabled. The texts are in `docs/design/lawyer-preview-texts.md`; the lawyer approves them.
2. **The three answers:** (1) my coffees and ratings go into the community numbers; (2) my shelf goes into the exact statistics that only the Mokiva Team sees (ADR 0086); (3) combined numbers may be used in talks with roasters about deals and discounts. Each is its own box, each is changeable in Settings at any time; turning one on shows the same text again, turning one off stops new sharing at once. Each is stored with a server-set date and the integer version of the text.
3. **Community features need all three.** Fewer than three means local-only mode: the app works on the phone only. No upload of coffees, ratings or shelf, no community numbers, no rankings, no community on your bags. Logging, rating, own statistics, Dial-in help and export work as before. The AI coach does not depend on the sharing answers; it has its own terms (ADR 0114).
4. **Enforcement split.** The server enforces what can enter any number: the nightly rebuild counts a person only with all three answers true; the operator shelf statistics only with answer 2; roaster combined numbers only with answer 3; the coach routes only with the AI-terms answer (`consent.ai_coach`). The app enforces local-only mode. The server does not refuse uploads or community reads in the preview: a modified client could upload, but the data counts nowhere. This is told plainly to the lawyer. Refusing them on the server is follow-up M22-F1, before any prod go.
5. **Ratings made while local-only** are held on the phone and sent only when all three answers are on again (lead recommendation, open for the owner).
6. **Data already shared stays** in the numbers until account deletion, unless the lawyer says otherwise. Turning an answer off stops new sharing at once; on account deletion the person's ratings and shelf leave the numbers with the next nightly update, within a day.
7. **Stored on the profile** (user id only from the token, invariant 3): the three answers, the offers answer, the AI-terms answer, an integer text version for each text and a server-set date. No new string field. `contribute_to_aggregates` becomes answer 1, `contribute_shelf_statistics` answer 2, `ai_coach` the AI-terms answer; new: `contribute_roaster_talks`, `offers` and the versions (M22-T3). Stored values are not rewritten.
8. **Switches.** A build switch in the app, `lawyerPreviewConsent` (false in App Store builds, true in Debug, UI-test and dev TestFlight builds; ADR 0091 pattern), and the existing server switch `/cupmark/<stage>/sharing-enabled` (on in dev, off in prod). With either off nothing changes. No new resource.
9. **The number** in the texts is 5 (ADR 0111).
10. **Superseded and removed later (M22-F3, not here):** `sharing_opt_out`, the computed `sharing` object, the entitlement-based nightly rule (M20-T4), the paid opt-out row, the lapse notice, onboarding screen two of M20-T8, `SharingSyncState` and the `sharingAlwaysOn` switch. Reused: the switch parameter, the consent store record and migration path, the profile PUT sync path, the audit line for consent changes.

## Alternatives
Always on (ADR 0102): simplest, but the lawyer risk is highest and a person cannot say no. A mandatory agreement: locks people out of the app, which the owner rejected. One box for all three purposes: the lawyer would not accept a bundled consent for different purposes. Refusing uploads on the server at once: stronger, costs a server task before the preview; moved to M22-F1.

## Privacy trade-off
Consent is separate per purpose, unticked, withdrawable, versioned and dated, which is the safest shape for the lawyer. The preview's server does not refuse a modified client's upload; the data counts nowhere. Data already shared stays until deletion. Roasters get only combined numbers of at least 5 people, never anything about a person.

## Consequences
Some people will tick nothing and the community numbers will grow more slowly; the app still works for them. A server task (M22-F1) is needed before any prod go. No cloud cost, no new resource, no invariant changed. Follow-up: M22-F4 replaces the coach session review (ADR 0078 opt-in) by a rating plus a skippable typed reason; that is a later ADR and is not written here.
