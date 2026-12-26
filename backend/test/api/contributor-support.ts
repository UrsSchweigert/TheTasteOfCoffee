// Shared set-up of the contributor tests: the contributor store on an in-memory table.
import { ContributorStore } from '../../src/repository/contributor-store.ts';
import type { ContributorStoreOptions } from '../../src/repository/contributor-store.ts';
import { CuratedTable } from '../repository/curated-table.ts';

export function contributorDeps(options: Partial<ContributorStoreOptions> & { table?: CuratedTable } = {}): { store: ContributorStore; table: CuratedTable } {
  const table = options.table ?? new CuratedTable();
  return { store: new ContributorStore({ client: table.client, tableName: 'cupmark-test-main', ...options }), table };
}
