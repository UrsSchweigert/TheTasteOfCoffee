// Mapping from a model's reading to a proposal (M11-T8; ADR 0088 points 10 to 12,
// CLAUDE.md invariants 1 and 2). The model's answer is untrusted: nothing in it is kept
// unless it is
//   - an id of the current published vocabulary version (checked through
//     contracts/vocabulary/ by way of src/vocabulary/check.ts; no list is written here),
//   - a barcode that passes the GS1 check, or
//   - the name or maker text, which is cleaned and bounded and goes to the proposal's text
//     item only (a read-only response field, kept 30 days).
// A value that does not fit the vocabulary is dropped from the entry and only the name of
// the attribute is remembered, as a vocabulary proposal: the unknown value itself is never
// stored (the contract has no field for it). Nothing here writes: no vocabulary, no catalogue.
import { CuratedAttributesSchema } from '../../generated/admin.ts';
import type { CuratedAttributes, ProposalAttribute } from '../../generated/admin.ts';
import { publishedVocabularies } from '../../generated/vocabulary.ts';
import { conformsToVocabulary } from '../../vocabulary/check.ts';
import { checkedEan } from '../gs1.ts';
import type { BagReading } from './model-client.ts';
import { ATTRIBUTES } from './instruction.ts';

/** The newest published vocabulary version: the one a proposal is made against. */
export function currentVocabularyVersion(): number {
  const versions = Object.keys(publishedVocabularies).map(Number);
  return Math.max(...versions);
}

/** Most characters of a name or maker the contract allows. */
export const MAX_TEXT = 150;

/** Control and format characters (including line and bidirectional controls) are never accepted in the text. */
const FORBIDDEN_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** One clean line, trimmed and NFC, 1 to 150 characters; undefined when empty, too long or holding a control character. */
export function cleanText(value: string | null | undefined): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = value.normalize('NFC').trim();
  if (text.length === 0 || text.length > MAX_TEXT || FORBIDDEN_TEXT.test(text)) return undefined;
  return text;
}

export interface MappedBag {
  /** Vocabulary ids of the current version, only those that fit. */
  readonly attributes: CuratedAttributes;
  /** The attributes whose value the model gave but the vocabulary does not have. Each becomes a vocabulary proposal; the value is not kept. */
  readonly unknown: readonly ProposalAttribute[];
  /** A barcode that passed the GS1 check, in its stored form. */
  readonly ean?: string;
  readonly name?: string;
  readonly maker?: string;
}

/** The mapped reading. `version` is a published vocabulary version. */
export function mapReading(reading: BagReading, version: number): MappedBag {
  const attributes: Record<string, string> = {};
  const unknown: ProposalAttribute[] = [];
  for (const attribute of ATTRIBUTES) {
    const raw = reading.attributes?.[attribute];
    // An empty string says nothing, as a missing value does.
    if (raw === undefined || raw === null || raw === '') continue;
    const candidate = { [attribute]: raw };
    // The generated schema takes the union of ids over all versions; the check narrows to this version.
    const parsed = CuratedAttributesSchema.safeParse(candidate);
    if (parsed.success && conformsToVocabulary('BeanAttributes', candidate, version)) attributes[attribute] = raw;
    else unknown.push(attribute);
  }
  const ean = reading.ean === undefined || reading.ean === null ? undefined : checkedEan(reading.ean);
  const name = cleanText(reading.name);
  const maker = cleanText(reading.maker);
  return {
    attributes: CuratedAttributesSchema.parse(attributes),
    unknown,
    ...(ean === undefined ? {} : { ean }),
    ...(name === undefined ? {} : { name }),
    ...(maker === undefined ? {} : { maker }),
  };
}

/** True if the mapped reading holds anything an entry proposal could show. */
export function hasContent(mapped: MappedBag): boolean {
  return Object.keys(mapped.attributes).length > 0 || mapped.ean !== undefined || mapped.name !== undefined || mapped.maker !== undefined;
}

/**
 * The person flag per photo id, or undefined when the reading is not exactly one entry for every
 * position 0 to `count - 1` (a missing, repeated or unknown position makes the bag unreadable; ADR 0088 point 10).
 */
export function flagsByPhoto(reading: BagReading, photoIds: readonly string[]): ReadonlyMap<string, boolean> | undefined {
  if (reading.photos.length !== photoIds.length) return undefined;
  const flags = new Map<string, boolean>();
  for (const entry of reading.photos) {
    const photoId = photoIds[entry.position];
    if (photoId === undefined || flags.has(photoId)) return undefined;
    flags.set(photoId, entry.person_in_photo);
  }
  return flags.size === photoIds.length ? flags : undefined;
}
