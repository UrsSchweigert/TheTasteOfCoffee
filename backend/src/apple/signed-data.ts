// Verification of App Store signed data (task M4-T9, ADR 0046 point 7): a JWS with
// ES256 whose `x5c` header holds leaf, intermediate and Apple's root. Only node:crypto
// and zod; no network, no secret, no SDK (invariants 7 and 8).
//
// Fail closed: every failure throws an AppleSignedDataError with a fixed code. The
// error carries nothing of the input (no message text from the payload, no cause), and
// this module never logs.
import { X509Certificate, createHash, timingSafeEqual, verify } from 'node:crypto';
import { z } from 'zod';

/** The app's bundle id; a payload for another app is rejected. */
export const APP_BUNDLE_ID = 'app.cupmark.Cupmark';

/**
 * Apple Root CA - G3, DER, base64. PUBLIC certificate, NOT YET SUPPLIED: the session that
 * wrote this module had no network and the bytes must not be invented.
 *
 * BOTH this constant AND `APPLE_ROOT_CA_G3_SHA256` below must be supplied by the owner and
 * checked against https://www.apple.com/certificateauthority/ (AppleRootCA-G3.cer,
 * `base64 -w0`; fingerprint as Apple publishes it; human issue #236). While either is
 * empty, verification fails closed with `root_not_configured`.
 */
export const APPLE_ROOT_CA_G3_DER_BASE64 = '';

/**
 * SHA-256 fingerprint of Apple Root CA - G3 (hex, no colons), to be copied from Apple's
 * published value. Deliberately empty: no value from memory is kept. The embedded
 * certificate must hash to it, so a wrong paste fails closed.
 */
export const APPLE_ROOT_CA_G3_SHA256 = '';

/** The largest JWS accepted, in characters; checked before any parsing. */
export const MAX_JWS_LENGTH = 64 * 1024;

// Apple's marker extensions (they match Apple's App Store Server Library, confirmed by the reviewer).
/** Leaf: "Mac App Store Receipt Signing" marker, used for App Store signed data. */
export const LEAF_MARKER_OID = '1.2.840.113635.100.6.11.1';
/** Intermediate: Apple Worldwide Developer Relations certificate marker. */
export const INTERMEDIATE_MARKER_OID = '1.2.840.113635.100.6.2.1';

export type AppleSignedDataErrorCode =
  | 'malformed'
  | 'bad_algorithm'
  | 'missing_chain'
  | 'root_not_configured'
  | 'wrong_root'
  | 'bad_chain'
  | 'certificate_not_valid_now'
  | 'missing_marker'
  | 'bad_signature'
  | 'wrong_bundle_id'
  | 'wrong_environment'
  | 'bad_payload';

/** A verification failure. The message is the code; nothing of the input is kept. */
export class AppleSignedDataError extends Error {
  readonly code: AppleSignedDataErrorCode;
  constructor(code: AppleSignedDataErrorCode) {
    super(code);
    this.name = 'AppleSignedDataError';
    this.code = code;
  }
}

export type AppleEnvironment = 'Sandbox' | 'Production';

export interface RootCertificate {
  readonly der: Buffer;
  /** Expected SHA-256 of `der`, hex without colons. */
  readonly sha256: string;
}

export interface VerifyOptions {
  /** The environments the stage accepts (ADR 0046: dev Sandbox; prod Production and Sandbox). */
  readonly environments: readonly AppleEnvironment[];
  /** The verification time; injected for tests. */
  readonly now: Date;
  /** Test override of the embedded root. */
  readonly root?: RootCertificate;
  /** Test override of the bundle id. */
  readonly bundleId?: string;
}

function embeddedRoot(): RootCertificate {
  return { der: Buffer.from(APPLE_ROOT_CA_G3_DER_BASE64, 'base64'), sha256: APPLE_ROOT_CA_G3_SHA256 };
}

function fail(code: AppleSignedDataErrorCode): never {
  throw new AppleSignedDataError(code);
}

function base64urlDecode(part: string): Buffer {
  if (!/^[A-Za-z0-9_-]*$/.test(part)) return fail('malformed');
  return Buffer.from(part, 'base64url');
}

function parseJsonObject(bytes: Buffer, code: AppleSignedDataErrorCode): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    return fail(code);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail(code);
  return value as Record<string, unknown>;
}

// A minimal DER reader, enough to list the extension object ids of a certificate.
interface Tlv {
  readonly tag: number;
  readonly start: number;
  readonly end: number;
}

