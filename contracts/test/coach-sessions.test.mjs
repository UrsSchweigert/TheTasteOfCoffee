// The coach session review list: GET /admin/coach_sessions (admin 0.15.0, ADR 0078 addendum section 7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADMIN_ENUMS, ADMIN_CATALOGUE_TEXT, checkAdminCoachText, checkAdminOpenApi, compileAdminSchemas, loadAdminOpenApi, loadAudit } from '../lib/admin.mjs';
import { API_ENUMS, loadOpenApi, loadVocabularyContext } from '../lib/openapi.mjs';
import { CONTRACTS_DIR } from '../lib/vocabulary.mjs';

const admin = loadAdminOpenApi();
const app = loadOpenApi();
const context = loadVocabularyContext();
const validate = compileAdminSchemas(admin);
const route = admin.paths['/admin/coach_sessions'];
const RECORD = '3f2b8a10-5c4d-4e6f-8a9b-0c1d2e3f4a5b';
const request = { vocabulary_version: 7, language: 'en', parameters: { method: 'v60', dose_dg: 150, water_g: 250 }, change_ids: ['grind_finer'] };
const answered = { record_id: RECORD, day: '2026-12-10', expires_on: '2027-01-09', outcome: 'answered', request, topic: 'preparation', change_ids: ['grind_finer'], text: 'A finer grind slows the water down.', units: 900 };
const page = (items, extra = {}) => ({ enabled: true, items, ...extra });
const errors = (name, value) => validate(name, value);

test('the version is at least 0.15.0 and the whole admin lint passes', () => {
  const [maj, min] = admin.info.version.split('.').map(Number);
  assert.ok(maj > 0 || min >= 15, admin.info.version);
  assert.deepEqual(checkAdminOpenApi(admin, loadAudit(), ['de', 'en'], context), []);
  assert.deepEqual(checkAdminCoachText(admin), []);
});

test('GET /admin/coach_sessions is an operator read route in the admin contract only', () => {
  assert.deepEqual(Object.keys(route), ['get']);
  assert.equal(route.get.operationId, 'adminListCoachSessions');
  assert.ok(!Object.keys(app.paths).some((r) => r.includes('coach_sessions')));
  assert.deepEqual(Object.keys(route.get.responses).sort(), ['200', '400', '401', '403', '429']);
  assert.ok(!route.get.security, 'inherits the bearer security of the document');
});

test('the filters are day, topic and outcome (ids and a date), plus the paging parameters', () => {
  const names = route.get.parameters.map((p) => admin.components.parameters[p.$ref.split('/').pop()].name);
  assert.deepEqual(names, ['cursor', 'limit', 'day', 'topic', 'outcome']);
  const s = admin.components.schemas;
  assert.equal(s.CoachTopic['x-api-enum'], 'coach_topic');
  assert.deepEqual(s.CoachTopic.enum, API_ENUMS.coach_topic);
  assert.deepEqual(s.CoachSessionOutcome.enum, ['answered', 'not_coffee', 'unusable_answer']);
});

