// Translates the component schemas of contracts/openapi.yaml into zod source.
//
// Hand-written on purpose: the contract uses a small, linted subset of JSON
// Schema 2020-12 (contracts/lib/openapi.mjs, SCHEMA_KEYWORDS), and every
// keyword of that subset is either translated exactly here or rejected with
// an error. Nothing is dropped silently. Off-the-shelf converters translate
// a far larger language and are lossy in places that matter here (for
// example `dependentRequired`, `not: { required }`, `uniqueItems`, exact
// `multipleOf`), so checking one of them would be more work than this file.
//
// Supported, and how:
//   $ref                local `#/components/schemas/<Name>` only; siblings: description
//   type string         enum (strings only) | pattern (compiled with the `u` flag, as
//                       ajv does) | format date, date-time (real calendar checks in
//                       src/contract/formats.ts) | minLength, maxLength (code points)
//                       | response-only free text: `x-free-text-from: open_food_facts`,
//                       `coffeedb`, `curated`, `tutorial`, `operator` (the coupon code, ADR 0084, with its own pattern), `awin` (a deal's text and code, ADR 0121) or `model_generated` (the AI coach's answer, ADR 0078) with `readOnly: true` and `maxLength`
//                       (ADR 0005, ADR 0053, ADR 0069), emitted as a
//                       string bounded in code points | request-only free text: the
//                       feedback message, `x-free-text: feedback` with `maxLength` 1000
//                       (ADR 0043), and the typed curated name and maker,
//                       `x-free-text: curated` with `maxLength` 80 or 60 (ADR 0069),
//                       `x-free-text: brew_question` with `maxLength` 300 and its own pattern (ADR 0109),
//                       the sealed memory of a brew step, `x-free-text: brew_memory` in the request and
//                       `x-free-text-from: sealed_memory` in the response, `maxLength` 12000 and a pattern (ADR 0115),
//                       `x-free-text: operator` (admin contract only: an editorial list's title and blurb,
//                       ADR 0084) with `maxLength` 60 or 140,
//                       emitted the same way; without a marker a string
//                       with no enum, pattern or format throws
//   type integer        z.int(); minimum, maximum (inclusive), multipleOf (exact `%`,
//                       dyadic steps only, as the contract lint requires)
//   type number         z.number(); minimum, maximum (inclusive), multipleOf (as above)
//   type boolean        z.boolean(); `default: false` is accepted as documentation only (absent reads as false)
//   type object         z.strictObject (additionalProperties must be false);
//                       properties, required, dependentRequired, not: { required } or
//                       not: { anyOf: [{ required }, ...] } or not: { required: [a], properties: { b: { enum: [v] } } }
//   type array          items (one schema), minItems, maxItems, uniqueItems
//   annotations         description, title, the x-vocabulary* tags, x-api-enum and x-health-status
//                       (checked by the contracts tests, nothing to enforce at runtime)
// Everything else (allOf, oneOf, anyOf, const, default, exclusive bounds, ...) throws.

export class ContractGenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContractGenerationError';
  }
}

type JsonObject = Record<string, unknown>;

const SCHEMAS_PREFIX = '#/components/schemas/';

/**
 * Property names that are not snake_case because someone else writes the body:
 * `signedPayload`, the one property of an App Store Server Notification
 * (POST /apple/notifications, ADR 0046). Nothing else may be camelCase.
 */
const EXTERNAL_PROPERTY_NAMES: ReadonlySet<string> = new Set(['signedPayload']);

const ANNOTATIONS = new Set([
  'description',
  'title',
  'x-vocabulary',
  'x-vocabulary-range',
  'x-vocabulary-scale',
  'x-vocabulary-keys',
  'x-vocabulary-max-items',
  'x-vocabulary-version',
  'x-i18n-languages',
  'x-health-status',
  'x-api-enum',
  // The admin document (contracts/admin.openapi.yaml): lists and keys bound to contracts/audit/.
  'x-audit-list',
  'x-audit-keys',
  'x-audit-settings-range',
  // The capture lists of the admin document (ADMIN_ENUMS in contracts/lib/admin.mjs; M11-T3).
  'x-admin-enum',
]);

