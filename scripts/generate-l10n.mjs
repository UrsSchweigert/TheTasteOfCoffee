#!/usr/bin/env node
// Generates ios/Cupmark/L10n.swift from the String Catalog (M19-T51).
//
// Inputs:
//   ios/Cupmark/Localizable.xcstrings    every key, with English and German (the source of truth for text)
//   ios/Cupmark/L10n.accessors.json      the accessors a name rule cannot give (the "exceptions")
//   ios/Cupmark/Generated/Tutorials.swift the tutorial step keys, which have no accessor
//
// A catalogue key without an entry in the exceptions file gets the default accessor:
//   static var <camelCase of the key, split at . and _>: LocalizedStringKey { "<key>" }
// This works for a key without placeholders. A key with `%@` placeholders, a `String` or `Text`
// accessor, or a name that is not the camelCase of the key needs an entry in L10n.accessors.json:
//   { "key": "a.b_c", "name": "other" }                                     a renamed LocalizedStringKey var
//   { "key": "a.b", "name": "x", "kind": "string" }                         a String var (VoiceOver, alerts)
//   { "key": "a.b %@", "name": "x", "kind": "function", "params": "_ v: String, bundle: Bundle = .main", "args": ["v"] }
//   { "key": "a.b %@", "name": "x", "kind": "text", "params": "subject: LocalizedStringKey", "args": ["subject"] }
// `args` are the parameter names, in the order of the `%@` in the key. A function whose `params`
// contain `bundle: Bundle` looks the key up in that bundle (tests pass a language's .lproj).
//
// The members are written sorted by key, so the output is the same on every run.
//
// Usage: node scripts/generate-l10n.mjs [--check]
//   --check writes nothing and exits 1 when the committed file differs from a fresh generation,
//   or when the catalogue and the exceptions file disagree (unknown key, missing exception, English or
//   German value missing).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(root, 'ios', 'Cupmark');
export const CATALOG_FILE = join(appDir, 'Localizable.xcstrings');
export const ACCESSORS_FILE = join(appDir, 'L10n.accessors.json');
export const TUTORIAL_DATA_FILE = join(appDir, 'Generated', 'Tutorials.swift');
export const GENERATED_FILE = join(appDir, 'L10n.swift');

const KINDS = new Set(['key', 'string', 'function', 'text']);
const SWIFT_KEYWORDS = new Set(['default', 'in', 'is', 'as', 'do', 'if', 'for', 'let', 'var', 'func', 'case', 'else', 'self', 'init', 'true', 'false', 'nil']);

/** The default accessor name of a key: `sign_in.apple_button` is `signInAppleButton`. */
export function accessorName(key) {
  const parts = key.replace(/ %@/g, '').split(/[._]/).filter(Boolean);
  return parts[0] + parts.slice(1).map((p) => p[0].toUpperCase() + p.slice(1)).join('');
}

const placeholders = (text) => (text.match(/%@/g) ?? []).length;

