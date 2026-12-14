// The AWS SDK is inside the bundles (M19-T26, ADR 0099): production runs the
// versions pinned in package.json, the ones the tests ran against. Builds every
// handler in memory with the settings of scripts/build.ts.
import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import { build } from 'esbuild';
import { beforeAll, describe, expect, it } from 'vitest';
import { BACKEND_DIR } from '../../scripts/codegen/paths.ts';
import { bundleOptions, handlerFiles } from '../../scripts/bundle-options.ts';

interface Bundle {
  readonly name: string;
  readonly bytes: number;
  readonly inputs: readonly string[];
  readonly externalImports: readonly string[];
}

const pkg = JSON.parse(readFileSync(join(BACKEND_DIR, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
const sdkPackages = Object.entries(pkg.dependencies).filter(([name]) => name.startsWith('@aws-sdk/'));

let bundles: Bundle[] = [];

beforeAll(async () => {
  bundles = await Promise.all(
    handlerFiles().map(async (file): Promise<Bundle> => {
      const result = await build({ ...bundleOptions(file, join(BACKEND_DIR, 'dist-test', file)), write: false, metafile: true, sourcemap: false });
      const output = Object.values(result.metafile.outputs)[0];
      return {
        name: file,
        bytes: output?.bytes ?? 0,
        inputs: Object.keys(result.metafile.inputs),
        externalImports: Object.values(result.metafile.outputs).flatMap((o) => o.imports.filter((i) => i.external === true).map((i) => i.path)),
      };
    }),
  );
}, 300_000);

describe('the AWS SDK in the bundles', () => {
  it('has at least one SDK package in package.json to check', () => {
    expect(sdkPackages.length).toBeGreaterThanOrEqual(7);
  });

  it.each(sdkPackages.map(([name]) => name))('%s is bundled into at least one handler', (name) => {
    expect(bundles.some((b) => b.inputs.some((input) => input.includes(`node_modules/${name}/`)))).toBe(true);
  });

  it('every SDK package is pinned to an exact version, and they are all the same version', () => {
    for (const [name, version] of sdkPackages) expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
    expect(new Set(sdkPackages.map(([, version]) => version)).size).toBe(1);
  });

  it('no bundle imports an SDK package at run time: nothing comes from the Lambda runtime', () => {
    for (const bundle of bundles) {
      expect(bundle.externalImports.filter((path) => path.startsWith('@aws-sdk/') || path.startsWith('@smithy/')), bundle.name).toEqual([]);
    }
  });

  it('the only external package is sharp, in the pictures bundle', () => {
    const external = new Set(bundles.flatMap((b) => b.externalImports).filter((path) => !path.startsWith('node:') && !builtinModules.includes(path)));
    expect([...external]).toEqual(['sharp']);
  });

  it('the bundles stay small: the largest is under 2.5 MB, the nightly job under 1.2 MB', () => {
    const largest = Math.max(...bundles.map((b) => b.bytes));
    expect(largest).toBeLessThan(2_500_000);
    expect(bundles.find((b) => b.name === 'nightly-aggregates.ts')?.bytes ?? Number.POSITIVE_INFINITY).toBeLessThan(1_200_000);
  });
});
