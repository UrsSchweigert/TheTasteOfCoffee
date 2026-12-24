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
    'not_entitled', 'no_consent', 'busy', 'short_window_limit', 'day_limit', 'allowance_used_up', 'not_available', 'unusable_answer', 'brew_cap_reached',
  ]);
  for (const name of ['CoachForbidden', 'CoachBusy', 'CoachLimited', 'CoachUnusableAnswer', 'CoachNotAvailable']) {
    assert.equal(app.components.responses[name].content['application/json'].schema.$ref, '#/components/schemas/CoachError', name);
  }
  // No code names the global reason: the three reasons are one code, and no description lists them as codes.
  // brew_cap_reached is the per-brew step cap (0.46.0), not the global cap, and is answered by the brew route only.
  assert.ok(!app.components.schemas.CoachErrorCode.enum.filter((c) => c !== 'brew_cap_reached').some((c) => /switch|cap|brake|global/.test(c)));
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
  // ADR 0117: the session review is removed; the flag stays accepted for older development builds.
  assert.match(consent.properties.coach_review.description, /^Deprecated and ignored/);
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

test('the admin contract takes no model-generated marker (the session list is gone, ADR 0117)', () => {
  const admin = loadAdminOpenApi();
  assert.deepEqual(lintAdminSchemas(admin), []);
  const copy = structuredClone(admin);
  copy.components.schemas.CoachText = { type: 'string', minLength: 1, maxLength: 150, readOnly: true, 'x-free-text-from': 'model_generated' };
  assertProblem(lintAdminSchemas(copy), 'CoachText');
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

// ---- Help me brew (openapi.yaml 0.46.0, ADR 0078 addendum of 2026-12-20) ----

const tutorials = JSON.parse(readFileSync(join(CONTRACTS_DIR, 'reference', 'tutorials.v1.json'), 'utf8')).tutorials;
const stepIds = (method) => tutorials[method].map((step) => step.id);

/**
 * The rules a schema cannot say, as the server applies them (the same check the backend route makes in M15-T38): the step
 * id is one of the method's list in tutorials.v1.json, the step_index is below step_total, and a request without
 * brew_session is step 0. There is no earlier pattern for a cross reference into
 * tutorials.v1.json in a request (TutorialStep.step_id is only a pattern), so the check lives here.
 */
const brewStepProblems = (body) => {
  const problems = validate('CoachBrewStepRequest', body);
  const ids = tutorials[body.method] ? stepIds(body.method) : [];
  if (!ids.includes(body.step)) problems.push('step is not in the list of the method');
  if (body.step_index >= body.step_total) problems.push('step_index is not below step_total');
  if (body.brew_session === undefined && body.step_index !== 0) problems.push('a request without brew_session must be step 0');
  return problems;
};
const brewRequest = {
  vocabulary_version: 7, language: 'en', method: 'v60', step: 'bloom', step_index: 3, step_total: tutorials.v60.length, elapsed_seconds: 45,
  brew_session: '01HZX3Q5N7M2K8R4T6V9W0ABCD', dose_dg: 150, water_g: 250, water_temp_c: 94, grind_normalised: 5, brew_time_s: 170,
  question: 'Is my grind too fine?',
};
const brewAnswer = {
  topic: 'preparation', text: 'Pour just enough water to wet all the grounds.', brew_session: '01HZX3Q5N7M2K8R4T6V9W0ABCD', steps_left: 9,
  language: 'en', credits_left_this_month: 400, credits_allowance_this_month: 500,
};
const firstStepOf = (method) => ({ ...brewRequest, method, step: stepIds(method)[0], step_index: 0, step_total: stepIds(method).length, brew_session: undefined });

test('POST /coach/brew_steps: a paid token route with the coach error codes, a brew conflict answer and the same text schema', () => {
  const op = app.paths['/coach/brew_steps'].post;
  assert.equal(op.operationId, 'postCoachBrewStep');
  assert.equal(op['x-cupmark-entitlement'], 'paid');
  assert.equal(op.security, undefined);
  assert.equal(op.parameters, undefined);
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '400', '401', '403', '409', '429', '502', '503']);
  for (const code of ['400', '401', '403', '429', '502', '503']) assert.deepEqual(op.responses[code], app.paths['/coach/explanations'].post.responses[code], code);
  assert.equal(op.responses['409'].$ref, '#/components/responses/CoachBrewConflict');
  assert.match(app.components.responses.CoachBrewConflict.description, /busy/);
  assert.match(app.components.responses.CoachBrewConflict.description, /brew_cap_reached/);
  assert.equal(app.components.responses.CoachBrewConflict.content['application/json'].schema.$ref, '#/components/schemas/CoachError');
  assert.equal(op.requestBody.content['application/json'].schema.$ref, '#/components/schemas/CoachBrewStepRequest');
  assert.equal(op.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/CoachBrewStep');
  assert.deepEqual(op.responses['200'].headers, { 'Cache-Control': { $ref: '#/components/headers/NoStore' } });
  assert.equal(app.components.schemas.CoachBrewStep.properties.text.$ref, '#/components/schemas/CoachAnswerText');
  assert.ok(!app.components.schemas.CoachBrewStep.required.includes('text'));
  assert.match(op.description, /written by AI/);
  assert.match(op.description, /no picture field/);
  assert.match(op.description, /brew_cap_reached/);
  assert.deepEqual(findRequestFreeText(app), []);
  assert.deepEqual(checkCoachText(app), []);
  assert.deepEqual(checkOpenApi(app, context), []);
});

test('the brew step request: the fields, closed, ids and bounded numbers only', () => {
  const schema = app.components.schemas.CoachBrewStepRequest;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties), [
    'vocabulary_version', 'language', 'method', 'step', 'step_index', 'step_total', 'elapsed_seconds', 'brew_session',
    'dose_dg', 'water_g', 'water_temp_c', 'grind_normalised', 'brew_time_s', 'machine_strength', 'machine_amount', 'question',
    'memory', // 0.54.0, ADR 0115: the sealed block, test/brew-memory.test.mjs
  ]);
  assert.deepEqual(schema.required, ['vocabulary_version', 'language', 'method', 'step', 'step_index', 'step_total', 'elapsed_seconds', 'question']);
  assert.deepEqual(brewStepProblems(brewRequest), []);
  assert.deepEqual(brewStepProblems(firstStepOf('v60')), []);
  assert.deepEqual(brewStepProblems({ ...firstStepOf('fully_automatic'), machine_strength: 'strong', machine_amount: 'coffee', dose_dg: undefined, water_g: undefined, grind_normalised: undefined }), []);
  const names = JSON.stringify([schema.properties, app.components.schemas.CoachBrewStep.properties]);
  assert.doesNotMatch(names, /"(user|brew_id|bean_id|shelf_entry_id|photo|picture|image|name|maker|roaster|barcode|note|price|date|grinder)[a-z_]*":/);
  const bounds = (name) => [app.components.schemas[name].minimum, app.components.schemas[name].maximum];
  assert.deepEqual(bounds('CoachBrewStepIndex'), [0, 11]);
  assert.deepEqual(bounds('CoachBrewStepCount'), [1, 12]);
  assert.deepEqual(bounds('CoachBrewElapsedSeconds'), [0, 7200]);
});

