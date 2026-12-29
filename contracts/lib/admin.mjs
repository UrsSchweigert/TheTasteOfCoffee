// Checks of contracts/admin.openapi.yaml (the operator API, ADR 0048, task
// M4-T34) and of contracts/audit/v11/audit.json (its closed lists). Like the
// other libs, every check is a pure function that returns a list of problem
// strings (empty means ok), so tests can feed broken in-memory documents to
// the same code that guards the real files.
//
// The generic schema rules (no free string, bounded numbers, closed objects,
// anchored patterns) are those of lib/openapi.mjs: lintSchemas runs on the
// admin document too. What differs here, on purpose:
//   - the feedback message is marked `x-free-text: feedback` (ADR 0043),
//     is response-only and lives in exactly one place (checkAdminFreeText);
//   - the typed curated text (ADR 0060, ADR 0069) is marked `x-free-text:
//     curated` on the schemas of ADMIN_CURATED_TEXT, taken only by the maker
//     and entry writes and returned only by the listed reads
//     (checkAdminCuratedText);
//   - the tutorial step texts the operator types (ADR 0092, since 0.9.0) are marked
//     `x-free-text: tutorial` on the one schema TutorialText, taken only by the save-step
//     route and returned only by the tutorial reads and draft writes
//     (checkAdminTutorialText); the limit is read from reference/tutorial-rules.v1.json;
//   - the operator text (ADR 0084, since 0.16.0) is marked `x-free-text: operator` on the schemas of
//     ADMIN_OPERATOR_TEXT (an editorial list's title and blurb), taken only by the list edit
//     and returned only by the list read (checkAdminOperatorText);
//   - one route answers a JPEG (ADMIN_RAW_RESPONSES), every other one JSON;
//   - catalogue text (`x-free-text-from`, ADR 0053 point 6) is response-only
//     and lives in the fields of ADMIN_CATALOGUE_TEXT only
//     (checkAdminCatalogueText);
//   - every write route is a pair: POST <route>/dry_run, then POST <route>
//     with a required confirmation_id (checkAdminStructure);
//   - enums bind to the audit lists (`x-audit-list`), and the attribute ids of
//     a curated entry to the coffee vocabulary (`x-vocabulary`,
//     checkAdminBindings).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { CONTRACTS_DIR, ID_PATTERN } from './vocabulary.mjs';
import { REASON_IDS } from './aggregation.mjs';
import { loadTutorialRules } from './tutorials.mjs';
import {
  API_ENUMS, API_ENUM_KEYWORD, AWIN_TEXT, checkAwinText, CURATED_MARKER, FREE_TEXT_KEYWORD, FREE_TEXT_MAX_LENGTH, FREE_TEXT_SOURCES, checkResponseOnlyFields, findRequestFreeText,
  forEachSchema, lintSchemas, loadVocabularyContext, parseOpenApi, resolveRef,
} from './openapi.mjs';

export const ADMIN_OPENAPI_FILE = join(CONTRACTS_DIR, 'admin.openapi.yaml');
/**
 * The response-only fields of the admin contract (see RESPONSE_ONLY_FIELDS in
 * lib/openapi.mjs): the country code, and the credit link, which here is the
 * roaster form only.
 */
export const ADMIN_RESPONSE_ONLY_FIELDS = { country_code: 'CountryCode', coffeedb_url: 'CoffeeDbRoasterUrl' };
export const AUDIT_DIR = join(CONTRACTS_DIR, 'audit');
/** The audit lists the admin contract binds. */
export const AUDIT_VERSION = 11;

/** The marker of the one free-text field, and where it may sit (ADR 0043, ADR 0048 point 10). */
export const ADMIN_FREE_TEXT_KEYWORD = 'x-free-text';
const MODEL_GENERATED_SOURCE = 'model_generated';
export const ADMIN_FREE_TEXT_VALUE = 'feedback';
export const ADMIN_FREE_TEXT_MAX_LENGTH = 1000;
export const FEEDBACK_SCHEMA = 'FeedbackItem';
export const FEEDBACK_PROPERTY = 'message';
export const FEEDBACK_OPERATION = 'adminListFeedback';
/**
 * The verbatim user text the operator reads, each response only, on one field and one route: the feedback message
 * (ADR 0043) and the reason of a coach rating (ADR 0117, since 0.18.0).
 */
export const ADMIN_USER_TEXT = [
  { schema: FEEDBACK_SCHEMA, property: FEEDBACK_PROPERTY, marker: ADMIN_FREE_TEXT_VALUE, maxLength: ADMIN_FREE_TEXT_MAX_LENGTH, operation: FEEDBACK_OPERATION, label: 'message', name: 'feedback message' },
  { schema: 'CoachRatingItem', property: 'reason', marker: 'coach_rating_reason', maxLength: 300, operation: 'adminListCoachRatings', label: 'reason', name: 'coach rating reason' },
];

/**
 * The typed curated text of the admin API (ADR 0060, ADR 0069): component
 * string schemas marked `x-free-text: curated` with their exact maxLength. Only
 * the request bodies of `requests` may reach them, and only the responses of
 * `responses`. Admins type and read them; the app never sees this API.
 */
export const ADMIN_CURATED_TEXT = [
  {
    schema: 'CuratedName', maxLength: 80,
    requests: ['adminSaveCuratedEntry', 'adminSaveCuratedEntryDryRun'],
    responses: ['adminListContributions', 'adminListCuratedEntries', 'adminListCoffees', 'adminCompleteCuratedPhoto'],
  },
  {
    schema: 'CuratedMakerName', maxLength: 60,
    requests: ['adminSaveCuratedMaker', 'adminSaveCuratedMakerDryRun'],
    responses: ['adminListContributions', 'adminListCuratedMakers', 'adminListCoffees'],
  },
];

/**
 * The typed tutorial text of the admin API (ADR 0092, since 0.9.0): one component string schema marked
 * `x-free-text: tutorial`. The limit is read from the rules file, not copied. Only the save-step request
 * reaches it as a request; the listed operations return it; every property that holds it is text_en or
 * text_de (checkAdminTutorialText).
 */
export const TUTORIAL_MARKER = 'tutorial';
export const ADMIN_TUTORIAL_TEXT = {
  schema: 'TutorialText',
  maxLength: loadTutorialRules().max_length,
  requests: ['adminSaveTutorialStep'],
  responses: [
    'adminGetTutorial', 'adminSaveTutorialStep', 'adminDiscardTutorialDraft', 'adminCompleteTutorialPhoto',
    'adminRemoveTutorialStepPhoto', 'adminRemoveTutorialHeroPhoto',
  ],
  properties: ['text_en', 'text_de'],
};

/**
 * The operator text of the admin API (ADR 0084; since 0.16.0): component string schemas
 * marked `x-free-text: operator` that the operator types on the admin page and the server stores and later returns to
 * the app (OPERATOR_TEXT in lib/openapi.mjs lists the app's side). Each has its exact limits, a `pattern` where the
 * value has a fixed form (none today), and the only operations that take it (`requests`) and
 * return it (`responses`). checkAdminOperatorText holds the rules. The operator id is never part of a request.
 */
export const OPERATOR_MARKER = 'operator';
const LIST_WRITES = ['adminEditList', 'adminEditListDryRun'];
export const ADMIN_OPERATOR_TEXT = [
  // An editorial list's title and blurb (ADR 0084): no pattern, bounded.
  { schema: 'ListTitle', minLength: 1, maxLength: 60, requests: LIST_WRITES, responses: ['adminListLists'] },
  { schema: 'ListBlurb', minLength: 1, maxLength: 140, requests: LIST_WRITES, responses: ['adminListLists'] },
];

/** The one admin operation whose answers may hold Awin's deal text (AWIN_TEXT of lib/openapi.mjs, ADR 0121). */
export const ADMIN_AWIN_TEXT_OPERATION = 'adminListDeals';

/**
 * Awin's deal text in the admin API (ADR 0121, since 0.22.0): the schemas of AWIN_TEXT, shaped as in the app
 * contract, reached by the answers of GET /admin/deals and by nothing else (requests: findRequestFreeText).
 */
export function checkAdminAwinText(doc) {
  const problems = checkAwinText(doc);
  for (const { op, where } of operations(doc)) {
    if (op.operationId === ADMIN_AWIN_TEXT_OPERATION || op.responses === undefined) continue;
    const reached = reachableSchemas(doc, op.responses);
    for (const { schema } of AWIN_TEXT) if (reached.has(schema)) problems.push(`${where}: its responses reach ${schema}; only ${ADMIN_AWIN_TEXT_OPERATION} returns Awin text`);
  }
  for (const [entry, value] of Object.entries(isMap(doc?.components?.responses) ? doc.components.responses : {})) {
    const reached = reachableSchemas(doc, value);
    for (const { schema } of AWIN_TEXT) if (reached.has(schema)) problems.push(`components.responses.${entry}: reaches ${schema}`);
  }
  return problems;
}

/** The one admin route that answers something other than JSON: a stored JPEG (ADR 0069 point 6). */
export const ADMIN_RAW_RESPONSES = { adminGetPhoto: 'image/jpeg' };

/**
 * The only fields of the admin API that carry catalogue text (response-only,
 * `x-free-text-from`, the rules of ADR 0005 and ADR 0053 point 3), and the
 * only operations whose responses may reach their schemas.
 */
