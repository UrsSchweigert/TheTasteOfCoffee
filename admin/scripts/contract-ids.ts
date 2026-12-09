// The closed id lists the page needs from contracts/admin.openapi.yaml (the schemas marked
// `x-admin-enum`), written to src/contract-ids.json so the page bundles them and has no list of
// its own. The build rewrites the file; test/capture-labels.test.ts fails if the committed copy
// is out of date.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const IDS_FILE = join(DIR, 'src', 'contract-ids.json');
const SPEC = join(DIR, '..', 'contracts', 'admin.openapi.yaml');
const NAMES = ['angle', 'photo_state', 'capture_state', 'barcode_source', 'distance_band'] as const;

export function extractIds(spec: string = readFileSync(SPEC, 'utf8')): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const name of NAMES) {
    const at = spec.indexOf(`x-admin-enum: ${name}\n`);
    if (at < 0) throw new Error(`no x-admin-enum ${name} in the contract`);
    const block = spec.slice(at).split('enum:\n')[1] ?? '';
    const ids: string[] = [];
    for (const line of block.split('\n')) {
      const m = /^\s+- ([a-z0-9_]+)$/.exec(line);
      if (m === null) break;
      ids.push(m[1] ?? '');
    }
    out[name] = ids;
  }
  return out;
}

export function renderIds(ids: Record<string, string[]> = extractIds()): string {
  return `${JSON.stringify(ids, null, 2)}\n`;
}

export function writeIds(): void {
  writeFileSync(IDS_FILE, renderIds());
}
