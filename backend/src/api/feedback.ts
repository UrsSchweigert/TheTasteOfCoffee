// POST /feedback (M4-T14; ADR 0043): the one route that takes typed text.
//
// Write-only. The message is checked here (trimmed, 1 to 1,000 characters,
// control characters other than newline refused), stored under the caller by
// Repository.createFeedback and never returned, never logged, and read by no
// aggregate, ranking or placement. The user is the token's subject. Nothing in
// the request or the item identifies a device.
//
// Answers: 204 stored, 400 bad input, 401 (no token, or a deleted account),
// 429 when the caller's daily limit is used up (with `retry-after` in whole
// seconds to the next UTC midnight, see retryAfterSeconds), 503 when the limit setting is invalid (fail
// closed, nothing written).
import type { UserId } from '../auth/user-id.ts';
import { codePointLength } from '../contract/formats.ts';
import { FeedbackRequestSchema } from '../generated/contract.ts';
import type { FeedbackRequest } from '../generated/contract.ts';
import type { Repository } from '../repository/index.ts';
import { empty, parseBody } from './http.ts';
import { retryAfterSeconds } from './retry-after.ts';
import { BAD_REQUEST, attempt, defaultNow, jitteredDelay, outcomeOf } from './routes/kit.ts';
import type { RouteDef } from './routes/kit.ts';
import type { ApiEvent, ApiResult } from './http.ts';

export type FeedbackStore = Pick<Repository, 'createFeedback'>;

export interface FeedbackConfig {
  /** Messages per user and UTC day; undefined (an invalid setting) makes the route 503 before it writes. */
  readonly dailyLimit: number | undefined;
}

/** Messages per user and UTC day when FEEDBACK_DAILY_LIMIT is not set (ADR 0043: a small number). */
export const DEFAULT_FEEDBACK_DAILY_LIMIT = 5;
/** The largest limit accepted; above it the setting is treated as a mistake. */
export const MAX_FEEDBACK_DAILY_LIMIT = 1000;
export const MAX_FEEDBACK_MESSAGE_LENGTH = 1000;

/**
 * FEEDBACK_DAILY_LIMIT: absent or empty is the default; otherwise a plain
 * integer from 0 (the route is closed: every message is 429) to the maximum.
 * Anything else is undefined (the route then fails closed with 503).
 */
export function feedbackLimitFromEnv(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return DEFAULT_FEEDBACK_DAILY_LIMIT;
  const trimmed = value.trim();
  if (!/^(?:0|[1-9][0-9]{0,3})$/.test(trimmed)) return undefined;
  const limit = Number(trimmed);
  return limit <= MAX_FEEDBACK_DAILY_LIMIT ? limit : undefined;
}

/**
 * Control characters (category Cc) except newline, the line and paragraph
 * separators, and the bidirectional embedding, override and isolate controls
 * (they can make text read differently on the operator's page).
 */
const REFUSED = /[\p{Cc}\p{Noncharacter_Code_Point}\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
const NEWLINE = '\n';

/** The message trimmed, or undefined if it is empty after trimming, too long or has a refused character. */
export function cleanMessage(message: string, maxLength: number = MAX_FEEDBACK_MESSAGE_LENGTH): string | undefined {
  // A JSON escape such as \ud800 is plain ASCII on the wire and parses to a lone surrogate.
  if (!message.isWellFormed()) return undefined;
  if (REFUSED.test(message.replaceAll(NEWLINE, ''))) return undefined;
  const trimmed = message.trim();
  const length = codePointLength(trimmed);
  return length >= 1 && length <= maxLength ? trimmed : undefined;
}

/** The request with its message trimmed, or undefined (400). */
export function parseFeedback(event: ApiEvent): FeedbackRequest | undefined {
  const parsed = parseBody(event, FeedbackRequestSchema, 'FeedbackRequest', (value) => cleanMessage(value.message) !== undefined);
  if (parsed === undefined) return undefined;
  const message = cleanMessage(parsed.message);
  return message === undefined ? undefined : { ...parsed, message };
}

export { retryAfterSeconds };

export interface FeedbackOutcome {
  readonly result: ApiResult;
  readonly error?: string;
}

export async function postFeedback(
  store: FeedbackStore,
  config: FeedbackConfig,
  user: UserId,
  input: FeedbackRequest,
  now: Date,
): Promise<FeedbackOutcome> {
  if (config.dailyLimit === undefined) return { result: empty(503), error: 'FeedbackLimitUnavailable' };
  const stored = await store.createFeedback(
    user,
    {
      vocabularyVersion: input.vocabulary_version,
      topic: input.topic,
      ...(input.satisfaction === undefined ? {} : { satisfaction: input.satisfaction }),
      appVersion: input.app_version,
      message: input.message,
    },
    config.dailyLimit,
  );
  if (stored === 'limit') {
    const result = empty(429);
    return { result: { ...result, headers: { ...result.headers, 'retry-after': String(retryAfterSeconds(now)) } }, error: 'FeedbackLimitReached' };
  }
  return { result: empty(204) };
}

/** The feedback message (M4-T14, ADR 0043). Write-only: nothing here returns a message, and nothing logs one. */
const feedbackRoutesTable: RouteDef[] = [
  {
    method: 'POST',
    path: '/feedback',
    parameters: {},
    operation: 'postFeedback',
    guard: 'no_query',
    // Not `rateLimited` (ADR 0101): the feedback has its own daily limit, and its 429 means that limit only (the app reads it as `.dailyLimit`).
    handle: async ({ event, user, deps }) => {
      const input = parseFeedback(event);
      if (input === undefined) return BAD_REQUEST;
      const config = deps.feedback ?? { dailyLimit: DEFAULT_FEEDBACK_DAILY_LIMIT };
      try {
        return await attempt(() => postFeedback(deps.store, config, user, input, (deps.now ?? defaultNow)()), deps.retryDelayMs ?? jitteredDelay);
      } catch (error) {
        return outcomeOf(error);
      }
    },
  },
];

export function feedbackRoutes(): readonly RouteDef[] {
  return feedbackRoutesTable;
}