/**
 * The one free-text source only the admin lint accepts (ADR 0088 point 12): text the model read off a
 * photographed pack. The app's FREE_TEXT_SOURCES (lib/openapi.mjs) does not list it, so the app lint refuses it.
 * Only the two fields of ADMIN_CATALOGUE_TEXT that name it may carry it.
 */
export const ADMIN_PACK_READING_SOURCE = 'pack_reading';

export const ADMIN_CATALOGUE_TEXT = [
  { schema: 'AdminBrand', property: 'brand', source: 'open_food_facts', operations: ['adminListBrands'] },
  { schema: 'AdminRoaster', property: 'name', source: 'coffeedb', operations: ['adminListBrands', 'adminListRoasters'] },
  { schema: 'AdminHighlightPoolItem', property: 'name', source: 'coffeedb', operations: ['adminListHighlightPool', 'adminSetHighlightQuality'] },
  { schema: 'AdminRoaster', property: 'city', source: 'coffeedb', operations: ['adminListBrands', 'adminListRoasters'] },
  // Since admin 0.4.0 (ADR 0069 point 5): the review queue of unverified beans shows the cached
  // Open Food Facts name and brand apart from any entry.
  { schema: 'AdminOpenFoodFactsText', property: 'name', source: 'open_food_facts', operations: ['adminListUnverifiedBeans', 'adminListCoffees'] },
  { schema: 'AdminOpenFoodFactsText', property: 'brand', source: 'open_food_facts', operations: ['adminListUnverifiedBeans', 'adminListCoffees'] },
  // Since admin 0.19.0 (ADR 0118 point 6): the kept CoffeeDB coffee name and its roaster's name on the operator's
  // coffee list.
  { schema: 'AdminCoffeeDbText', property: 'name', source: 'coffeedb', operations: ['adminListCoffees'] },
  { schema: 'AdminCoffeeDbText', property: 'roaster', source: 'coffeedb', operations: ['adminListCoffees'] },
  // Since admin 0.5.0 (ADR 0088 addendum 3): the name of the coffee a scanned barcode resolves to, from the
  // catalogue or the Open Food Facts cache, on the operator's barcode lookup only.
  { schema: 'AdminBarcodeLookup', property: 'name', source: 'open_food_facts', operations: ['adminGetBarcode'] },
  // Since admin 0.14.0 (ADR 0086 point 1): the bean's catalogue name next to its shelf numbers, on the operator's
  // shelf statistics only.
  { schema: 'AdminShelfStatsItem', property: 'name', source: 'open_food_facts', operations: ['adminListShelfStats'] },
  // Since admin 0.6.0 (ADR 0088 point 12, owner answer 6): the name and maker the model read off a pack, on the
  // operator's review card only. Its source is pack_reading, admin only.
  { schema: 'AdminCaptureProposal', property: 'name', source: ADMIN_PACK_READING_SOURCE, operations: ['adminListCaptureProposals'] },
  { schema: 'AdminCaptureProposal', property: 'maker', source: ADMIN_PACK_READING_SOURCE, operations: ['adminListCaptureProposals'] },
];

export const CONFIRMATION_PROPERTY = 'confirmation_id';
export const CONFIRMATION_SCHEMA = 'ConfirmationId';
export const DRY_RUN_SUFFIX = '/dry_run';
export const DRY_RUN_RESULT_SCHEMA = 'DryRun';
export const APPLIED_SCHEMA = 'Applied';

/** Keywords that bind a schema to the audit lists. */
export const AUDIT_KEYWORDS = ['x-audit-list', 'x-audit-keys', 'x-audit-settings-range'];
/** Vocabulary keywords the admin API may use (curated entry attributes, ADR 0069). */
export const ADMIN_VOCABULARY_KEYWORDS = ['x-vocabulary', 'x-vocabulary-version'];

/** Lists of audit.json that a schema binds by `x-audit-list` (enum) or `x-audit-keys` (property names). */
export const AUDIT_LISTS = [
  'actors', 'processes', 'subject_kinds', 'modes', 'decisions', 'reasons', 'count_keys', 'settings',
  'bean_states', 'placement_kinds', 'placement_events', 'feedback_topics', 'shop_kinds', 'chains',
];

/**
 * The closed lists of the capture routes that are not audit lists (ADR 0088,
 * M11-T3, M11-T21, M11-T25): an enum marks itself `x-admin-enum: <name>` and
 * must equal the list here, ids and order. They are pinned by a test. The
 * shop kind is an audit list (`shop_kinds`, audit/v4; `chains`, audit/v5), not one of these.
 */
export const ADMIN_ENUM_KEYWORD = 'x-admin-enum';
export const ADMIN_ENUMS = {
  angle: ['front', 'back', 'side', 'other'],
  capture_state: ['empty', 'uploaded', 'analysed', 'failed'],
  photo_state: ['pending', 'uploaded', 'person_removed', 'failed'],
  capture_picture_action: ['choose', 'remove'],
  barcode_source: ['catalogue', 'curated', 'open_food_facts'],
  // Since admin 0.6.0 (M11-T4, M11-T32).
  distance_band: ['under_50m', 'under_100m', 'under_250m'],
  cost_unit: ['eurocent'],
  run_state: ['queued', 'running', 'finished', 'stopped', 'failed'],
  proposal_state: ['pending', 'confirmed', 'rejected'],
  // Since admin 0.22.0 (M12-T77, ADR 0121 points 2 and 3): why the Awin scan dropped an item.
  deal_drop_reason: ['unknown_merchant', 'bad_item', 'ended', 'empty_text', 'not_https', 'foreign_host', 'bad_address', 'link_too_long', 'unknown_type', 'bad_code', 'over_limit'],
  highlight_quality: ['good', 'poor'],
  highlight_quality_source: ['operator', 'phones'],
  proposal_attribute: ['process', 'roast_level', 'origin', 'species', 'variety'],
  // Since admin 0.9.0 (M10-T12): the reasons of the tutorial rules file, ids and order, read from it.
  tutorial_text_reason: loadTutorialRules().reasons,
};

/**
 * The write routes that are not a dry-run pair (ADR 0051, ADR 0088 points 4 to
 * 7, addendum 3). The dry run and confirmation_id protect writes that change
 * other records; each of these changes only the capture data of the operator's
 * own visit (a new record, or the bag's own record), so the reason is stated
 * here and a write route not listed has no exemption. Keyed by operationId;
 * the method and route are checked too. `body: false` means the route takes
 * no request body. They take no confirmation_id and have no dry run.
 */
export const ADMIN_OWN_RECORD_WRITES = {
  adminStartVisit: { method: 'post', route: '/admin/visits', body: true, reason: 'creates a new visit record; changes no other record' },
  adminCreateCapture: { method: 'post', route: '/admin/visits/{visit_id}/captures', body: false, reason: 'creates a new, empty bag record in a visit; changes no other record' },
  adminCreateCapturePhoto: { method: 'post', route: '/admin/captures/{capture_id}/photos', body: true, reason: 'issues an upload target for one new photo of the bag; stores nothing until complete' },
  adminCompleteCapturePhoto: { method: 'post', route: '/admin/captures/{capture_id}/photos/{photo_id}/complete', body: false, reason: 'finishes the photo the target was issued for; repeating it changes nothing' },
  adminSetCaptureEan: { method: 'put', route: '/admin/captures/{capture_id}/ean', body: true, reason: 'sets one field of the bag record itself (ADR 0088 addendum 3); not audited separately' },
  adminDeleteCapturePhoto: { method: 'delete', route: '/admin/captures/{capture_id}/photos/{photo_id}', body: false, reason: 'deletes one photo of the operator\'s own capture; not audited separately' },
  adminSetHighlightQuality: { method: 'put', route: '/admin/highlight_pool/{coffee_id}', body: true, reason: 'sets one flag of one catalogue coffee (ADR 0095); reversible, changes no other record, not audited separately' },
  adminDeleteCapture: { method: 'delete', route: '/admin/captures/{capture_id}', body: false, reason: 'deletes the operator\'s own bag and its photos; audited as capture_deleted' },
  // Since admin 0.20.0 (ADR 0118 point 13): the package photo of a curated entry. It reaches users only on publish, which is the dry-run pair.
  adminCreateCuratedPhoto: { method: 'post', route: '/admin/curated_entries/{entry_id}/photos', body: true, reason: 'issues an upload target for one new photo; stores nothing until complete' },
  adminCompleteCuratedPhoto: { method: 'post', route: '/admin/curated_entries/{entry_id}/photos/{photo_id}/complete', body: true, reason: 'sets the uploaded photo in one curated draft, guarded by expected_revision; the app reads only published state; audited as curated_picture_uploaded' },
  // Since admin 0.9.0 (M10-T12, ADR 0092): they change only the operator's draft of one method, which no app route reads until publish; publish is the dry-run pair.
  adminSaveTutorialStep: { method: 'put', route: '/admin/tutorials/{method_id}/steps/{step_id}', body: true, reason: 'writes the operator\'s own draft of one method; the app reads only published state; audited as tutorial_draft_saved' },
  adminDiscardTutorialDraft: { method: 'delete', route: '/admin/tutorials/{method_id}/draft', body: false, reason: 'drops the operator\'s own draft of one method; the published state is unchanged; audited as tutorial_draft_discarded' },
  adminCreateTutorialPhoto: { method: 'post', route: '/admin/tutorials/{method_id}/photos', body: true, reason: 'issues an upload target for one new photo; stores nothing until complete' },
  adminCompleteTutorialPhoto: { method: 'post', route: '/admin/tutorials/{method_id}/photos/{photo_id}/complete', body: false, reason: 'sets the uploaded photo in the operator\'s own draft; repeating it changes nothing; audited as tutorial_photo_set' },
  adminRemoveTutorialStepPhoto: { method: 'delete', route: '/admin/tutorials/{method_id}/steps/{step_id}/photo', body: false, reason: 'unlinks a photo in the operator\'s own draft; the object stays; audited as tutorial_photo_removed' },
  adminRemoveTutorialHeroPhoto: { method: 'delete', route: '/admin/tutorials/{method_id}/hero_photo', body: false, reason: 'unlinks the hero picture in the operator\'s own draft; the object stays; audited as tutorial_photo_removed' },
};

