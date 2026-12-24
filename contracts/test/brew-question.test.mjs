// The typed brew question (M15-T46, ADR 0109, the tenth free-text exception; openapi.yaml 0.47.0, required since 0.55.0): the
// `question` of CoachBrewStepRequest, request only, never kept, and its register entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BREW_QUESTION, BREW_QUESTION_MARKER, checkBrewQuestion, checkOpenApi, compileComponentSchemas, loadOpenApi, loadVocabularyContext } from '../lib/openapi.mjs';
import { checkFreeTextRegister, loadRegister } from '../lib/free-text-register.mjs';
import { loadAdminOpenApi } from '../lib/admin.mjs';

const app = loadOpenApi();
const context = loadVocabularyContext();
const validate = compileComponentSchemas(app);
const broken = (mutate) => {
  const copy = structuredClone(app);
  mutate(copy);
  return copy;
};
const assertProblem = (problems, fragment) =>
  assert.ok(problems.some((p) => p.includes(fragment)), `expected a problem containing "${fragment}", got:\n${problems.join('\n') || '(none)'}`);
const base = {
  vocabulary_version: 7, language: 'en', method: 'v60', step: 'bloom', step_index: 1, step_total: 6, elapsed_seconds: 45,
  brew_session: '01HZX3Q5N7M2K8R4T6V9W0ABCD', dose_dg: 150, water_g: 250, water_temp_c: 94, grind_normalised: 5, brew_time_s: 170,
};
const ok = (question) => validate('CoachBrewStepRequest', { ...base, question });
const holder = () => app.components.schemas.CoachBrewStepRequest;

test('the field: required, a string of 1 to 300 characters with the marker and the pinned pattern', () => {
  assert.ok(holder().required.includes('question'));
  assert.notDeepEqual(validate('CoachBrewStepRequest', base), []);
  assert.deepEqual(ok('Is my grind too fine?'), []);
  const field = holder().properties.question;
  assert.equal(field.type, 'string');
  assert.equal(field.minLength, 1);
  assert.equal(field.maxLength, 300);
  assert.equal(field['x-free-text'], BREW_QUESTION_MARKER);
  assert.equal(field.pattern, BREW_QUESTION.pattern);
  assert.match(field.description, /tenth free-text exception/);
  assert.match(field.description, /Never kept/i);
  assert.deepEqual(checkBrewQuestion(app), []);
  assert.deepEqual(checkOpenApi(app, context), []);
});

test('length: 1 and 300 pass, 301 and empty fail; the cap counts code points, not UTF-16 units', () => {
  assert.deepEqual(ok('a'), []);
  assert.deepEqual(ok('a'.repeat(300)), []);
  assert.notDeepEqual(ok('a'.repeat(301)), []);
  assert.notDeepEqual(ok(''), []);
  assert.deepEqual(ok('\u{1F600}'.repeat(300)), [], '300 emoji are 300 code points');
  assert.notDeepEqual(ok('\u{1F600}'.repeat(301)), []);
  assert.deepEqual(ok('Ist mein Mahlgrad zu fein? Der Espresso schmeckt bitter, ä ö ü ß.'), []);
});

test('control characters fail: newline, carriage return, tab, NUL, DEL, C1, line and paragraph separators', () => {
  for (const bad of ['a\nb', 'a\rb', 'a\tb', 'a\u0000b', 'a\u001Fb', 'a\u007Fb', 'a\u0085b', 'a\u009Fb', 'a b', 'a b', 'a\n', '\na']) {
    assert.notDeepEqual(ok(bad), [], JSON.stringify(bad));
  }
});

test('bidirectional override, embedding and isolate characters fail', () => {
  for (const code of [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]) {
    assert.notDeepEqual(ok(`a${String.fromCharCode(code)}b`), [], code.toString(16));
  }
});

test('leading and trailing white space fail; white space inside passes', () => {
  for (const bad of [' a', 'a ', ' ', '  ', ' a', 'a ', 'a　']) assert.notDeepEqual(ok(bad), [], JSON.stringify(bad));
  assert.deepEqual(ok('a b'), []);
  assert.deepEqual(ok('too  fine?'), []);
});

test('the field is a string and the object stays closed: another type, an unknown field and a second free field fail', () => {
  for (const bad of [5, true, null, ['a'], { text: 'a' }]) assert.notDeepEqual(ok(bad), [], JSON.stringify(bad));
  for (const extra of [{ text: 'hi' }, { message: 'hi' }, { questions: 'hi' }, { note: 'hi' }, { user_id: 'u' }]) {
    assert.notDeepEqual(validate('CoachBrewStepRequest', { ...base, ...extra }), [], JSON.stringify(extra));
  }
});

