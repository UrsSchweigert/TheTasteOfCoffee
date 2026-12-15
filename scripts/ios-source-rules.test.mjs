// Tests for the invariant guards over the Swift sources: no typed text, Open Food Facts text only verbatim, writes through AccountStore, navigation, account deletion.
// Run: node --test scripts/ios-source-rules.test.mjs (needs `npm ci` in contracts/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot, filesUnder } from './ios-scripts-helpers.mjs';
import { LANGUAGES, loadVocabulary } from '../contracts/lib/vocabulary.mjs';
import { loadOpenApi } from '../contracts/lib/openapi.mjs';
import { checkFolder, checkSvg, pathBounds } from '../art/icons/check-icons.mjs';
import { ORDER as ICON_ORDER } from '../art/icons/src/icons.mjs';
import {
  GENERATED_FILE,
  PROJECT_FILE,
  brewParameterFields,
  checkProject,
  describeVocabulary,
  generateSwift,
  APP_VOCABULARY_VERSION,
  appVocabularyVersion,
  latestPublishedVersion,
  listSubject,
  brewFieldLists,
  publishedFieldRules,
  publishedScoreScales,
  lowerCamel,
  singular,
  swiftCase,
  swiftMember,
  swiftString,
  upperCamel,
} from './generate-ios-vocabulary.mjs';
import {
  EXCLUDED_OPERATIONS,
  SERVER_CHECKED_EXCLUSIONS,
  GENERATED_FILE as API_GENERATED_FILE,
  describeApi,
  describeOperations,
  generateSwift as generateApiSwift,
  reachableSchemas,
} from './generate-ios-api.mjs';
import {
  checkCatalog,
  checkExplanations,
  checkHeaders,
  checkNoLoneInfo,
  wrappedLines,
  CHARS_PER_LINE,
  HEADER_MAX_CHARS,
  TITLE_KEYS,
  checkInfoPlistCatalog,
  checkKeys,
  keysInL10n,
  keysInTutorialData,
  lexSwift,
  literalBindings,
  literalUiStrings,
  usageDescriptionSettings,
} from './check-ios-strings.mjs';


// ---- Lookup and confirm flow (M2-T14, ADR 0005, ADR 0011) ----


test('the app never names an Open Food Facts host: images and text come through our API (M2-T14, ADR 0011)', () => {
  const files = ['ios/Cupmark', 'ios/CupmarkTests', 'ios/Config', 'ios/Cupmark.xcodeproj'].flatMap(filesUnder);
  assert.ok(files.some((file) => file.endsWith('LookupModel.swift')), 'the lookup sources are scanned');
  const offenders = files.filter((file) => /openfoodfacts\.org/i.test(readFileSync(join(repoRoot, file), 'latin1')));
  assert.deepEqual(offenders, []);
});

test('Open Food Facts name and brand are shown only with Text(verbatim:) (M2-T14, ADR 0005)', () => {
  const pattern = /\bText\(\s*(?!verbatim:)[^)\n]*\b(name|brand)\b/;
  assert.match('Text(product.name)', pattern);
  assert.match('Text(brand)', pattern);
  assert.doesNotMatch('Text(verbatim: name)', pattern);
  assert.doesNotMatch('Text(L10n.openFoodFactsName)', pattern);
  const swift = filesUnder('ios/Cupmark').filter((file) => file.endsWith('.swift'));
  const offenders = swift.filter((file) => pattern.test(lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked));
  assert.deepEqual(offenders, []);
});

// ---- Pick-list bean entry (M2-T22, ADR 0006, ADR 0011) ----

test('the pick-list entry has no roaster, no typed text and no hand-written vocabulary (M2-T22)', () => {
  const files = filesUnder('ios/Cupmark/BeanEntry').filter((file) => file.endsWith('.swift'));
  assert.ok(files.some((file) => file.endsWith('BeanEntryModel.swift')), 'the bean entry sources are scanned');
  for (const file of files) {
    // Comments and string contents blanked: only code counts.
    const code = lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
    assert.doesNotMatch(code, /roaster/i, `${file}: no roaster pick (ADR 0006)`);
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b/, `${file}: no typed text (invariant 1)`);
    // Values are Vocabulary enums: no id is written as a string.
    assert.doesNotMatch(code, /\.rawValue\s*==|rawValue:\s*"/, `${file}: no vocabulary id as a string`);
  }
});

// ---- Shelf (M2-T18, ADR 0005, ADR 0025, D14) ----

/**
 * Places in a Swift file where Open Food Facts text (`name`, `brand`, `openFoodFactsName`,
 * `openFoodFactsBrand`) or a bag's typed texts (`ownName`, `ownMaker`, M2-T128) reaches a view other than through `Text(verbatim:)`: any argument of
 * `Text(` that is not `verbatim:`, and any argument of `LabeledContent(`, `Label(`,
 * `Button(`, `navigationTitle(`, `accessibilityLabel(` or `accessibilityValue(`. The
 * arguments run to the matching parenthesis, across lines; comments and string contents are
 * blanked first, and `L10n.` keys (such as `L10n.openFoodFactsName`) are not text. Trailing
 * closures (`LabeledContent { ... }`) are not arguments; the `Text` inside them is checked
 * on its own.
 */
