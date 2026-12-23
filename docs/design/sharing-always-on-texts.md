# Sharing always on: the texts (M20-T5)

Drafts in English and German for ADR 0102 (sharing always on, opt-out for subscribers). Docs only: nothing here is in the app, the site or the contract yet. Every line below is a **proposal, the lawyer approves** (M20-T11). The app is called Mokiva. German uses "du". Wording follows the existing onboarding and Settings strings: plain, short, no technical terms.

## Honesty checklist (read this first)

A text in this file, and every later string built from it (M20-T8, T9, T10, T12, the privacy page, the App Privacy answers), must pass all six checks. The reviewer ticks them for each text.

1. **No lost function.** No text says or hints that the app stops, loses a function or gets worse without sharing. Test: search the text for "need", "without sharing", "otherwise", "only works", "ohne Teilen", "sonst", "funktioniert nur". Any hit must be about the community numbers only.
2. **What depends, what does not.** Where a text names a dependency, it names only these: the community numbers (the community overall score, the bean page, the method breakdown), top recipes, rankings and the community score a free person sees after rating a coffee (give-to-get). Where it names what works anyway, it uses only: the log, the personal statistics, Dial-in help, the AI coach and the export. Test: each named item is in the table below, on the correct side.
3. **The purpose is named.** The full text and the privacy paragraph say that combined numbers of at least 5 people are used to evaluate coffees and to negotiate deals and discounts with roasters, and that roasters get no personal or per-person data, only combined numbers of at least 5 people. The three short lines may leave the roasters out, but the full text behind the info icon must have them.
4. **No consent wording.** No text contains "consent", "agree", "accept", "allow", "Zustimmung", "zustimmen", "einverstanden" or "erlauben" about the sharing, and no screen shows a tick box or a switch for it for people without a subscription. Test: search for these words. The switch for subscribers is a feature of the subscription ("Share my coffees and ratings", on by default), not a consent.
5. **The facts are exact.** Combined numbers only for at least 5 different people; nobody sees names, per-person data or single ratings; the opt-out is for subscribers only, in Settings; the opt-out ends with the subscription, and then all the person's ratings count again; the 30-day trial counts as free (no opt-out, sharing is on).
6. **Same everywhere.** The onboarding, Settings, notices, privacy page and App Privacy answers say the same facts. A change to one is a change to all.

What really depends on shared data, checked against `docs/04-specification.md` and the code (2026-12-17):

| Depends on shared data | Source |
| --- | --- |
| Community overall score of a coffee, bean page (raters, mean, spread, buy-again, flavour notes), method breakdown | docs/04 "Bean page", "Method breakdown"; shown only with at least 5 distinct raters |
| Top recipes | docs/04 "Top recipes" (paid; at least 20 raters of the method, 3 per parameter) |
| Rankings | docs/04 "Rankings" |
| For free people, the community score of a coffee they rated themselves (give-to-get) | docs/04 "Give-to-get", ADR 0046 point 4 |

| Works with no sharing at all | Why it is true |
| --- | --- |
| Scanning, the coffee catalogue, the brew log, ratings in the person's own log | Local store and sync of the own log; no read of community data |
| Personal statistics and taste profile | Computed on the phone from the own log |
| Dial-in help | Built from the person's own brews; `backend/src/coach` and the advice code read no community data (grep for aggregate and community: no hit) |
| The AI coach | Request of ids and numbers from the own log (ADR 0078); no community data |
| Export | The person's own data (CSV) |

Who sees combined numbers (checked against docs/04, ADR 0046 and `backend/src/api/routes/community.ts`, `paidUnless`): subscribers see all of them, including top recipes (`/beans/{bean_id}/recipes/top` is paid, no exception) and rankings (paid). A free person (and a trial person after the trial) sees only the overall score of a coffee they rated themselves (give-to-get). Not "all people who use the app", and not "people who rated the same coffee" for everything.

Notes for M20-T8, T9, T10:
- The existing string `onboarding.consent.short.seen` ("Seen as community figures per coffee by subscribers and by people who rated the same coffee") is imprecise in the same way. The proposal in text 1 replaces it, so M20-T8 does not reuse it.
- German forms: use "Abonnentinnen und Abonnenten" where it fits a sentence, as in the app's existing consent text. The Settings group "Abo" and the button "Abos ansehen" are the app's strings.
- English names the feature "Dial-in help" (`paywall.feature.dial_in`); German uses "Einstellhilfe". M20-T8 uses the app's existing string for it.
- Text 8 names the purpose in "Wir nutzen sie auch ... zu verhandeln" (checklist item 3).

## Where each text goes

