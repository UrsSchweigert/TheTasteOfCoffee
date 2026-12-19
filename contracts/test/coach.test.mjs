// The AI coach in the app contract (M15-T4, ADR 0078 and its addendum of 2026-12-09; openapi.yaml 0.35.0):
// POST /coach/explanations, GET /coach/status, the two consent flags, and the model-generated, response-only text marker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  API_ENUMS, COACH_TEXT, COACH_TEXT_MAX_LENGTH, FREE_TEXT_SOURCES, checkCoachText, checkOpenApi, compileComponentSchemas, findRequestFreeText,
  lintSchemas, loadOpenApi, loadVocabularyContext,
} from '../lib/openapi.mjs';
import { lintAdminSchemas, loadAdminOpenApi } from '../lib/admin.mjs';
import { CONTRACTS_DIR } from '../lib/vocabulary.mjs';

const app = loadOpenApi();
const context = loadVocabularyContext();
const dialin = JSON.parse(readFileSync(join(CONTRACTS_DIR, 'reference', 'dialin.v1.json'), 'utf8'));
const validate = compileComponentSchemas(app);
const broken = (mutate) => {
  const copy = structuredClone(app);
  mutate(copy);
  return copy;
};
const assertProblem = (problems, fragment) =>
  assert.ok(problems.some((p) => p.includes(fragment)), `expected a problem containing "${fragment}", got:\n${problems.join('\n') || '(none)'}`);
const REQUEST_SCHEMA = '#/components/schemas/CoachExplanationRequest';
const request = {
  vocabulary_version: 7,
  language: 'en',
  parameters: { method: 'v60', dose_dg: 150, water_g: 250, water_temp_c: 94, brew_time_s: 170, grind_normalised: 5 },
  criteria: [{ criterion: 'acidity', direction: 'too_high', score: 2.5 }],
  intensities: [{ dimension: 'bitterness', direction: 'too_low' }],
  change_ids: ['grind_finer', 'time_longer'],
  roast_level: 'light',
  process: 'washed',
  origin: 'ethiopia',
  days_since_roast: 12,
};
const answer = { topic: 'preparation', change_ids: ['grind_finer'], text: 'A finer grind slows the water down.', language: 'en', credits_left_this_month: 497, credits_allowance_this_month: 500 };

test('0.35.0 or later: the lint passes as a whole and the marker is a free-text source of the app contract', () => {
  const [major, minor] = app.info.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 35, app.info.version); // numeric compare, not a string compare
  assert.deepEqual(checkOpenApi(app, context), []);
  assert.ok(FREE_TEXT_SOURCES.includes(COACH_TEXT.source));
  assert.equal(COACH_TEXT_MAX_LENGTH, 600);
});

test('the change and direction ids are exactly those of dialin.v1.json, and the coach lists are closed', () => {
  assert.deepEqual(API_ENUMS.dialin_change, dialin.changes.map((c) => c.id));
  assert.deepEqual(API_ENUMS.dialin_direction, dialin.directions);
  assert.deepEqual(app.components.schemas.DialinChange.enum, dialin.changes.map((c) => c.id));
  assert.deepEqual(app.components.schemas.CoachTopic.enum, ['preparation', 'process', 'tasting', 'not_coffee']);
  assert.equal(app.components.schemas.CoachCreditsAllowance.maximum, 500);
  assert.equal(app.components.schemas.CoachCreditsAllowance.minimum, 150);
});

