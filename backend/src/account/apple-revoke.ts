// Revokes Sign in with Apple at account deletion (ADR 0119): signs a client
// secret with the stage's `.p8` key, exchanges the app's one-time code at Apple's
// token endpoint and sends the returned refresh token to Apple's revoke endpoint.
//
// - All of it, the key read included, runs under one deadline.
// - Nothing is stored or cached. The code, the key, the client secret, the tokens
//   and Apple's answers are never logged, returned or put in an error: the one
//   failure is AppleRevokeError with a fixed message, and the cause is dropped.
import { sign } from 'node:crypto';
import { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { SSMClient } from '@aws-sdk/client-ssm';
import type { AppleAuthorizationCode } from '../generated/contract.ts';

export const APPLE_AUDIENCE = 'https://appleid.apple.com';
export const APPLE_TOKEN_URL = `${APPLE_AUDIENCE}/auth/token`;
export const APPLE_REVOKE_URL = `${APPLE_AUDIENCE}/auth/revoke`;
/** One deadline for every call of one deletion (ADR 0119 point 5). */
export const DEFAULT_APPLE_REVOKE_TIMEOUT_MS = 3000;
/** Lifetime of the client secret; it is used for two calls only. */
export const CLIENT_SECRET_LIFETIME_S = 300;

const KEY_PARAMETER = /^\/cupmark\/(?:dev|prod)\/apple-sign-in-key$/;
const APPLE_ID = /^[A-Z0-9]{10}$/;
const CLIENT_ID = /^[A-Za-z0-9.-]{1,128}$/;

export class AppleRevokeError extends Error {
  public override readonly name = 'AppleRevokeError';
  public constructor() {
    super('Apple revocation failed');
  }
}

export interface AppleRevoker {
  /** Exchanges the code and revokes the token. Throws AppleRevokeError on any failure, within the deadline. */
  revoke(code: AppleAuthorizationCode): Promise<void>;
}

export interface AppleRevokeSettings {
  readonly teamId: string | undefined;
  readonly keyId: string | undefined;
  /** The app's bundle id: the client the code was issued to. */
  readonly clientId: string | undefined;
  readonly keyParameter: string | undefined;
}

export interface AppleRevokerOptions {
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly now?: () => Date;
}

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** The ES256 JWT that authenticates this server to Apple. */
function clientSecret(privateKey: string, teamId: string, keyId: string, clientId: string, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000);
  const head = base64url({ alg: 'ES256', kid: keyId });
  const claims = base64url({ iss: teamId, iat, exp: iat + CLIENT_SECRET_LIFETIME_S, aud: APPLE_AUDIENCE, sub: clientId });
  const signature = sign('sha256', Buffer.from(`${head}.${claims}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${head}.${claims}.${signature.toString('base64url')}`;
}

/** The revoker, or undefined if any setting is missing or not of this project's shape. */
export function appleRevoker(
  ssm: Pick<SSMClient, 'send'>,
  settings: AppleRevokeSettings,
  options: AppleRevokerOptions = {},
): AppleRevoker | undefined {
  const { teamId, keyId, clientId, keyParameter } = settings;
  if (teamId === undefined || !APPLE_ID.test(teamId)) return undefined;
  if (keyId === undefined || !APPLE_ID.test(keyId)) return undefined;
  if (clientId === undefined || !CLIENT_ID.test(clientId)) return undefined;
  if (keyParameter === undefined || !KEY_PARAMETER.test(keyParameter)) return undefined;
  const app = { teamId, keyId, clientId, keyParameter };
  const timeoutMs = options.timeoutMs ?? DEFAULT_APPLE_REVOKE_TIMEOUT_MS;
  const now = options.now ?? (() => new Date());

  async function post(url: string, form: Record<string, string>, signal: AbortSignal): Promise<Response> {
    const response = await (options.fetch ?? fetch)(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      redirect: 'error',
      signal,
    });
    if (response.status !== 200) throw new AppleRevokeError();
    return response;
  }

  async function run(code: string, signal: AbortSignal): Promise<void> {
    const { Parameter: parameter } = await ssm.send(new GetParameterCommand({ Name: app.keyParameter, WithDecryption: true }), {
      abortSignal: signal,
    });
    // A plain String would mean the key sat unencrypted (as in apple-idp).
    if (parameter?.Type !== 'SecureString' || parameter.Value === undefined) throw new AppleRevokeError();
    const credentials = {
      client_id: app.clientId,
      client_secret: clientSecret(parameter.Value.trim(), app.teamId, app.keyId, app.clientId, now()),
    };
    const answer = await post(APPLE_TOKEN_URL, { ...credentials, code, grant_type: 'authorization_code' }, signal);
    const tokens = (await answer.json()) as { refresh_token?: unknown } | null;
    const token = tokens?.refresh_token;
    if (typeof token !== 'string' || token === '') throw new AppleRevokeError();
    await post(APPLE_REVOKE_URL, { ...credentials, token, token_type_hint: 'refresh_token' }, signal);
  }

  return {
    async revoke(code) {
      const signal = AbortSignal.timeout(timeoutMs);
      // Raced as well as passed on, so a call that ignores the signal cannot hold up the deletion.
      const expired = new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new AppleRevokeError());
        });
      });
      try {
        await Promise.race([run(code, signal), expired]);
      } catch {
        // The cause is dropped on purpose: a parse error quotes Apple's answer.
        throw new AppleRevokeError();
      }
    },
  };
}
