# 0114 AI usage terms: acknowledged before the first coach use

- Status: accepted for the dev-stage lawyer preview (M22); built dark with the coach; prod stays off. Point 3 is changed by [ADR 0116](0116-one-brew-guide.md) (2026-12-22): the coach words no step, and the guide shows a terms row in place of the question field.
- Date: 2026-12-21
- Decided by: owner (2026-12-21; coach first-use agreement of the same day)
- Touches: ADR [0078](0078-ai-coach-with-claude-haiku.md), [0088](0088-operator-shop-capture-and-ai-proposals.md), [0109](0109-typed-question-in-help-me-brew.md)

## Context
The coach sends numbers and ids, and in Help me brew an optional typed question, to a model service. The owner decided that a person acknowledges short AI terms before the first use: the coach is an AI and can be wrong, coffee only, no personal or health data, what is sent, credits.

## Decision
1. **A terms sheet before the first coach use**, "Before you use the AI coach" / "Bevor du den KI-Coach nutzt": six items (What it is, Coffee only, Please do not share personal data, What is sent, Credits, Your choice), one unticked box "I understand this and agree to these terms for using the AI coach.", and two buttons: "Agree and continue" (disabled until the box is ticked) and "Not now".
2. **"Not now"** leaves the coach off, with a short note; nothing is sent, and the person can come back later.
3. **Features that need the answer (four):** the coach's words per step in Help me brew, the typed question in Help me brew (ADR 0109, unchanged and only gated), the Explain card, and the coach shop ranking. Without the answer these are off: the controls are not shown, or show the short note. The brew steps and timers of Help me brew, which are driven by the app, are not affected. Capture analysis (ADR 0088) is not a coach feature and is not gated by this answer.
4. **Withdrawal and review at any time** in Settings: a row "AI coach terms" with the terms, the date of the answer and a switch. Switching off turns the four features off at once.
5. **Stored** as `ai_coach` on the profile (the existing answer of ADR 0078) with `ai_terms_version` (integer) and a server-set date (M22-T3); the coach routes already refuse without it, and the server stays the enforcer.
6. **Unchanged:** the answer is at most 600 characters, labelled as written by AI, model-generated in the contract, never an aggregate; the typed question is never kept; no health or personal data is asked for.

## Alternatives
No terms, only the label "written by AI": less friction, but no record of the person understanding what is sent. A terms screen in onboarding: most people never use the coach; the first use is the right moment.

## Privacy trade-off
The terms tell the person what is sent and ask them not to type personal or health data; the server cannot check a typed question beyond its existing limits (ADR 0109), so the terms are part of the safeguard. The yes is stored with date and version and can be withdrawn.

## Consequences
One more sheet and one Settings row. No cloud cost. The session review of ADR 0078 (opt-in, off by default) is to be replaced by a rating plus a skippable typed reason; this is a later ADR (M22-F4) and is not decided here.
