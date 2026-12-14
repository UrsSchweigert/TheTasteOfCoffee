// The nightly read in parallel Scan segments with the rebuild accumulated as
// pages arrive (M19-T23): the same output as the whole-table read, a bounded
// number of brews held at once, and fail closed.
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import type { ScanCommandInput } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { Rebuilder, rebuild } from '../../src/aggregation/rebuild/rebuild.ts';
import { RebuildInputError } from '../../src/aggregation/rebuild/types.ts';
import { segmentsFromEnvironment } from '../../src/handlers/nightly-aggregates.ts';
import { CorruptItemError } from '../../src/repository/errors.ts';
import { MAX_SCAN_SEGMENTS, scanAndRebuild, scanForRebuild } from '../../src/repository/scan.ts';
import { buildFixture } from '../replay/fixture.ts';
import { RUN_MS, seedCrowd } from './aggregate-fixtures.ts';
import { FakeTable } from './fake-table.ts';

const TABLE = 'cupmark-test-segments';
const PAGE = 500;

/**
 * The whole table in memory, then `rebuild` of the complete input. `rebuild` now runs the same `Rebuilder`, so this
 * only shows that segments and streaming change nothing; the independent check is the oracle (test/aggregation/support/oracle.ts), compared below.
 */
async function wholeTable(table: FakeTable, runTimeMs: number): Promise<{ result: ReturnType<typeof rebuild>; itemsScanned: number }> {
  const scan = await scanForRebuild(table.client, TABLE);
  return { result: rebuild({ brews: scan.brews, shelfEntries: scan.shelfEntries, beans: scan.beans, consentByUser: scan.consentByUser, runTimeMs }), itemsScanned: scan.itemsScanned };
}

const fixture = buildFixture();

describe('differential: segmented streaming rebuild against the whole-table rebuild', { timeout: 120_000 }, () => {

  it.each([1, 2, 4, 7])('gives the identical result on the 20,000-brew history with %i segments', async (segments) => {
    const table = fixture.table();
    const old = await wholeTable(table, RUN_MS);
    const streamed = await scanAndRebuild(table.client, TABLE, { runTimeMs: RUN_MS, segments, pageSize: PAGE });
    expect(streamed.result).toEqual(old.result);
    expect(streamed.itemsScanned).toBe(old.itemsScanned);
    // The history triggers every rule, and has beans below and above the 3-rater rule.
    expect(old.result.counts.brews_counted).toBeGreaterThan(5_000);
    expect(old.result.counts.beans_with_aggregates).toBeGreaterThan(old.result.counts.beans_ranked);
  });

  it('equals the oracle of the history, and the 3-rater rule holds in every item it keeps for ranking', async () => {
    const streamed = await scanAndRebuild(fixture.table().client, TABLE, { runTimeMs: RUN_MS, segments: 4 });
    expect(streamed.result.counts).toEqual(fixture.expected.result.counts);
    expect(streamed.result.aggregates).toEqual(fixture.expected.result.aggregates);
    expect(streamed.result.rankings).toEqual(fixture.expected.result.rankings);
    expect(streamed.result.tops).toEqual(fixture.expected.result.tops);
  });

  it('does not depend on the order of the stream: another interleaving of the same events gives the same result', async () => {
    const [a, b] = await Promise.all([
      scanAndRebuild(fixture.table().client, TABLE, { runTimeMs: RUN_MS, segments: 3 }),
      scanAndRebuild(fixture.table(5).client, TABLE, { runTimeMs: RUN_MS, segments: 5 }),
    ]);
    expect(b.result).toEqual(a.result);
  });
});

describe('memory: brews held at once', { timeout: 120_000 }, () => {
  it('never exceeds one page per segment with 20,000 generated brews', async () => {
    const table = fixture.table();
    expect(fixture.history.counts.creates).toBe(20_000);
    const segments = 4;
    const heldPerUser: number[] = [];
    const addUser = vi.spyOn(Rebuilder.prototype, 'addUser');
    try {
      const streamed = await scanAndRebuild(table.client, TABLE, { runTimeMs: RUN_MS, segments, pageSize: PAGE });
      for (const [user] of addUser.mock.calls) heldPerUser.push(user.brews.length);
      expect(streamed.peakRetainedBrews).toBeGreaterThan(0);
      expect(streamed.peakRetainedBrews).toBeLessThanOrEqual(segments * PAGE);
      // Far below the 20,000 brews of the table: the brews are not collected.
      expect(streamed.peakRetainedBrews).toBeLessThan(5_000);
    } finally {
      addUser.mockRestore();
    }
    expect(Math.max(...heldPerUser)).toBeLessThanOrEqual(PAGE);
    expect(heldPerUser.reduce((sum, n) => sum + n, 0)).toBeGreaterThanOrEqual(fixture.history.counts.creates - fixture.history.counts.deletes);
    // Every segment was read, as a Scan of its own.
    expect(new Set(table.scanSegments)).toEqual(new Set([0, 1, 2, 3]));
  });

  it('holds a smaller peak with a smaller page when the partitions fit', async () => {
    const table = new FakeTable();
    seedCrowd(table, 30, { brewsEach: 3 });
    const streamed = await scanAndRebuild(table.client, TABLE, { runTimeMs: RUN_MS, segments: 2, pageSize: 20 });
    expect(streamed.peakRetainedBrews).toBeLessThanOrEqual(2 * 20);
  });
});

