// Tests for scripts/generate-ios-vocabulary.mjs, scripts/generate-ios-api.mjs,
// scripts/check-ios-strings.mjs and the stage configuration in ios/Config (M2-T9).
// Run: node --test scripts/ios-scripts.test.mjs (needs `npm ci` in contracts/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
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

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const fixture = (extra = {}) => ({
  brew: {
    version: 9,
    status: 'published',
    methods: [{ id: 'pour_over' }, { id: 'v60' }],
    ranges: { dose_g: { minimum: 5, maximum: 100, multipleOf: 0.1 } },
    ...extra,
  },
});

test('names: snake_case to Swift', () => {
  assert.equal(lowerCamel('from_15_to_30'), 'from15To30');
  assert.equal(lowerCamel('g_250'), 'g250');
  assert.equal(upperCamel('flavour_categories'), 'FlavourCategories');
  assert.equal(singular('methods'), 'method');
  assert.equal(singular('flavour_categories'), 'flavour_category');
  assert.equal(singular('processes'), 'process');
  assert.equal(singular('criteria'), 'criterion');
  assert.equal(singular('water_temp_special'), 'water_temp_special');
  assert.equal(singular('varieties'), 'variety');
  assert.equal(singular('species'), 'species');
  assert.equal(singular('origins'), 'origin');
  assert.equal(singular('roaster_radii'), 'roaster_radius');
  assert.equal(swiftMember('default'), '`default`');
  assert.throws(() => swiftMember('raw_value'), /reserved/);
  assert.equal(swiftString('a"b\\c\n'), '"a\\"b\\\\c\\n"');
});

test('ids that look like Optional cases get a Swift case named after their list', () => {
  assert.equal(listSubject('milk_types'), 'Milk');
  assert.equal(listSubject('methods'), 'Method');
  assert.equal(listSubject('water_temp_special'), 'WaterTempSpecial');
  assert.equal(swiftCase('milk_types', 'none'), 'noMilk');
  assert.equal(swiftCase('methods', 'none'), 'noMethod');
  assert.equal(swiftCase('grind_kinds', 'some'), 'someGrind');
  assert.equal(swiftCase('milk_types', 'oat'), 'oat');
  assert.equal(swiftCase('milk_types', 'other_plant'), 'otherPlant');
  assert.equal(swiftCase('milk_types', 'default'), '`default`');
});

test('generateSwift renames none to noMilk and keeps the raw value', () => {
  const files = fixture({ milk_types: [{ id: 'none' }, { id: 'oat' }] });
  const swift = generateSwift({ version: 9, files, languages: ['en'] });
  assert.match(swift, /case noMilk = "none"/);
  assert.doesNotMatch(swift, /case `?none`?\b/);
  // A clash with the renamed case is caught, not emitted twice.
  const clash = fixture({ milk_types: [{ id: 'none' }, { id: 'no_milk' }] });
  assert.throws(() => generateSwift({ version: 9, files: clash, languages: ['en'] }), /two ids become case noMilk/);
});

test('generateSwift uses the renamed case for parents and children too', () => {
  const files = fixture({ groups: [{ id: 'none', notes: [{ id: 'some' }] }] });
  const swift = generateSwift({ version: 9, files, languages: ['en'] });
  assert.match(swift, /case noGroup = "none"/);
  assert.match(swift, /case someNote = "some"/);
  assert.match(swift, /case \.noGroup: return \[\.someNote\]/);
  assert.match(swift, /case \.someNote: return \.noGroup/);
  assert.doesNotMatch(swift, /\.(none|some)\b/);
});

test('no generated case of the real vocabulary is none or some', () => {
  const version = latestPublishedVersion();
  const swift = generateSwift({ version, files: loadVocabulary(version), languages: LANGUAGES, brewFields: v3BrewFields() });
  assert.doesNotMatch(swift, /^\s*case `?(none|some)`?\b/m);
  assert.doesNotMatch(swift, /\.(none|some)\b/);
  assert.match(swift, /case noMilk = "none"/);
});

