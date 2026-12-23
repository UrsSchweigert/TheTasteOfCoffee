// The paid-tier marker x-cupmark-entitlement (M19-T17, openapi.yaml 0.38.0): the operations whose handler
// requires the paid tier, and the lint that accepts only the value `paid`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEntitlementMarker, checkOpenApi, loadOpenApi, loadVocabularyContext } from '../lib/openapi.mjs';

const app = loadOpenApi();
const context = loadVocabularyContext();
const broken = (mutate) => {
  const copy = structuredClone(app);
  mutate(copy);
  return copy;
};

// Handler each id comes from (backend/src): requirePaid or isPaid.
const PAID = {
  getBeanCommunity: 'api/community.ts (requirePaid; a free user who rated a brew of the bean is let through)',
  getBeanTopRecipes: 'api/top-recipes.ts',
  listRankings: 'api/rankings.ts',
  putCatalogueCoffeeLookResult: 'api/look-result.ts',
  getCatalogueDaily: 'api/router.ts',
  listRoasterCountries: 'api/router.ts (after the CoffeeDB switch; api/coffeedb-gate.ts)',
  listRoasters: 'api/router.ts (after the CoffeeDB switch)',
  listRoasterCoffees: 'api/router.ts (after the CoffeeDB switch)',
  getCatalogueCoffee: 'api/router.ts (after the CoffeeDB switch)',
  getCataloguePicture: 'api/router.ts (after the pictures switch)',
  postCoachExplanation: 'coach/api.ts',
  postCoachShopExplanation: 'coach/api.ts',
  postCoachBrewStep: 'coach/api.ts',
  getCoachStatus: 'coach/api.ts',
  getEditorialList: 'lists (a non-free list only; the free list is open to everyone)',
};

test('the marked operations are exactly the paid ones', () => {
  const marked = [];
  for (const item of Object.values(app.paths)) {
    for (const op of Object.values(item)) {
      if (op?.['x-cupmark-entitlement'] !== undefined) marked.push(op.operationId);
    }
  }
  assert.deepEqual(marked.sort(), Object.keys(PAID).sort());
  assert.deepEqual(checkOpenApi(app, context), []);
});

test('only the value paid is accepted', () => {
  assert.deepEqual(checkEntitlementMarker(app), []);
  for (const bad of ['free', 'Paid', true, '']) {
    const copy = broken((d) => { d.paths['/rankings'].get['x-cupmark-entitlement'] = bad; });
    assert.ok(checkEntitlementMarker(copy).some((p) => p.includes('must be one of paid')), String(bad));
    assert.ok(checkOpenApi(copy, context).some((p) => p.includes('x-cupmark-entitlement')));
  }
});

test('the marker is allowed on an operation only', () => {
  const copy = broken((d) => { d.components.schemas.Score['x-cupmark-entitlement'] = 'paid'; });
  assert.ok(checkEntitlementMarker(copy).some((p) => p.includes('operation only')));
});

test('the header describes the marker', () => {
  assert.match(app.info.description, /x-cupmark-entitlement: paid/);
  assert.match(app.info.description, /rated a brew of that bean/);
});

test('the marker on a path item is refused', () => {
  const copy = broken((d) => { d.paths['/rankings']['x-cupmark-entitlement'] = 'paid'; });
  assert.ok(checkEntitlementMarker(copy).some((p) => p.includes('path /rankings') && p.includes('operation only')));
});
