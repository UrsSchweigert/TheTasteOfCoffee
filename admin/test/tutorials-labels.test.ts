// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMIN_DIR } from '../scripts/build.ts';
import { AUDIT_LABELS, auditLabel, idsOf, label, setLanguage } from '../src/labels.ts';
import { METHOD_TEXTS, textFor, textKeys, tt } from '../src/tutorials/strings.ts';

const root = join(ADMIN_DIR, '..');
const v5 = JSON.parse(readFileSync(join(root, 'contracts', 'audit', 'v5', 'audit.json'), 'utf8')) as { lists: Record<string, { id: string }[]> };
const v8 = JSON.parse(readFileSync(join(root, 'contracts', 'audit', 'v10', 'audit.json'), 'utf8')) as { lists: Record<string, { id: string }[]> };

describe('audit v8 (v7 plus the editorial lists, v7 the picture withdrawal)', () => {
  it('is the audit list the page bundles (labels.ts no longer imports v5 or v6)', () => {
    expect(readFileSync(join(ADMIN_DIR, 'src', 'labels.ts'), 'utf8')).toContain('contracts/audit/v10/audit.json');
    expect(readFileSync(join(ADMIN_DIR, 'src', 'labels.ts'), 'utf8')).not.toContain("audit/v5/audit.json'");
    expect(readFileSync(join(ADMIN_DIR, 'src', 'labels.ts'), 'utf8')).not.toContain("audit/v6/audit.json'");
    expect(idsOf('decisions')).toContain('tutorial_picture_withdrawn');
    expect(idsOf('processes')).toContain('tutorials');
    expect(idsOf('subject_kinds')).toContain('tutorial_method');
    expect(idsOf('subject_kinds')).toContain('editorial_list');
    expect(idsOf('decisions')).toContain('editorial_list_published');
    expect(idsOf('decisions')).toContain('tutorial_published');
  });

  it('has an English and a German label for every id audit v6, v7 and v8 added to v5', () => {
    const added: string[] = [];
    for (const [list, entries] of Object.entries(v8.lists)) {
      const old = new Set((v5.lists[list] ?? []).map((e) => e.id));
      for (const entry of entries) if (!old.has(entry.id)) added.push(entry.id);
    }
    expect(added.sort()).toEqual(Object.keys(AUDIT_LABELS).sort());
    for (const id of added) {
      expect(AUDIT_LABELS[id]?.en.length, id).toBeGreaterThan(0);
      expect(AUDIT_LABELS[id]?.de.length, id).toBeGreaterThan(0);
    }
  });

  it('picks the label by language and leaves other ids as they were', () => {
    setLanguage('de');
    expect(auditLabel('tutorial_published')).toBe('Anleitung veröffentlicht');
    setLanguage('en');
    expect(auditLabel('tutorial_published')).toBe('Tutorial published');
    expect(auditLabel('nightly_rebuild')).toBe(label('nightly_rebuild'));
  });
});

describe('the words of the Tutorials view', () => {
  it('exist in both languages', () => {
    for (const key of textKeys()) {
      expect(textFor(key).en.length, key).toBeGreaterThan(0);
      expect(textFor(key).de.length, key).toBeGreaterThan(0);
    }
  });

  it('fill their placeholders', () => {
    expect(tt('totalPhotos', { a: 37, b: 97 }, 'en')).toBe('37 of 97 steps with a photo');
    expect(tt('totalPhotos', { a: 37, b: 97 }, 'de')).toBe('37 von 97 Schritten mit Foto');
  });

  it('name the 13 methods of the contract in both languages', () => {
    const spec = readFileSync(join(root, 'contracts', 'admin.openapi.yaml'), 'utf8');
    const enumLine = /TutorialMethodId:[\s\S]*?enum: \[([^\]]+)\]/.exec(spec)?.[1] ?? '';
    const ids = enumLine.split(',').map((x) => x.trim());
    expect(ids).toHaveLength(13);
    expect(Object.keys(METHOD_TEXTS).sort()).toEqual([...ids].sort());
  });
});
