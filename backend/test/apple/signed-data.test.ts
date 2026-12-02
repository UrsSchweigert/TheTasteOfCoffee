// Apple signed-data verification (M4-T9). The chains are generated here with node:crypto
// and a small DER writer; no Apple certificate and no secret is involved.
import { X509Certificate, createHash, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  APPLE_ROOT_CA_G3_DER_BASE64,
  APPLE_ROOT_CA_G3_SHA256,
  MAX_JWS_LENGTH,
  APP_BUNDLE_ID,
  AppleSignedDataError,
  verifyNotification,
  verifyRenewalInfo,
  verifyTransaction,
} from '../../src/apple/signed-data.ts';
import type { AppleSignedDataErrorCode, VerifyOptions } from '../../src/apple/signed-data.ts';
import { NOW, YEAR, b64u, jws, makeChain, party } from './chain.ts';
import type { Chain, ChainOptions } from './chain.ts';

const TX = {
  originalTransactionId: '2000000123456789',
  transactionId: '2000000123456790',
  productId: 'explore_monthly',
  bundleId: APP_BUNDLE_ID,
  environment: 'Sandbox',
  type: 'Auto-Renewable Subscription',
  expiresDate: 1_800_000_000_000,
  signedDate: 1_790_000_000_000,
  somethingNew: 'ignored',
};

function opts(chain: Chain, extra: Partial<VerifyOptions> = {}): VerifyOptions {
  return { environments: ['Sandbox'], now: NOW, root: chain.root, ...extra };
}
function codeOf(fn: () => unknown): AppleSignedDataErrorCode | 'no error' {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppleSignedDataError) return e.code;
    throw e;
  }
  return 'no error';
}

const NOT_YET = { from: new Date(NOW.getTime() + YEAR), to: new Date(NOW.getTime() + 2 * YEAR) };
const EXPIRED = { from: new Date(NOW.getTime() - 2 * YEAR), to: new Date(NOW.getTime() - YEAR) };
type Case = [string, AppleSignedDataErrorCode, () => { token: string; options: VerifyOptions }];
function chainCase(label: string, code: AppleSignedDataErrorCode, o: ChainOptions): Case {
  return [label, code, () => {
    const chain = makeChain(o);
    return { token: jws(chain, TX), options: opts(chain) };
  }];
}
function chainFailures(): Case[] {
  const cases: Case[] = [
    chainCase('a leaf signed by another key with the intermediate name', 'bad_chain', { leafSignedByImpostor: true }),
    chainCase('a leaf that names another issuer', 'bad_chain', { leafIssuerName: 'Someone Else' }),
    chainCase('an intermediate that is not a CA', 'bad_chain', { interCa: false }),
    chainCase('an intermediate without the Apple marker', 'missing_marker', { interMarker: undefined }),
    chainCase('an intermediate not issued by the root name', 'bad_chain', { interIssuerName: 'Someone Else' }),
    chainCase('an expired intermediate', 'certificate_not_valid_now', { interValid: EXPIRED }),
    chainCase('a not yet valid intermediate', 'certificate_not_valid_now', { interValid: NOT_YET }),
    chainCase('an expired root', 'certificate_not_valid_now', { rootValid: EXPIRED }),
    chainCase('a not yet valid root', 'certificate_not_valid_now', { rootValid: NOT_YET }),
    chainCase('a not yet valid leaf', 'certificate_not_valid_now', { leafValid: NOT_YET }),
    chainCase('a four certificate chain', 'missing_chain', { extraIntermediate: true }),
    chainCase('a leaf that is a CA', 'bad_chain', { leafCa: true }),
    chainCase('a leaf with a P-384 key', 'bad_chain', { leafCurve: 'secp384r1' }),
    [
      'illegal characters in an x5c entry',
      'bad_chain',
      () => {
        const chain = makeChain();
        const x5c = [`${(chain.x5c[0] ?? '').slice(0, 20)}*${(chain.x5c[0] ?? '').slice(20)}`, ...chain.x5c.slice(1)];
        return { token: jws(chain, TX, { x5c }), options: opts(chain) };
      },
    ],
    [
      'illegal characters in the signature part',
      'malformed',
      () => {
        const chain = makeChain();
        return { token: `${jws(chain, TX)}*`, options: opts(chain) };
      },
    ],
    [
      'a signature of the wrong length',
      'bad_signature',
      () => {
        const chain = makeChain();
        const [h = '', p = ''] = jws(chain, TX).split('.');
        return { token: `${h}.${p}.${Buffer.alloc(65, 1).toString('base64url')}`, options: opts(chain) };
      },
    ],
    [
      'an oversized token',
      'malformed',
      () => {
        const chain = makeChain();
        return { token: jws(chain, { ...TX, pad: 'a'.repeat(MAX_JWS_LENGTH) }), options: opts(chain) };
      },
    ],
  ];
  return cases;
}

