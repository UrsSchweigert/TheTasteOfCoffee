// The sealed memory of a brew step (ADR 0115, part of the tenth free-text exception; openapi.yaml 0.54.0): the
// optional `memory` of CoachBrewStepRequest and CoachBrewStep, and its two register entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BREW_MEMORY, checkBrewMemory, checkOpenApi, compileComponentSchemas, loadOpenApi, loadVocabularyContext } from '../lib/openapi.mjs';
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
const request = {
  vocabulary_version: 7, language: 'en', method: 'v60', step: 'bloom', step_index: 1, step_total: 6, elapsed_seconds: 45,
  question: 'Is my grind too fine?',
};
const answer = {
  topic: 'preparation', brew_session: '01HZX3Q5N7M2K8R4T6V9W0ABCD', steps_left: 11, language: 'en',
  credits_left_this_month: 400, credits_allowance_this_month: 500,
};
const schema = (name, d = app) => d.components.schemas[name];

test('memory is optional on the request and the answer: a body without it stays valid', () => {
  for (const name of ['CoachBrewStepRequest', 'CoachBrewStep']) {
    assert.ok(!schema(name).required.includes('memory'), name);
    const field = schema(name).properties.memory;
    assert.deepEqual([field.type, field.minLength, field.maxLength, field.pattern], ['string', 1, 12000, BREW_MEMORY.pattern], name);
  }
  assert.deepEqual(validate('CoachBrewStepRequest', request), []);
  assert.deepEqual(validate('CoachBrewStep', answer), []);
  assert.deepEqual(validate('CoachBrewStepRequest', { ...request, memory: 'AQ_-09az' }), []);
  assert.deepEqual(validate('CoachBrewStep', { ...answer, memory: 'A'.repeat(12000) }), []);
  assert.deepEqual(checkBrewMemory(app), []);
  assert.deepEqual(checkOpenApi(app, context), []);
});

test('a memory that is not base64url or is too long is refused', () => {
  for (const memory of ['', 'a b', 'a+b', 'a/b', 'abc=', 'ä', 'a\nb', 'abc\n', 'A'.repeat(12001), 5, null, ['a']]) {
    assert.notDeepEqual(validate('CoachBrewStepRequest', { ...request, memory }), [], JSON.stringify(memory).slice(0, 40));
    assert.notDeepEqual(validate('CoachBrewStep', { ...answer, memory }), [], JSON.stringify(memory).slice(0, 40));
  }
});

test('the descriptions say what memory requires, when it comes back and that the route answers questions only', () => {
  const flat = (text) => text.replace(/\s+/g, ' ');
  const route = flat(app.paths['/coach/brew_steps'].post.description);
  for (const text of [route, flat(schema('CoachBrewStepRequest').description)]) {
    assert.match(text, /typed questions only/);
    assert.match(text, /question is required \(since 0\.55\.0\)/);
    assert.doesNotMatch(text, /without question/);
    assert.match(text, /without brew_session may have any step_index/);
  }
  assert.match(flat(schema('CoachBrewStepRequest').properties.memory.description), /requires brew_session/);
  assert.match(flat(schema('CoachBrewStep').properties.memory.description), /only when the answer has a text and the request carried fewer than 2/);
});

test('the lint fails when a memory field is changed', () => {
  const sent = (d) => schema('CoachBrewStepRequest', d).properties.memory;
  const returned = (d) => schema('CoachBrewStep', d).properties.memory;
  assertProblem(checkBrewMemory(broken((d) => { delete sent(d)['x-free-text']; })), 'must carry x-free-text: brew_memory');
  assertProblem(checkBrewMemory(broken((d) => { delete returned(d)['x-free-text-from']; })), 'must carry x-free-text-from: sealed_memory');
  assertProblem(checkBrewMemory(broken((d) => { delete returned(d).readOnly; })), 'needs readOnly');
  for (const field of [sent, returned]) {
    assertProblem(checkOpenApi(broken((d) => { field(d).maxLength = 20000; }), context), 'maxLength');
    assertProblem(checkBrewMemory(broken((d) => { field(d).pattern = '^.+$'; })), 'exactly the pattern');
    assertProblem(checkBrewMemory(broken((d) => { field(d).enum = ['a']; })), 'takes no enum');
  }
  assertProblem(checkBrewMemory(broken((d) => { schema('CoachBrewStepRequest', d).required.push('memory'); })), 'must stay optional');
});

test('the lint fails when a memory field is used or reached anywhere else', () => {
  assertProblem(checkBrewMemory(broken((d) => { schema('CoachShopRequest', d).properties.memory = structuredClone(schema('CoachBrewStepRequest').properties.memory); })), 'allowed only on');
  assertProblem(checkBrewMemory(broken((d) => { schema('CoachExplanation', d).properties.memory = structuredClone(schema('CoachBrewStep').properties.memory); })), 'allowed only on');
  const ref = { $ref: '#/components/schemas/CoachBrewStepRequest' };
  assertProblem(checkBrewMemory(broken((d) => { d.paths['/coach/explanations'].post.requestBody.content['application/json'].schema = ref; })), 'only POST /coach/brew_steps');
  assertProblem(checkBrewMemory(broken((d) => { d.components.responses.Leak = { description: 'x', content: { 'application/json': { schema: { $ref: '#/components/schemas/CoachBrewStep' } } } }; })), 'components.responses.Leak');
});

test('the register ties both fields to the tenth exception', () => {
  const register = loadRegister();
  const docs = { openapi: app, admin: loadAdminOpenApi() };
  assert.deepEqual(checkFreeTextRegister(register, docs), []);
  for (const [id, direction, holder] of [['brew_memory', 'request', 'CoachBrewStepRequest'], ['brew_memory_response', 'response', 'CoachBrewStep']]) {
    const entry = register.entries.find((e) => e.id === id);
    assert.deepEqual([entry.exception_number, entry.direction, entry.adrs, entry.files, entry.visible_to], [10, direction, ['0109', '0115'], [], 'Nobody']);
    assert.deepEqual(entry.contract_paths, [{ contract: 'openapi', pointer: `#/components/schemas/${holder}/properties/memory`, max_length: 12000 }]);
    const missing = { ...register, entries: register.entries.filter((e) => e.id !== id) };
    assertProblem(checkFreeTextRegister(missing, docs), `${holder}/properties/memory: free-text string is not in the register`);
  }
});
