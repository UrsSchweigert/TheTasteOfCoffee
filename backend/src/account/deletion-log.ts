// The deletion log (task M1-T6; ADR 0017, point 4 and Addendum; D11). One object
// per deletion, `entries/<ulid>.json` in the bucket DELETION_LOG_BUCKET
// (`cupmark-<stage>-deletion-log-<account>`), holding ids only. Two kinds:
// - an account deletion: `{ "sub", "photo_ids", "deleted_at" }`,
//   `contribution_ids` when the account had submissions of a trusted
//   contributor, and `contributor_code` when it had a contributor code, with or
//   without submissions (ADR 0069 point 8);
// - a withdrawal by an account that stays: `{ "kind": "contribution_withdrawal",
//   "sub", "contribution_ids", "deleted_at" }`, and for a withdrawal of the
//   publication consent also `consent_withdrawn: true` and `contributor_code`.
//   A replay must never delete the account for such an entry.
// Every restore from point-in-time recovery or a weekly export re-applies these
// entries before the restored data is used (M5 restore drill).
//
// - The bucket lives outside the table, so a table restore cannot lose it.
// - The API role may only s3:PutObject on `entries/*`; it never reads the log.
// - The key is a fresh ULID, never derived from the user, so a key in a log
//   or in tooling does not identify anyone.
// - Errors carry no bucket, key or id; the caller logs class names only.
import { PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { ContributorCodeSchema, IdSchema } from '../generated/contract.ts';
import { isOwnBucketName } from '../images/catalogue-store.ts';
import { newUlid } from '../ids/ulid.ts';

/** Prefix of every entry; equal to infra's grant on the deletion log bucket. */
export const DELETION_LOG_PREFIX = 'entries/';
/** Deadline of the one S3 write. */
export const DEFAULT_LOG_WRITE_TIMEOUT_MS = 2000;

/** Cognito `sub`: a lower-case UUID (src/auth/user-id.ts). */
const SUB = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FIXED_WIDTH_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export class InvalidDeletionLogEntryError extends Error {
  public override readonly name = 'InvalidDeletionLogEntryError';
}

export const WITHDRAWAL_KIND = 'contribution_withdrawal';

/** One entry, exactly as stored. Only a withdrawal has a `kind`. */
export type DeletionLogEntry = AccountDeletionEntry | WithdrawalEntry;

export interface WithdrawalEntry {
  readonly kind: typeof WITHDRAWAL_KIND;
  readonly sub: string;
  /** The withdrawn submissions; empty when the consent was withdrawn and there were none. */
  readonly contribution_ids: readonly string[];
  readonly deleted_at: string;
  /** Set, with the code, when the publication consent was withdrawn. */
  readonly consent_withdrawn?: true;
  readonly contributor_code?: string;
}

export interface AccountDeletionEntry {
  readonly kind?: never;
  readonly sub: string;
  readonly photo_ids: readonly string[];
  readonly deleted_at: string;
  /** The deleted submissions; left out when there were none. */
  readonly contribution_ids?: readonly string[];
  /** The account's contributor code; left out when it had none. */
  readonly contributor_code?: string;
}

export interface DeletionLogStore {
  /** Writes one entry under a new `entries/<ulid>.json`. Throws on any failure. */
  append(entry: DeletionLogEntry): Promise<void>;
}

export interface S3DeletionLogStoreOptions {
  readonly timeoutMs?: number;
  /** Id of the next entry, for tests. Must be a ULID. */
  readonly newId?: () => string;
}

/** `entries/<ulid>.json`; throws unless the id is a contract `Id` (a ULID). */
export function deletionLogKey(entryId: string): string {
  if (!IdSchema.safeParse(entryId).success) throw new InvalidDeletionLogEntryError('invalid entry id');
  return `${DELETION_LOG_PREFIX}${entryId}.json`;
}

/** The entry's JSON, after checking that it holds ids and a timestamp only. */
export function deletionLogBody(entry: DeletionLogEntry): string {
  const ids = [...(entry.kind === undefined ? entry.photo_ids : []), ...(entry.contribution_ids ?? [])];
  if (!SUB.test(entry.sub) || !FIXED_WIDTH_UTC.test(entry.deleted_at) || !ids.every((id) => IdSchema.safeParse(id).success) || (entry.contributor_code !== undefined && !ContributorCodeSchema.safeParse(entry.contributor_code).success)) {
    throw new InvalidDeletionLogEntryError('a deletion log entry holds ids and a timestamp only');
  }
  const code = entry.contributor_code === undefined ? {} : { contributor_code: entry.contributor_code };
  if (entry.kind !== undefined) {
    return JSON.stringify({
      kind: WITHDRAWAL_KIND,
      sub: entry.sub,
      contribution_ids: [...entry.contribution_ids],
      deleted_at: entry.deleted_at,
      ...(entry.consent_withdrawn === true ? { consent_withdrawn: true } : {}),
      ...code,
    });
  }
  return JSON.stringify({
    sub: entry.sub,
    photo_ids: [...entry.photo_ids],
    deleted_at: entry.deleted_at,
    ...(entry.contribution_ids === undefined ? {} : { contribution_ids: [...entry.contribution_ids] }),
    ...code,
  });
}

/** The store for `bucket`, or undefined if the name is missing or not one of this project's buckets. */
export function s3DeletionLogStore(
  client: Pick<S3Client, 'send'>,
  bucket: string | undefined,
  options: S3DeletionLogStoreOptions = {},
): DeletionLogStore | undefined {
  if (!isOwnBucketName(bucket)) return undefined;
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOG_WRITE_TIMEOUT_MS;
  const newId = options.newId ?? (() => newUlid());
  return {
    async append(entry) {
      const body = deletionLogBody(entry);
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: deletionLogKey(newId()), Body: body, ContentType: 'application/json' }),
        { abortSignal: AbortSignal.timeout(timeoutMs) },
      );
    },
  };
}
