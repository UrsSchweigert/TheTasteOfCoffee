// The caller's side of the trusted contributor role (ADR 0060, ADR 0069 point 4; contracts/openapi.yaml):
// GET /contributor and PUT /contributor/consent (false also
// deletes the submissions). The user id is the token's subject only; neither route can change the
// role. Nothing here logs.
import type { UserId } from '../auth/user-id.ts';
import type { ContributorConsent } from '../generated/contract.ts';
import type { ExportContribution, ExportContributor } from '../repository/repository-types.ts';
import { contributorStatusOf } from '../repository/contributor-store.ts';
import type { ContributorDependencies } from './contributions.ts';
import { eraseAllContributions } from './contribution-erasure.ts';
import type { ApiResult } from './http.ts';
import { empty, json } from './http.ts';

export async function getContributor(deps: ContributorDependencies, user: UserId): Promise<ApiResult> {
  return json(200, contributorStatusOf(await deps.store.ensure(user)));
}

export async function putContributorConsent(deps: ContributorDependencies, user: UserId, input: ContributorConsent): Promise<ApiResult> {
  const record = await deps.store.setConsent(user, input.publication_consent);
  if (record === undefined) return empty(403);
  // A withdrawal deletes every submission at once, decided ones too (ADR 0069 point 4). A failure is 500 and the repeat
  // finishes it: the consent is stored as withdrawn first, so nothing new arrives meanwhile.
  if (!input.publication_consent) await eraseAllContributions(deps.submissions, deps.deletion, user);
  return json(200, contributorStatusOf(record));
}

/** The contributor rows of the caller's export (ADR 0069 point 8): the state and every kept submission. */
export async function exportContributorItems(deps: ContributorDependencies, user: UserId): Promise<{ contributor?: ExportContributor; contributions: ExportContribution[] }> {
  const contributor = await deps.store.get(user);
  const contributions: ExportContribution[] = [];
  for (const pointer of await deps.submissions.pointers(user)) {
    const record = pointer.withdrawn ? undefined : await deps.submissions.read(pointer.contributionId);
    if (record !== undefined) contributions.push({ ...record, attributes: record.attributes });
  }
  return { ...(contributor === undefined ? {} : { contributor }), contributions };
}
