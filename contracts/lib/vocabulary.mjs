// Loading and checking of the closed vocabulary and its labels.
// Every check is a pure function that returns a list of problem strings
// (empty means ok), so tests can feed broken fixtures to the same code
// that guards the real files.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';

export const CONTRACTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const VOCABULARY_DIR = join(CONTRACTS_DIR, 'vocabulary');
export const SCHEMA_DIR = join(VOCABULARY_DIR, 'schema');
export const I18N_DIR = join(CONTRACTS_DIR, 'i18n');

export const LANGUAGES = ['en', 'de'];
export const ID_PATTERN = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
// Lists whose ids carry a question in addition to a label (spec F3).
export const QUESTION_NAMESPACES = ['criteria'];
/**
 * Lists whose entries may name a parent entry of the same list, by the
 * attribute given here (ADR 0011): a region in `origins` names its country
 * with `country`. The parent must be an entry of the same list that has no
 * parent itself, so the hierarchy is exactly two levels deep. Generators read
 * this to emit a typed reference instead of a plain string.
 */
export const PARENT_REFERENCES = { origins: 'country' };
/** Catch-all ids that are never a real place, so never a parent (`blend`, `other`, `unknown`). */
export const NON_PARENT_IDS = ['blend', 'mixed', 'other', 'unknown'];
/**
 * Lists whose entries may carry a range of their own, by the attribute given
 * here (vocabulary v3, D13): a grinder names the scale of its own dial or
 * click count with `scale`. The attribute is optional; an entry without it
 * has no scale. Generators read this to emit a typed optional range.
 */
export const ENTRY_RANGES = { grinders: 'scale' };
/** Ids of ENTRY_RANGES lists that never have a scale: ground beans and the catch-all. */
export const UNSCALED_IDS = ['pre_ground', 'other'];
/**
 * BrewParameters fields whose value lies on the range of an entry picked in
 * another field (vocabulary v3, D13): `grind_setting` needs a `grinder`
 * whose entry in `grinders` has a `scale`, and lies on that scale. So every
 * method that allows the field must also allow the field it depends on.
 */
export const SCALED_FIELDS = { grind_setting: { by: 'grinder', list: 'grinders' } };
/** Where the method field rules live: `brew.json`, `field_rules`. */
export const FIELD_RULES_KEY = 'field_rules';
/** The BrewParameters field that the rules are keyed by; it never has a rule itself. */
export const METHOD_FIELD = 'method';
/**
 * Vocabulary files that exist from a version on: `feedback.json` from v5
 * (M4-T6) and `offers.json` from v8 (M12-T5). A published version is never edited, so an older version has no
 * such file; the file may not appear before its version, and a version from
 * then on must have it.
 */
export const FILES_SINCE = { feedback: 5, offers: 8 };
/** A step is exact in binary floating point if it is a multiple of 2^-20 (ADR 0004, the API lint's rule). */
export const isExactStep = (step) => typeof step === 'number' && step > 0 && Number.isInteger(step * 2 ** 20);

const SCHEMA_SUFFIX = '.schema.json';
const SHARED_SCHEMA = 'common';

function readJsonDir(dir, suffix) {
  const out = {};
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith(suffix)) continue;
    out[file.slice(0, -suffix.length)] = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  }
  return out;
}

/** Version numbers that have a `v<N>` directory, ascending. */
export function listVersions(vocabularyDir = VOCABULARY_DIR) {
  return readdirSync(vocabularyDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^v[1-9][0-9]*$/.test(entry.name))
    .map((entry) => Number(entry.name.slice(1)))
    .sort((a, b) => a - b);
}

/**
 * Problems with the entries of one `v<N>/` directory. Only regular files
 * named `<name>.json` with a snake_case name belong there: a subdirectory,
 * a symlink, a hidden file or any other file name is a problem, so nothing
 * can sit in a version without being checked.
 */
export function checkVersionEntries(version, vocabularyDir = VOCABULARY_DIR) {
  const problems = [];
  const dir = join(vocabularyDir, `v${version}`);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const isVocabularyFile =
      entry.isFile() && entry.name.endsWith('.json') && ID_PATTERN.test(entry.name.slice(0, -'.json'.length));
    if (!isVocabularyFile) problems.push(`v${version}/${entry.name}: unexpected entry, only <name>.json files belong here`);
  }
  return problems.sort();
}

/**
 * `{ <file name without .json>: parsed content }` for one version.
 * Throws if the directory holds anything but vocabulary files.
 */