/**
 * A write whose dry run is shared by two writes (ADR 0051 as applied by
 * M11-T21): POST <route>/dry_run takes `action` and the fields named here and
 * serves both POST <route> (choose) and DELETE <route> (remove); DELETE takes
 * confirmation_id as a required query parameter, since a DELETE has no body.
 * Only listed routes may do this.
 */
export const ADMIN_SHARED_DRY_RUNS = {
  '/admin/curated_entries/{entry_id}/capture_picture': { dryRunFields: ['action', 'photo_id'], write: 'post', remove: 'delete' },
};

/**
 * Lists that vocabulary v5 (M4-T6) also defines, in `feedback.json`.
 * audit.json keeps its own copy, so the admin lint needs no vocabulary
 * version; `checkMirroredLists` requires the ids and their order to be equal,
 * so the two cannot drift. A change is a new vocabulary version and
 * `audit/v2/`.
 */
export const MIRRORED_VOCABULARY_LISTS = ['feedback_topics', 'placement_events'];

/** Property names a request body may never carry: the server owns them or they name an identity. */
export const SERVER_OWNED_REQUEST_FIELDS = ['operator_id', 'operator', 'actor', 'audit_id', 'at', 'version', 'expires_at', 'user_id', 'user', 'sub'];

/**
 * Property names that suggest typed text. Allowed only as FeedbackItem.message,
 * the catalogue text fields, and a property that is exactly a `$ref` to a
 * schema of ADMIN_CURATED_TEXT.
 */
export const TEXT_LIKE_NAMES = ['message', 'text', 'note', 'notes', 'comment', 'comments', 'name', 'email', 'address', 'label', 'title', 'body', 'reason', 'description'];

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'];
const ALLOWED_METHODS = ['get', 'post', 'put', 'delete'];
const WRITE_METHODS = ['put', 'post', 'delete', 'patch'];
const JSON_MEDIA_TYPE = 'application/json';
const SCHEMAS_PREFIX = '#/components/schemas/';
const ADMIN_ROUTE = /^\/admin(\/([a-z][a-z0-9_]*|\{[a-z][a-z0-9_]*\}))+$/;
const ENDPOINT_CODES = ['401', '403', '429'];

const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

export function loadAdminOpenApi(file = ADMIN_OPENAPI_FILE) {
  return parseOpenApi(readFileSync(file, 'utf8'));
}
export function loadAudit(version = AUDIT_VERSION, dir = AUDIT_DIR) {
  return readJson(join(dir, `v${version}`, 'audit.json'));
}
export function loadAuditSchema(dir = AUDIT_DIR) {
  return readJson(join(dir, 'schema', 'audit.schema.json'));
}

export function validateAudit(content, schema) {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const check = ajv.compile(schema);
  if (check(content)) return [];
  return check.errors.map((error) => `audit.json: ${error.instancePath || '/'} ${error.message}`);
}

const idsOf = (list) => list.map((entry) => entry.id);

/**
 * A new audit version only appends: every list of `previous` is a prefix of
 * the same list of `next` (entries equal, same order), so no id is removed,
 * renamed, reordered or changed. Removing or renaming one needs an ADR.
 */
export function checkAuditSuccession(previous, next) {
  const problems = [];
  if (next.version !== previous.version + 1) problems.push(`version ${next.version} does not follow ${previous.version}`);
  for (const [name, list] of Object.entries(previous.lists)) {
    const head = (next.lists[name] ?? []).slice(0, list.length);
    if (JSON.stringify(head) !== JSON.stringify(list)) problems.push(`${name}: version ${next.version} does not start with the entries of version ${previous.version}`);
  }
  return problems;
}

/**
 * The audit lists: snake_case, unique ids; the reasons and count keys start
 * with the eight plausibility reason ids of ADR 0035 in order; every setting's
 * bounds are consistent. Ids are stable forever; removing or renaming one is
 * breaking and needs an ADR.
 */
export function checkAuditLists(content, reasonIds = REASON_IDS) {
  const problems = [];
  for (const [name, list] of Object.entries(content.lists)) {
    const seen = new Set();
    for (const id of idsOf(list)) {
      if (!ID_PATTERN.test(id)) problems.push(`${name}: ${id} is not snake_case`);
      if (seen.has(id)) problems.push(`${name}: ${id} is listed twice`);
      seen.add(id);
    }
  }
  for (const name of ['reasons', 'count_keys']) {
    const head = idsOf(content.lists[name]).slice(0, reasonIds.length);
    if (JSON.stringify(head) !== JSON.stringify(reasonIds)) {
      problems.push(`${name} must start with the plausibility reason ids of ADR 0035 (${reasonIds.join(', ')})`);
    }
  }
  for (const setting of content.lists.settings) {
    if (setting.minimum > setting.maximum) problems.push(`settings.${setting.id}: minimum is above maximum`);
    if ((setting.maximum - setting.minimum) % setting.step !== 0) problems.push(`settings.${setting.id}: the bounds are not a whole number of steps apart`);
  }
  if (content.lists.settings.some((setting) => setting.id === 'min_raters')) {
    problems.push('settings: min_raters is invariant 4 (CLAUDE.md) and may never be tunable');
  }
  return problems;
}

/** Evaluates `300000` or `5 * 60 * 1000` from a TypeScript constant; undefined if it is anything else. */
function constantValue(text, name) {
  const match = new RegExp(`export const ${name} = ([0-9 *+()]+);`).exec(text);
  if (!match) return undefined;
  return Function(`"use strict"; return (${match[1]});`)();
}

/**
 * Each setting names a constant of backend/src/aggregation/config.ts. The
 * constant must exist, and its current value must lie inside the setting's
 * bounds and on its step, so the contract's bounds contain the shipped value.
 */
export function checkSettingsAgainstConfig(content, configText) {
  const problems = [];
  for (const setting of content.lists.settings) {
    const value = constantValue(configText, setting.config);
    if (!Number.isInteger(value)) {
      problems.push(`settings.${setting.id}: config.ts has no whole-number constant ${setting.config}`);
      continue;
    }
    if (value < setting.minimum || value > setting.maximum) {
      problems.push(`settings.${setting.id}: config.ts ${setting.config} = ${value} is outside ${setting.minimum}..${setting.maximum}`);
    }
    if ((value - setting.minimum) % setting.step !== 0) {
      problems.push(`settings.${setting.id}: config.ts ${setting.config} = ${value} is not on the step ${setting.step}`);
    }
  }
  return problems;
}

/** Lists that the vocabulary also defines must be equal in ids and order. `lists` is `context.lists` of lib/openapi.mjs. */
export function checkMirroredLists(content, lists) {
  const problems = [];
  for (const name of MIRRORED_VOCABULARY_LISTS) {
    if (!Object.hasOwn(lists, name)) continue;
    if (JSON.stringify(idsOf(content.lists[name])) !== JSON.stringify(lists[name])) {
      problems.push(`${name}: differs from the published vocabulary list of the same name (${lists[name].join(', ')})`);
    }
  }
  return problems;
}

// ---- The document ----

function allRefs(doc) {
  const refs = [];
  const walk = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => walk(child, [...path, i]));
    else if (isMap(node)) {
      for (const [key, child] of Object.entries(node)) {
        if (key === '$ref') refs.push({ ref: child, path });
        else walk(child, [...path, key]);
      }
    }
  };
  walk(doc, []);
  return refs;
}

const derefNode = (doc, node) => {
  let current = node;
  for (let i = 0; i < 10 && isMap(current) && typeof current.$ref === 'string'; i += 1) current = resolveRef(doc, current.$ref);
  return current;
};

/** Every component schema name reachable from `node` through `$ref`s, plus the node's own refs. */
function reachableSchemas(doc, node) {
  const names = new Set();
  const walk = (value) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (isMap(value)) {
      for (const [key, child] of Object.entries(value)) {
        if (key === '$ref' && typeof child === 'string') {
          if (child.startsWith(SCHEMAS_PREFIX)) {
            const name = child.slice(SCHEMAS_PREFIX.length);
            if (names.has(name)) continue;
            names.add(name);
          }
          const target = resolveRef(doc, child);
          if (target !== undefined) walk(target);
        } else walk(child);
      }
    }
  };
  walk(node);
  return names;
}

const operations = (doc) => {
  const found = [];
  for (const [route, item] of Object.entries(isMap(doc?.paths) ? doc.paths : {})) {
    for (const method of HTTP_METHODS) if (isMap(item?.[method])) found.push({ route, method, op: item[method], where: `${method.toUpperCase()} ${route}` });
  }
  return found;
};

const requestSchemaOf = (doc, op) => {
  const body = derefNode(doc, op.requestBody);
  return derefNode(doc, body?.content?.[JSON_MEDIA_TYPE]?.schema);
};

