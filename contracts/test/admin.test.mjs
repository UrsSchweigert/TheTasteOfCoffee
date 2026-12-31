import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ADMIN_CATALOGUE_TEXT,
  ADMIN_CURATED_TEXT,
  ADMIN_OPERATOR_TEXT,
  ADMIN_ENUMS,
  ADMIN_OWN_RECORD_WRITES,
  ADMIN_SHARED_DRY_RUNS,
  ADMIN_RAW_RESPONSES,
  checkAdminCuratedText,
  ADMIN_RESPONSE_ONLY_FIELDS,
  AUDIT_LISTS,
  AUDIT_VERSION,
  FEEDBACK_OPERATION,
  checkAdminBindings,
  checkAdminCatalogueText,
  checkAuditSuccession,
  checkAdminFreeText,
  checkAdminOpenApi,
  checkAdminOperatorText,
  checkAdminStructure,
  checkAuditLists,
  checkMirroredLists,
  checkSettingsAgainstConfig,
  compileAdminSchemas,
  lintAdminSchemas,
  loadAdminOpenApi,
  loadAudit,
  loadAuditSchema,
  validateAudit,
} from '../lib/admin.mjs';
import { REASON_IDS, loadReasons } from '../lib/aggregation.mjs';
import { AWIN_TEXT, FREE_TEXT_SOURCES, lintSchemas, loadOpenApi, loadVocabularyContext } from '../lib/openapi.mjs';
import { CONTRACTS_DIR } from '../lib/vocabulary.mjs';

const doc = loadAdminOpenApi();
const audit = loadAudit();
const auditSchema = loadAuditSchema();
const context = loadVocabularyContext();
const configText = readFileSync(join(CONTRACTS_DIR, '..', 'backend', 'src', 'aggregation', 'config.ts'), 'utf8');
const clone = (value) => structuredClone(value);
const broken = (mutate) => {
  const copy = clone(doc);
  mutate(copy);
  return copy;
};
const brokenAudit = (mutate) => {
  const copy = clone(audit);
  mutate(copy);
  return copy;
};
const assertProblem = (problems, fragment) =>
  assert.ok(problems.some((problem) => problem.includes(fragment)), `expected a problem containing "${fragment}", got:\n${problems.join('\n')}`);
const schemas = (d) => d.components.schemas;
const ops = (d) => Object.entries(d.paths).flatMap(([route, item]) => Object.entries(item).map(([method, op]) => ({ route, method, op })));
const ids = (list) => list.map((entry) => entry.id);

// ---- The real files ----

test('audit.json validates against its schema and its lists are consistent', () => {
  assert.deepEqual(validateAudit(audit, auditSchema), []);
  assert.deepEqual(checkAuditLists(audit), []);
  assert.deepEqual(Object.keys(audit.lists).sort(), [...AUDIT_LISTS].sort());
});

test('the plausibility reason ids of ADR 0035 head both the reasons and the count keys, in order', () => {
  assert.deepEqual(ids(audit.lists.reasons).slice(0, 8), REASON_IDS);
  assert.deepEqual(ids(audit.lists.count_keys).slice(0, 8), ids(loadReasons().reasons));
});

test('every threshold names a constant of backend/src/aggregation/config.ts whose value is inside its bounds', () => {
  assert.deepEqual(checkSettingsAgainstConfig(audit, configText), []);
  // The minimum number of raters is invariant 4 and is not a setting.
  assert.ok(!ids(audit.lists.settings).includes('min_raters'));
  assert.ok(!audit.lists.settings.some((s) => s.config === 'MIN_RATERS'));
  // The daily cap cannot go up: the weights are L / n for n up to 10 (config.ts).
  assert.equal(audit.lists.settings.find((s) => s.id === 'daily_cap').maximum, 10);
});

test('lists that the vocabulary also defines are equal to it (none yet: v5 is M4-T6)', () => {
  assert.deepEqual(checkMirroredLists(audit, context.lists), []);
});

test('admin.openapi.yaml: every check together, as the CLI runs them', () => {
  assert.deepEqual(checkAdminOpenApi(doc, audit, context.languages, context), []);
});

test('admin.openapi.yaml: structure, free text, schema lint and bindings each pass on their own', () => {
  assert.deepEqual(checkAdminStructure(doc), []);
  assert.deepEqual(checkAdminFreeText(doc), []);
  assert.deepEqual(lintAdminSchemas(doc), []);
  assert.deepEqual(checkAdminCuratedText(doc), []);
  assert.deepEqual(checkAdminBindings(doc, audit, context.languages, context), []);
});

test('the admin routes are separate: none is in the app contract, and the app contract is not an admin contract', () => {
  const app = loadOpenApi();
  assert.ok(Object.keys(app.paths).every((route) => !route.startsWith('/admin')));
  assert.ok(Object.keys(doc.paths).every((route) => route.startsWith('/admin/')));
  assert.equal(doc.info.title, 'Cupmark admin API');
});

test('the routes of ADR 0048 and task M4-T34, read first, are all there', () => {
  const found = ops(doc).map(({ route, method }) => `${method.toUpperCase()} ${route}`);
  const reads = [
    'GET /admin/placements', 'GET /admin/placement_counters', 'GET /admin/feedback', 'GET /admin/coach_ratings', 'GET /admin/subscriptions/{lookup_id}',
    'GET /admin/data_requests/{lookup_id}', 'GET /admin/rebuild_status', 'GET /admin/audit', 'GET /admin/proposals',
    'GET /admin/moderated_beans', 'GET /admin/thresholds', 'GET /admin/brands', 'GET /admin/roasters',
    'GET /admin/roaster_countries',
    // M8-T30, ADR 0118.
    'GET /admin/coffees',
    // M8-T1, ADR 0069.
    'GET /admin/contributions', 'GET /admin/photos/{photo_id}', 'GET /admin/curated_makers', 'GET /admin/curated_entries', 'GET /admin/contributors',
    // After the M8-T1 review: the unverified-bean queue and one code's state.
    'GET /admin/unverified_beans', 'GET /admin/contributors/{contributor_code}',
    // M11-T3 and M11-T25, ADR 0088.
    'GET /admin/visits', 'GET /admin/visits/{visit_id}/captures', 'GET /admin/barcodes/{barcode}',
    // M11-T4 and M11-T32.
    'GET /admin/nearby_shops', 'GET /admin/runs/{run_id}', 'GET /admin/capture_proposals',
    // ADR 0081: the editorial lists (the writes are below).
    'GET /admin/lists',
    // M7-T146, ADR 0095.
    'GET /admin/highlight_pool', 'GET /admin/shelf_stats',
    // M10-T12, ADR 0092.
    'GET /admin/tutorials', 'GET /admin/tutorials/{method_id}',
    // M12-T77, ADR 0121: the deals of the Awin scan (the removal pair is below).
    'GET /admin/deals',
  ];
  const writes = [
    '/admin/placements', '/admin/lists', '/admin/list_publications', '/admin/thresholds', '/admin/bean_states', '/admin/proposal_decisions', '/admin/overrides', '/admin/brands/{brand_id}/roaster_link',
    '/admin/curated_makers', '/admin/curated_entries', '/admin/curated_publications', '/admin/contribution_rejections', '/admin/contributors',
    '/admin/deals/{placement_id}/removal',
  ];
  assert.deepEqual(found.filter((r) => r.startsWith('GET')).sort(), reads.sort());
  // The capture writes: own-record writes (ADMIN_OWN_RECORD_WRITES) and the shared capture-picture pair (ADMIN_SHARED_DRY_RUNS).
  const captureWrites = [
    'POST /admin/visits', 'POST /admin/visits/{visit_id}/captures', 'POST /admin/captures/{capture_id}/photos',
    'POST /admin/captures/{capture_id}/photos/{photo_id}/complete', 'PUT /admin/captures/{capture_id}/ean',
    'DELETE /admin/captures/{capture_id}/photos/{photo_id}', 'DELETE /admin/captures/{capture_id}',
    'POST /admin/curated_entries/{entry_id}/capture_picture', 'POST /admin/curated_entries/{entry_id}/capture_picture/dry_run',
    'DELETE /admin/curated_entries/{entry_id}/capture_picture',
    'PUT /admin/highlight_pool/{coffee_id}',
    // M8-T41, ADR 0118: the package photo of a curated entry (own-record).
    'POST /admin/curated_entries/{entry_id}/photos', 'POST /admin/curated_entries/{entry_id}/photos/{photo_id}/complete',
    // M10-T12, ADR 0092: the tutorial draft writes and photos (own-record) and the publish pair, below.
    'PUT /admin/tutorials/{method_id}/steps/{step_id}', 'DELETE /admin/tutorials/{method_id}/draft',
    'POST /admin/tutorials/{method_id}/photos', 'POST /admin/tutorials/{method_id}/photos/{photo_id}/complete',
    'DELETE /admin/tutorials/{method_id}/steps/{step_id}/photo', 'DELETE /admin/tutorials/{method_id}/hero_photo',
  ];
  // M11-T4: the analysis start and the proposal decision are ordinary dry-run pairs.
  const analysisPairs = ['/admin/visits/{visit_id}/analysis', '/admin/capture_proposals/{proposal_id}/decision', '/admin/tutorials/{method_id}/publication', '/admin/tutorials/{method_id}/pictures/{photo_id}/withdrawal'];
  assert.deepEqual(
    found.filter((r) => !r.startsWith('GET')).sort(),
    [...[...writes, ...analysisPairs].flatMap((route) => [`POST ${route}`, `POST ${route}/dry_run`]), ...captureWrites].sort(),
  );
  // Read first: no read-only path is listed after a write-only path.
  const kinds = Object.values(doc.paths).map((item) => ('get' in item ? 'r' : 'w')).join('');
  assert.ok(!kinds.includes('wr'), kinds);
});

test('every write route requires a confirmation_id returned by a dry-run route', () => {
  // The 18 pairs (with the deal removal, M12-T77) of ADR 0048, ADR 0088, ADR 0092 and ADR 0081 (the list edit and publication, M12-T30; 11 plus the analysis start and the proposal decision, M11-T4, the tutorial publish, M10-T12, and the picture withdrawal, M10-T26a); the capture writes are tested below (ADMIN_OWN_RECORD_WRITES, ADMIN_SHARED_DRY_RUNS).
  const own = Object.keys(ADMIN_OWN_RECORD_WRITES);
  const writes = ops(doc).filter(({ method, route, op }) => method !== 'get' && !route.endsWith('/dry_run') && !own.includes(op.operationId) && !route.includes('/capture_picture'));
  assert.equal(writes.length, 18);
  for (const { route, op } of writes) {
    const body = schemas(doc)[op.requestBody.content['application/json'].schema.$ref.split('/').pop()];
    assert.ok(body.required.includes('confirmation_id'), route);
    assert.equal(body.properties.confirmation_id.$ref, '#/components/schemas/ConfirmationId', route);
    assert.ok(doc.paths[`${route}/dry_run`].post, `${route}/dry_run`);
    assert.ok('409' in op.responses, route);
  }
  assert.ok(schemas(doc).DryRun.required.includes('confirmation_id'));
});

test('the operator token is the only identity: no route is open, and no request names the operator', () => {
  assert.deepEqual(doc.security, [{ bearerAuth: [] }]);
  for (const { op } of ops(doc)) {
    assert.equal('security' in op, false);
    assert.ok('401' in op.responses && '403' in op.responses);
  }
  assert.deepEqual(Object.keys(doc.components.securitySchemes), ['bearerAuth']);
});

test('the feedback message is one of two user texts, read only, and only GET /admin/feedback returns it', () => {
  const text = schemas(doc).FeedbackItem.properties.message;
  assert.equal(text['x-free-text'], 'feedback');
  assert.equal(text.readOnly, true);
  assert.equal(text.maxLength, 1000);
  // The curated text (ADR 0069) carries the same keyword with the value curated; see its own tests.
  const marked = JSON.stringify(doc).split('"x-free-text":"feedback"').length - 1;
  assert.equal(marked, 1);
  // feedback, (since 0.18.0, ADR 0117) the coach rating reason, the curated texts, (since 0.9.0) the tutorial text and (since 0.16.0) the operator texts.
  assert.equal(JSON.stringify(doc).split('"x-free-text"').length - 1, 2 + ADMIN_CURATED_TEXT.length + 1 + ADMIN_OPERATOR_TEXT.length);
  const returning = ops(doc).filter(({ op }) => JSON.stringify(op.responses).includes('FeedbackPage') || JSON.stringify(op.responses).includes('FeedbackItem'));
  assert.deepEqual(returning.map(({ op }) => op.operationId), [FEEDBACK_OPERATION]);
});

test('the schemas accept what ADR 0048 says and reject what it forbids', () => {
  const validate = compileAdminSchemas(doc);
  const ulid = '01HZX3Q7E5K9M2N4P6R8T0V1WX';
  const uuid = '3f2b8c1e-5d7a-4e9b-8c3d-2a1b4c5d6e7f';
  const at = '2026-12-01T10:00:00Z';
  assert.deepEqual(validate('ThresholdChange', { setting_id: 'daily_cap', value: 5, reason_id: 'owner_decision' }), []);
  assert.ok(validate('ThresholdChange', { setting_id: 'min_raters', value: 5, reason_id: 'owner_decision' }).length > 0);
  assert.ok(validate('ThresholdChange', { setting_id: 'daily_cap', value: 5.5, reason_id: 'owner_decision' }).length > 0);
  assert.ok(validate('ThresholdChange', { setting_id: 'daily_cap', value: 5, reason_id: 'because I said so' }).length > 0);
  assert.deepEqual(validate('ThresholdChangeConfirmed', { setting_id: 'daily_cap', value: 5, reason_id: 'owner_decision', confirmation_id: ulid }), []);
  assert.ok(validate('ThresholdChangeConfirmed', { setting_id: 'daily_cap', value: 5, reason_id: 'owner_decision' }).length > 0);
  assert.ok(validate('BeanStateChangeConfirmed', { bean_id: ulid, state: 'hidden', reason_id: 'false_positive' }).length > 0);
  assert.deepEqual(validate('BeanStateChangeConfirmed', { bean_id: ulid, state: 'hidden', reason_id: 'false_positive', confirmation_id: ulid }), []);
  assert.ok(validate('BeanStateChange', { bean_id: ulid, state: 'hidden', reason_id: 'false_positive', operator_id: uuid }).length > 0);
  assert.deepEqual(validate('DryRun', { confirmation_id: ulid, expires_at: at, effect: { items_affected: 3, from_state: 'visible', to_state: 'hidden' } }), []);
  assert.deepEqual(validate('Applied', { audit_id: ulid }), []);
  assert.deepEqual(validate('PlacementEdit', { placement: { placement_id: 'roaster_north', kind: 'premium', region_id: 'bavaria', active: true } }), []);
  assert.ok(validate('PlacementEdit', { placement: { placement_id: 'Roaster North!', kind: 'premium', active: true } }).length > 0);
  assert.deepEqual(validate('FeedbackItem', { topic: 'wish', satisfaction: 4, app_version: '1.4.2', at, message: '<b>Hi</b> there' }), []);
  assert.ok(validate('FeedbackItem', { topic: 'wish', app_version: '1.4.2', at, message: 'x'.repeat(1001) }).length > 0);
  assert.ok(validate('FeedbackItem', { topic: 'wish', app_version: '1.4.2', at, message: 'hi', user: uuid }).length > 0);
  const record = { audit_id: ulid, at, actor: 'job', process_id: 'nightly_rebuild', subject_kind: 'run', subject_id: ulid, mode: 'decided', decision_id: 'rebuild_completed', reason_id: 'none', version: 'rules-1.0', counts: { straight_lining: 4, brews_seen: 1200 } };
  assert.deepEqual(validate('AuditRecord', record), []);
  assert.ok(validate('AuditRecord', { ...record, counts: { free_key: 1 } }).length > 0);
  assert.ok(validate('AuditRecord', { ...record, message: 'text' }).length > 0);
  assert.ok(validate('AuditRecord', { ...record, version: 'Rules 1' }).length > 0);
  assert.ok(validate('AuditRecord', { ...record, subject_id: 'a user typed this' }).length > 0);
  assert.ok(validate('AuditRecord', { ...record, counts: { burst: -1 } }).length > 0);
});

