// Shared set-up of the contributor tests: the contributor store on an in-memory table.
import type { ContributorDependencies } from '../../src/api/contributions.ts';
import { ContributionStore } from '../../src/repository/contribution-store.ts';
import { ContributorStore } from '../../src/repository/contributor-store.ts';
import type { ContributorStoreOptions } from '../../src/repository/contributor-store.ts';
import { CuratedTable } from '../repository/curated-table.ts';

export function contributorDeps(
  options: Partial<ContributorStoreOptions> & Pick<ContributorDependencies, 'uploads' | 'deletion'> & { table?: CuratedTable } = {},
): ContributorDependencies & { table: CuratedTable } {
  const table = options.table ?? new CuratedTable();
  const base = { client: table.client, tableName: 'cupmark-test-main', ...(options.now === undefined ? {} : { now: options.now }) };
  return {
    store: new ContributorStore({ ...base, ...(options.newCode === undefined ? {} : { newCode: options.newCode }) }),
    submissions: new ContributionStore(base),
    uploads: options.uploads,
    deletion: options.deletion,
    table,
  };
}
