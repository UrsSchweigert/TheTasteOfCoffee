// How the picture function gets sharp (M7-T109, ADR 0090): the binaries for the
// Lambda platform come from the lockfile's own entries, checked by integrity.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LAMBDA_BINARY_PACKAGES, lockedTarball, matchesIntegrity, pureModules, readLock } from '../../scripts/picture-modules.ts';

const lock = readLock();

describe('the picture function\'s modules', () => {
  it('sharp is pinned exactly, and its Lambda binaries (linux, arm64, glibc) are the same release and are in the lockfile with an integrity', () => {
    const sharp = lockedTarball(lock, 'sharp');
    expect(sharp.version).toMatch(/^\d+\.\d+\.\d+$/);
    const [binary, libvips] = LAMBDA_BINARY_PACKAGES.map((name) => lockedTarball(lock, name));
    expect(binary?.version).toBe(sharp.version);
    expect(libvips?.version).toMatch(/^\d+\.\d+\.\d+$/);
    for (const entry of [sharp, binary, libvips]) {
      expect(entry?.integrity).toMatch(/^sha512-[A-Za-z0-9+/]+=*$/);
      expect(entry?.url).toMatch(/^https:\/\/registry\.npmjs\.org\//);
    }
  });

  it('the binaries taken for the Lambda are exactly the versions sharp itself pins as optional dependencies (sharp release and libvips release)', () => {
    const pins = lock['node_modules/sharp']?.optionalDependencies ?? {};
    for (const name of LAMBDA_BINARY_PACKAGES) {
      expect(pins[name], name).toBeDefined();
      expect(lockedTarball(lock, name).version, name).toBe(pins[name]);
    }
    // The binary package is an optional dependency of sharp, never a plain one: npm installs it only on its own platform.
    expect(lock['node_modules/sharp']?.dependencies ?? {}).not.toHaveProperty('@img/sharp-linux-arm64');
  });

  it('the pure-JavaScript part is sharp and what it depends on, nothing else', () => {
    expect(pureModules(lock)).toEqual(['@img/colour', 'detect-libc', 'semver', 'sharp']);
  });

  it('a download is trusted only when its sha512 matches', () => {
    const bytes = new TextEncoder().encode('a tarball');
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    expect(matchesIntegrity(bytes, integrity)).toBe(true);
    expect(matchesIntegrity(new TextEncoder().encode('another'), integrity)).toBe(false);
    expect(matchesIntegrity(bytes, integrity.replace('sha512-', 'sha1-'))).toBe(false);
    expect(matchesIntegrity(bytes, '')).toBe(false);
  });

  it('a package that is not fully in the lockfile, or not from the registry, is an error', () => {
    expect(() => lockedTarball({}, 'sharp')).toThrow(/not fully in package-lock/);
    expect(() => lockedTarball({ 'node_modules/x': { version: '1.0.0', resolved: 'https://example.com/x.tgz', integrity: 'sha512-AAAA' } }, 'x')).toThrow(/npm registry/);
  });
});
