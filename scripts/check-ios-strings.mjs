#!/usr/bin/env node
// Checks the iOS String Catalog on Linux (backlog M0-T6), so a missing
// translation fails before a Mac ever builds the app:
// - ios/Cupmark/Localizable.xcstrings has source language `en` and, for every
//   key, a translated, non-empty value in each language of contracts/i18n
//   (en and de), with no plural or device variations (none are used yet),
//   and `extractionState: manual`, so Xcode does not mark it stale;
// - every key in ios/Cupmark/L10n.swift is in the catalog, and every catalog
//   key is in L10n.swift (no orphans);
// - no other Swift file under ios/ shows a string literal through a UI call
//   (Text, Label, Button, navigationTitle, accessibilityLabel and the others
//   in UI_CALLS): not as the first argument, not on the line after the call,
//   not anywhere inside Text(verbatim:), and not through a name bound to a
//   literal in the same file (`let title = "Hi"` then `Text(title)`). UI text
//   goes through L10n; vocabulary labels use Text(verbatim:) with a
//   VocabularyStore label. See literalUiStrings for the exact rule.
// - ios/Cupmark/InfoPlist.xcstrings (M2-T13) passes the same catalog rules and
//   localises exactly the permission strings (`INFOPLIST_KEY_NS...UsageDescription`)
//   of the app target in ios/Cupmark.xcodeproj/project.pbxproj, with an English
//   value equal to the build setting. See checkInfoPlistCatalog.
//
// - an explanation longer than two small lines sits behind the info icon (M2-T109):
//   a catalog key that is a footer or a note (its last part starts with `footer` or is `note`) and is longer than
//   more than two lines on the smallest phone (SMALLEST_PHONE, CHARS_PER_LINE) may only be used through `InfoNote(`,
//   `InfoRow(` or `InfoButton(`, or be one of the texts that must stay visible (STAYS_VISIBLE: the paywall terms). See checkExplanations.
//
// Needs Node 22 and `npm ci` in contracts/ (for the language list).
// Usage: node scripts/check-ios-strings.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGES } from '../contracts/lib/vocabulary.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(root, 'ios', 'Cupmark');
export const CATALOG_FILE = join(appDir, 'Localizable.xcstrings');
export const KEYS_FILE = join(appDir, 'L10n.swift');
/** The generated tutorial data: its step-text keys count as used (M10-T7). */
export const TUTORIAL_DATA_FILE = join(appDir, 'Generated', 'Tutorials.swift');
export const INFOPLIST_CATALOG_FILE = join(appDir, 'InfoPlist.xcstrings');
/** The explanations of origins, varieties and processes (M7-T114): keys are built from vocabulary ids, so they are not in L10n.swift; the app's unit tests check them against the vocabulary. */
export const EXPLANATIONS_CATALOG_FILE = join(appDir, 'AttributeExplanations.xcstrings');
/** The words of the dial-in changes (M12-T21): keys are built from the change ids of contracts/reference/dialin.v1.json, so they are not in L10n.swift; the app's unit tests check them against that file. */
export const DIALIN_CATALOG_FILE = join(appDir, 'DialInPhrases.xcstrings');
export const PROJECT_FILE = join(root, 'ios', 'Cupmark.xcodeproj', 'project.pbxproj');

/** Number of format placeholders (`%@`, `%1$@`, `%d`, `%lld`) in a catalog key or value. */
export function placeholderCount(text) {
  return (text.match(/%(?:\d+\$)?(?:l{0,2}[dfs]|@)/g) ?? []).length;
}

