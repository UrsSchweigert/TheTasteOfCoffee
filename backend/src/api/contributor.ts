// The caller's side of the trusted contributor role (ADR 0060, ADR 0069 point 4; contracts/openapi.yaml):
// GET /contributor and PUT /contributor/consent (false also
// deletes the submissions and is written to the deletion log). The user id is the token's subject only; neither route can change the
// role. Nothing here logs.
import { WITHDRAWAL_KIND } from '../account/deletion-log.ts';
import type { UserId } from '../auth/user-id.ts';
import type { ContributorConsent } from '../generated/contract.ts';
import type { ExportContribution, ExportContributor } from '../repository/repository-types.ts';
import { contributorStatusOf } from '../repository/contributor-store.ts';
import type { ContributorDependencies } from './contributions.ts';
import { DeletionLogMissingError, eraseAllContributions } from './contribution-erasure.ts';
import type { ApiResult } from './http.ts';
import { empty, json } from './http.ts';

export async function getContributor(deps: ContributorDependencies, user: UserId): Promise<ApiResult> {
  return json(200, contributorStatusOf(await deps.store.ensure(user)));
}

export async function putContributorConsent(deps: ContributorDependencies, user: UserId, input: ContributorConsent, now: Date): Promise<ApiResult> {
  const { deletionLog } = deps;
  if (!input.publication_consent && deletionLog === undefined) throw new DeletionLogMissingError('no deletion log');
  const record = await deps.store.setConsent(user, input.publication_consent);
  if (record === undefined) return empty(403);
  // A withdrawal deletes every submission at once, decided ones too (ADR 0069 point 4). A failure is 500 and the repeat
  // finishes it: the consent is stored as withdrawn first, so nothing new arrives meanwhile.
  // Every accepted withdrawal is logged, also one with nothing to delete: a repeat after a failed log write cannot tell
  // that the consent was given before, and a restore must not bring it back.
  if (!input.publication_consent) {
    await eraseAllContributions(deps.submissions, deps.deletion, user, async (ids) => {
      await deletionLog?.append({
        kind: WITHDRAWAL_KIND,
        sub: user.value,
        contribution_ids: ids,
        deleted_at: now.toISOString(),
        consent_withdrawn: true,
        contributor_code: record.contributorCode,
      });
    });
  }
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
