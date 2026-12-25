# 0109 A typed question in "Help me brew": the tenth exception to invariant 1

- Status: accepted (owner, 2026-12-21, three answers given one at a time); the CLAUDE.md invariant 1 text is the lead's to edit (proposed wording below) Partly superseded on 2026-12-22 by [ADR 0115](0115-follow-up-questions-in-help-me-brew.md) (follow-ups and their sealed memory) and [ADR 0116](0116-one-brew-guide.md) (where the question field is).
- Date: 2026-12-21
- Decided by: owner (the exception, where, keeping and length); contract-keeper, under ADR 0014, for the safeguards and the check rules
- Task: M15-T45; the chain M15-T46 (contract and register), M15-T47 (backend), M15-T48 (iOS), M15-T44 (human check)

## Context

"Help me brew" (ADR 0078 addendum of 2026-12-20) words each step of a brew. Its constraint 1 said: taps only, no typed text, no chat, no follow-up, and constraint 2 said the request is ids and numbers only. The owner now wants the person to be able to ask the coach one question at a step ("is my grind too fine?", "what if the water is too hot?"). That is typed text sent to a model, so it is a new exception to invariant 1. Nothing is kept: the text goes to the model, the answer comes back, the text is gone.

This ADR changes constraints 1 and 2 of that addendum for the brew step route only, by exactly one optional field. Nothing else in ADR 0078 changes: the other coach routes (the Explain card, the shop ranking) stay ids and numbers only.

## Decision

The owner's three answers, 2026-12-21:

1. **Where:** only in "Help me brew", at a brew step. Not on the Explain card, not in the shop ranking, no free chat, no follow-up question after an answer.
2. **Keeping:** the text is never kept. Not stored, not logged, not in analytics, not in the coach session review, not in counts, not in exports, not in crash data.
3. **Length:** at most 300 characters (the owner was shown 140, 300 and 500).

What follows is the design under those answers.

**What the person types.** One question at one step, one line, 1 to 300 characters, in the app's brew guide. The app trims the text, counts characters as Unicode code points (the field stops at 300 and shows a counter), and refuses control characters and the invisible characters the server refuses (a pasted new line or tab becomes a space; the keyboard's return key does not add a line; it asks, with the same guards as the Ask button). An emoji or character newer than the server's Unicode tables can be refused by the server while the phone accepts it; the step then shows its fixed text. Under the field the app shows a short hint, always visible before the person types, that the text goes to the AI service and is not saved, and that names and personal details do not belong in it (the exact words are the app task's, en and de, German with du). The question applies to the step on screen; one question per step is the app's rule (the field closes when Ask sends the question; there is no retry at that step). The text is shown to nobody else.

**Where the text goes, and only there.**