// ---- The checks themselves must be able to fail: the write protocol ----

test('structure fails: a write route without confirmation_id', () => {
  const noRequired = broken((d) => { schemas(d).ThresholdChangeConfirmed.required = schemas(d).ThresholdChangeConfirmed.required.filter((n) => n !== 'confirmation_id'); });
  assertProblem(checkAdminStructure(noRequired), 'POST /admin/thresholds: a write route must require confirmation_id');
  const noProperty = broken((d) => {
    delete schemas(d).BeanStateChangeConfirmed.properties.confirmation_id;
    schemas(d).BeanStateChangeConfirmed.required = schemas(d).BeanStateChangeConfirmed.required.filter((n) => n !== 'confirmation_id');
  });
  assertProblem(checkAdminStructure(noProperty), 'POST /admin/bean_states: a write route must require confirmation_id');
  const wrongType = broken((d) => { schemas(d).OverrideConfirmed.properties.confirmation_id = { type: 'string', pattern: '^[0-9]{5}$' }; });
  assertProblem(checkAdminStructure(wrongType), 'POST /admin/overrides: a write route must require confirmation_id');
  // A write that reuses the dry-run body has no confirmation_id at all.
  const reused = broken((d) => { d.paths['/admin/overrides'].post.requestBody.content['application/json'].schema.$ref = '#/components/schemas/Override'; });
  assertProblem(checkAdminStructure(reused), 'POST /admin/overrides: a write route must require confirmation_id');
});

test('structure fails: a write without a dry-run route, a dry run without a write, a dry run that takes confirmation_id', () => {
  const noDry = broken((d) => { delete d.paths['/admin/overrides/dry_run']; });
  assertProblem(checkAdminStructure(noDry), 'POST /admin/overrides: no dry-run route POST /admin/overrides/dry_run');
  const orphan = broken((d) => { d.paths['/admin/ghosts/dry_run'] = d.paths['/admin/overrides/dry_run']; });
  assertProblem(checkAdminStructure(orphan), 'there is no POST /admin/ghosts for this dry run');
  const confirming = broken((d) => {
    schemas(d).Override.properties.confirmation_id = { $ref: '#/components/schemas/ConfirmationId' };
  });
  const problems = checkAdminStructure(confirming);
  assertProblem(problems, 'a dry run must not take confirmation_id');
  const fieldsDiffer = broken((d) => { delete schemas(d).ThresholdChange.properties.reason_id; schemas(d).ThresholdChange.required = ['setting_id', 'value']; });
  assertProblem(checkAdminStructure(fieldsDiffer), 'must equal those of POST /admin/thresholds without confirmation_id');
  const wrongResult = broken((d) => { d.paths['/admin/overrides/dry_run'].post.responses['200'].content['application/json'].schema.$ref = '#/components/schemas/Applied'; });
  assertProblem(checkAdminStructure(wrongResult), 'POST /admin/overrides/dry_run: 200 must return $ref #/components/schemas/DryRun');
  const noConfirmationInResult = broken((d) => { schemas(d).DryRun.required = ['expires_at', 'effect']; });
  assertProblem(checkAdminStructure(noConfirmationInResult), 'components.schemas.DryRun: must require confirmation_id');
});

test('structure fails: a write that answers no 409, returns the wrong body, or uses another method', () => {
  assertProblem(checkAdminStructure(broken((d) => { delete d.paths['/admin/thresholds'].post.responses['409']; })), 'must answer 409');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/thresholds'].post.responses['200'].content['application/json'].schema.$ref = '#/components/schemas/DryRun'; })), 'must return $ref #/components/schemas/Applied');
  // put and delete exist now (M11-T3), but only as a listed own-record write or the shared capture-picture removal.
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/overrides'].put = d.paths['/admin/overrides'].post; })), 'writes are POST only');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/overrides'].delete = d.paths['/admin/overrides'].post; })), 'DELETE must not have a body');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/overrides'].patch = d.paths['/admin/overrides'].post; })), 'patch is not allowed');
});

test('structure fails: a route outside /admin, a route without a token, without 403, with a body on GET', () => {
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/beans'] = d.paths['/admin/placements']; })), 'must start with /admin');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/placements'].get.security = []; })), 'overrides security');
  assertProblem(checkAdminStructure(broken((d) => { delete d.paths['/admin/placements'].get.responses['403']; })), 'no 403 response');
  assertProblem(checkAdminStructure(broken((d) => { delete d.paths['/admin/placements'].get.responses['401']; })), 'no 401 response');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/placements'].get.requestBody = clone(d.paths['/admin/placements'].post.requestBody); })), 'GET must not have a body');
  assertProblem(checkAdminStructure(broken((d) => { d.security = []; })), 'top-level security');
  assertProblem(checkAdminStructure(broken((d) => { d.components.securitySchemes.other = { type: 'http', scheme: 'basic' }; })), 'only security scheme');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/audit'].get.responses['200'].content['text/csv'] = { schema: { type: 'string', contentMediaType: 'text/csv' } }; })), 'media type text/csv is not allowed');
});

test('structure fails: a request that carries a field the server owns or names the operator', () => {
  for (const name of ['operator_id', 'operator', 'actor', 'audit_id', 'at', 'version', 'user_id', 'user', 'sub']) {
    const d = broken((copy) => { schemas(copy).BeanStateChange.properties[name] = { type: 'boolean' }; });
    assertProblem(checkAdminStructure(d), `request field ${name} is owned by the server`);
  }
});

// ---- The checks themselves must be able to fail: free text ----

const withSecondMessage = (d) => {
  schemas(d).AuditRecord.properties.note = { type: 'string', readOnly: true, maxLength: 100, 'x-free-text': 'feedback' };
};

test('free text fails: a second marked field, a marker elsewhere, a wrong marker value', () => {
  assertProblem(checkAdminFreeText(broken(withSecondMessage)), '3 fields carry x-free-text');
  assertProblem(checkAdminFreeText(broken(withSecondMessage)), 'is only allowed on #/components/schemas/FeedbackItem/properties/message');
  assertProblem(checkAdminFreeText(broken((d) => { schemas(d).FeedbackItem.properties.message['x-free-text'] = 'other'; })), 'x-free-text must be feedback');
  assertProblem(checkAdminFreeText(broken((d) => { delete schemas(d).FeedbackItem.properties.message['x-free-text']; })), 'the feedback message is missing');
});

test('free text fails: not read only, too long, not a string, with a pattern', () => {
  const message = (d) => schemas(d).FeedbackItem.properties.message;
  assertProblem(checkAdminFreeText(broken((d) => { delete message(d).readOnly; })), 'readOnly: true');
  assertProblem(checkAdminFreeText(broken((d) => { message(d).maxLength = 1001; })), 'maxLength from 1 to 1000');
  assertProblem(checkAdminFreeText(broken((d) => { delete message(d).maxLength; })), 'maxLength from 1 to 1000');
  assertProblem(checkAdminFreeText(broken((d) => { message(d).type = 'integer'; })), 'only allowed on a string');
  assertProblem(checkAdminFreeText(broken((d) => { message(d).pattern = '^[a-z]{1,10}$'; })), 'no enum, pattern or format');
});

test('free text fails: the message reachable from a request, or returned by another route', () => {
  const inRequest = broken((d) => { schemas(d).BeanStateChange.properties.feedback = { $ref: '#/components/schemas/FeedbackItem' }; });
  assertProblem(checkAdminFreeText(inRequest), 'the requestBody reaches FeedbackItem');
  const viaDryRun = broken((d) => { schemas(d).Placement.properties.feedback = { $ref: '#/components/schemas/FeedbackPage' }; });
  assertProblem(checkAdminFreeText(viaDryRun), 'reaches FeedbackItem');
  const inAudit = broken((d) => { schemas(d).AuditRecord.properties.feedback = { $ref: '#/components/schemas/FeedbackItem' }; });
  assertProblem(checkAdminFreeText(inAudit), 'only adminListFeedback may return the message');
  const inAccount = broken((d) => { schemas(d).AccountSummary.properties.feedback = { $ref: '#/components/schemas/FeedbackItem' }; });
  assertProblem(checkAdminFreeText(inAccount), 'GET /admin/data_requests/{lookup_id}: its responses reach FeedbackItem');
  const inParameter = broken((d) => { d.components.parameters.Cursor.schema = { $ref: '#/components/schemas/FeedbackItem' }; });
  assertProblem(checkAdminFreeText(inParameter), 'reaches FeedbackItem');
});

test('free text fails: a property named like text anywhere but FeedbackItem.message', () => {
  for (const name of ['note', 'comment', 'name', 'email', 'text', 'label', 'message']) {
    const d = broken((copy) => { schemas(copy).Placement.properties[name] = { type: 'boolean' }; });
    assertProblem(checkAdminFreeText(d), `property ${name} is named like text`);
  }
});

test('schema lint fails: any other string without enum, pattern or format, and the usual number and object rules', () => {
  const freeString = broken((d) => { schemas(d).Placement.properties.title = { type: 'string', maxLength: 50 }; });
  assertProblem(lintAdminSchemas(freeString), 'string without enum, pattern or format');
  const bare = broken((d) => { schemas(d).Placement.properties.region_id = { type: 'string' }; });
  assertProblem(lintAdminSchemas(bare), 'string without enum, pattern or format');
  // A second marked field is not rescued by the rewrite of the one valid node.
  assertProblem(lintAdminSchemas(broken(withSecondMessage)), 'string without enum, pattern or format');
  const unmarkedReadOnly = broken((d) => { schemas(d).Placement.properties.region_id = { type: 'string', maxLength: 30, readOnly: true }; });
  assert.ok(lintAdminSchemas(unmarkedReadOnly).length > 0);
  assertProblem(lintAdminSchemas(broken((d) => { schemas(d).Counter = { type: 'integer', minimum: 0 }; })), 'integer without maximum');
  assertProblem(lintAdminSchemas(broken((d) => { delete schemas(d).Placement.additionalProperties; })), 'object without additionalProperties: false');
  assertProblem(lintAdminSchemas(broken((d) => { schemas(d).Cursor.pattern = '^[A-Za-z0-9_-]+$'; })), 'unbounded quantifier');
  assertProblem(lintAdminSchemas(broken((d) => { delete schemas(d).AuditPage.properties.items.maxItems; })), 'array without maxItems');
  assertProblem(lintAdminSchemas(broken((d) => { schemas(d).AuditRecord.properties.free = { type: 'object', additionalProperties: true }; })), 'additionalProperties: false');
});

test('the marked message is the only string the generic lint lets through without enum, pattern or format', () => {
  const noMessage = broken((d) => { schemas(d).FeedbackItem.properties.message = { type: 'string', maxLength: 1000 }; });
  assertProblem(lintAdminSchemas(noMessage), 'string without enum, pattern or format');
});

// ---- The checks themselves must be able to fail: bindings ----

test('bindings fail: an enum that differs from its list, without a binding, or from an unknown list', () => {
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Decision.enum.push('delete_user'); }), audit), 'not in the list delete_user');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Decision.enum.pop(); }), audit), 'missing deal_removed');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Mode.enum.reverse(); }), audit), 'order differs');
  assertProblem(checkAdminBindings(broken((d) => { delete schemas(d).Actor['x-audit-list']; }), audit), 'enum without x-audit-list');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Actor['x-audit-list'] = 'users'; }), audit), 'is not a list of audit.json');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).EntitlementState.enum.push('vip'); }), audit), 'differs from x-api-enum entitlement_state');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Locale.enum.push('fr'); }), audit), 'i18n languages');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Actor['x-audit-lists'] = 'actors'; }), audit), 'unknown keyword x-audit-lists');
});

test('bindings fail: count keys, placement event keys and the threshold range drift from their lists', () => {
  assertProblem(checkAdminBindings(broken((d) => { delete schemas(d).Counts.properties.burst; }), audit), 'differ from audit list count_keys');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Counts.properties.free_key = { $ref: '#/components/schemas/Counter' }; }), audit), 'differ from audit list count_keys');
  assertProblem(checkAdminBindings(broken((d) => { delete schemas(d).PlacementEventCounts.properties.tapped; }), audit), 'differ from audit list placement_events');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).ThresholdValue.maximum = 5000000; }), audit), 'span of every setting');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).ThresholdValue.type = 'number'; }), audit), 'span of every setting');
});

test('bindings fail: an audit list that no schema uses', () => {
  const unused = broken((d) => {
    schemas(d).Placement.properties.kind = { type: 'boolean' };
    delete schemas(d).PlacementKind;
  });
  assertProblem(checkAdminBindings(unused, audit), 'audit list placement_kinds is not used by any schema');
  const extra = brokenAudit((a) => { a.lists.new_list = [{ id: 'one' }]; });
  assertProblem(checkAdminBindings(doc, extra), 'audit list new_list is not in AUDIT_LISTS');
});

// ---- The audit lists must be able to fail ----

test('audit lists fail: duplicates, upper case ids, reasons that do not start with ADR 0035, a tunable invariant', () => {
  assertProblem(checkAuditLists(brokenAudit((a) => { a.lists.actors.push({ id: 'job' }); })), 'job is listed twice');
  assertProblem(checkAuditLists(brokenAudit((a) => { a.lists.actors[0].id = 'Job'; })), 'not snake_case');
  assertProblem(checkAuditLists(brokenAudit((a) => { a.lists.reasons.reverse(); })), 'reasons must start with the plausibility reason ids');
  assertProblem(checkAuditLists(brokenAudit((a) => { a.lists.count_keys.shift(); })), 'count_keys must start with the plausibility reason ids');
  assertProblem(checkAuditLists(brokenAudit((a) => { a.lists.settings[0].minimum = 20; })), 'minimum is above maximum');
  assertProblem(checkAuditLists(brokenAudit((a) => { a.lists.settings.push({ id: 'min_raters', minimum: 1, maximum: 5, step: 1, config: 'MIN_RATERS' }); })), 'min_raters is invariant 4');
});

test('audit schema fails: label text, an extra list, a fractional bound', () => {
  assert.ok(validateAudit(brokenAudit((a) => { a.lists.actors[0].label = 'Job'; }), auditSchema).length > 0);
  assert.ok(validateAudit(brokenAudit((a) => { a.lists.other = []; }), auditSchema).length > 0);
  assert.ok(validateAudit(brokenAudit((a) => { a.lists.settings[0].maximum = 10.5; }), auditSchema).length > 0);
  assert.ok(validateAudit(brokenAudit((a) => { delete a.lists.feedback_topics; }), auditSchema).length > 0);
  assert.ok(validateAudit(brokenAudit((a) => { a.lists.actors[0].id = 'no consent'; }), auditSchema).length > 0);
});

