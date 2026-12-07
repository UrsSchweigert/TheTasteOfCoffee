// Our ids for CoffeeDB records (M7-T75): property tests over many made-up
// source identifiers, drawn from a seeded generator so a failure repeats.
import { describe, expect, it } from 'vitest';
import {
  InvalidCoffeeDbSourceIdError,
  catalogueCoffeeId,
  coffeeCoffeeDbUrl,
  coffeeDbId,
  countryCodeOfId,
  countryId,
  pictureId,
  roasterCoffeeDbUrl,
  roasterId,
} from '../../src/coffeedb/ids.ts';
import type { CoffeeDbRecordKind } from '../../src/coffeedb/ids.ts';
import { CoffeeDbUrlSchema, IdSchema } from '../../src/generated/contract.ts';

/** mulberry32: a small seeded generator, so every run draws the same values. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = generator(0xc0ffee);
const pick = (alphabet: string): string => alphabet.charAt(Math.floor(random() * alphabet.length));
const draw = (alphabet: string, length: number): string => Array.from({ length }, () => pick(alphabet)).join('');

const HEX = '0123456789abcdef';
const uuid = (): string => `${draw(HEX, 8)}-${draw(HEX, 4)}-4${draw(HEX, 3)}-${pick('89ab')}${draw(HEX, 3)}-${draw(HEX, 12)}`;
const slug = (): string => {
  const length = 1 + Math.floor(random() * 120);
  return draw('abcdefghijklmnopqrstuvwxyz0123456789-', length);
};
const code = (): string => draw('abcdefghijklmnopqrstuvwxyz', 2);

const RUNS = 2000;
const address = (): string => `https://${draw('abcdefghijklmnopqrstuvwxyz', 3 + Math.floor(random() * 10))}.example/${draw('abcdef0123456789', 1 + Math.floor(random() * 30))}.jpg`;
const SOURCE: Readonly<Record<CoffeeDbRecordKind, () => string>> = { country: code, roaster: slug, coffee: uuid, picture: address };
const KINDS: readonly CoffeeDbRecordKind[] = ['country', 'roaster', 'coffee', 'picture'];

describe('coffeeDbId', () => {
  it.each(KINDS)('%s: the same source id always gives the same Id, in the contract form', (kind) => {
    for (let run = 0; run < RUNS; run += 1) {
      const source = SOURCE[kind]();
      const first = coffeeDbId(kind, source);
      expect(coffeeDbId(kind, source)).toBe(first);
      expect(IdSchema.safeParse(first).success).toBe(true);
      // A well-formed ULID as well: the first symbol carries 3 bits only.
      expect(first.charAt(0)).toMatch(/^[0-7]$/);
    }
  });

  it.each(KINDS)('%s: different source ids give different Ids', (kind) => {
    const seen = new Map<string, string>();
    for (let run = 0; run < RUNS; run += 1) {
      const source = SOURCE[kind]();
      const id = coffeeDbId(kind, source);
      const before = seen.get(id);
      if (before !== undefined) expect(before).toBe(source);
      seen.set(id, source);
    }
  });

  it('the same identifier gives a different Id for each kind', () => {
    // A two-letter code is also a valid slug: the kinds must still part.
    for (let run = 0; run < RUNS; run += 1) {
      const shared = code();
      expect(coffeeDbId('country', shared)).not.toBe(coffeeDbId('roaster', shared));
    }
    const pairs = new Set(KINDS.flatMap((kind) => Array.from({ length: 200 }, () => `${kind}:${SOURCE[kind]()}`)));
    const ids = new Set([...pairs].map((pair) => {
      const colon = pair.indexOf(':');
      return coffeeDbId(pair.slice(0, colon) as CoffeeDbRecordKind, pair.slice(colon + 1));
    }));
    expect(ids.size).toBe(pairs.size);
  });

  it('the shorthands are the kinds', () => {
    const id = uuid();
    expect(catalogueCoffeeId(id)).toBe(coffeeDbId('coffee', id));
    expect(roasterId('example-roasters')).toBe(coffeeDbId('roaster', 'example-roasters'));
    expect(countryId('de')).toBe(coffeeDbId('country', 'de'));
  });

  it('is stable across releases (a changed derivation would orphan every kept record)', () => {
    expect(catalogueCoffeeId('00000000-0000-4000-8000-000000000001')).toMatchInlineSnapshot(`"7F05A94D800DP846KFY9JH4385"`);
    expect(roasterId('example-roasters')).toMatchInlineSnapshot(`"4P93K7CAGN1RQ6CXQ2BT2941GS"`);
    expect(countryId('de')).toMatchInlineSnapshot(`"43YXPN97FWM2KNFCZETP3WTPWR"`);
    // A picture's id is a function of its checked address only (M7-T93): the same address is the same picture on every release.
    expect(pictureId('https://images.example/coffee.jpg')).toMatchInlineSnapshot(`"34NBT3FNR2HK9J7ZN9Z7S446JG"`);
  });

  it('a picture id never carries the address, differs by address, and does not equal any other kind\'s id', () => {
    const a = pictureId('https://shop.example/a.jpg');
    const b = pictureId('https://shop.example/b.jpg');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    expect(a.toLowerCase()).not.toContain('shop');
  });

  it.each<[CoffeeDbRecordKind, string]>([
    ['country', 'DE'],
    ['country', 'deu'],
    ['country', ''],
    ['roaster', 'Example'],
    ['roaster', 'a/b'],
    ['roaster', 'r'.repeat(121)],
    ['coffee', '00000000-0000-4000-8000-00000000000G'],
    ['coffee', 'example-roasters'],
    ['picture', 'http://shop.example/a.jpg'],
    ['picture', 'https://user@shop.example/a.jpg'],
    ['picture', 'https://127.0.0.1/a.jpg'],
    ['picture', 'https://Shop.Example/a b.jpg'],
    ['picture', '00000000-0000-4000-8000-000000000001'],
  ])('refuses %s %j without echoing it', (kind, source) => {
    let caught: unknown;
    try {
      coffeeDbId(kind, source);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(InvalidCoffeeDbSourceIdError);
    if (source !== '') expect((caught as Error).message).not.toContain(source);
  });
});

describe('the way back for countries', () => {
  it('every two-letter code comes back from its id', () => {
    for (const first of 'abcdefghijklmnopqrstuvwxyz') {
      for (const second of 'abcdefghijklmnopqrstuvwxyz') {
        expect(countryCodeOfId(countryId(`${first}${second}`))).toBe(`${first}${second}`);
      }
    }
  });

  it('no other id is a country', () => {
    expect(countryCodeOfId(roasterId('de'))).toBeUndefined();
    expect(countryCodeOfId(catalogueCoffeeId(uuid()))).toBeUndefined();
    expect(countryCodeOfId('01ARZ3NDEKTSV4RRFFQ69G5FAV')).toBeUndefined();
    expect(countryCodeOfId('de')).toBeUndefined();
  });
});

describe('coffeedb_url', () => {
  it('is built by the server and matches the contract pattern', () => {
    for (let run = 0; run < RUNS; run += 1) {
      const roaster = slug();
      const coffee = uuid();
      expect(roasterCoffeeDbUrl(roaster)).toBe(`https://coffeedb.pro/roasters/${roaster}`);
      expect(coffeeCoffeeDbUrl(coffee)).toBe(`https://coffeedb.pro/coffees/${coffee}`);
      expect(CoffeeDbUrlSchema.safeParse(roasterCoffeeDbUrl(roaster)).success).toBe(true);
      expect(CoffeeDbUrlSchema.safeParse(coffeeCoffeeDbUrl(coffee)).success).toBe(true);
    }
  });

  it.each([
    ['a roaster slug with a path', () => roasterCoffeeDbUrl('a/../b')],
    ['a coffee id that is no UUID', () => coffeeCoffeeDbUrl('../roasters/x')],
  ])('refuses %s', (_name, build) => {
    expect(build).toThrow(InvalidCoffeeDbSourceIdError);
  });
});
