// The check that an audit item holds ids only (M4-T35): every string in it is in
// a closed list of contracts/audit/, a server-generated id, a server timestamp or
// a key made of those.
import { expect } from 'vitest';
import { NIGHTLY_RULE_VERSION, NO_RULE_VERSION } from '../../src/audit/writer.ts';
import {
  AUDIT_ACTORS,
  AUDIT_DECISIONS,
  AUDIT_MODES,
  AUDIT_PROCESSES,
  AUDIT_REASONS,
  AUDIT_SETTINGS,
  AUDIT_SUBJECT_KINDS,
} from '../../src/generated/audit.ts';
import type { AuditItem } from './audit-table.ts';

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const exact = (pattern: string): RegExp => new RegExp(`^(?:${pattern})$`);

const CLOSED: ReadonlySet<string> = new Set<string>([
  ...AUDIT_ACTORS,
  ...AUDIT_PROCESSES,
  ...AUDIT_SUBJECT_KINDS,
  ...AUDIT_MODES,
  ...AUDIT_DECISIONS,
  ...AUDIT_REASONS,
  ...AUDIT_SETTINGS,
  NO_RULE_VERSION,
  NIGHTLY_RULE_VERSION,
  // The item types of the repository.
  'AUDIT',
  'AUDIT_ONCE',
]);

const WORD = '[a-z_]+';
const PATTERNS = [
  exact(ULID),
  exact(UUID),
  exact('\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z'),
  // Partition keys.
  exact('AUDIT#\\d{4}-\\d{2}'),
  exact(`AUDIT_SUBJECT#${UUID}`),
  exact('AUDIT_ONCE#\\d{4}-\\d{2}-\\d{2}'),
  // The marker's sort key.
  exact(`${WORD}#${WORD}#${WORD}#(?:none|${UUID})`),
];

function check(value: unknown, where: string): void {
  if (typeof value === 'string') {
    expect(CLOSED.has(value) || PATTERNS.some((pattern) => pattern.test(value)), `${where}: ${value}`).toBe(true);
  } else if (typeof value === 'object' && value !== null) {
    for (const [name, inner] of Object.entries(value)) check(inner, `${where}.${name}`);
  } else {
    expect(typeof value, where).toBe('number');
  }
}

export function expectIdsOnly(items: Iterable<AuditItem>): void {
  for (const item of items) check(item, String(item.pk));
}
