import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ADMIN_CATALOGUE_TEXT,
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
  assert.deepEqual(checkAdminOpenApi(doc, audit, context.languages), []);
});

test('admin.openapi.yaml: structure, free text, schema lint and bindings each pass on their own', () => {
  assert.deepEqual(checkAdminStructure(doc), []);
  assert.deepEqual(checkAdminFreeText(doc), []);
  assert.deepEqual(lintAdminSchemas(doc), []);
  assert.deepEqual(checkAdminBindings(doc, audit, context.languages), []);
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
  ];
  const writes = ['/admin/placements', '/admin/thresholds', '/admin/bean_states', '/admin/proposal_decisions', '/admin/overrides', '/admin/brands/{brand_id}/roaster_link'];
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
  assert.equal(writes.length, 6);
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
  const marked = JSON.stringify(doc).split('"x-free-text"').length - 1;
  assert.equal(marked, 1);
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
  assertProblem(checkAdminBindings(broken((d) => { schemas(d).Decision.enum.pop(); }), audit), 'missing unlink_roaster');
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
  for (const needle of ['admin.openapi.yaml', 'audit/v1/audit.json', 'audit/v2/audit.json', 'x-free-text-from', 'GET /admin/brands', 'x-free-text: feedback', 'confirmation_id', 'dry_run', 'x-audit-list']) {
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

test('audit/v2 is the bound version: v1 plus exactly the ids of M7-T4', () => {
  assert.equal(AUDIT_VERSION, 2);
  assert.equal(audit.version, 2);
  const v1 = loadAudit(1);
  assert.deepEqual(checkAuditSuccession(v1, audit), []);
  const added = Object.fromEntries(
    Object.keys(audit.lists)
      .map((name) => [name, ids(audit.lists[name]).slice(v1.lists[name].length)])
      .filter(([, list]) => list.length > 0),
  );
  assert.deepEqual(added, {
    processes: ['coffeedb_import', 'brand_roaster_matching'],
    subject_kinds: ['brand', 'roaster'],
    decisions: ['suggest_roaster_link', 'link_roaster', 'unlink_roaster'],
    reasons: ['exact_name_match', 'suffix_name_match'],
  });
});

test('succession fails: an id removed, renamed or reordered, or a skipped version', () => {
  const v1 = loadAudit(1);
  assertProblem(checkAuditSuccession(v1, brokenAudit((a) => { a.lists.processes.shift(); })), 'processes: version 2 does not start');
  assertProblem(checkAuditSuccession(v1, brokenAudit((a) => { a.lists.decisions[0].id = 'renamed'; })), 'decisions: version 2');
  assertProblem(checkAuditSuccession(v1, brokenAudit((a) => { a.lists.actors.reverse(); })), 'actors: version 2');
  assertProblem(checkAuditSuccession(v1, brokenAudit((a) => { delete a.lists.modes; })), 'modes: version 2');
  assertProblem(checkAuditSuccession(v1, brokenAudit((a) => { a.version = 3; })), 'does not follow');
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