test('settings check fails: a value outside its bounds, off its step, or a missing constant', () => {
  assertProblem(checkSettingsAgainstConfig(brokenAudit((a) => { a.lists.settings[0].maximum = 8; }), configText), 'DAILY_CAP = 10 is outside 1..8');
  assertProblem(checkSettingsAgainstConfig(brokenAudit((a) => { a.lists.settings[1].step = 70000; }), configText), 'is not on the step');
  assertProblem(checkSettingsAgainstConfig(brokenAudit((a) => { a.lists.settings[0].config = 'NOT_THERE'; }), configText), 'has no whole-number constant NOT_THERE');
  assert.deepEqual(checkSettingsAgainstConfig(audit, configText), []);
});

test('mirror check fails: a vocabulary list of the same name with other ids', () => {
  assertProblem(checkMirroredLists(audit, { feedback_topics: ['wish', 'problem', 'praise'] }), 'feedback_topics: differs from the published vocabulary list');
  assert.deepEqual(checkMirroredLists(audit, { feedback_topics: ['wish', 'problem', 'praise', 'other'], placement_events: ['shown', 'tapped', 'opened_in_store'] }), []);
});

test('the lint is wired into scripts/check-no-free-text.sh and the README documents the admin API', () => {
  const script = readFileSync(join(CONTRACTS_DIR, '..', 'scripts', 'check-no-free-text.sh'), 'utf8');
  assert.ok(script.includes('lint-admin.mjs'));
  const readme = readFileSync(join(CONTRACTS_DIR, 'README.md'), 'utf8');
  for (const needle of ['admin.openapi.yaml', 'audit/v1/audit.json', 'audit/v2/audit.json', 'audit/v3/audit.json', 'audit/v4/audit.json', 'audit/v5/audit.json', 'chains', 'shop_kinds', 'x-free-text-from', 'GET /admin/brands', 'x-free-text: feedback', 'x-free-text: curated', 'GET /admin/contributions', 'confirmation_id', 'dry_run', 'x-audit-list']) {
    assert.ok(readme.includes(needle), needle);
  }
  for (const name of AUDIT_LISTS) assert.ok(readme.includes(`\`${name}\``), name);
});

// ---- audit/v2 and the brand-to-roaster routes (M7-T4, ADR 0053 point 6) ----

const ULID = '01HZX3Q7E5K9M2N4P6R8T0V1WX';
const OTHER_ULID = '01HZX3Q7E5K9M2N4P6R8T0V1WY';
const ROASTER = { roaster_id: ULID, name: 'Example Roastery', city: 'Example City', country_id: OTHER_ULID, country_code: 'de', coffeedb_url: 'https://coffeedb.pro/roasters/example' };

test('audit/v1 is untouched', () => {
  const bytes = readFileSync(join(CONTRACTS_DIR, 'audit', 'v1', 'audit.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '19b004e4fcb56e56cd5ac442be8fea5ba35ebb332cb3061dd5828f7df671abb9');
  assert.deepEqual(validateAudit(loadAudit(1), auditSchema), []);
});

const addedIds = (previous, next) => Object.fromEntries(
  Object.keys(next.lists)
    .map((name) => [name, ids(next.lists[name]).slice(previous.lists[name]?.length ?? 0)])
    .filter(([, list]) => list.length > 0),
);

test('audit/v2 is untouched: v1 plus exactly the ids of M7-T4', () => {
  const bytes = readFileSync(join(CONTRACTS_DIR, 'audit', 'v2', 'audit.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'd5e20839993c5a774c3ee794afbdbe4d25eb845e6380e53b18ec443c13f2b21f');
  const v1 = loadAudit(1);
  const v2 = loadAudit(2);
  assert.equal(v2.version, 2);
  assert.deepEqual(validateAudit(v2, auditSchema), []);
  assert.deepEqual(checkAuditSuccession(v1, v2), []);
  assert.deepEqual(addedIds(v1, v2), {
    processes: ['coffeedb_import', 'brand_roaster_matching'],
    subject_kinds: ['brand', 'roaster'],
    decisions: ['suggest_roaster_link', 'link_roaster', 'unlink_roaster'],
    reasons: ['exact_name_match', 'suffix_name_match'],
  });
});

test('audit/v3 is untouched: v2 plus exactly the ids of M8-T1 (ADR 0069)', () => {
  const bytes = readFileSync(join(CONTRACTS_DIR, 'audit', 'v3', 'audit.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '91fe0642f76557f47a01d98564fcd8c3f8fae7b2f78d33982b999accd5430508');
  const v2 = loadAudit(2);
  const v3 = loadAudit(3);
  assert.equal(v3.version, 3);
  assert.deepEqual(validateAudit(v3, auditSchema), []);
  assert.deepEqual(checkAuditSuccession(v2, v3), []);
  assert.deepEqual(addedIds(v2, v3), {
    subject_kinds: ['curated_maker', 'contribution'],
    decisions: ['curated_maker_saved', 'curated_entry_saved', 'curated_entry_published', 'curated_entry_unpublished', 'contribution_rejected', 'contributor_granted', 'contributor_revoked'],
    reasons: ['copied_text', 'not_coffee'],
  });
});

test('succession fails: an id removed, renamed or reordered, or a skipped version', () => {
  const v10 = loadAudit(10);
  assertProblem(checkAuditSuccession(v10, brokenAudit((a) => { a.lists.processes.shift(); })), 'processes: version 11 does not start');
  assertProblem(checkAuditSuccession(v10, brokenAudit((a) => { a.lists.decisions[0].id = 'renamed'; })), 'decisions: version 11');
  assertProblem(checkAuditSuccession(v10, brokenAudit((a) => { a.lists.actors.reverse(); })), 'actors: version 11');
  assertProblem(checkAuditSuccession(v10, brokenAudit((a) => { delete a.lists.modes; })), 'modes: version 11');
  assertProblem(checkAuditSuccession(v10, brokenAudit((a) => { a.version = 12; })), 'does not follow');
});

test('brand and roaster schemas: ids, catalogue text and bounded values only', () => {
  const validate = compileAdminSchemas(doc);
  assert.deepEqual(validate('AdminRoaster', ROASTER), []);
  assert.ok(validate('AdminRoaster', { ...ROASTER, country_id: 'de' }).length > 0);
  assert.ok(validate('AdminRoaster', { ...ROASTER, slug: 'example' }).length > 0);
  const { country_code: omitted, ...half } = ROASTER;
  assert.ok(validate('AdminRoaster', half).length > 0);
  const brand = { brand_id: ULID, brand: 'example brand', bean_count: 3, proposals: [] };
  assert.deepEqual(validate('AdminBrand', brand), []);
  assert.deepEqual(validate('AdminBrand', { ...brand, link: { roaster_id: ULID }, proposals: [{ proposal_id: ULID, roaster_id: ULID, reason_id: 'suffix_name_match', roaster: ROASTER }] }), []);
  assert.ok(validate('AdminBrand', { ...brand, bean_count: -1 }).length > 0);
  assert.ok(validate('AdminBrand', { ...brand, brand: 'x'.repeat(201) }).length > 0);
  const record = { audit_id: ULID, at: '2026-12-04T10:00:00Z', actor: 'rule', process_id: 'brand_roaster_matching', subject_kind: 'brand', subject_id: ULID, mode: 'proposed', decision_id: 'suggest_roaster_link', reason_id: 'exact_name_match', version: 'brand_roaster.v1' };
  assert.deepEqual(validate('AuditRecord', record), []);
});

test('the link write and its dry run take roaster_id or unlink, never both, and ids only', () => {
  const validate = compileAdminSchemas(doc);
  for (const [name, extra] of [['BrandRoasterLinkChange', {}], ['BrandRoasterLinkChangeConfirmed', { confirmation_id: ULID }]]) {
    assert.deepEqual(validate(name, { roaster_id: ULID, ...extra }), [], name);
    assert.deepEqual(validate(name, { unlink: true, ...extra }), [], name);
    assert.ok(validate(name, { roaster_id: ULID, unlink: true, ...extra }).length > 0, name);
    assert.ok(validate(name, { roaster_id: 'Example Roastery', ...extra }).length > 0, name);
    assert.ok(validate(name, { roaster_id: ULID, brand: 'text', ...extra }).length > 0, name);
    assert.deepEqual(schemas(doc)[name].not, { required: ['roaster_id', 'unlink'] }, name);
  }
  assert.ok(validate('BrandRoasterLinkChangeConfirmed', { roaster_id: ULID }).length > 0);
  for (const route of ['/admin/brands/{brand_id}/roaster_link', '/admin/brands/{brand_id}/roaster_link/dry_run']) {
    assert.deepEqual(doc.paths[route].post.parameters, [{ $ref: '#/components/parameters/BrandIdPath' }]);
    assert.ok('404' in doc.paths[route].post.responses);
  }
});

test('the roaster list filters by a server-generated country_id, never a code', () => {
  const params = doc.paths['/admin/roasters'].get.parameters.map((p) => doc.components.parameters[p.$ref.split('/').pop()]);
  assert.deepEqual(params.map((p) => p.name), ['country_id', 'cursor', 'limit']);
  assert.deepEqual(params[0].schema, { $ref: '#/components/schemas/Id' });
  const app = loadOpenApi();
  assert.equal(schemas(doc).CountryCode.pattern, app.components.schemas.CountryCode.pattern);
  // Every roaster link the admin API may return is also valid in the app's API.
  const url = ROASTER.coffeedb_url;
  for (const schema of [schemas(doc).CoffeeDbRoasterUrl, app.components.schemas.CoffeeDbUrl]) assert.match(url, new RegExp(schema.pattern, 'u'));
  assert.ok(compileAdminSchemas(doc)('AdminRoaster', { ...ROASTER, coffeedb_url: 'https://coffeedb.pro/coffees/example' }).length > 0);
});

test('the roaster countries are paged: a server id, a response-only code and a count, no text', () => {
  const route = doc.paths['/admin/roaster_countries'];
  assert.deepEqual(Object.keys(route), ['get']);
  assert.deepEqual(route.get.parameters.map((p) => p.$ref.split('/').pop()), ['Cursor', 'Limit']);
  assert.deepEqual(route.get.responses['200'].content['application/json'].schema, { $ref: '#/components/schemas/AdminRoasterCountryPage' });
  const validate = compileAdminSchemas(doc);
  const country = { country_id: ULID, country_code: 'de', roaster_count: 3 };
  assert.deepEqual(validate('AdminRoasterCountryPage', { items: [country], next_cursor: 'abc' }), []);
  for (const missing of Object.keys(country)) {
    const { [missing]: omitted, ...rest } = country;
    assert.ok(validate('AdminRoasterCountry', rest).length > 0, missing);
  }
  assert.ok(validate('AdminRoasterCountry', { ...country, country_id: 'de' }).length > 0);
  assert.ok(validate('AdminRoasterCountry', { ...country, country_code: 'DE' }).length > 0);
  assert.ok(validate('AdminRoasterCountry', { ...country, roaster_count: 0 }).length > 0);
  assert.ok(validate('AdminRoasterCountry', { ...country, roaster_count: 1.5 }).length > 0);
  assert.ok(validate('AdminRoasterCountry', { ...country, label: 'Germany' }).length > 0);
});

test('one way to apply a link: the other writes say they refuse it', () => {
  const text = (route) => doc.paths[route].post.description ?? '';
  for (const route of ['/admin/proposal_decisions', '/admin/proposal_decisions/dry_run']) {
    for (const needle of ['suggest_roaster_link', 'confirm: true', '400']) assert.ok(text(route).includes(needle), `${route}: ${needle}`);
    assert.ok('400' in doc.paths[route].post.responses, route);
  }
  for (const route of ['/admin/overrides', '/admin/overrides/dry_run']) {
    for (const needle of ['suggest_roaster_link', 'link_roaster', 'unlink_roaster', '400']) assert.ok(text(route).includes(needle), `${route}: ${needle}`);
    assert.ok('400' in doc.paths[route].post.responses, route);
  }
  assert.ok(text('/admin/brands/{brand_id}/roaster_link').includes('only way'));
});

test('catalogue text: the three listed fields, read only, response only', () => {
  assert.deepEqual(checkAdminCatalogueText(doc), []);
  assert.equal(JSON.stringify(doc).split('"x-free-text-from"').length - 1, ADMIN_CATALOGUE_TEXT.length + AWIN_TEXT.length);
  for (const field of ADMIN_CATALOGUE_TEXT) assert.equal(schemas(doc)[field.schema].properties[field.property].readOnly, true);
});

test('catalogue text fails: marker elsewhere, wrong source, in a request, on another route, writable, country_code in a request', () => {
  const extra = broken((d) => { schemas(d).Placement.properties.title = { type: 'string', readOnly: true, maxLength: 50, 'x-free-text-from': 'coffeedb' }; });
  assertProblem(checkAdminCatalogueText(extra), 'x-free-text-from is only allowed on');
  assertProblem(checkAdminCatalogueText(broken((d) => { schemas(d).AdminBrand.properties.brand['x-free-text-from'] = 'coffeedb'; })), 'must carry x-free-text-from: open_food_facts');
  const inRequest = broken((d) => { schemas(d).BrandRoasterLinkChange.properties.roaster = { $ref: '#/components/schemas/AdminRoaster' }; });
  assertProblem(checkAdminCatalogueText(inRequest), 'it is allowed in responses only');
  const elsewhere = broken((d) => { schemas(d).AuditRecord.properties.roaster = { $ref: '#/components/schemas/AdminRoaster' }; });
  assertProblem(checkAdminCatalogueText(elsewhere), 'its responses reach AdminRoaster');
  assertProblem(lintAdminSchemas(broken((d) => { delete schemas(d).AdminRoaster.properties.name.readOnly; })), 'readOnly: true');
  const code = broken((d) => { schemas(d).BrandRoasterLinkChange.properties.country_code = { $ref: '#/components/schemas/CountryCode' }; });
  assertProblem(checkAdminCatalogueText(code), 'requests carry only ids');
  // A text-like name is still refused anywhere else.
  assertProblem(checkAdminFreeText(broken((d) => { schemas(d).AdminBrand.properties.name = { type: 'boolean' }; })), 'property name is named like text');
});

test('the credit link is response-only in the admin contract too, in its roaster form (M7-T72)', () => {
  assert.deepEqual(ADMIN_RESPONSE_ONLY_FIELDS, { country_code: 'CountryCode', coffeedb_url: 'CoffeeDbRoasterUrl' });
  assert.deepEqual(checkAdminCatalogueText(doc), []);
  assertProblem(checkAdminCatalogueText(broken((d) => {
    schemas(d).BrandRoasterLinkChange.properties.coffeedb_url = { $ref: '#/components/schemas/CoffeeDbRoasterUrl' };
  })), 'the response-only field coffeedb_url is reachable from');
  assertProblem(checkAdminCatalogueText(broken((d) => {
    schemas(d).AdminRoaster.properties.coffeedb_url = { $ref: '#/components/schemas/Id' };
  })), 'coffeedb_url must be exactly a $ref to #/components/schemas/CoffeeDbRoasterUrl');
});

// ---- Curated entries, makers and trusted contributors (M8-T1, ADR 0060, ADR 0069; admin API 0.4.0) ----

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });

test('admin 0.11.0: the version is pinned (0.10.0 plus the picture withdrawal pair of M10-T26a and audit/v7)', () => {
  assert.equal(doc.info.version, '0.23.0');  // 0.17.0: coach session list removed; 0.18.0: coach ratings (ADR 0117); 0.19.0: the coffee list (ADR 0118); 0.20.0: the package photo; 0.21.0: audit/v10; 0.22.0: the Awin deals, audit/v11; 0.23.0: the minimum of the shelf statistics (ADR 0125)
});

test('curated text: two typed schemas, taken only by the maker and entry writes, returned only by the queue, maker and entry reads', () => {
  assert.deepEqual(checkAdminCuratedText(doc), []);
  assert.deepEqual(ADMIN_CURATED_TEXT.map(({ schema, maxLength }) => [schema, maxLength]), [['CuratedName', 80], ['CuratedMakerName', 60]]);
  for (const { schema, maxLength } of ADMIN_CURATED_TEXT) {
    const node = schemas(doc)[schema];
    assert.deepEqual([node.type, node.minLength, node.maxLength, node['x-free-text'], node.readOnly], ['string', 1, maxLength, 'curated', undefined], schema);
  }
  // The same bounds as the app's typed fields, so an admin cannot publish what the app could not take.
  const app = loadOpenApi();
  for (const { schema } of ADMIN_CURATED_TEXT) {
    for (const key of ['type', 'minLength', 'maxLength', 'x-free-text']) assert.equal(schemas(doc)[schema][key], app.components.schemas[schema][key], `${schema}.${key}`);
  }
  for (const name of ['BeanCurated', 'CuratedMaker']) {
    for (const [property, node] of Object.entries(app.components.schemas[name].properties)) {
      if (node['x-free-text-from'] === 'curated') assert.equal(node.maxLength, schemas(doc)[property === 'name' && name === 'BeanCurated' ? 'CuratedName' : 'CuratedMakerName'].maxLength, `${name}.${property}`);
    }
  }
});

test('curated text fails: another typed field, a wrong bound, a pattern or readOnly', () => {
  const third = broken((d) => { schemas(d).Placement.properties.title = { type: 'string', minLength: 1, maxLength: 60, 'x-free-text': 'curated' }; });
  assertProblem(checkAdminCuratedText(third), 'x-free-text: curated is allowed only on');
  assertProblem(lintAdminSchemas(third), 'string without enum, pattern or format');
  assertProblem(lintAdminSchemas(broken((d) => { schemas(d).Placement.properties.title = { type: 'string', maxLength: 60 }; })), 'string without enum, pattern or format');
  assertProblem(checkAdminCuratedText(broken((d) => { schemas(d).CuratedName.maxLength = 200; })), 'curated text needs maxLength 80');
  assertProblem(lintAdminSchemas(broken((d) => { schemas(d).CuratedName.maxLength = 200; })), 'curated text needs maxLength 80');
  assertProblem(checkAdminCuratedText(broken((d) => { schemas(d).CuratedMakerName.pattern = '^[a-z]{1,60}$'; })), 'takes no pattern');
  assertProblem(checkAdminCuratedText(broken((d) => { schemas(d).CuratedMakerName.readOnly = true; })), 'takes no readOnly');
  assertProblem(checkAdminCuratedText(broken((d) => { delete schemas(d).CuratedName['x-free-text']; })), 'must carry x-free-text: curated');
  // The curated value does not count as a second feedback message, and the feedback value is not curated text.
  assert.deepEqual(checkAdminFreeText(doc), []);
  assertProblem(checkAdminFreeText(broken((d) => { schemas(d).CuratedName['x-free-text'] = 'feedback'; })), '3 fields carry x-free-text');
});

test('curated text fails: reachable from another write, a parameter, or a read that is not listed', () => {
  assertProblem(checkAdminCuratedText(broken((d) => { schemas(d).BeanStateChange.properties.name = ref('CuratedName'); })), 'POST /admin/bean_states/dry_run: its request body reaches CuratedName');
  assertProblem(checkAdminCuratedText(broken((d) => { schemas(d).ContributorChange.properties.name = ref('CuratedName'); })), 'its request body reaches CuratedName');
  // A maker name in the entry write, which takes the entry name only.
  assertProblem(checkAdminCuratedText(broken((d) => { schemas(d).CuratedEntryEdit.properties.maker = ref('CuratedMakerName'); })), 'POST /admin/curated_entries/dry_run: its request body reaches CuratedMakerName');
  assertProblem(checkAdminCuratedText(broken((d) => { d.components.parameters.Cursor.schema = ref('CuratedName'); })), 'reach CuratedName');
  assertProblem(checkAdminCuratedText(broken((d) => { schemas(d).AuditRecord.properties.name = ref('CuratedName'); })), 'GET /admin/audit: its responses reach CuratedName');
  assertProblem(checkAdminCuratedText(broken((d) => { schemas(d).AdminContributor.properties.maker = ref('CuratedMakerName'); })), 'GET /admin/contributors: its responses reach CuratedMakerName');
  assertProblem(checkAdminCuratedText(broken((d) => { schemas(d).Applied.properties.name = ref('CuratedName'); })), 'its responses reach CuratedName');
  // A text-like name is allowed only as an exact $ref to a curated schema.
  assertProblem(checkAdminFreeText(broken((d) => { schemas(d).AdminCuratedEntry.properties.name = { type: 'string', pattern: '^[a-z]{1,80}$' }; })), 'property name is named like text');
  assert.deepEqual(checkAdminFreeText(broken((d) => { schemas(d).AdminCuratedEntry.properties.name = { $ref: '#/components/schemas/CuratedName', description: 'x' }; })), []);
});

test('the one JPEG route: GET /admin/photos/{photo_id}, a raw body, and no other non-JSON answer', () => {
  assert.deepEqual(ADMIN_RAW_RESPONSES, { adminGetPhoto: 'image/jpeg' });
  assert.deepEqual(doc.paths['/admin/photos/{photo_id}'].get.responses['200'].content, { 'image/jpeg': { schema: { type: 'string', contentMediaType: 'image/jpeg' } } });
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/contributions'].get.responses['200'].content['image/jpeg'] = { schema: { type: 'string', contentMediaType: 'image/jpeg' } }; })), 'media type image/jpeg is not allowed');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/photos/{photo_id}'].get.responses['200'].content['image/jpeg'].schema = { type: 'string', contentMediaType: 'image/jpeg', maxLength: 5 }; })), 'must be exactly { type: string, contentMediaType: image/jpeg }');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/photos/{photo_id}'].get.responses['200'].content = { 'text/csv': { schema: { type: 'string', contentMediaType: 'text/csv' } } }; })), 'media type text/csv is not allowed');
});

