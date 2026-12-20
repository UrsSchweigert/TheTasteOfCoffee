// `Repository.shelfCommunityScope`, what GET /shelf_community reads of the caller's own partition: the distinct current
// beans in shelf order (at most 50) and, on request, the beans with a rated brew (give-to-get), on an in-memory table that evaluates
// filters.
import { describe, expect, it } from 'vitest';
import { BrewInputSchema } from '../../src/generated/contract.ts';
import type { BrewInput, ShelfEntryInput } from '../../src/generated/contract.ts';
import { Repository, SHELF_COMMUNITY_LIMIT } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { validBrewInput } from '../fixtures.ts';
import { ConditionTable } from './condition-table.ts';

const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const BOB = verifiedUserId('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d');
const NOW = new Date('2026-11-25T12:00:00.000Z');
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const bean = (n: number): string => `01JDQ8Z6V3W4X5Y6Z7A8B9C${[Math.floor(n / 1024) % 32, Math.floor(n / 32) % 32, n % 32].map((d) => CROCKFORD.charAt(d)).join('')}`;

function setup(): { repo: Repository; table: ConditionTable; shelf: (user: typeof ALICE, beanId: string, extra?: Partial<ShelfEntryInput>) => Promise<string>; brew: (user: typeof ALICE, entry: string, rated: boolean) => Promise<void> } {
  const table = new ConditionTable();
  for (let n = 0; n < 80; n += 1) table.put({ pk: `BEAN#${bean(n)}`, sk: 'META', beanId: bean(n), status: 'verified' });
  let counter = 0;
  const repo = new Repository({
    client: table.client,
    tableName: 'cupmark-test-main',
    now: () => new Date(NOW),
    newId: () => `01JDQ8Z6V3W4X5Y6Z7A8B9${String(1000 + counter++).slice(-4)}`.slice(0, 26),
    sleep: () => Promise.resolve(),
  });
  let minute = 0;
  return {
    repo,
    table,
    shelf: async (user, beanId, extra = {}) =>
      (await repo.createShelfEntry(user, { vocabulary_version: 1, bean_id: beanId, purchase_date: '2026-11-20', ...extra })).shelf_entry_id,
    brew: async (user, entry, rated) => {
      const { rating, ...rest } = validBrewInput();
      minute += 1;
      const input: BrewInput = BrewInputSchema.parse({ ...rest, shelf_entry_id: entry, brewed_at: `2026-11-25T07:${String(minute % 60).padStart(2, '0')}:00.000Z`, ...(rated ? { rating } : {}) });
      await repo.createBrew(user, input);
    },
  };
}