test('generateSwift emits a parent reference (country in origins) as a typed, optional entry of the same list', () => {
  const files = {
    bean: {
      version: 9,
      status: 'published',
      origins: [{ id: 'indonesia' }, { id: 'bali', country: 'indonesia' }, { id: 'none' }],
      species: [{ id: 'arabica' }],
    },
  };
  const swift = generateSwift({ version: 9, files, languages: ['en'] });
  assert.match(swift, /enum Origin: String/);
  assert.match(swift, /enum Species: String/);
  assert.match(swift, /var country: Vocabulary\.Origin\? \{/);
  assert.match(swift, /case \.bali: return \.indonesia/);
  assert.match(swift, /case \.indonesia: return nil/);
  assert.match(swift, /case \.noOrigin: return nil/);
  assert.doesNotMatch(swift, /var country: String/);
  // A broken reference fails generation instead of emitting a dangling case.
  const broken = structuredClone(files);
  broken.bean.origins[1].country = 'atlantis';
  assert.throws(() => generateSwift({ version: 9, files: broken, languages: ['en'] }), /country "atlantis" is not an entry of origins/);
  const nested = structuredClone(files);
  nested.bean.origins.push({ id: 'ubud', country: 'bali' });
  assert.throws(() => generateSwift({ version: 9, files: nested, languages: ['en'] }), /has a country itself/);
  // Other scalar attributes stay plain values.
  const plain = generateSwift({ version: 9, files: fixture({ bag_sizes: [{ id: 'g_250', grams: 250 }] }), languages: ['en'] });
  assert.match(plain, /var grams: Int \{/);
});

test('the real vocabulary: Origin.country, Species and Variety, and java in two enums without a clash', () => {
  const version = appVocabularyVersion();
  assert.equal(version, 7);
  const swift = generateSwift({ version, files: loadVocabulary(version), languages: LANGUAGES, brewFields: v3BrewFields() });
  assert.match(swift, /var country: Vocabulary\.Origin\? \{/);
  for (const region of ['hawaii: return .usa', 'sumatra: return .indonesia', 'java: return .indonesia', 'bali: return .indonesia', 'flores: return .indonesia']) {
    assert.ok(swift.includes(`case .${region}`), region);
  }
  assert.match(swift, /enum Species: String, CaseIterable, Codable, Sendable, VocabularyItem \{/);
  assert.match(swift, /case arabicaRobustaBlend = "arabica_robusta_blend"/);
  assert.match(swift, /enum Variety: String, CaseIterable, Codable, Sendable, VocabularyItem \{/);
  assert.match(swift, /case ethiopia74110 = "ethiopia_74110"/);
  // v4 (M2-T73a): the two radius lists, with meters and the default as typed members.
  assert.match(swift, /enum RoasterRadius: String, CaseIterable, Codable, Sendable, VocabularyItem \{/);
  assert.match(swift, /enum CoffeeShopRadius: String, CaseIterable, Codable, Sendable, VocabularyItem \{/);
  assert.match(swift, /case km50 = "km_50"/);
  assert.match(swift, /case m1000 = "m_1000"/);
  assert.match(swift, /case \.km50: return true/);
  assert.match(swift, /case \.m1000: return true/);
  // v5 (M4-T6): the feedback topics and the placement events, and the satisfaction range.
  assert.match(swift, /enum FeedbackTopic: String, CaseIterable, Codable, Sendable, VocabularyItem \{/);
  assert.match(swift, /enum PlacementEvent: String, CaseIterable, Codable, Sendable, VocabularyItem \{/);
  assert.match(swift, /case openedInStore = "opened_in_store"/);
  assert.match(swift, /static let feedbackSatisfaction = VocabularyRange\(minimum: 1\.0, maximum: 5\.0, multipleOf: 1\.0\)/);
  const javaCases = swift.match(/^\s*case java = "java"$/gm) ?? [];
  assert.equal(javaCases.length, 2, 'Origin.java and Variety.java');
  assert.doesNotMatch(swift, /case robusta = "robusta"[\s\S]*enum Variety[\s\S]*case robusta/, 'robusta is a species only');
});

test('describeVocabulary finds lists, nested lists, ranges and constants', () => {
  const files = fixture({
    max_picks: 3,
    groups: [
      { id: 'g1', items: [{ id: 'a' }, { id: 'b' }] },
      { id: 'g2', items: [{ id: 'c', grams: 2 }] },
    ],
  });
  const { lists, ranges, constants } = describeVocabulary(files);
  assert.deepEqual(
    lists.map((l) => [l.namespace, l.items.map((i) => i.id), l.parent]),
    [
      ['methods', ['pour_over', 'v60'], undefined],
      ['groups', ['g1', 'g2'], undefined],
      ['items', ['a', 'b', 'c'], 'groups'],
    ],
  );
  assert.deepEqual(ranges, [{ path: 'brew.ranges.dose_g', name: 'doseG', minimum: 5, maximum: 100, multipleOf: 0.1 }]);
  assert.deepEqual(constants, [{ path: 'brew.max_picks', name: 'maxPicks', value: 3 }]);
});

test('describeVocabulary rejects what the contract rules reject', () => {
  assert.throws(() => describeVocabulary(fixture({ methods: [{ id: 'a' }, { id: 'a' }] })), /duplicate id/);
  assert.throws(() => describeVocabulary(fixture({ tags: ['a'] })), /not a list of objects with an id/);
  assert.throws(() => describeVocabulary(fixture({ methods: [{ id: 'a', meta: { x: 1 } }] })), /neither a scalar nor an id list/);
});

test('generateSwift writes enums with raw values equal to the ids', () => {
  const swift = generateSwift({ version: 9, files: fixture(), languages: ['en', 'de'] });
  assert.match(swift, /enum Method: String, CaseIterable, Codable, Sendable, VocabularyItem \{/);
  assert.match(swift, /case pourOver = "pour_over"/);
  assert.match(swift, /case v60 = "v60"/);
  assert.match(swift, /static let doseG = VocabularyRange\(minimum: 5\.0, maximum: 100\.0, multipleOf: 0\.1\)/);
  assert.match(swift, /static let fallback: VocabularyLanguage = \.en/);
  assert.match(swift, /static let version = 9/);
});

test('generateSwift output changes when an id is added (the drift check can see it)', () => {
  const before = generateSwift({ version: 9, files: fixture(), languages: ['en'] });
  const after = generateSwift({
    version: 9,
    files: fixture({ methods: [{ id: 'pour_over' }, { id: 'v60' }, { id: 'siphon' }] }),
    languages: ['en'],
  });
  assert.notEqual(before, after);
  assert.match(after, /case siphon = "siphon"/);
});

test('the committed Vocabulary.swift matches the app vocabulary', () => {
  const version = appVocabularyVersion();
  const brewFields = brewParameterFields(loadOpenApi());
  const fresh = generateSwift({ version, files: loadVocabulary(version), languages: LANGUAGES, brewFields, scoreScales: publishedScoreScales(), fieldRuleVersions: publishedFieldRules() });
  assert.equal(readFileSync(GENERATED_FILE, 'utf8').replace(/\r\n/g, '\n'), fresh);
});

// M9-T4 (ADR 0071 point 5): the method field rules of every published version, also of versions the
// app does not bundle. A brew keeps the rules of the vocabulary_version stored with it.
test('brewFieldLists names the vocabulary list of each BrewParameters field that has one', () => {
  const lists = brewFieldLists(loadOpenApi());
  assert.equal(lists.method, 'methods');
  assert.equal(lists.grinder, 'grinders');
  assert.equal(lists.machine_strength, 'machine_strength');
  assert.equal(lists.machine_amount, 'machine_amount');
  // A number has no list.
  for (const field of ['dose_dg', 'water_g', 'brew_time_s', 'grind_normalised', 'grind_setting', 'water_temp_c']) assert.ok(!(field in lists), field);
  assert.throws(() => brewFieldLists({}), /BrewParameters\.properties is missing/);
});

test('publishedFieldRules: the rules of each version\'s brew.json, and no method for a field whose list the version lacks', () => {
  const versions = publishedFieldRules();
  assert.deepEqual(versions.map((v) => v.version), publishedScoreScales().map((s) => s.version), 'every published version');
  const methodsOf = (version, field) => versions.find((v) => v.version === version).rules.find((rule) => rule.field === field)?.methods;
  for (const { version, rules } of versions) {
    const file = loadVocabulary(version).brew;
    const fileRules = file.field_rules ?? {};
    for (const { field, methods } of rules) {
      if (field in fileRules) assert.deepEqual(methods, Object.keys(fileRules[field].allowed_methods), `v${version} ${field}`);
      else assert.deepEqual(methods, [], `v${version} ${field}: not in the file, so its list is missing and no method allows it`);
    }
    // Every rule of the file is there.
    for (const field of Object.keys(fileRules)) assert.ok(rules.some((rule) => rule.field === field), `v${version} ${field}`);
    // The wheels: no method while the version has no such list, the file's rule from then on.
    for (const field of ['machine_strength', 'machine_amount']) {
      if (field in file) assert.deepEqual(methodsOf(version, field), Object.keys(fileRules[field].allowed_methods), `v${version} ${field}`);
      else assert.deepEqual(methodsOf(version, field), [], `v${version} ${field}`);
    }
    // The grinder and the setting on its scale: no method before the version has grinders.
    if (!('grinders' in file)) {
      assert.deepEqual(methodsOf(version, 'grinder'), [], `v${version}`);
      assert.deepEqual(methodsOf(version, 'grind_setting'), [], `v${version}`);
    }
    // In BrewParameters order.
    const order = brewParameterFields(loadOpenApi());
    assert.deepEqual(rules.map((rule) => rule.field), order.filter((field) => rules.some((rule) => rule.field === field)), `v${version}`);
  }
  // ADR 0071 point 4: a machine brew is in grams up to v6 and on the wheels from v7.
  assert.equal(methodsOf(6, 'dose_dg'), undefined, 'v6: every method takes a dose');
  assert.ok(!methodsOf(7, 'dose_dg').includes('fully_automatic'));
  assert.ok(!methodsOf(7, 'dose_dg').includes('pod_machine'));
  assert.deepEqual(methodsOf(7, 'machine_strength'), ['fully_automatic', 'pod_machine']);
  assert.deepEqual(methodsOf(6, 'machine_strength'), []);
});

test('the committed Vocabulary.swift has the field rules of every published version, by method id', () => {
  const swift = readFileSync(GENERATED_FILE, 'utf8');
  const index = swiftBlock(swift, 'static let fieldRulesByVersion: [Int: [Vocabulary.BrewField: Set<String>]] = [');
  assert.deepEqual(index.split('\n').slice(1).map((row) => row.trim()), [...publishedFieldRules().map(({ version }) => `${version}: fieldRulesV${version},`), ']']);
  for (const { version, rules } of publishedFieldRules()) {
    const table = swiftBlock(swift, `private static let fieldRulesV${version}: [Vocabulary.BrewField: Set<String>] = [`);
    // The last table is followed by the closing brace of the extension.
    assert.deepEqual(table.split('\n').slice(1).map((row) => row.trim()).filter((row) => row !== '}'), [
      ...rules.map(({ field, methods }) => `.${swiftMember(field)}: [${methods.map((id) => JSON.stringify(id)).join(', ')}],`),
      ']',
    ], `v${version}`);
  }
  // Method ids are strings there, not cases: a version the app does not bundle can name a method the bundled enum
  // does not have (as v7's pod_machine was while the app bundled v6, M9-T4).
  assert.match(swift, /\.machineStrength: \["fully_automatic", "pod_machine"\],/);
});

test('generateSwift checks the field rules it is given', () => {
  const rules = (version, list) => ({ version, rules: list });
  const own = publishedFieldRules().find((entry) => entry.version === 3);
  const generate = (fieldRuleVersions) => generateSwift({ version: 3, files: v3Files(), languages: LANGUAGES, brewFields: v3BrewFields(), fieldRuleVersions });
  const ok = generate([rules(4, []), own]);
  assert.match(ok, /        3: fieldRulesV3,\n        4: fieldRulesV4,/, 'sorted by version');
  assert.match(ok, /private static let fieldRulesV4: \[Vocabulary\.BrewField: Set<String>\] = \[:\]/, 'a version without a rule is an empty table');
  assert.doesNotMatch(generateV3(), /fieldRulesByVersion/, 'only when asked for');
  assert.throws(() => generate([rules(4, [])]), /bundled v3 is missing/);
  assert.throws(() => generate([own, own]), /appears twice/);
  assert.throws(() => generate([rules(3, own.rules.filter((rule) => rule.field !== 'grinder'))]), /differs from its brew\.json field_rules for grinder/);
  assert.throws(() => generate([rules(3, own.rules.map((rule) => (rule.field === 'grinder' ? { ...rule, methods: ['espresso'] } : rule)))]), /differs from its brew\.json field_rules for grinder/);
  assert.throws(() => generate([own, rules(4, [{ field: 'colour', methods: [] }])]), /not a BrewParameters field/);
  assert.throws(() => generate([own, rules(4, [{ field: 'grinder', methods: [] }, { field: 'grinder', methods: [] }])]), /rules grinder twice/);
  // A version without field rules has no BrewField type to key them by.
  assert.throws(() => generateSwift({ version: 2, files: loadVocabulary(2), languages: LANGUAGES, fieldRuleVersions: [rules(2, [])] }), /needs a bundled version with field_rules/);
});

// M2-T137: the rating scale of every published version, also of versions the app does not bundle.
test('publishedScoreScales reads criteria.json scale of every published version, v7 included', () => {
  const scales = publishedScoreScales();
  assert.deepEqual(scales.map((s) => s.version), [1, 2, 3, 4, 5, 6, 7]);
  for (const { version, scale } of scales) assert.deepEqual(scale, loadVocabulary(version).criteria.scale, `v${version}`);
  assert.equal(scales.find((s) => s.version === 6).scale.maximum, 5);
  assert.equal(scales.find((s) => s.version === 5).scale.maximum, 10);
});

test('the committed Vocabulary.swift has the score scale of every published version, and only there', () => {
  const swift = readFileSync(GENERATED_FILE, 'utf8');
  const block = /static let scoreScales: \[Int: VocabularyRange\] = \[\n([\s\S]*?)\n    \]/.exec(swift);
  assert.ok(block, 'scoreScales is generated');
  const rows = block[1].split('\n').map((row) => row.trim());
  assert.deepEqual(rows, publishedScoreScales().map(({ version, scale }) =>
    `${version}: VocabularyRange(minimum: ${scale.minimum.toFixed(1)}, maximum: ${scale.maximum.toFixed(1)}, multipleOf: ${scale.multipleOf}),`));
});

test('generateSwift checks the score scales it is given', () => {
  const files = { ...fixture(), criteria: { version: 9, status: 'published', scale: { minimum: 1, maximum: 5, multipleOf: 0.5 } } };
  const scale = (maximum, multipleOf = 0.5) => ({ minimum: 1, maximum, multipleOf });
  const ok = generateSwift({ version: 9, files, languages: ['en'], scoreScales: [{ version: 9, scale: scale(5) }, { version: 8, scale: scale(10) }] });
  assert.match(ok, /        8: VocabularyRange\(minimum: 1\.0, maximum: 10\.0, multipleOf: 0\.5\),\n        9: VocabularyRange/, 'sorted by version');
  assert.doesNotMatch(generateSwift({ version: 9, files, languages: ['en'] }), /scoreScales/, 'only when asked for');
  assert.throws(() => generateSwift({ version: 9, files, languages: ['en'], scoreScales: [{ version: 8, scale: scale(10) }] }), /bundled v9 is missing/);
  assert.throws(() => generateSwift({ version: 9, files, languages: ['en'], scoreScales: [{ version: 9, scale: scale(10) }] }), /differs from its criteria\.json scale/);
  assert.throws(() => generateSwift({ version: 9, files, languages: ['en'], scoreScales: [{ version: 9, scale: scale(5) }, { version: 9, scale: scale(5) }] }), /appears twice/);
  assert.throws(() => generateSwift({ version: 9, files, languages: ['en'], scoreScales: [{ version: 9, scale: scale(5) }, { version: 8, scale: scale(10, 0.1) }] }), /not exact/);
  assert.throws(() => generateSwift({ version: 9, files, languages: ['en'], scoreScales: [{ version: 9, scale: scale(5) }, { version: 8, scale: { minimum: 0, maximum: 10, multipleOf: 0.5 } }] }), /0 < minimum < maximum/);
});

// ---- Vocabulary v3 (draft, M2-T3): grinders with a scale, and the method field rules. ----

/** The fields v3 added to BrewParameters when it was published (M2-T4). */
const V3_FIELDS = ['grinder', 'grind_setting'];
const v3BrewFields = () => brewParameterFields(loadOpenApi());
const v3Files = () => structuredClone(loadVocabulary(3));
const generateV3 = (files = v3Files(), brewFields = v3BrewFields()) =>
  generateSwift({ version: 3, files, languages: LANGUAGES, brewFields });
/** The body of a generated Swift switch property or table, from its declaration to the next blank line. */
const swiftBlock = (swift, declaration) => {
  const start = swift.indexOf(declaration);
  assert.ok(start >= 0, `no ${declaration}`);
  const end = swift.indexOf('\n\n', start);
  return swift.slice(start, end < 0 ? undefined : end);
};

test('v3 draft: the generator describes it instead of throwing on grinders.<id>.scale', () => {
  const swift = generateV3();
  assert.match(swift, /static let version = 3/);
  assert.match(swift, /enum Grinder: String, CaseIterable, Codable, Sendable, VocabularyItem \{/);
  assert.match(swift, /case grinders = "grinders"/);
  assert.match(swift, /case \.grinders: return "brew"/);
});

test('v3 draft: Grinder.scale is a typed optional range, read from every grinder in the file', () => {
  const swift = generateV3();
  const block = swiftBlock(swift, 'var scale: VocabularyRange? {');
  for (const grinder of loadVocabulary(3).brew.grinders) {
    const member = swiftCase('grinders', grinder.id);
    const value = grinder.scale === undefined
      ? 'nil'
      : `VocabularyRange(minimum: ${grinder.scale.minimum.toFixed(1)}, maximum: ${grinder.scale.maximum.toFixed(1)}, multipleOf: ${grinder.scale.multipleOf.toFixed(1)})`;
    assert.ok(block.includes(`case .${member}: return ${value}\n`), `${grinder.id}: ${value}`);
  }
  assert.match(block, /case \.nicheZero: return VocabularyRange\(minimum: 0\.0, maximum: 50\.0, multipleOf: 0\.5\)/);
  assert.match(block, /case \.preGround: return nil/);
  assert.match(block, /case \.other: return nil/);
  // A scale is no global range and no constant; the scale attribute is not a plain property.
  assert.doesNotMatch(swift, /"brew\.grinders/);
  assert.doesNotMatch(swift, /static let (comandanteC40|nicheZero)/);
});

test('v3 draft: field_rules become a typed method table, never Bool constants', () => {
  const swift = generateV3();
  assert.doesNotMatch(swift, /: Bool = /, 'no Bool constant');
  assert.doesNotMatch(swift, /\.bool\(/, 'no Bool in Constants.all');
  assert.doesNotMatch(swift, /field_rules\./, 'no rule under a JSON path');
  assert.doesNotMatch(swift, /allowedMethods/);
  // The constants of v3 are those of v2: the rules add none.
  const constants = (text) => swiftBlock(text, 'enum Constants {');
  const v2 = generateSwift({ version: 2, files: loadVocabulary(2), languages: LANGUAGES });
  assert.equal(constants(swift), constants(v2));
  // The table holds exactly the file's rules, in file order, as typed cases.
  const table = swiftBlock(swift, 'static let fieldRules: [Vocabulary.BrewField: [Vocabulary.Method]] = [');
  const rules = Object.entries(loadVocabulary(3).brew.field_rules);
  const rows = table.split('\n').slice(1).map((row) => row.trim());
  assert.deepEqual(rows, [
    ...rules.map(([field, rule]) =>
      `.${swiftMember(field)}: [${Object.keys(rule.allowed_methods).map((id) => `.${swiftCase('methods', id)}`).join(', ')}],`),
    ']',
  ]);
  assert.match(swift, /extension Vocabulary\.Method \{/);
  assert.match(swift, /func allows\(_ field: Vocabulary\.BrewField\) -> Bool \{\n {8}guard let methods = Self\.fieldRules\[field\] else \{ return true \}\n {8}return methods\.contains\(self\)/);
  assert.match(swift, /var allowedFields: \[Vocabulary\.BrewField\] \{/);
});

test('v3 draft: BrewField is every BrewParameters field but method, and grind_setting lies on the grinder scale', () => {
  const swift = generateV3();
  const block = swiftBlock(swift, 'enum BrewField: String, CaseIterable, Codable, Sendable {');
  const cases = [...block.matchAll(/^ {8}case (\w+) = "(\w+)"$/gm)].map((m) => m[2]);
  assert.deepEqual(cases, v3BrewFields().filter((field) => field !== 'method'));
  for (const field of ['dose_dg', 'water_temp_c', 'water_temp_special', 'milk', 'grinder', 'grind_setting']) assert.ok(cases.includes(field), field);
  const scaledBy = swiftBlock(swift, 'var scaledBy: Vocabulary.BrewField? {');
  assert.match(scaledBy, /case \.grindSetting: return \.grinder\n/);
  assert.match(scaledBy, /case \.grinder: return nil\n/);
  assert.equal((scaledBy.match(/return \./g) ?? []).length, 1);
});

test('v3 draft: the rules come from the file, so a changed rule changes the output', () => {
  const files = v3Files();
  delete files.brew.field_rules.water_temp_c.allowed_methods.siphon;
  const changed = generateV3(files);
  assert.notEqual(changed, generateV3());
  assert.match(changed, /\.waterTempC: \[\.espresso, \.v60, \.chemex, \.kalita, \.batchFilter, \.aeropress, \.frenchPress, \.fullyAutomatic\],/);
});

test('v3 draft: generation fails on a rule that names an unknown method or field', () => {
  const unknownMethod = v3Files();
  unknownMethod.brew.field_rules.water_temp_special.allowed_methods.turbo_press = true;
  assert.throws(() => generateV3(unknownMethod), /field_rules\.water_temp_special: turbo_press is not a method/);
  const unknownField = v3Files();
  unknownField.brew.field_rules.grind_size = { allowed_methods: { espresso: true } };
  assert.throws(() => generateV3(unknownField), /field_rules\.grind_size: grind_size is not a BrewParameters field/);
  // The fields come from BrewParameters: without the v3 fields the draft does not generate.
  assert.throws(() => generateV3(v3Files(), v3BrewFields().filter((field) => !V3_FIELDS.includes(field))), /grinder is not a BrewParameters field/);
  // Rules need the field list; the method itself is never ruled.
  assert.throws(() => generateSwift({ version: 3, files: v3Files(), languages: LANGUAGES }), /needs brewFields/);
  const methodRule = v3Files();
  methodRule.brew.field_rules.method = { allowed_methods: { espresso: true } };
  assert.throws(() => generateV3(methodRule), /the method is never ruled by a method/);
  // Rules belong at the top of brew.json only.
  const elsewhere = v3Files();
  elsewhere.shelf.field_rules = structuredClone(elsewhere.brew.field_rules);
  assert.throws(() => generateV3(elsewhere), /field rules belong at the top of brew\.json/);
});

test('v3 draft: generation fails on a scale off its step or with an inexact step', () => {
  const offStep = v3Files();
  offStep.brew.grinders.find((g) => g.id === 'comandante_c40').scale.maximum = 50.5;
  assert.throws(() => generateV3(offStep), /grinders\.comandante_c40: scale minimum and maximum are not on the step 1/);
  const inexact = v3Files();
  inexact.brew.grinders.find((g) => g.id === 'niche_zero').scale.multipleOf = 0.1;
  assert.throws(() => generateV3(inexact), /grinders\.niche_zero: scale step 0\.1 is not exact/);
  const notARange = v3Files();
  notARange.brew.grinders[0].scale = { minimum: 0, maximum: 50 };
  assert.throws(() => generateV3(notARange), /comandante_c40: scale is not a range/);
  const unscaled = v3Files();
  unscaled.brew.grinders.find((g) => g.id === 'pre_ground').scale = { minimum: 0, maximum: 10, multipleOf: 1 };
  assert.throws(() => generateV3(unscaled), /pre_ground has no scale/);
  // A scale on an entry of another list is no attribute the generator accepts.
  const otherList = v3Files();
  otherList.brew.methods[0].scale = { minimum: 0, maximum: 10, multipleOf: 1 };
  assert.throws(() => generateV3(otherList), /methods\.espresso: scale is only allowed in grinders/);
});

test('the v3 fields are in BrewParameters, because v3 is published', () => {
  for (const field of V3_FIELDS) assert.ok(brewParameterFields(loadOpenApi()).includes(field), field);
});

test('v2 has no grinders and no rules, so its output is unchanged', () => {
  const swift = generateSwift({ version: 2, files: loadVocabulary(2), languages: LANGUAGES, brewFields: brewParameterFields(loadOpenApi()) });
  assert.equal(swift, generateSwift({ version: 2, files: loadVocabulary(2), languages: LANGUAGES }));
  assert.doesNotMatch(swift, /Grinder|BrewField|fieldRules/);
});

// M9-T6: the app is on v7, the latest published version. The pin stays a constant of its own (M2-T132, M9-T2): a
// version published later does not move the app until a task lifts it.
test('the app vocabulary is pinned to v7: the types, the bundled folder and --check follow the pin', () => {
  assert.equal(APP_VOCABULARY_VERSION, 7);
  assert.equal(appVocabularyVersion(), 7);
  assert.equal(latestPublishedVersion(), 7);
  const source = readFileSync(GENERATED_FILE, 'utf8');
  assert.match(source, /static let version = 7\n/);
  assert.match(source, /static let scale = VocabularyRange\(minimum: 1\.0, maximum: 5\.0, multipleOf: 0\.5\)/);
  assert.match(readFileSync(API_GENERATED_FILE, 'utf8'), /and contracts\/vocabulary\/v7\/\./);
  assert.match(readFileSync(API_GENERATED_FILE, 'utf8'), /contracts\/openapi\.yaml 0\.37\.0/);
  const project = readFileSync(PROJECT_FILE, 'utf8');
  assert.deepEqual(checkProject(project, APP_VOCABULARY_VERSION), []);
  // A folder reference to another version disagrees with the pin.
  const moved = project.replace('path = ../contracts/vocabulary/v7;', 'path = ../contracts/vocabulary/v6;');
  assert.notEqual(moved, project);
  assert.ok(checkProject(moved, APP_VOCABULARY_VERSION).some((p) => p.includes('bundles vocabulary v6')));
  // The pin is followed, not the latest version: pinned on 6 the app's version is 6.
  assert.equal(appVocabularyVersion(undefined, 6), 6);
  assert.throws(() => appVocabularyVersion(undefined, 99), /v99 is not a published version/);
  // Both checks, as CI runs them.
  for (const script of ['generate-ios-vocabulary.mjs', 'generate-ios-api.mjs']) {
    const run = spawnSync(process.execPath, [join(repoRoot, 'scripts', script), '--check'], { encoding: 'utf8' });
    assert.equal(run.status, 0, `${script}: ${run.stderr}`);
    assert.match(run.stdout, /vocabulary v7/, script);
  }
});

// M9-T6 (ADR 0071): the app has the v7 types and rules; the wheels are vocabulary lists, not API-local enums.
test('on v7: pod_machine, tier and order, the v7 field rules; the wheels are vocabulary enums the API types use', () => {
  const committed = readFileSync(GENERATED_FILE, 'utf8');
  // The rules of every published version (M9-T4) name methods as ids, in their own extension at the end of the types.
  const rulesStart = committed.indexOf('\nextension Vocabulary {\n    /// brew.field_rules of every published vocabulary version');
  assert.ok(rulesStart > 0, 'the rules of every published version are generated');
  const rulesEnd = committed.indexOf('\n}\n', rulesStart);
  const swift = committed.slice(0, rulesStart) + committed.slice(rulesEnd);
  const byVersion = committed.slice(rulesStart, rulesEnd);
  assert.doesNotMatch(byVersion, /podMachine|enum |var tier/);
  assert.equal(byVersion.match(/pod_machine/g).length, 2, 'only the two wheel rules of v7 name it');
  // The types of the bundled version: the new method, the tier and order of every method, the two wheels with their order.
  assert.match(swift, /case podMachine = "pod_machine"/);
  assert.match(swift, /var tier: String \{/);
  assert.match(swift, /var order: Int \{/);
  assert.match(swift, /enum MachineStrength: String, CaseIterable, Codable, Sendable, VocabularyItem \{[\s\S]*?case mild = "mild"[\s\S]*?case extraStrong = "extra_strong"/);
  assert.match(swift, /enum MachineAmount: String, CaseIterable, Codable, Sendable, VocabularyItem \{[\s\S]*?case ristretto = "ristretto"[\s\S]*?case extraLong = "extra_long"/);
  // The bundled version's own rules: the wheels for the two machine methods, grams and grind for every other.
  assert.match(swift, /\.machineStrength: \[\.fullyAutomatic, \.podMachine\],/);
  assert.match(swift, /\.machineAmount: \[\.fullyAutomatic, \.podMachine\],/);
  const others = '[.espresso, .mokaPot, .v60, .chemex, .kalita, .batchFilter, .aeropress, .frenchPress, .coldBrew, .cezve, .siphon],';
  for (const field of ['doseDg', 'waterG', 'grindNormalised', 'grinder', 'grindSetting']) {
    assert.ok(swift.includes(`.${field}: ${others}`), `${field}: every method but the two machines`);
  }
  // An earlier version keeps its own rules: under v6 no method takes a wheel and fully_automatic keeps its grams.
  assert.match(byVersion, /fieldRulesV6: \[Vocabulary\.BrewField: Set<String>\] = \[\n(?:.*\n)*?        \.machineStrength: \[\],\n        \.machineAmount: \[\],\n    \]/);
  assert.doesNotMatch(byVersion.slice(byVersion.indexOf('fieldRulesV6'), byVersion.indexOf('fieldRulesV7:')), /\.doseDg/);
  const api = readFileSync(API_GENERATED_FILE, 'utf8');
  assert.doesNotMatch(api, /enum MachineStrength|enum MachineAmount/, 'the lists are the vocabulary\'s');
  assert.match(api, /var machineStrength: Vocabulary\.MachineStrength\?/);
  assert.match(api, /var machineAmount: Vocabulary\.MachineAmount\?/);
});

test('checkProject requires folder references to the generated version and i18n', () => {
  assert.deepEqual(checkProject(readFileSync(PROJECT_FILE, 'utf8'), appVocabularyVersion()), []);
  const ref = (path) => `{isa = PBXFileReference; lastKnownFileType = folder; name = x; path = ${path}; sourceTree = SOURCE_ROOT; };`;
  const both = `${ref('../contracts/vocabulary/v1')}\n${ref('../contracts/i18n')}`;
  assert.deepEqual(checkProject(both, 1), []);
  assert.equal(checkProject(both, 2).length, 2);
  assert.equal(checkProject(ref('../contracts/vocabulary/v1'), 1).length, 1);
});

const unit = (value, state = 'translated') => ({ stringUnit: { state, value } });
const entry = (localizations) => ({ extractionState: 'manual', localizations });

test('checkExplanations: more than two lines on the smallest phone goes through the info component (M2-T109, M2-T114)', () => {
  const entry = (en, de) => ({ localizations: { en: { stringUnit: { value: en } }, de: { stringUnit: { value: de } } } });
  const long = 'x'.repeat(120);
  const catalog = {
    strings: {
      'a.footer': entry(long, long),
      'b.footer': entry('short', 'kurz'),
      'c.note': entry(long, long),
      'paywall.terms': entry(long, long),
      'd.message': entry(long, long),
    },
  };
  const l10n = [
    'static var aFooter: LocalizedStringKey { "a.footer" }',
    'static var bFooter: LocalizedStringKey { "b.footer" }',
    'static var cNote: LocalizedStringKey { "c.note" }',
    'static var paywallTerms: LocalizedStringKey { "paywall.terms" }',
    'static var dMessage: LocalizedStringKey { "d.message" }',
  ].join('\n');
  const plain = { file: 'A.swift', text: 'Text(L10n.aFooter)\nText(L10n.bFooter)\nText(L10n.cNote)\nText(L10n.paywallTerms)\nText(L10n.dMessage)' };
  const problems = checkExplanations(catalog, l10n, [plain]);
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.match(problems[0], /A\.swift:1: a\.footer/);
  assert.match(problems[1], /A\.swift:3: c\.note/);
  for (const text of ['InfoNote(L10n.aFooter, identifier: "i")\nInfoButton(L10n.cNote, identifier: "j")', 'InfoRow(L10n.aFooter, identifier: "i")\nThemeFormHeader(title: L10n.x, info: InfoSpec(L10n.cNote, identifier: "j"))']) {
    assert.deepEqual(checkExplanations(catalog, l10n, [{ file: 'B.swift', text }]), []);
  }
});

test('an info icon alone in a row (InfoRow, InfoNote) is a problem; headers and controls carry the icon (M2-T116)', () => {
  const bad = checkNoLoneInfo([{ file: 'ios/Cupmark/A.swift', text: 'Section {\n    InfoRow(L10n.aFooter, identifier: "i", section: L10n.h)\n}' }, { file: 'ios/Cupmark/B.swift', text: 'InfoNote(L10n.x, identifier: "j", section: L10n.h)' }]);
  assert.equal(bad.length, 2, bad.join('\n'));
  assert.match(bad[0], /A\.swift:2: an info icon alone in a row/);
  assert.deepEqual(checkNoLoneInfo([
    { file: 'ios/Cupmark/C.swift', text: 'ThemeFormHeader(title: L10n.x, info: InfoSpec(L10n.cNote, identifier: "j"))\n// InfoRow was removed' },
    { file: 'ios/Cupmark/Theme/InfoButton.swift', text: 'struct InfoRow' },
  ]), []);
});

test('wrappedLines counts lines on the smallest phone, by words, and the limits come from its width (M2-T114)', () => {
  assert.equal(CHARS_PER_LINE, 47, 'a 375-point phone: (375 - 64) / 6.5');
  assert.equal(wrappedLines('one two three'), 1);
  assert.equal(wrappedLines('word '.repeat(10).trim()), 2, '10 words of 4 letters are 49 characters: two lines');
  assert.equal(wrappedLines('x'.repeat(120)), 3, 'a word wider than a line is broken');
  // A text that is two lines in English and three in German is moved: both languages count.
  const entry = (en, de) => ({ localizations: { en: { stringUnit: { value: en } }, de: { stringUnit: { value: de } } } });
  const two = 'word '.repeat(17).trim();
  const three = 'word '.repeat(25).trim();
  assert.equal(wrappedLines(two), 2);
  assert.equal(wrappedLines(three), 3);
  const catalog = { strings: { 'e.footer': entry(two, three), 'f.footer': entry(two, two) } };
  const names = 'static var eFooter: LocalizedStringKey { "e.footer" }\nstatic var fFooter: LocalizedStringKey { "f.footer" }';
  const problems = checkExplanations(catalog, names, [{ file: 'C.swift', text: 'Text(L10n.eFooter)\nText(L10n.fFooter)' }]);
  assert.equal(problems.length, 1, problems.join('\n'));
  assert.match(problems[0], /e\.footer takes more than 2 lines \(2 en, 3 de\)/);
});

test('checkHeaders: a header title that would wrap on the smallest phone fails, in both languages (M2-T114)', () => {
  const entry = (en, de) => ({ localizations: { en: { stringUnit: { value: en } }, de: { stringUnit: { value: de } } } });
  const catalog = { strings: { 'a.header': entry('Short', 'Kurz'), 'b.header': entry('Short', 'Ein sehr langer deutscher Titel'), 'c.header': entry('x'.repeat(HEADER_MAX_CHARS), 'y') } };
  const l10n = ['a', 'b', 'c'].map((n) => `static var ${n}Header: LocalizedStringKey { "${n}.header" }`).join('\n');
  const text = 'ThemeFormHeader(title: L10n.aHeader)\nThemeBeanFormHeader(title: L10n.bHeader, icon: x)\nCollapsibleFormSection(title: L10n.cHeader, identifier: "i")';
  const problems = checkHeaders(catalog, l10n, [{ file: 'H.swift', text }], HEADER_MAX_CHARS, []);
  assert.equal(problems.length, 1, problems.join('\n'));
  assert.match(problems[0], /b\.header \(de\)/);
});

test('keysInL10n reads a Text label that interpolates a section title (M2-T115)', () => {
  const source = 'static func infoLabel(section: LocalizedStringKey) -> Text { Text("info.label \\(Text(section))") }';
  assert.deepEqual(keysInL10n(source), ['info.label %@']);
});

test('checkHeaders: the titles built without a header view are held to the limit, a missing key fails (M2-T115)', () => {
  const entry = (en, de) => ({ localizations: { en: { stringUnit: { value: en } }, de: { stringUnit: { value: de } } } });
  const catalog = { strings: { 'a.title': entry('Short', 'Kurz'), 'b.title': entry('Short', 'Ein sehr langer deutscher Titel') } };
  const problems = checkHeaders(catalog, '', [], HEADER_MAX_CHARS, ['a.title', 'b.title', 'gone.title']);
  assert.equal(problems.filter((p) => /b\.title \(de\)/.test(p)).length, 1, problems.join('\n'));
  assert.equal(problems.filter((p) => /gone\.title/.test(p)).length, 2, problems.join('\n'));
  assert.equal(problems.length, 3, problems.join('\n'));
});

test('the real catalogue passes the title check for the paywall, account deletion, sign-in and statistics (M2-T115)', () => {
  const catalog = JSON.parse(readFileSync(resolve(repoRoot, 'ios/Cupmark/Localizable.xcstrings'), 'utf8'));
  assert.deepEqual(checkHeaders(catalog, '', [], HEADER_MAX_CHARS, TITLE_KEYS), []);
});

test('checkCatalog accepts a complete catalog and names each gap', () => {
  const ok = { sourceLanguage: 'en', strings: { 'a.b': entry({ en: unit('A'), de: unit('A de') }) } };
  assert.deepEqual(checkCatalog(ok, ['en', 'de']), []);
  const bad = {
    sourceLanguage: 'de',
    strings: {
      missing: entry({ en: unit('A') }),
      empty: entry({ en: unit('A'), de: unit(' ') }),
      fresh: entry({ en: unit('A'), de: unit('B', 'new') }),
      extra: entry({ en: unit('A'), de: unit('B'), fr: unit('C') }),
    },
  };
  const problems = checkCatalog(bad, ['en', 'de']);
  assert.equal(problems.length, 5, problems.join('\n'));
});

test('checkCatalog requires extractionState manual on every entry', () => {
  const both = { en: unit('A'), de: unit('A de') };
  const catalog = (extra) => ({ sourceLanguage: 'en', strings: { 'a.b': { ...extra, localizations: both } } });
  assert.deepEqual(checkCatalog(catalog({ extractionState: 'manual' }), ['en', 'de']), []);
  for (const state of [undefined, 'stale', 'extracted_with_value', 'migrated']) {
    const problems = checkCatalog(catalog(state === undefined ? {} : { extractionState: state }), ['en', 'de']);
    assert.equal(problems.length, 1, `${state}: ${problems.join('; ')}`);
    assert.match(problems[0], /a\.b: extractionState is .*, expected "manual"/);
  }
});

test('the committed catalog is valid JSON with extractionState manual everywhere', () => {
  const catalog = JSON.parse(readFileSync(new URL('../ios/Cupmark/Localizable.xcstrings', import.meta.url), 'utf8'));
  assert.ok(Object.keys(catalog.strings).length > 0);
  assert.deepEqual(checkCatalog(catalog), []);
  for (const [key, value] of Object.entries(catalog.strings)) assert.equal(value.extractionState, 'manual', key);
});

test('keysInL10n and checkKeys find missing and orphan keys', () => {
  const source = `enum L10n {\n    static var a: LocalizedStringKey { "a.one" }\n    static var b: LocalizedStringKey { "b.two" }\n}`;
  assert.deepEqual(keysInL10n(source), ['a.one', 'b.two']);
  assert.deepEqual(checkKeys(['a.one'], ['a.one']), []);
  // String members that look their key up (VoiceOver announcements, M2-T21) count too, in order.
  const withString = `enum L10n {\n    static var a: LocalizedStringKey { "a.one" }\n    static var c: String { String(localized: "c.three") }\n    static var b: LocalizedStringKey { "b.two" }\n}`;
  assert.deepEqual(keysInL10n(withString), ['a.one', 'c.three', 'b.two']);
  const withFormat = `enum L10n {\n    static func d(time: String) -> String { String(localized: "d.four \\(time)") }\n}`;
  assert.deepEqual(keysInL10n(withFormat), ['d.four %@']);
  assert.equal(checkKeys(['a.one', 'b.two'], ['a.one', 'c.three']).length, 2);
});

test('literalUiStrings flags literals and allows keys and verbatim labels', () => {
  const source = [
    'Text("Hello")',
    'Text(L10n.appTitle)',
    'Text(verbatim: label)',
    '.navigationTitle("Title")',
    '// Text("in a comment")',
  ].join('\n');
  assert.deepEqual(literalUiStrings(source), [
    { line: 1, call: 'Text', reason: 'literal' },
    { line: 4, call: 'navigationTitle', reason: 'literal' },
  ]);
});

test('literalUiStrings flags Text(verbatim:) with a literal, also inside a fallback', () => {
  assert.deepEqual(literalUiStrings('Text(verbatim: "Hello")'), [{ line: 1, call: 'Text', reason: 'verbatim' }]);
  assert.deepEqual(literalUiStrings('Text(verbatim:"Hello")'), [{ line: 1, call: 'Text', reason: 'verbatim' }]);
  assert.deepEqual(literalUiStrings('Text(verbatim: #"Raw"#)'), [{ line: 1, call: 'Text', reason: 'verbatim' }]);
  assert.deepEqual(literalUiStrings('Text(verbatim: (try? store.label(for: m, language: l)) ?? "n/a")'), [
    { line: 1, call: 'Text', reason: 'verbatim' },
  ]);
  // The current RootView form: a store label with a rawValue fallback.
  assert.deepEqual(literalUiStrings('Text(verbatim: (try? store.label(for: method, language: language)) ?? method.rawValue)'), []);
});

test('literalUiStrings flags a literal on a later line than the call', () => {
  const source = ['VStack {', '    Text(', '        "Hello"', '    )', '    .accessibilityLabel(', '', '"Hi")', '}'].join('\n');
  assert.deepEqual(literalUiStrings(source), [
    { line: 2, call: 'Text', reason: 'literal' },
    { line: 5, call: 'accessibilityLabel', reason: 'literal' },
  ]);
  assert.deepEqual(literalUiStrings('Text(\n    verbatim:\n    "Hello"\n)'), [{ line: 1, call: 'Text', reason: 'verbatim' }]);
  assert.deepEqual(literalUiStrings('Text( // say hi\n "Hello")'), [{ line: 1, call: 'Text', reason: 'literal' }]);
  assert.deepEqual(literalUiStrings('Text(\n"""\nHello\n""")'), [{ line: 1, call: 'Text', reason: 'literal' }]);
});

test('literalUiStrings flags a literal passed through a variable', () => {
  const source = [
    'struct V: View {',
    '    let title = "Hello"',
    '    private var key: LocalizedStringKey = "a.b"',
    '    static let raw: String = #"Raw"#',
    '    var body: some View {',
    '        Text(title)',
    '        Text(verbatim: title)',
    '        Text(self.key)',
    '        Label(raw, systemImage: "star")',
    '        Text(other)',
    '        Text(title.uppercased())',
    '    }',
    '}',
  ].join('\n');
  assert.deepEqual([...literalBindings(lexSwift(source).masked)].sort(), ['key', 'raw', 'title']);
  assert.deepEqual(literalUiStrings(source), [
    { line: 6, call: 'Text', reason: 'variable' },
    { line: 7, call: 'Text', reason: 'variable' },
    { line: 8, call: 'Text', reason: 'variable' },
    { line: 9, call: 'Label', reason: 'variable' },
  ]);
});

test('literalUiStrings allows literals that are not shown text', () => {
  const source = [
    'Image(systemName: "exclamationmark.triangle")',
    'Label(L10n.appTitle, systemImage: "star")',
    'let name = "Localizable"',
    'Text(L10n.appTitle)',
    'Text(verbatim: label)',
    '/* Text("in a block comment") */',
    'let url = "https://example.invalid/a//b"; Text(L10n.appTitle)',
    'let s = "Text(\\"quoted\\")"',
    'Context("x")',
  ].join('\n');
  assert.deepEqual(literalUiStrings(source), []);
});

test('lexSwift blanks comments and string contents but keeps offsets and lines', () => {
  const source = 'a /* x\n /* nested */ y */ "s // t" // c\n#"r"\\"#';
  const { masked, strings } = lexSwift(source);
  assert.equal(masked.length, source.length);
  assert.equal(masked.split('\n').length, source.split('\n').length);
  assert.doesNotMatch(masked, /[xyct]|nested/);
  assert.deepEqual(strings.map(([a, b]) => source.slice(a, b)), ['"s // t"', '#"r"\\"#']);
});

test('the committed iOS sources pass the literal check', () => {
  for (const name of ['RootView.swift', 'CupmarkApp.swift', 'VocabularyLoadState.swift']) {
    const text = readFileSync(new URL(`../ios/Cupmark/${name}`, import.meta.url), 'utf8');
    assert.deepEqual(literalUiStrings(text), [], name);
  }
});

// ---- scripts/generate-ios-api.mjs (M2-T7, ADR 0022) ----

const apiFixture = () => ({
  openapi: '3.1.0',
  info: { title: 't', version: '9.8.7' },
  paths: {
    '/things': {
      get: {
        operationId: 'listThings',
        parameters: [{ $ref: '#/components/parameters/CursorQuery' }],
        responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/ThingPage' } } } } },
      },
      post: {
        operationId: 'createThing',
        requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Thing' } } } },
        responses: { 201: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Thing' } } } }, 400: { description: 'bad' } },
      },
    },
    '/things/{id}': {
      delete: { operationId: 'deleteThing', responses: { 204: { description: 'gone' } } },
    },
    '/picture': {
      get: {
        operationId: 'getPicture',
        responses: { 200: { description: 'ok', content: { 'image/jpeg': { schema: { type: 'string', contentMediaType: 'image/jpeg' } } } } },
      },
    },
    '/health': {
      get: { operationId: 'getHealth', responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Unused' } } } } } },
    },
  },
  components: {
    parameters: { CursorQuery: { name: 'cursor', in: 'query', schema: { $ref: '#/components/schemas/Cursor' } } },
    schemas: {
      Cursor: { type: 'string', pattern: '^[a-z]{1,9}$' },
      Unused: { type: 'object', additionalProperties: false, properties: { status: { type: 'string', enum: ['ok'] } } },
      Day: { type: 'string', format: 'date' },
      Method: { type: 'string', enum: ['pour_over', 'v60'], 'x-vocabulary': 'methods' },
      DoseDg: { type: 'integer', minimum: 50, maximum: 1000, 'x-vocabulary-range': 'brew.ranges.dose_g', 'x-vocabulary-scale': 10 },
      Thing: {
        type: 'object',
        additionalProperties: false,
        required: ['method'],
        properties: {
          method: { $ref: '#/components/schemas/Method' },
          dose_dg: { $ref: '#/components/schemas/DoseDg' },
          note_count: { type: 'integer' },
        },
      },
      ThingPage: {
        type: 'object',
        additionalProperties: false,
        required: ['items'],
        properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Thing' } }, next_cursor: { $ref: '#/components/schemas/Cursor' } },
      },
    },
  },
});
const apiOptions = { excluded: { getHealth: 'not called' }, groups: [], serverChecked: [] };
const generateFixture = (doc = apiFixture(), options = apiOptions) =>
  generateApiSwift({ doc, vocabularyVersion: 9, vocabularyFiles: fixture(), options });

test('generate-ios-api: exports the file it writes, under the synchronized app folder', () => {
  assert.equal(relative(repoRoot, API_GENERATED_FILE).split(sep).join('/'), 'ios/Cupmark/Generated/API.swift');
});

test('generate-ios-api: operations, reachable schemas and the excluded health route', () => {
  const doc = apiFixture();
  doc.components.schemas.Day = { type: 'string', format: 'date' }; // unreachable: not emitted
  const ops = describeOperations(doc, apiOptions.excluded);
  assert.deepEqual(ops.map((o) => [o.operationId, o.method, o.successStatus, o.requestSchema, o.responseSchema, o.responseContentType]), [
    ['listThings', 'get', 200, null, 'ThingPage', 'application/json'],
    ['createThing', 'post', 201, 'Thing', 'Thing', 'application/json'],
    ['deleteThing', 'delete', 204, null, null, null],
    ['getPicture', 'get', 200, null, null, 'image/jpeg'],
  ]);
  assert.deepEqual(reachableSchemas(doc, ['ThingPage', 'Cursor']), ['Cursor', 'Method', 'DoseDg', 'Thing', 'ThingPage']);
  const swift = generateFixture(doc);
  assert.doesNotMatch(swift, /Unused|getHealth = |CalendarDate \{|struct Day/);
  assert.match(swift, /case listThings = "listThings"/);
  assert.match(swift, /case \.getPicture: return "image\/jpeg"/);
  assert.match(swift, /case \.deleteThing: return 204/);
  assert.match(swift, /static let contractVersion = "9\.8\.7"/);
  assert.throws(() => describeOperations(doc, { getNothing: 'x' }), /EXCLUDED_OPERATIONS names getNothing/);
});

test('generate-ios-api: vocabulary enums are the Vocabulary types, never a second list', () => {
  const swift = generateFixture();
  assert.match(swift, /var method: Vocabulary\.Method$/m);
  assert.doesNotMatch(swift, /"pour_over"|"v60"/);
  const drift = apiFixture();
  drift.components.schemas.Method.enum = ['pour_over', 'v60', 'siphon'];
  assert.throws(() => generateFixture(drift), /enum differs from methods.*not in the vocabulary: siphon/);
  const unknown = apiFixture();
  unknown.components.schemas.Method['x-vocabulary'] = 'gadgets';
  assert.throws(() => generateFixture(unknown), /x-vocabulary gadgets is not a list/);
});

test('generate-ios-api: dose_dg stays an integer with a grams helper', () => {
  const swift = generateFixture();
  assert.match(swift, /typealias DoseDg = Int$/m);
  assert.match(swift, /var doseDg: API\.DoseDg\?$/m);
  assert.match(swift, /var doseGrams: Double\? \{/);
  assert.match(swift, /API\.scaledInteger\(value, scale: 10\)/);
});

test('generate-ios-api: a list of objects decodes element by element', () => {
  const swift = generateFixture();
  assert.match(swift, /let itemsAttempts = try container\.decode\(\[API\.DecodingAttempt<API\.Thing>\]\.self, forKey: \.items\)/);
  assert.match(swift, /self\.undecodableItems = API\.undecodableItems\(itemsAttempts, property: "items"\)/);
  // Not encoded: CodingKeys hold only the contract's names.
  const page = swift.slice(swift.indexOf('struct ThingPage'));
  const keys = page.slice(page.indexOf('enum CodingKeys'), page.indexOf('}', page.indexOf('enum CodingKeys')));
  assert.deepEqual([...keys.matchAll(/= "([a-z_]+)"/g)].map((m) => m[1]), ['items', 'next_cursor']);
  // A struct without such a list keeps the synthesized Codable.
  const thing = swift.slice(swift.indexOf('struct Thing:'), swift.indexOf('struct ThingPage'));
  assert.doesNotMatch(thing, /init\(from decoder/);
});

test('generate-ios-api: properties that exclude each other become one enum', () => {
  const doc = apiFixture();
  doc.components.schemas.Thing.properties.temp_c = { type: 'integer' };
  doc.components.schemas.Thing.properties.temp_special = { $ref: '#/components/schemas/Method' };
  doc.components.schemas.Thing.not = { required: ['temp_c', 'temp_special'] };
  assert.throws(() => generateFixture(doc), /`not` is supported only for the pairs in EXCLUSIVE_GROUPS/);
  const groups = [{ schema: 'Thing', property: 'temp', type: 'Temp', cases: { temp_c: 'celsius', temp_special: 'special' } }];
  const swift = generateFixture(doc, { ...apiOptions, groups });
  assert.match(swift, /var temp: API\.Temp\?$/m);
  assert.doesNotMatch(swift, /var tempC|var tempSpecial/);
  assert.match(swift, /enum Temp: Hashable, Sendable \{\n {8}\/\/\/ `temp_c`\n {8}case celsius\(Int\)\n {8}\/\/\/ `temp_special`\n {8}case special\(Vocabulary\.Method\)\n {4}\}/);
  assert.match(swift, /guard tempValues\.count <= 1 else \{/);
  assert.match(swift, /case \.celsius\(let member\):\n\s+try container\.encode\(member, forKey: \.tempC\)/);
  const wrongPair = structuredClone(doc);
  wrongPair.components.schemas.Thing.not = { required: ['temp_c', 'note_count'] };
  assert.throws(() => generateFixture(wrongPair, { ...apiOptions, groups }), /EXCLUSIVE_GROUPS expects/);
  assert.throws(() => generateFixture(apiFixture(), { ...apiOptions, groups }), /EXCLUSIVE_GROUPS expects/);
});

test('generate-ios-api: a server-checked exclusion keeps two optional properties', () => {
  const doc = apiFixture();
  doc.components.schemas.Thing.properties.temp_c = { type: 'integer' };
  doc.components.schemas.Thing.properties.temp_special = { type: 'integer' };
  doc.components.schemas.Thing.not = { required: ['temp_c', 'temp_special'] };
  const serverChecked = [{ schema: 'Thing', properties: ['temp_c', 'temp_special'] }];
  const swift = generateFixture(doc, { ...apiOptions, serverChecked });
  assert.match(swift, /var tempC: Int\?$/m);
  assert.match(swift, /var tempSpecial: Int\?$/m);
  assert.throws(() => generateFixture(apiFixture(), { ...apiOptions, serverChecked }), /SERVER_CHECKED_EXCLUSIONS expects/);
  assert.throws(() => generateFixture(doc, { ...apiOptions, serverChecked: [{ schema: 'Gone', properties: [] }] }), /EXCLUSIVE_GROUPS|SERVER_CHECKED_EXCLUSIONS/);
});

test('generate-ios-api: several server-checked pairs are not: { anyOf: [{ required }, ...] }, in order (ContributionInput)', () => {
  const doc = apiFixture();
  for (const name of ['a', 'b', 'c', 'd']) doc.components.schemas.Thing.properties[name] = { type: 'integer' };
  doc.components.schemas.Thing.not = { anyOf: [{ required: ['a', 'b'] }, { required: ['c', 'd'] }] };
  const serverChecked = [{ schema: 'Thing', pairs: [['a', 'b'], ['c', 'd']] }];
  const swift = generateFixture(doc, { ...apiOptions, serverChecked });
  for (const name of ['a', 'b', 'c', 'd']) assert.match(swift, new RegExp(`var ${name}: Int\\?$`, 'm'));
  assert.throws(() => generateFixture(doc, { ...apiOptions, serverChecked: [{ schema: 'Thing', pairs: [['a', 'b'], ['c', 'x']] }] }), /SERVER_CHECKED_EXCLUSIONS expects not: \{ anyOf/);
  assert.throws(() => generateFixture(doc, { ...apiOptions, serverChecked: [{ schema: 'Thing', properties: ['a', 'b'] }] }), /SERVER_CHECKED_EXCLUSIONS expects not: \{ required/);
  assert.deepEqual(SERVER_CHECKED_EXCLUSIONS.find((e) => e.schema === 'ContributionInput'), { schema: 'ContributionInput', pairs: [['bean_id', 'barcode'], ['maker', 'maker_id']] });
});

test('generate-ios-api: shapes it cannot represent fail instead of being dropped', () => {
  const cases = [
    [(d) => { d.components.schemas.Thing.properties.x = { oneOf: [{ type: 'integer' }] }; }, /keyword oneOf is not supported/],
    [(d) => { d.components.schemas.Thing.properties.x = { type: 'object', additionalProperties: false }; }, /inline object/],
    [(d) => { d.components.schemas.Thing.properties.x = { type: 'string', enum: ['a'] }; }, /inline enum/],
    [(d) => { delete d.components.schemas.Thing.additionalProperties; }, /additionalProperties: false/],
    [(d) => { d.components.schemas.Thing.properties.x = { type: 'string', format: 'date' }; }, /inline enum or format/],
    [(d) => { d.paths['/things'].post.responses[200] = d.paths['/things'].post.responses[201]; }, /exactly one 2xx/],
    [(d) => { d.paths['/things'].post.requestBody.content = { 'text/csv': { schema: { type: 'string' } } }; }, /request body must be application\/json/],
    [(d) => { d.components.schemas.Day = { type: 'string', format: 'date' }; d.components.schemas.Thing.properties.day = { $ref: '#/components/schemas/Day' }; }, /must be the component CalendarDate/],
    [(d) => { d.components.schemas.Thing.properties.undecodable_items = { type: 'integer' }; }, /clashes with a generated member/],
  ];
  for (const [mutate, expected] of cases) {
    const doc = apiFixture();
    mutate(doc);
    assert.throws(() => generateFixture(doc), expected);
  }
});

test('generate-ios-api: the output is deterministic', () => {
  assert.equal(generateFixture(), generateFixture());
  const version = appVocabularyVersion();
  const real = () => generateApiSwift({ doc: loadOpenApi(), vocabularyVersion: version, vocabularyFiles: loadVocabulary(version), options: { ahead: true } });
  assert.equal(real(), real());
});

/** The real contract, generated once for the structural tests below. */
const realApi = () => {
  const version = appVocabularyVersion();
  const doc = loadOpenApi();
  return { doc, swift: generateApiSwift({ doc, vocabularyVersion: version, vocabularyFiles: loadVocabulary(version), options: { ahead: true } }), api: describeApi(doc, loadVocabulary(version), { ahead: true }) };
};

test('generate-ios-api: the committed API.swift matches contracts/openapi.yaml', () => {
  assert.equal(readFileSync(API_GENERATED_FILE, 'utf8').replace(/\r\n/g, '\n'), realApi().swift);
});

test('generate-ios-api: every user-facing route is covered, the health route is not', () => {
  const { doc, api } = realApi();
  const all = Object.values(doc.paths).flatMap((item) => Object.values(item).map((op) => op.operationId));
  assert.deepEqual(api.operations.map((o) => o.operationId), all.filter((id) => id !== 'getHealth' && id !== 'postAppleNotification'));
  assert.deepEqual(Object.keys(EXCLUDED_OPERATIONS), ['getHealth', 'postAppleNotification']);
  const structs = api.structs.map((s) => s.name).sort();
  assert.deepEqual(structs, [
    'Bean', 'BeanAttributes', 'BeanCatalogueCoffee', 'BeanCreate', 'BeanCurated', 'Brew', 'BrewInput', 'BrewPage', 'BrewParameters', 'BrewTimeRange', 'CatalogueCoffee', 'CatalogueCoffeeDetail', 'CatalogueCoffeePage', 'CatalogueDaily', 'CatalogueDailyItem', 'CoachCriterionReading', 'CoachError', 'CoachExplanation', 'CoachExplanationRequest', 'CoachIntensityReading', 'CoachStatus', 'Community',
    'CommunityCriteria', 'CommunityIntensities', 'Consent', 'Contribution', 'ContributionInput', 'ContributionPage', 'ContributorConsent', 'ContributorStatus', 'CriterionStats',
    'CuratedCoffeePage', 'CuratedMaker', 'CuratedMakerPage',
    'Entitlement', 'FeedbackRequest', 'GrindRange', 'HighlightLookCandidate', 'Intensities', 'IntensityShares', 'LabelPhotoUpload', 'LabelPhotoUploadFields', 'LabelPhotoUploadForm', 'LookResultReport', 'MethodOverall', 'OpenFoodFactsProduct',
    'PlacementEventItem', 'PlacementEventsRequest', 'Profile', 'ProfileInput', 'RankingItem', 'RankingPage', 'Rating', 'RatioRange', 'Recipe', 'RecipeInput', 'RecipePage', 'Roaster', 'RoasterCountry', 'RoasterCountryList', 'RoasterPage', 'RoasterSummary', 'Scores', 'ShelfCommunity', 'ShelfCommunityItem', 'ShelfEntry', 'ShelfEntryInput',
    'ShelfEntryPage', 'Subscription', 'SubscriptionTransactionRequest', 'TemperatureRange', 'TopRecipes', 'TutorialMethod', 'TutorialStep', 'Tutorials',
  ]);
  // The protocol lists of the paid tier (x-api-enum), and no other enum.
  assert.deepEqual(api.apiEnums.map((e) => e.name), ['ContributionState', 'RoasterLinkSource', 'PickListStatus', 'HighlightQuality', 'LooksLikeCoffee', 'EntitlementState', 'SubscriptionProduct', 'SubscriptionSource', 'SubscriptionEnvironment', 'CommunityStatus', 'TopRecipesStatus', 'RankingStatus', 'ShelfCommunityStatus', 'DialinChange', 'DialinDirection', 'CoachTopic', 'CoachErrorCode']);
  const ops = Object.fromEntries(api.operations.map((o) => [o.operationId, o]));
  assert.equal(ops.getCatalogueImage.responseContentType, 'image/jpeg');
  assert.equal(ops.exportData.responseContentType, 'text/csv');
  assert.equal(ops.deleteAccount.successStatus, 204);
  assert.equal(ops.postFeedback.successStatus, 204);
  assert.equal(ops.postPlacementEvents.successStatus, 204);
  assert.equal(ops.completeLabelPhoto.successStatus, 204);
});

test('generate-ios-api: the real contract maps vocabulary, dose, dates and water temperature as required', () => {
  const { swift } = realApi();
  // Vocabulary lists exist once, in Vocabulary.swift: every raw-valued case in API.swift is an
  // operationId, an HTTP method or a JSON property name (a CodingKey), never a list of ids.
  const { api } = realApi();
  const allowed = new Set([
    ...api.operations.map((o) => o.operationId),
    ...api.operations.map((o) => o.method.toUpperCase()),
    // The protocol lists of the paid tier (x-api-enum, ADR 0046): not coffee vocabulary, defined once in the contract.
    ...api.apiEnums.flatMap((e) => e.ids),
    ...Object.values(api.structs).flatMap((s) => s.fields.flatMap((f) => (f.group ? f.members.map((m) => m.json) : [f.json]))),
  ]);
  const rawCases = [...swift.matchAll(/^\s*case \S+ = "([^"]*)"$/gm)].map((m) => m[1]);
  assert.ok(rawCases.length > 40);
  assert.deepEqual(rawCases.filter((raw) => !allowed.has(raw)), []);
  assert.doesNotMatch(swift, /enum (Method|MilkType|FlavourNote|Origin)\b/);
  assert.match(swift, /var flavourNotes: \[Vocabulary\.FlavourNote\]\?$/m);
  assert.match(swift, /var milk: Vocabulary\.MilkType\?$/m);
  assert.match(swift, /var locale: VocabularyLanguage$/m);
  assert.match(swift, /^extension VocabularyLanguage: Codable \{\}$/m);
  assert.match(swift, /subscript\(criterion: Vocabulary\.Criterion\) -> API\.Score \{/);
  // dose_dg (ADR 0004).
  assert.match(swift, /typealias DoseDg = Int$/m);
  assert.match(swift, /var doseGrams: Double\? \{/);
  // Dates.
  assert.match(swift, /var purchaseDate: API\.CalendarDate$/m);
  assert.match(swift, /var roastDate: API\.CalendarDate\?$/m);
  assert.match(swift, /var brewedAt: API\.Timestamp$/m);
  assert.match(swift, /var expiresAt: API\.Timestamp$/m);
  assert.match(swift, /struct CalendarDate: Codable, Hashable, Comparable, Sendable, CustomStringConvertible \{/);
  assert.match(swift, /formatter\.formatOptions = \[\.withInternetDateTime, \.withFractionalSeconds\]/);
  // Water temperature: one enum, never two stored properties.
  const params = swift.slice(swift.indexOf('struct BrewParameters'), swift.indexOf('enum WaterTemperature'));
  assert.match(params, /var waterTemperature: API\.WaterTemperature\?$/m);
  assert.doesNotMatch(params, /var waterTemp(C|Special)\b/);
  assert.match(params, /case waterTempC = "water_temp_c"/);
  assert.match(params, /case waterTempSpecial = "water_temp_special"/);
  assert.match(swift, /case celsius\(API\.WaterTempC\)\n.*\n\s+case special\(Vocabulary\.WaterTempSpecial\)/);
  // Pages decode item by item.
  for (const page of ['ShelfEntryPage', 'BrewPage', 'RecipePage']) {
    assert.match(swift, new RegExp(`struct ${page}: APIObject \\{[\\s\\S]*?DecodingAttempt<API\\.[A-Za-z]+>[\\s\\S]*?\\n {4}\\}`), page);
  }
});

test('generate-ios-api: the generated Swift is balanced and has no force unwraps or traps', () => {
  const { swift } = realApi();
  const { masked } = lexSwift(swift);
  for (const [open, close] of [['{', '}'], ['(', ')'], ['[', ']']]) {
    assert.equal(masked.split(open).length, masked.split(close).length, `${open}${close} unbalanced`);
  }
  assert.doesNotMatch(masked, /[A-Za-z0-9_)\]]!(?!=)/, 'force unwrap');
  assert.doesNotMatch(masked, /\btry!|\bas!|fatalError|preconditionFailure/);
  assert.doesNotMatch(masked, /\b(TextField|TextEditor|SecureField)\b/);
  assert.deepEqual(literalUiStrings(swift), []);
});

test('generate-ios-api: --check exits 1 on a stale or missing file and 0 on a fresh one (M2-T8)', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const script = fileURLToPath(new URL('./generate-ios-api.mjs', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'cupmark-api-check-'));
  const check = (file) => spawnSync(process.execPath, [script, '--check', `--file=${file}`], { encoding: 'utf8' });
  try {
    const fresh = join(dir, 'fresh.swift');
    writeFileSync(fresh, realApi().swift);
    assert.equal(check(fresh).status, 0, check(fresh).stderr);

    const stale = join(dir, 'stale.swift');
    writeFileSync(stale, realApi().swift.replace('case .deleteAccount: return 204', 'case .deleteAccount: return 200'));
    const staleRun = check(stale);
    assert.equal(staleRun.status, 1);
    assert.match(staleRun.stderr, /out of date/);

    const missingRun = check(join(dir, 'missing.swift'));
    assert.equal(missingRun.status, 1);
    assert.match(missingRun.stderr, /is missing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('generate-ios-api: several raw media types on one 2xx give a joined Accept value; JSON mixed with raw, or a mismatched raw schema, is refused (M7-T92)', () => {
  const raw = (type, claimed = type) => ({ schema: { type: 'string', contentMediaType: claimed } });
  const withContent = (content) => {
    const doc = apiFixture();
    doc.paths['/picture'].get.responses[200].content = content;
    return doc;
  };
  const ok = describeOperations(withContent({ 'image/jpeg': raw('image/jpeg'), 'image/webp': raw('image/webp') }), apiOptions.excluded);
  assert.equal(ok.find((o) => o.operationId === 'getPicture').responseContentType, 'image/jpeg, image/webp');
  assert.throws(
    () => describeOperations(withContent({ 'application/json': { schema: { $ref: '#/components/schemas/Unused' } }, 'image/webp': raw('image/webp') }), apiOptions.excluded),
    /more than one media type/,
  );
  assert.throws(
    () => describeOperations(withContent({ 'image/jpeg': raw('image/jpeg'), 'image/webp': raw('image/webp', 'image/jpeg') }), apiOptions.excluded),
    /a image\/webp body must be a string with that contentMediaType/,
  );
});

test('generate-ios-api: each route lists its documented error statuses, and Timestamp caches its formatters (M2-T8)', () => {
  const ops = describeOperations(apiFixture(), apiOptions.excluded);
  assert.deepEqual(ops.map((o) => [o.operationId, o.errorStatuses]), [
    ['listThings', []],
    ['createThing', [400]],
    ['deleteThing', []],
    ['getPicture', []],
  ]);
  const bad = apiFixture();
  bad.paths['/things/{id}'].delete.responses.default = { description: 'any' };
  assert.throws(() => describeOperations(bad, apiOptions.excluded), /response default is not a 2xx, 4xx or 5xx status/);

  const { swift } = realApi();
  assert.match(swift, /case \.lookupOpenFoodFacts: return \[400, 401, 404, 409, 429, 503\]/);
  assert.match(swift, /case \.deleteAccount: return \[401, 429\]/);
  const timestamp = swift.slice(swift.indexOf('struct Timestamp'), swift.indexOf('// MARK: - Support'));
  assert.equal(timestamp.match(/ISO8601DateFormatter\(\)/g)?.length, 2, 'one formatter per format');
  assert.match(timestamp, /private static let fractionalSeconds: ISO8601DateFormatter = \{/);
  assert.match(timestamp, /private static let wholeSeconds: ISO8601DateFormatter = \{/);
});

// Stage configuration (M2-T9, ADR 0023). The Swift checks run in XCTest on a Mac; these
// check on Linux that the xcconfigs, Info.plist and the project agree.
const readXcconfig = (name) => {
  const settings = {};
  for (const line of readFileSync(join(repoRoot, 'ios', 'Config', name), 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('//')) continue;
    const match = /^([A-Z_]+) =\s*(.*)$/.exec(trimmed);
    assert.ok(match, `${name}: unexpected line ${trimmed}`);
    assert.ok(!match[2].includes('//'), `${name}: ${match[1]} has "//", which starts a comment in an xcconfig`);
    // `$()` expands to nothing; it keeps "//" in URLs from starting a comment.
    settings[match[1]] = match[2].replaceAll('$()', '');
  }
  return settings;
};

const STAGE_SETTINGS = {
  CupmarkStage: 'CUPMARK_STAGE',
  CupmarkHostedDomain: 'CUPMARK_HOSTED_DOMAIN',
  CupmarkAppClientID: 'CUPMARK_APP_CLIENT_ID',
  CupmarkAPIURL: 'CUPMARK_API_URL',
  CupmarkRedirectURL: 'CUPMARK_REDIRECT_URL',
  CupmarkSignOutURL: 'CUPMARK_SIGN_OUT_URL',
};

const LEGAL_SETTINGS = {
  CupmarkTermsURL: 'CUPMARK_TERMS_URL',
  CupmarkPrivacyURL: 'CUPMARK_PRIVACY_URL',
  // M2-T124: the explainer video, empty until the owner has published it.
  CupmarkExplainerVideoURL: 'CUPMARK_EXPLAINER_VIDEO_URL',
};
// M4-T58: the App Store id of the "Rate" row in Settings, digits or empty (empty until the app has an App Store page).
const APP_STORE_SETTINGS = {
  CupmarkAppStoreID: 'CUPMARK_APP_STORE_ID',
};

test('stage config: Dev and Prod xcconfigs set every value, in eu-central-1, with the registered URLs (M2-T9)', () => {
  for (const [file, stage] of [['Dev.xcconfig', 'dev'], ['Prod.xcconfig', 'prod']]) {
    const settings = readXcconfig(file);
    // M4-T22: the two page addresses of the paywall: the owner's companion page (2026-12-02), or empty.
    assert.deepEqual(Object.keys(settings).sort(), [...Object.values(STAGE_SETTINGS), ...Object.values(LEGAL_SETTINGS), ...Object.values(APP_STORE_SETTINGS)].sort(), file);
    assert.match(settings.CUPMARK_APP_STORE_ID, /^[0-9]*$/, `${file}: the App Store id is digits or empty`);
    for (const name of Object.values(LEGAL_SETTINGS)) {
      assert.ok(settings[name] === '' || /^https:\/\/[^\s/]+(\/\S*)?$/.test(settings[name]), `${file}: ${name} is empty or an https address`);
    }
    assert.equal(settings.CUPMARK_TERMS_URL, 'https://www.derschweigert.de/cupmark', `${file}: terms address`);
    assert.equal(settings.CUPMARK_PRIVACY_URL, 'https://www.derschweigert.de/cupmark', `${file}: privacy address`);
    // M2-T124: no video yet, so no link to a page that does not exist; set it when the owner has published one.
    assert.equal(settings.CUPMARK_EXPLAINER_VIDEO_URL, '', `${file}: explainer video address`);
    assert.equal(settings.CUPMARK_STAGE, stage);
    assert.equal(settings.CUPMARK_HOSTED_DOMAIN, `https://cupmark-${stage}.auth.eu-central-1.amazoncognito.com`);
    assert.equal(settings.CUPMARK_REDIRECT_URL, 'cupmark://auth');
    assert.equal(settings.CUPMARK_SIGN_OUT_URL, 'cupmark://signout');
    assert.match(settings.CUPMARK_API_URL, /^https:\/\/[^/]+\.execute-api\.eu-central-1\.amazonaws\.com$/);
    for (const [name, value] of Object.entries(settings)) {
      assert.ok(!/(us|eu|ap|ca|sa|me|af|il|mx)-[a-z]+-\d/.test(value.replaceAll('eu-central-1', '')), `${file}: ${name} names another region`);
    }
  }
  // Until M6 the prod ids are placeholders that StageConfig rejects:
  // uppercase and hyphens are not valid in an app client id or an API id.
  assert.match(readXcconfig('Prod.xcconfig').CUPMARK_APP_CLIENT_ID, /^PLACEHOLDER-/);
});

test('stage config: Dev holds the real ids of cupmark-dev-core that StageConfig accepts (M2-T10)', () => {
  const dev = readXcconfig('Dev.xcconfig');
  // StageConfig: an app client id is letters and digits; an API id is 10 lowercase letters and digits.
  assert.match(dev.CUPMARK_APP_CLIENT_ID, /^[A-Za-z0-9]{1,128}$/);
  assert.doesNotMatch(dev.CUPMARK_APP_CLIENT_ID, /PLACEHOLDER/);
  assert.match(dev.CUPMARK_API_URL, /^https:\/\/[a-z0-9]{10}\.execute-api\.eu-central-1\.amazonaws\.com$/);
});

test('stage config: the callback URLs match infra/src/identity.ts (M2-T9)', () => {
  const identity = readFileSync(join(repoRoot, 'infra', 'src', 'identity.ts'), 'utf8');
  assert.match(identity, /APP_CALLBACK_URL = 'cupmark:\/\/auth'/);
  assert.match(identity, /APP_SIGN_OUT_URL = 'cupmark:\/\/signout'/);
  const swift = readFileSync(join(repoRoot, 'ios', 'Cupmark', 'Configuration', 'StageConfig.swift'), 'utf8');
  assert.match(swift, /static let redirectURLString = "cupmark:\/\/auth"/);
  assert.match(swift, /static let signOutURLString = "cupmark:\/\/signout"/);
  assert.match(swift, /static let region = "eu-central-1"/);
  for (const key of Object.keys(STAGE_SETTINGS)) {
    assert.match(swift, new RegExp(`= "${key}"`), `StageConfig.InfoKey lacks ${key}`);
  }
});

test('stage config: Info.plist maps every key to its setting, and both app configurations use Dev (M2-T9, ADR 0023)', () => {
  const plist = readFileSync(join(repoRoot, 'ios', 'Config', 'Info.plist'), 'utf8');
  for (const [key, setting] of Object.entries(STAGE_SETTINGS)) {
    assert.match(plist, new RegExp(`<key>${key}</key>\\s*<string>\\$\\(${setting}\\)</string>`), key);
  }
  for (const [key, setting] of Object.entries({ ...LEGAL_SETTINGS, ...APP_STORE_SETTINGS })) {
    assert.match(plist, new RegExp(`<key>${key}</key>\\s*<string>\\$\\(${setting}\\)</string>`), key);
  }
  const project = readFileSync(PROJECT_FILE, 'utf8');
  assert.match(project, /\/\* Dev\.xcconfig \*\/ = \{isa = PBXFileReference; lastKnownFileType = text\.xcconfig; name = Dev\.xcconfig; path = Config\/Dev\.xcconfig; sourceTree = SOURCE_ROOT; \};/);
  for (const name of ['Debug', 'Release']) {
    const start = project.search(new RegExp(`C0FFEE000000000000000044 /\\* ${name} \\*/ = \\{|C0FFEE000000000000000045 /\\* ${name} \\*/ = \\{`));
    assert.ok(start >= 0, `app configuration ${name}`);
    const block = project.slice(start, project.indexOf(`name = ${name};`, start));
    assert.match(block, /baseConfigurationReference = C0FFEE000000000000000051 \/\* Dev\.xcconfig \*\/;/, name);
    assert.match(block, /INFOPLIST_FILE = Config\/Info\.plist;/, name);
    assert.match(block, /GENERATE_INFOPLIST_FILE = YES;/, name);
  }
  // Info.plist sits outside the synchronized Cupmark/ folder, so it is not also copied as a resource.
  assert.ok(!existsSync(join(repoRoot, 'ios', 'Cupmark', 'Info.plist')));
});

// ---- InfoPlist.xcstrings (M2-T13) ----

const pbxWithCamera = (...values) =>
  values.map((v) => `\t\t\t\tINFOPLIST_KEY_NSCameraUsageDescription = "${v}";\n`).join('');

test('usageDescriptionSettings reads quoted and bare usage descriptions from the project', () => {
  const settings = usageDescriptionSettings(`${pbxWithCamera('Reads "codes".'.replace(/"/g, '\\"'))}\t\tINFOPLIST_KEY_NSPhotoLibraryUsageDescription = Photos;\n\t\tINFOPLIST_KEY_CFBundleDisplayName = Cupmark;\n`);
  assert.deepEqual([...settings.keys()], ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription']);
  assert.deepEqual([...settings.get('NSCameraUsageDescription')], ['Reads "codes".']);
  assert.deepEqual([...settings.get('NSPhotoLibraryUsageDescription')], ['Photos']);
});

test('checkInfoPlistCatalog requires every usage description localised, with the project value in English', () => {
  const catalog = (strings) => ({ sourceLanguage: 'en', strings });
  const camera = entry({ en: unit('Reads codes.'), de: unit('Liest Codes.') });
  assert.deepEqual(checkInfoPlistCatalog(catalog({ NSCameraUsageDescription: camera }), pbxWithCamera('Reads codes.', 'Reads codes.'), ['en', 'de']), []);
  // Missing from the catalog.
  assert.equal(checkInfoPlistCatalog(catalog({}), pbxWithCamera('Reads codes.'), ['en', 'de']).length, 1);
  // English differs from the build setting.
  assert.match(checkInfoPlistCatalog(catalog({ NSCameraUsageDescription: camera }), pbxWithCamera('Other.'), ['en', 'de']).join('\n'), /differs/);
  // Configurations disagree.
  assert.match(checkInfoPlistCatalog(catalog({ NSCameraUsageDescription: camera }), pbxWithCamera('Reads codes.', 'Other.'), ['en', 'de']).join('\n'), /disagree/);
  // A key the project does not set.
  assert.match(checkInfoPlistCatalog(catalog({ NSCameraUsageDescription: camera, NSMicrophoneUsageDescription: camera }), pbxWithCamera('Reads codes.'), ['en', 'de']).join('\n'), /NSMicrophoneUsageDescription/);
  // German missing: the catalog rules apply too.
  const noGerman = entry({ en: unit('Reads codes.') });
  assert.equal(checkInfoPlistCatalog(catalog({ NSCameraUsageDescription: noGerman }), pbxWithCamera('Reads codes.'), ['en', 'de']).length, 1);
});

test('the committed InfoPlist.xcstrings localises the camera permission in en and de', () => {
  const catalog = JSON.parse(readFileSync(new URL('../ios/Cupmark/InfoPlist.xcstrings', import.meta.url), 'utf8'));
  const pbxproj = readFileSync(new URL('../ios/Cupmark.xcodeproj/project.pbxproj', import.meta.url), 'utf8');
  assert.deepEqual(checkInfoPlistCatalog(catalog, pbxproj), []);
  assert.ok(usageDescriptionSettings(pbxproj).has('NSCameraUsageDescription'));
  assert.ok(catalog.strings.NSCameraUsageDescription);
});

// ---- Localisation pass (M2-T32) ----

test('checkInfoPlistCatalog fails a usage description missing a language or not extractionState manual', () => {
  const catalog = (e) => ({ sourceLanguage: 'en', strings: { NSCameraUsageDescription: e } });
  const pbx = pbxWithCamera('Reads codes.');
  const complete = { extractionState: 'manual', localizations: { en: unit('Reads codes.'), de: unit('Liest Codes.') } };
  assert.deepEqual(checkInfoPlistCatalog(catalog(complete), pbx, ['en', 'de']), []);
  // Each language, in turn, missing.
  for (const lang of ['en', 'de']) {
    const { [lang]: _gone, ...rest } = complete.localizations;
    const problems = checkInfoPlistCatalog(catalog({ ...complete, localizations: rest }), pbx, ['en', 'de']);
    assert.ok(problems.some((p) => p.includes(`no ${lang} value`)), `${lang}: ${problems.join('; ')}`);
  }
  // An untranslated German value and a catalog Xcode may mark stale.
  assert.ok(checkInfoPlistCatalog(catalog({ ...complete, localizations: { en: unit('Reads codes.'), de: unit('Liest Codes.', 'new') } }), pbx, ['en', 'de']).length > 0);
  for (const state of [undefined, 'stale', 'extracted_with_value']) {
    const problems = checkInfoPlistCatalog(catalog({ ...complete, extractionState: state }), pbx, ['en', 'de']);
    assert.ok(problems.some((p) => /extractionState/.test(p)), `${state}: ${problems.join('; ')}`);
  }
});

test('the committed InfoPlist.xcstrings is run through the same check by main (and so by the ios job)', () => {
  const source = readFileSync(new URL('./check-ios-strings.mjs', import.meta.url), 'utf8');
  assert.match(source, /checkInfoPlistCatalog\(infoPlistCatalog/);
});

test('every L10n key resolves to a non-empty translation in en and de, and L10n and the catalogue list the same keys', () => {
  const catalog = JSON.parse(readFileSync(new URL('../ios/Cupmark/Localizable.xcstrings', import.meta.url), 'utf8'));
  const source = readFileSync(new URL('../ios/Cupmark/L10n.swift', import.meta.url), 'utf8');
  // The 97 tutorial step texts are read from the generated data file (M10-T7), not from L10n.swift.
  const tutorialKeys = keysInTutorialData(readFileSync(new URL('../ios/Cupmark/Generated/Tutorials.swift', import.meta.url), 'utf8'));
  assert.equal(tutorialKeys.length, 97, 'the tutorial keys of the generated file');
  const keys = keysInL10n(source);
  assert.ok(keys.length > 300, `only ${keys.length} keys found; did the L10n pattern stop matching?`);
  // As many keys as members: a member the pattern cannot read would escape every check below.
  const members = source.match(/^\s*static (?:var|func) /gm) ?? [];
  assert.equal(keys.length, members.length, 'a member of L10n.swift is not a key the checker reads');
  for (const key of [...keys, ...tutorialKeys]) {
    for (const lang of ['en', 'de']) {
      const value = catalog.strings[key]?.localizations?.[lang]?.stringUnit?.value;
      assert.equal(typeof value, 'string', `${key} has no ${lang} value`);
      assert.notEqual(value.trim(), '', `${key} is empty in ${lang}`);
    }
  }
  assert.deepEqual(checkKeys([...keys, ...tutorialKeys], Object.keys(catalog.strings)), []);
  assert.deepEqual([...new Set([...keys, ...tutorialKeys])].sort(), Object.keys(catalog.strings).sort());
});

test('keysInL10n reads a key looked up in a given bundle (the ratio)', () => {
  const source = 'enum L10n {\n    static func r(_ number: String, bundle: Bundle = .main) -> String { String(localized: "r.value \\(number)", bundle: bundle) }\n}';
  assert.deepEqual(keysInL10n(source), ['r.value %@']);
});

test('checkCatalog fails a value that drops or adds a placeholder of its key', () => {
  const catalog = (de) => ({ sourceLanguage: 'en', strings: { 'a.b %@': entry({ en: unit('Grind %@'), de: unit(de) }) } });
  assert.deepEqual(checkCatalog(catalog('Mahlgrad %@'), ['en', 'de']), []);
  assert.deepEqual(checkCatalog(catalog('Mahlgrad %1$@'), ['en', 'de']), []);
  assert.match(checkCatalog(catalog('Mahlgrad'), ['en', 'de']).join('\n'), /de value has 0 placeholders, the key has 1/);
  assert.equal(checkCatalog(catalog('%@ und %@'), ['en', 'de']).length, 1);
});

test('the ratio prefix is in the catalogue, not in BrewFormat', () => {
  const catalog = JSON.parse(readFileSync(new URL('../ios/Cupmark/Localizable.xcstrings', import.meta.url), 'utf8'));
  for (const lang of ['en', 'de']) assert.equal(catalog.strings['brew.ratio.value %@'].localizations[lang].stringUnit.value, '1:%@');
  const draft = readFileSync(new URL('../ios/Cupmark/Brew/BrewDraft.swift', import.meta.url), 'utf8');
  assert.doesNotMatch(lexSwift(draft).masked, /"1:"/);
  assert.match(draft, /L10n\.brewRatioValue\(/);
});

test('one function decides the language: the profile locale and the vocabulary labels share it', () => {
  const rules = readFileSync(new URL('../ios/Cupmark/Onboarding/OnboardingRules.swift', import.meta.url), 'utf8');
  const item = readFileSync(new URL('../ios/Cupmark/Vocabulary/VocabularyItem.swift', import.meta.url), 'utf8');
  const load = readFileSync(new URL('../ios/Cupmark/VocabularyLoadState.swift', import.meta.url), 'utf8');
  assert.match(rules, /VocabularyLanguage\.resolving\(preferredLanguages: preferredLanguages\)/);
  assert.doesNotMatch(lexSwift(rules).masked, /Locale\.Language|languageCode/, 'the rule is not copied into OnboardingRules');
  assert.match(item, /static func resolving\(preferredLanguages/);
  assert.match(load, /VocabularyLanguage\.current/);
  // The Foundation date and number styles are the only ones: no pattern strings, no String(format:) in views.
  for (const [dir] of [['Brew'], ['Rating'], ['Shelf'], ['Statistics'], ['Onboarding'], ['Settings'], ['Export'], ['AccountDeletion']]) {
    for (const name of m2t32Fs.readdirSync(new URL(`../ios/Cupmark/${dir}/`, import.meta.url))) {
      if (!name.endsWith('.swift')) continue;
      const masked = lexSwift(readFileSync(new URL(`../ios/Cupmark/${dir}/${name}`, import.meta.url), 'utf8')).masked;
      assert.doesNotMatch(masked, /\bDateFormatter\s*\(|\bdateFormat\s*=/, `${dir}/${name} writes a date pattern`);
      if (name !== 'ExportFileStore.swift') assert.doesNotMatch(masked, /String\(format:/, `${dir}/${name} formats by hand`);
    }
  }
});

import * as m2t32Fs from 'node:fs';

// ---- Lookup and confirm flow (M2-T14, ADR 0005, ADR 0011) ----

import * as m2t14Fs from 'node:fs';

/** Every file under `dir`, recursively, as paths relative to the repository root. */
const m2t14Files = (dir) => {
  const absolute = join(repoRoot, dir);
  if (!existsSync(absolute)) return [];
  return m2t14Fs.readdirSync(absolute, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(repoRoot, join(entry.parentPath ?? entry.path, entry.name)));
};

test('the app never names an Open Food Facts host: images and text come through our API (M2-T14, ADR 0011)', () => {
  const files = ['ios/Cupmark', 'ios/CupmarkTests', 'ios/Config', 'ios/Cupmark.xcodeproj'].flatMap(m2t14Files);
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
  const swift = m2t14Files('ios/Cupmark').filter((file) => file.endsWith('.swift'));
  const offenders = swift.filter((file) => pattern.test(lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked));
  assert.deepEqual(offenders, []);
  const views = readFileSync(join(repoRoot, 'ios/Cupmark/Lookup/OpenFoodFactsViews.swift'), 'utf8');
  assert.match(views, /Text\(verbatim: name\)/);
  assert.match(views, /Text\(verbatim: brand\)/);
});

// ---- Pick-list bean entry (M2-T22, ADR 0006, ADR 0011) ----

test('the pick-list entry has no roaster, no typed text and no hand-written vocabulary (M2-T22)', () => {
  const files = m2t14Files('ios/Cupmark/BeanEntry').filter((file) => file.endsWith('.swift'));
  assert.ok(files.some((file) => file.endsWith('BeanEntryModel.swift')), 'the bean entry sources are scanned');
  for (const file of files) {
    // Comments and string contents blanked: only code counts.
    const code = lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
    assert.doesNotMatch(code, /roaster/i, `${file}: no roaster pick (ADR 0006)`);
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b/, `${file}: no typed text (invariant 1)`);
    // Values are Vocabulary enums: no id is written as a string.
    assert.doesNotMatch(code, /\.rawValue\s*==|rawValue:\s*"/, `${file}: no vocabulary id as a string`);
  }
  const sections = readFileSync(join(repoRoot, 'ios/Cupmark/BeanEntry/PickListSections.swift'), 'utf8');
  assert.match(sections, /\$0\.country == nil/, 'origins are grouped through Vocabulary.Origin.country');
  assert.match(sections, /\$0\.country == country/);
});

test('the scan flow pushes the pick-list entry with the scanned barcode, and the scanner stops its camera (M2-T22)', () => {
  const flow = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Lookup/LookupScreen.swift'), 'utf8')).masked;
  assert.match(flow, /openEntry\(barcode: lookup\.barcode\)/);
  assert.match(flow, /openEntry\(barcode: nil\)/);
  assert.match(flow, /BeanEntryScreen\(/);
  const screen = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Scanner/ScannerScreen.swift'), 'utf8')).masked;
  assert.match(screen, /\.onDisappear\s*\{[^}]*source\?\.stop\(\)/);
  const model = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Scanner/ScannerViewModel.swift'), 'utf8')).masked;
  assert.match(model, /Task\.isCancelled[^}]*source\.stop\(\)/);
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
  const swift = m2t14Files('ios/Cupmark').filter((file) => file.endsWith('.swift'));
  assert.ok(swift.some((file) => file.endsWith('ShelfViews.swift')), 'the shelf sources are scanned');
  const offenders = swift.flatMap((file) =>
    m2t18OpenFoodFactsTextOutsideVerbatim(readFileSync(join(repoRoot, file), 'utf8')).map(({ line, call }) => `${file}:${line} ${call}`),
  );
  assert.deepEqual(offenders, []);
  const views = readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfViews.swift'), 'utf8');
  assert.match(views, /Text\(verbatim: name\)/);
  assert.match(views, /Text\(verbatim: brand\)/);
});

test('the shelf has no typed text, no hand-written vocabulary and writes only through AccountStore (M2-T18)', () => {
  const files = m2t14Files('ios/Cupmark/Shelf').filter((file) => file.endsWith('.swift'));
  assert.ok(files.some((file) => file.endsWith('ShelfEntryEditorModel.swift')), 'the shelf sources are scanned');
  for (const file of files) {
    const code = lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
    assert.doesNotMatch(code, /\.rawValue\s*==|rawValue:\s*"/, `${file}: no vocabulary id as a string`);
    // Screens edit drafts; the store's methods insert, save and queue (ADR 0025).
    assert.doesNotMatch(code, /\bcontext\s*\.\s*(insert|save|delete)\(/, `${file}: no direct insert, save or delete on the context`);
  }
  const editor = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfEntryEditorModel.swift'), 'utf8')).masked;
  assert.match(editor, /store\.addShelfEntry\(/);
  assert.match(editor, /store\.markUpdated\(entry\)/);
  assert.match(editor, /store\.markDeleted\(entry\)/);
  assert.match(editor, /liveBrewCount/);
  const screen = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfEntryEditorScreen.swift'), 'utf8')).masked;
  // M2-T147: off but tappable, so the action itself guards and a tap says why.
  // M2-T189: the screen has no control to change the coffee any more (the store path stays for the sync).
  assert.doesNotMatch(screen, /isChoosingBean|coffeeChange|ShelfBeanChoiceList|onChooseDifferentBean/, 'no coffee change on the bag screen');
  // M2-T196: the editor's own change of the coffee is gone with its last caller; the store path stays for the sync.
  assert.doesNotMatch(editor, /chooseBean|takeReplacedBag|coffeeChangeMoves|stageCoffeeChange/, 'no coffee change in the editor model');
  const shelfStore = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Store/AccountStore+Shelf.swift'), 'utf8')).masked;
  assert.match(shelfStore, /func changeCoffee\(of entry: StoredShelfEntry, to bean: StoredBean\)/, 'the store path of a coffee change is kept');
  assert.match(shelfStore, /func stageCoffeeChange\(of entry: StoredShelfEntry, to bean: StoredBean\)/, 'the store path of a coffee change is kept');
  assert.match(screen, /if model\.canDelete \{\s*confirmingDelete = true\s*\} else \{\s*explainingDelete = true/, 'the removal is off while brews reference the entry (ADR 0012)');
  assert.match(screen, /L10n\.shelfEntryLockedReason/, 'with a localised reason');
});

test('the shelf is the signed-in root and the scan flow can add to it (M2-T18)', () => {
  const root = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/RootView.swift'), 'utf8')).masked;
  assert.match(root, /AuthGate\s*\{\s*account in\s*signedInContent\(account\)/);
  assert.match(root, /ShelfRoot\(account: account/);
  const shelf = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfScreen.swift'), 'utf8')).masked;
  assert.match(shelf, /ScanFlowView\([^)]*shelf: ShelfAddContext\(/s);
  assert.match(shelf, /AccountStore\.didSaveNotification/);
  const lookup = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Lookup/LookupScreen.swift'), 'utf8')).masked;
  // M2-T101: the one confirm screen, no "Add to Shelf" bar after a found or created bean.
  assert.match(lookup, /ShelfEntryEditorScreen\([^)]*mode: \.add\(bean\)[^)]*isEmbedded: true/s);
  assert.match(lookup, /case \.signInRequired:\s*SignInAgainView\(\)/);
  const entry = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/BeanEntry/BeanEntryScreen.swift'), 'utf8')).masked;
  assert.match(entry, /confirmBag\(\.add\(bean\), shelf: shelf\)/);
  assert.doesNotMatch(entry, /AddToShelfBar/);
});

// ---- Brew form (M2-T19, docs/04 F2, ADR 0025) ----

test('the brew form has no typed text, takes its ranges from the vocabulary and writes only through AccountStore (M2-T19)', () => {
  const files = m2t14Files('ios/Cupmark/Brew').filter((file) => file.endsWith('.swift'));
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
  const model = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewFormModel.swift'), 'utf8')).masked;
  assert.match(model, /store\.addBrew\(brew, shelfEntry: entry, then: stageMore\)/);
  assert.match(model, /API\.Timestamp\(now\(\)\)/, 'brewed_at is recorded on the device');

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
  assert.match(draft, /BrewVersionRules\.allows\(field, method: method, version: vocabularyVersion\)/, 'the draft reads the generated method rules of its version');
  const versionRules = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewParameterRules.swift'), 'utf8')).masked;
  assert.match(versionRules, /Vocabulary\.fieldRulesByVersion\[version\]/, 'the rules are the generated ones of every published version');
  assert.doesNotMatch(versionRules, /\.fullyAutomatic\b|\.podMachine\b|\.espresso\b/, 'no method is named in the rules');
  assert.doesNotMatch(versionRules, /(version|Version)\s*(==|>=|<=|<|>)\s*[4-9]\b/, 'no version of the wheels is typed in the rules');
  assert.match(draft, /grinder\?\.scale/, 'the grind setting range is the grinder\'s generated scale');
  assert.match(screen, /IndexedPickListRow\(\s*title: L10n\.brewGrinder/, 'the grinder is an A to Z pick list');
  assert.match(screen, /model\.shows\(\.grinder\)/, 'the grinder is shown only where the method allows it');
  assert.doesNotMatch(screen, /\.preGround\b|"pre_ground"|\.coldBrew\b|\.fullyAutomatic\b/, 'no method or grinder is named in the view');

  // The brew starts from a shelf entry, in the sheet that then offers its rating (M2-T20).
  const shelf = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfScreen.swift'), 'utf8')).masked;
  assert.match(shelf, /BrewSheet\(store: store, route: route/);
  const editor = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfEntryEditorScreen.swift'), 'utf8')).masked;
  assert.match(editor, /BrewSheet\(store: model\.store, route: route/);
  const sheet = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewSheet.swift'), 'utf8')).masked;
  // The sheet's flow builds the form for the route's shelf entry and start (M2-T27).
  assert.match(sheet, /BrewFlowModel\(route: route, store: store\)/);
  assert.match(sheet, /BrewFormScreen\(\s*model: flow\.form/);
  const flow = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewFlowModel.swift'), 'utf8')).masked;
  assert.match(flow, /shelfEntry: route\.shelfEntryLocalID,[^)]*start: route\.start/s);
});

// ---- Brew timer (M2-T21, docs/04 Input model "Timer") ----

test('the brew timer measures from a start instant, takes brew_time_s from the vocabulary and writes no range in the view (M2-T21)', () => {
  const read = (file) => lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
  const timer = read('ios/Cupmark/Brew/BrewTimer.swift');
  assert.match(timer, /Vocabulary\.Ranges\.brewTimeS\b/, 'the clamp reads Vocabulary.Ranges.brewTimeS');
  assert.match(timer, /ContinuousClock/, 'a monotonic clock that keeps counting while the device sleeps');
  assert.match(timer, /startedAt\.duration\(to: instant\)/, 'the elapsed time is computed from the start instant');
  assert.doesNotMatch(timer, /\bTimer\.(publish|scheduledTimer)\b|\+= *1\b/, 'no counted-up ticks');
  const row = read('ios/Cupmark/Brew/BrewTimerRow.swift');
  assert.doesNotMatch(row, /Vocabulary\.Ranges/, 'the view reads no range');
  assert.match(row, /\.font\((\.largeTitle|Theme\.titleFont\(\.largeTitle\))/, 'the readout uses a text style (rounded since M2-T56b), so it follows Dynamic Type');
  assert.match(row, /accessibilityValue\(/, 'VoiceOver reads the elapsed time');
  const model = read('ios/Cupmark/Brew/BrewFormModel.swift');
  assert.match(model, /timer\.stop\(locale: locale\)/);
  const screen = read('ios/Cupmark/Brew/BrewFormScreen.swift');
  assert.match(screen, /BrewTimerRow\(/, 'the brew form shows the timer');
});

// ---- Rating (M2-T20, docs/04 F3, ADR 0025) ----

test('the rating has no typed text, takes its lists, scale and limit from the vocabulary and writes only through AccountStore (M2-T20)', () => {
  const files = m2t14Files('ios/Cupmark/Rating').filter((file) => file.endsWith('.swift'));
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
  assert.match(draft, /static var scale: VocabularyRange \{ Vocabulary\.Ranges\.scale \}/);
  assert.match(draft, /static var maxFlavourNotes: Int \{ Vocabulary\.Constants\.maxPicks \}/);
  for (const file of files.filter((name) => !name.endsWith('RatingDraft.swift'))) {
    assert.doesNotMatch(read(file), /Vocabulary\.(Ranges|Constants)/, `${file}: reads the scale and the limit through RatingDraft`);
  }
  // Every list is the generated one, in vocabulary order.
  const screen = read('ios/Cupmark/Rating/RatingScreen.swift');
  // M14-T18: the screen shows the criteria the model says (all of them, or Overall behind the fold); the model's list is the generated one.
  assert.match(screen, /ForEach\(model\.scoresSectionCriteria\)/); // shownCriteria less Overall while it leads (M7-T138)
  assert.match(read('ios/Cupmark/Rating/RatingFormModel.swift'), /Vocabulary\.Criterion\.allCases/);
  assert.match(screen, /ForEach\(Vocabulary\.IntensityDimension\.allCases\)/);
  assert.match(screen, /ForEach\(Vocabulary\.IntensityLevel\.allCases\)/);
  // M2-T140: one row of beans per criterion on the draft's scale, no slider.
  assert.match(screen, /BeanRatingControl\(/);
  assert.match(screen, /rules: BeanRatingRules\(scale: RatingDraft\.scale\)/);
  assert.doesNotMatch(screen, /\bSlider\(/, 'the rating has no slider (M2-T140)');
  assert.match(screen, /vocabulary\.question\(namespace: Vocabulary\.Criterion\.namespace/, 'each criterion shows its question from contracts/i18n');
  const lists = read('ios/Cupmark/Rating/FlavourNoteLists.swift');
  assert.match(lists, /ForEach\(Vocabulary\.FlavourCategory\.allCases\)/);
  assert.match(lists, /ForEach\(category\.flavourNotes\)/);
  assert.match(lists, /\.disabled\(!model\.draft\.canToggle\(note\)\)/, 'further picks are disabled at the limit');
  // The write goes through AccountStore and queues the brew's update.
  const model = read('ios/Cupmark/Rating/RatingFormModel.swift');
  assert.match(model, /store\.rateBrew\(brew, rating: rating\)/);
  const store = read('ios/Cupmark/Store/AccountStore+Rating.swift');
  assert.match(store, /try markUpdated\(brew\)/);
  // Rated right after the brew, or later from the shelf entry's brew list.
  const sheet = read('ios/Cupmark/Brew/BrewSheet.swift');
  assert.match(sheet, /RatingScreen\(\s*store: store,\s*brew: savedBrewID,\s*mode: \.afterBrew,\s*repeatedFrom: flow\.form\.copiedBrewID/);
  const list = read('ios/Cupmark/Brew/BrewListScreen.swift');
  assert.match(list, /NavigationLink\(value: BrewRatingRoute\(brewLocalID: row\.id\)\)/, 'the rating is made only when it opens');
  const routes = read('ios/Cupmark/Brew/BrewRoutes.swift');
  assert.match(routes, /RatingScreen\(store: store, brew: route\.brewLocalID, mode: \.later/);
  assert.match(routes, /BrewListScreen\(store: store, shelfEntry: route\.shelfEntryLocalID/);
  const editor = read('ios/Cupmark/Shelf/ShelfEntryEditorScreen.swift');
  assert.match(editor, /NavigationLink\(value: BrewListRoute\(shelfEntryLocalID: route\.shelfEntryLocalID\)\)/);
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
  const shelf = read('ios/Cupmark/Shelf/ShelfScreen.swift');
  assert.match(shelf, /\.brewNavigationDestinations\(store: store/);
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
  assert.match(lexSwift(sources['Home/YourWeekSection.swift']).masked, /rootPath\?\.wrappedValue\.append\(StatisticsRoute\(\)\)/);
  // The gallery and the viewer are value routes registered in ShelfScreen.swift. The gallery is pushed from the
  // photo section's header through the root path; never with `isPresented`, which cannot push value links (the
  // gallery's cells did nothing in macOS run 46267056641).
  const shelf = lexSwift(sources['Shelf/ShelfScreen.swift']).masked;
  assert.match(shelf, /\.navigationDestination\(for: BrewPhotoGalleryRoute\.self\)/);
  assert.doesNotMatch(shelf, /isOpeningGallery|navigationDestination\(isPresented: \$isOpeningGallery/);
  assert.match(shelf, /rootPath\?\.wrappedValue\.append\(BrewPhotoGalleryRoute\(\)\)/);
  assert.match(shelf, /\.navigationDestination\(for: BrewPhotoRoute\.self\)/);
  // The gallery has pick lists only: no text input, no search (invariant 1), no destination of its own.
  const gallery = lexSwift(sources['BrewPhoto/BrewPhotoGalleryScreen.swift']).masked;
  assert.doesNotMatch(gallery, /TextField|TextEditor|SecureField|searchable|UISearchBar|navigationDestination/);
  assert.match(gallery, /GridItem\(\.adaptive\(minimum:/);
  assert.match(gallery, /isAccessibilitySize/);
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
  const editor = masked('ios/Cupmark/Shelf/ShelfEntryEditorModel.swift');
  assert.match(editor, /try add\(try store\.pendingBean\(barcode: barcode\)\)/, 'a barcode scanned offline is kept with its shelf entry');
  const confirmation = masked('ios/Cupmark/Lookup/PendingBeanConfirmation.swift');
  assert.match(confirmation, /store\.confirmOpenFoodFacts\(beanLocalID: prompt\.beanID, picks: self\.picks\)/);
  assert.match(confirmation, /store\.rejectOpenFoodFacts\(beanLocalID: prompt\.beanID\)/);
  assert.match(confirmation, /store\.skipDescription\(beanLocalID: prompt\.beanID\)/);
  // A miss or a rejected hit is described with the pick-list entry, as online (docs/04 F1 step 4).
  assert.match(confirmation, /BeanEntryScreen\(model: entry/);
  assert.match(confirmation, /describing: prompt\.beanID/);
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
  assert.match(engine, /case \(\.bean, \.lookUp\):\s*return try await lookUpBean\(sequence, localID\)/);
  assert.match(masked('ios/Cupmark/Sync/SyncHost.swift'), /queue\.run\(\)/, 'queued label photos run in the idle slot');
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
  assert.match(masked('ios/Cupmark/Shelf/ShelfScreen.swift'), /StatisticsScreen\(store: store/, 'the shelf opens the statistics');
  // My brews of this coffee (M2-T44): one pure function in StatisticsRules, on the shared threshold, with no number of its own;
  // the view shows only what it is given, and the shelf entry screen hosts it for a stored entry.
  const averages = masked('ios/Cupmark/Statistics/CoffeeAverages.swift');
  assert.match(averages, /extension StatisticsRules\s*\{[\s\S]*static func coffeeAverages\(/, 'coffeeAverages is in StatisticsRules');
  assert.match(averages, />=\s*minimumRatedBrews/, 'the method breakdown uses the threshold of ADR 0027');
  assert.doesNotMatch(averages, /(>=|<=)\s*\d|fractionLength\(/, "no threshold or decimal count of its own in the averages");
  const section = masked('ios/Cupmark/Statistics/CoffeeAveragesSection.swift');
  assert.match(section, /StatisticsRules\.meanStyle\(\)/, 'one decimal from StatisticsRules');
  assert.match(section, /RatingFormat\.spokenShownScore\(/, 'VoiceOver reads "x of 10" (the shown scale, M2-T138) through the existing formatting');
  assert.doesNotMatch(section, /\bColor\(|\.foregroundColor\(|\bChart\b|import Charts/, 'Theme colours only, no chart library');
  assert.match(masked('ios/Cupmark/Shelf/ShelfEntryEditorScreen.swift'), /CoffeeAveragesSection\(averages: shownAverages/, 'the shelf entry screen shows the section');
  // M2-T198: the diagram is its own card, of the same averages and the same choice as the section.
  assert.match(masked('ios/Cupmark/Shelf/ShelfEntryEditorScreen.swift'), /CoffeeDiagramSection\(averages: shownAverages, choice: averagesChoice/, 'the diagram card shows the same averages and choice');
});

// ---- Averages in context (M2-T48) ----

test('averages in context: one function with an exclusion, the marker only after the score, Theme colour, no typed text (M2-T48)', () => {
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  const averages = masked('ios/Cupmark/Statistics/CoffeeAverages.swift');
  assert.equal(averages.match(/static func coffeeAverages\(/g)?.length, 1, 'one implementation');
  assert.match(averages, /excluding excluded: UUID\?/, 'the exclusion of the brew being rated');
  const model = masked('ios/Cupmark/Rating/RatingFormModel.swift');
  assert.match(model, /StatisticsRules\.coffeeAverages\([\s\S]*excluding: brewLocalID/, 'the rating model uses the one function and leaves the brew out');
  assert.match(model, /func markers\(for criterion[^)]*\)[^{]*\{\s*guard draft\.score\(for: criterion\) != nil/, 'no marker before the score is set');
  const screen = masked('ios/Cupmark/Rating/RatingScreen.swift');
  // M2-T140: the markers are drawn on the row of beans, take no touch and are hidden from VoiceOver.
  assert.match(screen, /ownAverage: markers\?\.own,\s*communityMean: markers\?\.community\?\.mean/);
  const control = masked('ios/Cupmark/Rating/BeanRatingControl.swift');
  assert.match(control, /markers\s*\.allowsHitTesting\(false\)/, 'the markers take no touch');
  assert.match(control, /ZStack[\s\S]*Capsule\(\)[\s\S]*Circle\(\)[\s\S]*\.accessibilityHidden\(true\)/, 'the markers are hidden from VoiceOver');
  assert.match(screen, /Theme\.averageMarker/, 'the marker has its own Theme colour');
  assert.match(readFileSync(join(repoRoot, 'ios/Cupmark/Rating/RatingScreen.swift'), 'utf8'), /"rating-marker-/, 'the marker label has an identifier');
  for (const file of ['ios/Cupmark/Rating/RatingScreen.swift', 'ios/Cupmark/Rating/RatingFormModel.swift', 'ios/Cupmark/Brew/BrewListScreen.swift', 'ios/Cupmark/Brew/BrewListModel.swift', 'ios/Cupmark/Statistics/CoffeeAveragesSection.swift']) {
    assert.doesNotMatch(masked(file), /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b/, `${file}: no typed text (invariant 1)`);
  }
  assert.match(masked('ios/Cupmark/Shelf/ShelfEntryEditorScreen.swift'), /CoffeeSummaryRow\(averages: model\.averages/, 'the summary row is on the coffee screen');
  assert.match(masked('ios/Cupmark/Brew/BrewListModel.swift'), /StatisticsRules\.coffeeAverages\(/, 'the brew list uses the one function');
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
  assert.match(store, /try enqueue\(\.create, \.recipe, localID: recipe\.localID\)/);
  assert.match(store, /try enqueueEdit\(of: recipe\)/);
  assert.match(store, /try markDeleted\(recipe\)/);
  // The brew form keeps the recipe in the brew's one save, queued after the brew.
  const model = masked('ios/Cupmark/Brew/BrewFormModel.swift');
  assert.match(model, /try store\.write \{[^}]*try addBrew\(store, brew, entry\) \{[^}]*stageRecipe\(parameters, storedWith: version\)/);
  // The rating offer says where it comes from (ADR 0026, Addendum M2-T27).
  const rating = masked('ios/Cupmark/Rating/RatingScreen.swift');
  for (const key of ['ratingUseLast', 'ratingUseLastSameBean', 'ratingUseLastRepeatedBrew']) {
    assert.match(rating, new RegExp(`L10n\\.${key}\\b`), `the offer can say ${key}`);
  }
  // A repeat is one tap: on the shelf row and on the entry's screen.
  assert.match(masked('ios/Cupmark/Shelf/ShelfBagRowView.swift'), /BrewRoute\(shelfEntryLocalID: row\.id, start: \.lastBrew\)/);
  assert.match(masked('ios/Cupmark/Shelf/ShelfEntryEditorScreen.swift'), /BrewStartSection\(model: repeats/);
  const views = masked('ios/Cupmark/Brew/RecipeViews.swift');
  assert.match(views, /onStart\(model\.route\(\.lastBrew\)\)/);
  assert.match(views, /onStart\(model\.route\(\.recipe\(row\.id\)\)\)/);
  assert.match(views, /\.onDelete\b/, 'recipes can be removed');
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
  assert.match(model, /func skip\(\) \{\s*finish\(agreed: false\)/);
  assert.match(model, /store\.setProfile\(/);
  assert.match(masked('ios/Cupmark/Settings/SettingsModel.swift'), /store\.setProfile\(/);
  // The locale comes from the preferred languages, never a list typed here.
  const rules = masked('ios/Cupmark/Onboarding/OnboardingRules.swift');
  // M2-T32: the rule moved to VocabularyLanguage.resolving, shared with the vocabulary labels.
  assert.match(rules, /VocabularyLanguage\.resolving\(preferredLanguages: preferredLanguages\)/);
  assert.match(masked('ios/Cupmark/Vocabulary/VocabularyItem.swift'), /LanguageCode\.german[\s\S]*LanguageCode\.english[\s\S]*return \.fallback/);
  // The gate sits before the shelf, and Settings is one tap from it.
  const shelf = masked('ios/Cupmark/Shelf/ShelfScreen.swift');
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
  const engine = masked('ios/Cupmark/Sync/SyncEngine.swift');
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
  assert.match(settings, /@Environment\(AuthModel\.self\) private var auth: AuthModel\?/);
  assert.match(settings, /await auth\.signOut\(\)/);
  assert.match(raw('ios/Cupmark/Settings/SettingsScreen.swift'), /accessibilityIdentifier\("settings-sign-out"\)/);
  assert.match(settings, /\.alert\(L10n\.accountSignOutConfirmTitle/);
  // Sign-out sits in the account section, before the account deletion.
  // (Privacy group since M14-T22: signOutRows, then deleteAccountRows.)
  const account = settings.slice(settings.indexOf('private var signOutRows'));
  assert.ok(account.includes('isConfirmingSignOut'), 'the privacy group holds the sign-out row');
  assert.ok(account.indexOf('isConfirmingSignOut') < account.indexOf('AccountDeletionDestination'), 'sign-out before deletion');
});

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

// M2-T171: the bag screen's title swipe goes through ShelfPageSwipe like the shelf scene's (M2-T170).
test('the bag screen title swipe is the sideways pan of ShelfPageSwipe, not a simultaneous drag of its own', () => {
  const paging = lexSwift(readFileSync(new URL('../ios/Cupmark/Shelf/BagPaging.swift', import.meta.url), 'utf8')).masked;
  assert.match(paging, /\.modifier\(ShelfPageSwipe\(\s*drag: pageSwipe,/, 'the title area attaches the swipe through ShelfPageSwipe');
  assert.match(paging, /onBegan: \{ start in clock\.begin\(at: start\) \}/, 'a drag the pan began is the swipe\'s from its start');
  assert.doesNotMatch(paging, /\.gesture\(|\.simultaneousGesture\(|highPriorityGesture/, 'no gesture attached past ShelfPageSwipe');
  assert.match(paging, /DragGesture\(minimumDistance: HomeShelfSwipe\.minimumDragDistance, coordinateSpace: \.global\)/, 'iOS 17 keeps the drag');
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
  const files = m2t14Files(dir).filter((file) => file.endsWith('.swift'));
  assert.ok(files.length >= 6, 'the Home sources are scanned');
  for (const file of files) {
    const code = lexSwift(readFileSync(join(repoRoot, file), 'utf8')).masked;
    assert.doesNotMatch(code, /\.searchable\b|\bTextField\b|\bTextEditor\b|\bSecureField\b|UISearchBar/, `${file}: no typed text (invariant 1)`);
    assert.doesNotMatch(code, /URLSession|APIClient|\.upload\(/, `${file}: the title screen reads the device only`);
  }
  const masked = (path) => lexSwift(readFileSync(join(repoRoot, path), 'utf8')).masked;
  // A bag's name is untrusted Open Food Facts text: verbatim only.
  // (M7-T108: the name is drawn by the one shared bag view, `BagFigure`, which the carousel uses.)
  assert.match(masked('ios/Cupmark/BagLook/BagFigure.swift'), /Text\(verbatim: title\)/);
  assert.match(masked(`${dir}/HomeCarouselView.swift`), /BagFigure\(/);
  // Brew Shot stores through the brew photos part of the store (M14-T34: one file, a record per chosen brew),
  // the photos row reads the store.
  assert.match(masked(`${dir}/CupShotModel.swift`), /store\.addBrewPhoto\(toBrewsWithLocalIDs: \[brew\], jpeg: jpeg/, 'the photo is saved with one brew (M14-T37)');
  // The bags and the photo tiles are value links (the bags in the carousel, the photo tiles in a grid) (a link straight in a list row
  // would make the row the link); the gallery link in the header is a button that pushes by `isPresented`.
  assert.match(masked(`${dir}/HomeCarouselView.swift`), /onOpen\(id\)/);
  assert.match(masked(`ios/Cupmark/Shelf/ShelfScreen.swift`), /ShelfEntryRoute\(localID: id\)/);
  assert.doesNotMatch(masked('ios/Cupmark/Shelf/ShelfScreen.swift'), /navigationDestination\(item:/);
  // The grid's tiles are buttons that push the viewer's route onto the root path (several links in one list row make the whole row
  // the link: the macOS run of M2-T90 opened the wrong photo); only the one-per-row accessibility layout keeps a NavigationLink.
  // M14-T20: the title screen has no photo grid any more, a "Your Brew Shots" row opens the gallery.
  assert.match(masked('ios/Cupmark/Shelf/ShelfScreen.swift'), /append\(BrewPhotoGalleryRoute\(\)\)/);
  // M2-T59: nothing floats over the list any more: no bottom inset, no bottom bar, no pinned strip, no gallery icon in the bar.
  const shelfCode = masked('ios/Cupmark/Shelf/ShelfScreen.swift');
  // The only inset is the top row with the gear (M2-T60); none at the bottom.
  assert.doesNotMatch(shelfCode, /\.safeAreaInset\(edge: \.bottom|HomeBottomBar|ThemeBottomBar|topBarLeading/);
  // The identifiers the other tests find stay.
  const all = files.map((file) => readFileSync(join(repoRoot, file), 'utf8')).join('\n');
  assert.doesNotMatch(all, /HomeBottomBar|ThemeBottomBar|CremaPlate|cremaPill/);
  const shelfFile = readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfScreen.swift'), 'utf8');
  const shelfRowFile = readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfBagRowView.swift'), 'utf8');
  const settingsFile = readFileSync(join(repoRoot, 'ios/Cupmark/Settings/SettingsScreen.swift'), 'utf8');
  for (const id of ['shelf-scan', 'home-bag-tile', 'home-add-brew', 'home-cup-shot']) assert.ok(all.includes(`"${id}"`), id);
  assert.ok(shelfFile.includes('"shelf-photo-gallery"'), 'the Brew Shots row keeps its identifier (M14-T20)');
  // M14-T3 (ADR 0074 b): the Brew Shot pill is built only while a brew of the last 20 minutes exists, and the permanent
  // "add a brew first" note is gone; Add Brew names its bag and VoiceOver reads both.
  assert.ok(!all.includes('home-cup-shot-note'), 'the permanent note under the pills is gone');
  assert.doesNotMatch(all, /homeCupShotNoBrew/, 'its string is gone');
  const actions = masked(`${dir}/HomeViews.swift`);
  assert.match(actions, /if cupShot\.hasRecentBrew \{\s*Button \{\s*cupShot\.start\(\)/, 'the Brew Shot pill exists only with a recent brew');
  assert.match(actions, /detail: HomeAddBrewLabel\.secondLine\(bag: brewBag\?\.title\)/, 'the second line is the target bag');
  assert.match(actions, /\.accessibilityLabel\(addBrewLabel\)/, 'VoiceOver reads Add Brew and the bag');
  assert.match(masked(`${dir}/CupShotModel.swift`), /static func showsBrewShot\(brewedAt brewTimes: \[Date\], now: Date\) -> Bool \{\s*brewTimes\.contains \{ brewedAt in isRecent\(brewedAt, now: now\) \}/, 'one pure function, the 20-minute rule');
  for (const id of ['shelf-settings', 'shelf-entry-row', 'shelf-entry-brew', 'shelf-entry-repeat', 'shelf-sync-issues', 'shelf-pending-beans']) {
    // The bag rows moved to Shelf/ShelfBagRowView.swift with "All bags" (M14-T20).
    assert.ok(shelfFile.includes(`"${id}"`) || shelfRowFile.includes(`"${id}"`), id);
  }
  assert.ok(!settingsFile.includes('"shelf-statistics"'), 'Statistics left Settings (M14-T20): the Your week card opens it');
  // M2-T60: no brew menu before the picture; the brew is asked for after it, among the brews of the last 20 minutes.
  assert.ok(!all.includes('home-cup-shot-target'), 'the brew menu under the pills is gone');
  const cupShot = masked(`${dir}/CupShotModel.swift`);
  assert.match(cupShot, /static let recentWindow: TimeInterval = 20 \* 60/);
  assert.match(cupShot, /age >= 0 && age <= recentWindow/);
  assert.doesNotMatch(cupShot, /candidateLimit|defaultBrew|hasChosen/);
  // M14-T34: with several recent brews a checklist sheet comes before the camera (the dialog after the picture is
  // gone); the camera opens when the sheet has closed.
  assert.doesNotMatch(shelfCode, /\.confirmationDialog\(/);
  assert.match(shelfCode, /\.sheet\(isPresented: \$cupShot\.isSelecting, onDismiss:/);
  assert.match(shelfCode, /CupShotSelectionSheet\(cupShot: cupShot\)/);
  assert.match(shelfCode, /\.fullScreenCover\(isPresented: \$cupShot\.isCapturing\)/);
  // M2-T60: no navigation bar on the title screen: the app's name (M2-T123: logo and word, the VoiceOver heading)
  // and the gear are a row in the top safe-area inset; the navigation title stays only as the back button label.
  assert.match(shelfCode, /\.toolbar\(\.hidden, for: \.navigationBar\)/);
  // M2-T64: the gear's row stays a reserved inset (nothing under it); the saving is the list's own top gap and the
  // scene row's top inset.
  assert.match(shelfCode, /\.safeAreaInset\(edge: \.top, spacing: 0\)\s*\{\s*titleRow\s*\}/);
  assert.match(shelfCode, /\.contentMargins\(\.top, 0, for: \.scrollContent\)/);
  assert.match(shelfCode, /marbleRow\(horizontal: HomeColumn\.inset, top: HomeSceneLayout\.carouselTop\(rowAbove: hasRowAboveScene\), bottom: 0\)/);
  assert.doesNotMatch(shelfCode, /ToolbarItem|\.principal|topBarTrailing|navigationBarTitleDisplayMode|toolbarBackground|toolbarColorScheme/);
  // M14-T51: the name is no longer typed on Home; the signature (BrandSignatureView) draws it once, in the top row.
  assert.equal((shelfCode.match(/Text\(L10n\.appTitle\)\s*\n\s*\.font/g) ?? []).length, 0, 'no typed name in the top row (M14-T51)');
  assert.equal((shelfCode.match(/BrandSignatureView\(height: 30, maximum: 40, relativeTo: \.title3\)/g) ?? []).length, 1, 'the signature is drawn once, in the top row (M14-T51)');
  assert.match(shelfCode, /private var titleRow: some View \{\s*HStack\(spacing: 8\) \{\s*HStack\(spacing: 6\) \{\s*ThemeIcon\(\.brand\(\.appBean\), family: \.brand\)/, 'the logo and the name are at the left of the row');
  assert.match(shelfCode, /\.navigationTitle\(Text\(L10n\.appTitle\)\)/);
  assert.match(shelfCode, /\.accessibilityAddTraits\(\.isHeader\)\s*\n\s*\.accessibilityIdentifier\(/);
  assert.ok(shelfFile.includes('"shelf-title"'), 'the title heading keeps its identifier');
  // M2-T60: the carousel row takes its width from the list (a GeometryReader), never from its own content: the
  // flexible frame that measured itself grew to the screen's width and the row clipped the arrows' outline.
  const carouselCode = masked(`${dir}/HomeCarouselView.swift`);
  assert.match(carouselCode, /GeometryReader \{ proxy in/);
  assert.doesNotMatch(carouselCode, /\.frame\(maxWidth: \.infinity\)\s*\n\s*\.background \{/);
  // The routes stay.
  assert.match(shelfCode, /navigationDestination\(for: StatisticsRoute\.self\)/);
  assert.match(shelfCode, /navigationDestination\(for: SettingsRoute\.self\)/);
  // The carousel pages without arrows: the dots are one adjustable element, Reduce Motion is honoured.
  const carousel = masked(`${dir}/HomeCarouselView.swift`);
  assert.match(carousel, /accessibilityAdjustableAction/);
  assert.match(carousel, /accessibilityReduceMotion/);
  // The scene's size is read from the screen, never a fixed number of points: the layout takes the
  // screen height and the shelf screen passes it from a GeometryReader.
  assert.match(carousel, /HomeSceneLayout\(width: rowWidth > 0 \? rowWidth : fallbackWidth, screenHeight: screenHeight\)/);
  assert.match(masked('ios/Cupmark/Shelf/ShelfScreen.swift'), /screenHeight: proxy\.size\.height \+ proxy\.safeAreaInsets\.top \+ proxy\.safeAreaInsets\.bottom/);
  assert.match(masked(`${dir}/HomeSceneLayout.swift`), /screenHeight \* CGFloat\(Scene\.maxScreenHeightFraction\)/);
  assert.match(masked('ios/Cupmark/Theme/Theme.swift'), /accessibilityReduceTransparency/);
  // A bag's name is drawn by the app: no bag picture holds text, the label is plain; scaled down with a line limit.
  // (M7-T108: the name and the score on the bag are drawn by the shared `BagFigure`.)
  const bagFigure = masked('ios/Cupmark/BagLook/BagFigure.swift');
  assert.match(bagFigure, /\.lineLimit\(score == nil \? HomeSceneLayout\.bagNameLinesWithoutScore : 2\)/);
  assert.match(bagFigure, /\.minimumScaleFactor\(HomeSceneLayout\.bagNameMinimumScale\)/);
  assert.match(carousel, /HomeBagScore\.text/);
  assert.match(carousel, /\.padding\(\.leading, layout\.leadingMargin\)\s*\.frame\(width: layout\.width, height: layout\.height, alignment: \.topLeading\)/);
  // A scaled-to-fill (or oversized) image overflows its frame and takes touches unless told not to (the crema
  // texture took every touch above the bottom bar): every art use is a decorative image with no hit-testing.
  const theme = masked('ios/Cupmark/Theme/Theme.swift');
  for (const view of ['MarbleBackground', 'TitlePillArt']) {
    const body = theme.slice(theme.indexOf(`struct ${view}:`), theme.indexOf('\n}\n', theme.indexOf(`struct ${view}:`)));
    assert.match(body, /\.allowsHitTesting\(false\)/, `${view} takes no touches`);
  }
  // The pill's icon is drawn by `ThemeIcon`, which takes no touches itself (M14-T42).
  assert.match(theme, /ThemeIcon\(source, family: \.control\(\.pill\)\)/, 'the title pill label draws its icon through ThemeIcon');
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
  const themeSource = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/Theme.swift'), 'utf8');
  assert.match(themeSource, /Image\(decorative: Theme\.Art\.marble\)/);
  // The pills are cut by a capsule clip from one scale of the art's straight middle, never stretched unevenly.
  assert.match(themeSource, /\.clipShape\(Capsule\(\)\)/);
  assert.match(themeSource, /\.minimumScaleFactor\(TitlePillMetrics\.minimumScaleFactor\)/);
  assert.match(themeSource, /\.lineLimit\(TitlePillMetrics\.lineLimit\)/);
});

// ---- The mockup look on the other screens (M2-T56a) ----

test('the restyled screens use the shared blocks: no second copy of a style, no bare ContentUnavailableView', () => {
  const read = (file) => readFileSync(join(repoRoot, 'ios/Cupmark', file), 'utf8');
  for (const file of ['Configuration/NotConfiguredView.swift', 'Auth/SignInAgainView.swift', 'Scanner/ScannerScreen.swift', 'Lookup/LookupScreen.swift', 'BeanEntry/BeanEntryScreen.swift']) {
    assert.doesNotMatch(read(file), /ContentUnavailableView/, `${file}: a state is a ThemeMessageCard`);
  }
  assert.doesNotMatch(read('RootView.swift'), /ContentUnavailableView/);
  // The describe screen's two top cards have no header since M2-T117 (BeanEntryScreen, LabelPhotoSection).
  for (const file of ['Lookup/OpenFoodFactsViews.swift', 'Lookup/BeanDetailView.swift', 'LabelPhoto/LabelPhotoUploadSection.swift']) {
    // The bag screens' groups are CollapsibleFormSections since M2-T110 (a one-line header with a chevron).
    assert.match(read(file), /Theme(Bean)?FormHeader\(title:|CollapsibleFormSection\(title:/, `${file}: section headers use the header style`);
  }
  for (const file of ['Auth/SignInView.swift', 'Onboarding/OnboardingScreen.swift']) {
    assert.match(read(file), /\.marbleScreen\(\)/, `${file} is on the marble`);
    // The sign-in header is the handwritten name (M14-T51), checked below; onboarding keeps the bean badge.
    assert.match(read(file), file === 'Auth/SignInView.swift' ? /BrandSignatureView\(height: 56/ : /ThemeBeanBadge\(\)/, `${file} has its glyph header`);
  }
  // The bean glyph and the pill icons are pictures: decorative, no touches.
  const blocks = read('Theme/ThemeBlocks.swift').split('\n');
  blocks.forEach((line, index) => {
    if (!/Image\(decorative:/.test(line)) return;
    assert.match(blocks.slice(index, index + 14).join('\n'), /\.allowsHitTesting\(false\)/, `ThemeBlocks.swift:${index + 1}`);
  });
  // Nothing typed in the new blocks.
  assert.doesNotMatch(blocks.join('\n'), /TextField|TextEditor|SecureField|searchable/);
});

// ---- The mockup look: bag screen, brew form, rating and brew list (M2-T56b) ----

test('the bag screen, brew form, rating and brew list use the shared blocks and are on the marble (M2-T79)', () => {
  const read = (file) => readFileSync(join(repoRoot, 'ios/Cupmark', file), 'utf8');
  const averages = read('Statistics/CoffeeAveragesSection.swift');
  assert.match(averages, /ThemeChipFlow\(/, 'the method switcher is a row of chips');
  assert.match(averages, /ThemeChipButton\(/);
  assert.doesNotMatch(averages, /pickerStyle\(\.menu\)/, 'no menu picker any more');
  assert.match(read('Shelf/ShelfEntryInformationSection.swift'), /daysSinceRoast/, 'the information of a bag has the days since roast (M2-T118)');
  const form = read('Brew/BrewFormScreen.swift');
  assert.doesNotMatch(form, /header:|ThemeBeanFormHeader|ThemeFormHeader|ThemeSectionHeader/, 'the brew form has no section headers (M2-T119)');
  assert.match(form, /startSection\s+methodSection[\s\S]*amountsSection[\s\S]*grindSection[\s\S]*waterSection[\s\S]*timerSection[\s\S]*milkSection\s*\}\s*recipeSection\s+savePillSection/, 'the order of a brew (M2-T119)');
  assert.match(form, /\.buttonStyle\(\.titlePill\(\.amber\)\)/, 'Save is a pill');
  // The brew form is the drawer, the wood of its sheet, not the marble (M14-T69, ADR 0032 addendum 2026-12-13).
  assert.match(form, /\.drawerScreen\(\)/);
  assert.match(read('Rating/RatingScreen.swift'), /rating-header-score/, 'the score header card');
  assert.match(read('Rating/RatingScreen.swift'), /\.marbleScreen\(\)/);
  const list = read('Brew/BrewListScreen.swift');
  assert.match(list, /\.cardRow\(\)/, 'a card per brew');
  assert.match(list, /\.marbleScreen\(\)/);
  assert.match(list, /brew-list-delete-confirm/, 'the delete confirmation of M2-T57 stays');
  assert.match(read('Shelf/ShelfEntryEditorScreen.swift'), /\.marbleScreen\(\)/);
  // Nothing typed and no second copy of the chip or header style in these screens.
  for (const file of ['Statistics/CoffeeAveragesSection.swift', 'Brew/BrewFormScreen.swift', 'Brew/BrewTimerRow.swift', 'Rating/RatingScreen.swift', 'Brew/BrewListScreen.swift', 'Shelf/ShelfEntryEditorScreen.swift', 'BrewPhoto/BrewPhotosSection.swift']) {
    assert.doesNotMatch(read(file), /TextField|TextEditor|SecureField|searchable/, file);
  }
});

test('layout rules at accessibility text sizes: the summary card stacks and wraps, a bean keeps 44 points (M2-T56b, M2-T140; static, the hosting test would be fragile)', () => {
  const read = (file) => readFileSync(join(repoRoot, 'ios/Cupmark', file), 'utf8');
  const averages = read('Statistics/CoffeeAveragesSection.swift');
  const summary = averages.slice(averages.indexOf('struct CoffeeSummaryRow'), averages.indexOf('struct CoffeeAverageRowView'));
  assert.match(summary, /fixedSize\(horizontal: false, vertical: true\)/, 'the texts wrap instead of clipping');
  assert.match(summary, /\.minimumTapTarget\(\)/, 'the overall button keeps 44 points');
  // M2-T118: the action row stacks at the accessibility sizes and its captions do not clip.
  const header = read('Shelf/BagHeader.swift');
  assert.match(header, /isAccessibilitySize\s*\n?\s*\? AnyLayout\(VStackLayout\(spacing: 8\)\)/, 'the buttons stack');
  // M2-T130: one size for the whole row, never a caption shrinking on its own.
  assert.match(header, /\.font\(\.system\(size: captionSize, weight: \.semibold\)\)/, 'every caption has the row\'s size');
  assert.match(header, /\.environment\(\\\.bagCaptionSize, size\)/, 'the row sets it');
  // The name of the bag shrinks to two lines (M14-T75); the captions of the action row never shrink by themselves.
  assert.doesNotMatch(header.slice(header.indexOf('struct BagActionTile')), /minimumScaleFactor/, 'no caption shrinks by itself');
  // M2-T140: the rating's scores are rows of beans; each bean is a 44-point target and the row keeps that width.
  const rating = read('Rating/RatingScreen.swift');
  assert.match(rating, /RatingBeanRow\(/);
  const control = read('Rating/BeanRatingControl.swift');
  assert.match(control, /static let beanTarget: CGFloat = 44/, 'a bean is a 44-point target');
  assert.match(control, /\.frame\(width: Self\.beanTarget, height: Self\.beanTarget\)/, 'every bean has the target');
  assert.match(control, /\.frame\(width: rowWidth, height: Self\.beanTarget\)/, 'the row keeps its width at every text size');
});

test('the chip and the glyph header blocks: decorative pictures without touches, a chip target of 44 points', () => {
  const blocks = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeBlocks.swift'), 'utf8');
  assert.match(blocks, /struct ThemeBeanFormHeader/);
  assert.match(blocks, /chipMinimumHeight: CGFloat = 44/);
  assert.match(blocks, /static let chipLineLimit = 2/);
  assert.match(blocks, /\.accessibilityAddTraits\(isSelected \? \.isSelected : \[\]\)/, 'the chosen chip is the selected trait, not colour alone');
});

// ---- Review notes of PR #148 (M2-T56b) ----

test('pushed screens without a bar of their own title say .inline (the root no longer sets it for them)', () => {
  const read = (file) => readFileSync(join(repoRoot, 'ios/Cupmark', file), 'utf8');
  for (const file of ['Settings/SettingsScreen.swift', 'Statistics/StatisticsScreen.swift', 'Export/ExportScreen.swift', 'AccountDeletion/AccountDeletionScreen.swift', 'RootView.swift']) {
    assert.match(read(file), /\.navigationTitle\([^\n]*\)\s*\n\s*\.navigationBarTitleDisplayMode\(\.inline\)/, `${file}: the title is followed by .inline`);
  }
});

test('the carousel arrows keep their outline inside the frame (strokeBorder, never stroke)', () => {
  const source = readFileSync(join(repoRoot, 'ios/Cupmark/Home/HomeCarouselView.swift'), 'utf8');
  assert.match(source, /Circle\(\)\.strokeBorder\(Theme\.accent, lineWidth: HomeSceneLayout\.arrowOutline\)/);
  assert.doesNotMatch(source, /Circle\(\)\.stroke\(/);
});

// ---- The mockup look: recipes, gallery, viewer, statistics, settings, sync issues (M2-T56c) ----

const T56C_IDENTIFIERS = {
  'Brew/RecipeViews.swift': ['recipe-list', 'recipe-row', 'brew-repeat-last'],
  'Brew/StartingPointViews.swift': ['starting-point-group', 'starting-point-row', 'starting-point-copy', 'starting-point-kept', 'starting-point-\\('],
  'Brew/RecipeDetail.swift': ['recipe-detail-values', 'recipe-detail-brew', 'recipe-detail-not-found'],
  'BrewPhoto/BrewPhotoGalleryScreen.swift': [
    'gallery-empty', 'gallery-empty-filtered', 'gallery-count', 'gallery-filter-clear', 'gallery-method-filter', 'gallery-bag-filter',
    'gallery-method-any', 'gallery-bag-any', 'gallery-bag-option', 'gallery-photo', 'gallery-method-option-',
  ],
  'BrewPhoto/BrewPhotoViewerScreen.swift': [
    'gallery-viewer-photo', 'gallery-viewer-not-found', 'viewer-delete-confirm', 'viewer-link-brew', 'viewer-link-bag', 'viewer-link-recipe',
    'viewer-delete', 'viewer-delete-failed', 'viewer-detail-',
  ],
  'Statistics/StatisticsScreen.swift': [
    'statistics', 'statistics-brews-total', 'statistics-week', 'statistics-method-below', 'statistics-method-picker', 'statistics-method-option',
    'statistics-note', 'statistics-best-method', 'statistics-best-bean', 'statistics-buy-again',
  ],
  'Settings/SettingsScreen.swift': [
    'settings', 'settings-consent', 'settings-photo-backup', 'settings-export', 'settings-sign-out', 'settings-delete-account',
    'settings-remove-local-data',
  ],
  'Export/ExportScreen.swift': ['export-start', 'export-share', 'export-done', 'export-failure'],
  'AccountDeletion/AccountDeletionScreen.swift': [
    'account-deletion', 'account-deletion-continue', 'account-deletion-confirm', 'account-deletion-progress', 'account-deletion-retry',
    'account-deletion-sign-in-again', 'account-deletion-delete-this-account', 'account-deletion-sign-out-instead',
  ],
  'Shelf/SyncIssuesScreen.swift': ['sync-issues-error', 'sync-issue-retry', 'sync-issue-discard', 'sync-issue-dismiss'],
  'Lookup/PendingBeanConfirmation.swift': ['pending-beans-close', 'pending-beans-skip'],
};

test('every accessibility identifier of the M2-T56c screens is still in its source (a restyle moves a control, it never renames one)', () => {
  for (const [file, identifiers] of Object.entries(T56C_IDENTIFIERS)) {
    const source = readFileSync(join(repoRoot, 'ios/Cupmark', file), 'utf8');
    for (const identifier of identifiers) {
      const prefix = identifier.endsWith('-') || identifier.endsWith('\\(');
      assert.ok(source.includes(prefix ? `"${identifier}` : `"${identifier}"`), `${file} lost the identifier ${identifier}`);
    }
  }
});

test('the gallery and the viewer stay value routes; the gallery is on the marble with chips and rounded tiles (M2-T56c)', () => {
  const read = (file) => readFileSync(join(repoRoot, 'ios/Cupmark', file), 'utf8');
  const gallery = read('BrewPhoto/BrewPhotoGalleryScreen.swift');
  assert.match(gallery, /struct BrewPhotoGalleryRoute: Hashable \{\}/);
  assert.match(gallery, /NavigationLink\(value: BrewPhotoRoute\(photoLocalID: item\.id\)\)/, 'the cells are value links');
  assert.doesNotMatch(gallery.replace(/^\s*\/\/.*$/gm, ''), /navigationDestination/, 'a screen pushed by isPresented cannot push value links');
  assert.match(gallery, /\.marbleScreen\(\)/, 'the marble behind the grid');
  assert.match(gallery, /ThemeChipFlow\(/, 'the filters are chips');
  assert.match(gallery, /\.themeChip\(/, 'a filter menu is a Surface chip');
  assert.match(gallery, /ThemeChipButton\(/, 'Clear is a chip');
  assert.match(gallery, /isAccessibilitySize \{\s*return \[GridItem\(\.flexible\(\)/, 'one column at accessibility sizes');
  assert.match(gallery, /GridItem\(\.adaptive\(minimum: cellMinimum\)/, 'adaptive columns otherwise');
  assert.match(gallery, /\.shadow\(/, 'the tiles have a shadow');
  assert.match(gallery, /\.contentShape\(shape\)/, 'a tile has an explicit hit shape');
  assert.doesNotMatch(gallery, /ContentUnavailableView/, 'a state is a card on the marble');
  assert.doesNotMatch(gallery, /URLSession|apiClient|APIClient/, 'the tiles stay device-only');
  assert.match(read('BrewPhoto/BrewPhotoGalleryLayout.swift'), /static func columnCount\(/);
  const viewer = read('BrewPhoto/BrewPhotoViewerScreen.swift');
  for (const route of ['BrewRatingRoute', 'ShelfEntryRoute', 'BrewRecipeRoute']) {
    assert.match(viewer, new RegExp(`NavigationLink\\(value: ${route}\\(`), `the viewer's ${route} link is a value link`);
  }
  assert.match(viewer, /Button\(role: \.destructive\) \{\s*model\.requestDelete\(\)/, 'delete stays a destructive button');
  assert.match(viewer, /viewer-delete-confirm/);
  assert.match(viewer, /\.cardRow\(\)/, 'details and links are cards');
});

test('recipes, statistics, settings and sync issues use the shared blocks (M2-T56c)', () => {
  const read = (file) => readFileSync(join(repoRoot, 'ios/Cupmark', file), 'utf8');
  assert.match(read('Brew/RecipeDetail.swift'), /\.buttonStyle\(\.titlePill\(\.amber\)\)/, 'Brew from this recipe is a pill');
  assert.match(read('Brew/RecipeDetail.swift'), /\.themePillRow\(\)/);
  assert.match(read('Brew/StartingPointViews.swift'), /\.buttonStyle\(\.titlePill\(\.dark\)\)/, 'Copy is a pill');
  for (const file of ['Brew/RecipeViews.swift', 'Brew/StartingPointViews.swift', 'Statistics/StatisticsScreen.swift', 'Settings/SettingsScreen.swift', 'Export/ExportScreen.swift', 'AccountDeletion/AccountDeletionScreen.swift', 'Shelf/SyncIssuesScreen.swift']) {
    const source = read(file);
    assert.match(source, /\.cardRow\(\)/, `${file}: cards`);
    assert.match(source, /\.marbleScreen\(\)/, `${file}: is on the marble (M2-T79)`);
  }
  // Settings has no section headings since M2-T122 (its own test below).
  for (const file of ['Statistics/StatisticsScreen.swift', 'AccountDeletion/AccountDeletionScreen.swift', 'Brew/RecipeViews.swift']) {
    assert.match(read(file), /Theme(Bean)?FormHeader\(title:/, `${file}: headers use the shared style`);
  }
  const stats = read('Statistics/StatisticsScreen.swift');
  assert.match(stats, /hasEnoughRatedBrews/, 'the 5-rater/threshold rule is still applied');
  const settings = read('Settings/SettingsScreen.swift');
  assert.doesNotMatch(settings, /statisticsSection|StatisticsRoute/, 'Statistics left Settings (M14-T20)');
  const gallery = read('BrewPhoto/BrewPhotoGalleryScreen.swift');
  const label = gallery.slice(gallery.indexOf('private func filterLabel'), gallery.indexOf('private var grid'));
  assert.doesNotMatch(label, /lineLimit|minimumScaleFactor/, 'the filter value is user data: it wraps, never truncates');
  assert.match(label, /isAccessibilitySize\s*\?\s*AnyLayout\(VStackLayout/, 'the name is above the value at accessibility sizes');
  assert.match(settings, /\.foregroundStyle\(\.red\)/, 'account deletion keeps the system red');
  assert.match(settings, /Button\(role: \.destructive\)/, 'local data removal stays destructive');
  const sync = read('Shelf/SyncIssuesScreen.swift');
  assert.match(sync, /ThemePillLabel\(kind: \.amber, title: L10n\.syncIssuesRetry\)/);
  assert.match(sync, /Button\(role: \.destructive\) \{\s*pendingDiscard = item/, 'Discard keeps its role and its confirmation');
  assert.doesNotMatch(read('Lookup/PendingBeanConfirmation.swift'), /ContentUnavailableView|regularMaterial/, 'the pending beans states are cards');
  // Pushed screens say .inline (the root has no bar).
  for (const file of ['BrewPhoto/BrewPhotoGalleryScreen.swift', 'BrewPhoto/BrewPhotoViewerScreen.swift', 'Brew/RecipeViews.swift', 'Brew/StartingPointViews.swift', 'Brew/RecipeDetail.swift', 'Shelf/SyncIssuesScreen.swift', 'Lookup/PendingBeanConfirmation.swift']) {
    assert.match(read(file), /\.navigationBarTitleDisplayMode\(\.inline\)/, `${file}: .inline`);
  }
  for (const file of Object.keys(T56C_IDENTIFIERS)) {
    assert.doesNotMatch(read(file), /TextField|TextEditor|SecureField|searchable/, file);
  }
});

// ---- Title screen art (M2-T58) ----

const ART_SETS = {
  TitleMarble: ['title-marble.jpg', 860, 1864],
  TitleShelfBack: ['title-shelf-back.png', 1200, 60],
  TitleShelfFront: ['title-shelf-front.png', 1200, 50],
  TitleBagKraft: ['title-bag-kraft.png', 250, 340],
  TitleBagBlack: ['title-bag-black.png', 250, 340],
  TitleBagCream: ['title-bag-cream.png', 250, 340],
  TitleBagShadow: ['title-bag-shadow.png', 340, 70],
  TitlePillDark: ['title-pill-dark.png', 700, 180],
  TitlePillAmber: ['title-pill-amber.png', 700, 180],
  BrandAppBean: ['icon-app-bean.png', 256, 256],
  BrandSignature: ['brand-signature.png', 852, 324],
};
const ART_BUDGET_BYTES = 1.5 * 1024 * 1024;

function imageSize(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { type: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i += 1; continue; }
      const marker = bytes[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: 'jpeg', width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) };
      }
      i += 2 + bytes.readUInt16BE(i + 2);
    }
  }
  return null;
}

test('the app is locked to dark: Info.plist style and the root colour scheme (M2-T72)', () => {
  const plist = readFileSync(join(repoRoot, 'ios/Config/Info.plist'), 'utf8');
  assert.match(plist, /<key>UIUserInterfaceStyle<\/key>\s*<string>Dark<\/string>/);
  for (const file of ['ios/Cupmark/CupmarkApp.swift', 'ios/Cupmark/UITestSupport/UITestRootView.swift']) {
    assert.match(readFileSync(join(repoRoot, file), 'utf8'), /\.preferredColorScheme\(\.dark\)/, file);
  }
  assert.ok(existsSync(join(repoRoot, 'docs/decisions/0040-the-app-is-always-dark.md')));
});

test('every title screen art image set has its Contents.json, its file and the expected size', () => {
  const catalogue = join(repoRoot, 'ios/Cupmark/Assets.xcassets');
  for (const [name, [file, width, height]] of Object.entries(ART_SETS)) {
    const directory = join(catalogue, `${name}.imageset`);
    const contents = JSON.parse(readFileSync(join(directory, 'Contents.json'), 'utf8'));
    assert.deepEqual(contents.images, [{ filename: file, idiom: 'universal' }], `${name}: one universal image`);
    assert.deepEqual(readdirSync(directory).sort(), ['Contents.json', file].sort(), `${name}: nothing else in the set`);
    const size = imageSize(readFileSync(join(directory, file)));
    assert.ok(size, `${name}: a PNG or JPEG`);
    assert.equal(size.type, file.endsWith('.jpg') ? 'jpeg' : 'png', `${name}: format`);
    assert.deepEqual([size.width, size.height], [width, height], `${name}: pixel size`);
  }
  // The bags share one size, so the layout can swap them.
  const bags = ['TitleBagKraft', 'TitleBagBlack', 'TitleBagCream'].map((name) => ART_SETS[name].slice(1).join('x'));
  assert.equal(new Set(bags).size, 1);
  // The Swift names list matches this list (ThemeArt.swift, checked by ThemeArtTests on a Mac).
  const swift = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeArt.swift'), 'utf8');
  // M14-T43: the `Icon*` sets are SVG templates (checked by "every Icon image set holds one SVG"); the coffeeDB file
  // (3x only) is not a 256 px single image and is checked on its own.
  const swiftNames = [...swift.matchAll(/(?:static let \w+|case \w+) = "((?:Title|Icon|Brand)\w+)"/g)]
    .map((m) => m[1])
    .filter((name) => !name.startsWith('Icon') && name !== 'BrandCoffeeDBMarkWhite')
    .sort();
  assert.deepEqual(swiftNames, Object.keys(ART_SETS).sort());
  // M2-T59 replaced the multiplied cream marble and the crema texture.
  assert.ok(!existsSync(join(catalogue, 'Marble.imageset')));
  assert.ok(!existsSync(join(catalogue, 'Crema.imageset')));
});

test('the 50 nearby roast photos exist as image sets NearbyRoast01 to NearbyRoast50 (M2-T89)', () => {
  const catalogue = join(repoRoot, 'ios/Cupmark/Assets.xcassets');
  // The photos are made apart from the code; this test fails until they are merged (the names are fixed: index 0 is NearbyRoast01).
  for (let number = 1; number <= 50; number += 1) {
    const name = `NearbyRoast${String(number).padStart(2, '0')}`;
    const directory = join(catalogue, `${name}.imageset`);
    assert.ok(existsSync(directory), `${name}.imageset is missing`);
    const contents = JSON.parse(readFileSync(join(directory, 'Contents.json'), 'utf8'));
    assert.equal(contents.images.length, 1, `${name}: one image`);
    assert.ok(contents.images[0].filename, `${name}: names its file`);
    assert.ok(existsSync(join(directory, contents.images[0].filename)), `${name}: the file is there`);
  }
  // The Swift side builds the names the same way.
  const swift = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeArt.swift'), 'utf8');
  assert.ok(swift.includes('"NearbyRoast%02d"') && swift.includes('nearbyRoastCount = 50'));
});

test('the title screen art stays within 1.5 MB and no file name suggests embedded text', () => {
  const catalogue = join(repoRoot, 'ios/Cupmark/Assets.xcassets');
  let total = 0;
  for (const name of Object.keys(ART_SETS)) {
    for (const file of readdirSync(join(catalogue, `${name}.imageset`))) {
      total += statSync(join(catalogue, `${name}.imageset`, file)).size;
      // BrandSignature is the owner-approved handwritten name itself (ADR 0096): its picture is the name, by design.
      if (name !== 'BrandSignature') {
        assert.doesNotMatch(file, /text|label|logo|caption|word|font|typo|letter|brand|name/i, `${name}/${file}: file name suggests text in the picture`);
      }
    }
  }
  console.log(`title screen art: ${total} bytes (${(total / 1024).toFixed(0)} KB) of ${(ART_BUDGET_BYTES / 1024).toFixed(0)} KB`);
  assert.ok(total <= ART_BUDGET_BYTES, `art is ${total} bytes`);
  assert.ok(existsSync(join(repoRoot, 'docs/design/title-screen-art-preview.png')));
});

test('the art README states the rights and the open licence check, and scripts/art holds no key', () => {
  const readme = readFileSync(join(repoRoot, 'art/title-screen/README.md'), 'utf8');
  for (const model of ['fal-ai/flux-pro/kontext', 'fal-ai/flux/dev', 'fal-ai/imageutils/rembg']) {
    assert.ok(readme.includes(model), model);
  }
  // 2026-11-29: the owner stated the art allows commercial use; the project did not verify the terms.
  assert.match(readme, /owner stated on 2026-11-29/, 'records the owner statement');
  assert.match(readme, /NOT\s+verified the commercial-use terms/, 'states that the project did not verify the terms');
  assert.match(readme, /No real person is\s+depicted/);
  assert.match(readme, /no image contains text/);
  assert.doesNotMatch(readme, /free to use|royalty-free|fully licensed|cleared for/i, 'claims no rights');
  const questions = readFileSync(join(repoRoot, 'docs/07-open-questions.md'), 'utf8');
  assert.match(questions, /\| D17 \|[^\n]*\*\*Answered 2026-11-29 \(owner statement\)/);

  const directory = join(repoRoot, 'scripts/art');
  const files = readdirSync(directory);
  for (const expected of ['README.md', 'fal.mjs', 'run.sh', 'rembg.sh', 'layers.py', 'pills.py', 'icons.py', 'sheet.py', 'post.py', 'catalogue.py']) {
    assert.ok(files.includes(expected), expected);
  }
  assert.match(readFileSync(join(directory, 'README.md'), 'utf8'), /NODE_USE_ENV_PROXY=1/);
  assert.match(readFileSync(join(directory, 'README.md'), 'utf8'), /sync_mode/);
  // recursive: scripts/art/tutorials/ (M10-T3) holds the tutorial picture script, its prompts and fixtures
  const allFiles = readdirSync(directory, { recursive: true }).filter((f) => statSync(join(directory, f)).isFile());
  for (const file of allFiles) {
    const text = readFileSync(join(directory, file), 'utf8');
    // picture names (tutorial_<method>_<step>, M10-T3) are long snake_case words, not tokens
    assert.doesNotMatch(text.replace(/tutorial_[a-z0-9_]+/g, ''), /[A-Za-z0-9+=_:-]{40,}/, `${file}: a long token`);
    assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, `${file}: a key-like id`);
    assert.doesNotMatch(text, /authorization['"]?\s*[:=]\s*['"`]?[A-Za-z0-9_-]{8,}/i, `${file}: an Authorization header with a value`);
    assert.doesNotMatch(text, /\/tmp\/|\/home\//, `${file}: an absolute path`);
  }
});

// ---- The marble behind every screen (M2-T79, ADR 0042) ----

// Files that hold a screen (a View a user sees as a whole) and do not call `marbleScreen()`
// themselves, each with the recorded reason. A new screen file must be listed in SCREEN_STRUCTS (and call
// `marbleScreen()` itself; a `ThemeMessageCard` branch does not count) or be added here with a reason.
const MARBLE_EXEMPT = {
  'Scanner/ScannerScreen.swift': 'the camera is full screen; its states are ThemeMessageCards',
  'Auth/AuthGate.swift': 'a transient spinner while the sign-in is restored; it briefly shows the system background, SignInView is on the marble',
  'Lookup/PendingBeanConfirmation.swift': 'wraps screens that carry the marble (the entry form and ThemeMessageCard)',
  'UITestSupport/UITestRootView.swift': 'test support, not a screen',
  'Shelf/ShelfBagRowView.swift': 'one bag row of a list (title screen and All bags), not a screen; its lists carry the marble',
  'Brew/BrewSheet.swift': 'a sheet that wraps the brew form, which is on the marble',
  'Home/HomeCarouselView.swift': 'a part of the title screen (ShelfScreen is on the marble)',
  'Home/HomeViews.swift': 'parts of the title screen (ShelfScreen is on the marble)',
  'Shelf/AddToShelf.swift': 'a bottom bar over a marble screen',
  'Shelf/ExploreSection.swift': 'rows of the title screen (ShelfScreen is on the marble), not a screen; its links lead to screens that carry the marble (M7-T85)',
  'Shelf/ShelfEntryInformationSection.swift': 'a section of the bag screen (ShelfEntryEditorScreen is on the marble) with the link to the last brew (M2-T130)',
};

const MARBLE_PLAIN_MODIFIERS = /\.(formBackground|listBackground|screenBackground)\(\)/;
// Only a real call counts as the marble; a ThemeMessageCard fallback inside a screen does not. `drawerScreen()` is the
// brew drawer's background (M14-T69, ADR 0032 addendum 2026-12-13): the wood of the drawer's sheet, in place of the marble.
const MARBLE_CALL = /\.(marbleScreen|marbleBackground|drawerScreen)\(\)/;
// A file that looks like a screen: a body with a navigation stack, a link or a navigation title.
const SCREEN_FILE_MARKERS = /NavigationStack|NavigationLink|\.navigationTitle\(/;
const DECLARATION_START = /^(?=(?:@\w+(?:\([^)]*\))?\s+|(?:private|fileprivate|public|internal|final)\s+)*(?:struct|enum|extension|class|protocol) \w+)/m;

// Every screen view (file -> struct names) that must call marbleScreen() or marbleBackground() itself.
const SCREEN_STRUCTS = {
  // M10-T5: the tutorial sheet of the brew form, on the marble as the form is.
  'Tutorials/TutorialScreen.swift': ['TutorialScreen'],
  // M2-T139: the UI-test screen of the bean rating control, on the marble as the rating will be.
  'UITestSupport/UITestBeanRatingScreen.swift': ['UITestBeanRatingScreen'],
  // M2-T124: the welcome sheet over the title screen.
  'Welcome/WelcomeScreen.swift': ['WelcomeScreen'],
  // M14-T20: the list of every bag, pushed from the title screen's "All bags" row.
  'Shelf/AllBagsScreen.swift': ['AllBagsScreen'],
  // M7-T136: the "What's new" screen, in a sheet and from Settings.
  'WhatsNew/WhatsNewScreen.swift': ['WhatsNewScreen'],
  // M14-T15: the number sheet of the brew form, a sheet on the marble.
  'Brew/BrewNumberSheet.swift': ['BrewNumberSheet'],
  'AccountDeletion/AccountDeletionScreen.swift': ['AccountDeletionScreen', 'AccountDeletionProgressView'],
  'Auth/SignInView.swift': ['SignInView'],
  'BeanEntry/BeanEntryScreen.swift': ['BeanEntryScreen'],
  'BeanEntry/PickListViews.swift': ['IndexedPickList'],
  'Brew/BrewBagChoiceScreen.swift': ['BrewBagChoiceScreen'],
  // M14-T68: the wheel of the countdown's target, a sheet over the brew drawer on the marble, as the number sheet is.
  'Brew/BrewCountdownSheet.swift': ['BrewCountdownSheet'],
  'Brew/BrewFormScreen.swift': ['BrewFormScreen'],
  'Brew/BrewListScreen.swift': ['BrewListScreen'],
  'Brew/RecipeDetail.swift': ['RecipeDetailScreen'],
  'BagName/BagNameSheet.swift': ['BagNameSheet'],
  // M14-T34: the Brew Shot's checklist of the recent brews, a sheet over the title screen.
  'Home/CupShotSelectionSheet.swift': ['CupShotSelectionSheet'],
  'Brew/RecipeViews.swift': ['RecipeListScreen'],
  'Brew/StartingPointViews.swift': ['StartingPointGroupScreen', 'StartingPointScreen'],
  'BrewPhoto/BrewPhotoGalleryScreen.swift': ['BrewPhotoGalleryScreen'],
  'BrewPhoto/BrewPhotoViewerScreen.swift': ['BrewPhotoViewerScreen'],
  // M4-T25: Explore and its bean page.
  'Explore/ExploreScreen.swift': ['ExploreScreen'],
  'Explore/ExploreBeanScreen.swift': ['ExploreBeanScreen'],
  'Export/ExportScreen.swift': ['ExportScreen'],
  'Feedback/FeedbackScreen.swift': ['FeedbackScreen'],
  'Lookup/BeanDetailView.swift': ['BeanDetailView'],
  'Lookup/LookupScreen.swift': ['LookupScreen'],
  'Lookup/OpenFoodFactsViews.swift': ['OpenFoodFactsConfirmView'],
  'Onboarding/OnboardingScreen.swift': ['OnboardingScreen'],
  'Rating/FlavourNoteLists.swift': ['FlavourCategoryList', 'FlavourNoteList'],
  'Rating/RatingScreen.swift': ['RatingScreen'],
  'Notes/NoteEditor.swift': ['NoteEditor'],
  'Subscription/PaywallSheet.swift': ['PaywallSheet'],
  'Notes/PlaceSheet.swift': ['PlaceSheet'],
  'RootView.swift': ['RootView'],
  // M7-T27: the pick flow of a bag without a barcode (countries, roasters, coffees) and its confirm screen.
  'Catalogue/CataloguePickScreens.swift': ['RoasterCountryListScreen', 'RoasterListScreen', 'CatalogueCoffeeListScreen'],
  'Nearby/RoastersNearMeScreen.swift': ['RoastersNearMeScreen'],
  'Catalogue/CatalogueCoffeeConfirmScreen.swift': ['CatalogueCoffeeConfirmScreen'],
  // M7-T86: a roaster's page in Browse roasters.
  'Catalogue/CatalogueBrowse.swift': ['CatalogueRoasterPageScreen'],
  'Catalogue/CatalogueCoffeePageScreen.swift': ['CatalogueCoffeePageScreen'],
  'Settings/SettingsScreen.swift': ['SettingsScreen'],
  'Settings/SourcesScreen.swift': ['SourcesScreen'],
  // M9-T5: Settings > Brewing methods.
  'Settings/BrewMethodsScreen.swift': ['BrewMethodsScreen'],
  'Settings/TestData/TestDataScreen.swift': ['TestDataScreen'],
  'Shelf/ShelfEntryEditorScreen.swift': ['ShelfEntryEditorScreen'],
  'Shelf/ShelfScreen.swift': ['ShelfScreen'],
  'Shelf/SyncIssuesScreen.swift': ['SyncIssuesScreen'],
  'Statistics/StatisticsScreen.swift': ['StatisticsScreen'],
  // M12-T24: "My coffee year", pushed from Statistics, on the marble as Statistics is.
  'Statistics/CoffeeYearScreen.swift': ['CoffeeYearScreen'],
};

/** Source with the comments dropped, so a marble call that is only written in a comment does not count. */
export function stripSwiftComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/\s.*$/gm, '');
}

/**
 * The modifier chain around each marble call of a screen view: the lines at the same indent as the
 * call that start with `.`, with the deeper lines under them. Stops at a `}` or any other line at the
 * chain's indent or less. Returns the blocks of the `.background` modifiers in it.
 */
export function marbleChainBackgrounds(part) {
  const lines = part.split('\n');
  const blocks = [];
  lines.forEach((line, index) => {
    if (!/^\s*\.(marbleScreen|marbleBackground)\(\)/.test(line)) return;
    const indent = line.length - line.trimStart().length;
    const indentOf = (l) => l.length - l.trimStart().length;
    let start = index;
    // Walking up: a `}` at the chain's indent belongs to the chain when the line that opened it is a modifier
    // (`.background {`), and ends it when it closes the view (`List {`).
    const opener = (closeIndex) => {
      for (let k = closeIndex - 1; k >= 0; k -= 1) {
        if (lines[k].trim() !== '' && indentOf(lines[k]) === indent) return k;
      }
      return -1;
    };
    while (start > 0) {
      const above = lines[start - 1];
      if (above.trim() === '' || indentOf(above) > indent || (indentOf(above) === indent && above.trimStart().startsWith('.'))) {
        start -= 1;
      } else if (indentOf(above) === indent && /^\s*\}/.test(above) && opener(start - 1) >= 0 && lines[opener(start - 1)].trimStart().startsWith('.')) {
        start -= 1;
      } else {
        break;
      }
    }
    let end = index;
    while (end + 1 < lines.length && (lines[end + 1].trim() === '' || indentOf(lines[end + 1]) > indent || (indentOf(lines[end + 1]) === indent && lines[end + 1].trimStart().startsWith('.')))) end += 1;
    for (let i = start; i <= end; i += 1) {
      if (indentOf(lines[i]) !== indent || !/^\s*\.background\b/.test(lines[i])) continue;
      let j = i + 1;
      while (j <= end && (lines[j].trim() === '' || indentOf(lines[j]) > indent)) j += 1;
      blocks.push(lines.slice(i, j).join('\n'));
    }
  });
  return blocks;
}

/** The `.scrollContentBackground(.visible)` lines of the same chain. */
function marbleChainVisibleScroll(part) {
  return /\.scrollContentBackground\(\s*\.visible\s*\)/.test(part);
}

/** The problems of a set of sources (path relative to ios/Cupmark -> text), as printable lines. */
export function marbleProblems(sources, screens, exempt) {
  const problems = [];
  for (const [rel, raw] of Object.entries(sources)) {
    if (rel.startsWith('Theme/')) continue;
    const source = stripSwiftComments(raw);
    if (MARBLE_PLAIN_MODIFIERS.test(source)) problems.push(`${rel}: a removed plain background modifier; use marbleScreen() (ADR 0042)`);
    if (screens[rel]) {
      const parts = source.split(DECLARATION_START);
      for (const name of screens[rel]) {
        const part = parts.find((candidate) => new RegExp(`^(?:@\\w+(?:\\([^)]*\\))?\\s+|(?:private|fileprivate|public|internal|final)\\s+)*struct ${name}\\b`).test(candidate));
        if (!part) {
          problems.push(`${rel}: screen ${name} not found; update SCREEN_STRUCTS`);
          continue;
        }
        if (!MARBLE_CALL.test(part)) problems.push(`${rel}: ${name} has no marbleScreen() or marbleBackground() (a ThemeMessageCard does not count)`);
        for (const block of marbleChainBackgrounds(part)) {
          problems.push(`${rel}: ${name} has a background modifier in front of the marble (${block.split('\n')[0].trim()}); use marbleScreen() (ADR 0042)`);
        }
        if (marbleChainVisibleScroll(part)) problems.push(`${rel}: ${name} shows the system scroll background (.scrollContentBackground(.visible))`);
      }
    } else if (!exempt[rel] && /\bvar body\b/.test(source) && SCREEN_FILE_MARKERS.test(source)) {
      problems.push(`${rel}: looks like a screen (a body with navigation) but is in neither SCREEN_STRUCTS nor MARBLE_EXEMPT; add it with the marble or a reason`);
    }
  }
  return problems;
}

function iosCupmarkSources() {
  const root = join(repoRoot, 'ios/Cupmark');
  const out = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.swift')) out[full.slice(root.length + 1)] = readFileSync(full, 'utf8');
    }
  };
  walk(root);
  return out;
}

test('every screen file is on the marble or has a recorded reason (M2-T79)', () => {
  const sources = iosCupmarkSources();
  assert.ok(Object.keys(SCREEN_STRUCTS).length >= 20);
  // The shelf loading spinner (ShelfScreen's wrapper) and the AuthGate restoring spinner briefly show the system background.
  assert.deepEqual(marbleProblems(sources, SCREEN_STRUCTS, MARBLE_EXEMPT), []);
  for (const rel of [...Object.keys(MARBLE_EXEMPT), ...Object.keys(SCREEN_STRUCTS)]) {
    assert.ok(rel in sources, `${rel}: listed file no longer exists; remove it`);
  }
});

test('the marble guard fails on real screens that lose the marble or gain a plain background (M2-T79)', () => {
  const sources = iosCupmarkSources();
  const sourcesWith = (rel, text) => ({ [rel]: text });
  const only = (rel) => ({ [rel]: SCREEN_STRUCTS[rel] });
  // Unmodified real files pass.
  for (const rel of ['Export/ExportScreen.swift', 'BrewPhoto/BrewPhotoGalleryScreen.swift', 'Auth/SignInView.swift', 'AccountDeletion/AccountDeletionScreen.swift']) {
    assert.deepEqual(marbleProblems(sourcesWith(rel, sources[rel]), only(rel), {}), [], rel);
  }
  // A removed marble fails, even where a ThemeMessageCard stays in the file (the gallery) and for ScrollView screens.
  for (const rel of ['BrewPhoto/BrewPhotoGalleryScreen.swift', 'Auth/SignInView.swift', 'Onboarding/OnboardingScreen.swift', 'RootView.swift']) {
    const stripped = sources[rel].replace(/\.marbleScreen\(\)/g, '');
    const problems = marbleProblems(sourcesWith(rel, stripped), only(rel), {});
    assert.ok(problems.some((p) => p.includes('has no marbleScreen()')), `${rel}: ${problems.join('; ')}`);
  }
  const accountDeletion = sources['AccountDeletion/AccountDeletionScreen.swift'];
  const progressStripped = accountDeletion.replace(/(struct AccountDeletionProgressView[\s\S]*?)\.marbleScreen\(\)/, '$1');
  assert.ok(marbleProblems(sourcesWith('AccountDeletion/AccountDeletionScreen.swift', progressStripped), only('AccountDeletion/AccountDeletionScreen.swift'), {}).some((p) => p.includes('AccountDeletionProgressView')));
  // A marble only in a comment fails.
  const commented = sources['Export/ExportScreen.swift'].replace(/^(\s*)\.marbleScreen\(\)$/m, '$1// .marbleScreen()');
  assert.ok(marbleProblems(sourcesWith('Export/ExportScreen.swift', commented), only('Export/ExportScreen.swift'), {}).length >= 1);
  // Plain backgrounds in front of the marble fail, in every form.
  const rel = 'Export/ExportScreen.swift';
  const line = /^(\s*)\.marbleScreen\(\)$/m.exec(sources[rel]);
  const indent = line[1];
  const before = (insert) => sources[rel].replace(line[0], `${insert}\n${line[0]}`);
  for (const insert of [
    `${indent}.background {\n${indent}    Theme.listBackground.ignoresSafeArea()\n${indent}}`,
    `${indent}.background(Theme.surface, ignoresSafeAreaEdges: .all)`,
    `${indent}.background(Color.black)`,
    `${indent}.background(.white)`,
    `${indent}.background(.background)`,
    `${indent}.scrollContentBackground(.visible)`,
  ]) {
    assert.equal(marbleProblems(sourcesWith(rel, before(insert)), only(rel), {}).length, 1, insert);
  }
  assert.ok(marbleProblems(sourcesWith(rel, sources[rel].replace(line[0], `${indent}.listBackground()`)), only(rel), {}).length >= 1, 'a removed modifier');
  // A struct with attributes is still found; a missing one is reported.
  const attributed = sources[rel].replace(/^struct (\w+)/m, '@MainActor struct $1').replace(line[0], '');
  assert.ok(marbleProblems(sourcesWith(rel, attributed), only(rel), {}).some((p) => p.includes('has no marbleScreen()')));
  assert.ok(marbleProblems(sourcesWith(rel, sources[rel].replace('struct ExportScreen', 'struct Other')), only(rel), {}).some((p) => p.includes('not found')));
  // A new screen file in neither list fails with a message to add it.
  const fresh = 'import SwiftUI\nstruct NewScreen: View {\n    var body: some View {\n        List { Text("x") }\n            .navigationTitle("x")\n    }\n}\n';
  assert.ok(marbleProblems({ 'New/NewScreen.swift': fresh }, {}, {}).some((p) => p.includes('add it')));
  assert.deepEqual(marbleProblems({ 'New/NewScreen.swift': fresh }, {}, { 'New/NewScreen.swift': 'reason' }), []);
});

test('section headers and footers carry cream text on a plate, never TextSecondary on the bare marble (M2-T79)', () => {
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

// ---- The title screen's iconography and brown on the account-side and entry screens (M2-T79b) ----

test('Settings, Statistics, Export, deletion, sync issues, onboarding and sign in use the art icons and pills, not system buttons (M2-T79b)', () => {
  const sources = iosCupmarkSources();
  const files = [
    'Settings/SettingsScreen.swift',
    'Statistics/StatisticsScreen.swift',
    'Export/ExportScreen.swift',
    'AccountDeletion/AccountDeletionScreen.swift',
    'Shelf/SyncIssuesScreen.swift',
    'Onboarding/OnboardingScreen.swift',
    'Auth/SignInView.swift',
  ];
  for (const rel of files) {
    assert.ok(sources[rel], `${rel}: file not found`);
    const source = stripSwiftComments(sources[rel]);
    assert.doesNotMatch(source, /\.buttonStyle\(\s*\.(bordered|borderedProminent|borderless|plain)\s*\)/, `${rel}: a system button style; use .titlePill`);
    // Settings keeps the destructive row's system red (M2-T56c, asserted above).
    if (rel !== 'Settings/SettingsScreen.swift') assert.doesNotMatch(source, /\.foregroundStyle\(\s*\.(red|primary|secondary)\s*\)/, `${rel}: a system colour; use the Theme tokens`);
  }
  // The art icons that replaced SF Symbols (the set's gaps stay SF Symbols and are listed in the backlog).
  // M2-T122: Settings has no header with the gear any more (M2-T81 put it there); the navigation title names the screen.
  assert.match(sources['Statistics/StatisticsScreen.swift'], /icon: Theme\.Icon\.statistics/);
  assert.match(sources['AccountDeletion/AccountDeletionScreen.swift'], /Theme\.Icon\.bean/);
  assert.match(sources['AccountDeletion/AccountDeletionScreen.swift'], /Theme\.Icon\.cupShot/);
  assert.match(sources['Onboarding/OnboardingScreen.swift'], /Theme\.Icon\.cupShot/);
  assert.match(sources['Auth/SignInView.swift'], /BrandSignatureView\(height: 56, maximum: 84, relativeTo: \.largeTitle\)/, 'sign in: the handwritten name above the card (M14-T51)');
  assert.doesNotMatch(sources['Auth/SignInView.swift'], /Text\(L10n\.appTitle\)/, 'sign in: the name is not typed (M14-T51)');
  assert.match(sources['Export/ExportScreen.swift'], /ThemeBeanFormHeader\(title: L10n\.exportTitle/, 'export: a header with text on the first section (M2-T81)');
  // The pills of the deletion progress screen and the skip button of onboarding.
  assert.equal((sources['AccountDeletion/AccountDeletionScreen.swift'].match(/\.buttonStyle\(\.titlePill\(/g) ?? []).length, 6);
  assert.match(sources['Onboarding/OnboardingScreen.swift'], /ThemePillLabel\(kind: \.dark, title: L10n\.onboardingSkip\)/);
  // The art icons exist in the catalogue.
  for (const name of ['IconSettings', 'IconStatistics', 'IconBean', 'IconCupShot']) {
    assert.ok(readFileSync(join(repoRoot, 'ios/Cupmark/Assets.xcassets', `${name}.imageset`, 'Contents.json'), 'utf8').includes('filename'), name);
  }
  // A bean badge is never inside a card (amber on the plate over a cream `Surface` is 3.2:1). Reliable by simple
  // structure only for the progress screen: its badge comes before the `.themeCard()` of the card and the card
  // chain does not contain it. Limit: the guard does not parse nesting in the other files, which put the badge
  // as a row of the List, outside any section.
  const progress = sources['AccountDeletion/AccountDeletionScreen.swift'];
  const progressPart = progress.slice(progress.indexOf('struct AccountDeletionProgressView'));
  const cardAt = progressPart.indexOf('.themeCard()');
  const badgeAt = progressPart.indexOf('ThemeBeanBadge()');
  assert.ok(badgeAt >= 0 && cardAt > badgeAt, 'the progress screen badge comes before the card');
  assert.match(progressPart.slice(badgeAt, cardAt), /VStack\(spacing: 20\) \{/, 'the card content starts after the badge');
  assert.doesNotMatch(progressPart.slice(progressPart.indexOf('VStack(spacing: 20) {'), cardAt), /ThemeBeanBadge/, 'no badge inside the card');
  // M2-T81: a lone badge row looked like a button, so it is gone from every list and form: only sign in, onboarding and the
  // deletion progress screen keep the badge, above a title (the progress screen's is asserted above).
  for (const [rel, source] of Object.entries(sources)) {
    if (['Auth/SignInView.swift', 'Onboarding/OnboardingScreen.swift', 'AccountDeletion/AccountDeletionScreen.swift', 'Theme/ThemeBlocks.swift'].includes(rel)) continue;
    assert.doesNotMatch(stripSwiftComments(source), /ThemeBeanBadge\(/, `${rel}: no lone badge row (it looks like a button); use a header with text`);
  }
});

// ---- The title screen's iconography and brown on the brew-side screens (M2-T79c) ----

test('the brew-side screens use the art icons, pills and brown tokens, not system buttons or colours (M2-T79c)', () => {
  const sources = iosCupmarkSources();
  const files = [
    'Shelf/ShelfEntryEditorScreen.swift',
    'Statistics/CoffeeAveragesSection.swift',
    'Brew/BrewFormScreen.swift',
    'Brew/BrewTimerRow.swift',
    'Brew/BrewBagChoiceScreen.swift',
    'Brew/BrewListScreen.swift',
    'Brew/RecipeViews.swift',
    'Brew/StartingPointViews.swift',
    'Brew/RecipeDetail.swift',
    'Rating/RatingScreen.swift',
    'Rating/FlavourNoteLists.swift',
    'BrewPhoto/BrewPhotoGalleryScreen.swift',
    'BrewPhoto/BrewPhotoViewerScreen.swift',
    'BeanEntry/BeanEntryScreen.swift',
    'BeanEntry/PickListViews.swift',
    'Lookup/LookupScreen.swift',
    'Lookup/BeanDetailView.swift',
    'Lookup/OpenFoodFactsViews.swift',
    'Scanner/ScannerScreen.swift',
    'Shelf/AddToShelf.swift',
  ];
  for (const rel of files) {
    assert.ok(sources[rel], `${rel}: file not found`);
    const source = stripSwiftComments(sources[rel]);
    assert.doesNotMatch(source, /\.buttonStyle\(\s*\.(bordered|borderedProminent|prominent)\s*\)/, `${rel}: a system or flat button style; use .titlePill`);
    assert.doesNotMatch(source, /\.(tint|foregroundStyle)\(\s*\.(primary|secondary|red|white|black)\s*\)/, `${rel}: a system colour; use the Theme tokens (the destructive role keeps the system red)`);
    assert.doesNotMatch(source, /Material\(|\.regularMaterial\s*,\s*in:/, `${rel}: a material card; use themeCard()`);
  }
  // The art icons that replaced SF Symbols (the set's gaps stay SF Symbols and are listed in the backlog).
  const expectIcon = (rel, pattern) => assert.match(sources[rel], pattern, `${rel}: ${pattern}`);
  // M2-T118: Add Brew is the filled button of the bag screen's action row.
  expectIcon('Shelf/ShelfEntryEditorScreen.swift', /BagActionTile\(icon: \.art\(Theme\.Icon\.addBrew\), title: L10n\.shelfEntryActionBrew, isPrimary: true\)/);
  expectIcon('Statistics/CoffeeAveragesSection.swift', /icon: Theme\.Icon\.statistics/);
  expectIcon('BrewPhoto/BrewPhotoGalleryScreen.swift', /ThemeMessageCard\(icon: Theme\.Icon\.gallery/);
  expectIcon('BrewPhoto/BrewPhotoViewerScreen.swift', /ThemeIcon\(\.art\(icon\), family: \.row\)/);
  expectIcon('Scanner/ScannerScreen.swift', /ThemeMessageCard\(icon: Theme\.Icon\.scan/);
  expectIcon('Lookup/LookupScreen.swift', /\.art\(Theme\.Icon\.bean\)/);
  expectIcon('Shelf/AddToShelf.swift', /ThemePillLabel\(kind: \.amber, icon: Theme\.Icon\.bean/);
  // M2-T81: no lone badge row on the bean, brew and recipe screens (it looked like a button); their sections have headers with text.
  for (const rel of ['BeanEntry/BeanEntryScreen.swift', 'Lookup/BeanDetailView.swift', 'Brew/BrewListScreen.swift', 'Brew/RecipeViews.swift']) {
    assert.doesNotMatch(sources[rel], /ThemeBeanBadge\(/, `${rel}: no lone badge row`);
  }
  // Pills for the main actions: the timer's three (start and stop are the same slot), the rating's "use last", the camera bar.
  const timer = sources['Brew/BrewTimerRow.swift'];
  assert.equal((timer.match(/\.buttonStyle\(\.titlePill\(/g) ?? []).length, 3, 'start, stop and reset are title pills');
  for (const icon of ['reset', 'stop', 'play']) assert.match(timer, new RegExp(`icon: Theme\\.Icon\\.${icon}`), `the timer pill uses ${icon} (M2-T80)`);
  expectIcon('Rating/RatingScreen.swift', /ThemePillLabel\(kind: \.dark, systemImage: "arrow\.uturn\.backward", title: lastRatingTitle\)/);
  // M14-T9: the pills' colours come from ScannerEntries (unit-tested there); the describe pill keeps its list icon.
  expectIcon('Scanner/ScannerScreen.swift', /ThemePillLabel\(kind: kind, icon: Theme\.Icon\.list/);
  // Headers carry the bean glyph on the brew-side form screens. Limit: the guard asks for at least one
  // ThemeBeanFormHeader per file, and for the files whose header sections are all bean headers, the count of
  // plain ThemeFormHeader left must be zero; it does not match each Section to its header.
  for (const rel of ['Rating/RatingScreen.swift', 'Lookup/OpenFoodFactsViews.swift', 'Brew/RecipeViews.swift', 'Brew/StartingPointViews.swift']) {
    expectIcon(rel, /ThemeBeanFormHeader\(title:/);
  }
  for (const rel of ['Rating/RatingScreen.swift', 'Lookup/OpenFoodFactsViews.swift']) {
    const plain = (sources[rel].match(/[^n]ThemeFormHeader\(title:/g) ?? []).length;
    const bean = (sources[rel].match(/ThemeBeanFormHeader\(title:/g) ?? []).length;
    // Plain headers that remain are named: the rating has none left except those of the sections kept plain on purpose.
    // M2-T101: the dates and bag headers moved to Shelf/ShelfEntryBagFields.swift, so the bag screen keeps fewer of its own.
    // M2-T110: the picks, dates and bag groups of the confirm screen are CollapsibleFormSections, two bean headers remain there.
    assert.ok(bean >= (rel === 'Lookup/OpenFoodFactsViews.swift' ? 2 : 3) && plain === 0, `${rel}: ${bean} bean headers, ${plain} plain`);
  }
  // The segmented controls (intensity, buy again, roast level) get the espresso and amber colours from one place.
  const controls = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeControls.swift'), 'utf8');
  assert.match(controls, /selectedSegmentTintColor = named\("AccentColor"/);
  assert.match(controls, /\[\.foregroundColor: named\("OnAccent", fallback: onAccent\)\], for: \.selected/);
  assert.match(controls, /\[\.foregroundColor: named\("TextPrimary", fallback: textPrimary\)\], for: \.normal/);
  // M2-T81: the appearance is set once after launch from the root view, not in App.init (UIKit has not started there).
  const appSource = stripSwiftComments(readFileSync(join(repoRoot, 'ios/Cupmark/CupmarkApp.swift'), 'utf8'));
  assert.match(appSource, /Theme\.applyControlAppearanceOnce\(\)/);
  assert.doesNotMatch(appSource.slice(appSource.indexOf('init() {'), appSource.indexOf('var body: some Scene')), /applyControlAppearance/, 'not in App.init');
  for (const [rel, source] of Object.entries(sources)) {
    if (/\.pickerStyle\(\.segmented\)/.test(stripSwiftComments(source))) {
      // M7-T105: the near-me distance switch; the amber selected segment was checked on the simulator (the appearance is global).
      assert.ok(['Rating/RatingScreen.swift', 'BeanEntry/PickListViews.swift', 'Nearby/RoastersNearMeScreen.swift'].includes(rel), `${rel}: a segmented control outside the screens the appearance was checked for`);
    }
  }
  // Every toggle is tinted with the accent.
  for (const rel of ['Brew/BrewFormScreen.swift', 'Shelf/ShelfEntryEditorScreen.swift']) {
    const toggles = (sources[rel].match(/Toggle\(isOn:/g) ?? []).length;
    const tinted = (sources[rel].match(/\.tint\(Theme\.accent\)/g) ?? []).length;
    assert.ok(tinted >= toggles, `${rel}: ${toggles} toggles, ${tinted} tinted`);
  }
  // The art icons exist in the catalogue.
  for (const name of ['IconAddBrew', 'IconCupShot', 'IconGallery', 'IconScan', 'IconBean', 'IconStatistics']) {
    assert.ok(readFileSync(join(repoRoot, 'ios/Cupmark/Assets.xcassets', `${name}.imageset`, 'Contents.json'), 'utf8').includes('filename'), name);
  }
});

test('the bag screen sets the bag as primary through the move path of the scene (M2-T78, ADR 0041, M2-T178)', () => {
  const raw = readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfEntryEditorScreen.swift'), 'utf8');
  const screen = lexSwift(raw).masked;
  assert.doesNotMatch(screen, /orderSection/, 'the group Order in shelf is gone from the bag screen');
  assert.doesNotMatch(raw, /shelf-entry-move-up|shelf-entry-move-down|form-order/, 'its buttons are gone');
  assert.match(raw, /identifier: "shelf-entry-make-primary"|accessibilityIdentifier\("shelf-entry-make-primary"\)/);
  assert.match(screen, /if model\.canMakePrimary \{/, 'a current bag that is not first, with another current bag');
  assert.match(screen, /swipeClock\.allowsTap/, 'the tap does not end a swipe');
  assert.match(screen, /model\.makePrimary\(\)/);
  const model = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfEntryEditorModel.swift'), 'utf8')).masked;
  assert.match(model, /store\.moveShelfEntry\(entryID, to: 0\)/, 'the same write as the shelf\'s Set as primary');
  assert.match(model, /ShelfOrder\.place\(of: entryID/, 'the same rule as the tiles');
  const carousel = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Home/HomeCarouselView.swift'), 'utf8')).masked;
  assert.match(carousel, /ShelfOrder\.place\(of: id/, 'the tiles use the shared rule');
  assert.doesNotMatch(carousel, /\.contextMenu\b/, 'no long-press menu on the tiles: unreliable next to the drag (ADR 0041)');
  assert.match(carousel, /struct ShelfTileButtonStyle: PrimitiveButtonStyle/, 'only a real tap triggers a tile');
  assert.doesNotMatch(carousel, /onLongPressGesture|LongPressGesture/, 'the long press is gone (M2-T123)');
  assert.doesNotMatch(carousel, /\bMenu\s*[({]/, 'a Menu opens on touch down, so a swipe would open it (M2-T123)');
  // M14-T6 (ADR 0074 c): one tap opens the bag; the tap menu of M2-T123 is gone, and "Set as primary" stays an
  // accessibility action of the tile (and a button on the bag screen, above).
  assert.match(carousel, /tap \{ onOpen\(id\) \}/, 'a tap on a bag tile opens the bag');
  assert.doesNotMatch(carousel, /\.popover\(|menuIsPresented|presentationCompactAdaptation|HomeBagMenuItem|homeBagMore/, 'the tap menu is gone');
  assert.match(carousel, /\.accessibilityActions \{\s*ForEach\(HomeBagTileAction\.actions\(for: place\), id: \\\.self\)/, 'the tile keeps its accessibility actions');
  assert.match(carousel, /case \.makePrimary:\s*makePrimary\(id\)/, 'Set as primary is one of them');
  assert.match(carousel, /model\.makePrimary\(id, write: onMakeDefault\)/, 'through the same store path as before');
  assert.doesNotMatch(carousel, /sensoryFeedback/, 'the haptic is the helper\'s (M14-T7)');
  // M2-T170: the scene's swipe goes through ShelfPageSwipe. On iOS 17 a simultaneous SwiftUI drag; from iOS 18 a UIKit
  // pan that begins only when the finger moves clearly sideways, so a vertical drag, also a quick flick, scrolls the list.
  assert.match(carousel, /\.modifier\(ShelfPageSwipe\(\s*drag: pageSwipe,/, 'the list still scrolls from the scene');
  assert.match(carousel, /onBegan: \{ start in dragClock\.begin\(at: start\) \}/, 'a drag the pan began is the shelf\'s from its start');
  assert.doesNotMatch(carousel, /\.gesture\(|\.simultaneousGesture\(|highPriorityGesture/, 'the scene attaches no gesture of its own past ShelfPageSwipe');
  const swipe = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Home/ShelfPageSwipe.swift'), 'utf8')).masked;
  assert.match(swipe, /if #available\(iOS 18\.0, \*\) \{\s*content\.gesture\(ShelfSidewaysPan\([\s\S]*\} else \{\s*content\.simultaneousGesture\(drag\)\s*\}/, 'iOS 18 the pan, iOS 17 the simultaneous drag');
  assert.doesNotMatch(swipe, /highPriorityGesture/, 'nothing takes the touch from the list');
  assert.match(swipe, /func gestureRecognizerShouldBegin[\s\S]*return HomeShelfSwipe\.panBegins\(velocity:/, 'the pan begins only by the horizontal-dominance rule');
  assert.match(swipe, /case \.began:[\s\S]*onBegan\(start\)[\s\S]*case \.changed:/, 'the pan\'s start decides the drag is the shelf\'s');
  const rules = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Home/HomeShelfGestures.swift'), 'utf8')).masked;
  assert.match(rules, /static func panBegins\([\s\S]*?sideways >= horizontalDominance \* upright/, 'the same 1.5 to 1 rule as isHorizontal');
  assert.match(carousel, /DragGesture\(minimumDistance: HomeShelfSwipe\.minimumDragDistance, coordinateSpace: \.global\)/);
  assert.match(carousel, /HomeShelfSwipe\.step\(\s*across:/);
  assert.match(carousel, /move \{ model\.goNext\(\) \}[\s\S]*move \{ model\.goPrevious\(\) \}/, 'the animation of the arrows');
  assert.match(carousel, /\.updating\(\$isTouching\)/, 'a cancelled drag is noticed (M2-T143)');
  assert.match(carousel, /guard !reduceMotion else \{\s*return\s*\}[\s\S]*HomeShelfSwipe\.followed\(/, 'with Reduce Motion the row does not follow the finger');
  assert.doesNotMatch(carousel, /ScrollView|scrollPosition|scrollTargetBehavior/, 'no scroll view (M2-T85)');
  // M14-T63: the row is clipped to the scene's width, and a little above and below it for the bags' glow (BagGlowReachClip).
  assert.match(carousel, /\.clipShape\(BagGlowReachClip\(\)\)/, 'the tiles are a row clipped to the scene (and its glow reach)');
  assert.match(carousel, /\.accessibilityHidden\(!isActive\)/, 'tiles of another page are hidden from VoiceOver');
  assert.match(carousel, /\.opacity\(isBuilt \? 1 : 0\)\s*\.allowsHitTesting\(isActive\)/, 'at rest tiles of another page are invisible and take no touch (M2-T107)');
  assert.match(carousel, /if isBuilt \{\s*tile\(item\)/, 'only the pages of the slide are built (M2-T131)');
  assert.match(carousel, /\.offset\(x: direction \* CGFloat\(slide\.offsetPage\) \* layout\.pageStride/, 'the row moves by pages a scene width apart (M2-T131)');
  assert.match(carousel, /isEnabled: model\.canGoPrevious/);
  assert.match(carousel, /isEnabled: model\.canGoNext/);
  assert.match(carousel, /model\.tilesPerPage = /, 'a page is three tiles (HomeSceneLayout.tilesPerPage)');
  assert.match(carousel, /\}\s*\.fixedSize\(horizontal: true, vertical: false\)\s*\.animation\(reduceMotion/, 'the row of tiles is as wide as all its tiles (M2-T107)');
  assert.match(carousel, /\.frame\(width: layout\.bagWidth, height: layout\.bagHeight\)\s*\.background\(alignment: \.topLeading\)/, 'a tile has a fixed outer frame (M2-T107)');
  assert.match(carousel, /model\.pageCount/, 'the page value counts pages');
  assert.match(carousel, /model\.makePrimary\(id, write: onMakeDefault\)/, 'the menu makes the bag the primary one and shows the first page (M2-T153)');
  assert.match(carousel, /let onOpen: \(UUID\) -> Void/, 'the tile is a button that opens the bag through the root path');
  assert.doesNotMatch(carousel, /NavigationLink/, 'a link would open the bag without the menu');
  assert.equal((carousel.match(/DragGesture/g) ?? []).length, 1, 'one drag, for paging only');
  assert.doesNotMatch(carousel, /\.sequenced\(|onDrop/, 'no sorting by gesture (M2-T85)');
  assert.doesNotMatch(carousel, /\.draggable\b|\.dropDestination\b|NSItemProvider/, 'no system drag session: a List row became the drag source (M2-T78)');
  assert.ok(!existsSync(join(repoRoot, 'ios/Cupmark/Home/BagReorder.swift')), 'the drag arithmetic is gone');
  // M14-T6: the four accessibility actions are one list (`HomeBagTileAction`), with their titles there.
  for (const key of ['homeBagOpen', 'homeBagMakeDefault', 'homeBagMoveUp', 'homeBagMoveDown']) {
    assert.match(rules, new RegExp(`L10n\\.${key}\\b`), `${key} is the title of an accessibility action`);
  }
  assert.match(rules, /static func actions\(for place: ShelfOrder\.Place\) -> \[HomeBagTileAction\]/, 'Open bag, Set as primary, Move up and Move down are accessibility actions');
  assert.match(carousel, /case \.open:\s*onOpen\(id\)\s*case \.makePrimary:\s*makePrimary\(id\)\s*case \.moveUp:\s*onMove\(id, -1\)\s*case \.moveDown:\s*onMove\(id, 1\)/, 'each action does what it did');
});

// ---- The function icons (M2-T80) ----

test('the function icons replace the SF Symbols the gap lists named, each icon is used, and the kept symbols are the listed ones (M2-T80)', () => {
  const sources = iosCupmarkSources();
  const all = Object.entries(sources).filter(([rel]) => !rel.startsWith('Theme/ThemeArt'));
  const swift = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeArt.swift'), 'utf8');
  const functionIcons = [...swift.matchAll(/^\s+case (\w+) = "Icon\w+"$/gm)].map((m) => m[1]);
  assert.equal(functionIcons.length, 30);
  for (const icon of functionIcons) {
    assert.ok(all.some(([, source]) => new RegExp(`(Theme\\.Icon\\.|\\.art\\(\\.|icon: \\.)${icon}\\b`).test(stripSwiftComments(source))), `${icon} is not used by any screen`);
  }
  // The replaced symbols are gone from the screens (they may stay where recorded: swipe actions, the system's photo and camera symbols).
  const replaced = ['exclamationmark.triangle', 'exclamationmark.icloud', 'icloud.slash', 'xmark.circle.fill', 'square.and.arrow.up', 'rectangle.portrait.and.arrow.right',
    'person.crop.circle.badge.xmark', 'lock', 'lock.iphone', 'person.3', 'star', 'star.fill', 'bookmark.fill', 'clock', 'clock.arrow.circlepath', 'hourglass', 'hand.raised',
    'play.fill', 'stop.fill', 'arrow.counterclockwise', 'list.bullet', 'checkmark.seal.fill'];
  for (const [rel, source] of all) {
    const code = stripSwiftComments(source);
    for (const name of replaced) {
      assert.doesNotMatch(code, new RegExp(`(systemName|systemImage): [^\\n]*"${name.replace(/\./g, '\\.')}"|\\.system\\("${name.replace(/\./g, '\\.')}"\\)`), `${rel}: the SF Symbol ${name} was replaced by an art icon`);
    }
  }
  // The symbols that stay, with the reason, are listed in docs/design/title-screen-look.md.
  const look = readFileSync(join(repoRoot, 'docs/design/title-screen-look.md'), 'utf8');
  assert.match(look, /Icons that stay system symbols \(M2-T80\)/);
  // The glyph is a template, decorative, without touches.
  const blocks = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeBlocks.swift'), 'utf8');
  const glyph = blocks.slice(blocks.indexOf('struct ThemeGlyph'));
  assert.match(glyph, /ThemeIcon\(\.art\(icon\), family: \.inline\(style\)\)/);
  const iconView = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeIcon.swift'), 'utf8');
  assert.match(iconView, /Image\(decorative: icon\.rawValue\)\s*\n\s*\.renderingMode\(\.template\)/);
  assert.match(iconView, /\.allowsHitTesting\(false\)/);
  assert.match(iconView, /\.accessibilityHidden\(true\)/);
});

// ---- The tint is explicit (M2-T81) ----

test('the app root sets the accent tint, and links, buttons and icons name their colour (M2-T81)', () => {
  const sources = iosCupmarkSources();
  // The root: `.tint(Theme.accent)` after the colour scheme, in the app and in the UI-test root.
  for (const rel of ['CupmarkApp.swift', 'UITestSupport/UITestRootView.swift']) {
    const source = stripSwiftComments(sources[rel] ?? readFileSync(join(repoRoot, 'ios/Cupmark', rel), 'utf8'));
    assert.match(source, /\.preferredColorScheme\(\.dark\)\s*\n\s*\.tint\(Theme\.accent\)/, `${rel}: the root has .tint(Theme.accent)`);
  }
  const summary = stripSwiftComments(sources['Brew/RecipeViews.swift']);
  const summaryView = summary.slice(summary.indexOf('struct BrewSummaryView'));
  assert.match(summaryView, /Text\(title\)\s*\n\s*\.font\(\.headline\)\s*\n\s*\.foregroundStyle\(Theme\.textPrimary\)/, 'the summary title is TextPrimary');
  assert.match(summaryView, /methodText\s*\n\s*\.font\([^\n]*\)\s*\n\s*\.foregroundStyle\(Theme\.textPrimary\)/, 'the method text is TextPrimary');
  // Best effort, by text: in the screens below, every `Label` inside a Button, NavigationLink or ShareLink, and every
  // `ThemeGlyph` or SF Symbol in a Label's icon, has a `.foregroundStyle`, `.accentText()`, `.secondaryText()` or `.tint(`
  // from its `icon:` closure to the three lines after the Label (a colour on the text alone does not count), or sits in a destructive
  // Button outside Settings, the deletion screens and Export, or in a Button with `.disabled(` after it (no fixed colour there, so it
  // dims). Limit: a text window, not a parse; any `.foregroundStyle` in that window counts, even one on a sibling; it does not
  // follow a Label built in a helper, and it cannot see an inherited style. These three Settings rows were already explicit in
  // the first M2-T81 commit; a Label without it fails here (the first version of the guard failed on the statistics row).
  const screens = [
    'Shelf/ShelfEntryEditorScreen.swift', 'Settings/SettingsScreen.swift', 'Export/ExportScreen.swift', 'Brew/RecipeViews.swift',
    'Brew/BrewFormScreen.swift', 'Rating/RatingScreen.swift', 'BrewPhoto/BrewPhotosSection.swift', 'LabelPhoto/LabelPhotoUploadSection.swift',
    'RootView.swift', 'AccountDeletion/AccountDeletionScreen.swift',
  ];
  const explicit = /\.foregroundStyle\(|ThemeIcon\(\.[a-z]+\([^)]*\), family: \.row|\.accentText\(\)|\.secondaryText\(\)|\.tint\(/;
  for (const rel of screens) {
    const lines = stripSwiftComments(sources[rel]).split('\n');
    lines.forEach((line, index) => {
      if (!/\bLabel \{/.test(line)) return;
      const before = lines.slice(Math.max(0, index - 6), index).join('\n');
      const strict = ['Settings/SettingsScreen.swift', 'AccountDeletion/AccountDeletionScreen.swift', 'Export/ExportScreen.swift'].includes(rel);
      const lastOpener = strict ? ['Label {'] : [...before.matchAll(/(Button\b[^\n]*|NavigationLink\b[^\n]*|ShareLink\b[^\n]*|PhotosPicker\b[^\n]*)\{/g)].pop();
      if (!lastOpener) return;
      // Settings, the deletion screens and Export: every Label, destructive or not (the destructive row names `.red`).
      if (!strict && /role: \.destructive/.test(lastOpener[0])) return;
      const indent = line.match(/^\s*/)[0].length;
      let end = index + 1;
      while (end < lines.length && !(lines[end].trim().startsWith('}') && lines[end].match(/^\s*/)[0].length <= indent && !lines[end].includes('icon:'))) end += 1;
      const whole = lines.slice(index, Math.min(lines.length, end + 4)).join('\n');
      // A button that can be disabled keeps the tint's dimmed look: no fixed colour on its label (M2-T81).
      if (!strict && /\.disabled\(/.test(lines.slice(end, end + 4).join('\n'))) {
        assert.doesNotMatch(whole, /\.foregroundStyle\(/, `${rel}:${index + 1}: a Label in a button that can be disabled has a fixed colour, which keeps it at full strength when disabled`);
        return;
      }
      // Only the icon's closure and what follows the Label count, not a colour on the Label's text.
      const iconAt = whole.indexOf('} icon:');
      const block = iconAt >= 0 ? whole.slice(iconAt) : whole;
      assert.match(block, explicit, `${rel}:${index + 1}: a Label in a button or link without an explicit foreground`);
    });
  }
  // Every DatePicker names the accent (its popover is blue otherwise), and the UIKit fallback is set.
  for (const [rel, source] of Object.entries(sources)) {
    const code = stripSwiftComments(source);
    const pickers = (code.match(/DatePicker\(/g) ?? []).length;
    if (pickers === 0) continue;
    const tinted = (code.match(/DatePicker\([\s\S]*?\n\s*\}\s*\n\s*\.tint\(Theme\.accent\)/g) ?? []).length;
    assert.equal(tinted, pickers, `${rel}: ${pickers} DatePickers, ${tinted} tinted`);
  }
  assert.match(readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeControls.swift'), 'utf8'), /UIDatePicker\.appearance\(\)\.tintColor = named\("AccentColor"/);
});

// ---- A calmer title screen (M2-T82) ----

test('the bag groups are collapsible, collapsed by default, and the notes stay visible (M2-T82; M14-T20 moved the bags to All bags)', () => {
  const sources = iosCupmarkSources();
  const shelf = stripSwiftComments(sources['Shelf/ShelfScreen.swift']);
  const allBags = stripSwiftComments(sources['Shelf/AllBagsScreen.swift']);
  const collapse = stripSwiftComments(sources['Shelf/SectionCollapse.swift']);
  // The pure state: collapsed when made, one toggle.
  // M2-T120: no initialiser that could start a group open is left (its one user went with M2-T117).
  assert.match(collapse, /struct SectionCollapse: Equatable \{\s*private\(set\) var isExpanded = false\s*\n\s*mutating func toggle\(\)/);
  // Per screen instance, never stored or synced.
  assert.match(allBags, /@State private var finishedGroup = SectionCollapse\(\)/);
  assert.doesNotMatch(collapse, /UserDefaults|AppStorage|SceneStorage/, 'the state is not stored');
  // The title screen lists no bags any more (M14-T20, ADR 0089): a row opens "All bags", where the current bags are cards.
  assert.doesNotMatch(shelf, /bagsGroup|finishedGroup|ForEach\(model\.currentRows\)/);
  assert.match(shelf, /shelf-all-bags/);
  // "Finished" is a sub-header (a lighter row, with the count) after the current bags; its cards are built only when open.
  assert.match(allBags, /FinishedSubheader\(count: model\.finishedRows\.count, isExpanded: finishedGroup\.isExpanded\)/);
  assert.match(collapse, /\.accessibilityIdentifier\("shelf-finished-header"\)/);
  assert.match(allBags, /if finishedGroup\.isExpanded \{\s*ForEach\(model\.finishedRows\)/);
  // The empty and error notes sit outside the groups.
  assert.match(allBags, /if model\.loadFailed \{\s*Section \{\s*Text\(L10n\.shelfStoreErrorTitle\)/);
  assert.match(allBags, /else if model\.rows\.isEmpty \{\s*Section \{\s*Text\(L10n\.shelfEmpty\)/);
  // The header: a 44 pt button, the chevron a template symbol with an explicit accent colour (no implicit tint), a value for VoiceOver.
  assert.match(collapse, /Image\(systemName: "chevron\.down"\)\s*\n\s*\.font\([^\n]*\)\s*\n\s*\.foregroundStyle\(Theme\.accent\)/);
  assert.match(collapse, /\.accessibilityHidden\(true\)/);
  assert.match(collapse, /\.minimumTapTarget\(\)/);
  assert.match(collapse, /\.accessibilityValue\(Text\(isExpanded \? L10n\.shelfSectionExpanded : L10n\.shelfSectionCollapsed\)\)/);
  // The names (catalogue values, en and de).
  const catalog = JSON.parse(readFileSync(join(repoRoot, 'ios/Cupmark/Localizable.xcstrings'), 'utf8')).strings;
  const value = (key, lang) => catalog[key].localizations[lang].stringUnit.value;
  assert.equal(value('home.photos.header', 'de'), 'Deine Brew Shots');
  assert.equal(value('home.photos.header', 'en'), 'Your Brew Shots');
  // M2-T86: one-line titles (two lines only when stacked), the finished header a size smaller, the photos header with the cup icon.
  const themeSrc = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/Theme.swift'), 'utf8');
  assert.match(themeSrc, /\.lineLimit\(singleLine && !stacked \? 1 : 2\)\s*\n\s*\.minimumScaleFactor\(0\.7\)[\s\S]*?\.layoutPriority\(singleLine \? 1 : 0\)[\s\S]*?\.layoutPriority\(singleLine \? -1 : 0\)/);
  assert.match(themeSrc, /singleLine: Bool = true, hidesTitleFromVoiceOver: Bool = false, cornerRadius: CGFloat = 22, @ViewBuilder/);
  assert.match(themeSrc, /singleLine: Bool = true, hidesTitleFromVoiceOver: Bool = false, cornerRadius: CGFloat = 22\) \{/);
  assert.match(readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/SectionCollapse.swift'), 'utf8'), /titleStyle: titleStyle, singleLine: true/);
  assert.match(themeSrc, /titleStyle: Font\.TextStyle = \.title2/);
  const homeViews = readFileSync(join(repoRoot, 'ios/Cupmark/Home/HomeViews.swift'), 'utf8');
  assert.doesNotMatch(homeViews, /Theme\.Icon\.gallery/);
  for (const [rel, source] of Object.entries(sources)) {
    assert.doesNotMatch(source, /Dein Regal"|Your shelf"|Letzte Fotos|Latest photos|Deine Tassen|Your cups/, `${rel}: an old section name`);
  }
  // The UI tests open the group before they look at the cards.
  const kit = readFileSync(join(repoRoot, 'ios/CupmarkUITests/UITestKit.swift'), 'utf8');
  assert.match(kit, /static func expandBags\(/);
  assert.match(kit, /static func expandFinished\(/);
});

test('the failed-write discard fetches the captured models between the rollback and the passes (M2-T83)', () => {
  // No CI job runs iOS 27, where a to-many read without this fetch stops the app (ADR 0025 Addendum M2-T83).
  const write = readFileSync(join(repoRoot, 'ios/Cupmark/Store/AccountStore+Write.swift'), 'utf8');
  const start = write.indexOf('func discardUnsavedChangesReporting()');
  const end = write.indexOf('struct RelationshipRepair', start);
  assert.ok(start >= 0 && end > start, 'discardUnsavedChangesReporting not found');
  const discard = write.slice(start, end);
  assert.match(discard, /context\.rollback\(\)\n\s*refetchAfterRollback\(captures\)\n[\s\S]*repairAfterRollback\(restores\)/);
  assert.match(write, /private func refetchAfterRollback\(_ captures: \[SavedValuesCapture\]\) \{\s*for capture in captures \{\s*_ = capture\.isFoundAgain\(self\)\s*\}\s*\}/);
});

test('no sync, networking, export or API source names a private note (M4-T19, ADR 0044)', () => {
  // The same check as PrivateNoteIsolationTests, so it also runs where no Mac is.
  const app = join(repoRoot, 'ios', 'Cupmark');
  const model = readFileSync(join(app, 'Store/PrivateNoteModel.swift'), 'utf8');
  assert.match(model, /final class PrivateNote\b/, 'the note model is where the check expects it');
  const files = ['Store/Outbox.swift', 'Store/SyncIssues.swift', 'Store/SyncState.swift', 'Store/StoredValues.swift'];
  for (const folder of ['Sync', 'Networking', 'Export', 'Generated']) {
    const swift = readdirSync(join(app, folder), { recursive: true }).filter((name) => String(name).endsWith('.swift'));
    assert.ok(swift.length > 0, `${folder} has Swift sources`);
    files.push(...swift.map((name) => join(folder, String(name))));
  }
  for (const rel of files) {
    assert.doesNotMatch(readFileSync(join(app, rel), 'utf8'), /private_?note/i, `${rel} names a private note`);
  }
  assert.doesNotMatch(readFileSync(join(repoRoot, 'contracts/openapi.yaml'), 'utf8'), /private_?note/i, 'the API has no note field');
});

test('a bag\'s own name and maker cannot reach the API client, the sync, the outbox or the export (M2-T128, ADR 0058)', () => {
  // The same check as BagTextIsolationTests, so it also runs where no Mac is.
  const app = join(repoRoot, 'ios', 'Cupmark');
  const own = /own_?(bag_?)?(name|maker|text)|bag_?(name|maker|text)|(name|maker)Input/i;
  const model = readFileSync(join(app, 'Store/BagTextModel.swift'), 'utf8');
  assert.match(model, /final class OwnBagText\b/, 'the model is where the check expects it');
  const files = ['Store/Outbox.swift', 'Store/SyncIssues.swift', 'Store/SyncState.swift', 'Store/StoredValues.swift', 'Shelf/ShelfEntryDraft.swift'];
  for (const folder of ['Sync', 'Networking', 'Export', 'Generated']) {
    const swift = readdirSync(join(app, folder), { recursive: true }).filter((name) => String(name).endsWith('.swift'));
    assert.ok(swift.length > 0, `${folder} has Swift sources`);
    files.push(...swift.map((name) => join(folder, String(name))));
  }
  for (const rel of files) {
    assert.doesNotMatch(readFileSync(join(app, rel), 'utf8'), own, `${rel} names a bag's own text`);
  }
  // And the input's own sources name nothing that sends or logs.
  for (const name of readdirSync(join(app, 'BagName'))) {
    const source = stripSwiftComments(readFileSync(join(app, 'BagName', name), 'utf8'));
    assert.doesNotMatch(source, /APIClient|apiClient|URLSession|URLRequest|Outbox|enqueue|markUpdated|Logger|print\(|UserDefaults/, `BagName/${name}`);
  }
  for (const spec of ['contracts/openapi.yaml', 'contracts/admin.openapi.yaml']) {
    assert.doesNotMatch(readFileSync(join(repoRoot, spec), 'utf8'), /own_(name|maker)|bag_(name|maker)/i, `${spec}: the API has no such field`);
  }
});

// M2-T113: on iOS 26 and 27 a `confirmationDialog` is a popover that DROPS its `role: .cancel` button (tapping outside
// cancels), so a confirmation of a deletion or another irreversible step is an `.alert`, which always shows Cancel; and
// every such alert has the explicit Cancel button.
test('every confirmation of a destructive step is an alert with an explicit Cancel button (M2-T113)', () => {
  const raw = (path) => readFileSync(join(repoRoot, path), 'utf8');
  const walk = (dir) => readdirSync(join(repoRoot, dir), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.swift') ? [`${dir}/${e.name}`] : []);
  let found = 0;
  for (const file of walk('ios/Cupmark')) {
    const text = raw(file);
    assert.doesNotMatch(
      text,
      /\.confirmationDialog\(/,
      `${file}: a confirmation is an .alert (a popover confirmation dialog has no Cancel button)`
    );
    const lines = text.split('\n');
    lines.forEach((line, index) => {
      if (!/\.alert\(/.test(line)) return;
      found += 1;
      const body = lines.slice(index, index + 14).join('\n');
      assert.match(body, /Button\(L10n\.commonCancel, role: \.cancel\)/, `${file}:${index + 1}: the alert has an explicit Cancel`);
    });
  }
  assert.ok(found >= 10, `the audit found ${found} alerts`);
});

// ---- Icon right of the glyph, Settings without headings (M2-T120, M2-T122) ----

test('a header puts the info icon to the right of its glyph, in both shared header components (M2-T120)', () => {
  const sources = iosCupmarkSources();
  const blocks = stripSwiftComments(sources['Theme/ThemeBlocks.swift']);
  const bean = blocks.slice(blocks.indexOf('struct ThemeBeanFormHeader'), blocks.indexOf('struct ThemeRowIcon'));
  const glyphAt = bean.indexOf('ThemeIcon(.art(icon), family: .plate(.disc))');
  const infoAt = bean.indexOf('HeaderInfoButton(');
  assert.ok(glyphAt >= 0 && infoAt > glyphAt, 'bean header: glyph, then info icon');
  assert.match(bean, /HStack\(spacing: 12\) \{[\s\S]*HeaderInfoButton\(/, 'one row, also when the header stacks');
  const collapsible = stripSwiftComments(sources['Shelf/SectionCollapse.swift']);
  const artAt = collapsible.indexOf('ThemeIcon(.art(icon), family: .plate(.disc))');
  const slotAt = collapsible.indexOf('.anchorPreference(key: InfoSlotKey.self');
  const chevronAt = collapsible.indexOf('Image(systemName: "chevron.down")');
  assert.ok(artAt >= 0 && slotAt > artAt && chevronAt > slotAt, 'collapsible header: art, info icon, chevron');
});

test('Settings has exactly four headed groups from SettingsLayout and every info icon is at the end of a row (M2-T122, M14-T22)', () => {
  const sources = iosCupmarkSources();
  for (const rel of ['Settings/SettingsScreen.swift', 'Subscription/SubscriptionSettingsSection.swift']) {
    const source = stripSwiftComments(sources[rel]);
    assert.doesNotMatch(source, /\bSection\(\s*L10n|HeaderInfoButton|InfoButton\(/, `${rel}: no heading of its own, no loose icon`);
  }
  // M14-T22: the four headings come from one list, never typed per screen; the headers carry no info icon.
  const settings = stripSwiftComments(sources['Settings/SettingsScreen.swift']);
  assert.match(settings, /ForEach\(SettingsLayout\.groups, id: \\\.self\)/);
  assert.equal((settings.match(/ThemeFormHeader\(/g) ?? []).length, 1, 'one header, made from the group');
  const layout = stripSwiftComments(sources['Settings/SettingsLayout.swift']);
  for (const id of ['settings-heading-your-data', 'settings-heading-privacy', 'settings-heading-subscription', 'settings-heading-about']) {
    assert.ok(layout.includes(`"${id}"`), id);
  }
  // Consent, nearby, photo backup, notes, delete account, other accounts' data; the subscription has its own file.
  assert.equal((settings.match(/RowWithInfo\(/g) ?? []).length, 6);
  assert.equal((stripSwiftComments(sources['Subscription/SubscriptionSettingsSection.swift']).match(/RowWithInfo\(/g) ?? []).length, 1);
  const catalog = JSON.parse(readFileSync(join(repoRoot, 'ios/Cupmark/Localizable.xcstrings'), 'utf8'));
  const state = catalog.strings['settings.subscription.state'].localizations;
  assert.equal(state.de.stringUnit.value, 'Abo-Status');
  assert.equal(state.en.stringUnit.value, 'Subscription Status');
  // `.borderless` is only the hit area of a button beside the icon, named once in the component's file.
  for (const [rel, source] of Object.entries(sources)) {
    if (rel === 'Theme/InfoButton.swift') continue;
    // M14-T12: a bag row of "Your bags" holds a link and the Repeat icon button, which needs its own tap too.
    if (rel === 'Shelf/ShelfBagRowView.swift') {
      assert.equal((source.match(/\.ownTapInSharedRow\(\)/g) ?? []).length, 1, `${rel}: only the Repeat button`);
      continue;
    }
    if (/\.ownTapInSharedRow\(\)/.test(source)) assert.match(source, /RowWithInfo\(/, `${rel}: ownTapInSharedRow is for a RowWithInfo row`);
  }
});

test('"Don\'t add this bag" is centred in the not-coffee notice (M2-T120)', () => {
  const view = stripSwiftComments(iosCupmarkSources()['Lookup/OpenFoodFactsViews.swift']);
  assert.match(view, /Text\(L10n\.lookupCancel\)\s*\.multilineTextAlignment\(\.center\)\s*\.frame\(maxWidth: \.infinity\)/);
});

// M2-T137 (ADR 0057): a rating's scale is its brew's vocabulary_version, so the places that set a
// stored vocabularyVersion are few and known. A brew's version is set only by the rating write
// (which replaces the rating on the new scale), the edit rule (which refuses to move a rated brew
// across a change of scale) and the apply of the server's values; shelf entries, recipes and beans
// have no rating. A new place fails here, so it is checked against the rule before it is added.
// M9-T4 (ADR 0071 point 5): the brew draft holds the version a new brew is written with, the bundled
// one or the older one a copied brew's values need; `BrewVersionRules.writeVersion` only ever gives a
// version with the bundled version's score scale, so the brew is rated on the scale it is stored with.
test('only the known writes set a stored vocabularyVersion (M2-T137)', () => {
  const walk = (dir) => readdirSync(join(repoRoot, dir), { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.swift') ? [`${dir}/${e.name}`] : []);
  const setters = new Set();
  for (const file of walk('ios/Cupmark')) {
    if (file.startsWith('ios/Cupmark/Generated/') || file === 'ios/Cupmark/Store/StoreSchema.swift') continue;
    for (const raw of readFileSync(join(repoRoot, file), 'utf8').split('\n')) {
      const text = raw.replace(/\/\/.*$/, '');
      if (/^\s*case\s+vocabularyVersion\s*=/.test(text)) continue;
      if (/\bvocabularyVersion\s*=(?!=)/.test(text)) setters.add(file);
    }
  }
  assert.deepEqual([...setters].sort(), [
    'ios/Cupmark/Brew/BrewDraft.swift',
    'ios/Cupmark/Brew/BrewParameterRules.swift',
    'ios/Cupmark/Shelf/ShelfEntryDraft.swift',
    'ios/Cupmark/Store/AccountStore+Rating.swift',
    'ios/Cupmark/Store/AccountStore+Recipes.swift',
    'ios/Cupmark/Store/StoredValues.swift',
  ]);
  // No scale number is typed in the app: the scales are the generated ones.
  const rating = readFileSync(join(repoRoot, 'ios/Cupmark/Store/RatingScale.swift'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.match(rating, /Vocabulary\.scoreScales\[version\]/);
  const versionRules = readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewParameterRules.swift'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.match(versionRules, /RatingScale\.sameScale\(version, appVersion\)/, 'an older version is written only with the same score scale');
  assert.doesNotMatch(rating, /\b(10|5)(\.0)?\b/, 'RatingScale.swift types no scale bound');
});

// M2-T138 (ADR 0057): every shown number is on the app's rating scale. A stored rating is read for a
// screen or a calculation only through `StoredBrew.shownRating` (`RatingScale.convert` per brew,
// before averaging). The raw `rating` is read by the editing code (Rating/), the sync (Sync/) and
// the store's own encoding and checks; elsewhere only whether a brew is rated (`rating != nil`).
test('stored scores are shown only through the conversion (M2-T138)', () => {
  const walk = (dir) => readdirSync(join(repoRoot, dir), { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.swift') ? [`${dir}/${e.name}`] : []);
  const allowed = [
    'ios/Cupmark/Generated/',
    'ios/Cupmark/Rating/',
    'ios/Cupmark/Sync/',
    'ios/Cupmark/Store/StoredValues.swift',
    'ios/Cupmark/Store/RatingScale.swift',
  ];
  const direct = [];
  for (const file of walk('ios/Cupmark')) {
    if (allowed.some((prefix) => file.startsWith(prefix))) continue;
    readFileSync(join(repoRoot, file), 'utf8').split('\n').forEach((raw, index) => {
      const text = raw.replace(/\/\/.*$/, '');
      if (/\bcase\s/.test(text)) return;
      // `.rating` as a member read, not `.ratingData`, not a call or case `.rating(...)`, not a presence check.
      if (/\.rating\b(?![\w(])(?!\s*[!=]=\s*nil)/.test(text)) direct.push(`${file}:${index + 1}`);
    });
  }
  assert.deepEqual(direct, [], 'read the rating through shownRating');
  const sources = iosCupmarkSources();
  assert.match(sources['Statistics/StatisticsModel.swift'], /rating: brew\.shownRating/);
  assert.match(sources['Brew/BrewListModel.swift'], /brew\.shownRating\?\.score\(for: \.overall\)/);
  assert.match(sources['BrewPhoto/BrewPhotoViewerModel.swift'], /brew\.shownRating\?\.score\(for: \.overall\)/);
  assert.match(sources['Store/RatingScale.swift'], /rating\?\.converted\(from: vocabularyVersion, to: RatingScale\.shownVersion\)/);
  // The cupping reference is converted from its file's version by the same function; the file is not edited.
  assert.match(sources['Statistics/TasteReference.swift'], /\.converted\(from: referenceVersion, to: RatingScale\.shownVersion\)/);
  assert.match(sources['Brew/ReferenceRecipes.swift'], /RatingScale\.convert\(median, from: from, to: to\)/);
  // Bars end at the shown scale's top.
  assert.match(sources['Statistics/CoffeeAverages.swift'], /value \/ RatingScale\.shownScale\.maximum/);
  // Community values come on the server's scale and are never converted by the app.
  for (const rel of Object.keys(sources).filter((name) => name.startsWith('Community/'))) {
    assert.doesNotMatch(stripSwiftComments(sources[rel]), /RatingScale\.convert|\.converted\(/, `${rel} converts nothing`);
  }
});

test('community and Explore data stay off the store and the outbox (M4-T24, M4-T25)', () => {
  const sources = iosCupmarkSources();
  const files = Object.keys(sources).filter((name) => name.startsWith('Community/') || name.startsWith('Explore/'));
  assert.ok(files.length > 0, 'the community sources are found');
  for (const rel of files) {
    const code = stripSwiftComments(sources[rel]);
    // No store, no SwiftData, no outbox, no defaults and no file: the numbers live in memory for the session only.
    assert.doesNotMatch(code, /AccountStore|ModelContext|import SwiftData|@Model\b|Outbox|UserDefaults|FileManager/, `${rel} stores nothing`);
  }
});

test('the CoffeeDB views load nothing by themselves: no remote image URL, pictures only through our API, links only on a tap (M7-T16, M7-T94)', () => {
  const sources = iosCupmarkSources();
  const files = Object.keys(sources).filter((name) => name.startsWith('Catalogue/'));
  assert.ok(files.length >= 3, 'the catalogue sources are found');
  for (const rel of files) {
    const code = stripSwiftComments(sources[rel]);
    // No remote picture and no request of their own. Since M7-T94 (ADR 0072, option A2) a picture is shown, but only the
    // server's copy by `image_id` through `CataloguePictureLoader` and `APIClient`; `imageId` appears only in the files that
    // hand it to the loader.
    assert.doesNotMatch(code, /AsyncImage|CatalogueImageView|image_url|logo|URLSession|URLRequest|Data\(contentsOf|WKWebView|SFSafariViewController/, `${rel} loads nothing`);
    const pictureFiles = ['Catalogue/CatalogueBrowse.swift', 'Catalogue/CatalogueCoffeePageScreen.swift', 'Catalogue/CataloguePictureView.swift', 'Catalogue/CataloguePickScreens.swift', 'Catalogue/CatalogueCoffeeConfirmScreen.swift'];
    if (!pictureFiles.includes(rel)) {
      assert.doesNotMatch(code, /imageId/, `${rel} shows no picture`);
    }
    // A link opens only on a tap: `Link`, never `openURL` or `UIApplication.shared.open` called by the code.
    assert.doesNotMatch(code, /openURL|UIApplication\.shared\.open/, `${rel} opens nothing by itself`);
    // CoffeeDB text is shown verbatim only.
    assert.doesNotMatch(code, /Text\((?:roaster|coffee|record|place|host|name)\b/, `${rel} shows CoffeeDB text with Text(verbatim:)`);
  }
  const section = stripSwiftComments(sources['Catalogue/CatalogueRecordSection.swift']);
  assert.match(section, /Link\(destination: url\)/);
  assert.match(section, /Text\(verbatim: coffee\.name\)/);
  assert.match(section, /Text\(verbatim: roaster\.name\)/);
});

test('the coffee picture is decoration, loads lazily and comes only from our API client (M7-T94, ADR 0072)', () => {
  const sources = iosCupmarkSources();
  const view = stripSwiftComments(sources['Catalogue/CataloguePictureView.swift']);
  // Hidden from VoiceOver in Release (the `#else` branch is `true`), never hit-tested, and loaded only by `.task`.
  assert.match(view, /#else\s+return true\s+#endif/, 'always hidden from VoiceOver in Release');
  assert.match(view, /\.accessibilityHidden\(hiddenFromVoiceOver\)/);
  assert.match(view, /\.allowsHitTesting\(false\)/);
  assert.match(view, /\.task\(id: imageID\)/, 'the load starts when the view appears and is cancelled when it goes');
  assert.doesNotMatch(view.replace(/#if DEBUG[\s\S]*?#else/, ''), /UITestLaunch/, 'the UI-test hook stays inside #if DEBUG');
  // The only reader of pictures is the API client (token, our server): no other conformer, no URLSession in the loader.
  const loader = stripSwiftComments(sources['Catalogue/CataloguePictureLoader.swift']);
  assert.match(loader, /extension APIClient: CataloguePictureReading \{\}/);
  assert.doesNotMatch(loader, /URLSession|URLRequest|Data\(contentsOf|AsyncImage/, 'the loader reads through the reader only');
  const conformers = Object.entries(sources).filter(([, text]) => /:\s*CataloguePictureReading\b/.test(stripSwiftComments(text)));
  assert.deepEqual(conformers.map(([name]) => name), ['Catalogue/CataloguePictureLoader.swift'], 'APIClient is the one reader in the app');
  const pick = stripSwiftComments(sources['Catalogue/CataloguePickScreens.swift']);
  assert.match(pick, /session\.pictures\(reading: client\)/, 'the lists read pictures through the APIClient');
  // Nothing is written to disk by the picture code.
  assert.doesNotMatch(loader, /\.write\(|FileManager|URLCache|createDirectory/, 'memory only');
});

test('the title screen is one column: rows use HomeColumn.inset or 0, plates and cards use HomeColumn.cornerRadius (M14-T40)', () => {
  const sources = iosCupmarkSources();
  const files = [
    'Shelf/ShelfScreen.swift',
    'Shelf/ExploreSection.swift',
    'Shelf/NewTodaySection.swift',
    'Explore/CommunityShelf.swift',
    'Subscription/TrialBannerSection.swift',
    'Nearby/NearbyViews.swift',
    // The shelf scene's own tiles (the scan tile, the bag tiles, the arrows) are the picture, not rows of the column;
    // the cup-shot sheet is a sheet.
    ...Object.keys(sources).filter((name) => /^Home\//.test(name) && !/^Home\/(CupShotSelectionSheet|HomeCarouselView|HomePageSlide|BagAddedBurst)\.swift$/.test(name)),
  ];
  const problems = [];
  for (const name of files) {
    assert.ok(sources[name], `${name} exists`);
    // `NewTodayGoneScreen` is a screen of its own, pushed from a card.
    const lines = sources[name].split('struct NewTodayGoneScreen')[0].split('\n');
    lines.forEach((line, index) => {
      const code = line.replace(/\/\/.*$/, '');
      const where = `${name}:${index + 1}`;
      for (const match of code.matchAll(/marbleRow\(horizontal:\s*([^,)]+)/g)) {
        if (!/^(HomeColumn\.inset|0|horizontal)$/.test(match[1].trim())) {
          problems.push(`${where}: marbleRow(horizontal: ${match[1].trim()})`);
        }
      }
      for (const match of code.matchAll(/(themeCard|marblePlate)\(cornerRadius:\s*([^)]+)\)/g)) {
        // The gear is a circle: the one named exception, marked on its line.
        const exempt = /home-column-exception:/.test(line);
        if (match[2].trim() !== 'HomeColumn.cornerRadius' && !exempt) {
          problems.push(`${where}: ${match[1]}(cornerRadius: ${match[2].trim()})`);
        }
      }
      // A call that leaves the radius to its default (20, 22) is not the column's radius.
      if (/\.(themeCard|marblePlate)\(\)/.test(code)) {
        problems.push(`${where}: ${code.trim()} uses a default radius`);
      }
      if (/\bThemeSectionHeader\(/.test(code) && !/cornerRadius:\s*HomeColumn\.cornerRadius/.test(code)) {
        problems.push(`${where}: ThemeSectionHeader without HomeColumn.cornerRadius`);
      }
      if (/\.(cardRow|surfaceRow)\(\)/.test(code)) {
        problems.push(`${where}: a system cell brings back the system's margin and radius`);
      }
    });
  }
  assert.deepEqual(problems, []);
  // The list's own side margin is 0 on the title screen.
  const shelf = stripSwiftComments(sources['Shelf/ShelfScreen.swift']);
  assert.match(shelf, /\.contentMargins\(\.horizontal, 0, for: \.scrollContent\)/);
  // One view draws every row that opens a screen; the old link-row trait is gone.
  const row = stripSwiftComments(sources['Home/HomeColumn.swift']);
  assert.doesNotMatch(row, /\.isLink/);
  assert.doesNotMatch(stripSwiftComments(sources['Home/HomeLinkRow.swift']), /\.isLink/);
});

// ---- One icon view, seven families (M14-T42, docs/design/icon-system.md section 8) ----

/** Where an `Icon*` or `Brand*` asset may be drawn: only the icon view and the file that names the assets. */
const ICON_DRAWING_FILES = new Set(['Theme/ThemeIcon.swift', 'Theme/ThemeArt.swift', 'Theme/BrandSignature.swift']);
/** The marks that are never recoloured, as the catalogue holds them. */
const BRAND_MARKS = ['BrandAppBean', 'BrandCoffeeDBMarkWhite', 'BrandSignature'];
/** The files of the title screen and Settings, where an SF Symbol is drawn only as a chevron. */
const SYSTEM_SYMBOL_FILES = [
  'Home/HomeColumn.swift', 'Home/HomeLinkRow.swift', 'Home/YourWeekSection.swift', 'Shelf/ShelfScreen.swift',
  'Shelf/ExploreSection.swift', 'Shelf/NewTodaySection.swift', 'Subscription/SubscriptionSettingsSection.swift',
  'Nearby/NearbyViews.swift', 'Home/HomeCarouselView.swift', 'Home/HomeViews.swift', 'Subscription/TrialBannerSection.swift',
];

/** (a) Files that draw an icon or brand asset themselves: `Image(` or `Image(decorative:` with an `Icon*` or `Brand*` name. */
function iconDrawingProblems(sources) {
  const problems = [];
  const drawing = /\bImage\(\s*(?:decorative:\s*)?[^\n)]*(?:Theme\.Art\.icon|Theme\.Icon|Theme\.Brand|"(?:Icon|Brand))/;
  for (const [rel, source] of Object.entries(sources)) {
    if (ICON_DRAWING_FILES.has(rel)) continue;
    stripSwiftComments(source).split('\n').forEach((line, index) => {
      if (drawing.test(line)) problems.push(`${rel}:${index + 1}: draws an icon asset itself; use ThemeIcon: ${line.trim()}`);
    });
  }
  return problems;
}

/** The modifiers chained on each `ThemeIcon(...)` expression, as `{ rel, line, modifiers }`. */
function themeIconExpressions(rel, source) {
  const code = stripSwiftComments(source);
  const out = [];
  const balanced = (from) => {
    let depth = 0;
    for (let i = from; i < code.length; i += 1) {
      if (code[i] === '(') depth += 1;
      if (code[i] === ')') {
        depth -= 1;
        if (depth === 0) return i;
      }
    }
    return -1;
  };
  for (const match of code.matchAll(/\bThemeIcon\(/g)) {
    const open = match.index + match[0].length - 1;
    let end = balanced(open);
    if (end < 0) continue;
    const modifiers = [];
    for (;;) {
      const rest = /^\s*\.(\w+)/.exec(code.slice(end + 1));
      if (!rest) break;
      modifiers.push(rest[1]);
      const next = end + 1 + rest[0].length;
      if (code[next] !== '(') {
        end = next - 1;
        continue;
      }
      const close = balanced(next);
      if (close < 0) break;
      end = close;
    }
    out.push({ rel, line: code.slice(0, match.index).split('\n').length, modifiers });
  }
  return out;
}

/** (b) A `ThemeIcon(` expression that sets its own colour or frame. */
function iconStylingProblems(sources) {
  const problems = [];
  for (const [rel, source] of Object.entries(sources)) {
    for (const { line, modifiers } of themeIconExpressions(rel, source)) {
      for (const bad of ['foregroundStyle', 'frame', 'foregroundColor', 'tint']) {
        if (modifiers.includes(bad)) problems.push(`${rel}:${line}: a ThemeIcon sets its own .${bad}(; the family decides`);
      }
    }
  }
  return problems;
}

/** (c) and (d) over a list of `{ name, contents }` image sets: the intent of each and the names. */
function iconAssetProblems(sets, brandMarks = BRAND_MARKS, filesOf = undefined) {
  const problems = [];
  for (const { name, contents } of sets) {
    const intent = contents?.properties?.['template-rendering-intent'];
    if (name.startsWith('Icon') && intent !== 'template') problems.push(`${name}: an Icon* set is a template, its intent is ${intent}`);
    if (name.startsWith('Icon') && contents?.properties?.['preserves-vector-representation'] !== true) problems.push(`${name}: an Icon* set preserves its vector representation`);
    if (name.startsWith('Icon')) {
      const images = contents?.images ?? [];
      const files = filesOf?.[name];
      if (images.length !== 1 || images[0].scale !== undefined || images[0].filename !== `${name}.svg`) problems.push(`${name}: an Icon* set names one single-scale ${name}.svg`);
      if (files && JSON.stringify([...files].sort()) !== JSON.stringify(['Contents.json', `${name}.svg`])) problems.push(`${name}: an Icon* set holds exactly its .svg and Contents.json, found ${[...files].sort().join(', ')}`);
    }
    if (name.startsWith('Brand') && intent !== 'original') problems.push(`${name}: a Brand* set is never recoloured, its intent is ${intent}`);
    if (/^Icon.*(Amber|Cream|Dark|White)/.test(name)) problems.push(`${name}: a colour or an appearance in an image set name`);
  }
  const onDisk = sets.map((set) => set.name).filter((name) => name.startsWith('Brand')).sort();
  if (JSON.stringify(onDisk) !== JSON.stringify([...brandMarks].sort())) {
    problems.push(`the brand marks of the test (${brandMarks.join(', ')}) are not the Brand* sets of the catalogue (${onDisk.join(', ')})`);
  }
  return problems;
}

/** (e) `Image(systemName:` in the title screen's files and Settings that is not a chevron. */
function systemSymbolProblems(sources) {
  const problems = [];
  for (const [rel, source] of Object.entries(sources)) {
    if (!SYSTEM_SYMBOL_FILES.includes(rel) && !rel.startsWith('Settings/')) continue;
    stripSwiftComments(source).split('\n').forEach((line, index) => {
      if (/\bImage\(systemName:/.test(line) && !/Image\(systemName:\s*(?:"chevron\.|systemName\)|action\.systemImage\))/.test(line)) {
        problems.push(`${rel}:${index + 1}: an SF Symbol that is not a chevron; draw it with ThemeIcon(.system(...), family:): ${line.trim()}`);
      }
    });
  }
  return problems;
}

function iconAssetSets() {
  const catalogue = join(repoRoot, 'ios/Cupmark/Assets.xcassets');
  return readdirSync(catalogue)
    .filter((entry) => /^(Icon|Brand)\w*\.imageset$/.test(entry))
    .map((entry) => ({ name: entry.replace(/\.imageset$/, ''), contents: JSON.parse(readFileSync(join(catalogue, entry, 'Contents.json'), 'utf8')), files: readdirSync(join(catalogue, entry)) }));
}

test('no Swift file outside ThemeIcon and ThemeArt draws an Icon or Brand asset itself (M14-T42 a)', () => {
  assert.deepEqual(iconDrawingProblems(iosCupmarkSources()), []);
  // Shown failing on fixtures: each way of drawing an asset by hand.
  const bad = {
    'Home/A.swift': 'Image(decorative: Theme.Icon.bean.rawValue)',
    'Home/B.swift': 'Image(decorative: Theme.Art.iconBeanAmber)',
    'Home/C.swift': 'Image("IconScan")',
    'Home/D.swift': 'Image(decorative: "BrandAppBean")',
    'Theme/ThemeIcon.swift': 'Image(decorative: icon.rawValue + "IconX")',
    'Home/E.swift': '// Image(decorative: Theme.Icon.bean) in a comment\nImage(systemName: "chevron.right")',
  };
  const problems = iconDrawingProblems(bad);
  assert.deepEqual(problems.map((p) => p.split(':')[0]).sort(), ['Home/A.swift', 'Home/B.swift', 'Home/C.swift', 'Home/D.swift']);
});

test('no ThemeIcon expression carries its own foregroundStyle or frame (M14-T42 b)', () => {
  assert.deepEqual(iconStylingProblems(iosCupmarkSources()), []);
  const bad = {
    'A.swift': 'ThemeIcon(.art(.bean), family: .row)\n    .foregroundStyle(Theme.amber)',
    'B.swift': 'ThemeIcon(.system("globe"), family: .row).frame(width: 30, height: 30)',
    'C.swift': 'ThemeIcon(.art(.bean), family: .row)\n    .accessibilityHidden(true)\n    .frame(width: 30)',
    // Not an icon's own style: a modifier after a closing brace, and the next view's modifier.
    'D.swift': 'Label { Text("a") } icon: {\n    ThemeIcon(.art(.bean), family: .row)\n}\n.foregroundStyle(Theme.textPrimary)',
    'E.swift': 'ThemeIcon(.art(.bean), family: .row)\nText("x").foregroundStyle(Theme.textPrimary)',
  };
  assert.deepEqual(iconStylingProblems(bad).map((p) => p.split(':')[0]), ['A.swift', 'B.swift', 'C.swift']);
});

test('every Icon image set is a template, every Brand set is original, and no set name carries a colour (M14-T42 c, d)', () => {
  const sets = iconAssetSets();
  assert.ok(sets.filter((set) => set.name.startsWith('Icon')).length >= 29, 'the Icon* sets are read');
  const filesOf = Object.fromEntries(sets.map((set) => [set.name, set.files]));
  assert.deepEqual(iconAssetProblems(sets, BRAND_MARKS, filesOf), []);
  // The test's brand list is the Brand* sets of the catalogue.
  assert.deepEqual(sets.filter((set) => set.name.startsWith('Brand')).map((set) => set.name).sort(), [...BRAND_MARKS].sort());
  // Shown failing on fixtures.
  const template = { properties: { 'template-rendering-intent': 'template' } };
  const original = { properties: { 'template-rendering-intent': 'original' } };
  const brands = BRAND_MARKS.map((mark) => ({ name: mark, contents: original }));
  // M14-T43: an Icon* set holds exactly one single-scale SVG named like the set, with both properties; never a PNG.
  const svgSet = (name) => ({ images: [{ filename: `${name}.svg`, idiom: 'universal' }], properties: { 'preserves-vector-representation': true, 'template-rendering-intent': 'template' } });
  assert.deepEqual(iconAssetProblems([{ name: 'IconBean', contents: svgSet('IconBean') }, ...brands], BRAND_MARKS, { IconBean: ['Contents.json', 'IconBean.svg'] }), []);
  const badSets = {
    'a PNG left beside the SVG': [{ name: 'IconBean', contents: svgSet('IconBean') }, { IconBean: ['Contents.json', 'IconBean.svg', 'icon-bean-amber.png'] }, /exactly its \.svg/],
    'a PNG instead of the SVG': [{ name: 'IconBean', contents: { ...svgSet('IconBean'), images: [{ filename: 'icon-bean-amber.png', idiom: 'universal' }] } }, { IconBean: ['Contents.json', 'icon-bean-amber.png'] }, /one single-scale IconBean\.svg/],
    'a scale on the image': [{ name: 'IconBean', contents: { ...svgSet('IconBean'), images: [{ filename: 'IconBean.svg', idiom: 'universal', scale: '2x' }] } }, { IconBean: ['Contents.json', 'IconBean.svg'] }, /single-scale/],
    'vector data not preserved': [{ name: 'IconBean', contents: { ...svgSet('IconBean'), properties: { 'template-rendering-intent': 'template' } } }, { IconBean: ['Contents.json', 'IconBean.svg'] }, /preserves its vector/],
  };
  for (const [what, [set, files, pattern]] of Object.entries(badSets)) {
    assert.ok(iconAssetProblems([set, ...brands], BRAND_MARKS, files).some((p) => pattern.test(p)), what);
  }
  assert.ok(iconAssetProblems([{ name: 'IconBean', contents: {} }, ...brands]).some((p) => p.startsWith('IconBean: an Icon* set is a template')));
  assert.ok(iconAssetProblems([{ name: 'BrandAppBean', contents: template }, { name: 'BrandCoffeeDBMarkWhite', contents: original }]).some((p) => p.startsWith('BrandAppBean: a Brand* set is never recoloured')));
  for (const name of ['IconBeanAmber', 'IconStatisticsCream', 'IconScanDark', 'IconLogoWhite']) {
    assert.ok(iconAssetProblems([{ name, contents: template }, ...brands]).some((p) => p.includes('a colour or an appearance')), name);
  }
  assert.ok(iconAssetProblems([{ name: 'BrandAppBean', contents: original }]).some((p) => p.includes('are not the Brand* sets')), 'a brand set missing from the catalogue');
  assert.ok(iconAssetProblems([...brands, { name: 'BrandNew', contents: original }]).some((p) => p.includes('are not the Brand* sets')), 'a brand set missing from the test');
});

test('the Theme.Icon cases are the Icon image sets, and each set holds the approved SVG byte for byte (M14-T43)', () => {
  const swift = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeArt.swift'), 'utf8');
  const cases = [...swift.matchAll(/case \w+ = "(Icon\w+)"/g)].map((m) => m[1]).sort();
  const catalogue = join(repoRoot, 'ios/Cupmark/Assets.xcassets');
  const sets = iconAssetSets().filter((set) => set.name.startsWith('Icon')).map((set) => set.name).sort();
  assert.ok(cases.length >= 29);
  assert.deepEqual(cases, sets, 'Theme.Icon cases and Icon*.imageset names');
  for (const name of sets) {
    const inSet = readFileSync(join(catalogue, `${name}.imageset`, `${name}.svg`));
    const drawn = readFileSync(join(repoRoot, 'art/icons/svg', `${name}.svg`));
    assert.ok(inSet.equals(drawn), `${name}: the SVG in the set differs from art/icons/svg`);
  }
});

test('the title screen and Settings draw an SF Symbol only as a chevron (M14-T42 e)', () => {
  const sources = iosCupmarkSources();
  for (const rel of SYSTEM_SYMBOL_FILES) assert.ok(rel in sources, `${rel} exists`);
  assert.ok(Object.keys(sources).some((rel) => rel.startsWith('Settings/')));
  assert.deepEqual(systemSymbolProblems(sources), []);
  const bad = {
    'Home/HomeColumn.swift': 'Image(systemName: "globe")',
    'Settings/SettingsScreen.swift': 'Image(systemName: "gear")\nImage(systemName: "chevron.right")',
    'Brew/BrewFormScreen.swift': 'Image(systemName: "arrow.clockwise")',
  };
  assert.deepEqual(systemSymbolProblems(bad).map((p) => p.split(':')[0]), ['Home/HomeColumn.swift', 'Settings/SettingsScreen.swift']);
});

test('the icon drawings of art/icons/svg follow the grid rules (M14-T43 part 1)', () => {
  const dir = join(repoRoot, 'art', 'icons', 'svg');
  const files = readdirSync(dir).filter((f) => f.endsWith('.svg')).sort();
  assert.ok(files.length >= 29, `${files.length} icons`);
  assert.deepEqual(files.map((f) => f.replace(/\.svg$/, '')), [...ICON_ORDER].sort(), 'one SVG per drawing');
  const iconSets = readdirSync(join(repoRoot, 'ios', 'Cupmark', 'Assets.xcassets')).filter((n) => /^Icon.*\.imageset$/.test(n)).map((n) => n.replace('.imageset', ''));
  for (const name of iconSets) assert.ok(files.includes(`${name}.svg`), `${name} has a drawing`);
  for (const f of files) assert.deepEqual(checkSvg(readFileSync(join(dir, f), 'utf8')), [], f);
  assert.deepEqual(checkFolder(dir), []);
  const run = spawnSync(process.execPath, [join(repoRoot, 'art', 'icons', 'check-icons.mjs')], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('every icon stays inside the 2 pt clear space, round caps included (M14-T43)', () => {
  const dir = join(repoRoot, 'art', 'icons', 'svg');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.svg'))) {
    const d = /<path\b[^>]*\bd="([^"]+)"/.exec(readFileSync(join(dir, f), 'utf8'))[1];
    const b = pathBounds(d);
    for (const v of [b.minX, b.minY]) assert.ok(v >= 2 - 0.002, `${f} starts at ${v}`);
    for (const v of [b.maxX, b.maxY]) assert.ok(v <= 22 + 0.002, `${f} ends at ${v}`);
  }
  // The bounds are measured, not guessed: a capsule from x 2.75 to 12 with a 0.75 cap spans 2 to 12.75.
  const b = pathBounds('M2.75 11.25L12 11.25A0.75 0.75 0 0 1 12 12.75L2.75 12.75A0.75 0.75 0 0 1 2.75 11.25Z');
  assert.ok(Math.abs(b.minX - 2) < 0.01 && Math.abs(b.maxX - 12.75) < 0.01 && Math.abs(b.minY - 11.25) < 0.01);
  const tmp = mkdtempSync(join(tmpdir(), 'icons-'));
  try {
    writeFileSync(join(tmp, 'IconBad.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#000" d="M0.22 5L5 5L5 6L0.22 6Z"/></svg>');
    const bad = spawnSync(process.execPath, [join(repoRoot, 'art', 'icons', 'check-icons.mjs'), tmp], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /IconBad\.svg: leaves the 2 pt clear space/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('the SVG check fails on a wrong viewBox, a second colour, an image, text, a gradient, opacity and a stroke', () => {
  const ok = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#000" d="M3 3L5 3L5 5Z"/></svg>';
  assert.deepEqual(checkSvg(ok), []);
  const bad = {
    'viewBox is not': ok.replace('0 0 24 24', '0 0 32 32'),
    'more than one colour': ok.replace('</svg>', '<path fill="#f00" d="M3 3L5 3L5 5Z"/></svg>'),
    'contains <image>': ok.replace('</svg>', '<image href="a.png"/></svg>'),
    'contains <text>': ok.replace('</svg>', '<text>a</text></svg>'),
    'gradient': ok.replace('</svg>', '<linearGradient id="g"/></svg>'),
    'opacity': ok.replace('fill="#000"', 'fill="#000" opacity="0.5"'),
    'contains a stroke': ok.replace('fill="#000"', 'fill="#000" stroke="#000"'),
  };
  for (const [needle, text] of Object.entries(bad)) assert.ok(checkSvg(text).some((p) => p.includes(needle)), needle);
});

test('the icon preview sheet shows every new icon and states the format', () => {
  const html = readFileSync(join(repoRoot, 'docs', 'design', 'icon-set-preview.html'), 'utf8');
  for (const name of ICON_ORDER) assert.ok(html.includes(`<symbol id="${name}"`), `${name} on the sheet`);
  assert.match(html, /Format chosen: plain SVG/);
  assert.match(html, /Bold Text/);
  assert.ok(!/<image\b/.test(html) && !/https?:\/\/(?!www\.w3\.org)/.test(html), 'self-contained');
});

// M14-T85: the system's `.borderedProminent` writes white on the caramel accent (about 2:1). Every filled button
// uses the app's `.prominent` style (OnAccent, ADR 0032); only a destructive button may keep `.borderedProminent`.
test('no non-destructive .borderedProminent is left in ios/Cupmark (M14-T85)', () => {
  const base = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'ios', 'Cupmark');
  const swiftFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return swiftFiles(path);
    return entry.name.endsWith('.swift') ? [path] : [];
  });
  const offenders = [];
  for (const file of swiftFiles(base)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (/^\s*\/\//.test(line) || !line.includes('.borderedProminent')) return;
      const nearby = lines.slice(Math.max(0, index - 12), index + 1).join('\n');
      if (!/role:\s*\.destructive/.test(nearby)) offenders.push(`${relative(base, file)}:${index + 1}`);
    });
  }
  assert.deepEqual(offenders, [], 'use .buttonStyle(.prominent) for a filled, non-destructive button');
  for (const rel of ['Welcome/WelcomeScreen.swift', 'WhatsNew/WhatsNewScreen.swift', 'Subscription/TrialBannerSection.swift']) {
    assert.match(readFileSync(join(base, rel), 'utf8'), /\.buttonStyle\(\.prominent\)/, `${rel}: the filled button`);
  }
});

// M14-T50: the UI tests wait on real state (UITestKit.poll, UITestKit.waitUntilSettled), not on fixed pauses. What is
// left are windows that watch for something NOT to happen (nothing may appear or move in that time) and the pause
// before a marketing screenshot; a new fixed pause in a UI test fails here unless it is one of those.
test('UI tests hold no new fixed Thread.sleep pause (M14-T50)', () => {
  const base = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'ios', 'CupmarkUITests');
  const allowed = {
    'MarketingScreenshotsUITests.swift': 1,
    'CommunityBeforeRatingUITests.swift': 1,
    'CommunityNumbersUITests.swift': 2,
    'CatalogueBrowseUITests.swift': 1,
    'NewTodayUITests.swift': 2,
    'HomeLoadUITests.swift': 3,
    'BagPopInUITests.swift': 1,
  };
  const found = {};
  for (const name of readdirSync(base)) {
    if (!name.endsWith('.swift')) continue;
    const count = (readFileSync(join(base, name), 'utf8').match(/Thread\.sleep/g) ?? []).length;
    if (count > 0) found[name] = count;
  }
  assert.deepEqual(found, allowed);
  const kit = readFileSync(join(base, 'UITestKit.swift'), 'utf8');
  assert.match(kit, /static func poll\(/);
  assert.match(kit, /static func waitUntilSettled/);
});
