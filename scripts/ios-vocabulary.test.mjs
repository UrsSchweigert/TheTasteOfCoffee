// Tests for scripts/generate-ios-vocabulary.mjs (the generated Vocabulary.swift, field rules, score scales, the pin to the published version).
// Run: node --test scripts/ios-vocabulary.test.mjs (needs `npm ci` in contracts/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { entry, fixture, repoRoot, unit } from './ios-scripts-helpers.mjs';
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
  assert.match(readFileSync(API_GENERATED_FILE, 'utf8'), /contracts\/openapi\.yaml 0\.40\.0/);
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
