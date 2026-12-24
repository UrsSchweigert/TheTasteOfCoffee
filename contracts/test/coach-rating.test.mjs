// The coach rating (M22-T25, ADR 0117, the eleventh free-text exception; openapi.yaml 0.56.0, admin 0.18.0): the
// write-only POST /coach/ratings, the operator's read-only list and the two register entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COACH_REASON, COACH_REASON_MARKER, checkCoachRating, checkOpenApi, compileComponentSchemas, loadOpenApi, loadVocabularyContext } from '../lib/openapi.mjs';
import { checkAdminFreeText, compileAdminSchemas, loadAdminOpenApi } from '../lib/admin.mjs';
import { checkFreeTextRegister, loadRegister } from '../lib/free-text-register.mjs';

const app = loadOpenApi();
const admin = loadAdminOpenApi();
const context = loadVocabularyContext();
const validate = compileComponentSchemas(app);
const broken = (doc, mutate) => {
  const copy = structuredClone(doc);
  mutate(copy);
  return copy;
};
const assertProblem = (problems, fragment) =>
  assert.ok(problems.some((p) => p.includes(fragment)), `expected a problem containing "${fragment}", got:\n${problems.join('\n') || '(none)'}`);

const base = { vocabulary_version: 7, surface: 'brew_guide', rating: 'not_helpful' };
const ok = (extra) => validate('CoachRatingRequest', { ...base, ...extra });
const refused = (value) => assert.notDeepEqual(validate('CoachRatingRequest', value), [], JSON.stringify(value));

test('POST /coach/ratings: the answers, no paid marker and no idempotency key', () => {
  const op = app.paths['/coach/ratings'].post;
  assert.equal(op.operationId, 'postCoachRating');
  assert.deepEqual(Object.keys(op.responses), ['204', '400', '401', '429', '503']);
  assert.equal(op['x-cupmark-entitlement'], undefined);
  assert.equal(op.parameters, undefined);
  assert.deepEqual(checkOpenApi(app, context), []);
});

test('the request has exactly the five fields and refuses any other', () => {
  const schema = app.components.schemas.CoachRatingRequest;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties), ['vocabulary_version', 'surface', 'rating', 'method', 'reason']);
  assert.deepEqual(schema.required, ['vocabulary_version', 'surface', 'rating']);
  for (const surface of ['brew_guide', 'explain', 'shop']) assert.deepEqual(ok({ surface, method: 'v60' }), []);
  assert.deepEqual(validate('CoachRatingRequest', { ...base, rating: 'helpful' }), []);
  assert.deepEqual(ok({}), []);
  refused({ ...base, surface: 'chat' });
  refused({ ...base, rating: 'bad' });
  refused({ ...base, method: 'drip' });
  for (const extra of ['answer_id', 'answer', 'question', 'step', 'bean_id', 'app_version', 'language']) refused({ ...base, [extra]: 'v60' });
});

test('reason: 1 to 300 code points, newline the only control character, never with helpful', () => {
  assert.deepEqual(ok({ reason: 'x'.repeat(300) }), []);
  assert.deepEqual(ok({ reason: '\u{1F600}'.repeat(300) }), []);
  assert.deepEqual(ok({ reason: 'Too vague.\nZu ungenau: "grind finer" hilft nicht.' }), []);
  refused({ ...base, reason: 'x'.repeat(301) });
  refused({ ...base, reason: '' });
  for (const code of [0x00, 0x09, 0x0b, 0x0d, 0x1f, 0x7f, 0x85, 0x2028, 0x2029, 0x202e, 0x2066]) {
    refused({ ...base, reason: `a${String.fromCodePoint(code)}b` });
  }
  refused({ ...base, rating: 'helpful', reason: 'good' });
});

test('the lint pins the field, the condition and that nothing returns the reason', () => {
  const field = (d) => d.components.schemas.CoachRatingRequest.properties.reason;
  assert.equal(field(app)['x-free-text'], COACH_REASON_MARKER);
  assert.equal(field(app).pattern, COACH_REASON.pattern);
  assertProblem(checkCoachRating(broken(app, (d) => { field(d).maxLength = 301; })), '1 to 300');
  assertProblem(checkCoachRating(broken(app, (d) => { field(d).pattern = '^[a-z]{1,300}$'; })), 'exactly the pattern');
  assertProblem(checkCoachRating(broken(app, (d) => { delete d.components.schemas.CoachRatingRequest.not; })), 'together with rating helpful');
  const other = broken(app, (d) => { d.components.schemas.CoachRatingRequest.not.properties.rating.enum = ['not_helpful']; });
  assertProblem(checkOpenApi(other, context), 'not must be exactly');
  const elsewhere = broken(app, (d) => { d.components.schemas.FeedbackRequest.not = { required: ['topic'], properties: { topic: { enum: ['wish'] } } }; });
  assertProblem(checkOpenApi(elsewhere, context), 'not may only hold');
  const second = broken(app, (d) => { d.components.schemas.FeedbackRequest.properties.note = { ...field(d) }; });
  assertProblem(checkCoachRating(second), 'is allowed only on');
  const returned = broken(app, (d) => {
    d.paths['/profile'].get.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/CoachRatingRequest' };
  });
  assertProblem(checkCoachRating(returned), 'the responses reaches the coach rating reason');
});

test('admin: GET /admin/coach_ratings is read only, without a user id or a count, and alone returns the reason', () => {
  assert.deepEqual(Object.keys(admin.paths['/admin/coach_ratings']), ['get']);
  const item = admin.components.schemas.CoachRatingItem;
  assert.deepEqual(Object.keys(item.properties), ['day', 'surface', 'rating', 'method', 'model_id', 'reason']);
  assert.deepEqual(Object.keys(admin.components.schemas.CoachRatingPage.properties), ['items', 'next_cursor']);
  assert.equal(item.properties.reason.readOnly, true);
  assert.equal(item.properties.reason.maxLength, 300);
  const check = compileAdminSchemas(admin);
  const stored = { day: '2026-12-24', surface: 'shop', rating: 'not_helpful', model_id: 'eu.anthropic.claude-haiku-4-5-20251001-v1:0' };
  assert.deepEqual(check('CoachRatingItem', { ...stored, reason: '<b>too vague</b>' }), []);
  assert.notDeepEqual(check('CoachRatingItem', { ...stored, user_id: 'x' }), []);
  assert.deepEqual(checkAdminFreeText(admin), []);
  const elsewhere = broken(admin, (d) => {
    d.paths['/admin/feedback'].get.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/CoachRatingPage' };
  });
  assertProblem(checkAdminFreeText(elsewhere), 'only adminListCoachRatings may return the reason');
});

test('the register has the two entries of exception 11', () => {
  const register = loadRegister();
  const entries = register.entries.filter((e) => e.exception_number === 11);
  assert.deepEqual(entries.map((e) => [e.id, e.direction, e.limit.max_characters, e.files]), [
    ['coach_rating_reason', 'request', 300, ['ios/Cupmark/Coach/CoachRatingReasonField.swift']],
    ['coach_rating_reason_admin_view', 'response', 300, []],
  ]);
  assert.deepEqual(checkFreeTextRegister(register, { openapi: app, admin }), []);
  const without = { ...register, entries: register.entries.filter((e) => e.exception_number !== 11) };
  assertProblem(checkFreeTextRegister(without, { openapi: app, admin }), 'exception 11 has no register entry');
});
