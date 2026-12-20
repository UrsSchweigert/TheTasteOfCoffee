// The error fingerprint of 500 log lines (M19-T25).
import { describe, expect, it } from 'vitest';
import { fingerprintFields, fingerprintOf, fingerprintOfCode } from '../../src/log/fingerprint.ts';

const SHAPE = /^[0-9a-f]{8}$/;

function failHere(message: string): Error {
  return new RangeError(message);
}

function failElsewhere(message: string): Error {
  return new RangeError(message);
}

describe('fingerprintOf', () => {
  it('is 8 hex characters', () => {
    expect(fingerprintOf(failHere('x'))).toMatch(SHAPE);
  });

  it('is the same for two throws from the same place, whatever the message says', () => {
    const prints = ['user 3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718 not found', 'another text'].map((message) => fingerprintOf(failHere(message)));
    expect(prints[1]).toBe(prints[0]);
  });

  it('differs between throws from different places', () => {
    expect(fingerprintOf(failHere('x'))).not.toBe(fingerprintOf(failElsewhere('x')));
  });

  it('differs between error classes', () => {
    expect(fingerprintOf(new RangeError('x'))).not.toBe(fingerprintOf(new TypeError('x')));
  });

  it('is built from frames without directories: the same frames under another directory give the same value', () => {
    const at = (dir: string): Error => {
      const error = new Error('boom');
      error.stack = `Error: boom with secret text\n    at handle (file://${dir}/index.mjs:1:2345)\n    at async run (${dir}/other.mjs:7:8)\n    at ${dir}/third.mjs:9:10`;
      return error;
    };
    expect(fingerprintOf(at('/var/task'))).toBe(fingerprintOf(at('/Users/someone/project/dist')));
    const moved = new Error('boom');
    moved.stack = 'Error: boom\n    at handle (file:///var/task/index.mjs:1:9999)';
    expect(fingerprintOf(moved)).not.toBe(fingerprintOf(at('/var/task')));
  });

  it('does not read the message: the message line of the stack is ignored', () => {
    const a = new Error('first message');
    const b = new Error('a quite different message');
    a.stack = 'Error: first message\n    at f (/x/a.ts:1:1)';
    b.stack = 'Error: a quite different message\n    at f (/y/a.ts:1:1)';
    expect(fingerprintOf(a)).toBe(fingerprintOf(b));
  });

  it('takes only the first three frames', () => {
    const base = ['    at a (/x/a.ts:1:1)', '    at b (/x/b.ts:2:2)', '    at c (/x/c.ts:3:3)'];
    const one = new Error('x');
    const two = new Error('x');
    one.stack = ['Error: x', ...base, '    at d (/x/d.ts:4:4)'].join('\n');
    two.stack = ['Error: x', ...base, '    at e (/x/e.ts:5:5)'].join('\n');
    expect(fingerprintOf(one)).toBe(fingerprintOf(two));
  });

  it('accepts anything that was thrown', () => {
    expect(fingerprintOf('a string')).toMatch(SHAPE);
    expect(fingerprintOf(undefined)).toMatch(SHAPE);
    expect(fingerprintOf({ stack: 'at x (/y/z.ts:1:1)' })).toBe(fingerprintOf(null));
  });
});

describe('fingerprintFields', () => {
  it('adds a fingerprint to a 500 only', () => {
    expect(fingerprintFields(404, { error: 'ItemNotFoundError' })).toEqual({});
    expect(fingerprintFields(200, {})).toEqual({});
    expect(fingerprintFields(500, { error: 'ResponseInvalid' })).toEqual({ fingerprint: fingerprintOfCode('ResponseInvalid') });
    expect(fingerprintFields(500, { error: 'X', fingerprint: 'abcdef12' })).toEqual({ fingerprint: 'abcdef12' });
  });

  it('gives different fixed codes different fingerprints', () => {
    expect(fingerprintOfCode('ResponseInvalid')).not.toBe(fingerprintOfCode('ExportTooLargeError'));
  });
});