| Text | Later task | Place | Key family (suggestion) |
| --- | --- | --- | --- |
| 1. Three short lines | M20-T8 | Onboarding screen two, three lines, no switch, no tick box, Skip does not skip them | `onboarding.sharing.short.shared`, `.seen`, `.never` |
| 2. Full text | M20-T8 | Behind the info icon on onboarding screen two (replaces `onboarding.consent.message` and `onboarding.consent.not_shared` while the build switch is on) | `onboarding.sharing.message` |
| 3. Settings, free people (and trial) | M20-T9 | Privacy group, row explains sharing, with "View plans" | `settings.sharing.free.*` |
| 4. Settings, subscribers | M20-T9 | Privacy group, switch with explanation | `settings.sharing.paid.*` |
| 5. Lapse notice | M20-T10 | One-time notice after sign-in, shown once | `sharing.notice.lapse.*` |
| 6. Tester notice | M20-T10 | One-time notice for people who used the app under the opt-in | `sharing.notice.tester.*` |
| 7. What's new lines | M20-T12 | Release entry of the build that carries the change | `whats_new.r<n>.line<m>` |
| 8. Privacy page paragraph | M20-T13 | `site/privacy/` and `site/de/privacy/` | not in the app |
| 9. App Privacy answers | M20-T13 | App Store Connect (owner) | not in the app |

## 1. Onboarding screen two: the three short lines

Proposal, the lawyer approves.

**What is shared**
- EN: "Your coffees and ratings go into the common database, with the brew method and recipe values. Never your name or account."
- DE: "Deine Kaffees und Bewertungen kommen in die gemeinsame Datenbank, mit Zubereitungsart und Rezeptwerten. Nie dein Name oder Konto."

**Who sees it**
- EN: "Others see only combined numbers, and only once at least 5 different people have rated a coffee. Subscribers see all of them. Without a subscription you see a coffee's overall score only for coffees you rated yourself."
- DE: "Andere sehen nur zusammengefasste Werte, und erst wenn einen Kaffee mindestens 5 verschiedene Personen bewertet haben. Abonnentinnen und Abonnenten sehen alle. Ohne Abo siehst du den Gesamtwert eines Kaffees nur für Kaffees, die du selbst bewertet hast."

**What never is**
- EN: "Never shown to anyone: your name, a single rating or anything per person. Roasters get combined numbers of at least 5 people, nothing about you."
- DE: "Nie sichtbar für andere: dein Name, eine einzelne Bewertung oder etwas pro Person. Röstereien bekommen nur zusammengefasste Werte von mindestens 5 Personen, nichts über dich."

Under the lines, one short line (proposal, the lawyer approves):
- EN: "Subscribers can switch this off in Settings."
- DE: "Abonnentinnen und Abonnenten können das in den Einstellungen ausschalten."

## 2. The full text behind the info icon

Proposal, the lawyer approves.

- EN: "Mokiva has community numbers for each coffee: average scores, the most common flavour notes, top recipes and rankings. They exist because everybody's coffees and ratings go into one common database. That includes your coffees and your rated brews, also earlier ones, together with the brew method and the recipe values. It never includes your name or your account.

  Nobody sees names, data of a single person or a single rating. A coffee's numbers are shown only once at least 5 different people have rated it. Subscribers see all the community numbers, including top recipes and rankings. People without a subscription see a coffee's overall score only for coffees they rated themselves. The numbers are rebuilt every night and are usually up to a day old.

  We also use the combined numbers to evaluate coffees and to negotiate deals and discounts with roasters. Roasters never get personal or per-person data, only combined numbers of at least 5 people.

  Your own log, your statistics, Dial-in help, the coach and the export work the same whether or not your ratings are in the common numbers. Subscribers can switch sharing off in Settings. That choice lasts as long as the subscription."

- DE: "Mokiva hat für jeden Kaffee Werte der Community: Durchschnittsbewertungen, die häufigsten Aromen, Top-Rezepte und Ranglisten. Es gibt sie, weil die Kaffees und Bewertungen aller in eine gemeinsame Datenbank fließen. Dazu gehören deine Kaffees und deine bewerteten Brews, auch frühere, zusammen mit der Zubereitungsart und den Rezeptwerten. Nie dazu gehören dein Name oder dein Konto.

  Niemand sieht Namen, Daten einer einzelnen Person oder eine einzelne Bewertung. Die Werte eines Kaffees werden erst gezeigt, wenn ihn mindestens 5 verschiedene Personen bewertet haben. Abonnentinnen und Abonnenten sehen alle Community-Werte, auch Top-Rezepte und Ranglisten. Wer kein Abo hat, sieht den Gesamtwert eines Kaffees nur für Kaffees, die er oder sie selbst bewertet hat. Die Werte werden jede Nacht neu berechnet und sind in der Regel bis zu einen Tag alt.

  Wir nutzen die zusammengefassten Werte auch, um Kaffees zu bewerten und um mit Röstereien über Angebote und Rabatte zu verhandeln. Röstereien bekommen nie persönliche Daten oder Daten einzelner Personen, nur zusammengefasste Werte von mindestens 5 Personen.

  Dein eigenes Tagebuch, deine Statistik, die Einstellhilfe, der Coach und der Export funktionieren genauso, egal ob deine Bewertungen in den gemeinsamen Werten sind. Abonnentinnen und Abonnenten können das Teilen in den Einstellungen ausschalten. Diese Wahl gilt, solange das Abo läuft."


