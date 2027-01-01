import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import Ajv from 'ajv';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CURATED_PUBLISHED_TEXT,
  CURATED_SUBMISSION,
  CURATED_TYPED_TEXT,
  TYPED_TEXT_FIELDS,
  checkCuratedText,
  FEEDBACK_MAX_LENGTH,
  FREE_TEXT_MAX_LENGTH,
  FREE_TEXT_SOURCES,
  RESPONSE_ONLY_FIELDS,
  API_ENUMS,
  SIGNED_STRING_SCHEMAS,
  UNAUTHENTICATED_ROUTES,
  buildVocabularyContext,
  UNION_RANGES,
  CSV_EXPORT,
  checkCsvExport,
  checkFeedbackText,
  checkOpenApi,
  checkPickFlowRequests,
  checkPickFlowResponses,
  PICK_FLOW_RESPONSES,
  PICK_FLOW_ROUTES,
  checkResponseOnlyFields,
  checkStructure,
  csvExportColumns,
  checkVocabularyBindings,
  compileComponentSchemas,
  findAggregateCounters,
  findIdentityFields,
  findRequestFreeText,
  forEachSchema,
  isIdentityName,
  lintSchemas,
  loadOpenApi,
  loadVocabularyContext,
  parseOpenApi,
  patternProblems,
  checkRoasterDescription,
} from '../lib/openapi.mjs';
import { collectIds, loadVocabulary } from '../lib/vocabulary.mjs';

const CONTRACTS = join(dirname(fileURLToPath(import.meta.url)), '..');
const doc = loadOpenApi();
const context = loadVocabularyContext();
const clone = (value) => structuredClone(value);
const broken = (mutate) => {
  const copy = clone(doc);
  mutate(copy);
  return copy;
};
const hasProblem = (problems, fragment) => problems.some((problem) => problem.includes(fragment));
const assertProblem = (problems, fragment) =>
  assert.ok(hasProblem(problems, fragment), `expected a problem containing "${fragment}", got:\n${problems.join('\n')}`);
const schemas = (d) => d.components.schemas;

// ---- The real document ----

test('openapi.yaml is structurally valid OpenAPI 3.1', () => {
  assert.equal(doc.openapi, '3.1.0');
  assert.deepEqual(checkStructure(doc), []);
});

test('openapi.yaml: no free-text string, no unbounded number, no open object', () => {
  assert.deepEqual(lintSchemas(doc), []);
});

test('openapi.yaml: no request body or parameter reaches response-only free text', () => {
  assert.deepEqual(findRequestFreeText(doc), []);
});

test('openapi.yaml: no field, parameter or path segment names a user', () => {
  assert.deepEqual(findIdentityFields(doc), []);
});

test('openapi.yaml: enums, ranges and limits equal the published vocabulary (v1 to v8)', () => {
  assert.equal(context.latestPublished, 8);
  assert.deepEqual(context.published.map((p) => p.version), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(checkVocabularyBindings(doc, context), []);
});

test('openapi.yaml: all checks together, as the CLI runs them', () => {
  assert.deepEqual(checkOpenApi(doc, context), []);
});

test('openapi.yaml defines the routes of tasks M0-T2, M1-T8, M1-T4d, M4-T2, M4-T3, M4-T5 and M4-T6, all behind the bearer token but GET /health and POST /apple/notifications', () => {
  const expected = [
    'GET /barcodes/{barcode}', 'GET /barcodes/{barcode}/open_food_facts',
    'GET /health',
    'POST /beans', 'GET /beans/{bean_id}',
    'POST /beans/{bean_id}/label_photos', 'POST /label_photos/{photo_id}/complete',
    'GET /catalogue_images/{image_id}',
    'GET /catalogue_pictures/{image_id}',
    'GET /catalogue_daily',
    'GET /shelf', 'POST /shelf', 'GET /shelf/{shelf_entry_id}', 'PUT /shelf/{shelf_entry_id}', 'DELETE /shelf/{shelf_entry_id}',
    'GET /brews', 'POST /brews', 'GET /brews/{brew_id}', 'PUT /brews/{brew_id}', 'DELETE /brews/{brew_id}',
    'GET /recipes', 'POST /recipes', 'GET /recipes/{recipe_id}', 'PUT /recipes/{recipe_id}', 'DELETE /recipes/{recipe_id}',
    'GET /profile', 'PUT /profile',
    'GET /export',
    'DELETE /account',
    'POST /subscription/transactions', 'POST /apple/notifications',
    'GET /beans/{bean_id}/community', 'GET /rankings',
    'GET /beans/{bean_id}/recipes/top',
    'POST /feedback', 'POST /placement_events', 'POST /coach/ratings',
    'GET /roaster_countries', 'GET /roasters', 'GET /roasters/{roaster_id}/coffees', 'GET /catalogue_coffees/{catalogue_coffee_id}',
    // M8-T1, ADR 0069: the curated browse path and the trusted contributor routes.
    'GET /curated_makers', 'GET /curated_makers/{maker_id}/coffees',
    'GET /contributor', 'PUT /contributor/consent', 'PUT /catalogue_coffees/{catalogue_coffee_id}/look_result',
    'GET /contributions', 'POST /contributions', 'DELETE /contributions/{contribution_id}', 'POST /contributions/{contribution_id}/photos',
    // M10-T12, ADR 0092: the published brew tutorials.
    'GET /tutorials', 'GET /tutorial_pictures/{picture_id}',
    // M15-T4, ADR 0078: the AI coach.
    'POST /coach/explanations', 'POST /coach/shop_explanations', 'POST /coach/brew_steps', 'GET /coach/status',
    // M4-T46, ADR 0098: the community headline numbers of the caller's own shelf.
    'GET /shelf_community',
    // M12-T5, ADR 0081: the offers read routes and the counted redirect.
    'GET /offers/status', 'GET /beans/{bean_id}/offers', 'GET /go/{placement_id}', 'GET /deals', 'GET /deals/pictures/{image_id}', 'GET /offers/coffees', 'GET /lists', 'GET /lists/{list_id}',
  ];
  const actual = Object.entries(doc.paths).flatMap(([route, item]) =>
    ['get', 'put', 'post', 'delete', 'patch'].filter((m) => item[m]).map((m) => `${m.toUpperCase()} ${route}`));
  assert.deepEqual(actual.sort(), expected.sort());
  assert.deepEqual(doc.security, [{ bearerAuth: [] }]);
  for (const [route, item] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if ((route === '/health' && method === 'get') || (route === '/apple/notifications' && method === 'post') || (route === '/go/{placement_id}' && method === 'get')) assert.deepEqual(op.security, []);
      else assert.equal(op.security, undefined, `${op.operationId} overrides security`);
    }
  }
  assert.deepEqual(UNAUTHENTICATED_ROUTES.map((r) => `${r.method.toUpperCase()} ${r.route}`), ['GET /health', 'POST /apple/notifications', 'GET /go/{placement_id}']);
});

test('openapi.yaml: a shelf entry may change its bean although brews reference it; only the delete is locked (ADR 0064)', () => {
  const { put, delete: remove } = doc.paths['/shelf/{shelf_entry_id}'];
  assert.deepEqual(Object.keys(put.responses).sort(), ['200', '400', '401', '403', '404', '429', '503']);
  assert.match(put.description, /bean_id may change at any time/);
  assert.match(put.description, /ADR 0064/);
  assert.ok('409' in remove.responses);
});

test('openapi.yaml: a brew and a recipe name no bean, so a bag\'s brews follow its shelf entry (ADR 0064)', () => {
  for (const name of ['BrewInput', 'Brew', 'RecipeInput', 'Recipe']) assert.equal(schemas(doc)[name].properties.bean_id, undefined, name);
  assert.ok(schemas(doc).BrewInput.required.includes('shelf_entry_id'));
  assert.ok(schemas(doc).ShelfEntryInput.required.includes('bean_id'));
});

test('openapi.yaml: GET /health takes no input and returns only {"status":"ok"} (ADR 0007)', () => {
  const op = doc.paths['/health'].get;
  assert.deepEqual(Object.keys(doc.paths['/health']), ['get']);
  assert.equal(op.parameters, undefined);
  assert.equal(op.requestBody, undefined);
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '429']);
  assert.deepEqual(schemas(doc).HealthStatus, {
    description: schemas(doc).HealthStatus.description,
    type: 'object',
    additionalProperties: false,
    required: ['status'],
    properties: { status: { type: 'string', enum: ['ok'], 'x-health-status': true } },
  });
});

test('openapi.yaml: Open Food Facts name and brand are response-only, length-limited and marked with their source', () => {
  const product = schemas(doc).OpenFoodFactsProduct;
  assert.deepEqual(Object.keys(product.properties), ['name', 'brand', 'image_id', 'looks_like_coffee']);
  // M2-T111: an optional enum decided by the server from category tags, additive.
  assert.equal(product.properties.looks_like_coffee.$ref, '#/components/schemas/LooksLikeCoffee');
  assert.deepEqual(schemas(doc).LooksLikeCoffee.enum, ['yes', 'no', 'unknown']);
  assert.equal(schemas(doc).LooksLikeCoffee['x-api-enum'], 'looks_like_coffee');
  assert.equal(product.required, undefined);
  for (const name of ['name', 'brand']) {
    const field = product.properties[name];
    assert.equal(field['x-free-text-from'], 'open_food_facts', name);
    assert.equal(field.readOnly, true, name);
    assert.ok(field.maxLength >= 1 && field.maxLength <= FREE_TEXT_MAX_LENGTH, name);
  }
  // The image is our stored copy, named by a server-generated id (ADR 0011):
  // no URL, and nothing that points the app at Open Food Facts.
  assert.equal(product.properties.image_id.$ref, '#/components/schemas/Id');
  assert.doesNotMatch(JSON.stringify(doc), /openfoodfacts\.org/);
  assert.deepEqual(schemas(doc).Bean.properties.open_food_facts, { $ref: '#/components/schemas/OpenFoodFactsProduct' });
  assert.equal(schemas(doc).BeanCreate.properties.open_food_facts, undefined);
  assert.equal(schemas(doc).BeanAttributes.properties.name, undefined);
});

test('openapi.yaml: a catalogue image is fetched by its id behind the token, as JPEG bytes only (ADR 0011)', () => {
  const op = doc.paths['/catalogue_images/{image_id}'].get;
  assert.deepEqual(Object.keys(doc.paths['/catalogue_images/{image_id}']), ['get']);
  assert.equal(op.security, undefined, 'inherits the bearer token');
  assert.deepEqual(op.parameters, [{ $ref: '#/components/parameters/ImageIdPath' }]);
  assert.deepEqual(doc.components.parameters.ImageIdPath.schema, { $ref: '#/components/schemas/Id' });
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '400', '401', '404', '429']);
  assert.deepEqual(op.responses['200'].content, { 'image/jpeg': { schema: { type: 'string', contentMediaType: 'image/jpeg' } } });
});

test('openapi.yaml: label photo upload and completion take no body and answer with no error body (ADR 0016)', () => {
  const create = doc.paths['/beans/{bean_id}/label_photos'].post;
  assert.deepEqual(Object.keys(doc.paths['/beans/{bean_id}/label_photos']), ['post']);
  assert.equal(create.operationId, 'createLabelPhotoUpload');
  assert.equal(create.security, undefined, 'inherits the bearer token');
  assert.equal(create.requestBody, undefined);
  assert.deepEqual(create.parameters, [{ $ref: '#/components/parameters/BeanIdPath' }]);
  assert.deepEqual(Object.keys(create.responses).sort(), ['201', '400', '401', '403', '404', '409', '429', '503']);
  assert.deepEqual(create.responses['201'].content, { 'application/json': { schema: { $ref: '#/components/schemas/LabelPhotoUpload' } } });

  const complete = doc.paths['/label_photos/{photo_id}/complete'].post;
  assert.deepEqual(Object.keys(doc.paths['/label_photos/{photo_id}/complete']), ['post']);
  assert.equal(complete.operationId, 'completeLabelPhoto');
  assert.equal(complete.security, undefined, 'inherits the bearer token');
  assert.equal(complete.requestBody, undefined);
  assert.deepEqual(complete.parameters, [{ $ref: '#/components/parameters/PhotoIdPath' }]);
  assert.deepEqual(doc.components.parameters.PhotoIdPath.schema, { $ref: '#/components/schemas/Id' });
  assert.deepEqual(Object.keys(complete.responses).sort(), ['204', '400', '401', '403', '404', '409', '429', '503']);

  for (const op of [create, complete]) {
    for (const [code, response] of Object.entries(op.responses)) {
      // The 403 is the consent refusal of ADR 0120, the one error body.
      if (!/^2/.test(code) && code !== '403') assert.equal(response.content, undefined, `${op.operationId} ${code} has no body`);
    }
  }
  for (const fact of ['8 MiB', 'image/jpeg', '10 minutes', 'never shown to other users']) {
    assert.match(create.description, new RegExp(fact), `create description states ${fact}`);
  }
  for (const fact of ['8 MiB', 'D12', 'never shown', 'strips all metadata']) {
    assert.match(complete.description, new RegExp(fact), `complete description states ${fact}`);
  }
});

// The S3 form field each snake_case property of LabelPhotoUploadFields is sent
// as. The generators need snake_case names; the description of each property
// names the form field, so backend and app map them from one place.
const LABEL_PHOTO_FORM_FIELDS = {
  key: 'key',
  bucket: 'bucket',
  content_type: 'Content-Type',
  policy: 'Policy',
  x_amz_algorithm: 'X-Amz-Algorithm',
  x_amz_credential: 'X-Amz-Credential',
  x_amz_date: 'X-Amz-Date',
  x_amz_security_token: 'X-Amz-Security-Token',
  x_amz_signature: 'X-Amz-Signature',
};

test('openapi.yaml: the presigned POST fields are a closed set, each named after its S3 form field', () => {
  const fields = schemas(doc).LabelPhotoUploadFields;
  assert.deepEqual(Object.keys(fields.properties).sort(), Object.keys(LABEL_PHOTO_FORM_FIELDS).sort());
  assert.equal(fields.additionalProperties, false);
  assert.deepEqual([...fields.required].sort(), Object.keys(LABEL_PHOTO_FORM_FIELDS).filter((n) => n !== 'x_amz_security_token').sort());
  for (const [name, formField] of Object.entries(LABEL_PHOTO_FORM_FIELDS)) {
    const property = fields.properties[name];
    assert.ok(property.description.startsWith(`Form field ${formField}.`), `${name} names form field ${formField}`);
    assert.equal(property.type, 'string', name);
    assert.ok(Number.isInteger(property.maxLength), `${name} has a maxLength`);
    assert.equal(typeof property.pattern, 'string', `${name} has a pattern`);
  }
});

const validUpload = () => ({
  photo_id: ID,
  upload: {
    url: 'https://cupmark-prod-photos-123456789012.s3.eu-central-1.amazonaws.com/',
    fields: {
      key: `uploads/${ID}.jpg`,
      bucket: 'cupmark-prod-photos-123456789012',
      content_type: 'image/jpeg',
      policy: Buffer.from(JSON.stringify({ expiration: '2026-11-25T08:40:00Z', conditions: [] })).toString('base64'),
      x_amz_algorithm: 'AWS4-HMAC-SHA256',
      x_amz_credential: 'ASIAEXAMPLEEXAMPLE12/20261125/eu-central-1/s3/aws4_request',
      x_amz_date: '20261125T083000Z',
      x_amz_security_token: 'IQoJb3JpZ2luX2VjEXAMPLE+/=',
      x_amz_signature: 'a'.repeat(64),
    },
  },
  expires_at: '2026-11-25T08:40:00Z',
  max_bytes: 8388608,
});

test('LabelPhotoUpload accepts a presigned POST for our bucket and rejects anything else', () => {
  assert.deepEqual(validate('LabelPhotoUpload', validUpload()), []);
  const withoutToken = validUpload();
  delete withoutToken.upload.fields.x_amz_security_token;
  assert.deepEqual(validate('LabelPhotoUpload', withoutToken), [], 'the session token is optional');

  const rejects = (mutate, why) => {
    const value = validUpload();
    mutate(value);
    assert.notDeepEqual(validate('LabelPhotoUpload', value), [], why);
  };
  rejects((v) => { v.upload.url = 'https://evil.s3.eu-central-1.amazonaws.com/'; }, 'not a cupmark bucket');
  rejects((v) => { v.upload.url = 'https://cupmark-prod-photos-1.s3.us-east-1.amazonaws.com/'; }, 'not eu-central-1');
  rejects((v) => { v.upload.url = 'http://cupmark-prod-photos-1.s3.eu-central-1.amazonaws.com/'; }, 'not https');
  rejects((v) => { v.upload.url = 'https://cupmark-x.s3.eu-central-1.amazonaws.com.evil.example/'; }, 'not the S3 host');
  rejects((v) => { v.upload.url = 'https://cupmark-x.s3.eu-central-1.amazonaws.com/uploads'; }, 'no path');
  rejects((v) => { v.upload.fields.key = `labels/${ID}.jpg`; }, 'uploads go to uploads/ only');
  rejects((v) => { v.upload.fields.key = 'uploads/../labels/x.jpg'; }, 'no traversal');
  rejects((v) => { v.upload.fields.key = `uploads/user-1/${ID}.jpg`; }, 'key holds the photo id only');
  rejects((v) => { v.upload.fields.content_type = 'image/heic'; }, 'JPEG only');
  rejects((v) => { v.upload.fields.x_amz_algorithm = 'AWS4-HMAC-SHA1'; }, 'SigV4 only');
  rejects((v) => { v.upload.fields.x_amz_credential = 'AKIA/20261125/us-east-1/s3/aws4_request'; }, 'credential in eu-central-1');
  rejects((v) => { v.upload.fields.x_amz_date = '2026-11-25T08:30:00Z'; }, 'basic ISO 8601');
  rejects((v) => { v.upload.fields.x_amz_signature = 'A'.repeat(64); }, 'lower-case hex');
  rejects((v) => { v.upload.fields.policy = 'not base64!'; }, 'base64 policy');
  rejects((v) => { v.upload.fields.policy = 'A'.repeat(8193); }, 'policy too long');
  rejects((v) => { v.upload.fields.x_amz_security_token = 'A'.repeat(4097); }, 'token too long');
  rejects((v) => { v.upload.fields['X-Amz-Algorithm'] = 'AWS4-HMAC-SHA256'; }, 'form names are not properties');
  rejects((v) => { v.upload.fields.success_action_redirect = 'https://example.com/'; }, 'no other field');
  rejects((v) => { delete v.upload.fields.policy; }, 'policy required');
  rejects((v) => { delete v.upload.fields.content_type; }, 'Content-Type required');
  rejects((v) => { v.max_bytes = 10485760; }, 'the limit is 8 MiB');
  rejects((v) => { v.expires_at = 'in ten minutes'; }, 'expiry is a timestamp');
  rejects((v) => { v.photo_id = 'photo-1'; }, 'photo ids are ULIDs');
  rejects((v) => { v.user_id = ID; }, 'no user id');
});

test('openapi.yaml: the export returns CSV only', () => {
  const content = doc.paths['/export'].get.responses['200'].content;
  assert.deepEqual(Object.keys(content), ['text/csv']);
  assert.deepEqual(content['text/csv'].schema, { type: 'string', contentMediaType: 'text/csv' });
});

// ---- CSV export (M1-T6, ADR 0017) ----

// The header, pinned a third time here on purpose: changing it must be a
// deliberate edit of the contract, the description and this test.
const EXPORT_COLUMNS = [
  'item_type', 'locale', 'contribute_to_aggregates', 'ai_coach', 'coach_review', 'sharing_opt_out', 'contribute_shelf_statistics', 'contribute_roaster_talks', 'offers', 'agreements_version', 'ai_terms_version', 'shelf_entry_id', 'vocabulary_version', 'bean_id',
  'purchase_date', 'roast_date', 'bag_size', 'price_band', 'finished', 'finished_date', 'position',
  'attribute_overrides_process', 'attribute_overrides_roast_level', 'attribute_overrides_origin', 'attribute_overrides_species', 'attribute_overrides_variety',
  'brew_id', 'brewed_at',
  'method', 'dose_dg', 'water_g', 'water_temp_c', 'water_temp_special', 'brew_time_s', 'grind_normalised', 'grinder', 'grind_setting', 'water_type', 'milk', 'machine_strength', 'machine_amount',
  'scores_aroma', 'scores_flavour', 'scores_aftertaste', 'scores_acidity', 'scores_body', 'scores_sweetness', 'scores_balance', 'scores_overall',
  'intensities_acidity', 'intensities_body', 'intensities_bitterness', 'flavour_notes', 'buy_again', 'recipe_id', 'photo_id',
  'created_at', 'topic', 'satisfaction', 'message',
  // Since 0.23.0 (ADR 0069 point 8): the contributor row, the caller's submissions and their photos.
  'contributor_code', 'contributor', 'publication_consent', 'role_granted_at', 'consent_given_at',
  'contribution_id', 'state', 'barcode', 'name', 'maker', 'maker_id',
  'attributes_process', 'attributes_roast_level', 'attributes_origin', 'attributes_species', 'attributes_variety',
  // Since 0.56.0 (ADR 0117): the caller's coach ratings.
  'coach_surface', 'coach_rating',
];
const EXPORT_ITEM_TYPES = ['profile', 'shelf_entry', 'brew', 'recipe', 'label_photo', 'feedback', 'contributor', 'contribution', 'contribution_photo', 'coach_rating'];
const csvMedia = (d) => d.paths['/export'].get.responses['200'].content['text/csv'];

test('openapi.yaml: the export header is pinned in x-csv-columns and in the description, and they agree', () => {
  assert.deepEqual(checkCsvExport(doc), []);
  assert.deepEqual(csvMedia(doc)['x-csv-columns'], EXPORT_COLUMNS);
  assert.deepEqual(csvMedia(doc)['x-csv-item-types'], EXPORT_ITEM_TYPES);
  const description = doc.paths['/export'].get.description;
  assert.ok(description.includes(`\ncolumns: ${EXPORT_COLUMNS.join(',')}\n`));
  assert.ok(description.includes(`\nitem_types: ${EXPORT_ITEM_TYPES.join(',')}\n`));
  for (const rule of ['UTF-8', 'RFC 4180', 'CRLF', 'double quotes', 'joined by `;`', 'empty string']) {
    assert.ok(description.includes(rule), `export description states ${rule}`);
  }
});

test('openapi.yaml: every field of the exported resources has exactly one column, and nothing else does', () => {
  const { byType, problems } = csvExportColumns(doc);
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.keys(byType), EXPORT_ITEM_TYPES);
  assert.deepEqual(byType.profile, ['item_type', 'locale', 'contribute_to_aggregates', 'ai_coach', 'coach_review', 'sharing_opt_out', 'contribute_shelf_statistics', 'contribute_roaster_talks', 'offers', 'agreements_version', 'ai_terms_version']);
  assert.deepEqual(byType.label_photo, ['item_type', 'photo_id', 'bean_id']);
  assert.deepEqual(byType.feedback, ['item_type', 'created_at', 'topic', 'satisfaction', 'message']);
  // vocabulary_version is carried by the items that carry it, and only those.
  assert.deepEqual(EXPORT_ITEM_TYPES.filter((t) => byType[t].includes('vocabulary_version')), ['shelf_entry', 'brew', 'recipe', 'contribution', 'coach_rating']);
  // Counters and pending uploads are not resources of the contract, so they have no column.
  for (const column of EXPORT_COLUMNS) assert.doesNotMatch(column, /lookup|pending|upload|count|expires/);
  assert.deepEqual([...new Set(Object.values(byType).flat())].sort(), [...EXPORT_COLUMNS].sort());
});

test('CSV export check fails when a resource gains a field without a column, or a column has no field', () => {
  assertProblem(checkCsvExport(broken((d) => {
    schemas(d).BrewParameters.properties.ratio = { type: 'integer', minimum: 1, maximum: 30 };
  })), 'x-csv-columns lacks the field columns ratio');
  assertProblem(checkCsvExport(broken((d) => {
    csvMedia(d)['x-csv-columns'] = csvMedia(d)['x-csv-columns'].filter((c) => c !== 'milk');
  })), 'x-csv-columns lacks the field columns milk');
  assertProblem(checkCsvExport(broken((d) => {
    csvMedia(d)['x-csv-columns'].push('updated_at');
  })), 'has columns no exported resource has: updated_at');
  assertProblem(checkCsvExport(broken((d) => {
    schemas(d).Rating.properties.extra = { type: 'object', additionalProperties: false, properties: {} };
  })), 'Brew.values.rating.extra: nested object is neither a CSV wrapper');
  assertProblem(checkCsvExport(broken((d) => {
    schemas(d).Rating.properties.counts = { type: 'array', maxItems: 2, items: { type: 'integer', minimum: 1, maximum: 2 } };
  })), 'only an array of vocabulary ids can be one CSV column');
});

test('CSV export: the attribute override takes its name as a prefix, and only the listed object may (ADR 0052)', () => {
  const { byType } = csvExportColumns(doc);
  const shelf = byType.shelf_entry;
  assert.deepEqual(shelf.slice(shelf.indexOf('position') + 1), [
    'attribute_overrides_process', 'attribute_overrides_roast_level', 'attribute_overrides_origin', 'attribute_overrides_species', 'attribute_overrides_variety',
  ]);
  assert.deepEqual(CSV_EXPORT.prefixed, ['attribute_overrides']);
  // Another nested object of the same shape is not flattened silently.
  assertProblem(checkCsvExport(broken((d) => {
    schemas(d).ShelfEntryInput.properties.bean_attributes = { $ref: '#/components/schemas/BeanAttributes' };
  })), 'ShelfEntry.values.bean_attributes: nested object is neither a CSV wrapper');
});

test('CSV export check fails on a malformed header list or item type list', () => {
  const cases = [
    [(m) => { m['x-csv-columns'] = []; }, 'x-csv-columns must be a non-empty list'],
    [(m) => { m['x-csv-columns'] = ['item_type', 'Locale']; }, 'x-csv-columns entry "Locale" is not snake_case'],
    [(m) => { m['x-csv-columns'].push('locale'); }, 'x-csv-columns repeats locale'],
    [(m) => { m['x-csv-columns'] = [...m['x-csv-columns'].slice(1), 'item_type']; }, 'the first column must be item_type'],
    [(m) => { m['x-csv-item-types'] = ['brew', 'profile', 'shelf_entry', 'recipe', 'label_photo', 'feedback']; }, 'x-csv-item-types must be profile, shelf_entry, brew, recipe, label_photo, feedback, contributor, contribution, contribution_photo'],
    [(m) => { delete m['x-csv-columns']; }, 'x-csv-columns must be a non-empty list'],
  ];
  for (const [mutate, fragment] of cases) assertProblem(checkCsvExport(broken((d) => mutate(csvMedia(d)))), fragment);
  assertProblem(checkCsvExport(broken((d) => { delete d.paths['/export']; })), 'GET /export: no 200 text/csv response');
});

test('CSV export check fails when the description and the extension disagree', () => {
  const edit = (from, to) => broken((d) => {
    const op = d.paths['/export'].get;
    assert.ok(op.description.includes(from), `description contains ${from}`);
    op.description = op.description.replace(from, to);
  });
  assertProblem(checkCsvExport(edit('columns: item_type,locale,', 'columns: item_type,')), 'the description\'s "columns:" line differs from x-csv-columns');
  assertProblem(checkCsvExport(edit('\ncolumns: ', '\nheader: ')), 'the description has no line "columns: a,b,c"');
  assertProblem(checkCsvExport(edit('item_types: profile,shelf_entry,', 'item_types: shelf_entry,profile,')), 'the description\'s "item_types:" line differs');
  assertProblem(checkCsvExport(edit('| `milk` | brew, recipe |', '| `milk` | brew |')), 'the column table says milk is filled by brew, the schemas say brew, recipe');
  assertProblem(checkCsvExport(edit('| `photo_id` | label_photo, contribution_photo | Id |\n', '')), 'the description\'s column table does not list x-csv-columns in order');
  // Moving a column in the extension alone breaks both description pins.
  const moved = checkCsvExport(broken((d) => {
    const columns = csvMedia(d)['x-csv-columns'];
    columns.splice(columns.indexOf('photo_id'), 1);
    columns.splice(1, 0, 'photo_id');
  }));
  assertProblem(moved, 'the description\'s "columns:" line differs');
  assertProblem(moved, 'column table does not list x-csv-columns in order');
});

test('CSV export check fails on x-csv-* anywhere but the export\'s text/csv response, including on the schema', () => {
  assertProblem(checkCsvExport(broken((d) => {
    d.paths['/profile'].get.responses['200'].content['application/json']['x-csv-columns'] = ['item_type'];
  })), 'x-csv-columns is only allowed on the text/csv response of GET /export');
  assertProblem(checkCsvExport(broken((d) => {
    d.paths['/export'].get['x-csv-item-types'] = ['profile'];
  })), 'x-csv-item-types is only allowed on the text/csv response of GET /export');
  // On the schema itself, the keyword allowlist and the raw-body check both refuse it.
  const onSchema = broken((d) => { csvMedia(d).schema['x-csv-columns'] = ['item_type']; });
  assertProblem(checkCsvExport(onSchema), 'x-csv-columns is only allowed on the text/csv response');
  assertProblem(lintSchemas(onSchema), 'keyword x-csv-columns is not allowed');
  assertProblem(checkStructure(onSchema), 'a text/csv body must be exactly { type: string, contentMediaType: text/csv }');
  assert.equal(CSV_EXPORT.route, '/export');
});