export function loadVocabulary(version, vocabularyDir = VOCABULARY_DIR) {
  const problems = checkVersionEntries(version, vocabularyDir);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return readJsonDir(join(vocabularyDir, `v${version}`), '.json');
}

/** `{ <name>: schema }`, including the shared `common` definitions. */
export function loadSchemas(schemaDir = SCHEMA_DIR) {
  return readJsonDir(schemaDir, SCHEMA_SUFFIX);
}

/** `{ <lang>: parsed content }` for every language file. */
export function loadI18n(i18nDir = I18N_DIR) {
  return readJsonDir(i18nDir, '.json');
}

/**
 * Validates every vocabulary file against the schema of the same name.
 * A file without a schema, and a schema without a file, are problems.
 */
export function validateVocabulary(files, schemas, expectedVersion) {
  const problems = [];
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  for (const schema of Object.values(schemas)) ajv.addSchema(schema);

  for (const [name, content] of Object.entries(files)) {
    const schema = name === SHARED_SCHEMA ? undefined : schemas[name];
    if (schema && expectedVersion !== undefined && expectedVersion < (FILES_SINCE[name] ?? 1)) {
      problems.push(`${name}.json: does not exist before version ${FILES_SINCE[name]}`);
      continue;
    }
    if (!schema) {
      problems.push(`${name}.json: no schema ${name}${SCHEMA_SUFFIX}`);
      continue;
    }
    const validate = ajv.getSchema(schema.$id);
    if (!validate(content)) {
      for (const error of validate.errors) {
        problems.push(`${name}.json: ${error.instancePath || '/'} ${error.message}`);
      }
      continue;
    }
    if (expectedVersion !== undefined && content.version !== expectedVersion) {
      problems.push(`${name}.json: version ${content.version} does not match directory v${expectedVersion}`);
    }
  }
  for (const name of Object.keys(schemas)) {
    const missingIsFine = expectedVersion !== undefined && expectedVersion < (FILES_SINCE[name] ?? 1);
    if (name !== SHARED_SCHEMA && !(name in files) && !missingIsFine) {
      problems.push(`${name}${SCHEMA_SUFFIX}: no vocabulary file ${name}.json`);
    }
  }
  return problems;
}

/**
 * Finds every id list in the vocabulary. Every array in a vocabulary file
 * must be an id list: a non-empty array of objects that each carry an `id`.
 * Its namespace is the property name that holds it. Nested lists (flavour
 * notes inside categories) are merged per namespace.
 * Returns `{ lists: { <namespace>: [ids in file order] }, problems }`.
 * Problems: an array that is not an id list (empty, nested arrays, strings,
 * numbers, or objects without `id`), a namespace defined in two files,
 * a duplicate id in a namespace, an id that is not lowercase snake_case.
 */
export function collectIds(files) {
  const lists = {};
  const owner = {};
  const problems = [];
  const isIdItem = (item) => item !== null && typeof item === 'object' && !Array.isArray(item) && 'id' in item;

  const walk = (value, fileName, path) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, fileName, `${path}/${index}`));
      return;
    }
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const childPath = `${path}/${key}`;
      if (Array.isArray(child) && (child.length === 0 || !child.every(isIdItem))) {
        problems.push(`${fileName}.json: ${childPath} is not a list of objects with an id`);
        walk(child, fileName, childPath);
        continue;
      }
      if (Array.isArray(child)) {
        if (owner[key] !== undefined && owner[key] !== fileName) {
          problems.push(`${key}: defined in both ${owner[key]}.json and ${fileName}.json`);
        }
        owner[key] = fileName;
        lists[key] ??= [];
        for (const item of child) {
          if (typeof item.id !== 'string' || !ID_PATTERN.test(item.id)) {
            problems.push(`${key}: id ${JSON.stringify(item.id)} is not lowercase snake_case`);
          } else if (lists[key].includes(item.id)) {
            problems.push(`${key}: duplicate id ${item.id}`);
          } else {
            lists[key].push(item.id);
          }
        }
      }
      walk(child, fileName, childPath);
    }
  };

  for (const [fileName, content] of Object.entries(files)) {
    if (Array.isArray(content)) problems.push(`${fileName}.json: top level is an array, not an object`);
    walk(content, fileName, '');
  }
  return { lists, problems };
}