/**
 * Structure of the operator API: OpenAPI 3.1, the bearer scheme required on
 * every route (there is no route without a token), `/admin/...` paths, get and
 * post only, 401, 403 and 429 on every operation, JSON only, and the write
 * protocol: every POST that is not a dry run requires `confirmation_id` (the
 * ConfirmationId schema) in its body, answers 409 and returns Applied; each has
 * a sibling `<route>/dry_run` POST with the same fields minus confirmation_id
 * that returns DryRun (which carries a confirmation_id); no dry run exists
 * without its write. No request carries a field the server owns.
 */
export function checkAdminStructure(doc) {
  const problems = [];
  if (!isMap(doc)) return ['document is not an object'];
  const allowedTop = ['openapi', 'info', 'jsonSchemaDialect', 'paths', 'components', 'security'];
  for (const key of Object.keys(doc)) if (!allowedTop.includes(key) && !key.startsWith('x-')) problems.push(`unknown top-level key ${key}`);
  if (typeof doc.openapi !== 'string' || !/^3\.1\.\d+$/.test(doc.openapi)) problems.push(`openapi must be 3.1.x, got ${JSON.stringify(doc.openapi)}`);
  if (!isMap(doc.info) || typeof doc.info.title !== 'string' || typeof doc.info.version !== 'string') problems.push('info needs title and version');
  if (doc.jsonSchemaDialect !== 'https://json-schema.org/draft/2020-12/schema') problems.push('jsonSchemaDialect must be JSON Schema 2020-12');

  const scheme = doc.components?.securitySchemes?.bearerAuth;
  if (!isMap(scheme) || scheme.type !== 'http' || scheme.scheme !== 'bearer' || scheme.bearerFormat !== 'JWT') {
    problems.push('components.securitySchemes.bearerAuth must be http bearer with bearerFormat JWT');
  }
  if (Object.keys(doc.components?.securitySchemes ?? {}).join() !== 'bearerAuth') problems.push('bearerAuth must be the only security scheme');
  const isBearerOnly = (security) =>
    Array.isArray(security) && security.length === 1 && isMap(security[0]) && Object.keys(security[0]).join() === 'bearerAuth' && Array.isArray(security[0].bearerAuth);
  if (!isBearerOnly(doc.security)) problems.push('top-level security must be [{ bearerAuth: [] }]');

  const refs = allRefs(doc);
  for (const { ref, path } of refs) {
    if (resolveRef(doc, ref) === undefined) problems.push(`#/${path.join('/')}: $ref ${JSON.stringify(ref)} does not resolve`);
  }
  const used = new Set(refs.map(({ ref }) => ref));
  for (const name of Object.keys(doc.components?.schemas ?? {})) if (!used.has(SCHEMAS_PREFIX + name)) problems.push(`components.schemas.${name} is never used`);

  if (!isMap(doc.paths) || Object.keys(doc.paths).length === 0) return [...problems, 'paths is empty'];
  const ops = operations(doc);
  const operationIds = new Set();

  for (const [route, item] of Object.entries(doc.paths)) {
    if (!ADMIN_ROUTE.test(route)) problems.push(`path ${route}: must start with /admin and use lowercase segments or {snake_case} parameters`);
    for (const key of Object.keys(item ?? {})) if (!ALLOWED_METHODS.includes(key)) problems.push(`path ${route}: ${key} is not allowed (get, post, put and delete only)`);
  }
  for (const [operationId, own] of Object.entries(ADMIN_OWN_RECORD_WRITES)) {
    const found = ops.find((o) => o.op.operationId === operationId);
    if (!found) problems.push(`${operationId}: listed in ADMIN_OWN_RECORD_WRITES but not in the document`);
    else if (found.method !== own.method || found.route !== own.route) problems.push(`${operationId}: must be ${own.method.toUpperCase()} ${own.route} (ADMIN_OWN_RECORD_WRITES)`);
    if (typeof own.reason !== 'string' || own.reason.length < 10) problems.push(`${operationId}: an exempt write states its reason`);
  }
  for (const [route, shared] of Object.entries(ADMIN_SHARED_DRY_RUNS)) {
    if (!isMap(doc.paths[route]?.[shared.write]) || !isMap(doc.paths[route]?.[shared.remove]) || !isMap(doc.paths[route + DRY_RUN_SUFFIX]?.post)) {
      problems.push(`${route}: ADMIN_SHARED_DRY_RUNS needs ${shared.write}, ${shared.remove} and ${DRY_RUN_SUFFIX}`);
    }
  }

  for (const { route, method, op, where } of ops) {
    if (typeof op.operationId !== 'string' || !/^admin[A-Z][A-Za-z0-9]*$/.test(op.operationId)) problems.push(`${where}: operationId must be camelCase and start with admin`);
    else if (operationIds.has(op.operationId)) problems.push(`${where}: duplicate operationId ${op.operationId}`);
    else operationIds.add(op.operationId);
    if ('security' in op) problems.push(`${where}: overrides security; every admin route needs the operator token`);

    const templateParams = [...route.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    const params = (op.parameters ?? []).map((p) => derefNode(doc, p));
    const seen = new Set();
    for (const param of params) {
      if (!isMap(param) || typeof param.name !== 'string' || !['path', 'query'].includes(param.in) || param.schema === undefined) {
        problems.push(`${where}: parameter needs name, in (path or query) and schema`);
        continue;
      }
      if (seen.has(`${param.in}:${param.name}`)) problems.push(`${where}: duplicate parameter ${param.name}`);
      seen.add(`${param.in}:${param.name}`);
      if (param.in === 'path' && (param.required !== true || !templateParams.includes(param.name))) problems.push(`${where}: path parameter ${param.name} must be required and in the path`);
    }
    for (const name of templateParams) if (!seen.has(`path:${name}`)) problems.push(`${where}: path parameter ${name} is not declared`);

    if (op.requestBody !== undefined) {
      const body = derefNode(doc, op.requestBody);
      if (!isMap(body) || body.required !== true) problems.push(`${where}: requestBody must be required`);
      if (Object.keys(isMap(body?.content) ? body.content : {}).join() !== JSON_MEDIA_TYPE) problems.push(`${where}: requestBody must be ${JSON_MEDIA_TYPE} only`);
      if (method === 'get' || method === 'delete') problems.push(`${where}: ${method.toUpperCase()} must not have a body`);
    } else if (method === 'post' && ADMIN_OWN_RECORD_WRITES[op.operationId]?.body !== false) {
      problems.push(`${where}: a POST needs a request body`);
    }
    const ownWrite = ADMIN_OWN_RECORD_WRITES[op.operationId];
    if (ownWrite?.body === false && op.requestBody !== undefined) problems.push(`${where}: ${op.operationId} takes no body (ADMIN_OWN_RECORD_WRITES)`);
    if (ownWrite?.body === true && op.requestBody === undefined) problems.push(`${where}: ${op.operationId} takes a body (ADMIN_OWN_RECORD_WRITES)`);

    const responses = isMap(op.responses) ? op.responses : {};
    if (!Object.keys(responses).some((code) => /^2\d\d$/.test(code))) problems.push(`${where}: no success response`);
    if (ADMIN_RAW_RESPONSES[op.operationId] !== undefined && method !== 'get') problems.push(`${where}: only a GET may answer ${ADMIN_RAW_RESPONSES[op.operationId]}`);
    for (const code of ENDPOINT_CODES) if (!(code in responses)) problems.push(`${where}: no ${code} response`);
    for (const [code, raw] of Object.entries(responses)) {
      const response = derefNode(doc, raw);
      if (!/^[1-5]\d\d$/.test(code)) problems.push(`${where}: response code ${code} is not a status code`);
      if (!isMap(response) || typeof response.description !== 'string') {
        problems.push(`${where} ${code}: response needs a description`);
        continue;
      }
      for (const [mediaType, media] of Object.entries(isMap(response.content) ? response.content : {})) {
        const raw = ADMIN_RAW_RESPONSES[op.operationId];
        const isRaw = raw !== undefined && mediaType === raw && method === 'get' && /^2\d\d$/.test(code);
        if (mediaType !== JSON_MEDIA_TYPE && !isRaw) problems.push(`${where} ${code}: media type ${mediaType} is not allowed`);
        if (!isMap(media) || media.schema === undefined) problems.push(`${where} ${code}: ${mediaType} has no schema`);
        const schema = media?.schema;
        if (isRaw && !(isMap(schema) && Object.keys(schema).sort().join() === 'contentMediaType,type' && schema.type === 'string' && schema.contentMediaType === raw)) {
          problems.push(`${where} ${code}: a ${raw} body must be exactly { type: string, contentMediaType: ${raw} }`);
        }
      }
    }
  }

  // ---- The write protocol ----
  const dryRunRoutes = ops.filter(({ route }) => route.endsWith(DRY_RUN_SUFFIX));
  for (const { route, method, op, where } of ops) {
    const isDryRun = route.endsWith(DRY_RUN_SUFFIX);
    const isWrite = WRITE_METHODS.includes(method);
    if (isDryRun && method !== 'post') problems.push(`${where}: a dry-run route is POST only`);
    if (!isDryRun && !isWrite) {
      if (op.requestBody !== undefined) problems.push(`${where}: a read route takes no body`);
      continue;
    }
    const schema = requestSchemaOf(doc, op);
    const properties = isMap(schema?.properties) ? schema.properties : {};
    const own = ADMIN_OWN_RECORD_WRITES[op.operationId];
    if (own !== undefined && !isDryRun) {
      // Exempt by name, with a stated reason: no confirmation_id, no dry run, no Applied.
      if (CONFIRMATION_PROPERTY in properties) problems.push(`${where}: an exempt write takes no ${CONFIRMATION_PROPERTY}`);
      if ((op.parameters ?? []).some((p) => derefNode(doc, p)?.name === CONFIRMATION_PROPERTY)) problems.push(`${where}: an exempt write takes no ${CONFIRMATION_PROPERTY}`);
      if (dryRunRoutes.some((d) => d.route === route + DRY_RUN_SUFFIX)) problems.push(`${where}: an exempt write has no dry-run route`);
      continue;
    }
    const sharedRoute = ADMIN_SHARED_DRY_RUNS[route];
    if (sharedRoute !== undefined && method === sharedRoute.remove) {
      const query = (op.parameters ?? []).map((p) => derefNode(doc, p)).find((p) => p?.name === CONFIRMATION_PROPERTY);
      if (query?.in !== 'query' || query.required !== true || query.schema?.$ref !== SCHEMAS_PREFIX + CONFIRMATION_SCHEMA) {
        problems.push(`${where}: must take ${CONFIRMATION_PROPERTY} as a required query parameter ($ref ${SCHEMAS_PREFIX}${CONFIRMATION_SCHEMA})`);
      }
      if (!('409' in (op.responses ?? {}))) problems.push(`${where}: a write route must answer 409 for a refused confirmation`);
      const done = derefNode(doc, op.responses?.['200']);
      if (done?.content?.[JSON_MEDIA_TYPE]?.schema?.$ref !== SCHEMAS_PREFIX + APPLIED_SCHEMA) problems.push(`${where}: 200 must return $ref ${SCHEMAS_PREFIX}${APPLIED_SCHEMA}`);
      continue;
    }
    if (isDryRun) {
      if (CONFIRMATION_PROPERTY in properties) problems.push(`${where}: a dry run must not take ${CONFIRMATION_PROPERTY}`);
      const ok = derefNode(doc, op.responses?.['200']);
      if (ok?.content?.[JSON_MEDIA_TYPE]?.schema?.$ref !== SCHEMAS_PREFIX + DRY_RUN_RESULT_SCHEMA) problems.push(`${where}: 200 must return $ref ${SCHEMAS_PREFIX}${DRY_RUN_RESULT_SCHEMA}`);
      const writePath = route.slice(0, -DRY_RUN_SUFFIX.length);
      const write = doc.paths[writePath]?.post;
      if (!isMap(write)) {
        problems.push(`${where}: there is no POST ${writePath} for this dry run`);
        continue;
      }
      const writeProps = Object.keys(requestSchemaOf(doc, write)?.properties ?? {}).filter((name) => name !== CONFIRMATION_PROPERTY);
      const shared = ADMIN_SHARED_DRY_RUNS[writePath];
      if (shared !== undefined) {
        if (JSON.stringify(Object.keys(properties)) !== JSON.stringify(shared.dryRunFields)) problems.push(`${where}: its fields (${Object.keys(properties).join(', ')}) must be ${shared.dryRunFields.join(', ')} (ADMIN_SHARED_DRY_RUNS)`);
        for (const name of writeProps) {
          if (name in properties && JSON.stringify(properties[name]) !== JSON.stringify(requestSchemaOf(doc, write)?.properties?.[name])) problems.push(`${where}: field ${name} differs from POST ${writePath}`);
        }
        continue;
      }
      if (JSON.stringify(writeProps) !== JSON.stringify(Object.keys(properties))) {
        problems.push(`${where}: its fields (${Object.keys(properties).join(', ')}) must equal those of POST ${writePath} without ${CONFIRMATION_PROPERTY} (${writeProps.join(', ')})`);
      }
      for (const name of writeProps) {
        const a = JSON.stringify(properties[name]);
        const b = JSON.stringify(requestSchemaOf(doc, write)?.properties?.[name]);
        if (a !== b) problems.push(`${where}: field ${name} differs from POST ${writePath}`);
      }
      continue;
    }
    // A write route.
    if (method !== 'post') problems.push(`${where}: writes are POST only (an own-record write is listed in ADMIN_OWN_RECORD_WRITES)`);
    if (!isMap(schema) || !(schema.required ?? []).includes(CONFIRMATION_PROPERTY) || properties[CONFIRMATION_PROPERTY]?.$ref !== SCHEMAS_PREFIX + CONFIRMATION_SCHEMA) {
      problems.push(`${where}: a write route must require ${CONFIRMATION_PROPERTY} ($ref ${SCHEMAS_PREFIX}${CONFIRMATION_SCHEMA}) in its body`);
    }
    if (!('409' in (op.responses ?? {}))) problems.push(`${where}: a write route must answer 409 for a refused confirmation`);
    const ok = derefNode(doc, op.responses?.['200']);
    if (ok?.content?.[JSON_MEDIA_TYPE]?.schema?.$ref !== SCHEMAS_PREFIX + APPLIED_SCHEMA) problems.push(`${where}: 200 must return $ref ${SCHEMAS_PREFIX}${APPLIED_SCHEMA}`);
    if (!dryRunRoutes.some((d) => d.route === route + DRY_RUN_SUFFIX && d.method === 'post')) problems.push(`${where}: no dry-run route POST ${route}${DRY_RUN_SUFFIX}`);
  }
  const dryRun = doc.components?.schemas?.[DRY_RUN_RESULT_SCHEMA];
  if (!isMap(dryRun) || !(dryRun.required ?? []).includes(CONFIRMATION_PROPERTY) || dryRun.properties?.[CONFIRMATION_PROPERTY]?.$ref !== SCHEMAS_PREFIX + CONFIRMATION_SCHEMA) {
    problems.push(`components.schemas.${DRY_RUN_RESULT_SCHEMA}: must require ${CONFIRMATION_PROPERTY}`);
  }
  if (!ops.some(({ method }) => WRITE_METHODS.includes(method))) problems.push('the document has no write route; the write protocol is untested');

  // Fields the server owns, and text-like names, in every request body.
  for (const { op, where } of ops) {
    if (op.requestBody === undefined) continue;
    for (const name of reachableSchemas(doc, op.requestBody)) {
      for (const property of Object.keys(doc.components?.schemas?.[name]?.properties ?? {})) {
        if (SERVER_OWNED_REQUEST_FIELDS.includes(property)) problems.push(`${where}: request field ${property} is owned by the server or names an identity`);
      }
    }
  }
  return problems;
}

/** Every node that holds the free-text marker with a value other than curated, tutorial or operator (their own checks'), with its path. */
function markedNodes(doc) {
  const found = [];
  const walk = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => walk(child, [...path, i]));
    else if (isMap(node)) {
      if (ADMIN_FREE_TEXT_KEYWORD in node && node[ADMIN_FREE_TEXT_KEYWORD] !== CURATED_MARKER && node[ADMIN_FREE_TEXT_KEYWORD] !== TUTORIAL_MARKER && node[ADMIN_FREE_TEXT_KEYWORD] !== OPERATOR_MARKER) found.push({ node, path });
      for (const [key, child] of Object.entries(node)) walk(child, [...path, key]);
    }
  };
  walk(doc, []);
  return found;
}

