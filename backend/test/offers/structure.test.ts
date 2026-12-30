// Offers never reach a rating or a ranking (ADR 0081 point e, ADR 0121): no
// aggregate, ranking, rebuild or search module imports the deals modules, those
// of the bags included (all under offers/ or named awin).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));
const INDEPENDENT = /(?:^|\/)(?:aggregation\/|shelf-stats\/|handlers\/nightly|repository\/(?:aggregate|ranking|existing-aggregates|scan|curated-browse|coffee-directory)|api\/(?:community|rankings|top-recipes|shelf-community|curated-find|routes\/community))/;
const DEALS = /from '[^']*(?:\/offers\/|\/offers\.ts|awin|routes\/offers)[^']*'/;

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));

describe('the deals stay apart', () => {
  const independent = files.filter((file) => INDEPENDENT.test(relative(SRC, join(SRC, file))));

  it('looks at the aggregate, ranking, rebuild and search modules', () => {
    for (const part of ['aggregation/', 'handlers/nightly-aggregates.ts', 'repository/aggregate-repository.ts', 'repository/ranking-read.ts', 'api/rankings.ts', 'repository/curated-browse.ts']) {
      expect(independent.some((file) => file.startsWith(part))).toBe(true);
    }
  });

  it('none of them imports a deals module', () => {
    expect(independent.filter((file) => DEALS.test(readFileSync(join(SRC, file), 'utf8')))).toEqual([]);
  });

  it('the pattern does find the imports of the deals modules', () => {
    expect(DEALS.test(readFileSync(join(SRC, 'api/offers.ts'), 'utf8'))).toBe(true);
  });
});
