// The Apple authorization code on account deletion (M6-T4, ADR 0119; openapi.yaml 0.57.0): one optional
// header of DELETE /account, machine data bounded by pattern and length. Not a free-text exception.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { checkOpenApi, loadOpenApi, loadVocabularyContext } from '../lib/openapi.mjs';
import { freeTextPointers } from '../lib/free-text-register.mjs';

const doc = loadOpenApi();
const schema = doc.components.schemas.AppleAuthorizationCode;
const valid = new Ajv2020({ strict: false }).compile({ type: schema.type, maxLength: schema.maxLength, pattern: schema.pattern });

test('DELETE /account takes the code in one optional header and no body', () => {
  const op = doc.paths['/account'].delete;
  assert.equal(op.requestBody, undefined);
  assert.deepEqual(op.parameters, [{ $ref: '#/components/parameters/AppleAuthorizationCodeHeader' }]);
  const header = doc.components.parameters.AppleAuthorizationCodeHeader;
  assert.equal(header.name, 'Apple-Authorization-Code');
  assert.equal(header.in, 'header');
  assert.equal(header.required, false);
  assert.deepEqual(header.schema, { $ref: '#/components/schemas/AppleAuthorizationCode' });
  // A bad code never stops a deletion: the route declares no 400.
  assert.deepEqual(Object.keys(op.responses), ['204', '401', '429']);
});

test('only DELETE /account carries the code', () => {
  const uses = JSON.stringify(doc.paths).split('AppleAuthorizationCodeHeader').length - 1;
  assert.equal(uses, 1);
});

test('the code has a length limit and a character pattern', () => {
  assert.equal(schema.maxLength, 1024);
  for (const good of ['c0a1b2.0.rrtz.Ab-_9', 'a', 'a'.repeat(1024)]) assert.equal(valid(good), true, good);
  for (const bad of ['', 'two words', ' a', 'a ', 'a\n', 'a\tb', 'a\u0000b', 'a\u007f', 'a\r\nX-Other: 1', 'a%20b', 'a+b', 'a/b', 'é', 'a'.repeat(1025)]) {
    assert.equal(valid(bad), false, JSON.stringify(bad));
  }
});

test('it is no free-text string, and the lint passes unchanged', () => {
  assert.equal(freeTextPointers(doc).has('#/components/schemas/AppleAuthorizationCode'), false);
  assert.deepEqual(checkOpenApi(doc, loadVocabularyContext()), []);
});

test('without its pattern the lint refuses the field', () => {
  const copy = structuredClone(doc);
  delete copy.components.schemas.AppleAuthorizationCode.pattern;
  assert.ok(checkOpenApi(copy, loadVocabularyContext()).some((p) => p.includes('AppleAuthorizationCode') && p.includes('string without enum, pattern or format')));
});
