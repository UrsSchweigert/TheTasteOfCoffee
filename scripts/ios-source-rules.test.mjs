// Tests for the invariant guards over the Swift sources: no typed text, Open Food Facts text only verbatim, writes through AccountStore, navigation, account deletion.
// Run: node --test scripts/ios-source-rules.test.mjs (needs `npm ci` in contracts/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot, filesUnder } from './ios-scripts-helpers.mjs';
import { loadOpenApi } from '../contracts/lib/openapi.mjs';
import {
  GENERATED_FILE,
  generateSwift,
  lowerCamel,
} from './generate-ios-vocabulary.mjs';
import {
  lexSwift,
} from './check-ios-strings.mjs';


/** `SyncEngine.swift` first, then its extensions `SyncEngine+*.swift` (split in M19-T74), as repo paths. */
const syncEngineFamily = () => {
  const dir = 'ios/Cupmark/Sync';
  const extensions = readdirSync(join(repoRoot, dir)).filter((name) => /^SyncEngine\+\w+\.swift$/.test(name)).sort();
  return [`${dir}/SyncEngine.swift`, ...extensions.map((name) => `${dir}/${name}`)];
};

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
  const screen = lexSwift(['', '+Sections', '+Top', '+Support'].map((part) => readFileSync(join(repoRoot, `ios/Cupmark/Shelf/ShelfEntryEditorScreen${part}.swift`), 'utf8')).join('\n')).masked;
  assert.doesNotMatch(screen, /isChoosingBean|coffeeChange|ShelfBeanChoiceList|onChooseDifferentBean/, 'no coffee change on the bag screen');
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

  const versionRules = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewParameterRules.swift'), 'utf8')).masked;
  assert.doesNotMatch(versionRules, /\.fullyAutomatic\b|\.podMachine\b|\.espresso\b/, 'no method is named in the rules');
  assert.doesNotMatch(versionRules, /(version|Version)\s*(==|>=|<=|<|>)\s*[4-9]\b/, 'no version of the wheels is typed in the rules');
  assert.doesNotMatch(screen, /\.preGround\b|"pre_ground"|\.coldBrew\b|\.fullyAutomatic\b/, 'no method or grinder is named in the view');

});

// ---- Brew timer (M2-T21, docs/04 Input model "Timer") ----

test('the brew timer counts no ticks, takes brew_time_s from the vocabulary and its view writes no range (M2-T21)', () => {
  const read = (file) => lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
  const timer = read('ios/Cupmark/Brew/BrewTimer.swift');
  assert.match(timer, /Vocabulary\.Ranges\.brewTimeS\b/, 'the clamp reads Vocabulary.Ranges.brewTimeS');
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
  const draft = read('ios/Cupmark/Rating/RatingDraft.swift');
  for (const file of files.filter((name) => !name.endsWith('RatingDraft.swift'))) {
    assert.doesNotMatch(read(file), /Vocabulary\.(Ranges|Constants)/, `${file}: reads the scale and the limit through RatingDraft`);
  }
  // M19-T71: the rating screen is split over `RatingScreen*.swift` and `RatingPickers.swift`.
  const screen = ['RatingScreen', 'RatingScreen+Sections', 'RatingScreen+SavePill', 'RatingPickers'].map((name) => read(`ios/Cupmark/Rating/${name}.swift`)).join('\n');
  // M14-T18: the screen shows the criteria the model says (all of them, or Overall behind the fold); the model's list is the generated one.
  // M2-T140: one row of beans per criterion on the draft's scale, no slider.
  assert.doesNotMatch(screen, /\bSlider\(/, 'the rating has no slider (M2-T140)');
  const lists = read('ios/Cupmark/Rating/FlavourNoteLists.swift');
  const model = read('ios/Cupmark/Rating/RatingFormModel.swift');
  const list = read('ios/Cupmark/Brew/BrewListScreen.swift');
  assert.match(read('ios/Cupmark/Rating/RatingFormModel.swift'), /Vocabulary\.Criterion\.allCases/);
  assert.match(screen, /ForEach\(Vocabulary\.IntensityDimension\.allCases\)/);
  assert.match(screen, /ForEach\(Vocabulary\.IntensityLevel\.allCases\)/);
  assert.match(read('ios/Cupmark/Rating/FlavourNoteLists.swift'), /ForEach\(Vocabulary\.FlavourCategory\.allCases\)/);
});

test('the scanner stops its camera when its screen goes away (M2-T22)', () => {
  const screen = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Scanner/ScannerScreen.swift'), 'utf8')).masked;
  assert.match(screen, /\.onDisappear\s*\{[^}]*source\?\.stop\(\)/);
  const model = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Scanner/ScannerViewModel.swift'), 'utf8')).masked;
  assert.match(model, /Task\.isCancelled[^}]*source\.stop\(\)/);
});