function readTlv(buf: Buffer, offset: number): Tlv {
  if (offset + 2 > buf.length) return fail('bad_chain');
  const tag = buf[offset] ?? 0;
  let length = buf[offset + 1] ?? 0;
  let start = offset + 2;
  if (length & 0x80) {
    const n = length & 0x7f;
    if (n < 1 || n > 4 || start + n > buf.length) return fail('bad_chain');
    length = 0;
    for (let i = 0; i < n; i++) length = length * 256 + (buf[start + i] ?? 0);
    start += n;
  }
  const end = start + length;
  if (end > buf.length) return fail('bad_chain');
  return { tag, start, end };
}

function children(buf: Buffer, parent: Tlv): Tlv[] {
  const out: Tlv[] = [];
  let at = parent.start;
  while (at < parent.end) {
    const child = readTlv(buf, at);
    out.push(child);
    at = child.end;
  }
  return out;
}

function oidToString(buf: Buffer, tlv: Tlv): string {
  const bytes = buf.subarray(tlv.start, tlv.end);
  const arcs: number[] = [];
  let value = 0;
  for (const byte of bytes) {
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      arcs.push(value);
      value = 0;
    }
  }
  const first = arcs.shift() ?? 0;
  const head = first < 80 ? [Math.floor(first / 40), first % 40] : [2, first - 80];
  return [...head, ...arcs].join('.');
}

function extensionOids(der: Buffer): ReadonlySet<string> {
  const cert = readTlv(der, 0);
  const tbs = children(der, cert)[0];
  if (tbs?.tag !== 0x30) return fail('bad_chain');
  const oids = new Set<string>();
  for (const field of children(der, tbs)) {
    if (field.tag !== 0xa3) continue; // [3] EXPLICIT extensions
    const list = children(der, field)[0];
    if (list?.tag !== 0x30) return fail('bad_chain');
    for (const extension of children(der, list)) {
      const oid = children(der, extension)[0];
      if (oid?.tag === 0x06) oids.add(oidToString(der, oid));
    }
  }
  return oids;
}

function sameBytes(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

function parseCertificate(der: Buffer): X509Certificate {
  try {
    return new X509Certificate(der);
  } catch {
    return fail('bad_chain');
  }
}

function validAt(cert: X509Certificate, now: Date): boolean {
  return now.getTime() >= Date.parse(cert.validFrom) && now.getTime() <= Date.parse(cert.validTo);
}

function checkChain(x5c: readonly string[], root: RootCertificate, now: Date): X509Certificate {
  if (x5c.length !== 3) return fail('missing_chain');
  const rootDigest = createHash('sha256').update(root.der).digest();
  if (!sameBytes(rootDigest, Buffer.from(root.sha256, 'hex'))) return fail('root_not_configured');

  const ders = x5c.map((entry) => {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(entry)) return fail('bad_chain');
    return Buffer.from(entry, 'base64');
  });
  const [leafDer, intermediateDer, rootDer] = ders as [Buffer, Buffer, Buffer];
  // The chain's root must be exactly the pinned root.
  if (!sameBytes(rootDer, root.der)) return fail('wrong_root');

  const leaf = parseCertificate(leafDer);
  const intermediate = parseCertificate(intermediateDer);
  const rootCert = parseCertificate(rootDer);

  if (![rootCert, intermediate, leaf].every((cert) => validAt(cert, now))) return fail('certificate_not_valid_now');

  // Top-down: the root vouches for the intermediate before the intermediate's key is used.
  if (!intermediate.checkIssued(rootCert) || !intermediate.verify(rootCert.publicKey)) return fail('bad_chain');
  if (!intermediate.ca) return fail('bad_chain');
  if (!extensionOids(intermediateDer).has(INTERMEDIATE_MARKER_OID)) return fail('missing_marker');

  if (!leaf.checkIssued(intermediate) || !leaf.verify(intermediate.publicKey)) return fail('bad_chain');
  if (leaf.ca) return fail('bad_chain');
  if (leaf.publicKey.asymmetricKeyType !== 'ec' || leaf.publicKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    return fail('bad_chain');
  }
  if (!extensionOids(leafDer).has(LEAF_MARKER_OID)) return fail('missing_marker');
  return leaf;
}

const HeaderSchema = z.object({ alg: z.unknown().optional(), x5c: z.unknown().optional() });