test('every method of tutorials.v1.json fits the brew step request: its step ids, at most 12 steps, first step valid without a session', () => {
  for (const method of Object.keys(tutorials)) {
    assert.ok(stepIds(method).length >= 1 && stepIds(method).length <= 12, method);
    stepIds(method).forEach((step, index) => {
      assert.deepEqual(validate('CoachBrewStepRequest', { ...brewRequest, method, step, step_index: index, step_total: stepIds(method).length }), [], `${method} ${step}`);
    });
    assert.deepEqual(brewStepProblems(firstStepOf(method)), [], method);
  }
});

test('the brew step request refuses an unknown field, an unknown step id for the method, an index out of range and a typed string', () => {
  // An unknown field (and the names that would carry a person, a bean or a picture).
  for (const extra of [{ user_id: 'u' }, { bean_id: '01HZX3Q5N7M2K8R4T6V9W0ABCD' }, { picture: 'abc' }, { name: 'My bag' }, { note: 'hi' }, { grinder: 'comandante' }, { change_ids: ['grind_finer'] }]) {
    assert.notDeepEqual(validate('CoachBrewStepRequest', { ...brewRequest, ...extra }), [], JSON.stringify(extra));
  }
  // An unknown step id for the method: a step of another method, an id nobody has, a typed string.
  assert.ok(!stepIds('v60').includes('fill_beans'));
  assert.ok(stepIds('fully_automatic').includes('fill_beans'));
  assert.notDeepEqual(brewStepProblems({ ...brewRequest, step: 'fill_beans' }), []);
  assert.notDeepEqual(brewStepProblems({ ...brewRequest, step: 'no_such_step' }), []);
  assert.notDeepEqual(brewStepProblems({ ...brewRequest, method: 'no_such_method' }), []);
  // The index and the count out of range.
  for (const bad of [
    { step_index: -1 }, { step_index: 12 }, { step_total: 0 }, { step_total: 13 }, { step_index: 1.5 }, { step_index: 99, step_total: 99 },
    { elapsed_seconds: -1 }, { elapsed_seconds: 7201 }, { elapsed_seconds: 1.5 },
  ]) {
    assert.notDeepEqual(brewStepProblems({ ...brewRequest, ...bad }), [], JSON.stringify(bad));
  }
  assert.notDeepEqual(brewStepProblems({ ...brewRequest, step_index: 7, step_total: 7 }), []);
  assert.notDeepEqual(brewStepProblems({ ...brewRequest, brew_session: undefined }), [], 'a session starts at step 0');
  // A typed string where an id belongs: not an id of any list, not a pattern match, too long.
  for (const bad of [
    { step: 'Pour slowly, please!' }, { step: 'x'.repeat(41) }, { step: '' }, { step: 'Bloom' }, { language: 'fr' }, { language: 'Please be kind' },
    { method: 'my favourite' }, { brew_session: 'my brew' }, { brew_session: '01hzx3q5n7m2k8r4t6v9w0abcd' }, { brew_session: '' },
    { dose_dg: '15 g' }, { water_g: 'some' }, { machine_strength: 'very strong' }, { machine_amount: 'a bit' },
  ]) {
    assert.notDeepEqual(validate('CoachBrewStepRequest', { ...brewRequest, ...bad }), [], JSON.stringify(bad));
  }
  // The recipe numbers keep the ranges of the dial-in request.
  for (const bad of [{ dose_dg: 49 }, { dose_dg: 1001 }, { water_g: 9 }, { water_g: 1501 }, { water_temp_c: 79 }, { water_temp_c: 101 }, { grind_normalised: 0.5 }, { grind_normalised: 10.5 }, { grind_normalised: 5.25 }, { brew_time_s: 0 }, { brew_time_s: 172801 }]) {
    assert.notDeepEqual(validate('CoachBrewStepRequest', { ...brewRequest, ...bad }), [], JSON.stringify(bad));
  }
  for (const key of ['vocabulary_version', 'language', 'method', 'step', 'step_index', 'step_total', 'elapsed_seconds']) {
    assert.notDeepEqual(validate('CoachBrewStepRequest', { ...brewRequest, [key]: undefined }), [], key);
  }
});

