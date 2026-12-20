// Helper for test/iam-from-code.test.ts (M19-T30) and the key prefixes of test/admin-leading-keys.test.ts (M19-T31): which AWS SDK commands can a Lambda handler reach?
//
// The handler is bundled with esbuild (the backend's own, as in backend/scripts/build.ts but not minified and
// not written) and the metafile says which source files of backend/src survive tree-shaking into that bundle.
// Every `XCommand` identifier those files mention (a command class is only ever used as `new XCommand(...)`) is a
// command the handler can reach. The unit is the source file, so a file that holds the code of several handlers'
// shared helpers counts for every handler that imports it: the scan can only over-approximate, never miss.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_DIR = fileURLToPath(new URL('../../backend/', import.meta.url));
const requireFromBackend = createRequire(join(BACKEND_DIR, 'package.json'));

interface Metafile {
  readonly outputs: Record<string, { readonly inputs: Record<string, { readonly bytesInOutput: number }> }>;
}
interface Esbuild {
  build: (options: Record<string, unknown>) => Promise<{ metafile: Metafile }>;
}

/** The source files (relative to backend/) of the bundle of backend/src/handlers/<handler>.ts. */
export async function reachableSourceFiles(handler: string): Promise<string[]> {
  const esbuild = requireFromBackend('esbuild') as Esbuild;
  const result = await esbuild.build({
    entryPoints: [join(BACKEND_DIR, 'src', 'handlers', `${handler}.ts`)],
    outfile: join(BACKEND_DIR, 'dist-scan', `${handler}.mjs`),
    write: false,
    metafile: true,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    mainFields: ['module', 'main'],
    loader: { '.wasm': 'binary' },
    external: ['sharp'],
    absWorkingDir: BACKEND_DIR,
    logLevel: 'error',
  });
  const files = new Set<string>();
  for (const output of Object.values(result.metafile.outputs)) {
    for (const [input, info] of Object.entries(output.inputs)) {
      if (info.bytesInOutput > 0 && input.startsWith('src/') && !input.includes('node_modules')) files.add(input);
    }
  }
  return [...files].sort();
}

/** Every `XCommand` class name that the source files mention. */
export function commandsIn(files: readonly string[]): string[] {
  const found = new Set<string>();
  for (const file of files) {
    const text = readFileSync(join(BACKEND_DIR, file), 'utf8');
    for (const m of text.matchAll(/\bnew\s+([A-Z][A-Za-z0-9]*Command)\s*\(/g)) found.add(m[1] ?? '');
  }
  return [...found].sort();
}

export function relativeToBackend(path: string): string {
  return relative(BACKEND_DIR, path);
}

/** The text of a backend source file (path relative to backend/). */
export function sourceText(file: string): string {
  return readFileSync(join(BACKEND_DIR, file), 'utf8');
}

/**
 * The partition-key prefixes (values of `PREFIX` in repository/keys.ts, as `<value>*` patterns) of the key builders
 * that the given source files use. A builder is "used" when its name occurs in a file other than keys.ts itself;
 * its prefixes are the `PREFIX.<name>` references of its body, followed through the helpers it calls in keys.ts.
 * Direct `PREFIX.<name>` uses in the files count too. Like the command scan this over-approximates (a shared file
 * counts in full), so a policy built from it can only be wider than needed, never narrower.
 */
export function keyPrefixesUsedBy(files: readonly string[]): { prefixes: string[]; rawPkLiterals: string[] } {
  const keysFile = 'src/repository/keys.ts';
  const keys = sourceText(keysFile);

  const prefixValues = new Map<string, string>();
  const block = /export const PREFIX = \{([\s\S]*?)\} as const;/.exec(keys)?.[1] ?? '';
  for (const m of block.matchAll(/^\s*(\w+):\s*'([^']+)'/gm)) prefixValues.set(m[1] ?? '', m[2] ?? '');

  // Top-level definitions of keys.ts: `export function f`, `function f`, `export const C`, `const C`.
  const starts = [...keys.matchAll(/^(?:export )?(?:function|const) (\w+)/gm)];
  const bodies = new Map<string, string>();
  starts.forEach((m, i) => bodies.set(m[1] ?? '', keys.slice(m.index, starts[i + 1]?.index ?? keys.length)));

  const used = new Set<string>();
  const direct = new Set<string>();
  const rawPkLiterals: string[] = [];
  for (const file of files) {
    if (file === keysFile) continue;
    const text = sourceText(file);
    for (const m of text.matchAll(/\b[A-Za-z_]\w*\b/g)) if (bodies.has(m[0])) used.add(m[0]);
    // Only a PREFIX used as a partition key counts (`pk: PREFIX.x`, `':pk': PREFIX.x`); as a sort-key prefix it does not.
    for (const m of text.matchAll(/(?:\bpk|':pk'|':p')\s*:\s*PREFIX\.(\w+)/g)) direct.add(m[1] ?? '');
    for (const m of text.matchAll(/\bpk:\s*[`'"][^\n]*/g)) rawPkLiterals.push(`${file}: ${m[0]}`);
  }

  const prefixNames = new Set<string>(direct);
  const seen = new Set<string>();
  const visit = (name: string): void => {
    if (seen.has(name)) return;
    seen.add(name);
    // A function that returns a Key counts by its `pk:` expression only (the sort key may use other prefixes).
    const whole = bodies.get(name) ?? '';
    const pkExpression = /\bpk:\s*([^\n]*?)(?:,\s*(?:sk|tombstone):|\s*\}\s*;?\s*$)/m.exec(whole)?.[1];
    const body = pkExpression ?? whole;
    for (const m of body.matchAll(/\bPREFIX\.(\w+)/g)) prefixNames.add(m[1] ?? '');
    for (const m of body.matchAll(/\b[A-Za-z_]\w*\b/g)) if (m[0] !== name && bodies.has(m[0])) visit(m[0]);
  };
  for (const name of used) visit(name);

  const prefixes = [...prefixNames].map((n) => {
    const value = prefixValues.get(n);
    if (value === undefined) throw new Error(`PREFIX.${n} is not defined in ${keysFile}`);
    return `${value}*`;
  });
  return { prefixes: [...new Set(prefixes)].sort(), rawPkLiterals };
}
