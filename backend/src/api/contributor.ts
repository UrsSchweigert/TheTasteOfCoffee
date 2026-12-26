// The caller's side of the trusted contributor role (ADR 0060, ADR 0069 point 4; contracts/openapi.yaml):
// GET /contributor and PUT /contributor/consent. The user id is the token's subject only; neither route can change the
// role. Nothing here logs.
import type { UserId } from '../auth/user-id.ts';
import type { ContributorConsent } from '../generated/contract.ts';
import { contributorStatusOf } from '../repository/contributor-store.ts';
import type { ContributorStore } from '../repository/contributor-store.ts';
import type { ApiResult } from './http.ts';
import { empty, json } from './http.ts';

export interface ContributorDependencies {
  readonly store: ContributorStore;
}

export async function getContributor(deps: ContributorDependencies, user: UserId): Promise<ApiResult> {
  return json(200, contributorStatusOf(await deps.store.ensure(user)));
}

export async function putContributorConsent(deps: ContributorDependencies, user: UserId, input: ContributorConsent): Promise<ApiResult> {
  const record = await deps.store.setConsent(user, input.publication_consent);
  return record === undefined ? empty(403) : json(200, contributorStatusOf(record));
}
