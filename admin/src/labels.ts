// Labels for ids of the closed audit lists (contracts/audit/v11/audit.json). The lists are
// not repeated here: the vocabulary file is bundled and is the only definition. A label is
// the id with spaces for underscores; an id that is not in its list is not shown as an id.
import audit from '../../contracts/audit/v11/audit.json';
import contractIds from './contract-ids.json';

export type AuditList = 'actors' | 'processes' | 'subject_kinds' | 'modes' | 'decisions' | 'reasons' | 'count_keys' | 'shop_kinds' | 'chains' | 'settings' | 'placement_kinds' | 'bean_states' | 'feedback_topics';

export function idsOf(list: AuditList): readonly string[] {
  return audit.lists[list].map((entry) => entry.id);
}

/** Ids of a closed list of the admin contract (angle, photo_state, capture_state), bundled from it. */
export function contractIdsOf(list: 'angle' | 'photo_state' | 'capture_state' | 'barcode_source' | 'distance_band' | 'coach_surface' | 'coach_rating' | 'deal_drop_reason'): readonly string[] {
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
// (angle, capture_state, photo_state) audit v4 (shop_kinds) and audit v5 (chains) and audit v6 and v7 (tutorials); test/capture-labels.test.ts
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

// The brand names are proper names, the same in both languages (ADR 0088 addendum 5 point 3).
export const CHAIN_LABELS: Readonly<Record<string, Texts>> = {
  aldi: { en: 'Aldi', de: 'Aldi' },
  lidl: { en: 'Lidl', de: 'Lidl' },
  rewe: { en: 'Rewe', de: 'Rewe' },
  edeka: { en: 'Edeka', de: 'Edeka' },
  kaufland: { en: 'Kaufland', de: 'Kaufland' },
  penny: { en: 'Penny', de: 'Penny' },
  netto: { en: 'Netto', de: 'Netto' },
  dm: { en: 'dm', de: 'dm' },
  rossmann: { en: 'Rossmann', de: 'Rossmann' },
  tegut: { en: 'tegut', de: 'tegut' },
  denns: { en: 'denn\'s Biomarkt', de: 'denn\'s Biomarkt' },
  alnatura: { en: 'Alnatura', de: 'Alnatura' },
  globus: { en: 'Globus', de: 'Globus' },
  real: { en: 'real', de: 'real' },
  marktkauf: { en: 'Marktkauf', de: 'Marktkauf' },
  nahkauf: { en: 'Nahkauf', de: 'Nahkauf' },
  budni: { en: 'Budni', de: 'Budni' },
  mueller: { en: 'Müller', de: 'Müller' },
  other: { en: 'Other chain', de: 'Andere Kette' },
};

export const DISTANCE_BAND_LABELS: Readonly<Record<string, Texts>> = {
  // The answer is a band, not a measure: always "about" (M11-T35).
  under_50m: { en: 'about 50 m', de: 'etwa 50 m' },
  under_100m: { en: 'about 100 m', de: 'etwa 100 m' },
  under_250m: { en: 'about 250 m', de: 'etwa 250 m' },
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

// The ids audit v6 added for the Tutorials view (ADR 0092 point 2): English and German. Any other audit id
// keeps the plain label of `label()`; test/tutorials-labels.test.ts fails if a v6 id has no entry here.
export const AUDIT_LABELS: Readonly<Record<string, Texts>> = {
  tutorials: { en: 'Tutorials', de: 'Anleitungen' },
  tutorial_method: { en: 'Tutorial method', de: 'Anleitung (Methode)' },
  tutorial_draft_saved: { en: 'Tutorial draft saved', de: 'Entwurf der Anleitung gespeichert' },
  tutorial_photo_set: { en: 'Tutorial photo set', de: 'Foto der Anleitung gesetzt' },
  tutorial_photo_removed: { en: 'Tutorial photo removed', de: 'Foto der Anleitung entfernt' },
  tutorial_draft_discarded: { en: 'Tutorial draft discarded', de: 'Entwurf der Anleitung verworfen' },
  tutorial_published: { en: 'Tutorial published', de: 'Anleitung veröffentlicht' },
  // audit v7 (M10-T26a).
  tutorial_picture_withdrawn: { en: 'Tutorial picture withdrawn', de: 'Bild der Anleitung zurückgezogen' },
  // audit v8 (the editorial lists).
  editorial_list: { en: 'Editorial list', de: 'Redaktionelle Liste' },
  editorial_list_saved: { en: 'Editorial list saved', de: 'Redaktionelle Liste gespeichert' },
  editorial_list_published: { en: 'Editorial list published', de: 'Redaktionelle Liste veröffentlicht' },
  editorial_list_unpublished: { en: 'Editorial list unpublished', de: 'Redaktionelle Liste zurückgezogen' },
  curated_picture_uploaded: { en: 'Package photo uploaded', de: 'Foto der Packung hochgeladen' },
  contribution_submission: { en: 'Coffee submission', de: 'Kaffee-Einreichung' },
  contribution_submitted: { en: 'Coffee submitted', de: 'Kaffee eingereicht' },
  deal_removed: { en: 'Deal removed', de: 'Deal entfernt' },
};

/** The label of an audit id: the table above in the page's language, else the plain label. */
export function auditLabel(id: string): string {
  return AUDIT_LABELS[id]?.[current] ?? label(id);
}

export function pick(table: Readonly<Record<string, Texts>>, id: string): string {
  return table[id]?.[current] ?? label(id);
}
