// The trusted contributor routes (ADR 0060, ADR 0069 point 4). Their own consent gates them, not the three sharing
// answers (ADR 0120 point 7); completing a submission photo does need them (ADR 0120, clarification of 2026-12-26).
import { ContributionInputSchema, ContributorConsentSchema, IdSchema } from '../../generated/contract.ts';
import { getContributor, putContributorConsent } from '../contributor.ts';
import {
  contributionPageBody,
  createContribution,
  createContributionPhotoUpload,
  deleteContribution,
  listContributions,
} from '../contributions.ts';
import { empty, hasNoBody, json, parseJsonBody, parseLimit, parseQuery } from '../http.ts';
import { BAD_REQUEST, attempt, defaultNow, jitteredDelay, outcomeOf, run } from './kit.ts';
import type { Outcome, RouteDef } from './kit.ts';

async function guarded(operation: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return await operation();
  } catch (error) {
    return outcomeOf(error);
  }
}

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
      return run(() => attempt(() => putContributorConsent(deps.contributors, user, input, (deps.now ?? defaultNow)()), deps.retryDelayMs ?? jitteredDelay));
    },
  },
  {
    method: 'GET',
    path: '/contributions',
    parameters: {},
    operation: 'listContributions',
    handle: async ({ event, user, deps }) => {
      const query = parseQuery(event, ['cursor', 'limit']);
      const limit = query === undefined ? undefined : parseLimit(query.get('limit'));
      if (query === undefined || limit === undefined || !hasNoBody(event)) return BAD_REQUEST;
      const signer = await deps.cursorSigner();
      if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
      const given = query.get('cursor');
      const cursor = given === undefined ? undefined : signer.verify('contributions', user, given);
      if (given !== undefined && cursor === undefined) return { result: empty(400), error: 'InvalidCursorError' };
      return run(async () => {
        const page = await listContributions(deps.contributors, user, { limit, ...(cursor === undefined ? {} : { cursor }) });
        const next = page.nextCursor === undefined ? undefined : signer.sign('contributions', user, page.nextCursor);
        return json(200, contributionPageBody(page.items, next));
      });
    },
  },
  {
    method: 'POST',
    path: '/contributions',
    parameters: {},
    operation: 'createContribution',
    guard: 'no_query',
    rateLimited: true,
    handle: async ({ event, user, deps }) => {
      const input = parseJsonBody(event, ContributionInputSchema);
      if (input === undefined) return BAD_REQUEST;
      return guarded(async () => {
        const outcome = await createContribution(deps.contributors, user, input);
        // An audit record for a submission that was stored, with its id only (ADR 0048). The writer never throws: a failed
        // write is its own log line, which has an alarm.
        if (outcome.contributionId !== undefined) {
          await deps.audit?.({
            actor: 'user_request',
            process: 'contribution_submission',
            subject: { kind: 'contribution', id: outcome.contributionId },
            decision: 'contribution_submitted',
            reason: 'none',
            at: (deps.now ?? defaultNow)(),
          });
        }
        return outcome;
      });
    },
  },
  {
    method: 'DELETE',
    path: '/contributions/{contribution_id}',
    parameters: { contribution_id: IdSchema },
    operation: 'deleteContribution',
    guard: 'bare',
    rateLimited: true,
    handle: async ({ user, params, deps }) => guarded(() => deleteContribution(deps.contributors, user, params.contribution_id ?? '', (deps.now ?? defaultNow)())),
  },
  {
    method: 'POST',
    path: '/contributions/{contribution_id}/photos',
    parameters: { contribution_id: IdSchema },
    operation: 'createContributionPhotoUpload',
    guard: 'bare',
    rateLimited: true,
    handle: async ({ user, params, deps }) =>
      guarded(() => createContributionPhotoUpload(deps.contributors, user, params.contribution_id ?? '', (deps.now ?? defaultNow)())),
  },
];

export function contributorRoutes(): readonly RouteDef[] {
  return contributorRoutesTable;
}
