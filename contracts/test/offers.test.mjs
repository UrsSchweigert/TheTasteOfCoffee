// Offers (M12-T5, ADR 0081, ADR 0084, ADR 0093; openapi.yaml 0.48.0, vocabulary v8): the offer lists of v8, the two read
// routes, the counted redirect, the coupon code as response-only operator text, and the register entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  OPERATOR_TEXT, UNAUTHENTICATED_ROUTES, checkOpenApi, checkOperatorText, compileComponentSchemas, findRequestFreeText, forEachSchema,
  loadOpenApi, loadVocabularyContext, lintSchemas, AWIN_BAG_TEXT, AWIN_TEXT, checkAwinText,
} from '../lib/openapi.mjs';
import { checkFreeTextRegister, loadRegister } from '../lib/free-text-register.mjs';
import { ADMIN_ENUMS, checkAdminAwinText, loadAdminOpenApi } from '../lib/admin.mjs';
import { checkI18n, collectIds, listVersions, loadI18n, loadVocabulary, mergeIdLists, validateVocabulary, loadSchemas, VOCABULARY_DIR } from '../lib/vocabulary.mjs';
import { checkLock } from '../lib/lock.mjs';
import { join } from 'node:path';

const app = loadOpenApi();
const admin = loadAdminOpenApi();
const context = loadVocabularyContext();
const validate = compileComponentSchemas(app);
const clone = (v) => structuredClone(v);
const broken = (mutate) => {
  const copy = clone(app);
  mutate(copy);
  return copy;
};
const assertProblem = (problems, fragment) =>
  assert.ok(problems.some((p) => p.includes(fragment)), `expected a problem containing "${fragment}", got:\n${problems.join('\n') || '(none)'}`);
const schemas = (doc = app) => doc.components.schemas;
const PLACEMENT = 'pl_roaster_one';

// ---- vocabulary v8 ----

