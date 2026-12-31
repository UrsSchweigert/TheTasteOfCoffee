// The minimum of the operator shelf statistics (ADR 0125): a coffee that fewer distinct people than this have on a
// shelf is neither stored nor served, and its days are given only when the dated finished bags come from at least
// this many. The community numbers have their own minimum (ADR 0111); this one is for this operator view only.
// contracts/admin.openapi.yaml states the same number as the `minimum` of `people` (a test compares them).
export const SHELF_STATS_MIN_PEOPLE = 3;