/** The sources of response-only free text (contracts/lib/openapi.mjs, FREE_TEXT_SOURCES). */
const FREE_TEXT_KEYWORD = 'x-free-text-from';
const FREE_TEXT_SOURCES: ReadonlySet<unknown> = new Set(['open_food_facts', 'coffeedb', 'curated', 'tutorial', 'pack_reading', 'model_generated', 'operator', 'sealed_memory', 'awin']);
/**
 * Request-only typed text, by marker, with the lengths it may have
 * (contracts/lib/openapi.mjs, TYPED_TEXT_FIELDS): the feedback message and the
 * curated name and maker. Where each may sit is the contract lint's job.
 */
const FEEDBACK_KEYWORD = 'x-free-text';
const TYPED_TEXT_LENGTHS: Readonly<Record<string, readonly number[]>> = { feedback: [1000], curated: [80, 60], tutorial: [160], brew_question: [300], brew_memory: [12000], operator: [60, 140], coach_rating_reason: [300] };

const KEYWORDS_BY_TYPE: Record<string, ReadonlySet<string>> = {
  string: new Set(['type', 'enum', 'pattern', 'format', 'minLength', 'maxLength', 'readOnly', FREE_TEXT_KEYWORD, FEEDBACK_KEYWORD]),
  integer: new Set(['type', 'minimum', 'maximum', 'multipleOf']),
  number: new Set(['type', 'minimum', 'maximum', 'multipleOf']),
  boolean: new Set(['type']),
  object: new Set(['type', 'properties', 'required', 'additionalProperties', 'dependentRequired', 'not']),
  array: new Set(['type', 'items', 'minItems', 'maxItems', 'uniqueItems']),
};

const FORMAT_CHECKS: Record<string, { helper: string; message: string }> = {
  date: { helper: 'isFullDate', message: 'Invalid date' },
  'date-time': { helper: 'isDateTime', message: 'Invalid date-time' },
};

const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*$/;
const PROPERTY_NAME = /^[a-z][a-z0-9_]*$/;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(path: string, message: string): never {
  throw new ContractGenerationError(`${path}: ${message}`);
}

function literal(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function numberLiteral(path: string, keyword: string, value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, `${keyword} must be a finite number`);
  return String(value);
}

function nonNegativeInteger(path: string, keyword: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail(path, `${keyword} must be a non-negative integer`);
  }
  return value;
}

function nameList(path: string, keyword: string, value: unknown, defined: ReadonlySet<string>): string[] {
  if (!Array.isArray(value) || value.length === 0) fail(path, `${keyword} must be a non-empty array of property names`);
  const names: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') fail(path, `${keyword} must hold strings`);
    if (!defined.has(item)) fail(path, `${keyword} names "${item}", which is not in properties`);
    if (names.includes(item)) fail(path, `${keyword} names "${item}" twice`);
    names.push(item);
  }
  return names;
}

class Emitter {
  readonly helpers = new Set<string>();
  readonly refs = new Set<string>();
  private readonly componentNames: ReadonlySet<string>;

  /** The admin document marks its one feedback response field readOnly; the app's contract never does (request-only text). */
  private readonly feedbackIsResponse: boolean;

  constructor(componentNames: ReadonlySet<string>, feedbackIsResponse = false) {
    this.componentNames = componentNames;
    this.feedbackIsResponse = feedbackIsResponse;
  }

  schema(path: string, schema: unknown, indent: string): string {
    if (!isObject(schema)) fail(path, 'schema must be an object');

    if ('$ref' in schema) {
      for (const key of Object.keys(schema)) {
        if (key !== '$ref' && key !== 'description') fail(path, `$ref with sibling keyword "${key}" is not supported`);
      }
      const ref = schema.$ref;
      if (typeof ref !== 'string' || !ref.startsWith(SCHEMAS_PREFIX)) fail(path, `$ref must start with ${SCHEMAS_PREFIX}`);
      const target = ref.slice(SCHEMAS_PREFIX.length);
      if (!this.componentNames.has(target)) fail(path, `$ref target "${target}" does not exist`);
      this.refs.add(target);
      return `${target}Schema`;
    }

    const type = schema.type;
    if (typeof type !== 'string') fail(path, 'schema needs exactly one `type` (or a $ref)');
    const allowed = KEYWORDS_BY_TYPE[type];
    if (!allowed) fail(path, `type "${type}" is not supported`);
    for (const key of Object.keys(schema)) {
      if (key === 'const' && type === 'boolean' && schema.const === true) continue; // the one constant of the contract: a boolean that is always true
      if (key === 'default' && type === 'boolean' && schema.default === false) continue; // documentation only: absent reads as false, the schema stays optional
      if (!allowed.has(key) && !ANNOTATIONS.has(key)) {
        fail(path, `keyword "${key}" is not supported on type ${type}`);
      }
    }

    switch (type) {
      case 'string':
        return this.string(path, schema, indent);
      case 'integer':
        return this.numeric(path, schema, 'z.int()');
      case 'number':
        return this.numeric(path, schema, 'z.number()');
      case 'boolean':
        return schema.const === true ? 'z.literal(true)' : 'z.boolean()';
      case 'object':
        return this.object(path, schema, indent);
      default:
        return this.array(path, schema, indent);
    }
  }

