# 0116 One brew guide: the tutorials for everyone, questions for paid users, no coach text per step

- Status: accepted (owner, 2026-12-22: the merge, one button, steps and pictures for everyone, the question field with follow-ups for paid users, no automatic coach text); the design below by the planner under ADR 0014; the button is named "How to brew" / "So brühst du es" (owner, 2026-12-23)
- Date: 2026-12-22
- Task: M15-T53, T54, T62 to T67 and T57, T58
- Supersedes in part: ADR 0083 point (d) and ADR 0084 point 3 (only the first tutorial is free); ADR 0078 addendum of 2026-12-20 (the coach words every step); ADR 0109 (where the question field is); ADR 0114 point 3 (the coach's words per step as a feature)

## Context

The brew form has two buttons that open two screens over the same steps: "How to brew" (the tutorial, ADR 0082 and 0092; one method free, the others paid) and "Help me brew" (paid and trial; the coach words each step, one request per step). The owner decided to merge them, with the tutorials as the basis: one button; everyone gets the steps and pictures; paid users also get the question field with follow-ups (ADR 0115); no automatic AI text.

## Decision

### The screen

- One button in the brew form, for every method with a tutorial. Proposed name: **"How to brew" / "So brühst du es"**, as the tutorial is the basis. No lock, no plans page from this button.
- The screen is the tutorial screen (pages, swipe, Back, Close, Next, dots, pictures, server texts and photos). The guide screen of "Help me brew" is removed.
- Every step always shows its fixed text. No coach text stands above or instead of it.
- Under the card, only for paid or trial access while the coach's status says available: the question field with up to 3 questions per step, the latest answer with "Written by AI. It can be wrong.", and the credits left. The field's keyboard rules of the old guide screen carry over (the bottom strip gives way while typing).
- A step change (swipe or button) forgets the draft, the answer's memory block and, on screen, the answer of the step left (the answer stays in memory for that step, as today).

### Free and paid

| | Free | Paid or trial |
| --- | --- | --- |
| Steps and pictures of every method | yes | yes |
| Coach status read, terms sheet, any coach request | never | only as below |
| Question field | not shown | when the coach is available and the AI terms are agreed |

The only tutorial rule left is the server's: `GET /tutorials` and the pictures are already free. The app's `TutorialAccess` (one free method, the others locked) is removed. **This takes a paid benefit away** (M12-T29); the in-app strings and site pages that say so change with it.

### Terms and consent

- Opening the guide asks nothing. A paid person who has not agreed sees, in place of the field, one short row with a button that opens the AI terms sheet (ADR 0114); after "Agree and continue" the field is there. "Not now" leaves the row. Nothing can be typed before the yes.
- The server stays the enforcer (`consent.ai_coach` on every request). Entitlement, switch, brake and caps are unchanged.
- What is sent changes (follow-ups send earlier questions and answers again), so the terms text changes and `AITermsVersion` goes to 2, which asks once more (lawyer-gated as all these texts).

### Safety steps

The app's fixed text of every step, safety steps included, is now always on screen. The coach only answers questions; it never stands in for a step. The server's rules stay (no timer, no amount, no safety text of its own, the equipment rule of ADR 0109, the other-step check).

### The step-words request is removed

`POST /coach/brew_steps` answers typed questions only. Older app builds are development builds and the app is not live, so no compatibility is kept.

1. A request without `question` is a 400 before any lock or credit (M15-T63). An old build then shows its fixed step text, which is its normal fallback.
2. The rule "a request without `brew_session` has `step_index` 0" is dropped: the first question can come at any step, and it starts the brew session.
3. The system prompt is rewritten from "word this step" to "answer the question about this step". No tutorial text is sent, as before. The answer form `{topic, text}` and the checks stay. The input bounds of ADR 0115 (1,500 without memory, 2,500 with it) are held by the test.
4. `question` becomes required in the contract once the app always sends it (M15-T64), so no step of the chain breaks the build.

The route, its path, its windows and the cap of 12 stay. A first question that fails returns no session id, so the next one starts a new session; the hard bounds are still the windows, the day, the month and the global cap.

### Cost

The step calls are gone, so a brew without questions costs nothing (before: 6 to 8 calls, estimated 18 to 24 credits in docs/04, about 0.01 USD at real prompt sizes). A brew with one full thread of three questions is about 4.8 credits, 0.0053 USD. The worst case per brew and the monthly caps are in ADR 0115. This lowers cost and adds no resource.

### What's new and tests

- One What's new entry in the app PR: one guide button; guides free for everyone; with the coach, questions and follow-ups at each step; no more automatic coach words.
- Removed: the tests of the free-method rule and of the coach's step text. Moved into the tutorial tests: field, answer label, follow-ups, terms row, free person, coach off, offline, step change, accessibility sizes with the keyboard.

## For the owner

1. The button's name (M15-T62). Proposed "How to brew". The approved wording of invariant 1 exception (10) says "Help me brew"; with a new name the lead changes only that name in CLAUDE.md and the register, and the owner should know it.
2. Known consequences of the decisions already made, to be told once: the "other guides are paid" benefit goes away, and the coach no longer speaks unless asked.
3. The new terms, hint and privacy texts wait for the lawyer (M15-T14) as before.

## Alternatives

- Keep two buttons and only drop the automatic calls: two screens over the same steps. Not what the owner asked.
- Keep the step-words route dark for later: unused code with a price. Not chosen.
- A new route just for questions: more contract and infra work for the same behaviour. Not chosen.

## Owner answer, 2026-12-22: all guides free
The owner confirmed that every brew guide and its pictures are free for everyone; the paid part is the typed coach questions. The earlier rule that only one guide is free ends with this screen. The button is named "How to brew" / "So brühst du es" (owner, 2026-12-23).