test('the answer rule ids are those of the backend, ids and order', () => {
  const source = readFileSync(join(CONTRACTS_DIR, '..', 'backend', 'src', 'coach', 'answer.ts'), 'utf8');
  const block = /ANSWER_RULES = \[([\s\S]*?)\] as const/.exec(source)?.[1] ?? '';
  const ids = [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(ids.length > 0);
  assert.deepEqual(ADMIN_ENUMS.coach_answer_rule, ids);
  assert.deepEqual(admin.components.schemas.CoachAnswerRule.enum, ids);
});

test('the page and its items accept the three outcomes and the switch-off answer', () => {
  assert.deepEqual(errors('AdminCoachSessionPage', page([answered], { next_cursor: 'abc_-1' })), []);
  const { text, ...notCoffee } = answered;
  assert.deepEqual(errors('AdminCoachSession', { ...notCoffee, outcome: 'not_coffee', topic: 'not_coffee' }), []);
  const { topic, change_ids, ...unusable } = notCoffee;
  assert.deepEqual(errors('AdminCoachSession', { ...unusable, outcome: 'unusable_answer', answer_rule: 'link' }), []);
  assert.deepEqual(errors('AdminCoachSessionPage', { enabled: false, items: [] }), []);
});

test('an item refuses a user id, a review key, a brew or bean id, an unknown id and out-of-range numbers', () => {
  const bad = (value) => assert.notDeepEqual(errors('AdminCoachSession', value), [], JSON.stringify(value).slice(0, 80));
  bad({ ...answered, user_id: RECORD });
  bad({ ...answered, review_key: RECORD });
  bad({ ...answered, request: { ...request, bean_id: RECORD } });
  bad({ ...answered, request: { ...request, brew_id: RECORD } });
  bad({ ...answered, record_id: 'x' });
  bad({ ...answered, day: '10.12.2026' });
  bad({ ...answered, outcome: 'refused' });
  bad({ ...answered, topic: 'weather' });
  bad({ ...answered, text: '' });
  bad({ ...answered, text: 'x'.repeat(601) });
  bad({ ...answered, units: -1 });
  bad({ ...answered, units: 1_000_001 });
  bad({ ...answered, change_ids: ['grind_much_finer'] });
  bad({ ...answered, request: { ...request, parameters: { method: 'v60', dose_dg: 49 } } });
  bad({ ...answered, request: { ...request, parameters: { method: 'unknown_method' } } });
  bad({ ...answered, request: { ...request, language: 'fr' } });
  bad({ ...answered, request: { ...request, question: 'free text' } });
  const { expires_on, ...noExpiry } = answered;
  bad(noExpiry);
});

test('the text is the model-generated exception: marked, readOnly, 600 at most, optional, in the register', () => {
  const text = admin.components.schemas.AdminCoachSession.properties.text;
  assert.deepEqual([text.type, text.minLength, text.maxLength, text.readOnly, text['x-free-text-from']], ['string', 1, 600, true, 'model_generated']);
  assert.ok(!admin.components.schemas.AdminCoachSession.required.includes('text'));
  assert.ok(ADMIN_CATALOGUE_TEXT.some((f) => f.schema === 'AdminCoachSession' && f.source === 'model_generated'));
  const register = JSON.parse(readFileSync(join(CONTRACTS_DIR, 'free-text-exceptions.json'), 'utf8'));
  const entry = register.entries.find((e) => e.id === 'coach_answer_text');
  assert.ok(entry.contract_paths.some((p) => p.contract === 'admin' && p.pointer === '#/components/schemas/AdminCoachSession/properties/text' && p.max_length === 600));
});

test('no property of the list can name or contact the person', () => {
  const item = admin.components.schemas.AdminCoachSession.properties;
  assert.deepEqual(Object.keys(item), ['record_id', 'day', 'expires_on', 'outcome', 'request', 'answer_rule', 'topic', 'change_ids', 'text', 'units']);
  const walk = (node, path) => {
    if (Array.isArray(node)) node.forEach((c, i) => walk(c, `${path}/${i}`));
    else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) {
      if (k === 'properties') for (const name of Object.keys(v)) assert.ok(!/user|account|review_key|email|name|brew_id|bean_id|shelf/.test(name), `${path}/${name}`);
      walk(v, `${path}/${k}`);
    }
  };
  for (const name of ['AdminCoachSessionPage', 'AdminCoachSession', 'CoachSessionRequest', 'CoachSessionBrewParameters', 'CoachSessionCriterionReading', 'CoachSessionIntensityReading']) walk(admin.components.schemas[name], name);
});

test('the text marker cannot sit anywhere else in the admin contract', () => {
  const copy = structuredClone(admin);
  copy.components.schemas.AdminCoachSession.properties.units = { type: 'string', maxLength: 10, readOnly: true, 'x-free-text-from': 'model_generated' };
  assert.ok(checkAdminCoachText(copy).some((p) => p.includes('only allowed on')));
  const longer = structuredClone(admin);
  longer.components.schemas.AdminCoachSession.properties.text.maxLength = 601;
  assert.ok(checkAdminCoachText(longer).length > 0);
  const required = structuredClone(admin);
  required.components.schemas.AdminCoachSession.required.push('text');
  assert.ok(checkAdminCoachText(required).some((p) => p.includes('optional')));
});
