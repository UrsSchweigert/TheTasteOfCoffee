// The nightly rebuild end to end for machine brews (M9-T3, ADR 0071): scan of
// stored brews with the wheels, the written `AGG#` and `AGG#TOP#` items, the
// read path, and idempotence. In-memory table; nothing reaches AWS.
import { describe, expect, it } from 'vitest';
import { AggregateRepository, aggregateMethodKey, aggregateTopKey } from '../../src/repository/index.ts';
import { BEAN, BREWED_MS, RUN_DAY, RUN_MS, beanItem, brewItem, profileItem, runNight, shelfItem, sub, ulid } from './aggregate-fixtures.ts';
import { FakeTable } from './fake-table.ts';
import type { Item } from './fake-table.ts';

const NOW = new Date(`${RUN_DAY}T12:00:00Z`);
const repoOf = (table: FakeTable): AggregateRepository => new AggregateRepository({ client: table.client, tableName: 'cupmark-test-main', sleep: () => Promise.resolve(), now: () => NOW });

/** A stored v7 brew of a machine method: beans scale scores, wheels, no grams. */
function machineBrew(user: string, n: number, entryId: string, overall: number, parameters: Record<string, unknown>): Item {
  const base = brewItem(user, ulid(3000 + n), entryId, BEAN, BREWED_MS);
  const values = base.values as { rating: { scores: Record<string, number> } };
  const scores = Object.fromEntries(Object.keys(values.rating.scores).map((c, i) => [c, c === 'overall' ? overall : i % 2 === 0 ? 3 : 4]));
  return { ...base, values: { ...values, vocabulary_version: 7, parameters, rating: { scores } } };
}

function seed(users: number, wheels: (n: number) => Record<string, unknown>, overall: (n: number) => number = () => 4): FakeTable {
  const table = new FakeTable();
  for (let n = 1; n <= users; n += 1) {
    const user = sub(n);
    const entryId = ulid(1000 + n);
    table.put(profileItem(user, true));
    table.put(shelfItem(user, entryId, BEAN));
    table.put(machineBrew(user, n, entryId, overall(n), { method: 'pod_machine', ...wheels(n) }));
  }
  table.put(beanItem(BEAN));
  return table;
}

describe('the nightly rebuild of machine brews, stored and read', () => {
  it('writes the step counts under machine_strength_<id> and machine_amount_<id>, and no user id', async () => {
    const table = seed(5, (n) => ({ machine_strength: n <= 3 ? 'strong' : 'mild', machine_amount: 'coffee' }));
    await runNight(repoOf(table));
    const key = aggregateMethodKey(BEAN, 'pod_machine');
    const stored = table.get(key.pk, key.sk) as unknown as { histograms: Record<string, Record<string, number>> };
    expect(stored.histograms).toEqual({
      machine_strength: { machine_strength_mild: 2 * 2520, machine_strength_strong: 3 * 2520 },
      machine_amount: { machine_amount_coffee: 5 * 2520 },
    });
    const written = [...table.items.values()].filter((item) => item.type === 'AGGREGATE' || item.type === 'RANKING');
    expect(written.length).toBeGreaterThan(0);
    expect(JSON.stringify(written)).not.toContain('00000000-0000-4000');
  });

  it('is idempotent: a second run on the same day with the same input writes nothing', async () => {
    const table = seed(5, () => ({ machine_strength: 'medium', machine_amount: 'long' }));
    const repo = repoOf(table);
    await runNight(repo);
    const snapshot = JSON.stringify([...table.items.entries()].sort());
    const writes = table.writes.length;
    const second = await runNight(repo, RUN_MS + 3_600_000);
    expect([second.written, second.deleted]).toEqual([0, 0]);
    expect(table.writes.length).toBe(writes);
    expect(JSON.stringify([...table.items.entries()].sort())).toBe(snapshot);
  });

  it('the top item of 20 users serves the most chosen steps through the read path: 5 raters of a wheel serve it, 2 do not', async () => {
    // Users 1 to 6 score 5 (the top group of six); 1 to 5 chose a strength, only 1 and 2 an amount.
    const table = seed(20, (n) => ({ ...(n <= 5 ? { machine_strength: n <= 3 ? 'strong' : 'extra_strong' } : {}), ...(n <= 2 ? { machine_amount: 'long' } : {}) }), (n) => (n <= 6 ? 5 : 2));
    const repo = repoOf(table);
    await runNight(repo);
    const top = aggregateTopKey(BEAN, 'pod_machine');
    expect(table.get(top.pk, top.sk)).toBeDefined();
    expect(await repo.readTopRecipes(BEAN, 'pod_machine')).toEqual({ kind: 'served', ranges: {}, steps: { machine_strength: 'strong' } });
    // A method that is not a machine method has no top item.
    expect(await repo.readTopRecipes(BEAN, 'v60')).toEqual({ kind: 'not_enough_raters' });
  });
});
