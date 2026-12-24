// POST /coach/ratings (ADR 0117): the rating of one coaching conversation, with
// an optional typed reason (a free-text exception of invariant 1). Served by the
// API function: it calls no model.
//
// Write-only. The reason is trimmed and checked like the feedback message,
// stored under the caller and never logged; the caller's own export and the
// operator's list are its only readers. The user is the token's subject. It
// needs no paid tier and no AI-terms answer.
//
// Answers: 204 stored, 400 bad input, 401 (no token, or a deleted account), 429
// over the daily limit (with `retry-after` to the next UTC midnight), 503 with
// nothing written while the coach switch is not exactly `on` or cannot be read.
import { CoachRatingRequestSchema } from '../generated/contract.ts';
import type { CoachRatingRequest } from '../generated/contract.ts';
import type { Repository } from '../repository/index.ts';
import { cleanMessage } from './feedback.ts';
import { empty, parseBody } from './http.ts';
import type { ApiEvent } from './http.ts';
import { retryAfterSeconds } from './retry-after.ts';
import { BAD_REQUEST, attempt, defaultNow, jitteredDelay, outcomeOf } from './routes/kit.ts';
import type { RouteDef } from './routes/kit.ts';

export type CoachRatingStore = Pick<Repository, 'createCoachRating'>;

export interface CoachRatingDependencies {
  /** The coach's stage switch: true only while it reads exactly `on`; it never throws. */
  readonly enabled: () => Promise<boolean>;
  /** The model the coach is set to; stored with each rating. */
  readonly modelId: string;
}

/** Ratings per user and UTC day. */
export const COACH_RATING_DAILY_LIMIT = 10;
export const MAX_COACH_REASON_LENGTH = 300;

/** The request with its reason trimmed, or undefined (400). */
export function parseCoachRating(event: ApiEvent): CoachRatingRequest | undefined {
  const parsed = parseBody(event, CoachRatingRequestSchema, 'CoachRatingRequest');
  if (parsed?.reason === undefined) return parsed;
  const reason = cleanMessage(parsed.reason, MAX_COACH_REASON_LENGTH);
  return reason === undefined ? undefined : { ...parsed, reason };
}

const coachRatingRoutesTable: RouteDef[] = [
  {
    method: 'POST',
    path: '/coach/ratings',
    parameters: {},
    operation: 'postCoachRating',
    guard: 'no_query',
    // Not `rateLimited`: the rating has its own daily limit, and its 429 means that limit.
    handle: async ({ event, user, deps }) => {
      const input = parseCoachRating(event);
      if (input === undefined) return BAD_REQUEST;
      const rating = deps.coachRating;
      try {
        if (rating === undefined || !(await rating.enabled())) return { result: empty(503), error: 'CoachRatingClosed' };
        const now = (deps.now ?? defaultNow)();
        const stored = await attempt(
          () =>
            deps.store.createCoachRating(
              user,
              {
                vocabularyVersion: input.vocabulary_version,
                surface: input.surface,
                rating: input.rating,
                method: input.method,
                reason: input.reason,
                modelId: rating.modelId,
              },
              COACH_RATING_DAILY_LIMIT,
            ),
          deps.retryDelayMs ?? jitteredDelay,
        );
        if (stored === 'limit') {
          const result = empty(429);
          return { result: { ...result, headers: { ...result.headers, 'retry-after': String(retryAfterSeconds(now)) } }, error: 'CoachRatingLimitReached' };
        }
        return { result: empty(204) };
      } catch (error) {
        return outcomeOf(error);
      }
    },
  },
];

export function coachRatingRoutes(): readonly RouteDef[] {
  return coachRatingRoutesTable;
}
