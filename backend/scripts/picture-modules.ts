// The node_modules of the picture function's bundle (M7-T109, ADR 0090).
//
// sharp is a native module (libvips inside), so esbuild leaves it external
// and the function's asset carries `node_modules/` next to `index.mjs`:
// - sharp and its pure-JavaScript dependencies, copied from backend/node_modules
//   (the installed versions, which are the lockfile's);
// - the two binary packages for the Lambda platform, linux on arm64 with glibc
//   (`@img/sharp-linux-arm64` and `@img/sharp-libvips-linux-arm64`), whichever
//   machine builds (the Mac installs the darwin ones, an ubuntu runner the
//   linux-x64 ones). They are taken from the lockfile's own entries: the
//   `resolved` address, checked against the lockfile's `integrity` (sha512)
//   before anything is unpacked. sharp's loader picks the package by the
//   platform, the cpu and the libc it runs on (detect-libc), so on the Lambda
//   (linux, arm64, glibc) it finds exactly these.
// Nothing is modified; the libvips library stays a separate shared object
// (LGPL-3.0-or-later, linked dynamically, ADR 0090).
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { BACKEND_DIR } from './codegen/paths.ts';

/** The binary packages of the Lambda platform (ARM_64 in infra/src/functions.ts, nodejs22.x on Amazon Linux 2023: glibc). */
export const LAMBDA_BINARY_PACKAGES = ['@img/sharp-linux-arm64', '@img/sharp-libvips-linux-arm64'] as const;

interface LockEntry {
  readonly version?: string;
  readonly resolved?: string;
  readonly integrity?: string;
  readonly dependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
}

export function readLock(dir: string = BACKEND_DIR): Record<string, LockEntry> {
  const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8')) as { packages?: Record<string, LockEntry> };
  return lock.packages ?? {};
}

/** The `resolved` address and `integrity` of a package in the lockfile; throws when either is missing or the address is not the npm registry. */
export function lockedTarball(lock: Record<string, LockEntry>, name: string): { readonly url: string; readonly integrity: string; readonly version: string } {
  const entry = lock[`node_modules/${name}`];
  if (entry?.resolved === undefined || entry.integrity === undefined || entry.version === undefined) throw new Error(`picture modules: ${name} is not fully in package-lock.json`);
  if (!entry.resolved.startsWith('https://registry.npmjs.org/')) throw new Error(`picture modules: ${name} does not resolve to the npm registry`);
  return { url: entry.resolved, integrity: entry.integrity, version: entry.version };
}

/** Whether `bytes` match an npm `integrity` string (`sha512-<base64>`; only sha512 is accepted). */
export function matchesIntegrity(bytes: Uint8Array, integrity: string): boolean {
  if (!integrity.startsWith('sha512-')) return false;
  return createHash('sha512').update(bytes).digest('base64') === integrity.slice('sha512-'.length);
}

/** `sharp` and everything it needs at run time apart from the binaries: its `dependencies`, and theirs. */
export function pureModules(lock: Record<string, LockEntry>, root = 'sharp'): string[] {
  const found = new Set<string>();
  const visit = (name: string): void => {
    if (found.has(name)) return;
    const entry = lock[`node_modules/${name}`];
    if (entry === undefined) throw new Error(`picture modules: ${name} is not in package-lock.json`);
    found.add(name);
    for (const dependency of Object.keys(entry.dependencies ?? {})) visit(dependency);
  };
  visit(root);
  return [...found].sort();
}

async function download(url: string, integrity: string, cacheFile: string): Promise<void> {
  if (existsSync(cacheFile) && matchesIntegrity(readFileSync(cacheFile), integrity)) return;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`picture modules: ${url} answered ${String(response.status)}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!matchesIntegrity(bytes, integrity)) throw new Error(`picture modules: ${url} does not match the integrity in package-lock.json`);
  mkdirSync(join(cacheFile, '..'), { recursive: true });
  writeFileSync(cacheFile, bytes);
}

/** Writes `<outDir>/node_modules` for the picture function. */
export async function assemblePictureModules(outDir: string, backendDir: string = BACKEND_DIR): Promise<void> {
  const lock = readLock(backendDir);
  const target = join(outDir, 'node_modules');
  rmSync(target, { recursive: true, force: true });
  for (const name of pureModules(lock)) {
    const from = join(backendDir, 'node_modules', name);
    if (!existsSync(join(from, 'package.json'))) throw new Error(`picture modules: ${name} is not installed; run npm ci in backend/`);
    cpSync(from, join(target, name), { recursive: true });
  }
  const cache = join(backendDir, 'node_modules', '.cache', 'cupmark-picture-binaries');
  const scratch = mkdtempSync(join(tmpdir(), 'cupmark-picture-'));
  try {
    for (const name of LAMBDA_BINARY_PACKAGES) {
      const { url, integrity, version } = lockedTarball(lock, name);
      const file = join(cache, `${name.replace('/', '__')}-${version}.tgz`);
      await download(url, integrity, file);
      const into = join(target, name);
      mkdirSync(into, { recursive: true });
      // `tar` is on macOS and on every Linux runner; the archive's top folder is `package/`.
      execFileSync('tar', ['-xzf', file, '-C', into, '--strip-components=1'], { cwd: scratch, stdio: 'ignore' });
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