  private string(path: string, schema: JsonObject, indent: string): string {
    const isFreeText = FREE_TEXT_KEYWORD in schema;
    if ('readOnly' in schema && !isFreeText && !(this.feedbackIsResponse && FEEDBACK_KEYWORD in schema)) fail(path, `readOnly is only supported on response-only free text (${FREE_TEXT_KEYWORD})`);
    if (FEEDBACK_KEYWORD in schema) {
      const marker = schema[FEEDBACK_KEYWORD];
      const lengths = typeof marker === 'string' && Object.hasOwn(TYPED_TEXT_LENGTHS, marker) ? TYPED_TEXT_LENGTHS[marker] : undefined;
      if (lengths === undefined || typeof marker !== 'string') {
        fail(path, `${FEEDBACK_KEYWORD} must be ${Object.keys(TYPED_TEXT_LENGTHS).join(' or ')}`);
      }
      if (isFreeText || ('readOnly' in schema && !this.feedbackIsResponse)) fail(path, `${FEEDBACK_KEYWORD} is request-only text; it takes no ${FREE_TEXT_KEYWORD} or readOnly`);
      // The brew question (ADR 0109), the sealed memory (ADR 0115) and the request's coach rating reason (ADR 0117)
      // have a pattern of their own.
      const patterned = marker === 'brew_question' || marker === 'brew_memory' || (marker === 'coach_rating_reason' && !this.feedbackIsResponse);
      for (const key of patterned ? ['enum', 'format'] : ['enum', 'pattern', 'format']) {
        if (key in schema) fail(path, `${FEEDBACK_KEYWORD} together with ${key} is not supported`);
      }
      if (typeof schema.maxLength !== 'number' || !lengths.includes(schema.maxLength)) {
        fail(path, `${marker} text needs maxLength ${lengths.join(' or ')}`);
      }
      let typedCode = 'z.string()';
      if (patterned) {
        const pattern = schema.pattern;
        if (typeof pattern !== 'string') fail(path, `${marker} text needs a pattern`);
        try {
          new RegExp(pattern, 'u');
        } catch {
          fail(path, `pattern ${pattern} is not a valid unicode regular expression`);
        }
        typedCode += `.regex(new RegExp(${literal(pattern)}, 'u'))`;
      }
      return this.lengths(path, schema, typedCode);
    }
    if (isFreeText) {
      if (!FREE_TEXT_SOURCES.has(schema[FREE_TEXT_KEYWORD])) fail(path, `${FREE_TEXT_KEYWORD} must be one of ${[...FREE_TEXT_SOURCES].join(', ')}`);
      if (schema.readOnly !== true) fail(path, 'response-only free text needs readOnly: true');
      // A coupon code (the operator's, ADR 0084, or Awin's, ADR 0121) and the sealed memory (ADR 0115) are the response-only texts with a pattern.
      const withPattern = ['operator', 'awin', 'sealed_memory'].includes(schema[FREE_TEXT_KEYWORD] as string);
      for (const key of withPattern ? ['enum', 'format'] : ['enum', 'pattern', 'format']) {
        if (key in schema) fail(path, `${FREE_TEXT_KEYWORD} together with ${key} is not supported`);
      }
      if (!('maxLength' in schema)) fail(path, 'response-only free text needs maxLength');
      let textCode = 'z.string()';
      if (withPattern && 'pattern' in schema) {
        const pattern = schema.pattern;
        if (typeof pattern !== 'string') fail(path, 'pattern must be a string');
        try {
          new RegExp(pattern, 'u');
        } catch {
          fail(path, `pattern ${pattern} is not a valid unicode regular expression`);
        }
        textCode += `.regex(new RegExp(${literal(pattern)}, 'u'))`;
      }
      return this.lengths(path, schema, textCode);
    }

    if ('enum' in schema) {
      const values = schema.enum;
      if (Object.keys(schema).some((key) => KEYWORDS_BY_TYPE.string?.has(key) && key !== 'type' && key !== 'enum')) {
        fail(path, 'enum together with other string keywords is not supported');
      }
      if (!Array.isArray(values) || values.length === 0) fail(path, 'enum must be a non-empty array');
      const seen = new Set<string>();
      for (const value of values) {
        if (typeof value !== 'string') fail(path, 'enum values must be strings');
        if (seen.has(value)) fail(path, `enum value "${value}" appears twice`);
        seen.add(value);
      }
      const items = [...seen].map(literal);
      const oneLine = `z.enum([${items.join(', ')}])`;
      if (oneLine.length <= 100) return oneLine;
      return `z.enum([\n${items.map((item) => `${indent}  ${item},`).join('\n')}\n${indent}])`;
    }

    if (!('pattern' in schema) && !('format' in schema)) {
      fail(path, 'a string needs enum, pattern or format (no free text)');
    }
    let code = 'z.string()';
    if ('pattern' in schema) {
      const pattern = schema.pattern;
      if (typeof pattern !== 'string') fail(path, 'pattern must be a string');
      try {
        new RegExp(pattern, 'u');
      } catch {
        fail(path, `pattern ${pattern} is not a valid unicode regular expression`);
      }
      code += `.regex(new RegExp(${literal(pattern)}, 'u'))`;
    }
    if ('format' in schema) {
      const format = schema.format;
      const check = typeof format === 'string' ? FORMAT_CHECKS[format] : undefined;
      if (!check) fail(path, `format ${String(format)} is not supported`);
      this.helpers.add(check.helper);
      code += `.refine(${check.helper}, { error: ${literal(check.message)} })`;
    }
    return this.lengths(path, schema, code);
  }

