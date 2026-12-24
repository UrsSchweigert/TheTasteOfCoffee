import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CsvExportGenerationError, generateExportSource } from '../scripts/codegen/csv-export.ts';
import { GENERATED_ADMIN_FILE, GENERATED_EXPORT_FILE, GENERATED_FILE, OPENAPI_FILE, generateAdminFromContract, generateExportFromContract, generateFromContract, parseOpenApi } from '../scripts/codegen/paths.ts';
import { ContractGenerationError, generateContractSource } from '../scripts/codegen/zod-from-openapi.ts';
import { componentSchemas } from '../src/generated/contract.ts';

function documentWith(schemas: Record<string, unknown>): unknown {
  return { components: { schemas } };
}

function generate(schemas: Record<string, unknown>): string {
  return generateContractSource(documentWith(schemas));
}

describe('no drift', () => {
  it('src/generated/contract.ts is what the generator makes from contracts/openapi.yaml', () => {
    const committed = readFileSync(GENERATED_FILE, 'utf8').replace(/\r\n/g, '\n');
    expect(committed === generateFromContract(), 'run `npm run generate` and commit the result').toBe(true);
  });

  it('src/generated/admin.ts is what the generator makes from contracts/admin.openapi.yaml (M4-T36)', () => {
    const committed = readFileSync(GENERATED_ADMIN_FILE, 'utf8').replace(/\r\n/g, '\n');
    expect(committed === generateAdminFromContract(), 'run `npm run generate` and commit the result').toBe(true);
  });

  it('allows the feedback marker with readOnly only for the admin document, where the message is a response field', () => {
    const message = { A: { type: 'string', minLength: 1, maxLength: 1000, readOnly: true, 'x-free-text': 'feedback' } };
    expect(() => generateContractSource(documentWith(message))).toThrow(/readOnly/);
    expect(() => generateContractSource(documentWith(message), 'contracts/admin.openapi.yaml', true)).not.toThrow();
  });

  it('exports a schema for every component schema, in contract order', () => {
    const document = parseOpenApi(readFileSync(OPENAPI_FILE, 'utf8')) as { components: { schemas: Record<string, unknown> } };
    expect(Object.keys(componentSchemas)).toEqual(Object.keys(document.components.schemas));
  });
});

