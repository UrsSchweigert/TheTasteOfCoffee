// GET /shelf_community (M4-T46, ADR 0098, openapi.yaml 0.37.0): the headline community numbers of the
// beans on the caller's own shelf. No parameters, the user from the token, 5 raters per part, no free text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { API_ENUMS, checkOpenApi, compileComponentSchemas, findAggregateCounters, findIdentityFields, lintSchemas, loadOpenApi, loadVocabularyContext } from '../lib/openapi.mjs';

const app = loadOpenApi();
const context = loadVocabularyContext();
const ajv = compileComponentSchemas(app);
const schemas = app.components.schemas;
const BEAN = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const broken = (mutate) => {
  const copy = structuredClone(app);
  mutate(copy);
  return copy;
};

test('0.37.0 or later: the whole contract lints clean, the aggregate-counter and identity lints pass', () => {
  assert.ok(app.info.version === '0.37.0' || app.info.version > '0.37.0', app.info.version);
  assert.deepEqual(checkOpenApi(app, context), []);
  assert.deepEqual(lintSchemas(app), []);
  assert.deepEqual(findAggregateCounters(app), []);
  assert.deepEqual(findIdentityFields(app), []);
});

test('the route: no parameters, no body, 200 / 401 / 429, and since 0.58.0 the 403 and 503 of ADR 0120, Cache-Control private, no-store', () => {
  const op = app.paths['/shelf_community'].get;
  assert.equal(op.operationId, 'getShelfCommunity');
  assert.equal(op.parameters, undefined);
  assert.equal(op.requestBody, undefined);
  assert.deepEqual(Object.keys(op.responses), ['200', '401', '403', '429', '503']);
  assert.equal(op.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/ShelfCommunity');
  assert.deepEqual(op.responses['200'].headers, { 'Cache-Control': { $ref: '#/components/headers/NoStore' } });
  assert.equal(app.paths['/shelf_community'].parameters, undefined);
  assert.deepEqual(Object.keys(app.paths['/shelf_community']), ['get']);
  for (const phrase of [/never 403/i, /at most 50/, /token's subject/, /locked/, /private, no-store/, /5 distinct raters/]) {
    assert.match(op.description, phrase);
  }
  const header = app.components.headers.NoStore;
  assert.ok(new RegExp(header.schema.pattern).test('private, no-store'));
  assert.ok(new RegExp(header.schema.pattern).test('no-store'));
  assert.ok(!new RegExp(header.schema.pattern).test('public'));
});

test('the status list is closed and bound as x-api-enum shelf_community_status', () => {
  assert.deepEqual(schemas.ShelfCommunityStatus.enum, ['ok', 'overall_only', 'not_enough_ratings', 'not_available', 'locked']);
  assert.deepEqual(schemas.ShelfCommunityStatus.enum, API_ENUMS.shelf_community_status);
  assert.equal(schemas.ShelfCommunityStatus['x-api-enum'], 'shelf_community_status');
  const copy = broken((d) => { d.components.schemas.ShelfCommunityStatus.enum.push('maybe'); });
  assert.ok(checkOpenApi(copy, context).some((p) => p.includes('enum differs from x-api-enum shelf_community_status')));
});

test('ShelfCommunity: at most 50 items, no extra field, the item holds ids, numbers, booleans and notes only', () => {
  assert.deepEqual(schemas.ShelfCommunity.required, ['items']);
  assert.equal(schemas.ShelfCommunity.properties.items.maxItems, 50);
  assert.equal(schemas.ShelfCommunity.additionalProperties, false);
  assert.deepEqual(schemas.ShelfCommunityItem.required, ['bean_id', 'status']);
  assert.deepEqual(Object.keys(schemas.ShelfCommunityItem.properties), ['bean_id', 'status', 'verified', 'overall', 'raters', 'buy_again_share', 'flavour_notes']);
  assert.equal(schemas.ShelfCommunityItem.properties.raters.$ref, '#/components/schemas/RaterTotal');
  assert.equal(schemas.ShelfCommunityItem.properties.flavour_notes.maxItems, 3);
  assert.equal(schemas.ShelfCommunityItem.properties.flavour_notes.uniqueItems, true);
  assert.equal(schemas.ShelfCommunityItem.properties.flavour_notes.items.$ref, '#/components/schemas/FlavourNote');
});

test('ShelfCommunity values: valid answers pass, a count under 3, a 4th note, 51 items, an extra field or a user id fail', () => {
  const ok = { bean_id: BEAN, status: 'ok', verified: true, overall: 4.2, raters: 23, buy_again_share: 0.8, flavour_notes: ['berry', 'cherry', 'plum'] };
  assert.deepEqual(ajv('ShelfCommunity', { items: [] }), []);
  assert.deepEqual(ajv('ShelfCommunity', { items: [ok] }), []);
  assert.deepEqual(ajv('ShelfCommunity', { items: [{ bean_id: BEAN, status: 'overall_only', verified: false, overall: 3.9, raters: 5 }] }), []);
  for (const status of ['not_enough_ratings', 'not_available', 'locked']) {
    assert.deepEqual(ajv('ShelfCommunity', { items: [{ bean_id: BEAN, status }] }), [], status);
  }
  const bad = [
    { items: [{ ...ok, raters: 2 }] },
    { items: [{ ...ok, raters: 0 }] },
    { items: [{ ...ok, overall: 5.1 }] },
    { items: [{ ...ok, flavour_notes: ['berry', 'cherry', 'plum', 'peach'] }] },
    { items: [{ ...ok, flavour_notes: ['berry', 'berry'] }] },
    { items: [{ ...ok, flavour_notes: ['not_a_note'] }] },
    { items: [{ ...ok, status: 'forbidden' }] },
    { items: [{ ...ok, user_id: BEAN }] },
    { items: [{ ...ok, cups: 40 }] },
    { items: [{ bean_id: 'not an id', status: 'locked' }] },
    { items: [{ status: 'locked' }] },
    { items: Array.from({ length: 51 }, () => ({ bean_id: BEAN, status: 'locked' })) },
    { items: [], extra: 1 },
  ];
  for (const body of bad) assert.notDeepEqual(ajv('ShelfCommunity', body), [], JSON.stringify(body).slice(0, 80));
  assert.deepEqual(ajv('ShelfCommunity', { items: Array.from({ length: 50 }, () => ({ bean_id: BEAN, status: 'locked' })) }), []);
});

test('RankingItem gains an optional raters (RaterTotal, 5 or more) and nothing else', () => {
  assert.deepEqual(schemas.RankingItem.required, ['bean_id', 'overall']);
  assert.deepEqual(Object.keys(schemas.RankingItem.properties), ['bean_id', 'overall', 'raters']);
  assert.equal(schemas.RankingItem.properties.raters.$ref, '#/components/schemas/RaterTotal');
  assert.equal(schemas.RaterTotal.minimum, 5);
  assert.deepEqual(ajv('RankingItem', { bean_id: BEAN, overall: 4.2 }), []);
  assert.deepEqual(ajv('RankingItem', { bean_id: BEAN, overall: 4.2, raters: 5 }), []);
  assert.notDeepEqual(ajv('RankingItem', { bean_id: BEAN, overall: 4.2, raters: 4 }), []);
});

test('the lints still catch a break: a count field or a user parameter on the new route fails', () => {
  assert.ok(findAggregateCounters(broken((d) => { d.components.schemas.ShelfCommunityItem.properties.cup_count = { type: 'integer', minimum: 0, maximum: 1 }; })).length > 0);
  assert.ok(findIdentityFields(broken((d) => { d.paths['/shelf_community'].get.parameters = [{ name: 'user_id', in: 'query', required: false, schema: { type: 'string', pattern: '^[0-9A-Z]{26}$', maxLength: 26 } }]; })).length > 0);
});
