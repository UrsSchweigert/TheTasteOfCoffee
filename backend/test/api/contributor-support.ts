// Shared set-up of the contributor tests: the contributor store on an in-memory table.
import type { DeletionLogEntry, DeletionLogStore } from '../../src/account/deletion-log.ts';
import { deletionLogBody } from '../../src/account/deletion-log.ts';
import type { ContributorDependencies } from '../../src/api/contributions.ts';
import { ContributionStore } from '../../src/repository/contribution-store.ts';
import { ContributorStore } from '../../src/repository/contributor-store.ts';
import type { ContributorStoreOptions } from '../../src/repository/contributor-store.ts';
import { CuratedTable } from '../repository/curated-table.ts';

export function contributorDeps(
  options: Partial<ContributorStoreOptions> & Pick<ContributorDependencies, 'uploads' | 'deletion'> & { table?: CuratedTable; deletionLog?: DeletionLogStore } = {},
): ContributorDependencies & { table: CuratedTable; logged: DeletionLogEntry[] } {
  const table = options.table ?? new CuratedTable();
  const base = { client: table.client, tableName: 'cupmark-test-main', ...(options.now === undefined ? {} : { now: options.now }) };
  // Without a given log, the entries are kept in memory, checked as the S3 store checks them.
  const logged: DeletionLogEntry[] = [];
  const memory: DeletionLogStore = {
    append: (entry) => {
      logged.push(JSON.parse(deletionLogBody(entry)) as DeletionLogEntry);
      return Promise.resolve();
    },
  };
  return {
    deletionLog: options.deletionLog ?? memory,
    logged,
    store: new ContributorStore({ ...base, ...(options.newCode === undefined ? {} : { newCode: options.newCode }) }),
    submissions: new ContributionStore(base),
    uploads: options.uploads,
    deletion: options.deletion,
    table,
  };
}