test('curated attributes are vocabulary ids, bound to the published lists', () => {
  const app = loadOpenApi();
  for (const [admin, appName] of [['CoffeeProcess', 'Process'], ['RoastLevel', 'RoastLevel'], ['Origin', 'Origin'], ['Species', 'Species'], ['Variety', 'Variety']]) {
    assert.deepEqual(schemas(doc)[admin].enum, app.components.schemas[appName].enum, admin);
    assert.equal(schemas(doc)[admin]['x-vocabulary'], app.components.schemas[appName]['x-vocabulary'], admin);
  }
  assert.deepEqual(Object.keys(schemas(doc).CuratedAttributes.properties), Object.keys(app.components.schemas.BeanAttributes.properties));
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Origin.enum.push('atlantis'); }), audit, context.languages, context), 'enum differs from vocabulary origins');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Origin['x-vocabulary'] = 'oceans'; }), audit, context.languages, context), 'is not a published vocabulary list');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).VocabularyVersion.maximum = 9; }), audit, context.languages, context), 'latest published version 8');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Origin['x-vocabulary-range'] = 'brew.ranges.dose'; }), audit, context.languages, context), 'is not used in the admin API');
  assertProblem(checkAdminBindings(broken((d) => { delete schemas(d).Origin['x-vocabulary']; }), audit, context.languages, context), 'enum without x-audit-list');
  // The contribution state is the app's API enum.
  assert.deepEqual(schemas(doc).ContributionState.enum, app.components.schemas.ContributionState.enum);
  assert.equal(schemas(doc).ContributorCode.pattern, app.components.schemas.ContributorCode.pattern);
});

test('curated schemas accept what ADR 0069 allows and reject what it forbids', () => {
  const validate = compileAdminSchemas(doc);
  const edit = { maker_id: ULID, name: 'Example Espresso', vocabulary_version: 6, attributes: { process: 'washed' } };
  assert.deepEqual(validate('CuratedEntryEdit', edit), []);
  assert.deepEqual(validate('CuratedEntryEdit', { ...edit, bean_id: ULID, barcode: '4006381333931', picture_photo_id: OTHER_ULID, contribution_id: OTHER_ULID, expected_revision: 3 }), []);
  assert.ok(validate('CuratedEntryEdit', { ...edit, picture_photo_id: ULID, remove_picture: true }).length > 0, 'promote and remove together');
  assert.ok(validate('CuratedEntryEdit', { ...edit, name: 'x'.repeat(81) }).length > 0);
  assert.ok(validate('CuratedEntryEdit', { ...edit, attributes: { process: 'sun dried' } }).length > 0);
  assert.ok(validate('CuratedEntryEdit', { ...edit, maker: 'Example Roastery' }).length > 0, 'the maker is an id here');
  assert.ok(validate('CuratedEntryEdit', { ...edit, operator_id: '3f2b8c1e-5d7a-4e9b-8c3d-2a1b4c5d6e7f' }).length > 0);
  assert.ok(validate('CuratedEntryEditConfirmed', edit).length > 0, 'the write needs its confirmation');
  assert.deepEqual(validate('CuratedEntryEditConfirmed', { ...edit, confirmation_id: ULID }), []);
  assert.deepEqual(validate('CuratedMakerEdit', { name: 'Example Roastery' }), []);
  assert.ok(validate('CuratedMakerEdit', { name: 'y'.repeat(61) }).length > 0);
  assert.deepEqual(validate('CuratedPublication', { bean_id: ULID, publish: true, expected_revision: 2, reason_id: 'owner_decision' }), []);
  assert.ok(validate('CuratedPublication', { bean_id: ULID, publish: true, reason_id: 'owner_decision' }).length > 0, 'publish what the admin saw');
  assert.deepEqual(validate('ContributionRejection', { contribution_id: ULID, reason_id: 'copied_text' }), []);
  assert.ok(validate('ContributionRejection', { contribution_id: ULID, reason_id: 'looks copied' }).length > 0);
  assert.deepEqual(validate('ContributorChange', { contributor_code: '7K3M9Q2XRT', grant: true, reason_id: 'owner_decision' }), []);
  assert.ok(validate('ContributorChange', { contributor_code: 'someone@example.com', grant: true, reason_id: 'owner_decision' }).length > 0);
  assert.ok(validate('ContributorChange', { lookup_id: '3f2b8c1e-5d7a-4e9b-8c3d-2a1b4c5d6e7f', grant: true, reason_id: 'owner_decision' }).length > 0);
  const contribution = {
    contribution_id: ULID, state: 'pending', created_at: '2026-12-06T10:00:00Z', contributor_code: '7K3M9Q2XRT',
    barcode: '4006381333931', name: '<b>Example</b>', maker: 'Example Roastery', vocabulary_version: 6, attributes: {}, photo_ids: [OTHER_ULID],
  };
  assert.deepEqual(validate('AdminContributionPage', { items: [contribution] }), []);
  assert.ok(validate('AdminContribution', { ...contribution, user_id: ULID }).length > 0);
  assert.ok(validate('AdminContribution', { ...contribution, email: 'a@b.c' }).length > 0);
  assert.deepEqual(validate('AdminCuratedMakerPage', { items: [{ maker_id: ULID, name: 'Example Roastery', entries: 3, published: 2 }] }), []);
  assert.deepEqual(validate('AdminCuratedEntryPage', { items: [{ bean_id: ULID, maker_id: OTHER_ULID, name: 'Example', revision: 2, published_revision: 1, vocabulary_version: 6, attributes: {}, updated_at: '2026-12-06T10:00:00Z' }] }), []);
  assert.deepEqual(validate('AdminContributorPage', { items: [{ contributor_code: '7K3M9Q2XRT', since: '2026-12-06T10:00:00Z', publication_consent: true, pending: 0 }] }), []);
  assert.deepEqual(validate('Applied', { audit_id: ULID, created_id: OTHER_ULID }), []);
  const record = { audit_id: ULID, at: '2026-12-06T10:00:00Z', actor: 'operator', process_id: 'operator_write', subject_kind: 'contribution', subject_id: OTHER_ULID, mode: 'decided', decision_id: 'contribution_rejected', reason_id: 'copied_text', version: 'none' };
  assert.deepEqual(validate('AuditRecord', record), []);
});

test('admin 0.4.0 after review: the unverified-bean queue, its photos, and one contributor code\'s state', () => {
  const s = doc.components.schemas;
  // The queue serves label photos of unverified beans through the photo route; they are review material only.
  assert.match(doc.paths['/admin/photos/{photo_id}'].get.description, /label photo of a bean that is\s+still in the review\s+queue/);
  assert.match(doc.paths['/admin/photos/{photo_id}'].get.description, /never promoted/);
  assert.equal(s.AdminUnverifiedBean.properties.label_photo_ids.items.$ref, '#/components/schemas/Id');
  assert.ok(!('user_id' in s.AdminUnverifiedBean.properties));
  // The Open Food Facts text is catalogue text of its source, on the queue read only.
  for (const property of ['name', 'brand']) assert.equal(s.AdminOpenFoodFactsText.properties[property]['x-free-text-from'], 'open_food_facts');
  assert.deepEqual(
    ADMIN_CATALOGUE_TEXT.filter((f) => f.schema === 'AdminOpenFoodFactsText').map((f) => f.operations),
    [['adminListUnverifiedBeans', 'adminListCoffees'], ['adminListUnverifiedBeans', 'adminListCoffees']],
  );
  // One code: the path is the code's pattern; the answer names no account; the page normalises typed codes.
  const lookup = doc.paths['/admin/contributors/{contributor_code}'].get;
  assert.equal(lookup.operationId, 'adminGetContributor');
  assert.deepEqual(Object.keys(lookup.responses).sort(), ['200', '400', '401', '403', '404', '429']);
  assert.equal(doc.components.parameters.ContributorCodePath.schema.$ref, '#/components/schemas/ContributorCode');
  assert.match(lookup.description, /I and L read as 1, O read as 0/);
  assert.deepEqual(Object.keys(s.AdminContributorState.properties), ['contributor_code', 'contributor', 'since', 'publication_consent', 'pending']);
  // Typed curated text reaches neither new read.
  assert.deepEqual(checkAdminCuratedText(doc), []);
  assertProblem(checkAdminCuratedText(broken((d) => {
    d.components.schemas.AdminUnverifiedBean.properties.suggested = { $ref: '#/components/schemas/CuratedName' };
  })), 'GET /admin/unverified_beans: its responses reach CuratedName');
});

// ==== M11-T3: operator capture routes, audit/v4, admin 0.5.0 (ADR 0088, ADR 0051) ====

const CAPTURE_ROUTES = {
  'GET /admin/visits': 'adminListVisits',
  'POST /admin/visits': 'adminStartVisit',
  'GET /admin/visits/{visit_id}/captures': 'adminListCaptures',
  'POST /admin/visits/{visit_id}/captures': 'adminCreateCapture',
  'POST /admin/captures/{capture_id}/photos': 'adminCreateCapturePhoto',
  'POST /admin/captures/{capture_id}/photos/{photo_id}/complete': 'adminCompleteCapturePhoto',
  'DELETE /admin/captures/{capture_id}/photos/{photo_id}': 'adminDeleteCapturePhoto',
  'DELETE /admin/captures/{capture_id}': 'adminDeleteCapture',
};
const TUTORIAL_OWN_WRITES = ['adminSaveTutorialStep', 'adminDiscardTutorialDraft', 'adminCreateTutorialPhoto', 'adminCompleteTutorialPhoto', 'adminRemoveTutorialStepPhoto', 'adminRemoveTutorialHeroPhoto'];
const CURATED_PHOTO_OWN_WRITES = ['adminCreateCuratedPhoto', 'adminCompleteCuratedPhoto'];
const opAt = (key) => { const [method, route] = key.split(' '); return doc.paths[route]?.[method.toLowerCase()]; };

