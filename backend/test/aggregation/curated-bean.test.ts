// The nightly rebuild takes community numbers and rankings from the bean's operator attributes only; a bean with a
// published curated entry changes nothing in it (M8-T8; ADR 0069 point 2: "Community numbers and rankings keep reading
// only operator_attributes").
import { describe, expect, it } from 'vitest';
import { MIN_RATERS } from '../../src/aggregation/config.ts';
import { AggregateRepository } from '../../src/repository/index.ts';
import { BEAN, RUN_DAY, beanItem, runNight, seedCrowd } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';
import type { Item } from '../repository/fake-table.ts';

function night(bean: Item): Promise<{ stored: string[]; repeated: { written: number; deleted: number } }> {
  const table = new FakeTable();
  seedCrowd(table, MIN_RATERS);
  table.put(bean);
  const repo = new AggregateRepository({ client: table.client, tableName: 'cupmark-test-main', sleep: () => Promise.resolve(), now: () => new Date(`${RUN_DAY}T12:00:00Z`) });
  return runNight(repo).then(async () => {
    const stored = [...table.items.values()].filter((item) => !String(item.pk).startsWith('USER#') && item.type !== 'BEAN').map((item) => JSON.stringify(item));
    // A second run on the same day with the same input changes nothing.
    const again = await runNight(repo);
    return { stored: stored.sort(), repeated: { written: again.written, deleted: again.deleted } };
  });
}

describe('the nightly rebuild with a curated bean', () => {
  const verified = { ...beanItem(BEAN), status: 'verified', operatorAttributes: { process: 'washed', roast_level: 'light' } };

  it('writes the same aggregates and rankings for a bean with a published curated group as without it', async () => {
    const plain = await night(verified);
    const curated = await night({ ...verified, curated: { name: 'Ethiopia Guji', makerId: '01JEM00000000000000000000X', maker: 'Maker X', revision: 3 } });
    expect(curated.stored).toEqual(plain.stored);
    expect(curated.stored.length).toBeGreaterThan(0);
  });

  it('ranks by operator attributes, not by anything in the curated group, and is idempotent', async () => {
    const curated = await night({ ...verified, curated: { name: 'washed light', makerId: '01JEM00000000000000000000X', maker: 'natural', revision: 2 } });
    expect(curated.stored.some((line) => line.includes('PROCESS#washed'))).toBe(true);
    expect(curated.stored.some((line) => line.includes('PROCESS#natural'))).toBe(false);
    expect(curated.repeated).toEqual({ written: 0, deleted: 0 });
  });
});
