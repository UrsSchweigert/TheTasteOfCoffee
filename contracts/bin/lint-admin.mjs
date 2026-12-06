#!/usr/bin/env node
// Lints contracts/admin.openapi.yaml and contracts/audit/v3/audit.json: the
// same no-free-text rules as the app's API (the feedback message is the one
// marked, read-only exception; the typed curated text only in its listed
// writes and reads; catalogue text only in its listed response-only fields), the dry-run and confirmation_id protocol on
// every write, and enums equal to the audit lists. Exit code 1 on any problem.
// Used by scripts/check-no-free-text.sh; the same checks run in `npm test`.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkAdminOpenApi, checkAuditLists, checkMirroredLists, checkSettingsAgainstConfig,
  loadAdminOpenApi, loadAudit, loadAuditSchema, validateAudit,
} from '../lib/admin.mjs';
import { loadVocabularyContext } from '../lib/openapi.mjs';
import { CONTRACTS_DIR } from '../lib/vocabulary.mjs';

let problems;
try {
  const audit = loadAudit();
  const context = loadVocabularyContext();
  const config = join(CONTRACTS_DIR, '..', 'backend', 'src', 'aggregation', 'config.ts');
  problems = [
    ...validateAudit(audit, loadAuditSchema()),
    ...checkAuditLists(audit),
    ...checkMirroredLists(audit, context.lists),
    ...checkSettingsAgainstConfig(audit, readFileSync(config, 'utf8')),
    ...checkAdminOpenApi(loadAdminOpenApi(), audit, context.languages, context),
  ];
} catch (error) {
  problems = [`cannot read the admin contract: ${error.message}`];
}
if (problems.length > 0) {
  console.error('admin openapi lint: FAILED');
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log('admin openapi lint: ok');
