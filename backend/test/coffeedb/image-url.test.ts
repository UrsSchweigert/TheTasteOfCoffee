// Which picture addresses of CoffeeDB are kept at all (M7-T93; ADR 0072): an
// https address of a host name, short, with nothing in it that could carry a
// credential or break a line. Everything else is "no picture", never an error.
import { describe, expect, it } from 'vitest';
import { IMAGE_URL_MAX_LENGTH, parseCoffee, parseImageUrl } from '../../src/coffeedb/schemas.ts';
import { coffeeRecord } from './fixtures.ts';

describe('parseImageUrl', () => {
  it.each([
    ['https://images.example/coffee.jpg', 'https://images.example/coffee.jpg'],
    ['https://cdn.example/a/b/c.webp?v=3&width=800', 'https://cdn.example/a/b/c.webp?v=3&width=800'],
    ['https://sub.domain.example/a%20b.png', 'https://sub.domain.example/a%20b.png'],
    ['HTTPS://Images.Example/Coffee.jpg', 'https://images.example/Coffee.jpg'],
    ['https://images.example', 'https://images.example/'],
    ['https://images.example:443/a.jpg', 'https://images.example/a.jpg'],
  ])('keeps %s as %s', (value, kept) => {
    expect(parseImageUrl(value)).toBe(kept);
  });

  it('keeps the normalised form, and that form is its own fixed point', () => {
    for (const value of ['HTTPS://Images.Example/x', 'https://images.example:443/x']) {
      const kept = parseImageUrl(value);
      expect(parseImageUrl(kept)).toBe(kept);
    }
  });

  it.each([
    [undefined],
    [null],
    [''],
    ['http://images.example/a.jpg'],
    ['//images.example/a.jpg'],
    ['images.example/a.jpg'],
    ['ftp://images.example/a.jpg'],
    ['file:///etc/passwd'],
    ['data:image/png;base64,AAAA'],
    ['javascript:alert(1)'],
    ['https://user@images.example/a.jpg'],
    ['https://user:pass@images.example/a.jpg'],
    ['https://images.example:8443/a.jpg'],
    ['https://images.example/a.jpg#fragment'],
    ['https://images.example/a.jpg#'],
    ['https://images.example/a b.jpg'],
    ['https://images.example/a\tb.jpg'],
    ['https://images.example/a\nb.jpg'],
    ['https://images.example/a\u0000.jpg'],
    ['https://images.example/a\u007f.jpg'],
    [' https://images.example/a.jpg'],
    ['https://images.example/a.jpg '],
    ['https://127.0.0.1/a.jpg'],
    ['https://10.1.2.3/a.jpg'],
    ['https://169.254.169.254/latest/meta-data/'],
    ['https://2130706433/a.jpg'],
    ['https://0x7f.1/a.jpg'],
    ['https://[::1]/a.jpg'],
    ['https://[2606:4700:4700::1111]/a.jpg'],
    ['https:///a.jpg#x'],
    [`https://images.example/${'a'.repeat(IMAGE_URL_MAX_LENGTH)}`],
  ])('drops %j', (value) => {
    expect(parseImageUrl(value)).toBeUndefined();
  });

  it('the length limit is exact', () => {
    const base = 'https://images.example/';
    expect(parseImageUrl(`${base}${'a'.repeat(IMAGE_URL_MAX_LENGTH - base.length)}`)).toBeDefined();
    expect(parseImageUrl(`${base}${'a'.repeat(IMAGE_URL_MAX_LENGTH - base.length + 1)}`)).toBeUndefined();
  });
});

describe('a coffee record', () => {
  it('keeps a usable address and drops an unusable one, without failing the coffee', () => {
    expect(parseCoffee(coffeeRecord())?.imageUrl).toBe('https://images.example/coffee.jpg');
    for (const image_url of [null, 'http://images.example/a.jpg', 'https://user@images.example/a.jpg', 12, undefined]) {
      const coffee = parseCoffee(coffeeRecord({ image_url: typeof image_url === 'number' ? undefined : image_url }));
      expect(coffee).toBeDefined();
      expect(coffee?.imageUrl).toBeUndefined();
    }
  });

  it('never reads the roaster logo or any other field of the record for a picture', () => {
    const coffee = parseCoffee(coffeeRecord({ image_url: null, logo_image_url: 'https://images.example/logo.png' }));
    expect(coffee?.imageUrl).toBeUndefined();
    expect(JSON.stringify(coffee)).not.toContain('logo');
  });
});