test('v1 to v7 are untouched: their lock files have the hashes they had when v8 was added', () => {
  const pinned = {
    1: 'e110976524e377780bfef758d810d3fc8b8378db469ae7622dcadbb06a9250c1',
    2: '65a5a5cfc9bc1c853de6564b3721f5677611e6f80657df9ef61b3b899201ef1c',
    3: '76407f96cd44b5de7e04de8bfc44730ff5c0bcc84d74ed2e1ec74230441f9ef9',
    4: '2c783d5bbd48479667af5f8a14d8dfb0eb8267286e4a65d5eb398775d01aaedb',
    5: '18f59ea697322c7aadb89d758f47f6017854962946add2784c1a2d01a0020767',
    6: '84bde31031b369f840286966dad3a62c4af5706ce89e545169651f47718381d4',
    7: '62f166464ed29d4907716f90bb27c089aaf498b224354da52c36dd0206865ec8',
  };
  for (const [version, hash] of Object.entries(pinned)) {
    const bytes = readFileSync(join(VOCABULARY_DIR, `v${version}.lock.json`));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hash, `v${version}.lock.json`);
    assert.deepEqual(checkLock(Number(version)), [], `v${version}`);
  }
  assert.deepEqual(listVersions().slice(0, 8), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('v8 is v7 plus offers.json, published and locked; nothing else changed', () => {
  const v7 = loadVocabulary(7);
  const v8 = loadVocabulary(8);
  for (const [name, file] of Object.entries(v8)) {
    assert.equal(file.version, 8, `${name}.json`);
    assert.equal(file.status, 'published', `${name}.json`);
    if (name === 'offers') continue;
    assert.deepEqual(file, { ...v7[name], version: 8 }, `${name}.json`);
  }
  assert.deepEqual(Object.keys(v8).sort(), [...Object.keys(v7), 'offers'].sort());
  assert.deepEqual(checkLock(8), []);
  assert.deepEqual(validateVocabulary(v8, loadSchemas(), 8), []);
});

test('offers.json exists from v8 on and in no earlier version', () => {
  for (const version of listVersions()) assert.equal('offers' in loadVocabulary(version), version >= 8, `v${version}`);
  const early = clone(loadVocabulary(7));
  early.offers = { ...clone(loadVocabulary(8).offers), version: 7 };
  assert.deepEqual(validateVocabulary(early, loadSchemas(), 7), ['offers.json: does not exist before version 8']);
});

test('the three offer lists of v8 are the ids of ADR 0081 and ADR 0093, in order', () => {
  const { offers } = loadVocabulary(8);
  assert.deepEqual(offers.offer_kinds.map((e) => e.id), ['coupon_code', 'partner_link', 'own_shop_link']);
  assert.deepEqual(offers.offer_discounts.map((e) => e.id), ['pct_5', 'pct_10', 'pct_15', 'pct_20']);
  assert.deepEqual(offers.offer_sources.map((e) => e.id), ['operator_curated', 'coffeedb']);
});

test('every offer id has a label in en and de, and a missing one fails', () => {
  const lists = mergeIdLists(listVersions().map((version) => collectIds(loadVocabulary(version)).lists));
  const i18n = loadI18n();
  for (const language of ['en', 'de']) {
    assert.deepEqual(checkI18n(language, i18n[language], lists), [], language);
    for (const name of ['offer_kinds', 'offer_discounts', 'offer_sources']) {
      assert.deepEqual(Object.keys(i18n[language].labels[name]), lists[name], `${language} ${name}`);
    }
  }
  const de = clone(i18n.de);
  delete de.labels.offer_kinds.own_shop_link;
  assert.deepEqual(checkI18n('de', de, lists), ['de: missing label offer_kinds.own_shop_link']);
});

test('the API binds the three lists and allows version 8', () => {
  const s = schemas();
  assert.equal(s.VocabularyVersion.maximum, 8);
  assert.equal(schemas(admin).VocabularyVersion.maximum, 8);
  assert.deepEqual(s.OfferKind.enum, ['coupon_code', 'partner_link', 'own_shop_link']);
  assert.equal(s.OfferKind['x-vocabulary'], 'offer_kinds');
  assert.deepEqual(s.OfferDiscount.enum, ['pct_5', 'pct_10', 'pct_15', 'pct_20']);
  assert.equal(s.OfferDiscount['x-vocabulary'], 'offer_discounts');
  assert.deepEqual(s.OfferSource.enum, ['operator_curated', 'coffeedb']);
  assert.equal(s.OfferSource['x-vocabulary'], 'offer_sources');
});

// ---- the routes ----

test('GET /offers/status and GET /beans/{bean_id}/offers are token routes, free, with no input but the bean id', () => {
  const status = app.paths['/offers/status'].get;
  assert.equal(status.operationId, 'getOffersStatus');
  assert.equal(status.security, undefined, 'bearer token by default');
  assert.equal(status.parameters, undefined);
  assert.equal(status.requestBody, undefined);
  assert.equal(status['x-cupmark-entitlement'], undefined, 'free');
  assert.deepEqual(Object.keys(status.responses).sort(), ['200', '401', '429']);
  assert.equal(status.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/OffersStatus');

  const offers = app.paths['/beans/{bean_id}/offers'].get;
  assert.equal(offers.operationId, 'getBeanOffers');
  assert.equal(offers.security, undefined);
  assert.equal(offers['x-cupmark-entitlement'], undefined, 'free');
  assert.deepEqual(offers.parameters, [{ $ref: '#/components/parameters/BeanIdPath' }]);
  assert.equal(offers.requestBody, undefined);
  assert.deepEqual(Object.keys(offers.responses).sort(), ['200', '400', '401', '404', '429']);
  assert.equal(offers.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/BeanOffers');
});

test('OffersStatus is exactly { available, deals_available }, two booleans, nothing else', () => {
  const s = schemas().OffersStatus;
  assert.deepEqual(Object.keys(s.properties), ['available', 'deals_available']);
  assert.deepEqual(s.required, ['available', 'deals_available']);
  assert.equal(s.properties.available.type, 'boolean');
  assert.equal(s.properties.deals_available.type, 'boolean');
  assert.equal(s.additionalProperties, false);
  assert.deepEqual(validate('OffersStatus', { available: true, deals_available: false }), []);
  assert.notDeepEqual(validate('OffersStatus', { available: true, deals_available: true, count: 2 }), []);
  assert.notDeepEqual(validate('OffersStatus', {}), []);
});

test('an offer: placement id, kind, optional discount, source and, for the operator code, the code; at most one offer', () => {
  const offer = { placement_id: PLACEMENT, offer_kind: 'coupon_code', discount: 'pct_10', source: 'operator_curated', code: 'MOKIVA10' };
  assert.deepEqual(validate('Offer', offer), []);
  assert.deepEqual(validate('Offer', { placement_id: PLACEMENT, offer_kind: 'own_shop_link', source: 'operator_curated' }), []);
  assert.deepEqual(schemas().Offer.required, ['placement_id', 'offer_kind', 'source']);
  assert.equal(schemas().Offer.properties.placement_id.$ref, '#/components/schemas/PlacementId');
  assert.notDeepEqual(validate('Offer', { ...offer, offer_kind: 'amazon' }), []);
  assert.notDeepEqual(validate('Offer', { ...offer, discount: 'pct_50' }), []);
  assert.notDeepEqual(validate('Offer', { ...offer, source: 'shop' }), []);
  assert.notDeepEqual(validate('Offer', { ...offer, placement_id: 'ABC' }), []);
  assert.notDeepEqual(validate('Offer', { ...offer, url: 'https://shop.example/x' }), []);
  assert.deepEqual(validate('BeanOffers', { offers: [] }), []);
  assert.deepEqual(validate('BeanOffers', { offers: [offer] }), []);
  assert.notDeepEqual(validate('BeanOffers', { offers: [offer, offer] }), [], 'at most one');
  assert.notDeepEqual(validate('BeanOffers', {}), []);
});

test('the offers answer has no aggregate, count, price, ranking, link, target, shop or user field', () => {
  const seen = new Set();
  const names = [];
  const walk = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    const schema = schemas()[name];
    for (const [prop, child] of Object.entries(schema.properties ?? {})) {
      names.push(prop);
      if (child.$ref) walk(child.$ref.split('/').pop());
      if (child.items?.$ref) walk(child.items.$ref.split('/').pop());
    }
  };
  for (const root of ['OffersStatus', 'BeanOffers']) walk(root);
  assert.deepEqual([...seen].sort(), ['BeanOffers', 'Offer', 'OfferCode', 'OfferDiscount', 'OfferKind', 'OfferSource', 'OffersStatus', 'PlacementId'].sort());
  assert.deepEqual(names.sort(), ['available', 'code', 'deals_available', 'discount', 'offer_kind', 'offers', 'placement_id', 'source']);
  for (const name of names) {
    assert.doesNotMatch(name, /(^|_)(count|sum|price|cost|rank|ranking|score|rating|raters|url|link|target|href|shop|user|owner|device)(_|$)/, name);
  }
});

test('the offers routes and schemas are no paid route and read no aggregate', () => {
  const text = JSON.stringify([app.paths['/offers/status'], app.paths['/beans/{bean_id}/offers']]);
  assert.doesNotMatch(text, /Community|Ranking|entitlement_required|EntitlementRequired/);
});

test('GET /go/{placement_id}: no token, one path parameter, 302 with Location and Cache-Control only, 404 and 429, no body', () => {
  const go = app.paths['/go/{placement_id}'].get;
  assert.equal(go.operationId, 'goToPlacement');
  assert.deepEqual(go.security, []);
  assert.deepEqual(go.parameters, [{ $ref: '#/components/parameters/PlacementIdPath' }]);
  assert.equal(app.components.parameters.PlacementIdPath.name, 'placement_id');
  assert.equal(app.components.parameters.PlacementIdPath.in, 'path');
  assert.equal(app.components.parameters.PlacementIdPath.schema.$ref, '#/components/schemas/PlacementId');
  assert.equal(go.requestBody, undefined);
  assert.deepEqual(Object.keys(go.responses).sort(), ['302', '404', '429']);
  assert.deepEqual(Object.keys(go.responses['302'].headers).sort(), ['Cache-Control', 'Location']);
  assert.equal(go.responses['302'].headers['Cache-Control'].$ref, '#/components/headers/NoStore');
  assert.equal(go.responses['302'].headers.Location.$ref, '#/components/headers/RedirectLocation');
  for (const [code, response] of Object.entries(go.responses)) assert.equal(response.content, undefined, `${code} has no body`);
  assert.equal(Object.keys(go.responses['302'].headers).some((name) => /^set-cookie$/i.test(name)), false);
});

test('GET /go has no parameter, segment or field named like a user, device or token, and the path has no other operation', () => {
  const item = app.paths['/go/{placement_id}'];
  assert.deepEqual(Object.keys(item), ['get']);
  const withoutText = JSON.stringify(item, (key, value) => (key === 'description' || key === 'summary' ? undefined : value));
  assert.doesNotMatch(withoutText, /user|device|token|owner|subject|"sub"|\buid\b|session|cookie/i);
  assert.deepEqual(UNAUTHENTICATED_ROUTES.filter((r) => r.kind === 'redirect').map((r) => `${r.method} ${r.route}`), ['get /go/{placement_id}']);
});

test('the redirect target is never a schema: only the Location header holds an address, and it is the https pattern', () => {
  const header = app.components.headers.RedirectLocation;
  assert.equal(header.required, true);
  assert.match(header.schema.pattern, /^\^https:\/\//);
  assert.equal(header.schema.maxLength, 508);
  assert.ok('https://shop.example/a?b=c'.match(new RegExp(header.schema.pattern)));
  assert.equal('http://shop.example/'.match(new RegExp(header.schema.pattern)), null);
  assert.equal(`https://${'a'.repeat(501)}`.match(new RegExp(header.schema.pattern)), null);
  assert.equal('https://shop.example/ x'.match(new RegExp(header.schema.pattern)), null, 'no blank, no control character');
  // No offer or placement schema holds an address, and none has an address-like property.
  for (const name of Object.keys(app.components.schemas).filter((n) => /Offer|Placement/.test(n))) {
    assert.doesNotMatch(JSON.stringify(app.components.schemas[name]), /https/, name);
  }
  for (const name of Object.keys(app.components.schemas).filter((n) => /Offer|Placement|Go/.test(n))) {
    for (const key of ['target', 'target_url', 'redirect', 'redirect_url', 'location', 'link', 'url']) {
      assert.equal(Object.hasOwn(app.components.schemas[name].properties ?? {}, key), false, `${name}.${key}`);
    }
  }
});

test('the lint holds for the redirect: it fails on a second header, a body, a query parameter, a request body or a token', () => {
  assert.deepEqual(checkOpenApi(app, context), []);
  const go = (d) => d.paths['/go/{placement_id}'].get;
  assertProblem(checkOpenApi(broken((d) => { go(d).responses['302'].headers['Set-Cookie'] = { schema: { type: 'string', maxLength: 10, pattern: '^[a-z]{1,10}$' } }; }), context), 'headers must be exactly Cache-Control, Location (no Set-Cookie)');
  assertProblem(checkOpenApi(broken((d) => { go(d).responses['404'].content = { 'application/json': { schema: { $ref: '#/components/schemas/OffersStatus' } } }; }), context), '404: the redirect route answers no body');
  assertProblem(checkOpenApi(broken((d) => { go(d).parameters.push({ name: 'x', in: 'query', schema: { type: 'string', enum: ['a'] } }); }), context), 'the redirect takes exactly the path parameter placement_id');
  assertProblem(checkOpenApi(broken((d) => { delete go(d).security; }), context), 'must declare security: []');
  assertProblem(checkOpenApi(broken((d) => { go(d).requestBody = { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/OffersStatus' } } } }; }), context), 'takes no request body');
  assertProblem(checkOpenApi(broken((d) => { go(d).responses['200'] = { description: 'x' }; }), context), 'the unauthenticated route returns 302, 404 and 429 only');
  assertProblem(checkOpenApi(broken((d) => { d.paths['/go/{placement_id}'].post = { operationId: 'postGo', responses: { 204: { description: 'x' } } }; }), context), '/go/{placement_id} has GET only');
  assertProblem(checkOpenApi(broken((d) => { d.paths['/other'] = { get: { ...clone(go(d)), operationId: 'other' } }; }), context), 'overrides security');
});

// ---- the coupon code: response-only operator text ----

test('OfferCode: 4 to 20 upper-case letters and digits, readOnly, marked x-free-text-from: operator', () => {
  const code = schemas().OfferCode;
  assert.deepEqual({ ...code, description: undefined }, {
    description: undefined, type: 'string', pattern: '^[A-Z0-9]{4,20}$', minLength: 4, maxLength: 20, readOnly: true, 'x-free-text-from': 'operator',
  });
  for (const good of ['MOKIVA10', 'ABCD', 'A1B2C3D4E5F6G7H8J9K0']) assert.deepEqual(validate('OfferCode', good), [], good);
  for (const bad of ['ABC', 'A'.repeat(21), 'mokiva10', 'MOKIVA 10', 'MOKIVA-10', 'MOKIVA10\n', '', 'ÄBCD']) assert.notDeepEqual(validate('OfferCode', bad), [], JSON.stringify(bad));
  assert.deepEqual(OPERATOR_TEXT.map((f) => f.schema), ['OfferCode', 'ListTitle', 'ListBlurb']);
  assert.deepEqual(checkOperatorText(app), []);
});

test('the marker operator sits on OfferCode only and the lint fails on a wrong pattern, limit or place', () => {
  assertProblem(checkOperatorText(broken((d) => { schemas(d).OfferCode.pattern = '^[A-Z0-9]{3,20}$'; })), 'pattern must be');
  assertProblem(checkOperatorText(broken((d) => { schemas(d).OfferCode.maxLength = 30; })), 'maxLength must be 20');
  assertProblem(checkOperatorText(broken((d) => { delete schemas(d).OfferCode.readOnly; })), 'readOnly must be true');
  assertProblem(checkOperatorText(broken((d) => { delete schemas(d).OfferCode['x-free-text-from']; })), 'x-free-text-from must be "operator"');
  assertProblem(checkOperatorText(broken((d) => { schemas(d).OfferCode.enum = ['AAAA']; })), 'takes no enum');
  assertProblem(checkOperatorText(broken((d) => {
    schemas(d).Other = { type: 'string', minLength: 1, maxLength: 20, readOnly: true, 'x-free-text-from': 'operator' };
  })), 'is allowed only on #/components/schemas/OfferCode');
  // The generic lint refuses a pattern on any other response-only text, and a code that is not exactly the pinned one.
  assertProblem(lintSchemas(broken((d) => { schemas(d).OfferCode.pattern = '^[A-Z0-9]{3,20}$'; })), 'is only for a string without enum, pattern, format or contentMediaType');
  assertProblem(lintSchemas(broken((d) => { schemas(d).OfferCode.maxLength = 21; })), 'free text needs a maxLength from 1 to 20');
  assertProblem(lintSchemas(broken((d) => { schemas(d).Other = { type: 'string', pattern: '^[A-Z]{4}$', minLength: 4, maxLength: 4, readOnly: true, 'x-free-text-from': 'operator' }; })), 'is only for a string without enum, pattern, format or contentMediaType');
});

test('no request reaches the code: a body, a parameter or a response header that takes it fails', () => {
  assert.deepEqual(findRequestFreeText(app), []);
  const viaBody = broken((d) => { schemas(d).FeedbackRequest.properties.code = { $ref: '#/components/schemas/OfferCode' }; });
  assertProblem(findRequestFreeText(viaBody), 'free text from operator is reachable from');
  const viaParameter = broken((d) => { d.components.parameters.CodeQuery = { name: 'code', in: 'query', required: false, schema: { $ref: '#/components/schemas/OfferCode' } }; });
  assertProblem(findRequestFreeText(viaParameter), 'free text from operator is reachable from');
});

test('the operator code is in the offer answer only; the deal has Awin\'s own code schema', () => {
  const holders = Object.entries(schemas()).filter(([, s]) => JSON.stringify(s.properties ?? {}).includes('/OfferCode')).map(([name]) => name);
  assert.deepEqual(holders, ['Offer']);
  const found = [];
  forEachSchema(app, (schema, path) => { if (schema?.['x-free-text-from'] === 'operator') found.push(path.join('/')); });
  assert.deepEqual([...new Set(found)], ['OfferCode', 'ListTitle', 'ListBlurb'].map((n) => `#/components/schemas/${n}`));
});

test('the register lists the code under the fourth exception, in the contract', () => {
  const register = loadRegister();
  const entry = register.entries.find((e) => e.id === 'operator_text_offers');
  assert.equal(entry.exception_number, 4);
  assert.equal(entry.direction, 'response');
  assert.equal(entry.status, 'in_contract');
  assert.deepEqual(entry.adrs, ['0084', '0081']);
  assert.deepEqual(entry.contract_paths, [{ contract: 'openapi', pointer: '#/components/schemas/OfferCode', max_length: 20 }]);
  assert.deepEqual(checkFreeTextRegister(register, { openapi: app, admin }), []);
  const gone = clone(register);
  gone.entries.find((e) => e.id === 'operator_text_offers').contract_paths = [];
  gone.entries.find((e) => e.id === 'operator_text_offers').status = 'planned';
  assertProblem(checkFreeTextRegister(gone, { openapi: app, admin }), 'free-text string is not in the register');
});

test('the README names 0.48.0, vocabulary v8, the three routes and the code', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  for (const needle of ['0.48.0', 'v8', 'offers.json', '/offers/status', '/beans/{bean_id}/offers', '/go/{placement_id}', 'OfferCode']) {
    assert.ok(readme.includes(needle), needle);
  }
});

// ---- Deals (M12-T51, ADR 0093; since M12-T77, ADR 0121, the deals of the Awin scan; openapi.yaml 0.59.0) ----

test('GET /deals: authenticated, no parameter and no body, one 200 of Deals, at most 50', () => {
  const op = app.paths['/deals'].get;
  assert.equal(op.operationId, 'listDeals');
  assert.equal(op.parameters, undefined);
  assert.equal(op.requestBody, undefined);
  assert.equal(op.security, undefined);
  assert.equal(op['x-cupmark-entitlement'], undefined);
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '401', '429']);
  assert.equal(op.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/Deals');
  assert.equal(schemas().Deals.properties.deals.maxItems, 50);
  assert.equal(schemas().Deals.properties.deals.items.$ref, '#/components/schemas/Deal');
});

test('Deal: the named fields only, no source and no discount, texts bounded 40, 120 and 500', () => {
  const deal = schemas().Deal;
  assert.deepEqual(Object.keys(deal.properties).sort(), ['bags', 'code', 'offer_kind', 'placement_id', 'shop_name', 'short_text', 'title', 'valid_until']);
  assert.deepEqual([...deal.required].sort(), ['offer_kind', 'placement_id', 'shop_name', 'short_text', 'title']);
  assert.equal(deal.additionalProperties, false);
  assert.equal(deal.properties.placement_id.$ref, '#/components/schemas/PlacementId');
  assert.equal(deal.properties.valid_until.$ref, '#/components/schemas/CalendarDate');
  const full = { placement_id: 'awin_123456', offer_kind: 'coupon_code', code: 'ABCD10', valid_until: '2027-01-31', shop_name: 'Shop', title: 'x'.repeat(120), short_text: 'x'.repeat(500) };
  assert.deepEqual(validate('Deal', full), []);
  for (const bad of [{ source: 'operator_curated' }, { discount: 'pct_10' }, { code: 'abcd' }, { title: 'x'.repeat(121) }, { short_text: 'x'.repeat(501) }, { shop_name: 'x'.repeat(41) }, { url: 'https://shop.example/' }]) {
    assert.notDeepEqual(validate('Deal', { ...full, ...bad }), [], JSON.stringify(bad));
  }
});

test('every deal string carries the marker awin, in both contracts, and the lint fails without it', () => {
  assert.deepEqual(AWIN_TEXT.map((f) => f.schema), ['DealShopName', 'DealTitle', 'DealShortText', 'AwinCode']);
  for (const doc of [app, admin]) {
    for (const { schema, maxLength } of AWIN_TEXT) {
      const node = schemas(doc)[schema];
      assert.deepEqual([node['x-free-text-from'], node.readOnly, node.maxLength], ['awin', true, maxLength], schema);
    }
  }
  // Every string a deal holds is one of the four, an enum, a date or the placement id.
  for (const [name, child] of Object.entries(schemas().Deal.properties)) {
    if (name === 'bags') continue; // The bag's own strings are pinned below.
    const ref = child.$ref.split('/').pop();
    const target = schemas()[ref];
    if (name === 'placement_id' || target.enum !== undefined || ref === 'CalendarDate') continue;
    assert.equal(target['x-free-text-from'], 'awin', name);
  }
  assert.deepEqual(checkAwinText(app, [...AWIN_TEXT, ...AWIN_BAG_TEXT]), []);
  assert.deepEqual(checkAdminAwinText(admin), []);
  for (const { schema } of AWIN_TEXT) {
    assertProblem(checkAwinText(broken((d) => { delete schemas(d)[schema]['x-free-text-from']; })), 'x-free-text-from must be "awin"');
  }
  assertProblem(checkAwinText(broken((d) => { schemas(d).DealTitle.maxLength = 130; })), 'maxLength must be 120');
  assertProblem(checkAwinText(broken((d) => { schemas(d).Other = { type: 'string', maxLength: 5, readOnly: true, 'x-free-text-from': 'awin' }; })), 'is allowed only on');
  assertProblem(findRequestFreeText(broken((d) => { schemas(d).FeedbackRequest.properties.code = { $ref: '#/components/schemas/AwinCode' }; })), 'free text from awin is reachable from');
});

test('a deal has no picture, CoffeeDB id, catalogue coffee id, bean, price, discount, count, aggregate, ranking, link or target field', () => {
  const seen = new Set();
  const names = [];
  const walk = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const [prop, child] of Object.entries(schemas()[name].properties ?? {})) {
      // The id of a bag's picture copy (ADR 0122) is the one picture field; a deal still has none of its own.
      if (!(name === 'DealBag' && prop === 'image_id')) names.push(prop);
      if (child.$ref) walk(child.$ref.split('/').pop());
      if (child.items?.$ref) walk(child.items.$ref.split('/').pop());
    }
  };
  walk('Deals');
  assert.deepEqual([...seen].sort(), ['AwinCode', 'Barcode', 'CalendarDate', 'Deal', 'DealBag', 'DealBrandName', 'DealProductName', 'DealShopName', 'DealShortText', 'DealTitle', 'Deals', 'Id', 'OfferKind', 'PlacementId']);
  for (const name of names) {
    assert.doesNotMatch(name, /(^|_)(count|sum|price|discount|source|cost|rank|ranking|score|rating|raters|url|link|target|href|picture|photo|image|bean|coffee|coffeedb|catalogue|roaster|user|owner|device)(_|$)/, name);
  }
});

// ---- The bags of a deal (ADR 0122; openapi.yaml 0.60.0) ----

const PLAIN_DEAL = { placement_id: 'awin_123456', offer_kind: 'partner_link', shop_name: 'Shop', title: 'Deal', short_text: 'Text' };
const BAG = { placement_id: 'awinp_987654321', product_name: 'x'.repeat(100), brand: 'x'.repeat(40), image_id: '01ARZ3NDEKTSV4RRFFQ69G5FAV' };

test('a Deal without bags stays valid; bags is optional and holds at most 12', () => {
  assert.deepEqual(validate('Deal', PLAIN_DEAL), []);
  assert.ok(!schemas().Deal.required.includes('bags'));
  assert.equal(schemas().Deal.properties.bags.maxItems, 12);
  assert.deepEqual(validate('Deal', { ...PLAIN_DEAL, bags: Array(12).fill(BAG) }), []);
  assert.notDeepEqual(validate('Deal', { ...PLAIN_DEAL, bags: Array(13).fill(BAG) }), []);
});

test('DealBag: exactly the four required fields and the optional barcode, bounded texts, no price, link, target or host', () => {
  const bag = schemas().DealBag;
  const fields = ['brand', 'image_id', 'placement_id', 'product_name'];
  assert.deepEqual(Object.keys(bag.properties).sort(), ['barcode', ...fields]);
  assert.deepEqual([...bag.required].sort(), fields);
  // ADR 0124: the barcode of a scan, digits only, optional.
  assert.equal(bag.properties.barcode.$ref, '#/components/schemas/Barcode');
  assert.equal(bag.additionalProperties, false);
  assert.equal(bag.properties.placement_id.$ref, '#/components/schemas/PlacementId');
  assert.equal(bag.properties.image_id.$ref, '#/components/schemas/Id');
  assert.deepEqual(validate('DealBag', BAG), []);
  assert.deepEqual(validate('DealBag', { ...BAG, barcode: '4006381333931' }), []);
  for (const bad of [{ price: 1 }, { url: 'https://shop.example/' }, { target: 'x' }, { host: 'x' }, { product_name: '' }, { product_name: 'x'.repeat(101) }, { brand: 'x'.repeat(41) }, { image_id: 'abc' }, { barcode: '12345678' }, { barcode: '12345678901234' }, { barcode: '400000000000x' }, { barcode: '' }]) {
    assert.notDeepEqual(validate('DealBag', { ...BAG, ...bad }), [], JSON.stringify(bad));
  }
});

test('the bag texts are marked awin, response only, in the app contract and not in the admin contract', () => {
  assert.deepEqual(AWIN_BAG_TEXT.map((f) => f.schema), ['DealProductName', 'DealBrandName']);
  const table = [...AWIN_TEXT, ...AWIN_BAG_TEXT];
  for (const { schema, maxLength } of AWIN_BAG_TEXT) {
    const node = schemas()[schema];
    assert.deepEqual([node['x-free-text-from'], node.readOnly, node.maxLength], ['awin', true, maxLength], schema);
    assert.equal(schemas(admin)[schema], undefined, schema);
  }
  assert.deepEqual(checkAwinText(app, table), []);
  assertProblem(checkAwinText(broken((d) => { delete schemas(d).DealBrandName['x-free-text-from']; }), table), 'x-free-text-from must be "awin"');
  assertProblem(checkAwinText(broken((d) => { schemas(d).DealProductName.maxLength = 200; }), table), 'maxLength must be 100');
  assert.equal(schemas(admin).DealBag, undefined);
  assert.equal(admin.paths['/deals/pictures/{image_id}'], undefined);
  assert.equal(JSON.stringify(admin).includes('awinp_'), false);
});

test('GET /deals/pictures/{image_id}: behind the token, one id in, a JPEG or 404 out, no body', () => {
  const op = app.paths['/deals/pictures/{image_id}'].get;
  assert.deepEqual(Object.keys(app.paths['/deals/pictures/{image_id}']), ['get']);
  assert.equal(op.operationId, 'getDealPicture');
  assert.equal(op.security, undefined);
  assert.equal(op.requestBody, undefined);
  assert.deepEqual(op.parameters, [{ $ref: '#/components/parameters/ImageIdPath' }]);
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '400', '401', '404', '429']);
  assert.deepEqual(op.responses['200'].content, { 'image/jpeg': { schema: { type: 'string', contentMediaType: 'image/jpeg' } } });
});

// ---- The admin deal list and removal (M12-T77, ADR 0121 point 5; admin 0.22.0) ----

test('GET /admin/deals and the removal pair: only ids and the confirmation_id go in, the reasons are closed', () => {
  assert.equal(admin.paths['/admin/deals'].get.operationId, 'adminListDeals');
  const write = admin.paths['/admin/deals/{placement_id}/removal'].post;
  const dry = admin.paths['/admin/deals/{placement_id}/removal/dry_run'].post;
  assert.deepEqual([write.operationId, dry.operationId], ['adminRemoveDeal', 'adminRemoveDealDryRun']);
  assert.deepEqual(Object.keys(schemas(admin).DealRemoval.properties), []);
  assert.deepEqual(Object.keys(schemas(admin).DealRemovalConfirmed.properties), ['confirmation_id']);
  assert.equal(schemas(admin).AdminDealList.properties.deals.maxItems, 50);
  assert.deepEqual(schemas(admin).DealDropReason.enum, ADMIN_ENUMS.deal_drop_reason);
  const link = new RegExp(schemas(admin).AwinDealLink.pattern);
  const built = `https://www.awin1.com/cread.php?awinmid=16916&awinaffid=3187858&ued=${encodeURIComponent('https://shop.example.org/a?b=c&d=e')}`;
  assert.match(built, link);
  assert.match(built, new RegExp(app.components.headers.RedirectLocation.schema.pattern));
  for (const bad of [`${built}&clickref=x`, built.replace('www.awin1.com', 'evil.example'), `${built}'`]) assert.doesNotMatch(bad, link, bad);
  const holders = Object.entries(admin.paths).flatMap(([route, item]) => Object.entries(item)
    .filter(([, op]) => JSON.stringify(op).includes('AdminDeal'))
    .map(([method]) => `${method.toUpperCase()} ${route}`));
  assert.deepEqual(holders, ['GET /admin/deals']);
});

test('the redirect target and the deal texts appear in no request and no other response', () => {
  const text = JSON.stringify(app.paths['/deals']);
  assert.doesNotMatch(text, /https?:\/\//);
  const holders = Object.entries(app.paths).flatMap(([route, item]) => Object.entries(item)
    .filter(([, op]) => JSON.stringify(op).includes('DealTitle') || JSON.stringify(op).includes('#/components/schemas/Deals') || JSON.stringify(op).includes('#/components/schemas/Deal'))
    .map(([method]) => `${method.toUpperCase()} ${route}`));
  assert.deepEqual(holders, ['GET /deals']);
});

test('the README names 0.49.0, GET /deals, deals_available and the Awin deals of 0.59.0', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  for (const needle of ['0.49.0', '/deals', 'deals_available', 'DealShopName', '0.59.0', '0.22.0', 'audit/v11', 'x-free-text-from: awin', 'deal_removed', '0.60.0', 'DealBag', '/deals/pictures/{image_id}', '0.61.0', '0.62.0']) assert.ok(readme.includes(needle), needle);
});

// ---- Editorial lists (M12-T30, ADR 0081, ADR 0084; openapi.yaml 0.50.0) ----

const LIST = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

test('GET /lists and GET /lists/{list_id}: authenticated, paged and ids only, no body, and the detail is the one paid route', () => {
  const index = app.paths['/lists'].get;
  assert.equal(index.operationId, 'listEditorialLists');
  assert.deepEqual(index.parameters.map((p) => p.$ref), ['#/components/parameters/CursorQuery', '#/components/parameters/LimitQuery']);
  assert.equal(index.requestBody, undefined);
  assert.equal(index.security, undefined);
  assert.equal(index.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/EditorialListPage');
  const one = app.paths['/lists/{list_id}'].get;
  assert.equal(one.operationId, 'getEditorialList');
  assert.deepEqual(one.parameters.map((p) => p.$ref), ['#/components/parameters/ListIdPath']);
  assert.equal(one.requestBody, undefined);
  assert.equal(one.security, undefined);
  assert.equal(one.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/EditorialListCoffees');
  assert.ok('404' in one.responses);
  // The newest list is free and the older ones are paid (ADR 0083 points c and j): the server refuses a non-free list.
  assert.equal(one['x-cupmark-entitlement'], 'paid');
  assert.deepEqual(one.responses['403'], { $ref: '#/components/responses/EntitlementRequired' });
  assert.equal(index['x-cupmark-entitlement'], undefined);
  assert.equal(index.responses['403'], undefined);
});

test('EditorialList: the named fields only, editorial is the constant true, title and blurb are bounded operator text', () => {
  const list = schemas().EditorialList;
  assert.deepEqual(Object.keys(list.properties).sort(), ['blurb', 'coffee_total', 'editorial', 'free', 'list_id', 'title']);
  assert.deepEqual([...list.required].sort(), ['blurb', 'coffee_total', 'editorial', 'free', 'list_id', 'title']);
  assert.equal(list.additionalProperties, false);
  assert.deepEqual(validate('EditorialList', { list_id: LIST, title: 'Light roasts', blurb: 'Bright coffees.', coffee_total: 5, free: true, editorial: true }), []);
  for (const bad of [{ editorial: false }, { free: 'yes' }, { coffee_total: 0 }, { coffee_total: 51 }, { title: '' }, { title: 'x'.repeat(61) }, { blurb: 'x'.repeat(141) }, { list_id: 'summer' }, { score: 4 }]) {
    assert.notDeepEqual(validate('EditorialList', { list_id: LIST, title: 'Light roasts', blurb: 'Bright coffees.', coffee_total: 5, free: true, editorial: true, ...bad }), [], JSON.stringify(bad));
  }
  for (const [name, max] of [['ListTitle', 60], ['ListBlurb', 140]]) {
    assert.equal(schemas()[name].maxLength, max);
    assert.equal(schemas()[name].readOnly, true);
    assert.equal(schemas()[name]['x-free-text-from'], 'operator');
  }
  assert.deepEqual(checkOperatorText(app), []);
  assert.deepEqual(validate('EditorialListCoffees', { list_id: LIST, bean_ids: [LIST, LIST] }), []);
  assert.notDeepEqual(validate('EditorialListCoffees', { list_id: LIST, bean_ids: Array(51).fill(LIST) }), []);
  assert.notDeepEqual(validate('EditorialListCoffees', { list_id: LIST, bean_ids: ['x'] }), []);
  assert.notDeepEqual(validate('EditorialListCoffees', { list_id: LIST, bean_ids: [LIST], title: 'x' }), []);
});

test('the lists answers have no score, rater count, average, rank, price or text of a coffee, and no request carries the list texts', () => {
  const seen = new Set();
  const names = [];
  const walk = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const [prop, child] of Object.entries(schemas()[name].properties ?? {})) {
      names.push(prop);
      if (child.$ref) walk(child.$ref.split('/').pop());
      if (child.items?.$ref) walk(child.items.$ref.split('/').pop());
    }
  };
  walk('EditorialListPage');
  walk('EditorialListCoffees');
  assert.deepEqual([...seen].sort(), ['Cursor', 'EditorialList', 'EditorialListCoffees', 'EditorialListPage', 'Id', 'ListBlurb', 'ListTitle']);
  for (const name of names) {
    assert.doesNotMatch(name, /(^|_)(count|sum|price|cost|rank|ranking|score|rating|raters|average|mean|url|link|target|href|user|owner|device|name|maker)(_|$)/, name);
  }
  const holders = Object.entries(app.paths).flatMap(([route, item]) => Object.entries(item)
    .filter(([, op]) => /EditorialList|ListTitle|ListBlurb/.test(JSON.stringify(op)))
    .map(([method]) => `${method.toUpperCase()} ${route}`));
  assert.deepEqual(holders, ['GET /lists', 'GET /lists/{list_id}']);
  assert.deepEqual(OPERATOR_TEXT.slice(-2).map((f) => f.schema), ['ListTitle', 'ListBlurb']);
});

test('the lint allows const only as a boolean that is true', () => {
  assertProblem(lintSchemas(broken((d) => { schemas(d).EditorialList.properties.editorial.const = false; })), 'const is allowed only as');
  assertProblem(lintSchemas(broken((d) => { schemas(d).Id.const = 'X'; })), 'const is allowed only as');
  assert.deepEqual(lintSchemas(app).filter((p) => p.includes('const')), []);
});

test('the register lists the list texts in both contracts and the README names lists, 0.50.0 and audit/v8', () => {
  const register = loadRegister();
  for (const [id, direction, contract] of [['editorial_list_text', 'response', 'openapi'], ['editorial_list_text_admin_write', 'request', 'admin']]) {
    const entry = register.entries.find((e) => e.id === id);
    assert.equal(entry.exception_number, 4);
    assert.equal(entry.direction, direction);
    assert.deepEqual(entry.contract_paths.map((p) => [p.contract, p.pointer, p.max_length]), [
      [contract, '#/components/schemas/ListTitle', 60], [contract, '#/components/schemas/ListBlurb', 140],
    ]);
  }
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  for (const needle of ['0.50.0', '0.16.0', '/lists', 'audit/v8', 'editorial_list_published', 'ListTitle']) assert.ok(readme.includes(needle), needle);
});

// ---- The offer for one coffee (M12-T105, ADR 0127; openapi.yaml 0.62.0) ----

test('GET /offers/coffees: authenticated, free, no input, so no coffee of a person reaches the server', () => {
  const op = app.paths['/offers/coffees'].get;
  assert.equal(op.operationId, 'listOfferCoffees');
  assert.equal(op.security, undefined);
  assert.equal(op.parameters, undefined);
  assert.equal(op.requestBody, undefined);
  assert.equal(op['x-cupmark-entitlement'], undefined);
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '401', '429']);
  assert.equal(op.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/OfferCoffees');
});

test('an offer coffee is barcode, placement id, closed shop id and an optional deal id, with no text and no price', () => {
  const entry = { barcode: '4006381333931', placement_id: 'awino_123', shop: 'roastmarket', deal_id: 'awin_45' };
  assert.deepEqual(validate('OfferCoffees', { coffees: [entry] }), []);
  assert.deepEqual(validate('OfferCoffee', { barcode: entry.barcode, placement_id: entry.placement_id, shop: entry.shop }), []);
  assert.notDeepEqual(validate('OfferCoffee', { ...entry, shop: 'amazon' }), []);
  assert.notDeepEqual(validate('OfferCoffee', { ...entry, barcode: 'abc' }), []);
  assert.notDeepEqual(validate('OfferCoffee', { ...entry, product_name: 'x' }), []);
  assert.deepEqual(Object.keys(schemas().OfferCoffee.properties), ['barcode', 'placement_id', 'shop', 'deal_id']);
  assert.equal(schemas().OfferCoffees.properties.coffees.maxItems, 5000);
});