/**
 * The feedback message is the only free text in the API: exactly one node
 * carries `x-free-text: feedback`; it is FeedbackItem.message, a string with
 * `readOnly: true`, a maxLength of 1 to 1000 and no enum, pattern or format;
 * no request body, parameter or callback reaches it through any `$ref`; and no
 * operation but GET /admin/feedback (adminListFeedback) returns FeedbackItem.
 * No other property is named like text (message, note, name, email, ...), so a
 * second text field cannot hide behind an unmarked pattern.
 */
export function checkAdminFreeText(doc) {
  const problems = [];
  const marked = markedNodes(doc);
  const where = (path) => '#/' + path.join('/');
  const pathOf = (f) => ['components', 'schemas', f.schema, 'properties', f.property];
  const own = ADMIN_USER_TEXT.map((f) => where(pathOf(f)));

  for (const { node, path } of marked) {
    const field = ADMIN_USER_TEXT.find((f) => where(pathOf(f)) === where(path));
    if (field === undefined) {
      problems.push(`${where(path)}: ${ADMIN_FREE_TEXT_KEYWORD} is only allowed on ${own.join(' and on ')}`);
      continue;
    }
    if (node[ADMIN_FREE_TEXT_KEYWORD] !== field.marker) problems.push(`${where(path)}: ${ADMIN_FREE_TEXT_KEYWORD} must be ${field.marker}`);
    if (node.type !== 'string') problems.push(`${where(path)}: ${ADMIN_FREE_TEXT_KEYWORD} is only allowed on a string`);
    if (node.readOnly !== true) problems.push(`${where(path)}: the free text must be readOnly: true (response only)`);
    if (!Number.isInteger(node.maxLength) || node.maxLength < 1 || node.maxLength > field.maxLength) problems.push(`${where(path)}: the free text needs a maxLength from 1 to ${field.maxLength}`);
    if ('enum' in node || 'pattern' in node || 'format' in node) problems.push(`${where(path)}: the free text has no enum, pattern or format`);
  }
  if (marked.length > ADMIN_USER_TEXT.length) problems.push(`${marked.length} fields carry ${ADMIN_FREE_TEXT_KEYWORD}; only ${own.join(' and ')} may`);
  for (const field of ADMIN_USER_TEXT) {
    if (!marked.some(({ path }) => where(path) === where(pathOf(field)))) problems.push(`no field ${where(pathOf(field))} carries ${ADMIN_FREE_TEXT_KEYWORD}: ${field.marker}; the ${field.name} is missing`);
    if (!isMap(doc?.components?.schemas?.[field.schema]?.properties?.[field.property])) problems.push(`components.schemas.${field.schema}.properties.${field.property}: missing`);

    // Response only: nothing a client sends reaches the marked schema.
    const { schema, operation, label } = field;
    const reaches = (node) => reachableSchemas(doc, node).has(schema);
    for (const { op, where: at } of operations(doc)) {
      for (const key of ['requestBody', 'parameters', 'callbacks']) {
        if (op[key] !== undefined && reaches(op[key])) problems.push(`${at}: the ${key} reaches ${schema}; the ${label} is response-only`);
      }
      if (op.operationId !== operation && op.responses !== undefined && reaches(op.responses)) {
        problems.push(`${at}: its responses reach ${schema}; only ${operation} may return the ${label}`);
      }
    }
    for (const kind of ['requestBodies', 'parameters', 'callbacks']) {
      for (const [name, value] of Object.entries(isMap(doc?.components?.[kind]) ? doc.components[kind] : {})) {
        if (reaches(value)) problems.push(`components.${kind}.${name}: reaches ${schema}; the ${label} is response-only`);
      }
    }
    const route = operations(doc).find(({ op }) => op.operationId === operation);
    if (!route || route.method !== 'get') problems.push(`${operation} must be a GET route`);
  }

  // No other property is named like text.
  const curatedRefs = ADMIN_CURATED_TEXT.map((f) => SCHEMAS_PREFIX + f.schema);
  const operatorRefs = ADMIN_OPERATOR_TEXT.map((f) => SCHEMAS_PREFIX + f.schema);
  const awinRefs = AWIN_TEXT.map((f) => SCHEMAS_PREFIX + f.schema);
  forEachSchema(doc, (schema, path) => {
    if (!isMap(schema?.properties)) return;
    for (const [name, child] of Object.entries(schema.properties)) {
      const isCatalogueText = path.length === 1 && ADMIN_CATALOGUE_TEXT.some((f) => path[0] === SCHEMAS_PREFIX + f.schema && name === f.property);
      const isCuratedText = isMap(child) && [...curatedRefs, ...operatorRefs, ...awinRefs].includes(child.$ref) && Object.keys(child).every((k) => ['$ref', 'description'].includes(k));
      const isUserText = ADMIN_USER_TEXT.some((f) => path[0] === SCHEMAS_PREFIX + f.schema && name === f.property);
      if (TEXT_LIKE_NAMES.includes(name) && !isCatalogueText && !isCuratedText && !isUserText) {
        problems.push(`${path.join('/')}: property ${name} is named like text; the feedback message is the only text`);
      }
    }
  });
  return problems;
}

