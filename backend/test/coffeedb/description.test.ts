// The cleaning of the roaster's description (M7-T116; ADR 0076). Every text
// here is made up.
import { describe, expect, it } from 'vitest';
import { DESCRIPTION_MAX_CODE_POINTS, cleanDescription } from '../../src/coffeedb/description.ts';
import { parseCoffee, parseCoffeeWithDescription } from '../../src/coffeedb/schemas.ts';
import { coffeeRecord } from './fixtures.ts';

const length = (text: string): number => Array.from(text).length;

describe('cleanDescription', () => {
  it.each<[string, string, string]>([
    ['plain text stays', 'A made-up coffee.', 'A made-up coffee.'],
    ['tags go, paragraphs stay', '<p>First <strong>part</strong>.</p>\n<p>Second<br/>line.</p>', 'First part.\n\nSecond\nline.'],
    ['list items are lines', '<ul><li>one</li><li>two</li></ul>', 'one\ntwo'],
    ['script and style go with their content', 'a<script type="x">alert("</p>")</script>b<STYLE>p{}</Style >c', 'a b c'],
    ['an unclosed script takes the rest', 'kept <script>alert(1)', 'kept'],
    ['an unclosed tag takes the rest', 'kept <img src=x onerror="alert(1)', 'kept'],
    ['a ">" in an attribute does not end the tag', '<a title="x>y" href=\'javascript:1\'>link</a>', 'link'],
    ['comments go', 'a<!-- <p>hidden</p> -->b <!-- open', 'ab'],
    ['entities are decoded', 'Caf&eacute; &amp; Kakao &#8211; &#x263A; f&uuml;r&nbsp;dich', 'Café & Kakao – ☺ für dich'],
    ['encoded markup is stripped after decoding', '&lt;script&gt;alert(1)&lt;/script&gt;ok &lt;b&gt;bold&lt;/b&gt;', 'ok bold'],
    ['entities are decoded once only', '&amp;lt;b&amp;gt; &amp;amp;', '&lt;b&gt; &amp;'],
    ['unknown and impossible entities', '&nosuch; &#1114112; &constructor; x', '&nosuch; &constructor; x'],
    ['a "<" that starts no tag is text', '1 < 2 and <3', '1 < 2 and <3'],
    ['pieces that join into a tag are stripped by the second pass', 'a <<b>em>b', 'a b'],
    ['control and bidirectional characters go', 'a\u0000b\u0007\u202ec\u2066d\u200be\ufeff\u{E0041}\uD800f', 'abcdef'],
    ['encoded control and bidirectional characters go', 'a&#0;b&#x202E;c&#xD800;d', 'abcd'],
    ['white space collapses, breaks are kept', '  a \t\u00a0 b \r\n c\r\n\r\n\r\n\r\nd\u2029e  ', 'a b\nc\n\nd\n\ne'],
  ])('%s', (_name, input, expected) => {
    expect(cleanDescription(input)).toBe(expected);
  });

  it.each(['<<b>script>alert(1)', '<<<i></i><b>b>img src=x>', '&lt;&lt;b&gt;&lt;i&gt;a&gt;x', '&#60;<x>&#60;<y>script>'])('no tag is left of %j', (input) => {
    expect(cleanDescription(input) ?? '').not.toMatch(/<[A-Za-z/!?]/);
  });

  it.each([undefined, null, 4, { de: 'x' }, ['x'], '', '   \n ', '<p></p>', '<script>x</script>', '&nbsp;&#x200B;'])('no description for %j', (input) => {
    expect(cleanDescription(input)).toBeUndefined();
  });

  it('a text of exactly the limit is not cut', () => {
    const text = 'x'.repeat(DESCRIPTION_MAX_CODE_POINTS);
    expect(cleanDescription(text)).toBe(text);
  });

  it('cuts at a word boundary, at most 2,000 code points with the ellipsis', () => {
    const cut = cleanDescription('word '.repeat(1000)) ?? '';
    expect(length(cut)).toBeLessThanOrEqual(DESCRIPTION_MAX_CODE_POINTS);
    expect(length(cut)).toBeGreaterThan(1990);
    expect(cut.endsWith('word…')).toBe(true);
  });

  it('keeps a word that ends exactly at the room', () => {
    const head = `${'a'.repeat(1000)} ${'b'.repeat(998)}`;
    expect(cleanDescription(`${head} tail`)).toBe(`${head}…`);
  });

  it('cuts a text without spaces between graphemes, counting code points', () => {
    expect(cleanDescription('x'.repeat(3000))).toBe(`${'x'.repeat(1999)}…`);
    const family = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}';
    const cut = cleanDescription(family.repeat(600)) ?? '';
    expect(length(cut)).toBeLessThanOrEqual(DESCRIPTION_MAX_CODE_POINTS);
    expect(cut).toBe(`${family.repeat(399)}…`);
  });

  it.each(['<a ', '<a x="', '<!--', '<script>', '</script', '<', '&', '&#', ' \n', '<p>'])('stays fast for a great many %j', (piece) => {
    const started = performance.now();
    const cleaned = cleanDescription(piece.repeat(200_000));
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(length(cleaned ?? '')).toBeLessThanOrEqual(DESCRIPTION_MAX_CODE_POINTS);
  });
});

describe('the description of a coffee record', () => {
  it('is read only by the reader that asks for it', () => {
    const record = coffeeRecord({ description: '<p>Made up.</p>' });
    expect(parseCoffee(record)).not.toHaveProperty('description');
    expect(parseCoffeeWithDescription(record)?.description).toBe('Made up.');
  });

  it('is null when there is none or it is no text, and never costs the coffee', () => {
    for (const description of [undefined, null, '', 17, { de: 'x' }]) {
      expect(parseCoffeeWithDescription(coffeeRecord({ description }))?.description).toBeNull();
    }
  });
});
