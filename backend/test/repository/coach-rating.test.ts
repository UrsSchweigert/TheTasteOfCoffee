// Repository.createCoachRating (ADR 0117) without a database, account deletion
// of the items, and the structural test of who may read them.
import { BatchWriteCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { InvalidValuesError, Repository } from '../../src/repository/index.ts';
import type { NewCoachRating } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const NOW = new Date('2028-02-29T23:59:59.999Z');
const RATING: NewCoachRating = { vocabularyVersion: 5, surface: 'explain', rating: 'not_helpful', method: 'v60', reason: 'too vague', modelId: 'eu.test-model' };

type Doc = Record<string, unknown>;

function stub(): { repo: Repository; transactions: Doc[][]; deleted: unknown[] } {
  const transactions: Doc[][] = [];
  const deleted: unknown[] = [];
  const client = {
    send: (command: unknown) => {
      if (command instanceof TransactWriteCommand) transactions.push(command.input.TransactItems ?? []);
      if (command instanceof QueryCommand) {
        const pk = `USER#${ALICE.value}`;
        return Promise.resolve({ Items: [{ pk, sk: `COACH_RATING#${'a'.repeat(32)}` }, { pk, sk: 'COACH_RATING_DAILY#2028-02-29' }] });
      }
      if (command instanceof BatchWriteCommand) deleted.push(...Object.values(command.input.RequestItems ?? {}).flat());
      return Promise.resolve({});
    },
  } as unknown as DynamoDBDocumentClient;
  return { repo: new Repository({ client, tableName: 'cupmark-test-main', now: () => NOW }), transactions, deleted };
}

describe('createCoachRating', () => {
  it('is one transaction: the conditional counter, the item, the tombstone check; the item holds no time of day', async () => {
    const { repo, transactions } = stub();
    expect(await repo.createCoachRating(ALICE, RATING, 10)).toBe('stored');
    const [counter, put, guard] = transactions[0] ?? [];
    expect(counter?.Update).toMatchObject({
      Key: { pk: `USER#${ALICE.value}`, sk: 'COACH_RATING_DAILY#2028-02-29' },
      ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
      ExpressionAttributeValues: { ':limit': 10 },
    });
    expect(guard).toHaveProperty('ConditionCheck');
    const item = (put?.Put as { Item: Doc }).Item;
    const id = String(item.ratingId);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(item).toEqual({
      pk: `USER#${ALICE.value}`,
      sk: `COACH_RATING#${id}`,
      gsi1pk: 'COACH_RATING#ALL',
      gsi1sk: `2028-02-29#${id}`,
      type: 'COACH_RATING',
      ratingId: id,
      day: '2028-02-29',
      vocabularyVersion: 5,
      surface: 'explain',
      rating: 'not_helpful',
      method: 'v60',
      reason: 'too vague',
      modelId: 'eu.test-model',
      // The start of the day plus 12 months.
      expires_at: Date.UTC(2029, 2, 1) / 1000,
    });
    expect(JSON.stringify(put)).not.toContain('23:59');
  });

  it('gives every rating its own random id', async () => {
    const { repo, transactions } = stub();
    await repo.createCoachRating(ALICE, RATING, 10);
    await repo.createCoachRating(ALICE, RATING, 10);
    const ids = transactions.map((items) => (items[1]?.Put as { Item: Doc }).Item.ratingId);
    expect(new Set(ids).size).toBe(2);
  });

  it('refuses a value outside the contract', async () => {
    const { repo, transactions } = stub();
    await expect(repo.createCoachRating(ALICE, { ...RATING, rating: 'helpful' }, 10)).rejects.toThrow(InvalidValuesError);
    await expect(repo.createCoachRating(ALICE, { ...RATING, surface: 'chat' }, 10)).rejects.toThrow(InvalidValuesError);
    expect(transactions).toEqual([]);
  });

  it('account deletion deletes the ratings and their counter with the partition', async () => {
    const { repo, deleted } = stub();
    await repo.deleteUserPartition(ALICE);
    expect(JSON.stringify(deleted)).toContain('COACH_RATING#');
    expect(deleted).toHaveLength(2);
  });
});

describe('who reads a coach rating', () => {
  const SRC = join(import.meta.dirname, '..', '..', 'src');
  const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.startsWith('generated'))
    .map((name) => join(SRC, name));
  const rel = (file: string): string => relative(SRC, file).split(sep).join('/');

  it('is named by the write, the export and the operator list only: never by the nightly job, an aggregate or the coach', () => {
    const named = files.filter((file) => /COACH_RATING|\bcoachRating(?:Key|DailyKey|IndexKey|Daily)?\b|PREFIX\.coachRating|\bCoachRatingStored/.test(code(file))).map(rel);
    expect(named.sort()).toEqual([
      'api/coach-rating.ts',
      'api/router.ts',
      'handlers/api.ts',
      'repository/admin-repository.ts',
      'repository/index.ts',
      'repository/keys.ts',
      'repository/repository-account.ts',
      'repository/repository-coach-rating.ts',
      'repository/repository-schemas.ts',
      'repository/repository-types.ts',
      'repository/repository.ts',
    ]);
    expect(named.filter((name) => /^(?:aggregation|coach|shelf-stats)\/|nightly|aggregate|scan/.test(name))).toEqual([]);
  });
});
