import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileComponentSchemas, loadOpenApi } from '../lib/openapi.mjs';

const app = loadOpenApi();
const validate = compileComponentSchemas(app);

test('sharing (0.42.0, ADR 0102): sharing_opt_out is optional, sharing is read-only and not in ProfileInput', () => {
  const s = app.components.schemas;
  assert.equal(s.Consent.properties.sharing_opt_out.type, 'boolean');
  assert.ok(!s.Consent.required.includes('sharing_opt_out'));
  assert.match(s.Consent.properties.sharing_opt_out.description, /Absent means false/);
  assert.match(s.Consent.properties.sharing_opt_out.description, /does not change a stored value/);
  assert.match(s.Consent.properties.sharing_opt_out.description, /entitlement_required/);
  assert.match(s.Consent.properties.contribute_to_aggregates.description, /Deprecated/);
  assert.ok(!('sharing' in s.ProfileInput.properties));
  assert.ok(!s.Profile.required.includes('sharing'));
  assert.deepEqual(Object.keys(s.Sharing.properties).sort(), ['counts_in_aggregates', 'opt_out_available']);
  const c = { contribute_to_aggregates: false };
  assert.deepEqual(validate('ProfileInput', { locale: 'de', consent: { ...c, sharing_opt_out: true } }), []);
  assert.deepEqual(validate('ProfileInput', { locale: 'de', consent: c }), []);
  assert.notDeepEqual(validate('ProfileInput', { locale: 'de', consent: { ...c, sharing_opt_out: 'yes' } }), []);
  assert.notDeepEqual(validate('ProfileInput', { locale: 'de', consent: c, sharing: { counts_in_aggregates: true, opt_out_available: true } }), []);
  assert.deepEqual(validate('Profile', { locale: 'de', consent: c, sharing: { counts_in_aggregates: true, opt_out_available: false } }), []);
  assert.notDeepEqual(validate('Profile', { locale: 'de', consent: c, sharing: { counts_in_aggregates: true } }), []);
});
