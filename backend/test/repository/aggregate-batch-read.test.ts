// `AggregateRepository.readAggregates` (the batch variant of readAggregate for GET /shelf_community) on an in-memory table:
// the same rules per bean as readAggregate, in one BatchGetItem of the beans and their all-methods items.
import { describe, expect, it } from 'vitest';
import { MAX_AGE_DAYS, MIN_RATERS } from '../../src/aggregation/config.ts';
import { AggregateRepository, BatchReadUnavailableError } from '../../src/repository/index.ts';
import { BEAN, DAY, OTHER_BEAN, RUN_MS, aggItem, beanItem, storedAggregate, ulid } from './aggregate-fixtures.ts';
import { FakeTable } from './fake-table.ts';

const NOW = new Date(RUN_MS);
const day = (offset: number): string => new Date(RUN_MS + offset * DAY).toISOString().slice(0, 10);

function setup(): { table: FakeTable; repo: AggregateRepository } {
  const table = new FakeTable();
  const repo = new AggregateRepository({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(NOW), sleep: () => Promise.resolve() });
  return { table, repo };
}

/** A bean with an all-methods item of `raters` raters. */
function seed(table: FakeTable, beanId: string, raters: number | undefined, status = 'verified', runDay?: string): void {
  table.put({ ...beanItem(beanId), status });
  if (raters !== undefined) table.put(storedAggregate(aggItem({ bean: beanId, raters, ...(runDay === undefined ? {} : { runDay }) })));
}

describe('readAggregates: the rules of readAggregate per bean', () => {
  it('no item and one rater short are not enough (nothing else), the minimum is served with the overall, raters and verified', async () => {
    const { table, repo } = setup();
    seed(table, ulid(10), undefined);
    seed(table, ulid(11), MIN_RATERS - 1);
    seed(table, ulid(12), MIN_RATERS, 'unverified');
    seed(table, ulid(13), MIN_RATERS + 4);
    const reads = await repo.readAggregates([ulid(10), ulid(11), ulid(12), ulid(13)]);
    expect(reads.get(ulid(10))).toEqual({ kind: 'not_enough_raters' });
    expect(reads.get(ulid(11))).toEqual({ kind: 'not_enough_raters' });
    const three = reads.get(ulid(12));
    expect(three).toMatchObject({ kind: 'served', verified: false });
    expect(three?.kind === 'served' && three.aggregate.raters).toBe(MIN_RATERS);
    expect(three?.kind === 'served' && three.aggregate.criteria.overall.mean_tenths).toBe(40);
    expect(reads.get(ulid(13))).toMatchObject({ kind: 'served', verified: true });
  });

  it('the same answer as readAggregate for every state', async () => {
    const { table, repo } = setup();
    seed(table, ulid(20), MIN_RATERS);
    seed(table, ulid(21), MIN_RATERS - 1);
    seed(table, ulid(22), MIN_RATERS, 'verified', day(-MAX_AGE_DAYS - 1));
    seed(table, ulid(23), undefined);
    const beans = [ulid(20), ulid(21), ulid(22), ulid(23)];
    const reads = await repo.readAggregates(beans);
    for (const bean of beans) {
      const single = await repo.readAggregate(bean);
      const batched = reads.get(bean);
      expect(batched?.kind).toBe(single.kind);
      if (single.kind === 'served' && batched?.kind === 'served') expect(batched.aggregate).toEqual(single.aggregate);
    }
  });

  it('too old is not_available; the threshold comes first, so an old item below MIN_RATERS raters is not_enough_raters', async () => {
    const { table, repo } = setup();
    seed(table, ulid(30), MIN_RATERS, 'verified', day(-MAX_AGE_DAYS - 1));
    seed(table, ulid(31), MIN_RATERS - 1, 'verified', day(-MAX_AGE_DAYS - 1));
    const reads = await repo.readAggregates([ulid(30), ulid(31)]);
    expect(reads.get(ulid(30))).toEqual({ kind: 'not_available' });
    expect(reads.get(ulid(31))).toEqual({ kind: 'not_enough_raters' });
  });

  it('a bean that is missing, rejected or only a draft is no_bean, whatever its aggregate holds', async () => {
    const { table, repo } = setup();
    seed(table, ulid(40), MIN_RATERS, 'rejected');
    seed(table, ulid(41), MIN_RATERS, 'draft');
    table.put(storedAggregate(aggItem({ bean: ulid(42), raters: 9 })));
    const reads = await repo.readAggregates([ulid(40), ulid(41), ulid(42)]);
    for (const bean of [ulid(40), ulid(41), ulid(42)]) expect(reads.get(bean)).toEqual({ kind: 'no_bean' });
  });

  it('a hidden or blocked bean is not_available (as readAggregate), but one below MIN_RATERS raters stays not_enough_raters', async () => {
    const { table, repo } = setup();
    seed(table, ulid(50), MIN_RATERS);
    seed(table, ulid(51), MIN_RATERS - 1);
    table.put({ pk: 'MODERATED_BEANS', sk: ulid(50), state: 'hidden' });
    table.put({ pk: 'MODERATED_BEANS', sk: ulid(51), state: 'blocked' });
    const reads = await repo.readAggregates([ulid(50), ulid(51)]);
    expect(reads.get(ulid(50))).toEqual({ kind: 'not_available' });
    expect(reads.get(ulid(51))).toEqual({ kind: 'not_enough_raters' });
    expect((await repo.readAggregate(ulid(50))).kind).toBe('not_available');
  });

  it('a part below MIN_RATERS raters is absent in the served figures, and the rest stays', async () => {
    const { table, repo } = setup();
    table.put({ ...beanItem(BEAN), status: 'verified' });
    table.put(
      storedAggregate(
        aggItem({
          raters: 6,
          over: { buy_again: { yes: 2520, no: 2520 }, notes: { berry: 2520 }, raters_by_part: { buy_again: MIN_RATERS - 1, notes: MIN_RATERS, intensities: {}, histograms: {} } },
        }),
      ),
    );
    const read = (await repo.readAggregates([BEAN])).get(BEAN);
    expect(read?.kind).toBe('served');
    if (read?.kind !== 'served') return;
    expect(read.aggregate.buy_again_yes_percent).toBeUndefined();
    expect(Object.keys(read.aggregate.notes ?? {})).toEqual(['berry']);
  });
});

