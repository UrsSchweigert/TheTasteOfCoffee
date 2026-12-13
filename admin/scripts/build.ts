// Builds the page into admin/dist: index.html, app.css, app.js, sw.js and licenses.txt (the same-origin service worker; bundled scripts,
// no framework, nothing loaded from another origin). The audit vocabulary is bundled from
// contracts/audit/ so the page has no list of its own.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { writeIds } from './contract-ids.ts';

export const ADMIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function buildPage(outDir: string = join(ADMIN_DIR, 'dist')): Promise<void> {
  writeIds();
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  await build({
    entryPoints: { app: join(ADMIN_DIR, 'src', 'main.ts'), sw: join(ADMIN_DIR, 'src', 'sw.ts') },
    outdir: outDir,
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'browser',
    minify: true,
    sourcemap: false,
    legalComments: 'none',
  });
  // The bundled third-party code keeps its licence texts (Apache-2.0 and MIT ask for the notice).
  const notices = ['@zxing/library', 'ts-custom-error'].map((name) => `${name}\n\n${readFileSync(join(ADMIN_DIR, 'node_modules', name, 'LICENSE'), 'utf8').trim()}\n`);
  writeFileSync(join(outDir, 'licenses.txt'), `Third-party code bundled into app.js\n\n${notices.join('\n----------------------------------------\n\n')}`);
  for (const file of ['index.html', 'app.css']) copyFileSync(join(ADMIN_DIR, 'src', file), join(outDir, file));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildPage();
  console.log('build: admin/dist/index.html, app.css, app.js, sw.js, licenses.txt');
}
