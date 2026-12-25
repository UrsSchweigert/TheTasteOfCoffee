// The refusal without all three sharing answers (M22-F1, ADR 0120; openapi.yaml 0.58.0): exactly these eleven
// operations answer 403 consent_required, and each declares the 503 of an unreadable sharing switch.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';

const doc = parse(readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8'));

const REFUSED = [
  'post /beans',
  'post /beans/{bean_id}/label_photos',
  'post /label_photos/{photo_id}/complete',
  'post /shelf',
  'put /shelf/{shelf_entry_id}',
  'post /brews',
  'put /brews/{brew_id}',
  'get /beans/{bean_id}/community',
  'get /beans/{bean_id}/recipes/top',
  'get /rankings',
  'get /shelf_community',
];

const resolve = (value) => (value?.$ref === undefined ? value : value.$ref.slice(2).split('/').reduce((node, key) => node[key], doc));
const refusesConsent = (operation) =>
  resolve(operation.responses?.['403'])?.content?.['application/json']?.schema?.$ref === '#/components/schemas/ConsentError';

test('exactly the eleven operations of ADR 0120 answer consent_required: no delete, profile, export or account route', () => {
  const found = [];
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      if (refusesConsent(operation)) found.push(`${method} ${path}`);
    }
  }
  assert.deepEqual(found.sort(), [...REFUSED].sort());
});

test('each refused operation declares the 503 of an unreadable switch', () => {
  for (const name of REFUSED) {
    const [method, path] = name.split(' ');
    const response = resolve(doc.paths[path][method].responses['503']);
    assert.match(response.description, /sharing\s+switch/, name);
    assert.equal(response.content, undefined, name);
  }
});

test('ConsentError is closed and holds the one code', () => {
  const { ConsentError, ConsentErrorCode } = doc.components.schemas;
  assert.equal(ConsentError.additionalProperties, false);
  assert.deepEqual(ConsentError.required, ['code']);
  assert.deepEqual(Object.keys(ConsentError.properties), ['code']);
  assert.deepEqual(ConsentErrorCode.enum, ['consent_required']);
  assert.match(doc.components.responses.ConsentRequired.description, /sharing switch is on/);
});
