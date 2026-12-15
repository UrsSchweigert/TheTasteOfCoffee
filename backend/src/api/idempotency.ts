// The optional `Idempotency-Key` of the four create routes (M19-T63, ADR 0101; contract 0.41.0).
//
// A key is a UUID the app made for one create. It is scoped to the token's user and the route (the item's key holds both), kept 24
// hours, and stores the SHA-256 of the canonical parsed body and the id of what the first request created. The same key and body
// answers with the first result (200, nothing written); the same key and another body is 409 (nothing written). The first request
// stores the key in the transaction of the create, conditional on there being no live key, so two parallel requests with one key
// create one record: the loser's transaction writes nothing and it answers from the key like any repeat. The key is never logged,
// and nothing is read from it but the pattern: it is not a user id (invariant 3) and not free text (invariant 1).
import { createHash } from 'node:crypto';
import type { UserId } from '../auth/user-id.ts';
import { IdempotencyKeySchema } from '../generated/contract.ts';
import { IdempotencyKeyTakenError } from '../repository/index.ts';
import type { IdempotencyEntry, IdempotencyWrite, IdempotentRoute } from '../repository/index.ts';
import { empty, header } from './http.ts';
import type { ApiEvent, ApiResult } from './http.ts';
import type { Outcome } from './routes/kit.ts';

/** `{ key: undefined }`: no header. `undefined`: a header that is not a UUID (400). Else the key, as sent. */
export function idempotencyKeyOf(event: ApiEvent): { readonly key: string | undefined } | undefined {
  const value = header(event, 'idempotency-key');
  if (value === undefined) return { key: undefined };
  return IdempotencyKeySchema.safeParse(value).success ? { key: value } : undefined;
}

/** JSON with the keys of every object in sorted order, so the same parsed body always gives the same text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([name, item]) => `${JSON.stringify(name)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** SHA-256 (hex) of the canonical form of the parsed body. The parsed body, not its bytes: spacing and key order do not matter. */
export function bodyHash(parsed: unknown): string {
  return createHash('sha256').update(canonical(parsed), 'utf8').digest('hex');
}

export interface IdempotentCreate {
  readonly store: { getIdempotencyEntry(user: UserId, route: IdempotentRoute, key: string): Promise<IdempotencyEntry | undefined> };
  readonly user: UserId;
  readonly route: IdempotentRoute;
  /** The valid header value, or undefined for a create without a key. */
  readonly key: string | undefined;
  /** The parsed body. */
  readonly input: unknown;
  /** The create: with the write to put in its transaction when there is a key. Its errors are the route's own. */
  readonly create: (write: IdempotencyWrite | undefined) => Promise<ApiResult>;
  /** The first result, as the 200 answer; undefined when it no longer exists (deleted since). */
  readonly replay: (resultId: string) => Promise<ApiResult | undefined>;
}

/** Without a key this is the create. With one, see the module comment. */
export async function idempotently(call: IdempotentCreate): Promise<Outcome> {
  if (call.key === undefined) return { result: await call.create(undefined) };
  const hash = bodyHash(call.input);
  let replaces: string | undefined;
  // Twice: the second pass reads the key another request stored between our read and our write.
  for (let pass = 0; pass < 2; pass += 1) {
    const entry = await call.store.getIdempotencyEntry(call.user, call.route, call.key);
    if (entry !== undefined) {
      if (entry.bodyHash !== hash) return { result: empty(409), error: 'IdempotencyKeyMismatch' };
      const first = await call.replay(entry.resultId);
      if (first !== undefined) return { result: first, reason: 'idempotent_repeat' };
      // The first result was deleted within the 24 hours: the key is spent on nothing, so this create takes it over.
      replaces = entry.resultId;
    }
    try {
      return { result: await call.create({ route: call.route, key: call.key, bodyHash: hash, ...(replaces === undefined ? {} : { replaces }) }) };
    } catch (error) {
      if (!(error instanceof IdempotencyKeyTakenError)) throw error;
    }
  }
  throw new IdempotencyKeyTakenError('the idempotency key keeps changing');
}
