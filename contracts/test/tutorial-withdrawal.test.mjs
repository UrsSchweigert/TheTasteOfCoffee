// The withdrawal of one published tutorial picture (M10-T26a, follow-up of the M10-T13 to T17 review; ADR 0092 points 5 and 7):
// admin.openapi.yaml 0.11.0 adds the dry-run pair POST /admin/tutorials/{method_id}/pictures/{photo_id}/withdrawal(/dry_run),
// audited as tutorial_picture_withdrawn (audit/v7). The app contract is unchanged: GET /tutorial_pictures/{picture_id}
// already answers 404 for a picture that is not published.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADMIN_OWN_RECORD_WRITES, checkAdminStructure, compileAdminSchemas, loadAdminOpenApi, loadAudit } from '../lib/admin.mjs';
import { loadOpenApi } from '../lib/openapi.mjs';
import { CONTRACTS_DIR } from '../lib/vocabulary.mjs';

const admin = loadAdminOpenApi();
const ROUTE = '/admin/tutorials/{method_id}/pictures/{photo_id}/withdrawal';
const ULID = '01HZX3Q5N7M2K8R4T6V9W0ABCD';
const write = admin.paths[ROUTE]?.post;
const dry = admin.paths[`${ROUTE}/dry_run`]?.post;
const bodyOf = (op) => admin.components.schemas[op.requestBody.content['application/json'].schema.$ref.split('/').pop()];

test('the withdrawal is a dry-run pair with the method and the picture in the path, operator only', () => {
  assert.equal(write?.operationId, 'adminWithdrawTutorialPicture');
  assert.equal(dry?.operationId, 'adminWithdrawTutorialPictureDryRun');
  // Not an own-record write: it changes what the app sees, so it is confirmed by a dry run (ADR 0051).
  assert.equal(ADMIN_OWN_RECORD_WRITES.adminWithdrawTutorialPicture, undefined);
  for (const op of [write, dry]) {
    assert.equal(op.security, undefined, 'the operator token of the document applies');
    assert.deepEqual(op.parameters.map((p) => p.$ref), ['#/components/parameters/TutorialMethodPath', '#/components/parameters/PhotoIdPath']);
    for (const code of ['400', '401', '403', '404', '409', '429']) assert.ok(code in op.responses, code);
  }
  assert.equal(write.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/Applied');
  assert.equal(dry.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/DryRun');
  assert.deepEqual(checkAdminStructure(admin), []);
});

test('the bodies carry the revision the operator saw and, for the write, the confirmation; no text, no operator', () => {
  assert.deepEqual(bodyOf(dry).required, ['expected_revision']);
  assert.deepEqual(Object.keys(bodyOf(dry).properties), ['expected_revision']);
  assert.deepEqual(bodyOf(write).required, ['expected_revision', 'confirmation_id']);
  assert.deepEqual(Object.keys(bodyOf(write).properties), ['expected_revision', 'confirmation_id']);
  const validate = compileAdminSchemas(admin);
  assert.deepEqual(validate('TutorialWithdrawal', { expected_revision: 4 }), []);
  assert.notDeepEqual(validate('TutorialWithdrawal', { expected_revision: 4, confirmation_id: ULID }), []);
  assert.notDeepEqual(validate('TutorialWithdrawal', { expected_revision: -1 }), []);
  assert.notDeepEqual(validate('TutorialWithdrawal', { expected_revision: 4, reason: 'a face' }), []);
  assert.deepEqual(validate('TutorialWithdrawalConfirmed', { expected_revision: 4, confirmation_id: ULID }), []);
  assert.notDeepEqual(validate('TutorialWithdrawalConfirmed', { expected_revision: 4 }), []);
  assert.notDeepEqual(validate('TutorialWithdrawalConfirmed', { expected_revision: 4, confirmation_id: ULID, operator_id: 'x' }), []);
});

test('the description says what happens: the pointer goes, the object stays, the app route is 404, the revision and the ETag move', () => {
  for (const needle of ['reverse pointer', 'GET /tutorial_pictures/{picture_id}', '404', 'object stays', 'next published revision', 'ETag', 'draft', 'tutorial_picture_withdrawn', 'never published again']) {
    assert.ok(write.description.includes(needle), needle);
  }
  assert.match(write.responses['404'].description, /already\s+withdrawn/);
  assert.match(dry.description, /to_revision/);
});

test('audit/v7 holds the decision and the admin Decision enum lists it', () => {
  const audit = loadAudit(7);
  assert.equal(audit.version, 7);
  assert.ok(audit.lists.decisions.some((entry) => entry.id === 'tutorial_picture_withdrawn'));
  assert.ok(admin.components.schemas.Decision.enum.includes('tutorial_picture_withdrawn'));  // v8 keeps it
  assert.ok(!loadAudit(6).lists.decisions.some((entry) => entry.id === 'tutorial_picture_withdrawn'));
});

test('the app contract gains nothing: no withdrawal route, and the picture route already answers 404 for an unpublished id', () => {
  const app = loadOpenApi();
  assert.ok(!Object.keys(app.paths).some((route) => route.includes('withdrawal')));
  assert.ok('404' in app.paths['/tutorial_pictures/{picture_id}'].get.responses);
});

test('the README names the withdrawal, admin 0.11.0 and audit/v7', () => {
  const readme = readFileSync(join(CONTRACTS_DIR, 'README.md'), 'utf8');
  for (const needle of ['0.11.0', 'audit/v7', 'tutorial_picture_withdrawn', '/withdrawal']) assert.ok(readme.includes(needle), needle);
});