test('openapi.yaml: account deletion and consent state the decisions (D1, D2, D10, D11)', () => {
  const remove = doc.paths['/account'].delete;
  assert.deepEqual(Object.keys(remove.responses).sort(), ['204', '401', '429']);
  for (const fragment of ['D2', 'D10', 'D11', 'ADR 0017', 'deletion log', 'ids only', 'deleted last', 'retries', 'same token']) {
    assert.ok(remove.description.includes(fragment), `DELETE /account description mentions ${fragment}`);
  }
  assert.doesNotMatch(remove.description, /open decision|cupmark-|bucket|USER#|PHOTO#/i);
  const consent = schemas(doc).Consent.properties.contribute_to_aggregates.description;
  assert.match(consent, /Opt-in/);
  assert.doesNotMatch(consent, /open decision/i);
});

test('openapi.yaml: ranges match v1 exactly (dose as integer decigrams)', () => {
  const { brew, criteria, flavour_notes: notes } = loadVocabulary(1);
  const s = schemas(doc);
  assert.deepEqual(brew.ranges.dose_g, { minimum: 5, maximum: 100, multipleOf: 0.1 });
  assert.deepEqual([s.DoseDg.type, s.DoseDg.minimum, s.DoseDg.maximum, s.DoseDg.multipleOf], ['integer', 50, 1000, undefined]);
  assert.deepEqual([s.WaterG.minimum, s.WaterG.maximum], [brew.ranges.water_g.minimum, brew.ranges.water_g.maximum]);
  assert.deepEqual([s.WaterTempC.minimum, s.WaterTempC.maximum], [80, 100]);
  assert.deepEqual([s.BrewTimeS.minimum, s.BrewTimeS.maximum], [brew.ranges.brew_time_s.minimum, brew.ranges.brew_time_s.maximum]);
  assert.deepEqual([s.GrindNormalised.minimum, s.GrindNormalised.maximum, s.GrindNormalised.multipleOf], [1, 10, 0.5]);
  assert.deepEqual([s.Score.minimum, s.Score.maximum, s.Score.multipleOf], [criteria.scale.minimum, criteria.scale.maximum, criteria.scale.multipleOf]);
  assert.equal(s.Rating.properties.flavour_notes.maxItems, notes.max_picks);
  assert.equal(notes.max_picks, 5);
});

// ---- The schemas accept and reject what the specification says ----

const validate = compileComponentSchemas(doc);
const ID = '01JD8Z5Y3V9Q6M2K4N7P8R0S1T';
const validBean = () => ({
  bean_id: ID,
  vocabulary_version: 1,
  verified: false,
  barcode: '4006381333931',
  open_food_facts_match: true,
  open_food_facts: {
    name: 'Ethiopia Guji <b>washed</b>',
    brand: 'Rösterei Beispiel',
    image_id: '01JD8Z5Y3V9Q6M2K4N7P8R0S2V',
  },
  picked_attributes: { process: 'washed' },
  operator_attributes: {},
});
const validBrew = () => ({
  vocabulary_version: 1,
  shelf_entry_id: ID,
  brewed_at: '2026-11-25T08:30:00Z',
  parameters: {
    method: 'v60', dose_dg: 150, water_g: 250, water_temp_c: 94, brew_time_s: 180,
    grind_normalised: 4.5, water_type: 'filtered', milk: 'oat',
  },
  rating: {
    scores: { aroma: 7.5, flavour: 8, aftertaste: 6.5, acidity: 7, body: 6, sweetness: 7, balance: 7.5, overall: 8 },
    intensities: { acidity: 'high', body: 'medium', bitterness: 'low' },
    flavour_notes: ['berry', 'cocoa', 'jasmine'],
    buy_again: true,
  },
});

// ---- Per-bag attribute override (M2-T102, ADR 0052) ----

test('openapi.yaml: ShelfEntryInput.attribute_overrides is an optional BeanAttributes, returned in ShelfEntry.values', () => {
  const s = schemas(doc);
  const field = s.ShelfEntryInput.properties.attribute_overrides;
  assert.equal(field.$ref, '#/components/schemas/BeanAttributes');
  assert.ok(!s.ShelfEntryInput.required.includes('attribute_overrides'));
  assert.equal(s.ShelfEntry.properties.values.$ref, '#/components/schemas/ShelfEntryInput');
  assert.equal(s.BeanAttributes.additionalProperties, false);
  assert.deepEqual(Object.keys(s.BeanAttributes.properties), ['process', 'roast_level', 'origin', 'species', 'variety']);
  for (const fragment of ['ADR 0052', 'absent means no override', 'for this bag only', 'never feeds an aggregate', 'must always send the current `attribute_overrides`']) {
    assert.ok(field.description.includes(fragment), `description says ${fragment}`);
  }
  // Added in 0.14.0; later minors keep it.
  const [major, minor] = doc.info.version.split('.').map(Number);
  assert.ok(major === 0 && minor >= 14, doc.info.version);
});

test('schemas: a shelf entry with a valid attribute override passes; an unknown key or a free string fails', () => {
  const entry = (overrides) => ({ vocabulary_version: 2, bean_id: ID, purchase_date: '2026-11-20', attribute_overrides: overrides });
  assert.deepEqual(validate('ShelfEntryInput', entry({ process: 'washed', roast_level: 'medium_light', origin: 'costa_rica', species: 'arabica', variety: 'geisha' })), []);
  assert.deepEqual(validate('ShelfEntryInput', entry({ roast_level: 'dark' })), []);
  assert.deepEqual(validate('ShelfEntryInput', entry({})), []);
  assert.deepEqual(validate('ShelfEntry', { shelf_entry_id: ID, values: entry({ species: 'robusta' }) }), []);
  const rejects = (value, why) => assert.notDeepEqual(validate('ShelfEntryInput', value), [], why);
  rejects(entry({ roaster: 'acme' }), 'an unknown key');
  rejects(entry({ notes: 'tastes of cherry' }), 'no free-text key');
  rejects(entry({ process: 'Washed, a bit fruity' }), 'a free string is not a process id');
  rejects(entry({ origin: 'somewhere nice' }), 'a free string is not an origin id');
  rejects(entry({ roast_level: 3 }), 'a number is not a roast level id');
  rejects(entry('washed'), 'the override is an object, not a string');
  rejects(entry(null), 'null is not an override');
  assert.notDeepEqual(validate('ShelfEntry', { shelf_entry_id: ID, values: entry({ variety: 'my own' }) }), [], 'the response holds ids only too');
});

test('schemas accept valid payloads', () => {
  assert.deepEqual(validate('BrewInput', validBrew()), []);
  assert.deepEqual(validate('BrewInput', { vocabulary_version: 1, shelf_entry_id: ID, brewed_at: '2026-11-25T08:30:00+01:00', parameters: { method: 'cold_brew', water_temp_special: 'cold' } }), []);
  assert.deepEqual(validate('RecipeInput', { vocabulary_version: 1, parameters: { method: 'espresso', dose_dg: 50 } }), []);
  assert.deepEqual(validate('RecipeInput', { vocabulary_version: 1, parameters: { method: 'espresso', dose_dg: 1000 } }), []);
  assert.deepEqual(validate('ShelfEntryInput', { vocabulary_version: 1, bean_id: ID, purchase_date: '2026-11-20', roast_date: '2026-11-10', bag_size: 'g_250', price_band: 'from_30_to_45' }), []);
  assert.deepEqual(validate('ShelfEntryInput', { vocabulary_version: 1, bean_id: ID, purchase_date: '2026-11-20', finished: true }), []);
  assert.notDeepEqual(validate('ShelfEntryInput', { vocabulary_version: 1, bean_id: ID, purchase_date: '2026-11-20', finished: 'true' }), []);
  assert.deepEqual(validate('ShelfEntryInput', { vocabulary_version: 1, bean_id: ID, purchase_date: '2026-11-20', position: 0 }), []);
  assert.deepEqual(validate('ShelfEntryInput', { vocabulary_version: 1, bean_id: ID, purchase_date: '2026-11-20', position: 9999 }), []);
  for (const bad of [-1, 10000, 1.5, '1', null]) {
    assert.notDeepEqual(validate('ShelfEntryInput', { vocabulary_version: 1, bean_id: ID, purchase_date: '2026-11-20', position: bad }), [], `position ${JSON.stringify(bad)}`);
  }
  assert.deepEqual(validate('BeanCreate', { vocabulary_version: 1, barcode: '4006381333931', open_food_facts_confirmed: true, attributes: {} }), []);
  assert.deepEqual(validate('BeanCreate', { vocabulary_version: 1, attributes: { process: 'washed', roast_level: 'medium_light' } }), []);
  assert.deepEqual(validate('Profile', { locale: 'de', consent: { contribute_to_aggregates: false } }), []);
  assert.deepEqual(validate('Barcode', '036000291452'), []);
  assert.deepEqual(validate('HealthStatus', { status: 'ok' }), []);
  assert.deepEqual(validate('Bean', validBean()), []);
  assert.deepEqual(validate('Bean', { ...validBean(), open_food_facts: { name: 'ü'.repeat(150), brand: 'x' } }), [], 'length counts code points');
  assert.deepEqual(validate('OpenFoodFactsProduct', {}), [], 'every field is optional');
});

test('schemas reject what the specification forbids', () => {
  const rejects = (name, value, why) => assert.notDeepEqual(validate(name, value), [], why);
  const brewWith = (mutate) => {
    const value = validBrew();
    mutate(value);
    return value;
  };
  rejects('BrewInput', brewWith((b) => { b.note = 'tasty'; }), 'unknown property');
  rejects('BrewInput', brewWith((b) => { b.user_id = 'abc'; }), 'user id in the body');
  rejects('BrewInput', brewWith((b) => { delete b.vocabulary_version; }), 'missing vocabulary version');
  rejects('BrewInput', brewWith((b) => { b.vocabulary_version = 9; }), 'unpublished vocabulary version');
  rejects('BrewInput', brewWith((b) => { delete b.parameters.method; }), 'method is required');
  rejects('BrewInput', brewWith((b) => { b.parameters.method = 'pour_over'; }), 'unknown method');
  rejects('BrewInput', brewWith((b) => { b.parameters.dose_dg = 49; }), 'dose below 5.0 g');
  rejects('BrewInput', brewWith((b) => { b.parameters.dose_dg = 1001; }), 'dose above 100.0 g');
  rejects('BrewInput', brewWith((b) => { b.parameters.dose_dg = 15.5; }), 'dose is integer decigrams');
  rejects('BrewInput', brewWith((b) => { b.parameters.water_g = 1501; }), 'water above range');
  rejects('BrewInput', brewWith((b) => { b.parameters.water_temp_c = 79; }), 'temperature below range');
  rejects('BrewInput', brewWith((b) => { b.parameters.water_temp_special = 'cold'; }), 'temperature and cold together');
  rejects('BrewInput', brewWith((b) => { b.parameters.brew_time_s = 0; }), 'brew time below range');
  rejects('BrewInput', brewWith((b) => { b.parameters.grind_normalised = 4.2; }), 'grind off the half step');
  rejects('BrewInput', brewWith((b) => { b.parameters.milk = true; }), 'milk is a pick list, not a toggle (ADR 0003)');
  rejects('BrewInput', brewWith((b) => { b.rating.scores.aroma = 7.3; }), 'score off the half step');
  rejects('BrewInput', brewWith((b) => { b.rating.scores.aroma = 0.5; }), 'score below 1');
  rejects('BrewInput', brewWith((b) => { b.rating.scores.aroma = 10.5; }), 'score above 10');
  rejects('BrewInput', brewWith((b) => { delete b.rating.scores.overall; }), 'a rating scores all eight criteria');
  rejects('BrewInput', brewWith((b) => { b.rating.scores.bitterness = 5; }), 'bitterness is not a criterion');
  rejects('BrewInput', brewWith((b) => { b.rating.intensities.sweetness = 'low'; }), 'sweetness is not an intensity dimension');
  rejects('BrewInput', brewWith((b) => { b.rating.flavour_notes = ['berry', 'cherry', 'plum', 'peach', 'apricot', 'apple']; }), 'six flavour notes');
  rejects('BrewInput', brewWith((b) => { b.rating.flavour_notes = ['berry', 'berry']; }), 'duplicate flavour note');
  rejects('BrewInput', brewWith((b) => { b.rating.flavour_notes = ['fruity']; }), 'a category is not a note');
  rejects('BrewInput', brewWith((b) => { b.brewed_at = 'yesterday'; }), 'timestamp is RFC 3339');
  rejects('BrewInput', brewWith((b) => { b.shelf_entry_id = 'shelf-1'; }), 'ids are ULIDs');
  rejects('Barcode', '12345678901', 'too short');
  rejects('Barcode', '12345678901234', 'too long');
  rejects('Barcode', '40063813339a1', 'not digits');
  rejects('BeanCreate', { vocabulary_version: 1, open_food_facts_confirmed: true, attributes: {} }, 'Open Food Facts hit without barcode');
  rejects('BeanCreate', { vocabulary_version: 1, attributes: { roaster: 'Acme' } }, 'roaster is not in v1');
  rejects('BeanCreate', { vocabulary_version: 1, attributes: {}, name: 'Ethiopia Guji' }, 'no Open Food Facts text');
  rejects('ShelfEntryInput', { vocabulary_version: 1, bean_id: ID, purchase_date: '20.11.2026' }, 'ISO date');
  rejects('ShelfEntryInput', { vocabulary_version: 1, bean_id: ID, purchase_date: '2026-11-20', bag_size: '250g' }, 'bag size id');
  rejects('Profile', { locale: 'fr', consent: { contribute_to_aggregates: true } }, 'no French labels');
  rejects('Profile', { locale: 'de' }, 'consent required');
  const offWith = (fields) => ({ ...validBean(), open_food_facts: { ...validBean().open_food_facts, ...fields } });
  rejects('Bean', offWith({ name: 'x'.repeat(151) }), 'name longer than 150');
  rejects('Bean', offWith({ brand: 'x'.repeat(101) }), 'brand longer than 100');
  rejects('Bean', offWith({ name: '' }), 'empty name');
  rejects('Bean', offWith({ origin: 'Guji' }), 'no other Open Food Facts text');
  rejects('Bean', offWith({ image_id: 'https://images.openfoodfacts.org/images/products/400/638/133/3931/front_de.3.400.jpg' }), 'an image URL is not an image id');
  rejects('Bean', offWith({ image_id: '01jd8z5y3v9q6m2k4n7p8r0s2v' }), 'image ids are upper-case ULIDs');
  rejects('Bean', offWith({ image_id: 'catalogue/01JD8Z5Y3V9Q6M2K4N7P8R0S2V.jpg' }), 'not a bucket key');
  rejects('Bean', offWith({ image_ref: 'https://images.openfoodfacts.org/images/products/400/638/133/3931/front_de.3.400.jpg' }), 'the old Open Food Facts image URL is gone');
  rejects('BeanCreate', { vocabulary_version: 1, attributes: {}, open_food_facts: { name: 'Ethiopia Guji' } }, 'Open Food Facts text is never sent');
  rejects('HealthStatus', { status: 'degraded' }, 'only ok');
  rejects('HealthStatus', { status: 'ok', version: '1.2.3' }, 'nothing but status');
  rejects('HealthStatus', {}, 'status required');
});

// ---- The checks themselves must be able to fail ----

test('YAML parsing fails on duplicate keys', () => {
  assert.throws(() => parseOpenApi('a: 1\na: 2\n'));
});

test('lint fails: string without enum, pattern or format, at every depth', () => {
  const problems = lintSchemas(broken((d) => {
    const s = schemas(d);
    s.Profile.properties.nickname = { type: 'string' }; // nested property
    s.Rating.properties.tags = { type: 'array', maxItems: 3, items: { type: 'string' } }; // items
    delete s.Method.enum; // a $ref'd component, reached from Brew
    s.Method.description = 'was an enum';
    d.components.parameters.CursorQuery.schema = { type: 'string' }; // parameter
    d.paths['/profile'].get.responses['200'].content['application/json'].schema = { // inline response
      type: 'object', additionalProperties: false, properties: { comment: { type: 'string' } },
    };
  }));
  assertProblem(problems, '#/components/schemas/Profile/properties/nickname: string without enum, pattern or format');
  assertProblem(problems, '#/components/schemas/Rating/properties/tags/items: string without enum, pattern or format');
  assertProblem(problems, '#/components/schemas/Method: string without enum, pattern or format');
  assertProblem(problems, '#/components/parameters/CursorQuery/schema: string without enum, pattern or format');
  assertProblem(problems, '/content/application~1json/schema/properties/comment: string without enum, pattern or format');
});

test('lint fails: weak string constraints', () => {
  const problems = lintSchemas(broken((d) => {
    const s = schemas(d);
    s.Id.pattern = '[0-9A-Z]{26}';
    s.CalendarDate.format = 'text';
    s.Locale.enum = [];
    // contentMediaType is only an exception on a CSV body.
    s.Profile.properties.blob = { type: 'string', contentMediaType: 'text/csv' };
  }));
  assertProblem(problems, '#/components/schemas/Id: pattern [0-9A-Z]{26} is not anchored');
  assertProblem(problems, '#/components/schemas/CalendarDate: format text is not one of date, date-time');
  assertProblem(problems, '#/components/schemas/Locale: enum must be a non-empty list of strings');
  assertProblem(problems, '#/components/schemas/Profile/properties/blob: string without enum, pattern or format');
});

test('lint fails: number or integer without bounds, and a float-unsafe step', () => {
  const problems = lintSchemas(broken((d) => {
    const s = schemas(d);
    delete s.WaterG.maximum;
    delete s.Score.minimum;
    s.Rating.properties.weight = { type: 'number' };
    s.DoseDg = { type: 'number', minimum: 5, maximum: 100, multipleOf: 0.1 };
    d.components.parameters.LimitQuery.schema = { type: 'integer', minimum: 1 };
  }));
  assertProblem(problems, '#/components/schemas/WaterG: integer without maximum');
  assertProblem(problems, '#/components/schemas/Score: number without minimum');
  assertProblem(problems, '#/components/schemas/Rating/properties/weight: number without minimum');
  assertProblem(problems, '#/components/schemas/Rating/properties/weight: number without maximum');
  assertProblem(problems, '#/components/schemas/DoseDg: multipleOf 0.1 is not exact');
  assertProblem(problems, '#/components/parameters/LimitQuery/schema: integer without maximum');
});

test('lint fails: open objects, unbounded arrays, untyped schemas, allOf, bad refs', () => {
  const problems = lintSchemas(broken((d) => {
    const s = schemas(d);
    delete s.Consent.additionalProperties;
    s.Intensities.additionalProperties = true;
    s.Rating.properties.extra = { type: 'object', properties: {} };
    delete s.BrewPage.properties.items.maxItems;
    s.Rating.properties.anything = {};
    s.Profile.properties.mixed = { type: ['string', 'null'], enum: ['a'] };
    s.Profile.properties.merged = { allOf: [{ $ref: '#/components/schemas/Consent' }] };
    s.Profile.properties.dangling = { $ref: '#/components/schemas/Nope' };
    s.Profile.properties.remote = { $ref: 'https://example.com/schema.json' };
    s.Profile.required.push('missing_one');
    s.BrewParameters.not = { type: 'object' };
  }));
  assertProblem(problems, '#/components/schemas/Consent: object without additionalProperties: false');
  assertProblem(problems, '#/components/schemas/Intensities: object without additionalProperties: false');
  assertProblem(problems, '#/components/schemas/Rating/properties/extra: object without additionalProperties: false');
  assertProblem(problems, '#/components/schemas/BrewPage/properties/items: array without maxItems');
  assertProblem(problems, '#/components/schemas/Rating/properties/anything: schema has no type');
  assertProblem(problems, '#/components/schemas/Profile/properties/mixed: type must be one of');
  assertProblem(problems, '#/components/schemas/Profile/properties/merged: allOf is not allowed');
  assertProblem(problems, '#/components/schemas/Profile/properties/dangling: $ref #/components/schemas/Nope does not resolve');
  assertProblem(problems, '#/components/schemas/Profile/properties/remote: $ref "https://example.com/schema.json" is not local');
  assertProblem(problems, '#/components/schemas/Profile: required property missing_one is not defined');
  assertProblem(problems, '#/components/schemas/BrewParameters/not: not may only hold { required: [...] }');
});

test('lint walks schemas reachable only through $ref, not just components', () => {
  // An inline request schema that points into a nested definition.
  const problems = lintSchemas(broken((d) => {
    d.components.requestBodies = { Odd: { content: { 'application/json': { schema: { $ref: '#/components/requestBodies/Odd/x-inner' } } } } };
    d.components.requestBodies.Odd['x-inner'] = { type: 'object', additionalProperties: false, properties: { free: { type: 'string' } } };
  }));
  assertProblem(problems, '#/components/requestBodies/Odd/x-inner/properties/free: string without enum, pattern or format');
});

test('structure check fails on invalid OpenAPI', () => {
  const problems = checkStructure(broken((d) => {
    d.openapi = '3.0.3';
    delete d.info.version;
    d.paths['/profile'].get.security = [];
    d.paths['/brews/{brew_id}'].get.parameters = [];
    d.paths['/recipes'].get.operationId = 'listBrews';
    d.paths['/profile'].put.requestBody.content = { 'text/plain': { schema: { type: 'string', pattern: '^a$' } } };
    delete d.paths['/shelf'].get.responses['401'];
    d.paths['/export'].get.responses['200'].content['text/csv'].schema = { type: 'string', pattern: '^.*$' };
    d.paths['/account'].delete.responses['204'].content = { 'application/json': { schema: { $ref: '#/components/schemas/Profile' } } };
    d.paths['/Beans/'] = d.paths['/beans'];
    d.components.schemas.Orphan = { type: 'boolean' };
    d.components.securitySchemes.bearerAuth = { type: 'apiKey', in: 'header', name: 'X-Key' };
  }));
  for (const fragment of [
    'openapi must be 3.1.x',
    'info needs title and version',
    'GET /profile: overrides security',
    'GET /brews/{brew_id}: path parameter brew_id is not declared',
    'GET /recipes: duplicate operationId listBrews',
    'PUT /profile: requestBody must be application/json only',
    'GET /shelf: no 401 response',
    'GET /export 200: a text/csv body must be exactly { type: string, contentMediaType: text/csv }',
    'DELETE /account 204: must not have content',
    'path /Beans/: must be lowercase segments',
    'components.schemas.Orphan is never used',
    'bearerAuth must be http bearer with bearerFormat JWT',
  ]) assertProblem(problems, fragment);
});

test('identity check fails on a user id in a body, query, path or parameter', () => {
  const problems = findIdentityFields(broken((d) => {
    schemas(d).BrewInput.properties.user_id = { $ref: '#/components/schemas/Id' };
    schemas(d).Profile.properties.sub = { $ref: '#/components/schemas/Id' };
    d.paths['/brews'].get.parameters.push({ name: 'userId', in: 'query', schema: { $ref: '#/components/schemas/Id' } });
    d.paths['/users/{user_id}/brews'] = { get: { operationId: 'x', responses: { 200: { description: 'x' } } } };
  }));
  assertProblem(problems, '#/components/schemas/BrewInput: property user_id');
  assertProblem(problems, '#/components/schemas/Profile: property sub');
  assertProblem(problems, 'GET /brews: parameter userId');
  assertProblem(problems, 'path /users/{user_id}/brews: segment {user_id}');
});

test('vocabulary binding fails when an enum drifts from the vocabulary', () => {
  const problems = checkVocabularyBindings(broken((d) => {
    const s = schemas(d);
    s.Method.enum = s.Method.enum.filter((id) => id !== 'siphon');
    s.MilkType.enum.push('goat');
    s.WaterType.enum.reverse();
    delete s.RoastLevel['x-vocabulary'];
    s.Process['x-vocabulary'] = 'process';
    s.Locale.enum = ['de', 'en', 'fr'];
    s.Profile.properties.theme = { type: 'string', enum: ['dark'] };
  }), context);
  assertProblem(problems, '#/components/schemas/Method: enum differs from vocabulary methods; missing siphon');
  assertProblem(problems, '#/components/schemas/MilkType: enum differs from vocabulary milk_types; not in vocabulary goat');
  assertProblem(problems, '#/components/schemas/WaterType: enum differs from vocabulary water_types; order differs');
  assertProblem(problems, '#/components/schemas/RoastLevel: enum without x-vocabulary');
  assertProblem(problems, '#/components/schemas/Process: x-vocabulary process is not a vocabulary list');
  assertProblem(problems, '#/components/schemas/Locale: enum differs from the i18n languages de, en');
  assertProblem(problems, '#/components/schemas/Profile/properties/theme: enum without x-vocabulary');
});

test('vocabulary binding fails when the vocabulary changes under the document', () => {
  // A new id in the vocabulary must show up as drift until the enum follows.
  const files = clone(loadVocabulary(1));
  files.brew.methods.push({ id: 'pour_over_cone' });
  files.brew.ranges.dose_g.maximum = 120;
  files.flavour_notes.max_picks = 3;
  const changed = { ...context, published: [{ version: 1, files }], lists: { ...context.lists, methods: files.brew.methods.map((m) => m.id) } };
  const problems = checkVocabularyBindings(doc, changed);
  assertProblem(problems, '#/components/schemas/Method: enum differs from vocabulary methods; missing pour_over_cone');
  assertProblem(problems, '#/components/schemas/DoseDg: bounds 50..1000 differ from vocabulary brew.ranges.dose_g 50..1200 (scaled by 10)');
  assertProblem(problems, '#/components/schemas/Rating/properties/flavour_notes: maxItems 5 differs from vocabulary flavour_notes.max_picks 3');
});

test('vocabulary binding fails on wrong ranges, steps, keys, limits and versions', () => {
  const problems = checkVocabularyBindings(broken((d) => {
    const s = schemas(d);
    s.DoseDg['x-vocabulary-scale'] = 1;
    s.WaterTempC.maximum = 96;
    s.Score.multipleOf = 0.25;
    s.GrindNormalised.type = 'integer';
    s.BrewTimeS.type = 'number';
    s.Rating.properties.flavour_notes.maxItems = 6;
    s.VocabularyVersion.maximum = 2;
    delete s.Intensities.properties.bitterness;
    s.WaterG['x-vocabulary-rnage'] = 'brew.ranges.water_g';
  }), context);
  assertProblem(problems, '#/components/schemas/DoseDg: bounds 50..1000 differ from vocabulary brew.ranges.dose_g 5..100');
  assertProblem(problems, '#/components/schemas/WaterTempC: bounds 80..96 differ');
  assertProblem(problems, '#/components/schemas/Score: multipleOf 0.25 differs from vocabulary step 0.5');
  assertProblem(problems, '#/components/schemas/GrindNormalised: step 0.5 is fractional, so type must be number');
  assertProblem(problems, '#/components/schemas/BrewTimeS: step 1 is whole, so type must be integer');
  assertProblem(problems, 'maxItems 6 differs from vocabulary flavour_notes.max_picks 5');
  assertProblem(problems, '#/components/schemas/VocabularyVersion: vocabulary version must be an integer from 1 to the latest published version 8');
  assertProblem(problems, '#/components/schemas/Intensities: properties acidity, body differ from vocabulary intensity_dimensions');
  assertProblem(problems, '#/components/schemas/WaterG: unknown keyword x-vocabulary-rnage');
});

// ---- Vocabulary v6: the rating scale 1 to 5 (M2-T132, ADR 0057) ----

test('only the rating scale may differ between versions; Score has the widest bounds over all of them', () => {
  assert.deepEqual(UNION_RANGES, ['criteria.scale']);
  assert.deepEqual(loadVocabulary(5).criteria.scale, { minimum: 1, maximum: 10, multipleOf: 0.5 });
  assert.deepEqual(loadVocabulary(6).criteria.scale, { minimum: 1, maximum: 5, multipleOf: 0.5 });
  const { Score } = schemas(doc);
  assert.deepEqual([Score.minimum, Score.maximum, Score.multipleOf], [1, 10, 0.5]);
  // The bounds of the latest version alone would refuse stored ratings of v1 to v5.
  assertProblem(
    checkVocabularyBindings(broken((d) => { schemas(d).Score.maximum = 5; }), context),
    '#/components/schemas/Score: bounds 1..5 differ from vocabulary criteria.scale 1..10',
  );
  // The union is taken over both ends: a version with a wider minimum widens it.
  const lower = { ...context, published: clone(context.published) };
  lower.published.at(-1).files.criteria.scale.minimum = 0;
  assertProblem(checkVocabularyBindings(doc, lower), '#/components/schemas/Score: bounds 1..10 differ from vocabulary criteria.scale 0..10');
});

test('any other range that differs between published versions still fails, and so does another step of the scale', () => {
  const changed = (mutate) => {
    const copy = { ...context, published: clone(context.published) };
    mutate(copy.published.at(-1).files);
    return checkVocabularyBindings(doc, copy);
  };
  const brewRanges = Object.keys(loadVocabulary(6).brew.ranges);
  assert.ok(brewRanges.length > 0);
  for (const name of brewRanges) {
    assertProblem(changed((files) => { files.brew.ranges[name].maximum += 1; }), `range brew.ranges.${name} differs between published versions`);
  }
  assertProblem(
    changed((files) => { files.feedback.ranges.feedback_satisfaction.maximum = 4; }),
    'range feedback.ranges.feedback_satisfaction differs between published versions',
  );
  assertProblem(changed((files) => { files.criteria.scale.multipleOf = 1; }), 'range criteria.scale differs between published versions');
});

test('vocabulary binding fails on a request without its vocabulary version, and on an unused range', () => {
  const problems = checkVocabularyBindings(broken((d) => {
    const s = schemas(d);
    delete s.RecipeInput.properties.vocabulary_version;
    s.RecipeInput.required = ['parameters'];
    s.ShelfEntryInput.required = s.ShelfEntryInput.required.filter((name) => name !== 'vocabulary_version');
    delete s.BrewParameters.properties.brew_time_s;
    delete s.BrewTimeS;
  }), context);
  assertProblem(problems, 'POST /recipes: request carries vocabulary values but no required vocabulary_version');
  assertProblem(problems, 'PUT /recipes/{recipe_id}: request carries vocabulary values but no required vocabulary_version');
  assertProblem(problems, 'POST /shelf: request carries vocabulary values but no required vocabulary_version');
  assertProblem(problems, 'vocabulary range brew.ranges.brew_time_s is not used by any schema');
});

test('schema compile fails on a misspelt JSON Schema keyword', () => {
  const problems = checkOpenApi(broken((d) => { schemas(d).WaterG.maximun = 1500; }), context);
  assertProblem(problems, 'schemas do not compile as JSON Schema 2020-12');
});

test('lint fails: wide or unbounded string patterns', () => {
  const cases = [
    ['^.*$', 'wide class .'],
    ['^.{1,10}$', 'wide class .'],
    ['^\\S{1,10}$', 'wide class \\S'],
    ['^\\w{1,10}$', 'wide class \\w'],
    ['^\\D{1,10}$', 'wide class \\D'],
    ['^[\\s]{1,10}$', 'wide class \\s'],
    ['^\\p{L}{1,10}$', 'wide class \\p'],
    ['^[^<>]{1,10}$', 'negated class'],
    ['^[a-z]*$', 'unbounded quantifier *'],
    ['^[a-z]+$', 'unbounded quantifier +'],
    ['^[a-z]{3,}$', 'unbounded quantifier {n,}'],
    ['^[a-z$', 'not a valid regular expression'],
  ];
  for (const [pattern, fragment] of cases) assertProblem(patternProblems(pattern), fragment);
  // Escaped or in-class characters are literal and fine.
  assert.deepEqual(patternProblems('^[.+*]{1,3}\\.[0-9]{2}$'), []);
  // The patterns in openapi.yaml pass.
  const s = schemas(doc);
  for (const name of ['Id', 'Barcode', 'Cursor']) assert.deepEqual(patternProblems(s[name].pattern), [], name);
  // And lintSchemas reports them on the schema.
  const problems = lintSchemas(broken((d) => { schemas(d).Cursor.pattern = '^.*$'; }));
  assertProblem(problems, '#/components/schemas/Cursor: pattern ^.*$ uses the wide class .');
  assertProblem(problems, '#/components/schemas/Cursor: pattern ^.*$ has the unbounded quantifier *');
});

test('lint fails: any schema keyword outside the allowlist', () => {
  const problems = lintSchemas(broken((d) => {
    const s = schemas(d);
    s.Rating.properties.flavour_notes.prefixItems = [{ type: 'string' }];
    s.Rating.properties.flavour_notes.contains = { type: 'string' };
    s.BrewParameters.if = { required: ['method'] };
    s.BrewParameters.then = { properties: { free: { type: 'string' } } };
    s.BrewParameters.else = {};
    s.BeanCreate.dependentSchemas = { barcode: { properties: { name: { type: 'string' } } } };
    s.Profile.propertyNames = { pattern: '^.*$' };
    s.Consent.unevaluatedProperties = { type: 'string' };
    s.Scores.patternProperties = { '^x': { type: 'string' } };
    s.WaterG.exclusiveMinimum = 1;
    s.WaterG.exclusiveMaximum = 1501;
  }));
  for (const [where, keyword] of [
    ['Rating/properties/flavour_notes', 'prefixItems'],
    ['Rating/properties/flavour_notes', 'contains'],
    ['BrewParameters', 'if'],
    ['BrewParameters', 'then'],
    ['BrewParameters', 'else'],
    ['BeanCreate', 'dependentSchemas'],
    ['Profile', 'propertyNames'],
    ['Consent', 'unevaluatedProperties'],
    ['Scores', 'patternProperties'],
    ['WaterG', 'exclusiveMinimum'],
    ['WaterG', 'exclusiveMaximum'],
  ]) assertProblem(problems, `#/components/schemas/${where}: keyword ${keyword} is not allowed`);
});

test('identity check matches user, owner, sub and uid as whole tokens, after camelCase', () => {
  for (const name of ['user', 'userId', 'userID', 'user_id', 'UserId', 'ownerId', 'owner', 'cognito_sub', 'cognitoSub', 'sub', 'uid', 'apple-uid', 'userid', 'subject', 'account_id', 'users']) {
    assert.ok(isIdentityName(name), `${name} must be rejected`);
  }
  for (const name of ['subscription', 'subscription_status', 'substitute', 'fluid', 'guide', 'bean_id', 'shelf_entry_id', 'cursor', 'account', 'vocabulary_version', 'next_cursor', 'buy_again', 'water_temp_special']) {
    assert.ok(!isIdentityName(name), `${name} must be allowed`);
  }
  const problems = findIdentityFields(broken((d) => {
    schemas(d).BrewInput.properties.ownerId = { $ref: '#/components/schemas/Id' };
    schemas(d).Profile.properties.cognito_sub = { $ref: '#/components/schemas/Id' };
    d.components.parameters.CursorQuery.name = 'uid';
    schemas(d).Profile.properties.subscription = { type: 'boolean' };
  }));
  assertProblem(problems, '#/components/schemas/BrewInput: property ownerId');
  assertProblem(problems, '#/components/schemas/Profile: property cognito_sub');
  assertProblem(problems, 'components.parameters.CursorQuery: parameter uid');
  assert.ok(!hasProblem(problems, 'subscription'), 'subscription is not an identity field');
});

// ---- Exception 1: response-only Open Food Facts text (ADR 0005) ----

const freeText = (extra = {}) => ({ type: 'string', maxLength: 10, readOnly: true, 'x-free-text-from': 'open_food_facts', ...extra });

test('free-text exception fails: marked text reachable from any request, through $ref, items, parameters or any keyword', () => {
  const problems = findRequestFreeText(broken((d) => {
    const s = schemas(d);
    // The response-only group put into a request through $ref.
    s.BeanCreate.properties.open_food_facts = { $ref: '#/components/schemas/OpenFoodFactsProduct' };
    // Inline, nested in array items, in a schema shared by several requests.
    s.BrewParameters.properties.label = { type: 'array', maxItems: 2, items: freeText() };
    // A query parameter.
    d.components.parameters.CursorQuery.schema = freeText();
    // An unused request body component that reaches the bean response.
    d.components.requestBodies = { Unused: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Bean' } } } } };
    // Hidden under a keyword the lint does not walk.
    s.Consent['x-hidden'] = { $ref: '#/components/schemas/OpenFoodFactsProduct' };
  }));
  for (const fragment of [
    '#/components/schemas/OpenFoodFactsProduct/properties/name: free text from open_food_facts is reachable from the POST /beans request body',
    '#/components/schemas/OpenFoodFactsProduct/properties/brand: free text from open_food_facts is reachable from the POST /beans request body',
    '#/components/schemas/BrewParameters/properties/label/items: free text from open_food_facts is reachable from the POST /brews request body',
    '#/components/schemas/BrewParameters/properties/label/items: free text from open_food_facts is reachable from the PUT /recipes/{recipe_id} request body',
    '#/components/parameters/CursorQuery/schema: free text from open_food_facts is reachable from GET /shelf parameters',
    '#/components/parameters/CursorQuery/schema: free text from open_food_facts is reachable from components.parameters.CursorQuery',
    '#/components/schemas/OpenFoodFactsProduct/properties/name: free text from open_food_facts is reachable from components.requestBodies.Unused',
    '#/components/schemas/OpenFoodFactsProduct/properties/name: free text from open_food_facts is reachable from the PUT /profile request body',
  ]) assertProblem(problems, fragment);
  // The same document is also rejected by the CLI's full run.
  assert.ok(checkOpenApi(broken((d) => {
    schemas(d).BeanAttributes.properties.roaster = freeText();
  }), context).some((p) => p.includes('reachable from the POST /beans request body')));
});

test('free-text exception fails: a response string without the marker, and every malformed marker', () => {
  const problems = lintSchemas(broken((d) => {
    const f = schemas(d).OpenFoodFactsProduct.properties;
    f.unmarked = { type: 'string', maxLength: 10 };
    delete f.name.maxLength;
    f.brand.maxLength = FREE_TEXT_MAX_LENGTH + 1;
    f.brand['x-free-text-from'] = 'user';
    f.writable = { type: 'string', maxLength: 10, 'x-free-text-from': 'open_food_facts' };
    f.image_id = { type: 'string', pattern: '^[0-9]{3}$', readOnly: true, maxLength: 120, 'x-free-text-from': 'open_food_facts' };
    f.count = { type: 'integer', minimum: 0, maximum: 9, readOnly: true, 'x-free-text-from': 'open_food_facts' };
    f.short = freeText({ minLength: 11 });
    schemas(d).Bean.properties.verified.readOnly = true;
  }));
  const at = (name) => `#/components/schemas/OpenFoodFactsProduct/properties/${name}`;
  for (const fragment of [
    `${at('unmarked')}: string without enum, pattern or format`,
    `${at('name')}: free text needs a maxLength from 1 to ${FREE_TEXT_MAX_LENGTH}`,
    `${at('brand')}: free text needs a maxLength from 1 to ${FREE_TEXT_MAX_LENGTH}`,
    `${at('brand')}: x-free-text-from "user" is not one of open_food_facts`,
    `${at('writable')}: free text needs readOnly: true`,
    `${at('image_id')}: x-free-text-from is only for a string without enum, pattern, format or contentMediaType`,
    `${at('count')}: x-free-text-from is only allowed on a string`,
    `${at('short')}: free text minLength must be an integer from 0 to maxLength`,
    '#/components/schemas/Bean/properties/verified: readOnly is only used on response-only free text',
  ]) assertProblem(problems, fragment);
});

test('free-text exception passes: the same marked field in a response only', () => {
  const changed = broken((d) => {
    d.paths['/profile'].get.responses['200'].content['application/json'].schema = {
      type: 'object', additionalProperties: false, properties: { title: freeText() },
    };
  });
  assert.deepEqual(lintSchemas(changed), []);
  assert.deepEqual(findRequestFreeText(changed), []);
});

// ---- Exception 2: GET /health without the token (ADR 0007) ----

test('health exception fails: any other route or method without the bearer token', () => {
  const problems = checkStructure(broken((d) => {
    d.paths['/profile'].get.security = [];
    d.paths['/brews'].get.security = [{}];
    d.paths['/shelf'].get.security = [{ bearerAuth: [] }, {}];
    d.paths['/health'].post = { ...clone(d.paths['/health'].get), operationId: 'postHealth' };
    d.paths['/healthz'] = { get: { ...clone(d.paths['/health'].get), operationId: 'getHealthz' } };
  }));
  for (const fragment of [
    'GET /profile: overrides security',
    'GET /brews: overrides security',
    'GET /shelf: overrides security',
    'POST /health: overrides security',
    'POST /health: no 401 response',
    'GET /healthz: overrides security',
    'GET /healthz: no 401 response',
    "#/paths/~1healthz/get/responses/200/content/application~1json/schema: #/components/schemas/HealthStatus is the body of GET /health and may not be used anywhere else",
  ]) assertProblem(problems, fragment);
});

test('health exception fails: GET /health with the token, input, other responses or another body', () => {
  const problems = checkStructure(broken((d) => {
    const health = d.paths['/health'].get;
    health.security = [{ bearerAuth: [] }];
    health.parameters = [{ $ref: '#/components/parameters/CursorQuery' }];
    health.requestBody = { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Profile' } } } };
    health.responses['404'] = { description: 'x' };
    health.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/Profile' };
    d.paths['/profile'].get.responses['200'].content['application/json'].schema = { $ref: '#/components/schemas/HealthStatus' };
  }));
  for (const fragment of [
    'GET /health: must declare security: []',
    'GET /health: the unauthenticated route takes no parameters',
    'GET /health: the unauthenticated route takes no request body',
    'GET /health: the unauthenticated route returns 200 and 429 only',
    'GET /health: 200 must return application/json with $ref #/components/schemas/HealthStatus',
    '#/components/schemas/HealthStatus is the body of GET /health and may not be used anywhere else',
  ]) assertProblem(problems, fragment);
  assertProblem(checkStructure(broken((d) => { delete d.paths['/health'].get.security; })), 'GET /health: must declare security: []');
  assertProblem(checkStructure(broken((d) => { delete d.paths['/health']; })), 'GET /health: missing');
});

test('health exception fails: the status enum changes, loses its tag or is used elsewhere', () => {
  const problems = checkVocabularyBindings(broken((d) => {
    const s = schemas(d);
    s.HealthStatus.properties.status.enum = ['ok', 'degraded'];
    s.Profile.properties.status = { type: 'string', enum: ['ok'], 'x-health-status': true };
  }), context);
  assertProblem(problems, '#/components/schemas/HealthStatus/properties/status: the health status enum must be exactly [ok]');
  assertProblem(problems, '#/components/schemas/Profile/properties/status: x-health-status is only allowed on #/components/schemas/HealthStatus/properties/status');
  const untagged = checkVocabularyBindings(broken((d) => { delete schemas(d).HealthStatus.properties.status['x-health-status']; }), context);
  assertProblem(untagged, '#/components/schemas/HealthStatus/properties/status: enum without x-vocabulary');
});

test('health exception fails: HealthStatus grows a property, loses required or additionalProperties, or /health gets another method', () => {
  const extra = checkStructure(broken((d) => {
    schemas(d).HealthStatus.properties.version = { type: 'string', enum: ['1'], 'x-vocabulary': 'methods' };
  }));
  assertProblem(extra, 'components.schemas.HealthStatus: must have exactly one property, status');
  const emptyRequired = checkStructure(broken((d) => { schemas(d).HealthStatus.required = []; }));
  assertProblem(emptyRequired, 'components.schemas.HealthStatus: required must be exactly [status]');
  const noRequired = checkStructure(broken((d) => { delete schemas(d).HealthStatus.required; }));
  assertProblem(noRequired, 'components.schemas.HealthStatus: must hold exactly type, additionalProperties, required and properties');
  const open = checkStructure(broken((d) => { delete schemas(d).HealthStatus.additionalProperties; }));
  assertProblem(open, 'components.schemas.HealthStatus: must be an object with additionalProperties: false');
  const loose = checkStructure(broken((d) => { schemas(d).HealthStatus.properties.status = { type: 'string', pattern: '^[a-z]{1,10}$' }; }));
  assertProblem(loose, 'components.schemas.HealthStatus.properties.status: must be exactly { type: string, enum: [ok], x-health-status: true }');
  // A POST /health with the bearer token and a 401 is a well-formed operation,
  // and still fails: /health has GET only.
  const post = checkStructure(broken((d) => {
    d.paths['/health'].post = {
      operationId: 'postHealth',
      responses: { 204: { description: 'x' }, 401: { $ref: '#/components/responses/Unauthorized' } },
    };
  }));
  assert.deepEqual(post, ['POST /health: /health has GET only (docs/decisions/0007-unauthenticated-health-route.md)']);
  assert.deepEqual(checkStructure(doc), []);
});

// ---- The paid tier: entitlement and subscription routes (M4-T2, ADR 0046) ----

const responseCodes = (route, method) => Object.keys(doc.paths[route][method].responses).sort();

test('Profile gains a read-only entitlement; the PUT /profile request schema has none (invariant 3)', () => {
  const s = schemas(doc);
  assert.deepEqual(Object.keys(s.Profile.properties), ['locale', 'consent', 'entitlement', 'sharing', 'agreements']);
  assert.deepEqual(s.Profile.required, ['locale', 'consent']);
  assert.deepEqual(Object.keys(s.ProfileInput.properties), ['locale', 'consent']);
  assert.equal(s.ProfileInput.additionalProperties, false);
  assert.equal(doc.paths['/profile'].put.requestBody.content['application/json'].schema.$ref, '#/components/schemas/ProfileInput');
  assert.equal(doc.paths['/profile'].put.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/Profile');
  assert.equal(doc.paths['/profile'].get.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/Profile');
  // No schema reachable from a request body of any route has a property called entitlement.
  const ajv = compileComponentSchemas(doc);
  const body = { locale: 'de', consent: { contribute_to_aggregates: true } };
  assert.deepEqual(ajv('ProfileInput', body), []);
  assert.notDeepEqual(ajv('ProfileInput', { ...body, entitlement: { state: 'subscribed' } }), []);
  assert.deepEqual(ajv('Profile', { ...body, entitlement: { state: 'subscribed' } }), []);
  // The CSV export lists the profile by ProfileInput: the entitlement is derived, not exported.
  assert.equal(CSV_EXPORT.itemTypes.profile.schema, 'ProfileInput');
});

test('Entitlement: state is one of trial, subscribed, expired, free; the two dates are date format and optional', () => {
  const e = schemas(doc).Entitlement;
  assert.deepEqual(e.required, ['state']);
  assert.deepEqual(schemas(doc).EntitlementState.enum, ['trial', 'subscribed', 'expired', 'free']);
  assert.deepEqual(schemas(doc).EntitlementState.enum, API_ENUMS.entitlement_state);
  assert.equal(e.properties.trial_ends_on.$ref, '#/components/schemas/CalendarDate');
  assert.equal(e.properties.expires_on.$ref, '#/components/schemas/CalendarDate');
  assert.equal(schemas(doc).CalendarDate.format, 'date');
  const ajv = compileComponentSchemas(doc);
  assert.deepEqual(ajv('Entitlement', { state: 'free' }), []);
  assert.deepEqual(ajv('Entitlement', { state: 'trial', trial_ends_on: '2026-12-31' }), []);
  assert.notDeepEqual(ajv('Entitlement', { state: 'gold' }), []);
  assert.notDeepEqual(ajv('Entitlement', { state: 'free', extra: 1 }), []);
  assert.notDeepEqual(ajv('Entitlement', {}), []);
});

test('subscription record lists: products, sources and environments are closed lists of the protocol (x-api-enum)', () => {
  const s = schemas(doc);
  assert.deepEqual(s.SubscriptionProduct.enum, API_ENUMS.subscription_product);
  assert.deepEqual(s.SubscriptionSource.enum, ['apple_transaction']);
  assert.deepEqual(s.SubscriptionEnvironment.enum, ['sandbox', 'production']);
  assert.deepEqual(s.Subscription.required, ['product_id', 'expires_at', 'source', 'environment']);
  assert.equal(s.Subscription.properties.expires_at.$ref, '#/components/schemas/Timestamp');
  for (const ids of Object.values(API_ENUMS)) {
    for (const id of ids) assert.match(id, /^[a-z][a-z0-9_]*$/);
  }
});

test('POST /subscription/transactions: authenticated, one signed string in, the entitlement out, 409 for an owned transaction', () => {
  const op = doc.paths['/subscription/transactions'].post;
  assert.deepEqual(Object.keys(doc.paths['/subscription/transactions']), ['post']);
  assert.equal(op.security, undefined);
  assert.equal(op.requestBody.content['application/json'].schema.$ref, '#/components/schemas/SubscriptionTransactionRequest');
  assert.equal(op.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/Entitlement');
  assert.deepEqual(responseCodes('/subscription/transactions', 'post'), ['200', '400', '401', '409', '429']);
  const request = schemas(doc).SubscriptionTransactionRequest;
  assert.deepEqual(Object.keys(request.properties), ['signed_transaction']);
  assert.equal(request.additionalProperties, false);
});

test('POST /apple/notifications: no token, one signed string in, 200 with an empty body, 400 on a bad signature', () => {
  const op = doc.paths['/apple/notifications'].post;
  assert.deepEqual(Object.keys(doc.paths['/apple/notifications']), ['post']);
  assert.deepEqual(op.security, []);
  assert.equal(op.parameters, undefined);
  assert.equal(op.requestBody.content['application/json'].schema.$ref, '#/components/schemas/AppleNotificationRequest');
  assert.equal(op.responses['200'].content, undefined);
  assert.deepEqual(responseCodes('/apple/notifications', 'post'), ['200', '400', '429']);
  assert.equal(op.responses['401'], undefined);
  const request = schemas(doc).AppleNotificationRequest;
  assert.deepEqual(Object.keys(request.properties), ['signedPayload']);
  assert.deepEqual(request.required, ['signedPayload']);
  assert.equal(request.additionalProperties, false);
  // Neither 400 describes the input as echoed.
  for (const route of ['/apple/notifications', '/subscription/transactions']) {
    assert.match(doc.paths[route].post.responses['400'].description, /never echoes the input/);
  }
});

test('the signed strings are bounded by pattern and length, and are the only new string fields without a vocabulary list', () => {
  assert.deepEqual(SIGNED_STRING_SCHEMAS, ['SignedTransaction', 'SignedNotification']);
  const s = schemas(doc);
  const jws = (max) => `^[A-Za-z0-9_-]{1,${max}}\\.[A-Za-z0-9_-]{1,${max}}\\.[A-Za-z0-9_-]{1,${max}}$`;
  for (const name of SIGNED_STRING_SCHEMAS) {
    assert.deepEqual(Object.keys(s[name]).sort(), ['description', 'maxLength', 'pattern', 'type']);
    assert.equal(s[name].type, 'string');
    assert.equal(s[name].pattern, jws(s[name].maxLength));
  }
  assert.equal(s.SignedTransaction.maxLength, 16384);
  assert.equal(s.SignedNotification.maxLength, 32768);
  // A compact JWS passes, anything else fails.
  const ajv = compileComponentSchemas(doc);
  const part = 'eyJhbGciOiJFUzI1NiJ9';
  assert.deepEqual(ajv('SignedTransaction', `${part}.${part}.${part}`), []);
  for (const bad of ['', 'a.b', 'a.b.c.d', 'a b.c.d', 'a..c', '<script>.a.b', `${'a'.repeat(16385)}.b.c`]) {
    assert.notDeepEqual(ajv('SignedTransaction', bad), [], JSON.stringify(bad.slice(0, 20)));
  }
  assert.notDeepEqual(ajv('SignedNotification', `${'a'.repeat(32769)}.b.c`), []);
  // Every other string of the document that is new in this task is an enum, a date or an id: the
  // free-text lint passes with no new exception, and no string schema other than these two is a JWS.
  assert.deepEqual(lintSchemas(doc), []);
  const jwsLike = Object.entries(s).filter(([, v]) => typeof v.pattern === 'string' && v.maxLength !== undefined && v.pattern.includes('\\.')).map(([k]) => k);
  assert.deepEqual(jwsLike.sort(), [...SIGNED_STRING_SCHEMAS].sort());
});

test('notification exception fails: a token-less route, body or answer that is not the documented one', () => {
  const notify = '/apple/notifications';
  assertProblem(checkStructure(broken((d) => { delete d.paths[notify].post.security; })), 'POST /apple/notifications: must declare security: []');
  assertProblem(checkStructure(broken((d) => { delete d.paths[notify]; })), 'POST /apple/notifications: missing');
  assertProblem(checkStructure(broken((d) => { d.paths[notify].put = { ...clone(d.paths[notify].post), operationId: 'putAppleNotification' }; })), 'PUT /apple/notifications: /apple/notifications has POST only');
  assertProblem(checkStructure(broken((d) => { d.paths[notify].post.responses['200'].content = { 'application/json': { schema: { $ref: '#/components/schemas/Entitlement' } } }; })), 'POST /apple/notifications: 200 must have an empty body');
  assertProblem(checkStructure(broken((d) => { d.paths[notify].post.responses['404'] = { description: 'x' }; })), 'POST /apple/notifications: the unauthenticated route returns 200, 400 and 429 only');
  assertProblem(checkStructure(broken((d) => { d.paths[notify].post.parameters = [{ $ref: '#/components/parameters/CursorQuery' }]; })), 'takes no parameters');
  assertProblem(checkStructure(broken((d) => { d.paths[notify].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/Profile' }; })), 'POST /apple/notifications: the request body must be application/json with $ref #/components/schemas/AppleNotificationRequest');
  assertProblem(checkStructure(broken((d) => { d.paths['/subscription/transactions'].post.security = []; })), 'POST /subscription/transactions: overrides security');
  assertProblem(checkStructure(broken((d) => { d.paths['/subscription/transactions'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/AppleNotificationRequest' }; })), 'AppleNotificationRequest is the body of POST /apple/notifications and may not be used anywhere else');
  // The body schema cannot grow a field, loosen its string or change its bounds.
  assertProblem(checkStructure(broken((d) => { schemas(d).AppleNotificationRequest.properties.note = { $ref: '#/components/schemas/CalendarDate' }; })), 'must have exactly one property, signedPayload');
  assertProblem(checkStructure(broken((d) => { delete schemas(d).AppleNotificationRequest.additionalProperties; })), 'AppleNotificationRequest: must be an object');
  assertProblem(checkStructure(broken((d) => { schemas(d).SignedNotification.maxLength = 1000000; })), 'maxLength must be an integer from 1 to');
  assertProblem(checkStructure(broken((d) => { schemas(d).SignedNotification.pattern = '^[A-Za-z0-9_.-]{1,32768}$'; })), 'pattern must be the compact JWS form');
  assertProblem(checkStructure(broken((d) => { schemas(d).SignedNotification.enum = ['x']; })), 'must be a string with exactly pattern and maxLength');
  assertProblem(lintSchemas(broken((d) => { delete schemas(d).SignedNotification.pattern; })), 'string without enum, pattern or format');
  assertProblem(lintSchemas(broken((d) => { schemas(d).SignedTransaction.pattern = '^[A-Za-z0-9_.-]+$'; })), 'unbounded quantifier');
});

test('x-api-enum fails: a changed list, an unknown list, a missing tag, a list no schema uses', () => {
  assertProblem(checkVocabularyBindings(broken((d) => { schemas(d).EntitlementState.enum = ['trial', 'subscribed', 'expired', 'free', 'gold']; }), context), 'enum differs from x-api-enum entitlement_state');
  assertProblem(checkVocabularyBindings(broken((d) => { schemas(d).EntitlementState['x-api-enum'] = 'colours'; }), context), 'x-api-enum "colours" is not one of');
  assertProblem(checkVocabularyBindings(broken((d) => { delete schemas(d).SubscriptionSource['x-api-enum']; }), context), 'enum without x-vocabulary');
  assertProblem(checkVocabularyBindings(broken((d) => { schemas(d).Locale['x-api-enum'] = 'entitlement_state'; schemas(d).Locale['x-i18n-languages'] = true; }), context), 'together with x-i18n-languages');
  assertProblem(checkVocabularyBindings(broken((d) => { delete schemas(d).SubscriptionEnvironment; delete schemas(d).Subscription.properties.environment; schemas(d).Subscription.required = ['product_id', 'expires_at', 'source']; }), context), 'x-api-enum list subscription_environment is not used by any schema');
  assertProblem(checkVocabularyBindings(broken((d) => { schemas(d).Id['x-api-enum'] = 'subscription_source'; }), context), 'without enum');
});

// ---- Raw response bodies: CSV export and catalogue images (ADR 0011) ----

test('raw body check fails: another media type, a JPEG body with more than its media type, a JPEG request', () => {
  const problems = checkStructure(broken((d) => {
    const image = d.paths['/catalogue_images/{image_id}'].get;
    image.responses['200'].content = { 'image/png': { schema: { type: 'string', contentMediaType: 'image/png' } } };
    d.paths['/export'].get.responses['200'].content['text/csv'].schema = { type: 'string', contentMediaType: 'text/csv', maxLength: 10 };
    d.paths['/profile'].get.responses['200'].content = { 'image/jpeg': { schema: { type: 'string', contentMediaType: 'image/png' } } };
    d.paths['/profile'].put.requestBody.content = { 'image/jpeg': { schema: { type: 'string', contentMediaType: 'image/jpeg' } } };
    // image/webp is restricted like image/jpeg: exactly { type, contentMediaType }, never a request body.
    d.paths['/catalogue_pictures/{image_id}'].get.responses['200'].content['image/webp'].schema = { type: 'string', contentMediaType: 'image/webp', maxLength: 10 };
    d.paths['/profile'].post = { ...d.paths['/profile'].put, operationId: 'webpUpload', requestBody: { required: true, content: { 'image/webp': { schema: { type: 'string', contentMediaType: 'image/webp' } } } } };
  }));
  for (const fragment of [
    'GET /catalogue_images/{image_id} 200: media type image/png is not allowed',
    'GET /export 200: a text/csv body must be exactly { type: string, contentMediaType: text/csv }',
    'GET /profile 200: a image/jpeg body must be exactly { type: string, contentMediaType: image/jpeg }',
    'PUT /profile: requestBody must be application/json only',
    'GET /catalogue_pictures/{image_id} 200: a image/webp body must be exactly { type: string, contentMediaType: image/webp }',
    'POST /profile: requestBody must be application/json only',
  ]) assertProblem(problems, fragment);
  // contentMediaType that is not the body's own media type is a plain string, which the lint refuses.
  const lint = lintSchemas(broken((d) => {
    d.paths['/profile'].get.responses['200'].content = { 'application/json': { schema: { type: 'string', contentMediaType: 'image/jpeg' } } };
  }));
  assertProblem(lint, '/content/application~1json/schema: string without enum, pattern or format');
});

test('raw body check fails: a JPEG or CSV body anywhere a client sends data (requestBodies, callbacks, webhooks)', () => {
  const op = () => ({ operationId: 'x', responses: { 204: { description: 'x' }, 401: { $ref: '#/components/responses/Unauthorized' } } });
  for (const mediaType of ['image/jpeg', 'image/webp', 'text/csv']) {
    const raw = () => ({ required: true, content: { [mediaType]: { schema: { type: 'string', contentMediaType: mediaType } } } });
    const cases = [
      ['an unused components.requestBodies entry', (d) => { d.components.requestBodies = { Upload: raw() }; },
        '#/components/requestBodies/Upload/content/'],
      ['a callback requestBody', (d) => {
        d.paths['/brews'].post.callbacks = { done: { '{$request.body#/url}': { post: { ...op(), requestBody: raw() } } } };
      }, '#/paths/~1brews/post/callbacks/done/'],
      ['a webhook requestBody', (d) => { d.webhooks = { photo: { post: { ...op(), operationId: 'photoHook', requestBody: raw() } } }; },
        '#/webhooks/photo/post/requestBody/content/'],
      ['a components.responses body', (d) => {
        d.components.responses.Raw = { description: 'x', content: { [mediaType]: { schema: { type: 'string', contentMediaType: mediaType } } } };
      }, '#/components/responses/Raw/content/'],
    ];
    for (const [name, mutate, where] of cases) {
      const changed = broken(mutate);
      const problems = checkOpenApi(changed, context);
      assert.ok(
        problems.some((p) => p.startsWith(where) && p.endsWith(': string without enum, pattern or format')),
        `${mediaType} in ${name}:\n${problems.join('\n')}`,
      );
    }
  }
  // The real raw bodies, directly under an operation's response, still pass.
  assert.deepEqual(lintSchemas(doc), []);
});

// ---- Vocabulary v2: published on 2026-11-25 and bound (ADR 0004, 0006, 0011) ----

test('v2 is bound: origin, species and variety are in BeanAttributes, and the version allows 8', () => {
  const s = schemas(doc);
  assert.equal(s.VocabularyVersion.maximum, 8);
  assert.deepEqual(s.BeanAttributes.properties, {
    process: { $ref: '#/components/schemas/Process' },
    roast_level: { $ref: '#/components/schemas/RoastLevel' },
    origin: { $ref: '#/components/schemas/Origin' },
    species: { $ref: '#/components/schemas/Species' },
    variety: { $ref: '#/components/schemas/Variety' },
  });
  const lists = collectIds(loadVocabulary(2)).lists;
  assert.deepEqual([s.Origin['x-vocabulary'], s.Origin.enum], ['origins', lists.origins]);
  // The enum spans versions (ids are never reused), so v3's other follows v2's unknown.
  assert.deepEqual([s.Species['x-vocabulary'], s.Species.enum], ['species', [...lists.species, 'other']]);
  assert.deepEqual([s.Variety['x-vocabulary'], s.Variety.enum], ['varieties', lists.varieties]);
  // v3 is published and bound (M2-T4): no list is left that only a draft has.
  assert.deepEqual(context.draftLists, {});
});

test('v2 bean attributes: the schema accepts v2 ids and rejects anything else', () => {
  assert.deepEqual(validate('BeanCreate', { vocabulary_version: 2, attributes: { origin: 'costa_rica', species: 'arabica', variety: 'geisha', process: 'honey' } }), []);
  assert.deepEqual(validate('BeanCreate', { vocabulary_version: 2, attributes: { origin: 'hawaii', variety: 'java', species: 'arabica_robusta_blend' } }), []);
  const rejects = (value, why) => assert.notDeepEqual(validate('BeanCreate', value), [], why);
  rejects({ vocabulary_version: 2, attributes: { origin: 'Costa Rica' } }, 'origin is an id');
  rejects({ vocabulary_version: 2, attributes: { variety: 'robusta' } }, 'robusta is a species, not a variety');
  rejects({ vocabulary_version: 2, attributes: { species: 'canephora' } }, 'not a species id');
  rejects({ vocabulary_version: 2, attributes: { country: 'indonesia' } }, 'the country is derived from the vocabulary, never sent');
  rejects({ vocabulary_version: 9, attributes: {} }, 'v9 is not published');
  // The schema is the union over versions, so origin with version 1 passes
  // here; the server rejects it, because v1 has no origins (ADR 0004, M1-T5).
  assert.deepEqual(validate('BeanCreate', { vocabulary_version: 1, attributes: { origin: 'kenya' } }), []);
});

test('once a later version is published, the contract fails until it is bound and allowed', () => {
  // A made-up v9 that adds a list, published.
  const v9 = clone(loadVocabulary(8));
  for (const file of Object.values(v9)) { file.version = 9; file.status = 'published'; }
  v9.bean.altitudes = [{ id: 'low' }, { id: 'high' }];
  const versions = [1, 2, 3, 4, 5, 6, 7, 8].map((version) => ({ version, files: loadVocabulary(version) }));
  const published = buildVocabularyContext([...versions, { version: 9, files: v9 }], context.languages);
  assert.equal(published.latestPublished, 9);
  const problems = checkVocabularyBindings(doc, published);
  assertProblem(problems, 'vocabulary list altitudes is not used by any schema');
  assertProblem(problems, 'vocabulary version must be an integer from 1 to the latest published version 9');
  // While it is a draft, its new list cannot be bound.
  for (const file of Object.values(v9)) file.status = 'draft';
  const draft = buildVocabularyContext([...versions, { version: 9, files: v9 }], context.languages);
  assert.equal(draft.latestPublished, 8);
  assert.deepEqual(draft.draftLists, { altitudes: 9 });
  const bound = broken((d) => {
    schemas(d).Altitude = { type: 'string', enum: ['low', 'high'], 'x-vocabulary': 'altitudes' };
    schemas(d).BeanAttributes.properties.altitude = { $ref: '#/components/schemas/Altitude' };
  });
  assertProblem(checkVocabularyBindings(bound, draft), '#/components/schemas/Altitude: x-vocabulary altitudes is only in draft vocabulary v9; bind it when v9 is published');
});

test('v2 lists must stay bound and in step with the vocabulary', () => {
  const unbound = checkVocabularyBindings(broken((d) => {
    const s = schemas(d);
    delete s.BeanAttributes.properties.origin;
    delete s.BeanAttributes.properties.species;
    delete s.BeanAttributes.properties.variety;
    delete s.Origin;
    delete s.Species;
    delete s.Variety;
  }), context);
  for (const name of ['origins', 'species', 'varieties']) assertProblem(unbound, `vocabulary list ${name} is not used by any schema`);
  const drifted = checkVocabularyBindings(broken((d) => {
    const s = schemas(d);
    s.Origin.enum = s.Origin.enum.filter((id) => id !== 'ethiopia');
    s.Variety.enum.push('robusta');
    s.Species.enum.reverse();
  }), context);
  assertProblem(drifted, '#/components/schemas/Origin: enum differs from vocabulary origins; missing ethiopia');
  assertProblem(drifted, '#/components/schemas/Variety: enum differs from vocabulary varieties; not in vocabulary robusta');
  assertProblem(drifted, '#/components/schemas/Species: enum differs from vocabulary species; order differs');
  const stale = checkVocabularyBindings(broken((d) => { schemas(d).VocabularyVersion.maximum = 1; }), context);
  assertProblem(stale, 'vocabulary version must be an integer from 1 to the latest published version 8');
});

test('every list of the latest published version is bound, except the documented ones', () => {
  const problems = checkVocabularyBindings(broken((d) => {
    delete schemas(d).Rating.properties.intensities;
    delete schemas(d).Intensities;
    delete schemas(d).Community.properties.intensities;
    delete schemas(d).CommunityIntensities;
    delete schemas(d).IntensityDimension; // the coach request binds the list too since 0.35.0
  }), context);
  assertProblem(problems, 'vocabulary list intensity_dimensions is not used by any schema');
  // Bound since 0.36.0 (M12-T23a): the roaster's declared categories on a catalogue coffee.
  assert.ok(!hasProblem(checkVocabularyBindings(doc, context), 'flavour_categories'));
  const unbound = checkVocabularyBindings(broken((d) => {
    delete schemas(d).CatalogueCoffee.properties.flavour_categories;
    delete schemas(d).CatalogueCoffeeDetail.properties.flavour_categories;
    delete schemas(d).FlavourCategory;
  }), context);
  assertProblem(unbound, 'vocabulary list flavour_categories is not used by any schema');
});

// ---- Vocabulary v3: published on 2026-11-26 and bound (ADR 0004, 0021, 0029) ----

test('v3 is bound: grinder and grind_setting are in BrewParameters, and processes and species have their new ids', () => {
  const s = schemas(doc);
  const brew = loadVocabulary(3).brew;
  const lists = collectIds(loadVocabulary(3)).lists;
  assert.deepEqual([s.Grinder['x-vocabulary'], s.Grinder.enum], ['grinders', brew.grinders.map((g) => g.id)]);
  assert.equal(s.Process.enum.at(-1), 'unknown');
  assert.ok(s.Species.enum.includes('other'));
  assert.deepEqual([...s.Species.enum].sort(), [...lists.species].sort());
  assert.deepEqual(s.BrewParameters.properties.grinder, { $ref: '#/components/schemas/Grinder' });
  assert.deepEqual(s.BrewParameters.properties.grind_setting, { $ref: '#/components/schemas/GrindSetting' });
  assert.deepEqual(s.BrewParameters.dependentRequired, { grind_setting: ['grinder'] });
  assert.doesNotMatch(s.BrewParameters.description, /not defined in vocabulary v1/);
});

test('grind_setting is bounded by the widest grinder scale, and its step divides every scale step', () => {
  const setting = schemas(doc).GrindSetting;
  const scales = loadVocabulary(3).brew.grinders.filter((g) => g.scale).map((g) => g.scale);
  assert.equal(setting.minimum, Math.min(...scales.map((r) => r.minimum)));
  assert.equal(setting.maximum, Math.max(...scales.map((r) => r.maximum)));
  for (const range of scales) assert.equal(range.multipleOf % setting.multipleOf, 0, `step ${range.multipleOf}`);
  assert.equal(setting.multipleOf, Math.min(...scales.map((r) => r.multipleOf)));
});

test('v3 brew parameters: the schema accepts a grinder with a setting and rejects a setting alone or off the step', () => {
  const brew = (parameters) => ({ ...validBrew(), vocabulary_version: 3, parameters: { method: 'v60', ...parameters } });
  assert.deepEqual(validate('BrewInput', brew({ grinder: 'niche_zero', grind_setting: 18.5 })), []);
  assert.deepEqual(validate('BrewInput', brew({ grinder: 'pre_ground' })), []);
  assert.notDeepEqual(validate('BrewInput', brew({ grind_setting: 18 })), [], 'a setting needs a grinder');
  assert.notDeepEqual(validate('BrewInput', brew({ grinder: 'niche_zero', grind_setting: 18.25 })), [], 'off the 0.5 step');
  assert.notDeepEqual(validate('BrewInput', brew({ grinder: 'niche_zero', grind_setting: 241 })), [], 'above the widest scale');
  assert.notDeepEqual(validate('BrewInput', brew({ grinder: 'Niche Zero' })), [], 'an id, not a name');
});

// ---- The paid tier: community and Explore read routes (M4-T3, ADR 0046, ADR 0035) ----

test('community routes: both read routes are token routes with the paid 403, and the user is never in the path or query', () => {
  for (const [route, codes] of [
    ['/beans/{bean_id}/community', ['200', '400', '401', '403', '404', '429', '503']],
    ['/rankings', ['200', '400', '401', '403', '429', '503']],
  ]) {
    assert.deepEqual(Object.keys(doc.paths[route]), ['get']);
    assert.deepEqual(responseCodes(route, 'get'), codes);
    assert.equal(doc.paths[route].get.security, undefined);
    assert.equal(doc.paths[route].get.responses['403'].$ref, '#/components/responses/ConsentOrEntitlementRequired');
    assert.equal(doc.paths[route].get.requestBody, undefined);
  }
  assert.match(doc.components.responses.EntitlementRequired.description, /entitlement_required/);
  assert.equal(doc.components.responses.EntitlementRequired.content, undefined);
  assert.deepEqual(findIdentityFields(doc), []);
  // Only the one rated-bean exemption: the description says who gets the overall.
  assert.match(doc.paths['/beans/{bean_id}/community'].get.description, /overall_only/);
  assert.match(doc.paths['/rankings'].get.description, /no give-to-get/);
});

test('rankings: the query holds vocabulary ids and the paging parameters only, and the items are a bean id and the overall mean', () => {
  const params = doc.paths['/rankings'].get.parameters;
  const byName = Object.fromEntries(params.map((p) => [p.name ?? p.$ref, p]));
  assert.deepEqual(Object.keys(byName), ['origin', 'process', 'roast_level', 'method', 'price_band', '#/components/parameters/CursorQuery', '#/components/parameters/LimitQuery']);
  const refs = { origin: 'Origin', process: 'Process', roast_level: 'RoastLevel', method: 'Method', price_band: 'PriceBand' };
  for (const [name, schema] of Object.entries(refs)) {
    assert.equal(byName[name].in, 'query');
    assert.equal(byName[name].required, false);
    assert.equal(byName[name].schema.$ref, `#/components/schemas/${schema}`);
    assert.ok(schemas(doc)[schema].enum, `${schema} is a closed list`);
  }
  const s = schemas(doc);
  assert.deepEqual(Object.keys(s.RankingItem.properties), ['bean_id', 'overall', 'raters']); // raters since 0.37.0 (M4-T46)
  assert.equal(s.RankingItem.properties.raters.$ref, '#/components/schemas/RaterTotal');
  assert.deepEqual(s.RankingItem.required, ['bean_id', 'overall']);
  assert.deepEqual(Object.keys(s.RankingPage.properties), ['status', 'items', 'next_cursor']);
  assert.equal(s.RankingPage.properties.status.$ref, '#/components/schemas/RankingStatus');
  assert.deepEqual(s.RankingStatus.enum, ['ok', 'not_available']);
  assert.deepEqual(s.RankingStatus.enum, API_ENUMS.ranking_status);
  assert.match(doc.paths['/rankings'].get.description, /at most one may be sent/);
  assert.match(doc.paths['/rankings'].get.description, /two or more filters are 400/);
  assert.match(doc.paths['/rankings'].get.description, /all-methods aggregate/);
  assert.match(doc.paths['/beans/{bean_id}/community'].get.description, /checked before the entitlement/);
  assert.equal(s.RankingPage.properties.next_cursor.$ref, '#/components/schemas/Cursor');
  assert.equal(s.RankingPage.properties.items.maxItems, 100);
  const ajv = compileComponentSchemas(doc);
  const bean = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
  assert.deepEqual(ajv('RankingPage', { status: 'ok', items: [{ bean_id: bean, overall: 4.2 }] }), []);
  assert.notDeepEqual(ajv('RankingPage', { status: 'overall_only', items: [] }), []);
  assert.notDeepEqual(ajv('RankingPage', { status: 'ok', items: [{ bean_id: bean, overall: 5.1 }] }), []);
  assert.deepEqual(ajv('RankingPage', { status: 'ok', items: [{ bean_id: bean, overall: 4, raters: 7 }] }), []); // raters since 0.37.0
  assert.notDeepEqual(ajv('RankingPage', { status: 'ok', items: [{ bean_id: bean, overall: 4, raters: 2 }] }), []); // under 3
  assert.notDeepEqual(ajv('RankingPage', { status: 'ok', items: [{ bean_id: bean, overall: 4, cups: 7 }] }), []);
});

test('community answer: only status is required, the outcomes are a closed list, every part is optional', () => {
  const s = schemas(doc);
  assert.deepEqual(s.CommunityStatus.enum, ['ok', 'overall_only', 'not_enough_ratings', 'not_available']);
  assert.deepEqual(s.CommunityStatus.enum, API_ENUMS.community_status);
  assert.deepEqual(s.Community.required, ['status']);
  assert.deepEqual(Object.keys(s.Community.properties), ['status', 'verified', 'overall', 'raters', 'criteria', 'buy_again_share', 'intensities', 'flavour_notes', 'methods']);
  const ajv = compileComponentSchemas(doc);
  const stats = { mean: 3.8, spread: 0.6 };
  const criteria = Object.fromEntries(['aroma', 'flavour', 'aftertaste', 'acidity', 'body', 'sweetness', 'balance', 'overall'].map((c) => [c, stats]));
  assert.deepEqual(ajv('Community', { status: 'not_enough_ratings' }), []);
  assert.deepEqual(ajv('Community', { status: 'not_available' }), []);
  assert.deepEqual(ajv('Community', { status: 'overall_only', verified: true, overall: 3.7, raters: 5 }), []);
  assert.deepEqual(ajv('Community', { status: 'ok', verified: false, overall: 3.7, raters: 12, criteria }), []);
  assert.deepEqual(ajv('Community', {
    status: 'ok', verified: true, overall: 3.7, raters: 12, criteria, buy_again_share: 0.75,
    intensities: { acidity: { low: 0.1, medium: 0.3, high: 0.6 } }, flavour_notes: ['berry', 'cherry'], methods: [{ method: 'v60', overall: 4 }],
  }), []);
  // Decimals have bounds; the rater count is served from 5; a status outside the list or an extra field fails.
  for (const bad of [
    { status: 'ok', overall: 5.1 }, { status: 'ok', overall: 7.5 }, { status: 'ok', overall: 0.5 },
    { status: 'ok', criteria: { ...criteria, aroma: { mean: 7.5, spread: 0.6 } } }, { status: 'ok', criteria: { ...criteria, aroma: { mean: 3.8, spread: 2.1 } } }, { status: 'ok', raters: 2 }, { status: 'ok', buy_again_share: 1.1 },
    { status: 'ok', intensities: { acidity: 2.4 } }, { status: 'ok', intensities: { acidity: { low: 1.1, medium: 0, high: 0 } } },
    { status: 'ok', intensities: { acidity: { low: 0.5, medium: 0.5 } } }, { status: 'ok', intensities: { acidity: { low: 0.5, medium: 0.5, high: 0, extra: 0 } } },
    { status: 'ok', intensities: { sweetness: { low: 1, medium: 0, high: 0 } } }, { status: 'ok', flavour_notes: ['berry', 'berry'] },
    { status: 'ok', flavour_notes: ['berry', 'cherry', 'plum', 'peach', 'apricot', 'apple'] }, { status: 'ok', flavour_notes: ['coffee'] },
    { status: 'ok', criteria: { aroma: stats } }, { status: 'ok', criteria: { ...criteria, spread: stats } },
    { status: 'ok', methods: [{ method: 'v61', overall: 4 }] }, { status: 'gold' }, { status: 'ok', cups: 9 }, {},
  ]) assert.notDeepEqual(ajv('Community', bad), [], JSON.stringify(bad));
  // The keys of the criteria and intensities are the vocabulary lists (bound by x-vocabulary-keys).
  assert.equal(s.CommunityCriteria['x-vocabulary-keys'], 'criteria');
  assert.equal(s.CommunityIntensities['x-vocabulary-keys'], 'intensity_dimensions');
  assert.equal(s.IntensityShares['x-vocabulary-keys'], 'intensity_levels');
  assert.deepEqual(s.IntensityShares.required, ['low', 'medium', 'high']);
  assert.equal(s.CommunityIntensities.properties.acidity.$ref, '#/components/schemas/IntensityShares');
  assert.equal(s.IntensityShares.properties.low.$ref, '#/components/schemas/Share');
  assert.match(s.Share.description, /share of the counted votes that answer buy-again/);
  assert.equal(s.IntensityMean, undefined);
  assert.deepEqual(s.CommunityIntensities.required, undefined);
  assert.equal(s.Community.properties.flavour_notes['x-vocabulary-max-items'], 'flavour_notes.max_picks');
  assert.equal(s.Community.properties.methods.maxItems, loadVocabulary(7).brew.methods.length);
});

test('no response schema serves a raw aggregate: sum, count, weighted_count and sum_squares are forbidden names; the rater count is raters', () => {
  assert.deepEqual(findAggregateCounters(doc), []);
  assert.deepEqual(checkOpenApi(doc, context), []);
  // Every number of the community answer has bounds.
  for (const name of ['ScoreMean', 'ScoreSpread', 'Share', 'RaterTotal']) {
    const n = schemas(doc)[name];
    assert.ok(['number', 'integer'].includes(n.type) && typeof n.minimum === 'number' && typeof n.maximum === 'number', name);
  }
  assert.equal(schemas(doc).Community.properties.raters.$ref, '#/components/schemas/RaterTotal');
  assert.equal(schemas(doc).RaterTotal.minimum, 5);
  for (const name of ['sum', 'count', 'weighted_count', 'sum_squares']) {
    for (const where of ['Community', 'CriterionStats', 'RankingItem', 'RankingPage', 'MethodOverall']) {
      const problems = findAggregateCounters(broken((d) => { schemas(d)[where].properties[name] = { $ref: '#/components/schemas/RaterTotal' }; }));
      assertProblem(problems, `#/components/schemas/${where}: property ${name} would serve a raw aggregate`);
    }
  }
  for (const name of ['cup_count', 'brew_count', 'rater_count', 'cups', 'brews', 'weighted_sum', 'sum_of_squares']) {
    assertProblem(findAggregateCounters(broken((d) => { schemas(d).Community.properties[name] = { $ref: '#/components/schemas/RaterTotal' }; })), `property ${name} would serve a raw aggregate`);
  }
  assert.deepEqual(findAggregateCounters(broken((d) => { schemas(d).Community.properties.raters_total = { $ref: '#/components/schemas/RaterTotal' }; })), []);
});

test('community routes: the lint holds without a free-text exception and the new lists are bound', () => {
  assert.deepEqual(lintSchemas(doc), []);
  assert.deepEqual(findRequestFreeText(doc), []);
  assertProblem(checkVocabularyBindings(broken((d) => { schemas(d).CommunityStatus.enum.reverse(); }), context), 'enum differs from x-api-enum community_status');
  assertProblem(checkVocabularyBindings(broken((d) => { schemas(d).RankingStatus.enum.push('ok2'); }), context), 'enum differs from x-api-enum ranking_status');
  assertProblem(checkVocabularyBindings(broken((d) => { delete schemas(d).IntensityShares.properties.high; delete schemas(d).IntensityShares.required; }), context), 'IntensityShares');
  assertProblem(lintSchemas(broken((d) => { delete schemas(d).ScoreMean.maximum; })), 'ScoreMean');
});

// ---- The paid tier: top recipes (M4-T5, ADR 0047) ----

const topBuckets = JSON.parse(readFileSync(new URL('../aggregation/v1/histogram_buckets.json', import.meta.url), 'utf8'));
const TOP_PARTS = { ratio: 'RatioRange', water_temp_c: 'TemperatureRange', grind_normalised: 'GrindRange', brew_time_s: 'BrewTimeRange' };

test('top recipes route: a token route with the paid 403, a required method id, no give-to-get', () => {
  const route = '/beans/{bean_id}/recipes/top';
  assert.deepEqual(Object.keys(doc.paths[route]), ['get']);
  const op = doc.paths[route].get;
  assert.deepEqual(responseCodes(route, 'get'), ['200', '400', '401', '403', '404', '429', '503']);
  assert.equal(op.security, undefined);
  assert.equal(op.requestBody, undefined);
  assert.equal(op.responses['403'].$ref, '#/components/responses/ConsentOrEntitlementRequired');
  assert.equal(op.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/TopRecipes');
  const method = op.parameters.find((p) => p.name === 'method');
  assert.equal(method.in, 'query');
  assert.equal(method.required, true);
  assert.equal(method.schema.$ref, '#/components/schemas/Method');
  assert.equal(op.parameters.length, 2);
  assert.match(op.description, /no give-to-get/);
  assert.deepEqual(findIdentityFields(doc), []);
  assert.deepEqual(checkOpenApi(doc, context), []);
});

test('top recipes answer: only status is required, parts are optional ranges, nothing else is served', () => {
  const s = schemas(doc);
  assert.deepEqual(s.TopRecipesStatus.enum, ['ok', 'not_enough_ratings', 'not_available']);
  assert.deepEqual(s.TopRecipesStatus.enum, API_ENUMS.top_recipes_status);
  assert.deepEqual(s.TopRecipes.required, ['status']);
  assert.deepEqual(Object.keys(s.TopRecipes.properties), ['status', ...Object.keys(TOP_PARTS), 'machine_strength', 'machine_amount']);
  for (const [part, schema] of Object.entries(TOP_PARTS)) {
    assert.equal(s.TopRecipes.properties[part].$ref, `#/components/schemas/${schema}`);
    assert.equal(s[schema].additionalProperties, false);
    assert.deepEqual(Object.keys(s[schema].properties), ['low', 'high']);
    assert.equal(s[schema].required, undefined);
  }
  const ajv = compileComponentSchemas(doc);
  assert.deepEqual(ajv('TopRecipes', { status: 'not_enough_ratings' }), []);
  assert.deepEqual(ajv('TopRecipes', { status: 'not_available' }), []);
  assert.deepEqual(ajv('TopRecipes', { status: 'ok', ratio: { low: 150, high: 170 }, water_temp_c: { high: 96 }, brew_time_s: { low: 120 } }), []);
  for (const bad of [
    { status: 'overall_only' },
    { status: 'ok', ratio: { low: 150.5 } },
    { status: 'ok', ratio: { low: 3002 } },
    { status: 'ok', water_temp_c: { low: 79 } },
    { status: 'ok', grind_normalised: { low: 22 } },
    { status: 'ok', brew_time_s: { high: 172802 } },
    { status: 'ok', ratio: { low: 150, count: 4 } },
    { status: 'ok', raters: 7 },
    { status: 'ok', cut_overall: 16 },
  ]) assert.notDeepEqual(ajv('TopRecipes', bad), [], JSON.stringify(bad));
});

test('top recipes: the bounds of every range are the outer edges of the bucket file and the edges are exact integers (ADR 0004)', () => {
  const s = schemas(doc);
  for (const [part, schema] of Object.entries(TOP_PARTS)) {
    const sets = topBuckets.parameters[part].sets;
    const edges = sets.flatMap((set) => set.buckets.flatMap((b) => [b.from, b.to]));
    for (const e of edges) assert.ok(Number.isSafeInteger(e), `${part} edge ${e} is not an exact integer`);
    for (const side of ['low', 'high']) {
      assert.equal(s[schema].properties[side].type, 'integer');
      assert.equal(s[schema].properties[side].minimum, Math.min(...edges), `${part} ${side} minimum`);
      assert.equal(s[schema].properties[side].maximum, Math.max(...edges), `${part} ${side} maximum`);
    }
    // Every inner edge is a servable value: it lies within the schema bounds.
    for (const e of edges) {
      assert.deepEqual(ajv_(part, schema, e), [], `${part} edge ${e}`);
    }
    // The outer edge of each set is the first from and last to; it is not served as a real value.
    for (const set of sets) {
      for (let i = 1; i < set.buckets.length; i += 1) assert.equal(set.buckets[i].from, set.buckets[i - 1].to, `${set.id} contiguous`);
    }
  }
  function ajv_(part, schema, value) {
    return compileComponentSchemas(doc)(schema, { low: value });
  }
});

test('top recipes: cut_overall and the raw counter names are forbidden in every response schema', () => {
  assert.deepEqual(findAggregateCounters(doc), []);
  for (const name of ['cut_overall', 'sum', 'count', 'weighted_count', 'sum_squares']) {
    for (const where of ['TopRecipes', 'RatioRange', 'TemperatureRange', 'GrindRange', 'BrewTimeRange']) {
      assertProblem(findAggregateCounters(broken((d) => { schemas(d)[where].properties[name] = { type: 'integer', minimum: 0, maximum: 1 }; })), `#/components/schemas/${where}: property ${name} would serve a raw aggregate`);
    }
  }
  assertProblem(checkVocabularyBindings(broken((d) => { schemas(d).TopRecipesStatus.enum.reverse(); }), context), 'enum differs from x-api-enum top_recipes_status');
  assertProblem(lintSchemas(broken((d) => { delete schemas(d).RatioRange.properties.low.maximum; })), 'RatioRange');
  assert.deepEqual(lintSchemas(doc), []);
});

// ---- Request-only free text: the feedback message (M4-T6, ADR 0043) ----

const messageSchema = (d) => schemas(d).FeedbackRequest.properties.message;
const message = () => ({ $ref: '#/components/schemas/FeedbackRequest' });

test('feedback: the message is the one marked free text, 1,000 characters at most, in the request of POST /feedback', () => {
  assert.deepEqual(checkFeedbackText(doc), []);
  assert.deepEqual(lintSchemas(doc), []);
  assert.equal(FEEDBACK_MAX_LENGTH, 1000);
  const text = schemas(doc).FeedbackRequest.properties.message;
  assert.equal(text['x-free-text'], 'feedback');
  assert.equal(text.type, 'string');
  assert.equal(text.maxLength, 1000);
  assert.deepEqual(Object.keys(schemas(doc).FeedbackRequest.properties), ['vocabulary_version', 'topic', 'satisfaction', 'app_version', 'message']);
  assert.deepEqual(schemas(doc).FeedbackRequest.required, ['vocabulary_version', 'topic', 'app_version', 'message']);
  // The marker is on exactly one node of the whole document.
  // Two nodes in the whole document: the request field and, since 0.16.0, the media type of the user's own export.
  assert.equal(readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8').match(/^\s+x-free-text: feedback$/gm).length, 2);
  // No route answers with a body, and nothing returns a message.
  for (const route of ['/feedback', '/placement_events']) {
    for (const [status, response] of Object.entries(doc.paths[route].post.responses)) assert.equal(response.content, undefined, `${route} ${status}`);
    assert.equal(doc.paths[route].post.security, undefined, `${route} needs the token`);
  }
});

test('feedback: the schemas accept a message and reject what ADR 0043 forbids', () => {
  const ok = { vocabulary_version: 5, topic: 'wish', satisfaction: 4, app_version: '1.2.3', message: 'More grinders please' };
  assert.deepEqual(validate('FeedbackRequest', ok), []);
  assert.deepEqual(validate('FeedbackRequest', { ...ok, satisfaction: undefined }), []);
  assert.deepEqual(validate('FeedbackRequest', { ...ok, message: 'x'.repeat(1000) }), []);
  const rejects = (value, why) => assert.notDeepEqual(validate('FeedbackRequest', value), [], why);
  rejects({ ...ok, message: 'x'.repeat(1001) }, 'over 1,000 characters');
  rejects({ ...ok, message: '' }, 'empty message');
  rejects({ ...ok, message: undefined }, 'message is required');
  rejects({ ...ok, topic: 'rant' }, 'topic is an id');
  rejects({ ...ok, satisfaction: 0 }, 'satisfaction from 1');
  rejects({ ...ok, satisfaction: 6 }, 'satisfaction to 5');
  rejects({ ...ok, satisfaction: 2.5 }, 'whole steps');
  rejects({ ...ok, app_version: '1.2.3.4' }, 'app version pattern');
  rejects({ ...ok, app_version: 'beta' }, 'app version pattern');
  rejects({ ...ok, user_id: 'abc' }, 'no user id in the body');
  rejects({ ...ok, email: 'a@b.c' }, 'no second text field');
  rejects({ ...ok, vocabulary_version: 9 }, 'unpublished vocabulary version');
});

test('placement events: at most 20 items of a placement id and an event id, no user id, no count', () => {
  const item = { placement_id: 'roaster_one', event: 'shown' };
  const ok = { vocabulary_version: 5, items: [item] };
  assert.deepEqual(validate('PlacementEventsRequest', ok), []);
  assert.deepEqual(validate('PlacementEventsRequest', { ...ok, items: Array.from({ length: 20 }, () => item) }), []);
  const rejects = (value, why) => assert.notDeepEqual(validate('PlacementEventsRequest', value), [], why);
  rejects({ ...ok, items: Array.from({ length: 21 }, () => item) }, '21 items');
  rejects({ ...ok, items: [] }, 'no items');
  rejects({ ...ok, items: [{ ...item, event: 'clicked' }] }, 'unknown event id');
  rejects({ ...ok, items: [{ ...item, placement_id: 'Roaster One' }] }, 'placement id pattern');
  rejects({ ...ok, items: [{ ...item, count: 5 }] }, 'no count');
  rejects({ ...ok, user_id: 'abc' }, 'no user id');
});

test('feedback lint fails: a free string without the marker, a wrong marker value or limit, the marker on a non-string', () => {
  assertProblem(lintSchemas(broken((d) => { delete messageSchema(d)['x-free-text']; })), 'string without enum, pattern or format');
  assertProblem(lintSchemas(broken((d) => { messageSchema(d)['x-free-text'] = 'note'; })), 'x-free-text must be feedback');
  assertProblem(lintSchemas(broken((d) => { messageSchema(d).maxLength = 5000; })), 'feedback text needs maxLength 1000');
  assertProblem(lintSchemas(broken((d) => { delete messageSchema(d).maxLength; })), 'feedback text needs maxLength 1000');
  assertProblem(lintSchemas(broken((d) => { messageSchema(d).pattern = '^[a-z]{1,1000}$'; })), 'only for a string without enum, pattern');
  assertProblem(lintSchemas(broken((d) => { messageSchema(d).readOnly = true; })), 'readOnly is only used on response-only free text');
  assertProblem(lintSchemas(broken((d) => { messageSchema(d)['x-free-text-from'] = 'open_food_facts'; messageSchema(d).readOnly = true; })), 'only for a string without enum, pattern');
  assertProblem(lintSchemas(broken((d) => { schemas(d).FeedbackSatisfaction['x-free-text'] = 'feedback'; })), 'x-free-text is only allowed on a string');
  // The marker on any other string is a defect, and the string stays free text.
  const elsewhere = lintSchemas(broken((d) => { schemas(d).FeedbackRequest.properties.subject = { type: 'string', maxLength: 1000, 'x-free-text': 'feedback' }; }));
  assertProblem(elsewhere, 'x-free-text is only allowed on #/components/schemas/FeedbackRequest/properties/message');
  assertProblem(elsewhere, 'string without enum, pattern or format');
  // Any other free string stays a defect.
  assertProblem(lintSchemas(broken((d) => { schemas(d).FeedbackRequest.properties.subject = { type: 'string', maxLength: 100 }; })), 'string without enum, pattern or format');
});

test('feedback lint fails: the marked field in a response schema', () => {
  // Directly in a response body.
  assertProblem(checkFeedbackText(broken((d) => {
    d.paths['/feedback'].post.responses['204'] = { description: 'x', content: { 'application/json': { schema: message() } } };
  })), 'POST /feedback 204: a feedback response has no body');
  assertProblem(checkFeedbackText(broken((d) => {
    d.paths['/profile'].get.responses['200'].content['application/json'].schema = message();
  })), 'GET /profile: a response reaches the feedback text');
  // Through a property of a schema a response uses, however deep.
  assertProblem(checkFeedbackText(broken((d) => { schemas(d).Profile.properties.last_message = message(); })), 'GET /profile: a response reaches the feedback text');
  assertProblem(checkFeedbackText(broken((d) => { schemas(d).Entitlement.properties.feedback = message(); })), 'a response reaches the feedback text');
  // Through a shared response.
  assertProblem(checkFeedbackText(broken((d) => {
    d.components.responses.Echo = { description: 'x', content: { 'application/json': { schema: message() } } };
  })), 'components.responses.Echo: a response reaches the feedback text');
});

test('feedback lint fails: the marked field in the export schema, which is every column of the CSV of the caller', () => {
  assertProblem(checkFeedbackText(broken((d) => { schemas(d).ProfileInput.properties.message = message(); })), 'the export schema ProfileInput (profile) reaches the feedback text');
  assertProblem(checkFeedbackText(broken((d) => { schemas(d).Brew.properties.feedback = message(); })), 'the export schema Brew (brew) reaches the feedback text');
});

test('feedback lint fails: a second field carries the marker', () => {
  const second = { type: 'string', maxLength: 1000, 'x-free-text': 'feedback' };
  assertProblem(checkFeedbackText(broken((d) => { schemas(d).FeedbackRequest.properties.subject = clone(second); })), 'components/schemas/FeedbackRequest/properties/subject: x-free-text is allowed only on');
  assertProblem(checkFeedbackText(broken((d) => { schemas(d).ProfileInput.properties.note = clone(second); })), 'components/schemas/ProfileInput/properties/note: x-free-text is allowed only on');
  // Another request body that holds the marker is a second place that takes the text.
  assertProblem(checkFeedbackText(broken((d) => { schemas(d).PlacementEventsRequest.properties.note = clone(second); })), 'x-free-text is allowed only on');
  assertProblem(checkFeedbackText(broken((d) => { schemas(d).PlacementEventsRequest.properties.note = message(); })), 'POST /placement_events: the request body reaches the feedback text; only POST /feedback takes it');
  assertProblem(checkFeedbackText(broken((d) => { schemas(d).ShelfEntryInput.properties.note = message(); })), 'the request body reaches the feedback text');
  // The marker also fails in a query parameter and elsewhere in the document.
  assertProblem(checkFeedbackText(broken((d) => { d.components.parameters.Free = { name: 'q', in: 'query', schema: clone(second) }; })), 'x-free-text is allowed only on');
  // Moved to another schema, or dropped, the one field is missing its marker.
  assertProblem(checkFeedbackText(broken((d) => { delete messageSchema(d)['x-free-text']; })), 'does not carry the marker');
});

test('feedback lint fails: POST /feedback missing or taking another body', () => {
  assertProblem(checkFeedbackText(broken((d) => { delete d.paths['/feedback']; })), 'POST /feedback is missing');
  assertProblem(checkFeedbackText(broken((d) => { d.paths['/feedback'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/ProfileInput' }; })), 'the request body must be FeedbackRequest');
});

test('feedback lint: the whole lint (checkOpenApi) fails on each of these', () => {
  assertProblem(checkOpenApi(broken((d) => { schemas(d).Profile.properties.last_message = message(); }), context), 'reaches the feedback text');
  assertProblem(checkOpenApi(broken((d) => { delete messageSchema(d)['x-free-text']; }), context), 'string without enum, pattern or format');
});

// ---- CoffeeDB: response-only text and the roaster on a bean (M7-T3, ADR 0053) ----

const coffeedbText = (extra = {}) => freeText({ 'x-free-text-from': 'coffeedb', ...extra });
const ROASTER_URL = '^https://coffeedb\\.pro/(roasters/[a-z0-9-]{1,120}|coffees/[0-9a-f-]{36})$';

test('coffeedb is the second response-only text source, with the rules of open_food_facts', () => {
  // curated is the third since 0.23.0 (ADR 0069); its own tests are in the 0.23.0 section.
  assert.deepEqual(FREE_TEXT_SOURCES, ['open_food_facts', 'coffeedb', 'curated', 'tutorial', 'model_generated', 'operator', 'sealed_memory', 'awin']);  // sealed_memory since 0.54.0 (ADR 0115); tutorial since 0.34.0 (ADR 0092), model_generated since 0.35.0 (ADR 0078), operator since 0.48.0 (ADR 0084)
  // Added in 0.15.0; later minors keep it.
  const [major, minor] = doc.info.version.split('.').map(Number);
  assert.ok(major === 0 && minor >= 15, doc.info.version);
});

test('coffeedb text: a marked field in a response passes', () => {
  const changed = broken((d) => {
    d.paths['/profile'].get.responses['200'].content['application/json'].schema = {
      type: 'object', additionalProperties: false, properties: { title: coffeedbText() },
    };
  });
  assert.deepEqual(lintSchemas(changed), []);
  assert.deepEqual(findRequestFreeText(changed), []);
});

test('coffeedb text: the same field reachable from a request fails, through $ref, inline or a parameter', () => {
  const problems = findRequestFreeText(broken((d) => {
    schemas(d).BeanCreate.properties.roaster = { $ref: '#/components/schemas/Roaster' };
    schemas(d).BrewParameters.properties.label = coffeedbText();
    d.components.parameters.CursorQuery.schema = coffeedbText();
  }));
  for (const fragment of [
    '#/components/schemas/Roaster/properties/name: free text from coffeedb is reachable from the POST /beans request body',
    '#/components/schemas/Roaster/properties/city: free text from coffeedb is reachable from the POST /beans request body',
    '#/components/schemas/Roaster/properties/website: free text from coffeedb is reachable from the POST /beans request body',
    '#/components/schemas/BrewParameters/properties/label: free text from coffeedb is reachable from the POST /brews request body',
    '#/components/parameters/CursorQuery/schema: free text from coffeedb is reachable from GET /shelf parameters',
  ]) assertProblem(problems, fragment);
  assertProblem(checkOpenApi(broken((d) => {
    schemas(d).BeanCreate.properties.roaster = { $ref: '#/components/schemas/Roaster' };
  }), context), 'free text from coffeedb is reachable from the POST /beans request body');
});

test('coffeedb text: an unknown source, a missing readOnly and an unbounded length fail', () => {
  const problems = lintSchemas(broken((d) => {
    const r = schemas(d).Roaster.properties;
    r.name['x-free-text-from'] = 'coffee_db';
    delete r.city.readOnly;
    r.website.maxLength = FREE_TEXT_MAX_LENGTH + 1;
    r.extra = coffeedbText({ maxLength: 0 });
  }));
  const at = (name) => `#/components/schemas/Roaster/properties/${name}`;
  for (const fragment of [
    `${at('name')}: x-free-text-from "coffee_db" is not one of open_food_facts, coffeedb`,
    `${at('city')}: free text needs readOnly: true`,
    `${at('website')}: free text needs a maxLength from 1 to ${FREE_TEXT_MAX_LENGTH}`,
    `${at('extra')}: free text needs a maxLength from 1 to ${FREE_TEXT_MAX_LENGTH}`,
  ]) assertProblem(problems, fragment);
});

test('Bean gains an optional read-only roaster: our ids, coffeedb text, the country by id and code, the credit link and the link source', () => {
  const s = schemas(doc);
  assert.equal(s.Bean.properties.roaster.$ref, '#/components/schemas/Roaster');
  assert.ok(!s.Bean.required.includes('roaster'), 'absent means no roaster known');
  assert.ok(s.Bean.properties.roaster.description.includes('Absent means no roaster is known'));
  const roaster = s.Roaster;
  assert.equal(roaster.additionalProperties, false);
  assert.deepEqual(Object.keys(roaster.properties), ['roaster_id', 'name', 'city', 'website', 'country_id', 'country_code', 'coffeedb_url', 'link_source']);
  assert.deepEqual(roaster.required, ['roaster_id', 'name', 'coffeedb_url', 'link_source']);
  assert.deepEqual(roaster.dependentRequired, { country_id: ['country_code'], country_code: ['country_id'] });
  for (const name of ['roaster_id', 'country_id']) assert.equal(roaster.properties[name].$ref, '#/components/schemas/Id', name);
  for (const name of ['name', 'city', 'website']) {
    const field = roaster.properties[name];
    assert.equal(field.type, 'string', name);
    assert.equal(field['x-free-text-from'], 'coffeedb', name);
    assert.equal(field.readOnly, true, name);
    assert.ok(field.maxLength >= 1 && field.maxLength <= FREE_TEXT_MAX_LENGTH, name);
  }
  assert.equal(roaster.properties.country_code.$ref, '#/components/schemas/CountryCode');
  assert.deepEqual({ type: s.CountryCode.type, pattern: s.CountryCode.pattern }, { type: 'string', pattern: '^[a-z]{2}$' });
  assert.equal(roaster.properties.coffeedb_url.$ref, '#/components/schemas/CoffeeDbUrl');
  assert.deepEqual({ type: s.CoffeeDbUrl.type, pattern: s.CoffeeDbUrl.pattern }, { type: 'string', pattern: ROASTER_URL });
  assert.equal(roaster.properties.link_source.$ref, '#/components/schemas/RoasterLinkSource');
  assert.deepEqual(s.RoasterLinkSource.enum, ['operator', 'catalogue']);
  assert.equal(s.RoasterLinkSource['x-api-enum'], 'roaster_link_source');
  assert.deepEqual(API_ENUMS.roaster_link_source, ['operator', 'catalogue']);
  // Response only: no request reaches the roaster or any part of it.
  assert.equal(s.BeanCreate.properties.roaster, undefined);
  assert.equal(s.BeanAttributes.properties.roaster, undefined);
  assert.deepEqual(checkResponseOnlyFields(doc), []);
});

test('Roaster: the schema accepts a full and a minimal roaster and rejects what ADR 0053 forbids', () => {
  const full = {
    roaster_id: ID, name: 'Rösterei am Fluss', city: 'Köln', website: 'https://example.com/',
    country_id: '01JD8Z5Y3V9Q6M2K4N7P8R0S1V', country_code: 'de',
    coffeedb_url: 'https://coffeedb.pro/roasters/roesterei-am-fluss', link_source: 'operator',
  };
  assert.deepEqual(validate('Roaster', full), []);
  const minimal = { roaster_id: ID, name: 'R', coffeedb_url: 'https://coffeedb.pro/roasters/r', link_source: 'catalogue' };
  assert.deepEqual(validate('Roaster', minimal), []);
  assert.deepEqual(validate('Bean', { ...validBean(), roaster: full }), []);
  assert.deepEqual(validate('Bean', validBean()), [], 'a bean without a roaster');
  const rejects = (value, why) => assert.notDeepEqual(validate('Roaster', value), [], why);
  rejects({ ...full, roaster_id: '3f2b8c1e-5d7a-4e9b-8c3d-2a1b4c5d6e7f' }, 'a CoffeeDB id is not our id');
  rejects({ ...full, country_id: 'DE' }, 'a country is named by our id, not a code');
  rejects({ ...full, country_code: 'DE' }, 'the code is lower case');
  rejects({ ...full, country_code: 'deu' }, 'two letters');
  const { country_code: _code, ...withoutCode } = full;
  rejects(withoutCode, 'country_id comes with country_code');
  const { country_id: _id, ...withoutId } = full;
  rejects(withoutId, 'country_code comes with country_id');
  rejects({ ...full, coffeedb_url: 'http://coffeedb.pro/roasters/r' }, 'https only');
  rejects({ ...full, coffeedb_url: 'https://coffeedb.pro.evil.example/roasters/r' }, 'the host is fixed');
  rejects({ ...full, coffeedb_url: 'https://coffeedb.pro/roasters/r?x=1' }, 'no query');
  rejects({ ...full, coffeedb_url: 'https://coffeedb.pro/roasters/R' }, 'lower case');
  rejects({ ...full, coffeedb_url: 'https://coffeedb.pro/admin' }, 'roasters or coffees only');
  rejects({ ...full, link_source: 'user' }, 'operator or catalogue');
  rejects({ ...full, name: '' }, 'an empty name');
  rejects({ ...full, name: 'x'.repeat(121) }, 'a long name');
  rejects({ ...full, logo: 'https://example.com/logo.png' }, 'no other field');
  const { name: _name, ...withoutName } = full;
  rejects(withoutName, 'the name is required');
  assert.deepEqual(validate('Roaster', { ...full, coffeedb_url: 'https://coffeedb.pro/coffees/3f2b8c1e-5d7a-4e9b-8c3d-2a1b4c5d6e7f' }), []);
});

test('country_code: no request body, parameter or query reaches it (requests carry only country_id)', () => {
  assert.equal(RESPONSE_ONLY_FIELDS.country_code, 'CountryCode');
  assert.deepEqual(findRequestFreeText(doc), []);
  const problems = findRequestFreeText(broken((d) => {
    const s = schemas(d);
    // The schema put into a request body through $ref.
    s.BrewParameters.properties.origin_code = { $ref: '#/components/schemas/CountryCode' };
    // A property of that name inline in a request body, with its own pattern.
    s.ProfileInput.properties.country_code = { type: 'string', pattern: '^[a-z]{2}$' };
    // A query parameter, inline on an operation and as a component.
    d.paths['/rankings'].get.parameters.push({ name: 'country_code', in: 'query', schema: { type: 'string', pattern: '^[a-z]{2}$' } });
    d.components.parameters.CountryQuery = { name: 'countryCode', in: 'query', schema: { type: 'string', pattern: '^[a-z]{2}$' } };
  }));
  for (const fragment of [
    'the response-only schema CountryCode is reachable from the POST /brews request body',
    '#/components/schemas/ProfileInput/properties/country_code: the response-only field country_code is reachable from the PUT /profile request body',
    'the response-only parameter country_code is reachable from GET /rankings parameters',
    'the response-only parameter countryCode is reachable from components.parameters.CountryQuery',
  ]) assertProblem(problems, fragment);
  // The roaster itself, in a request, fails on its country code as well as on its text.
  assertProblem(findRequestFreeText(broken((d) => {
    schemas(d).BeanCreate.properties.roaster = { $ref: '#/components/schemas/Roaster' };
  })), 'the response-only field country_code is reachable from the POST /beans request body');
  // A request naming a roaster country by our id passes.
  const byId = broken((d) => {
    d.paths['/rankings'].get.parameters.push({ name: 'country_id', in: 'query', schema: { $ref: '#/components/schemas/Id' } });
  });
  assert.deepEqual(findRequestFreeText(byId), []);
});

test('country_code: a property of that name must be the CountryCode schema, which must exist', () => {
  assertProblem(checkResponseOnlyFields(broken((d) => {
    schemas(d).Roaster.properties.country_code = { type: 'string', pattern: '^[a-z]{2}$' };
  })), '#/components/schemas/Roaster/properties/country_code: country_code must be exactly a $ref to #/components/schemas/CountryCode');
  assertProblem(checkResponseOnlyFields(broken((d) => {
    schemas(d).Community.properties.countryCode = { $ref: '#/components/schemas/Id' };
  })), 'countryCode must be exactly a $ref to #/components/schemas/CountryCode');
  assertProblem(checkOpenApi(broken((d) => {
    schemas(d).Roaster.properties.country_code = { $ref: '#/components/schemas/Id' };
  }), context), 'country_code must be exactly a $ref');
  assertProblem(checkResponseOnlyFields(broken((d) => {
    schemas(d).Roaster.properties.country_code = { $ref: '#/components/schemas/CountryCode', pattern: '^[a-z]{2}$' };
  })), '#/components/schemas/Roaster/properties/country_code: country_code must be exactly a $ref to #/components/schemas/CountryCode');
  assertProblem(checkResponseOnlyFields(broken((d) => {
    schemas(d).Roaster.properties.country_code = { $ref: '#/components/schemas/CountryCode', readOnly: true };
  })), 'country_code must be exactly a $ref to #/components/schemas/CountryCode');
  assert.deepEqual(checkResponseOnlyFields(broken((d) => {
    schemas(d).Roaster.properties.country_code = { $ref: '#/components/schemas/CountryCode', description: 'A description is allowed.' };
  })), []);
  assertProblem(checkResponseOnlyFields(broken((d) => {
    delete schemas(d).CountryCode;
  })), 'the response-only schema CountryCode of country_code is missing');
});

test('no CoffeeDB id anywhere in the contract: no UUID pattern or value, no slug', () => {
  // The contract is every file under contracts/ but the tests and the npm files.
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'test'].includes(entry.name)) walk(path);
      } else if (!['package.json', 'package-lock.json'].includes(entry.name)) files.push(path);
    }
  };
  walk(CONTRACTS);
  assert.ok(files.some((f) => f.endsWith('openapi.yaml')));
  const KEY_PATTERN = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  const UUID_VALUE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;
  // A pattern shaped like a UUID: 8 hex then a dash, or 36 characters of hex and dashes.
  const UUID_PATTERN = /\[0-9a-f(A-F)?\]\{8\}-|\[0-9a-f(A-F)?-\]\{36\}|format: uuid/;
  // Cognito's subject is a UUID: the admin API's opaque account id (not CoffeeDB's).
  const ADMIN_SUBJECT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  for (const file of files) {
    let text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /slug/i, `${file} names a slug`);
    assert.doesNotMatch(text, UUID_VALUE, `${file} holds a UUID value`);
    if (file.endsWith('admin.openapi.yaml')) {
      assert.ok(text.includes(ADMIN_SUBJECT));
      text = text.replaceAll(ADMIN_SUBJECT, '');
    }
    // The one link pattern: a coffee page's address ends in CoffeeDB's id, so
    // the API carries it only inside the credit link, never as an id field.
    if (file.endsWith(`${sep}openapi.yaml`) && !file.endsWith('admin.openapi.yaml')) {
      assert.equal(text.split(ROASTER_URL).length - 1, 1, 'the link pattern is in openapi.yaml once');
      text = text.replace(ROASTER_URL, '');
      // The one UUID-shaped pattern since 0.41.0 (ADR 0101): the app's idempotency key, a UUID the app makes; it is no CoffeeDB id.
    }
    // The one UUID-shaped pattern since 0.41.0 (ADR 0101): the app's idempotency key, a UUID the app makes; it is no CoffeeDB id.
    // It is spelled out once in the app contract and once in the lint that pins it to POST /beans.
    if (file.endsWith(`${sep}openapi.yaml`) && !file.endsWith('admin.openapi.yaml') || file.endsWith(`${sep}lib${sep}openapi.mjs`)) {
      assert.equal(text.split(KEY_PATTERN).length - 1, 1, `${file} holds the idempotency key pattern once`);
      text = text.replace(KEY_PATTERN, '');
    }
    assert.doesNotMatch(text, UUID_PATTERN, `${file} has a UUID-shaped pattern`);
  }
  // And by meaning: no string schema of the app API accepts a bare UUID, but
  // the opaque cursor, which the server rejects unless it signed it.
  const uuid = '3f2b8c1e-5d7a-4e9b-8c3d-2a1b4c5d6e7f';
  const accepting = [];
  forEachSchema(doc, (schema, path) => {
    if (schema?.type === 'string' && typeof schema.pattern === 'string' && new RegExp(schema.pattern, 'u').test(uuid)) accepting.push(path.join('/'));
  });
  assert.deepEqual(accepting, ['#/components/schemas/Cursor', '#/components/schemas/SyncCursor', '#/components/schemas/IdempotencyKey',
    // Apple's authorization code (0.57.0, ADR 0119) is Apple's own string; a UUID fits its characters. It is no CoffeeDB id.
    '#/components/schemas/AppleAuthorizationCode',
    // The coach rating reason (0.56.0, ADR 0117), typed text too.
    '#/components/schemas/CoachRatingRequest/properties/reason',
    // The typed brew question (0.47.0, ADR 0109) accepts any text that passes its pattern, so a UUID too; it is no CoffeeDB id.
    '#/components/schemas/CoachBrewStepRequest/properties/question',  // the two since 0.41.0 (ADR 0101)
    // The sealed memory (0.54.0, ADR 0115) is any base64url text, so a UUID too; it is no CoffeeDB id.
    '#/components/schemas/CoachBrewStepRequest/properties/memory', '#/components/schemas/CoachBrewStep/properties/memory']);
  for (const name of Object.keys(schemas(doc))) assert.doesNotMatch(name, /uuid|slug/i);
});

test('the CSV export is unchanged by the roaster: catalogue data, not the user\'s', () => {
  assert.deepEqual(csvMedia(doc)['x-csv-columns'], EXPORT_COLUMNS);
  // contribute_roaster_talks is the person's own answer (ADR 0112), not catalogue data.
  for (const column of EXPORT_COLUMNS.filter((c) => c !== 'contribute_roaster_talks')) assert.doesNotMatch(column, /roaster|coffeedb|country/);
  assert.deepEqual(Object.values(CSV_EXPORT.itemTypes).map((t) => t.schema).filter(Boolean), ['ProfileInput', 'ShelfEntry', 'Brew', 'Recipe']);
  // No exported schema reaches the roaster or the Bean that carries it.
  const reached = new Set();
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (node === null || typeof node !== 'object') return;
    for (const [key, child] of Object.entries(node)) {
      if (key === '$ref' && typeof child === 'string' && !reached.has(child)) {
        reached.add(child);
        visit(doc.components.schemas[child.replace('#/components/schemas/', '')]);
      } else visit(child);
    }
  };
  for (const { schema } of Object.values(CSV_EXPORT.itemTypes)) if (schema) visit(schemas(doc)[schema]);
  for (const name of ['Bean', 'Roaster', 'CountryCode', 'CoffeeDbUrl', 'RoasterLinkSource']) {
    assert.ok(!reached.has(`#/components/schemas/${name}`), `the export reaches ${name}`);
  }
});

// ---- 0.16.0: Retry-After on the feedback 429 (M4-T43) ----

test('feedback 429: the optional Retry-After header (whole seconds) is declared on /feedback only', () => {
  assert.ok(['0.16.0', '0.17.0', '0.18.0', '0.19.0', '0.20.0', '0.21.0', '0.22.0', '0.23.0', '0.24.0', '0.25.0', '0.26.0', '0.27.0', '0.28.0', '0.28.1', '0.29.0', '0.30.0', '0.31.0', '0.32.0', '0.33.0', '0.34.0', '0.35.0', '0.36.0', '0.37.0', '0.38.0', '0.39.0', '0.40.0', '0.41.0', '0.41.1', '0.42.0', '0.42.1', '0.43.0', '0.43.1', '0.44.0', '0.45.0', '0.46.0', '0.47.0', '0.48.0', '0.49.0', '0.50.0', '0.51.0', '0.52.0', '0.53.0', '0.54.0', '0.55.0', '0.56.0', '0.57.0', '0.58.0', '0.58.1', '0.59.0', '0.60.0', '0.61.0', '0.62.0'].includes(doc.info.version), doc.info.version);  // pinned by the 0.28.1 test below
  const response = doc.components.responses.FeedbackTooManyRequests;
  assert.equal(doc.paths['/feedback'].post.responses['429'].$ref, '#/components/responses/FeedbackTooManyRequests');
  const header = response.headers['Retry-After'];
  assert.notEqual(header.required, true, 'optional');
  assert.deepEqual(header.schema, { type: 'integer', minimum: 1, maximum: 86400 });
  assert.equal(response.content, undefined, 'no body');
  // Every other 429 stays the plain shared response, and no other response declares a header.
  let others = 0;
  for (const [route, item] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (!op?.responses) continue;
      for (const [code, r] of Object.entries(op.responses)) {
        if (code === '429' && !(route === '/feedback' && method === 'post')) {
          others += 1;
          assert.notEqual(r.$ref, '#/components/responses/FeedbackTooManyRequests', `${method} ${route} 429`);
        }
        // The one exception since 0.34.0 (M10-T12): the ETag of GET /tutorials, on 200 and 304.
        if (route === '/tutorials' && method === 'get' && ['200', '304'].includes(code)) {
          assert.deepEqual(r.headers, { ETag: { $ref: '#/components/headers/TutorialETag' } });
          continue;
        }
        // The one exception since 0.35.0 (M15-T4): Cache-Control no-store on the 200 of the two coach routes.
        if (route === '/shelf_community' && code === '200') { // since 0.37.0 (M4-T46): the same header
          assert.deepEqual(r.headers, { 'Cache-Control': { $ref: '#/components/headers/NoStore' } });
          continue;
        }
        if (route.startsWith('/coach/') && code === '200') {
          assert.deepEqual(r.headers, { 'Cache-Control': { $ref: '#/components/headers/NoStore' } });
          continue;
        }
        // The one exception since 0.48.0 (M12-T5): the 302 of GET /go/{placement_id}, exactly Cache-Control and Location.
        if (route === '/go/{placement_id}' && code === '302') {
          assert.deepEqual(r.headers, { Location: { $ref: '#/components/headers/RedirectLocation' }, 'Cache-Control': { $ref: '#/components/headers/NoStore' } });
          continue;
        }
        if (code === '429' && ['#/components/responses/TooManyRequests', '#/components/responses/CatalogueTooManyRequests'].includes(r.$ref)) continue; // the shared ones carry an optional Retry-After since 0.41.0
        assert.equal(r.headers, undefined, `${method} ${route} ${code} declares no headers`);
      }
    }
  }
  assert.ok(others > 10);
  assert.deepEqual(Object.keys(doc.components.responses).filter((n) => doc.components.responses[n].headers), ['TooManyRequests', 'CatalogueTooManyRequests', 'FeedbackTooManyRequests', 'CoachRatingTooManyRequests']);
  assert.deepEqual(Object.keys(doc.components.responses.TooManyRequests.headers), ['Retry-After']); // since 0.41.0 (M19-T89)
  assert.deepEqual(Object.keys(doc.components.headers).sort(), ['NoStore', 'RedirectLocation', 'RetryAfterShort', 'TutorialETag']); // NoStore since 0.35.0 (coach), RedirectLocation since 0.48.0
  // The lint covers the header schema: an unbounded integer fails.
  assertProblem(lintSchemas(broken((d) => { delete d.components.responses.FeedbackTooManyRequests.headers['Retry-After'].schema.maximum; })), 'integer without maximum');
  assert.deepEqual(checkOpenApi(doc, context), []);
});

// ---- 0.16.0: the user's own feedback in the CSV export (M4-T15 contract part, ADR 0043, ADR 0017) ----

const csvFeedbackSpec = (itemTypes, freeText = CSV_EXPORT.freeText) => ({ ...CSV_EXPORT, itemTypes, freeText });

test('export feedback: item type, columns, the topic and satisfaction ids of the request, and the one free-text column', () => {
  assert.deepEqual(CSV_EXPORT.itemTypes.feedback, { columns: ['created_at', 'topic', 'satisfaction', 'message'] });
  assert.deepEqual(CSV_EXPORT.freeText, { itemTypes: ['feedback', 'coach_rating'], column: 'message' });
  // Since 0.23.0 the contributor item types follow feedback (ADR 0069 point 8).
  assert.deepEqual(csvMedia(doc)['x-csv-item-types'].slice(5, 6), ['feedback']);
  const header = csvMedia(doc)['x-csv-columns'];
  assert.deepEqual(header.slice(header.indexOf('created_at'), header.indexOf('message') + 1), ['created_at', 'topic', 'satisfaction', 'message']);
  assert.equal(csvMedia(doc)['x-free-text'], 'feedback');
  assert.equal(csvMedia(doc)['x-csv-free-text-column'], 'message');
  // topic and satisfaction are the schemas of the request (vocabulary v5), not new lists.
  const request = schemas(doc).FeedbackRequest.properties;
  assert.equal(request.topic.$ref, '#/components/schemas/FeedbackTopic');
  assert.equal(request.satisfaction.$ref, '#/components/schemas/FeedbackSatisfaction');
  const table = doc.paths['/export'].get.description;
  assert.match(table, /\| `topic` \| feedback \| FeedbackTopic \|/);
  assert.match(table, /\| `satisfaction` \| feedback \| FeedbackSatisfaction /);
  assert.match(table, /\| `message` \| feedback, coach_rating \| /);
  // Only the feedback type fills any of the four new columns; the raw body schema is unchanged.
  const { byType } = csvExportColumns(doc);
  for (const column of ['topic', 'satisfaction']) {
    assert.deepEqual(Object.keys(byType).filter((t) => byType[t].includes(column)), ['feedback'], column);
  }
  assert.deepEqual(Object.keys(byType).filter((t) => byType[t].includes('message')), ['feedback', 'coach_rating']);
  // created_at is shared with the caller's submissions since 0.23.0 (a timestamp, not text).
  assert.deepEqual(Object.keys(byType).filter((t) => byType[t].includes('created_at')), ['feedback', 'contribution', 'coach_rating']);
  assert.deepEqual(csvMedia(doc).schema, { type: 'string', contentMediaType: 'text/csv' });
  assert.deepEqual(checkFeedbackText(doc), []);
  assert.deepEqual(checkCsvExport(doc), []);
  assert.deepEqual(checkOpenApi(doc, context), []);
});

// The reference of the rule the description states, so the backend test can pin the same bytes.
const NEUTRALISED = /^[=+\-@\t\r']/;
const csvMessageCell = (message) => `"${(NEUTRALISED.test(message) ? `'${message}` : message).replaceAll('"', '""')}"`;
const csvMessageRead = (cell) => {
  assert.ok(cell.startsWith('"') && cell.endsWith('"') && cell.length >= 2, 'enclosed in double quotes');
  const value = cell.slice(1, -1).replaceAll('""', '"');
  return value.startsWith("'") ? value.slice(1) : value;
};

test('export feedback: the description states the RFC 4180 quoting and the formula rule exactly', () => {
  const description = doc.paths['/export'].get.description.replace(/\s+/g, ' ');
  for (const fragment of [
    'if its first character is `=`, `+`, `-`, `@`, TAB, CR or the apostrophe `\'`, one single quote character `\'` (U+0027) is put in front of it',
    'every double quote in it is doubled',
    'Commas and line breaks stay as they are inside the quotes',
    'a line break is a single LF',
    'removes exactly one leading `\'` if the value starts with one',
    'the message `=SUM(A1)` is written as `"\'=SUM(A1)"`',
  ]) assert.ok(description.includes(fragment), fragment);
  assert.equal(csvMessageCell('=SUM(A1)'), '"\'=SUM(A1)"');
  assert.equal(csvMessageCell('+1'), '"\'+1"');
  assert.equal(csvMessageCell('-2'), '"\'-2"');
  assert.equal(csvMessageCell('@x'), '"\'@x"');
  assert.equal(csvMessageCell('a=b - c @d'), '"a=b - c @d"');
  assert.equal(csvMessageCell('He said "hi", then\nleft'), '"He said ""hi"", then\nleft"');
  assert.equal(csvMessageCell('="x"'), '"\'=""x"""');
  // The apostrophe, TAB and CR are covered too, so the rule is exactly reversible.
  assert.equal(csvMessageCell("'=x"), `"''=x"`);
  assert.equal(csvMessageCell("'x"), `"''x"`);
  assert.equal(csvMessageCell('x'), '"x"');
  assert.equal(csvMessageCell('=x'), `"'=x"`);
  assert.equal(csvMessageCell('\tx'), `"'\tx"`);
  assert.equal(csvMessageCell('\rx'), `"'\rx"`);
  assert.equal(csvMessageCell("a'b"), `"a'b"`);
});

test('export feedback: the quoting rule round-trips exactly over a set of strings', () => {
  const alphabet = ["'", '"', '=', '+', '-', '@', '\t', '\r', '\n', ',', ' ', 'a'];
  const values = [];
  // Every string of up to 4 characters over the alphabet.
  const grow = (prefix, depth) => {
    values.push(prefix);
    if (depth > 0) for (const c of alphabet) grow(prefix + c, depth - 1);
  };
  grow('', 4);
  for (const value of values) {
    const cell = csvMessageCell(value);
    assert.equal(csvMessageRead(cell), value, JSON.stringify(value));
    // No cell starts with a formula character (or TAB, CR) inside the quotes.
    assert.doesNotMatch(cell.slice(1), /^[=+\-@\t\r]/, JSON.stringify(value));
  }
});

test('export feedback lint fails: the marker on another column, another source, a second place, or gone', () => {
  const full = (d) => checkOpenApi(d, context);
  // Moved to another column of the export.
  for (const column of ['topic', 'created_at', 'photo_id', 'item_type']) {
    const d = broken((x) => { csvMedia(x)['x-csv-free-text-column'] = column; });
    assertProblem(checkCsvExport(d), `x-csv-free-text-column must be message, the one free-text column, got "${column}"`);
    assertProblem(full(d), 'x-csv-free-text-column must be message');
  }
  assertProblem(checkCsvExport(broken((d) => { delete csvMedia(d)['x-csv-free-text-column']; })), 'x-csv-free-text-column must be message');
  assertProblem(checkCsvExport(broken((d) => { delete csvMedia(d)['x-free-text']; })), 'must carry x-free-text: feedback');
  assertProblem(checkFeedbackText(broken((d) => { delete csvMedia(d)['x-free-text']; })), 'does not carry the marker');
  assertProblem(checkFeedbackText(broken((d) => { csvMedia(d)['x-free-text'] = 'note'; })), 'x-free-text must be feedback');
  // The column name moved in the contract only: no longer a column of the feedback item.
  assertProblem(checkCsvExport(broken((d) => { csvMedia(d)['x-csv-free-text-column'] = 'message'; csvMedia(d)['x-csv-columns'] = csvMedia(d)['x-csv-columns'].filter((c) => c !== 'message'); })), 'is not in x-csv-columns');
  // The spec moves the free-text column, or another item type fills it.
  assertProblem(checkCsvExport(doc, csvFeedbackSpec(CSV_EXPORT.itemTypes, { itemTypes: ['feedback'], column: 'topic' })), 'x-csv-free-text-column must be topic');
  assertProblem(checkCsvExport(doc, csvFeedbackSpec({ ...CSV_EXPORT.itemTypes, label_photo: { columns: ['photo_id', 'bean_id', 'message'] } })), 'item type label_photo must not fill the free-text column message');
  assertProblem(checkCsvExport(doc, csvFeedbackSpec({ ...CSV_EXPORT.itemTypes, feedback: { columns: ['created_at', 'topic', 'satisfaction'] } })), 'item type feedback does not have the free-text column message');
  assertProblem(checkCsvExport(broken((d) => { schemas(d).ShelfEntryInput.properties.message = { $ref: '#/components/schemas/FeedbackTopic' }; })), 'item type shelf_entry must not fill the free-text column message');
  // Another source: the marker on any other media type, response, schema or request.
  const elsewhere = {
    'another response': (d) => { d.paths['/profile'].get.responses['200'].content['application/json']['x-free-text'] = 'feedback'; },
    'the export JSON-less 401': (d) => { d.paths['/export'].get.responses['401'] = { description: 'x', 'x-free-text': 'feedback' }; },
    'the export operation': (d) => { d.paths['/export'].get['x-free-text'] = 'feedback'; },
    'the csv schema': (d) => { csvMedia(d).schema['x-free-text'] = 'feedback'; },
    'a component schema': (d) => { schemas(d).Brew.properties.note = { type: 'string', maxLength: 1000, 'x-free-text': 'feedback' }; },
    'a shared response': (d) => { d.components.responses.Unauthorized['x-free-text'] = 'feedback'; },
  };
  for (const [name, mutate] of Object.entries(elsewhere)) {
    assertProblem(checkFeedbackText(broken(mutate)), 'x-free-text is allowed only on', name);
    assertProblem(full(broken(mutate)), 'x-free-text is allowed only on');
  }
  // A response that reaches the request field still fails; only the export media object is exempt.
  assertProblem(checkFeedbackText(broken((d) => { csvMedia(d).schema = message(); })), 'GET /export: a response reaches the feedback text');
  assertProblem(checkFeedbackText(broken((d) => { d.paths['/profile'].get.responses['200'].content['application/json'].schema = message(); })), 'GET /profile: a response reaches the feedback text');
  // A $ref into the export response from another route does not get the exemption.
  const refMutations = {
    'the response object': (d) => { d.paths['/profile'].get.responses['200'] = { $ref: '#/paths/~1export/get/responses/200' }; },
    'the media type object': (d) => { d.paths['/profile'].get.responses['200'].content['application/json'].schema = { $ref: '#/paths/~1export/get/responses/200/content/text~1csv' }; },
    'a shared response': (d) => { d.components.responses.Echo = { $ref: '#/paths/~1export/get/responses/200' }; },
  };
  for (const [name, mutate] of Object.entries(refMutations)) {
    const problems = checkFeedbackText(broken(mutate));
    assert.ok(problems.some((p) => p.includes('reaches the feedback text')), `${name}: ${problems.join('; ')}`);
  }
  // The marker never moves into a request: the export route takes no body, and no request reaches it.
  assertProblem(checkFeedbackText(broken((d) => { d.paths['/export'].get.parameters = [{ name: 'q', in: 'query', schema: message() }]; })), 'parameters reach the feedback text');
  // No other free string appeared: the lint of the schemas is as strict as before.
  assert.deepEqual(lintSchemas(doc), []);
  assertProblem(lintSchemas(broken((d) => { schemas(d).FeedbackRequest.properties.subject = { type: 'string', maxLength: 100 }; })), 'string without enum, pattern or format');
  assert.equal(csvMedia(doc)['x-csv-free-text-column'], 'message');
  // x-csv-free-text-column is only allowed on the export's media type.
  assertProblem(checkCsvExport(broken((d) => { d.paths['/profile'].get.responses['200'].content['application/json']['x-csv-free-text-column'] = 'message'; })), 'x-csv-free-text-column is only allowed on the text/csv response of GET /export');
});

// ---- 0.17.0: looks_like_coffee (M2-T111) ----

test('0.17.0: looks_like_coffee is optional', () => {
  const product = doc.components.schemas.OpenFoodFactsProduct;
  assert.ok(product.properties.looks_like_coffee);
  assert.ok(!(product.required ?? []).includes('looks_like_coffee'));
});

// ---- 0.18.0: a shelf entry's bean may change with brews (M2-T149, ADR 0064) ----

// ---- 0.19.0: the pick flow and a bean from a catalogue coffee (M7-T20, ADR 0053 point 7) ----

const PICK_READS = {
  '/roaster_countries': { schema: 'RoasterCountryList', codes: ['200', '400', '401', '403', '429', '503'], query: [] },
  '/roasters': { schema: 'RoasterPage', codes: ['200', '400', '401', '403', '429', '503'], query: ['country_id', 'cursor', 'limit'] },
  '/roasters/{roaster_id}/coffees': { schema: 'CatalogueCoffeePage', codes: ['200', '400', '401', '403', '404', '429', '503'], query: ['cursor', 'limit'] },
  '/catalogue_coffees/{catalogue_coffee_id}': { schema: 'CatalogueCoffeeDetail', codes: ['200', '400', '401', '403', '404', '429', '503'], query: [] },
};
const COFFEE_FIELDS = ['catalogue_coffee_id', 'name', 'available', 'vocabulary_version', 'prefill_attributes', 'image_id', 'flavour_categories', 'coffeedb_url'];
const paramsOf = (op) => (op.parameters ?? []).map((p) => (p.$ref ? doc.components.parameters[p.$ref.split('/').pop()] : p));

test('pick-flow read routes: token routes with their codes (paid since 0.43.0, so 403), answers and query', () => {
  for (const [route, expected] of Object.entries(PICK_READS)) {
    assert.deepEqual(Object.keys(doc.paths[route]), ['get'], route);
    const op = doc.paths[route].get;
    assert.equal(op.security, undefined, route);
    assert.deepEqual(Object.keys(op.responses).sort(), expected.codes, `${route}: paid since 0.43.0, so 403`);
    assert.equal(op.responses['200'].content['application/json'].schema.$ref, `#/components/schemas/${expected.schema}`);
    assert.deepEqual(paramsOf(op).filter((p) => p.in === 'query').map((p) => p.name), expected.query, route);
  }
  const [country] = paramsOf(doc.paths['/roasters'].get);
  assert.deepEqual({ required: country.required, schema: country.schema }, { required: true, schema: { $ref: '#/components/schemas/Id' } });
});

test('pick-flow records: ids, coffeedb text, no counts; the coffee detail is the list item plus bean_id and roaster_description', () => {
  const s = schemas(doc);
  assert.deepEqual(Object.keys(s.RoasterCountry.properties), ['country_id', 'label', 'country_code']);
  assert.deepEqual(s.RoasterCountry.required, ['country_id', 'label', 'country_code']);
  assert.deepEqual(Object.keys(s.RoasterCountryList.properties), ['status', 'items']);
  assert.deepEqual(Object.keys(s.RoasterSummary.properties), ['roaster_id', 'name', 'city', 'website', 'coffeedb_url']);
  assert.deepEqual(Object.keys(s.CatalogueCoffee.properties), COFFEE_FIELDS);
  assert.deepEqual(Object.keys(s.CatalogueCoffeeDetail.properties), [...COFFEE_FIELDS, 'bean_id', 'roaster_description']);
  assert.deepEqual(s.CatalogueCoffeeDetail.required, s.CatalogueCoffee.required);
  for (const field of COFFEE_FIELDS) {
    const { description: a, ...item } = s.CatalogueCoffee.properties[field];
    const { description: b, ...detail } = s.CatalogueCoffeeDetail.properties[field];
    assert.deepEqual(detail, item, field);
  }
  assert.equal(s.CatalogueCoffee.properties.prefill_attributes.$ref, '#/components/schemas/BeanAttributes');
  for (const [name, field] of [['RoasterCountry', 'label'], ['RoasterSummary', 'name'], ['RoasterSummary', 'city'], ['CatalogueCoffee', 'name'], ['CatalogueCoffeeDetail', 'name']]) {
    assert.equal(s[name].properties[field]['x-free-text-from'], 'coffeedb', `${name}.${field}`);
    assert.equal(s[name].properties[field].readOnly, true, `${name}.${field}`);
  }
});

test('POST /beans: an optional catalogue_coffee_id that excludes a barcode; the 409 has no body', () => {
  const validate = compileComponentSchemas(doc);
  const base = { vocabulary_version: 5, attributes: { process: 'washed' } };
  const coffee = { ...base, catalogue_coffee_id: ID };
  assert.deepEqual(validate('BeanCreate', coffee), []);
  assert.notDeepEqual(validate('BeanCreate', { ...coffee, barcode: '4006381333931' }), []);
  assert.notDeepEqual(validate('BeanCreate', { ...coffee, open_food_facts_confirmed: true }), []);
  assert.notDeepEqual(validate('BeanCreate', { ...base, catalogue_coffee_id: '3f2b8c1e-5d7a-4e9b-8c3d-2a1b4c5d6e7f' }), []);
  const op = doc.paths['/beans'].post;
  assert.deepEqual(Object.keys(op.responses).sort(), ['201', '400', '401', '403', '404', '409', '429', '503']);
  assert.equal(op.responses['409'].content, undefined);
});

test('pick-flow requests take ids only: a country code or another pattern string fails', () => {
  assert.deepEqual(checkPickFlowRequests(doc), []);
  const message = 'takes a string that is not an Id, a vocabulary id, a barcode or a date';
  const parameter = (schema) => broken((d) => { d.paths['/roasters'].get.parameters[0] = { name: 'country', in: 'query', required: true, schema }; });
  assertProblem(checkPickFlowRequests(parameter({ type: 'string', pattern: '^[a-z]{2}$' })), `GET /roasters ${message}`);
  assertProblem(checkPickFlowRequests(parameter({ $ref: '#/components/schemas/CountryCode' })), `GET /roasters ${message}`);
  assertProblem(checkPickFlowRequests(parameter({ type: 'string', enum: ['de', 'ch'] })), `GET /roasters ${message}`);
  assertProblem(checkPickFlowRequests(parameter({ type: 'array', maxItems: 2, items: { type: 'string', pattern: '^[a-z]{2}$' } })), message);
  assertProblem(checkPickFlowRequests(broken((d) => { schemas(d).BeanCreate.properties.region = { type: 'string', pattern: '^[a-z]{2}$' }; })), `POST /beans ${message}`);
  assertProblem(checkPickFlowRequests(broken((d) => { schemas(d).BeanAttributes.properties.region = { $ref: '#/components/schemas/CountryCode' }; })), `POST /beans ${message}`);
  assertProblem(checkPickFlowRequests(broken((d) => { d.components.parameters.RoasterIdPath.schema = { type: 'string', pattern: '^[a-z-]{1,40}$' }; })), `GET /roasters/{roaster_id}/coffees ${message}`);
  assertProblem(checkPickFlowRequests(broken((d) => { schemas(d).Id.pattern = '^[a-z]{2}$'; })), 'components.schemas.Id must keep its shape');
  assertProblem(checkPickFlowRequests(broken((d) => { delete d.paths['/roaster_countries']; })), 'GET /roaster_countries: missing');
  // The idempotency key is allowed only as the header of POST /beans (0.41.0, ADR 0101).
  const keyRef = { $ref: '#/components/schemas/IdempotencyKey' };
  assertProblem(checkPickFlowRequests(broken((d) => { d.paths['/roasters'].get.parameters[0] = { name: 'Idempotency-Key', in: 'header', required: false, schema: keyRef }; })), `GET /roasters ${message}`);
  assertProblem(checkPickFlowRequests(broken((d) => { d.paths['/roasters'].get.parameters[0] = { name: 'x', in: 'query', required: false, schema: keyRef }; })), `GET /roasters ${message}`);
  assertProblem(checkPickFlowRequests(broken((d) => { schemas(d).BeanCreate.properties.region = keyRef; })), `POST /beans ${message}`);
  assertProblem(checkPickFlowRequests(broken((d) => { schemas(d).IdempotencyKey.pattern = '^[a-z]{2}$'; })), 'components.schemas.IdempotencyKey must keep its shape');
  // The whole lint carries the check.
  assertProblem(checkOpenApi(parameter({ type: 'string', pattern: '^[a-z]{2}$' }), context), message);
});

// ---- 0.20.0: vocabulary v6, ratings 1 to 5 (M2-T132, ADR 0057) ----

test('the descriptions say which scale a score, a community number and an exported score are on', () => {
  const s = schemas(doc);
  assert.match(s.Score.description, /scale is the one of the brew's vocabulary_version/);
  assert.match(s.Scores.description, /scale of the brew's vocabulary_version/);
  for (const name of ['ScoreMean', 'ScoreSpread']) assert.match(s[name].description, /scale of the latest vocabulary version \(beans/, name);
  const description = doc.paths['/export'].get.description;
  assert.match(description, /stored values, on the scale of the row's `vocabulary_version`/);
  const rows = description.split('\n').filter((line) => line.startsWith('| `scores_'));
  assert.equal(rows.length, loadVocabulary(6).criteria.criteria.length);
  for (const row of rows) assert.match(row, /scale of the row's `vocabulary_version`/, row);
});

// ---- 0.21.0: community bounds in beans (M2-T135, ADR 0057) ----

test('ScoreMean and ScoreSpread are bounded by the latest rating scale; Score keeps the union', () => {
  const s = schemas(doc);
  const { scale } = loadVocabulary(context.latestPublished).criteria;
  assert.deepEqual([s.ScoreMean.minimum, s.ScoreMean.maximum], [scale.minimum, scale.maximum]);
  // The standard deviation of values in [minimum, maximum] is at most half the width.
  assert.deepEqual([s.ScoreSpread.minimum, s.ScoreSpread.maximum], [0, (scale.maximum - scale.minimum) / 2]);
  assert.deepEqual([s.ScoreMean.multipleOf, s.ScoreSpread.multipleOf], [undefined, undefined]);
  assert.deepEqual([s.Score.minimum, s.Score.maximum], [1, 10]);
  const validate = compileComponentSchemas(doc);
  for (const mean of [1, 3.8, 5]) assert.deepEqual(validate('ScoreMean', mean), [], `mean ${mean}`);
  for (const mean of [0.9, 5.1, 7.5]) assert.notDeepEqual(validate('ScoreMean', mean), [], `mean ${mean}`);
  for (const spread of [0, 2]) assert.deepEqual(validate('ScoreSpread', spread), [], `spread ${spread}`);
  for (const spread of [-0.1, 2.1]) assert.notDeepEqual(validate('ScoreSpread', spread), [], `spread ${spread}`);
});

// ---- 0.22.0: the pick flow follows direct lookup (M7-T72, ADR 0067 and its addendum of 2026-12-06) ----

test('0.22.0: the direct-lookup changes are kept by later minors', () => {
  const [major, minor] = doc.info.version.split('.').map(Number);
  assert.ok(major === 0 && minor >= 22, doc.info.version);
});

const PICK_OPERATIONS = PICK_FLOW_ROUTES.map(({ method, route }) => [`${method.toUpperCase()} ${route}`, doc.paths[route][method]]);

test('direct lookup: the five reads and POST /beans answer 503 when CoffeeDB could not be asked; 429 stays the caller\'s own limit', () => {
  assert.deepEqual(PICK_FLOW_RESPONSES, { '429': 'CatalogueTooManyRequests', '503': 'CoffeeDbUnavailable' });
  assert.equal(PICK_OPERATIONS.length, 6);
  for (const [label, op] of PICK_OPERATIONS) {
    assert.deepEqual(op.responses['503'], { $ref: '#/components/responses/CoffeeDbUnavailable' }, label);
    assert.deepEqual(op.responses['429'], { $ref: '#/components/responses/CatalogueTooManyRequests' }, label);
  }
  const { CoffeeDbUnavailable: unavailable, CatalogueTooManyRequests: own } = doc.components.responses;
  for (const words of ['could not be asked', 'down', 'deadline', 'shared budget', 'answered 429', 'pauses']) {
    assert.ok(unavailable.description.includes(words), `503 says ${words}`);
  }
  assert.match(unavailable.description, /bean reads included, is unaffected/);
  assert.match(unavailable.description, /off or not set up are not 503/);
  assert.match(own.description, /^The caller's own limit/);
  assert.match(own.description, /is 503 \(CoffeeDbUnavailable\), never 429/);
  assert.deepEqual([unavailable.content, unavailable.headers, own.content], [undefined, undefined, undefined]);
  assert.deepEqual(Object.keys(own.headers), ['Retry-After']); // optional, since 0.41.0 (M19-T89)
  // No other operation answers them: the bean reads never fail because of CoffeeDB.
  for (const [route, item] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (PICK_FLOW_ROUTES.some((p) => p.route === route && p.method === method)) continue;
      for (const r of Object.values(op.responses ?? {})) {
        assert.ok(!['#/components/responses/CoffeeDbUnavailable', '#/components/responses/CatalogueTooManyRequests'].includes(r.$ref), `${method} ${route}`);
      }
    }
  }
  assert.deepEqual(checkPickFlowResponses(doc), []);
});

test('direct lookup lint: a missing or plain 503, a borrowed response and a body fail', () => {
  const at = (route, method, code, value) => broken((d) => {
    if (value === undefined) delete d.paths[route][method].responses[code];
    else d.paths[route][method].responses[code] = value;
  });
  assertProblem(checkPickFlowResponses(at('/roasters', 'get', '503')), 'GET /roasters: 503 must be exactly a $ref to #/components/responses/CoffeeDbUnavailable');
  assertProblem(checkPickFlowResponses(at('/beans', 'post', '503', { description: 'Down.' })), 'POST /beans: 503 must be exactly a $ref');
  assertProblem(checkPickFlowResponses(at('/catalogue_coffees/{catalogue_coffee_id}', 'get', '429', { $ref: '#/components/responses/TooManyRequests' })),
    'GET /catalogue_coffees/{catalogue_coffee_id}: 429 must be exactly a $ref to #/components/responses/CatalogueTooManyRequests');
  assertProblem(checkPickFlowResponses(at('/beans/{bean_id}', 'get', '503', { $ref: '#/components/responses/CoffeeDbUnavailable' })),
    'GET /beans/{bean_id}: 503 uses #/components/responses/CoffeeDbUnavailable, which only the pick-flow routes answer');
  assertProblem(checkPickFlowResponses(broken((d) => {
    d.components.responses.CoffeeDbUnavailable.content = { 'application/json': { schema: { $ref: '#/components/schemas/HealthStatus' } } };
  })), 'components.responses.CoffeeDbUnavailable has no body and no headers');
  assertProblem(checkPickFlowResponses(broken((d) => { delete d.components.responses.CatalogueTooManyRequests; })), 'components.responses.CatalogueTooManyRequests is missing');
  assertProblem(checkOpenApi(at('/roasters', 'get', '503'), context), 'GET /roasters: 503 must be exactly');
});

test('direct lookup wording: no import; not_available means off or not set up; who sorts; no picture', () => {
  const text = readFileSync(join(CONTRACTS, 'openapi.yaml'), 'utf8');
  assert.doesNotMatch(text, /\bimport(s|ed)?\b/i, 'descriptions stop speaking of an import');
  assert.doesNotMatch(text, /purge/i);
  const s = schemas(doc);
  assert.match(s.PickListStatus.description, /not_available when lookups at CoffeeDB are off or not set up/);
  assert.match(s.PickListStatus.description, /not not_available\s+but a 503/);
  const op = (route) => doc.paths[route].get;
  assert.match(op('/roaster_countries').description, /CoffeeDB offers no list of these countries, so the server builds it/);
  assert.match(op('/roaster_countries').description, /one\s+small probe per country/);
  assert.match(op('/roaster_countries').description, /at most\s+24 hours/);
  // Roasters: sorted by the source, the server keeps its order.
  assert.match(op('/roasters').summary, /A to Z as CoffeeDB sorts them/);
  assert.match(op('/roasters').description, /CoffeeDB sorts them by name from A to Z/);
  assert.match(op('/roasters').description, /every country_id while lookups are off or not\s+set up/);
  // Coffees of a roaster: sorted by the server, A to Z per page only.
  assert.match(op('/roasters/{roaster_id}/coffees').summary, /A to Z within each page/);
  assert.match(op('/roasters/{roaster_id}/coffees').description, /CoffeeDB states no order/);
  assert.match(op('/roasters/{roaster_id}/coffees').description, /A to Z within each page only/);
  assert.match(op('/roasters/{roaster_id}/coffees').description, /archived coffees are\s+left out/);
  // Since 0.24.0 the wording names both cases explicitly (ADR 0070 point 1.2); see the 0.24.0 section.
  assert.match(op('/catalogue_coffees/{catalogue_coffee_id}').description, /archived but still answers, with available false/);
  // Off or not set up: an empty roaster page, 404 for the coffee reads and the create.
  for (const route of ['/roasters/{roaster_id}/coffees', '/catalogue_coffees/{catalogue_coffee_id}']) {
    assert.match(op(route).responses['404'].description, /lookups are off or not set up/, route);
  }
  assert.match(doc.paths['/beans'].post.responses['404'].description, /lookups are off or not set up/);
  // Ids: derived by the server, the same for life; the country id never a code.
  assert.match(s.RoasterCountry.properties.country_id.description, /derived from the\s+country by the server, so it is the same for life/);
  assert.match(s.RoasterSummary.properties.roaster_id.description, /same roaster always has the same id/);
  assert.match(s.CatalogueCoffee.properties.catalogue_coffee_id.description, /at most\s+24 hours after it last listed the coffee, and for good once a bean\s+is made from it/);
  // Pictures: image_id is a server copy's id since 0.26.0 (ADR 0072), never an address; see the 0.26.0 section.
  for (const name of ['CatalogueCoffee', 'CatalogueCoffeeDetail']) assert.match(s[name].properties.image_id.description, /^(Since 0\.26\.0|The picture id)/, name);
  assert.match(doc.paths['/catalogue_images/{image_id}'].get.description, /No image of\s+CoffeeDB is copied or served here/);
  assert.match(doc.paths['/catalogue_images/{image_id}'].get.description, /GET \/catalogue_pictures\/\{image_id\}/);
  // Bean.roaster: from a lookup or the cache only, the roaster's name is not kept.
  assert.match(s.Bean.properties.roaster.description, /lookup at CoffeeDB or its cache of at most 24 hours/);
  assert.match(s.Bean.properties.roaster.description, /The roaster's name is not kept with the\s+bean/);
  assert.match(s.RoasterLinkSource.description, /parked since ADR 0067/);
  assert.deepEqual(s.RoasterLinkSource.enum, ['operator', 'catalogue'], 'no id is removed');
});

test('Bean gains an optional read-only catalogue_coffee: our id, the kept name as coffeedb text, the credit link', () => {
  const s = schemas(doc);
  assert.deepEqual(s.Bean.properties.catalogue_coffee, {
    description: s.Bean.properties.catalogue_coffee.description,
    $ref: '#/components/schemas/BeanCatalogueCoffee',
  });
  assert.ok(!s.Bean.required.includes('catalogue_coffee'), 'absent for a bean without a catalogue coffee');
  const kept = s.BeanCatalogueCoffee;
  assert.equal(kept.additionalProperties, false);
  assert.deepEqual(Object.keys(kept.properties), ['catalogue_coffee_id', 'name', 'coffeedb_url']);
  assert.deepEqual(kept.required, ['catalogue_coffee_id', 'name', 'coffeedb_url']);
  assert.equal(kept.properties.catalogue_coffee_id.$ref, '#/components/schemas/Id');
  assert.equal(kept.properties.coffeedb_url.$ref, '#/components/schemas/CoffeeDbUrl');
  const { description: _a, ...name } = kept.properties.name;
  const { description: _b, ...listName } = s.CatalogueCoffee.properties.name;
  assert.deepEqual(name, listName, 'the name has the length and marking of CatalogueCoffee.name');
  assert.equal(name['x-free-text-from'], 'coffeedb');
  assert.equal(name.readOnly, true);
  const validate = compileComponentSchemas(doc);
  const coffee = { catalogue_coffee_id: ID, name: 'Example <i>coffee</i>', coffeedb_url: 'https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000' };
  assert.deepEqual(validate('BeanCatalogueCoffee', coffee), []);
  const bean = { bean_id: ID, vocabulary_version: 6, verified: false, open_food_facts_match: false, picked_attributes: { process: 'washed' }, operator_attributes: {} };
  assert.deepEqual(validate('Bean', bean), []);
  assert.deepEqual(validate('Bean', { ...bean, catalogue_coffee: coffee }), []);
  for (const bad of [
    { ...coffee, name: '' },
    { ...coffee, name: 'x'.repeat(151) },
    { ...coffee, catalogue_coffee_id: '3f2b8c1e-5d7a-4e9b-8c3d-2a1b4c5d6e7f' },
    { ...coffee, coffeedb_url: 'https://example.com/coffees/x' },
    { ...coffee, image_id: ID },
    { catalogue_coffee_id: ID, name: 'Example' },
  ]) assert.notDeepEqual(validate('BeanCatalogueCoffee', bad), [], JSON.stringify(bad));
  // Nothing the client sends can carry it.
  for (const name of ['BeanCreate', 'BeanAttributes', 'ShelfEntryInput']) {
    assert.equal(s[name].properties.catalogue_coffee, undefined, name);
    assert.equal(s[name].properties.coffeedb_url, undefined, name);
  }
});

test('catalogue_coffee and coffeedb_url are response-only: no request body or parameter reaches them', () => {
  assert.deepEqual(RESPONSE_ONLY_FIELDS, {
    country_code: 'CountryCode', catalogue_coffee: 'BeanCatalogueCoffee', coffeedb_url: 'CoffeeDbUrl', curated: 'BeanCurated', curated_revision: 'CuratedRevision',
  });
  assert.deepEqual(findRequestFreeText(doc), []);
  assert.deepEqual(checkResponseOnlyFields(doc), []);
  const problems = findRequestFreeText(broken((d) => {
    const s = schemas(d);
    // The kept coffee put into a request body by name, and by $ref under another name.
    s.BeanCreate.properties.catalogue_coffee = { $ref: '#/components/schemas/BeanCatalogueCoffee' };
    s.ShelfEntryInput.properties.coffee = { $ref: '#/components/schemas/BeanCatalogueCoffee' };
    // The credit link inline by name and by $ref, and as a parameter.
    s.ProfileInput.properties.coffeedb_url = { type: 'string', pattern: '^https://coffeedb\\.pro/x$' };
    s.BrewParameters.properties.link = { $ref: '#/components/schemas/CoffeeDbUrl' };
    d.paths['/rankings'].get.parameters.push({ name: 'catalogueCoffee', in: 'query', schema: { $ref: '#/components/schemas/Id' } });
  }));
  for (const fragment of [
    '#/components/schemas/BeanCreate/properties/catalogue_coffee: the response-only field catalogue_coffee is reachable from the POST /beans request body',
    'the response-only schema BeanCatalogueCoffee is reachable from the POST /beans request body',
    'the response-only schema BeanCatalogueCoffee is reachable from the POST /shelf request body',
    'free text from coffeedb is reachable from the POST /shelf request body',
    '#/components/schemas/ProfileInput/properties/coffeedb_url: the response-only field coffeedb_url is reachable from the PUT /profile request body',
    'the response-only schema CoffeeDbUrl is reachable from the POST /brews request body',
    'the response-only parameter catalogueCoffee is reachable from GET /rankings parameters',
  ]) assertProblem(problems, fragment);
  // The whole lint carries it.
  assertProblem(checkOpenApi(broken((d) => {
    schemas(d).BeanCreate.properties.catalogue_coffee = { $ref: '#/components/schemas/BeanCatalogueCoffee' };
  }), context), 'the response-only field catalogue_coffee is reachable from the POST /beans request body');
  // The request's catalogue_coffee_id is another name: an Id, allowed.
  assert.equal(schemas(doc).BeanCreate.properties.catalogue_coffee_id.$ref, '#/components/schemas/Id');
  // A property of either name must be exactly the response-only schema.
  assertProblem(checkResponseOnlyFields(broken((d) => {
    schemas(d).Bean.properties.catalogue_coffee = { $ref: '#/components/schemas/CatalogueCoffee' };
  })), 'catalogue_coffee must be exactly a $ref to #/components/schemas/BeanCatalogueCoffee');
  assertProblem(checkResponseOnlyFields(broken((d) => {
    schemas(d).RoasterSummary.properties.coffeedb_url = { type: 'string', pattern: '^https://coffeedb\\.pro/x$' };
  })), 'coffeedb_url must be exactly a $ref to #/components/schemas/CoffeeDbUrl');
  assertProblem(checkResponseOnlyFields(broken((d) => { delete schemas(d).BeanCatalogueCoffee; delete schemas(d).Bean.properties.catalogue_coffee; })),
    'the response-only schema BeanCatalogueCoffee of catalogue_coffee is missing');
});

test('every CoffeeDB record of an answer carries its credit link (coffeedb_url, required)', () => {
  const s = schemas(doc);
  for (const name of ['Roaster', 'RoasterSummary', 'CatalogueCoffee', 'CatalogueCoffeeDetail', 'BeanCatalogueCoffee']) {
    assert.equal(s[name].properties.coffeedb_url.$ref, '#/components/schemas/CoffeeDbUrl', name);
    assert.ok(s[name].required.includes('coffeedb_url'), name);
  }
  assert.match(s.CoffeeDbUrl.description, /built by the server\s+for each answer and not stored/);
  assert.match(s.CatalogueCoffee.description, /which is\s+why every answer carries it/);
});

test('the CSV export is unchanged by the catalogue coffee: no column, no exported schema reaches it', () => {
  assert.deepEqual(csvMedia(doc)['x-csv-columns'], EXPORT_COLUMNS);
  for (const column of EXPORT_COLUMNS) assert.doesNotMatch(column, /catalogue|coffeedb/);
  assert.deepEqual(checkCsvExport(doc), []);
  const reached = new Set();
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (node === null || typeof node !== 'object') return;
    for (const [key, child] of Object.entries(node)) {
      if (key === '$ref' && typeof child === 'string' && !reached.has(child)) {
        reached.add(child);
        visit(doc.components.schemas[child.replace('#/components/schemas/', '')]);
      } else visit(child);
    }
  };
  for (const { schema } of Object.values(CSV_EXPORT.itemTypes)) if (schema) visit(schemas(doc)[schema]);
  for (const name of ['Bean', 'BeanCatalogueCoffee', 'CatalogueCoffee', 'CoffeeDbUrl']) {
    assert.ok(!reached.has(`#/components/schemas/${name}`), `the export reaches ${name}`);
  }
});

// ---- 0.23.0: curated entries and trusted contributors (M8-T1, ADR 0060, ADR 0069) ----

const ULID_A = '01JDQ6Y8Z5W4V3T2S1R0P9N8M1';
const ULID_B = '01JDQ6Y8Z5W4V3T2S1R0P9N8M2';
const curatedRef = (name) => ({ $ref: `#/components/schemas/${name}` });

test('0.23.0: the curated-entry changes are kept by later minors', () => {
  const [major, minor] = doc.info.version.split('.').map(Number);
  assert.ok(major === 0 && minor >= 23, doc.info.version);
});

test('curated text: the two typed fields are marked, length-limited and taken by POST /contributions only', () => {
  assert.deepEqual(checkCuratedText(doc), []);
  assert.deepEqual(CURATED_TYPED_TEXT, [{ schema: 'CuratedName', maxLength: 80 }, { schema: 'CuratedMakerName', maxLength: 60 }]);
  for (const { schema, maxLength } of CURATED_TYPED_TEXT) {
    assert.deepEqual(
      Object.fromEntries(Object.entries(schemas(doc)[schema]).filter(([key]) => key !== 'description')),
      { type: 'string', minLength: 1, maxLength, 'x-free-text': 'curated' },
      schema,
    );
  }
  assert.deepEqual(CURATED_SUBMISSION.fields, { name: 'CuratedName', maker: 'CuratedMakerName' });
  // The feedback message, the brew question (0.47.0), the sealed memory (0.54.0) and the two curated schemas are the only places the marker may sit.
  assert.deepEqual(Object.keys(TYPED_TEXT_FIELDS), [
    '#/components/schemas/FeedbackRequest/properties/message', '#/components/schemas/CoachBrewStepRequest/properties/question',
    '#/components/schemas/CoachBrewStepRequest/properties/memory',
    '#/components/schemas/CoachRatingRequest/properties/reason',
    '#/components/schemas/CuratedName', '#/components/schemas/CuratedMakerName',
  ]);
  const text = readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8');
  assert.equal(text.match(/^\s+x-free-text: curated$/gm).length, 2);
  assert.equal(text.match(/^\s+x-free-text-from: curated$/gm).length, CURATED_PUBLISHED_TEXT.length);
});

test('curated text: the published name and maker are response-only text of the source curated, bounded like the typed fields', () => {
  assert.deepEqual(CURATED_PUBLISHED_TEXT.map(({ schema, property }) => `${schema}.${property}`), ['BeanCurated.name', 'BeanCurated.maker', 'CuratedMaker.name']);
  for (const { schema, property, maxLength } of CURATED_PUBLISHED_TEXT) {
    const node = schemas(doc)[schema].properties[property];
    assert.equal(node['x-free-text-from'], 'curated');
    assert.equal(node.readOnly, true);
    assert.equal(node.maxLength, maxLength);
  }
  assert.equal(schemas(doc).Bean.properties.curated.$ref, '#/components/schemas/BeanCurated');
  assert.deepEqual(schemas(doc).Bean.not, { required: ['catalogue_coffee', 'curated'] });
});

test('curated lint fails: any other free-text field, typed or response-only', () => {
  // A plain free string anywhere stays a defect.
  assertProblem(lintSchemas(broken((d) => { schemas(d).ContributionInput.properties.notes = { type: 'string', maxLength: 200 }; })), 'string without enum, pattern or format');
  // The curated marker on another field: a defect in both checks, and the string stays free text.
  const third = broken((d) => { schemas(d).ContributionInput.properties.origin_text = { type: 'string', minLength: 1, maxLength: 60, 'x-free-text': 'curated' }; });
  assertProblem(checkCuratedText(third), 'x-free-text: curated is allowed only on components/schemas/CuratedName, components/schemas/CuratedMakerName');
  assertProblem(lintSchemas(third), 'x-free-text is only allowed on');
  assertProblem(lintSchemas(third), 'string without enum, pattern or format');
  // A third typed schema.
  const another = broken((d) => { schemas(d).CuratedNote = { type: 'string', minLength: 1, maxLength: 60, 'x-free-text': 'curated' }; schemas(d).ContributionInput.properties.note = curatedRef('CuratedNote'); });
  assertProblem(checkCuratedText(another), 'components/schemas/CuratedNote: x-free-text: curated is allowed only on');
  assertProblem(lintSchemas(another), 'string without enum, pattern or format');
  // The feedback marker on a curated field, or the curated marker on the feedback message.
  assertProblem(lintSchemas(broken((d) => { schemas(d).CuratedName['x-free-text'] = 'feedback'; })), 'x-free-text must be curated');
  assertProblem(checkCuratedText(broken((d) => { schemas(d).CuratedName['x-free-text'] = 'feedback'; })), 'must carry x-free-text: curated');
  assertProblem(lintSchemas(broken((d) => { schemas(d).FeedbackRequest.properties.message['x-free-text'] = 'curated'; })), 'x-free-text must be feedback');
  // Response-only curated text on another field.
  const published = broken((d) => { schemas(d).RoasterSummary.properties.nickname = { type: 'string', maxLength: 60, readOnly: true, 'x-free-text-from': 'curated' }; });
  assertProblem(checkCuratedText(published), 'x-free-text-from: curated is allowed only on');
});

test('curated lint fails: a typed field without its limit, longer, with a pattern, or read-only', () => {
  assertProblem(lintSchemas(broken((d) => { schemas(d).CuratedName.maxLength = 81; })), 'curated text needs maxLength 80');
  assertProblem(checkCuratedText(broken((d) => { schemas(d).CuratedName.maxLength = 81; })), 'curated text needs maxLength 80');
  assertProblem(lintSchemas(broken((d) => { delete schemas(d).CuratedMakerName.maxLength; })), 'curated text needs maxLength 60');
  assertProblem(checkCuratedText(broken((d) => { delete schemas(d).CuratedMakerName.minLength; })), 'needs minLength 1');
  assertProblem(checkCuratedText(broken((d) => { schemas(d).CuratedName.pattern = '^[a-z]{1,80}$'; })), 'takes no pattern');
  assertProblem(checkCuratedText(broken((d) => { schemas(d).CuratedName.readOnly = true; })), 'takes no readOnly');
  assertProblem(lintSchemas(broken((d) => { delete schemas(d).CuratedName['x-free-text']; })), 'string without enum, pattern or format');
  assertProblem(checkCuratedText(broken((d) => { delete schemas(d).CuratedName; })), 'components/schemas/CuratedName: missing');
  assertProblem(checkCuratedText(broken((d) => { schemas(d).BeanCurated.properties.name.maxLength = 150; })), 'published curated text needs maxLength 80');
});

test('curated lint fails: the typed text in any response, so no other user (and not the sender) ever reads a submission', () => {
  // The caller's own list.
  assertProblem(checkCuratedText(broken((d) => { schemas(d).Contribution.properties.name = curatedRef('CuratedName'); })), 'GET /contributions: a response reaches the curated text');
  // Another user's read of a bean, however deep.
  assertProblem(checkCuratedText(broken((d) => { schemas(d).BeanCurated.properties.suggested = curatedRef('CuratedMakerName'); })), 'GET /beans/{bean_id}: a response reaches the curated text');
  assertProblem(checkCuratedText(broken((d) => { schemas(d).CuratedMaker.properties.alias = curatedRef('CuratedMakerName'); })), 'GET /curated_makers: a response reaches the curated text');
  // The submission's own answer.
  assertProblem(checkCuratedText(broken((d) => {
    d.paths['/contributions'].post.responses['201'].content['application/json'].schema = curatedRef('ContributionInput');
  })), 'POST /contributions: a response reaches the curated text');
  // A shared response, and the CSV export.
  assertProblem(checkCuratedText(broken((d) => {
    d.components.responses.Echo = { description: 'x', content: { 'application/json': { schema: curatedRef('ContributionInput') } } };
  })), 'components.responses.Echo: a response reaches the curated text');
  assertProblem(checkCuratedText(broken((d) => { schemas(d).ShelfEntry.properties.maker = curatedRef('CuratedMakerName'); })), 'the export schema ShelfEntry (shelf_entry) reaches the curated text');
});

test('curated lint fails: the typed text in any other request', () => {
  assertProblem(checkCuratedText(broken((d) => { schemas(d).ShelfEntryInput.properties.name = curatedRef('CuratedName'); })), 'POST /shelf: the request body reaches the curated text; only POST /contributions takes it');
  assertProblem(checkCuratedText(broken((d) => { schemas(d).BeanCreate.properties.maker = curatedRef('CuratedMakerName'); })), 'POST /beans: the request body reaches the curated text');
  assertProblem(checkCuratedText(broken((d) => { schemas(d).FeedbackRequest.properties.coffee = curatedRef('CuratedName'); })), 'POST /feedback: the request body reaches the curated text');
  assertProblem(checkCuratedText(broken((d) => {
    d.paths['/curated_makers'].get.parameters.push({ name: 'q', in: 'query', schema: curatedRef('CuratedMakerName') });
  })), 'GET /curated_makers: parameters reach the curated text');
  assertProblem(checkCuratedText(broken((d) => { d.components.parameters.Search = { name: 'q', in: 'query', schema: curatedRef('CuratedName') }; })), 'components.parameters.Search: a parameter reaches the curated text');
  // The one route must take exactly its body, with exact $refs.
  assertProblem(checkCuratedText(broken((d) => { delete d.paths['/contributions'].post; })), 'POST /contributions is missing');
  assertProblem(checkCuratedText(broken((d) => { d.paths['/contributions'].post.requestBody.content['application/json'].schema = curatedRef('BeanCreate'); })), 'the request body must be application/json with $ref #/components/schemas/ContributionInput');
  assertProblem(checkCuratedText(broken((d) => { schemas(d).ContributionInput.properties.name = { type: 'string', minLength: 1, maxLength: 80, 'x-free-text': 'curated' }; })), 'ContributionInput/properties/name: must be exactly a $ref to #/components/schemas/CuratedName');
});

test('curated lint fails: the published text or the curated group reachable from a request', () => {
  const problems = findRequestFreeText(broken((d) => {
    schemas(d).ContributionInput.properties.curated = curatedRef('BeanCurated');
    schemas(d).ShelfEntryInput.properties.maker = curatedRef('CuratedMaker');
  }));
  assertProblem(problems, 'the response-only field curated is reachable from the POST /contributions request body');
  assertProblem(problems, 'free text from curated is reachable from the POST /shelf request body');
  assertProblem(checkResponseOnlyFields(broken((d) => { schemas(d).Bean.properties.curated = { $ref: '#/components/schemas/CuratedMaker' }; })), 'curated must be exactly a $ref to #/components/schemas/BeanCurated');
  // The whole lint (checkOpenApi) fails on each kind.
  assertProblem(checkOpenApi(broken((d) => { schemas(d).Contribution.properties.name = curatedRef('CuratedName'); }), context), 'a response reaches the curated text');
  assertProblem(checkOpenApi(broken((d) => { schemas(d).ShelfEntryInput.properties.note = { type: 'string', maxLength: 80 }; }), context), 'string without enum, pattern or format');
});

test('curated schemas accept what ADR 0069 allows and reject what it forbids', () => {
  const attributes = {};
  const ok = { vocabulary_version: 6, barcode: '4006381333931', name: 'Example Espresso', maker: 'Example Roastery', attributes };
  assert.deepEqual(validate('ContributionInput', ok), []);
  assert.deepEqual(validate('ContributionInput', { vocabulary_version: 6, bean_id: ULID_A, maker_id: ULID_B, attributes }), []);
  assert.deepEqual(validate('ContributionInput', { ...ok, name: 'x'.repeat(80), maker: 'y'.repeat(60) }), []);
  const rejects = (value, why) => assert.notDeepEqual(validate('ContributionInput', value), [], why);
  rejects({ ...ok, name: 'x'.repeat(81) }, 'name over 80');
  rejects({ ...ok, maker: 'y'.repeat(61) }, 'maker over 60');
  rejects({ ...ok, name: '' }, 'empty name');
  rejects({ ...ok, bean_id: ULID_A }, 'bean_id and barcode together');
  rejects({ ...ok, user_id: ULID_A }, 'no user id');
  rejects({ ...ok, notes: 'more text' }, 'no third text field');
  rejects({ ...ok, attributes: { process: 'sun dried' } }, 'attributes are ids');
  rejects({ ...ok, maker_id: 'Example Roastery' }, 'maker_id is an id');
  const curated = { name: 'Example Espresso', maker_id: ULID_B, maker: 'Example Roastery', image_id: ULID_A, revision: 1 };
  const bean = { bean_id: ULID_A, vocabulary_version: 6, verified: true, open_food_facts_match: false, picked_attributes: {}, operator_attributes: {}, curated };
  assert.deepEqual(validate('Bean', bean), []);
  assert.notDeepEqual(validate('Bean', { ...bean, curated: { ...curated, revision: 0 } }), []);
  assert.notDeepEqual(validate('Bean', { ...bean, catalogue_coffee: { catalogue_coffee_id: ULID_B, name: 'x', coffeedb_url: 'https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000' } }), [], 'never with catalogue_coffee');
  assert.deepEqual(validate('CuratedMakerPage', { items: [{ maker_id: ULID_B, name: 'Example Roastery' }], next_cursor: 'abc' }), []);
  assert.deepEqual(validate('CuratedCoffeePage', { items: [bean] }), []);
  assert.deepEqual(validate('ContributorStatus', { contributor_code: '7K3M9Q2XRT', contributor: true, publication_consent: false }), []);
  for (const code of ['7k3m9q2xrt', '7K3M9Q2XR', 'ILOU000000', ULID_A]) assert.notDeepEqual(validate('ContributorStatus', { contributor_code: code, contributor: false, publication_consent: false }), [], code);
  assert.deepEqual(validate('Contribution', { contribution_id: ULID_A, state: 'pending', created_at: '2026-12-06T10:00:00Z', photo_ids: [ULID_B] }), []);
  assert.notDeepEqual(validate('Contribution', { contribution_id: ULID_A, state: 'withdrawn', created_at: '2026-12-06T10:00:00Z', photo_ids: [] }), []);
  assert.notDeepEqual(validate('Contribution', { contribution_id: ULID_A, state: 'pending', created_at: '2026-12-06T10:00:00Z', photo_ids: [ULID_A, ULID_A, ULID_A, ULID_A] }), []);
  assert.notDeepEqual(validate('Contribution', { contribution_id: ULID_A, state: 'pending', created_at: '2026-12-06T10:00:00Z', photo_ids: [], name: 'x' }), [], 'no text in the answer');
  assert.deepEqual(validate('ContributorConsent', { publication_consent: true }), []);
  assert.notDeepEqual(validate('ContributorConsent', { publication_consent: true, contributor: true }), [], 'the role is never sent');
});

test('the contributor routes: the role is read, never written; every route needs the token; the answers hold no typed text', () => {
  const s = schemas(doc);
  assert.deepEqual(Object.keys(s.ContributorConsent.properties), ['publication_consent']);
  assert.deepEqual(Object.keys(doc.paths['/contributor']), ['get']);
  assert.deepEqual(Object.keys(doc.paths['/contributor/consent']), ['put']);
  for (const route of ['/contributor', '/contributor/consent', '/contributions', '/contributions/{contribution_id}', '/contributions/{contribution_id}/photos', '/curated_makers', '/curated_makers/{maker_id}/coffees']) {
    for (const op of Object.values(doc.paths[route])) {
      assert.equal(op.security, undefined, route);
      assert.ok('401' in op.responses, route);
    }
  }
  for (const route of ['/contributions']) assert.ok('403' in doc.paths[route].post.responses);
  assert.ok('403' in doc.paths['/contributions/{contribution_id}/photos'].post.responses);
  assert.equal(doc.paths['/contributions/{contribution_id}/photos'].post.responses['201'].content['application/json'].schema.$ref, '#/components/schemas/LabelPhotoUpload');
  assert.deepEqual(API_ENUMS.contribution_state, ['pending', 'accepted', 'rejected']);
});


// ---- 0.23.0 after review: the export of a person's submissions, the refresh, the exclusions ----

test('export: the caller\'s contributor row, submissions and their photos; the typed text only in name and maker of contribution', () => {
  assert.deepEqual(CSV_EXPORT.itemTypes.contributor, { columns: ['contributor_code', 'contributor', 'publication_consent', 'role_granted_at', 'consent_given_at'] });
  assert.deepEqual(CSV_EXPORT.itemTypes.contribution_photo, { columns: ['photo_id', 'contribution_id'] });
  assert.deepEqual(CSV_EXPORT.curatedText, { itemType: 'contribution', columns: ['name', 'maker'] });
  assert.deepEqual(csvMedia(doc)['x-csv-curated-text-columns'], ['name', 'maker']);
  // The typed fields of the submission are exactly the curated columns.
  assert.deepEqual(Object.keys(CURATED_SUBMISSION.fields), ['name', 'maker']);
  const { byType } = csvExportColumns(doc);
  for (const column of ['name', 'maker', 'state', 'maker_id', 'barcode']) {
    assert.deepEqual(Object.keys(byType).filter((t) => byType[t].includes(column)), ['contribution'], column);
  }
  assert.deepEqual(Object.keys(byType).filter((t) => byType[t].includes('contribution_id')), ['contribution', 'contribution_photo']);
  const description = doc.paths['/export'].get.description;
  for (const fragment of ['ADR 0069 point 8', '`name` and `maker` (item type `contribution`) are written by\n  the same rule'.replace('\n  ', ' ')]) {
    assert.ok(description.replace(/\s+/g, ' ').includes(fragment.replace(/\s+/g, ' ')), fragment);
  }
  assert.deepEqual(checkCsvExport(doc), []);
  assert.deepEqual(checkCuratedText(doc), []);
});

test('export lint fails: the curated text columns moved, widened, filled by another item type, or put anywhere else', () => {
  assertProblem(checkCsvExport(broken((d) => { csvMedia(d)['x-csv-curated-text-columns'] = ['name', 'maker', 'message']; })), 'x-csv-curated-text-columns must be [name, maker]');
  assertProblem(checkCuratedText(broken((d) => { csvMedia(d)['x-csv-curated-text-columns'] = ['name']; })), 'must name exactly the typed fields name, maker of ContributionInput');
  assertProblem(checkCuratedText(broken((d) => { delete csvMedia(d)['x-csv-curated-text-columns']; })), 'must name exactly the typed fields');
  assertProblem(checkCsvExport(broken((d) => {
    d.paths['/profile'].get.responses['200'].content['application/json']['x-csv-curated-text-columns'] = ['name', 'maker'];
  })), 'x-csv-curated-text-columns is only allowed on the text/csv response of GET /export');
  // Another item type filling a curated column: a resource field named maker.
  assertProblem(checkCsvExport(broken((d) => {
    schemas(d).ShelfEntryInput.properties.maker = { $ref: '#/components/schemas/Id' };
    csvMedia(d)['x-csv-columns'] = [...csvMedia(d)['x-csv-columns']];
  })), 'item type shelf_entry must not fill the curated text column maker');
  // The typed text marker on the export media type instead of the column list.
  assertProblem(checkCuratedText(broken((d) => { csvMedia(d)['x-free-text'] = 'curated'; })), 'not x-free-text: curated');
  // A JSON response still never returns it, the caller's own included.
  assertProblem(checkCuratedText(broken((d) => { schemas(d).Contribution.properties.maker = curatedRef('CuratedMakerName'); })), 'GET /contributions: a response reaches the curated text');
});

test('refresh: a shelf entry carries the curated revision of its bean, response-only and not exported (ADR 0069 point 7)', () => {
  const s = schemas(doc);
  assert.equal(s.ShelfEntry.properties.curated_revision.$ref, '#/components/schemas/CuratedRevision');
  assert.equal(s.BeanCurated.properties.revision.$ref, '#/components/schemas/CuratedRevision');
  assert.deepEqual({ type: s.CuratedRevision.type, minimum: s.CuratedRevision.minimum, maximum: s.CuratedRevision.maximum }, { type: 'integer', minimum: 1, maximum: 1000000 });
  assert.ok(!('curated_revision' in s.ShelfEntryInput.properties));
  assert.deepEqual(CSV_EXPORT.omitted, { shelf_entry: ['curated_revision'] });
  assert.ok(!csvMedia(doc)['x-csv-columns'].includes('curated_revision'));
  assert.deepEqual(validate('ShelfEntry', { shelf_entry_id: ULID_A, values: { vocabulary_version: 6, bean_id: ULID_B, purchase_date: '2026-12-01' }, curated_revision: 3 }), []);
  assert.notDeepEqual(validate('ShelfEntry', { shelf_entry_id: ULID_A, values: { vocabulary_version: 6, bean_id: ULID_B, purchase_date: '2026-12-01' }, curated_revision: 0 }), []);
  // Sent by a client, it is refused by the lint.
  assertProblem(findRequestFreeText(broken((d) => { schemas(d).ShelfEntryInput.properties.curated_revision = { $ref: '#/components/schemas/CuratedRevision' }; })), 'curated_revision');
  // An omitted column that is no field is a problem, and dropping the omission adds a column the header lacks.
  assertProblem(csvExportColumns(doc, { ...CSV_EXPORT, omitted: { shelf_entry: ['revision'] } }).problems, 'the omitted field revision is not a field of ShelfEntry');
  assertProblem(checkCsvExport(doc, { ...CSV_EXPORT, omitted: {} }), 'x-csv-columns lacks the field columns curated_revision');
});

test('ContributionInput: bean_id or barcode, and maker or maker_id, never both of either pair', () => {
  assert.deepEqual(schemas(doc).ContributionInput.not, { anyOf: [{ required: ['bean_id', 'barcode'] }, { required: ['maker', 'maker_id'] }] });
  const base = { vocabulary_version: 6, bean_id: ULID_A, attributes: {} };
  assert.deepEqual(validate('ContributionInput', { ...base, maker: 'Example Roastery' }), []);
  assert.deepEqual(validate('ContributionInput', { ...base, maker_id: ULID_B }), []);
  assert.notDeepEqual(validate('ContributionInput', { ...base, maker: 'Example Roastery', maker_id: ULID_B }), [], 'maker and maker_id');
  assert.notDeepEqual(validate('ContributionInput', { ...base, barcode: '4006381333931' }), [], 'bean_id and barcode');
  // The lint keeps not to required lists: one anyOf entry, or another keyword inside, fails.
  assertProblem(lintSchemas(broken((d) => { schemas(d).ContributionInput.not = { anyOf: [{ required: ['bean_id', 'barcode'] }] }; })), 'not may only hold');
  assertProblem(lintSchemas(broken((d) => { schemas(d).ContributionInput.not = { anyOf: [{ required: ['bean_id', 'barcode'] }, { properties: {} }] }; })), 'not may only hold');
});

test('account deletion names the submissions, their photos and the contributor code, role and consent', () => {
  const remove = doc.paths['/account'].delete;
  for (const fragment of ['submissions', 'contributor code, role', 'consent', 'ADR 0069']) assert.ok(remove.summary.includes('submissions') && remove.description.includes(fragment), fragment);
  const complete = doc.paths['/label_photos/{photo_id}/complete'].post;
  assert.match(complete.description, /contribution photo/);
  assert.match(complete.description, /promotes/);
});

// ---- 0.24.0: offered-only coffee lists, roaster pages up to 200 (M7-T80, ADR 0070 points 1.1 to 1.3 and 3.4) ----

test('0.24.0 is kept by later minors: the version is at least 0.24.0', () => {
  assert.ok(['0.24.0', '0.25.0', '0.26.0', '0.27.0', '0.28.0', '0.28.1', '0.29.0', '0.30.0', '0.31.0', '0.32.0', '0.33.0', '0.34.0', '0.35.0', '0.36.0', '0.37.0', '0.38.0', '0.39.0', '0.40.0', '0.41.0', '0.41.1', '0.42.0', '0.42.1', '0.43.0', '0.43.1', '0.44.0', '0.45.0', '0.46.0', '0.47.0', '0.48.0', '0.49.0', '0.50.0', '0.51.0', '0.52.0', '0.53.0', '0.54.0', '0.55.0', '0.56.0', '0.57.0', '0.58.0', '0.58.1', '0.59.0', '0.60.0', '0.61.0', '0.62.0'].includes(doc.info.version), doc.info.version);  // pinned by the 0.28.1 test below
});

test('GET /roasters takes its own limit, 1 to 200 (default 50); every other list keeps LimitQuery, 1 to 100', () => {
  const params = doc.components.parameters;
  assert.deepEqual(params.LimitQuery, { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } });
  const { description, ...own } = params.RoasterLimitQuery;
  assert.match(description, /GET \/roasters only/);
  assert.deepEqual(own, { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } });
  const users = { LimitQuery: [], RoasterLimitQuery: [] };
  for (const [route, item] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(item)) {
      for (const p of op?.parameters ?? []) {
        const resolved = p.$ref ? params[p.$ref.split('/').pop()] : p;
        if (resolved.name !== 'limit') continue;
        assert.ok(p.$ref, `${method} ${route}: limit is a shared parameter, not inline`);
        users[p.$ref.split('/').pop()].push(`${method.toUpperCase()} ${route}`);
      }
    }
  }
  assert.deepEqual(users.RoasterLimitQuery, ['GET /roasters']);
  assert.ok(users.LimitQuery.length > 5 && !users.LimitQuery.includes('GET /roasters'), users.LimitQuery.join(', '));
  assert.ok(users.LimitQuery.includes('GET /roasters/{roaster_id}/coffees'), 'the coffee list keeps 1 to 100');
});

test('RoasterPage holds up to 200 roasters; CatalogueCoffeePage and the other pages stay at 100', () => {
  const s = schemas(doc);
  assert.equal(s.RoasterPage.properties.items.maxItems, 200);
  assert.equal(s.CatalogueCoffeePage.properties.items.maxItems, 100);
  for (const [name, schema] of Object.entries(s)) {
    if (!name.endsWith('Page') || name === 'RoasterPage') continue;
    const max = schema.properties?.items?.maxItems;
    if (max !== undefined) assert.ok(max <= 100, `${name}: maxItems ${max}`);
  }
  const validate = compileComponentSchemas(doc);
  const roaster = (i) => ({ roaster_id: ID, name: `R${i}`, coffeedb_url: 'https://coffeedb.pro/roasters/r' });
  const page = (n) => ({ items: Array.from({ length: n }, (_, i) => roaster(i)) });
  assert.deepEqual(validate('RoasterPage', page(200)), []);
  assert.notDeepEqual(validate('RoasterPage', page(201)), []);
});

test('a roaster\'s coffee list: only offered coffees, full pages, available always true, an empty page when nothing is on offer', () => {
  const op = doc.paths['/roasters/{roaster_id}/coffees'].get;
  const text = op.description;
  assert.match(op.summary, /The coffees one roaster offers/);
  assert.match(text, /only offered coffees are listed/);
  assert.match(text, /coffees the\s+roaster no longer offers and archived coffees are left out/);
  assert.match(text, /available is always true in this answer/);
  assert.match(text, /clients built on 0\.22\.0 still decode/);
  assert.match(text, /Pages are full \(limit items\)\s+except at the end of the list/);
  assert.match(text, /at most two more source pages in the same\s+request/);
  assert.match(text, /such a short page carries next_cursor/);
  assert.match(text, /A roaster with no coffee\s+on offer, or without coffees, answers an empty page/);
  assert.doesNotMatch(text, /listed with available false/);
  // The field stays a plain boolean, so 0.22.0 clients decode; its description says when it is true.
  const available = schemas(doc).CatalogueCoffee.properties.available;
  assert.equal(available.type, 'boolean');
  assert.equal(available.enum, undefined);
  assert.match(available.description, /Always true in\s+GET \/roasters\/\{roaster_id\}\/coffees since 0\.24\.0/);
});

test('GET /catalogue_coffees/{id} keeps answering available false for a coffee no longer offered or archived', () => {
  const text = doc.paths['/catalogue_coffees/{catalogue_coffee_id}'].get.description;
  assert.match(text, /keeps answering a coffee the roaster no longer offers, and one\s+CoffeeDB has archived but still answers, with available false/);
  assert.match(schemas(doc).CatalogueCoffeeDetail.properties.available.description, /this read keeps answering such a\s+coffee/);
  assert.equal(schemas(doc).CatalogueCoffeeDetail.properties.available.type, 'boolean');
});

test('0.24.0 keeps the lint and the counter check clean', () => {
  assert.deepEqual(checkOpenApi(doc, context), []);
  assert.deepEqual(findAggregateCounters(doc), []);
});

// ---- 0.25.0: vocabulary v7, method tiers and machine brews (M9-T2, ADR 0071) ----

test('0.25.0 is kept by later minors: the version is at least 0.25.0', () => {
  assert.ok(['0.25.0', '0.26.0', '0.27.0', '0.28.0', '0.28.1', '0.29.0', '0.30.0', '0.31.0', '0.32.0', '0.33.0', '0.34.0', '0.35.0', '0.36.0', '0.37.0', '0.38.0', '0.39.0', '0.40.0', '0.41.0', '0.41.1', '0.42.0', '0.42.1', '0.43.0', '0.43.1', '0.44.0', '0.45.0', '0.46.0', '0.47.0', '0.48.0', '0.49.0', '0.50.0', '0.51.0', '0.52.0', '0.53.0', '0.54.0', '0.55.0', '0.56.0', '0.57.0', '0.58.0', '0.58.1', '0.59.0', '0.60.0', '0.61.0', '0.62.0'].includes(doc.info.version), doc.info.version);  // pinned by the 0.28.1 test below
});

test('0.25.0: the method list gains pod_machine, and the two wheels are bound to the v7 lists', () => {
  const s = schemas(doc);
  const v7 = loadVocabulary(7);
  assert.equal(s.VocabularyVersion.maximum, 8);
  assert.equal(s.Method.enum.at(-1), 'pod_machine');
  assert.equal(s.Method.enum.length, 13);
  assert.deepEqual(s.MachineStrength.enum, v7.brew.machine_strength.map((e) => e.id));
  assert.deepEqual(s.MachineAmount.enum, v7.brew.machine_amount.map((e) => e.id));
  assert.equal(s.MachineStrength['x-vocabulary'], 'machine_strength');
  assert.equal(s.MachineAmount['x-vocabulary'], 'machine_amount');
  // `espresso` is a step of the amount wheel and a method: two lists, one id each.
  assert.ok(s.MachineAmount.enum.includes('espresso') && s.Method.enum.includes('espresso'));
});

test('0.25.0: BrewParameters carries the two optional wheels, as ids only; a brew, a recipe and the export follow', () => {
  const s = schemas(doc);
  assert.deepEqual(s.BrewParameters.required, ['method']);
  assert.equal(s.BrewParameters.properties.machine_strength.$ref, '#/components/schemas/MachineStrength');
  assert.equal(s.BrewParameters.properties.machine_amount.$ref, '#/components/schemas/MachineAmount');
  const ajv = compileComponentSchemas(doc);
  const ok = { method: 'fully_automatic', machine_strength: 'strong', machine_amount: 'long', water_temp_c: 92 };
  assert.deepEqual(ajv('BrewParameters', ok), []);
  assert.deepEqual(ajv('BrewParameters', { method: 'pod_machine' }), []);
  for (const bad of [
    { ...ok, machine_strength: 'Strong' },
    { ...ok, machine_strength: 'long' },
    { ...ok, machine_amount: 'strong' },
    { ...ok, machine_amount: 3 },
    { ...ok, machine_strength: 'very_strong' },
  ]) assert.notDeepEqual(ajv('BrewParameters', bad), [], JSON.stringify(bad));
  const columns = csvMedia(doc)['x-csv-columns'];
  assert.equal(columns[columns.indexOf('milk') + 1], 'machine_strength');
  assert.equal(columns[columns.indexOf('milk') + 2], 'machine_amount');
});

test('0.25.0: the top recipes answer gains the two step parts, each an id of its list; community methods hold 13', () => {
  const s = schemas(doc);
  assert.equal(s.TopRecipes.properties.machine_strength.$ref, '#/components/schemas/MachineStrength');
  assert.equal(s.TopRecipes.properties.machine_amount.$ref, '#/components/schemas/MachineAmount');
  assert.deepEqual(s.TopRecipes.required, ['status']);
  const ajv = compileComponentSchemas(doc);
  assert.deepEqual(ajv('TopRecipes', { status: 'ok', machine_strength: 'strong', machine_amount: 'coffee' }), []);
  assert.notDeepEqual(ajv('TopRecipes', { status: 'ok', machine_strength: 4 }), []);
  assert.notDeepEqual(ajv('TopRecipes', { status: 'ok', machine_strength: { low: 1 } }), []);
  assert.equal(s.Community.properties.methods.maxItems, 13);
  assert.match(s.TopRecipes.description, /machine method/);
  assert.match(s.BrewParameters.description, /Old brews keep their rules/);
});

test('0.25.0 keeps the lint and the counter check clean', () => {
  assert.deepEqual(checkOpenApi(doc, context), []);
  assert.deepEqual(findAggregateCounters(doc), []);
});

// ---- 0.26.0: the picture of catalogue coffees (M7-T92, ADR 0072 option A2) ----

test('0.26.0 is kept by later minors: the version is at least 0.26.0', () => {
  assert.ok(['0.26.0', '0.27.0', '0.28.0', '0.28.1', '0.29.0', '0.30.0', '0.31.0', '0.32.0', '0.33.0', '0.34.0', '0.35.0', '0.36.0', '0.37.0', '0.38.0', '0.39.0', '0.40.0', '0.41.0', '0.41.1', '0.42.0', '0.42.1', '0.43.0', '0.43.1', '0.44.0', '0.45.0', '0.46.0', '0.47.0', '0.48.0', '0.49.0', '0.50.0', '0.51.0', '0.52.0', '0.53.0', '0.54.0', '0.55.0', '0.56.0', '0.57.0', '0.58.0', '0.58.1', '0.59.0', '0.60.0', '0.61.0', '0.62.0'].includes(doc.info.version), doc.info.version);  // pinned by the 0.28.1 test below
});

test('0.26.0: CatalogueCoffee and its detail carry an optional image_id, a server id, never required', () => {
  const s = schemas(doc);
  for (const name of ['CatalogueCoffee', 'CatalogueCoffeeDetail']) {
    const schema = s[name];
    assert.equal(schema.properties.image_id.$ref, '#/components/schemas/Id', name);
    assert.ok(!schema.required.includes('image_id'), name);
    assert.ok(!('image_url' in schema.properties), name);
  }
  assert.match(s.Id.pattern, /\{26\}/);
});

test('0.26.0: GET /catalogue_pictures/{image_id} needs the token and answers jpeg or webp, 404, 503, 429', () => {
  const op = doc.paths['/catalogue_pictures/{image_id}'].get;
  assert.equal(op.operationId, 'getCataloguePicture');
  assert.equal(op.security, undefined);
  assert.equal(op.requestBody, undefined);
  assert.deepEqual(Object.keys(op.responses['200'].content).sort(), ['image/jpeg', 'image/webp']);
  for (const code of ['400', '401', '404', '429', '503']) assert.ok(op.responses[code], code);
  assert.deepEqual(op.responses['429'], { $ref: '#/components/responses/TooManyRequests' });
  assert.deepEqual(op.parameters, [{ $ref: '#/components/parameters/ImageIdPath' }]);
});

test('0.26.0 keeps the lint and the counter check clean', () => {
  assert.deepEqual(checkOpenApi(doc, context), []);
  assert.deepEqual(findAggregateCounters(doc), []);
});

// ---- 0.27.0: the coffees of the day (M7-T99, ADR 0073) ----

test('0.27.0: the version is 0.27.0 or later', () => {
  assert.ok(['0.27.0', '0.28.0', '0.28.1', '0.29.0', '0.30.0', '0.31.0', '0.32.0', '0.33.0', '0.34.0', '0.35.0', '0.36.0', '0.37.0', '0.38.0', '0.39.0', '0.40.0', '0.41.0', '0.41.1', '0.42.0', '0.42.1', '0.43.0', '0.43.1', '0.44.0', '0.45.0', '0.46.0', '0.47.0', '0.48.0', '0.49.0', '0.50.0', '0.51.0', '0.52.0', '0.53.0', '0.54.0', '0.55.0', '0.56.0', '0.57.0', '0.58.0', '0.58.1', '0.59.0', '0.60.0', '0.61.0', '0.62.0'].includes(doc.info.version), doc.info.version);  // pinned by the 0.28.1 test below
});

test('0.27.0: GET /catalogue_daily needs the token, takes nothing and answers 200, 400, 401, 429, 503', () => {
  const op = doc.paths['/catalogue_daily'].get;
  assert.equal(op.operationId, 'getCatalogueDaily');
  assert.equal(op.security, undefined);
  assert.equal(op.requestBody, undefined);
  // Since 0.29.0 (ADR 0095): one optional query, country_id; since 0.31.0 (M7-T150): look_limit.
  const resolved = op.parameters.map((p) => (p.$ref === undefined ? p : doc.components.parameters[p.$ref.split('/').pop()]));
  assert.deepEqual(resolved.map((p) => [p.name, p.in, p.required]), [['country_id', 'query', false], ['look_limit', 'query', false]]);
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '400', '401', '403', '429', '503']);
  assert.deepEqual(op.responses['429'], { $ref: '#/components/responses/CatalogueTooManyRequests' });
  assert.deepEqual(op.responses['503'], { $ref: '#/components/responses/CoffeeDbUnavailable' });
  assert.equal(op.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/CatalogueDaily');
});

test('0.27.0: CatalogueDaily has a UTC date, a date-time and at most three items of coffee and roaster', () => {
  const s = schemas(doc);
  const daily = s.CatalogueDaily;
  assert.deepEqual(daily.required, ['date', 'next_change_at', 'coffees']);
  assert.equal(daily.additionalProperties, false);
  assert.equal(daily.properties.date.$ref, '#/components/schemas/CalendarDate');
  assert.equal(daily.properties.next_change_at.$ref, '#/components/schemas/Timestamp');
  assert.equal(daily.properties.coffees.maxItems, 3);
  assert.equal(daily.properties.coffees.items.$ref, '#/components/schemas/CatalogueDailyItem');
  const item = s.CatalogueDailyItem;
  assert.deepEqual(item.required, ['coffee', 'roaster']);
  assert.equal(item.properties.coffee.$ref, '#/components/schemas/CatalogueCoffee');
  assert.equal(item.properties.roaster.$ref, '#/components/schemas/RoasterSummary');
});

test('0.27.0 keeps the lint and the counter check clean', () => {
  assert.deepEqual(checkOpenApi(doc, context), []);
  assert.deepEqual(findAggregateCounters(doc), []);
});

// ---- 0.28.0: the roaster's description (M7-T115, ADR 0076) ----

const description = (d) => schemas(d).CatalogueCoffeeDetail.properties.roaster_description;

test('0.28.0: the description names roaster_description', () => {
  assert.match(doc.info.description, /roaster_description/);
});

test('0.28.0: roaster_description is optional, response-only CoffeeDB text of 1 to 2,000 characters on CatalogueCoffeeDetail only', () => {
  const { description: text, ...shape } = description(doc);
  assert.deepEqual(shape, { type: 'string', minLength: 1, maxLength: 2000, readOnly: true, 'x-free-text-from': 'coffeedb' });
  assert.match(text, /Never logged/);
  assert.ok(!schemas(doc).CatalogueCoffeeDetail.required.includes('roaster_description'));
  const holders = Object.keys(schemas(doc)).filter((name) => schemas(doc)[name].properties?.roaster_description);
  assert.deepEqual(holders, ['CatalogueCoffeeDetail']);
  assert.deepEqual(checkOpenApi(doc, context), []);
});

test('0.28.0 lint fails: roaster_description in a request', () => {
  const body = broken((d) => { schemas(d).BeanCreate.properties.roaster_description = clone(description(d)); });
  assertProblem(checkOpenApi(body, context), 'free text from coffeedb is reachable from the POST /beans request body');
  assertProblem(checkRoasterDescription(body), 'roaster_description is allowed only on CatalogueCoffeeDetail');
  const viaRef = broken((d) => { schemas(d).BeanCreate.properties.coffee = { $ref: '#/components/schemas/CatalogueCoffeeDetail' }; });
  assertProblem(checkOpenApi(viaRef, context), 'free text from coffeedb is reachable from the POST /beans request body');
  const parameter = broken((d) => { d.components.parameters.CursorQuery.name = 'roaster_description'; });
  assertProblem(checkRoasterDescription(parameter), 'roaster_description is allowed only on');
});

test('0.28.0 lint fails: roaster_description without its marker, readOnly or limit', () => {
  for (const change of [
    (f) => { delete f['x-free-text-from']; },
    (f) => { f['x-free-text-from'] = 'open_food_facts'; },
    (f) => { delete f.readOnly; },
    (f) => { f.maxLength = 2001; },
    (f) => { delete f.minLength; },
  ]) {
    assertProblem(checkOpenApi(broken((d) => change(description(d))), context), 'roaster_description');
  }
  assertProblem(lintSchemas(broken((d) => { delete description(d)['x-free-text-from']; })), 'string without enum, pattern or format');
});

test('0.28.0 lint fails: the long limit or the field anywhere else', () => {
  assertProblem(lintSchemas(broken((d) => { schemas(d).CatalogueCoffee.properties.name.maxLength = 2000; })), 'free text needs a maxLength from 1 to 200');
  assertProblem(checkRoasterDescription(broken((d) => { schemas(d).CatalogueCoffee.properties.roaster_description = clone(description(d)); })), 'allowed only on CatalogueCoffeeDetail');
  assertProblem(checkRoasterDescription(broken((d) => { schemas(d).CatalogueDailyItem.properties.coffee = { $ref: '#/components/schemas/CatalogueCoffeeDetail' }; })), 'is only the answer of GET');
});

// ---- 0.28.1: the minimum of 3 distinct raters (M2-T185, ADR 0079) ----

test('0.30.0: look_result report is paid, closed, answers 204 and carries no user or text', () => {
  const op = doc.paths['/catalogue_coffees/{catalogue_coffee_id}/look_result'].put;
  assert.equal(op.operationId, 'putCatalogueCoffeeLookResult');
  assert.deepEqual(Object.keys(op.responses).sort(), ['204', '400', '401', '403', '404', '429']);
  assert.deepEqual(op.responses['403'], { $ref: '#/components/responses/EntitlementRequired' });
  const body = schemas(doc).LookResultReport;
  assert.deepEqual(body.required, ['result']);
  assert.equal(body.additionalProperties, false);
  assert.deepEqual(schemas(doc).HighlightQuality.enum, ['good', 'poor']);
  assert.equal(schemas(doc).CatalogueDaily.properties.look_candidates.maxItems, 300); // 100 until 0.32.0 (M7-T162)
  assert.deepEqual(schemas(doc).HighlightLookCandidate.required, ['catalogue_coffee_id', 'image_id']);
});

test('0.31.0: GET /catalogue_daily takes look_limit, an integer from 1 to 100 then, default 30 (M7-T150)', () => {
  // 0.32.0 raised the maximum to 300 (M7-T162): the schema test is in the 0.32.0 test below.
  const op = doc.paths['/catalogue_daily'].get;
  assert.ok(op.parameters.some((p) => p.$ref === '#/components/parameters/LookLimitQuery'), 'look_limit is a parameter of the route');
  const component = doc.components.parameters.LookLimitQuery;
  assert.equal(component.name, 'look_limit');
  assert.equal(component.in, 'query');
  assert.equal(component.required, false);
  assert.equal(component.schema.minimum, 1);
  assert.equal(component.schema.default, 30);
  // Nothing else of the route moved: no body, the same responses, the same three coffees at most.
  assert.equal(op.requestBody, undefined);
  assert.equal(schemas(doc).CatalogueDaily.properties.coffees.maxItems, 3);
});

test('0.32.0: GET /catalogue_daily look_limit goes up to 300, default 30; look_candidates up to 300 (M7-T162)', () => {
  const op = doc.paths['/catalogue_daily'].get;
  assert.ok(op.parameters.some((p) => p.$ref === '#/components/parameters/LookLimitQuery'), 'look_limit is a parameter of the route');
  const component = doc.components.parameters.LookLimitQuery;
  assert.equal(component.name, 'look_limit');
  assert.equal(component.in, 'query');
  assert.equal(component.required, false);
  assert.deepEqual(component.schema, { type: 'integer', minimum: 1, maximum: 300, default: 30 });
  assert.equal(schemas(doc).CatalogueDaily.properties.look_candidates.maxItems, 300);
  // Nothing else of the route moved: no body, the same responses, the same three coffees at most.
  assert.equal(op.requestBody, undefined);
  assert.equal(schemas(doc).CatalogueDaily.properties.coffees.maxItems, 3);
});

test('M7-T153: the default Highlight list is global (all countries), no field changed, version 0.31.0 or later', () => {
  assert.ok(['0.31.0', '0.32.0', '0.33.0', '0.34.0', '0.35.0', '0.36.0', '0.37.0', '0.38.0', '0.39.0', '0.40.0', '0.41.0', '0.41.1', '0.42.0', '0.42.1', '0.43.0', '0.43.1', '0.44.0', '0.45.0', '0.46.0', '0.47.0', '0.48.0', '0.49.0', '0.50.0', '0.51.0', '0.52.0', '0.53.0', '0.54.0', '0.55.0', '0.56.0', '0.57.0', '0.58.0', '0.58.1', '0.59.0', '0.60.0', '0.61.0', '0.62.0'].includes(doc.info.version), doc.info.version);
  const op = doc.paths['/catalogue_daily'].get;
  // Only the two query parameters of 0.29.0 and 0.31.0 (the maximum of look_limit moved in 0.32.0); no new field, no new parameter.
  const resolved = op.parameters.map((p) => (p.$ref === '#/components/parameters/LookLimitQuery' ? doc.components.parameters.LookLimitQuery : p));
  assert.deepEqual(resolved.map((p) => [p.name, p.in, p.required]), [['country_id', 'query', false], ['look_limit', 'query', false]]);
  const daily = schemas(doc).CatalogueDaily.properties;
  assert.deepEqual(Object.keys(daily).sort(), ['coffees', 'country_id', 'date', 'is_default_list', 'look_candidates', 'next_change_at']);
  // The text says the default is the global list and no longer Germany; the candidates are of all countries.
  const text = JSON.stringify(op.description) + JSON.stringify(resolved[0].description) + JSON.stringify(daily.is_default_list.description) + JSON.stringify(daily.look_candidates.description);
  assert.match(text, /global list of the good coffees\s+of all countries|global list of all countries/);
  assert.doesNotMatch(text, /Germany by default|gives the default list \(Germany\)/);
  assert.match(JSON.stringify(daily.look_candidates.description), /coffees of all\s+countries|of all countries/);
});

test('0.28.1: the version is pinned and RaterTotal starts at the minimum of 5', () => {
  assert.ok(['0.28.1', '0.29.0', '0.30.0', '0.31.0', '0.32.0', '0.33.0', '0.34.0', '0.35.0', '0.36.0', '0.37.0', '0.38.0', '0.39.0', '0.40.0', '0.41.0', '0.41.1', '0.42.0', '0.42.1', '0.43.0', '0.43.1', '0.44.0', '0.45.0', '0.46.0', '0.47.0', '0.48.0', '0.49.0', '0.50.0', '0.51.0', '0.52.0', '0.53.0', '0.54.0', '0.55.0', '0.56.0', '0.57.0', '0.58.0', '0.58.1', '0.59.0', '0.60.0', '0.61.0', '0.62.0'].includes(doc.info.version), doc.info.version);
  assert.equal(schemas(doc).RaterTotal.minimum, 5);
});

test('0.51.0: no description names 3 raters for the privacy rule (ADR 0111)', () => {
  const text = JSON.stringify(doc).replace(/\\n/g, ' ');
  assert.doesNotMatch(text, /\b(3|three)[- ](distinct )?raters?\b|(below|fewer than) (3|three) (distinct )?(raters|people)|below 3\b|when 3 or more|at least (3|three) (distinct )?(raters|people)|3 or more raters/i);
  assert.match(text, /at least 5 distinct raters/);
});

test('0.51.0: RaterTotal is an integer from 5; a response example with raters 3 or 4 is rejected (ADR 0111)', () => {
  const schema = schemas(doc).RaterTotal;
  assert.equal(schema.type, 'integer');
  assert.equal(schema.minimum, 5);
  const validate = new Ajv({ strict: false }).compile(schema);
  for (const raters of [0, 3, 4]) assert.equal(validate(raters), false, `raters ${raters}`);
  for (const raters of [5, 6, 1000]) assert.equal(validate(raters), true, `raters ${raters}`);
});


test('RoasterSummary has an optional website, free text from coffeedb, response-only (0.33.0, M14-T77)', () => {
  const w = doc.components.schemas.RoasterSummary.properties.website;
  assert.equal(w.type, 'string');
  assert.equal(w.maxLength, 200);
  assert.equal(w.readOnly, true);
  assert.equal(w['x-free-text-from'], 'coffeedb');
  assert.ok(!doc.components.schemas.RoasterSummary.required.includes('website'));
});

test('0.41.0: change cursor, idempotency key and Retry-After are optional and closed (M19-T59, M19-T62, M19-T89, ADR 0101)', () => {
  const p = doc.components.parameters;
  assert.equal(p.UpdatedSinceQuery.name, 'updated_since');
  assert.equal(p.UpdatedSinceQuery.required, false);
  assert.equal(p.IdempotencyKeyHeader.in, 'header');
  assert.equal(p.IdempotencyKeyHeader.name, 'Idempotency-Key');
  assert.equal(p.IdempotencyKeyHeader.required, false);
  const sc = doc.components.schemas;
  assert.ok(sc.SyncCursor.pattern && sc.IdempotencyKey.pattern);
  assert.match('0b6f1c1e-3d2a-4e7b-9c1d-1234567890ab', new RegExp(sc.IdempotencyKey.pattern));
  assert.doesNotMatch('not-a-uuid', new RegExp(sc.IdempotencyKey.pattern));
  for (const [route, op, page] of [['/shelf', 'listShelfEntries', 'ShelfEntryPage'], ['/brews', 'listBrews', 'BrewPage'], ['/recipes', 'listRecipes', 'RecipePage']]) {
    const get = doc.paths[route].get;
    assert.equal(get.operationId, op);
    assert.ok(get.parameters.some((x) => x.$ref === '#/components/parameters/UpdatedSinceQuery'), op);
    const props = sc[page].properties;
    assert.deepEqual(sc[page].required, ['items']);        // old clients: nothing new is required
    assert.ok(props.sync_cursor && props.deleted_ids && props.full_resync && props.next_cursor, page);
    assert.equal(props.deleted_ids.maxItems, 100);
    assert.equal(props.full_resync.type, 'boolean');
  }
  for (const [route, op] of [['/beans', 'createBean'], ['/shelf', 'createShelfEntry'], ['/brews', 'createBrew'], ['/recipes', 'createRecipe']]) {
    const post = doc.paths[route].post;
    assert.equal(post.operationId, op);
    assert.ok(post.parameters.some((x) => x.$ref === '#/components/parameters/IdempotencyKeyHeader'), op);
    assert.ok(post.responses['409'], op);
    assert.ok(post.responses['201'], op);
  }
  for (const r of ['TooManyRequests', 'CatalogueTooManyRequests']) {
    const h = doc.components.responses[r].headers['Retry-After'];
    assert.equal(h.$ref, '#/components/headers/RetryAfterShort', r);
  }
  const ra = doc.components.headers.RetryAfterShort;
  assert.equal(ra.required, false);
  assert.deepEqual([ra.schema.minimum, ra.schema.maximum], [1, 60]);
  assert.match(doc.components.responses.FeedbackTooManyRequests.description, /always means the daily\s+limit/);
});

test('sharing (0.42.0, ADR 0102): putProfile declares 403, with its own response text', () => {
  const put = doc.paths['/profile'].put;
  assert.equal(put.responses['403'].$ref, '#/components/responses/SharingOptOutRefused');
  assert.match(doc.components.responses.SharingOptOutRefused.description, /not subscribed/);
  assert.match(put.description, /403 entitlement_required/);
});

// ---- 0.52.0: the three sharing answers, the offers answer and the AI terms on the profile (ADR 0112, 0113, 0114) ----

const validatorFor = (name) => new Ajv({ strict: false }).compile({ ...schemas(doc)[name], components: { schemas: schemas(doc) } });
const profileBody = (consent, extra = {}) => ({ locale: 'en', consent, ...extra });

test('0.52.0: Consent has the new optional answers and versions; absent means false, nothing new is required', () => {
  const consent = schemas(doc).Consent;
  assert.deepEqual(consent.required, ['contribute_to_aggregates']);
  for (const name of ['contribute_roaster_talks', 'offers']) {
    assert.equal(consent.properties[name].type, 'boolean', name);
    assert.equal(consent.properties[name].default, false, name);
    assert.match(consent.properties[name].description, /absent means\s+false/i, name);
  }
  for (const name of ['agreements_version', 'ai_terms_version']) {
    const p = consent.properties[name];
    assert.equal(p.type, 'integer', name);
    assert.equal(p.minimum, 1, name);
    assert.equal(typeof p.maximum, 'number', name);
  }
  const validate = validatorFor('ProfileInput');
  assert.equal(validate(profileBody({ contribute_to_aggregates: true })), true);
  assert.equal(validate(profileBody({ contribute_to_aggregates: false, contribute_roaster_talks: true, offers: false, agreements_version: 1, ai_terms_version: 3 })), true);
});

test('0.52.0: a string, zero or fractional version is refused; so is a non-boolean answer', () => {
  const validate = validatorFor('ProfileInput');
  const consent = (extra) => profileBody({ contribute_to_aggregates: true, ...extra });
  for (const bad of ['1', 0, -1, 1.5, null]) {
    assert.equal(validate(consent({ agreements_version: bad })), false, `agreements_version ${JSON.stringify(bad)}`);
    assert.equal(validate(consent({ ai_terms_version: bad })), false, `ai_terms_version ${JSON.stringify(bad)}`);
  }
  for (const bad of ['true', 1, null]) {
    assert.equal(validate(consent({ offers: bad })), false, `offers ${JSON.stringify(bad)}`);
    assert.equal(validate(consent({ contribute_roaster_talks: bad })), false, `contribute_roaster_talks ${JSON.stringify(bad)}`);
  }
});

test('0.52.0: a client cannot write the agreements object or a date (400): ProfileInput and Consent are closed', () => {
  const validate = validatorFor('ProfileInput');
  const date = '2026-12-21T10:00:00Z';
  assert.equal(validate(profileBody({ contribute_to_aggregates: true }, { agreements: { answered_at: date } })), false);
  assert.equal(validate(profileBody({ contribute_to_aggregates: true, answered_at: date })), false);
  assert.equal(validate(profileBody({ contribute_to_aggregates: true, ai_terms_at: date })), false);
  assert.equal(schemas(doc).ProfileInput.additionalProperties, false);
  assert.equal(schemas(doc).Consent.additionalProperties, false);
  assert.ok(!('agreements' in schemas(doc).ProfileInput.properties));
});

test('0.52.0: Profile has a read-only agreements object with two server dates and the two versions; all optional', () => {
  const profile = schemas(doc).Profile;
  assert.equal(profile.properties.agreements.$ref, '#/components/schemas/Agreements');
  assert.ok(!profile.required.includes('agreements'));
  const agreements = schemas(doc).Agreements;
  assert.equal(agreements.additionalProperties, false);
  assert.deepEqual(Object.keys(agreements.properties).sort(), ['agreements_version', 'ai_terms_at', 'ai_terms_version', 'answered_at']);
  assert.ok(!agreements.required);
  assert.equal(schemas(doc).Timestamp.format, 'date-time');
  const validate = validatorFor('Profile');
  assert.equal(validate({ locale: 'en', consent: { contribute_to_aggregates: true }, agreements: { answered_at: '2026-12-21T10:00:00Z', agreements_version: 1 } }), true);
  assert.equal(validate({ locale: 'en', consent: { contribute_to_aggregates: true }, agreements: { agreements_version: 0 } }), false);
  assert.equal(validate({ locale: 'en', consent: { contribute_to_aggregates: true }, agreements: { answered_at: '2026-12-21T10:00:00Z', other: 1 } }), false);
});

test('0.52.0: the old sharing fields stay and say they are superseded; the answers name their number', () => {
  const consent = schemas(doc).Consent.properties;
  assert.match(consent.sharing_opt_out.description, /Superseded in the preview by ADR 0112, removed in M22-F3/);
  assert.match(schemas(doc).Sharing.description, /Superseded in the preview by ADR 0112, removed in M22-F3/);
  assert.ok(schemas(doc).Profile.properties.sharing);
  assert.match(consent.contribute_to_aggregates.description, /Answer 1/);
  assert.match(consent.contribute_shelf_statistics.description, /answer 2/);
  assert.match(consent.contribute_roaster_talks.description, /Answer 3/);
  assert.match(consent.ai_coach.description, /AI-terms answer/);
  for (const name of ['contribute_to_aggregates', 'contribute_shelf_statistics']) assert.match(consent[name].description, /all three/, name);
});

test('0.52.0: the export has one column for each new profile field, after contribute_shelf_statistics', () => {
  const columns = doc.paths['/export'].get.responses['200'].content['text/csv']['x-csv-columns'];
  const at = columns.indexOf('contribute_shelf_statistics');
  assert.deepEqual(columns.slice(at + 1, at + 5), ['contribute_roaster_talks', 'offers', 'agreements_version', 'ai_terms_version']);
  assert.equal(new Set(columns).size, columns.length);
});

// ---- 0.53.0: the profile routes answer 503 when the sharing switch cannot be read ----

test('0.53.0: GET and PUT /profile declare a 503 with no body', () => {
  for (const method of ['get', 'put']) {
    const r = doc.paths['/profile'][method].responses['503'];
    assert.equal(r.$ref, '#/components/responses/ProfileUnavailable');
  }
  const comp = doc.components.responses.ProfileUnavailable;
  assert.equal(comp.content, undefined);
  assert.match(comp.description, /never an answer that looks like a switch that is off/);
});