test('audit/v4 is untouched: v3 plus exactly the ids of M11-T3 and M11-T21 (ADR 0088), v3 unchanged', () => {
  const bytes = readFileSync(join(CONTRACTS_DIR, 'audit', 'v4', 'audit.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '52486dc2d056f21be3a3cce419b20f205a21f70e0530ee2832073d589b723949');
  const audit = loadAudit(4);
  assert.equal(audit.version, 4);
  const v3 = loadAudit(3);
  assert.deepEqual(validateAudit(audit, auditSchema), []);
  assert.deepEqual(checkAuditSuccession(v3, audit), []);
  assert.deepEqual(checkAuditLists(audit), []);
  assert.deepEqual(addedIds(v3, audit), {
    processes: ['capture'],
    subject_kinds: ['visit', 'capture'],
    decisions: ['visit_started', 'capture_deleted', 'capture_picture_chosen', 'capture_picture_removed'],
    shop_kinds: ['supermarket', 'discounter', 'roaster_shop', 'cafe', 'other'],
  });
  // The shop kinds are a list of v4 only; no earlier version has one.
  for (const version of [1, 2, 3]) assert.equal(loadAudit(version).lists.shop_kinds, undefined, `v${version}`);
});

test('the shop kind list is pinned: five closed ids, bound by x-audit-list, no name or place', () => {
  assert.deepEqual(ids(audit.lists.shop_kinds), ['supermarket', 'discounter', 'roaster_shop', 'cafe', 'other']);
  assert.deepEqual(schemas(doc).ShopKind.enum, ids(audit.lists.shop_kinds));
  assert.equal(schemas(doc).ShopKind['x-audit-list'], 'shop_kinds');
  assert.ok(AUDIT_LISTS.includes('shop_kinds'));
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).ShopKind.enum.push('kiosk'); }), audit), 'not in the list kiosk');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).ShopKind.enum.pop(); }), audit), 'missing other');
});

test('the closed capture lists are pinned: angle, bag state, photo state', () => {
  assert.deepEqual(ADMIN_ENUMS.angle, ['front', 'back', 'side', 'other']);
  assert.deepEqual(ADMIN_ENUMS.capture_state, ['empty', 'uploaded', 'analysed', 'failed']);
  assert.deepEqual(ADMIN_ENUMS.photo_state, ['pending', 'uploaded', 'person_removed', 'failed']);
  for (const [schema, list] of [['Angle', 'angle'], ['CaptureState', 'capture_state'], ['PhotoState', 'photo_state']]) {
    assert.deepEqual(schemas(doc)[schema].enum, ADMIN_ENUMS[list], schema);
    assert.equal(schemas(doc)[schema]['x-admin-enum'], list, schema);
  }
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Angle.enum.push('top'); }), audit), 'enum differs from x-admin-enum angle');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).PhotoState['x-admin-enum'] = 'colour'; }), audit), 'is not one of');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Angle['x-admin-extra'] = true; }), audit), 'unknown keyword x-admin-extra');
});

test('the capture routes exist with their operation ids, in the contract order read first', () => {
  for (const [key, operationId] of Object.entries(CAPTURE_ROUTES)) assert.equal(opAt(key)?.operationId, operationId, key);
  assert.deepEqual(Object.keys(ADMIN_OWN_RECORD_WRITES).filter((name) => !Object.values(CAPTURE_ROUTES).includes(name)), ['adminSetCaptureEan', 'adminSetHighlightQuality', ...CURATED_PHOTO_OWN_WRITES, ...TUTORIAL_OWN_WRITES]);
  assert.deepEqual(checkAdminStructure(doc), []);
});

test('every capture write is an own-record write with a stated reason: no confirmation_id, no dry run', () => {
  for (const [operationId, own] of Object.entries(ADMIN_OWN_RECORD_WRITES)) {
    const op = doc.paths[own.route][own.method];
    assert.equal(op.operationId, operationId);
    assert.ok(own.reason.length >= 10, operationId);
    assert.equal(doc.paths[`${own.route}/dry_run`], undefined, operationId);
    assert.equal(op.requestBody !== undefined, own.body, operationId);
    assert.ok(!JSON.stringify(op).includes('confirmation_id'), operationId);
  }
  // A write route that is not listed gets no exemption: the lint asks for the dry-run pair.
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/visits'].post.operationId = 'adminStartVisitToo'; })), 'a write route must require confirmation_id');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/visits'].post.operationId = 'adminStartVisitToo'; })), 'ADMIN_OWN_RECORD_WRITES');
  // An exempt write may not also take a confirmation or have a dry run.
  assertProblem(checkAdminStructure(broken((d) => { schemas(d).VisitStart.properties.confirmation_id = ref('ConfirmationId'); })), 'an exempt write takes no confirmation_id');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/visits/dry_run'] = clone(d.paths['/admin/visits']); delete d.paths['/admin/visits/dry_run'].get; })), 'an exempt write has no dry-run route');
  // Moved to another method or route, or given or refused a body against its entry.
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/captures/{capture_id}'].post = d.paths['/admin/captures/{capture_id}'].delete; delete d.paths['/admin/captures/{capture_id}'].delete; })), 'must be DELETE /admin/captures/{capture_id}');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/visits/{visit_id}/captures'].post.requestBody = clone(d.paths['/admin/visits'].post.requestBody); })), 'takes no body');
  assertProblem(checkAdminStructure(broken((d) => { delete d.paths['/admin/visits'].post.requestBody; })), 'takes a body');
  assertProblem(checkAdminStructure(broken((d) => { delete d.paths['/admin/captures/{capture_id}/ean']; })), 'adminSetCaptureEan: listed in ADMIN_OWN_RECORD_WRITES but not in the document');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/visits'].put = clone(d.paths['/admin/visits'].post); d.paths['/admin/visits'].put.operationId = 'adminPutVisit'; })), 'writes are POST only');
});

test('the visit is started with one closed shop kind and nothing else; the id and the time are the server\'s', () => {
  const validate = compileAdminSchemas(doc);
  assert.deepEqual(validate('VisitStart', { shop_kind: 'cafe' }), []);
  for (const bad of [{}, { shop_kind: 'Kiosk' }, { shop_kind: 'cafe', name: 'Example Shop' }, { shop_kind: 'cafe', visit_id: ULID }, { shop_kind: 'cafe', operator_id: ULID }, { shop_kind: 'cafe', latitude: 52.5 }]) {
    assert.ok(validate('VisitStart', bad).length > 0, JSON.stringify(bad));
  }
  assert.deepEqual(validate('VisitStarted', { visit_id: ULID, started_at: '2026-12-09T10:00:00Z', audit_id: OTHER_ULID }), []);
  const counts = { empty: 0, uploaded: 3, analysed: 0, failed: 1 };
  const visit = { visit_id: ULID, shop_kind: 'supermarket', started_at: '2026-12-09T10:00:00Z', captures: counts };
  assert.deepEqual(validate('AdminVisit', visit), []);
  assert.ok(validate('AdminVisit', { ...visit, captures: { ...counts, uploaded: -1 } }).length > 0);
  assert.ok(validate('AdminVisit', { ...visit, address: 'Example Street 1' }).length > 0);
  // Newest first, paged.
  assert.deepEqual(opAt('GET /admin/visits').parameters.map((p) => p.$ref), ['#/components/parameters/Cursor', '#/components/parameters/Limit']);
});

test('a bag has 0 to 6 photos, each with an id, a closed angle and a state; no text', () => {
  const validate = compileAdminSchemas(doc);
  const photo = (extra = {}) => ({ photo_id: ULID, state: 'uploaded', ...extra });
  const bag = (photos) => ({ capture_id: OTHER_ULID, state: 'uploaded', created_at: '2026-12-09T10:00:00Z', photos });
  assert.equal(schemas(doc).AdminCapture.properties.photos.maxItems, 6);
  assert.deepEqual(validate('AdminCapture', bag([photo({ angle: 'front' }), photo({ angle: 'back' }), photo()])), []);
  assert.deepEqual(validate('AdminCapture', { ...bag([]), state: 'empty' }), []);
  assert.deepEqual(validate('AdminCapture', { ...bag([photo()]), ean: '4006381333931' }), []);
  assert.ok(validate('AdminCapture', bag(Array.from({ length: 7 }, () => photo()))).length > 0);
  assert.ok(validate('AdminCapture', bag([photo({ angle: 'top' })])).length > 0);
  assert.ok(validate('AdminCapture', bag([photo({ state: 'deleted' })])).length > 0);
  assert.ok(validate('AdminCapture', bag([photo({ caption: 'front of the bag' })])).length > 0);
  assert.ok(validate('AdminCapture', { ...bag([photo()]), state: 'pending' }).length > 0);
  assert.ok(validate('AdminCapture', { ...bag([photo()]), note: 'text' }).length > 0);
});

test('the photo upload target is a presigned POST for one JPEG: fixed type and size, an operator staging key, 6 photos at most', () => {
  const validate = compileAdminSchemas(doc);
  const fields = {
    key: `uploads/operator/${ULID}.jpg`, bucket: 'cupmark-dev-photos-123456789012', content_type: 'image/jpeg', policy: 'eyJleHBpcmF0aW9uIjoiMiJ9',
    x_amz_algorithm: 'AWS4-HMAC-SHA256', x_amz_credential: 'ASIAEXAMPLEEXAMPLE1/20261209/eu-central-1/s3/aws4_request', x_amz_date: '20261209T100000Z', x_amz_signature: 'a'.repeat(64),
  };
  const upload = { photo_id: ULID, upload: { url: 'https://cupmark-dev-photos-123456789012.s3.eu-central-1.amazonaws.com/', fields }, expires_at: '2026-12-09T10:10:00Z', max_bytes: 8388608 };
  assert.deepEqual(validate('CapturePhotoUpload', upload), []);
  const withFields = (change) => ({ ...upload, upload: { ...upload.upload, fields: { ...fields, ...change } } });
  assert.ok(validate('CapturePhotoUpload', withFields({ key: `uploads/${ULID}.jpg` })).length > 0, 'the label photo key is not an operator key');
  assert.ok(validate('CapturePhotoUpload', withFields({ key: `uploads/operator/${ULID}.png` })).length > 0);
  assert.ok(validate('CapturePhotoUpload', withFields({ key: `operator-captures/${ULID}/${ULID}/${ULID}.jpg` })).length > 0, 'never the final key');
  assert.ok(validate('CapturePhotoUpload', withFields({ content_type: 'image/png' })).length > 0);
  assert.ok(validate('CapturePhotoUpload', { ...upload, max_bytes: 9000000 }).length > 0);
  assert.ok(validate('CapturePhotoUpload', { ...upload, upload: { ...upload.upload, url: 'https://example.com/' } }).length > 0);
  // The request: an optional closed angle and, for a retry, an id the server issued.
  assert.deepEqual(validate('CapturePhotoRequest', {}), []);
  assert.deepEqual(validate('CapturePhotoRequest', { angle: 'back', photo_id: ULID }), []);
  assert.ok(validate('CapturePhotoRequest', { angle: 'back of the pack' }).length > 0);
  assert.ok(validate('CapturePhotoRequest', { photo_id: 'photo-1' }).length > 0);
  const create = opAt('POST /admin/captures/{capture_id}/photos');
  assert.deepEqual(Object.keys(create.responses).sort(), ['201', '400', '401', '403', '404', '409', '429']);
  assert.match(create.description, /seventh photo is 409/);
  assert.match(create.description, /image\/jpeg/);
  assert.ok(opAt('POST /admin/captures/{capture_id}/photos/{photo_id}/complete').responses['409']);
  assert.equal(opAt('POST /admin/captures/{capture_id}/photos/{photo_id}/complete').requestBody, undefined);
});

test('delete answers: the photo 204, the bag the audit record; the bag list and the photo route read the photos', () => {
  assert.deepEqual(Object.keys(opAt('DELETE /admin/captures/{capture_id}/photos/{photo_id}').responses).sort(), ['204', '400', '401', '403', '404', '429']);
  // Idempotent: a repeat for a photo already gone is 204, 404 is for an unknown bag only.
  assert.match(opAt('DELETE /admin/captures/{capture_id}/photos/{photo_id}').description, /already\s+gone is 204 too/);
  assert.match(opAt('DELETE /admin/captures/{capture_id}/photos/{photo_id}').description, /unknown bag is 404/);
  assert.match(schemas(doc).AdminBarcodeLookup.properties.name.description, /covers all three\s+sources/);
  assert.equal(opAt('DELETE /admin/captures/{capture_id}').responses['200'].content['application/json'].schema.$ref, '#/components/schemas/Applied');
  assert.match(opAt('DELETE /admin/captures/{capture_id}').description, /capture_deleted/);
  assert.match(opAt('POST /admin/visits').description, /visit_started/);
  assert.deepEqual(Object.keys(opAt('GET /admin/photos/{photo_id}').responses).sort(), ['200', '400', '401', '403', '404', '429']);
});

test('capture requests carry ids and closed values only: no string without enum or pattern, no new free-text marker, no operator id', () => {
  assert.deepEqual(lintAdminSchemas(doc), []);
  assert.deepEqual(checkAdminFreeText(doc), []);
  const marked = [];
  const walk = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => walk(child, [...path, i]));
    else if (node !== null && typeof node === 'object') {
      for (const key of ['x-free-text', 'x-free-text-from']) if (key in node) marked.push(`${path.join('/')}:${node[key]}`);
      for (const [key, child] of Object.entries(node)) walk(child, [...path, key]);
    }
  };
  walk(doc, []);
  // The markers of admin 0.4.0 plus the one barcode name of M11-T25; the capture routes add none on a request.
  assert.equal(marked.filter((m) => m.startsWith('components/schemas/AdminBarcodeLookup/')).length, 1);
  assert.equal(marked.filter((m) => /Capture|Visit/.test(m.split(':')[0]) && !m.startsWith('components/schemas/AdminBarcodeLookup') && !m.startsWith('components/schemas/AdminCaptureProposal/')).length, 0);
  for (const name of ['VisitStart', 'CapturePhotoRequest', 'CaptureEan']) {
    for (const [property, node] of Object.entries(schemas(doc)[name].properties)) {
      const resolved = node.$ref ? schemas(doc)[node.$ref.split('/').pop()] : node;
      assert.ok(resolved.enum || resolved.pattern, `${name}.${property}`);
      assert.ok(!['operator_id', 'operator', 'user_id', 'at', 'visit_id', 'capture_id'].includes(property), `${name}.${property}`);
    }
  }
  assertProblem(lintAdminSchemas(broken((d) => { schemas(d).VisitStart.properties.shop_name = { type: 'string', maxLength: 60 }; })), 'string without enum, pattern or format');
  assertProblem(checkAdminStructure(broken((d) => { schemas(d).CapturePhotoRequest.properties.operator_id = ref('Id'); })), 'request field operator_id');
});

