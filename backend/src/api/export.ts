// GET /export (task M1-T6; ADR 0017, point 5; contracts/openapi.yaml,
// exportData): every item of the caller as one CSV file.
//
// Format, exactly as the contract's operation description says:
// - UTF-8 without a byte order mark, RFC 4180, every field (the header too)
//   in double quotes, CRLF after every row including the last;
// - the header is EXPORT_CSV_COLUMNS and the rows come in
//   EXPORT_CSV_ITEM_TYPES order, each type sorted by ascending id; both lists
//   are generated from the contract's `x-csv-columns` and `x-csv-item-types`
//   (src/generated/export.ts), never written here;
// - a resource is flattened with the contract's rule: the wrapper objects
//   `values`, `parameters`, `rating` and `consent` add their fields with no
//   prefix, any other object (`scores`, `intensities`, keyed by vocabulary
//   ids) adds them as `<object>_<field>`; an array is its ids joined by `;`;
//   booleans are `true` or `false`, numbers their shortest decimal form;
// - a column a row does not have is `""`.
// Every value is an id, a vocabulary id, a number, a boolean, a date or a
// timestamp, except the `message` of a `feedback` row (the caller's own text,
// ADR 0043) or of a `coach_rating` row (the typed reason, ADR 0117), which messageCell writes by the contract's quoting rule (and
// the `name` and `maker` of a `contribution` row by the same rule, contract 0.23.0, ADR 0069 point 8). In
// any other field, a value that holds a double quote, comma, CR or LF (or `;`
// in a list), a number with an exponent, or a flattened field that is not a
// column cannot happen with the stored schemas; if it ever did, the export fails
// with ExportShapeError (500) rather than write a broken file.
//
// Size: the Lambda response limit is 6 MB for the whole response. The file
// may be at most MAX_EXPORT_BYTES (5 MiB), which leaves room for headers and
// the JSON envelope; above it the route answers 500 `ExportTooLarge`. A brew
// row is about 300 to 400 bytes (36 quoted fields, ids of 26 characters), so
// that is about 13,000 brews, years of daily brewing. The budget is shared
// with the caller's feedback rows: a message is up to 1,000 characters, so up to
// about 4 KB in UTF-8 (more with doubled quotes), and counts against the same
// limit. The size is counted in bytes per row.
import type { Brew, Profile, Recipe, ShelfEntry } from '../generated/contract.ts';
import { EXPORT_CSV_COLUMNS, EXPORT_CSV_ITEM_TYPES } from '../generated/export.ts';
import type { ExportCsvColumn, ExportCsvItemType } from '../generated/export.ts';
import type { ExportCoachRating, ExportFeedback, ExportItems } from '../repository/index.ts';
import type { ExportContribution, ExportContributor } from '../repository/repository-types.ts';
import type { ApiResult } from './http.ts';

/**
 * A shelf entry for the CSV: a cell is explicit, so an entry stored without
 * `finished` is written as false (ADR 0038). The API itself returns the stored
 * value as it is; this is for the export only.
 */
function withFinished(entry: ShelfEntry): ShelfEntry {
  return { shelf_entry_id: entry.shelf_entry_id, values: { ...entry.values, finished: entry.values.finished ?? false } };
}

/** The largest CSV body served, in bytes; the Lambda limit is 6 MB for the whole response. */
export const MAX_EXPORT_BYTES = 5 * 1024 * 1024;

export const EXPORT_CONTENT_TYPE = 'text/csv; charset=utf-8; header=present';

/** Objects that add their fields with no prefix (contracts/openapi.yaml, exportData; contracts/README.md, CSV export). */
const WRAPPERS: ReadonlySet<string> = new Set(['values', 'parameters', 'rating', 'consent']);