/** `{ <namespace>: [entry objects in file order] }` for every id list, at any depth. */
function collectEntries(files) {
  const entries = {};
  const isIdItem = (item) => item !== null && typeof item === 'object' && !Array.isArray(item) && 'id' in item;
  const walk = (value) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (Array.isArray(child) && child.length > 0 && child.every(isIdItem)) (entries[key] ??= []).push(...child);
      walk(child);
    }
  };
  Object.values(files).forEach(walk);
  return entries;
}

/**
 * Checks the parent references of PARENT_REFERENCES: every value names an
 * entry of the same list, never the entry itself, never a catch-all id of
 * NON_PARENT_IDS, and that entry has no parent of its own. The attribute may
 * not appear on an entry of any other list. Returns a list of problems.
 */
export function checkParentReferences(files, references = PARENT_REFERENCES) {
  const problems = [];
  const attributes = new Set(Object.values(references));
  for (const [namespace, entries] of Object.entries(collectEntries(files))) {
    const attribute = references[namespace];
    if (attribute === undefined) {
      for (const entry of entries) {
        for (const key of Object.keys(entry)) {
          if (attributes.has(key)) problems.push(`${namespace}.${entry.id}: ${key} is only allowed in ${Object.keys(references).join(', ')}`);
        }
      }
      continue;
    }
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    for (const entry of entries) {
      if (!(attribute in entry)) continue;
      const parentId = entry[attribute];
      const parent = typeof parentId === 'string' ? byId.get(parentId) : undefined;
      if (parent === undefined) problems.push(`${namespace}.${entry.id}: ${attribute} ${JSON.stringify(parentId)} is not an entry of ${namespace}`);
      else if (parent === entry) problems.push(`${namespace}.${entry.id}: ${attribute} names the entry itself`);
      else if (NON_PARENT_IDS.includes(parentId)) problems.push(`${namespace}.${entry.id}: ${attribute} ${parentId} is a catch-all entry, not a parent`);
      else if (attribute in parent) problems.push(`${namespace}.${entry.id}: ${attribute} ${parentId} has a ${attribute} itself; a parent must be top level`);
    }
  }
  return problems;
}

const isRange = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value) &&
  ['minimum', 'maximum', 'multipleOf'].every((key) => typeof value[key] === 'number');
const onStep = (value, step) => Math.abs(value / step - Math.round(value / step)) < 1e-9;

/**
 * Checks the ranges of ENTRY_RANGES (a grinder's `scale`): each is a range
 * whose minimum is below its maximum, whose bounds sit on its step, and whose
 * step is exact in binary floating point (ADR 0004), so the API can send the
 * value as a plain number. The ids of UNSCALED_IDS have no scale, and the
 * attribute may not appear on an entry of any other list.
 */
export function checkEntryRanges(files, ranges = ENTRY_RANGES) {
  const problems = [];
  const attributes = new Set(Object.values(ranges));
  for (const [namespace, entries] of Object.entries(collectEntries(files))) {
    const attribute = ranges[namespace];
    if (attribute === undefined) {
      for (const entry of entries) {
        for (const key of Object.keys(entry)) {
          if (attributes.has(key)) problems.push(`${namespace}.${entry.id}: ${key} is only allowed in ${Object.keys(ranges).join(', ')}`);
        }
      }
      continue;
    }
    for (const entry of entries) {
      if (!(attribute in entry)) continue;
      const range = entry[attribute];
      const where = `${namespace}.${entry.id}: ${attribute}`;
      if (UNSCALED_IDS.includes(entry.id)) problems.push(`${where} is not allowed; ${entry.id} has no scale`);
      if (!isRange(range)) {
        problems.push(`${where} is not a range { minimum, maximum, multipleOf }`);
        continue;
      }
      if (!isExactStep(range.multipleOf)) {
        problems.push(`${where} step ${range.multipleOf} is not exact in binary floating point (ADR 0004)`);
        continue;
      }
      if (!(range.minimum < range.maximum)) problems.push(`${where} minimum is not below maximum`);
      else if (!onStep(range.minimum, range.multipleOf) || !onStep(range.maximum, range.multipleOf)) {
        problems.push(`${where} minimum and maximum are not on the step ${range.multipleOf}`);
      }
    }
  }
  return problems;
}

/**
 * Checks the method field rules (`brew.json`, `field_rules`, vocabulary v3):
 * every rule names a field of `fields` (the BrewParameters fields, never
 * `method`), allows at least one method and not every method (a field
 * without a rule is allowed with every method), and names only methods of
 * the same version, each once, as `true`, in the order of the method list.
 * For SCALED_FIELDS, every method that allows the field also allows the
 * field it depends on, and the list it depends on exists.
 * Returns a list of problems; no rules is no problem.
 */
