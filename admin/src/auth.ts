// Sign-in through the operator pool's hosted page: authorization code with PKCE (ADR 0048).
// The hosted page asks for the password and the authenticator code, so this page has no
// field for either. Tokens are kept in memory only; a reload signs in again (the hosted
// page's own session makes that quick). Only the one-time PKCE values wait in
// sessionStorage while the browser is away at the hosted page.
import type { PageConfig } from './config.ts';

const STORAGE_KEY = 'cupmark-admin-pkce';

export interface AuthDeps {
  readonly config: PageConfig;
  readonly fetchFn: typeof fetch;
  readonly storage: Storage;
  readonly crypto: Crypto;
  /** The page's own address without query or fragment, `https://<domain>/`. */
  readonly pageUrl: string;
  readonly now: () => number;
  readonly navigate: (url: string) => void;
}

export type SignInResult = { readonly kind: 'token'; readonly accessToken: string } | { readonly kind: 'failed' };

function base64Url(bytes: Uint8Array): string {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function randomString(crypto: Crypto, length: number): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(length)));
}

async function challengeOf(crypto: Crypto, verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

/** Sends the browser to the hosted sign-in page. */
export async function beginSignIn(deps: AuthDeps): Promise<void> {
  const verifier = randomString(deps.crypto, 48);
  const state = randomString(deps.crypto, 16);
  deps.storage.setItem(STORAGE_KEY, JSON.stringify({ verifier, state }));
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: deps.config.clientId,
    redirect_uri: deps.pageUrl,
    scope: 'openid',
    state,
    code_challenge: await challengeOf(deps.crypto, verifier),
    code_challenge_method: 'S256',
  });
  deps.navigate(`${deps.config.signInDomain}/oauth2/authorize?${query.toString()}`);
}

/** Sends the browser to the hosted sign-out, which returns to the page. */
export function signOut(deps: AuthDeps): void {
  const query = new URLSearchParams({ client_id: deps.config.clientId, logout_uri: deps.pageUrl });
  deps.navigate(`${deps.config.signInDomain}/logout?${query.toString()}`);
}

interface Claims {
  readonly sub?: unknown;
  readonly iss?: unknown;
  readonly client_id?: unknown;
  readonly token_use?: unknown;
  readonly exp?: unknown;
}

function claimsOf(token: string): Claims | undefined {
  const part = token.split('.')[1];
  if (part === undefined) return undefined;
  try {
    const padded = part.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    const parsed: unknown = JSON.parse(atob(padded));
    return typeof parsed === 'object' && parsed !== null ? (parsed as Claims) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a token is an access token of this page's pool and client and is still valid.
 * The API checks the same (issuer, audience, expiry) and rejects anything else; this is
 * so a token of another pool, such as the app's, never counts as signed in on the page.
 */
export function isOperatorAccessToken(token: string, config: PageConfig, nowMs: number): boolean {
  const claims = claimsOf(token);
  if (claims === undefined) return false;
  return (
    claims.token_use === 'access' &&
    claims.client_id === config.clientId &&
    claims.iss === `https://cognito-idp.eu-central-1.amazonaws.com/${config.userPoolId}` &&
    typeof claims.sub === 'string' &&
    claims.sub !== '' &&
    typeof claims.exp === 'number' &&
    claims.exp * 1000 > nowMs
  );
}

/** Seconds until a token expires, or 0. */
export function secondsLeft(token: string, nowMs: number): number {
  const exp = claimsOf(token)?.exp;
  return typeof exp === 'number' ? Math.max(0, Math.floor(exp - nowMs / 1000)) : 0;
}

/**
 * Finishes a sign-in when the browser comes back with `?code=...&state=...`; undefined
 * when the address has no code. The one-time values are removed in every case.
 */
export async function completeSignIn(deps: AuthDeps, search: string): Promise<SignInResult | undefined> {
  const params = new URLSearchParams(search);
  const code = params.get('code');
  const returnedState = params.get('state');
  if (code === null && params.get('error') === null) return undefined;
  const saved = deps.storage.getItem(STORAGE_KEY);
  deps.storage.removeItem(STORAGE_KEY);
  if (code === null || returnedState === null || saved === null) return { kind: 'failed' };
  let stored: { verifier?: unknown; state?: unknown };
  try {
    stored = JSON.parse(saved) as { verifier?: unknown; state?: unknown };
  } catch {
    return { kind: 'failed' };
  }
  if (typeof stored.verifier !== 'string' || stored.state !== returnedState) return { kind: 'failed' };
  try {
    const response = await deps.fetchFn(`${deps.config.signInDomain}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: deps.config.clientId,
        code,
        redirect_uri: deps.pageUrl,
        code_verifier: stored.verifier,
      }).toString(),
    });
    if (!response.ok) return { kind: 'failed' };
    const body = (await response.json()) as { access_token?: unknown };
    const accessToken = body.access_token;
    if (typeof accessToken !== 'string' || !isOperatorAccessToken(accessToken, deps.config, deps.now())) {
      return { kind: 'failed' };
    }
    return { kind: 'token', accessToken };
  } catch {
    return { kind: 'failed' };
  }
}