  /** minLength and maxLength in code points, as JSON Schema (and ajv) count them. */
  private lengths(path: string, schema: JsonObject, base: string): string {
    let code = base;
    if ('minLength' in schema) {
      const min = nonNegativeInteger(path, 'minLength', schema.minLength);
      this.helpers.add('codePointLength');
      code += `.refine((value) => codePointLength(value) >= ${String(min)}, { error: 'Too short' })`;
    }
    if ('maxLength' in schema) {
      const max = nonNegativeInteger(path, 'maxLength', schema.maxLength);
      this.helpers.add('codePointLength');
      code += `.refine((value) => codePointLength(value) <= ${String(max)}, { error: 'Too long' })`;
    }
    return code;
  }

  private numeric(path: string, schema: JsonObject, base: string): string {
    let code = base;
    if ('minimum' in schema) code += `.min(${numberLiteral(path, 'minimum', schema.minimum)})`;
    if ('maximum' in schema) code += `.max(${numberLiteral(path, 'maximum', schema.maximum)})`;
    if ('multipleOf' in schema) {
      const step = numberLiteral(path, 'multipleOf', schema.multipleOf);
      if (Number(step) <= 0) fail(path, 'multipleOf must be greater than 0');
      // Same rule as the contract lint (isDyadic in contracts/lib/openapi.mjs):
      // a step must be a multiple of 2^-20, so it is exact in binary.
      if (!Number.isInteger(Number(step) * 2 ** 20)) {
        fail(path, `multipleOf ${step} is not exact in binary floating point; use a scaled integer`);
      }
      // `%` on doubles is exact (IEEE 754 remainder), so with a dyadic step a
      // value passes only if it is an exact multiple. zod's own multipleOf
      // allows a relative tolerance and would accept near misses.
      code += `.refine((value) => value % ${step} === 0, { error: 'Not a multiple of ${step}' })`;
    }
    return code;
  }

