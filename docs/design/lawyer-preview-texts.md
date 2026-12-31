# Lawyer preview: the texts (M22-T2)

Texts in English and German for the dev-stage lawyer preview (ADR 0112, 0113, 0114; the number is 5, ADR 0111). Unless a section says that its words are in the app, nothing here is in the app, the site or the contract yet. **Every line is a proposal, the lawyer approves** (M20-T11, M22-T18). The title, the mission, the five lines, the three boxes, the AI terms and the buttons are the owner-confirmed drafts of 2026-12-21; the other lines are written in the same tone. The app is called Mokiva. German uses "du". The word is "Mokiva Team", never "operator".

Each row has a stable key. M22-T9 to T15 use the key as the string catalogue key (prefix `consent.` for onboarding and Settings, `aiterms.` for the AI terms). `scripts/lawyer-preview-texts.test.mjs` checks that every key has an English and a German text.

## Checklist (the reviewer ticks it for each text)

1. **Honest wording.** No text says a function breaks without sharing, except the named community features: community numbers, rankings, top recipes and community on your bags. Logging, rating, own statistics, Dial-in help and export work without sharing, on the phone.
2. **The number is 5.** "At least 5 different people", nowhere 3.
3. **"Mokiva Team"**, never "operator" or "Betreiber".
4. **Du form** in German.
5. **No health data.** The AI terms ask people not to type health or personal data, and no text asks for it.
6. **Same everywhere.** Onboarding, Settings, the privacy page and the App Privacy answers say the same facts.

## Sharing screen (before Sign in with Apple, ADR 0112)

| Key | English | German |
| --- | --- | --- |
| `consent.title` | Coffee gets better together | Kaffee wird gemeinsam besser |
| `consent.mission` | Mokiva is built on one idea: we all find better coffee when we learn from each other. Everyone who joins adds what they taste, and everyone gets better advice back. Sharing is your choice. Without it you can still log and rate your coffee, on your phone only. | Mokiva beruht auf einer Idee: Wir finden alle besseren Kaffee, wenn wir voneinander lernen. Jede Person, die mitmacht, bringt ein, was sie schmeckt, und alle bekommen dafür bessere Tipps zurück. Das Teilen ist deine Entscheidung. Ohne Teilen kannst du deine Kaffees weiter eintragen und bewerten, nur auf deinem Telefon. |
| `consent.line.add.title` | What you add | Was du einbringst |
| `consent.line.add.body` | Your coffees and your ratings: what you brewed, how you rated it, and the flavour notes you picked. | Deine Kaffees und deine Bewertungen: was du zubereitet hast, wie du es bewertet hast und welche Aromen du gewählt hast. |
| `consent.line.shelf.title` | Your shelf | Dein Regal |
| `consent.line.shelf.body` | Exact numbers about which coffees are on your shelf and how long a bag lasts. Only the Mokiva Team sees them, also for coffees few people have. No names. | Genaue Zahlen dazu, welche Kaffees in deinem Regal stehen und wie lange eine Packung hält. Nur das Mokiva Team sieht sie, auch bei Kaffees, die nur wenige haben. Keine Namen. |
| `consent.line.who.title` | Who sees what | Wer was sieht |
| `consent.line.who.body` | Community numbers appear only when at least 5 different people rated a coffee. Others never see your name or your ratings. | Community-Werte erscheinen nur, wenn mindestens 5 verschiedene Personen einen Kaffee bewertet haben. Andere sehen nie deinen Namen oder deine Bewertungen. |
| `consent.line.use.title` | What it is used for | Wofür wir es nutzen |
| `consent.line.use.body` | For community ratings and rankings. Combined numbers may be used to talk with roasters about deals and discounts. Never anything about you personally. | Für Community-Bewertungen und Ranglisten. Zusammengefasste Zahlen können wir nutzen, um mit Röstereien über Angebote und Rabatte zu sprechen. Nie etwas über dich persönlich. |
| `consent.line.change.title` | Change your mind | Du kannst es dir anders überlegen |
| `consent.line.change.body` | You can change each choice in Settings at any time. If you delete your account, your ratings and your shelf leave the numbers with the next nightly update, within a day. | Du kannst jede Entscheidung jederzeit in den Einstellungen ändern. Wenn du dein Konto löschst, verschwinden deine Bewertungen und dein Regal mit dem nächsten nächtlichen Update aus den Zahlen, innerhalb eines Tages. |
| `consent.box.community` | I agree that my coffees and ratings go into the community numbers. | Ich bin einverstanden, dass meine Kaffees und Bewertungen in die Community-Werte eingehen. |
| `consent.box.shelf` | I agree that my shelf goes into the exact statistics that only the Mokiva Team sees. | Ich bin einverstanden, dass mein Regal in die genauen Statistiken eingeht, die nur das Mokiva Team sieht. |
| `consent.box.roasters` | I agree that combined numbers may be used in talks with roasters. | Ich bin einverstanden, dass zusammengefasste Zahlen in Gesprächen mit Röstereien genutzt werden dürfen. |
| `consent.note.all_three` | Community features need all three. Without them the app works on your phone only. | Die Community-Funktionen brauchen alle drei. Ohne sie funktioniert die App nur auf deinem Telefon. |
| `consent.button.continue` | Continue | Weiter |

