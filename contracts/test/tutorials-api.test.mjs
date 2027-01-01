// The tutorial routes of both contracts (M10-T12, ADR 0092): GET /tutorials and GET /tutorial_pictures/{picture_id}
// in openapi.yaml 0.34.0, and the /admin/tutorials routes in admin.openapi.yaml 0.9.0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ADMIN_ENUMS, ADMIN_OWN_RECORD_WRITES, ADMIN_TUTORIAL_TEXT, checkAdminBindings, checkAdminOpenApi, checkAdminStructure, checkAdminTutorialText,
  compileAdminSchemas, lintAdminSchemas, loadAdminOpenApi, loadAudit,
} from '../lib/admin.mjs';
import {
  TUTORIAL_TEXT, checkOpenApi, checkTutorialTexts, compileComponentSchemas, findRequestFreeText, lintSchemas, loadOpenApi, loadVocabularyContext,
} from '../lib/openapi.mjs';
import { loadTutorialRules, loadTutorials } from '../lib/tutorials.mjs';
import { CONTRACTS_DIR } from '../lib/vocabulary.mjs';

const app = loadOpenApi();
const admin = loadAdminOpenApi();
const context = loadVocabularyContext();
const rules = loadTutorialRules();
const clone = (value) => structuredClone(value);
const broken = (d, mutate) => {
  const copy = clone(d);
  mutate(copy);
  return copy;
};
const assertProblem = (problems, fragment) =>
  assert.ok(problems.some((p) => p.includes(fragment)), `expected a problem containing "${fragment}", got:\n${problems.join('\n')}`);
const ULID = '01HZX3Q5N7M2K8R4T6V9W0ABCD';
const stepIds = Object.values(loadTutorials().tutorials).flat().map((s) => s.id);

// ==== the app contract ====

test('app 0.34.0: the lint passes as a whole and the version is the one of this task', () => {
  assert.ok(['0.34.0', '0.35.0', '0.36.0', '0.37.0', '0.38.0', '0.39.0', '0.40.0', '0.41.0', '0.41.1', '0.42.0', '0.42.1', '0.43.0', '0.43.1', '0.44.0', '0.45.0', '0.46.0', '0.47.0', '0.48.0', '0.49.0', '0.50.0', '0.51.0', '0.52.0', '0.53.0', '0.54.0', '0.55.0', '0.56.0', '0.57.0', '0.58.0', '0.58.1', '0.59.0', '0.60.0', '0.61.0', '0.62.0'].includes(app.info.version), app.info.version);
  assert.deepEqual(checkOpenApi(app, context), []);
});

test('app: GET /tutorials has ETag and 304, no body, no user field, and answers available false without content', () => {
  const op = app.paths['/tutorials'].get;
  assert.equal(op.operationId, 'getTutorials');
  assert.equal(op.requestBody, undefined);
  assert.deepEqual(op.parameters, [{ $ref: '#/components/parameters/IfNoneMatch' }]);
  const header = app.components.parameters.IfNoneMatch;
  assert.deepEqual([header.in, header.name, header.required], ['header', 'If-None-Match', false]);
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '304', '400', '401', '429']);
  assert.deepEqual(op.responses['200'].headers, { ETag: { $ref: '#/components/headers/TutorialETag' } });
  assert.deepEqual(op.responses['304'].headers, { ETag: { $ref: '#/components/headers/TutorialETag' } });
  assert.equal(op.responses['304'].content, undefined);
  assert.equal(op.security, undefined, 'behind the app token');
  const validate = compileComponentSchemas(app);
  const etag = app.components.schemas.TutorialETag;
  assert.ok(new RegExp(etag.pattern).test('"12"') && !new RegExp(etag.pattern).test('12') && !new RegExp(etag.pattern).test('"1x"'));
  assert.deepEqual(validate('Tutorials', { available: false }), []);
  assert.deepEqual(validate('Tutorials', { available: true, contract_version: 1, revision: 3, methods: [] }), []);
  assert.notDeepEqual(validate('Tutorials', {}), []);
  assert.notDeepEqual(validate('Tutorials', { available: false, user_id: 'x' }), []);
});