describe('readAggregates: one batch, retries, limits', () => {
  it('50 beans are one BatchGetItem of 100 keys (the beans and their items), plus one for the moderation check of the served ones', async () => {
    const { table, repo } = setup();
    const beans = Array.from({ length: 50 }, (_, n) => ulid(100 + n));
    for (const bean of beans) seed(table, bean, MIN_RATERS);
    const reads = await repo.readAggregates(beans);
    expect(reads.size).toBe(50);
    expect(table.batchGets).toEqual([100, 50]);
    expect(table.getCalls).toBe(0);
  });

  it('a repeated bean is read once; no beans read nothing; more than 50 is refused', async () => {
    const { table, repo } = setup();
    seed(table, BEAN, MIN_RATERS);
    expect((await repo.readAggregates([BEAN, BEAN, BEAN])).size).toBe(1);
    expect(table.batchGets[0]).toBe(2);
    table.batchGets.length = 0;
    expect((await repo.readAggregates([])).size).toBe(0);
    expect(table.batchGets).toEqual([]);
    await expect(repo.readAggregates(Array.from({ length: 51 }, (_, n) => ulid(200 + n)))).rejects.toThrow(RangeError);
  });

  it('keys left unprocessed are asked again, and the answer is complete', async () => {
    const { table, repo } = setup();
    seed(table, BEAN, MIN_RATERS);
    seed(table, OTHER_BEAN, MIN_RATERS);
    table.leaveUnprocessedGets = 2;
    const reads = await repo.readAggregates([BEAN, OTHER_BEAN]);
    expect(reads.get(BEAN)?.kind).toBe('served');
    expect(reads.get(OTHER_BEAN)?.kind).toBe('served');
    expect(table.batchGets.length).toBeGreaterThan(3);
  });

  it('keys that are never processed fail the read (nothing is answered from a partial read)', async () => {
    const { table, repo } = setup();
    seed(table, BEAN, MIN_RATERS);
    table.neverProcessGets = true;
    await expect(repo.readAggregates([BEAN])).rejects.toThrow(BatchReadUnavailableError);
  });

  it('a stored aggregate under the wrong key is corrupt, not served', async () => {
    const { table, repo } = setup();
    table.put({ ...beanItem(BEAN), status: 'verified' });
    table.put({ ...storedAggregate(aggItem({ bean: OTHER_BEAN, raters: MIN_RATERS })), pk: `BEAN#${BEAN}` });
    await expect(repo.readAggregates([BEAN])).rejects.toThrow();
  });
});
