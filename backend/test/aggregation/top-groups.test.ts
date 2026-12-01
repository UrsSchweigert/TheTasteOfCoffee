// The top groups of the rebuild (M4-T13, ADR 0047): hand-computed cases, the
// independent oracle on seeded histories, and the rules of the item set.
import { describe, expect, it } from 'vitest';
import { TOP_MIN_METHOD_RATERS, WEIGHT_DENOMINATOR } from '../../src/aggregation/config.ts';
import { rebuild } from '../../src/aggregation/rebuild/rebuild.ts';
import type { RebuildBrew, TopItem } from '../../src/aggregation/rebuild/types.ts';
import { brew, crowd, entry, input, rated, RUN, T0 } from './rebuild-fixtures.ts';
import { forEachSeed, normalised } from './support/campaign.ts';
import { genTopCrowd, shuffledHistory } from './support/histories.ts';
import { oracle } from './support/oracle.ts';

const L = WEIGHT_DENOMINATOR;

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing value');
  return value;
}

/** `scoresByUser[i]` is the overall (points) of user i+1; each has one v60 cup with ratio 1:16 (dose 150, water 240), 93 degrees, grind 6, 180 s. */
function history(scoresByUser: readonly number[], recipe: (user: number) => Partial<RebuildBrew['brew']['values']['parameters']> = () => ({})) {
  const users = scoresByUser.length;
  const base = crowd(users, { overall: (u) => must(scoresByUser[u - 1]), extra: (u) => ({ parameters: { dose_dg: 150, water_g: 240, water_temp_c: 93, grind_normalised: 6, brew_time_s: 180, ...recipe(u) } }) });
  return input({ ...base });
}

