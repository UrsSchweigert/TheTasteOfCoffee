// The register of free-text exceptions (M19-T19, openapi.yaml 0.39.0): every free-text string of both contracts
// is listed, every entry points at something, and the ten exceptions of invariant 1 each have an entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadOpenApi } from '../lib/openapi.mjs';
import { loadAdminOpenApi } from '../lib/admin.mjs';
import { CONTRACTS_DIR } from '../lib/vocabulary.mjs';
import { checkFreeTextRegister, freeTextPointers, loadRegister, validateRegisterShape } from '../lib/free-text-register.mjs';

const app = loadOpenApi();
const admin = loadAdminOpenApi();
const register = loadRegister();
const docs = { openapi: app, admin };
const run = (r = register, d = docs, options) => checkFreeTextRegister(r, d, options);
const assertProblem = (problems, fragment) =>
  assert.ok(problems.some((p) => p.includes(fragment)), `expected a problem containing "${fragment}", got:\n${problems.join('\n') || '(none)'}`);
const copyOf = () => structuredClone(register);
const find = (r, id) => r.entries.find((e) => e.id === id);

test('the register is clean against the real contracts', () => {
  assert.deepEqual(run(), []);
});

test('the shape: the schema accepts the file and refuses a stray key, a bad direction and a bad id', () => {
  assert.deepEqual(validateRegisterShape(register), []);
  const extra = copyOf();
  extra.entries[0].note = 'x';
  assert.ok(validateRegisterShape(extra).length > 0);
  const direction = copyOf();
  direction.entries[0].direction = 'both';
  assert.ok(validateRegisterShape(direction).length > 0);
  const id = copyOf();
  id.entries[0].id = 'Not-Snake';
  assert.ok(validateRegisterShape(id).length > 0);
});

test('every entry has an id, ADRs, a direction, a subject, a limit, files or paths and who sees it', () => {
  for (const entry of register.entries) {
    for (const key of ['id', 'adrs', 'direction', 'subject', 'limit', 'contract_paths', 'files', 'visible_to']) assert.ok(key in entry, `${entry.id}: ${key}`);
    assert.ok(['request', 'response', 'local only'].includes(entry.direction));
  }
});

test('the ten exceptions of invariant 1 each have an entry, with the ADRs of CLAUDE.md', () => {
  const adrs = { 1: '0043', 2: '0044', 3: '0058', 4: '0084', 5: '0078', 6: '0088', 7: '0082', 8: '0121', 9: '0097', 10: '0109' };
  for (const [number, adr] of Object.entries(adrs)) {
    const entries = register.entries.filter((e) => e.exception_number === Number(number));
    assert.ok(entries.length > 0, `exception ${number}`);
    assert.ok(entries.some((e) => e.adrs.includes(adr)), `exception ${number} names ADR ${adr}`);
  }
  const missing = copyOf();
  missing.entries = missing.entries.filter((e) => e.exception_number !== 9);
  assertProblem(run(missing), 'exception 9 has no register entry');
});

test('the three local-only exceptions name their screens and have no contract property', () => {
  const local = register.entries.filter((e) => e.direction === 'local only').map((e) => e.id).sort();
  assert.deepEqual(local, ['nearby_filter', 'own_bag_name_and_maker', 'private_notes']);
  for (const id of local) assert.deepEqual(find(register, id).contract_paths, []);
  assert.deepEqual(find(register, 'nearby_filter').files, ['ios/Cupmark/Nearby/NearMeSearchField.swift']);
  assert.deepEqual(find(register, 'feedback_message').files, ['ios/Cupmark/Feedback/FeedbackScreen.swift']);
  const gone = copyOf();
  find(gone, 'private_notes').files = ['ios/Cupmark/NoSuchFolder'];
  assertProblem(run(gone), 'does not exist');
});

test('the operator offer text is in the contract since 0.48.0 (the code) and the Awin deal text since 0.59.0 (M12-T77)', () => {
  const offers = find(register, 'operator_text_offers');
  assert.equal(offers.status, 'in_contract');
  assert.deepEqual(offers.contract_paths, [{ contract: 'openapi', pointer: '#/components/schemas/OfferCode', max_length: 20 }]);
  assert.equal(offers.limit.pattern, '^[A-Z0-9]{4,20}$');
  assert.equal(find(register, 'curated_deal_text'), undefined);
  for (const [id, contract] of [['awin_deal_text', 'openapi'], ['awin_deal_text_admin_view', 'admin']]) {
    const deals = find(register, id);
    assert.deepEqual([deals.status, deals.direction, deals.exception_number], ['in_contract', 'response', 8]);
    assert.deepEqual(deals.contract_paths.map((p) => [p.contract, p.pointer, p.max_length]), [['DealShopName', 40], ['DealTitle', 120], ['DealShortText', 500], ['AwinCode', 20]].map(([n, m]) => [contract, `#/components/schemas/${n}`, m]));
  }
});

test('the bag texts of ADR 0122 are an entry of the eighth exception, response only', () => {
  const bags = find(register, 'awin_bag_text');
  assert.deepEqual([bags.status, bags.direction, bags.exception_number, bags.adrs], ['in_contract', 'response', 8, ['0122', '0121', '0123', '0124']]);
  assert.deepEqual(bags.contract_paths, [
    { contract: 'openapi', pointer: '#/components/schemas/DealProductName', max_length: 100 },
    { contract: 'openapi', pointer: '#/components/schemas/DealBrandName', max_length: 40 },
  ]);
});

