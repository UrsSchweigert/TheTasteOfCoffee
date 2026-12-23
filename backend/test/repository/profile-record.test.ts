// The repository's part of M4-T8 without a database: the profile record read
// (creation time and subscription record) and the profile write that must not
// touch them.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { CorruptItemError, Repository, WriteConflictError, profileKey, userPk } from '../../src/repository/index.ts';
import { ConditionTable } from './condition-table.ts';
import { verifiedUserId } from '../events.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const NOW = new Date('2026-11-25T12:00:00.000Z');

function stub(reply: (name: string, input: Record<string, unknown>) => unknown): { repo: Repository; sent: { name: string; input: Record<string, unknown> }[] } {
  const sent: { name: string; input: Record<string, unknown> }[] = [];
  const client = {
    send: (command: { input: Record<string, unknown>; constructor: { name: string } }) => {
      sent.push({ name: command.constructor.name, input: command.input });
      return Promise.resolve(reply(command.constructor.name, command.input));
    },
  } as unknown as DynamoDBDocumentClient;
  return { repo: new Repository({ client, tableName: 'cupmark-test-main', now: () => new Date(NOW) }), sent };
}

const values = { locale: 'en', consent: { contribute_to_aggregates: true } };
const subscription = { product_id: 'explore_annual', expires_at: '2027-11-25T12:00:00.000Z', source: 'apple_transaction', environment: 'production', revoked_at: '2026-12-01T00:00:00.000Z', signed_date: 'ignored' };

describe('getProfileRecord', () => {
  it('reads the caller’s profile item consistently and returns values, creation time and subscription', async () => {
    const { repo, sent } = stub(() => ({ Item: { ...profileKey(ALICE), values, createdAt: '2026-11-01T10:00:00.000Z', subscription } }));
    const record = await repo.getProfileRecord(ALICE);
    expect(record).toEqual({
      values,
      createdAt: '2026-11-01T10:00:00.000Z',
      subscription: { product_id: 'explore_annual', expires_at: '2027-11-25T12:00:00.000Z', source: 'apple_transaction', environment: 'production', revoked_at: '2026-12-01T00:00:00.000Z' },
    });
    expect(sent[0]?.input).toMatchObject({ Key: { pk: userPk(ALICE), sk: 'PROFILE' }, ConsistentRead: true });
  });

  it('is undefined without an item, and has no subscription for a plain profile', async () => {
    expect(await stub(() => ({})).repo.getProfileRecord(ALICE)).toBeUndefined();
    const plain = await stub(() => ({ Item: { ...profileKey(ALICE), values } })).repo.getProfileRecord(ALICE);
    expect(plain?.subscription).toBeUndefined();
    expect(plain?.createdAt).toBeUndefined();
  });

  it('refuses a corrupt record and an item outside the partition', async () => {
    await expect(stub(() => ({ Item: { ...profileKey(ALICE), values, subscription: { product_id: 'free_lunch' } } })).repo.getProfileRecord(ALICE)).rejects.toThrow(CorruptItemError);
    await expect(stub(() => ({ Item: { pk: 'USER#other', sk: 'PROFILE', values } })).repo.getProfileRecord(ALICE)).rejects.toThrow(CorruptItemError);
  });
});

describe('putProfile', () => {
  it('sets only type, values, updatedAt and a once-only createdAt, so the subscription fields are kept', async () => {
    const { repo, sent } = stub(() => ({}));
    await repo.putProfile(ALICE, { locale: 'de', consent: { contribute_to_aggregates: false } });
    const update = (sent.find((entry) => entry.name === 'TransactWriteCommand')?.input.TransactItems as { Update?: { UpdateExpression: string } }[])[0]?.Update;
    expect(update?.UpdateExpression).toBe('SET #type = :type, #values = :values, updatedAt = :now, createdAt = if_not_exists(createdAt, :now)');
    expect(update?.UpdateExpression).not.toMatch(/subscription|REMOVE|DELETE/);
  });
});

describe('putProfile keeps the coach consent flags a write leaves out (M15-T7; ADR 0078)', () => {
  const repoOn = (table: ConditionTable): Repository => new Repository({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(NOW) });
  const stored = (table: ConditionTable): unknown => table.get(userPk(ALICE), 'PROFILE')?.values;

  it('keeps stored ai_coach and coach_review when the write has neither (an older app build)', async () => {
    const table = new ConditionTable();
    const repo = repoOn(table);
    await repo.putProfile(ALICE, { locale: 'en', consent: { contribute_to_aggregates: true, ai_coach: true, coach_review: true } });
    const answer = await repo.putProfile(ALICE, { locale: 'de', consent: { contribute_to_aggregates: false } });
    expect(answer).toEqual({ locale: 'de', consent: { contribute_to_aggregates: false, ai_coach: true, coach_review: true, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
    expect(stored(table)).toEqual(answer);
  });

  it('sets a flag that is sent, false included, and keeps only the one left out', async () => {
    const table = new ConditionTable();
    const repo = repoOn(table);
    await repo.putProfile(ALICE, { locale: 'en', consent: { contribute_to_aggregates: true, ai_coach: true, coach_review: true } });
    await repo.putProfile(ALICE, { locale: 'en', consent: { contribute_to_aggregates: true, coach_review: false } });
    expect(stored(table)).toEqual({ locale: 'en', consent: { contribute_to_aggregates: true, ai_coach: true, coach_review: false, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
    await repo.putProfile(ALICE, { locale: 'en', consent: { contribute_to_aggregates: true, ai_coach: false } });
    expect(stored(table)).toEqual({ locale: 'en', consent: { contribute_to_aggregates: true, ai_coach: false, coach_review: false, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
  });

  it('keeps a stored sharing_opt_out the write leaves out, and replaces it when sent', async () => {
    const table = new ConditionTable();
    const repo = repoOn(table);
    await repo.putProfile(ALICE, { locale: 'en', consent: { contribute_to_aggregates: true, sharing_opt_out: true } });
    await repo.putProfile(ALICE, { locale: 'de', consent: { contribute_to_aggregates: false } });
    expect(stored(table)).toEqual({ locale: 'de', consent: { contribute_to_aggregates: false, sharing_opt_out: true, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
    await repo.putProfile(ALICE, { locale: 'de', consent: { contribute_to_aggregates: false, sharing_opt_out: false } });
    expect(stored(table)).toEqual({ locale: 'de', consent: { contribute_to_aggregates: false, sharing_opt_out: false, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
  });

  it('a first write without the flags stores none (absent means false)', async () => {
    const table = new ConditionTable();
    await repoOn(table).putProfile(ALICE, { locale: 'en', consent: { contribute_to_aggregates: false } });
    expect(stored(table)).toEqual({ locale: 'en', consent: { contribute_to_aggregates: false, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
  });

  it('a flag changed between the read and the write is a write conflict (the API retries), never a lost change', async () => {
    const table = new ConditionTable();
    const repo = repoOn(table);
    await repo.putProfile(ALICE, { locale: 'en', consent: { contribute_to_aggregates: true, ai_coach: true } });
    table.beforeTransaction = () => {
      table.beforeTransaction = undefined;
      const item = table.get(userPk(ALICE), 'PROFILE');
      if (item !== undefined) table.put({ ...item, values: { locale: 'en', consent: { contribute_to_aggregates: true, ai_coach: false } } });
    };
    await expect(repo.putProfile(ALICE, { locale: 'de', consent: { contribute_to_aggregates: true } })).rejects.toBeInstanceOf(WriteConflictError);
    expect(stored(table)).toEqual({ locale: 'en', consent: { contribute_to_aggregates: true, ai_coach: false } });
  });
});