describe('the top group of a method (ADR 0047 points 2 to 5)', () => {
  it('twenty users with scores 10 down to 2: the quarter is five votes, cut at 8, group of six (hand computed)', () => {
    // 20 cups, one per user, each weighs L. Scores 10,10,9,9,8,8,... 2,2,2,2. The quarter of 20 votes is 5 votes:
    // at or above 10 there are 2, at or above 9 there are 4, at or above 8 there are 6 >= 5, so the cut is 8 (half-points 16) and the group has 6 cups.
    const scores = [10, 10, 9, 9, 8, 8, 7, 7, 6, 6, 5, 5, 4, 4, 3, 3, 2, 2, 2, 2];
    const result = rebuild(history(scores));
    expect(result.counts).toMatchObject({ top_items: 1, top_skipped_tie: 0 });
    const top = must(result.tops[0]);
    expect(top).toMatchObject({ bean_id: 'bean1', method: 'v60', run_day: '2026-11-27', weight_denominator: L, raters: 6, cut_overall: 16 });
    expect(top.histograms.water_temp_c).toEqual({ water_temp_c_hot_from_92: 6 * L });
    expect(top.raters_by_part.histograms).toEqual({ ratio: 6, grind_normalised: 6, water_temp_c: 6, brew_time_s: 6 });
  });

  it('is exact at the boundary: with 20 users and exactly a quarter at the cut score, that score is the cut (4 x weight = whole)', () => {
    // 5 users score 10 and 15 score 5: weight at or above 10 is 5L, and 4 x 5L = 20L = whole, so the cut is 10 and the group is 5.
    const result = rebuild(history([...Array.from({ length: 5 }, () => 10), ...Array.from({ length: 15 }, () => 5)]));
    expect(must(result.tops[0])).toMatchObject({ raters: 5, cut_overall: 20 });
  });

  it('one place below a quarter moves the cut down: 4 users at 10 of 20 is under a quarter, so the next score joins', () => {
    const result = rebuild(history([...Array.from({ length: 4 }, () => 10), ...Array.from({ length: 2 }, () => 9), ...Array.from({ length: 14 }, () => 5)]));
    expect(must(result.tops[0])).toMatchObject({ raters: 6, cut_overall: 18 });
  });

  it('never splits a tie: the cups equal to the cut all join, so the group can be above a quarter', () => {
    // 3 at 10, 6 at 9 (the cut: 3 < 5, 9 >= 5), 11 at 4. Group = 9 of 20 = 45 percent, not over half.
    const result = rebuild(history([...Array.from({ length: 3 }, () => 10), ...Array.from({ length: 6 }, () => 9), ...Array.from({ length: 11 }, () => 4)]));
    expect(must(result.tops[0])).toMatchObject({ raters: 9, cut_overall: 18 });
  });

  it('a tie that swallows the quarter writes no item: more than half of the weight at the cut', () => {
    // 11 of 20 gave 9: the group is 11 of 20, over half; the item is not written and the run counts it.
    const result = rebuild(history([...Array.from({ length: 11 }, () => 9), ...Array.from({ length: 9 }, () => 4)]));
    expect(result.tops).toEqual([]);
    expect(result.counts).toMatchObject({ top_items: 0, top_skipped_tie: 1 });
  });

  it('exactly half is still a group (the tie swallows only when the group weighs more than half)', () => {
    const result = rebuild(history([...Array.from({ length: 10 }, () => 9), ...Array.from({ length: 10 }, () => 4)]));
    expect(must(result.tops[0])).toMatchObject({ raters: 10, cut_overall: 18 });
  });

  it('needs TOP_MIN_METHOD_RATERS distinct raters in the method item: 19 write none, 20 write one', () => {
    expect(TOP_MIN_METHOD_RATERS).toBe(20);
    const nineteen = rebuild(history(Array.from({ length: 19 }, (_, i) => 2 + (i % 9))));
    expect(nineteen.tops).toEqual([]);
    expect(nineteen.counts).toMatchObject({ top_items: 0, top_skipped_tie: 0 });
    const twenty = rebuild(history(Array.from({ length: 20 }, (_, i) => 2 + (i % 9))));
    expect(twenty.tops).toHaveLength(1);
  });

  it('counts distinct raters, not cups: 10 users with 2 cups each do not reach 20', () => {
    const base = crowd(10, { perUser: 2, overall: (u) => 2 + (u % 9) });
    expect(rebuild(input({ ...base })).tops).toEqual([]);
  });

  it('a cup keeps its method weight: a user with two cups on one day weighs L/2 each, and the group bucket holds the weights', () => {
    // u1 gives two cups of 10 on one day (weight L/2 each); 19 others score 3. whole = 20L. Weight at 10 is L, a twentieth: cut goes down to 3.
    // With the cut at 3 everything joins; the temperature bucket holds the whole weight 20L. Then the group is 100 percent: a tie, no item.
    const base = crowd(20, { overall: (u) => (u === 1 ? 10 : 3) });
    const extra = brew({ user: 'u1', id: 'u1extra', at: T0 + 20 * 60_000, rating: rated(10), parameters: { dose_dg: 150, water_g: 240, water_temp_c: 93 } });
    const result = rebuild(input({ brews: [...base.brews, extra], shelfEntries: base.shelfEntries }));
    expect(result.tops).toEqual([]);
    expect(result.counts.top_skipped_tie).toBe(1);
  });

  it('a user with two cups on one day: each weighs L/2 in the method item and the group buckets hold exactly L/2 per cup (hand computed)', () => {
    // u1 gives two cups of 10 on one day (one at 93 degrees, one at 95), 4 users give 9 (93 degrees), 15 give 3. Whole = 20 L.
    // The cut is 9 (u1 alone is 1 L; with the four it is 5 L and 4 x 5 L = 20 L reaches a quarter). The group has 5 users.
    const base = crowd(20, { overall: (u) => (u === 1 ? 10 : u <= 5 ? 9 : 3), extra: () => ({ parameters: { dose_dg: 150, water_g: 240, water_temp_c: 93 } }) });
    const second = brew({ user: 'u1', id: 'u1second', at: T0 + 20 * 60_000, rating: rated(10), parameters: { dose_dg: 150, water_g: 240, water_temp_c: 95 } });
    const top = must(rebuild(input({ brews: [...base.brews, second], shelfEntries: base.shelfEntries })).tops[0]);
    expect(top.raters).toBe(5);
    // 93 degrees: 4 other users (4 L) and one cup of u1 (L/2); 95 degrees: the other cup of u1 (L/2).
    expect(top.histograms.water_temp_c).toEqual({ water_temp_c_hot_from_92: 4 * L + L / 2, water_temp_c_hot_from_94: L / 2 });
  });

  it('a cup without a parameter adds to no bucket of it, and each part has its own distinct-rater count', () => {
    const scores = [10, 10, 10, 10, 10, 10, ...Array.from({ length: 14 }, () => 3)];
    // Six users in the group; only users 1 to 4 carry a temperature, all six carry the others.
    const result = rebuild(history(scores, (u) => (u <= 4 ? {} : { water_temp_c: undefined })));
    const top = must(result.tops[0]);
    expect(top.raters).toBe(6);
    expect(top.raters_by_part.histograms.water_temp_c).toBe(4);
    expect(top.histograms.water_temp_c).toEqual({ water_temp_c_hot_from_92: 4 * L });
    expect(top.raters_by_part.histograms.ratio).toBe(6);
  });

  it('stores no user id and nothing beyond the ADR 0047 attributes', () => {
    const result = rebuild(history(Array.from({ length: 20 }, (_, i) => 2 + (i % 9))));
    const top = must(result.tops[0]);
    expect(Object.keys(top).sort()).toEqual(['bean_id', 'cut_overall', 'histograms', 'method', 'raters', 'raters_by_part', 'run_day', 'weight_denominator']);
    expect(JSON.stringify(top)).not.toMatch(/u\d/);
  });

  it('is idempotent and does not depend on the order of the input', () => {
    const base = history(Array.from({ length: 24 }, (_, i) => 2 + ((i * 7) % 9)));
    const first = rebuild(base);
    expect(rebuild(base)).toEqual(first);
    expect(rebuild({ ...base, brews: [...base.brews].reverse(), shelfEntries: [...base.shelfEntries].reverse() }).tops).toEqual(first.tops);
  });

  it('each bean and each method has its own top item, sorted by bean then method', () => {
    const a = crowd(20, { bean: 'beanB', method: 'espresso', overall: (u) => 2 + (u % 9) });
    const b = crowd(20, { bean: 'beanA', method: 'v60', overall: (u) => 2 + (u % 9) });
    const c = crowd(20, { bean: 'beanA', method: 'espresso', overall: (u) => 2 + (u % 9) });
    // The same users on three beans: shelf entries need distinct ids per bean.
    const shelfEntries = [a, b, c].flatMap((part, i) => part.shelfEntries.map((e) => entry({ user: e.userId, id: `e${String(i)}`, bean: e.entry.values.bean_id })));
    const brews = [a, b, c].flatMap((part, i) => part.brews.map((r) => ({ ...r, brew: { ...r.brew, brew_id: `${r.brew.brew_id}p${String(i)}`, values: { ...r.brew.values, shelf_entry_id: `e${String(i)}`, brewed_at: new Date(T0 + (i + 1) * 3_600_000).toISOString() } } })));
    const tops = rebuild(input({ brews, shelfEntries })).tops;
    expect(tops.map((t) => `${t.bean_id}/${t.method}`)).toEqual(['beanA/espresso', 'beanA/v60', 'beanB/espresso']);
  });
});

