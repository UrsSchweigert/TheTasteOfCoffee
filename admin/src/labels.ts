// Labels for ids of the closed audit lists (contracts/audit/v4/audit.json). The lists are
// not repeated here: the vocabulary file is bundled and is the only definition. A label is
// the id with spaces for underscores; an id that is not in its list is not shown as an id.
import audit from '../../contracts/audit/v4/audit.json';
import contractIds from './contract-ids.json';

export type AuditList = 'actors' | 'processes' | 'subject_kinds' | 'modes' | 'decisions' | 'reasons' | 'count_keys' | 'shop_kinds';

export function idsOf(list: AuditList): readonly string[] {
  return audit.lists[list].map((entry) => entry.id);
}

/** Ids of a closed list of the admin contract (angle, photo_state, capture_state), bundled from it. */
export function contractIdsOf(list: 'angle' | 'photo_state' | 'capture_state' | 'barcode_source'): readonly string[] {
  return contractIds[list];
}

export function isId(list: AuditList, value: unknown): value is string {
  return typeof value === 'string' && idsOf(list).includes(value);
}

export function label(id: string): string {
  const spaced = id.replaceAll('_', ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** `2026-12-09 03:14 UTC`: the same text on every phone, whatever its locale. */
export function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

// ---- Language and the labels of the capture view (ADR 0088) ----
// German and English. The ids of the lists below are defined by contracts/admin.openapi.yaml
// (angle, capture_state, photo_state) and audit v4 (shop_kinds); test/capture-labels.test.ts
// compares them with the contract so a new id without a label fails.
export type Lang = 'de' | 'en';
let current: Lang = 'en';

export function setLanguage(language: string): void {
  current = language.toLowerCase().startsWith('de') ? 'de' : 'en';
}

export function language(): Lang {
  return current;
}

export type Texts = Readonly<Record<Lang, string>>;

export const SHOP_KIND_LABELS: Readonly<Record<string, Texts>> = {
  supermarket: { en: 'Supermarket', de: 'Supermarkt' },
  discounter: { en: 'Discounter', de: 'Discounter' },
  roaster_shop: { en: 'Roastery shop', de: 'Rösterei-Laden' },
  cafe: { en: 'Cafe', de: 'Café' },
  other: { en: 'Other shop', de: 'Anderer Laden' },
};

export const ANGLE_LABELS: Readonly<Record<string, Texts>> = {
  front: { en: 'Front', de: 'Vorderseite' },
  back: { en: 'Back', de: 'Rückseite' },
  side: { en: 'Side', de: 'Seite' },
  other: { en: 'Other', de: 'Andere' },
};

export const PHOTO_STATE_LABELS: Readonly<Record<string, Texts>> = {
  // Contract ids (PhotoState) and the page's own queue states.
  pending: { en: 'Waiting for upload', de: 'Wartet auf Upload' },
  uploaded: { en: 'Uploaded', de: 'Hochgeladen' },
  person_removed: { en: 'Removed (person)', de: 'Entfernt (Person)' },
  failed: { en: 'Failed', de: 'Fehlgeschlagen' },
  waiting: { en: 'Waiting', de: 'Wartet' },
  uploading: { en: 'Uploading', de: 'Lädt hoch' },
};

export const CAPTURE_STATE_LABELS: Readonly<Record<string, Texts>> = {
  empty: { en: 'Empty', de: 'Leer' },
  uploaded: { en: 'Uploaded', de: 'Hochgeladen' },
  analysed: { en: 'Analysed', de: 'Analysiert' },
  failed: { en: 'Failed', de: 'Fehlgeschlagen' },
};

export const BARCODE_SOURCE_LABELS: Readonly<Record<string, Texts>> = {
  catalogue: { en: 'catalogue', de: 'Katalog' },
  curated: { en: 'curated entry', de: 'kuratierter Eintrag' },
  open_food_facts: { en: 'Open Food Facts', de: 'Open Food Facts' },
};

export function pick(table: Readonly<Record<string, Texts>>, id: string): string {
  return table[id]?.[current] ?? label(id);
}