test('POST /coach/explanations: a token route with a closed request and its own error codes', () => {
  const op = app.paths['/coach/explanations'].post;
  assert.equal(op.operationId, 'postCoachExplanation');
  assert.equal(op.security, undefined);
  assert.equal(op.requestBody.content['application/json'].schema.$ref, REQUEST_SCHEMA);
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '400', '401', '403', '409', '429', '502', '503']);
  assert.deepEqual(op.responses['200'].headers, { 'Cache-Control': { $ref: '#/components/headers/NoStore' } });
  assert.match(op.description, /long edge at most 1,280 pixels/);
  assert.match(op.description, /1 MB/);
  assert.match(op.description, /no picture field/);
  // Every code of the closed list is its own code, and the codes are carried by a body, not by the status alone.
  assert.deepEqual(app.components.schemas.CoachErrorCode.enum, [
    'not_entitled', 'no_consent', 'busy', 'short_window_limit', 'day_limit', 'allowance_used_up', 'not_available', 'unusable_answer',
  ]);
  for (const name of ['CoachForbidden', 'CoachBusy', 'CoachLimited', 'CoachUnusableAnswer', 'CoachNotAvailable']) {
    assert.equal(app.components.responses[name].content['application/json'].schema.$ref, '#/components/schemas/CoachError', name);
  }
  // No code names the global reason: the three reasons are one code, and no description lists them as codes.
  assert.ok(!app.components.schemas.CoachErrorCode.enum.some((c) => /switch|cap|brake|global/.test(c)));
  assert.match(app.components.responses.CoachNotAvailable.description, /never says which/);
  const error = app.components.schemas.CoachError;
  assert.deepEqual(error.required, ['code']);
  assert.equal(error.additionalProperties, false);
  assert.deepEqual(Object.keys(error.properties), ['code', 'retry_after_seconds']);
  assert.deepEqual(validate('CoachError', { code: 'busy', retry_after_seconds: 10 }), []);
  assert.notDeepEqual(validate('CoachError', { code: 'busy', retry_after_seconds: 0 }), []);
  assert.notDeepEqual(validate('CoachError', { code: 'global_cap' }), []);
  assert.notDeepEqual(validate('CoachError', { code: 'busy', reason: 'cap' }), []);
});

test('the request: ids and bounded numbers only, nothing that names a person, a brew, a bean or a picture', () => {
  assert.deepEqual(validate('CoachExplanationRequest', request), []);
  const schema = app.components.schemas.CoachExplanationRequest;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties).sort(), [
    'change_ids', 'criteria', 'days_since_roast', 'intensities', 'language', 'origin', 'parameters', 'process', 'roast_level', 'vocabulary_version',
  ]);
  // Nothing in the request or in the brew parameters it reuses names a person, a brew, a bean, a picture or a date.
  const names = JSON.stringify([schema, app.components.schemas.CoachCriterionReading, app.components.schemas.CoachIntensityReading, app.components.schemas.BrewParameters.properties]);
  assert.doesNotMatch(names, /"(user|brew_id|bean_id|shelf_entry_id|photo|picture|image|name|note|brewed_at)[a-z_]*":/);
  for (const extra of [{ user_id: 'u' }, { brew_id: '01HZX3Q5N7M2K8R4T6V9W0ABCD' }, { bean_id: '01HZX3Q5N7M2K8R4T6V9W0ABCD' }, { picture: 'abc' }, { note: 'hello' }, { message: 'hi' }]) {
    assert.notDeepEqual(validate('CoachExplanationRequest', { ...request, ...extra }), [], JSON.stringify(extra));
  }
  for (const bad of [
    { language: 'fr' }, { change_ids: [] }, { change_ids: ['grind_finer', 'grind_finer'] }, { change_ids: ['make_it_hotter'] },
    { change_ids: ['dose_more', 'dose_less', 'grind_finer', 'grind_coarser', 'time_longer', 'time_shorter', 'water_hotter', 'water_cooler', 'dose_more'] },
    { days_since_roast: -1 }, { days_since_roast: 366 }, { days_since_roast: 1.5 }, { origin: 'narnia' },
    { criteria: [{ criterion: 'bitterness', direction: 'too_high' }] }, { criteria: [{ criterion: 'acidity', direction: 'sideways' }] },
    { intensities: [{ dimension: 'sweetness', direction: 'too_low' }] }, { parameters: { dose_dg: 150 } },
    { parameters: { method: 'v60', dose_dg: 5000 } },
  ]) {
    assert.notDeepEqual(validate('CoachExplanationRequest', { ...request, ...bad }), [], JSON.stringify(bad));
  }
  assert.notDeepEqual(validate('CoachExplanationRequest', { ...request, change_ids: undefined }), []);
  // No request, header or query of either route carries the model's text or a user.
  const op = app.paths['/coach/explanations'].post;
  assert.equal(op.parameters, undefined);
  assert.equal(app.paths['/coach/status'].get.parameters, undefined);
  assert.deepEqual(findRequestFreeText(app), []);
});