describe('one user is one vote in the top group (ADR 0047 addendum)', () => {
  const recipe = (temp: number | undefined) => ({ dose_dg: 150, water_g: 240, water_temp_c: temp, grind_normalised: 6, brew_time_s: 180 });

  /** Heavy user "u1": one cup of 10 on each of `days` days, all at 85 degrees. Four single-day users score 10 at 93; the others score 3. */
  function dominated(days: number, tempOfLight: (u: number) => number | undefined = () => 93) {
    const heavy = Array.from({ length: days }, (_, d) => brew({ user: 'u1', id: `h${String(d)}`, at: T0 - d * 86_400_000, rating: rated(10), parameters: recipe(85) }));
    // Enough low scorers that the group (days + 4 votes) is between a quarter and a half of the method, so the cut stays at 10.
    const others = crowd(5 + Math.max(15, days + 4), { overall: (u) => (u <= 5 ? 10 : 3), extra: (u) => ({ parameters: recipe(tempOfLight(u)) }) });
    const rest = others.brews.filter((b) => b.userId !== 'u1');
    const shelf = others.shelfEntries;
    // The heavy user's brews all sit on the shelf entry "e1" of u1.
    return input({ brews: [...heavy, ...rest], shelfEntries: shelf });
  }

  it('one user on 20 days and four single-day users: the group has 5 raters, the heavy user holds exactly one vote and sets no edge', () => {
    const top = must(rebuild(dominated(20)).tops[0]);
    expect(top.raters).toBe(5);
    // 85 degrees is the bucket 85-90 (one vote, L); the four others sit in 92-94 (4 L). Without the cap the heavy user would hold 20 L.
    expect(top.histograms.water_temp_c).toEqual({ water_temp_c_hot_from_85: L, water_temp_c_hot_from_92: 4 * L });
    expect(top.histograms.ratio && Object.values(top.histograms.ratio).reduce((a, b) => a + b, 0)).toBe(5 * L);
    expect(top.raters_by_part.histograms.water_temp_c).toBe(5);
  });

  it('the heavy user does not set an edge of the range: the low edge comes from the four others, not from 85', async () => {
    const { AggregateRepository } = await import('../../src/repository/index.ts');
    const { FakeTable } = await import('../repository/fake-table.ts');
    const { storedTop, BEAN } = await import('../repository/aggregate-fixtures.ts');
    const top = { ...must(rebuild(dominated(20)).tops[0]), bean_id: BEAN, run_day: '2026-11-27' };
    const table = new FakeTable();
    table.put(storedTop(top));
    const repo = new AggregateRepository({ client: table.client, tableName: 't', now: () => new Date('2026-11-27T12:00:00Z') });
    // Quarter of 5 votes is 1.25: the first bucket (85, one vote) reaches 4 x L >= 5 L? no (4 < 5), so low is the 92 edge; the 85 bucket never sets one.
    expect(await repo.readTopRecipes(BEAN, 'v60')).toMatchObject({ kind: 'served', ranges: { water_temp_c: { low: 92, high: 94 } } });
  });

  it('the independent oracle agrees on the capped groups (1, 3, 7, 11 and 20 days)', () => {
    for (const days of [1, 3, 7, 11, 20]) {
      const h = dominated(days);
      expect(rebuild(h).tops, `${String(days)} days`).toEqual(oracle(h).tops);
    }
  });

  it('is the same with 1 day or 20 days: the group item of the heavy user does not grow with the days', () => {
    expect(must(rebuild(dominated(1)).tops[0]).histograms).toEqual(must(rebuild(dominated(20)).tops[0]).histograms);
  });

  it('the cap is exact when a day is split: a user with a day of 1/2 and a day of 1/2 in the group is one vote, and a user with 3 days gets L/3 per day', () => {
    const top = must(rebuild(dominated(3)).tops[0]);
    // 3 cups of weight L each, scaled by L/3L = 1/3: 840 each, all in one bucket: exactly L.
    expect(top.histograms.water_temp_c?.water_temp_c_hot_from_85).toBe(L);
  });

  it('a cup count that does not divide L is rounded down per cup, so the user never passes one vote (7 days)', () => {
    const top = must(rebuild(dominated(7)).tops[0]);
    // floor(2520 x 2520 / 17640) = 360 per cup, 7 cups: 2520.
    expect(top.histograms.water_temp_c?.water_temp_c_hot_from_85).toBe(L);
    const nine = must(rebuild(dominated(9)).tops[0]);
    // floor(2520 x 2520 / 22680) = 280 per cup, 9 cups: 2520.
    expect(nine.histograms.water_temp_c?.water_temp_c_hot_from_85).toBe(L);
    const eleven = must(rebuild(dominated(11)).tops[0]);
    // floor(2520 x 2520 / 27720) = 229 per cup (228.99...), 11 cups: 2519, at most one vote.
    expect(eleven.histograms.water_temp_c?.water_temp_c_hot_from_85).toBe(2519);
  });

  it('the per-part rater rule still holds: a part carried by the heavy user and only 3 others has 4 raters, and the reader withholds it', async () => {
    const { AggregateRepository } = await import('../../src/repository/index.ts');
    const { FakeTable } = await import('../repository/fake-table.ts');
    const { storedTop, BEAN } = await import('../repository/aggregate-fixtures.ts');
    // Users 2 to 4 carry a temperature, user 5 does not; the heavy user does. The group has 5 raters, the temperature part 4.
    const top = { ...must(rebuild(dominated(20, (u) => (u === 5 ? undefined : 93))).tops[0]), bean_id: BEAN, run_day: '2026-11-27' };
    expect(top.raters).toBe(5);
    expect(top.raters_by_part.histograms.water_temp_c).toBe(4);
    expect(top.raters_by_part.histograms.ratio).toBe(5);
    const table = new FakeTable();
    table.put(storedTop(top));
    const repo = new AggregateRepository({ client: table.client, tableName: 't', now: () => new Date('2026-11-27T12:00:00Z') });
    const read = await repo.readTopRecipes(BEAN, 'v60');
    expect(read.kind).toBe('served');
    if (read.kind === 'served') expect(Object.keys(read.ranges).sort()).toEqual(['brew_time_s', 'grind_normalised', 'ratio']);
  });
});

