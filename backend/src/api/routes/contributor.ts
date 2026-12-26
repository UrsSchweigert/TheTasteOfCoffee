// The trusted contributor routes (ADR 0060, ADR 0069 point 4). Their own consent gates them, not the three sharing
// answers (ADR 0120 point 7).
import { ContributorConsentSchema } from '../../generated/contract.ts';
import { getContributor, putContributorConsent } from '../contributor.ts';
import { parseJsonBody } from '../http.ts';
import { BAD_REQUEST, attempt, jitteredDelay, run } from './kit.ts';
import type { RouteDef } from './kit.ts';

const contributorRoutesTable: RouteDef[] = [
  {
    method: 'GET',
    path: '/contributor',
    parameters: {},
    operation: 'getContributor',
    guard: 'bare',
    handle: async ({ user, deps }) => run(() => getContributor(deps.contributors, user)),
  },
  {
    method: 'PUT',
    path: '/contributor/consent',
    parameters: {},
    operation: 'putContributorConsent',
    guard: 'no_query',
    rateLimited: true,
    handle: async ({ event, user, deps }) => {
      const input = parseJsonBody(event, ContributorConsentSchema);
      if (input === undefined) return BAD_REQUEST;
      return run(() => attempt(() => putContributorConsent(deps.contributors, user, input), deps.retryDelayMs ?? jitteredDelay));
    },
  },
];

export function contributorRoutes(): readonly RouteDef[] {
  return contributorRoutesTable;
}
