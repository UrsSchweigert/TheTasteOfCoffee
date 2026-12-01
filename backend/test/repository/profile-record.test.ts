// The repository's part of M4-T8 without a database: the profile record read
// (creation time and subscription record) and the profile write that must not
// touch them.
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { CorruptItemError, Repository, profileKey, userPk } from '../../src/repository/index.ts';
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