/**
 * Catalogue text: the marker `x-free-text-from` sits on the fields of
 * ADMIN_CATALOGUE_TEXT and nowhere else, with their source; each of those
 * fields carries it; no request body, parameter or callback reaches such text
 * or a response-only field (country_code); and only the listed operations
 * return the schemas that hold it. readOnly and maxLength are lintSchemas'.
 */
export function checkAdminCatalogueText(doc) {
  const problems = [];
  const pathOf = (f) => `#/components/schemas/${f.schema}/properties/${f.property}`;
  const walk = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => walk(child, [...path, i]));
    else if (isMap(node)) {
      const at = '#/' + path.join('/');
      // Awin's deal text has its own table and check (checkAdminAwinText).
      const isAwinText = AWIN_TEXT.some((f) => at === `#/components/schemas/${f.schema}`);
      if (FREE_TEXT_KEYWORD in node && !isAwinText && !ADMIN_CATALOGUE_TEXT.some((f) => pathOf(f) === at)) {
        problems.push(`${at}: ${FREE_TEXT_KEYWORD} is only allowed on ${ADMIN_CATALOGUE_TEXT.map(pathOf).join(', ')}`);
      }
      for (const [key, child] of Object.entries(node)) walk(child, [...path, key]);
    }
  };
  walk(doc, []);
  for (const field of ADMIN_CATALOGUE_TEXT) {
    const node = doc?.components?.schemas?.[field.schema]?.properties?.[field.property];
    if (node?.[FREE_TEXT_KEYWORD] !== field.source) problems.push(`${pathOf(field)}: must carry ${FREE_TEXT_KEYWORD}: ${field.source}`);
  }
  for (const { op, where } of operations(doc)) {
    if (op.responses === undefined) continue;
    const reached = reachableSchemas(doc, op.responses);
    for (const field of ADMIN_CATALOGUE_TEXT) {
      if (reached.has(field.schema) && !field.operations.includes(op.operationId)) {
        problems.push(`${where}: its responses reach ${field.schema}; only ${field.operations.join(', ')} may return it`);
      }
    }
  }
  return [...new Set([...problems, ...findRequestFreeText(doc, ADMIN_RESPONSE_ONLY_FIELDS), ...checkResponseOnlyFields(doc, ADMIN_RESPONSE_ONLY_FIELDS)])];
}

/**
 * The typed curated text (ADR 0060, ADR 0069). Fails if
 * - `x-free-text: curated` sits anywhere but on the schemas of
 *   ADMIN_CURATED_TEXT, or one of them lacks it, or one is not a string of
 *   exactly its maxLength, minLength 1, without enum, pattern, format, readOnly
 *   or `x-free-text-from`;
 * - a request body of any operation not in its `requests` reaches it, or any
 *   parameter, callback or components.requestBodies/parameters/callbacks entry;
 * - a response of any operation not in its `responses` reaches it, or a
 *   components.responses entry does.
 */
export function checkAdminCuratedText(doc) {
  const problems = [];
  const pointers = ADMIN_CURATED_TEXT.map((f) => `components/schemas/${f.schema}`);
  const scan = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => scan(child, [...path, i]));
    else if (isMap(node)) {
      if (node[ADMIN_FREE_TEXT_KEYWORD] === CURATED_MARKER && !pointers.includes(path.join('/'))) {
        problems.push(`#/${path.join('/')}: ${ADMIN_FREE_TEXT_KEYWORD}: ${CURATED_MARKER} is allowed only on ${pointers.map((p) => `#/${p}`).join(', ')}`);
      }
      for (const [key, child] of Object.entries(node)) scan(child, [...path, key]);
    }
  };
  scan(doc, []);
  for (const field of ADMIN_CURATED_TEXT) {
    const schema = doc?.components?.schemas?.[field.schema];
    const where = `#/components/schemas/${field.schema}`;
    if (!isMap(schema)) {
      problems.push(`${where}: missing (the typed curated text of ADR 0069)`);
      continue;
    }
    if (schema[ADMIN_FREE_TEXT_KEYWORD] !== CURATED_MARKER) problems.push(`${where}: must carry ${ADMIN_FREE_TEXT_KEYWORD}: ${CURATED_MARKER}`);
    if (schema.type !== 'string') problems.push(`${where}: curated text is a string`);
    if (schema.maxLength !== field.maxLength) problems.push(`${where}: curated text needs maxLength ${field.maxLength}`);
    if (schema.minLength !== 1) problems.push(`${where}: curated text needs minLength 1`);
    for (const key of ['enum', 'pattern', 'format', 'readOnly', FREE_TEXT_KEYWORD, 'contentMediaType']) {
      if (key in schema) problems.push(`${where}: curated text takes no ${key}`);
    }
  }
  const reaches = (node, name) => reachableSchemas(doc, node).has(name);
  for (const { op, where } of operations(doc)) {
    for (const field of ADMIN_CURATED_TEXT) {
      if (op.requestBody !== undefined && reaches(op.requestBody, field.schema) && !field.requests.includes(op.operationId)) {
        problems.push(`${where}: its request body reaches ${field.schema}; only ${field.requests.join(', ')} take it`);
      }
      for (const key of ['parameters', 'callbacks']) {
        if (op[key] !== undefined && reaches(op[key], field.schema)) problems.push(`${where}: its ${key} reach ${field.schema}`);
      }
      if (op.responses !== undefined && reaches(op.responses, field.schema) && !field.responses.includes(op.operationId)) {
        problems.push(`${where}: its responses reach ${field.schema}; only ${field.responses.join(', ')} return it`);
      }
    }
  }
  for (const kind of ['requestBodies', 'parameters', 'callbacks', 'responses']) {
    for (const [name, value] of Object.entries(isMap(doc?.components?.[kind]) ? doc.components[kind] : {})) {
      for (const field of ADMIN_CURATED_TEXT) {
        if (reaches(value, field.schema)) problems.push(`components.${kind}.${name}: reaches ${field.schema}`);
      }
    }
  }
  return [...new Set(problems)];
}

/**
 * The typed tutorial text (ADR 0092). Fails if
 * - `x-free-text: tutorial` sits anywhere but on ADMIN_TUTORIAL_TEXT.schema, or that schema lacks it, is not a
 *   string with minLength 1 and the maxLength of the rules file, or has enum, pattern, format, readOnly,
 *   `x-free-text-from` or contentMediaType;
 * - a `$ref` to it sits on any property but text_en or text_de, or such a property is not exactly that `$ref`;
 * - a request body of any operation not in `requests` reaches it, or any parameter, callback or
 *   components.requestBodies/parameters/callbacks entry;
 * - a response of any operation not in `responses` reaches it, or a components.responses entry does.
 */