  private object(path: string, schema: JsonObject, indent: string): string {
    if (schema.additionalProperties !== false) fail(path, 'objects need additionalProperties: false');
    const properties = schema.properties ?? {};
    if (!isObject(properties)) fail(path, 'properties must be an object');
    const names = Object.keys(properties);
    const defined = new Set(names);
    const required = new Set('required' in schema ? nameList(path, 'required', schema.required, defined) : []);

    const inner = `${indent}  `;
    const fields = names.map((name) => {
      if (!PROPERTY_NAME.test(name) && !EXTERNAL_PROPERTY_NAMES.has(name)) fail(path, `property name "${name}" is not snake_case`);
      const value = this.schema(`${path}.properties.${name}`, properties[name], inner);
      return `${inner}${name}: ${value}${required.has(name) ? '' : '.optional()'},`;
    });
    let code = fields.length === 0 ? 'z.strictObject({})' : `z.strictObject({\n${fields.join('\n')}\n${indent}})`;

    const checks: string[] = [];
    if ('dependentRequired' in schema) {
      const dependent = schema.dependentRequired;
      if (!isObject(dependent)) fail(path, 'dependentRequired must be an object');
      for (const [trigger, needs] of Object.entries(dependent)) {
        if (!defined.has(trigger)) fail(path, `dependentRequired names "${trigger}", which is not in properties`);
        for (const need of nameList(path, `dependentRequired.${trigger}`, needs, defined)) {
          checks.push(
            `${inner}if (isPresent(value, ${literal(trigger)}) && !isPresent(value, ${literal(need)})) {\n` +
              `${inner}  ctx.addIssue({ code: 'custom', message: ${literal(`${trigger} requires ${need}`)}, path: [${literal(need)}] });\n` +
              `${inner}}`,
          );
        }
      }
    }
    if ('not' in schema && isObject(schema.not) && 'required' in schema.not && 'properties' in schema.not) {
      // The one conditional form (ADR 0117): { required: [a], properties: { b: { enum: [v] } } }, a refused with b = v.
      const { required: names, properties: when, ...rest } = schema.not;
      const [entry, ...more] = isObject(when) ? Object.entries(when) : [];
      if (Object.keys(rest).length > 0 || !entry || more.length > 0 || !defined.has(entry[0]) || !isObject(entry[1])) fail(path, 'this form of not is not supported');
      const [key, condition] = entry;
      const values = condition.enum;
      if (Object.keys(condition).join() !== 'enum' || !Array.isArray(values) || values.length !== 1 || typeof values[0] !== 'string') fail(path, 'not.properties needs an enum of one string');
      const [refused, ...others] = nameList(path, 'not.required', names, defined);
      if (refused === undefined || others.length > 0) fail(path, 'not.required needs one name');
      checks.push(
        `${inner}if (isPresent(value, ${literal(refused)}) && value.${key} === ${literal(values[0])}) {\n` +
          `${inner}  ctx.addIssue({ code: 'custom', message: ${literal(`${refused} is not allowed with ${key} ${values[0]}`)}, path: [${literal(refused)}] });\n` +
          `${inner}}`,
      );
    } else if ('not' in schema) {
      const not = schema.not;
      // { required: [...] }, or several such pairs as { anyOf: [{ required }, { required }, ...] }
      // (ContributionInput, contract 0.23.0): each pair becomes one check.
      let pairs: { where: string; names: unknown }[];
      if (isObject(not) && Object.keys(not).length === 1 && 'required' in not) {
        pairs = [{ where: 'not.required', names: not.required }];
      } else if (isObject(not) && Object.keys(not).length === 1 && Array.isArray(not.anyOf) && not.anyOf.length >= 2) {
        pairs = not.anyOf.map((entry, i) => {
          if (!isObject(entry) || Object.keys(entry).length !== 1 || !('required' in entry)) {
            fail(path, 'not.anyOf entries are only supported as { required: [...] }');
          }
          return { where: `not.anyOf.${String(i)}.required`, names: entry.required };
        });
      } else {
        fail(path, 'not is only supported as { required: [...] } or { anyOf: [{ required: [...] }, ...] }');
      }
      for (const pair of pairs) {
        const together = nameList(path, pair.where, pair.names, defined);
        const condition = together.map((name) => `isPresent(value, ${literal(name)})`).join(' && ');
        checks.push(
          `${inner}if (${condition}) {\n` +
            `${inner}  ctx.addIssue({ code: 'custom', message: ${literal(`${together.join(', ')} exclude each other`)}, path: [] });\n` +
            `${inner}}`,
        );
      }
    }
    if (checks.length > 0) {
      this.helpers.add('isPresent');
      code += `.superRefine((value, ctx) => {\n${checks.join('\n')}\n${indent}})`;
    }
    return code;
  }