test('the answer: the fixed form, text read only, marked model-generated, at most 600 characters, absent for not_coffee', () => {
  assert.deepEqual(validate('CoachExplanation', answer), []);
  assert.deepEqual(validate('CoachExplanation', { ...answer, topic: 'not_coffee', change_ids: [], text: undefined }), []);
  assert.deepEqual(validate('CoachExplanation', { ...answer, text: 'x'.repeat(600) }), []);
  for (const bad of [
    { text: 'x'.repeat(601) }, { text: '' }, { topic: 'health' }, { language: 'fr' }, { credits_left_this_month: 501 }, { credits_left_this_month: -1 },
    { credits_left_this_month: 4.5 }, { credits_allowance_this_month: 100 }, { credits_allowance_this_month: 550 }, { credits_allowance_this_month: 151 }, { extra: 1 }, { change_ids: ['nope'] },
  ]) {
    assert.notDeepEqual(validate('CoachExplanation', { ...answer, ...bad }), [], JSON.stringify(bad));
  }
  for (const allowance of [150, 500]) assert.deepEqual(validate('CoachExplanation', { ...answer, credits_allowance_this_month: allowance }), []);
  for (const key of ['topic', 'change_ids', 'language', 'credits_left_this_month', 'credits_allowance_this_month']) {
    const { [key]: _omitted, ...rest } = answer;
    assert.notDeepEqual(validate('CoachExplanation', rest), [], `${key} is required`);
  }
  const text = app.components.schemas.CoachAnswerText;
  assert.deepEqual([text.type, text.minLength, text.maxLength, text.readOnly, text['x-free-text-from']], ['string', 1, 600, true, 'model_generated']);
  assert.equal(app.components.schemas.CoachExplanation.properties.text.$ref, '#/components/schemas/CoachAnswerText');
  assert.ok(!app.components.schemas.CoachExplanation.required.includes('text'));
  assert.match(app.paths['/coach/explanations'].post.description, /Written by AI|written by AI/);
});

test('GET /coach/status: available and both credit numbers, behind the token, paid only', () => {
  const op = app.paths['/coach/status'].get;
  assert.equal(op.operationId, 'getCoachStatus');
  assert.equal(op.requestBody, undefined);
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '401', '403', '429']);
  const status = app.components.schemas.CoachStatus;
  assert.deepEqual(status.required, ['available', 'credits_left_this_month', 'credits_allowance_this_month']);
  assert.equal(status.additionalProperties, false);
  assert.deepEqual(validate('CoachStatus', { available: false, credits_left_this_month: 0, credits_allowance_this_month: 150 }), []);
  assert.notDeepEqual(validate('CoachStatus', { available: true, credits_left_this_month: 10 }), []);
  assert.notDeepEqual(validate('CoachStatus', { available: true, credits_left_this_month: 10, credits_allowance_this_month: 500, reason: 'cap' }), []);
});

test('the profile: both consent flags are optional booleans, the first one stays required', () => {
  const consent = app.components.schemas.Consent;
  assert.deepEqual(consent.required, ['contribute_to_aggregates']);
  assert.equal(consent.properties.ai_coach.type, 'boolean');
  assert.equal(consent.properties.coach_review.type, 'boolean');
  assert.match(consent.properties.ai_coach.description, /Absent means false/);
  assert.match(consent.properties.coach_review.description, /Absent means false/);
  assert.match(consent.properties.ai_coach.description, /does not change a stored value/);
  assert.match(consent.properties.coach_review.description, /does not change a stored value/);
  assert.deepEqual(validate('ProfileInput', { locale: 'de', consent: { contribute_to_aggregates: false } }), []);
  assert.deepEqual(validate('ProfileInput', { locale: 'de', consent: { contribute_to_aggregates: false, ai_coach: true, coach_review: false } }), []);
  assert.notDeepEqual(validate('ProfileInput', { locale: 'de', consent: { contribute_to_aggregates: false, ai_coach: 'yes' } }), []);
  assert.notDeepEqual(validate('ProfileInput', { locale: 'de', consent: { contribute_to_aggregates: false, other: true } }), []);
});

