// A test run must leave nothing in the system temporary folder (test/global-setup.ts).
// A second Vitest run, with its own empty TMPDIR and a test that fails after synthesising,
// shows it; removing the global setup from vitest.config.ts makes this fail.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INFRA_DIR } from './helpers.ts';

describe('temporary folders', () => {
  it('are all removed after a run, also when a test fails', { timeout: 120_000 }, () => {
    const empty = mkdtempSync(join(realpathSync(tmpdir()), 'leftovers-'));
    try {
      const run = spawnSync(
        process.execPath,
        [join(INFRA_DIR, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'test/leftovers/vitest.config.ts'],
        { cwd: INFRA_DIR, env: { ...process.env, TMPDIR: empty, NO_COLOR: '1' }, encoding: 'utf8' },
      );
      const output = `${run.stdout}${run.stderr}`;
      expect(run.status, output).toBe(1);

      // The fixture really synthesised, and inside the TMPDIR it was given.
      const found = /deliberate failure; synthesised into (\[[^\]]*\])/.exec(output)?.[1];
      expect(found, output).toBeDefined();
      const outdirs = JSON.parse(found ?? '[]') as string[];
      expect(outdirs).toHaveLength(2);
      for (const outdir of outdirs) expect(outdir.startsWith(`${empty}${sep}`), outdir).toBe(true);

      expect(readdirSync(empty)).toEqual([]);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
