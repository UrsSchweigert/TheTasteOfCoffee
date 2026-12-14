#!/usr/bin/env node
// Lints contracts/openapi.yaml: no free text, bounded numbers, closed
// objects, enums and ranges equal to the vocabulary, the bearer token on
// every route, and no field that names a user. Exit code 1 on any problem.
// Used by scripts/check-no-free-text.sh; the same checks run in `npm test`.

import { checkOpenApi, loadOpenApi, loadVocabularyContext } from '../lib/openapi.mjs';
import { loadAdminOpenApi } from '../lib/admin.mjs';
import { checkFreeTextRegister, loadRegister } from '../lib/free-text-register.mjs';

let problems;
try {
  const app = loadOpenApi();
  problems = [
    ...checkOpenApi(app, loadVocabularyContext()),
    // M19-T19: every free-text string of both contracts is in contracts/free-text-exceptions.json (files and ADRs are checked in test/free-text-register.test.mjs, because the harness copies contracts/ elsewhere).
    ...checkFreeTextRegister(loadRegister(), { openapi: app, admin: loadAdminOpenApi() }, { checkFiles: false }),
  ];
} catch (error) {
  problems = [`cannot read openapi.yaml, admin.openapi.yaml or free-text-exceptions.json: ${error.message}`];
}
if (problems.length > 0) {
  console.error('openapi lint: FAILED');
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log('openapi lint: ok');