/** Problems with a parsed .xcstrings catalog. */
export function checkCatalog(catalog, languages = LANGUAGES) {
  const problems = [];
  if (catalog?.sourceLanguage !== languages[0]) {
    problems.push(`sourceLanguage is ${JSON.stringify(catalog?.sourceLanguage)}, expected ${languages[0]}`);
  }
  const strings = catalog?.strings;
  if (strings === null || typeof strings !== 'object' || Array.isArray(strings)) {
    problems.push('catalog has no "strings" object');
    return problems;
  }
  for (const [key, entry] of Object.entries(strings)) {
    if (entry?.shouldTranslate === false) problems.push(`${key}: shouldTranslate is false; every UI string is translated`);
    // The catalog is kept by hand and L10n.swift is generated from it; "manual" stops Xcode from
    // marking an entry stale when its extraction does not find the key.
    if (entry?.extractionState !== 'manual') {
      problems.push(`${key}: extractionState is ${JSON.stringify(entry?.extractionState)}, expected "manual"`);
    }
    const localizations = entry?.localizations ?? {};
    for (const lang of languages) {
      const unit = localizations[lang]?.stringUnit;
      if (localizations[lang]?.variations !== undefined) {
        problems.push(`${key}: ${lang} uses variations, which this check does not cover yet`);
      } else if (unit === undefined) {
        problems.push(`${key}: no ${lang} value`);
      } else if (unit.state !== 'translated') {
        problems.push(`${key}: ${lang} state is ${JSON.stringify(unit.state)}, expected "translated"`);
      } else if (typeof unit.value !== 'string' || unit.value.trim() === '') {
        problems.push(`${key}: ${lang} value is empty`);
      } else if (placeholderCount(unit.value) !== placeholderCount(key)) {
        // A value that drops or adds a `%@` shows a broken or truncated sentence.
        problems.push(`${key}: ${lang} value has ${placeholderCount(unit.value)} placeholders, the key has ${placeholderCount(key)}`);
      }
    }
    for (const lang of Object.keys(localizations)) {
      if (!languages.includes(lang)) problems.push(`${key}: unexpected language ${lang}`);
    }
  }
  return problems;
}

/**
 * The keys of L10n.swift, in source order: the literal of each
 * `LocalizedStringKey` member (`{ "a.b" }`), and of each `String` member that
 * looks its key up with `String(localized:)` (`{ String(localized: "a.b") }`,
 * for text that is not shown through SwiftUI, such as VoiceOver announcements),
 * also as a function whose String parameters are interpolated, each `%@` in the
 * key (`func f(time: String) -> String { String(localized: "a.b \(time)") }`
 * is `a.b %@`).
 */
export function keysInL10n(source) {
  const keys = [];
  // A `String` member's literal may interpolate String parameters
  // (`String(localized: "a.b \(time)")`); each one is `%@` in the catalog key.
  // An optional `, bundle: name` after the literal lets a test look the key up in one language.
  const pattern = /(?::|->)\s*(?:LocalizedStringKey\s*\{\s*"([^"\\]+)"|String\s*\{\s*String\(localized:\s*"((?:[^"\\]|\\\([A-Za-z_][A-Za-z0-9_]*\))+)"\s*(?:,\s*bundle:\s*[A-Za-z_][A-Za-z0-9_]*\s*)?\))\s*\}/g;
  for (const match of source.matchAll(pattern)) {
    keys.push(match[1] ?? match[2].replace(/\\\([A-Za-z_][A-Za-z0-9_]*\)/g, '%@'));
  }
  // A `Text` member that interpolates the Text of a LocalizedStringKey parameter (M2-T115, the info icon's label
  // "More about <section>"): `func f(section: LocalizedStringKey) -> Text { Text("a.b \(Text(section))") }` is `a.b %@`.
  const textPattern = /->\s*Text\s*\{\s*Text\(\s*"((?:[^"\\]|\\\(Text\([A-Za-z_][A-Za-z0-9_]*\)\))+)"\s*\)\s*\}/g;
  for (const match of source.matchAll(textPattern)) {
    keys.push(match[1].replace(/\\\(Text\([A-Za-z_][A-Za-z0-9_]*\)\)/g, '%@'));
  }
  return keys;
}

