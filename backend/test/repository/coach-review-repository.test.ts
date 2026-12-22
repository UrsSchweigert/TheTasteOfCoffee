// The review store alone (M15-T19): the keys, the validation of a record, paging and retries of
// the deletion, and its defences. A stub client records what is sent; nothing reaches AWS.
import { BatchWriteCommand, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import type { CoachReviewEntry } from '../../src/coach/review.ts';
import { CoachReviewRepository } from '../../src/repository/coach-review-repository.ts';
import {
  COACH_REVIEW_INDEX_PK,
  COACH_REVIEW_KEY_ATTRIBUTE,
  CorruptItemError,
  DeletionIncompleteError,
  InvalidKeyError,
  InvalidValuesError,
  Repository,
  coachReviewIndexKey,
  coachReviewPartition,
  coachReviewRecordKey,
  isCoachReviewKey,
  isCoachReviewRecordSortKey,
  profileKey,
} from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { espressoRequest, GOOD_TEXT_EN } from '../coach/support.ts';
import { ConditionTable } from './condition-table.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const KEY = '0f0e0d0c-0b0a-4908-8706-050403020100';
const RECORD = '11111111-2222-4333-8444-555555555555';
const NOW = new Date('2026-12-14T10:00:00.000Z');

interface Sent {
  name: string;
  input: Record<string, unknown>;
}

function stub(reply: (command: unknown) => unknown): { client: DynamoDBDocumentClient; sent: Sent[] } {
  const sent: Sent[] = [];
  const client = {
    send: (command: { input: Record<string, unknown>; constructor: { name: string } }) => {
      sent.push({ name: command.constructor.name, input: command.input });
      try {
        return Promise.resolve(reply(command));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('stub'));
      }
    },
  } as unknown as DynamoDBDocumentClient;
  return { client, sent };
}

const profileItem = (reviewKey: unknown, review = true): Record<string, unknown> => ({
  ...profileKey(ALICE),
  values: { locale: 'en', consent: { contribute_to_aggregates: false, coach_review: review } },
  ...(reviewKey === undefined ? {} : { [COACH_REVIEW_KEY_ATTRIBUTE]: reviewKey }),
});

const answered: CoachReviewEntry = { request: espressoRequest(), outcome: 'answered', topic: 'preparation', changeIds: ['grind_finer'], text: GOOD_TEXT_EN, units: 2700 };

describe('review keys', () => {
  it('builds the partition, the record key and the index key from a random UUID and a UTC day; never from a user id', () => {
    expect(coachReviewPartition(KEY)).toBe(`COACH_REVIEW#${KEY}`);
    expect(coachReviewRecordKey(KEY, '2026-12-14', RECORD)).toEqual({ pk: `COACH_REVIEW#${KEY}`, sk: `REC#2026-12-14#${RECORD}` });
    expect(coachReviewIndexKey('2026-12-14', RECORD)).toEqual({ gsi1pk: COACH_REVIEW_INDEX_PK, gsi1sk: `2026-12-14#${RECORD}` });
    expect(isCoachReviewRecordSortKey(`REC#2026-12-14#${RECORD}`)).toBe(true);
    for (const bad of ['PROFILE', `REC#2026-12-14#${RECORD}x`, `REC#2026-12-14#${KEY.toUpperCase()}`, 'REC#2026-12-14#01JDQ8Z6V3W4X5Y6Z7A8B9C0E1']) expect(isCoachReviewRecordSortKey(bad), bad).toBe(false);
    for (const bad of [ALICE.value.replace('4f70', '1f70'), KEY.toUpperCase(), 'not-a-key', '', '01JDQ8Z6V3W4X5Y6Z7A8B9C0E1', `${KEY}#`]) {
      expect(isCoachReviewKey(bad), bad).toBe(false);
      expect(() => coachReviewPartition(bad), bad).toThrow(InvalidKeyError);
    }
    expect(() => coachReviewRecordKey(KEY, '2026-13-01', RECORD)).toThrow(InvalidKeyError);
    expect(() => coachReviewRecordKey(KEY, '2026-12-14', 'x')).toThrow(InvalidKeyError);
  });
});

