// The coach's prompt builder, model adapter and answer form check write nothing to any log
// (M15-T5; ADR 0078 point 9): all console and stdout/stderr output is captured while they run,
// on success and on every kind of failure, and none of it holds the prompt or the answer.
import { describe, expect, it } from 'vitest';
import { checkAnswer } from '../../src/coach/answer.ts';
import { createCoachBedrockModelClient } from '../../src/coach/bedrock-client.ts';
import { buildCoachPrompt } from '../../src/coach/prompt.ts';
import { GOOD_TEXT_EN, captureOutput, espressoRequest, goodAnswer, largestRequest, testConfig } from './support.ts';

describe('no logging in the T5 parts', () => {
  it('writes no output at all, also on errors', async () => {
    const config = testConfig();
    const prompt = buildCoachPrompt(espressoRequest(), config.inputTokenBound);
    const output = await captureOutput(async () => {
      buildCoachPrompt(largestRequest('de'), config.inputTokenBound);
      try {
        buildCoachPrompt(largestRequest('de'), 10);
      } catch {
        // expected: too large
      }
      const answering = createCoachBedrockModelClient(
        {
          send: () =>
            Promise.resolve({
              output: { message: { role: 'assistant', content: [{ text: goodAnswer() }] } },
              stopReason: 'end_turn',
              usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
              metrics: { latencyMs: 1 },
              $metadata: {},
            }),
        },
        config,
      );
      await answering.explain({ ...prompt, signal: new AbortController().signal });
      const failing = createCoachBedrockModelClient({ send: () => Promise.reject(new Error(`echo: ${prompt.user}`)) }, config);
      await failing.explain({ ...prompt, signal: new AbortController().signal }).catch(() => undefined);
      checkAnswer({ text: goodAnswer(), stopReason: 'end_turn' }, espressoRequest());
      checkAnswer({ text: `${goodAnswer()} trailing`, stopReason: 'end_turn' }, espressoRequest());
      checkAnswer({ text: goodAnswer(), stopReason: 'max_tokens' }, espressoRequest());
    });
    expect(output).toBe('');
    expect(output).not.toContain(prompt.user);
    expect(output).not.toContain(GOOD_TEXT_EN);
  });
});