export function checkAdminTutorialText(doc, maxLength = ADMIN_TUTORIAL_TEXT.maxLength) {
  const problems = [];
  const { schema: name, requests, responses, properties } = ADMIN_TUTORIAL_TEXT;
  const own = `components/schemas/${name}`;
  const scan = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => scan(child, [...path, i]));
    else if (isMap(node)) {
      if (node[ADMIN_FREE_TEXT_KEYWORD] === TUTORIAL_MARKER && path.join('/') !== own) {
        problems.push(`#/${path.join('/')}: ${ADMIN_FREE_TEXT_KEYWORD}: ${TUTORIAL_MARKER} is allowed only on #/${own}`);
      }
      if (node.$ref === SCHEMAS_PREFIX + name) {
        const holder = path[path.length - 1];
        if (!properties.includes(holder) || path[path.length - 2] !== 'properties' || Object.keys(node).some((k) => !['$ref', 'description'].includes(k))) {
          problems.push(`#/${path.join('/')}: ${name} is referenced only as exactly the property ${properties.join(' or ')}`);
        }
      }
      for (const [key, child] of Object.entries(node)) scan(child, [...path, key]);
    }
  };
  scan(doc, []);
  const schema = doc?.components?.schemas?.[name];
  const where = `#/${own}`;
  if (!isMap(schema)) problems.push(`${where}: missing (the typed tutorial text of ADR 0092)`);
  else {
    if (schema[ADMIN_FREE_TEXT_KEYWORD] !== TUTORIAL_MARKER) problems.push(`${where}: must carry ${ADMIN_FREE_TEXT_KEYWORD}: ${TUTORIAL_MARKER}`);
    if (schema.type !== 'string') problems.push(`${where}: tutorial text is a string`);
    if (schema.maxLength !== maxLength) problems.push(`${where}: tutorial text needs maxLength ${maxLength} (the limit of tutorial-rules.v1.json)`);
    if (schema.minLength !== 1) problems.push(`${where}: tutorial text needs minLength 1`);
    for (const key of ['enum', 'pattern', 'format', 'readOnly', FREE_TEXT_KEYWORD, 'contentMediaType']) {
      if (key in schema) problems.push(`${where}: tutorial text takes no ${key}`);
    }
  }
  const reaches = (node) => reachableSchemas(doc, node).has(name);
  for (const { op, where: at } of operations(doc)) {
    if (op.requestBody !== undefined && reaches(op.requestBody) && !requests.includes(op.operationId)) {
      problems.push(`${at}: its request body reaches ${name}; only ${requests.join(', ')} take it`);
    }
    for (const key of ['parameters', 'callbacks']) {
      if (op[key] !== undefined && reaches(op[key])) problems.push(`${at}: its ${key} reach ${name}`);
    }
    if (op.responses !== undefined && reaches(op.responses) && !responses.includes(op.operationId)) {
      problems.push(`${at}: its responses reach ${name}; only ${responses.join(', ')} return it`);
    }
  }
  for (const kind of ['requestBodies', 'parameters', 'callbacks', 'responses']) {
    for (const [entry, value] of Object.entries(isMap(doc?.components?.[kind]) ? doc.components[kind] : {})) {
      if (reaches(value)) problems.push(`components.${kind}.${entry}: reaches ${name}`);
    }
  }
  return [...new Set(problems)];
}

/**
 * The operator text (ADR 0084; since 0.16.0). Fails if
 * - `x-free-text: operator` sits anywhere but on the schemas of ADMIN_OPERATOR_TEXT, or one of them lacks it, or one
 *   is not a string with exactly its minLength, maxLength and pattern, or has enum, format, readOnly,
 *   `x-free-text-from` or contentMediaType (a field without a pattern in the table takes none);
 * - a request body of any operation not in its `requests` reaches it, or any parameter, callback or
 *   components.requestBodies/parameters/callbacks entry;
 * - a response of any operation not in its `responses` reaches it, or a components.responses entry does.
 */
export function checkAdminOperatorText(doc, table = ADMIN_OPERATOR_TEXT) {
  const problems = [];
  const pointers = table.map((f) => `components/schemas/${f.schema}`);
  const scan = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => scan(child, [...path, i]));
    else if (isMap(node)) {
      if (node[ADMIN_FREE_TEXT_KEYWORD] === OPERATOR_MARKER && !pointers.includes(path.join('/'))) {
        problems.push(`#/${path.join('/')}: ${ADMIN_FREE_TEXT_KEYWORD}: ${OPERATOR_MARKER} is allowed only on ${pointers.map((p) => `#/${p}`).join(', ')}`);
      }
      for (const [key, child] of Object.entries(node)) scan(child, [...path, key]);
    }
  };
  scan(doc, []);
  for (const field of table) {
    const schema = doc?.components?.schemas?.[field.schema];
    const where = `#/components/schemas/${field.schema}`;
    if (!isMap(schema)) {
      problems.push(`${where}: missing (operator text, ADR 0084)`);
      continue;
    }
    if (schema[ADMIN_FREE_TEXT_KEYWORD] !== OPERATOR_MARKER) problems.push(`${where}: must carry ${ADMIN_FREE_TEXT_KEYWORD}: ${OPERATOR_MARKER}`);
    if (schema.type !== 'string') problems.push(`${where}: operator text is a string`);
    if (schema.maxLength !== field.maxLength) problems.push(`${where}: operator text needs maxLength ${field.maxLength}`);
    if (schema.minLength !== field.minLength) problems.push(`${where}: operator text needs minLength ${field.minLength}`);
    if (schema.pattern !== field.pattern) problems.push(`${where}: operator text needs ${field.pattern === undefined ? 'no pattern' : `exactly the pattern ${field.pattern}`}`);
    for (const key of ['enum', 'format', 'readOnly', FREE_TEXT_KEYWORD, 'contentMediaType']) {
      if (key in schema) problems.push(`${where}: operator text takes no ${key}`);
    }
  }
  const reaches = (node, name) => reachableSchemas(doc, node).has(name);
  for (const { op, where } of operations(doc)) {
    for (const field of table) {
      if (op.requestBody !== undefined && reaches(op.requestBody, field.schema) && !field.requests.includes(op.operationId)) {
        problems.push(`${where}: its request body reaches ${field.schema}; only ${field.requests.join(', ')} take it`);
      }
      for (const key of ['parameters', 'callbacks']) {
        if (op[key] !== undefined && reaches(op[key], field.schema)) problems.push(`${where}: its ${key} reach ${field.schema}`);
      }
      if (op.responses !== undefined && reaches(op.responses, field.schema) && !field.responses.includes(op.operationId)) {
        problems.push(`${where}: its responses reach ${field.schema}; only ${field.responses.join(', ')} return it`);
      }
    }
  }
  for (const kind of ['requestBodies', 'parameters', 'callbacks', 'responses']) {
    for (const [entry, value] of Object.entries(isMap(doc?.components?.[kind]) ? doc.components[kind] : {})) {
      for (const field of table) {
        if (reaches(value, field.schema)) problems.push(`components.${kind}.${entry}: reaches ${field.schema}`);
      }
    }
  }
  return [...new Set(problems)];
}

/**
 * The generic schema lint of lib/openapi.mjs on the admin document. The one
 * valid free-text node is rewritten to the shape that lint already accepts
 * (checkAdminFreeText proves it is the right node), and the audit keywords are
 * removed (checkAdminBindings checks them), so lintSchemas judges everything
 * else: any other string without enum, anchored pattern or format fails, as
 * does any number without bounds, open object, wide pattern or unknown keyword.
 */
export function lintAdminSchemas(doc) {
  const copy = structuredClone(doc);
  const walk = (node) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (isMap(node)) {
      for (const key of [...AUDIT_KEYWORDS, ADMIN_ENUM_KEYWORD]) delete node[key];
      Object.values(node).forEach(walk);
    }
  };
  // Only the valid nodes are rewritten; a marker anywhere else stays and fails as an unknown keyword.
  for (const field of ADMIN_USER_TEXT) {
    const node = copy.components?.schemas?.[field.schema]?.properties?.[field.property];
    if (isMap(node) && node[ADMIN_FREE_TEXT_KEYWORD] === field.marker && node.type === 'string') {
      delete node[ADMIN_FREE_TEXT_KEYWORD];
      node[FREE_TEXT_KEYWORD] = 'open_food_facts';
      // lintSchemas caps free text at 200; the real bound is checked by checkAdminFreeText.
      if (Number.isInteger(node.maxLength)) node.maxLength = Math.min(node.maxLength, FREE_TEXT_MAX_LENGTH);
    }
  }
  walk(copy);
  // The typed curated text: lintSchemas' own table, with the admin's schemas.
  const typedText = Object.fromEntries(ADMIN_CURATED_TEXT.map((f) => [SCHEMAS_PREFIX + f.schema, { marker: CURATED_MARKER, maxLength: f.maxLength, label: 'curated text' }]));
  typedText[SCHEMAS_PREFIX + ADMIN_TUTORIAL_TEXT.schema] = { marker: TUTORIAL_MARKER, maxLength: ADMIN_TUTORIAL_TEXT.maxLength, label: 'tutorial text' };
  for (const f of ADMIN_OPERATOR_TEXT) typedText[SCHEMAS_PREFIX + f.schema] = { marker: OPERATOR_MARKER, maxLength: f.maxLength, label: 'operator text', pattern: f.pattern };
  // The model_generated source belongs to the app contract's coach answer only: the admin contract carries no
  // model-generated text since 0.17.0 (ADR 0117), so the source is not offered here.
  const sources = FREE_TEXT_SOURCES.filter((source) => source !== MODEL_GENERATED_SOURCE);
  return lintSchemas(copy, typedText, [...sources, ADMIN_PACK_READING_SOURCE]);
}

