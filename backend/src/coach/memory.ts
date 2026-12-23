// The sealed memory of a brew step (ADR 0115): the earlier questions and answers of one step, encrypted with the
// random key of the brew session, so that the app can hand them back and can neither read, change nor make them.
//
// The block is base64url of: one version byte, a 12-byte random IV, the AES-256-GCM ciphertext and the 16-byte tag.
// The bound data is the version, the session, the method, the step, the step index and the language, so a block of
// another step, brew or language does not open; another person has no key for the session.
//
// Pure apart from the random IV. Nothing here logs, and no failure carries any of the content: a block that does not
// open is just undefined. The block and what is in it must never reach a log, an error, a metric or the table.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { CoachBrewStepRequest } from '../generated/contract.ts';

/** The most earlier exchanges of one step: a question and its first follow-up, so that a second one is understood. */
export const MAX_EXCHANGES = 2;

const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const ALGORITHM = 'aes-256-gcm';

/** One answered question of the step. */
export interface Exchange {
  readonly question: string;
  readonly answer: string;
}

/** What a block is bound to. */
export interface MemoryContext extends Pick<CoachBrewStepRequest, 'method' | 'step' | 'step_index' | 'language'> {
  readonly session: string;
}

const Exchanges = z.array(z.strictObject({ question: z.string(), answer: z.string() })).min(1).max(MAX_EXCHANGES);

function boundData(context: MemoryContext): Buffer {
  return Buffer.from(JSON.stringify([VERSION, context.session, context.method, context.step, context.step_index, context.language]), 'utf8');
}

/** The block of 1 to MAX_EXCHANGES exchanges, oldest first. */
export function sealMemory(key: Uint8Array, context: MemoryContext, exchanges: readonly Exchange[]): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(boundData(context));
  const plain = JSON.stringify(exchanges.map(({ question, answer }) => ({ question, answer })));
  const sealed = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, sealed, cipher.getAuthTag()]).toString('base64url');
}

/** The exchanges of a block this server sealed with this key for this context, unchanged; undefined for anything else. */
export function openMemory(key: Uint8Array, context: MemoryContext, block: string): readonly Exchange[] | undefined {
  const bytes = Buffer.from(block, 'base64url');
  // The decoder ignores stray trailing bits: only the one spelling that was sealed is the block.
  if (bytes.toString('base64url') !== block) return undefined;
  if (bytes.length <= 1 + IV_BYTES + TAG_BYTES || bytes[0] !== VERSION) return undefined;
  try {
    const decipher = createDecipheriv(ALGORITHM, key, bytes.subarray(1, 1 + IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(boundData(context));
    decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
    const plain = Buffer.concat([decipher.update(bytes.subarray(1 + IV_BYTES, bytes.length - TAG_BYTES)), decipher.final()]);
    const parsed = Exchanges.safeParse(JSON.parse(plain.toString('utf8')) as unknown);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