  private array(path: string, schema: JsonObject, indent: string): string {
    if (!('items' in schema)) fail(path, 'arrays need items');
    let code = `z.array(${this.schema(`${path}.items`, schema.items, indent)})`;
    if ('minItems' in schema) code += `.min(${String(nonNegativeInteger(path, 'minItems', schema.minItems))})`;
    if ('maxItems' in schema) code += `.max(${String(nonNegativeInteger(path, 'maxItems', schema.maxItems))})`;
    if ('uniqueItems' in schema) {
      if (typeof schema.uniqueItems !== 'boolean') fail(path, 'uniqueItems must be a boolean');
      if (schema.uniqueItems) {
        this.helpers.add('hasUniqueItems');
        code += `.refine(hasUniqueItems, { error: 'Items must be unique' })`;
      }
    }
    return code;
  }
}

/** Orders components so that every schema is declared after the ones it references. */
function topologicalOrder(names: readonly string[], dependencies: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const order: string[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (name: string, trail: readonly string[]): void => {
    const current = state.get(name);
    if (current === 'done') return;
    if (current === 'visiting') {
      fail(`components.schemas.${name}`, `reference cycle ${[...trail, name].join(' -> ')} is not supported`);
    }
    state.set(name, 'visiting');
    for (const dependency of dependencies.get(name) ?? []) visit(dependency, [...trail, name]);
    state.set(name, 'done');
    order.push(name);
  };
  for (const name of names) visit(name, []);
  return order;
}

/** Returns the TypeScript source of the generated contract module. */
export function generateContractSource(document: unknown, source = 'contracts/openapi.yaml', feedbackIsResponse = false): string {
  if (!isObject(document)) fail('document', 'must be an object');
  const components = document.components;
  if (!isObject(components)) fail('components', 'missing');
  const schemas = components.schemas;
  if (!isObject(schemas) || Object.keys(schemas).length === 0) fail('components.schemas', 'missing or empty');

  const names = Object.keys(schemas);
  for (const name of names) {
    if (!COMPONENT_NAME.test(name)) fail(`components.schemas.${name}`, 'name must be PascalCase');
  }
  const componentNames = new Set(names);
  const helpers = new Set<string>();
  const bodies = new Map<string, string>();
  const dependencies = new Map<string, ReadonlySet<string>>();
  for (const name of names) {
    const emitter = new Emitter(componentNames, feedbackIsResponse);
    bodies.set(name, emitter.schema(`components.schemas.${name}`, schemas[name], ''));
    dependencies.set(name, emitter.refs);
    for (const helper of emitter.helpers) helpers.add(helper);
  }

  const lines: string[] = [
    `// Generated by backend/scripts/generate-contract.ts from ${source}.`,
    '// Do not edit. Change the contract, then run `npm run generate` in backend/.',
    '',
    "import { z } from 'zod';",
  ];
  if (helpers.size > 0) {
    lines.push(`import { ${[...helpers].sort().join(', ')} } from '../contract/formats.ts';`);
  }
  const ordered = topologicalOrder(names, dependencies);
  for (const name of ordered) {
    lines.push('', `export const ${name}Schema = ${bodies.get(name) ?? ''};`, `export type ${name} = z.infer<typeof ${name}Schema>;`);
  }
  lines.push(
    '',
    `/** Every component schema of ${source}, by name. */`,
    'export const componentSchemas = {',
    ...names.map((name) => `  ${name}: ${name}Schema,`),
    '} as const;',
    '',
  );
  // A pattern that names control characters it refuses (the brew question, ADR 0109) trips this lint rule on purpose.
  if (lines.some((line) => line.includes('\\\\u0000'))) {
    lines.splice(2, 0, '/* eslint-disable no-control-regex -- a pattern names the control characters it refuses (ADR 0109) */');
  }
  return lines.join('\n');
}