/**
 * Binds the document to the audit lists, so the two cannot drift:
 * - every enum carries `x-audit-list: <name>` and equals that list (ids and
 *   order), or `x-api-enum` (the paid-tier protocol lists of openapi.mjs), or
 *   `x-i18n-languages` and equals `languages`;
 * - `x-audit-keys: <name>` makes the property names equal a list;
 * - `x-audit-settings-range: true` makes the integer bounds span the bounds of
 *   every setting (the server checks each setting's own bounds);
 * - no unknown `x-audit-*` keyword; every audit list is used by some schema.
 */
export function checkAdminBindings(doc, audit, languages = ['de', 'en'], vocabulary = undefined) {
  const problems = [];
  const used = new Set();
  const listIds = (name) => (Object.hasOwn(audit.lists, name) ? idsOf(audit.lists[name]) : undefined);
  let context = vocabulary;
  const vocabularyContext = () => {
    context ??= loadVocabularyContext();
    return context;
  };

  forEachSchema(doc, (schema, path, context) => {
    if (!isMap(schema) || context.inNot) return;
    const where = path.join('/');
    for (const key of Object.keys(schema)) {
      if (key.startsWith('x-audit') && !AUDIT_KEYWORDS.includes(key)) problems.push(`${where}: unknown keyword ${key}`);
      if (key.startsWith('x-admin') && key !== ADMIN_ENUM_KEYWORD) problems.push(`${where}: unknown keyword ${key}`);
      if (key.startsWith('x-vocabulary') && !ADMIN_VOCABULARY_KEYWORDS.includes(key)) problems.push(`${where}: keyword ${key} is not used in the admin API`);
    }
    if (schema['x-vocabulary-version'] !== undefined) {
      const latest = vocabularyContext().latestPublished;
      if (schema['x-vocabulary-version'] !== true) problems.push(`${where}: x-vocabulary-version must be true`);
      if (schema.type !== 'integer' || schema.minimum !== 1 || schema.maximum !== latest) {
        problems.push(`${where}: vocabulary version must be an integer from 1 to the latest published version ${latest}`);
      }
    }
    if ('enum' in schema) {
      if (schema['x-vocabulary'] !== undefined) {
        const name = schema['x-vocabulary'];
        const expected = vocabularyContext().lists[name];
        if (!expected) problems.push(`${where}: x-vocabulary ${JSON.stringify(name)} is not a published vocabulary list`);
        else if (JSON.stringify(schema.enum) !== JSON.stringify(expected)) problems.push(`${where}: enum differs from vocabulary ${name}`);
        if (schema['x-audit-list'] !== undefined || schema[API_ENUM_KEYWORD] !== undefined) problems.push(`${where}: x-vocabulary together with another binding`);
      } else if (schema['x-audit-list'] !== undefined) {
        const name = schema['x-audit-list'];
        const expected = listIds(name);
        used.add(name);
        if (!expected) problems.push(`${where}: x-audit-list ${JSON.stringify(name)} is not a list of audit.json`);
        else if (JSON.stringify(schema.enum) !== JSON.stringify(expected)) {
          const missing = expected.filter((id) => !schema.enum.includes(id));
          const extra = (schema.enum ?? []).filter((id) => !expected.includes(id));
          problems.push(`${where}: enum differs from audit list ${name}` + (missing.length ? `; missing ${missing.join(', ')}` : '') + (extra.length ? `; not in the list ${extra.join(', ')}` : '') + (!missing.length && !extra.length ? '; order differs' : ''));
        }
      } else if (schema[API_ENUM_KEYWORD] !== undefined) {
        const name = schema[API_ENUM_KEYWORD];
        const expected = Object.hasOwn(API_ENUMS, name) ? API_ENUMS[name] : undefined;
        if (!expected) problems.push(`${where}: ${API_ENUM_KEYWORD} ${JSON.stringify(name)} is not one of ${Object.keys(API_ENUMS).join(', ')}`);
        else if (JSON.stringify(schema.enum) !== JSON.stringify(expected)) problems.push(`${where}: enum differs from ${API_ENUM_KEYWORD} ${name} (${expected.join(', ')})`);
      } else if (schema[ADMIN_ENUM_KEYWORD] !== undefined) {
        const name = schema[ADMIN_ENUM_KEYWORD];
        const expected = Object.hasOwn(ADMIN_ENUMS, name) ? ADMIN_ENUMS[name] : undefined;
        if (!expected) problems.push(`${where}: ${ADMIN_ENUM_KEYWORD} ${JSON.stringify(name)} is not one of ${Object.keys(ADMIN_ENUMS).join(', ')}`);
        else if (JSON.stringify(schema.enum) !== JSON.stringify(expected)) problems.push(`${where}: enum differs from ${ADMIN_ENUM_KEYWORD} ${name} (${expected.join(', ')})`);
      } else if (schema['x-i18n-languages'] === true) {
        if (JSON.stringify([...(schema.enum ?? [])].sort()) !== JSON.stringify([...languages].sort())) problems.push(`${where}: enum differs from the i18n languages ${languages.join(', ')}`);
      } else {
        problems.push(`${where}: enum without x-audit-list; every enum must be drawn from the audit lists (or be an ${ADMIN_ENUM_KEYWORD} list, an ${API_ENUM_KEYWORD} list, the i18n languages, or an x-vocabulary list)`);
      }
    } else if (schema['x-audit-list'] !== undefined) {
      problems.push(`${where}: x-audit-list without enum`);
    } else if (schema['x-vocabulary'] !== undefined) {
      problems.push(`${where}: x-vocabulary without enum`);
    }

    if (schema['x-audit-keys'] !== undefined) {
      const name = schema['x-audit-keys'];
      const expected = listIds(name);
      used.add(name);
      const actual = Object.keys(isMap(schema.properties) ? schema.properties : {});
      if (!expected) problems.push(`${where}: x-audit-keys ${JSON.stringify(name)} is not a list of audit.json`);
      else if (JSON.stringify(actual) !== JSON.stringify(expected)) problems.push(`${where}: properties ${actual.join(', ')} differ from audit list ${name} (${expected.join(', ')})`);
    }

    if (schema['x-audit-settings-range'] !== undefined) {
      used.add('settings');
      const settings = audit.lists.settings;
      const minimum = Math.min(...settings.map((s) => s.minimum));
      const maximum = Math.max(...settings.map((s) => s.maximum));
      if (schema['x-audit-settings-range'] !== true) problems.push(`${where}: x-audit-settings-range must be true`);
      if (schema.type !== 'integer' || schema.minimum !== minimum || schema.maximum !== maximum) {
        problems.push(`${where}: must be an integer from ${minimum} to ${maximum}, the span of every setting's bounds`);
      }
    }
  });
  for (const name of AUDIT_LISTS) if (!used.has(name)) problems.push(`audit list ${name} is not used by any schema (bind it with x-audit-list or x-audit-keys)`);
  for (const name of Object.keys(audit.lists)) if (!AUDIT_LISTS.includes(name)) problems.push(`audit list ${name} is not in AUDIT_LISTS (lib/admin.mjs)`);
  return problems;
}

/** Compiles the component schemas with ajv in strict mode; returns `validate(name, value)`. */
export function compileAdminSchemas(doc) {
  const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
  for (const keyword of [...AUDIT_KEYWORDS, ADMIN_ENUM_KEYWORD, ...ADMIN_VOCABULARY_KEYWORDS, ADMIN_FREE_TEXT_KEYWORD, FREE_TEXT_KEYWORD, API_ENUM_KEYWORD, 'x-i18n-languages']) ajv.addKeyword(keyword);
  ajv.addFormat('date', /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
  ajv.addFormat('date-time', /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,9})?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/);
  const schemas = JSON.parse(JSON.stringify(doc.components?.schemas ?? {}).replaceAll(`"${SCHEMAS_PREFIX}`, '"#/$defs/'));
  const id = 'https://cupmark.invalid/admin.openapi';
  ajv.addSchema({ $id: id, $defs: schemas });
  const compiled = {};
  for (const name of Object.keys(schemas)) compiled[name] = ajv.getSchema(`${id}#/$defs/${name}`);
  return (name, value) => {
    const validate = compiled[name];
    if (!validate) throw new Error(`no component schema ${name}`);
    return validate(value) ? [] : validate.errors;
  };
}

/** All checks together, as used by bin/lint-admin.mjs. */
export function checkAdminOpenApi(doc, audit, languages, vocabulary = undefined) {
  const problems = [
    ...checkAdminStructure(doc),
    ...checkAdminFreeText(doc),
    ...checkAdminCuratedText(doc),
    ...checkAdminTutorialText(doc),
    ...checkAdminOperatorText(doc),
    ...checkAdminCatalogueText(doc),
    ...checkAdminAwinText(doc),
    ...lintAdminSchemas(doc),
    ...checkAdminBindings(doc, audit, languages, vocabulary),
  ];
  try {
    compileAdminSchemas(doc);
  } catch (error) {
    problems.push(`schemas do not compile as JSON Schema 2020-12: ${error.message}`);
  }
  return problems;
}