describe('verifyTransaction', () => {
  it('accepts a valid signed transaction and decodes the fields, ignoring unknown ones', () => {
    const chain = makeChain();
    const tx = verifyTransaction(jws(chain, TX), opts(chain));
    expect(tx).toEqual({
      originalTransactionId: '2000000123456789',
      transactionId: '2000000123456790',
      productId: 'explore_monthly',
      bundleId: APP_BUNDLE_ID,
      environment: 'Sandbox',
      type: 'Auto-Renewable Subscription',
      expiresDate: 1_800_000_000_000,
      signedDate: 1_790_000_000_000,
    });
  });

  it('decodes a revocation date', () => {
    const chain = makeChain();
    const tx = verifyTransaction(jws(chain, { ...TX, revocationDate: 1_795_000_000_000 }), opts(chain));
    expect(tx.revocationDate).toBe(1_795_000_000_000);
  });

  it('accepts Production when the stage allows it', () => {
    const chain = makeChain();
    const token = jws(chain, { ...TX, environment: 'Production' });
    expect(verifyTransaction(token, opts(chain, { environments: ['Production', 'Sandbox'] })).environment).toBe('Production');
  });

  const failures: Case[] = [
    [
      'a wrong root',
      'wrong_root',
      () => {
        const chain = makeChain();
        return { token: jws(chain, TX), options: opts(chain, { root: makeChain().root }) };
      },
    ],
    [
      'an expired leaf',
      'certificate_not_valid_now',
      () => {
        const chain = makeChain({ leafValid: { from: new Date(NOW.getTime() - 2 * YEAR), to: new Date(NOW.getTime() - YEAR) } });
        return { token: jws(chain, TX), options: opts(chain) };
      },
    ],
    [
      'a tampered payload',
      'bad_signature',
      () => {
        const chain = makeChain();
        const [h = '', , s = ''] = jws(chain, TX).split('.');
        return { token: `${h}.${b64u({ ...TX, productId: 'other' })}.${s}`, options: opts(chain) };
      },
    ],
    [
      'an algorithm other than ES256',
      'bad_algorithm',
      () => {
        const chain = makeChain();
        return { token: jws(chain, TX, { alg: 'RS256' }), options: opts(chain) };
      },
    ],
    [
      'alg none',
      'bad_algorithm',
      () => {
        const chain = makeChain();
        return { token: `${b64u({ alg: 'none', x5c: chain.x5c })}.${b64u(TX)}.`, options: opts(chain) };
      },
    ],
    [
      'a missing chain',
      'missing_chain',
      () => {
        const chain = makeChain();
        return { token: jws(chain, TX, { x5c: undefined }), options: opts(chain) };
      },
    ],
    [
      'a chain without the intermediate',
      'missing_chain',
      () => {
        const chain = makeChain();
        return { token: jws(chain, TX, { x5c: [chain.x5c[0], chain.x5c[2]] }), options: opts(chain) };
      },
    ],
    [
      'a leaf without the Apple marker',
      'missing_marker',
      () => {
        const chain = makeChain({ leafMarker: undefined });
        return { token: jws(chain, TX), options: opts(chain) };
      },
    ],
    [
      'a wrong bundle id',
      'wrong_bundle_id',
      () => {
        const chain = makeChain();
        return { token: jws(chain, { ...TX, bundleId: 'com.example.other' }), options: opts(chain) };
      },
    ],
    [
      'a wrong environment',
      'wrong_environment',
      () => {
        const chain = makeChain();
        return { token: jws(chain, { ...TX, environment: 'Production' }), options: opts(chain) };
      },
    ],
    [
      'a payload without the required fields',
      'bad_payload',
      () => {
        const chain = makeChain();
        return { token: jws(chain, { bundleId: APP_BUNDLE_ID }), options: opts(chain) };
      },
    ],
    ...chainFailures(),
    ['not a JWS at all', 'malformed', () => ({ token: 'abc', options: opts(makeChain()) })],
  ];

  it.each(failures)('rejects %s with a typed error carrying nothing of the input', (_label, code, build) => {
    const { token, options } = build();
    let caught: unknown;
    try {
      verifyTransaction(token, options);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(AppleSignedDataError);
    const error = caught as AppleSignedDataError;
    expect(error.code).toBe(code);
    expect(error.message).toBe(code);
    expect(error.cause).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain(TX.originalTransactionId);
    expect(error.stack ?? '').not.toContain(TX.originalTransactionId);
  });

  it('rejects a chain whose intermediate is not signed by the root', () => {
    const a = makeChain();
    const b = makeChain();
    // leaf and intermediate of A, root of B pinned and presented: root matches the pin, the link does not.
    const x5c = [a.x5c[0] ?? '', a.x5c[1] ?? '', b.x5c[2] ?? ''];
    const mixed: Chain = { ...a, x5c, root: b.root };
    expect(codeOf(() => verifyTransaction(jws(mixed, TX), opts(mixed)))).toBe('bad_chain');
  });

  it('rejects a signature made by another key than the leaf', () => {
    const chain = makeChain();
    const other = party('x');
    const h = b64u({ alg: 'ES256', x5c: chain.x5c });
    const p = b64u(TX);
    const sig = sign('sha256', Buffer.from(`${h}.${p}`), { key: other.key, dsaEncoding: 'ieee-p1363' });
    expect(codeOf(() => verifyTransaction(`${h}.${p}.${sig.toString('base64url')}`, opts(chain)))).toBe('bad_signature');
  });
});

describe('the embedded Apple root', () => {
  it('embeds a certificate that hashes to the pinned fingerprint (Apple Root CA - G3)', () => {
    const der = Buffer.from(APPLE_ROOT_CA_G3_DER_BASE64, 'base64');
    expect(createHash('sha256').update(der).digest('hex')).toBe(APPLE_ROOT_CA_G3_SHA256);
    expect(APPLE_ROOT_CA_G3_SHA256).toMatch(/^[0-9a-f]{64}$/);
    const cert = new X509Certificate(der);
    expect(cert.subject).toContain('CN=Apple Root CA - G3');
    expect(cert.issuer).toBe(cert.subject);
    expect(cert.verify(cert.publicKey)).toBe(true);
  });

  it('refuses a chain that ends at another root than the embedded one (wrong_root)', () => {
    const chain = makeChain();
    const options: VerifyOptions = { environments: ['Sandbox'], now: NOW };
    expect(codeOf(() => verifyTransaction(jws(chain, TX), options))).toBe('wrong_root');
  });

  it('accepts the pinned anchor by its own fingerprint and refuses a wrong fingerprint', () => {
    const chain = makeChain();
    const fingerprint = createHash('sha256').update(chain.root.der).digest('hex');
    expect(verifyTransaction(jws(chain, TX), opts(chain, { root: { der: chain.root.der, sha256: fingerprint } })).productId).toBe('explore_monthly');
    const wrong = (fingerprint.startsWith('0') ? '1' : '0') + fingerprint.slice(1);
    expect(codeOf(() => verifyTransaction(jws(chain, TX), opts(chain, { root: { der: chain.root.der, sha256: wrong } })))).toBe('root_not_configured');
  });

  it('stays closed while a root certificate or its fingerprint is empty', () => {
    const chain = makeChain();
    const empty = { der: Buffer.alloc(0), sha256: '' };
    expect(codeOf(() => verifyTransaction(jws(chain, TX), opts(chain, { root: empty })))).toBe('root_not_configured');
  });

  it('rejects a supplied root whose bytes do not match the given fingerprint', () => {
    const chain = makeChain();
    const bad = { der: chain.root.der, sha256: '00'.repeat(32) };
    expect(codeOf(() => verifyTransaction(jws(chain, TX), opts(chain, { root: bad })))).toBe('root_not_configured');
  });

  it('rejects an empty fingerprint', () => {
    const chain = makeChain();
    expect(codeOf(() => verifyTransaction(jws(chain, TX), opts(chain, { root: { der: chain.root.der, sha256: '' } })))).toBe('root_not_configured');
  });
});

describe('non-string input', () => {
  it('is malformed, not a TypeError', () => {
    const chain = makeChain();
    for (const bad of [undefined, null, 42, {}, ["a.b.c"]] as unknown[]) {
      expect(codeOf(() => verifyTransaction(bad as string, opts(chain)))).toBe('malformed');
    }
  });
});

describe('verifyRenewalInfo', () => {
  const RENEWAL = {
    originalTransactionId: '2000000123456789',
    environment: 'Sandbox',
    signedDate: 1_790_000_000_000,
    autoRenewStatus: 1,
    gracePeriodExpiresDate: 1_800_100_000_000,
    other: 'ignored',
  };
  it('decodes the grace period and ignores unknown fields', () => {
    const chain = makeChain();
    expect(verifyRenewalInfo(jws(chain, RENEWAL), opts(chain))).toEqual({
      originalTransactionId: '2000000123456789',
      environment: 'Sandbox',
      signedDate: 1_790_000_000_000,
      autoRenewStatus: 1,
      gracePeriodExpiresDate: 1_800_100_000_000,
    });
  });
  it('rejects a wrong environment, a tampered payload and a wrong root', () => {
    const chain = makeChain();
    expect(codeOf(() => verifyRenewalInfo(jws(chain, { ...RENEWAL, environment: 'Production' }), opts(chain)))).toBe('wrong_environment');
    const [h = '', , s = ''] = jws(chain, RENEWAL).split('.');
    expect(codeOf(() => verifyRenewalInfo(`${h}.${b64u({ ...RENEWAL, autoRenewStatus: 0 })}.${s}`, opts(chain)))).toBe('bad_signature');
    expect(codeOf(() => verifyRenewalInfo(jws(chain, RENEWAL), opts(chain, { root: makeChain().root })))).toBe('wrong_root');
  });
});

describe('verifyNotification', () => {
  const NOTE = {
    notificationType: 'DID_RENEW',
    subtype: 'BILLING_RECOVERY',
    notificationUUID: '7d1a3d5e-0000-4000-8000-000000000001',
    signedDate: 1_790_000_000_000,
    version: '2.0',
    data: { bundleId: APP_BUNDLE_ID, environment: 'Sandbox', signedTransactionInfo: 'a.b.c', extra: 1 },
  };

  it('decodes the envelope and leaves the inner JWS for the caller', () => {
    const chain = makeChain();
    expect(verifyNotification(jws(chain, NOTE), opts(chain))).toEqual({
      notificationType: 'DID_RENEW',
      subtype: 'BILLING_RECOVERY',
      notificationUUID: '7d1a3d5e-0000-4000-8000-000000000001',
      signedDate: 1_790_000_000_000,
      bundleId: APP_BUNDLE_ID,
      environment: 'Sandbox',
      signedTransactionInfo: 'a.b.c',
    });
  });

  it('rejects a wrong bundle id, a wrong environment and a tampered payload', () => {
    const chain = makeChain();
    expect(codeOf(() => verifyNotification(jws(chain, { ...NOTE, data: { ...NOTE.data, bundleId: 'x.y' } }), opts(chain)))).toBe('wrong_bundle_id');
    expect(codeOf(() => verifyNotification(jws(chain, { ...NOTE, data: { ...NOTE.data, environment: 'Production' } }), opts(chain)))).toBe('wrong_environment');
    const [h = '', , s = ''] = jws(chain, NOTE).split('.');
    expect(codeOf(() => verifyNotification(`${h}.${b64u({ ...NOTE, notificationType: 'REFUND' })}.${s}`, opts(chain)))).toBe('bad_signature');
  });
});
