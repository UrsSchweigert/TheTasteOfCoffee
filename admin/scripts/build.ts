// Builds the page into admin/dist: index.html, app.css and app.js (one bundled script,
// no framework, nothing loaded from another origin). The audit vocabulary is bundled from
// contracts/audit/ so the page has no list of its own.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const ADMIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function buildPage(outDir: string = join(ADMIN_DIR, 'dist')): Promise<void> {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  await build({
    entryPoints: [join(ADMIN_DIR, 'src', 'main.ts')],
    outfile: join(outDir, 'app.js'),
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'browser',
    minify: true,
    sourcemap: false,
    legalComments: 'none',
  });
  for (const file of ['index.html', 'app.css']) copyFileSync(join(ADMIN_DIR, 'src', file), join(outDir, file));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildPage();
  console.log('build: admin/dist/index.html, app.css, app.js');
}