The Continue button is always enabled. Fewer than three ticked boxes is local-only mode.

Since ADR 0125 (2026-12-31) the shelf statistics list a coffee only when at least three people have it. `consent.line.shelf.body` still says "also for coffees few people have" because this table mirrors the app word for word; M16-T24 changes the app and this table together.

## Offers (ADR 0113)

| Key | English | German |
| --- | --- | --- |
| `consent.offers.switch` | Special offers and curated discounts | Sonderangebote und ausgewählte Rabatte |
| `consent.offers.note` | Offers are marked Werbung (advertising) or Affiliate link. Mokiva may earn a commission if you buy. This never changes a rating or a ranking. | Angebote sind als Werbung oder Affiliate-Link gekennzeichnet. Mokiva kann eine Provision erhalten, wenn du kaufst. Das ändert nie eine Bewertung oder eine Rangliste. |
| `offers.label.werbung` | Werbung | Werbung |
| `consent.offers.deals_note` | Deals and Roaster of the month show without this switch. With a subscription you can turn them off in Settings. | Deals und Röster des Monats siehst du auch ohne diesen Schalter. Mit Abo kannst du sie in den Einstellungen ausschalten. |
| `settings.deals.switch` | Deals and Roaster of the month | Deals und Röster des Monats |
| `settings.deals.subscription` | You can turn this off with a subscription. | Ausschalten kannst du das mit einem Abo. |

The switch is off and never pre-set. The Deals row, the Deals list and the title screen shelves do not need it and never change it (ADR 0123).

## Local-only mode and turning a choice on again (ADR 0112)

| Key | English | German |
| --- | --- | --- |
| `consent.localonly.note` | Community numbers need all three choices in Settings. Your coffees and ratings stay on your phone. | Community-Werte brauchen alle drei Entscheidungen in den Einstellungen. Deine Kaffees und Bewertungen bleiben auf deinem Telefon. |
| `consent.localonly.action` | Open sharing choices | Entscheidungen zum Teilen öffnen |
| `consent.turnon.title` | Turn this on? | Das einschalten? |
| `consent.turnon.confirm` | Turn on | Einschalten |
| `consent.turnon.cancel` | Not now | Jetzt nicht |
| `consent.turnoff.note` | Turning this off stops new sharing now. Numbers you already added stay until you delete your account. | Wenn du das ausschaltest, wird ab jetzt nichts Neues mehr geteilt. Zahlen, die du schon eingebracht hast, bleiben, bis du dein Konto löschst. |

The sheet shown when a switch is turned on again repeats the matching `consent.box.*` sentence and the matching `consent.line.*` text.

## Settings rows

