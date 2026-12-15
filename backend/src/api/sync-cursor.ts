// What the signed cursors of the three lists carry (M19-T60, ADR 0101; contract 0.41.0).
//
// - `sync_cursor` / `updated_since`: signed for `sync#<list>`; inside it the time of the pull that made it, 8 characters.
// - `next_cursor` / `cursor`: signed for `<list>`; inside it the same 8 characters (the time of the pull the page belongs to, so
//   every page of one pull hands out the same `sync_cursor`) and then the position the repository made.
// The time is 48 bits of milliseconds since the epoch, base64url, fixed width, so the position needs no separator.
const TIME_CHARS = 8;
const MAX_TIME = 2 ** 48 - 1;

export function timeToken(ms: number): string {
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > MAX_TIME) throw new RangeError('time out of range');
  const bytes = Buffer.alloc(6);
  bytes.writeUIntBE(ms, 0, 6);
  return bytes.toString('base64url');
}

/** The milliseconds in the first 8 characters of `inner`, if they are a canonical time token; and the rest. */
export function readTimeToken(inner: string): { readonly ms: number; readonly rest: string } | undefined {
  if (inner.length < TIME_CHARS) return undefined;
  const token = inner.slice(0, TIME_CHARS);
  const bytes = Buffer.from(token, 'base64url');
  if (bytes.length !== 6 || bytes.toString('base64url') !== token) return undefined;
  return { ms: bytes.readUIntBE(0, 6), rest: inner.slice(TIME_CHARS) };
}

/** A cursor with nothing after the time. */
export function readSyncTime(inner: string): number | undefined {
  const read = readTimeToken(inner);
  return read?.rest === '' ? read.ms : undefined;
}

/**
 * The page cursor's inner part: the time of the pull, the mode (`F` a full pull; `S` an incremental one, then the `updated_since`
 * time it was made for) and the position. A page cursor of one mode sent with the other mode's query is refused, so the position
 * (deletions or items, filtered or not) is never read in the wrong mode.
 */
export function pageInner(stamp: number, since: number | undefined, position: string): string {
  return `${timeToken(stamp)}${since === undefined ? 'F' : `S${timeToken(since)}`}${position}`;
}

export interface PageInner {
  readonly stamp: number;
  readonly since: number | undefined;
  readonly position: string;
}

export function readPageInner(inner: string): PageInner | undefined {
  const time = readTimeToken(inner);
  if (time === undefined) return undefined;
  const mode = time.rest.charAt(0);
  if (mode === 'F') return { stamp: time.ms, since: undefined, position: time.rest.slice(1) };
  if (mode !== 'S') return undefined;
  const since = readTimeToken(time.rest.slice(1));
  return since === undefined ? undefined : { stamp: time.ms, since: since.ms, position: since.rest };
}
