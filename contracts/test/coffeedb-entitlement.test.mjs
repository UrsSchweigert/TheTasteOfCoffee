// The CoffeeDB routes answer 403 entitlement_required for a caller without paid access (ADR 0093 points 1 to 3,
// ADR 0046 points 4 and 6; openapi.yaml 0.43.0). The answer has no body and no request field is added.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadOpenApi } from '../lib/openapi.mjs';

const app = loadOpenApi();
const HTTP = ['get', 'put', 'post', 'patch', 'delete'];

const operations = () => {
  const out = [];
  for (const [route, item] of Object.entries(app.paths)) {
    for (const method of HTTP) if (item[method]) out.push({ route, method, op: item[method] });
  }
  return out;
};

// The CoffeeDB routes of ADR 0093 point 1 (createBean only for a body with catalogue_coffee_id).
const COFFEEDB = {
  listRoasterCountries: 'GET /roaster_countries',
  listRoasters: 'GET /roasters',
  listRoasterCoffees: 'GET /roasters/{roaster_id}/coffees',
  getCatalogueCoffee: 'GET /catalogue_coffees/{catalogue_coffee_id}',
  getCatalogueDaily: 'GET /catalogue_daily',
  getCataloguePicture: 'GET /catalogue_pictures/{image_id}',
  createBean: 'POST /beans',
};

// Every operation that has a 403 at all: the CoffeeDB ones above and the routes that had one before 0.43.0.
const OTHER_403 = [
  'getBeanCommunity', 'getBeanTopRecipes', 'listRankings', 'putCatalogueCoffeeLookResult', 'putContributorConsent',
  'createContribution', 'createContributionPhotoUpload', 'postCoachExplanation', 'postCoachShopExplanation', 'postCoachBrewStep', 'getCoachStatus', 'putProfile',
  'getEditorialList',
  // ADR 0120 (0.58.0): the consent refusal, see consent-refusal.test.mjs.
  'completeLabelPhoto',
  'createBrew',
  'createLabelPhotoUpload',
  'createShelfEntry',
  'getShelfCommunity',
  'replaceBrew',
  'replaceShelfEntry',
];

test('every CoffeeDB route has the 403 and no other route gains one', () => {
  const with403 = operations().filter(({ op }) => op.responses?.['403'] !== undefined).map(({ op }) => op.operationId);
  assert.deepEqual(with403.sort(), [...Object.keys(COFFEEDB), ...OTHER_403].sort());
  for (const { route, method, op } of operations()) {
    if (COFFEEDB[op.operationId] === undefined) continue;
    assert.equal(`${method.toUpperCase()} ${route}`, COFFEEDB[op.operationId]);
  }
});

test('the 403 of the GET routes is the shared EntitlementRequired response, which has no body', () => {
  for (const { op } of operations()) {
    if (COFFEEDB[op.operationId] === undefined || op.operationId === 'createBean') continue;
    assert.deepEqual(op.responses['403'], { $ref: '#/components/responses/EntitlementRequired' }, op.operationId);
  }
  assert.equal(app.components.responses.EntitlementRequired.content, undefined);
  const own = operations().find(({ op }) => op.operationId === 'createBean').op.responses['403'];
  // Since 0.58.0 the one body of that 403 is the consent refusal (ADR 0120); entitlement_required has none.
  assert.equal(own.content['application/json'].schema.$ref, '#/components/schemas/ConsentError');
});

test('each CoffeeDB description states the order: token, switch, entitlement, lookup', () => {
  for (const { op } of operations()) {
    if (COFFEEDB[op.operationId] === undefined) continue;
    const text = op.description.replace(/\s+/g, ' ');
    assert.match(text, /token.*then the (CoffeeDB )?switch(es)?.*then the entitlement.*then the (cache|lookup)/, op.operationId);
  }
});

test('createBean says the 403 is only for a body with catalogue_coffee_id; getBean says what a free caller gets', () => {
  const find = (id) => operations().find(({ op }) => op.operationId === id).op;
  assert.match(find('createBean').description, /only\s+when the\s+body holds catalogue_coffee_id/);
  assert.equal(find('getBean').responses['403'], undefined);
  assert.match(find('getBean').description.replace(/\s+/g, ' '), /without paid access.*only.*no roaster/);
});

test('Bean keeps its roaster, catalogue_coffee and curated optional, and no field was removed', () => {
  const bean = app.components.schemas.Bean;
  for (const name of ['roaster', 'catalogue_coffee', 'curated']) {
    assert.ok(bean.properties[name], name);
    assert.ok(!bean.required.includes(name), name);
  }
});

test('EntitlementRequired names the CoffeeDB routes beside the community routes', () => {
  const text = app.components.responses.EntitlementRequired.description.replace(/\s+/g, ' ');
  assert.match(text, /community route/);
  for (const route of ['/roaster_countries', '/roasters', '/roasters/{roaster_id}/coffees', '/catalogue_coffees/{catalogue_coffee_id}',
    '/catalogue_daily', '/catalogue_pictures/{image_id}', 'POST /beans']) assert.ok(text.includes(route), route);
});

test('the version is 0.43.0 or later and createBean has no new request field', () => {
  const [major, minor] = app.info.version.split('.').map(Number);
  assert.ok(major > 0 || minor >= 43, app.info.version);
  assert.deepEqual(Object.keys(app.components.schemas.BeanCreate.properties).sort(),
    ['attributes', 'barcode', 'catalogue_coffee_id', 'open_food_facts_confirmed', 'vocabulary_version']);
});
