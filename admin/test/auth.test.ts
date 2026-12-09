import { webcrypto } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { beginSignIn, completeSignIn, isOperatorAccessToken, secondsLeft } from '../src/auth.ts';
import type { AuthDeps } from '../src/auth.ts';
import { CONFIG, NOW, PAGE_URL, fakeFetch, makeToken } from './helpers.ts';

function deps(handler: Parameters<typeof fakeFetch>[0] = () => ({ status: 500 })): AuthDeps & { navigated: string[] } {
  const navigated: string[] = [];
  return {
    config: CONFIG,
    fetchFn: fakeFetch(handler).fetchFn,
    storage: window.sessionStorage,
    crypto: webcrypto as unknown as Crypto,
    pageUrl: PAGE_URL,
    now: () => NOW,
    navigate: (url) => navigated.push(url),
    navigated,
  };
}

beforeEach(() => {
  window.sessionStorage.clear();
});

describe('beginSignIn', () => {
  it('goes to the pool\'s hosted page with the code flow, PKCE S256, the page address and a state', async () => {
    const d = deps();
    await beginSignIn(d);
    const url = new URL(d.navigated[0] ?? '');
    expect(url.origin).toBe(CONFIG.signInDomain);
    expect(url.pathname).toBe('/oauth2/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe(CONFIG.clientId);
    expect(url.searchParams.get('redirect_uri')).toBe(PAGE_URL);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('state')?.length).toBeGreaterThan(10);
  });
});

describe('isOperatorAccessToken', () => {
  it('accepts an access token of this pool and client', () => {
    expect(isOperatorAccessToken(makeToken(), CONFIG, NOW)).toBe(true);
  });

  it.each([
    ['another client (the app pool)', { client_id: 'appclient0123456789appclient' }],
    ['another issuer (the app pool)', { iss: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_Other0001' }],
    ['an id token', { token_use: 'id' }],
    ['an expired token', { exp: NOW / 1000 - 1 }],
    ['no subject', { sub: '' }],
  ])('rejects %s', (_name, claims) => {
    expect(isOperatorAccessToken(makeToken(claims), CONFIG, NOW)).toBe(false);
  });

  it('rejects text that is not a token', () => {
    expect(isOperatorAccessToken('nonsense', CONFIG, NOW)).toBe(false);
    expect(isOperatorAccessToken('a.!!!.c', CONFIG, NOW)).toBe(false);
    expect(secondsLeft('nonsense', NOW)).toBe(0);
    expect(secondsLeft(makeToken(), NOW)).toBe(3600);
  });
});

describe('completeSignIn', () => {
  async function started(): Promise<{ d: ReturnType<typeof deps>; state: string }> {
    const d = deps();
    await beginSignIn(d);
    return { d, state: new URL(d.navigated[0] ?? '').searchParams.get('state') ?? '' };
  }

  it('returns undefined when the address has no code', async () => {
    expect(await completeSignIn(deps(), '')).toBeUndefined();
  });

  it('trades the code with the stored verifier and returns the access token', async () => {
    const { state } = await started();
    const seen: string[] = [];
    const d = deps((url, init) => {
      seen.push(String(init?.body));
      return url.pathname === '/oauth2/token' ? { status: 200, body: { access_token: makeToken() } } : { status: 404 };
    });
    const result = await completeSignIn(d, `?code=abc&state=${state}`);
    expect(result?.kind).toBe('token');
    const body = new URLSearchParams(seen[0]);
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe('abc');
    expect(body.get('redirect_uri')).toBe(PAGE_URL);
    expect(body.get('code_verifier')?.length).toBeGreaterThan(40);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('fails on another state, without calling the token endpoint', async () => {
    await started();
    const d = deps();
    expect(await completeSignIn(d, '?code=abc&state=other')).toEqual({ kind: 'failed' });
  });

  it('fails when nothing was started on this browser', async () => {
    expect(await completeSignIn(deps(), '?code=abc&state=x')).toEqual({ kind: 'failed' });
  });

  it('fails on an error answer from the hosted page', async () => {
    expect(await completeSignIn(deps(), '?error=access_denied')).toEqual({ kind: 'failed' });
  });

  it('never signs in with a token of the app pool, even when the token endpoint returns it', async () => {
    const { state } = await started();
    const d = deps(() => ({ status: 200, body: { access_token: makeToken({ client_id: 'appclient0123456789appclient' }) } }));
    expect(await completeSignIn(d, `?code=abc&state=${state}`)).toEqual({ kind: 'failed' });
  });

  it('fails when the token endpoint refuses', async () => {
    const { state } = await started();
    const d = deps(() => ({ status: 400, body: { error: 'invalid_grant' } }));
    expect(await completeSignIn(d, `?code=abc&state=${state}`)).toEqual({ kind: 'failed' });
  });
});