/**
 * The step-text keys of the generated tutorial data (M10-T7): `textKey: "tutorial.<method>.<step>"` in
 * ios/Cupmark/Generated/Tutorials.swift, written by scripts/generate-ios-tutorials.mjs from the reference files. They are
 * not written in L10n.swift (there are 97 of them), so the checker reads them from the generated file instead.
 */
export function keysInTutorialData(source) {
  return [...source.matchAll(/textKey:\s*"([^"\\]+)"/g)].map((match) => match[1]);
}

/**
 * The rule counts LINES on the smallest supported phone, not characters (M2-T114). The iPhone SE class is 375 points
 * wide; a footer sits inside the list's 16-point margins and the row's 16-point insets, so 375 - 64 = 311 points of
 * footnote text (13 pt, an average glyph of about 6.5 pt in English and German) = 47 characters a line. An
 * explanation that takes more than two lines at the default text size goes behind the info icon, in both languages.
 */
export const SMALLEST_PHONE = { width: 375, margins: 64, glyph: 6.5 };
export const CHARS_PER_LINE = Math.floor((SMALLEST_PHONE.width - SMALLEST_PHONE.margins) / SMALLEST_PHONE.glyph);
export const MAX_EXPLANATION_LINES = 2;

/** How many lines `text` takes when wrapped greedily at word boundaries (a word wider than a line is broken). */
export function wrappedLines(text, perLine = CHARS_PER_LINE) {
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = word.length;
    if (used > 0 && used + 1 + rest <= perLine) {
      used += 1 + rest;
      continue;
    }
    if (used > 0) lines += 1;
    while (rest > perLine) {
      lines += 1;
      rest -= perLine;
    }
    used = rest;
  }
  return lines;
}

/**
 * Footers and notes that the law or the store requires on the screen, so they never move behind the info icon:
 * the paywall's renewal and cancellation terms (App Store 3.1.2). The consent text is behind the icon in Settings
 * since M2-T114 (one summary sentence beside the toggle); onboarding's consent screen has it
 * behind the icon too, under three short lines (M14-T21, owner 2026-12-07). The lawyer preview's consent screen keeps
 * the note of the offers switch visible (the owner confirmed the text and its place, 2026-12-21), and the local-only
 * note stands where a community feature would be: a person must read at once why it is not there.
 */
export const STAYS_VISIBLE = new Set(['paywall.terms', 'consent.offers.note', 'consent.localonly.note']);