describe('generator', () => {
  it('declares a referenced schema before the schema that uses it', () => {
    const source = generate({
      Outer: { type: 'object', additionalProperties: false, properties: { inner: { $ref: '#/components/schemas/Inner' } } },
      Inner: { type: 'string', enum: ['a'] },
    });
    expect(source.indexOf('export const InnerSchema')).toBeLessThan(source.indexOf('export const OuterSchema'));
  });

  it('accepts dyadic steps down to 2^-20', () => {
    for (const multipleOf of [1, 0.5, 0.25, 0.75, 2 ** -20]) {
      expect(() => generate({ A: { type: 'number', minimum: 0, maximum: 1, multipleOf } })).not.toThrow();
    }
  });

  it('emits response-only free text as a string bounded in code points, only with the marker', () => {
    const source = generate({
      A: { type: 'string', minLength: 1, maxLength: 150, readOnly: true, 'x-free-text-from': 'open_food_facts' },
    });
    expect(source).toContain(
      "export const ASchema = z.string().refine((value) => codePointLength(value) >= 1, { error: 'Too short' })" +
        ".refine((value) => codePointLength(value) <= 150, { error: 'Too long' });",
    );
  });

  it('emits the request-only feedback message as a string bounded in code points, only with the marker and maxLength 1000', () => {
    const source = generate({ A: { type: 'string', minLength: 1, maxLength: 1000, 'x-free-text': 'feedback' } });
    expect(source).toContain(
      "export const ASchema = z.string().refine((value) => codePointLength(value) >= 1, { error: 'Too short' })" +
        ".refine((value) => codePointLength(value) <= 1000, { error: 'Too long' });",
    );
  });

  it('emits the request-only curated name and maker (ADR 0069) like the feedback message, only with maxLength 80 or 60', () => {
    for (const maxLength of [80, 60]) {
      const source = generate({ A: { type: 'string', minLength: 1, maxLength, 'x-free-text': 'curated' } });
      expect(source).toContain(`.refine((value) => codePointLength(value) <= ${String(maxLength)}, { error: 'Too long' });`);
    }
    expect(() => generate({ A: { type: 'string', minLength: 1, maxLength: 1000, 'x-free-text': 'curated' } })).toThrow(/curated text needs maxLength 80 or 60/);
    expect(() => generate({ A: { type: 'string', minLength: 1, maxLength: 80, 'x-free-text': 'feedback' } })).toThrow(/feedback text needs maxLength 1000/);
    expect(() => generate({ A: { type: 'string', minLength: 1, maxLength: 80, readOnly: true, 'x-free-text': 'curated' } })).toThrow(/readOnly is only supported/);
    // The published text is response-only text of the source curated.
    expect(() => generate({ A: { type: 'string', minLength: 1, maxLength: 80, readOnly: true, 'x-free-text-from': 'curated' } })).not.toThrow();
    expect(() => generate({ A: { type: 'string', minLength: 1, maxLength: 80, readOnly: true, 'x-free-text-from': 'contributor' } })).toThrow(/must be one of/);
  });

  it('emits one check per excluded pair of not: { anyOf: [{ required }, ...] } (ContributionInput, ADR 0069)', () => {
    const source = generate({
      A: {
        type: 'object',
        additionalProperties: false,
        properties: { a: { type: 'boolean' }, b: { type: 'boolean' }, c: { type: 'boolean' }, d: { type: 'boolean' } },
        not: { anyOf: [{ required: ['a', 'b'] }, { required: ['c', 'd'] }] },
      },
    });
    expect(source).toContain("message: 'a, b exclude each other'");
    expect(source).toContain("message: 'c, d exclude each other'");
    expect(() => generate({ A: { type: 'object', additionalProperties: false, properties: { a: { type: 'boolean' } }, not: { anyOf: [{ required: ['a'] }] } } })).toThrow(/not is only supported/);
    expect(() => generate({ A: { type: 'object', additionalProperties: false, properties: { a: { type: 'boolean' } }, not: { anyOf: [{ required: ['a'] }, { properties: {} }] } } })).toThrow(/anyOf entries are only supported/);
    // The generated submission schema refuses both of either pair.
    const base = { vocabulary_version: 6, bean_id: '01JDQ6Y8Z5W4V3T2S1R0P9N8M1', attributes: {} };
    expect(componentSchemas.ContributionInput.safeParse({ ...base, maker: 'Example Roastery' }).success).toBe(true);
    expect(componentSchemas.ContributionInput.safeParse({ ...base, maker_id: '01JDQ6Y8Z5W4V3T2S1R0P9N8M2' }).success).toBe(true);
    expect(componentSchemas.ContributionInput.safeParse({ ...base, maker: 'Example Roastery', maker_id: '01JDQ6Y8Z5W4V3T2S1R0P9N8M2' }).success).toBe(false);
    expect(componentSchemas.ContributionInput.safeParse({ ...base, barcode: '4006381333931' }).success).toBe(false);
  });

  it('turns the one conditional not (ADR 0117) into a check, and fails on a wider one', () => {
    const rating = (when: unknown) => ({
      A: {
        type: 'object', additionalProperties: false,
        properties: { a: { type: 'boolean' }, b: { type: 'string', enum: ['x', 'y'] } },
        not: { required: ['a'], properties: when },
      },
    });
    expect(generate(rating({ b: { enum: ['x'] } }))).toContain("message: 'a is not allowed with b x'");
    expect(() => generate(rating({ b: { enum: ['x', 'y'] } }))).toThrow(/enum of one string/);
    const base = { vocabulary_version: 7, surface: 'shop', rating: 'not_helpful' };
    expect(componentSchemas.CoachRatingRequest.safeParse({ ...base, reason: 'x'.repeat(300) }).success).toBe(true);
    expect(componentSchemas.CoachRatingRequest.safeParse({ ...base, reason: 'x'.repeat(301) }).success).toBe(false);
    expect(componentSchemas.CoachRatingRequest.safeParse({ ...base, reason: '' }).success).toBe(false);
    expect(componentSchemas.CoachRatingRequest.safeParse({ ...base, reason: 'a\tb' }).success).toBe(false);
    expect(componentSchemas.CoachRatingRequest.safeParse({ ...base, rating: 'helpful' }).success).toBe(true);
    expect(componentSchemas.CoachRatingRequest.safeParse({ ...base, rating: 'helpful', reason: 'x' }).success).toBe(false);
  });

  it.each([
    ['another marker value', { type: 'string', maxLength: 1000, 'x-free-text': 'note' }, /must be feedback/],
    ['another length', { type: 'string', maxLength: 5000, 'x-free-text': 'feedback' }, /needs maxLength 1000/],
    ['no length', { type: 'string', 'x-free-text': 'feedback' }, /needs maxLength 1000/],
    ['a pattern', { type: 'string', maxLength: 1000, pattern: '^a$', 'x-free-text': 'feedback' }, /together with pattern/],
    ['readOnly', { type: 'string', maxLength: 1000, readOnly: true, 'x-free-text': 'feedback' }, /readOnly is only supported/],
    ['the other marker', { type: 'string', maxLength: 1000, 'x-free-text-from': 'open_food_facts', 'x-free-text': 'feedback' }, /request-only/],
    ['a number', { type: 'integer', minimum: 0, maximum: 1, 'x-free-text': 'feedback' }, /keyword "x-free-text" is not supported on type integer/],
  ])('rejects the feedback marker with %s', (_name, schema, message) => {
    expect(() => generate({ A: schema })).toThrow(message);
  });

  it('is deterministic', () => {
    expect(generateFromContract()).toBe(generateFromContract());
  });

  it('accepts `default: false` on a boolean as documentation only: the property stays optional and has no zod default', () => {
    const source = generate({ A: { type: 'object', additionalProperties: false, properties: { flag: { type: 'boolean', default: false } } } });
    expect(source).toContain('flag: z.boolean().optional()');
    expect(source).not.toContain('default');
  });

  it.each([true, 0, 'false', null])('rejects a boolean default of %j', (value) => {
    expect(() => generate({ A: { type: 'boolean', default: value } })).toThrow(/keyword "default"/);
  });

  it('rejects `default: false` on other types', () => {
    expect(() => generate({ A: { type: 'integer', minimum: 0, maximum: 1, default: false } })).toThrow(/keyword "default"/);
  });

  const plainString = { type: 'string', enum: ['a'] };
  const rejected: [string, Record<string, unknown>, RegExp][] = [
    ['allOf', { A: { allOf: [plainString] } }, /exactly one `type`/],
    ['oneOf', { A: { oneOf: [plainString] } }, /exactly one `type`/],
    ['anyOf', { A: { type: 'string', anyOf: [plainString] } }, /keyword "anyOf"/],
    ['const', { A: { type: 'string', const: 'a' } }, /keyword "const"/],
    ['default', { A: { type: 'integer', minimum: 1, maximum: 2, default: 1 } }, /keyword "default"/],
    ['exclusiveMinimum', { A: { type: 'number', exclusiveMinimum: 0 } }, /keyword "exclusiveMinimum"/],
    ['an unknown x- tag', { A: { type: 'string', enum: ['a'], 'x-vocabulary-typo': 'methods' } }, /keyword "x-vocabulary-typo"/],
    ['a misspelt keyword', { A: { type: 'string', patern: '^a$' } }, /keyword "patern"/],
    ['a type list', { A: { type: ['string', 'null'] } }, /exactly one `type`/],
    ['type null', { A: { type: 'null' } }, /type "null" is not supported/],
    ['a free-text string', { A: { type: 'string' } }, /enum, pattern or format/],
    ['a string with only a length', { A: { type: 'string', maxLength: 10 } }, /enum, pattern or format/],
    ['an unknown format', { A: { type: 'string', format: 'email' } }, /format email/],
    ['a bounded string without the free-text marker', { A: { type: 'string', maxLength: 10, readOnly: true } }, /readOnly is only supported/],
    [
      'free text without maxLength',
      { A: { type: 'string', readOnly: true, 'x-free-text-from': 'open_food_facts' } },
      /needs maxLength/,
    ],
    [
      'free text without readOnly',
      { A: { type: 'string', maxLength: 10, 'x-free-text-from': 'open_food_facts' } },
      /needs readOnly: true/,
    ],
    [
      'free text from another source',
      { A: { type: 'string', maxLength: 10, readOnly: true, 'x-free-text-from': 'user' } },
      /must be one of open_food_facts, coffeedb/,
    ],
    [
      'free text with a pattern',
      { A: { type: 'string', pattern: '^a$', maxLength: 10, readOnly: true, 'x-free-text-from': 'open_food_facts' } },
      /together with pattern/,
    ],
    [
      'the free-text marker on a number',
      { A: { type: 'integer', minimum: 0, maximum: 1, 'x-free-text-from': 'open_food_facts' } },
      /keyword "x-free-text-from" is not supported on type integer/,
    ],
    ['an invalid pattern', { A: { type: 'string', pattern: '^[a$' } }, /not a valid unicode regular expression/],
    ['a non-string enum', { A: { type: 'string', enum: [1] } }, /enum values must be strings/],
    ['an empty enum', { A: { type: 'string', enum: [] } }, /non-empty/],
    ['a duplicate enum value', { A: { type: 'string', enum: ['a', 'a'] } }, /appears twice/],
    ['enum with pattern', { A: { type: 'string', enum: ['a'], pattern: '^a$' } }, /enum together with/],
    ['a non-numeric bound', { A: { type: 'integer', minimum: '1' } }, /minimum must be a finite number/],
    ['multipleOf 0', { A: { type: 'number', multipleOf: 0 } }, /greater than 0/],
    ['a non-dyadic multipleOf (0.1)', { A: { type: 'number', minimum: 0, maximum: 1, multipleOf: 0.1 } }, /not exact in binary/],
    ['a non-dyadic multipleOf (2^-21)', { A: { type: 'number', minimum: 0, maximum: 1, multipleOf: 2 ** -21 } }, /not exact in binary/],
    ['an open object', { A: { type: 'object', properties: {} } }, /additionalProperties: false/],
    ['additionalProperties as a schema', { A: { type: 'object', additionalProperties: plainString } }, /additionalProperties: false/],
    ['patternProperties', { A: { type: 'object', additionalProperties: false, patternProperties: {} } }, /patternProperties/],
    [
      'required naming an undefined property',
      { A: { type: 'object', additionalProperties: false, properties: {}, required: ['b'] } },
      /not in properties/,
    ],
    [
      'dependentRequired naming an undefined property',
      { A: { type: 'object', additionalProperties: false, properties: { a: plainString }, dependentRequired: { a: ['b'] } } },
      /not in properties/,
    ],
    [
      'a not other than required',
      { A: { type: 'object', additionalProperties: false, properties: { a: plainString }, not: { properties: {} } } },
      /not is only supported/,
    ],
    ['an array without items', { A: { type: 'array', maxItems: 1 } }, /arrays need items/],
    ['prefixItems', { A: { type: 'array', items: plainString, prefixItems: [] } }, /keyword "prefixItems"/],
    ['contains', { A: { type: 'array', items: plainString, contains: plainString } }, /keyword "contains"/],
    ['a $ref with a sibling', { A: { $ref: '#/components/schemas/B', maxItems: 1 }, B: plainString }, /sibling keyword "maxItems"/],
    ['a non-local $ref', { A: { $ref: 'other.yaml#/A' } }, /\$ref must start with/],
    ['a dangling $ref', { A: { $ref: '#/components/schemas/Missing' } }, /does not exist/],
    [
      'a reference cycle',
      {
        A: { type: 'object', additionalProperties: false, properties: { b: { $ref: '#/components/schemas/B' } } },
        B: { type: 'object', additionalProperties: false, properties: { a: { $ref: '#/components/schemas/A' } } },
      },
      /reference cycle/,
    ],
    ['a non-PascalCase component name', { my_schema: plainString }, /PascalCase/],
    [
      'a non-snake_case property name',
      { A: { type: 'object', additionalProperties: false, properties: { __proto__x: plainString } } },
      /not snake_case/,
    ],
    [
      'a camelCase property name other than Apple\'s signedPayload',
      { A: { type: 'object', additionalProperties: false, properties: { signedTransaction: plainString } } },
      /not snake_case/,
    ],
  ];

  it.each(rejected)('fails loudly on %s', (_name, schemas, message) => {
    expect(() => generate(schemas)).toThrow(ContractGenerationError);
    expect(() => generate(schemas)).toThrow(message);
  });

  it('fails on a document without component schemas', () => {
    expect(() => generateContractSource({})).toThrow(ContractGenerationError);
    expect(() => generateContractSource(documentWith({}))).toThrow(ContractGenerationError);
  });
});

