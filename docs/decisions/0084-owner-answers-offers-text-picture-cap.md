# 0084 Owner answers on operator text, picture budget and the free tutorial

Date: 2026-12-09. Status: accepted (owner decisions, asked one by one). Point 3 (only the first tutorial is free) is superseded by [ADR 0116](0116-one-brew-guide.md) (2026-12-22).

1. **Operator text (ADR 0081 point i).** Yes. A coupon code and an editorial list's title and short text, written by the operator on the server, may be returned to the app. Fixed pattern for codes, response only, marked in the contract, never typed by a user, never stored from the app. This is a narrow exception to invariant 1 in the same spirit as ADR 0060. The owner approved the edit of invariant 1 in CLAUDE.md on 2026-12-09, and it is made. M12-T3, T5 and T30 may now return the code and titles once that edit is made.
2. **Picture budget (ADR 0082).** Hard cap of 15 USD for the tutorial pictures; the script stops at the cap. The owner still looks at the sample pictures before the full run (M10-T4).
3. **Free tutorial (ADR 0083 point d).** The first tutorial is free, the rest are paid. M12-T29 stays.