describe('the rebuild agrees with the independent oracle on the top groups', () => {
  it('on seeded crowds of 20 to 40 users, item by item (items, ties skipped and counts)', () => {
    const seen = { items: 0, ties: 0, noItems: 0, parts: new Set<string>() };
    forEachSeed((rng) => {
      const crowdHistory = genTopCrowd(rng);
      const actual = rebuild(crowdHistory);
      const expected = oracle(crowdHistory);
      expect(normalised(actual)).toEqual(normalised(expected));
      expect(normalised(actual).tops).toEqual(expected.tops);
      seen.items += actual.tops.length;
      seen.ties += actual.counts.top_skipped_tie;
      if (actual.tops.length === 0) seen.noItems += 1;
      for (const top of actual.tops) for (const parameter of Object.keys(top.histograms)) seen.parts.add(parameter);
      // Order of the input changes nothing.
      expect(rebuild(shuffledHistory(rng, crowdHistory)).tops).toEqual(actual.tops);
    });
    // Not vacuous: items are built, ties swallow quarters sometimes, some histories have no item, every parameter shows up.
    expect(seen.items).toBeGreaterThan(30);
    expect(seen.ties).toBeGreaterThan(5);
    expect(seen.noItems).toBeGreaterThan(5);
    expect([...seen.parts].sort()).toEqual(['brew_time_s', 'grind_normalised', 'ratio', 'water_temp_c']);
  }, 60_000);

  it('is run on the same clock input: the stamp is the run day', () => {
    const tops: readonly TopItem[] = rebuild(history(Array.from({ length: 20 }, (_, i) => 2 + (i % 9)))).tops;
    expect(tops.every((t) => t.run_day === new Date(RUN).toISOString().slice(0, 10))).toBe(true);
  });
});
