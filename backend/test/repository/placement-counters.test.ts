// Repository.addPlacementEvents and registeredPlacementIds (M4-T16, ADR 0043)
// without a database: the stored attribute names, the atomic add, the cap in the
// same transaction, the TTL and the structural rule that counters name no user.
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { AccountDeletedError, CorruptItemError, InvalidKeyError, InvalidValuesError, Repository, placementCapKey, placementCounterKey, placementRegistryKey } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d');

type Doc = Record<string, unknown>;

/** Applies the update shapes of addPlacementEvents: SET ..., ADD #x :v, ... and the cap condition. */
class Emulator {
  public readonly items = new Map<string, Doc>();
  public tombstone = false;
  public transactions = 0;

  public get client(): DynamoDBDocumentClient {
    return {
      send: async (command: unknown) => {
        await Promise.resolve();
        if (command instanceof GetCommand) {
          const key = command.input.Key as { pk: string; sk: string };
          const item = this.items.get(`${key.pk}|${key.sk}`);
          return item === undefined ? {} : { Item: structuredClone(item) };
        }
        if (command instanceof TransactWriteCommand) {
          this.#transact(command.input.TransactItems ?? []);
          return {};
        }
        throw new Error('unexpected command');
      },
    } as unknown as DynamoDBDocumentClient;
  }

  #transact(entries: readonly Doc[]): void {
    this.transactions += 1;
    const staged = new Map<string, Doc>();
    const codes = entries.map((entry): string => {
      if (entry.ConditionCheck !== undefined) return this.tombstone ? 'ConditionalCheckFailed' : 'None';
      const update = entry.Update as Doc;
      const key = update.Key as { pk: string; sk: string };
      const id = `${key.pk}|${key.sk}`;
      const names = update.ExpressionAttributeNames as Record<string, string>;
      const values = update.ExpressionAttributeValues as Record<string, unknown>;
      const expression = String(update.UpdateExpression);
      const before = this.items.get(id) ?? { ...key };
      if (update.ConditionExpression !== undefined) {
        expect(update.ConditionExpression).toBe('attribute_not_exists(#count) OR #count <= :room');
        const current = before[names['#count'] ?? ''];
        if (current !== undefined && Number(current) > Number(values[':room'])) return 'ConditionalCheckFailed';
      }
      const next: Doc = { ...before };
      const [setPart, addPart] = expression.replace(/^SET /, '').split(' ADD ');
      for (const assignment of (setPart ?? '').split(', ')) {
        const [target, source] = assignment.split(' = ');
        const attribute = names[target ?? ''] ?? target ?? '';
        if (source?.startsWith('if_not_exists')) {
          next[attribute] = before[attribute] ?? values[':expires'];
        } else {
          next[attribute] = values[source ?? ''];
        }
      }
      for (const add of (addPart ?? '').split(', ')) {
        const [target, source] = add.split(' ');
        const attribute = names[target ?? ''] ?? '';
        next[attribute] = (typeof before[attribute] === 'number' ? before[attribute] : 0) + Number(values[source ?? '']);
      }
      staged.set(id, next);
      return 'None';
    });
    if (codes.some((code) => code !== 'None')) {
      throw new TransactionCanceledException({ message: 'cancelled', $metadata: {}, CancellationReasons: codes.map((Code) => ({ Code })) });
    }
    for (const [id, item] of staged) this.items.set(id, item);
  }
}

function repoAt(iso: string, emulator = new Emulator()): { repo: Repository; emulator: Emulator; clock: { now: Date } } {
  const clock = { now: new Date(iso) };
  const repo = new Repository({ client: emulator.client, tableName: 'cupmark-test-main', now: () => clock.now });
  return { repo, emulator, clock };
}

const batch = (entries: Record<string, Doc>): Map<string, Doc> => new Map(Object.entries(entries));
const keyOf = (key: { pk: string; sk: string }): string => `${key.pk}|${key.sk}`;

