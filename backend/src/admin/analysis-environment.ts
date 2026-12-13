// What the two analysis Lambdas read from their environment and how they reach the queue
// (M11-T19; ADR 0088 points 9 and 13, addendum 2). Nothing here is a secret.
//
// - ANALYSIS_SETTINGS: the stage's settings as one JSON object (infra/src/analysis.ts writes it
//   from the stage configuration). It is checked by `checkedConfig`, so a region other than
//   eu-central-1 or a profile other than `eu.` fails here, before any client exists (invariant 6).
// - ANALYSIS_SWITCH_PARAMETER: the NAME of the Parameter Store switch (never a value). The
//   analysis is on only while the parameter reads exactly `on`; missing or unreadable is off.
// - ANALYSIS_QUEUE_URL: the queue the start route sends one message per bag to and the worker reads.
import { SendMessageCommand } from '@aws-sdk/client-sqs';
import type { SQSClient } from '@aws-sdk/client-sqs';
import { z } from 'zod';
import { IdSchema } from '../generated/admin.ts';
import { checkedConfig } from './analysis/config.ts';
import type { AnalysisConfig } from './analysis/config.ts';
import type { AnalysisQueue } from './analysis/runner.ts';

export const ANALYSIS_SETTINGS_ENV = 'ANALYSIS_SETTINGS';
export const ANALYSIS_SWITCH_PARAMETER_ENV = 'ANALYSIS_SWITCH_PARAMETER';
export const ANALYSIS_QUEUE_URL_ENV = 'ANALYSIS_QUEUE_URL';

/** The switch's name: this repo's parameter of a stage, nothing else is ever read. */
export const ANALYSIS_SWITCH_PARAMETER = /^\/cupmark\/(?:dev|prod)\/capture-analysis-enabled$/;

const Count = z.number().int().positive();
const SettingsSchema = z
  .object({
    region: z.string(),
    modelId: z.string(),
    versionLabel: z.string(),
    monthlyCapMicro: Count,
    warnPercent: Count,
    photoCap: Count,
    maxTurnsPerBag: Count,
    callDeadlineMs: Count,
    inputMicroPerToken: Count,
    outputMicroPerToken: Count,
    worstInputTokensPerPhoto: Count,
    instructionTokens: Count,
    maxOutputTokens: Count,
    typicalInputTokensPerPhoto: Count,
    typicalOutputTokens: Count,
  })
  .strict();

/** The configuration, or undefined when the variable is missing; throws when it is present but invalid or not EU-only. */
export function analysisConfigFromEnv(env: Readonly<Record<string, string | undefined>>): AnalysisConfig | undefined {
  const text = env[ANALYSIS_SETTINGS_ENV];
  if (text === undefined || text === '') return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('ANALYSIS_SETTINGS is not JSON');
  }
  const parsed = SettingsSchema.safeParse(value);
  if (!parsed.success) throw new Error('ANALYSIS_SETTINGS is not valid');
  return checkedConfig(parsed.data);
}

/** The queue port over SQS: one standard-queue message with the two server-generated ids, nothing else. */
export function sqsAnalysisQueue(client: Pick<SQSClient, 'send'>, queueUrl: string): AnalysisQueue {
  return {
    async send(message) {
      await client.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify({ run_id: message.runId, capture_id: message.captureId }) }));
    },
  };
}

/** The ids of a queue message body, or undefined if it is anything else. */
export function parseQueueMessage(body: string): { readonly runId: string; readonly captureId: string } | undefined {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return undefined;
  }
  const parsed = z.object({ run_id: IdSchema, capture_id: IdSchema }).strict().safeParse(value);
  return parsed.success ? { runId: parsed.data.run_id, captureId: parsed.data.capture_id } : undefined;
}