test('section headers and footers never use secondaryText() on the bare marble (M2-T79)', () => {
  const root = join(repoRoot, 'ios/Cupmark');
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]));
  for (const file of walk(root).filter((f) => f.endsWith('.swift') && !f.includes('/Theme/'))) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/\b(header|footer): \{/g)) {
      let depth = 1;
      let index = match.index + match[0].length;
      while (depth > 0 && index < source.length) {
        if (source[index] === '{') depth += 1;
        if (source[index] === '}') depth -= 1;
        index += 1;
      }
      const body = source.slice(match.index, index);
      assert.doesNotMatch(body, /\.secondaryText\(\)/, `${file.slice(root.length + 1)}: a header or footer uses sectionNotePlate()`);
    }
  }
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
  assert.deepEqual(found.sort(), ['Brew/BrewRoutes.swift', 'Shelf/ShelfScreen+Destinations.swift', 'UITestSupport/UITestRootView.swift']);
  assert.doesNotMatch(read('ios/Cupmark/Brew/BrewListScreen.swift'), /\.navigationDestination\(for:/);
});

// Every type used in `NavigationLink(value: X(...))` needs a `navigationDestination(for: X.self)` in
// the files allowed to register one; without it SwiftUI shows an empty screen at run time (M2-T43,
// from the M2-T40 review). `sources` maps a path below ios/Cupmark/ to its Swift source.
const NAVIGATION_DESTINATION_FILES = ['Brew/BrewRoutes.swift', 'Shelf/ShelfScreen+Destinations.swift'];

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
  assert.deepEqual(navigationLinkProblems({ 'Shelf/Link.swift': link, 'Shelf/ShelfScreen+Destinations.swift': '// nothing\n' }), [
    'Shelf/Link.swift: NavigationLink(value: GalleryRoute(...)) has no .navigationDestination(for: GalleryRoute.self) in Brew/BrewRoutes.swift or Shelf/ShelfScreen+Destinations.swift',
  ]);
  assert.equal(navigationLinkProblems({ 'Shelf/Link.swift': link, 'Shelf/Pushed.swift': registered }).length, 1);
  // Passes when a destination for the type is in an allowed file, whichever it is.
  assert.deepEqual(navigationLinkProblems({ 'Shelf/Link.swift': link, 'Shelf/ShelfScreen+Destinations.swift': registered }), []);
  assert.deepEqual(navigationLinkProblems({ 'Shelf/Link.swift': link, 'Brew/BrewRoutes.swift': registered }), []);
  // A destination for another type does not count; a comment or a string does not count as a link.
  assert.equal(navigationLinkProblems({ 'Shelf/Link.swift': link, 'Shelf/ShelfScreen+Destinations.swift': registered.replace('GalleryRoute', 'OtherRoute') }).length, 1);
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
  const shelf = lexSwift(Object.entries(sources).filter(([path]) => /^Shelf\/(ShelfScreen|ShelfRoot)/.test(path)).map(([, source]) => source).join('\n')).masked;
  assert.doesNotMatch(shelf, /isOpeningGallery|navigationDestination\(isPresented: \$isOpeningGallery/);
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
  const values = masked('ios/Cupmark/Store/StoredValues.swift');
  const create = values.slice(values.indexOf('func apiCreate()'));
  assert.doesNotMatch(create.slice(0, create.indexOf('\n    }\n')), /openFoodFacts(Name|Brand|ImageID)/);
});

// ---- Personal statistics (M2-T28, ADR 0027) ----

