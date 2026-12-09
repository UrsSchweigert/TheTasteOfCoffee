// Labels for ids of the closed audit lists (contracts/audit/v3/audit.json). The lists are
// not repeated here: the vocabulary file is bundled and is the only definition. A label is
// the id with spaces for underscores; an id that is not in its list is not shown as an id.
import audit from '../../contracts/audit/v3/audit.json';

export type AuditList = 'actors' | 'processes' | 'subject_kinds' | 'modes' | 'decisions' | 'reasons' | 'count_keys';

export function idsOf(list: AuditList): readonly string[] {
  return audit.lists[list].map((entry) => entry.id);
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
