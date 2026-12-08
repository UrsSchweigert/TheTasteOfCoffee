# 0078 An AI coach that explains the dial-in advice, with Claude Haiku on Amazon Bedrock

- Status: accepted (the feature, the model and its cost: owner). The points under "Open for the owner" are not decided. Nothing may call a model with real data before M15-T1 has verified the region.
- Date: 2026-12-08
- Decided by: owner (add a coach with Haiku 5.5; the added cloud cost is accepted); planner (the design below, under ADR 0014)

## Context

The owner wants an AI coach. M12-T20 to T22 already plan a rule-based dial-in on the phone. Invariant 1 forbids typed text, invariant 6 keeps data in eu-central-1, invariants 5 and 7 forbid fixed fees and third-party SDKs.

## Decision

1. **Rules first, the model explains.** The dial-in advisor (M12-T21) chooses the changes. The model only explains them in plain words. It never chooses, adds or reorders a change, and the "Next time" card works without it.
2. **Paid tier only**, enforced by the server (the paid-route guard of M4-T8).
3. **Narrow.** One button on the dial-in card. One request, one answer. No chat, no follow-up, no text field, no history.
4. **Request: ids and numbers only.** Method id, criterion ids with scores and directions, the change ids of the advisor, brew numbers (dose, water, yield, temperature, time, grind setting or machine steps), optional grinder, roast level, process and origin ids, optional days since roast, and the language (`en` or `de`). The server rejects unknown fields and ids, numbers out of range, and change ids that `contracts/reference/dialin.v1.json` does not allow for the method and criteria.
5. **Nothing about the person goes to the model.** No name, user id, brew id, bean id, coffee or roaster name, note, photo, location or exact date. The prompt is a fixed template filled from the validated ids and numbers.
6. **Response only.** Generated text, at most 600 characters, in the asked language, marked `readOnly` and as model-generated in the contract, shown with the label "Written by AI. It can be wrong." (de: "Von KI geschrieben. Kann falsch sein."). Not stored on the server or the phone, not exported, never in an aggregate, never shown to anyone else. Plain text: no links or markup. An answer that fails the checks is dropped and the card says that no explanation is available.
7. **Amazon Bedrock, from a Lambda of its own** (`cupmark-<stage>-coach`), with `bedrock:InvokeModel` on the one model only. IAM, no API key, no SDK other than the AWS SDK. On demand only: no provisioned throughput, no Bedrock agents, knowledge bases or paid guardrails.
8. **EU only (invariant 6).** M15-T1 verifies whether Claude Haiku 5.5 is offered in eu-central-1 itself or only through an EU cross-region inference profile. If processing would leave eu-central-1, or the model is not available in the EU, work stops and the owner is asked. No other model or region is substituted.
9. **No logging of prompts or answers.** Application logs carry outcome codes, token counts and duration only, and no user id next to them. Bedrock model invocation logging must be off; it is an account and region setting in a shared account (invariant 9), so the owner checks it and the repository never changes it.
10. **Consent.** Off until the person agrees, asked at the first tap, kept in the profile (`consent.ai_coach`, absent means no), checked by the server, withdrawable in Settings.
11. **Two caps.** A per-user cap per calendar month (UTC) and a global spending cap per stage per month. The cost is reserved atomically before the call at the worst case for the token limits and settled afterwards. Past either cap, no call is made.
12. **Kill switch:** Parameter Store `/cupmark/<stage>/coach-enabled`, off unless exactly `on`, in effect within 60 seconds (as ADR 0067).
13. **Quality gate.** A fixed evaluation set in en and de must pass, and the owner reads a sample, before the switch is turned on in prod.
14. The 300 ms target of docs/04 does not apply to this one route.

## Invariant checks

1: no free input or request string; the answer is response-only text, like ADR 0076 (see Open). 2: ids from the vocabulary and the reference file. 3: user id from the token. 4: no aggregate is read. 5: pay per use. 6: point 8. 7: AWS SDK only. 8: IAM, no secret. 9: own `cupmark-` resources; point 9.

## Cost (estimate, not measured)

About 1,500 input and 300 output tokens an answer. At Anthropic's list price for Haiku 5.5 as given in the planning request (0.10 and 0.50 USD per million tokens, up to 100K) an answer costs about 0.0003 USD. The Bedrock price is not verified (M15-T1). At 10 answers per subscriber a month: about 0.90 USD at 300 subscribers (3% of 10,000 users) and 4.50 USD at 1,500; with every one of 1,500 at a cap of 30: 13.50 USD. Trial users come on top and are bounded by the global cap. One spend alarm adds a few cents. The goal of docs/03 (under 5 USD a month up to 10,000 users) has little room left.

## Open for the owner (M15-T3; recommendation first)

- Per-user cap: 30 answers a month; trial accounts 10.
- Global cap: 20 USD a month in prod, 2 USD in dev, warning at 80 percent.
- Trial users get the coach (the trial is the paid tier, ADR 0039). A deleted and re-created account starts a new count; the global cap bounds this.
- Invariant 1 says every string field is an id. Generated response text is a new kind of exception. Recommended: the owner agrees that it is named in CLAUDE.md as response-only, never an input.

## Alternatives

A chat (typed text, unbounded cost); the model choosing the changes (not testable); the model maker's direct API (leaves the EU, needs a key); on-device models (not on all supported phones); rules only (the owner wants the coach).

## Consequences

A new data flow that the privacy policy, consent, App Privacy answers and the lawyer must cover. Revisit the caps and the model after the first month of real bills.

## Addendum, 2026-12-08: processing region (owner)

Claude Haiku 5.5 is not offered in eu-central-1 itself. The owner decided that the coach may use the EU cross-region inference profile `eu.anthropic.claude-haiku-5-5`, which processes in EU regions only (Frankfurt, Stockholm, Milan, Spain, Ireland, Paris, per AWS's model page). This is an exception to "Region is eu-central-1" for the coach's model calls only; all resources and stored data stay in eu-central-1, and no data leaves the EU. The global profile is never used.

Source: https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-5-5.html
