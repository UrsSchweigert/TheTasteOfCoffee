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
