import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ADMIN_CATALOGUE_TEXT,
  ADMIN_CURATED_TEXT,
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
import { loadOpenApi, loadVocabularyContext } from '../lib/openapi.mjs';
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
    'GET /admin/placements', 'GET /admin/placement_counters', 'GET /admin/feedback', 'GET /admin/subscriptions/{lookup_id}',
    'GET /admin/data_requests/{lookup_id}', 'GET /admin/rebuild_status', 'GET /admin/audit', 'GET /admin/proposals',
    'GET /admin/moderated_beans', 'GET /admin/thresholds', 'GET /admin/brands', 'GET /admin/roasters',
    'GET /admin/roaster_countries',
    // M8-T1, ADR 0069.
    'GET /admin/contributions', 'GET /admin/photos/{photo_id}', 'GET /admin/curated_makers', 'GET /admin/curated_entries', 'GET /admin/contributors',
    // After the M8-T1 review: the unverified-bean queue and one code's state.
    'GET /admin/unverified_beans', 'GET /admin/contributors/{contributor_code}',
  ];
  const writes = [
    '/admin/placements', '/admin/thresholds', '/admin/bean_states', '/admin/proposal_decisions', '/admin/overrides', '/admin/brands/{brand_id}/roaster_link',
    '/admin/curated_makers', '/admin/curated_entries', '/admin/curated_publications', '/admin/contribution_rejections', '/admin/contributors',
  ];
  assert.deepEqual(found.filter((r) => r.startsWith('GET')).sort(), reads.sort());
  assert.deepEqual(
    found.filter((r) => r.startsWith('POST')).sort(),
    writes.flatMap((route) => [`POST ${route}`, `POST ${route}/dry_run`]).sort(),
  );
  // Read first: no read-only path is listed after a write-only path.
  const kinds = Object.values(doc.paths).map((item) => ('get' in item ? 'r' : 'w')).join('');
  assert.ok(!kinds.includes('wr'), kinds);
});

test('every write route requires a confirmation_id returned by a dry-run route', () => {
  const writes = ops(doc).filter(({ method, route }) => method !== 'get' && !route.endsWith('/dry_run'));
  assert.equal(writes.length, 11);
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

test('the feedback message is the only free-text field, read only, and only GET /admin/feedback returns it', () => {
  const text = schemas(doc).FeedbackItem.properties.message;
  assert.equal(text['x-free-text'], 'feedback');
  assert.equal(text.readOnly, true);
  assert.equal(text.maxLength, 1000);
  // The curated text (ADR 0069) carries the same keyword with the value curated; see its own tests.
  const marked = JSON.stringify(doc).split('"x-free-text":"feedback"').length - 1;
  assert.equal(marked, 1);
  assert.equal(JSON.stringify(doc).split('"x-free-text"').length - 1, 1 + ADMIN_CURATED_TEXT.length);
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
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/overrides'].put = d.paths['/admin/overrides'].post; })), 'put is not allowed');
  assertProblem(checkAdminStructure(broken((d) => { d.paths['/admin/overrides'].delete = d.paths['/admin/overrides'].post; })), 'delete is not allowed');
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
  assertProblem(checkAdminFreeText(broken(withSecondMessage)), '2 fields carry x-free-text');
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
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Decision.enum.pop(); }), audit), 'missing contributor_revoked');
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
  for (const needle of ['admin.openapi.yaml', 'audit/v1/audit.json', 'audit/v2/audit.json', 'audit/v3/audit.json', 'x-free-text-from', 'GET /admin/brands', 'x-free-text: feedback', 'x-free-text: curated', 'GET /admin/contributions', 'confirmation_id', 'dry_run', 'x-audit-list']) {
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
    .map((name) => [name, ids(next.lists[name]).slice(previous.lists[name].length)])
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

test('audit/v3 is the bound version: v2 plus exactly the ids of M8-T1 (ADR 0069)', () => {
  assert.equal(AUDIT_VERSION, 3);
  assert.equal(audit.version, 3);
  const v2 = loadAudit(2);
  assert.deepEqual(checkAuditSuccession(v2, audit), []);
  assert.deepEqual(addedIds(v2, audit), {
    subject_kinds: ['curated_maker', 'contribution'],
    decisions: ['curated_maker_saved', 'curated_entry_saved', 'curated_entry_published', 'curated_entry_unpublished', 'contribution_rejected', 'contributor_granted', 'contributor_revoked'],
    reasons: ['copied_text', 'not_coffee'],
  });
});

test('succession fails: an id removed, renamed or reordered, or a skipped version', () => {
  const v2 = loadAudit(2);
  assertProblem(checkAuditSuccession(v2, brokenAudit((a) => { a.lists.processes.shift(); })), 'processes: version 3 does not start');
  assertProblem(checkAuditSuccession(v2, brokenAudit((a) => { a.lists.decisions[0].id = 'renamed'; })), 'decisions: version 3');
  assertProblem(checkAuditSuccession(v2, brokenAudit((a) => { a.lists.actors.reverse(); })), 'actors: version 3');
  assertProblem(checkAuditSuccession(v2, brokenAudit((a) => { delete a.lists.modes; })), 'modes: version 3');
  assertProblem(checkAuditSuccession(v2, brokenAudit((a) => { a.version = 4; })), 'does not follow');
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
  assert.equal(JSON.stringify(doc).split('"x-free-text-from"').length - 1, ADMIN_CATALOGUE_TEXT.length);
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

test('admin 0.4.0: the version is pinned', () => {
  assert.equal(doc.info.version, '0.4.0');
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
  assertProblem(checkAdminFreeText(broken((d) => { schemas(d).CuratedName['x-free-text'] = 'feedback'; })), '2 fields carry x-free-text');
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
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).VocabularyVersion.maximum = 9; }), audit, context.languages, context), 'latest published version 6');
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
    [['adminListUnverifiedBeans'], ['adminListUnverifiedBeans']],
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