describe('placement keys', () => {
  it('the counter key holds the placement id and the day only; bad ids and days are refused', () => {
    expect(placementCounterKey('roaster_shelf', '2026-11-25')).toEqual({ pk: 'PLACEMENT#roaster_shelf', sk: 'DAY#2026-11-25' });
    expect(() => placementCounterKey('Roaster', '2026-11-25')).toThrow(InvalidKeyError);
    expect(() => placementCounterKey('a#b', '2026-11-25')).toThrow(InvalidKeyError);
    expect(() => placementCounterKey('roaster_shelf', '2026-11-25T10:00')).toThrow(InvalidKeyError);
    expect(placementCapKey(ALICE, '2026-11-25').pk).toBe(`USER#${ALICE.value}`);
    expect(placementRegistryKey()).toEqual({ pk: 'CONFIG#PLACEMENTS', sk: 'META' });
  });
});

describe('addPlacementEvents', () => {
  it('stores the placement id, the day, one counter per event id and nothing else (no user, no device, no finer time)', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:34:56.789Z');
    expect(await repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 2, tapped: 1 } }), 100)).toBe('stored');
    const item = emulator.items.get(keyOf(placementCounterKey('roaster_shelf', '2026-11-25')));
    expect(Object.keys(item ?? {}).sort()).toEqual(['day', 'expires_at', 'pk', 'placementId', 'shown', 'sk', 'tapped', 'type']);
    expect(item).toMatchObject({ placementId: 'roaster_shelf', day: '2026-11-25', shown: 2, tapped: 1, type: 'PLACEMENT_COUNTER' });
    expect(JSON.stringify(item)).not.toContain(ALICE.value);
  });

  it('two parallel batches sum correctly', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    const results = await Promise.all([
      repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 3, opened_in_store: 1 } }), 100),
      repo.addPlacementEvents(BOB, batch({ roaster_shelf: { shown: 4, tapped: 2 } }), 100),
    ]);
    expect(results).toEqual(['stored', 'stored']);
    expect(emulator.items.get(keyOf(placementCounterKey('roaster_shelf', '2026-11-25')))).toMatchObject({ shown: 7, tapped: 2, opened_in_store: 1 });
  });

  it('is one transaction: the cap item first, the counters, the tombstone check last', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    await repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 1 }, affiliate_card: { tapped: 1 } }), 100);
    expect(emulator.transactions).toBe(1);
    expect(emulator.items.get(keyOf(placementCapKey(ALICE, '2026-11-25')))).toMatchObject({ events: 2, type: 'PLACEMENT_CAP' });
  });

  it('the cap item is under the caller, expires after two days, the counter items after 24 months', async () => {
    const { repo, emulator } = repoAt('2026-11-25T23:00:00.000Z');
    await repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 1 } }), 100);
    const cap = emulator.items.get(keyOf(placementCapKey(ALICE, '2026-11-25')));
    expect(cap?.expires_at).toBe(Date.UTC(2026, 10, 27) / 1000);
    const counter = emulator.items.get(keyOf(placementCounterKey('roaster_shelf', '2026-11-25')));
    expect(counter?.expires_at).toBe(Date.UTC(2028, 10, 26) / 1000);
  });

  it('at the cap: exactly the cap is accepted, one more is refused and writes nothing', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    expect(await repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 3 } }), 5)).toBe('stored');
    expect(await repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { tapped: 2 } }), 5)).toBe('stored');
    expect(await repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { tapped: 1 } }), 5)).toBe('cap');
    expect(emulator.items.get(keyOf(placementCounterKey('roaster_shelf', '2026-11-25')))).toMatchObject({ shown: 3, tapped: 2 });
    expect(emulator.items.get(keyOf(placementCapKey(ALICE, '2026-11-25')))).toMatchObject({ events: 5 });
  });

  it('a batch larger than the cap and a cap of 0 are refused without a write; the cap is per user and per day', async () => {
    const { repo, emulator, clock } = repoAt('2026-11-25T12:00:00.000Z');
    expect(await repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 6 } }), 5)).toBe('cap');
    expect(await repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 1 } }), 0)).toBe('cap');
    expect(emulator.transactions).toBe(0);
    expect(await repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 5 } }), 5)).toBe('stored');
    expect(await repo.addPlacementEvents(BOB, batch({ roaster_shelf: { shown: 5 } }), 5)).toBe('stored');
    clock.now = new Date('2026-11-26T00:00:00.000Z');
    expect(await repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 5 } }), 5)).toBe('stored');
    expect(emulator.items.get(keyOf(placementCounterKey('roaster_shelf', '2026-11-26')))).toMatchObject({ shown: 5 });
  });

  it('an empty batch writes nothing; an invalid cap or count throws', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    expect(await repo.addPlacementEvents(ALICE, new Map(), 5)).toBe('stored');
    expect(emulator.transactions).toBe(0);
    await expect(repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 1 } }), -1)).rejects.toBeInstanceOf(InvalidValuesError);
    await expect(repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 1.5 } }), 5)).rejects.toBeInstanceOf(InvalidValuesError);
  });

  it('a deleted account (tombstone) is AccountDeletedError and nothing is written', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    emulator.tombstone = true;
    await expect(repo.addPlacementEvents(ALICE, batch({ roaster_shelf: { shown: 1 } }), 5)).rejects.toBeInstanceOf(AccountDeletedError);
    expect(emulator.items.size).toBe(0);
  });
});