describe('record', () => {
  it('refuses an entry that is not of the fixed form, before anything is read', async () => {
    const { client, sent } = stub(() => ({ Item: profileItem(KEY) }));
    const store = new CoachReviewRepository({ client, tableName: 't' });
    const bad: unknown[] = [
      { ...answered, userId: ALICE.value },
      { ...answered, request: { ...espressoRequest(), brew_id: '01JDQ8Z6V3W4X5Y6Z7A8B9C0E1' } },
      { ...answered, text: 'x'.repeat(601) },
      { ...answered, topic: 'not_coffee' },
      { request: espressoRequest(), outcome: 'not_coffee', topic: 'not_coffee', changeIds: [], text: 'kept?', units: 1 },
      { request: espressoRequest(), outcome: 'unusable_answer', answerRule: 'no_such_rule', units: 1 },
      { request: espressoRequest(), outcome: 'unusable_answer', answerRule: 'link', text: 'http://x', units: 1 },
      { ...answered, units: -1 },
      { ...answered, outcome: 'refused' },
    ];
    for (const entry of bad) await expect(store.record(ALICE, entry as CoachReviewEntry, NOW), JSON.stringify(entry).slice(0, 80)).rejects.toThrow(InvalidValuesError);
    expect(sent).toEqual([]);
  });

  it('writes nothing without a profile or without the flag', async () => {
    for (const item of [undefined, profileItem(KEY, false), { ...profileKey(ALICE), values: { locale: 'en', consent: { contribute_to_aggregates: true } } }]) {
      const { client, sent } = stub(() => ({ Item: item }));
      expect(await new CoachReviewRepository({ client, tableName: 't' }).record(ALICE, answered, NOW)).toBe(false);
      expect(sent.map((s) => s.name)).toEqual(['GetCommand']);
      expect(sent[0]?.input).toMatchObject({ Key: profileKey(ALICE), ConsistentRead: true });
    }
  });

  it('writes the record, the flag and key check and the tombstone check in one transaction', async () => {
    const { client, sent } = stub((command) => (command instanceof GetCommand ? { Item: profileItem(KEY) } : {}));
    expect(await new CoachReviewRepository({ client, tableName: 't', newId: () => RECORD }).record(ALICE, answered, NOW)).toBe(true);
    const transaction = sent.find((s) => s.name === 'TransactWriteCommand')?.input.TransactItems as Record<string, Record<string, unknown>>[];
    expect(transaction).toHaveLength(3);
    expect(transaction[0]?.Put).toMatchObject({ ConditionExpression: 'attribute_not_exists(pk)', Item: { pk: `COACH_REVIEW#${KEY}`, sk: `REC#2026-12-14#${RECORD}` } });
    expect(transaction[1]?.ConditionCheck).toMatchObject({ Key: profileKey(ALICE), ConditionExpression: '#values.#consent.#review = :on AND #rk = :rk', ExpressionAttributeValues: { ':on': true, ':rk': KEY } });
    expect(transaction[2]?.ConditionCheck).toMatchObject({ ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now' });
    expect(JSON.stringify(transaction[0])).not.toContain(ALICE.value);
  });

  it('refuses a stored review key that is not a random UUID (a corrupt profile), and writes nothing', async () => {
    for (const reviewKey of [ALICE.value.replace('4f70', '1f70'), 'USER#x', 42]) {
      const { client, sent } = stub(() => ({ Item: profileItem(reviewKey) }));
      await expect(new CoachReviewRepository({ client, tableName: 't' }).record(ALICE, answered, NOW)).rejects.toThrow(CorruptItemError);
      expect(sent.map((s) => s.name)).toEqual(['GetCommand']);
    }
  });

  it('refuses an id generator that does not give a random UUID', async () => {
    const { client } = stub((command) => (command instanceof GetCommand ? { Item: profileItem(KEY) } : {}));
    await expect(new CoachReviewRepository({ client, tableName: 't', newId: () => ALICE.value.replace('4f70', '1f70') }).record(ALICE, answered, NOW)).rejects.toThrow(InvalidValuesError);
    expect(() => new CoachReviewRepository({ client, tableName: '' })).toThrow(InvalidValuesError);
  });
});

describe('deleteAllOf', () => {
  it('without a key (never set) does nothing but read the profile', async () => {
    for (const item of [undefined, profileItem(undefined, false)]) {
      const { client, sent } = stub(() => ({ Item: item }));
      await new CoachReviewRepository({ client, tableName: 't' }).deleteAllOf(ALICE);
      expect(sent.map((s) => s.name)).toEqual(['GetCommand']);
    }
  });

  it('reads every page (keys only, strongly consistent), deletes in batches of 25 with retries, replaces the key, then sweeps once more', async () => {
    const records = Array.from({ length: 30 }, (_, n) => ({ pk: `COACH_REVIEW#${KEY}`, sk: `REC#2026-12-14#11111111-2222-4333-8444-${n.toString(16).padStart(12, '0')}` }));
    let queries = 0;
    let batches = 0;
    const { client, sent } = stub((command) => {
      if (command instanceof GetCommand) return { Item: profileItem(KEY, false) };
      if (command instanceof QueryCommand) {
        queries += 1;
        if (queries === 1) return { Items: records.slice(0, 20), LastEvaluatedKey: records[19] };
        if (queries === 2) return { Items: records.slice(20) };
        return { Items: [] };
      }
      if (command instanceof BatchWriteCommand) {
        batches += 1;
        // The first batch leaves one delete unprocessed; it is sent again.
        return batches === 1 ? { UnprocessedItems: { t: [{ DeleteRequest: { Key: records[3] } }] } } : { UnprocessedItems: {} };
      }
      if (command instanceof UpdateCommand) return {};
      throw new Error('unexpected');
    });
    await new CoachReviewRepository({ client, tableName: 't', newId: () => RECORD, sleep: () => Promise.resolve() }).deleteAllOf(ALICE);
    expect(sent.map((s) => s.name)).toEqual(['GetCommand', 'QueryCommand', 'QueryCommand', 'BatchWriteCommand', 'BatchWriteCommand', 'BatchWriteCommand', 'UpdateCommand', 'QueryCommand']);
    for (const query of sent.filter((s) => s.name === 'QueryCommand')) expect(query.input).toMatchObject({ KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': `COACH_REVIEW#${KEY}` }, ProjectionExpression: 'pk, sk', ConsistentRead: true });
    expect(sent[2]?.input.ExclusiveStartKey).toEqual(records[19]);
    const batchSizes = sent.filter((s) => s.name === 'BatchWriteCommand').map((s) => ((s.input.RequestItems as Record<string, unknown[]>).t ?? []).length);
    expect(batchSizes).toEqual([25, 1, 5]);
    expect(sent[6]?.input).toMatchObject({ Key: profileKey(ALICE), UpdateExpression: 'SET #rk = :new', ConditionExpression: '#rk = :old', ExpressionAttributeValues: { ':new': RECORD, ':old': KEY } });
  });

  it('gives up after the retries with DeletionIncompleteError, before the key is replaced (a repeat finds every record)', async () => {
    const record = { pk: `COACH_REVIEW#${KEY}`, sk: `REC#2026-12-14#${RECORD}` };
    const { client, sent } = stub((command) => {
      if (command instanceof GetCommand) return { Item: profileItem(KEY) };
      if (command instanceof QueryCommand) return { Items: [record] };
      if (command instanceof BatchWriteCommand) return { UnprocessedItems: { t: [{ DeleteRequest: { Key: record } }] } };
      throw new Error('unexpected');
    });
    await expect(new CoachReviewRepository({ client, tableName: 't', sleep: () => Promise.resolve() }).deleteAllOf(ALICE)).rejects.toThrow(DeletionIncompleteError);
    expect(sent.some((s) => s.name === 'UpdateCommand')).toBe(false);
  });

  it('never deletes anything but a session record of this key', async () => {
    for (const item of [{ pk: 'USER#x', sk: 'PROFILE' }, { pk: `COACH_REVIEW#${KEY}`, sk: 'PROFILE' }, { pk: `COACH_REVIEW#${KEY}` }]) {
      const { client, sent } = stub((command) => (command instanceof GetCommand ? { Item: profileItem(KEY) } : { Items: [item] }));
      await expect(new CoachReviewRepository({ client, tableName: 't' }).deleteAllOf(ALICE)).rejects.toThrow(CorruptItemError);
      expect(sent.some((s) => s.name === 'BatchWriteCommand')).toBe(false);
    }
  });

  it('a key replaced meanwhile by another deletion is fine: the old key is swept again', async () => {
    const table = new ConditionTable();
    table.put(profileItem(KEY));
    table.put({ ...coachReviewRecordKey(KEY, '2026-12-14', '22222222-2222-4333-8444-555555555555'), type: 'COACH_REVIEW' });
    const original = table.client;
    let replacedByOther = false;
    const racing = {
      send: (command: unknown) => {
        if (command instanceof UpdateCommand && !replacedByOther) {
          replacedByOther = true;
          table.put({ ...profileItem('33333333-2222-4333-8444-555555555555') });
        }
        return original.send(command as never);
      },
    } as unknown as DynamoDBDocumentClient;
    await new CoachReviewRepository({ client: racing, tableName: 't', newId: () => RECORD }).deleteAllOf(ALICE);
    expect(table.keys('COACH_REVIEW#')).toEqual([]);
    expect(table.get(profileKey(ALICE).pk, 'PROFILE')?.[COACH_REVIEW_KEY_ATTRIBUTE]).toBe('33333333-2222-4333-8444-555555555555');
  });
});

describe('the profile write creates the key (Repository.putProfile)', () => {
  it('only when the stored flag ends up true, with if_not_exists, never in values', async () => {
    const table = new ConditionTable();
    const keys = ['44444444-2222-4333-8444-555555555555', '55555555-2222-4333-8444-555555555555'];
    const repo = new Repository({ client: table.client, tableName: 't', newReviewKey: () => keys.shift() ?? 'x' });
    await repo.putProfile(ALICE, { locale: 'en', consent: { contribute_to_aggregates: false, coach_review: false } });
    expect(table.get(profileKey(ALICE).pk, 'PROFILE')?.[COACH_REVIEW_KEY_ATTRIBUTE]).toBeUndefined();
    await repo.putProfile(ALICE, { locale: 'en', consent: { contribute_to_aggregates: false, coach_review: true } });
    await repo.putProfile(ALICE, { locale: 'de', consent: { contribute_to_aggregates: true, coach_review: true } });
    const stored = table.get(profileKey(ALICE).pk, 'PROFILE') ?? {};
    expect(stored[COACH_REVIEW_KEY_ATTRIBUTE]).toBe('44444444-2222-4333-8444-555555555555');
    expect(JSON.stringify(stored.values)).not.toContain('44444444');
    expect(await repo.getProfile(ALICE)).toEqual({ locale: 'de', consent: { contribute_to_aggregates: true, coach_review: true, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
  });

  it('refuses a generator that does not give a random UUID', async () => {
    const repo = new Repository({ client: new ConditionTable().client, tableName: 't', newReviewKey: () => ALICE.value.replace('4f70', '1f70') });
    await expect(repo.putProfile(ALICE, { locale: 'en', consent: { contribute_to_aggregates: false, coach_review: true } })).rejects.toThrow(InvalidValuesError);
  });

  it('the stub client sees the key only in the transaction of a write with the flag on', async () => {
    const { client, sent } = stub(() => ({}));
    const repo = new Repository({ client, tableName: 't', newReviewKey: () => KEY });
    await repo.putProfile(ALICE, { locale: 'en', consent: { contribute_to_aggregates: false, ai_coach: true, coach_review: true } });
    const update = ((sent.find((s) => s.name === 'TransactWriteCommand')?.input.TransactItems as Record<string, Record<string, unknown>>[])[0]?.Update ?? {});
    expect(String(update.UpdateExpression)).toMatch(/, #reviewKey = if_not_exists\(#reviewKey, :reviewKey\)$/);
    expect(update.ExpressionAttributeValues).toMatchObject({ ':reviewKey': KEY });
    expect(sent.some((s) => s.name === TransactWriteCommand.name)).toBe(true);
  });
});
