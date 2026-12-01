// Shared fixtures of the Apple signed-data tests (M4-T9, reused by M4-T10): a chain generated
// with node:crypto and a small DER writer, and a JWS signer. No Apple certificate, no secret.
import { createHash, createSign, generateKeyPairSync, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { INTERMEDIATE_MARKER_OID, LEAF_MARKER_OID } from '../../src/apple/signed-data.ts';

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

export interface Party {
  readonly key: KeyObject;
  readonly publicKey: KeyObject;
  readonly cn: string;
}
export const party = (cn: string, namedCurve = 'prime256v1'): Party => {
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
export const NOW = new Date('2026-12-01T12:00:00Z');
export const YEAR = 365 * 86_400_000;
export const valid = { from: new Date(NOW.getTime() - YEAR), to: new Date(NOW.getTime() + YEAR) };

export interface Chain {
  readonly leaf: Party;
  readonly x5c: string[];
  readonly root: { der: Buffer; sha256: string };
}
export interface ChainOptions {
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
export function makeChain(o: ChainOptions = {}): Chain {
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

export const b64u = (v: unknown): string => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
export function jws(chain: Chain, payload: unknown, header: Record<string, unknown> = {}): string {
  const h = b64u({ alg: 'ES256', x5c: chain.x5c, ...header });
  const p = b64u(payload);
  const sig = sign('sha256', Buffer.from(`${h}.${p}`), { key: chain.leaf.key, dsaEncoding: 'ieee-p1363' });
  return `${h}.${p}.${sig.toString('base64url')}`;
}

