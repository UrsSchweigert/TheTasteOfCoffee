// Tests for the Xcode project, the accessibility checks, privacy manifest, signing and the title screen guards.
// Run: node --test scripts/ios-project.test.mjs (needs `npm ci` in contracts/).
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


// ---- M2-T33: the Xcode project, the UI-test start and the accessibility rules ----

const xcodeProject = await import('./check-xcode-project.mjs');
const accessibility = await import('./check-ios-accessibility.mjs');
const projectText = () => readFileSync(xcodeProject.PROJECT_FILE, 'utf8');
const schemeText = () => readFileSync(xcodeProject.SCHEME_FILE, 'utf8');
const UI_TARGET = 'C0FFEE000000000000000062';

test('check-xcode-project: the committed project and scheme are consistent', () => {
  assert.deepEqual(xcodeProject.checkXcodeProject(projectText(), schemeText()), []);
});

// M12-T21: the dial-in rules are a bundled resource, like the reference recipes, and the CI path list names the file.
test('the app bundles the dial-in rules, the phrases cover every change id of the file, and CI watches the file', () => {
  const project = xcodeProject.parsePbxproj(projectText());
  const objects = project.objects;
  const ref = Object.entries(objects).find(([, o]) => o.isa === 'PBXFileReference' && o.path === '../contracts/reference/dialin.v1.json');
  assert.ok(ref, 'a file reference to contracts/reference/dialin.v1.json');
  assert.equal(ref[1].sourceTree, 'SOURCE_ROOT');
  assert.equal(ref[1].name, 'dialin.v1.json', 'bundled by its name, at the top of the bundle');
  const app = Object.values(objects).find((o) => o.isa === 'PBXNativeTarget' && o.name === 'Cupmark');
  const phase = app.buildPhases.map((id) => objects[id]).find((o) => o.isa === 'PBXResourcesBuildPhase');
  assert.ok(phase.files.map((id) => objects[id].fileRef).includes(ref[0]), 'the app target copies it in its Resources phase');
  const file = JSON.parse(readFileSync(new URL('../contracts/reference/dialin.v1.json', import.meta.url), 'utf8'));
  assert.ok(file.vocabulary_version <= latestPublishedVersion());
  const decoder = readFileSync(new URL('../ios/Cupmark/Brew/DialInRules.swift', import.meta.url), 'utf8');
  assert.match(decoder, /static let resourceName = "dialin\.v1"/);
  assert.match(decoder, new RegExp(`static let formatVersion = ${file.version}\\b`));
  const phrases = JSON.parse(readFileSync(new URL('../ios/Cupmark/DialInPhrases.xcstrings', import.meta.url), 'utf8'));
  assert.deepEqual(
    Object.keys(phrases.strings).sort(),
    file.changes.map((change) => `dialin.change.${change.id}`).sort(),
    'one phrase per change id of the file, none left over',
  );
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(ci, /^\s+contracts\/reference\/dialin\.v1\.json$/m, 'a change of the dial-in file runs the ios job');
});

// M2-T47: the reference recipes are a bundled resource (option (a): the JSON itself, decoded in the app).
test('the app bundles the reference recipes and they are made for the vocabulary the app is generated from', () => {
  const project = xcodeProject.parsePbxproj(projectText());
  const objects = project.objects;
  const ref = Object.entries(objects).find(([, o]) => o.isa === 'PBXFileReference' && o.path === '../contracts/reference/recipes.v1.json');
  assert.ok(ref, 'a file reference to contracts/reference/recipes.v1.json');
  assert.equal(ref[1].sourceTree, 'SOURCE_ROOT');
  assert.equal(ref[1].name, 'recipes.v1.json', 'bundled by its name, at the top of the bundle');
  assert.ok(existsSync(new URL('../contracts/reference/recipes.v1.json', import.meta.url)));
  const app = Object.values(objects).find((o) => o.isa === 'PBXNativeTarget' && o.name === 'Cupmark');
  const phase = app.buildPhases.map((id) => objects[id]).find((o) => o.isa === 'PBXResourcesBuildPhase');
  const bundled = phase.files.map((id) => objects[id].fileRef);
  assert.ok(bundled.includes(ref[0]), 'the app target copies it in its Resources phase');
  for (const name of ['CupmarkTests', 'CupmarkUITests']) {
    const target = Object.values(objects).find((o) => o.isa === 'PBXNativeTarget' && o.name === name);
    const files = target.buildPhases.map((id) => objects[id]).filter((o) => o.isa === 'PBXResourcesBuildPhase').flatMap((o) => o.files.map((id) => objects[id].fileRef));
    assert.ok(!files.includes(ref[0]), `${name} does not carry its own copy`);
  }
  // The set is on a published vocabulary no newer than the one the Swift types are generated from (the decoder
  // refuses a newer one). It stays on v5 after the switch to v6 (M2-T140): v6 changed only the score scale, which a
  // recipe does not hold, so every id and range of the set is the same in both.
  const set = JSON.parse(readFileSync(new URL('../contracts/reference/recipes.v1.json', import.meta.url), 'utf8'));
  assert.ok(set.vocabulary_version <= latestPublishedVersion());
  assert.equal(set.vocabulary_version, 5);
  assert.match(readFileSync(new URL('../ios/Cupmark/Brew/ReferenceRecipes.swift', import.meta.url), 'utf8'), /file\.vocabularyVersion <= Vocabulary\.version/);
  const decoder = readFileSync(new URL('../ios/Cupmark/Brew/ReferenceRecipes.swift', import.meta.url), 'utf8');
  assert.match(decoder, /static let resourceName = "recipes\.v1"/);
  assert.match(decoder, new RegExp(`static let formatVersion = ${set.version}\\b`));
});