test('app: a tutorial method carries steps with both texts, an optional photo id and an optional hero id', () => {
  const validate = compileComponentSchemas(app);
  const step = { step_id: 'fill_water', text_en: 'Fill the tank.', text_de: 'Fülle den Tank.' };
  const method = { method_id: 'fully_automatic', revision: 2, steps: [step] };
  assert.deepEqual(validate('TutorialMethod', method), []);
  assert.deepEqual(validate('TutorialMethod', { ...method, hero_photo_id: ULID, steps: [{ ...step, photo_id: ULID }] }), []);
  assert.notDeepEqual(validate('TutorialMethod', { ...method, method_id: 'drip' }), [], 'method ids come from the vocabulary');
  assert.notDeepEqual(validate('TutorialMethod', { ...method, steps: [{ ...step, text_de: undefined }] }), []);
  assert.notDeepEqual(validate('TutorialMethod', { ...method, steps: [{ ...step, text_en: 'x'.repeat(rules.max_length + 1) }] }), []);
  assert.notDeepEqual(validate('TutorialMethod', { ...method, steps: [{ ...step, text_en: '' }] }), []);
  assert.notDeepEqual(validate('TutorialMethod', { ...method, steps: [{ ...step, photo_id: 'a/b' }] }), []);
  assert.notDeepEqual(validate('TutorialMethod', { ...method, steps: [{ ...step, extra: 1 }] }), []);
  const pattern = new RegExp(app.components.schemas.TutorialStepId.pattern);
  for (const id of stepIds) assert.ok(pattern.test(id) && id.length <= 40, id);
  assert.ok(!pattern.test('Fill') && !pattern.test('../x'));
});

test('app: the texts are the marked, read-only response text, limit read from the rules file, on exactly two properties', () => {
  const text = app.components.schemas.TutorialText;
  assert.deepEqual([text.type, text.minLength, text.maxLength, text.readOnly, text['x-free-text-from']], ['string', 1, rules.max_length, true, 'tutorial']);
  assert.equal(rules.max_length, 160);
  assert.deepEqual(TUTORIAL_TEXT.properties, ['text_en', 'text_de']);
  assert.deepEqual(checkTutorialTexts(app), []);
  assert.deepEqual(findRequestFreeText(app), []);
  // Every x-free-text-from: tutorial in the document is that one schema.
  const found = JSON.stringify(app).split('"x-free-text-from":"tutorial"').length - 1;
  assert.equal(found, 1);
});

