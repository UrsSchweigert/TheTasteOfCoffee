# Privacy and terms: checklist for the lawyer

Status: working note for the owner and the lawyer. This is not legal advice and nothing here has been reviewed by a lawyer. It lists what the draft pages `site/index.html` and `site/de/index.html` (privacy policy and terms of use) do not settle, what they say that no document in this repository supports, and where they disagree with other documents. Written 2026-12-01 for issue #37, after ADR 0043 to 0053. The public pages carry only the plain-language draft; these gaps are deliberately not on them.

## 1. GDPR gaps to settle

- Controller: identity, postal address, contact, whether an EU representative or a data protection officer is needed (the page has TODO placeholders only).
- Open Food Facts receives the barcodes our server looks up (with a descriptive User-Agent that contains an operator contact address, docs/05). The pages say it receives the barcode and nothing about the user; confirm that this is not a recipient or transfer issue.
- Processors and recipients to list or rule out: AWS EMEA SARL (including CloudFront for the admin page, planned), Apple (Sign in with Apple, StoreKit, Apple Maps, device backups), TestFlight and App Store Connect (analytics and crash data Apple collects), Xcode Cloud. None of the last group is mentioned on the pages.
- Legal bases not stated on the pages: the operator's review of label photos, the feedback message (Art. 6(1)(f) or (a)?), the deletion log, the audit trail of operator actions, placement counters. The subscription record is given as Art. 6(1)(b) by the drafter's reading only.
- Transfer safeguards: "no data leaves the EU" (invariant 6) covers our own storage. Apple and AWS as US-based groups may involve transfers (EU-US Data Privacy Framework, standard contractual clauses); the pages do not discuss this.
- Retention not decided: inactive accounts (no rule exists), anonymous placement counters (ADR 0046 says 24 months, ADR 0048 says "no longer than the audit records"), and the audit trail after account deletion.
- Portability: the contact route and the response time for requests that are not covered by the in-app export and deletion.
- Art. 22: assess whether the plausibility rules of the nightly rebuild (ADR 0035) and the automatic bean checks count as automated decisions with significant effect.
- Art. 13(2)(e): consequences of not providing data (for example, no account without Sign in with Apple).
- Minimum age and the App Store age rating (TODO on the page).
- What the host of the companion page logs (TODO on the page).
- Whether the admin page and the audit trail need their own description of purpose and access.

## 2. Statements on the pages that no document supports

Privacy policy:
- "Only the operator has access to the stored data." ADR 0048 describes the admin page, not access in general.
- "We do not knowingly collect data from children", and "needs an Apple Account" (inferred from Sign in with Apple).
- The admin page "shows usage numbers", "the state of the nightly update and of the catalogue", and lets the operator hide beans and change plausibility limits (ADR 0048; planned, tasks M4-T35 to T40 are blocked).
- The consent text will say that placement taps are counted anonymously (planned in M4-T29, not written).
- Paid placements ("Sponsored") are an owner decision of 2026-11-29 in docs/08, sequenced after launch; no task builds them.
- "Automatic rules limit how much one person can count on one day": paraphrase of ADR 0035 and docs/03.
- Art. 6(1)(b) for the subscription record (see section 1).

Terms of use:
- The contribution licence wording ("non-exclusive", "lasts while sharing is on and your ratings exist") is the drafter's; the brief only asked for a licence limited to aggregates.
- Apple's cancellation rule ("cancel before renewal; Apple's rules say how long before"): generic Apple practice, not in a document.
- "Refunds are decided by Apple": ADR 0046 only says refunds and revocations arrive as signed payloads.
- Leaving ratings that break the fair use rule out of the community numbers: no document defines a process; the owner has not decided other remedies (TODO on the page).
- No prices are stated on purpose: the prices are marked as an assumption in docs/03 and the app reads them from StoreKit.

## 3. Contradictions and open points between the pages and other documents

- Trial start: fixed in the pages. ADR 0046 starts the 30 days at the first `PUT /profile` (end of setting up the account), not at sign-in or Cognito creation. Check that the app text matches.
- Audit trail after account deletion: ADR 0048 point 5 keeps records with the opaque user id for 24 months (the lead's default); the owner may choose a record without the user id instead. The page states the default.
- Trial abuse: deleting the account and signing up again starts a new trial (ADR 0039 and 0046 accept it). The terms do not forbid it.
- Affiliate links: docs/03 lists them as out of scope for version 1; ADR 0053 plans them only after written terms with CoffeeDB and a docs change by the owner. The pages say "in future, if written terms are agreed".
- "No advertising": the old page said so; docs/08 plans labelled paid placements. The page now says "no ad networks" and announces the placements (planned); the lawyer should check the labelling wording ("Anzeige") under German law.
- Open Food Facts attribution in the app (M2-T146, ADR 0011 addendum): the only credit is the page "Sources" in Settings, no line under a photo any more. Check, before a release, that a central page is enough for the ODbL (data) and CC BY-SA 3.0 (pictures), and whether the page must link to Open Food Facts itself (it links the two licence texts only). The website pages and terms name only the ODbL, for data and images; check whether they must name CC BY-SA for the images.
- App Store listing and App Privacy answers (M4-T29, M4-T30, issue #39, ADR 0043 to 0045): must say the same as the pages about location (not collected), feedback text (collected, linked to the account), notes (not collected), own bag names and roasters (ADR 0058: typed, on the phone only, not collected; the pages say so in one list item each, M2-T128), purchases and anonymous counters.
- CoffeeDB paragraph rewritten (review of M7-T16, M7-T17 and M7-T27, 2026-12-06): the pages (site/index.html, site/de/index.html) and the app's page "Sources" (`sources.coffeedb.data`) said the server asks CoffeeDB "only when you use the pick flow ... or open a coffee you saved from it, and only at that moment". The code also asks when the add flow opens (`GET /roaster_countries`, which can make the server build its country list from CoffeeDB) and when the app refreshes a coffee saved from it. The new wording names those moments and a fourth the code has (the server also asks when the app shows such a coffee, for example when a person browses Explore), keeps "only ids and the country filter, nothing about you" and "answers kept at most 24 hours". Goes on issue #37 for the lawyer's review. If M7-T78 drops the sync's own refresh, the refresh sentence may be narrowed then.
- "Roasters near me" and "Browse roasters" (M7-T88, ADR 0070 point 3.8): the pages (site/index.html, site/de/index.html) gain one sentence in "Nearby places": the app also uses the position on the phone to sort the roasters CoffeeDB lists by distance and asks our server only for the lists of the countries around it, never sending the position. The CoffeeDB paragraph now also names the moments the server asks CoffeeDB: the title screen opens (the Explore section's country check), the add flow, the pick flow, browsing roasters and "Roasters near me", and a coffee shown or refreshed. It ends with the GeoNames credit (CC BY 4.0), also on the app's page "Sources". The permission prompt is unchanged ("not sent to Cupmark" stays true: only a country id goes out). Check for #37 that the sentence and the claim "never sending your position" are accurate, and that the App Privacy answers (location used on the device only) still fit.
- Delta for #37 (M7-T78, 2026-12-07): the sync's pull no longer re-reads a coffee saved from CoffeeDB that is already on the phone, so the background refresh of cached coffees is gone. The pull still reads such a coffee once when it is not on the phone yet (a new phone, a coffee saved on another device), and the app still asks when it shows one. The pages (site/index.html, site/de/index.html) now say the server asks CoffeeDB when the app shows a coffee that came from it or loads it onto a phone ("or refreshes" is dropped). A small narrowing only: no new moment, nothing new sent. The app's `sources.coffeedb.data` never named the refresh and is unchanged.