/** The tutorial step keys: used by the app straight from the generated data, with no accessor. */
export function tutorialKeys(swiftSource) {
  return new Set([...swiftSource.matchAll(/textKey:\s*"([^"\\]+)"/g)].map((m) => m[1]));
}

/**
 * The accessors, sorted by key: `{ key, name, kind, params, args }`. Throws an Error listing every problem.
 * @param catalog parsed Localizable.xcstrings
 * @param exceptions parsed L10n.accessors.json
 * @param skipKeys keys that get no accessor (the tutorial step texts)
 */
export function buildAccessors(catalog, exceptions, skipKeys = new Set()) {
  const problems = [];
  const strings = catalog?.strings ?? {};
  const byKey = new Map();
  for (const entry of exceptions) {
    if (byKey.has(entry.key)) problems.push(`L10n.accessors.json: key ${entry.key} is listed twice`);
    byKey.set(entry.key, entry);
    if (!(entry.key in strings)) problems.push(`L10n.accessors.json: key ${entry.key} is not in Localizable.xcstrings`);
    const kind = entry.kind ?? 'key';
    if (!KINDS.has(kind)) problems.push(`L10n.accessors.json: ${entry.key}: unknown kind ${JSON.stringify(entry.kind)}`);
    if (typeof entry.name !== 'string' || !/^[a-z][A-Za-z0-9]*$/.test(entry.name)) problems.push(`L10n.accessors.json: ${entry.key}: bad name ${JSON.stringify(entry.name)}`);
    if ((kind === 'function' || kind === 'text') && typeof entry.params !== 'string') problems.push(`L10n.accessors.json: ${entry.key}: ${kind} needs "params"`);
    if ((kind === 'function' || kind === 'text') && (entry.args ?? []).length !== placeholders(entry.key)) {
      problems.push(`L10n.accessors.json: ${entry.key}: "args" must list one name for each %@ of the key`);
    }
    if ((kind === 'key' || kind === 'string') && placeholders(entry.key) > 0) problems.push(`L10n.accessors.json: ${entry.key}: a key with %@ needs kind function or text`);
  }
  const accessors = [];
  const names = new Map();
  for (const key of Object.keys(strings).sort(compare)) {
    if (skipKeys.has(key)) continue;
    for (const lang of ['en', 'de']) {
      const value = strings[key]?.localizations?.[lang]?.stringUnit?.value;
      if (typeof value !== 'string' || value.trim() === '') problems.push(`${key}: no ${lang} value`);
    }
    if (/["\\]/.test(key)) problems.push(`${key}: a key with a quote or backslash cannot be written as an accessor`);
    const entry = byKey.get(key);
    if (entry === undefined && placeholders(key) > 0) {
      problems.push(`${key}: has %@ placeholders, so it needs an entry in L10n.accessors.json`);
      continue;
    }
    const accessor = { kind: 'key', ...(entry ?? { name: accessorName(key) }), key };
    accessor.kind ??= 'key';
    if (SWIFT_KEYWORDS.has(accessor.name)) problems.push(`${key}: ${accessor.name} is a Swift keyword; give it an entry with another name`);
    if (names.has(accessor.name)) problems.push(`${key}: accessor name ${accessor.name} is also used by ${names.get(accessor.name)}`);
    names.set(accessor.name, key);
    accessors.push(accessor);
  }
  for (const entry of exceptions) {
    if (skipKeys.has(entry.key)) problems.push(`L10n.accessors.json: key ${entry.key} is a tutorial step text and has no accessor`);
  }
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return accessors;
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The literal of a function's key: each `%@` becomes the next argument. */
function interpolated(key, args, wrap) {
  let index = 0;
  return key.replace(/%@/g, () => `\\(${wrap(args[index++])})`);
}

/** One member of `enum L10n`, on one line (scripts/check-ios-strings.mjs reads them with a line pattern). */
export function renderAccessor(a) {
  switch (a.kind) {
    case 'key':
      return `    static var ${a.name}: LocalizedStringKey { "${a.key}" }`;
    case 'string':
      return `    static var ${a.name}: String { String(localized: "${a.key}") }`;
    case 'text':
      return `    static func ${a.name}(${a.params}) -> Text { Text("${interpolated(a.key, a.args, (n) => `Text(${n})`)}") }`;
    default: {
      const bundle = /\bbundle:\s*Bundle\b/.test(a.params) ? ', bundle: bundle' : '';
      return `    static func ${a.name}(${a.params}) -> String { String(localized: "${interpolated(a.key, a.args ?? [], (n) => n)}"${bundle}) }`;
    }
  }
}

export function renderSwift(accessors) {
  return [
    'import SwiftUI',
    '',
    '// GENERATED by scripts/generate-l10n.mjs from Localizable.xcstrings and L10n.accessors.json. Do not edit.',
    '// To add a string: add the key with English and German to the catalogue, then run `node scripts/generate-l10n.mjs`.',
    '// A key without placeholders gets the default accessor; for anything else add an entry to L10n.accessors.json first.',
    '',
    '/// Keys of the String Catalog, `Localizable.xcstrings`. Every user-visible',
    '/// string that is not a vocabulary label goes through here; vocabulary labels',
    '/// come from contracts/i18n through `VocabularyStore`. The text of each key and',
    "/// the note on where it appears are in the catalogue's `comment` field.",
    'enum L10n {',
    ...accessors.map(renderAccessor),
    '}',
    '',
  ].join('\n');
}

export function generate() {
  const catalog = JSON.parse(readFileSync(CATALOG_FILE, 'utf8'));
  const exceptions = JSON.parse(readFileSync(ACCESSORS_FILE, 'utf8'));
  const skip = tutorialKeys(readFileSync(TUTORIAL_DATA_FILE, 'utf8'));
  return renderSwift(buildAccessors(catalog, exceptions, skip));
}

function main() {
  const check = process.argv.includes('--check');
  let text;
  try {
    text = generate();
  } catch (err) {
    console.error(`generate-l10n: FAILED\n${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
  if (check) {
    if (readFileSync(GENERATED_FILE, 'utf8') !== text) {
      console.error('generate-l10n: ios/Cupmark/L10n.swift is out of date; run `node scripts/generate-l10n.mjs` and commit it');
      process.exit(1);
    }
    console.log('generate-l10n: L10n.swift is up to date');
    return;
  }
  writeFileSync(GENERATED_FILE, text);
  console.log(`generate-l10n: wrote ${GENERATED_FILE}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
