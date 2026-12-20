// The AI coach (ADR 0078): paid and trial, with consent; the order of checks is in coach/api.ts. The user is the
// token's subject only.
import { getCoachStatus, postCoachBrewStep, postCoachExplanation, postCoachShopExplanation } from '../../coach/api.ts';
import type { CoachOutcome } from '../../coach/api.ts';
import type { Outcome, RouteDef } from './kit.ts';

function coachOutcome(outcome: CoachOutcome): Outcome {
  return { result: outcome.result, ...(outcome.error === undefined ? {} : { error: outcome.error }), ...(outcome.coach === undefined ? {} : { coach: outcome.coach }) };
}

/** The AI coach (M15-T7; ADR 0078): paid and trial, with consent; the order of checks is in coach/api.ts. The user is the token's subject only. */
const coachRoutesTable: RouteDef[] = [
  {
    method: 'POST',
    path: '/coach/explanations',
    parameters: {},
    operation: 'postCoachExplanation',
    paid: true,
    paidInHandler: true,
    handle: async ({ event, user, deps }) => coachOutcome(await postCoachExplanation(deps.coach, deps.store, event, user, deps.now === undefined ? {} : { now: deps.now })),
  },
  {
    method: 'POST',
    path: '/coach/shop_explanations',
    parameters: {},
    operation: 'postCoachShopExplanation',
    paid: true,
    paidInHandler: true,
    handle: async ({ event, user, deps }) => coachOutcome(await postCoachShopExplanation(deps.coach, deps.store, event, user, deps.now === undefined ? {} : { now: deps.now })),
  },
  {
    method: 'POST',
    path: '/coach/brew_steps',
    parameters: {},
    operation: 'postCoachBrewStep',
    paid: true,
    paidInHandler: true,
    handle: async ({ event, user, deps }) => coachOutcome(await postCoachBrewStep(deps.coach, deps.store, event, user, deps.now === undefined ? {} : { now: deps.now })),
  },
  {
    method: 'GET',
    path: '/coach/status',
    parameters: {},
    operation: 'getCoachStatus',
    paid: true,
    paidInHandler: true,
    handle: async ({ event, user, deps }) => coachOutcome(await getCoachStatus(deps.coach, deps.store, event, user, deps.now === undefined ? {} : { now: deps.now })),
  },
];

export function coachRoutes(): readonly RouteDef[] {
  return coachRoutesTable;
}