test('the marker lint fails on copies: on a request field, without a length limit, over 600, as a second field, in another route', () => {
  // The marker on a request field (a client would send free text).
  assertProblem(findRequestFreeText(broken((d) => {
    d.components.schemas.CoachExplanationRequest.properties.question = { $ref: '#/components/schemas/CoachAnswerText' };
  })), 'allowed in responses only');
  assertProblem(checkCoachText(broken((d) => {
    d.components.schemas.CoachExplanationRequest.properties.question = { $ref: '#/components/schemas/CoachAnswerText' };
  })), 'is referenced only by');
  assertProblem(checkCoachText(broken((d) => {
    d.components.schemas.CoachExplanationRequest.properties.question = { type: 'string', maxLength: 50, readOnly: true, 'x-free-text-from': 'model_generated' };
  })), 'is only allowed on');
  // A request that reaches the text through the route's body.
  assertProblem(checkCoachText(broken((d) => {
    d.paths['/coach/explanations'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/CoachExplanation' };
  })), 'a request reaches CoachAnswerText');
  // Without a length limit, with a limit above 600, without readOnly, without the marker.
  assertProblem(lintSchemas(broken((d) => { delete d.components.schemas.CoachAnswerText.maxLength; })), 'free text needs a maxLength');
  assertProblem(checkCoachText(broken((d) => { delete d.components.schemas.CoachAnswerText.maxLength; })), 'must be a string with');
  assertProblem(lintSchemas(broken((d) => { d.components.schemas.CoachAnswerText.maxLength = 601; })), 'free text needs a maxLength from 1 to 600');
  assertProblem(checkCoachText(broken((d) => { d.components.schemas.CoachAnswerText.maxLength = 601; })), 'must be a string with');
  assertProblem(checkCoachText(broken((d) => { d.components.schemas.CoachAnswerText.maxLength = 599; })), 'must be a string with');
  assertProblem(lintSchemas(broken((d) => { delete d.components.schemas.CoachAnswerText.readOnly; })), 'readOnly');
  assertProblem(checkCoachText(broken((d) => { delete d.components.schemas.CoachAnswerText['x-free-text-from']; })), 'must be a string with');
  // 600 is the limit of the coach text only: another marked field over 200 characters still fails.
  assertProblem(lintSchemas(broken((d) => {
    d.components.schemas.CoachExplanation.properties.hint = { type: 'string', minLength: 1, maxLength: 600, readOnly: true, 'x-free-text-from': 'model_generated' };
  })), 'free text needs a maxLength from 1 to 200');
  // The answer text in another response, or as a required field.
  assertProblem(checkCoachText(broken((d) => {
    d.paths['/shelf'].get.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/CoachExplanation' };
  })), 'only POST /coach/explanations');
  assertProblem(checkCoachText(broken((d) => { d.components.schemas.CoachExplanation.required.push('text'); })), 'must stay optional');
  assertProblem(checkCoachText(broken((d) => { d.components.responses.CoachBusy.content['application/json'].schema = { $ref: '#/components/schemas/CoachExplanation' }; })), 'components.responses.CoachBusy');
  // A free request string: a string without enum, pattern or format in the request body.
  assertProblem(lintSchemas(broken((d) => { d.components.schemas.CoachExplanationRequest.properties.question = { type: 'string' }; })), 'string');
  assertProblem(lintSchemas(broken((d) => { d.components.schemas.CoachExplanationRequest.properties.question = { type: 'string', maxLength: 600 }; })), 'string');
  // The whole lint (as the shell check runs it) reports each of these.
  assertProblem(checkOpenApi(broken((d) => { d.components.schemas.CoachExplanationRequest.properties.question = { type: 'string', maxLength: 600 }; }), context), 'string');
  assertProblem(checkOpenApi(broken((d) => { d.components.schemas.CoachExplanationRequest.properties.question = { $ref: '#/components/schemas/CoachAnswerText' }; }), context), 'allowed in responses only');
  assertProblem(checkOpenApi(broken((d) => { delete d.components.schemas.CoachAnswerText.maxLength; }), context), 'maxLength');
});

test('the model-generated marker exists only in the coach text: no other schema, and the tutorial text keeps its own source', () => {
  const marked = Object.entries(app.components.schemas).filter(([, s]) => s['x-free-text-from'] === 'model_generated').map(([name]) => name);
  assert.deepEqual(marked, ['CoachAnswerText']);
  assert.equal(app.components.schemas.TutorialText['x-free-text-from'], 'tutorial');
});

test('the admin contract does not accept the model-generated marker by accident', () => {
  const admin = loadAdminOpenApi();
  assert.deepEqual(lintAdminSchemas(admin).filter((p) => p.includes('model_generated')), []);
  const copy = structuredClone(admin);
  const first = Object.keys(copy.components.schemas)[0];
  copy.components.schemas.CoachText = { type: 'string', minLength: 1, maxLength: 150, readOnly: true, 'x-free-text-from': 'model_generated' };
  assert.ok(first);
  assertProblem(lintAdminSchemas(copy), 'model_generated is not allowed in the admin contract yet');
});

// ---- The coach in a shop (openapi.yaml 0.45.0, ADR 0078 addendum of 2026-12-19) ----

const shopRequest = {
  vocabulary_version: 7,
  language: 'de',
  candidates: [
    { position: 2, rank: 1, fit_percent: 82, roast_level: 'light', process: 'washed', origin: 'ethiopia', species: 'arabica', variety: 'heirloom', flavour_categories: ['floral', 'citrus'] },
    { position: 1, rank: 2, fit_percent: 40, roast_level: 'dark' },
  ],
  unknown_bags: 1,
  taste: { rated_brews: 12, well_rated_brews: 5, roast_levels: ['light'], processes: ['washed'], origins: ['ethiopia', 'kenya'], flavour_categories: ['floral'] },
};
const shopAnswer = { topic: 'tasting', candidate_positions: [2], text: 'Bag 2 is lighter and floral.', language: 'en', credits_left_this_month: 400, credits_allowance_this_month: 500 };

test('POST /coach/shop_explanations: a paid token route with the coach error codes and the same text schema', () => {
  const op = app.paths['/coach/shop_explanations'].post;
  assert.equal(op.operationId, 'postCoachShopExplanation');
  assert.equal(op['x-cupmark-entitlement'], 'paid');
  assert.equal(op.security, undefined);
  assert.equal(op.parameters, undefined);
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '400', '401', '403', '409', '429', '502', '503']);
  for (const code of ['400', '401', '403', '409', '429', '502', '503']) assert.deepEqual(op.responses[code], app.paths['/coach/explanations'].post.responses[code], code);
  assert.equal(op.requestBody.content['application/json'].schema.$ref, '#/components/schemas/CoachShopRequest');
  assert.equal(op.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/CoachShopExplanation');
  assert.deepEqual(op.responses['200'].headers, { 'Cache-Control': { $ref: '#/components/headers/NoStore' } });
  assert.equal(app.components.schemas.CoachShopExplanation.properties.text.$ref, '#/components/schemas/CoachAnswerText');
  assert.ok(!app.components.schemas.CoachShopExplanation.required.includes('text'));
  assert.deepEqual(findRequestFreeText(app), []);
  assert.deepEqual(checkCoachText(app), []);
});

