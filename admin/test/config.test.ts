import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.ts';
import { CONFIG } from './helpers.ts';

describe('parseConfig', () => {
  it('accepts the stage config', () => {
    expect(parseConfig(CONFIG)).toEqual(CONFIG);
  });

  it.each([
    ['another sign-in domain', { signInDomain: 'https://evil.example' }],
    ['an API address outside eu-central-1', { apiUrl: 'https://abc123def4.execute-api.us-east-1.amazonaws.com' }],
    ['an API address with a path', { apiUrl: 'https://abc123def4.execute-api.eu-central-1.amazonaws.com/x' }],
    ['a plain http API address', { apiUrl: 'http://abc123def4.execute-api.eu-central-1.amazonaws.com' }],
    ['no API address', { apiUrl: undefined }],
    ['a pool of another region', { userPoolId: 'us-east-1_AbCdEf123' }],
  ])('rejects %s', (_name, change) => {
    expect(parseConfig({ ...CONFIG, ...change })).toBeUndefined();
  });
});
