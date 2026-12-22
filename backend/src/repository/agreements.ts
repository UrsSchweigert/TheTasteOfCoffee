// The server-set dates of the sharing, offers and AI-terms answers (ADR 0112, 0113, 0114). One pure function decides
// them, for the repository (which stores them) and the profile route (which echoes them), so the two cannot disagree.
// A date is never read from a request: the profile input has no such field.
import type { Agreements, ProfileInput } from '../generated/contract.ts';

/** The stored dates of a profile item, as the repository keeps them (absent until the person has answered). */
export interface AgreementDates {
  readonly answeredAt?: string | undefined;
  readonly aiTermsAt?: string | undefined;
}

/** What the decision reads of a stored profile: its values and its dates. */
export interface StoredAgreements extends AgreementDates {
  readonly values: ProfileInput;
}

/** The four answers whose change sets `answered_at`: the three sharing answers and the offers answer. An absent value means false. */
function answersOf(values: ProfileInput | undefined): readonly boolean[] {
  const consent = values?.consent;
  return [consent?.contribute_to_aggregates === true, consent?.contribute_shelf_statistics === true, consent?.contribute_roaster_talks === true, consent?.offers === true];
}

/**
 * The dates after a write of `next` over `prior` at `at` (an ISO time). `answeredAt` moves when any of the four answers
 * or the text version of the sharing and offers text changes; `aiTermsAt` when `ai_coach` or the AI-terms version
 * changes. A write that changes neither keeps the stored dates, so a replayed PUT changes nothing. A first write that
 * only says "no" to everything still counts as an answer when it names a text version.
 */
export function agreementDatesAfter(prior: StoredAgreements | undefined, next: ProfileInput, at: string): AgreementDates {
  const before = answersOf(prior?.values);
  const after = answersOf(next);
  const answersChanged = after.some((answer, index) => answer !== before[index]);
  const sharingVersionChanged = next.consent.agreements_version !== prior?.values.consent.agreements_version;
  const aiChanged = (next.consent.ai_coach === true) !== (prior?.values.consent.ai_coach === true) || next.consent.ai_terms_version !== prior?.values.consent.ai_terms_version;
  const answeredAt = answersChanged || sharingVersionChanged ? at : prior?.answeredAt;
  const aiTermsAt = aiChanged ? at : prior?.aiTermsAt;
  return { ...(answeredAt === undefined ? {} : { answeredAt }), ...(aiTermsAt === undefined ? {} : { aiTermsAt }) };
}

/** The `agreements` object of a profile answer: the stored versions and the server dates; every field absent until answered. */
export function agreementsOf(values: ProfileInput, dates: AgreementDates): Agreements {
  return {
    ...(dates.answeredAt === undefined ? {} : { answered_at: dates.answeredAt }),
    ...(dates.aiTermsAt === undefined ? {} : { ai_terms_at: dates.aiTermsAt }),
    ...(values.consent.agreements_version === undefined ? {} : { agreements_version: values.consent.agreements_version }),
    ...(values.consent.ai_terms_version === undefined ? {} : { ai_terms_version: values.consent.ai_terms_version }),
  };
}