/** The L10n member of each plain key: `static var shelfEntryDelete: LocalizedStringKey { "shelf.entry.delete" }`. */
export function l10nNames(source) {
  const names = new Map();
  for (const match of source.matchAll(/static var (\w+): LocalizedStringKey\s*\{\s*"([^"\\]+)"/g)) names.set(match[2], match[1]);
  return names;
}

/**
 * Problems with explanation texts: a footer or note key longer than the limit must be used only through the info
 * component. `sources` are the Swift files other than L10n.swift as `{ file, text }`.
 *
 * What it does NOT see, and skips without a word: a key whose last part is neither `footer...` nor `note`, and a key
 * with no `static var` in L10n.swift (a `static func`, or a key written out at the use). Name a new explanation
 * `...footer` or `...note` and give it a `static var`, or check it by eye on the smallest phone.
 */
export function checkExplanations(catalog, l10nSource, sources, perLine = CHARS_PER_LINE) {
  const problems = [];
  const names = l10nNames(l10nSource);
  for (const [key, entry] of Object.entries(catalog?.strings ?? {})) {
    const last = key.split('.').at(-1);
    if (!(last.startsWith('footer') || last === 'note') || STAYS_VISIBLE.has(key)) continue;
    const en = entry?.localizations?.en?.stringUnit?.value ?? '';
    const de = entry?.localizations?.de?.stringUnit?.value ?? '';
    if (wrappedLines(en, perLine) <= MAX_EXPLANATION_LINES && wrappedLines(de, perLine) <= MAX_EXPLANATION_LINES) continue;
    const name = names.get(key);
    if (name === undefined) continue;
    for (const { file, text } of sources) {
      text.split('\n').forEach((line, index) => {
        if (new RegExp(`L10n\\.${name}\\b`).test(line) && !/Info(?:Note|Row|Button|Spec)\(/.test(line)) {
          problems.push(`${file}:${index + 1}: ${key} takes more than ${MAX_EXPLANATION_LINES} lines (${wrappedLines(en, perLine)} en, ${wrappedLines(de, perLine)} de) on the smallest phone; show it through InfoNote or InfoButton, or shorten it`);
        }
      });
    }
  }
  return problems;
}


/**
 * The longest header title that fits one line on the smallest phone at the default text size (M2-T114). A section
 * header (`ThemeSectionHeader`, title2 rounded, about 11.5 pt a character) has 375 - 64 = 311 points; the bean icon
 * (40 pt with its gap) and the info icon (44 pt with its gap) take 84 of them, and the title may shrink to 70 %:
 * (311 - 84) / 0.7 / 11.5 = 28 characters; 24 leaves room for the rule and the rounding of the estimate.
 */
export const HEADER_MAX_CHARS = 24;

/**
 * Titles that are not built with a header view (M2-T115): the navigation titles of the paywall, the account deletion
 * screen and the statistics, and the title views of the paywall's intro card, the deletion progress and the sign-in
 * screen. Each is one line at the default text size in English and German, so it is held to the header limit. The
 * check reads these keys by name; a key that is gone from the catalogue fails, so the list cannot go stale.
 */
export const TITLE_KEYS = [
  'paywall.title',
  'paywall.intro.title',
  'account_deletion.title',
  'account_deletion.progress.title',
  'sign_in.title',
  'statistics.title',
];

/**
 * Problems with header titles: every `L10n.<name>` given as the title of a section header, a collapsible group or a
 * form header, in English and German, may be at most `max` characters. `sources` are as for checkExplanations.
 */
export function checkHeaders(catalog, l10nSource, sources, max = HEADER_MAX_CHARS, titleKeys = TITLE_KEYS) {
  const problems = [];
  const names = new Map([...l10nNames(l10nSource)].map(([key, name]) => [name, key]));
  const pattern = /\b(?:ThemeFormHeader|ThemeBeanFormHeader|ThemeSectionHeader|HomeSectionHead|CollapsibleSectionHeader|CollapsibleFormSection|ThemeBeanHeader)\(\s*title:\s*L10n\.(\w+)/g;
  const seen = new Set();
  for (const { file, text } of sources) {
    for (const match of text.matchAll(pattern)) {
      const key = names.get(match[1]);
      if (key === undefined || seen.has(key)) continue;
      seen.add(key);
      for (const lang of ['en', 'de']) {
        const value = catalog?.strings?.[key]?.localizations?.[lang]?.stringUnit?.value ?? '';
        if (value.length > max) problems.push(`${file}: header ${key} (${lang}) is ${value.length} characters, over ${max}: it would wrap to two lines on the smallest phone; shorten it`);
      }
    }
  }
  for (const key of titleKeys) {
    for (const lang of ['en', 'de']) {
      const value = catalog?.strings?.[key]?.localizations?.[lang]?.stringUnit?.value;
      if (value === undefined) problems.push(`title ${key} (${lang}) is not in the catalogue`);
      else if (value.length > max) problems.push(`title ${key} (${lang}) is ${value.length} characters, over ${max}: it would wrap to two lines on the smallest phone; shorten it`);
    }
  }
  return problems;
}

/**
 * Problems with the placement of info icons (M2-T116): an icon never sits alone in a row. `InfoRow` and `InfoNote`
 * (an icon alone under a card) are gone; the icon goes in a header plate (`info:` of a header, `InfoSpec`) or beside
 * its own control. `sources` are as for checkExplanations; the component file itself is not checked.
 */
export function checkNoLoneInfo(sources) {
  const problems = [];
  for (const { file, text } of sources) {
    if (file.endsWith('Theme/InfoButton.swift')) continue;
    text.split('\n').forEach((line, index) => {
      if (/\bInfo(?:Row|Note)\b/.test(line) && !/^\s*\/\//.test(line)) {
        problems.push(`${file}:${index + 1}: an info icon alone in a row; put it in a header plate (info: InfoSpec) or beside its control`);
      }
    });
  }
  return problems;
}

/** Problems with the keys used in code against the catalog. */
export function checkKeys(codeKeys, catalogKeys) {
  const problems = [];
  const seen = new Set();
  for (const key of codeKeys) {
    if (seen.has(key)) problems.push(`L10n.swift: key ${key} is declared twice`);
    seen.add(key);
    if (!catalogKeys.includes(key)) problems.push(`L10n.swift: key ${key} is not in Localizable.xcstrings`);
  }
  for (const key of catalogKeys) {
    if (!seen.has(key)) problems.push(`Localizable.xcstrings: key ${key} is not used in L10n.swift`);
  }
  return problems;
}

/**
 * The permission strings set as build settings in project.pbxproj
 * (`INFOPLIST_KEY_NSCameraUsageDescription = "...";`), as a map from the
 * Info.plist key to the set of values found (one per build configuration).
 */
export function usageDescriptionSettings(pbxproj) {
  const found = new Map();
  const pattern = /^\s*INFOPLIST_KEY_(NS[A-Za-z]+UsageDescription)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))\s*;/gm;
  for (const match of pbxproj.matchAll(pattern)) {
    const value = match[2] !== undefined ? match[2].replace(/\\(.)/g, '$1') : match[3];
    if (!found.has(match[1])) found.set(match[1], new Set());
    found.get(match[1]).add(value);
  }
  return found;
}

/**
 * Problems with InfoPlist.xcstrings against the project: the catalog rules of
 * checkCatalog, every usage description of the project in the catalog and no
 * other key, one value per key across configurations, and the catalog's
 * source-language value equal to it.
 */
export function checkInfoPlistCatalog(catalog, pbxproj, languages = LANGUAGES) {
  const problems = checkCatalog(catalog, languages);
  const settings = usageDescriptionSettings(pbxproj);
  const strings = catalog?.strings ?? {};
  for (const [key, values] of settings) {
    if (values.size !== 1) problems.push(`${key}: build configurations disagree on the value`);
    const source = strings[key]?.localizations?.[languages[0]]?.stringUnit?.value;
    if (source === undefined) problems.push(`${key}: set in project.pbxproj but not localised`);
    else if (!values.has(source)) problems.push(`${key}: ${languages[0]} value differs from project.pbxproj`);
  }
  for (const key of Object.keys(strings)) {
    if (!settings.has(key)) problems.push(`${key}: not an INFOPLIST_KEY_ usage description in project.pbxproj`);
  }
  return problems;
}

// Calls and modifiers whose first argument is shown to the user. A literal
// there is a LocalizedStringKey that bypasses L10n (or, for Text(verbatim:),
// text that is never translated).
const UI_CALLS = [
  'Text', 'Label', 'Button', 'Toggle', 'Picker', 'Section', 'Menu', 'Link', 'Stepper', 'DatePicker',
  'LabeledContent', 'ContentUnavailableView', 'navigationTitle', 'accessibilityLabel', 'accessibilityHint',
  'accessibilityValue', 'help', 'alert', 'confirmationDialog',
];
const UI_CALL = new RegExp(`\\b(${UI_CALLS.join('|')})\\s*\\(`, 'g');

/**
 * Lexes Swift source just enough for this check. Returns `masked`, the source
 * with every comment and every string literal's contents replaced by spaces
 * (newlines kept, so offsets and line numbers still match), and `strings`,
 * the `[start, end)` offsets of each string literal including its quotes and
 * any raw-string `#`s. Handles line comments, nested block comments, `"..."`, `"""..."""` and
 * `#"..."#`. Interpolations are part of the literal.
 */
export function lexSwift(source) {
  const chars = source.split('');
  const strings = [];
  const blank = (from, to) => {
    for (let k = from; k < to; k += 1) if (chars[k] !== '\n') chars[k] = ' ';
  };
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    if (c === '/' && source[i + 1] === '/') {
      const eol = source.indexOf('\n', i);
      const stop = eol === -1 ? n : eol;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (source[j] === '/' && source[j + 1] === '*') { depth += 1; j += 2; }
        else if (source[j] === '*' && source[j + 1] === '/') { depth -= 1; j += 2; }
        else j += 1;
      }
      blank(i, j);
      i = j;
      continue;
    }
    let hashes = 0;
    while (source[i + hashes] === '#') hashes += 1;
    if (source[i + hashes] === '"') {
      const start = i;
      const open = i + hashes;
      const multi = source.startsWith('"""', open);
      const quote = multi ? '"""' : '"';
      const close = quote + '#'.repeat(hashes);
      let j = open + quote.length;
      let end = -1;
      while (j < n) {
        if (hashes === 0 && source[j] === '\\') { j += 2; continue; }
        if (!multi && source[j] === '\n') break;
        if (source.startsWith(close, j)) { end = j + close.length; break; }
        j += 1;
      }
      if (end === -1) end = j;
      strings.push([start, end]);
      blank(open + quote.length, Math.max(open + quote.length, end - close.length));
      i = end;
      continue;
    }
    i += hashes > 0 ? hashes : 1;
  }
  return { masked: chars.join(''), strings };
}

