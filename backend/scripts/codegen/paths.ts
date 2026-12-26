import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { generateAggregationFromDir } from './aggregation.ts';
import { generateAuditFromDir } from './audit.ts';
import { generateCoffeeDbMappingsFromDir } from './coffeedb-mappings.ts';
import { generateExportSource } from './csv-export.ts';
import { generateVocabularyFactsSource } from './vocabulary-facts.ts';
import { readVocabularyDir, generateVocabularySource } from './vocabulary.ts';
import { generateContractSource } from './zod-from-openapi.ts';

export const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const OPENAPI_FILE = join(BACKEND_DIR, '..', 'contracts', 'openapi.yaml');
export const VOCABULARY_DIR = join(BACKEND_DIR, '..', 'contracts', 'vocabulary');
export const ADMIN_OPENAPI_FILE = join(BACKEND_DIR, '..', 'contracts', 'admin.openapi.yaml');
export const GENERATED_ADMIN_FILE = join(BACKEND_DIR, 'src', 'generated', 'admin.ts');
export const GENERATED_FILE = join(BACKEND_DIR, 'src', 'generated', 'contract.ts');
export const GENERATED_VOCABULARY_FILE = join(BACKEND_DIR, 'src', 'generated', 'vocabulary.ts');
/** The aggregation contract version the backend builds against (M3-T3). A new version is a deliberate change here. */
export const AGGREGATION_DIR = join(BACKEND_DIR, '..', 'contracts', 'aggregation', 'v1');
export const GENERATED_AGGREGATION_FILE = join(BACKEND_DIR, 'src', 'generated', 'aggregation.ts');
/** The audit lists version the backend builds against (M4-T35). */
export const AUDIT_DIR = join(BACKEND_DIR, '..', 'contracts', 'audit', 'v10');
export const GENERATED_AUDIT_FILE = join(BACKEND_DIR, 'src', 'generated', 'audit.ts');
export const GENERATED_VOCABULARY_FACTS_FILE = join(BACKEND_DIR, 'src', 'generated', 'vocabulary-facts.ts');
export const GENERATED_EXPORT_FILE = join(BACKEND_DIR, 'src', 'generated', 'export.ts');
/** The CoffeeDB mapping tables the backend builds against (M7-T22). A new version is a deliberate change here. */
export const COFFEEDB_MAPPINGS_DIR = join(BACKEND_DIR, '..', 'contracts', 'mappings', 'coffeedb', 'v1');
export const ENGLISH_LABELS_FILE = join(BACKEND_DIR, '..', 'contracts', 'i18n', 'en.json');
export const GENERATED_COFFEEDB_MAPPINGS_FILE = join(BACKEND_DIR, 'src', 'generated', 'coffeedb-mappings.ts');

/** Parses YAML as strictly as contracts/lib/openapi.mjs does: duplicate keys throw. */
export function parseOpenApi(text: string): unknown {
  return parse(text, { uniqueKeys: true, prettyErrors: true, strict: true });
}

/** Generated source for the contract as it is on disk now. */
export function generateFromContract(): string {
  return generateContractSource(parseOpenApi(readFileSync(OPENAPI_FILE, 'utf8')));
}

/** Generated source for the admin API's schemas (contracts/admin.openapi.yaml, M4-T36), as on disk now. */
export function generateAdminFromContract(): string {
  return generateContractSource(parseOpenApi(readFileSync(ADMIN_OPENAPI_FILE, 'utf8')), 'contracts/admin.openapi.yaml', true);
}

/** Generated source for the published vocabulary and its bindings, as they are on disk now. */
export function generateVocabularyFromContract(): string {
  return generateVocabularySource(parseOpenApi(readFileSync(OPENAPI_FILE, 'utf8')), readVocabularyDir(VOCABULARY_DIR));
}

/** Generated source for the CSV export header and row order (x-csv-columns, x-csv-item-types), as on disk now. */
export function generateExportFromContract(): string {
  return generateExportSource(parseOpenApi(readFileSync(OPENAPI_FILE, 'utf8')));
}

/** Generated source for the reason ids and histogram buckets of contracts/aggregation/v1, as on disk now. */
export function generateAggregationFromContract(): string {
  return generateAggregationFromDir(AGGREGATION_DIR);
}

/** Generated source for the bag size grams, origin countries and score scales of the published vocabulary (M3-T5), as on disk now. */
export function generateVocabularyFactsFromContract(): string {
  return generateVocabularyFactsSource(readVocabularyDir(VOCABULARY_DIR));
}

/** Generated source for the audit lists of contracts/audit/v10 (M4-T35), as on disk now. */
export function generateAuditFromContract(): string {
  return generateAuditFromDir(AUDIT_DIR);
}

/** Generated source for the CoffeeDB mapping tables (M7-T22), as on disk now. */
export function generateCoffeeDbMappingsFromContract(): string {
  return generateCoffeeDbMappingsFromDir(COFFEEDB_MAPPINGS_DIR, ENGLISH_LABELS_FILE);
}

/** Every generated file and its fresh source. */
export function generatedFiles(): { file: string; source: string }[] {
  return [
    { file: GENERATED_FILE, source: generateFromContract() },
    { file: GENERATED_ADMIN_FILE, source: generateAdminFromContract() },
    { file: GENERATED_VOCABULARY_FILE, source: generateVocabularyFromContract() },
    { file: GENERATED_EXPORT_FILE, source: generateExportFromContract() },
    { file: GENERATED_AGGREGATION_FILE, source: generateAggregationFromContract() },
    { file: GENERATED_VOCABULARY_FACTS_FILE, source: generateVocabularyFactsFromContract() },
    { file: GENERATED_AUDIT_FILE, source: generateAuditFromContract() },
    { file: GENERATED_COFFEEDB_MAPPINGS_FILE, source: generateCoffeeDbMappingsFromContract() },
  ];
}