test('no other request and no response gains a free-text field: the other coach requests stay closed', () => {
  for (const name of ['CoachExplanationRequest', 'CoachShopRequest']) {
    const schema = app.components.schemas[name];
    assert.equal(schema.additionalProperties, false, name);
    assert.ok(!('question' in schema.properties), name);
  }
  for (const name of ['CoachBrewStep', 'CoachExplanation', 'CoachShopExplanation', 'CoachError']) {
    assert.ok(!('question' in app.components.schemas[name].properties), name);
  }
  assertProblem(checkBrewQuestion(broken((d) => { d.components.schemas.CoachShopRequest.properties.question = structuredClone(holder().properties.question); })), 'allowed only on');
});

test('the lint fails when the field is changed: no marker, other limit, other pattern, required, read only, an enum', () => {
  const field = (d) => d.components.schemas.CoachBrewStepRequest.properties.question;
  assertProblem(checkBrewQuestion(broken((d) => { delete field(d)['x-free-text']; })), 'must carry');
  assertProblem(checkOpenApi(broken((d) => { field(d).maxLength = 500; }), context), 'maxLength 300');
  assertProblem(checkOpenApi(broken((d) => { field(d).minLength = 0; }), context), 'minLength 1');
  assertProblem(checkOpenApi(broken((d) => { field(d).pattern = '^[a-z]{1,300}$'; }), context), 'exactly the pattern');
  assertProblem(checkOpenApi(broken((d) => { delete field(d).pattern; }), context), 'needs exactly the pattern');
  assertProblem(checkBrewQuestion(broken((d) => { const holderSchema = d.components.schemas.CoachBrewStepRequest; holderSchema.required = holderSchema.required.filter((name) => name !== 'question'); })), 'must stay required');
  assertProblem(checkBrewQuestion(broken((d) => { field(d).readOnly = true; })), 'takes no readOnly');
  assertProblem(checkBrewQuestion(broken((d) => { field(d).enum = ['a']; })), 'takes no enum');
  assertProblem(checkOpenApi(broken((d) => { field(d)['x-free-text'] = 'feedback'; }), context), 'x-free-text');
});

test('the lint fails when anything but the body of POST /coach/brew_steps reaches the question', () => {
  const ref = { $ref: '#/components/schemas/CoachBrewStepRequest' };
  assertProblem(checkBrewQuestion(broken((d) => { d.paths['/coach/brew_steps'].post.responses['200'].content['application/json'].schema = ref; })), 'no route returns it');
  assertProblem(checkBrewQuestion(broken((d) => { d.paths['/coach/explanations'].post.requestBody.content['application/json'].schema = ref; })), 'only POST /coach/brew_steps takes it');
  assertProblem(checkBrewQuestion(broken((d) => { d.components.schemas.CoachBrewStep.properties.echo = ref; })), 'no route returns it');
  assertProblem(checkBrewQuestion(broken((d) => { d.paths['/coach/brew_steps'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/CoachShopRequest' }; })), 'request body must be CoachBrewStepRequest');
  assertProblem(checkBrewQuestion(broken((d) => { d.components.responses.Leak = { description: 'x', content: { 'application/json': { schema: ref } } }; })), 'components.responses.Leak');
});

test('the register entry brew_question is the tenth exception and matches the contract', () => {
  const register = loadRegister();
  const entry = register.entries.find((e) => e.id === 'brew_question');
  assert.ok(entry);
  assert.equal(entry.exception_number, 10);
  assert.deepEqual(entry.adrs, ['0109', '0115']);
  assert.equal(entry.direction, 'request');
  assert.equal(entry.status, 'in_contract');
  assert.equal(entry.limit.max_characters, 300);
  assert.deepEqual(entry.contract_paths, [{ contract: 'openapi', pointer: '#/components/schemas/CoachBrewStepRequest/properties/question', max_length: 300 }]);
  assert.match(entry.visible_to, /^Nobody/);
  assert.equal(entry.contract_paths[0].max_length, holder().properties.question.maxLength);
  const docs = { openapi: app, admin: loadAdminOpenApi() };
  assert.deepEqual(checkFreeTextRegister(register, docs), []);
  // A wrong limit or a missing entry is caught.
  const wrong = structuredClone(register);
  wrong.entries.find((e) => e.id === 'brew_question').contract_paths[0].max_length = 140;
  assertProblem(checkFreeTextRegister(wrong, docs), 'max_length 140');
  const missing = structuredClone(register);
  missing.entries = missing.entries.filter((e) => e.id !== 'brew_question');
  // The sealed memory (ADR 0115) sits under the same exception, so all of its entries have to go.
  const none = { ...missing, entries: missing.entries.filter((e) => e.exception_number !== 10) };
  assertProblem(checkFreeTextRegister(none, docs), 'exception 10 has no register entry');
  assertProblem(checkFreeTextRegister(missing, docs), 'CoachBrewStepRequest/properties/question: free-text string is not in the register');
  // The subject of the coach answer names the typed question.
  assert.match(register.entries.find((e) => e.id === 'coach_answer_text').subject, /typed question \(exception 10\)/);
});
