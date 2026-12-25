// The refusal for missing sharing answers (ADR 0120): while the sharing switch is on, the routes marked
// `sharingConsent` in the route table serve only a caller whose stored profile has all three sharing answers.
// The profile is read for the token's subject only (invariant 3), strongly consistent (`getProfileRecord`), so
// the first upload after PUT /profile is not refused. A store failure propagates (the router answers 500).
import type { UserId } from '../auth/user-id.ts';
import { countsInAggregates } from '../entitlement/sharing.ts';
import { ConsentErrorSchema } from '../generated/contract.ts';
import type { ProfileRecord } from '../repository/index.ts';
import type { ApiStore } from './resources.ts';
import { json } from './http.ts';
import type { ApiResult } from './http.ts';

/** The contract's one code, also the log code of a refusal. */
export const CONSENT_REQUIRED = 'consent_required';

/** The caller's profile when all three answers are true; otherwise the 403 to return as is. */
export async function requireSharingConsent(
  store: Pick<ApiStore, 'getProfileRecord'>,
  user: UserId,
): Promise<{ readonly record: ProfileRecord } | { readonly refused: ApiResult }> {
  const record = await store.getProfileRecord(user);
  // No profile is a refusal.
  if (record !== undefined && countsInAggregates(record.values)) return { record };
  return { refused: json(403, ConsentErrorSchema.parse({ code: CONSENT_REQUIRED })) };
}
