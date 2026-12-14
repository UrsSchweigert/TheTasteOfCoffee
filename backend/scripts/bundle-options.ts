// The esbuild settings of every handler bundle, shared by scripts/build.ts and
// the bundle test (test/scripts/bundle.test.ts), so the test checks what ships.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { BuildOptions } from 'esbuild';
import { BACKEND_DIR } from './codegen/paths.ts';

export const HANDLERS_DIR = join(BACKEND_DIR, 'src', 'handlers');

/** The handler source files, sorted. */
export function handlerFiles(): string[] {
  return readdirSync(HANDLERS_DIR)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .sort();
}

export function bundleOptions(file: string, outfile: string): BuildOptions {
  return {
    entryPoints: [join(HANDLERS_DIR, file)],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    minify: true,
    sourcemap: true,
    legalComments: 'none',
    // The AWS SDK v3 clients are bundled (tree-shaken) at the versions pinned in package.json, so production runs the
    // code the tests ran against, not whatever the runtime ships (M19-T26, ADR 0099). Only sharp stays outside.
    // ES module entries first. A package without an `exports` map (such as
    // @aws-sdk/s3-presigned-post) is otherwise taken from its CommonJS `main`,
    // whose require() of an external package throws "Dynamic require is not
    // supported" when the ESM bundle loads.
    mainFields: ['module', 'main'],
    // The picture tile's WebP decoder is a WebAssembly file: bundled as its bytes (src/pictures/webp.ts).
    loader: { '.wasm': 'binary' },
    // jpeg-js and pngjs are CommonJS and require Node built-ins ('zlib', 'stream'): the ESM bundle gets a require for those.
    banner: { js: "import { createRequire as __cupmarkCreateRequire } from 'node:module';const require = __cupmarkCreateRequire(import.meta.url);" },
    logLevel: 'warning',
    // sharp is native (libvips inside): never bundled, carried as node_modules next to the picture function's bundle (scripts/picture-modules.ts, ADR 0090).
    external: ['sharp'],
  };
}
