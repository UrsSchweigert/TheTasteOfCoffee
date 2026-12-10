// The model port of the capture analysis (M11-T6; ADR 0088 point 10). The runner knows
// this interface only; tests give it a fake, and the one adapter (bedrock-client.ts)
// calls Amazon Bedrock. Photos go in, an untrusted JSON value and the token counts come
// out; nothing about the operator, the visit or the shop is ever part of a request.
import { z } from 'zod';

export interface ModelRequest {
  /** The fixed instruction (instruction.ts), the same for every bag of a vocabulary version. */
  readonly instruction: string;
  /** The stripped JPEGs of one bag, in photo order; the model names a photo by its position in this list. */
  readonly images: readonly Uint8Array[];
  /** Fires at the call's deadline. */
  readonly signal: AbortSignal;
}

export interface ModelResponse {
  /** What the model said, parsed as JSON; `undefined` when it was not JSON. Untrusted: the runner validates it. */
  readonly output: unknown;
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
}

export interface ModelClient {
  readBag(request: ModelRequest): Promise<ModelResponse>;
}

/** The model call failed (network, throttling, a refusal, the deadline). Carries a class name only, never a message or a payload. */
export class ModelCallError extends Error {
  public override readonly name = 'ModelCallError';
}

/** The vocabulary attributes a reading may carry, as the model writes them: raw strings, checked later against the vocabulary. */
const RawValue = z.string().min(1).max(64).nullish();

/**
 * What one bag's reading may hold. Unknown keys are dropped when parsing (`z.object` strips them), so nothing
 * the model adds on its own is ever stored. `name` and `maker` are the only free text and are length-bounded here
 * and again in the mapper (ADR 0088 point 12).
 */
export const BagReadingSchema = z.object({
  attributes: z
    .object({
      process: RawValue,
      roast_level: RawValue,
      origin: RawValue,
      species: RawValue,
      variety: RawValue,
    })
    .nullish(),
  ean: z.string().max(32).nullish(),
  /** One entry per image, by position (0 is the first image sent). */
  photos: z.array(z.object({ position: z.int().min(0).max(5), person_in_photo: z.boolean() })).max(6),
  name: z.string().max(400).nullish(),
  maker: z.string().max(400).nullish(),
});
export type BagReading = z.infer<typeof BagReadingSchema>;
