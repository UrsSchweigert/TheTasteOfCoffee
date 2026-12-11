// The look candidates are seeded in groups (M7-T162 review): 300 lots in rounds of 16 written together, the lots in their order,
// one failing lot left out without dropping the others, and never more lots seeded than the limit asks for. Plain values, no
// CoffeeDB and no AWS.
import { describe, expect, it } from 'vitest';
import { SEED_GROUP_SIZE, seedInGroups } from '../../src/coffeedb/daily.ts';

class AccessDeniedException extends Error {
  override name = 'AccessDeniedException';
}

describe('seedInGroups (M7-T162 review)', () => {
  it('seeds 300 lots in groups of 16 at most at a time, and keeps their order', async () => {
    const lots = Array.from({ length: 300 }, (_, i) => 'lot' + String(i));
    let running = 0;
    let most = 0;
    let calls = 0;
    const result = await seedInGroups(lots, 300, () => {
      calls += 1;
      running += 1;
      most = Math.max(most, running);
      return new Promise((resolve) => setTimeout(resolve, 1)).then(() => {
        running -= 1;
        return true;
      });
    });
    expect(result.written).toStrictEqual(lots);
    expect(result.error).toBeUndefined();
    expect(calls).toBe(300);
    expect(SEED_GROUP_SIZE).toBe(16);
    expect(most).toBe(SEED_GROUP_SIZE);
  });

  it('one failing lot does not drop the others; the error is named, not worded', async () => {
    const lots = ['a', 'b', 'c', 'd', 'e'];
    const result = await seedInGroups(lots, 5, (lot) => (lot === 'c' ? Promise.reject(new AccessDeniedException('secret text of the failure')) : Promise.resolve(true)));
    expect(result.written).toStrictEqual(['a', 'b', 'd', 'e']);
    expect(result.error).toBe('AccessDeniedException');
    expect(JSON.stringify(result)).not.toContain('secret text');
  });

  it('a lot the source does not write is left out and the limit is filled by the next ones', async () => {
    const lots = ['a', 'b', 'c', 'd', 'e', 'f'];
    const result = await seedInGroups(lots, 3, (lot) => Promise.resolve(lot !== 'b'));
    expect(result.written).toStrictEqual(['a', 'c', 'd']);
    expect(result.error).toBeUndefined();
  });

  it('seeds no more lots than the limit asks for, even inside one group', async () => {
    const lots = Array.from({ length: 50 }, (_, i) => i);
    let calls = 0;
    const result = await seedInGroups(lots, 10, () => {
      calls += 1;
      return Promise.resolve(true);
    });
    expect(result.written).toStrictEqual(lots.slice(0, 10));
    expect(calls).toBe(10);
  });
});