export function checkFieldRules(files, { fields }) {
  const rules = files.brew?.[FIELD_RULES_KEY];
  if (rules === undefined) return [];
  const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!isMap(rules)) return [`${FIELD_RULES_KEY}: not an object`];
  const problems = [];
  const methods = (files.brew?.methods ?? []).map((entry) => entry.id);
  const allowed = (field) => (isMap(rules[field]?.allowed_methods) ? Object.keys(rules[field].allowed_methods) : methods);

  for (const [field, rule] of Object.entries(rules)) {
    const where = `${FIELD_RULES_KEY}.${field}`;
    if (field === METHOD_FIELD) problems.push(`${where}: the method is never ruled by a method`);
    else if (!fields.includes(field)) problems.push(`${where}: ${field} is not a BrewParameters field`);
    if (!isMap(rule) || !isMap(rule.allowed_methods)) {
      problems.push(`${where}: allowed_methods is missing or not an object`);
      continue;
    }
    const names = Object.keys(rule.allowed_methods);
    for (const name of names) {
      if (!methods.includes(name)) problems.push(`${where}: ${name} is not a method`);
      else if (rule.allowed_methods[name] !== true) problems.push(`${where}: ${name} must be true`);
    }
    const known = names.filter((name) => methods.includes(name));
    if (names.length === 0) problems.push(`${where}: allows no method`);
    else if (methods.every((method) => known.includes(method))) problems.push(`${where}: allows every method; drop the rule`);
    const ordered = methods.filter((method) => known.includes(method));
    if (known.join() !== ordered.join()) problems.push(`${where}: methods are not in the order of the method list`);
  }

  for (const [field, { by, list }] of Object.entries(SCALED_FIELDS)) {
    if (!(field in rules) && !(by in rules)) continue;
    if (!Array.isArray(files.brew?.[list])) problems.push(`${FIELD_RULES_KEY}.${field}: depends on the list ${list}, which brew.json does not define`);
    const missing = allowed(field).filter((method) => !allowed(by).includes(method));
    if (missing.length > 0) problems.push(`${FIELD_RULES_KEY}.${field}: allowed with ${missing.join(', ')}, where ${by} is not`);
  }
  return problems;
}

/** Union of the id lists of several versions (ids are never reused). */
export function mergeIdLists(listsPerVersion) {
  const merged = {};
  for (const lists of listsPerVersion) {
    for (const [namespace, ids] of Object.entries(lists)) {
      merged[namespace] ??= [];
      for (const id of ids) if (!merged[namespace].includes(id)) merged[namespace].push(id);
    }
  }
  return merged;
}

function checkTextMap(kind, lang, expected, actual, problems) {
  const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!isMap(actual)) {
    problems.push(`${lang}: ${kind} is missing or not an object`);
    return;
  }
  for (const [namespace, ids] of Object.entries(expected)) {
    const texts = isMap(actual[namespace]) ? actual[namespace] : {};
    for (const id of ids) {
      const text = texts[id];
      if (text === undefined) {
        problems.push(`${lang}: missing ${kind} ${namespace}.${id}`);
      } else if (typeof text !== 'string' || text.trim() === '') {
        problems.push(`${lang}: empty ${kind} ${namespace}.${id}`);
      }
    }
  }
  for (const [namespace, texts] of Object.entries(actual)) {
    if (!(namespace in expected)) {
      problems.push(`${lang}: orphan ${kind} namespace ${namespace}`);
      continue;
    }
    if (!isMap(texts)) {
      problems.push(`${lang}: ${kind} ${namespace} is not an object`);
      continue;
    }
    for (const id of Object.keys(texts)) {
      if (!expected[namespace].includes(id)) problems.push(`${lang}: orphan ${kind} ${namespace}.${id}`);
    }
  }
}

/**
 * Checks one language file against the id lists: every id has a non-empty
 * label, every id in QUESTION_NAMESPACES has a non-empty question, and
 * nothing is labelled that the vocabulary does not define.
 */