test('statistics: read-only, offline, no typed text, thresholds only in StatisticsRules (M2-T28)', () => {
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  const files = ['PersonalStatistics.swift', 'StatisticsModel.swift', 'StatisticsScreen.swift', 'CoffeeAverages.swift', 'CoffeeAveragesSection.swift'].map((name) => `ios/Cupmark/Statistics/${name}`);
  for (const file of files) {
    const code = masked(file);
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
    assert.doesNotMatch(code, /\bcontext\s*\.|\.write(Apart)?\s*\{|\bmark(Updated|Deleted)\(|\.add(Brew|Bean|ShelfEntry|Recipe)\(|\.save\(\)/, `${file}: never writes to the store`);
    assert.doesNotMatch(code, /\bapiClient\b|\bAPIClient\b|URLSession/, `${file}: no route (ADR 0027)`);
    assert.doesNotMatch(code, /\.rawValue\s*==|rawValue:\s*"/, `${file}: no vocabulary id as a string`);
  }
  const rules = masked('ios/Cupmark/Statistics/PersonalStatistics.swift');
  for (const name of ['minimumRatedBrews', 'weekCount', 'topFlavourNoteCount', 'meanFractionDigits']) {
    assert.equal(rules.match(new RegExp(`static let ${name}\\s*=`, 'g'))?.length, 1, `${name} is defined once`);
  }
  const screen = masked('ios/Cupmark/Statistics/StatisticsScreen.swift');
  assert.doesNotMatch(screen, /(>=|<=|[<>]|==)\s*\d|prefix\(\s*\d|fractionLength\(/, 'the screen hard-codes no threshold or decimal count');
  assert.doesNotMatch(screen, /\bText\(\s*(?!verbatim:)[^)\n]*\b(name|brand)\b/, 'Open Food Facts text only through Text(verbatim:)');
  const averages = masked('ios/Cupmark/Statistics/CoffeeAverages.swift');
  assert.doesNotMatch(averages, /(>=|<=)\s*\d|fractionLength\(/, "no threshold or decimal count of its own in the averages");
  const section = masked('ios/Cupmark/Statistics/CoffeeAveragesSection.swift');
  assert.doesNotMatch(section, /\bColor\(|\.foregroundColor\(|\bChart\b|import Charts/, 'Theme colours only, no chart library');
});

// ---- Averages in context (M2-T48) ----

test('averages in context: one implementation, no typed text, and the UI tests keep their identifiers (M2-T48)', () => {
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  const averages = masked('ios/Cupmark/Statistics/CoffeeAverages.swift');
  assert.equal(averages.match(/static func coffeeAverages\(/g)?.length, 1, 'one implementation');
  for (const file of ['ios/Cupmark/Rating/RatingScreen.swift', 'ios/Cupmark/Rating/RatingScreen+Sections.swift', 'ios/Cupmark/Rating/RatingPickers.swift', 'ios/Cupmark/Rating/RatingFormModel.swift', 'ios/Cupmark/Brew/BrewListScreen.swift', 'ios/Cupmark/Brew/BrewListModel.swift', 'ios/Cupmark/Statistics/CoffeeAveragesSection.swift']) {
    assert.doesNotMatch(masked(file), /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
  }
  const ui = readFileSync(join(repoRoot, 'ios/CupmarkUITests/AveragesInContextUITests.swift'), 'utf8');
  for (const name of ['"shelf"', 'coffee-summary', 'coffee-averages-count', 'brew-list-row']) {
    assert.ok(ui.includes(name), `the UI test uses ${name}`);
  }
  const voiceOver = readFileSync(join(repoRoot, 'ios/CupmarkUITests/AccessibilityAuditTests.swift'), 'utf8');
  for (const name of ['launch(.rating', 'rating-marker-', 'Your average for this coffee']) {
    assert.ok(voiceOver.includes(name), `the VoiceOver UI test uses ${name}`);
  }
});

// ---- Recipes and one-tap repeat (M2-T27, docs/04 F2) ----

test('recipes: no name, no typed text, written through AccountStore inside a write apart (M2-T27)', () => {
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
  const store = masked('ios/Cupmark/Store/AccountStore+Recipes.swift');
  for (const name of ['saveRecipe', 'replaceRecipe']) {
    const body = store.slice(store.indexOf(`func ${name}(`));
    // A write apart (`writeApart`, a throwaway context): a failure leaves nothing behind.
    assert.match(body.slice(0, body.indexOf('\n    }\n')), /try writeApart \{/, `${name} writes inside writeApart { }`);
  }
  const rating = ['RatingScreen', 'RatingScreen+Sections'].map((name) => masked(`ios/Cupmark/Rating/${name}.swift`)).join('\n');
  for (const key of ['ratingUseLast', 'ratingUseLastSameBean', 'ratingUseLastRepeatedBrew']) {
    assert.match(rating, new RegExp(`L10n\\.${key}\\b`), `the offer can say ${key}`);
  }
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
  const model = masked('ios/Cupmark/Onboarding/OnboardingModel.swift');
  assert.match(model, /var agrees = false/);
  assert.match(model, /func skip\(\) \{\s*finish\(agreed: false, shelfStatistics: false\)/);
  assert.match(model, /store\.setProfile\(/);
  assert.match(masked('ios/Cupmark/Settings/SettingsModel.swift'), /store\.setProfile\(/);
  // The locale comes from the preferred languages, never a list typed here.
  const rules = masked('ios/Cupmark/Onboarding/OnboardingRules.swift');
  // M2-T32: the rule moved to VocabularyLanguage.resolving, shared with the vocabulary labels.
  assert.match(rules, /VocabularyLanguage\.resolving\(preferredLanguages: preferredLanguages\)/);
  assert.match(masked('ios/Cupmark/Vocabulary/VocabularyItem.swift'), /LanguageCode\.german[\s\S]*LanguageCode\.english[\s\S]*return \.fallback/);
  // The gate sits before the shelf, and Settings is one tap from it.
  // M19-T70: the title screen is split over `ShelfRoot.swift` and the `ShelfScreen*.swift` files.
  const shelf = ['ShelfRoot', 'ShelfScreen', 'ShelfScreen+Rows', 'ShelfScreen+Destinations'].map((name) => masked(`ios/Cupmark/Shelf/${name}.swift`)).join('\n');
  assert.match(shelf, /OnboardingGate\(store: store, sync: sync\)\s*\{\s*ShelfScreen\(/);
  // Since M2-T59 the link is the gear in the title screen's toolbar (the bottom bar is gone), registered
  // here at the stack root; Statistics is the "Your week" card of the title screen (M14-T20).
  assert.match(shelf, /NavigationLink\(value: SettingsRoute\(\)\)/);
  assert.match(masked('ios/Cupmark/Home/YourWeekSection.swift'), /append\(StatisticsRoute\(\)\)/);
  assert.doesNotMatch(masked('ios/Cupmark/Settings/SettingsScreen.swift'), /StatisticsRoute/);
  assert.match(shelf, /\.navigationDestination\(for: SettingsRoute\.self\)/);
  assert.match(shelf, /SettingsScreen\(account: sync\?\.account, store: store/);
  // A profile made before the server answered is checked first and merged: consent only if
  // both say yes (ADR 0025, Addendum M2-T29).
  // The engine is split into `SyncEngine.swift` and its `SyncEngine+*.swift` extensions (M19-T74): read them as one.
  const engine = syncEngineFamily().map(masked).join('\n');
  assert.match(engine, /if checked\.syncState == \.pendingCreate \{[\s\S]*?client\.getProfile\(\)/);
  assert.match(engine, /server\.consent\.contributeToAggregates && localConsent/);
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
  assert.match(masked('ios/Cupmark/Settings/SettingsScreen.swift'), /NavigationLink\s*\{\s*AccountDeletionDestination\(\)/);

  const model = masked('ios/Cupmark/AccountDeletion/AccountDeletionModel.swift');
  const body = (name) => {
    const start = model.indexOf(`func ${name}(`);
    assert.ok(start >= 0, `${name} exists`);
    const rest = model.slice(start);
    return rest.slice(0, rest.indexOf('\n    }\n'));
  };
  const inOrder = (text, parts, message) => {
    let at = -1;
    for (const part of parts) {
      const next = text.indexOf(part, at + 1);
      assert.ok(next > at, `${message}: ${part}`);
      at = next;
    }
  };
  // The record is saved before the sync is held and before anything is sent.
  inOrder(body('start'), ['try records.save(started)', 'sync?.holdForAccountDeletion()', 'launch()'], 'start');
  // The token is refreshed, then DELETE /account is sent.
  // Right before the request the saved sign-in is checked against the target again, and the
  // request takes only the target's token (review of PR #79).
  inOrder(body('attempt'), ['requests.refreshToken(target)', 'await accountChange(from: target)', 'requests.deleteAccount(target)'], 'attempt');
  assert.match(model, /client\.deleteAccount\(tokens: AccountTokenProvider\(session: session, account: account\)\)/);
  assert.match(model, /refreshToken: \{ account in try await session\.refresh\(for: account\) \}/);
  // No run while a sign-in is under way, and a resume during one starts none.
  assert.match(body('proceed'), /if auth\.isSigningInAgain \{\s*return\s*\}/);
  assert.match(body('resume'), /if auth\.isSigningInAgain \|\| auth\.phase == \.signingIn \{\s*return\s*\}[^]*launch\(\)/);
  // "Delete This Account" only for the account the prompt was worked out for.
  assert.match(body('deleteSignedInAccount'), /guard signedIn == confirmationAccount else/);
  // Two sign-outs only: the cleanup after the 204 (local data, sign-out, then the record), and
  // the explicit "Sign Out" of a different account's session, which deletes nothing (ADR 0031).
  assert.equal((model.match(/\bauth\.signOut\(/g) ?? []).length, 2, 'two sign-outs in the deletion model');
  inOrder(body('finish'), ['localData.remove(', 'auth.signOut(reason: current.wasMovedToAnotherAccount ? .otherAccountDeleted : .accountDeleted)', 'records.delete()'], 'finish');
  const otherSignOut = body('signOutOfSignedInAccount');
  assert.match(otherSignOut, /await auth\.signOut\(\)/);
  assert.doesNotMatch(otherSignOut, /records\.(save|delete)|localData|requests\./, 'signing out of another account keeps the record and deletes nothing');
  // A different account is never deleted without the tap: proceed stops before any attempt, and
  // only deleteSignedInAccount() moves the record.
  inOrder(body('proceed'), ['case .serverDeleted:', 'await finish(current)', 'case .requested:', 'guard signedIn == current.account else', 'state = .confirmDifferentAccount', 'switch await attempt(for: current.account)'], 'proceed');
  assert.doesNotMatch(body('proceed'), /records\.save\(next\)|account: signedIn/, 'proceed never moves the record');
  assert.match(body('deleteSignedInAccount'), /guard state == \.confirmDifferentAccount \|\| state == \.confirmUnreadableRecord/);
  // Every run refreshes first.
  assert.match(body('proceed'), /^[^]*?tokenRefreshed = false/);
  // A record that cannot be decoded is kept and holds (ADR 0031).
  const recordFile = masked('ios/Cupmark/AccountDeletion/AccountDeletionRecord.swift');
  // The Keychain store's load, after the protocol's declaration.
  const load = recordFile.slice(recordFile.lastIndexOf('func load()'), recordFile.lastIndexOf('func save('));
  assert.doesNotMatch(load, /try delete\(\)/, 'an undecodable record is never deleted');
  assert.match(load, /throw AccountDeletionStoreError\.unreadableRecord/);
  // The progress screen warns which account a sign-in deletes, as the sign-in screen does.
  const screen = masked('ios/Cupmark/AccountDeletion/AccountDeletionScreen.swift');
  assert.match(screen, /case \.signInRequired:\s*message\(L10n\.accountDeletionSignInRequired\)\s*message\(L10n\.accountDeletionSignInNote\)/);
  assert.match(masked('ios/Cupmark/Auth/SignInView.swift'), /L10n\.accountDeletionSignInNote/);
  // A cold start resumes after the sign-in is restored.
  assert.match(masked('ios/Cupmark/Auth/AuthGate.swift'), /await auth\?\.start\(\)\s*deletion\?\.resume\(\)/);

  // Nothing is sent while a deletion is recorded: the host opens no store, and every sender asks
  // `maySend(as:)`, which reads the record.
  const host = masked('ios/Cupmark/Sync/SyncHost.swift');
  assert.match(host, /let held = isHeld\(\)\s*let next = held \? nil : requested/);
  assert.match(host, /if let previous = account, !held \{/, 'no label photo is deleted while held');
  assert.match(host, /isHeld: \{ deletions\.holdsSending \}/);
  const live = host.slice(host.indexOf('static func live('), host.indexOf('func switchTo('));
  assert.doesNotMatch(live, /isSignedIn\(as:/, 'the live senders ask maySend(as:)');
  assert.equal((live.match(/session\.maySend\(as:/g) ?? []).length, 3);
  assert.match(masked('ios/Cupmark/LabelPhoto/LabelPhotoFileStore.swift'), /await session\.maySend\(as: candidate\)/);
  assert.match(masked('ios/Cupmark/Auth/AuthSession.swift'), /func maySend\(as account: AccountID\) -> Bool \{\s*!isSendingHeld\(\) && isSignedIn\(as: account\)/);
  // While a deletion runs the signed-in content, with its sign-out button, is replaced.
  assert.match(masked('ios/Cupmark/Auth/AuthGate.swift'), /if let deletion, deletion\.isActive \{\s*AccountDeletionProgressView\(model: deletion\)\s*\} else \{\s*signedIn\(account, auth: auth\)/);
  // A sign-in-required stop of sync signs out with the reason (from the M2-T16 review).
  assert.match(host, /await auth\.signOutAfterServerRefusal\(of: account\)/);
  assert.match(masked('ios/Cupmark/Auth/AuthModel.swift'), /await signOut\(reason: \.signInRequired\)/);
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
  const account = settings.slice(settings.indexOf('private var signOutRows'));
  assert.ok(account.indexOf('isConfirmingSignOut') < account.indexOf('AccountDeletionDestination'), 'sign-out before deletion');
});

// ---- Writes apart (the throwaway context of AccountStore.writeApart) ----

test('a write apart never hands a model of its throwaway context out: its body returns plain values', () => {
  // The throwaway context is gone once the write returns; reading one of its models then may stop the app (iOS 17).
  // A body returns a local id (or a Bool, an enum) and the caller reads the model again afterwards.
  const modelType = /^\[?\s*(Stored[A-Za-z]*|OutboxOperation|QueuedLabelPhoto|PrivateNote|OwnBagText|LocalOnlyMark|OfflineBeanResult)\b/;
  const returning = /\bwriteApart\s*\{\s*\(\s*\)\s*(?:throws\s*)?->\s*([^{}]+?)\s+in\b/g;
  const offenders = [];
  const files = filesUnder('ios/Cupmark').filter((name) => name.endsWith('.swift'));
  let writes = 0;
  for (const file of files) {
    const code = lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
    writes += (code.match(/\bwriteApart\s*\{/g) ?? []).length;
    for (const match of code.matchAll(returning)) {
      if (modelType.test(match[1].trim())) {
        offenders.push(`${file}: writeApart returns ${match[1].trim()}`);
      }
    }
  }
  assert.ok(writes > 10, `the check reads the write sites (found ${writes})`);
  assert.deepEqual(offenders, []);
  // The check itself catches such a body.
  const sample = 'let x = try writeApart { () throws -> StoredRecipe in return r }';
  assert.ok([...sample.matchAll(returning)].some((match) => modelType.test(match[1].trim())));
});

test('the writes of the screens and the store families write apart, not in the shared context', () => {
  // Each of these runs its body in a throwaway context (`writeApart`, or `update`, which is one), so a failure leaves
  // the shared context untouched. The adds make their model in the write's body and return its local id.
  // A site marked `update` may write through `store.update(...)` (itself a write apart) instead of its own `writeApart`;
  // every other site must call `writeApart` itself.
  const sites = {
    'Store/AccountStore.swift': ['func addBean(', 'func addShelfEntry(', 'func addBrew(', 'func addRecipe(', 'func addSyncedProfile(', 'func update<', 'func markDeleted<'],
    'Store/AccountStore+Shelf.swift': ['func changeCoffee('],
    'Store/AccountStore+BrewPhotos.swift': ['func addBrewPhoto(to brew', 'func addBrewPhoto(toBrewsWithLocalIDs', 'func deleteBrewPhoto(localID', 'func sweepBrewPhotos('],
    'Store/AccountStore+PendingBeans.swift': ['func addOfflineBean(', 'func editQueuedLabelPhoto(', 'func dropQueuedLabelPhoto('],
    'Store/SyncIssues.swift': ['func discard('],
    'Brew/BrewFormModel.swift': ['func save() -> UUID?'],
    'Shelf/ShelfEntryEditorModel.swift': ['private func commit(', { signature: 'private func change(', update: true }],
  };
  for (const [name, functions] of Object.entries(sites)) {
    const code = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark', name), 'utf8')).masked;
    for (const site of functions) {
      const { signature, update } = typeof site === 'string' ? { signature: site, update: false } : site;
      const start = code.indexOf(signature);
      assert.ok(start >= 0, `${name}: ${signature} is there`);
      const rest = code.slice(start);
      const body = rest.slice(0, rest.indexOf('\n    }\n'));
      const writesApart = update ? /\bwriteApart\s*\{|\bstore\.update\(/ : /\bwriteApart\s*\{/;
      assert.match(body, writesApart, `${name}: ${signature} writes apart`);
      assert.doesNotMatch(body, /\bwrite\s*\{|\.write\s*\{|\bwrite\s*\{\s*\(/, `${name}: ${signature} does not write in the shared context`);
    }
  }
});

// ---- No hand-built rollback ----

// Every write runs apart and a failure drops its throwaway context (or a sync store's context): nothing is copied back
// by hand. These are the shapes the old restore code had: its names, and a write through a key path (an attribute set
// from a saved copy, `live[keyPath: keyPath] = value`).
const restoreCopies = [
  [/\brestoredProperties\b/, 'a restore list (restoredProperties)'],
  [/\bSavedValuesRestorable\b/, 'SavedValuesRestorable'],
  [/\b(?:RestoredProperty|SavedValuesCapture|SavedValuesRestore|failedSaveCaptures)\b/, 'a saved-values capture'],
  [/\b(?:savedCopy|savedCopies|captureSavedValues|discardUnsavedChanges\w*|repairAfterRollback)\s*\(/, 'a function that copies saved values back'],
  [/\[\s*keyPath\s*:\s*[^\]]+\]\s*=(?!=)/, 'an attribute set through a key path'],
];

function restoreCopiesIn(code) {
  return restoreCopies.filter(([pattern]) => pattern.test(code)).map(([, label]) => label);
}

test('no restore-style copy of saved values back into a model is added again', () => {
  const files = filesUnder('ios/Cupmark').filter((name) => name.endsWith('.swift'));
  assert.ok(files.length > 100, `the check reads the app's sources (found ${files.length})`);
  const offenders = [];
  for (const file of files) {
    const found = restoreCopiesIn(lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked);
    if (found.length > 0) {
      offenders.push(`${file}: ${found.join(', ')}`);
    }
  }
  assert.deepEqual(offenders, []);
  // The check itself catches each shape, and lets ordinary code through.
  assert.deepEqual(restoreCopiesIn('static var restoredProperties: [RestoredProperty<StoredBean>] { [] }'), ['a restore list (restoredProperties)', 'a saved-values capture']);
  assert.deepEqual(restoreCopiesIn('extension StoredBrew: SavedValuesRestorable {}'), ['SavedValuesRestorable']);
  assert.deepEqual(restoreCopiesIn('let copy = try StoredBrew.savedCopy(of: brew, in: saved)'), ['a function that copies saved values back']);
  assert.deepEqual(restoreCopiesIn('store.discardUnsavedChanges()'), ['a function that copies saved values back']);
  assert.deepEqual(restoreCopiesIn('live[keyPath: keyPath] = value'), ['an attribute set through a key path']);
  assert.deepEqual(restoreCopiesIn('if live[keyPath: path] == value { }'), []);
  assert.deepEqual(restoreCopiesIn('try store.writeApart {\n    try store.save()\n}\nmainContext.rollback()'), []);
});

// Outside the store (`Store/`) and the sync engine and pull (`Sync/`, each with a sync store of its own), nothing writes
// the shared context itself: writes go through the store's writes apart.
const sharedContextWrites = [
  [/\bwrite\s*\{/, 'write { }'],
  [/\bstore\s*\.\s*save\s*\(\s*\)/, 'store.save()'],
  [/\b(?:mainContext|context)\s*\.\s*save\s*\(/, 'a context save'],
  [/\bmarkUpdated\s*\(/, 'markUpdated (an edit goes through update)'],
];

function sharedContextWritesIn(code) {
  return sharedContextWrites.filter(([pattern]) => pattern.test(code)).map(([, label]) => label);
}

test('outside Store/ and Sync/ the app never writes the shared context: no write { }, no store.save(), no markUpdated', () => {
  const files = filesUnder('ios/Cupmark').filter((name) => name.endsWith('.swift'));
  const outside = files.filter((file) => !/^ios\/Cupmark\/(?:Store|Sync)\//.test(file.split(sep).join('/')));
  assert.ok(outside.length > 100, `the check reads the app's sources (found ${outside.length})`);
  const offenders = [];
  for (const file of outside) {
    const found = sharedContextWritesIn(lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked);
    if (found.length > 0) {
      offenders.push(`${file}: ${found.join(', ')}`);
    }
  }
  assert.deepEqual(offenders, []);
  // The check itself catches each of them, and lets a write apart and an update through.
  assert.deepEqual(sharedContextWritesIn('try store.write {\n}'), ['write { }']);
  assert.deepEqual(sharedContextWritesIn('try? store.save()'), ['store.save()']);
  assert.deepEqual(sharedContextWritesIn('try store.context.save()'), ['a context save']);
  assert.deepEqual(sharedContextWritesIn('try store.markUpdated(entry)'), ['markUpdated (an edit goes through update)']);
  assert.deepEqual(sharedContextWritesIn('try store.writeApart {\n}\ntry store.update(entry) { item in }\nmodel.save()'), []);
});

// ---- The sync engine and the pull off the main actor ----

test('the sync engine and the pull are actors of their own, not on the main actor, and save only through saveFollowed', () => {
  // Each works in its own actor with a sync store (`Store/AccountStore+SyncContext.swift`); the main actor only follows
  // their saves. A `@MainActor` on the type would put every read, merge and save back on the main actor.
  const declaration = /^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:final\s+)?(?:actor|class|struct)\s+(SyncEngine|Puller)\b/m;
  // The engine is split into `SyncEngine.swift` and its `SyncEngine+*.swift` extensions (M19-T74): they are read as
  // one, the declaring file first.
  for (const [files, name] of [[syncEngineFamily(), 'SyncEngine'], [['ios/Cupmark/Sync/Puller.swift'], 'Puller']]) {
    const file = files[0];
    const code = files.map((path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked).join('\n');
    const match = code.match(declaration);
    assert.ok(match && match[1] === name, `${file}: declares ${name}`);
    assert.match(match[0], new RegExp(`\\bactor\\s+${name}\\b`), `${file}: ${name} is an actor`);
    assert.doesNotMatch(match[0], /@MainActor/, `${file}: ${name} is not on the main actor`);
    // The attributes right before the declaration, also on the lines above it.
    const before = code.slice(0, code.indexOf(match[0]) + match[0].length);
    assert.doesNotMatch(before.slice(before.lastIndexOf('\n\n')), /@MainActor\s*(?:final\s+)?(?:actor|class)\s/, `${file}: no @MainActor on ${name}`);
    // Its saves wait for the main context's read of what they delete (`saveFollowed`); `save()` and `write { }` of a
    // sync store are not used.
    assert.doesNotMatch(code, /\bstore\s*\.\s*save\s*\(\s*\)|\bstore\s*\.\s*write\s*\{/, `${file}: saves through saveFollowed`);
    assert.match(code, /\bstore\.saveFollowed\(\)/, `${file}: saves through saveFollowed`);
    assert.match(code, /\bAccountStore\(syncingFor: source\)/, `${file}: makes its own sync store`);
  }
  // The check catches a main-actor engine.
  const sample = '@MainActor\nfinal class SyncEngine {\n}';
  const found = sample.match(declaration);
  assert.ok(found && /@MainActor/.test(sample.slice(0, sample.indexOf(found[0]) + found[0].length)));
});

// ---- A store build has no hidden test tools (ADR 0091) ----

// App Review's install has a sandbox receipt, like TestFlight's, so the receipt cannot keep anything from a reviewer.
const RECEIPT_READ = /sandboxReceipt|appStoreReceiptURL|\bAppTransaction\b/;
const TEST_TOOL = /\bTestData(?:Gate|Screen|Model|Plan)\b|OfferPreview|\bofferPreview\b|PreviewEntitlementProvider|MarketingBags|HighlightBulkTest|BagLookLog|BagLookDiagnostics|TapGesture\s*\(\s*count:\s*3\b/;

// No file may read the receipt to open a feature. The two build switches of the sharing screens did until M6-T12
// (ADR 0126): `LawyerPreviewConsent` is now on and `SharingAlwaysOn` off in every build, so App Review's install sees what
// TestFlight and the App Store see. A new entry here needs a decision recorded in an ADR.
const RECEIPT_READERS = [];

/** The lines of `source` that a Release build compiles (not inside `#if DEBUG`), without comments; strings stay. */
function releaseLines(source) {
  const { masked, strings } = lexSwift(source);
  const code = source.split('');
  for (let k = 0; k < code.length; k += 1) {
    if (masked[k] === ' ' && code[k] !== '\n' && !strings.some(([from, to]) => from <= k && k < to)) code[k] = ' ';
  }
  const stack = [];
  return code.join('').split('\n').filter((line) => {
    const directive = /^\s*#(if|elseif|else|endif)\b\s*(.*?)\s*$/.exec(line);
    if (!directive) return !stack.some((frame) => frame.debug && !frame.inElse);
    const [, kind, condition] = directive;
    if (kind === 'if') stack.push({ debug: condition === 'DEBUG', inElse: false });
    else if (kind === 'endif') stack.pop();
    else if (stack.length > 0) stack.at(-1).inElse = true;
    return false;
  });
}

const inRelease = (source, pattern) => releaseLines(source).some((line) => pattern.test(line));
const appSwift = () => filesUnder('ios/Cupmark').filter((file) => file.endsWith('.swift'));
const read = (file) => readFileSync(join(repoRoot, file), 'utf8');

test('no code of a Release build reads the receipt to open a feature', () => {
  assert.deepEqual(appSwift().filter((file) => inRelease(read(file), RECEIPT_READ)).sort(), RECEIPT_READERS);
});

// The store the app opens for an account takes the build switch of the running app (ADR 0126): `AccountStore.open`
// defaults to the switch off for tests, and a store opened that way would let the outbox send before the person's three
// sharing answers. So every call in the app names `previewSwitch: .live`.
test('every account store the app opens takes the live consent switch', () => {
  const calls = [];
  for (const file of appSwift()) {
    const code = releaseLines(read(file)).join('\n');
    for (const match of code.matchAll(/AccountStore\.open\(([^)]*)\)/g)) calls.push({ file, args: match[1] });
  }
  assert.ok(calls.length > 0, 'the app opens a store somewhere');
  for (const { file, args } of calls) assert.match(args, /previewSwitch:\s*\.live\b/, `${file}: AccountStore.open without previewSwitch: .live`);
  // The entry form of a new coffee sends `POST /beans` itself; without a store it holds only with the live switch.
  const entries = [];
  for (const file of appSwift().filter((f) => !f.endsWith('BeanEntry/BeanEntryModel.swift'))) {
    const code = releaseLines(read(file)).join('\n');
    for (const match of code.matchAll(/BeanEntryModel\(([^)]*)\)/g)) if (!/describing:/.test(match[1])) entries.push({ file, args: match[1] });
  }
  assert.ok(entries.length > 0, 'the app makes an entry form somewhere');
  for (const { file, args } of entries) assert.match(args, /previewSwitch:\s*\.live\b/, `${file}: BeanEntryModel without previewSwitch: .live`);
});

test('a Release build has no Test data row, no offer preview and no triple-tap switch', () => {
  assert.deepEqual(appSwift().filter((file) => inRelease(read(file), TEST_TOOL)), []);
  const catalogue = JSON.parse(read('ios/Cupmark/Localizable.xcstrings'));
  const keys = Object.keys(catalogue.strings).filter((key) => /^(test_data\.|preview\.|settings\.test_data)/.test(key));
  assert.deepEqual(keys, []);
});

test('the test-tool checks catch a fixture, and let Debug code and comments through', () => {
  const gate = 'let open = Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt"';
  assert.ok(inRelease(gate, RECEIPT_READ));
  assert.ok(inRelease('let name = "sandboxReceipt"', RECEIPT_READ), 'the name in a string counts');
  assert.ok(inRelease(`#if DEBUG\nlet a = 1\n#else\n${gate}\n#endif`, RECEIPT_READ), 'the #else of DEBUG is Release');
  assert.ok(inRelease(`#if !DEBUG\n${gate}\n#endif`, RECEIPT_READ));
  assert.ok(!inRelease(`#if DEBUG\n${gate}\n#endif`, RECEIPT_READ));
  assert.ok(!inRelease('// sandboxReceipt\n/* appStoreReceiptURL */', RECEIPT_READ));
  assert.ok(inRelease('title.onTapGesture(count: 3) { show() }', TEST_TOOL));
  assert.ok(inRelease('TestDataScreen(store: store)', TEST_TOOL));
  assert.ok(!inRelease('case testData = "test_data"', TEST_TOOL), 'the local-only tag stays');
});