test('the app contract is untouched by the capture work: no admin route, no capture schema, no capture field', () => {
  const app = loadOpenApi();
  assert.deepEqual(Object.keys(app.paths).filter((route) => route.startsWith('/admin')), []);
  const names = Object.keys(app.components.schemas);
  for (const name of ['ShopKind', 'Angle', 'VisitStart', 'AdminCapture', 'CapturePhotoUpload', 'CaptureState', 'PhotoState', 'AdminBarcodeLookup', 'CapturePictureChoice']) assert.ok(!names.includes(name), name);
  assert.ok(!JSON.stringify(app).includes('capture_image_id'));
  assert.ok(!JSON.stringify(app).includes('operator-captures'));
  assert.deepEqual(checkAdminOpenApi(doc, audit, context.languages, context), []);
});

test('the README names the admin 0.5.0 capture routes, audit/v4 and the exempt writes', () => {
  const readme = readFileSync(join(CONTRACTS_DIR, 'README.md'), 'utf8');
  for (const needle of ['0.5.0', 'POST /admin/visits', 'GET /admin/visits/{visit_id}/captures', 'POST /admin/captures/{capture_id}/photos', 'DELETE /admin/captures/{capture_id}', 'ADMIN_OWN_RECORD_WRITES', 'audit/v4', 'shop_kinds', 'x-admin-enum', 'audit/v5']) {
    assert.ok(readme.includes(needle), needle);
  }
});

// ==== M11-T25: the barcode of a bag and the operator lookup (ADR 0088 addendum 3) ====

test('the ean is digits only, 8 to 14, set by one PUT on the bag and returned by the bag list', () => {
  const validate = compileAdminSchemas(doc);
  assert.equal(schemas(doc).Ean.pattern, '^[0-9]{8,14}$');
  for (const good of ['12345670', '036000291452', '4006381333931', '40063813339318']) assert.deepEqual(validate('CaptureEan', { ean: good }), [], good);
  for (const bad of ['1234567', '123456789012345', '40063813339A1', '4006 3813 3393', '', '٤٠٠٦٣٨١٣٣٣٩٣١', '4006381333931\n']) assert.ok(validate('CaptureEan', { ean: bad }).length > 0, JSON.stringify(bad));
  assert.ok(validate('CaptureEan', { ean: '4006381333931', note: 'x' }).length > 0);
  const put = opAt('PUT /admin/captures/{capture_id}/ean');
  assert.equal(put.operationId, 'adminSetCaptureEan');
  assert.equal(put.requestBody.content['application/json'].schema.$ref, '#/components/schemas/CaptureEan');
  assert.ok(put.responses['400'] && put.responses['404']);
  assert.match(put.description, /GS1 check/);
  assert.match(put.description, /stores a 12 or 13 digit code as 13 digits/);
  assert.equal(schemas(doc).AdminCapture.properties.ean.$ref, '#/components/schemas/Ean');
  assert.ok(!schemas(doc).AdminCapture.required.includes('ean'));
  // The own-record exemption is stated, and the setting is not a decision id of the audit list.
  assert.match(ADMIN_OWN_RECORD_WRITES.adminSetCaptureEan.reason, /not audited separately/);
  assert.ok(!ids(audit.lists.decisions).some((id) => /ean|barcode/.test(id)));
  assertProblem(checkAdminStructure(broken((d) => { delete d.paths['/admin/captures/{capture_id}/ean'].put.operationId; d.paths['/admin/captures/{capture_id}/ean'].put.operationId = 'adminSetCaptureEanToo'; })), 'writes are POST only');
});

test('the barcode lookup is a read: the path is the digit pattern, the answer says known, a closed source and a read-only name', () => {
  const validate = compileAdminSchemas(doc);
  const get = opAt('GET /admin/barcodes/{barcode}');
  assert.equal(get.operationId, 'adminGetBarcode');
  assert.equal(get.requestBody, undefined);
  assert.equal(doc.components.parameters.BarcodePath.schema.$ref, '#/components/schemas/Ean');
  assert.deepEqual(ADMIN_ENUMS.barcode_source, ['catalogue', 'curated', 'open_food_facts']);
  assert.deepEqual(validate('AdminBarcodeLookup', { known: false }), []);
  assert.deepEqual(validate('AdminBarcodeLookup', { known: true, source: 'curated', name: 'Example Coffee' }), []);
  assert.ok(validate('AdminBarcodeLookup', { known: true, source: 'coffeedb', name: 'Example Coffee' }).length > 0, 'CoffeeDB is not a source');
  assert.ok(validate('AdminBarcodeLookup', { source: 'catalogue' }).length > 0);
  assert.ok(validate('AdminBarcodeLookup', { known: true, name: '' }).length > 0);
  assert.ok(validate('AdminBarcodeLookup', { known: true, user_id: ULID }).length > 0);
  const name = schemas(doc).AdminBarcodeLookup.properties.name;
  assert.deepEqual([name.readOnly, name['x-free-text-from'], name.type, name.maxLength], [true, 'open_food_facts', 'string', 150]);
  assert.deepEqual(ADMIN_CATALOGUE_TEXT.filter((f) => f.schema === 'AdminBarcodeLookup'), [{ schema: 'AdminBarcodeLookup', property: 'name', source: 'open_food_facts', operations: ['adminGetBarcode'] }]);
  assert.deepEqual(checkAdminCatalogueText(doc), []);
  // Response only, and nothing else returns it.
  assertProblem(checkAdminCatalogueText(broken((d) => { schemas(d).CaptureEan.properties.lookup = ref('AdminBarcodeLookup'); })), 'its responses reach AdminBarcodeLookup');
  assertProblem(checkAdminCatalogueText(broken((d) => { schemas(d).VisitStart.properties.lookup = ref('AdminBarcodeLookup'); })), 'is reachable from');
});

test('M11-T25 adds no audit id and no request string except the digit pattern; the app contract has no admin barcode route', () => {
  const app = loadOpenApi();
  assert.ok(!Object.keys(app.paths).some((route) => route.includes('/admin')));
  assert.ok(!('/barcodes/{barcode}' in doc.paths));
  for (const name of ['CaptureEan', 'VisitStart', 'CapturePhotoRequest']) {
    for (const node of Object.values(schemas(doc)[name].properties)) assert.ok(!('x-free-text' in node) && !('x-free-text-from' in node), name);
  }
});

// ==== M11-T21: choose and remove the fallback picture of a coffee (ADR 0088 addendum 2, ADR 0051) ====

const PICTURE = '/admin/curated_entries/{entry_id}/capture_picture';

test('the capture picture has a dry run shared by choose and remove, and two confirmed writes', () => {
  assert.deepEqual(Object.keys(ADMIN_SHARED_DRY_RUNS), [PICTURE]);
  const choose = doc.paths[PICTURE].post;
  const remove = doc.paths[PICTURE].delete;
  const dry = doc.paths[`${PICTURE}/dry_run`].post;
  assert.deepEqual([choose.operationId, remove.operationId, dry.operationId], ['adminChooseCapturePicture', 'adminRemoveCapturePicture', 'adminCapturePictureDryRun']);
  assert.equal(dry.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/DryRun');
  assert.equal(choose.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/Applied');
  assert.equal(remove.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/Applied');
  assert.ok(choose.responses['409'] && remove.responses['409'] && dry.responses['409']);
  assert.equal(remove.requestBody, undefined);
  const query = remove.parameters.map((p) => (p.$ref ? doc.components.parameters[p.$ref.split('/').pop()] : p)).find((p) => p.name === 'confirmation_id');
  assert.deepEqual([query.in, query.required, query.schema.$ref], ['query', true, '#/components/schemas/ConfirmationId']);
  assert.deepEqual(Object.keys(schemas(doc).CapturePictureChoice.properties), ['action', 'photo_id']);
  assert.deepEqual(schemas(doc).CapturePictureChoiceConfirmed.required, ['photo_id', 'confirmation_id']);
  assert.deepEqual(checkAdminStructure(doc), []);
});

test('the capture picture lint fails: a delete without the query confirmation, a write without a dry run, other dry-run fields', () => {
  assertProblem(checkAdminStructure(broken((d) => { d.paths[PICTURE].delete.parameters = [{ $ref: '#/components/parameters/EntryIdPath' }]; })), 'required query parameter');
  assertProblem(checkAdminStructure(broken((d) => { delete d.paths[`${PICTURE}/dry_run`]; })), 'ADMIN_SHARED_DRY_RUNS needs');
  assertProblem(checkAdminStructure(broken((d) => { delete schemas(d).CapturePictureChoice.properties.action; })), 'must be action, photo_id');
  assertProblem(checkAdminStructure(broken((d) => { schemas(d).CapturePictureChoice.properties.photo_id = { description: 'other', $ref: '#/components/schemas/Id' }; })), 'field photo_id differs');
  assertProblem(checkAdminStructure(broken((d) => { delete d.paths[PICTURE].delete.responses['409']; })), 'must answer 409');
  assertProblem(checkAdminStructure(broken((d) => { d.paths[PICTURE].delete.responses['200'].content['application/json'].schema.$ref = '#/components/schemas/DryRun'; })), 'must return $ref #/components/schemas/Applied');
  // The shared exception is for this route only: another delete with a dry run is not covered by it.
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/overrides'].delete = { operationId: 'adminDeleteOverride', responses: d.paths['/admin/overrides'].post.responses }; })), 'writes are POST only');
});

test('the capture picture takes ids and a closed action; a photo is an id, never text', () => {
  const validate = compileAdminSchemas(doc);
  assert.deepEqual(ADMIN_ENUMS.capture_picture_action, ['choose', 'remove']);
  assert.deepEqual(validate('CapturePictureChoice', { action: 'choose', photo_id: ULID }), []);
  assert.deepEqual(validate('CapturePictureChoice', { action: 'remove' }), []);
  assert.ok(validate('CapturePictureChoice', { action: 'replace' }).length > 0);
  assert.ok(validate('CapturePictureChoice', { action: 'choose', photo_id: 'front.jpg' }).length > 0);
  assert.ok(validate('CapturePictureChoice', { action: 'choose', photo_id: ULID, caption: 'x' }).length > 0);
  assert.deepEqual(validate('CapturePictureChoiceConfirmed', { photo_id: ULID, confirmation_id: OTHER_ULID }), []);
  assert.ok(validate('CapturePictureChoiceConfirmed', { photo_id: ULID }).length > 0);
  assert.ok(validate('CapturePictureChoiceConfirmed', { confirmation_id: OTHER_ULID }).length > 0);
  // A photo that is person_removed is refused with 409 (the people rule), as is a photo not uploaded; stated on all three routes.
  for (const operation of [doc.paths[PICTURE].post, doc.paths[`${PICTURE}/dry_run`].post]) assert.match(JSON.stringify(operation), /person_removed/);
  assert.match(doc.paths[PICTURE].post.description, /can never become a picture/);
  assert.deepEqual(lintAdminSchemas(doc), []);
});

test('the entry read shows capture_image_id, response only; the app contract has no such field and the decisions are in audit/v4', () => {
  const validate = compileAdminSchemas(doc);
  const entry = { bean_id: ULID, maker_id: OTHER_ULID, name: 'Example Coffee', revision: 1, vocabulary_version: 7, attributes: {}, updated_at: '2026-12-09T10:00:00Z' };
  assert.deepEqual(validate('AdminCuratedEntry', entry), []);
  assert.deepEqual(validate('AdminCuratedEntry', { ...entry, capture_image_id: OTHER_ULID }), []);
  assert.ok(validate('AdminCuratedEntry', { ...entry, capture_image_id: 'photo.jpg' }).length > 0);
  for (const name of ['CuratedEntryEdit', 'CuratedEntryEditConfirmed']) assert.ok(!('capture_image_id' in schemas(doc)[name].properties), name);
  const app = loadOpenApi();
  assert.ok(!JSON.stringify(app).includes('capture_image_id'));
  assert.ok(!Object.keys(app.paths).some((route) => route.includes('capture_picture')));
  assert.ok(ids(audit.lists.decisions).includes('capture_picture_chosen') && ids(audit.lists.decisions).includes('capture_picture_removed'));
  assert.ok(ids(loadAudit(3).lists.decisions).every((id) => !id.startsWith('capture_')));
});

// ==== M11-T4 and M11-T32: analysis, proposals, nearby shops, audit/v5, admin 0.6.0 (ADR 0088 and addendum 5) ====

const CHAINS = ['aldi', 'lidl', 'rewe', 'edeka', 'kaufland', 'penny', 'netto', 'dm', 'rossmann', 'tegut', 'denns', 'alnatura', 'globus', 'real', 'marktkauf', 'nahkauf', 'budni', 'mueller', 'other'];

test('audit/v5 is v4 plus exactly the ids of M11-T4 and the chains of M11-T32, v4 unchanged (v7 is the bound version since admin 0.11.0)', () => {
  assert.equal(AUDIT_VERSION, 11);
  assert.equal(audit.version, 11);
  const v4 = loadAudit(4);
  const audit5 = loadAudit(5);
  assert.deepEqual(validateAudit(audit5, auditSchema), []);
  assert.deepEqual(checkAuditSuccession(v4, audit5), []);
  assert.deepEqual(checkAuditLists(audit5), []);
  assert.deepEqual(addedIds(v4, audit5), {
    processes: ['capture_analysis'],
    decisions: ['proposed_catalogue_entry', 'proposed_vocabulary_value'],
    reasons: ['read_from_pack', 'no_barcode_found', 'unknown_value', 'person_in_photo', 'model_unreadable', 'budget_stopped'],
    chains: CHAINS,
  });
  // Every list of v4 is copied unchanged, ids and order; the proposal decisions reuse confirm_proposal and reject_proposal.
  for (const [name, list] of Object.entries(v4.lists)) assert.deepEqual(audit.lists[name].slice(0, list.length), list, name);
  assert.ok(!ids(audit.lists.decisions).some((id) => ['capture_confirmed', 'capture_rejected'].includes(id)));
  // No web search at first (ADR 0088 owner answer 3): web_supported is not added, since a published id can never go.
  assert.ok(!ids(audit.lists.reasons).includes('web_supported'));
  // The chains are a list of v5 only.
  for (const version of [1, 2, 3, 4]) assert.equal(loadAudit(version).lists.chains, undefined, `v${version}`);
});

test('the chain list is closed and referenced: ChainId binds it, and the visit, the nearby answer and the audit record use it', () => {
  assert.deepEqual(ids(audit.lists.chains), CHAINS);
  assert.deepEqual(schemas(doc).ChainId.enum, CHAINS);
  assert.equal(schemas(doc).ChainId['x-audit-list'], 'chains');
  assert.ok(AUDIT_LISTS.includes('chains'));
  for (const [name, property] of [['VisitStart', 'chain_id'], ['VisitStarted', 'chain_id'], ['AdminVisit', 'chain_id'], ['NearbyShop', 'chain_id'], ['AuditRecord', 'chain_id']]) {
    assert.equal(schemas(doc)[name].properties[property].$ref, '#/components/schemas/ChainId', `${name}.${property}`);
    assert.ok(!(schemas(doc)[name].required ?? []).includes(property), `${name}.${property} is optional`);
  }
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).ChainId.enum.push('corner_shop'); }), audit), 'not in the list corner_shop');
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).ChainId.enum.pop(); }), audit), 'missing other');
  assertProblem(checkAdminBindings(broken((d) => { delete schemas(d).ChainId; }), audit), 'audit list chains is not used by any schema');
});