describe('fail closed', () => {
  it('a page error in any segment throws, with nothing returned and no further pages once it is seen', async () => {
    const table = new FakeTable();
    seedCrowd(table, 20, { brewsEach: 2 });
    table.failScanOnCall = 3;
    await expect(scanAndRebuild(table.client, TABLE, { runTimeMs: RUN_MS, segments: 4, pageSize: 5 })).rejects.toThrow('injected scan failure');
    expect(table.scanCalls).toBeLessThan(15);
    expect(table.writes).toEqual([]);
  });

  it('an item that does not decode fails the run', async () => {
    const table = new FakeTable();
    seedCrowd(table, 3);
    table.put({ pk: 'USER#not-a-sub', sk: 'PROFILE', type: 'PROFILE', values: { locale: 'en', consent: { contribute_to_aggregates: true } } });
    await expect(scanAndRebuild(table.client, TABLE, { runTimeMs: RUN_MS, segments: 2 })).rejects.toThrow(CorruptItemError);
  });

  it('a partition that comes back after it was finished fails the run instead of being counted twice', async () => {
    const table = new FakeTable();
    seedCrowd(table, 2);
    const inner = table.client;
    const pages = [...Array(2).keys()];
    // Every page repeats the first page of a segmentless Scan: the same users again.
    const client = {
      send: async (command: unknown): Promise<unknown> => {
        const page = (await inner.send(command as never)) as { Items?: unknown[]; LastEvaluatedKey?: unknown };
        return pages.length > 0 && pages.pop() !== undefined ? { Items: page.Items, LastEvaluatedKey: { pk: 'x', sk: 'y' } } : page;
      },
    } as unknown as Parameters<typeof scanAndRebuild>[0];
    await expect(scanAndRebuild(client, TABLE, { runTimeMs: RUN_MS, segments: 1, pageSize: 100 })).rejects.toThrow(CorruptItemError);
  });

  it('a partition key that two segments both return fails the run instead of being judged twice', async () => {
    const table = new FakeTable();
    seedCrowd(table, 4, { brewsEach: 2 });
    // Every segment gets the whole table: the same partition keys come from two segments.
    const client = {
      send: (command: unknown): Promise<unknown> => {
        const input = (command as { input: Record<string, unknown> }).input;
        const whole = Object.fromEntries(Object.entries(input).filter(([name]) => name !== 'Segment' && name !== 'TotalSegments'));
        return table.client.send(new ScanCommand(whole as ScanCommandInput));
      },
    } as unknown as Parameters<typeof scanAndRebuild>[0];
    await expect(scanAndRebuild(client, TABLE, { runTimeMs: RUN_MS, segments: 2, pageSize: 100 })).rejects.toThrow(CorruptItemError);
  });

  it('the Rebuilder refuses a user added twice', () => {
    const rebuilder = new Rebuilder(RUN_MS);
    const user = { userId: '3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718', brews: [], shelfEntries: [], consent: true };
    rebuilder.addUser(user);
    expect(() => {
      rebuilder.addUser(user);
    }).toThrow(RebuildInputError);
  });

  it('refuses a segment count that is not a whole number of at least 1', async () => {
    const table = new FakeTable();
    await expect(scanAndRebuild(table.client, TABLE, { runTimeMs: RUN_MS, segments: 0 })).rejects.toThrow(RangeError);
    await expect(scanAndRebuild(table.client, TABLE, { runTimeMs: RUN_MS, segments: 1.5 })).rejects.toThrow(RangeError);
    await expect(scanAndRebuild(table.client, TABLE, { runTimeMs: RUN_MS, segments: MAX_SCAN_SEGMENTS + 1 })).rejects.toThrow(RangeError);
  });
});

describe('the segment count of the job', () => {
  it('is 4 by default and takes a whole number from 1 to 32 from the environment', () => {
    expect(segmentsFromEnvironment(undefined)).toBe(4);
    expect(segmentsFromEnvironment('')).toBe(4);
    expect(segmentsFromEnvironment('abc')).toBe(4);
    expect(segmentsFromEnvironment('0')).toBe(4);
    expect(segmentsFromEnvironment('33')).toBe(4);
    expect(segmentsFromEnvironment('8')).toBe(8);
    expect(segmentsFromEnvironment('1')).toBe(1);
  });
});