| Key | English | German |
| --- | --- | --- |
| `settings.consent.group` | Sharing | Teilen |
| `settings.consent.row.community` | Your coffees and ratings in the community numbers | Deine Kaffees und Bewertungen in den Community-Werten |
| `settings.consent.row.shelf` | Your shelf in the Mokiva Team statistics | Dein Regal in den Statistiken des Mokiva Teams |
| `settings.consent.row.roasters` | Combined numbers in talks with roasters | Zusammengefasste Zahlen in Gesprächen mit Röstereien |
| `settings.consent.row.offers` | Special offers and curated discounts | Sonderangebote und ausgewählte Rabatte |
| `settings.consent.row.date` | Answered on | Beantwortet am |

## AI terms sheet (ADR 0114)

| Key | English | German |
| --- | --- | --- |
| `aiterms.title` | Before you use the AI coach | Bevor du den KI-Coach nutzt |
| `aiterms.what.title` | What it is | Was es ist |
| `aiterms.what.body` | The coach is an AI. It can be wrong. Its suggestions are not professional advice. | Der Coach ist eine KI. Er kann sich irren. Seine Vorschläge sind keine professionelle Beratung. |
| `aiterms.coffee.title` | Coffee only | Nur Kaffee |
| `aiterms.coffee.body` | The coach answers questions about coffee and brewing. | Der Coach beantwortet Fragen zu Kaffee und Zubereitung. |
| `aiterms.personal.title` | Please do not share personal data | Bitte gib keine persönlichen Daten ein |
| `aiterms.personal.body` | Do not type health information, names, addresses or contact details. | Gib keine Gesundheitsdaten, Namen, Adressen oder Kontaktdaten ein. |
| `aiterms.sent.title` | What is sent | Was gesendet wird |
| `aiterms.sent.body` | Numbers and ids from your brew and, if you type one, your question. A follow-up sends the earlier questions and answers of that step again. They go to an AI service in the EU. Mokiva does not save them. | Zahlen und Kennungen aus deinem Brew und, wenn du eine tippst, deine Frage. Eine Nachfrage sendet die früheren Fragen und Antworten zu diesem Schritt noch einmal. Sie gehen an einen KI-Dienst in der EU. Mokiva speichert sie nicht. |
| `aiterms.credits.title` | Credits | Guthaben |
| `aiterms.credits.body` | Each answer uses credits. The app shows how much you used and what is left. You can buy more. Your plan states the amount it includes. | Jede Antwort verbraucht Guthaben. Die App zeigt, wie viel du verbraucht hast und was übrig ist. Du kannst mehr kaufen. Dein Abo nennt die enthaltene Menge. |
| `aiterms.choice.title` | Your choice | Deine Entscheidung |
| `aiterms.choice.body` | You can read these terms again and change your choice in Settings. | Du kannst diese Bedingungen in den Einstellungen noch einmal lesen und deine Entscheidung ändern. |
| `aiterms.box` | I understand this and agree to these terms for using the AI coach. | Ich habe das verstanden und bin mit diesen Bedingungen für die Nutzung des KI-Coachs einverstanden. |
| `aiterms.button.agree` | Agree and continue | Zustimmen und weiter |
| `aiterms.button.notnow` | Not now | Jetzt nicht |
| `aiterms.notnow.note` | The AI coach stays off. You can turn it on later in Settings. | Der KI-Coach bleibt aus. Du kannst ihn später in den Einstellungen einschalten. |
| `aiterms.label.written_by_ai` | Written by AI | Von einer KI geschrieben |
| `settings.aiterms.row` | AI coach terms | Bedingungen für den KI-Coach |
| `settings.aiterms.switch` | Use the AI coach | KI-Coach nutzen |
| `settings.aiterms.date` | Agreed on | Zugestimmt am |

"Agree and continue" is disabled until the box is ticked. Without the answer the typed questions in How to brew, the Explain card and the coach shop ranking are off.

## Added while building the Settings rows and the AI gating (M22-T12 to T15)

Lines the app needed that the drafts above do not have. Written by the builder in the same tone; the lawyer approves them with the rest. The VoiceOver hints are read aloud only.

