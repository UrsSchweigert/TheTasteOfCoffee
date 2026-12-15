// Tests for scripts/generate-ios-api.mjs and the stage configuration in ios/Config.
// Run: node --test scripts/ios-api.test.mjs (needs `npm ci` in contracts/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot, fixture } from './ios-scripts-helpers.mjs';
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
