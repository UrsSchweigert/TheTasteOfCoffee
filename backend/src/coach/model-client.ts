// The coach's model port (M15-T5; ADR 0078 points 5, 7 and 9). The service knows this
// interface only; tests give it a fake, and the one adapter (bedrock-client.ts) calls Amazon
// Bedrock. The fixed prompt goes in; the model's raw text, its stop reason and the token counts
// come out. Nothing about the person is ever part of a request.

export interface CoachModelRequest {
  readonly system: string;
  readonly user: string;
  /** Fires at the call's deadline (below the API's timeout). */
  readonly signal: AbortSignal;
}

export interface CoachModelResponse {
  /** The model's text, untrusted: the answer form check (answer.ts) decides what of it is kept. */
  readonly text: string;
  /** The model's stop reason; only `end_turn` is a complete answer. */
  readonly stopReason: string;
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
}

export interface CoachModelClient {
  explain(request: CoachModelRequest): Promise<CoachModelResponse>;
}

/** How a model call failed: these count for the error brake (addendum section 5). */
export type ModelFailureKind = 'error' | 'timeout' | 'throttle';

/** The model call failed. Carries a fixed kind and an error class name only, never a message or a payload. */
export class CoachModelError extends Error {
  public override readonly name = 'CoachModelError';
  public readonly kind: ModelFailureKind;
  /** The SDK error's class name, if it is a plain identifier. */
  public readonly errorClass: string;

  public constructor(kind: ModelFailureKind, errorClass: string) {
    super(`model call failed: ${kind}`);
    this.kind = kind;
    this.errorClass = /^[A-Za-z]{1,64}$/.test(errorClass) ? errorClass : 'Error';
  }
}