test('the new closed lists are pinned as admin enums', () => {
  assert.deepEqual(ADMIN_ENUMS.distance_band, ['under_50m', 'under_100m', 'under_250m']);
  assert.deepEqual(ADMIN_ENUMS.cost_unit, ['eurocent']);
  assert.deepEqual(ADMIN_ENUMS.run_state, ['queued', 'running', 'finished', 'stopped', 'failed']);
  assert.deepEqual(ADMIN_ENUMS.proposal_state, ['pending', 'confirmed', 'rejected']);
  assert.deepEqual(ADMIN_ENUMS.proposal_attribute, ['process', 'roast_level', 'origin', 'species', 'variety']);
  for (const [schema, list] of [['DistanceBand', 'distance_band'], ['CostUnit', 'cost_unit'], ['RunState', 'run_state'], ['ProposalState', 'proposal_state'], ['ProposalAttribute', 'proposal_attribute']]) {
    assert.deepEqual(schemas(doc)[schema].enum, ADMIN_ENUMS[list], schema);
    assert.equal(schemas(doc)[schema]['x-admin-enum'], list, schema);
  }
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).DistanceBand.enum.push('under_1km'); }), audit), 'enum differs from x-admin-enum distance_band');
});

test('the analysis, run and proposal routes exist as the task says, the writes as dry-run pairs', () => {
  const routes = {
    'POST /admin/visits/{visit_id}/analysis/dry_run': 'adminStartAnalysisDryRun',
    'POST /admin/visits/{visit_id}/analysis': 'adminStartAnalysis',
    'GET /admin/runs/{run_id}': 'adminGetRun',
    'GET /admin/capture_proposals': 'adminListCaptureProposals',
    'POST /admin/capture_proposals/{proposal_id}/decision': 'adminDecideCaptureProposal',
    'POST /admin/capture_proposals/{proposal_id}/decision/dry_run': 'adminDecideCaptureProposalDryRun',
    'GET /admin/nearby_shops': 'adminNearbyShops',
  };
  for (const [key, operationId] of Object.entries(routes)) assert.equal(opAt(key)?.operationId, operationId, key);
  assert.deepEqual(checkAdminStructure(doc), []);
  // None of them is an exempt write: each takes a confirmation_id from its dry run.
  for (const id of ['adminStartAnalysis', 'adminDecideCaptureProposal']) assert.ok(!(id in ADMIN_OWN_RECORD_WRITES), id);
  assert.deepEqual(schemas(doc).AnalysisStartConfirmed.required, ['confirmation_id']);
  assert.deepEqual(Object.keys(schemas(doc).AnalysisStartConfirmed.properties), ['confirmation_id']);
  assert.deepEqual(schemas(doc).AnalysisStart.properties, {});
  assert.equal(opAt('POST /admin/visits/{visit_id}/analysis').responses['200'].content['application/json'].schema.$ref, '#/components/schemas/Applied');
  assert.equal(schemas(doc).Applied.properties.run_id.$ref, '#/components/schemas/Id');
  assert.deepEqual(Object.keys(schemas(doc).CaptureProposalDecision.properties), ['confirm', 'reason_id']);
  // A dry run that drifts from its write fails the lint.
  assertProblem(checkAdminStructure(broken((d) => { delete d.paths['/admin/visits/{visit_id}/analysis/dry_run']; })), 'no dry-run route');
  assertProblem(checkAdminStructure(broken((d) => { schemas(d).AnalysisStartConfirmed.required = []; })), 'a write route must require confirmation_id');
  assertProblem(checkAdminStructure(broken((d) => { schemas(d).CaptureProposalDecision.properties.extra = { type: 'boolean' }; })), 'must equal those of POST');
});

test('the analysis dry run answers numbers and closed ids: photo count, cap, cost range in a closed unit, month cap', () => {
  const effect = schemas(doc).Effect.properties;
  for (const name of ['bag_count', 'photo_count', 'photo_cap', 'cost_unit', 'cost_low', 'cost_high', 'month_cap_exceeded']) assert.ok(name in effect, name);
  assert.equal(effect.month_cap_exceeded.type, 'boolean');
  assert.equal(effect.cost_unit.$ref, '#/components/schemas/CostUnit');
  for (const name of ['Cost', 'PhotoCap']) {
    const node = schemas(doc)[name];
    assert.deepEqual([node.type, node.multipleOf], ['integer', 1], name);
    assert.ok(Number.isInteger(node.minimum) && Number.isInteger(node.maximum), name);
  }
  const validate = compileAdminSchemas(doc);
  const ok = { items_affected: 3, bag_count: 3, photo_count: 9, photo_cap: 100, cost_unit: 'eurocent', cost_low: 12, cost_high: 40, month_cap_exceeded: false };
  assert.deepEqual(validate('Effect', ok), []);
  assert.ok(validate('Effect', { ...ok, cost_unit: 'euro' }).length > 0);
  assert.ok(validate('Effect', { ...ok, cost_low: 1.5 }).length > 0);
  assert.ok(validate('Effect', { ...ok, photo_cap: 0 }).length > 0);
});

test('the run answer is a state id, counts and an integer spend', () => {
  const validate = compileAdminSchemas(doc);
  const run = { run_id: ULID, visit_id: OTHER_ULID, state: 'stopped', started_at: '2026-12-09T10:00:00Z', stop_reason: 'budget_stopped', bags_total: 20, bags_proposed: 12, bags_failed: 1, bags_waiting: 7, photos_removed: 2, spend: 340, cost_unit: 'eurocent' };
  assert.deepEqual(validate('AnalysisRun', run), []);
  assert.ok(validate('AnalysisRun', { ...run, state: 'paused' }).length > 0);
  assert.ok(validate('AnalysisRun', { ...run, spend: 3.4 }).length > 0);
  assert.ok(validate('AnalysisRun', { ...run, message: 'text' }).length > 0);
});

test('a proposal is vocabulary ids, a person flag per photo and, read only, the name and maker: the only free text, on one route', () => {
  const proposal = schemas(doc).AdminCaptureProposal;
  assert.deepEqual(proposal.required, ['proposal_id', 'capture_id', 'visit_id', 'state', 'decision_id', 'reason_id', 'version', 'created_at']);
  // Every attribute is a vocabulary id (x-vocabulary), through CuratedAttributes.
  assert.equal(proposal.properties.attributes.$ref, '#/components/schemas/CuratedAttributes');
  for (const [property, node] of Object.entries(schemas(doc).CuratedAttributes.properties)) assert.ok(schemas(doc)[node.$ref.split('/').pop()]['x-vocabulary'], property);
  assert.equal(proposal.properties.photos.items.$ref, '#/components/schemas/CapturePhotoFlag');
  assert.deepEqual(schemas(doc).CapturePhotoFlag.required, ['photo_id', 'person_in_photo']);
  assert.equal(schemas(doc).CapturePhotoFlag.properties.person_in_photo.type, 'boolean');
  assert.equal(schemas(doc).CapturePhotoFlag.properties.photo_id.$ref, '#/components/schemas/Id');
  // The two read-only text fields, listed with their one route.
  const fields = ADMIN_CATALOGUE_TEXT.filter((f) => f.schema === 'AdminCaptureProposal');
  assert.deepEqual(fields.map((f) => [f.property, f.operations]), [['name', ['adminListCaptureProposals']], ['maker', ['adminListCaptureProposals']]]);
  for (const { property } of fields) {
    const node = proposal.properties[property];
    assert.deepEqual([node.type, node.readOnly, node['x-free-text-from']], ['string', true, 'pack_reading'], property);
    assert.ok(node.maxLength >= 1 && node.maxLength <= 200, property);
  }
  assert.deepEqual(checkAdminCatalogueText(doc), []);
  assert.deepEqual(lintAdminSchemas(doc), []);
  assert.deepEqual(checkAdminFreeText(doc), []);
  // No other free-text marker was added beyond the two.
  const marked = [];
  const walk = (node, path) => {
    if (Array.isArray(node)) node.forEach((child, i) => walk(child, [...path, i]));
    else if (node !== null && typeof node === 'object') {
      for (const key of ['x-free-text', 'x-free-text-from']) if (key in node) marked.push(path.join('/'));
      for (const [key, child] of Object.entries(node)) walk(child, [...path, key]);
    }
  };
  walk(doc, []);
  assert.equal(marked.filter((m) => /Proposal|Run|Nearby|Analysis/.test(m)).length, 2);
  // A third string without enum or pattern, a text field reaching a request, or another route returning the text, fails.
  assertProblem(lintAdminSchemas(broken((d) => { schemas(d).AdminCaptureProposal.properties.note = { type: 'string', maxLength: 40 }; })), 'string without enum, pattern or format');
  assertProblem(checkAdminCatalogueText(broken((d) => { schemas(d).CaptureProposalDecision.properties.maker = ref('AdminCaptureProposal'); })), 'AdminCaptureProposal');
  assertProblem(checkAdminCatalogueText(broken((d) => { d.paths['/admin/runs/{run_id}'].get.responses['200'].content['application/json'].schema = ref('AdminCaptureProposalPage'); })), 'only adminListCaptureProposals');
  assert.deepEqual(checkAdminStructure(broken((d) => { delete schemas(d).AdminCaptureProposal.properties.name; })), []);
});

test('a vocabulary proposal names only the attribute list; its decision and reason ids come from audit/v5', () => {
  assert.equal(schemas(doc).AdminCaptureProposal.properties.decision_id.$ref, '#/components/schemas/Decision');
  assert.ok(schemas(doc).Decision.enum.includes('proposed_vocabulary_value'));
  assert.equal(schemas(doc).AdminCaptureProposal.properties.attribute.$ref, '#/components/schemas/ProposalAttribute');
  // No property of a proposal can carry the unknown value: every string is an id, an enum or a pattern, or one of the two read-only texts.
  const strings = Object.entries(schemas(doc).AdminCaptureProposal.properties).filter(([, node]) => node.type === 'string').map(([name]) => name);
  assert.deepEqual(strings, ['name', 'maker']);
});

test('no capture analysis request carries text: bodies hold ids, booleans and the confirmation_id only', () => {
  for (const name of ['AnalysisStart', 'AnalysisStartConfirmed', 'CaptureProposalDecision', 'CaptureProposalDecisionConfirmed']) {
    for (const [property, node] of Object.entries(schemas(doc)[name].properties)) {
      const resolved = node.$ref ? schemas(doc)[node.$ref.split('/').pop()] : node;
      assert.ok(resolved.enum || resolved.pattern || resolved.type === 'boolean', `${name}.${property}`);
      assert.ok(!['operator_id', 'operator', 'user_id', 'at', 'run_id', 'visit_id', 'proposal_id'].includes(property), `${name}.${property}`);
    }
  }
  assertProblem(checkAdminStructure(broken((d) => { schemas(d).CaptureProposalDecision.properties.operator_id = ref('Id'); })), 'request field operator_id');
});

test('nearby shops: a read-only GET with a bounded position and closed ids in the answer', () => {
  const op = opAt('GET /admin/nearby_shops');
  assert.equal(op.operationId, 'adminNearbyShops');
  assert.equal(op.requestBody, undefined);
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '400', '401', '403', '429']);
  const params = op.parameters.map((p) => doc.components.parameters[p.$ref.split('/').pop()]);
  assert.deepEqual(params.map((p) => [p.name, p.in, p.required]), [['lat_milli', 'query', true], ['lon_milli', 'query', true]]);
  for (const name of ['LatMilli', 'LonMilli']) {
    const node = schemas(doc)[name];
    assert.deepEqual([node.type, node.multipleOf], ['integer', 1], name);
    assert.ok(Number.isInteger(node.minimum) && Number.isInteger(node.maximum) && node.minimum < node.maximum, name);
  }
  // The range covers the EU including its islands (Canary Islands, Cyprus, Azores, Finland).
  assert.ok(schemas(doc).LatMilli.minimum <= 27600 && schemas(doc).LatMilli.maximum >= 70100);
  assert.ok(schemas(doc).LonMilli.minimum <= -31300 && schemas(doc).LonMilli.maximum >= 34600);
  const shop = schemas(doc).NearbyShop;
  assert.deepEqual(shop.required, ['shop_kind', 'distance_band']);
  assert.deepEqual(Object.keys(shop.properties), ['shop_kind', 'chain_id', 'distance_band']);
  assert.equal(schemas(doc).NearbyShops.properties.candidates.maxItems, 3);
  assert.deepEqual(schemas(doc).NearbyShops.required, ['available', 'candidates']);
  // No string in the request or the answer other than a closed id: the lint passes and no new text marker exists.
  const validate = compileAdminSchemas(doc);
  const answer = { available: true, candidates: [{ shop_kind: 'discounter', chain_id: 'lidl', distance_band: 'under_50m' }] };
  assert.deepEqual(validate('NearbyShops', answer), []);
  assert.ok(validate('NearbyShops', { ...answer, candidates: [{ ...answer.candidates[0], name: 'Lidl Example Street' }] }).length > 0);
  assert.ok(validate('NearbyShops', { available: true, candidates: Array(4).fill(answer.candidates[0]) }).length > 0);
  assert.ok(validate('NearbyShop', { shop_kind: 'discounter', distance_band: 'under_1km' }).length > 0);
  assertProblem(lintAdminSchemas(broken((d) => { schemas(d).NearbyShop.properties.osm_name = { type: 'string', maxLength: 80 }; })), 'string without enum, pattern or format');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/nearby_shops'].post = clone(d.paths['/admin/nearby_shops'].get); })), 'write route');
});

test('the position never reaches a log: the choice of GET is tied to the admin stage having no access log, written next to the route', () => {
  const description = opAt('GET /admin/nearby_shops').description;
  assert.match(description, /no access log/);
  assert.match(description, /never logs, stores or audits/);
  const infra = readFileSync(join(CONTRACTS_DIR, '..', 'infra', 'test', 'admin.test.ts'), 'utf8');
  assert.ok(infra.includes('has no access log settings'), 'the infra test that pins the missing access log is gone; decide GET or POST again');
});

test('the visit carries the optional chain, and the audit record carries the two ids only on visit_started', () => {
  assert.deepEqual(schemas(doc).VisitStart.required, ['shop_kind']);
  assert.deepEqual(Object.keys(schemas(doc).VisitStart.properties), ['shop_kind', 'chain_id']);
  assert.ok(!schemas(doc).VisitStarted.required.includes('chain_id'));
  assert.equal(schemas(doc).AuditRecord.properties.shop_kind.$ref, '#/components/schemas/ShopKind');
  assert.ok(!schemas(doc).AuditRecord.required.includes('shop_kind'));
  const validate = compileAdminSchemas(doc);
  assert.deepEqual(validate('VisitStart', { shop_kind: 'discounter', chain_id: 'aldi' }), []);
  assert.deepEqual(validate('VisitStart', { shop_kind: 'discounter' }), []);
  assert.ok(validate('VisitStart', { shop_kind: 'discounter', chain_id: 'corner_shop' }).length > 0);
  assert.ok(validate('VisitStart', { shop_kind: 'discounter', chain_id: 'lidl', shop_name: 'x' }).length > 0);
});

test('the app contract has no admin field from this work: no run, proposal, chain, position or cost', () => {
  const app = loadOpenApi();
  const text = JSON.stringify(app);
  for (const needle of ['chain_id', 'ChainId', 'DistanceBand', 'nearby_shops', 'lat_milli', 'lon_milli', 'person_in_photo', 'capture_proposals', 'AnalysisRun', 'month_cap_exceeded', 'cost_low', 'photo_cap', 'proposed_catalogue_entry']) {
    assert.ok(!text.includes(needle), needle);
  }
  assert.deepEqual(Object.keys(app.paths).filter((route) => route.startsWith('/admin')), []);
  assert.deepEqual(checkAdminOpenApi(doc, audit, context.languages, context), []);
});