const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;
const isStringStart = (masked, at) => /^#*"/.test(masked.slice(at, at + 8));

/** Offset just after the parenthesis that closes the one before `from`. */
function closingParen(masked, from) {
  let depth = 1;
  for (let k = from; k < masked.length; k += 1) {
    const ch = masked[k];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      if (depth === 0) return k;
    }
  }
  return masked.length;
}

/**
 * Names bound directly to a string literal in this file, such as
 * `let title = "Hello"` or `var key: LocalizedStringKey = "a.b"`.
 */
export function literalBindings(masked) {
  const names = new Set();
  const pattern = /\b(?:let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*[A-Za-z_][A-Za-z0-9_.]*\??\s*)?=\s*(?=#*")/g;
  for (const match of masked.matchAll(pattern)) names.add(match[1]);
  return names;
}

/**
 * Places in a Swift file where user-visible text does not come from L10n:
 * - `literal`: a string literal as the first argument of a UI call, also when
 *   it sits on a later line than the call (`Text(\n"Hi")`);
 * - `verbatim`: any string literal inside `Text(verbatim: ...)`, including a
 *   fallback such as `?? "n/a"`; verbatim text is never translated, so it may
 *   only show a vocabulary label or other non-literal value;
 * - `variable`: a name bound to a string literal in the same file (`let t =
 *   "Hi"`) passed as the first argument (plain or `verbatim:`), with or
 *   without `self.`.
 * Comments are ignored. Each finding is `{ line, call, reason }`.
 */
export function literalUiStrings(source) {
  const { masked, strings } = lexSwift(source);
  const bound = literalBindings(masked);
  const found = [];
  for (const match of masked.matchAll(UI_CALL)) {
    const call = match[1];
    const open = match.index + match[0].length;
    let at = open;
    while (/\s/.test(masked[at] ?? '')) at += 1;
    const verbatim = /^verbatim\s*:/.exec(masked.slice(at));
    if (verbatim) {
      at += verbatim[0].length;
      while (/\s/.test(masked[at] ?? '')) at += 1;
    }
    const line = lineAt(source, match.index);
    if (verbatim) {
      const close = closingParen(masked, open);
      if (strings.some(([start]) => start >= at && start < close)) {
        found.push({ line, call, reason: 'verbatim' });
        continue;
      }
    } else if (isStringStart(masked, at)) {
      found.push({ line, call, reason: 'literal' });
      continue;
    }
    const name = /^(?:self\s*\.\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*[),]/.exec(masked.slice(at));
    if (name && bound.has(name[1])) found.push({ line, call, reason: 'variable' });
  }
  return found;
}

const REASONS = {
  literal: 'string literal passed to',
  verbatim: 'string literal inside verbatim',
  variable: 'variable bound to a string literal passed to',
};

function swiftFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...swiftFiles(path));
    else if (name.endsWith('.swift')) out.push(path);
  }
  return out;
}

