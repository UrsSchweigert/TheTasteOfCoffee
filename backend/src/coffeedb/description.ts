// The roaster's description of a CoffeeDB coffee (M7-T116; ADR 0076;
// contracts/openapi.yaml, CatalogueCoffeeDetail.roaster_description). It is
// untrusted third-party text, often HTML. It is turned into plain text with
// line breaks before it is cached, and it is never logged.
//
// What `cleanDescription` does, in order:
// 1. Anything but a string is absent. Only the first MAX_INPUT_LENGTH
//    characters are looked at.
// 2. Markup is stripped: tags and comments are removed, the elements that hold
//    code or no text (script, style and the others of DROPPED) go with their
//    content, and block tags and <br> become line breaks. A tag, comment or
//    element that never ends takes the rest of the text with it. A "<" that
//    starts no tag ("< 3", "<<") is text.
// 3. Entities are decoded once, and the result is stripped again, so encoded
//    markup does not survive as markup.
// 4. Control characters (but line breaks), the invisible format characters,
//    the bidirectional marks and overrides and lone surrogates are removed,
//    and so is any "<" that still stands before what could be a tag name.
// 5. NFC; runs of white space become one space, runs of empty lines one empty
//    line (paragraph breaks are kept), and the ends are trimmed.
// 6. Longer than MAX_CODE_POINTS: cut at a word boundary, with an ellipsis,
//    to at most MAX_CODE_POINTS code points including it.
// 7. Empty is absent.
//
// Every step is a single pass, so hostile input costs no more than other input.

/** maxLength of CatalogueCoffeeDetail.roaster_description, in code points. */
export const DESCRIPTION_MAX_CODE_POINTS = 2_000;
/** What is looked at of the source's text; far more than what is kept, markup included. */
export const MAX_INPUT_LENGTH = 50_000;
const ELLIPSIS = '…';

const DROPPED = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'object', 'svg', 'head', 'title', 'textarea']);
const PARAGRAPH = new Set(['p', 'div', 'section', 'article', 'ul', 'ol', 'table', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr']);
const LINE = new Set(['br', 'li', 'tr', 'dt', 'dd']);

/** Where the tag that starts at `from` ends (the index after its ">"), or undefined if it never ends. A ">" inside a quoted attribute value does not end it. */
function tagEnd(text: string, from: number): number | undefined {
  let afterEquals = false;
  for (let at = from + 1; at < text.length; at += 1) {
    const char = text[at] ?? '';
    if (char === '>') return at + 1;
    if (afterEquals && (char === '"' || char === "'")) {
      const close = text.indexOf(char, at + 1);
      if (close === -1) return undefined;
      at = close;
      afterEquals = false;
    } else if (char === '=') {
      afterEquals = true;
    } else if (!/\s/.test(char)) {
      afterEquals = false;
    }
  }
  return undefined;
}

function stripMarkup(text: string): string {
  const name = /[A-Za-z][A-Za-z0-9-]*/y;
  let result = '';
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf('<', at);
    if (open === -1) return result + text.slice(at);
    result += text.slice(at, open);
    if (text.startsWith('<!--', open)) {
      const close = text.indexOf('-->', open + 4);
      if (close === -1) return result;
      at = close + 3;
      continue;
    }
    if (!/^<[A-Za-z/!?]/.test(text.slice(open, open + 2))) {
      result += '<';
      at = open + 1;
      continue;
    }
    const end = tagEnd(text, open);
    if (end === undefined) return result;
    const closing = text[open + 1] === '/';
    name.lastIndex = open + (closing ? 2 : 1);
    const tag = name.exec(text)?.[0].toLowerCase() ?? '';
    at = end;
    if (!closing && DROPPED.has(tag)) {
      const closer = new RegExp(`</${tag}(?![A-Za-z0-9-])`, 'gi');
      closer.lastIndex = end;
      const found = closer.exec(text);
      const after = found === null ? undefined : tagEnd(text, found.index);
      if (after === undefined) return result;
      at = after;
    }
    if (PARAGRAPH.has(tag)) result += '\n\n';
    else if (LINE.has(tag) && !closing) result += '\n';
    else if (DROPPED.has(tag) || tag === 'td' || tag === 'th') result += ' ';
  }
  return result;
}

const NAMED: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '',
  auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß',
  aacute: 'á', agrave: 'à', acirc: 'â', atilde: 'ã', aring: 'å', ccedil: 'ç',
  eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', Eacute: 'É',
  iacute: 'í', igrave: 'ì', icirc: 'î', iuml: 'ï', ntilde: 'ñ',
  oacute: 'ó', ograve: 'ò', ocirc: 'ô', otilde: 'õ', oslash: 'ø',
  uacute: 'ú', ugrave: 'ù', ucirc: 'û',
  ndash: '–', mdash: '—', hellip: ELLIPSIS, lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  laquo: '«', raquo: '»', euro: '€', deg: '°', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', times: '×',
};

/** One pass: what a decoded entity spells is not decoded again. An unknown name stays as written. */
function decodeEntities(text: string): string {
  return text.replace(/&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return Object.hasOwn(NAMED, body) ? (NAMED[body] ?? whole) : whole;
  });
}

const LINE_BREAKS = /\r\n?|[\u0085\u2028]/gu;
const REMOVED = /(?![\n\t\v\f])\p{Cc}|[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\u{E0000}-\u{E007F}]|[\uD800-\uDFFF]/gu;

function normaliseBreaks(text: string): string {
  return text.replace(LINE_BREAKS, '\n').replace(/\u2029/gu, '\n\n').replace(REMOVED, '');
}

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' });

/** At most `maxCodePoints` code points: whole words and an ellipsis. A text without a space in the second half of the room (a long word, a script without spaces) is cut between graphemes. Also used by the Awin scan (ADR 0121). */
export function cutAtWord(text: string, maxCodePoints: number): string {
  const points = Array.from(text);
  if (points.length <= maxCodePoints) return text;
  const room = maxCodePoints - ELLIPSIS.length;
  let head = points.slice(0, room).join('');
  const midWord = !/\s/u.test(points[room] ?? '');
  const space = Math.max(head.lastIndexOf(' '), head.lastIndexOf('\n'));
  if (midWord && space >= head.length / 2) {
    head = head.slice(0, space);
  } else if (midWord) {
    let whole = '';
    for (const { segment } of graphemes.segment(text)) {
      if (whole.length + segment.length > head.length) break;
      whole += segment;
    }
    head = whole === '' ? head : whole;
  }
  return `${head.trimEnd()}${ELLIPSIS}`;
}

/** The description as plain text, or undefined if there is none (see the file comment). */
export function cleanDescription(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const once = stripMarkup(normaliseBreaks(value.slice(0, MAX_INPUT_LENGTH)));
  const twice = stripMarkup(normaliseBreaks(decodeEntities(once)));
  const text = twice
    // The whole run of "<" is matched either way, so a long run is looked at once.
    .replace(/<+([A-Za-z/!?])?/g, (run: string, next: string | undefined) => next ?? run)
    .normalize('NFC')
    .replace(/[^\S\n]+/gu, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text === '' ? undefined : cutAtWord(text, DESCRIPTION_MAX_CODE_POINTS);
}
