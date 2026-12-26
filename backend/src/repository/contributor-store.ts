// Trusted contributors (ADR 0060, ADR 0069 point 4; docs/05-system-design.md, Data model): the contributor code, the role an
// admin gives, and the person's consent to publication.
//
// What is stored:
// - `USER#<sub>` / `CONTRIBUTOR`: `contributorCode`, `contributor` (the role), `publicationConsent`, `roleGrantedAt`,
//   `consentGivenAt`; while the role is held also `gsi1` keys, so the admins can list the accounts with it;
// - `CONTRIBUTOR#<code>` / `META`: the account of a code, for the admins' exact lookup. Never answered by any route.
//
// The app routes take a `UserId` (from the token only) and never write the role. The role is written only by a plan of this
// module that the admin write repository applies (with its confirmation and audit record).
import { randomBytes } from 'node:crypto';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient, QueryCommandInput } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { ContributorCodeSchema, TimestampSchema } from '../generated/contract.ts';
import type { ContributorStatus } from '../generated/contract.ts';
import type { AdminContributor, AdminContributorState } from '../generated/admin.ts';
import type { Plan } from './curated-store.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { CorruptItemError, InvalidValuesError, WriteConflictError } from './errors.ts';
import {
  CONTRIBUTORS_INDEX_PK,
  adminContributorKey,
  contributionQueuePartition,
  contributorCodeKey,
  contributorIndexKey,
  contributorKey,
  isContributorIndexSortKey,
  utcOf,
} from './keys.ts';
import type { Key } from './keys.ts';
import { failedConditions, getItem, transactAs } from './repository-core.ts';
import type { TableContext } from './repository-core.ts';

const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 10;
/** New codes tried before the read fails (a clash of two random 50-bit codes does not happen in practice). */
const CODE_ATTEMPTS = 3;
const MAX_PAGE = 100;

/** A random contributor code: 10 characters of Crockford base32 (32 letters, so five bits of a byte choose one without bias). */
export function newContributorCode(): string {
  return [...randomBytes(CODE_LENGTH)].map((byte) => CODE_ALPHABET.charAt(byte & 31)).join('');
}

const ContributorItem = z.object({
  pk: z.string(),
  sk: z.string(),
  contributorCode: ContributorCodeSchema,
  contributor: z.boolean(),
  publicationConsent: z.boolean(),
  roleGrantedAt: TimestampSchema.optional(),
  consentGivenAt: TimestampSchema.optional(),
});
const CodeItem = z.object({ pk: z.string(), sk: z.string(), sub: z.string() });

export interface ContributorRecord {
  readonly contributorCode: string;
  readonly contributor: boolean;
  readonly publicationConsent: boolean;
  readonly roleGrantedAt?: string | undefined;
  readonly consentGivenAt?: string | undefined;
}

function recordOf({ contributorCode, contributor, publicationConsent, roleGrantedAt, consentGivenAt }: z.infer<typeof ContributorItem>): ContributorRecord {
  return {
    contributorCode,
    contributor,
    publicationConsent,
    ...(roleGrantedAt === undefined ? {} : { roleGrantedAt }),
    ...(consentGivenAt === undefined ? {} : { consentGivenAt }),
  };
}

export function contributorStatusOf(record: ContributorRecord): ContributorStatus {
  return { contributor_code: record.contributorCode, contributor: record.contributor, publication_consent: record.publicationConsent };
}

export interface ContributorStoreOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  readonly now?: () => Date;
  /** The next contributor code, for tests. */
  readonly newCode?: () => string;
}

export class ContributorStore {
  readonly #ctx: TableContext;
  readonly #newCode: () => string;

  public constructor(options: ContributorStoreOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#ctx = { client: options.client, table: options.tableName, now: options.now ?? ((): Date => new Date()) };
    this.#newCode = options.newCode ?? newContributorCode;
  }

  async #record(key: Key): Promise<ContributorRecord | undefined> {
    const item = await getItem(this.#ctx, key);
    if (item === undefined) return undefined;
    const parsed = ContributorItem.safeParse(item);
    if (!parsed.success || parsed.data.pk !== key.pk || parsed.data.sk !== key.sk) throw new CorruptItemError('stored contributor is invalid');
    return recordOf(parsed.data);
  }

  /** The caller's state, or undefined while the account has no code. */
  public async get(user: UserId): Promise<ContributorRecord | undefined> {
    return this.#record(contributorKey(user));
  }