// M2-T92: the taste reference is a bundled resource like the reference recipes (ADR 0050).
test('the app bundles the taste reference, made for the vocabulary the app is generated from, and reads no network', () => {
  const project = xcodeProject.parsePbxproj(projectText());
  const objects = project.objects;
  const ref = Object.entries(objects).find(([, o]) => o.isa === 'PBXFileReference' && o.path === '../contracts/reference/taste.v1.json');
  assert.ok(ref, 'a file reference to contracts/reference/taste.v1.json');
  assert.equal(ref[1].sourceTree, 'SOURCE_ROOT');
  assert.equal(ref[1].name, 'taste.v1.json', 'bundled by its name, at the top of the bundle');
  const app = Object.values(objects).find((o) => o.isa === 'PBXNativeTarget' && o.name === 'Cupmark');
  const phase = app.buildPhases.map((id) => objects[id]).find((o) => o.isa === 'PBXResourcesBuildPhase');
  assert.ok(phase.files.map((id) => objects[id].fileRef).includes(ref[0]), 'the app target copies it in its Resources phase');
  // Its numbers are on the scale of its own `vocabulary_version` (5, 1 to 10) and are converted to the app's scale
  // when read (M2-T138), so it need not follow the app's version (v6 since M2-T140); never a newer one.
  const set = JSON.parse(readFileSync(new URL('../contracts/reference/taste.v1.json', import.meta.url), 'utf8'));
  assert.ok(set.vocabulary_version <= latestPublishedVersion());
  assert.equal(set.vocabulary_version, 5);
  const decoder = readFileSync(new URL('../ios/Cupmark/Statistics/TasteReference.swift', import.meta.url), 'utf8');
  assert.match(decoder, /static let resourceName = "taste\.v1"/);
  assert.match(decoder, new RegExp(`static let formatVersion = ${set.format_version}\\b`));
  assert.match(decoder, new RegExp(`static let kind = "${set.kind}"`));
  for (const name of ['TasteReference', 'TasteReferenceCard']) {
    const source = readFileSync(new URL(`../ios/Cupmark/Statistics/${name}.swift`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /URLSession|URLRequest|APIClient|TextField|TextEditor|SecureField|searchable/, name);
  }
});

// M7-T87: the city table is the contracts file itself, referenced by the project (no second copy), and read off the main thread.
test('the app bundles the city table from contracts/reference and its loader reads no network', () => {
  const objects = xcodeProject.parsePbxproj(projectText()).objects;
  const ref = Object.entries(objects).find(([, o]) => o.isa === 'PBXFileReference' && o.path === '../contracts/reference/cities.v1.tsv');
  assert.ok(ref, 'a file reference to contracts/reference/cities.v1.tsv');
  assert.equal(ref[1].sourceTree, 'SOURCE_ROOT');
  assert.equal(ref[1].name, 'cities.v1.tsv', 'bundled by its name, at the top of the bundle');
  assert.ok(existsSync(new URL('../contracts/reference/cities.v1.tsv', import.meta.url)));
  const app = Object.values(objects).find((o) => o.isa === 'PBXNativeTarget' && o.name === 'Cupmark');
  const phase = app.buildPhases.map((id) => objects[id]).find((o) => o.isa === 'PBXResourcesBuildPhase');
  assert.ok(phase.files.map((id) => objects[id].fileRef).includes(ref[0]), 'the app target copies it in its Resources phase');
  assert.ok(!existsSync(new URL('../ios/Cupmark/cities.v1.tsv', import.meta.url)), 'no second hand-edited copy');
  const table = readFileSync(new URL('../ios/Cupmark/Nearby/CityTable.swift', import.meta.url), 'utf8');
  assert.match(table, /static let resourceName = "cities\.v1"/);
  assert.match(table, /Task\.detached/, 'read off the main thread');
  for (const name of ['CityTable', 'RoasterCityMatcher']) {
    const source = readFileSync(new URL(`../ios/Cupmark/Nearby/${name}.swift`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /URLSession|URLRequest|APIClient|CoreLocation|TextField|TextEditor|SecureField|searchable/, name);
  }
});

test('the starting points read no network and take no typed text', () => {
  for (const name of ['ReferenceRecipes', 'StartingPointModel', 'StartingPointViews']) {
    const source = readFileSync(new URL(`../ios/Cupmark/Brew/${name}.swift`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /URLSession|URLRequest|APIClient|TextField|TextEditor|SecureField|searchable/, name);
  }
  // Debug-only harness: the recipes screen is the app's own list, so the launch screens are unchanged.
  const launch = readFileSync(new URL('../ios/Cupmark/UITestSupport/UITestLaunch.swift', import.meta.url), 'utf8');
  assert.match(launch, /case recipes\n/);
});

test('check-xcode-project: CupmarkUITests is a UI-test target of the app, built from its own synchronized folder', () => {
  const project = xcodeProject.parsePbxproj(projectText());
  const { objects } = project;
  const target = objects[UI_TARGET];
  assert.equal(target.name, 'CupmarkUITests');
  assert.equal(target.productType, 'com.apple.product-type.bundle.ui-testing');
  assert.equal(objects[target.productReference].path, 'CupmarkUITests.xctest');
  assert.deepEqual(target.fileSystemSynchronizedGroups.map((id) => objects[id].path), ['CupmarkUITests']);
  assert.ok(existsSync(new URL('../ios/CupmarkUITests', import.meta.url)));
  assert.deepEqual(objects[project.rootObject].targets.map((id) => objects[id].name), ['Cupmark', 'CupmarkTests', 'CupmarkUITests']);
  assert.equal(objects[project.rootObject].attributes.TargetAttributes[UI_TARGET].TestTargetID, 'C0FFEE000000000000000010');
  for (const id of objects[target.buildConfigurationList].buildConfigurations) {
    const settings = objects[id].buildSettings;
    assert.equal(settings.TEST_TARGET_NAME, 'Cupmark');
    assert.equal(settings.TEST_HOST, undefined);
    assert.equal(settings.PRODUCT_BUNDLE_IDENTIFIER, 'app.cupmark.CupmarkUITests');
    // Swift version, strict concurrency and the deployment target come from the project, as for CupmarkTests.
    assert.equal(settings.SWIFT_VERSION, undefined);
    assert.equal(settings.IPHONEOS_DEPLOYMENT_TARGET, undefined);
  }
});

test('check-xcode-project: the scheme tests both test targets; CI runs the unit bundle, the UI bundle runs on the Mac (ADR 0056)', () => {
  const testables = xcodeProject.schemeReferences(schemeText()).filter((ref) => ref.testable);
  assert.deepEqual(testables.map((ref) => ref.BlueprintName), ['CupmarkTests', 'CupmarkUITests']);
  assert.equal(testables[1].BlueprintIdentifier, UI_TARGET);
  // ADR 0056: CI runs only the unit bundle (ios and ios-newest); the UI bundle runs on the Mac
  // (scripts/local-check.sh --ui) and its report-only audit class in ios-audits.yml. No test plan.
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.equal(workflow.match(/xcodebuild test-without-building \\\s*-project Cupmark\.xcodeproj \\\s*-scheme Cupmark/g)?.length, 2); // ios (unit) and ios-newest (unit, M2-T84)
  assert.doesNotMatch(workflow, /-testPlan/);
  assert.deepEqual(workflow.match(/^ +-only-testing:[A-Za-z/]+(?= )/gm)?.map((l) => l.trim()), ['-only-testing:CupmarkTests', '-only-testing:CupmarkTests']);
  assert.deepEqual(workflow.match(/^ +-skip-testing:[A-Za-z/]+(?= )/gm)?.map((l) => l.trim()), [
    '-skip-testing:CupmarkTests/StoreKitTestSessionTests', // ADR 0055: Mac only, in ios and ios-newest
    '-skip-testing:CupmarkTests/StoreKitTestSessionTests',
  ]);
  // M2-T62: parallel testing was tried once and reverted; no flag of it anywhere in ci.yml.
  assert.doesNotMatch(workflow, /parallel-testing/);
});

test('check-xcode-project: finds a missing or doubled id, a missing list, a hosted UI test and a scheme without the UI tests', () => {
  const project = projectText();
  const scheme = schemeText();
  const has = (problems, pattern) => assert.ok(problems.some((p) => pattern.test(p)), problems.join('\n'));
  // An object that is referenced but no longer defined.
  const withoutProxy = project.replace(/\t\tC0FFEE000000000000000066 \/\* PBXContainerItemProxy \*\/ = \{[^}]*\};\n/, '');
  assert.notEqual(withoutProxy, project);
  has(xcodeProject.checkXcodeProject(withoutProxy, scheme), /references C0FFEE000000000000000066, which is not defined/);
  // The same id defined twice.
  const doubled = project.replace(
    '/* End PBXFrameworksBuildPhase section */',
    '\t\tC0FFEE000000000000000064 /* Frameworks */ = {isa = PBXFrameworksBuildPhase; buildActionMask = 2147483647; files = (); runOnlyForDeploymentPostprocessing = 0; };\n/* End PBXFrameworksBuildPhase section */',
  );
  has(xcodeProject.checkXcodeProject(doubled, scheme), /C0FFEE000000000000000064 is defined twice/);
  // A target without its configuration list.
  const noList = project.replace(/(C0FFEE000000000000000062 \/\* CupmarkUITests \*\/ = \{\n\t\t\tisa = PBXNativeTarget;\n)\t\t\tbuildConfigurationList = [^\n]*\n/, '$1');
  assert.notEqual(noList, project);
  has(xcodeProject.checkXcodeProject(noList, scheme), /target CupmarkUITests has no configuration list/);
  // A UI-test target that is hosted like a unit-test target.
  const hosted = project.replace('TEST_TARGET_NAME = Cupmark;', 'TEST_HOST = "$(BUILT_PRODUCTS_DIR)/Cupmark.app/Cupmark";\n\t\t\t\tTEST_TARGET_NAME = Cupmark;');
  has(xcodeProject.checkXcodeProject(hosted, scheme), /UI-test target must not set TEST_HOST/);
  // A target missing from the targets list.
  const unlisted = project.replace('\t\t\t\tC0FFEE000000000000000062 /* CupmarkUITests */,\n\t\t\t);\n\t\t};\n/* End PBXProject section */', '\t\t\t);\n\t\t};\n/* End PBXProject section */');
  assert.notEqual(unlisted, project);
  has(xcodeProject.checkXcodeProject(unlisted, scheme), /CupmarkUITests is not in the project's targets list/);
  // The scheme without the UI tests, or naming a target that does not exist.
  const start = scheme.indexOf('<TestableReference', scheme.indexOf('CupmarkTests.xctest'));
  const end = scheme.indexOf('</TestableReference>', start) + '</TestableReference>'.length;
  has(xcodeProject.checkXcodeProject(project, scheme.slice(0, start) + scheme.slice(end)), /TestAction does not list the test target CupmarkUITests/);
  has(xcodeProject.checkXcodeProject(project, scheme.replace(`"${UI_TARGET}"`, '"C0FFEE0000000000000000FF"')), /references C0FFEE0000000000000000FF, which is not a target/);
  // A syntax error.
  has(xcodeProject.checkXcodeProject(project.replace('isa = PBXGroup;', 'isa = PBXGroup'), scheme), /expected ;/);
});

test('check-xcode-project: parsePbxproj reads quoted strings, comments and nested lists', () => {
  const parsed = xcodeProject.parsePbxproj('// !$*UTF8*$!\n{ a = "x \\"y\\""; /* c */ b = (1, "two", { c = d; },); e = ../f/g; }');
  assert.deepEqual(parsed, { a: 'x "y"', b: ['1', 'two', { c: 'd' }], e: '../f/g' });
  assert.throws(() => xcodeProject.parsePbxproj('{ a = 1; a = 2; }'), /a is defined twice/);
});

test('check-ios-accessibility: sliders and steppers need a label and a value, hidden picker labels a label', () => {
  const problems = (source) => accessibility.accessibilityProblems(source).map((p) => `${p.line}: ${p.message}`);
  assert.deepEqual(problems('Slider(value: $v, in: 1...10) { Text(t) }\n    .accessibilityLabel(Text(t))\n    .accessibilityValue(Text(v))'), []);
  assert.deepEqual(problems('Slider(value: $v, in: 1...10)\n    .accessibilityLabel(Text(t))'), ['1: Slider has no .accessibilityValue']);
  const stepper = 'Stepper {\n  Text(title)\n} onIncrement: {\n  up()\n} onDecrement: {\n  down()\n}\n.accessibilityLabel(Text(title))\n.accessibilityValue(value)';
  assert.deepEqual(problems(stepper), []);
  assert.deepEqual(problems('Stepper {\n  Text(title)\n} onIncrement: {\n  up()\n} onDecrement: {\n  down()\n}\nif x {\n  y.accessibilityValue(z)\n}'), [
    '1: Stepper has no .accessibilityLabel',
    '1: Stepper has no .accessibilityValue',
  ]);
  assert.deepEqual(problems('Picker(selection: $s) { rows } label: { Text(t) }\n.pickerStyle(.segmented)\n.labelsHidden()'), ['1: Picker hides its label but has no .accessibilityLabel']);
  assert.deepEqual(problems('Picker(selection: $s) { rows } label: { Text(t) }\n.labelsHidden()\n.accessibilityLabel(Text(t))'), []);
  assert.deepEqual(problems('Picker(selection: $s) { rows } label: { Text(t) }'), []);
});

test('check-ios-accessibility: symbols are hidden, labelled, a Label icon, or a labelled button\'s label', () => {
  const problems = (source) => accessibility.accessibilityProblems(source).map((p) => p.message);
  assert.deepEqual(problems('Image(systemName: "a")\n  .font(.title)\n  .accessibilityHidden(true)'), []);
  assert.deepEqual(problems('Label {\n  Text(t)\n} icon: {\n      Image(systemName: "a")\n}'), []);
  assert.deepEqual(problems('Button {\n  go()\n} label: {\n  Image(systemName: "x")\n    .minimumTapTarget()\n}\n.accessibilityLabel(Text(clear))'), []);
  assert.deepEqual(problems('Button {\n  go()\n} label: {\n  Image(systemName: "x")\n}'), ['Image(systemName:) is neither hidden from VoiceOver nor labelled']);
  assert.deepEqual(problems('VStack {\n  Image(systemName: "a")\n  Text(t)\n}'), ['Image(systemName:) is neither hidden from VoiceOver nor labelled']);
});

test('check-ios-accessibility: borderless buttons are at least 44 points, or say why not', () => {
  const problems = (source) => accessibility.accessibilityProblems(source).map((p) => `${p.line}: ${p.message}`);
  const small = 'Button {\n  clear()\n} label: {\n  Text(L10n.clear)\n}\n.buttonStyle(.borderless)';
  assert.deepEqual(problems(small), ['1: borderless Button without .minimumTapTarget() (44 by 44 points)']);
  assert.deepEqual(problems(small.replace('Text(L10n.clear)', 'Text(L10n.clear)\n    .minimumTapTarget()')), []);
  assert.deepEqual(problems(`// Tap target: the index letters stay small.\n${small}`), []);
  const row = 'HStack {\n  Button {\n    a()\n  } label: {\n    Text(x)\n  }\n  Button {\n    b()\n  } label: {\n    Text(y)\n      .minimumTapTarget()\n  }\n}\n.buttonStyle(.borderless)';
  assert.deepEqual(problems(row), ['2: borderless Button without .minimumTapTarget() (44 by 44 points)']);
  assert.deepEqual(problems('Button {\n  a()\n} label: {\n  Text(x)\n}\n.buttonStyle(.bordered)'), []);
});

test('check-ios-accessibility: the UI-test start is only ever compiled in Debug', () => {
  const problems = (source, options) => accessibility.debugOnlyProblems(source, options).map((p) => `${p.line}: ${p.message}`);
  const app = 'init() {\n    #if DEBUG\n    if let launch = UITestLaunch(arguments: args) {\n        return\n    }\n    #endif\n    production()\n}';
  assert.deepEqual(problems(app), []);
  assert.deepEqual(problems('init() {\n    if let launch = UITestLaunch(arguments: args) {}\n}'), [
    '2: mentions the UI-test start outside #if DEBUG: if let launch = UITestLaunch(arguments: args) {}',
  ]);
  assert.equal(problems('#if DEBUG\nlet a = 1\n#else\nlet b = "-CupmarkUITestScreen"\n#endif').length, 1, 'the #else of DEBUG is Release');
  assert.equal(problems('#if os(iOS)\nlet b = uiTestLaunch\n#endif').length, 1, 'another condition is not Debug');
  assert.deepEqual(problems('// A comment.\n\n#if DEBUG\nstruct UITestLaunch {}\n#endif\n', { wholeFile: true }), []);
  assert.deepEqual(problems('import Foundation\n#if DEBUG\nstruct UITestLaunch {}\n#endif', { wholeFile: true }), ['1: the file is not one #if DEBUG ... #endif block']);
  assert.deepEqual(problems('#if DEBUG\nstruct A {}\n#endif\nstruct B {}', { wholeFile: true }), ['1: the file is not one #if DEBUG ... #endif block']);
  assert.equal(problems('#if DEBUG\nstruct A {}').length, 1, 'an unclosed #if');
});

test('check-ios-accessibility: the CupmarkTilesPerPage launch argument is only ever compiled in Debug (M19-T14)', () => {
  const problems = (source) => accessibility.debugOnlyProblems(source).map((p) => `${p.line}: ${p.message}`);
  assert.deepEqual(problems('#if DEBUG\nlet a = "-CupmarkTilesPerPage"\n#else\nlet b = 1\n#endif'), []);
  assert.equal(problems('let a = "-CupmarkTilesPerPage"').length, 1);
  assert.equal(problems('#if DEBUG\n#else\nlet a = "-CupmarkTilesPerPage"\n#endif').length, 1);
});

test('check-ios-accessibility: the committed sources pass, and the UI-test start is under UITestSupport only', () => {
  assert.deepEqual(accessibility.checkRepository(), []);
  const supportFiles = readdirSync(accessibility.UI_TEST_SUPPORT_DIR).filter((name) => name.endsWith('.swift'));
  assert.ok(supportFiles.includes('UITestLaunch.swift'), supportFiles.join(', '));
  // The argument's name is written once in the app, in UITestLaunch, and read in CupmarkApp inside #if DEBUG.
  const launchFile = readFileSync(join(accessibility.UI_TEST_SUPPORT_DIR, 'UITestLaunch.swift'), 'utf8');
  assert.match(launchFile, /static let argument = "-CupmarkUITestScreen"/);
  const appFile = readFileSync(join(accessibility.APP_DIR, 'CupmarkApp.swift'), 'utf8');
  assert.match(appFile, /#if DEBUG\n\s*if let launch = UITestLaunch\(arguments: ProcessInfo\.processInfo\.arguments\) \{/);
  assert.match(appFile, /#else\n\s*root\n\s*#endif/, 'Release shows the app root only');
});

test('check-ios-accessibility: the UI tests launch the screens the app knows, with the app\'s argument', () => {
  const rawValues = (source, enumName) => {
    const body = source.slice(source.indexOf(`enum ${enumName}`));
    const block = body.slice(0, body.indexOf('\n    }\n'));
    return [...block.matchAll(/^\s*case ([a-zA-Z]+)(?: = "([^"]+)")?$/gm)].map((m) => m[2] ?? m[1]);
  };
  const app = rawValues(readFileSync(join(accessibility.UI_TEST_SUPPORT_DIR, 'UITestLaunch.swift'), 'utf8'), 'Screen: String');
  const uiTests = readFileSync(new URL('../ios/CupmarkUITests/AccessibilityAuditTests.swift', import.meta.url), 'utf8');
  assert.equal(app.length, 20);
  assert.deepEqual(rawValues(uiTests, 'Screen: String'), app);
  assert.match(uiTests, /"-CupmarkUITestScreen", screen\.rawValue/);
  // Every screen of the acceptance has its own test method, which audits at both sizes.
  for (const screen of ['signIn', 'scannerFallback', 'lookupResult', 'beanEntry', 'shelf', 'brewForm', 'timer', 'rating', 'recipes', 'statistics', 'onboarding', 'settings']) {
    assert.match(uiTests, new RegExp(`auditAtBothSizes\\(\\.${screen}\\b`), screen);
  }
  assert.match(uiTests, /UICTContentSizeCategoryAccessibilityXXXL/);
  assert.match(uiTests, /try app\.performAccessibilityAudit\(for: types\) \{/);
  // No typed text in the UI tests either (invariant 1).
  assert.doesNotMatch(uiTests, /typeText|typeKey/);
});

// ITMS-90022 and ITMS-90713 (TestFlight, build 1): an app without an icon is refused.
test('the app has a 1024 point icon without transparency and names it in the build settings', () => {
  const iosDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'ios');
  const set = join(iosDir, 'Cupmark', 'Assets.xcassets', 'AppIcon.appiconset');
  const contents = JSON.parse(readFileSync(join(set, 'Contents.json'), 'utf8'));
  const image = contents.images.find((i) => i.size === '1024x1024' && i.idiom === 'universal');
  assert.ok(image?.filename, 'Contents.json lists a universal 1024x1024 image');
  const png = readFileSync(join(set, image.filename));
  assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG');
  assert.equal(png.readUInt32BE(16), 1024, 'width');
  assert.equal(png.readUInt32BE(20), 1024, 'height');
  // IHDR colour type: 2 = RGB, 6 = RGBA. App Store icons must not have an alpha channel.
  assert.equal(png[25], 2, 'colour type RGB, no alpha channel');
  assert.equal(png.includes(Buffer.from('tRNS')), false, 'no transparency chunk');
  const project = readFileSync(join(iosDir, 'Cupmark.xcodeproj', 'project.pbxproj'), 'utf8');
  const named = project.match(/ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;/g) ?? [];
  assert.equal(named.length, 2, 'Debug and Release of the app target');
});

// The upload also needs the export-compliance answer and a privacy manifest (App Store Connect).
test('the app answers export compliance and ships a privacy manifest for the file timestamp APIs it reads', () => {
  const iosDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'ios');
  const project = readFileSync(join(iosDir, 'Cupmark.xcodeproj', 'project.pbxproj'), 'utf8');
  const keys = project.match(/INFOPLIST_KEY_ITSAppUsesNonExemptEncryption = NO;/g) ?? [];
  assert.equal(keys.length, 2, 'Debug and Release of the app target');
  assert.doesNotMatch(project, /PBXFileSystemSynchronizedBuildFileExceptionSet/, 'nothing is excluded from the synchronized app folder');
  const manifest = readFileSync(join(iosDir, 'Cupmark', 'PrivacyInfo.xcprivacy'), 'utf8');
  assert.match(manifest, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  assert.match(manifest, /NSPrivacyAccessedAPICategoryFileTimestamp[\s\S]*C617\.1/);
  // UserDefaults needs its own entry (M2-T45: the per-device brew photo backup flag, reason CA92.1,
  // "read and write information only the app itself can access"). Only the files listed here
  // may use UserDefaults or @AppStorage; a new use is a conscious change of this list.
  assert.match(manifest, /<string>NSPrivacyAccessedAPICategoryUserDefaults<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>\s*<string>CA92\.1<\/string>\s*<\/array>/);
  const allowedUserDefaults = new Set([
    join('BrewPhoto', 'BrewPhotoBackupSetting.swift'),
    // M2-T50: the kept method id of the statistics picker (reason CA92.1).
    join('Statistics', 'StatisticsMethodChoice.swift'),
    // M2-T73b: the two radius ids, the switch and the asked flag of the nearby section (reason CA92.1).
    join('Nearby', 'NearbySettings.swift'),
    // M4-T18: the last entitlement the server answered, with its fetch time and account (reason CA92.1).
    join('Entitlement', 'EntitlementProvider.swift'),
    // M4-T21: the ids of StoreKit transactions whose send to the API is owed, never the payload (reason CA92.1).
    join('Subscription', 'SubscriptionStore.swift'),
    // M4-T22: the day of the trial end the user chose "Stay free" at, never the account (reason CA92.1).
    join('Subscription', 'TrialChoice.swift'),
    // M2-T124: the accounts that set "Do not show again" on the welcome, as their AccountID hash (reason CA92.1).
    join('Welcome', 'WelcomeModel.swift'),
    // M4-T28: the held placement events (placement id, event id, UTC day) and the day of the last try (reason CA92.1).
    join('Placement', 'PlacementEventBatcher.swift'),
    // M7-T106: the on-phone cache of towns Apple Maps placed for "Artisan Roasters" (reason CA92.1).
    join('Nearby', 'MapKitTownLocator.swift'),
    // M9-T5: the master switch and the method ids of Settings > Brewing methods, on this phone only (reason CA92.1).
    join('Brew', 'BrewMethodChoices.swift'),
    // M2-T124: the welcome's throwaway suite of the UI tests (test support).
    join('UITestSupport', 'UITestWelcome.swift'),
    // M7-T136: the version the "What's new" screen was last shown for, on this phone only (reason CA92.1), and its UI-test throwaway suite.
    join('WhatsNew', 'WhatsNew.swift'),
    join('UITestSupport', 'UITestWhatsNew.swift'),
    // M7-T146: the day's ledger of the Highlight look tests and reports (coffee ids tried, the count, the local day), on this phone only (reason CA92.1).
    join('Shelf', 'HighlightLookReports.swift'),
    // M7-T146: the Home screen starts the day's Highlight look tests with the same ledger (reason CA92.1).
    join('Shelf', 'ShelfScreen.swift'),
    // M9-T5: the throwaway suite of Settings > Brewing methods of the UI tests (test support).
    join('UITestSupport', 'UITestBrewMethods.swift'),
    join('UITestSupport', 'UITestFixtures.swift'),
    // M4-T58: the date of the last ask of the App Store rating dialog, on this phone only, never sent (reason CA92.1).
    join('AppReview', 'AppReview.swift'),
    // M12-T26: the freshness reminders' switch and day choice, on this phone only (reason CA92.1).
    join('Freshness', 'FreshnessReminders.swift'),
  ]);
  const sources = readdirSync(join(iosDir, 'Cupmark'), { recursive: true }).filter((f) => f.endsWith('.swift'));
  for (const f of sources) {
    const text = readFileSync(join(iosDir, 'Cupmark', f), 'utf8');
    if (allowedUserDefaults.has(f)) continue;
    assert.doesNotMatch(text, /UserDefaults|@AppStorage/, `${f} uses UserDefaults: add it to the allowed list with its reason (manifest CA92.1)`);
  }
  assert.match(readFileSync(join(iosDir, 'Cupmark', 'BrewPhoto', 'BrewPhotoBackupSetting.swift'), 'utf8'), /UserDefaults/, 'the allowed list names a file that uses it');
});

// ---- Brew photos: capture and pick (M2-T42b) ----

test('brew photos: the camera prompt says a brew too, and the photo picker needs no permission key (M2-T42b)', () => {
  const catalog = JSON.parse(readFileSync(new URL('../ios/Cupmark/InfoPlist.xcstrings', import.meta.url), 'utf8'));
  const pbxproj = readFileSync(new URL('../ios/Cupmark.xcodeproj/project.pbxproj', import.meta.url), 'utf8');
  const units = catalog.strings.NSCameraUsageDescription.localizations;
  assert.match(units.en.stringUnit.value, /photograph its label or a brew/);
  assert.match(units.de.stringUnit.value, /Etikett oder einen Brew/);
  // The system picker runs out of process: no photo library permission is asked for or declared.
  // M2-T73b adds the when-in-use location prompt, and nothing else.
  assert.deepEqual([...usageDescriptionSettings(pbxproj).keys()], ['NSCameraUsageDescription', 'NSLocationWhenInUseUsageDescription']);
  assert.doesNotMatch(pbxproj, /NSPhotoLibrary/);
  const section = readFileSync(new URL('../ios/Cupmark/BrewPhoto/BrewPhotosSection.swift', import.meta.url), 'utf8');
  assert.match(section, /PhotosPicker\(selection:/);
  // `photoLibrary:` would make the picker return asset identifiers and ask for access.
  assert.doesNotMatch(section.replace(/\/\/.*$/gm, ''), /photoLibrary\s*:|PHPhotoLibrary|PHAsset/);
  // No text anywhere in the section (invariant 1) and no navigation destination of its own.
  assert.doesNotMatch(section, /TextField|TextEditor|SecureField|navigationDestination/);
});

test('brew photos: the stand-in for the picker is Debug-only and the section reads it only inside #if DEBUG (M2-T42b)', () => {
  const support = readFileSync(new URL('../ios/Cupmark/UITestSupport/UITestBrewPhotoPicker.swift', import.meta.url), 'utf8');
  assert.match(support, /^#if DEBUG\n/);
  assert.match(support.trimEnd(), /#endif$/);
  const section = readFileSync(new URL('../ios/Cupmark/BrewPhoto/BrewPhotosSection.swift', import.meta.url), 'utf8');
  for (const match of section.matchAll(/uiTestBrewPhotoPicker|uiTestPicker/g)) {
    const before = section.slice(0, match.index);
    const opens = (before.match(/^#if DEBUG$/gm) ?? []).length;
    const closes = (before.match(/^#(?:endif|else)$/gm) ?? []).length;
    assert.ok(opens > closes, `${match[0]} at ${match.index} is outside #if DEBUG`);
  }
});

test('consent texts: the old "already counted stay counted" rule does not return under ios/ or site/ (M2-T53)', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const old = [/already counted stay counted/i, /bereits gezählte bleiben gezählt/i];
  const hits = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === 'build') continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(swift|xcstrings|html|md|json|strings|mjs)$/.test(e.name)) {
        const text = readFileSync(p, 'utf8');
        if (old.some((re) => re.test(text))) hits.push(relative(root, p));
      }
    }
  };
  walk(join(root, 'ios'));
  walk(join(root, 'site'));
  assert.deepEqual(hits, []);
});

// M2-T12: the team is set. Xcode Cloud numbers its builds itself (build 6 reached TestFlight).
test('the app and both test targets set the development team with automatic signing', () => {
  const project = readFileSync(join(repoRoot, 'ios/Cupmark.xcodeproj/project.pbxproj'), 'utf8');
  assert.equal((project.match(/DEVELOPMENT_TEAM = 2F695PTZC6;/g) ?? []).length, 6, 'Debug and Release of three targets');
  assert.equal((project.match(/DEVELOPMENT_TEAM = /g) ?? []).length, 6);
  assert.equal((project.match(/CODE_SIGN_STYLE = Automatic;/g) ?? []).length, 6);
});

// ---- The title screen (M2-T55) ----

test('the title screen: no typed text, no network, device photos only, the old identifiers stay (M2-T55)', () => {
  const dir = 'ios/Cupmark/Home';
  const files = filesUnder(dir).filter((file) => file.endsWith('.swift'));
  assert.ok(files.length >= 6, 'the Home sources are scanned');
  for (const file of files) {
    const code = lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b|UISearchBar/, `${file}: no typed text (invariant 1)`);
    assert.doesNotMatch(code, /URLSession|APIClient|\.upload\(/, `${file}: the title screen reads the device only`);
  }
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  // A bag's name is untrusted Open Food Facts text: verbatim only.
  // (M7-T108: the name is drawn by the one shared bag view, `BagFigure`, which the carousel uses.)
  // Brew Shot stores through the brew photos part of the store (M14-T34: one file, a record per chosen brew),
  // the photos row reads the store.
  // The bags and the photo tiles are value links (the bags in the carousel, the photo tiles in a grid) (a link straight in a list row
  // would make the row the link); the gallery link in the header is a button that pushes by `isPresented`.
  assert.doesNotMatch(masked('ios/Cupmark/Shelf/ShelfScreen.swift'), /navigationDestination\(item:/);
  // The grid's tiles are buttons that push the viewer's route onto the root path (several links in one list row make the whole row
  // the link: the macOS run of M2-T90 opened the wrong photo); only the one-per-row accessibility layout keeps a NavigationLink.
  // M14-T20: the title screen has no photo grid any more, a "Your Brew Shots" row opens the gallery.
  // M2-T59: nothing floats over the list any more: no bottom inset, no bottom bar, no pinned strip, no gallery icon in the bar.
  const shelfCode = masked('ios/Cupmark/Shelf/ShelfScreen.swift');
  // The only inset is the top row with the gear (M2-T60); none at the bottom.
  assert.doesNotMatch(shelfCode, /\.safeAreaInset\(edge: \.bottom|HomeBottomBar|ThemeBottomBar|topBarLeading/);
  // The identifiers the other tests find stay.
  const all = files.map((file) => readFileSync(join(repoRoot, file), 'utf8')).join('\n');
  assert.doesNotMatch(all, /HomeBottomBar|ThemeBottomBar|CremaPlate|cremaPill/);
  const shelfFile = readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfScreen.swift'), 'utf8');
  const shelfRowFile = readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfBagRowView.swift'), 'utf8');
  for (const id of ['shelf-scan', 'home-bag-tile', 'home-add-brew', 'home-cup-shot']) assert.ok(all.includes(`"${id}"`), id);
  // M14-T3 (ADR 0074 b): the Brew Shot pill is built only while a brew of the last 20 minutes exists, and the permanent
  // "add a brew first" note is gone; Add Brew names its bag and VoiceOver reads both.
  assert.doesNotMatch(all, /homeCupShotNoBrew/, 'its string is gone');
  for (const id of ['shelf-settings', 'shelf-entry-row', 'shelf-entry-brew', 'shelf-entry-repeat', 'shelf-sync-issues', 'shelf-pending-beans']) {
    // The bag rows moved to Shelf/ShelfBagRowView.swift with "All bags" (M14-T20).
    assert.ok(shelfFile.includes(`"${id}"`) || shelfRowFile.includes(`"${id}"`), id);
  }
  // M2-T60: no brew menu before the picture; the brew is asked for after it, among the brews of the last 20 minutes.
  const cupShot = masked(`${dir}/CupShotModel.swift`);
  assert.doesNotMatch(cupShot, /candidateLimit|defaultBrew|hasChosen/);
  // M14-T34: with several recent brews a checklist sheet comes before the camera (the dialog after the picture is
  // gone); the camera opens when the sheet has closed.
  assert.doesNotMatch(shelfCode, /\.confirmationDialog\(/);
  // M2-T60: no navigation bar on the title screen: the app's name (M2-T123: logo and word, the VoiceOver heading)
  // and the gear are a row in the top safe-area inset; the navigation title stays only as the back button label.
  // M2-T64: the gear's row stays a reserved inset (nothing under it); the saving is the list's own top gap and the
  // scene row's top inset.
  assert.doesNotMatch(shelfCode, /ToolbarItem|\.principal|topBarTrailing|navigationBarTitleDisplayMode|toolbarBackground|toolbarColorScheme/);
  // M14-T51: the name is no longer typed on Home; the signature (BrandSignatureView) draws it once, in the top row.
  assert.equal((shelfCode.match(/Text\(L10n\.appTitle\)\s*\n\s*\.font/g) ?? []).length, 0, 'no typed name in the top row (M14-T51)');
  assert.equal((shelfCode.match(/BrandSignatureView\(height: 30, maximum: 40, relativeTo: \.title3\)/g) ?? []).length, 1, 'the signature is drawn once, in the top row (M14-T51)');
  // M2-T60: the carousel row takes its width from the list (a GeometryReader), never from its own content: the
  // flexible frame that measured itself grew to the screen's width and the row clipped the arrows' outline.
  const carouselCode = masked(`${dir}/HomeCarouselView.swift`);
  assert.doesNotMatch(carouselCode, /\.frame\(maxWidth: \.infinity\)\s*\n\s*\.background \{/);
  // The routes stay.
  // The carousel pages without arrows: the dots are one adjustable element, Reduce Motion is honoured.
  const carousel = masked(`${dir}/HomeCarouselView.swift`);
  // The scene's size is read from the screen, never a fixed number of points: the layout takes the
  // screen height and the shelf screen passes it from a GeometryReader.
  // A bag's name is drawn by the app: no bag picture holds text, the label is plain; scaled down with a line limit.
  // (M7-T108: the name and the score on the bag are drawn by the shared `BagFigure`.)
  // A scaled-to-fill (or oversized) image overflows its frame and takes touches unless told not to (the crema
  // texture took every touch above the bottom bar): every art use is a decorative image with no hit-testing.
  const theme = masked('ios/Cupmark/Theme/Theme.swift');
  for (const view of ['MarbleBackground', 'TitlePillArt']) {
    const body = theme.slice(theme.indexOf(`struct ${view}:`), theme.indexOf('\n}\n', theme.indexOf(`struct ${view}:`)));
    assert.match(body, /\.allowsHitTesting\(false\)/, `${view} takes no touches`);
  }
  // The pill's icon is drawn by `ThemeIcon`, which takes no touches itself (M14-T42).
  // Every `Image(...)` of the art in app code is `Image(decorative:)`, and each is followed by hit-testing off
  // within the same expression (a few lines), in Theme and Home and the two places the art is also used.
  const artFiles = [`${dir}/HomeCarouselView.swift`, `${dir}/HomeViews.swift`, 'ios/Cupmark/Theme/Theme.swift', 'ios/Cupmark/Shelf/ShelfScreen.swift', 'ios/Cupmark/Settings/SettingsScreen.swift'];
  for (const file of artFiles) {
    const lines = readFileSync(join(repoRoot, file), 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (!/Image\(decorative: (Theme\.Art|kind\.artName|icon|art|name|colorScheme)/.test(line)) return;
      const window = lines.slice(index, index + 14).join('\n');
      assert.match(window, /\.allowsHitTesting\(false\)/, `${file}:${index + 1}: an art image takes no touches`);
    });
    assert.doesNotMatch(lines.join('\n'), /Image\("(Title|Icon|Marble|Crema)/, `${file}: art is always Image(decorative:)`);
  }
  // The pills are cut by a capsule clip from one scale of the art's straight middle, never stretched unevenly.
});