test('the shop request: ids and bounded numbers only, 2 to 5 candidates by position, nothing that names a bag, a person or a picture', () => {
  assert.deepEqual(validate('CoachShopRequest', shopRequest), []);
  for (const name of ['CoachShopRequest', 'CoachShopCandidate', 'CoachShopTaste', 'CoachShopExplanation']) {
    assert.equal(app.components.schemas[name].additionalProperties, false, name);
  }
  const names = JSON.stringify([app.components.schemas.CoachShopRequest, app.components.schemas.CoachShopCandidate.properties, app.components.schemas.CoachShopTaste.properties]);
  assert.doesNotMatch(names, /"(user|brew_id|bean_id|shelf_entry_id|photo|picture|image|name|maker|roaster|barcode|note|price|date)[a-z_]*":/);
  for (const extra of [{ user_id: 'u' }, { bean_id: '01HZX3Q5N7M2K8R4T6V9W0ABCD' }, { picture: 'abc' }, { barcode: '4006381333931' }, { note: 'hi' }]) {
    assert.notDeepEqual(validate('CoachShopRequest', { ...shopRequest, ...extra }), [], JSON.stringify(extra));
    const candidate = { ...shopRequest.candidates[0], ...extra };
    assert.notDeepEqual(validate('CoachShopRequest', { ...shopRequest, candidates: [candidate, shopRequest.candidates[1]] }), [], JSON.stringify(extra));
  }
  const one = shopRequest.candidates[0];
  const bad = [
    { candidates: [one] }, { candidates: [one, one, one, one, one, one] }, { language: 'fr' }, { unknown_bags: 4 }, { unknown_bags: -1 },
    { taste: undefined }, { taste: { rated_brews: 0, well_rated_brews: 1 } }, { taste: { ...shopRequest.taste, origins: ['narnia'] } },
    { taste: { ...shopRequest.taste, roast_levels: ['light', 'light'] } }, { taste: { ...shopRequest.taste, flavour_categories: ['fruity', 'citrus', 'tropical', 'floral', 'sweet', 'nutty'] } },
    { candidates: [{ ...one, position: 6 }, shopRequest.candidates[1]] }, { candidates: [{ ...one, rank: 0 }, shopRequest.candidates[1]] },
    { candidates: [{ ...one, fit_percent: 101 }, shopRequest.candidates[1]] }, { candidates: [{ ...one, fit_percent: 50.5 }, shopRequest.candidates[1]] },
    { candidates: [{ ...one, roast_level: 'burnt' }, shopRequest.candidates[1]] }, { candidates: [{ position: 1, rank: 1 }, shopRequest.candidates[1]] },
  ];
  for (const change of bad) assert.notDeepEqual(validate('CoachShopRequest', { ...shopRequest, ...change }), [], JSON.stringify(change));
  assert.deepEqual(validate('CoachShopRequest', { ...shopRequest, unknown_bags: undefined }), []);
});