describe('the current beans in shelf order', () => {
  it('orders by position (an entry without one last), then creation order, and leaves finished bags out', async () => {
    const { repo, shelf } = setup();
    await shelf(ALICE, bean(1));
    await shelf(ALICE, bean(2), { position: 1 });
    await shelf(ALICE, bean(3), { position: 0 });
    await shelf(ALICE, bean(4), { finished: true });
    await shelf(ALICE, bean(5));
    expect((await repo.shelfCommunityScope(ALICE, { withRated: false })).beanIds).toEqual([bean(3), bean(2), bean(1), bean(5)]);
  });

  it('answers a bean on two bags once, at its first place', async () => {
    const { repo, shelf } = setup();
    await shelf(ALICE, bean(1));
    await shelf(ALICE, bean(2));
    await shelf(ALICE, bean(1));
    expect((await repo.shelfCommunityScope(ALICE, { withRated: false })).beanIds).toEqual([bean(1), bean(2)]);
  });

  it('a bean whose only bag is finished is not listed; one with a finished and a current bag is', async () => {
    const { repo, shelf } = setup();
    await shelf(ALICE, bean(1), { finished: true });
    await shelf(ALICE, bean(2), { finished: true });
    await shelf(ALICE, bean(2));
    expect((await repo.shelfCommunityScope(ALICE, { withRated: false })).beanIds).toEqual([bean(2)]);
  });

  it('51 beans give 50 (the first 50 in shelf order)', async () => {
    const { repo, shelf } = setup();
    for (let n = 0; n < 51; n += 1) await shelf(ALICE, bean(n));
    const { beanIds } = await repo.shelfCommunityScope(ALICE, { withRated: false });
    expect(SHELF_COMMUNITY_LIMIT).toBe(50);
    expect(beanIds).toHaveLength(50);
    expect(beanIds[0]).toBe(bean(0));
    expect(beanIds).not.toContain(bean(50));
  });

  it("never reads another user's shelf", async () => {
    const { repo, shelf } = setup();
    await shelf(ALICE, bean(1));
    await shelf(BOB, bean(2));
    expect((await repo.shelfCommunityScope(ALICE, { withRated: false })).beanIds).toEqual([bean(1)]);
    expect((await repo.shelfCommunityScope(BOB, { withRated: false })).beanIds).toEqual([bean(2)]);
  });

  it('asks for the rated beans only when told to', async () => {
    const { repo, shelf } = setup();
    await shelf(ALICE, bean(1));
    expect((await repo.shelfCommunityScope(ALICE, { withRated: false })).ratedBeanIds).toBeUndefined();
    expect((await repo.shelfCommunityScope(ALICE, { withRated: true })).ratedBeanIds).toEqual(new Set());
  });
});

describe('the beans with a rated brew (the rule of hasRatedBrewOfBean)', () => {
  it('a rated brew counts, an unrated one does not, and the brew follows its shelf entry', async () => {
    const { repo, shelf, brew } = setup();
    const rated = await shelf(ALICE, bean(1));
    const unrated = await shelf(ALICE, bean(2));
    await shelf(ALICE, bean(3));
    await brew(ALICE, rated, true);
    await brew(ALICE, unrated, false);
    const scope = await repo.shelfCommunityScope(ALICE, { withRated: true });
    expect(scope.beanIds).toEqual([bean(1), bean(2), bean(3)]);
    expect(scope.ratedBeanIds).toEqual(new Set([bean(1)]));
    for (const beanId of scope.beanIds) expect(await repo.hasRatedBrewOfBean(ALICE, beanId)).toBe(scope.ratedBeanIds?.has(beanId));
  });

  it('a rated brew on a finished bag still counts for its bean; a moved bag takes its brews along', async () => {
    const { repo, shelf, brew } = setup();
    const finished = await shelf(ALICE, bean(1), { finished: true });
    const current = await shelf(ALICE, bean(1));
    const moving = await shelf(ALICE, bean(2));
    await brew(ALICE, finished, true);
    await brew(ALICE, moving, true);
    await repo.replaceShelfEntry(ALICE, moving, { vocabulary_version: 1, bean_id: bean(3), purchase_date: '2026-11-20' });
    expect(current).not.toBe(finished);
    const scope = await repo.shelfCommunityScope(ALICE, { withRated: true });
    expect(scope.ratedBeanIds).toEqual(new Set([bean(1), bean(3)]));
  });

  it('a removed brew counts nowhere', async () => {
    const { repo, shelf, brew } = setup();
    const entry = await shelf(ALICE, bean(1));
    await brew(ALICE, entry, true);
    const [first] = (await repo.listBrews(ALICE)).items;
    if (first === undefined) throw new Error('no brew');
    await repo.deleteBrew(ALICE, first.brew_id);
    expect((await repo.shelfCommunityScope(ALICE, { withRated: true })).ratedBeanIds).toEqual(new Set());
  });

  it("another user's rated brews do not unlock the caller's bean", async () => {
    const { repo, shelf, brew } = setup();
    await shelf(ALICE, bean(1));
    await brew(BOB, await shelf(BOB, bean(1)), true);
    expect((await repo.shelfCommunityScope(ALICE, { withRated: true })).ratedBeanIds).toEqual(new Set());
  });
});