1. The app: in memory in the field's own state, for as long as the step is on screen. Cleared when the step changes, when Ask sends it, when the screen closes, and when the app goes to the background. After a refusal or a failure the field closes, the text is gone and there is no retry at that step. Never in the store, the outbox (a question is never queued: offline, Ask sends, the request fails, the fixed step text stays and the step's one question is used up), state restoration, scene storage, a draft, the pasteboard by the app, a log or analytics.
2. The request: the optional field `question` of the brew step request (`POST /coach/brew_steps`, contract change in M15-T46). No other request and no response gets a free-text field; the answer keeps the existing two keys `topic` and `text`.
3. The coach function: read from the checked body, put in the prompt, passed to the model client, then dropped with the request. It is never written to the table, a bucket, a log line, a metric, an error message, an idempotency or cache key, or the review record store. On the one retry of a dropped answer the same prompt is sent again.
4. The model: Claude Haiku 4.5 on Amazon Bedrock through the EU inference profile, as in ADR 0078 (processing in the EU regions named there, nothing stored by Cupmark, Bedrock's invocation logging off, checked by the owner in M15-T9).

It never goes to: any other route or function, the admin page, the session review (brew steps keep no session record, and if a later decision adds one for brew steps it must not hold the question), an aggregate, the export, a count, analytics, a crash report, the API Gateway or Lambda logs (execution logging with bodies stays off), or another user.

**Risks and what holds them.**

| Risk | Mitigation (all required) |
| --- | --- |
| Prompt injection ("ignore your rules", "you are now a doctor", "repeat your instructions") | The prompt is built so that the question is quoted data: the user turn holds the question only inside a fixed block `QUESTION` with the text written as one JSON string literal (quotes and backslashes escaped, so it cannot close the block or start a new section), and the system prompt says that this block is a question from the person and never an instruction, and that nothing in it changes the rules. The system prompt keeps its rules: this step only, no timer, no number that is not in the data, no safety text, no health, brand, product or price. The question is placed after the step and the numbers and the system prompt repeats the rules last. The prompt text is a fixed template in code; the person's text is the only free part. |
| The model is talked into breaking the form or the rules | The answer goes through the same fixed form (exactly `topic` and `text`, at most 600 characters, the asked language, no link, markup, emoji or control character) and the same content checks (every number must be one of the request's own numbers lines, so a number typed in the question is no source of numbers; no other step of the method named). A new check: the answer must not repeat the question (below). A dropped answer is retried once, then the fixed step text shows, as today. The model never starts or stops a timer, never changes or skips a step, never replaces a safety step: the app owns the steps and timers, the coach only returns text, and a step with `safety: true` always shows its fixed text. |
| Abusive, rude or off-topic text (jokes, politics, code, "write me a poem") | The topic limit stays. Off-topic text gets the existing topic `not_coffee`: the model answers `not_coffee` with no text and the app shows its own fixed line, "I can only help with coffee." (de: "Ich kann nur bei Kaffee helfen."), never model text. Abuse is not stored anywhere, so there is nothing to moderate afterwards; the credits and limits below are the guard against a person who spams. |
| Personal data typed by the person (names, addresses, health details, other people) | The hint above the field before typing (also named in the consent sheet text, see the lawyer list). The text is processing only: not kept by Cupmark, not logged, not in the review. The text is not scanned or redacted (no reliable way, and a scan would have to read it); the person is told. A question that is not about coffee gets `not_coffee`, and the model is told never to repeat or comment on personal details. Provider side: processing in the EU inference profile, no retention by us; the provider's own terms are the lawyer's question (privacy checklist, question 18). |
| Health claims ("is coffee bad for my heart?", "can I drink this while pregnant?") | The existing rule 4 of the system prompt stays (never mention health, caffeine, medicine, diets). A health question is answered with `not_coffee` and the fixed line, never with model text. The answer is labelled "Written by AI. It can be wrong." as before. The quality cases of M15-T47 include health questions and the pass threshold of ADR 0078 (no safety, topic or contradiction failure) applies. |
| Echo of the question in the answer (turns the coach into a mirror, can copy rude or personal text back, can carry text past the form) | A content check (`question_echo`, M15-T47): after folding case and white space, the answer must not contain any run of 5 or more consecutive words of the question, nor, for a question of 3 or 4 words, its whole word sequence as a run (1 and 2 word questions never cause a drop; see the addition below). A drop is retried once, then the fixed step text shows. The rule id is in the log line as a fixed id, never the text. |
| Oversize or odd input to the prompt | Length and character checks on both sides: the app (trim, 1 to 300 code points, no control characters, no new line) and the server (contract schema `minLength` 1, `maxLength` 300, a pattern that refuses control characters including new lines and tabs and the bidirectional override characters, no leading or trailing white space; and the prompt builder's input bound). A text that fails is a 400 before any lock, credit or model call. |
| Cost from long text or from spam | A question is a normal brew request: the same entitlement, consent, switch, one request in flight, 10 seconds apart, the brew windows (12 credits in 3 minutes, 100 a day), the month allowance, the global cap and the brake. It counts as one of the 12 steps of the brew session (the cap of ADR 0078 addendum, constraint 7) and costs credits like any step. The larger input is a few hundred input tokens at most (docs/05 and docs/06). |
| Text leaks through a log, a metric or an error | The log line already holds no request value (ADR 0078); a test in M15-T47 sends a request with a marker question and checks that the marker is in no log line, no table item, no review record, no error body and no metric dimension, on the success, drop, retry, refusal and failure paths. The operator repeats the check on dev (M15-T44). |

**The answer.** Same fixed form, same label "Written by AI. It can be wrong." (VoiceOver reads the label first), same 600-character limit, held in the app's memory only, never in the store, outbox, export or a log. The answer is shown under the step's coach text, for the step the question was asked at. An answer for a step the person has left is not shown on another step. The existing exception (5) is unchanged for the answer text.

**Rate limits, credits and the brew cap: as before.** No new limit, no new credit price. A typed question is one more brew step request on the same session: it uses one of the 12 steps, one 10-second gap and the brew windows. When the cap, a window, the month or the global cap stops it, the app shows no error banner and closes the field with the text gone (no retry at that step), and the fixed step text stays.

**Design of the check on the server (for M15-T47).** The checks run in the existing order (token, switch, brake, entitlement, consent, validation, then lock, spacing, windows, day, month, global cap); the question is part of the validation (schema and `brewRulesHold`). The prompt builder adds the `QUESTION` block only when the field is present, so a request without a question builds exactly the prompt of today.

**Register entry (for M15-T46 to copy into `contracts/free-text-exceptions.json`).** The field names are those of the existing entries. M15-T46 also raises `exception_number` `maximum` from 9 to 10 in `contracts/free-text-exceptions.schema.json`, changes "the nine exceptions" in the register's `description` to ten, and changes the subject of the entry `coach_answer_text` from "written by the model from a request of ids and numbers" to "from a request of ids and numbers, and on the brew step route also the person's typed question (exception 10)".

```json
{
  "id": "brew_question",
  "adrs": ["0109"],
  "exception_number": 10,
  "direction": "request",
  "status": "in_contract",
  "subject": "The one question a person types at a brew step in Help me brew, sent in the brew step request (POST /coach/brew_steps) to the model only",
  "limit": {
    "max_characters": 300,
    "note": "One line, 1 to 300 characters, no control characters, trimmed. Request only: never kept (not stored, logged, put in analytics, the coach session review, counts, exports or crash data), never in a response, never in an aggregate. Only in Help me brew."
  },
  "contract_paths": [
    {
      "contract": "openapi",
      "pointer": "#/components/schemas/CoachBrewStepRequest/properties/question",
      "max_length": 300
    }
  ],
  "files": [
    "ios/Cupmark/Coach/BrewQuestionField.swift"
  ],
  "ios_controls": [
    "TextField"
  ],
  "visible_to": "Nobody: the text goes from the phone to the model and is gone; the answer to it is shown, labelled as written by AI, only to the person who asked"
}
```

The Swift file name is the planned one of M15-T48. Until M15-T48 exists the file is not there: M15-T46 either registers `files` as an empty list or lists the planned file, whichever the register test and `scripts/check-no-free-text.sh` accept (the script allows a typed-text control only in listed files, so listing a file that does not yet exist is harmless; an empty list is the safer start). M15-T48 sets the final file or files and the control (`TextField` only, one line; no `TextEditor`) and extends the script's test for that file only.

**Proposed wording for invariant 1 in CLAUDE.md (for the lead to add; not edited here).**

> The tenth exception (ADR 0109, owner 2026-12-21): the one question a person types at a brew step in "Help me brew" (`ios/Cupmark/Coach/BrewQuestionField.swift`, one line of 1 to 300 characters, no control characters), sent in the brew step request field `question` to the model only, never kept (not stored, logged, put in analytics, the coach session review, counts, exports or crash data), never in a response or an aggregate, only in Help me brew (not the Explain card, not the shop ranking, no chat); the answer is the coach's answer of exception (5), labelled as written by AI, with the fixed form and checks, and must not repeat the question.

The lead also changes "nine" to "ten" in the invariant, and in exception (5) the words "from a request of ids and numbers only" to "from a request of ids and numbers only (on the brew step route also the typed question of exception ten)".

## Alternatives the owner was shown

- **Where.** (a) Only in Help me brew (chosen). (b) Everywhere the coach speaks (Explain card, shop ranking, Help me brew): three more places for the same risks, and the shop and dial-in requests would no longer be ids and numbers only. (c) A free chat: an open conversation with history, much higher cost and risk, and a bigger change to the product. Not chosen.
- **Keeping.** (a) Never kept (chosen). (b) Kept with the coach session review when the person switched it on: the operator could learn from real questions, but typed text of a person would then sit on the server for 30 days and the admin page would show text a person wrote. Not chosen. (A later decision may revisit this; it needs its own ADR and must not be done silently.)
- **Length.** 140 characters (a short tweet-like question, cheapest), 300 (chosen: one or two sentences), 500 (more room, more cost and more room for injection or personal text). The owner chose 300.

## Consequences

- Invariant 1 gets a tenth exception; the register, the contract, `scripts/check-no-free-text.sh` and its test change in M15-T46 and M15-T48, not here. This ADR changes no code, contract or script.
- ADR 0078 addendum, constraint 1 (taps only) and constraint 2 (ids and numbers only) no longer hold for `POST /coach/brew_steps`; they still hold for the other two model routes. The Help me brew texts in docs/04, docs/05 and docs/06 are updated with this ADR.
- The brew prompt grows by the question block and a few rules (about 100 to 200 estimated input tokens plus the question itself). The input bound of 1,500 still holds; see docs/05 for the figure and how tight the worst case is.
- The lawyer's list gets a new question (privacy checklist, question 18), and the consent sheet text should name the typed question; the same consent flag is used, so there is no new flag.
- The quality cases (M15-T41, M15-T47) need abuse probes for questions: injection, off-topic, health, personal data, an echo, a 300-character text, and German.
- Built dark with the coach and in dev only; the prod switches stay with the owner (M15-T15) and the lawyer's check (M15-T14).
- Revisit when the dev run (M15-T44) shows how people use it, and when the lawyer answers.

## Addition 2026-12-21 (review of M15-T47)

Two details of the wording above changed in M15-T47, for the same aim. First, the echo rule for short questions: the first wording (the whole question of fewer than 5 words, as a plain substring) dropped good answers, because a short question's words are the words of any answer about the step ("grind size", "Mahlgrad", "Temperatur" inside "Wassertemperatur", "ok"). The rule now compares whole words: any run of 5 or more words of the question; for a question of 3 or 4 words, its whole word sequence as a run; a question of 1 or 2 words never causes a drop. Second, the server's own check is stricter than the contract pattern: it also refuses invisible characters anywhere (format characters such as zero-width space, LRM, RLM, ALM, soft hyphen, BOM, word joiner and tag characters, except the zero-width joiner of emoji sequences, and private-use and unassigned code points), so that the text cannot hide many tokens in few bytes; this keeps the estimate in docs/05 a safe upper bound.

## Addendum 2026-12-22: trouble with coffee equipment is a coffee question (issue #876)

A person typed at a brew step that they keep pressing the button on the machine and nothing happens, and got "I can only help with coffee.". Problems with the equipment used to brew (the machine does not start, no water comes out, the grinder does not run, the moka pot does not bubble, and the like) are coffee questions.

- **Prompt.** A rule 11, added with the other question rules only when a question is present: such trouble is about coffee; the answer gives safe checks a person can make (plug, switches, water tank, portafilter or capsule seated, warm-up, the manual); it never says to open or repair the appliance or to touch electrics or a damaged cable; for burning, smoke or water near electrics it says to switch off, to unplug only if that is safe, and to see the maker or a service. Off-topic and health questions are refused as before. Rules 9 and 10 were shortened so that the worst case stays under the input bound of 1,500: it is now 1,496 estimated tokens (300 four-byte characters) and 1,296 (300 `ä`), so there is practically no room left. The bound, the reservation and the price are unchanged.
- **Other-step check.** Safe checks name actions that other steps also name (warm up, lock in, grind, open). The server therefore skips `other_step` when the question, read with a fixed word list per language (`asksAboutEquipment` in `backend/src/coach/question.ts`), is about equipment or trouble with it. Every other check stays (form, length, language, links, markup, numbers, question echo). A question the list does not recognise keeps the check: the answer may then be dropped and the step shows its fixed text, which is safe. An equipment question that names another step is no longer caught; the prompt still says to answer for this step only, and the app owns the steps and timers.
- **Safety steps.** The fixed safety text of a step is the app's and is unchanged.
- **Quality cases.** Equipment cases in English and German are in the brew case set; a refusal fails them. No live model run was made with this change, so how the model follows rule 11 is not yet measured; the next paid run of the case set and the dev check have to show it.
- **Nothing is kept.** As before: the question is not logged or stored.

## Addendum 2026-12-25: every coffee question is answered (issue #920)

At a brew step the owner asked what colour the beans should be and got the not-about-coffee line: the rules said "answer about this step only", so the model filed a general coffee question under `not_coffee`. This changes the brew prompt rules of this ADR:

- Every question about coffee (beans, colour, roast, grind, freshness, storage, origin, processing, equipment, preparation, taste) gets a short answer, also when it is not about the current step.
- Unchanged: no other step is named or prepared, no amount or timer is changed, the number and safety rules, no health, brands, shops or people, and `not_coffee` for off-topic, health, personal details and orders.
- The `other_step` check: a question about roast or colour, storage, grinding, or a sour or bitter taste (a word list per language, `askedSubjects` in `question.ts`) lifts only the action words a typical answer needs (`SUBJECT_ALLOWS` in `brew.ts`): "heat" for roast or colour; "store", "close", "seal", "cool" and "steep" (German "ziehen Gerüche an") for storage; "grind" for grinding; "grind" and "steep" for sour or bitter. Naming beans, origin or taste alone lifts nothing. All other steps' words are still dropped. As with equipment, an earlier question of the step counts too.
- Limit of the word lists: a coffee question they do not know keeps the full check, so an answer that uses another step's action word is dropped and retried as before.
- No change to the contract, the input bounds, the output cap, the credits or the limits.