export function checkI18n(lang, i18n, lists) {
  const problems = [];
  if (i18n === null || typeof i18n !== 'object') return [`${lang}: language file is missing`];
  if (i18n.language !== lang) problems.push(`${lang}: "language" is ${JSON.stringify(i18n.language)}`);
  for (const key of Object.keys(i18n)) {
    if (!['language', 'labels', 'questions'].includes(key)) problems.push(`${lang}: unknown key ${key}`);
  }
  checkTextMap('label', lang, lists, i18n.labels, problems);
  const questionLists = Object.fromEntries(QUESTION_NAMESPACES.map((ns) => [ns, lists[ns] ?? []]));
  checkTextMap('question', lang, questionLists, i18n.questions, problems);
  return problems;
}

/**
 * Checks that go beyond shape: ranges are consistent with their step,
 * bag sizes are distinct, nearby radii ascend with one default, price bands tile the axis without gap or overlap,
 * and all files of one version share one status (draft or published).
 */
export function checkSemantics(files) {
  const problems = [];
  const onStep = (span, step) => Math.abs(span / step - Math.round(span / step)) < 1e-9;

  const ranges = { ...(files.brew?.ranges ?? {}) };
  if (files.criteria?.scale) ranges.scale = files.criteria.scale;
  for (const [name, range] of Object.entries(files.feedback?.ranges ?? {})) ranges[name] = range;
  for (const [name, range] of Object.entries(ranges)) {
    if (!(range.minimum < range.maximum)) problems.push(`range ${name}: minimum is not below maximum`);
    else if (!onStep(range.maximum - range.minimum, range.multipleOf) || !onStep(range.minimum, range.multipleOf)) {
      problems.push(`range ${name}: minimum and maximum are not on the step ${range.multipleOf}`);
    }
  }

  // Method tier and order, and the machine wheel steps (vocabulary v7, ADR 0071).
  // The wheel steps run from small to large in the order of their list; the methods keep the
  // ids in the order of v1 to v6 (new ids last), so their `order` is checked on its own: unique,
  // and every basic method before every advanced one.
  for (const name of ['machine_strength', 'machine_amount']) {
    const orders = (files.brew?.[name] ?? []).map((entry) => entry.order);
    if (orders.some((order, index) => index > 0 && !(order > orders[index - 1]))) {
      problems.push(`${name}: order must be strictly ascending in the order of the list`);
    }
  }
  const methods = (files.brew?.methods ?? []).filter((entry) => entry.order !== undefined);
  if (new Set(methods.map((entry) => entry.order)).size !== methods.length) problems.push('methods: order is not unique');
  const basic = methods.filter((entry) => entry.tier === 'basic').map((entry) => entry.order);
  const advanced = methods.filter((entry) => entry.tier === 'advanced').map((entry) => entry.order);
  if (basic.length > 0 && advanced.length > 0 && Math.max(...basic) > Math.min(...advanced)) {
    problems.push('methods: every basic method must come before every advanced method in order');
  }

  const grams = (files.shelf?.bag_sizes ?? []).map((size) => size.grams);
  if (new Set(grams).size !== grams.length) problems.push('bag_sizes: duplicate grams value');

  // Nearby search radii (vocabulary v4): ascending distinct meters, exactly one default each.
  for (const name of ['roaster_radii', 'coffee_shop_radii']) {
    const radii = files.shelf?.[name];
    if (radii === undefined) continue;
    const meters = radii.map((radius) => radius.meters);
    if (meters.some((value, index) => index > 0 && value <= meters[index - 1])) problems.push(`${name}: meters must be strictly ascending`);
    const defaults = radii.filter((radius) => radius.is_default === true).length;
    if (defaults !== 1) problems.push(`${name}: exactly one entry must be the default, found ${defaults}`);
  }

  const bands = files.shelf?.price_bands ?? [];
  bands.forEach((band, index) => {
    const last = index === bands.length - 1;
    if (index === 0 && band.minimum !== 0) problems.push(`price_bands: first band ${band.id} does not start at 0`);
    if (last && band.maximum_exclusive !== undefined) problems.push(`price_bands: last band ${band.id} must be open-ended`);
    if (!last) {
      if (!(band.maximum_exclusive > band.minimum)) problems.push(`price_bands: band ${band.id} is empty or open-ended`);
      if (band.maximum_exclusive !== bands[index + 1].minimum) {
        problems.push(`price_bands: gap or overlap between ${band.id} and ${bands[index + 1].id}`);
      }
    }
  });

  const statuses = new Set(Object.values(files).map((file) => file.status));
  if (statuses.size > 1) problems.push('status: files of one version must share one status');
  return problems;
}