describe('CSV export header (M1-T6)', () => {
  const media = (extra: Record<string, unknown>): unknown => ({
    paths: { '/export': { get: { responses: { '200': { content: { 'text/csv': { schema: { type: 'string' }, ...extra } } } } } } },
  });

  it('src/generated/export.ts is what the generator makes from contracts/openapi.yaml', () => {
    const committed = readFileSync(GENERATED_EXPORT_FILE, 'utf8').replace(/\r\n/g, '\n');
    expect(committed === generateExportFromContract(), 'run `npm run generate` and commit the result').toBe(true);
  });

  it('emits both lists in contract order', () => {
    const source = generateExportSource(media({ 'x-csv-columns': ['item_type', 'b', 'a'], 'x-csv-item-types': ['z', 'y'] }));
    expect(source).toContain("export const EXPORT_CSV_COLUMNS = [\n  'item_type',\n  'b',\n  'a',\n] as const;");
    expect(source).toContain("export const EXPORT_CSV_ITEM_TYPES = [\n  'z',\n  'y',\n] as const;");
  });

  it.each([
    ['no export route', {}],
    ['no columns', media({ 'x-csv-item-types': ['a'] })],
    ['no item types', media({ 'x-csv-columns': ['item_type'] })],
    ['empty columns', media({ 'x-csv-columns': [], 'x-csv-item-types': ['a'] })],
    ['a repeated column', media({ 'x-csv-columns': ['item_type', 'a', 'a'], 'x-csv-item-types': ['a'] })],
    ['a column that is not snake_case', media({ 'x-csv-columns': ['item_type', "a'];"], 'x-csv-item-types': ['a'] })],
    ['a first column other than item_type', media({ 'x-csv-columns': ['a', 'item_type'], 'x-csv-item-types': ['a'] })],
    ['a non-string item type', media({ 'x-csv-columns': ['item_type'], 'x-csv-item-types': [1] })],
  ])('fails on %s', (_name, document) => {
    expect(() => generateExportSource(document)).toThrow(CsvExportGenerationError);
  });
});