function main() {
  const problems = [];
  let catalog;
  try {
    catalog = JSON.parse(readFileSync(CATALOG_FILE, 'utf8'));
  } catch (err) {
    console.error(`check-ios-strings: FAILED. Cannot read ${relative(root, CATALOG_FILE)}: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
  problems.push(...checkCatalog(catalog).map((p) => `Localizable.xcstrings: ${p}`));
  const catalogKeys = Object.keys(catalog.strings ?? {});
  problems.push(...checkKeys([...keysInL10n(readFileSync(KEYS_FILE, 'utf8')), ...keysInTutorialData(readFileSync(TUTORIAL_DATA_FILE, 'utf8'))], catalogKeys));
  let infoPlistCatalog;
  try {
    infoPlistCatalog = JSON.parse(readFileSync(INFOPLIST_CATALOG_FILE, 'utf8'));
  } catch (err) {
    problems.push(`InfoPlist.xcstrings: cannot read: ${err instanceof Error ? err.message : err}`);
  }
  if (infoPlistCatalog !== undefined) {
    problems.push(
      ...checkInfoPlistCatalog(infoPlistCatalog, readFileSync(PROJECT_FILE, 'utf8')).map((p) => `InfoPlist.xcstrings: ${p}`),
    );
  }
  try {
    const explanations = JSON.parse(readFileSync(EXPLANATIONS_CATALOG_FILE, 'utf8'));
    problems.push(...checkCatalog(explanations).map((p) => `AttributeExplanations.xcstrings: ${p}`));
  } catch (err) {
    problems.push(`AttributeExplanations.xcstrings: cannot read: ${err instanceof Error ? err.message : err}`);
  }
  try {
    const phrases = JSON.parse(readFileSync(DIALIN_CATALOG_FILE, 'utf8'));
    problems.push(...checkCatalog(phrases).map((p) => `DialInPhrases.xcstrings: ${p}`));
  } catch (err) {
    problems.push(`DialInPhrases.xcstrings: cannot read: ${err instanceof Error ? err.message : err}`);
  }
  for (const file of swiftFiles(join(root, 'ios'))) {
    if (file === KEYS_FILE) continue;
    for (const { line, call, reason } of literalUiStrings(readFileSync(file, 'utf8'))) {
      problems.push(`${relative(root, file)}:${line}: ${REASONS[reason]} ${call}; use a key from L10n`);
    }
  }
  const sources = swiftFiles(join(root, 'ios'))
    .filter((file) => file !== KEYS_FILE)
    .map((file) => ({ file: relative(root, file), text: readFileSync(file, 'utf8') }));
  problems.push(...checkExplanations(catalog, readFileSync(KEYS_FILE, 'utf8'), sources));
  problems.push(...checkHeaders(catalog, readFileSync(KEYS_FILE, 'utf8'), sources));
  problems.push(...checkNoLoneInfo(sources));
  if (problems.length > 0) {
    console.error('check-ios-strings: FAILED');
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`check-ios-strings: ok (${catalogKeys.length} keys, languages ${LANGUAGES.join(', ')})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
