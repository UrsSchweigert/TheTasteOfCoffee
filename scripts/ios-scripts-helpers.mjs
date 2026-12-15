// Helpers shared by the scripts/ios-*.test.mjs files.
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** A minimal vocabulary version for the generators' unit tests. */
export const fixture = (extra = {}) => ({
  brew: {
    version: 9,
    status: 'published',
    methods: [{ id: 'pour_over' }, { id: 'v60' }],
    ranges: { dose_g: { minimum: 5, maximum: 100, multipleOf: 0.1 } },
    ...extra,
  },
});

/** Every file under `dir`, recursively, as paths relative to the repository root. */
export const filesUnder = (dir) => {
  const absolute = join(repoRoot, dir);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(repoRoot, join(entry.parentPath ?? entry.path, entry.name)));
};

/** Catalogue entries for the catalogue checks. */
export const unit = (value, state = 'translated') => ({ stringUnit: { state, value } });
export const entry = (localizations) => ({ extractionState: 'manual', localizations });