test('the shop answer: the fixed form, text read only and at most 600 characters, absent for not_coffee', () => {
  assert.deepEqual(validate('CoachShopExplanation', shopAnswer), []);
  assert.deepEqual(validate('CoachShopExplanation', { ...shopAnswer, topic: 'not_coffee', candidate_positions: [], text: undefined }), []);
  assert.deepEqual(validate('CoachShopExplanation', { ...shopAnswer, text: 'x'.repeat(600) }), []);
  for (const bad of [
    { text: 'x'.repeat(601) }, { text: '' }, { topic: 'health' }, { candidate_positions: [0] }, { candidate_positions: [6] }, { candidate_positions: [1, 1] },
    { language: 'fr' }, { credits_left_this_month: 501 }, { credits_allowance_this_month: 100 }, { extra: 1 }, { change_ids: ['grind_finer'] },
  ]) {
    assert.notDeepEqual(validate('CoachShopExplanation', { ...shopAnswer, ...bad }), [], JSON.stringify(bad));
  }
  assert.match(app.paths['/coach/shop_explanations'].post.description, /written by AI|labelled as written by AI/);
});

test('the marker lint also holds for the shop answer: a third reference, a request that reaches the text, another route', () => {
  assertProblem(checkCoachText(broken((d) => { d.components.schemas.CoachShopRequest.properties.question = { $ref: '#/components/schemas/CoachAnswerText' }; })), 'is referenced only by');
  assertProblem(checkCoachText(broken((d) => {
    d.paths['/coach/shop_explanations'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/CoachShopExplanation' };
  })), 'a request reaches CoachAnswerText');
  assertProblem(checkCoachText(broken((d) => {
    d.paths['/shelf'].get.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/CoachShopExplanation' };
  })), 'only POST /coach/explanations');
  assertProblem(checkCoachText(broken((d) => { d.components.schemas.CoachShopExplanation.required.push('text'); })), 'must stay optional');
  assertProblem(checkOpenApi(broken((d) => { d.components.schemas.CoachShopRequest.properties.question = { type: 'string', maxLength: 600 }; }), context), 'string');
});
