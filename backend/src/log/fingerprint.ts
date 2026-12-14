// An error fingerprint for 500 log lines (M19-T25): a short hash of the error
// class name and the first frames of its stack, with every directory stripped,
// so the same bug in the same place has the same fingerprint in every request
// and a log search can count it. The message is never read (it can hold ids or
// user input) and neither is any request data. A response that is a 500 without
// a thrown error (a fixed code such as `ResponseInvalid`) gets the hash of that
// code instead.
import { createHash } from 'node:crypto';

/** Frames hashed: the place of the throw and its two callers. */
export const FINGERPRINT_FRAMES = 3;
const FINGERPRINT_LENGTH = 8;

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, FINGERPRINT_LENGTH);

/** `at fn (file:///var/task/index.mjs:1:23)` and `at file.ts:4:5` become `fn@index.mjs:1:23` and `@file.ts:4:5`; null for a line that is no frame. */
function frameOf(line: string): string | null {
  const match = /^\s*at (?:(.*?) \()?(.*?)\)?$/.exec(line);
  if (match === null || !/^\s*at /.test(line)) return null;
  const place = /([^/\\:]+:\d+:\d+)$/.exec(match[2] ?? '')?.[1];
  if (place === undefined) return null;
  const fn = (match[1] ?? '').replace(/[^A-Za-z0-9_$.<>]/g, '');
  return `${fn}@${place}`;
}

/** The fingerprint of a thrown value. Only an Error with a stack has frames; anything else hashes its class name alone. */
export function fingerprintOf(error: unknown): string {
  const name = error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
  const stack = error instanceof Error && typeof error.stack === 'string' ? error.stack : '';
  const frames = stack
    .split('\n')
    .map(frameOf)
    .filter((frame): frame is string => frame !== null)
    .slice(0, FINGERPRINT_FRAMES);
  return hash(`${name}|${frames.join('|')}`);
}

/** The fingerprint of a 500 that was returned, not thrown: of its fixed error code (or none). */
export function fingerprintOfCode(code: string | undefined): string {
  return hash(`code|${code ?? ''}`);
}

/** The `fingerprint` field of a log line: on a 500 only, from the outcome's own fingerprint or its error code. */
export function fingerprintFields(status: number, outcome: { readonly error?: string; readonly fingerprint?: string }): { fingerprint?: string } {
  if (status !== 500) return {};
  return { fingerprint: outcome.fingerprint ?? fingerprintOfCode(outcome.error) };
}
