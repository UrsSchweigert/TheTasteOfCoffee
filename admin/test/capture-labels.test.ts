// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMIN_DIR } from '../scripts/build.ts';
import { ANGLE_LABELS, CAPTURE_STATE_LABELS, PHOTO_STATE_LABELS, SHOP_KIND_LABELS, idsOf, pick, setLanguage } from '../src/labels.ts';
import { t, textFor, textKeys } from '../src/capture/strings.ts';

const spec = readFileSync(join(ADMIN_DIR, '..', 'contracts', 'admin.openapi.yaml'), 'utf8');

/** The enum of the schema marked with `x-admin-enum: <name>`. */
function contractEnum(name: string): string[] {
  const at = spec.indexOf(`x-admin-enum: ${name}\n`);
  expect(at, name).toBeGreaterThan(0);
  const block = spec.slice(at).split('enum:\n')[1] ?? '';
  const ids: string[] = [];
  for (const line of block.split('\n')) {
    const m = /^\s+- ([a-z_]+)$/.exec(line);
    if (m === null) break;
    ids.push(m[1] ?? '');
  }
  return ids;
}

describe('labels cover every id of the contract, in German and English', () => {
  it('shop kinds (audit v4)', () => {
    expect(Object.keys(SHOP_KIND_LABELS).sort()).toEqual([...idsOf('shop_kinds')].sort());
  });
  it('angles', () => {
    expect(Object.keys(ANGLE_LABELS).sort()).toEqual(contractEnum('angle').sort());
  });
  it('photo states: every contract id has a label (the page adds waiting and uploading)', () => {
    for (const id of contractEnum('photo_state')) expect(PHOTO_STATE_LABELS[id], id).toBeDefined();
  });
  it('bag states', () => {
    expect(Object.keys(CAPTURE_STATE_LABELS).sort()).toEqual(contractEnum('capture_state').sort());
  });
  it('every label has both languages and differs from the raw id', () => {
    for (const table of [SHOP_KIND_LABELS, ANGLE_LABELS, PHOTO_STATE_LABELS, CAPTURE_STATE_LABELS]) {
      for (const [id, texts] of Object.entries(table)) {
        expect(texts.de.length, id).toBeGreaterThan(0);
        expect(texts.en.length, id).toBeGreaterThan(0);
        expect(texts.en, id).not.toContain('_');
      }
    }
  });
  it('picks by language, English for anything else', () => {
    setLanguage('de-CH');
    expect(pick(SHOP_KIND_LABELS, 'roaster_shop')).toBe('Rösterei-Laden');
    expect(t('capture')).toBe('Foto aufnehmen');
    setLanguage('fr');
    expect(pick(SHOP_KIND_LABELS, 'roaster_shop')).toBe('Roastery shop');
    expect(pick(ANGLE_LABELS, 'unknown_id')).toBe('Unknown id');
  });
  it('every text exists in both languages', () => {
    for (const key of textKeys()) {
      expect(textFor(key).de.length, key).toBeGreaterThan(0);
      expect(textFor(key).en.length, key).toBeGreaterThan(0);
    }
  });
});