test('pack_reading is an admin-only free-text source: the app lint refuses it, the admin lint takes it on the two proposal fields only', () => {
  assert.ok(!FREE_TEXT_SOURCES.includes('pack_reading'));
  const app = loadOpenApi();
  const copy = clone(app);
  const find = (node) => {
    if (node === null || typeof node !== 'object') return undefined;
    if (node['x-free-text-from'] !== undefined) return node;
    for (const child of Object.values(node)) { const hit = find(child); if (hit) return hit; }
    return undefined;
  };
  find(copy.components.schemas)['x-free-text-from'] = 'pack_reading';
  assertProblem(lintSchemas(copy), 'is not one of');
  assert.deepEqual(lintAdminSchemas(doc), []);
  // On any other field of the admin contract the marker fails, even with the admin-only source.
  assertProblem(checkAdminCatalogueText(broken((d) => { schemas(d).AdminBrand.properties.brand['x-free-text-from'] = 'pack_reading'; })), 'must carry x-free-text-from: open_food_facts');
  assertProblem(checkAdminCatalogueText(broken((d) => { schemas(d).AdminCaptureProposal.properties.name['x-free-text-from'] = 'open_food_facts'; })), 'must carry x-free-text-from: pack_reading');
  assertProblem(lintAdminSchemas(broken((d) => { schemas(d).AdminCaptureProposal.properties.name['x-free-text-from'] = 'model'; })), 'is not one of');
});

// ---- Editorial lists in the admin API (M12-T30, ADR 0081, ADR 0084; admin 0.16.0, audit/v8) ----

const LIST_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const BEAN_A = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const BEAN_B = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const listGood = () => ({ title: 'Light roasts for summer', blurb: 'Five bright coffees picked by us.', bean_ids: [BEAN_A, BEAN_B] });

test('lists: a read, and two dry-run pairs, one for the list and one for its publication', () => {
  assert.equal(doc.paths['/admin/lists'].get.operationId, 'adminListLists');
  assert.equal(doc.paths['/admin/lists'].post.operationId, 'adminEditList');
  assert.equal(doc.paths['/admin/lists/dry_run'].post.operationId, 'adminEditListDryRun');
  assert.equal(doc.paths['/admin/list_publications'].post.operationId, 'adminPublishList');
  assert.equal(doc.paths['/admin/list_publications/dry_run'].post.operationId, 'adminPublishListDryRun');
  for (const route of ['/admin/lists', '/admin/list_publications']) {
    assert.ok('409' in doc.paths[route].post.responses, route);
    assert.equal(doc.paths[`${route}/dry_run`].post.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/DryRun');
  }
});

test('lists: the entry is a title, a blurb and 1 to 50 distinct bean ids; the list id is the server\'s; no operator id, score or text of a coffee', () => {
  const validate = compileAdminSchemas(doc);
  assert.deepEqual(validate('EditorialListEntry', listGood()), []);
  assert.deepEqual(validate('EditorialListEntry', { ...listGood(), list_id: LIST_ID }), []);
  assert.deepEqual(validate('EditorialListEdit', { list: listGood() }), []);
  assert.deepEqual(validate('EditorialListEditConfirmed', { list: listGood(), confirmation_id: LIST_ID }), []);
  for (const bad of [
    { title: '' }, { title: 'x'.repeat(61) }, { blurb: '' }, { blurb: 'x'.repeat(141) }, { bean_ids: [] }, { bean_ids: Array(51).fill(BEAN_A) },
    { bean_ids: [BEAN_A, BEAN_A] }, { bean_ids: ['not an id'] }, { list_id: 'summer' }, { score: 4 }, { operator_id: 'x' }, { free: true }, { published: true },
  ]) assert.notDeepEqual(validate('EditorialListEntry', { ...listGood(), ...bad }), [], JSON.stringify(bad).slice(0, 60));
  assert.notDeepEqual(validate('EditorialListEditConfirmed', { list: listGood() }), []);
  for (const gone of ['title', 'blurb', 'bean_ids']) {
    const e = listGood();
    delete e[gone];
    assert.notDeepEqual(validate('EditorialListEntry', e), [], gone);
  }
});

test('lists: the publication takes a list id and a boolean, and the read says published and free', () => {
  const validate = compileAdminSchemas(doc);
  assert.deepEqual(validate('EditorialListPublication', { list_id: LIST_ID, published: true }), []);
  assert.deepEqual(validate('EditorialListPublicationConfirmed', { list_id: LIST_ID, published: false, confirmation_id: BEAN_A }), []);
  assert.notDeepEqual(validate('EditorialListPublication', { list_id: LIST_ID, published: 'yes' }), []);
  assert.notDeepEqual(validate('EditorialListPublication', { list_id: LIST_ID }), []);
  assert.notDeepEqual(validate('EditorialListPublication', { list_id: LIST_ID, published: true, operator_id: 'x' }), []);
  assert.deepEqual(validate('EditorialListAdminPage', { items: [{ ...listGood(), list_id: LIST_ID, published: true, free: true }] }), []);
  assert.equal(schemas(doc).EditorialListAdminPage.properties.items.maxItems, 200);
});

test('lists: title and blurb are operator text of 60 and 140 characters, taken by the list edit and returned by the list read only', () => {
  for (const [name, max] of [['ListTitle', 60], ['ListBlurb', 140]]) {
    assert.equal(schemas(doc)[name]['x-free-text'], 'operator');
    assert.equal(schemas(doc)[name].maxLength, max);
    assert.equal(schemas(doc)[name].pattern, undefined);
  }
  assert.deepEqual(checkAdminOperatorText(doc), []);
  assertProblem(checkAdminOperatorText(broken((d) => { schemas(d).ListBlurb.maxLength = 200; })), 'needs maxLength 140');
  assertProblem(checkAdminOperatorText(broken((d) => {
    d.paths['/admin/thresholds'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/EditorialListEdit' };
  })), 'its request body reaches ListTitle');
  assertProblem(checkAdminOperatorText(broken((d) => {
    schemas(d).FeedbackPage.properties.leak = { $ref: '#/components/schemas/EditorialListAdminPage' };
  })), 'its responses reach ListTitle');
});

test('lists: audit/v8 holds the subject kind and the three decisions, and the admin enums list them', () => {
  const v8 = loadAudit(8);
  assert.ok(v8.lists.subject_kinds.some((entry) => entry.id === 'editorial_list'));
  for (const id of ['editorial_list_saved', 'editorial_list_published', 'editorial_list_unpublished']) {
    assert.ok(v8.lists.decisions.some((entry) => entry.id === id), id);
    assert.ok(schemas(doc).Decision.enum.includes(id), id);
  }
  assert.ok(schemas(doc).SubjectKind.enum.includes('editorial_list'));
  assert.equal(schemas(doc).Applied.properties.created_id.description.includes('editorial list'), true);
  assert.doesNotMatch(JSON.stringify(schemas(doc).AuditRecord), /title|blurb|bean_ids/);
});

// ---- The coach session list is gone (M22-T22, ADR 0117; admin 0.17.0) ----
test('no route, parameter or schema of the coach session review is left', () => {
  assert.deepEqual(Object.keys(doc.paths).filter((route) => route.includes('coach')), ['/admin/coach_ratings']);
  const names = Object.values(doc.components).flatMap((group) => Object.keys(group));
  assert.deepEqual(names.filter((name) => name.startsWith('CoachSession')), []);
});

// ---- The coffee list (M8-T30, ADR 0118; admin 0.19.0) ----

const coffee = () => ({
  bean_id: ULID, created_at: '2026-12-24T10:00:00Z', vocabulary_version: 8, verified: false, state: 'visible',
  picked_attributes: {}, operator_attributes: {},
});
const counts = (testers, brews) => ({ testers, brews, day: '2026-12-24' });

/** Every property name of the schemas an operation's 200 answer reaches. */
function answeredProperties(route) {
  const names = new Set();
  const seen = new Set();
  const walk = (node) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node !== null && typeof node === 'object') {
      if (typeof node.$ref === 'string' && !seen.has(node.$ref)) {
        seen.add(node.$ref);
        walk(schemas(doc)[node.$ref.split('/').at(-1)]);
      }
      for (const name of Object.keys(node.properties ?? {})) names.add(name);
      Object.values(node).forEach(walk);
    }
  };
  walk(doc.paths[route].get.responses['200']);
  return { names: [...names], refs: [...seen].map((r) => r.split('/').at(-1)) };
}

test('GET /admin/coffees takes the cursor only and answers at most 100 rows', () => {
  assert.deepEqual(Object.keys(doc.paths['/admin/coffees']), ['get']);
  const op = doc.paths['/admin/coffees'].get;
  assert.equal(op.operationId, 'adminListCoffees');
  assert.deepEqual(op.parameters, [{ $ref: '#/components/parameters/Cursor' }]);
  assert.equal(op.requestBody, undefined);
  assert.equal(schemas(doc).AdminCoffeePage.properties.items.maxItems, 100);
});

test('coffee counts: optional as a whole, all fields required, never below 5', () => {
  const validate = compileAdminSchemas(doc);
  const node = schemas(doc).AdminCoffeeCounts;
  assert.ok(!schemas(doc).AdminCoffee.required.includes('counts'));
  assert.deepEqual(node.required, ['testers', 'brews', 'day']);
  assert.equal(node.additionalProperties, false);
  assert.deepEqual([node.properties.testers.minimum, node.properties.brews.minimum], [5, 5]);
  assert.deepEqual(validate('AdminCoffee', coffee()), []);
  assert.deepEqual(validate('AdminCoffee', { ...coffee(), counts: counts(5, 5) }), []);
  for (const wrong of [counts(4, 5), counts(5, 4), counts(0, 0), { testers: 5, day: '2026-12-24' }, { brews: 5, day: '2026-12-24' }, { testers: 5, brews: 5 }]) {
    assert.ok(validate('AdminCoffee', { ...coffee(), counts: wrong }).length > 0, JSON.stringify(wrong));
  }
  // No count beside the group.
  for (const name of ['testers', 'brews', 'raters']) assert.ok(validate('AdminCoffee', { ...coffee(), [name]: 3 }).length > 0, name);
});

test('the coffee row: a full curated and catalogue row validates, a maker name goes with its entry', () => {
  const validate = compileAdminSchemas(doc);
  const curated = { bean_id: ULID, maker_id: OTHER_ULID, name: 'Example Coffee', revision: 1, vocabulary_version: 8, attributes: {}, updated_at: '2026-12-24T10:00:00Z' };
  const row = {
    ...coffee(), barcode: '4006381333931', state: 'hidden', state_since: '2026-12-24T10:00:00Z', curated, maker_name: 'Example Roastery',
    coffeedb: { name: 'Example', roaster: 'Example Roastery' }, open_food_facts: { name: 'Example', brand: 'Example' }, open_food_facts_image_id: OTHER_ULID,
  };
  assert.deepEqual(validate('AdminCoffeePage', { items: [row] }), []);
  assert.ok(validate('AdminCoffee', { ...coffee(), curated }).length > 0);
  assert.ok(validate('AdminCoffee', { ...coffee(), maker_name: 'Example' }).length > 0);
});

test('the coffee list names no user and no label, contribution or capture photo', () => {
  const { names, refs } = answeredProperties('/admin/coffees');
  assert.ok(names.includes('bean_id'));
  assert.deepEqual(names.filter((name) => /user|contributor|operator_id|account|label_photo|photo|^sub$|capture_id|contribution/.test(name)), []);
  assert.deepEqual(refs.filter((name) => /ContributorCode|Contribution|CapturePhoto|OpaqueId|SubjectId/.test(name)), []);
});

// ---- The package photo of a curated entry (M8-T41, ADR 0118 point 13; admin 0.20.0, audit/v9) ----

test('audit/v9 is v8 plus exactly curated_picture_uploaded, v8 unchanged', () => {
  const bytes = readFileSync(join(CONTRACTS_DIR, 'audit', 'v8', 'audit.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'a04a32284c9cebc3a0861a1652714635c312f182b1d8df6d53bf3280de71cc70');
  const v8 = loadAudit(8);
  const v9 = loadAudit(9);
  assert.deepEqual(validateAudit(v9, auditSchema), []);
  assert.deepEqual(checkAuditSuccession(v8, v9), []);
  assert.deepEqual(checkAuditLists(v9), []);
  assert.deepEqual(addedIds(v8, v9), { decisions: ['curated_picture_uploaded'] });
});

test('package photo: an upload target and a completion with expected_revision only, answering the entry', () => {
  const create = doc.paths['/admin/curated_entries/{entry_id}/photos'].post;
  const complete = doc.paths['/admin/curated_entries/{entry_id}/photos/{photo_id}/complete'].post;
  assert.equal(create.operationId, 'adminCreateCuratedPhoto');
  assert.equal(complete.operationId, 'adminCompleteCuratedPhoto');
  assert.equal(create.responses['201'].content['application/json'].schema.$ref, '#/components/schemas/CapturePhotoUpload');
  assert.equal(complete.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/AdminCuratedEntry');
  assert.ok(complete.responses['404'] && complete.responses['409']);
  const validate = compileAdminSchemas(doc);
  assert.deepEqual(validate('CuratedPhotoRequest', {}), []);
  assert.deepEqual(validate('CuratedPhotoCompletion', { expected_revision: 1 }), []);
  for (const wrong of [{}, { expected_revision: 0 }, { expected_revision: 1, confirmation_id: ULID }, { expected_revision: 1, name: 'x' }]) {
    assert.ok(validate('CuratedPhotoCompletion', wrong).length > 0, JSON.stringify(wrong));
  }
  assert.ok(validate('CuratedPhotoRequest', { photo_id: 'front of the bag' }).length > 0);
});

// ---- The audit record of a submission (M8-T13; admin 0.21.0, audit/v10) ----

test('audit/v10 is v9 plus exactly the submission process and decision, v9 unchanged', () => {
  const bytes = readFileSync(join(CONTRACTS_DIR, 'audit', 'v9', 'audit.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'ab2408bf0839537309c05048457675b5573a18969021470a7bc80d0ce79a5120');
  const v9 = loadAudit(9);
  const v10 = loadAudit(10);
  assert.deepEqual(validateAudit(v10, auditSchema), []);
  assert.deepEqual(checkAuditSuccession(v9, v10), []);
  assert.deepEqual(checkAuditLists(v10), []);
  assert.deepEqual(addedIds(v9, v10), { processes: ['contribution_submission'], decisions: ['contribution_submitted'] });
});

// ---- The removal of a deal (M12-T77, ADR 0121 point 5; admin 0.22.0, audit/v11) ----

test('audit/v11 is v10 plus exactly the decision deal_removed, v10 unchanged', () => {
  const bytes = readFileSync(join(CONTRACTS_DIR, 'audit', 'v10', 'audit.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'fea86ade19a7ec35d2e6c264a05c7c5777ee01111ef24708d31be7f4d8465e51');
  const v10 = loadAudit(10);
  const v11 = loadAudit(11);
  assert.deepEqual(validateAudit(v11, auditSchema), []);
  assert.deepEqual(checkAuditSuccession(v10, v11), []);
  assert.deepEqual(checkAuditLists(v11), []);
  assert.deepEqual(addedIds(v10, v11), { decisions: ['deal_removed'] });
});
