// The one adapter of the coach's model port: the active Claude Haiku model (model-setting.ts) through Amazon Bedrock (ADR 0078 points 7 to 9 and the addendum of 2026-12-08). The AWS SDK only, no key (the
// function's IAM role signs), the region and the EU inference profile from the stage
// configuration, checked against the approved pair before a client exists and again when the
// adapter is made. The SDK makes exactly one attempt (`maxAttempts: 1`): a retry could bill
// twice. The call has its own deadline below the API's (the caller's AbortSignal).
//
// Nothing is logged here: no prompt, no answer, no token, no SDK message (which may echo the
// request). A failure becomes a CoachModelError with a fixed kind and the SDK error's class name.
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { ConverseCommandInput, ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import { MAX_OUTPUT_TOKENS_LIMIT, assertApprovedModel } from './config.ts';
import type { CoachConfig } from './config.ts';
import { CoachModelError } from './model-client.ts';
import type { CoachModelClient, CoachModelRequest, CoachModelResponse, ModelFailureKind } from './model-client.ts';

/** What the adapter needs of the SDK client: one `send`. Replaceable in tests. */
export interface CoachBedrockSender {
  send(command: ConverseCommand, options: { abortSignal: AbortSignal }): Promise<ConverseCommandOutput>;
}

type ModelSettings = Pick<CoachConfig, 'region' | 'modelId' | 'maxOutputTokens'>;

function assertSettings(config: ModelSettings): void {
  assertApprovedModel(config.region, config.modelId);
  if (!Number.isInteger(config.maxOutputTokens) || config.maxOutputTokens < 1 || config.maxOutputTokens > MAX_OUTPUT_TOKENS_LIMIT) {
    throw new RangeError(`the output cap is above ${String(MAX_OUTPUT_TOKENS_LIMIT)} tokens`);
  }
}

/** A Bedrock runtime client in the approved region, with no SDK retries. Throws before any client exists if the configuration is not the approved one. */
export function newCoachBedrockClient(config: ModelSettings): BedrockRuntimeClient {
  assertSettings(config);
  return new BedrockRuntimeClient({ region: config.region, maxAttempts: 1 });
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'Error';
}

function failureKind(error: unknown, signal: AbortSignal): ModelFailureKind {
  const name = errorName(error);
  if (signal.aborted || name === 'AbortError' || name === 'TimeoutError') return 'timeout';
  if (name === 'ThrottlingException' || name === 'ServiceQuotaExceededException' || name === 'TooManyRequestsException') return 'throttle';
  return 'error';
}

export function createCoachBedrockModelClient(sender: CoachBedrockSender, config: ModelSettings): CoachModelClient {
  // Checked again here, so an adapter made from another sender cannot be pointed elsewhere or above the cap.
  assertSettings(config);
  return {
    async explain(request: CoachModelRequest): Promise<CoachModelResponse> {
      const input: ConverseCommandInput = {
        modelId: config.modelId,
        system: [{ text: request.system }],
        messages: [{ role: 'user', content: [{ text: request.user }] }],
        inferenceConfig: { maxTokens: config.maxOutputTokens, temperature: 0.3 },
      };
      let response: ConverseCommandOutput;
      try {
        response = await sender.send(new ConverseCommand(input), { abortSignal: request.signal });
      } catch (error) {
        throw new CoachModelError(failureKind(error, request.signal), errorName(error));
      }
      const inputTokens = response.usage?.inputTokens;
      const outputTokens = response.usage?.outputTokens;
      // Without token counts the cost is unknown: the caller keeps the reserved worst case.
      if (inputTokens === undefined || outputTokens === undefined) throw new CoachModelError('error', 'UsageMissing');
      const text = response.output?.message?.content?.map((block) => block.text ?? '').join('') ?? '';
      return { text, stopReason: response.stopReason ?? 'unknown', usage: { inputTokens, outputTokens } };
    },
  };
}