test('CuratedName and CuratedMakerName are accepted from the app in POST /contributions (since 0.23.0)', () => {
  const input = app.components.schemas.ContributionInput.properties;
  assert.equal(input.name.$ref, '#/components/schemas/CuratedName');
  assert.equal(input.maker.$ref, '#/components/schemas/CuratedMakerName');
  for (const [id, schema, max] of [['curated_name', 'CuratedName', 80], ['curated_maker_name', 'CuratedMakerName', 60]]) {
    const entry = find(register, id);
    assert.equal(entry.direction, 'request');
    assert.deepEqual(entry.contract_paths.map((p) => [p.contract, p.pointer, p.max_length]), [
      ['openapi', `#/components/schemas/${schema}`, max], ['admin', `#/components/schemas/${schema}`, max],
    ]);
  }
});

test('a free-text string that no entry lists fails, in either contract', () => {
  const dropped = copyOf();
  find(dropped, 'coach_answer_text').contract_paths = [];
  find(dropped, 'coach_answer_text').status = 'planned';
  assertProblem(run(dropped), 'openapi:#/components/schemas/CoachAnswerText: free-text string is not in the register');
  const droppedAdmin = copyOf();
  find(droppedAdmin, 'capture_pack_reading').contract_paths.pop();
  assertProblem(run(droppedAdmin), 'admin:#/components/schemas/AdminCaptureProposal/properties/maker: free-text string is not in the register');
});

test('a new string property without enum, pattern or format fails until it is registered', () => {
  const grown = structuredClone(app);
  grown.components.schemas.HealthStatus.properties.note = { type: 'string', maxLength: 20 };
  assertProblem(run(register, { openapi: grown, admin }), '#/components/schemas/HealthStatus/properties/note: free-text string is not in the register');
  const grownAdmin = structuredClone(admin);
  const someSchema = Object.keys(grownAdmin.components.schemas).find((n) => grownAdmin.components.schemas[n].type === 'object' && grownAdmin.components.schemas[n].properties);
  grownAdmin.components.schemas[someSchema].properties.stray_text = { type: 'string', maxLength: 20 };
  assertProblem(run(register, { openapi: app, admin: grownAdmin }), `${someSchema}/properties/stray_text: free-text string is not in the register`);
});

test('an entry that matches no property fails', () => {
  const bogus = copyOf();
  find(bogus, 'coach_answer_text').contract_paths.push({ contract: 'openapi', pointer: '#/components/schemas/NoSuchText', max_length: 10 });
  assertProblem(run(bogus), 'matches no free-text string property');
  // A string with an enum or a pattern is not free text, so an entry for it matches nothing.
  const enumerated = copyOf();
  find(enumerated, 'coach_answer_text').contract_paths.push({ contract: 'openapi', pointer: '#/components/schemas/CoffeeDbUrl', max_length: 10 });
  assertProblem(run(enumerated), 'matches no free-text string property');
  // The pointer is looked up in the named contract only.
  const wrong = copyOf();
  find(wrong, 'coach_answer_text').contract_paths[0].contract = 'admin';
  assertProblem(run(wrong), 'matches no free-text string property');
});

test('a wrong limit, a second listing and a planned entry with a path fail', () => {
  const limit = copyOf();
  find(limit, 'coach_answer_text').contract_paths[0].max_length = 500;
  assertProblem(run(limit), 'max_length 500 but the contract says 600');
  const entryLimit = copyOf();
  find(entryLimit, 'coach_answer_text').limit.max_characters = 100;
  assertProblem(run(entryLimit), 'is not the longest path limit');
  const twice = copyOf();
  find(twice, 'tutorial_step_text_admin_edit').contract_paths.push({ contract: 'openapi', pointer: '#/components/schemas/TutorialText', max_length: 160 });
  assertProblem(run(twice), 'is already listed by entry tutorial_step_text');
  const planned = copyOf();
  find(planned, 'awin_deal_text').status = 'planned';
  find(planned, 'awin_deal_text').contract_paths.push({ contract: 'openapi', pointer: '#/components/schemas/CoachAnswerText', max_length: 600 });
  assertProblem(run(planned), 'only status in_contract may have contract_paths');
});

test('the raw bodies of binary responses are not free text, and every marker of the contracts is in the register', () => {
  const pointers = [...freeTextPointers(app).keys(), ...freeTextPointers(admin).keys()];
  assert.ok(pointers.every((p) => !p.startsWith('#/paths')));
  // Read the markers themselves: every schema carrying x-free-text or x-free-text-from is a registered path.
  const registered = new Set(register.entries.flatMap((e) => e.contract_paths.map((p) => `${p.contract}:${p.pointer}`)));
  let markers = 0;
  for (const [contract, doc] of [['openapi', app], ['admin', admin]]) {
    for (const [name, schema] of Object.entries(doc.components.schemas)) {
      const nodes = [[`#/components/schemas/${name}`, schema], ...Object.entries(schema.properties ?? {}).map(([k, v]) => [`#/components/schemas/${name}/properties/${k}`, v])];
      for (const [pointer, node] of nodes) {
        if ('x-free-text' in node || 'x-free-text-from' in node) {
          markers += 1;
          assert.ok(registered.has(`${contract}:${pointer}`), `${contract}:${pointer} carries a marker but is not registered`);
        }
      }
    }
  }
  assert.ok(markers > 0);
  assert.equal(pointers.length, register.entries.reduce((n, e) => n + e.contract_paths.length, 0));
});
