// Vitest global setup: one temporary folder per test run, removed when the run ends.
//
// `new App()` without `outdir` (testApp, githubOidcApp, any test) makes a `cdk.out??????`
// folder in the system temporary folder, with a copy of the backend bundle in it, and
// nothing removes it. Pointing TMPDIR into the run's folder before the workers start
// covers every such app, also ones added later. test/leftovers.test.ts checks this.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default function setup(): () => void {
  const before = process.env.TMPDIR;
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'cupmark-infra-tests-'));
  process.env.TMPDIR = root;

  const remove = (): void => {
    rmSync(root, { recursive: true, force: true });
  };
  // Backstop for a run that exits without calling the teardown.
  process.once('exit', remove);

  return () => {
    process.off('exit', remove);
    remove();
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
  };
}