/** Verifies the JWS (chain, algorithm, signature) and returns its payload object. */
function verifyJws(jws: string, options: VerifyOptions): Record<string, unknown> {
  if (typeof jws !== 'string' || jws.length > MAX_JWS_LENGTH) return fail('malformed');
  const parts = jws.split('.');
  if (parts.length !== 3) return fail('malformed');
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = HeaderSchema.safeParse(parseJsonObject(base64urlDecode(headerPart), 'malformed'));
  if (!header.success) return fail('malformed');
  if (header.data.alg !== 'ES256') return fail('bad_algorithm');
  const x5c = z.array(z.string()).safeParse(header.data.x5c);
  if (!x5c.success || x5c.data.length === 0) return fail('missing_chain');

  const leaf = checkChain(x5c.data, options.root ?? embeddedRoot(), options.now);

  const signature = base64urlDecode(signaturePart);
  const ok = ((): boolean => {
    try {
      return (
        verify(
          'sha256',
          Buffer.from(`${headerPart}.${payloadPart}`, 'ascii'),
          { key: leaf.publicKey, dsaEncoding: 'ieee-p1363' },
          signature,
        )
      );
    } catch {
      return false;
    }
  })();
  if (!ok) return fail('bad_signature');
  return parseJsonObject(base64urlDecode(payloadPart), 'bad_payload');
}

function checkApp(bundleId: string, environment: AppleEnvironment, options: VerifyOptions): void {
  if (bundleId !== (options.bundleId ?? APP_BUNDLE_ID)) fail('wrong_bundle_id');
  if (!options.environments.includes(environment)) fail('wrong_environment');
}

const EnvironmentSchema = z.enum(['Sandbox', 'Production']);

// Unknown fields are ignored (zod objects strip them).
const TransactionSchema = z.object({
  originalTransactionId: z.string().min(1),
  transactionId: z.string().min(1).optional(),
  productId: z.string().min(1),
  bundleId: z.string(),
  environment: EnvironmentSchema,
  type: z.string().min(1),
  expiresDate: z.number().int().optional(),
  revocationDate: z.number().int().optional(),
  signedDate: z.number().int(),
});
export type AppleTransaction = z.infer<typeof TransactionSchema>;

const NotificationSchema = z.object({
  notificationType: z.string().min(1),
  subtype: z.string().min(1).optional(),
  notificationUUID: z.string().min(1),
  signedDate: z.number().int(),
  data: z.object({
    bundleId: z.string(),
    environment: EnvironmentSchema,
    signedTransactionInfo: z.string().min(1).optional(),
    signedRenewalInfo: z.string().min(1).optional(),
  }),
});

export interface AppleNotification {
  readonly notificationType: string;
  readonly subtype?: string | undefined;
  readonly notificationUUID: string;
  readonly signedDate: number;
  readonly bundleId: string;
  readonly environment: AppleEnvironment;
  /** UNVERIFIED inner JWS. Never trust it before verifyTransaction has accepted it. */
  readonly signedTransactionInfo?: string | undefined;
  /** UNVERIFIED inner JWS. Never trust it before verifyRenewalInfo has accepted it. */
  readonly signedRenewalInfo?: string | undefined;
}

/** Verifies a signed transaction (JWS) and returns the fields the backend needs. */
export function verifyTransaction(jws: string, options: VerifyOptions): AppleTransaction {
  const parsed = TransactionSchema.safeParse(verifyJws(jws, options));
  if (!parsed.success) return fail('bad_payload');
  checkApp(parsed.data.bundleId, parsed.data.environment, options);
  return parsed.data;
}

/** Verifies a Server Notification v2 signed payload and returns its envelope. */
export function verifyNotification(jws: string, options: VerifyOptions): AppleNotification {
  const parsed = NotificationSchema.safeParse(verifyJws(jws, options));
  if (!parsed.success) return fail('bad_payload');
  const { data, ...rest } = parsed.data;
  checkApp(data.bundleId, data.environment, options);
  return { ...rest, ...data };
}

// Apple's renewal info has no bundle id; trust rests on the chain, the signature and the environment.
const RenewalInfoSchema = z.object({
  originalTransactionId: z.string().min(1),
  environment: EnvironmentSchema,
  signedDate: z.number().int(),
  autoRenewProductId: z.string().min(1).optional(),
  autoRenewStatus: z.number().int().optional(),
  gracePeriodExpiresDate: z.number().int().optional(),
});
export type AppleRenewalInfo = z.infer<typeof RenewalInfoSchema>;

/** Verifies a signed renewal info (JWS) and returns the fields the backend needs (grace period). */
export function verifyRenewalInfo(jws: string, options: VerifyOptions): AppleRenewalInfo {
  const parsed = RenewalInfoSchema.safeParse(verifyJws(jws, options));
  if (!parsed.success) return fail('bad_payload');
  if (!options.environments.includes(parsed.data.environment)) return fail('wrong_environment');
  return parsed.data;
}
