// Sign in with Apple revocation at account deletion (ADR 0119), against a
// fake Apple and a fake Parameter Store. Nothing reaches Apple or AWS; the key is
// generated per run.
import { generateKeyPairSync, verify } from 'node:crypto';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPLE_REVOKE_URL, APPLE_TOKEN_URL, AppleRevokeError, appleRevoker } from '../../src/account/apple-revoke.ts';
import type { AppleRevokeSettings, AppleRevoker } from '../../src/account/apple-revoke.ts';
import { s3DeletionLogStore } from '../../src/account/deletion-log.ts';
import { cognitoUserDirectory } from '../../src/account/user-pool.ts';
import { s3PhotoDeletionStore } from '../../src/images/photo-deletion-store.ts';
import { FakeStore } from '../api/fake-store.ts';
import { harness } from '../api/helpers.ts';
import { FakeUserPool, VersionedBucket } from '../s3-fakes.ts';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SETTINGS = { teamId: 'ABCDE12345', keyId: 'KEY1234567', clientId: 'app.cupmark.Cupmark', keyParameter: '/cupmark/dev/apple-sign-in-key' };
const NOW = new Date('2026-12-24T12:00:00.000Z');
const CODE = 'c0de.one-time_value-zq81';
const REFRESH = 'refresh-token-secret-77';
const ACCESS = 'access-token-secret-78';
const USERNAME = 'SignInWithApple_001234.0123456789abcdef0123456789abcdef.0123';
const HEADER = 'apple-authorization-code';
const PHOTO_BUCKET = 'cupmark-dev-photos-000000000000';
const LOG_BUCKET = 'cupmark-dev-deletion-log-000000000000';

interface Sent {
  readonly url: string;
  readonly form: Record<string, string>;
  readonly init: RequestInit;
}

type Answer = (url: string) => Promise<Response>;

const accept: Answer = (url) =>
  Promise.resolve(
    url === APPLE_TOKEN_URL
      ? new Response(JSON.stringify({ access_token: ACCESS, refresh_token: REFRESH, token_type: 'Bearer' }))
      : new Response(''),
  );

function fakeApple(answer: Answer = accept): { readonly sent: Sent[]; readonly fetch: typeof fetch } {
  const sent: Sent[] = [];
  return {
    sent,
    fetch: (input, init = {}) => {
      const url = input instanceof Request ? input.url : input.toString();
      sent.push({ url, form: Object.fromEntries(new URLSearchParams(init.body as string)), init });
      return answer(url);
    },
  };
}

function fakeSsm(value: string = PEM, type = 'SecureString'): { readonly reads: unknown[]; readonly client: Pick<SSMClient, 'send'> } {
  const reads: unknown[] = [];
  const send = (command: { input: unknown }): Promise<unknown> => {
    reads.push(command.input);
    return Promise.resolve({ Parameter: { Type: type, Value: `${value}\n` } });
  };
  return { reads, client: { send: send as SSMClient['send'] } };
}

