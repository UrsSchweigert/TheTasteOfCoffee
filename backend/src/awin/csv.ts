// The CSV of a product feed (RFC 4180: quoted fields may hold commas, quotes
// written twice and line breaks). Ours, so that there is no dependency. Only
// the asked columns are kept. An error is a fixed word: the file's content is
// never part of it.
import { AwinScanError } from './errors.ts';

const UNQUOTED_END = /[,\r\n]/g;

/** The records of the text, one list of fields each; empty lines are skipped. */
function* records(text: string): Generator<string[]> {
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let fields: string[] = [];
  while (at < text.length) {
    let value: string;
    if (text[at] === '"') {
      value = '';
      let from = at + 1;
      for (;;) {
        const quote = text.indexOf('"', from);
        if (quote === -1) throw new AwinScanError('feed_body');
        value += text.slice(from, quote);
        if (text[quote + 1] !== '"') {
          at = quote + 1;
          break;
        }
        value += '"';
        from = quote + 2;
      }
      if (at < text.length && !',\r\n'.includes(text.charAt(at))) throw new AwinScanError('feed_body');
    } else {
      UNQUOTED_END.lastIndex = at;
      const end = UNQUOTED_END.exec(text)?.index ?? text.length;
      value = text.slice(at, end);
      at = end;
    }
    fields.push(value);
    if (text[at] === ',') {
      at += 1;
      // A comma at the very end is followed by one empty field.
      if (at === text.length) fields.push('');
      else continue;
    } else if (text[at] === '\r') {
      at += text[at + 1] === '\n' ? 2 : 1;
    } else if (text[at] === '\n') {
      at += 1;
    }
    if (fields.length > 1 || fields[0] !== '') yield fields;
    fields = [];
  }
}

/**
 * One object per data line with the asked columns. A missing column or a broken
 * quote fails the whole file, except that a missing column named in `optional`
 * reads as empty; a line with another number of fields than the header is
 * skipped, since its values cannot be told apart.
 */
export function readCsv<const Column extends string>(text: string, columns: readonly Column[], optional: readonly Column[] = []): Record<Column, string>[] {
  const all = records(text);
  const first = all.next();
  const header = first.done === true ? [] : first.value.map((name) => name.trim());
  const places = columns.map((column) => {
    const place = header.indexOf(column);
    if (place === -1 && !optional.includes(column)) throw new AwinScanError('feed_columns');
    return [column, place] as const;
  });
  const rows: Record<Column, string>[] = [];
  for (const fields of all) {
    if (fields.length !== header.length) continue;
    rows.push(Object.fromEntries(places.map(([column, place]) => [column, fields[place] ?? ''])) as Record<Column, string>);
  }
  return rows;
}
