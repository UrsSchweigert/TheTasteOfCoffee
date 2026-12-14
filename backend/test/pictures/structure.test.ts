// Structural tests of the pictures (M7-T93), checked on the source text: the
// picture address stays inside the few modules that must hold it, nothing in
// the pictures code logs, and only the fetcher opens outbound connections.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => join(SRC, name))
  .sort();
const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
const code = (file: string): string =>
  readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

describe('the picture address', () => {
  it('is named only where it is parsed, kept, looked up and fetched; never in the API layer or a handler', () => {
    // Open Food Facts has its own image address (ADR 0011); this is CoffeeDB's.
    const named = files.filter((file) => !/open-?food-?facts/.test(rel(file)) && /\bimageUrl\b|\bimage_url\b/.test(code(file))).map(rel);
    expect(named).toEqual(['coffeedb/client.ts', 'coffeedb/ids.ts', 'coffeedb/lookup.ts', 'coffeedb/schemas.ts', 'pictures/service.ts', 'repository/coffeedb-store-core.ts', 'repository/coffeedb-store-pictures.ts', 'repository/coffeedb-store-refs.ts', 'repository/coffeedb-store-schemas.ts', 'repository/coffeedb-store-types.ts']);
  });

  it('the API layer builds `image_id` from the lookup\'s id only', () => {
    const api = files.filter((file) => (rel(file).startsWith('api/') || rel(file).startsWith('handlers/')) && !/open-?food-?facts/.test(rel(file)));
    for (const file of api) expect(code(file)).not.toMatch(/\bimageUrl\b|\bparseImageUrl\b/);
  });
});

describe('the pictures code', () => {
  const pictures = files.filter((file) => rel(file).startsWith('pictures/') || rel(file) === 'api/catalogue-pictures.ts');

  it('logs nothing (the router\'s one line carries fixed words only)', () => {
    for (const file of pictures) expect(code(file)).not.toMatch(/console\.|\blog\(|logger/);
  });

  it('only the fetcher opens a connection or resolves a name', () => {
    const users = files.filter((file) => /from 'node:(?:https?|dns(?:\/promises)?|net|tls)'|(?<![.\w])fetch\(/.test(code(file))).map(rel);
    // coffeedb/client.ts and openfoodfacts use the global fetch to their own fixed hosts; the pictures code never does.
    expect(users.filter((file) => file.startsWith('pictures/') || file.startsWith('api/'))).toEqual(['pictures/address.ts', 'pictures/fetcher.ts']);
  });

  it('never follows a redirect by itself and never trusts a content type', () => {
    const fetcher = code(files.find((file) => rel(file) === 'pictures/fetcher.ts') ?? '');
    expect(fetcher).not.toMatch(/follow|content-type|contentType/i);
    expect(fetcher).toContain('MAX_REDIRECTS');
  });

  it('only the picture store reads or writes the pictures bucket', () => {
    const users = files.filter((file) => /PICTURES_BUCKET|picturesBucket/.test(code(file))).map(rel);
    expect(users).toEqual(['api/config.ts', 'handlers/api.ts', 'pictures/store.ts']);
    const s3 = files.filter((file) => rel(file).startsWith('pictures/') && code(file).includes('@aws-sdk/client-s3')).map(rel);
    expect(s3).toEqual(['pictures/store.ts']);
  });
});
