// The register of free-text exceptions (M19-T19, assessment B4): contracts/free-text-exceptions.json lists every
// place where a string is neither an id nor a server-generated value. Like the other libs, every check is a pure
// function that returns problem strings. The register is the one list; the lints of lib/openapi.mjs and
// lib/admin.mjs still decide whether a marked field is well formed, this one decides that no free-text string
// exists outside the register and that no register entry points at nothing.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { CONTRACTS_DIR } from './vocabulary.mjs';
import { forEachSchema } from './openapi.mjs';

export const REGISTER_FILE = join(CONTRACTS_DIR, 'free-text-exceptions.json');
export const REGISTER_SCHEMA_FILE = join(CONTRACTS_DIR, 'free-text-exceptions.schema.json');
const REPO_ROOT = dirname(CONTRACTS_DIR);
const DECISIONS_DIR = join(REPO_ROOT, 'docs', 'decisions');
/** The eleven exceptions of invariant 1 in CLAUDE.md; each needs at least one entry. */
export const INVARIANT_EXCEPTION_COUNT = 11;

export const loadRegister = (file = REGISTER_FILE) => JSON.parse(readFileSync(file, 'utf8'));
export const loadRegisterSchema = (file = REGISTER_SCHEMA_FILE) => JSON.parse(readFileSync(file, 'utf8'));

const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const escapeKey = (part) => String(part).replaceAll('~', '~0').replaceAll('/', '~1');
const pointerOf = (path) => (typeof path[0] === 'string' && path[0].startsWith('#/')
  ? [path[0], ...path.slice(1).map(escapeKey)].join('/')
  : '#/' + path.map(escapeKey).join('/'));

/**
 * A string schema that is free text: no enum or format, and no pattern unless it carries the typed-text marker x-free-text (the brew question has a pattern) or the response-only marker x-free-text-from (the operator's coupon code has one), and not the raw body of a binary response.
 * The contentMediaType exemption is safe because checkOpenApi allows contentMediaType only on the raw body of an
 * operation's response (RAW_RESPONSE_MEDIA_TYPES), never on a request or a property.
 */
const isFreeTextString = (schema) =>
  isMap(schema) && schema.type === 'string' && !('enum' in schema) && !('format' in schema)
  && !('contentMediaType' in schema) && (!('pattern' in schema) || schema['x-free-text'] !== undefined || schema['x-free-text-from'] !== undefined);

/** Pointers of every free-text string schema of a document. */
export function freeTextPointers(doc) {
  const found = new Map();
  forEachSchema(doc, (schema, path, context) => {
    if (!context.inNot && isFreeTextString(schema)) found.set(pointerOf(path), schema);
  });
  return found;
}

export function validateRegisterShape(register, schema = loadRegisterSchema()) {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(schema);
  return validate(register) ? [] : validate.errors.map((e) => `register ${e.instancePath || '/'}: ${e.message}`);
}

/**
 * @param register the parsed free-text-exceptions.json
 * @param docs `{ openapi, admin }`, the parsed contracts
 * @param options `{ repoRoot }` for the file check; `{ checkFiles: false }` to skip it
 */
export function checkFreeTextRegister(register, docs, options = {}) {
  const problems = validateRegisterShape(register);
  if (problems.length > 0) return problems;
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const entries = register.entries;

  const ids = new Set();
  for (const entry of entries) {
    if (ids.has(entry.id)) problems.push(`entry ${entry.id}: duplicate id`);
    ids.add(entry.id);
  }

  // Every request or response entry names real free-text strings with the right limit; each string sits in one entry.
  const found = { openapi: freeTextPointers(docs.openapi), admin: freeTextPointers(docs.admin) };
  const covered = { openapi: new Map(), admin: new Map() };
  for (const entry of entries) {
    const where = `entry ${entry.id}`;
    const local = entry.direction === 'local only';
    if (local !== (entry.status === 'local')) problems.push(`${where}: direction "local only" and status local go together`);
    if (entry.status === 'in_contract' && entry.contract_paths.length === 0) problems.push(`${where}: status in_contract needs contract_paths`);
    if (entry.status !== 'in_contract' && entry.contract_paths.length > 0) problems.push(`${where}: only status in_contract may have contract_paths`);
    if (entry.status === 'local' && entry.files.length === 0) problems.push(`${where}: a local only entry names its files or screens`);
    for (const file of entry.files) {
      if (options.checkFiles !== false && !existsSync(join(repoRoot, file))) problems.push(`${where}: file ${file} does not exist`);
    }
    for (const adr of entry.adrs) {
      if (options.checkFiles !== false && !adrExists(adr)) problems.push(`${where}: ADR ${adr} has no file in docs/decisions`);
    }
    for (const path of entry.contract_paths) {
      const key = `${path.contract}:${path.pointer}`;
      const node = found[path.contract].get(path.pointer);
      if (node === undefined) {
        problems.push(`${where}: ${key} matches no free-text string property`);
        continue;
      }
      if (covered[path.contract].has(path.pointer)) problems.push(`${where}: ${key} is already listed by entry ${covered[path.contract].get(path.pointer)}`);
      covered[path.contract].set(path.pointer, entry.id);
      if (node.maxLength !== path.max_length) problems.push(`${where}: ${key} max_length ${path.max_length} but the contract says ${node.maxLength}`);
    }
    if (entry.contract_paths.length > 0) {
      const longest = Math.max(...entry.contract_paths.map((p) => p.max_length));
      if (entry.limit.max_characters !== longest) problems.push(`${where}: limit.max_characters ${entry.limit.max_characters} is not the longest path limit ${longest}`);
    }
  }
  for (const contract of ['openapi', 'admin']) {
    for (const pointer of found[contract].keys()) {
      if (!covered[contract].has(pointer)) problems.push(`${contract}:${pointer}: free-text string is not in the register`);
    }
  }

  // Each of the eleven exceptions of invariant 1 has an entry.
  const numbers = new Set(entries.map((e) => e.exception_number).filter((n) => n !== null));
  for (let n = 1; n <= INVARIANT_EXCEPTION_COUNT; n += 1) {
    if (!numbers.has(n)) problems.push(`invariant 1 exception ${n} has no register entry`);
  }
  return problems;
}

const adrExists = (adr) => existsSync(DECISIONS_DIR) && readdirSync(DECISIONS_DIR).some((name) => name.startsWith(`${adr}-`));