## 3. Settings, free people (also in the 30-day trial)

Proposal, the lawyer approves. No switch. A "View plans" button.

- EN title: "Sharing"
- EN: "Your coffees and ratings are part of the community numbers. Nobody sees your name or a single rating, and numbers are shown only for at least 5 people. Subscribers can switch sharing off. In the free first month sharing is on for everyone."
- EN button: "View plans"
- DE title: "Teilen"
- DE: "Deine Kaffees und Bewertungen sind Teil der Community-Werte. Niemand sieht deinen Namen oder eine einzelne Bewertung, und Werte gibt es erst ab 5 Personen. Abonnentinnen und Abonnenten können das Teilen ausschalten. Im kostenlosen ersten Monat ist das Teilen für alle an."
- DE button: "Abos ansehen" (the app's existing string `settings.subscription.plans`)

## 4. Settings, subscribers

Proposal, the lawyer approves. A switch, on by default, as a feature of the subscription.

- EN switch: "Share my coffees and ratings"
- EN: "With the switch off, your ratings leave the community numbers at the next nightly update, usually within a day. Your own log does not change. The switch works while your subscription runs. If it ends, your ratings count again."
- DE switch: "Deine Kaffees und Bewertungen teilen" (the app says "Deine", never "Meine": the retired-words rule, ADR 0074 f)
- DE: "Ist der Schalter aus, verschwinden deine Bewertungen bei der nächsten nächtlichen Aktualisierung aus den Community-Werten, in der Regel innerhalb eines Tages. Dein eigenes Tagebuch ändert sich nicht. Der Schalter gilt, solange dein Abo läuft. Endet es, zählen deine Bewertungen wieder."

## 5. One-time notice: the opt-out ended with the subscription

Proposal, the lawyer approves. Shown once, after sign-in, when the app learns that an opt-out no longer holds.

- EN title: "Your subscription ended"
- EN: "Your ratings count in the combined numbers again, including those you made while sharing was off. Nobody sees your name or a single rating. You can switch sharing off again with a subscription."
- EN button: "Got it"
- DE title: "Dein Abo ist beendet"
- DE: "Deine Bewertungen zählen wieder in den zusammengefassten Werten, auch die, die du bei ausgeschaltetem Teilen gemacht hast. Niemand sieht deinen Namen oder eine einzelne Bewertung. Mit einem Abo kannst du das Teilen wieder ausschalten."
- DE button: "Verstanden"

## 6. One-time notice for testers

Proposal, the lawyer approves. Shown once to people who used the app under the old opt-in and whose sharing was off or unset, because the rule changed for them.

- EN title: "How sharing works now"
- EN: "From now on everybody's coffees and ratings go into the common database, including yours. Others see only combined numbers, from at least 5 different people, never your name or a single rating. Subscribers see all of them; without a subscription you see a coffee's overall score only for coffees you rated yourself. Roasters get only combined numbers of at least 5 people. Subscribers can switch sharing off in Settings. Your own log, statistics and export work as before."
- EN button: "Got it"
- DE title: "So funktioniert das Teilen jetzt"
- DE: "Ab jetzt fließen die Kaffees und Bewertungen aller in die gemeinsame Datenbank, auch deine. Andere sehen nur zusammengefasste Werte, von mindestens 5 verschiedenen Personen, nie deinen Namen oder eine einzelne Bewertung. Abonnentinnen und Abonnenten sehen alle; ohne Abo siehst du den Gesamtwert eines Kaffees nur für Kaffees, die du selbst bewertet hast. Röstereien bekommen nur zusammengefasste Werte von mindestens 5 Personen. Abonnentinnen und Abonnenten können das Teilen in den Einstellungen ausschalten. Dein Tagebuch, deine Statistik und der Export funktionieren wie bisher."
- DE button: "Verstanden"

## 7. What's new lines (M20-T12, two lines)

Proposal, the lawyer approves.

- EN: "Your coffees and ratings now go into the community numbers, with no names and only for at least 5 people." / "Subscribers can switch sharing off in Settings."
- DE: "Deine Kaffees und Bewertungen fließen jetzt in die Community-Werte, ohne Namen und nur ab 5 Personen." / "Abonnentinnen und Abonnenten können das Teilen in den Einstellungen ausschalten."

## 8. Privacy page paragraph

Proposal, the lawyer approves. Replaces the list item "Your choice about averages" and the start of "Community averages" on the page. The legal basis is the lawyer's to name (ADR 0102, checklist section 5); the sentence in square brackets is a placeholder and must not be published as is.

- EN: "**Sharing your coffees and ratings.** Your coffees and your rated brews, with the brew method and the recipe values, go into one common database, linked to your pseudonymous account identifier and never to a name. We use them to build combined numbers per coffee: average scores, flavour notes, top recipes and rankings. A combined number is shown only when at least 5 different people contributed to it. Nobody sees names, data of a single person or a single rating. Subscribers see all the combined numbers, including top recipes and rankings; people without a subscription see a coffee's overall score only for coffees they rated themselves. We also use the combined numbers to evaluate coffees and to negotiate deals and discounts with roasters; roasters get no personal or per-person data, only combined numbers of at least 5 people. [Legal basis: to be named by the lawyer.] People with a subscription can switch sharing off in Settings; their ratings then leave the combined numbers at the next nightly update. The choice ends with the subscription, and then all your ratings count again. The 30-day trial counts as free. The log, statistics, Dial-in help, coach and export do not depend on sharing. Deleting your account removes your data. The combined numbers are rebuilt every night."
- DE: "**Teilen deiner Kaffees und Bewertungen.** Deine Kaffees und deine bewerteten Brews, mit Zubereitungsart und Rezeptwerten, kommen in eine gemeinsame Datenbank, verknüpft mit deiner pseudonymen Konto-Kennung und nie mit einem Namen. Wir bauen daraus zusammengefasste Werte je Kaffee: Durchschnittsbewertungen, Aromen, Top-Rezepte und Ranglisten. Ein zusammengefasster Wert wird nur gezeigt, wenn mindestens 5 verschiedene Personen dazu beigetragen haben. Niemand sieht Namen, Daten einer einzelnen Person oder eine einzelne Bewertung. Abonnentinnen und Abonnenten sehen alle zusammengefassten Werte, auch Top-Rezepte und Ranglisten; wer kein Abo hat, sieht den Gesamtwert eines Kaffees nur für Kaffees, die er oder sie selbst bewertet hat. Wir nutzen sie auch, um Kaffees zu bewerten und um mit Röstereien über Angebote und Rabatte zu verhandeln; Röstereien bekommen keine persönlichen Daten und keine Daten einzelner Personen, nur zusammengefasste Werte von mindestens 5 Personen. [Rechtsgrundlage: nennt die Anwältin oder der Anwalt.] Wer ein Abo hat, kann das Teilen in den Einstellungen ausschalten; die Bewertungen verschwinden dann bei der nächsten nächtlichen Aktualisierung aus den zusammengefassten Werten. Die Wahl endet mit dem Abo, danach zählen wieder alle deine Bewertungen. Die 30 Tage Testzeit zählen als kostenlos. Tagebuch, Statistik, Einstellhilfe, Coach und Export hängen nicht vom Teilen ab. Löschst du dein Konto, werden deine Daten gelöscht. Die zusammengefassten Werte werden jede Nacht neu berechnet."

## 9. App Privacy answers (draft for App Store Connect)

Proposal, the lawyer approves. For everyone, once the switch is on in an App Store build. This replaces the "optional, if you agree" parts of today's answers. Entries for feedback, purchases and the other features are unchanged and not repeated here. Shelf statistics (ADR 0086) stay a separate opt-in and are not part of this table.

| Data type (Apple's list) | What it is | Collected | Linked to the person | Used for tracking | Purposes |
| --- | --- | --- | --- | --- | --- |
| Other User Content | Coffees (ids from the closed list), brew method and recipe values, ratings and flavour notes from the closed list | Yes, for everyone | Yes (pseudonymous account identifier; no name, no email) | No | Analytics (combined community numbers); Product Personalization (community numbers shown to people); App Functionality |
| Usage Data, Product Interaction | The same ratings and brews, counted into the nightly combined numbers | Yes, for everyone | Yes | No | Analytics |
| Name, email, contacts, location | Not asked by this feature | No | | | |

Notes for the lawyer and for M20-T13:
- Apple's purpose list has no entry for "negotiating deals with roasters". Analytics is the nearest. Ask whether it must be named elsewhere, in the privacy page for example, and whether that use of combined numbers changes any answer.
- No third-party advertising and no tracking (no data is linked with other companies' data), so "used for tracking" stays No.
- Whether Apple reads "Other User Content" or "Usage Data" for ratings is the lawyer's and the owner's call; the table lists both until it is settled.
- Under App Review 5.1.1 the answers must match what the app does, so these answers change in the same release as the switch.