| Key | English | German |
| --- | --- | --- |
| `aiterms.off.features` | Without the AI coach there is no question field in How to brew, no Explain this card and no Explain this order. The steps and pictures of How to brew stay. | Ohne den KI-Coach gibt es bei „So brühst du es“ kein Feld für Fragen, keine Karte „Erkläre das“ und kein „Erkläre die Reihenfolge“. Die Schritte und Bilder von „So brühst du es“ bleiben. |
| `aiterms.button.done` | Done | Fertig |
| `settings.aiterms.row.hint` | Opens the AI coach terms. | Öffnet die Bedingungen für den KI-Coach. |
| `settings.aiterms.hint.agree` | Shows the AI coach terms first, then asks you to agree. | Zeigt zuerst die Bedingungen für den KI-Coach und fragt dann nach deiner Zustimmung. |
| `settings.aiterms.hint.withdraw` | Turns the AI coach off now. | Schaltet den KI-Coach jetzt aus. |
| `settings.consent.hint.turn_on` | Shows the text first, then asks you to confirm. | Zeigt zuerst den Text und bittet dann um deine Bestätigung. |
| `settings.consent.hint.turn_off` | Turns this off now. | Schaltet das jetzt aus. |

## How to brew with follow-up questions (M15-T65, T58, T67)

The other words around the typed questions, as they are in the app (keys of the String Catalog). "What is sent" and the off note are `aiterms.sent.body` and `aiterms.off.features` above. `brew_guide.consent.*` is the older consent sheet, shown while the build switch of the AI terms is off.

| Key | English | German |
| --- | --- | --- |
| `brew_coach.terms.row` | To ask the AI coach about a step, agree to its terms first. | Um den KI-Coach zu einem Schritt zu fragen, stimme zuerst seinen Bedingungen zu. |
| `brew_coach.terms.open` | Read the terms | Bedingungen lesen |
| `brew_coach.terms.open.hint` | Shows the AI coach terms. Nothing is sent. | Zeigt die Bedingungen für den KI-Coach. Es wird nichts gesendet. |
| `brew_question.hint` | Your question goes to the AI service and is not saved. The coach remembers your questions at this step until you leave it. Please do not type names or personal details. | Deine Frage geht an den KI-Dienst und wird nicht gespeichert. Der Coach merkt sich deine Fragen zu diesem Schritt, bis du ihn verlässt. Bitte gib keine Namen oder persönlichen Angaben ein. |
| `brew_question.not_coffee` | I can only help with coffee. | Ich kann nur bei Kaffee helfen. |
| `brew_guide.consent.title` | Let the AI coach answer your questions? | Soll der KI-Coach deine Fragen beantworten? |
| `brew_guide.consent.message` | When you ask a question about a step, the app sends that text and little more than ids and numbers to Amazon Bedrock in the EU: the method, the step and its place in the list, the seconds since you opened the guide, your brew numbers (dose, water, temperature, grind and time) and the language. A follow-up sends the earlier questions and answers of that step again. Mokiva does not save them. Do not put names or personal details in a question. Otherwise the app never sends text, and never your name, bag names, notes, photos or place. The steps stay as they are: the coach only answers. It gives no health advice. Answers are written by an AI and can be wrong. You can withdraw your consent any time in Settings. | Wenn du eine Frage zu einem Schritt stellst, sendet die App diesen Text und kaum mehr als Kennungen und Zahlen an Amazon Bedrock in der EU: die Methode, den Schritt und seine Stelle in der Liste, die Sekunden seit dem Öffnen der Anleitung, deine Brew-Werte (Dosis, Wasser, Temperatur, Mahlgrad und Zeit) und die Sprache. Eine Nachfrage sendet die früheren Fragen und Antworten zu diesem Schritt noch einmal. Mokiva speichert sie nicht. Gib in einer Frage keine Namen oder persönlichen Angaben ein. Sonst sendet die App nie Text, nie deinen Namen, Packungsnamen, Notizen, Fotos oder deinen Ort. Die Schritte bleiben, wie sie sind: Der Coach antwortet nur. Er gibt keinen Rat zur Gesundheit. Antworten schreibt eine KI und sie können falsch sein. Du kannst deine Zustimmung jederzeit in den Einstellungen zurücknehmen. |
| `brew_guide.consent.agree` | Agree | Zustimmen |