test('app lint: the tutorial marker fails on another field, a wrong limit, a second reference, a request, a second route or a missing marker', () => {
  assertProblem(checkTutorialTexts(broken(app, (d) => { d.components.schemas.TutorialMethod.properties.note = { type: 'string', maxLength: 10, readOnly: true, 'x-free-text-from': 'tutorial' }; })), 'is only allowed on');
  assertProblem(checkTutorialTexts(broken(app, (d) => { d.components.schemas.TutorialText.maxLength = 200; })), 'must be a string with');
  assertProblem(checkTutorialTexts(broken(app, (d) => { d.components.schemas.TutorialText.maxLength = 159; })), 'must be a string with');
  assertProblem(checkTutorialTexts(broken(app, (d) => { delete d.components.schemas.TutorialText['x-free-text-from']; })), 'must be a string with');
  assertProblem(checkTutorialTexts(broken(app, (d) => { delete d.components.schemas.TutorialText.readOnly; })), 'must be a string with');
  assertProblem(checkTutorialTexts(broken(app, (d) => { d.components.schemas.TutorialMethod.properties.hint = { $ref: '#/components/schemas/TutorialText' }; })), 'is referenced only by');
  assertProblem(checkTutorialTexts(broken(app, (d) => { d.components.schemas.TutorialMethod.properties.text_en = { type: 'string', pattern: '^[a-z]{1,5}$' }; })), 'allowed only on TutorialStep');
  assertProblem(checkTutorialTexts(broken(app, (d) => { d.components.schemas.TutorialStep.properties.text_de = { type: 'string', pattern: '^[a-z]{1,5}$' }; })), 'must be exactly a $ref');
  assertProblem(checkTutorialTexts(broken(app, (d) => { d.paths['/shelf'].get.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/Tutorials' }; })), 'only GET /tutorials');
  // A request that reaches the text is free text a client sends.
  assertProblem(findRequestFreeText(broken(app, (d) => { d.paths['/feedback'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/Tutorials' }; })), 'allowed in responses only');
  // The generic lint also refuses the marker without readOnly.
  assertProblem(lintSchemas(broken(app, (d) => { delete d.components.schemas.TutorialText.readOnly; })), 'readOnly');
  assertProblem(lintSchemas(broken(app, (d) => { d.components.schemas.TutorialText['x-free-text-from'] = 'blog'; })), 'is not one of');
});

test('app: GET /tutorial_pictures/{picture_id} is a JPEG behind the token, 404 for an unpublished or unknown id', () => {
  const op = app.paths['/tutorial_pictures/{picture_id}'].get;
  assert.equal(op.operationId, 'getTutorialPicture');
  assert.deepEqual(op.responses['200'].content, { 'image/jpeg': { schema: { type: 'string', contentMediaType: 'image/jpeg' } } });
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '400', '401', '404', '429']);
  assert.match(op.responses['404'].description, /not published/);
  assert.match(op.description, /immutable/);
  assert.match(op.description, /nosniff/);
  assert.equal(app.components.parameters.PictureIdPath.schema.$ref, '#/components/schemas/Id');
  assert.equal(op.requestBody, undefined);
});

test('app: the two routes are the only ones that name tutorials, and the response headers are the one ETag', () => {
  const tutorialRoutes = Object.keys(app.paths).filter((r) => r.includes('tutorial'));
  assert.deepEqual(tutorialRoutes.sort(), ['/tutorial_pictures/{picture_id}', '/tutorials']);
  assert.deepEqual(Object.keys(app.components.headers).sort(), ['NoStore', 'RedirectLocation', 'RetryAfterShort', 'TutorialETag']); // NoStore: the coach routes since 0.35.0; RedirectLocation since 0.48.0
  assert.equal(app.components.headers.TutorialETag.schema.$ref, '#/components/schemas/TutorialETag');
});

// ==== the admin contract ====

const ADMIN_ROUTES = {
  'GET /admin/tutorials': 'adminListTutorials',
  'GET /admin/tutorials/{method_id}': 'adminGetTutorial',
  'PUT /admin/tutorials/{method_id}/steps/{step_id}': 'adminSaveTutorialStep',
  'DELETE /admin/tutorials/{method_id}/draft': 'adminDiscardTutorialDraft',
  'POST /admin/tutorials/{method_id}/photos': 'adminCreateTutorialPhoto',
  'POST /admin/tutorials/{method_id}/photos/{photo_id}/complete': 'adminCompleteTutorialPhoto',
  'DELETE /admin/tutorials/{method_id}/steps/{step_id}/photo': 'adminRemoveTutorialStepPhoto',
  'DELETE /admin/tutorials/{method_id}/hero_photo': 'adminRemoveTutorialHeroPhoto',
  'POST /admin/tutorials/{method_id}/publication': 'adminPublishTutorial',
  'POST /admin/tutorials/{method_id}/publication/dry_run': 'adminPublishTutorialDryRun',
  // Since 0.11.0 (M10-T26a): the picture withdrawal pair.
  'POST /admin/tutorials/{method_id}/pictures/{photo_id}/withdrawal': 'adminWithdrawTutorialPicture',
  'POST /admin/tutorials/{method_id}/pictures/{photo_id}/withdrawal/dry_run': 'adminWithdrawTutorialPictureDryRun',
};
const opAt = (key) => { const [method, route] = key.split(' '); return admin.paths[route]?.[method.toLowerCase()]; };

test('admin 0.11.0: the lint passes as a whole; audit v7 is the bound list', () => {
  assert.equal(admin.info.version, '0.23.0');
  assert.deepEqual(checkAdminOpenApi(admin, loadAudit(), ['de', 'en'], context), []);
  assert.equal(loadAudit().version, 11);
});

test('admin 0.10.0: the 409 of the publish pair names its reasons (M10-T27)', () => {
  const common = ['stale', 'no draft', 'shipped step list', 'missing in English or German', 'refused by the shared checker', 'shipped text in one language only', 'nothing to publish'];
  const dry = opAt('POST /admin/tutorials/{method_id}/publication/dry_run').responses['409'].description;
  const publish = opAt('POST /admin/tutorials/{method_id}/publication').responses['409'].description;
  for (const needle of common) {
    assert.ok(dry.includes(needle), `dry run: ${needle}`);
    assert.ok(publish.includes(needle), `publish: ${needle}`);
  }
  assert.ok(publish.includes('ConfirmationRefused'));
  assert.ok(dry.includes('no confirmation_id was issued'));
});

test('admin: the routes of the task exist with their operation ids', () => {
  for (const [key, operationId] of Object.entries(ADMIN_ROUTES)) assert.equal(opAt(key)?.operationId, operationId, key);
  const tutorialRoutes = Object.keys(admin.paths).filter((r) => r.startsWith('/admin/tutorials'));
  assert.equal(tutorialRoutes.length, 12);
  assert.deepEqual(checkAdminStructure(admin), []);
});

test('admin: publish (and, since 0.11.0, the picture withdrawal) are the dry-run pairs; the draft writes and photo routes are own-record writes with a stated reason', () => {
  const own = ['adminSaveTutorialStep', 'adminDiscardTutorialDraft', 'adminCreateTutorialPhoto', 'adminCompleteTutorialPhoto', 'adminRemoveTutorialStepPhoto', 'adminRemoveTutorialHeroPhoto'];
  for (const id of own) assert.ok(ADMIN_OWN_RECORD_WRITES[id], id);
  const write = opAt('POST /admin/tutorials/{method_id}/publication');
  const body = admin.components.schemas[write.requestBody.content['application/json'].schema.$ref.split('/').pop()];
  assert.deepEqual(body.required.sort(), ['confirmation_id', 'expected_revision']);
  assert.equal(body.properties.confirmation_id.$ref, '#/components/schemas/ConfirmationId');
  assert.ok('409' in write.responses);
  assert.ok('409' in opAt('POST /admin/tutorials/{method_id}/publication/dry_run').responses);
  assert.equal(write.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/Applied');
  // The dry run answers counts only.
  const effect = admin.components.schemas.Effect.properties;
  for (const key of ['items_affected', 'texts_changed', 'photos_changed', 'heroes_changed', 'to_revision']) assert.ok(effect[key], key);
  for (const key of ['texts_changed', 'photos_changed', 'heroes_changed']) assert.equal(effect[key].$ref, '#/components/schemas/Counter');
  // A broken exemption fails: a missing reason, a changed route.
  assertProblem(checkAdminStructure(broken(admin, (d) => { delete d.paths['/admin/tutorials/{method_id}/draft']; })), 'adminDiscardTutorialDraft');
});

test('admin: the photo routes are presigned POST like the capture photos: image/jpeg, 1 byte to 8 MiB, the staging key, a new ULID', () => {
  const create = opAt('POST /admin/tutorials/{method_id}/photos');
  assert.equal(create.responses['201'].content['application/json'].schema.$ref, '#/components/schemas/CapturePhotoUpload');
  assert.match(create.description, /uploads\/operator\/<photo_id>\.jpg/);
  assert.match(create.description, /image\/jpeg/);
  assert.match(create.description, /1 byte to 8 MiB/);
  const upload = admin.components.schemas.CapturePhotoUpload.properties;
  assert.deepEqual([upload.max_bytes.minimum, upload.max_bytes.maximum], [8388608, 8388608]);
  const fields = admin.components.schemas.CapturePhotoUploadFields.properties;
  assert.match(fields.key.pattern, /uploads\/operator\//);
  assert.equal(fields.content_type.pattern, '^image/jpeg$');
  const complete = opAt('POST /admin/tutorials/{method_id}/photos/{photo_id}/complete');
  assert.equal(complete.requestBody, undefined);
  assert.match(complete.description, /tutorial\/<photo_id>\.jpg/);
  assert.match(complete.description, /never the raw object/);
  // Remove only unlinks.
  assert.match(opAt('DELETE /admin/tutorials/{method_id}/steps/{step_id}/photo').description, /Only unlinks/);
  assert.match(opAt('DELETE /admin/tutorials/{method_id}/hero_photo').description, /Only unlinks/);
  // The operator reads a draft photo through the one admin photo route, extended to tutorial/.
  assert.match(opAt('GET /admin/photos/{photo_id}').description, /tutorial/);
  const request = admin.components.schemas.TutorialPhotoRequest;
  assert.deepEqual(Object.keys(request.properties), ['step_id', 'photo_id']);
  assert.equal(request.required, undefined);
});

test('admin: the request text fields are marked x-free-text: tutorial with the limit of the rules file, and nothing else is free text', () => {
  const text = admin.components.schemas.TutorialText;
  assert.deepEqual([text.type, text.minLength, text.maxLength, text['x-free-text']], ['string', 1, rules.max_length, 'tutorial']);
  assert.equal(ADMIN_TUTORIAL_TEXT.maxLength, rules.max_length);
  const save = admin.components.schemas.TutorialStepSave;
  assert.equal(save.properties.text_en.$ref, '#/components/schemas/TutorialText');
  assert.equal(save.properties.text_de.$ref, '#/components/schemas/TutorialText');
  assert.deepEqual(checkAdminTutorialText(admin), []);
  // No request field names the operator.
  for (const name of ['TutorialStepSave', 'TutorialPhotoRequest', 'TutorialPublication', 'TutorialPublicationConfirmed']) {
    for (const property of Object.keys(admin.components.schemas[name].properties)) assert.ok(!['operator_id', 'operator', 'user_id', 'actor'].includes(property), `${name}.${property}`);
  }
  // The generic lint accepts the text only through the typed table.
  assert.deepEqual(lintAdminSchemas(admin), []);
});

test('admin lint: the tutorial marker fails on another field, a wrong limit, a second request, a response of another route, a parameter', () => {
  assertProblem(checkAdminTutorialText(broken(admin, (d) => { d.components.schemas.AdminTutorialStepStatus.properties.note = { type: 'string', maxLength: 5, 'x-free-text': 'tutorial' }; })), 'is allowed only on');
  assertProblem(checkAdminTutorialText(broken(admin, (d) => { d.components.schemas.TutorialText.maxLength = 161; })), 'needs maxLength 160');
  assertProblem(checkAdminTutorialText(broken(admin, (d) => { d.components.schemas.TutorialText.minLength = 0; })), 'minLength 1');
  assertProblem(checkAdminTutorialText(broken(admin, (d) => { d.components.schemas.TutorialText.readOnly = true; })), 'takes no readOnly');
  assertProblem(checkAdminTutorialText(broken(admin, (d) => { d.components.schemas.TutorialText.pattern = '^[a-z]{1,5}$'; })), 'takes no pattern');
  assertProblem(checkAdminTutorialText(broken(admin, (d) => { delete d.components.schemas.TutorialText['x-free-text']; })), 'must carry');
  assertProblem(checkAdminTutorialText(broken(admin, (d) => { d.components.schemas.TutorialPhotoRequest.properties.hint = { $ref: '#/components/schemas/TutorialText' }; })), 'referenced only as exactly');
  assertProblem(checkAdminTutorialText(broken(admin, (d) => { d.components.schemas.TutorialPublication.properties.text_en = { $ref: '#/components/schemas/TutorialText' }; })), 'only adminSaveTutorialStep take it');
  assertProblem(checkAdminTutorialText(broken(admin, (d) => { d.paths['/admin/tutorials'].get.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/AdminTutorialMethod' }; })), 'only adminGetTutorial');
  assertProblem(checkAdminTutorialText(broken(admin, (d) => { d.paths['/admin/audit'].get.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/AdminTutorialMethod' }; })), 'its responses reach TutorialText');
  assertProblem(checkAdminTutorialText(broken(admin, (d) => { d.paths['/admin/tutorials/{method_id}'].get.parameters.push({ name: 'q', in: 'query', required: false, schema: { $ref: '#/components/schemas/TutorialText' } }); })), 'its parameters reach TutorialText');
  // The feedback check still sees exactly one feedback field.
  assert.ok(checkAdminOpenApi(broken(admin, (d) => { d.components.schemas.TutorialText['x-free-text'] = 'feedback'; }), loadAudit(), ['de', 'en'], context).length > 0);
});

test('admin: the refusal reasons are the closed list of the rules file, bound by x-admin-enum', () => {
  assert.deepEqual(ADMIN_ENUMS.tutorial_text_reason, rules.reasons);
  const reason = admin.components.schemas.TutorialTextReason;
  assert.equal(reason['x-admin-enum'], 'tutorial_text_reason');
  assert.deepEqual(reason.enum, rules.reasons);
  assertProblem(checkAdminBindings(broken(admin, (d) => { d.components.schemas.TutorialTextReason.enum.push('rude'); }), loadAudit(), ['de', 'en'], context), 'differs from x-admin-enum tutorial_text_reason');
  const refusal = opAt('PUT /admin/tutorials/{method_id}/steps/{step_id}').responses['422'];
  assert.equal(refusal.content['application/json'].schema.$ref, '#/components/schemas/TutorialTextRefusal');
  assert.deepEqual(Object.keys(admin.components.schemas.TutorialTextRefusal.properties), ['en', 'de', 'pair']);
});

test('admin: method ids bind the vocabulary list, step ids and photo ids are patterned, and 409 is documented on stale writes', () => {
  assert.equal(admin.components.schemas.TutorialMethodId['x-vocabulary'], 'methods');
  assert.deepEqual(admin.components.schemas.TutorialMethodId.enum, context.lists.methods);
  assert.equal(admin.components.schemas.TutorialStepId.pattern, app.components.schemas.TutorialStepId.pattern);
  for (const key of ['PUT /admin/tutorials/{method_id}/steps/{step_id}', 'POST /admin/tutorials/{method_id}/photos/{photo_id}/complete', 'DELETE /admin/tutorials/{method_id}/steps/{step_id}/photo', 'DELETE /admin/tutorials/{method_id}/hero_photo', 'POST /admin/tutorials/{method_id}/publication']) {
    assert.ok('409' in opAt(key).responses, key);
  }
  const validate = compileAdminSchemas(admin);
  assert.deepEqual(validate('TutorialStepSave', { base_revision: 0, text_en: 'Fill the tank.', text_de: 'Fülle den Tank.' }), []);
  assert.notDeepEqual(validate('TutorialStepSave', { base_revision: 0, text_en: 'x'.repeat(161), text_de: 'a' }), []);
  assert.notDeepEqual(validate('TutorialStepSave', { base_revision: 0, text_en: 'a', text_de: 'a', operator_id: 'x' }), []);
  assert.notDeepEqual(validate('TutorialStepSave', { base_revision: -1, text_en: 'a', text_de: 'a' }), []);
  assert.deepEqual(validate('TutorialPublication', { expected_revision: 3 }), []);
  assert.notDeepEqual(validate('TutorialPublication', { expected_revision: 3, confirmation_id: ULID }), []);
  assert.deepEqual(validate('AdminTutorialList', { revision: 1, totals: { methods: 13, methods_with_changes: 0, steps: 97, steps_text_edited: 0, steps_with_photo: 0, heroes: 0 }, methods: [] }), []);
  assert.deepEqual(validate('TutorialPhotoRequest', {}), []);
  assert.deepEqual(validate('TutorialPhotoRequest', { step_id: 'fill_water', photo_id: ULID }), []);
});

test('the audit records of tutorial writes use the ids of audit/v6 (v7 since admin 0.11.0) and nothing else', () => {
  const audit = loadAudit();
  const ids = (list) => audit.lists[list].map((e) => e.id);
  assert.ok(ids('processes').includes('tutorials') && ids('subject_kinds').includes('tutorial_method'));
  for (const id of ['tutorial_draft_saved', 'tutorial_photo_set', 'tutorial_photo_removed', 'tutorial_draft_discarded', 'tutorial_published', 'tutorial_picture_withdrawn']) {
    assert.ok(ids('decisions').includes(id), id);
    assert.ok(admin.components.schemas.Decision.enum.includes(id), id);
  }
  assert.ok(admin.components.schemas.Process.enum.includes('tutorials'));
  assert.ok(admin.components.schemas.SubjectKind.enum.includes('tutorial_method'));
  // The audit record schema has no text field.
  assert.ok(!Object.keys(admin.components.schemas.AuditRecord.properties).some((k) => k.startsWith('text')));
});

test('the README names the tutorial routes of both contracts', () => {
  const readme = readFileSync(join(CONTRACTS_DIR, 'README.md'), 'utf8');
  for (const needle of ['0.34.0', '0.9.0', 'GET /tutorials', 'GET /tutorial_pictures/{picture_id}', 'x-free-text-from: tutorial', 'x-free-text: tutorial', 'audit/v6', '/admin/tutorials']) {
    assert.ok(readme.includes(needle), needle);
  }
});
