// Bundles every handler in src/handlers/ into dist/<name>/index.mjs for the
// Lambda nodejs22.x runtime on arm64: one self-contained ESM file per handler,
// minified, with a source map. The AWS SDK clients are inside the bundle. The
// architecture is set on the function in infra/; the bundle itself is plain JavaScript.
import { rmSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { basename, join } from 'node:path';
import { build } from 'esbuild';
import { BACKEND_DIR } from './codegen/paths.ts';
import { bundleOptions, handlerFiles } from './bundle-options.ts';
import { assemblePictureModules } from './picture-modules.ts';

const distDir = join(BACKEND_DIR, 'dist');
const entries = handlerFiles();

rmSync(distDir, { recursive: true, force: true });

for (const file of entries) {
  const name = basename(file, '.ts');
  const result = await build({ ...bundleOptions(file, join(distDir, name, 'index.mjs')), metafile: true });
  // Guard: an external package must only ever be imported, never required.
  for (const [input, meta] of Object.entries(result.metafile.inputs)) {
    for (const imported of meta.imports) {
      // Node built-ins are fine: the banner gives the bundle a real require for them.
      const builtin = imported.path.startsWith('node:') || builtinModules.includes(imported.path);
      if (imported.external === true && imported.kind === 'require-call' && !builtin) {
        throw new Error(`build: ${input} requires the external ${imported.path}; it would fail at run time in the ESM bundle`);
      }
    }
  }
  console.log(`build: dist/${name}/index.mjs`);
  if (name === 'pictures') {
    await assemblePictureModules(join(distDir, name));
    console.log(`build: dist/${name}/node_modules (sharp, linux arm64)`);
  }
}