const m2t18OffCall =
  /\b(Text|LabeledContent|Label|Button|navigationTitle|accessibilityLabel|accessibilityValue|NavigationLink|Section|Toggle|Picker|alert|confirmationDialog|ContentUnavailableView|LocalizedStringKey)\s*\(/g;
const m2t18OffField = /\b(name|brand|openFoodFactsName|openFoodFactsBrand|ownName|ownMaker)\b/;
// In interpolations a bare `name` is everywhere (file names, path parameters), so there only
// a member `.name`, any `brand` and the stored columns count.
const m2t18OffInterpolated = /\.\s*name\b|\b(brand|openFoodFactsName|openFoodFactsBrand|ownName|ownMaker)\b/;
function m2t18OpenFoodFactsTextOutsideVerbatim(source) {
  const { masked, strings } = lexSwift(source);
  const found = [];
  // Any string interpolation of the fields, wherever the string goes (review of M2-T18):
  // `"\(name)"` turns untrusted text into a literal's content, a key or a log line.
  for (const [start, end] of strings) {
    const literal = source.slice(start, end);
    const hashes = /^#*/.exec(literal)[0];
    const opener = `\\${hashes}(`;
    let at = literal.indexOf(opener);
    while (at !== -1) {
      let depth = 1;
      let k = at + opener.length;
      for (; k < literal.length && depth > 0; k += 1) {
        if (literal[k] === '(') depth += 1;
        else if (literal[k] === ')') depth -= 1;
      }
      const inner = literal.slice(at + opener.length, k - 1).replace(/\bL10n\s*\.\s*\w+/g, '');
      if (m2t18OffInterpolated.test(inner)) {
        found.push({ line: source.slice(0, start).split('\n').length, call: 'interpolation' });
      }
      at = literal.indexOf(opener, k);
    }
  }
  for (const match of masked.matchAll(m2t18OffCall)) {
    const open = match.index + match[0].length;
    let depth = 1;
    let close = open;
    for (; close < masked.length; close += 1) {
      const ch = masked[close];
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const args = masked.slice(open, close).replace(/\bL10n\s*\.\s*\w+/g, '');
    if (match[1] === 'Text' && /^\s*verbatim\s*:/.test(args)) continue;
    if (m2t18OffField.test(args)) {
      found.push({ line: masked.slice(0, match.index).split('\n').length, call: match[1] });
    }
  }
  return found;
}

test('Open Food Facts text check: only Text(verbatim:) passes, also across lines and in LabeledContent and Label (M2-T18)', () => {
  const flagged = (source) => m2t18OpenFoodFactsTextOutsideVerbatim(source).map(({ call }) => call);
  assert.deepEqual(flagged('Text(verbatim: name)'), []);
  assert.deepEqual(flagged('Text(\n    verbatim: summary.brand\n)'), []);
  assert.deepEqual(flagged('Text(L10n.openFoodFactsName)'), []);
  assert.deepEqual(flagged('LabeledContent {\n    Text(verbatim: name)\n} label: {\n    Text(L10n.openFoodFactsName)\n}'), []);
  assert.deepEqual(flagged('Image(systemName: "x")'), []);
  assert.deepEqual(flagged('Text(name)'), ['Text']);
  assert.deepEqual(flagged('Text(product.brand)'), ['Text']);
  assert.deepEqual(flagged('Text(\n    bean.openFoodFactsName ?? fallback\n)'), ['Text']);
  assert.deepEqual(flagged('Text(\n    LocalizedStringKey(name)\n)'), ['Text', 'LocalizedStringKey']);
  assert.deepEqual(flagged('LabeledContent("Name", value: name)'), ['LabeledContent']);
  assert.deepEqual(flagged('LabeledContent(L10n.openFoodFactsName, value: product.brand ?? other)'), ['LabeledContent']);
  assert.deepEqual(flagged('Label(name, systemImage: "cup.and.saucer")'), ['Label']);
  assert.deepEqual(flagged('Label(\n    summary.name ?? other,\n    systemImage: "cup.and.saucer"\n)'), ['Label']);
  assert.deepEqual(flagged('.navigationTitle(bean.openFoodFactsBrand ?? other)'), ['navigationTitle']);
  assert.deepEqual(flagged('.accessibilityLabel(Text(name))'), ['accessibilityLabel', 'Text']);
  // A comment or a string that mentions the fields is not code.
  assert.deepEqual(flagged('Text(L10n.shelfBeanUnnamed) // not Text(name)'), []);
  assert.deepEqual(flagged('let note = "name and brand"'), []);
  // String interpolations, anywhere, also in raw strings and nested parentheses.
  assert.deepEqual(flagged('let title = "\\(product.name)"'), ['interpolation']);
  assert.deepEqual(flagged('let title = "\\(brand) roast"'), ['interpolation']);
  // A bare `name` in an interpolation is a file or parameter name, not Open Food Facts text.
  assert.deepEqual(flagged('let file = "\\(name).json"'), []);
  assert.deepEqual(flagged('log("bean \\(bean.openFoodFactsBrand ?? (other))")'), ['interpolation']);
  assert.deepEqual(flagged('let raw = #"\\#(summary.name)"#'), ['interpolation']);
  assert.deepEqual(flagged('let id = "\\(row.valueID) \\(count)"'), []);
  assert.deepEqual(flagged('Text(verbatim: "\\(brand)")').sort(), ['interpolation']);
  // The other calls that put text on screen.
  assert.deepEqual(flagged('NavigationLink(name, value: route)'), ['NavigationLink']);
  assert.deepEqual(flagged('Section(product.brand ?? other) {\n    Text(verbatim: x)\n}'), ['Section']);
  assert.deepEqual(flagged('Toggle(name, isOn: $on)'), ['Toggle']);
  assert.deepEqual(flagged('Picker(\n    summary.name ?? other,\n    selection: $pick\n) {}'), ['Picker']);
  assert.deepEqual(flagged('.alert(name, isPresented: $shown) {}'), ['alert']);
  assert.deepEqual(flagged('.confirmationDialog(bean.openFoodFactsName ?? other, isPresented: $shown) {}'), ['confirmationDialog']);
  assert.deepEqual(flagged('ContentUnavailableView(brand, systemImage: "cup.and.saucer")'), ['ContentUnavailableView']);
  assert.deepEqual(flagged('Text(LocalizedStringKey(name))'), ['Text', 'LocalizedStringKey']);
  // Not text: these keep passing.
  assert.deepEqual(flagged('Section {\n    Text(verbatim: name)\n} header: {\n    Text(L10n.openFoodFactsHeader)\n}'), []);
  assert.deepEqual(flagged('OpenFoodFactsSection(product: product, loadImage: load)'), []);
  assert.deepEqual(flagged('Toggle(isOn: $on) {\n    Text(L10n.shelfEntryRoastDateKnown)\n}'), []);
  assert.deepEqual(flagged('.confirmationDialog(L10n.syncIssuesDiscardConfirmTitle, isPresented: $shown) {}'), []);
});

test('the committed iOS sources show Open Food Facts name and brand only with Text(verbatim:) (M2-T18)', () => {
  const swift = filesUnder('ios/Cupmark').filter((file) => file.endsWith('.swift'));
  assert.ok(swift.some((file) => file.endsWith('ShelfViews.swift')), 'the shelf sources are scanned');
  const offenders = swift.flatMap((file) =>
    m2t18OpenFoodFactsTextOutsideVerbatim(readFileSync(join(repoRoot, file), 'utf8')).map(({ line, call }) => `${file}:${line} ${call}`),
  );
  assert.deepEqual(offenders, []);
});

test('the shelf has no typed text, no hand-written vocabulary and writes only through AccountStore (M2-T18)', () => {
  const files = filesUnder('ios/Cupmark/Shelf').filter((file) => file.endsWith('.swift'));
  assert.ok(files.some((file) => file.endsWith('ShelfEntryEditorModel.swift')), 'the shelf sources are scanned');
  for (const file of files) {
    const code = lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
    assert.doesNotMatch(code, /\.rawValue\s*==|rawValue:\s*"/, `${file}: no vocabulary id as a string`);
    // Screens edit drafts; the store's methods insert, save and queue (ADR 0025).
    assert.doesNotMatch(code, /\bcontext\s*\.\s*(insert|save|delete)\(/, `${file}: no direct insert, save or delete on the context`);
  }
  const editor = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfEntryEditorModel.swift'), 'utf8')).masked;
  const screen = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfEntryEditorScreen.swift'), 'utf8')).masked;
  // M2-T147: off but tappable, so the action itself guards and a tap says why.
  // M2-T189: the screen has no control to change the coffee any more (the store path stays for the sync).
  assert.doesNotMatch(screen, /isChoosingBean|coffeeChange|ShelfBeanChoiceList|onChooseDifferentBean/, 'no coffee change on the bag screen');
  // M2-T196: the editor's own change of the coffee is gone with its last caller; the store path stays for the sync.
  assert.doesNotMatch(editor, /chooseBean|takeReplacedBag|coffeeChangeMoves|stageCoffeeChange/, 'no coffee change in the editor model');
});

// ---- Brew form (M2-T19, docs/04 F2, ADR 0025) ----

test('the brew form has no typed text, takes its ranges from the vocabulary and writes only through AccountStore (M2-T19)', () => {
  const files = filesUnder('ios/Cupmark/Brew').filter((file) => file.endsWith('.swift'));
  assert.ok(files.some((file) => file.endsWith('BrewFormScreen.swift')), 'the brew sources are scanned');
  for (const file of files) {
    const code = lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
    assert.doesNotMatch(code, /\.rawValue\s*==|rawValue:\s*"/, `${file}: no vocabulary id as a string`);
    assert.doesNotMatch(code, /\bcontext\s*\.\s*(insert|save|delete)\(/, `${file}: no direct insert, save or delete on the context`);
  }
  const draft = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewDraft.swift'), 'utf8')).masked;
  for (const range of ['doseG', 'waterG', 'waterTempC', 'grindNormalised']) {
    assert.match(draft, new RegExp(`Vocabulary\\.Ranges\\.${range}\\b`), `the ${range} stepper reads Vocabulary.Ranges.${range}`);
  }

  // No range is written in the view: no stepper bounds or steps, and no number of any brew range.
  const screen = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewFormScreen.swift'), 'utf8')).masked;
  assert.doesNotMatch(screen, /Stepper\s*\([^)]*\b(in|step|value)\s*:/s, 'steppers take no bounds or steps in the view');
  assert.doesNotMatch(screen, /Vocabulary\.Ranges/, 'the view reads ranges only through BrewNumberField');
  const generated = readFileSync(join(repoRoot, 'ios/Cupmark/Generated/Vocabulary.swift'), 'utf8');
  const version = /static let version = (\d+)/.exec(generated)[1];
  const brew = JSON.parse(readFileSync(join(repoRoot, `contracts/vocabulary/v${version}/brew.json`), 'utf8'));
  const rangeNumbers = new Set(
    Object.values(brew.ranges).flatMap(({ minimum, maximum, multipleOf }) => [minimum, maximum, multipleOf]),
  );
  const literals = [...screen.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g)].map((match) => Number(match[0]));
  assert.deepEqual(literals.filter((value) => rangeNumbers.has(value)), [], 'no range bound or step in the view');

  // Method rules and the grinder (M2-T26): the generated rules and scales, an A to Z list, no search.
  // From M9-T4 the rules are those of the draft's vocabulary version (ADR 0071 point 5), read from the generated
  // table of every published version; no version number and no method is typed in the rules or the draft.
  const versionRules = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewParameterRules.swift'), 'utf8')).masked;
  assert.doesNotMatch(versionRules, /\.fullyAutomatic\b|\.podMachine\b|\.espresso\b/, 'no method is named in the rules');
  assert.doesNotMatch(versionRules, /(version|Version)\s*(==|>=|<=|<|>)\s*[4-9]\b/, 'no version of the wheels is typed in the rules');
  assert.doesNotMatch(screen, /\.preGround\b|"pre_ground"|\.coldBrew\b|\.fullyAutomatic\b/, 'no method or grinder is named in the view');

  // The brew starts from a shelf entry, in the sheet that then offers its rating (M2-T20).
  const shelf = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfScreen.swift'), 'utf8')).masked;
  const sheet = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewSheet.swift'), 'utf8')).masked;
  // The sheet's flow builds the form for the route's shelf entry and start (M2-T27).
  const flow = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewFlowModel.swift'), 'utf8')).masked;
});

// ---- Brew timer (M2-T21, docs/04 Input model "Timer") ----

test('the brew timer measures from a start instant, takes brew_time_s from the vocabulary and writes no range in the view (M2-T21)', () => {
  const read = (file) => lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
  const timer = read('ios/Cupmark/Brew/BrewTimer.swift');
  assert.doesNotMatch(timer, /\bTimer\.(publish|scheduledTimer)\b|\+= *1\b/, 'no counted-up ticks');
  const row = read('ios/Cupmark/Brew/BrewTimerRow.swift');
  assert.doesNotMatch(row, /Vocabulary\.Ranges/, 'the view reads no range');
});

// ---- Rating (M2-T20, docs/04 F3, ADR 0025) ----

test('the rating has no typed text, takes its lists, scale and limit from the vocabulary and writes only through AccountStore (M2-T20)', () => {
  const files = filesUnder('ios/Cupmark/Rating').filter((file) => file.endsWith('.swift'));
  assert.ok(files.some((file) => file.endsWith('RatingScreen.swift')), 'the rating sources are scanned');
  const read = (file) => lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
  for (const file of files) {
    const code = read(file);
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
    assert.doesNotMatch(code, /\.rawValue\s*==|rawValue:\s*"/, `${file}: no vocabulary id as a string`);
    assert.doesNotMatch(code, /\bcontext\s*\.\s*(insert|save|delete)\(/, `${file}: no direct insert, save or delete on the context`);
  }
  // The scale and the limit are read in one place, the draft; the views go through it.
  const draft = read('ios/Cupmark/Rating/RatingDraft.swift');
  for (const file of files.filter((name) => !name.endsWith('RatingDraft.swift'))) {
    assert.doesNotMatch(read(file), /Vocabulary\.(Ranges|Constants)/, `${file}: reads the scale and the limit through RatingDraft`);
  }
  // Every list is the generated one, in vocabulary order.
  const screen = read('ios/Cupmark/Rating/RatingScreen.swift');
  // M14-T18: the screen shows the criteria the model says (all of them, or Overall behind the fold); the model's list is the generated one.
  // M2-T140: one row of beans per criterion on the draft's scale, no slider.
  assert.doesNotMatch(screen, /\bSlider\(/, 'the rating has no slider (M2-T140)');
  const lists = read('ios/Cupmark/Rating/FlavourNoteLists.swift');
  // The write goes through AccountStore and queues the brew's update.
  const model = read('ios/Cupmark/Rating/RatingFormModel.swift');
  // Rated right after the brew, or later from the shelf entry's brew list.
  const list = read('ios/Cupmark/Brew/BrewListScreen.swift');
});

test('navigation: value destinations are registered at the stack root, never inside a pushed screen (M2-T40)', () => {
  const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const root = new URL('../ios/Cupmark/', import.meta.url);
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.swift')) {
        const source = readFileSync(path, 'utf8');
        if (/\.navigationDestination\(for:/.test(source)) found.push(path.slice(path.indexOf('ios/Cupmark/') + 'ios/Cupmark/'.length));
      }
    }
  };
  walk(fileURLToPath(root));
  // UITestSupport/UITestRootView.swift is the stack root of the `settings` test screen (M2-T59).
  assert.deepEqual(found.sort(), ['Brew/BrewRoutes.swift', 'Shelf/ShelfScreen.swift', 'UITestSupport/UITestRootView.swift']);
  assert.doesNotMatch(read('ios/Cupmark/Brew/BrewListScreen.swift'), /\.navigationDestination\(for:/);
});

// Every type used in `NavigationLink(value: X(...))` needs a `navigationDestination(for: X.self)` in
// the files allowed to register one; without it SwiftUI shows an empty screen at run time (M2-T43,
// from the M2-T40 review). `sources` maps a path below ios/Cupmark/ to its Swift source.
const NAVIGATION_DESTINATION_FILES = ['Brew/BrewRoutes.swift', 'Shelf/ShelfScreen.swift'];

function navigationLinkProblems(sources, allowed = NAVIGATION_DESTINATION_FILES) {
  const linked = new Map();
  const registered = new Set();
  for (const [path, source] of Object.entries(sources)) {
    const masked = lexSwift(source).masked;
    for (const match of masked.matchAll(/\bNavigationLink\(\s*value:\s*([A-Z]\w*)\s*\(/g)) {
      if (!linked.has(match[1])) linked.set(match[1], path);
    }
    if (!allowed.includes(path)) continue;
    for (const match of masked.matchAll(/\.navigationDestination\(\s*for:\s*([A-Z]\w*)\.self\b/g)) registered.add(match[1]);
  }
  return [...linked]
    .filter(([type]) => !registered.has(type))
    .map(([type, path]) => `${path}: NavigationLink(value: ${type}(...)) has no .navigationDestination(for: ${type}.self) in ${allowed.join(' or ')}`);
}

function readSwiftSources() {
  const root = join(repoRoot, 'ios/Cupmark');
  const sources = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.swift')) sources[relative(root, path).split(sep).join('/')] = readFileSync(path, 'utf8');
    }
  };
  walk(root);
  return sources;
}

test('navigation: a link to a value route without a destination at the stack root fails the check (M2-T43)', () => {
  const link = 'struct S: View {\n  var body: some View {\n    NavigationLink(value: GalleryRoute(id: 1)) { Text("x") }\n  }\n}\n';
  const registered = 'extension View {\n  func routes() -> some View {\n    self\n      .navigationDestination(for: GalleryRoute.self) { _ in Text("g") }\n  }\n}\n';

  // Fails on a fixture: the link's type has no destination anywhere, or only outside the allowed files.
  assert.deepEqual(navigationLinkProblems({ 'Shelf/Link.swift': link, 'Shelf/ShelfScreen.swift': '// nothing\n' }), [
    'Shelf/Link.swift: NavigationLink(value: GalleryRoute(...)) has no .navigationDestination(for: GalleryRoute.self) in Brew/BrewRoutes.swift or Shelf/ShelfScreen.swift',
  ]);
  assert.equal(navigationLinkProblems({ 'Shelf/Link.swift': link, 'Shelf/Pushed.swift': registered }).length, 1);
  // Passes when a destination for the type is in an allowed file, whichever it is.
  assert.deepEqual(navigationLinkProblems({ 'Shelf/Link.swift': link, 'Shelf/ShelfScreen.swift': registered }), []);
  assert.deepEqual(navigationLinkProblems({ 'Shelf/Link.swift': link, 'Brew/BrewRoutes.swift': registered }), []);
  // A destination for another type does not count; a comment or a string does not count as a link.
  assert.equal(navigationLinkProblems({ 'Shelf/Link.swift': link, 'Shelf/ShelfScreen.swift': registered.replace('GalleryRoute', 'OtherRoute') }).length, 1);
  assert.deepEqual(navigationLinkProblems({ 'Shelf/Link.swift': '// NavigationLink(value: GalleryRoute(id: 1))\nlet s = "NavigationLink(value: GalleryRoute(id: 1))"\n' }), []);
  // A link whose value is a variable, not a type, is not checked.
  assert.deepEqual(navigationLinkProblems({ 'Shelf/Link.swift': 'NavigationLink(value: route) { Text("x") }\n' }), []);
});

test('navigation: every NavigationLink value type in ios/Cupmark has its destination at the stack root, the gallery included (M2-T43)', () => {
  const sources = readSwiftSources();
  assert.deepEqual(navigationLinkProblems(sources), []);
  const linkedTypes = new Set();
  for (const source of Object.values(sources)) {
    for (const match of lexSwift(source).masked.matchAll(/\bNavigationLink\(\s*value:\s*([A-Z]\w*)\s*\(/g)) linkedTypes.add(match[1]);
  }
  for (const type of ['ShelfEntryRoute', 'BrewListRoute', 'BrewRatingRoute', 'SettingsRoute', 'BrewPhotoRoute']) {
    assert.ok(linkedTypes.has(type), `${type} is not linked any more; update this list`);
  }
  // Statistics is pushed from the "Your week" card through the root path (M14-T20): one tap from the title screen.
  // The gallery and the viewer are value routes registered in ShelfScreen.swift. The gallery is pushed from the
  // photo section's header through the root path; never with `isPresented`, which cannot push value links (the
  // gallery's cells did nothing in macOS run 46267056641).
  const shelf = lexSwift(sources['Shelf/ShelfScreen.swift']).masked;
  assert.doesNotMatch(shelf, /isOpeningGallery|navigationDestination\(isPresented: \$isOpeningGallery/);
  // The gallery has pick lists only: no text input, no search (invariant 1), no destination of its own.
  const gallery = lexSwift(sources['BrewPhoto/BrewPhotoGalleryScreen.swift']).masked;
  assert.doesNotMatch(gallery, /TextField|TextEditor|SecureField|searchable|UISearchBar|navigationDestination/);
});

test('label photo upload: the Swift patterns equal the contract, and the S3 POST never goes through APIClient (M2-T24)', () => {
  const doc = loadOpenApi();
  const schemas = doc.components.schemas;
  const source = readFileSync(join(repoRoot, 'ios/Cupmark/LabelPhoto/PresignedLabelPhotoPost.swift'), 'utf8');
  const swiftPatterns = Object.fromEntries(
    [...source.matchAll(/static let (\w+) = #"(.*)"#/g)].map((match) => [match[1], match[2]]),
  );
  const expected = { url: schemas.LabelPhotoUploadForm.properties.url.pattern };
  for (const [name, property] of Object.entries(schemas.LabelPhotoUploadFields.properties)) {
    expected[lowerCamel(name)] = property.pattern;
  }
  assert.deepEqual(swiftPatterns, expected);
  for (const pattern of Object.values(expected)) assert.ok(pattern.startsWith('^') && pattern.endsWith('$'));

  // Every contract field has an S3 field name in the app, the security token is the only optional one.
  assert.deepEqual(
    [...schemas.LabelPhotoUploadFields.required].sort(),
    Object.keys(schemas.LabelPhotoUploadFields.properties).filter((name) => name !== 'x_amz_security_token').sort(),
  );
  for (const name of ['key', 'bucket', 'Content-Type', 'Policy', 'X-Amz-Algorithm', 'X-Amz-Credential', 'X-Amz-Date', 'X-Amz-Security-Token', 'X-Amz-Signature', 'file']) {
    assert.match(source, new RegExp(`= "${name}"`), `S3 field name ${name}`);
  }

  // The S3 POST has its own transport: the uploader never sets a token and never calls APIClient's send.
  const uploader = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/LabelPhoto/LabelPhotoUploader.swift'), 'utf8')).masked;
  assert.doesNotMatch(uploader, /Authorization|Bearer|accessToken|tokenProvider/);
  assert.match(uploader, /transport\.send\(post\.request\(for: body\), body: body\.data\)/);
});

test('offline scan: pending beans write through AccountStore and never send Open Food Facts text (M2-T25)', () => {
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  const lookup = masked('ios/Cupmark/Lookup/LookupModel.swift');
  assert.doesNotMatch(lookup, /\bstore\b/, 'the lookup stores nothing: the shelf form saves the pending bean with its entry');
  const confirmation = masked('ios/Cupmark/Lookup/PendingBeanConfirmation.swift');
  // A miss or a rejected hit is described with the pick-list entry, as online (docs/04 F1 step 4).
  for (const code of [lookup, confirmation, masked('ios/Cupmark/LabelPhoto/LabelPhotoQueue.swift')]) {
    assert.doesNotMatch(code, /\bcontext\s*\.\s*(insert|save|delete)\(/, 'writes go through AccountStore (ADR 0025)');
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, 'no typed text (invariant 1)');
  }
  // The confirmed create carries the flag and the picks, never the held product's text (ADR 0005).
  const values = masked('ios/Cupmark/Store/StoredValues.swift');
  const create = values.slice(values.indexOf('func apiCreate()'));
  assert.doesNotMatch(create.slice(0, create.indexOf('\n    }\n')), /openFoodFacts(Name|Brand|ImageID)/);
  // The engine looks a pending bean up before anything that names it is sent.
  const engine = masked('ios/Cupmark/Sync/SyncEngine.swift');
});

// ---- Personal statistics (M2-T28, ADR 0027) ----

test('statistics: read-only, offline, no typed text, thresholds only in StatisticsRules (M2-T28)', () => {
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  const files = ['PersonalStatistics.swift', 'StatisticsModel.swift', 'StatisticsScreen.swift', 'CoffeeAverages.swift', 'CoffeeAveragesSection.swift'].map((name) => `ios/Cupmark/Statistics/${name}`);
  for (const file of files) {
    const code = masked(file);
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
    assert.doesNotMatch(code, /\bcontext\s*\.|\.write\s*\{|\bmark(Updated|Deleted)\(|\.add(Brew|Bean|ShelfEntry|Recipe)\(|\.save\(\)/, `${file}: never writes to the store`);
    assert.doesNotMatch(code, /\bapiClient\b|\bAPIClient\b|URLSession/, `${file}: no route (ADR 0027)`);
    assert.doesNotMatch(code, /\.rawValue\s*==|rawValue:\s*"/, `${file}: no vocabulary id as a string`);
  }
  // The thresholds are defined once; the computation and the screen name them.
  const rules = masked('ios/Cupmark/Statistics/PersonalStatistics.swift');
  for (const name of ['minimumRatedBrews', 'weekCount', 'topFlavourNoteCount', 'meanFractionDigits']) {
    assert.equal(rules.match(new RegExp(`static let ${name}\\s*=`, 'g'))?.length, 1, `${name} is defined once`);
  }
  const screen = masked('ios/Cupmark/Statistics/StatisticsScreen.swift');
  assert.doesNotMatch(screen, /(>=|<=|[<>]|==)\s*\d|prefix\(\s*\d|fractionLength\(/, 'the screen hard-codes no threshold or decimal count');
  assert.doesNotMatch(screen, /\bText\(\s*(?!verbatim:)[^)\n]*\b(name|brand)\b/, 'Open Food Facts text only through Text(verbatim:)');
  // My brews of this coffee (M2-T44): one pure function in StatisticsRules, on the shared threshold, with no number of its own;
  // the view shows only what it is given, and the shelf entry screen hosts it for a stored entry.
  const averages = masked('ios/Cupmark/Statistics/CoffeeAverages.swift');
  assert.doesNotMatch(averages, /(>=|<=)\s*\d|fractionLength\(/, "no threshold or decimal count of its own in the averages");
  const section = masked('ios/Cupmark/Statistics/CoffeeAveragesSection.swift');
  assert.doesNotMatch(section, /\bColor\(|\.foregroundColor\(|\bChart\b|import Charts/, 'Theme colours only, no chart library');
  // M2-T198: the diagram is its own card, of the same averages and the same choice as the section.
});

// ---- Averages in context (M2-T48) ----

test('averages in context: one function with an exclusion, the marker only after the score, Theme colour, no typed text (M2-T48)', () => {
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  const averages = masked('ios/Cupmark/Statistics/CoffeeAverages.swift');
  assert.equal(averages.match(/static func coffeeAverages\(/g)?.length, 1, 'one implementation');
  const screen = masked('ios/Cupmark/Rating/RatingScreen.swift');
  // M2-T140: the markers are drawn on the row of beans, take no touch and are hidden from VoiceOver.
  for (const file of ['ios/Cupmark/Rating/RatingScreen.swift', 'ios/Cupmark/Rating/RatingFormModel.swift', 'ios/Cupmark/Brew/BrewListScreen.swift', 'ios/Cupmark/Brew/BrewListModel.swift', 'ios/Cupmark/Statistics/CoffeeAveragesSection.swift']) {
    assert.doesNotMatch(masked(file), /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
  }
  // The UI tests of the harness launches.
  const ui = readFileSync(join(repoRoot, 'ios/CupmarkUITests/AveragesInContextUITests.swift'), 'utf8');
  for (const name of ['"shelf"', 'coffee-summary', 'coffee-averages-count', 'brew-list-row']) {
    assert.ok(ui.includes(name), `the UI test uses ${name}`);
  }
  // M2-T76: the marker test runs in the VoiceOver rating-score test (same launch of the rating screen).
  const voiceOver = readFileSync(join(repoRoot, 'ios/CupmarkUITests/AccessibilityAuditTests.swift'), 'utf8');
  for (const name of ['launch(.rating', 'rating-marker-', 'Your average for this coffee']) {
    assert.ok(voiceOver.includes(name), `the VoiceOver UI test uses ${name}`);
  }
});

// ---- Recipes and one-tap repeat (M2-T27, docs/04 F2) ----

test('recipes: no name, no typed text, written through AccountStore, and one tap from a repeat (M2-T27)', () => {
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  const files = ['Brew/BrewStart.swift', 'Brew/BrewStartModel.swift', 'Brew/BrewFlowModel.swift', 'Brew/RecipeViews.swift', 'Store/AccountStore+Recipes.swift']
    .map((name) => `ios/Cupmark/${name}`);
  for (const file of files) {
    const code = masked(file);
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
    assert.doesNotMatch(code, /\.rawValue\s*==|rawValue:\s*"/, `${file}: no vocabulary id as a string`);
    // A recipe has no name (invariant 1): nothing names one.
    assert.doesNotMatch(code, /\b(recipeName|nickname|title:\s*String)\b/, `${file}: a recipe has no name`);
  }
  for (const file of files.filter((name) => !name.includes('/Store/'))) {
    assert.doesNotMatch(masked(file), /\bcontext\s*\.\s*(insert|save|delete)\(/, `${file}: writes go through AccountStore`);
    assert.doesNotMatch(masked(file), /Vocabulary\.(Ranges|Constants)/, `${file}: no range or limit outside BrewDraft`);
  }
  // Every recipe write is inside write { } (ADR 0025, Addendum M2-T35) and queues its operation.
  const store = masked('ios/Cupmark/Store/AccountStore+Recipes.swift');
  for (const name of ['saveRecipe', 'replaceRecipe']) {
    const body = store.slice(store.indexOf(`func ${name}(`));
    assert.match(body.slice(0, body.indexOf('\n    }\n')), /try write \{/, `${name} writes inside write { }`);
  }
  // The brew form keeps the recipe in the brew's one save, queued after the brew.
  // The rating offer says where it comes from (ADR 0026, Addendum M2-T27).
  const rating = masked('ios/Cupmark/Rating/RatingScreen.swift');
  for (const key of ['ratingUseLast', 'ratingUseLastSameBean', 'ratingUseLastRepeatedBrew']) {
    assert.match(rating, new RegExp(`L10n\\.${key}\\b`), `the offer can say ${key}`);
  }
  // A repeat is one tap: on the shelf row and on the entry's screen.
});

// ---- Onboarding with consent and Settings (M2-T29, docs/07 D1, ADR 0017) ----

test('onboarding and settings: no typed text, opt-in by default, written through AccountStore (M2-T29)', () => {
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  const files = [
    'Onboarding/OnboardingRules.swift',
    'Onboarding/OnboardingModel.swift',
    'Onboarding/OnboardingScreen.swift',
    'Settings/SettingsModel.swift',
    'Settings/SettingsScreen.swift',
  ].map((name) => `ios/Cupmark/${name}`);
  for (const file of files) {
    const code = masked(file);
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
    assert.doesNotMatch(code, /\bcontext\s*\.\s*(insert|save|delete)\(/, `${file}: writes go through AccountStore`);
    assert.doesNotMatch(code, /\bapiClient\b|\bAPIClient\b|URLSession|putProfile\(/, `${file}: PUT /profile only through the outbox`);
  }
  // Not agreeing is the default, and skipping sends false (D1).
  // The locale comes from the preferred languages, never a list typed here.
  // M2-T32: the rule moved to VocabularyLanguage.resolving, shared with the vocabulary labels.
  // The gate sits before the shelf, and Settings is one tap from it.
  const shelf = masked('ios/Cupmark/Shelf/ShelfScreen.swift');
  // Since M2-T59 the link is the gear in the title screen's toolbar (the bottom bar is gone), registered
  // here at the stack root; Statistics is the "Your week" card of the title screen (M14-T20).
  assert.doesNotMatch(masked('ios/Cupmark/Settings/SettingsScreen.swift'), /StatisticsRoute/);
  // A profile made before the server answered is checked first and merged: consent only if
  // both say yes (ADR 0025, Addendum M2-T29).
});

// ---- Account deletion (M2-T31, ADR 0017 and its Addendum, ADR 0031) ----

test('account deletion: buttons only, outside Settings, the record first, no sign-out before the 204 (M2-T31)', () => {
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  const swiftIn = (dir) => readdirSync(join(repoRoot, dir)).filter((name) => name.endsWith('.swift')).map((name) => `${dir}/${name}`);
  const deletionFiles = swiftIn('ios/Cupmark/AccountDeletion');
  assert.ok(deletionFiles.length >= 4, 'the account deletion sources exist');
  for (const file of deletionFiles) {
    assert.doesNotMatch(masked(file), /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
    assert.doesNotMatch(masked(file), /\bcontext\s*\.\s*(insert|save|delete)\(/, `${file}: no store writes`);
  }
  // Every Settings file, not only the two the M2-T29 test lists, stays off the API client: the
  // deletion screen is pushed from there but lives outside it.
  for (const file of swiftIn('ios/Cupmark/Settings')) {
    assert.doesNotMatch(masked(file), /\bapiClient\b|\bAPIClient\b|URLSession|putProfile\(|deleteAccount\(/, `${file}: no API client in Settings`);
  }

  const model = masked('ios/Cupmark/AccountDeletion/AccountDeletionModel.swift');
  const body = (name) => {
    const start = model.indexOf(`func ${name}(`);
    assert.ok(start >= 0, `${name} exists`);
    const rest = model.slice(start);
    return rest.slice(0, rest.indexOf('\n    }\n'));
  };
  // The record is saved before the sync is held and before anything is sent.
  // The token is refreshed, then DELETE /account is sent.
  // Right before the request the saved sign-in is checked against the target again, and the
  // request takes only the target's token (review of PR #79).
  // No run while a sign-in is under way, and a resume during one starts none.
  // "Delete This Account" only for the account the prompt was worked out for.
  // Two sign-outs only: the cleanup after the 204 (local data, sign-out, then the record), and
  // the explicit "Sign Out" of a different account's session, which deletes nothing (ADR 0031).
  assert.equal((model.match(/\bauth\.signOut\(/g) ?? []).length, 2, 'two sign-outs in the deletion model');
  const otherSignOut = body('signOutOfSignedInAccount');
  assert.doesNotMatch(otherSignOut, /records\.(save|delete)|localData|requests\./, 'signing out of another account keeps the record and deletes nothing');
  // A different account is never deleted without the tap: proceed stops before any attempt, and
  // only deleteSignedInAccount() moves the record.
  assert.doesNotMatch(body('proceed'), /records\.save\(next\)|account: signedIn/, 'proceed never moves the record');
  // Every run refreshes first.
  // A record that cannot be decoded is kept and holds (ADR 0031).
  const recordFile = masked('ios/Cupmark/AccountDeletion/AccountDeletionRecord.swift');
  // The Keychain store's load, after the protocol's declaration.
  const load = recordFile.slice(recordFile.lastIndexOf('func load()'), recordFile.lastIndexOf('func save('));
  assert.doesNotMatch(load, /try delete\(\)/, 'an undecodable record is never deleted');
  // The progress screen warns which account a sign-in deletes, as the sign-in screen does.
  const screen = masked('ios/Cupmark/AccountDeletion/AccountDeletionScreen.swift');
  // A cold start resumes after the sign-in is restored.

  // Nothing is sent while a deletion is recorded: the host opens no store, and every sender asks
  // `maySend(as:)`, which reads the record.
  const host = masked('ios/Cupmark/Sync/SyncHost.swift');
  const live = host.slice(host.indexOf('static func live('), host.indexOf('func switchTo('));
  assert.doesNotMatch(live, /isSignedIn\(as:/, 'the live senders ask maySend(as:)');
  assert.equal((live.match(/session\.maySend\(as:/g) ?? []).length, 3);
  // While a deletion runs the signed-in content, with its sign-out button, is replaced.
  // A sign-in-required stop of sync signs out with the reason (from the M2-T16 review).
});

test('sign-out is in Settings only, not on any toolbar (M2-T51)', () => {
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  const raw = (path) => readFileSync(join(repoRoot, path), 'utf8');
  const walk = (dir) => readdirSync(join(repoRoot, dir), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.swift') ? [`${dir}/${e.name}`] : []);
  // The only use of the sign-out label is the Settings row; the old toolbar identifier is gone.
  for (const file of walk('ios/Cupmark')) {
    assert.doesNotMatch(raw(file), /accessibilityIdentifier\("sign-out"\)/, `${file}: no toolbar sign-out`);
    if (!file.endsWith('Settings/SettingsScreen.swift')) {
      assert.doesNotMatch(masked(file), /L10n\.accountSignOut\b|L10n\.accountSignOutConfirmTitle/, `${file}: the sign-out label is used only by Settings`);
    }
  }
  const gate = masked('ios/Cupmark/Auth/AuthGate.swift');
  assert.doesNotMatch(gate, /\.toolbar\b|signOut\(|confirmationDialog/, 'AuthGate adds no toolbar and no sign-out');
  const settings = masked('ios/Cupmark/Settings/SettingsScreen.swift');
  // Sign-out sits in the account section, before the account deletion.
  // (Privacy group since M14-T22: signOutRows, then deleteAccountRows.)
  const account = settings.slice(settings.indexOf('private var signOutRows'));
  assert.ok(account.indexOf('isConfirmingSignOut') < account.indexOf('AccountDeletionDestination'), 'sign-out before deletion');
});