test('the brew step answer: the fixed form, text read only and at most 600 characters, absent for not_coffee, a session and the steps left', () => {
  assert.equal(app.components.schemas.CoachBrewStep.additionalProperties, false);
  assert.deepEqual(validate('CoachBrewStep', brewAnswer), []);
  assert.deepEqual(validate('CoachBrewStep', { ...brewAnswer, topic: 'not_coffee', text: undefined }), []);
  assert.deepEqual(validate('CoachBrewStep', { ...brewAnswer, text: 'x'.repeat(600) }), []);
  for (const bad of [
    { text: 'x'.repeat(601) }, { text: '' }, { topic: 'health' }, { steps_left: -1 }, { steps_left: 13 }, { steps_left: 1.5 }, { brew_session: 'x' },
    { brew_session: undefined }, { steps_left: undefined }, { language: 'fr' }, { credits_left_this_month: 501 }, { credits_allowance_this_month: 100 },
    { extra: 1 }, { change_ids: ['grind_finer'] },
  ]) {
    assert.notDeepEqual(validate('CoachBrewStep', { ...brewAnswer, ...bad }), [], JSON.stringify(bad));
  }
});

test('brew_cap_reached is one closed code, answered with a body, and the register names CoachBrewStep.text', () => {
  assert.deepEqual(validate('CoachError', { code: 'brew_cap_reached' }), []);
  assert.notDeepEqual(validate('CoachError', { code: 'brew_cap' }), []);
  assert.equal(API_ENUMS.coach_error_code.at(-1), 'brew_cap_reached');
  const register = JSON.parse(readFileSync(join(CONTRACTS_DIR, 'free-text-exceptions.json'), 'utf8'));
  const entry = register.entries.find((e) => e.id === 'coach_answer_text');
  assert.match(entry.subject, /CoachBrewStep\.text/);
  assert.deepEqual(entry.contract_paths.filter((p) => p.contract === 'openapi').map((p) => p.pointer), ['#/components/schemas/CoachAnswerText']);
});

test('the marker lint also holds for the brew step: another reference, a request that reaches the text, another route, a required text', () => {
  assertProblem(checkCoachText(broken((d) => { d.components.schemas.CoachBrewStepRequest.properties.question = { $ref: '#/components/schemas/CoachAnswerText' }; })), 'is referenced only by');
  assertProblem(checkCoachText(broken((d) => {
    d.paths['/coach/brew_steps'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/CoachBrewStep' };
  })), 'a request reaches CoachAnswerText');
  assertProblem(checkCoachText(broken((d) => { d.paths['/shelf'].get.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/CoachBrewStep' }; })), 'only POST /coach/explanations');
  assertProblem(checkCoachText(broken((d) => { d.components.schemas.CoachBrewStep.required.push('text'); })), 'must stay optional');
  assertProblem(checkOpenApi(broken((d) => { d.components.schemas.CoachBrewStepRequest.properties.question = { type: 'string', maxLength: 600 }; }), context), 'string');
});
