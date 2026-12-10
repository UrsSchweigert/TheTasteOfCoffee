// The one adapter of the ModelClient port: Claude through Amazon Bedrock (M11-T6; ADR 0088
// point 13, ADR 0078). The AWS SDK only, no key (the function's IAM role signs), the region
// and model id from the stage's configuration. The configuration is checked before a client
// exists: a region outside the EU, or a global or non-EU inference profile, is refused
// (CLAUDE.md invariant 6). Bedrock invocation logging is an account setting this repository
// never changes. Nothing is logged here: no request, no answer, no token.
//
// Nothing calls this in a test: tests pass a fake `send`. The wiring of a real client is
// M11-T14 (dark until the owner approves a dev deploy that may reach the model).
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { ConverseCommandInput, ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import { assertEuModel } from './config.ts';
import type { AnalysisConfig } from './config.ts';
import { ModelCallError } from './model-client.ts';
import type { ModelClient, ModelRequest, ModelResponse } from './model-client.ts';

/** What the adapter needs of the SDK client: one `send`. Replaceable in tests. */
export interface BedrockSender {
  send(command: ConverseCommand, options: { abortSignal: AbortSignal }): Promise<ConverseCommandOutput>;
}

/** A Bedrock runtime client bound to the configured EU region; throws before any client exists if the configuration is not EU. */
export function newBedrockSender(config: Pick<AnalysisConfig, 'region' | 'modelId'>): BedrockSender {
  assertEuModel(config.region, config.modelId);
  return new BedrockRuntimeClient({ region: config.region });
}

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
}

/** The JSON object in the model's text: the text itself, or the span from the first `{` to the last `}` (a model may wrap it in a code fence). */
export function parseJsonText(text: string): unknown {
  const attempt = (candidate: string): unknown => {
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      return undefined;
    }
  };
  const whole = attempt(text.trim());
  if (whole !== undefined) return whole;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? attempt(text.slice(start, end + 1)) : undefined;
}

export function createBedrockModelClient(sender: BedrockSender, config: Pick<AnalysisConfig, 'region' | 'modelId' | 'maxOutputTokens'>): ModelClient {
  // Checked again here, so a client made from another sender cannot be pointed out of the EU.
  assertEuModel(config.region, config.modelId);
  return {
    async readBag(request: ModelRequest): Promise<ModelResponse> {
      const input: ConverseCommandInput = {
        modelId: config.modelId,
        system: [{ text: request.instruction }],
        messages: [
          {
            role: 'user',
            content: [
              ...request.images.map((bytes) => ({ image: { format: 'jpeg' as const, source: { bytes } } })),
              { text: 'Read this coffee bag and answer with the JSON object.' },
            ],
          },
        ],
        inferenceConfig: { maxTokens: config.maxOutputTokens, temperature: 0 },
      };
      let response: ConverseCommandOutput;
      try {
        response = await sender.send(new ConverseCommand(input), { abortSignal: request.signal });
      } catch (error) {
        // The class name only: never the message, which may echo the request.
        throw new ModelCallError(errorName(error));
      }
      const text = response.output?.message?.content?.map((block) => block.text ?? '').join('') ?? '';
      const inputTokens = response.usage?.inputTokens;
      const outputTokens = response.usage?.outputTokens;
      // Without token counts the cost is unknown: the runner then keeps the reserved worst case.
      if (inputTokens === undefined || outputTokens === undefined) throw new ModelCallError('UsageMissing');
      return { output: parseJsonText(text), usage: { inputTokens, outputTokens } };
    },
  };
}