const COLUMNS: ReadonlySet<string> = new Set(EXPORT_CSV_COLUMNS);
const NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
/** Characters a field may never hold, so no field needs escaping. */
const UNSAFE = /["\r\n,]/;

export class ExportShapeError extends Error {
  public override readonly name = 'ExportShapeError';
}

export class ExportTooLargeError extends Error {
  public override readonly name = 'ExportTooLargeError';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scalar(value: unknown): string {
  if (typeof value === 'string') {
    if (UNSAFE.test(value)) throw new ExportShapeError('a value holds a character CSV would need to escape');
    return value;
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    const text = String(value);
    if (!NUMBER.test(text)) throw new ExportShapeError('a number has no plain decimal form');
    return text;
  }
  throw new ExportShapeError('a value is not a string, number or boolean');
}

/** One resource's fields under their column names, by the contract's flattening rule. */
export function flatten(resource: Record<string, unknown>): Map<ExportCsvColumn, string> {
  const fields = new Map<ExportCsvColumn, string>();
  const put = (name: string, value: string): void => {
    if (!COLUMNS.has(name)) throw new ExportShapeError('a field has no column');
    const column = name as ExportCsvColumn;
    if (fields.has(column)) throw new ExportShapeError('two fields map to one column');
    fields.set(column, value);
  };
  const walk = (object: Record<string, unknown>, prefix: string): void => {
    for (const [name, value] of Object.entries(object)) {
      if (value === undefined) continue;
      if (isRecord(value)) {
        walk(value, WRAPPERS.has(name) ? prefix : `${prefix}${name}_`);
      } else if (Array.isArray(value)) {
        const ids = value.map((entry) => {
          if (typeof entry !== 'string' || entry.includes(';')) throw new ExportShapeError('a list holds something other than ids');
          return scalar(entry);
        });
        put(`${prefix}${name}`, ids.join(';'));
      } else {
        put(`${prefix}${name}`, scalar(value));
      }
    }
  };
  walk(resource, '');
  return fields;
}

type Row = ReadonlyMap<ExportCsvColumn, string>;

function row(itemType: ExportCsvItemType, resource: Record<string, unknown>): Row {
  const fields = flatten(resource);
  if (fields.has('item_type')) throw new ExportShapeError('a resource has a field item_type');
  return new Map([['item_type', itemType], ...fields]);
}

/** Characters that make a spreadsheet read a cell as a formula (and the apostrophe, so the rule can be undone exactly). */
const FORMULA_START = /^[=+\-@\t\r']/;

/**
 * The `message` cell of a feedback row (contract, exportData): one `'` in front
 * if the first character is = + - @ TAB CR or `'`, then every `"` doubled. The
 * enclosing quotes are added by `line`, like for every field. Commas and line
 * breaks stay as they are.
 */
export function messageCell(message: string): string {
  return `${FORMULA_START.test(message) ? "'" : ''}${message.replaceAll('"', '""')}`;
}

/** Undoes messageCell for a cell already unquoted by a CSV reader (the contract's reverse rule: `""` to `"` is the reader's, then one leading `'` goes). */
export function messageFromCell(cell: string): string {
  return cell.startsWith("'") ? cell.slice(1) : cell;
}

function feedbackRow(entry: ExportFeedback): Row {
  // The other columns are ids, vocabulary ids, numbers and timestamps: they go through `scalar`, so none can need escaping.
  const fields: [ExportCsvColumn, string][] = [
    ['item_type', 'feedback'],
    ['created_at', scalar(entry.createdAt)],
    ['topic', scalar(entry.topic)],
    ['satisfaction', entry.satisfaction === undefined ? '' : scalar(entry.satisfaction)],
    ['message', messageCell(entry.message)],
  ];
  return new Map(fields);
}

/** A row of the caller's own coach rating: `created_at` is the UTC day only and the model id is not exported. */
function coachRatingRow(entry: ExportCoachRating): Row {
  const fields: [ExportCsvColumn, string][] = [
    ['item_type', 'coach_rating'],
    ['created_at', scalar(entry.day)],
    ['vocabulary_version', scalar(entry.vocabularyVersion)],
    ['coach_surface', scalar(entry.surface)],
    ['coach_rating', scalar(entry.rating)],
    ['method', entry.method === undefined ? '' : scalar(entry.method)],
    ['message', entry.reason === undefined ? '' : messageCell(entry.reason)],
  ];
  return new Map(fields);
}

function contributorRow(entry: ExportContributor): Row {
  const fields: [ExportCsvColumn, string][] = [
    ['item_type', 'contributor'],
    ['contributor_code', scalar(entry.contributorCode)],
    ['contributor', scalar(entry.contributor)],
    ['publication_consent', scalar(entry.publicationConsent)],
    ['role_granted_at', entry.contributor && entry.roleGrantedAt !== undefined ? scalar(entry.roleGrantedAt) : ''],
    ['consent_given_at', entry.publicationConsent && entry.consentGivenAt !== undefined ? scalar(entry.consentGivenAt) : ''],
  ];
  return new Map(fields);
}

/** `name` and `maker` are the caller's typed text, written by messageCell's rule; the rest are ids and vocabulary ids. */
function contributionRow(entry: ExportContribution): Row {
  const optional = (value: string | undefined): string => (value === undefined ? '' : scalar(value));
  const fields: [ExportCsvColumn, string][] = [
    ['item_type', 'contribution'],
    ['contribution_id', scalar(entry.contributionId)],
    ['state', scalar(entry.state)],
    ['created_at', scalar(entry.createdAt)],
    ['vocabulary_version', scalar(entry.vocabularyVersion)],
    ['bean_id', optional(entry.beanId)],
    ['barcode', optional(entry.barcode)],
    ['name', entry.name === undefined ? '' : messageCell(entry.name)],
    ['maker', entry.maker === undefined ? '' : messageCell(entry.maker)],
    ['maker_id', optional(entry.makerId)],
    ['attributes_process', optional(entry.attributes.process)],
    ['attributes_roast_level', optional(entry.attributes.roast_level)],
    ['attributes_origin', optional(entry.attributes.origin)],
    ['attributes_species', optional(entry.attributes.species)],
    ['attributes_variety', optional(entry.attributes.variety)],
  ];
  return new Map(fields);
}

function contributionPhotoRows(entries: readonly ExportContribution[]): Row[] {
  return entries
    .flatMap((entry) => entry.photoIds.map((photoId) => ({ photoId, contributionId: entry.contributionId })))
    .sort((a, b) => compare(a.photoId, b.photoId))
    .map((photo) => row('contribution_photo', { photo_id: photo.photoId, contribution_id: photo.contributionId }));
}

function line(values: readonly string[]): string {
  return `${values.map((value) => `"${value}"`).join(',')}\r\n`;
}

/**
 * The rows of each item type. A Record over the generated item types, so a
 * new type in the contract fails the type check until it is exported.
 */
function rowsByType(items: ExportItems): Record<ExportCsvItemType, () => Row[]> {
  return {
    profile: () => (items.profile === undefined ? [] : [row('profile', items.profile satisfies Profile)]),
    shelf_entry: () => items.shelfEntries.map((entry: ShelfEntry) => row('shelf_entry', withFinished(entry))),
    brew: () => items.brews.map((brew: Brew) => row('brew', brew)),
    recipe: () => items.recipes.map((recipe: Recipe) => row('recipe', recipe)),
    // The user-side PHOTO# item; no route returns it as JSON (ADR 0016).
    label_photo: () => items.labelPhotos.map((photo) => row('label_photo', { photo_id: photo.photoId, bean_id: photo.beanId })),
    // The caller's own feedback (contract 0.16.0, ADR 0043), in the order the store gave it (ascending creation time).
    feedback: () => items.feedback.map((entry) => feedbackRow(entry)),
    // The contributor code, submissions and their photos (ADR 0069 point 8).
    contributor: () => (items.contributor === undefined ? [] : [contributorRow(items.contributor)]),
    contribution: () => (items.contributions ?? []).map((entry) => contributionRow(entry)),
    contribution_photo: () => contributionPhotoRows(items.contributions ?? []),
    // By day, in the order the store gave.
    coach_rating: () => items.coachRatings.map((entry) => coachRatingRow(entry)),
  };
}

/**
 * The CSV file of `items`. Rows of each type are sorted by ascending id here
 * as well, so the order never depends on the store. Throws ExportShapeError
 * or ExportTooLargeError.
 */
export function exportCsv(items: ExportItems, maxBytes = MAX_EXPORT_BYTES): string {
  const sorted: ExportItems = {
    ...(items.profile === undefined ? {} : { profile: items.profile }),
    shelfEntries: [...items.shelfEntries].sort((a, b) => compare(a.shelf_entry_id, b.shelf_entry_id)),
    brews: [...items.brews].sort((a, b) => compare(a.brew_id, b.brew_id)),
    recipes: [...items.recipes].sort((a, b) => compare(a.recipe_id, b.recipe_id)),
    labelPhotos: [...items.labelPhotos].sort((a, b) => compare(a.photoId, b.photoId)),
    // Stable: equal times stay in the order the store gave (storage order).
    feedback: [...items.feedback].sort((a, b) => compare(a.createdAt, b.createdAt)),
    coachRatings: [...items.coachRatings].sort((a, b) => compare(a.day, b.day)),
    contributor: items.contributor,
    contributions: [...(items.contributions ?? [])].sort((a, b) => compare(a.contributionId, b.contributionId)),
  };
  const byType = rowsByType(sorted);
  const parts = [line(EXPORT_CSV_COLUMNS)];
  // Bytes, not characters: a feedback message may hold non-ASCII text (everything else is ASCII).
  let size = Buffer.byteLength(parts[0] ?? '', 'utf8');
  for (const itemType of EXPORT_CSV_ITEM_TYPES) {
    for (const fields of byType[itemType]()) {
      const text = line(EXPORT_CSV_COLUMNS.map((column) => fields.get(column) ?? ''));
      size += Buffer.byteLength(text, 'utf8');
      if (size > maxBytes) throw new ExportTooLargeError('the export is over the response limit');
      parts.push(text);
    }
  }
  const csv = parts.join('');
  if (Buffer.byteLength(csv, 'utf8') > maxBytes) throw new ExportTooLargeError('the export is over the response limit');
  return csv;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The 200 response: the CSV as UTF-8 text, never cached. */
export function csvResponse(csv: string): ApiResult {
  return {
    statusCode: 200,
    headers: { 'content-type': EXPORT_CONTENT_TYPE, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    body: csv,
    isBase64Encoded: false,
  };
}