function revoker(apple = fakeApple(), ssm = fakeSsm(), timeoutMs?: number): AppleRevoker {
  const made = appleRevoker(ssm.client, SETTINGS, { fetch: apple.fetch, now: () => NOW, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
  if (made === undefined) throw new Error('settings refused');
  return made;
}

const decode = (part: string): unknown => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

describe('appleRevoker', () => {
  it('exchanges the code and revokes the refresh token with a client secret signed by the stage key', async () => {
    const apple = fakeApple();
    const ssm = fakeSsm();
    await revoker(apple, ssm).revoke(CODE);

    expect(ssm.reads).toEqual([{ Name: SETTINGS.keyParameter, WithDecryption: true }]);
    expect(apple.sent.map((s) => s.url)).toEqual(['https://appleid.apple.com/auth/token', 'https://appleid.apple.com/auth/revoke']);
    for (const { init } of apple.sent) {
      expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
    const [exchange, revoke] = apple.sent;
    const secret = exchange?.form.client_secret ?? '';
    // No redirect_uri: the code came from a native authorization.
    expect(exchange?.form).toEqual({ client_id: 'app.cupmark.Cupmark', client_secret: secret, code: CODE, grant_type: 'authorization_code' });
    expect(revoke?.form).toEqual({ client_id: 'app.cupmark.Cupmark', client_secret: secret, token: REFRESH, token_type_hint: 'refresh_token' });

    const [head = '', claims = '', signature = ''] = secret.split('.');
    expect(decode(head)).toEqual({ alg: 'ES256', kid: SETTINGS.keyId });
    const iat = NOW.getTime() / 1000;
    expect(decode(claims)).toEqual({ iss: SETTINGS.teamId, iat, exp: iat + 300, aud: 'https://appleid.apple.com', sub: SETTINGS.clientId });
    const signed = Buffer.from(`${head}.${claims}`);
    expect(verify('sha256', signed, { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBe(true);
  });

  const failures: [string, Answer, ReturnType<typeof fakeSsm>][] = [
    ['the token endpoint refuses', () => Promise.resolve(new Response(`{"error":"invalid_grant","echo":"${CODE}"}`, { status: 400 })), fakeSsm()],
    ['the revoke endpoint refuses', (url) => (url === APPLE_REVOKE_URL ? Promise.resolve(new Response('', { status: 500 })) : accept(url)), fakeSsm()],
    ['the answer is not JSON', () => Promise.resolve(new Response(REFRESH)), fakeSsm()],
    ['the answer has no refresh token', () => Promise.resolve(new Response(JSON.stringify({ access_token: ACCESS }))), fakeSsm()],
    ['the network fails', () => Promise.reject(new Error(`cannot reach ${CODE}`)), fakeSsm()],
    ['the parameter is not a SecureString', accept, fakeSsm(PEM, 'String')],
    ['the parameter is not a key', accept, fakeSsm('not a key')],
  ];
  it.each(failures)('throws the fixed error when %s', async (_name, answer, ssm) => {
    const error = await revoker(fakeApple(answer), ssm).revoke(CODE).then(
      () => undefined,
      (caught: unknown) => caught as Error,
    );
    expect(error).toBeInstanceOf(AppleRevokeError);
    expect(error?.message).toBe('Apple revocation failed');
    expect(error?.cause).toBeUndefined();
  });

  it('holds both calls to one deadline, also against a call that ignores the signal', async () => {
    const apple = fakeApple(() => new Promise<Response>(() => undefined));
    await expect(revoker(apple, fakeSsm(), 20).revoke(CODE)).rejects.toBeInstanceOf(AppleRevokeError);
    expect(apple.sent).toHaveLength(1);
    expect(apple.sent[0]?.init.signal?.aborted).toBe(true);
  });

  const unusable: [string, Partial<AppleRevokeSettings>][] = [
    ['no team id', { teamId: undefined }],
    ['a bad key id', { keyId: 'short' }],
    ['no client id', { clientId: undefined }],
    ['a parameter of another project', { keyParameter: '/other/dev/apple-sign-in-key' }],
  ];
  it.each(unusable)('is absent with %s', (_name, change) => {
    expect(appleRevoker(fakeSsm().client, { ...SETTINGS, ...change })).toBeUndefined();
  });
});

describe('DELETE /account and Apple', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function world(apple: AppleRevoker | undefined) {
    const store = new FakeStore();
    const photos = new VersionedBucket(PHOTO_BUCKET);
    const log = new VersionedBucket(LOG_BUCKET);
    log.label = 'log';
    const pool = new FakeUserPool('eu-central-1_TestPool01', [USERNAME]);
    log.journal = store.calls;
    pool.journal = store.calls;
    const photoStore = s3PhotoDeletionStore(photos.client, PHOTO_BUCKET);
    const deletionLog = s3DeletionLogStore(log.client, LOG_BUCKET);
    const users = cognitoUserDirectory(pool.client, 'eu-central-1_TestPool01');
    if (photoStore === undefined || deletionLog === undefined || users === undefined) throw new Error('world');
    const h = harness({
      store,
      accountDeletion: { photos: photoStore, deletionLog, users, ...(apple === undefined ? {} : { apple }) },
    });
    const del = (headers: Record<string, string> = {}) => h.call('DELETE', '/account', { username: USERNAME, headers });
    return { ...h, log, pool, del };
  }

  it('calls Apple after the deletion log and before the Cognito user, and keeps nothing of it', async () => {
    const printed = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    let journal: string[] = [];
    const apple = fakeApple((url) => {
      journal.push(url);
      return accept(url);
    });
    const w = world(revoker(apple));
    journal = w.store.calls;

    const response = await w.del({ [HEADER]: CODE });
    expect(response.status).toBe(204);
    expect(response.result.body).toBeUndefined();
    const at = (match: (entry: string) => boolean): number => journal.findIndex(match);
    expect(at((e) => e.startsWith('log:'))).toBeGreaterThanOrEqual(0);
    expect(at((e) => e.startsWith('log:'))).toBeLessThan(at((e) => e === APPLE_TOKEN_URL));
    expect(at((e) => e === APPLE_TOKEN_URL)).toBeLessThan(at((e) => e === APPLE_REVOKE_URL));
    expect(at((e) => e === APPLE_REVOKE_URL)).toBeLessThan(at((e) => e.includes('AdminDeleteUser')));
    expect(w.logs).toHaveLength(1);
    expect(w.logs[0]).not.toHaveProperty('reason');

    const kept = JSON.stringify([w.logs, response.result, [...w.log.objects], w.store.calls, printed.flatMap((spy) => spy.mock.calls)]);
    for (const secret of [CODE, REFRESH, ACCESS, apple.sent[0]?.form.client_secret ?? 'missing', 'PRIVATE KEY']) {
      expect(kept).not.toContain(secret);
    }
  });

  it('still deletes, answers 204 and logs one fixed id when Apple fails', async () => {
    const printed = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const apple = fakeApple(() => Promise.resolve(new Response(`${CODE} ${REFRESH}`, { status: 400 })));
    const w = world(revoker(apple));
    const response = await w.del({ [HEADER]: CODE });
    expect(response.status).toBe(204);
    expect(w.store.calls.some((e) => e.includes('AdminDeleteUser'))).toBe(true);
    expect(w.logs).toEqual([{ operation: 'deleteAccount', status: 204, request_id: expect.any(String) as string, reason: 'apple_revoke_failed' }]);
    expect(JSON.stringify([w.logs, printed.mock.calls])).not.toMatch(new RegExp(`${CODE}|${REFRESH}`));
  });

  it('gives up on a slow Apple at the deadline and still deletes', async () => {
    const w = world(revoker(fakeApple(() => new Promise<Response>(() => undefined)), fakeSsm(), 20));
    expect((await w.del({ [HEADER]: CODE })).status).toBe(204);
    expect(w.logs[0]?.reason).toBe('apple_revoke_failed');
    expect(w.store.calls.some((e) => e.includes('AdminDeleteUser'))).toBe(true);
  });

  it('answers 204 to a second call, with the same code Apple now refuses', async () => {
    let used = false;
    const apple = fakeApple((url) => {
      if (url !== APPLE_TOKEN_URL) return accept(url);
      if (used) return Promise.resolve(new Response('', { status: 400 }));
      used = true;
      return accept(url);
    });
    const w = world(revoker(apple));
    expect((await w.del({ [HEADER]: CODE })).status).toBe(204);
    expect((await w.del({ [HEADER]: CODE })).status).toBe(204);
    expect(w.logs.map((entry) => entry.reason)).toEqual([undefined, 'apple_revoke_failed']);
  });

  const ignored: [string, Record<string, string>][] = [
    ['no header', {}],
    ['an empty value', { [HEADER]: '' }],
    ['a space', { [HEADER]: 'two words' }],
    ['two header values joined', { [HEADER]: `${CODE},${CODE}` }],
    ['more than 1024 characters', { [HEADER]: 'a'.repeat(1025) }],
  ];
  it.each(ignored)('treats %s as no code: 204 and no Apple call', async (_name, headers) => {
    const apple = fakeApple();
    const ssm = fakeSsm();
    const w = world(revoker(apple, ssm));
    expect((await w.del(headers)).status).toBe(204);
    expect(apple.sent).toEqual([]);
    expect(ssm.reads).toEqual([]);
    expect(w.logs[0]).not.toHaveProperty('reason');
  });

  it('deletes without the Apple settings and says so with a fixed id', async () => {
    const w = world(undefined);
    expect((await w.del({ [HEADER]: CODE })).status).toBe(204);
    expect(w.logs[0]?.reason).toBe('apple_revoke_not_configured');
    expect((await w.del()).status).toBe(204);
  });
});