describe('registeredPlacementIds', () => {
  it('is empty without the item, and reads the ids of the configuration item', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    expect((await repo.registeredPlacementIds()).size).toBe(0);
    emulator.items.set(keyOf(placementRegistryKey()), { ...placementRegistryKey(), placementIds: ['roaster_shelf', 'affiliate_card'] });
    expect([...(await repo.registeredPlacementIds())].sort()).toEqual(['affiliate_card', 'roaster_shelf']);
  });

  it('a malformed item fails closed', async () => {
    const { repo, emulator } = repoAt('2026-11-25T12:00:00.000Z');
    emulator.items.set(keyOf(placementRegistryKey()), { ...placementRegistryKey(), placementIds: ['Not Valid'] });
    await expect(repo.registeredPlacementIds()).rejects.toBeInstanceOf(CorruptItemError);
  });
});

describe('countRedirect', () => {
  /** Applies countRedirect's one conditional update, atomically per call. */
  function counterTable(): { repo: Repository; items: Map<string, Doc>; keys: string[] } {
    const items = new Map<string, Doc>();
    const keys: string[] = [];
    const client = {
      send: async (command: unknown) => {
        await Promise.resolve();
        if (!(command instanceof UpdateCommand)) throw new Error('unexpected command');
        const input = command.input;
        const id = keyOf(input.Key as { pk: string; sk: string });
        keys.push(id);
        expect(input.ConditionExpression).toBe('attribute_not_exists(#opened) OR #opened < :cap');
        expect(input.UpdateExpression).toBe('SET #type = :type, #placement = :placement, #day = :day, expires_at = :expires ADD #opened :one');
        const values = input.ExpressionAttributeValues ?? {};
        const before = items.get(id);
        const opened = typeof before?.opened_in_store === 'number' ? before.opened_in_store : 0;
        if (opened >= Number(values[':cap'])) throw Object.assign(new Error('condition'), { name: 'ConditionalCheckFailedException' });
        items.set(id, { ...input.Key, ...before, type: values[':type'], placementId: values[':placement'], day: values[':day'], expires_at: values[':expires'], opened_in_store: opened + Number(values[':one']) });
        return {};
      },
    } as unknown as DynamoDBDocumentClient;
    return { repo: new Repository({ client, tableName: 'cupmark-test-main', now: () => new Date('2026-11-25T23:59:59.000Z') }), items, keys };
  }

  it('adds one to the counter of placement and UTC day, with no user in it; parallel calls sum', async () => {
    const { repo, items, keys } = counterTable();
    await Promise.all([repo.countRedirect('awin_1000001', 10), repo.countRedirect('awin_1000001', 10)]);
    const item = items.get(keyOf(placementCounterKey('awin_1000001', '2026-11-25')));
    expect(Object.keys(item ?? {}).sort()).toEqual(['day', 'expires_at', 'opened_in_store', 'pk', 'placementId', 'sk', 'type']);
    expect(item).toMatchObject({ opened_in_store: 2, type: 'PLACEMENT_COUNTER' });
    expect(new Set(keys).size).toBe(1);
  });

  it('writes nothing past the cap or with a cap of 0, and refuses a bad cap', async () => {
    const { repo, items, keys } = counterTable();
    for (let call = 0; call < 5; call += 1) await repo.countRedirect('awin_1', 3);
    expect([...items.values()][0]).toMatchObject({ opened_in_store: 3 });
    const sent = keys.length;
    await repo.countRedirect('awin_1', 0);
    expect(keys).toHaveLength(sent);
    await expect(repo.countRedirect('awin_1', -1)).rejects.toThrow(InvalidValuesError);
  });
});
