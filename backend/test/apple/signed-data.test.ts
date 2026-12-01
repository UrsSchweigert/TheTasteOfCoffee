// Apple signed-data verification (M4-T9). The chains are generated here with node:crypto
// and a small DER writer; no Apple certificate and no secret is involved.
import { createHash, createSign, generateKeyPairSync, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  APPLE_ROOT_CA_G3_DER_BASE64,
  MAX_JWS_LENGTH,
  APP_BUNDLE_ID,
  AppleSignedDataError,
  INTERMEDIATE_MARKER_OID,
  LEAF_MARKER_OID,
  verifyNotification,
  verifyRenewalInfo,
  verifyTransaction,
} from '../../src/apple/signed-data.ts';
import type { AppleSignedDataErrorCode, VerifyOptions } from '../../src/apple/signed-data.ts';

// ---- DER writer ----
function tlv(tag: number, ...content: Buffer[]): Buffer {
  const body = Buffer.concat(content);
  let len: Buffer;
  if (body.length < 128) len = Buffer.from([body.length]);
  else if (body.length < 256) len = Buffer.from([0x81, body.length]);
  else len = Buffer.from([0x82, body.length >> 8, body.length & 0xff]);
  return Buffer.concat([Buffer.from([tag]), len, body]);
}
function oid(dotted: string): Buffer {
  const arcs = dotted.split('.').map(Number);
  const bytes: number[] = [(arcs[0] ?? 0) * 40 + (arcs[1] ?? 0)];
  for (const arc of arcs.slice(2)) {
    const chunk = [arc & 0x7f];
    for (let v = arc >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}
const seq = (...c: Buffer[]): Buffer => tlv(0x30, ...c);
function name(cn: string): Buffer {
  return seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn)))));
}
function utc(d: Date): Buffer {
  const s = d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z';
  return tlv(0x17, Buffer.from(s));
}
function extension(id: string, value: Buffer, critical = false): Buffer {
  return seq(oid(id), ...(critical ? [tlv(0x01, Buffer.from([0xff]))] : []), tlv(0x04, value));
}

interface Party {
  readonly key: KeyObject;
  readonly publicKey: KeyObject;
  readonly cn: string;
}
const party = (cn: string, namedCurve = 'prime256v1'): Party => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve });
  return { key: privateKey, publicKey, cn };
};

function certificate(subject: Party, issuer: Party, o: { from: Date; to: Date; ca: boolean; marker?: string; issuerName?: string }): Buffer {
  const exts = [
    extension('2.5.29.19', seq(...(o.ca ? [tlv(0x01, Buffer.from([0xff]))] : [])), true),
    ...(o.marker ? [extension(o.marker, Buffer.from([0x05, 0x00]))] : []),
  ];
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, Buffer.from([1, Math.floor(Math.random() * 120)])),
    seq(oid('1.2.840.10045.4.3.2')),
    name(o.issuerName ?? issuer.cn),
    seq(utc(o.from), utc(o.to)),
    name(subject.cn),
    subject.publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, seq(...exts)),
  );
  const signature = createSign('sha256').update(tbs).sign(issuer.key);
  return seq(tbs, seq(oid('1.2.840.10045.4.3.2')), tlv(0x03, Buffer.from([0]), signature));
}

// ---- chains ----
const NOW = new Date('2026-12-01T12:00:00Z');
const YEAR = 365 * 86_400_000;
const valid = { from: new Date(NOW.getTime() - YEAR), to: new Date(NOW.getTime() + YEAR) };

interface Chain {
  readonly leaf: Party;
  readonly x5c: string[];
  readonly root: { der: Buffer; sha256: string };
}
interface ChainOptions {
  leafValid?: { from: Date; to: Date };
  interValid?: { from: Date; to: Date };
  rootValid?: { from: Date; to: Date };
  leafMarker?: string | undefined;
  interMarker?: string | undefined;
  interCa?: boolean;
  leafCa?: boolean;
  leafCurve?: string;
  /** The leaf is signed by another key that carries the intermediate's name. */
  leafSignedByImpostor?: boolean;
  /** The leaf is signed by the real intermediate but names another issuer. */
  leafIssuerName?: string;
  /** The intermediate names another issuer than the root. */
  interIssuerName?: string;
  extraIntermediate?: boolean;
}
function makeChain(o: ChainOptions = {}): Chain {
  const root = party('Test Root');
  const inter = party('Test Intermediate');
  const leaf = party('Test Leaf', o.leafCurve);
  const rootDer = certificate(root, root, { ...(o.rootValid ?? valid), ca: true });
  const interDer = certificate(inter, root, {
    ...(o.interValid ?? valid),
    ca: o.interCa ?? true,
    ...('interMarker' in o ? (o.interMarker === undefined ? {} : { marker: o.interMarker }) : { marker: INTERMEDIATE_MARKER_OID }),
    ...(o.interIssuerName === undefined ? {} : { issuerName: o.interIssuerName }),
  });
  const leafIssuer = o.leafSignedByImpostor ? party('Test Intermediate') : inter;
  const leafDer = certificate(leaf, leafIssuer, {
    ...(o.leafValid ?? valid),
    ca: o.leafCa ?? false,
    ...(o.leafIssuerName === undefined ? {} : { issuerName: o.leafIssuerName }),
    ...('leafMarker' in o ? (o.leafMarker === undefined ? {} : { marker: o.leafMarker }) : { marker: LEAF_MARKER_OID }),
  });
  const chain = [leafDer, interDer, ...(o.extraIntermediate ? [interDer] : []), rootDer];
  return {
    leaf,
    x5c: chain.map((d) => d.toString('base64')),
    root: { der: rootDer, sha256: createHash('sha256').update(rootDer).digest('hex') },
  };
}

const b64u = (v: unknown): string => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function jws(chain: Chain, payload: unknown, header: Record<string, unknown> = {}): string {
  const h = b64u({ alg: 'ES256', x5c: chain.x5c, ...header });
  const p = b64u(payload);
  const sig = sign('sha256', Buffer.from(`${h}.${p}`), { key: chain.leaf.key, dsaEncoding: 'ieee-p1363' });
  return `${h}.${p}.${sig.toString('base64url')}`;
}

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
  it('fails closed with root_not_configured while no certificate and fingerprint are embedded', () => {
    expect(APPLE_ROOT_CA_G3_DER_BASE64).toBe('');
    const chain = makeChain();
    const options: VerifyOptions = { environments: ['Sandbox'], now: NOW };
    expect(codeOf(() => verifyTransaction(jws(chain, TX), options))).toBe('root_not_configured');
  });
  // TODO once the root is embedded (human issue #236): a test that a chain with another
  // root gives wrong_root, and that the embedded bytes hash to the published fingerprint.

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