  /** The caller's state, made with a new code on the first call (ADR 0069 point 4). A deleted account is AccountDeletedError. */
  public async ensure(user: UserId): Promise<ContributorRecord> {
    const existing = await this.get(user);
    if (existing !== undefined) return existing;
    for (let tried = 0; tried < CODE_ATTEMPTS; tried += 1) {
      const code = this.#newCode();
      const record: ContributorRecord = { contributorCode: code, contributor: false, publicationConsent: false };
      try {
        await transactAs(this.#ctx, user, [
          { Put: { TableName: this.#ctx.table, Item: { ...contributorCodeKey(code), type: 'CONTRIBUTOR_CODE', sub: user.value }, ConditionExpression: 'attribute_not_exists(pk)' } },
          { Put: { TableName: this.#ctx.table, Item: { ...contributorKey(user), type: 'CONTRIBUTOR', ...record }, ConditionExpression: 'attribute_not_exists(pk)' } },
        ]);
        return record;
      } catch (error) {
        const failed = failedConditions(error);
        if (!failed?.length) throw error;
        // Another request of the caller made it first; otherwise the code was taken and the next one is tried.
        const made = await this.get(user);
        if (made !== undefined) return made;
      }
    }
    throw new WriteConflictError('no free contributor code');
  }

  /**
   * Stores the consent with its time, or withdraws it. Giving it needs the role: undefined without it (nothing is written).
   * Withdrawing works with or without the role.
   */
  public async setConsent(user: UserId, consent: boolean): Promise<ContributorRecord | undefined> {
    const current = await this.ensure(user);
    if (consent && !current.contributor) return undefined;
    const at = utcOf(this.#ctx.now());
    try {
      await transactAs(this.#ctx, user, [
        {
          Update: {
            TableName: this.#ctx.table,
            Key: contributorKey(user),
            ...(consent
              ? {
                  UpdateExpression: 'SET publicationConsent = :true, consentGivenAt = :at',
                  ConditionExpression: 'contributor = :true',
                  ExpressionAttributeValues: { ':true': true, ':at': current.publicationConsent ? (current.consentGivenAt ?? at) : at },
                }
              : {
                  UpdateExpression: 'SET publicationConsent = :false REMOVE consentGivenAt',
                  ConditionExpression: 'attribute_exists(pk)',
                  ExpressionAttributeValues: { ':false': false },
                }),
          },
        },
      ]);
    } catch (error) {
      // The role was taken back between the read and the write.
      if (consent && failedConditions(error)?.length) return undefined;
      throw error;
    }
    return this.get(user);
  }

  /** True while the caller has the role and has given the consent: what a new submission needs. */
  public async maySubmit(user: UserId): Promise<boolean> {
    const record = await this.get(user);
    return record?.contributor === true && record.publicationConsent;
  }

  // ---- the operator's side: by code, never by account id ----

  async #accountOfCode(code: string): Promise<{ readonly sub: string; readonly record: ContributorRecord } | undefined> {
    const key = contributorCodeKey(code);
    const item = await getItem(this.#ctx, key);
    if (item === undefined) return undefined;
    const parsed = CodeItem.safeParse(item);
    if (!parsed.success || parsed.data.pk !== key.pk) throw new CorruptItemError('stored contributor code is invalid');
    const record = await this.#record(adminContributorKey(parsed.data.sub));
    return record?.contributorCode === code ? { sub: parsed.data.sub, record } : undefined;
  }

  /** How many submissions wait for a decision, per contributor code. */
  async #pendingByCode(): Promise<ReadonlyMap<string, number>> {
    const counts = new Map<string, number>();
    let start: Record<string, unknown> | undefined;
    do {
      const input: QueryCommandInput = {
        TableName: this.#ctx.table,
        IndexName: 'gsi1',
        KeyConditionExpression: 'gsi1pk = :queue',
        ExpressionAttributeValues: { ':queue': contributionQueuePartition('pending') },
        ...(start === undefined ? {} : { ExclusiveStartKey: start }),
      };
      const page = await this.#ctx.client.send(new QueryCommand(input));
      for (const item of page.Items ?? []) {
        if (typeof item.contributorCode === 'string') counts.set(item.contributorCode, (counts.get(item.contributorCode) ?? 0) + 1);
      }
      start = page.LastEvaluatedKey;
    } while (start !== undefined);
    return counts;
  }

  /** One code's role and consent state (`GET /admin/contributors/{contributor_code}`), or undefined for an unknown code. */
  public async adminState(code: string): Promise<AdminContributorState | undefined> {
    const account = await this.#accountOfCode(code);
    if (account === undefined) return undefined;
    const { record } = account;
    return {
      contributor_code: code,
      contributor: record.contributor,
      ...(record.contributor && record.roleGrantedAt !== undefined ? { since: record.roleGrantedAt } : {}),
      publication_consent: record.publicationConsent,
      pending: (await this.#pendingByCode()).get(code) ?? 0,
    };
  }

  /** The accounts with the role, in the order the role was given (`GET /admin/contributors`). */
  public async adminList(options: { readonly limit: number; readonly cursor?: string | undefined }): Promise<{ readonly items: readonly AdminContributor[]; readonly nextCursor?: string }> {
    const limit = Math.min(Math.max(options.limit, 1), MAX_PAGE);
    let start: Record<string, unknown> | undefined;
    if (options.cursor !== undefined) {
      const gsi1sk = decodeCursor(options.cursor, isContributorIndexSortKey);
      // The key of the last item: the index position and, from the code in it, the table position.
      const account = await this.#accountOfCode(gsi1sk.slice(gsi1sk.indexOf('#') + 1));
      start = { ...adminContributorKey(account?.sub ?? '00000000-0000-0000-0000-000000000000'), gsi1pk: CONTRIBUTORS_INDEX_PK, gsi1sk };
    }
    const result = await this.#ctx.client.send(
      new QueryCommand({
        TableName: this.#ctx.table,
        IndexName: 'gsi1',
        KeyConditionExpression: 'gsi1pk = :queue',
        ExpressionAttributeValues: { ':queue': CONTRIBUTORS_INDEX_PK },
        Limit: limit,
        ...(start === undefined ? {} : { ExclusiveStartKey: start }),
      }),
    );
    const pending = await this.#pendingByCode();
    const items = (result.Items ?? []).map((item): AdminContributor => {
      const parsed = ContributorItem.safeParse(item);
      if (!parsed.success || parsed.data.roleGrantedAt === undefined) throw new CorruptItemError('stored contributor is invalid');
      const { contributorCode, roleGrantedAt, publicationConsent } = parsed.data;
      return { contributor_code: contributorCode, since: roleGrantedAt, publication_consent: publicationConsent, pending: pending.get(contributorCode) ?? 0 };
    });
    const last: unknown = result.LastEvaluatedKey?.gsi1sk;
    return typeof last === 'string' && items.length === limit ? { items, nextCursor: encodeCursor(last) } : { items };
  }

  /** Give (`grant`) or take back the role of the account with `code`: the plan of the admin write (dry run, then confirm). */
  public async planRole(code: string, grant: boolean): Promise<Plan> {
    const account = await this.#accountOfCode(code);
    if (account === undefined) return { kind: 'not_found' };
    const { sub, record } = account;
    // A change that changes nothing has nothing to confirm.
    if (record.contributor === grant) return { kind: 'invalid' };
    const at = utcOf(this.#ctx.now());
    const index = contributorIndexKey(at, code);
    return {
      kind: 'ok',
      items: [
        {
          Update: {
            TableName: this.#ctx.table,
            Key: adminContributorKey(sub),
            ...(grant
              ? {
                  UpdateExpression: 'SET contributor = :to, roleGrantedAt = :at, gsi1pk = :queue, gsi1sk = :sort',
                  ExpressionAttributeValues: { ':to': true, ':was': false, ':at': at, ':queue': index.gsi1pk, ':sort': index.gsi1sk },
                }
              : { UpdateExpression: 'SET contributor = :to REMOVE roleGrantedAt, gsi1pk, gsi1sk', ExpressionAttributeValues: { ':to': false, ':was': true } }),
            ConditionExpression: 'contributor = :was',
          },
        },
      ],
      fingerprint: `contributor:${sub}:${String(record.contributor)}`,
      effect: { items_affected: (await this.#pendingByCode()).get(code) ?? 0 },
      audit: { decision: grant ? 'contributor_granted' : 'contributor_revoked', subject: { kind: 'user', id: sub } },
      deletePhotoIds: [],
    };
  }
}
