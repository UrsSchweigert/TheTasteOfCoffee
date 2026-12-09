// Lint of the dial-in reference file (ADR 0083 point e, task M12-T20).
// `reference/dialin.v1.json` holds ids only: it defines no vocabulary list.
// Every check returns a list of problem strings.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTRACTS_DIR, ID_PATTERN, listVersions } from './vocabulary.mjs';

export const DIALIN_FILE = join(CONTRACTS_DIR, 'reference', 'dialin.v1.json');

/** The eight change ids the file may list, and the brew field each one moves. */
export const CHANGE_FIELDS = {
  grind_finer: 'grind_normalised',
  grind_coarser: 'grind_normalised',
  water_hotter: 'water_temp_c',
  water_cooler: 'water_temp_c',
  time_longer: 'brew_time_s',
  time_shorter: 'brew_time_s',
  dose_more: 'dose_dg',
  dose_less: 'dose_dg',
};
/** The effect of each change on its field; grind 1 is the finest, so finer means a lower number. */
export const CHANGE_EFFECTS = {
  grind_finer: 'decrease',
  grind_coarser: 'increase',
  water_hotter: 'increase',
  water_cooler: 'decrease',
  time_longer: 'increase',
  time_shorter: 'decrease',
  dose_more: 'increase',
  dose_less: 'decrease',
};
/** Fields every method has, so they need no entry in `field_rules`. */
export const ALL_METHOD_FIELDS = ['brew_time_s'];
export const DIRECTIONS = ['too_high', 'too_low'];
/** Machine methods are set by wheels, never by grind (M9). */
export const MACHINE_METHODS = ['fully_automatic', 'pod_machine'];

export const loadDialIn = (path = DIALIN_FILE) => JSON.parse(readFileSync(path, 'utf8'));

const idsOf = (vocabulary) => ({
  methods: vocabulary.brew.methods.map((m) => m.id),
  rated: [...vocabulary.criteria.criteria, ...vocabulary.criteria.intensity_dimensions].map((c) => c.id),
});

/**
 * `vocabulary` is the version the file names; `latest` is the highest version
 * (ids must exist there too) and `newestVersion` its number.
 */
export function checkDialIn(file, vocabulary, latest = vocabulary, newestVersion = Math.max(...listVersions())) {
  const problems = [];
  const { methods, rated } = idsOf(vocabulary);
  const newest = idsOf(latest);
  const fieldRules = vocabulary.brew.field_rules;

  if (file.kind !== 'dialin_rules') problems.push(`kind is ${file.kind}, not dialin_rules`);
  if (file.vocabulary_version !== vocabulary.brew.version) problems.push(`vocabulary_version ${file.vocabulary_version} is not ${vocabulary.brew.version}`);
  if (file.vocabulary_version !== newestVersion) problems.push(`vocabulary_version ${file.vocabulary_version} is not the newest, ${newestVersion}`);
  if (JSON.stringify(file.directions) !== JSON.stringify(DIRECTIONS)) problems.push('directions must be too_high, too_low');
  if (!Array.isArray(file.changes)) problems.push('changes is missing or not a list');
  if (!file.rules || typeof file.rules !== 'object' || Array.isArray(file.rules)) problems.push('rules is missing or not an object');
  if (problems.some((p) => /^(changes|rules) is/.test(p))) return problems;

  const listed = file.changes.map((c) => c.id);
  for (const id of listed) if (listed.indexOf(id) !== listed.lastIndexOf(id)) problems.push(`change ${id} is listed more than once`);
  for (const change of file.changes) {
    if (!ID_PATTERN.test(change.id) || !(change.id in CHANGE_FIELDS)) problems.push(`change ${change.id} is not one of the known change ids`);
    else {
      if (change.field !== CHANGE_FIELDS[change.id]) problems.push(`change ${change.id} moves ${change.field}, expected ${CHANGE_FIELDS[change.id]}`);
      if (!['increase', 'decrease'].includes(change.effect)) problems.push(`change ${change.id} has effect ${change.effect}, not increase or decrease`);
      else if (change.effect !== CHANGE_EFFECTS[change.id]) problems.push(`change ${change.id} has effect ${change.effect}, expected ${CHANGE_EFFECTS[change.id]}`);
    }
  }
  for (const id of Object.keys(CHANGE_FIELDS)) if (!listed.includes(id)) problems.push(`change ${id} is missing`);

  for (const method of methods) if (!(method in file.rules)) problems.push(`method ${method} has no entry (an empty list is allowed)`);
  for (const [method, rules] of Object.entries(file.rules)) {
    if (!methods.includes(method)) { problems.push(`unknown method ${method}`); continue; }
    if (!newest.methods.includes(method)) problems.push(`method ${method} is not in vocabulary v${newestVersion}`);
    if (!Array.isArray(rules)) { problems.push(`${method}: rules is not a list`); continue; }
    const seen = new Set();
    for (const rule of rules) {
      const where = `${method}/${rule.criterion}/${rule.direction}`;
      if (!rated.includes(rule.criterion)) problems.push(`${where}: unknown criterion`);
      else if (!newest.rated.includes(rule.criterion)) problems.push(`${where}: criterion is not in vocabulary v${newestVersion}`);
      if (!DIRECTIONS.includes(rule.direction)) problems.push(`${where}: unknown direction`);
      if (seen.has(`${rule.criterion}/${rule.direction}`)) problems.push(`${where}: listed twice`);
      seen.add(`${rule.criterion}/${rule.direction}`);
      if (!Array.isArray(rule.changes)) { problems.push(`${where}: changes is not a list`); continue; }
      if (new Set(rule.changes).size !== rule.changes.length) problems.push(`${where}: a change is repeated`);
      if (rule.changes.length === 0) problems.push(`${where}: no change`);
      for (const id of rule.changes) {
        if (!listed.includes(id)) { problems.push(`${where}: unknown change ${id}`); continue; }
        const field = CHANGE_FIELDS[id];
        if (MACHINE_METHODS.includes(method) && field === 'grind_normalised') problems.push(`${where}: a machine method has a grind change`);
        if (!(field in fieldRules)) {
          if (!ALL_METHOD_FIELDS.includes(field)) problems.push(`${where}: ${id} moves ${field}, which has no field rule`);
        } else if (!(method in (fieldRules[field].allowed_methods ?? {}))) problems.push(`${where}: ${id} moves ${field}, which ${method} does not have`);
      }
    }
    if (MACHINE_METHODS.includes(method) && rules.length > 0) problems.push(`${method}: machine methods have no rules (the wheels are not a recipe)`);
  }
  return problems;
}
