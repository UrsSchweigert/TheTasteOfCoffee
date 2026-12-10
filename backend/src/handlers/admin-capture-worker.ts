// The capture analysis worker (M11-T19; ADR 0088 points 9 to 13, addendum 2): reads one SQS
// message per bag (batch size 1) and runs `AnalysisService.processBag`. It is not behind the API
// and has no route. Its role reads and deletes photos of `operator-captures/` and writes the
// table; the model permission is M11-T11/T14 (until it exists, a call fails, the bag is marked
// failed and the message goes back to the queue, up to the queue's receive limit, then to the
// dead-letter queue).
//
// Built dark: when the Parameter Store switch is not exactly `on` (read once per container) the
// worker does nothing but report every message as not done, so it returns to the queue and, after
// the receive limit, waits in the dead-letter queue; nothing is read, called or written.
// A bag that came back `failed` or `conflict` is reported not done (retry); everything else is done.
// A message that is not the two ids is done without work (it can never succeed). No log line holds
// an id, a photo, a model answer or a name.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { SQSBatchResponse, SQSEvent } from 'aws-lambda';
import { createBedrockModelClient, newBedrockSender } from '../admin/analysis/bedrock-client.ts';
import { ANALYSIS_SWITCH_PARAMETER, ANALYSIS_SWITCH_PARAMETER_ENV, analysisConfigFromEnv, parseQueueMessage } from '../admin/analysis-environment.ts';
import { AnalysisService } from '../admin/analysis/runner.ts';
import { onceSwitch } from '../admin/nearby-shops.ts';
import { createAudit } from '../audit/writer.ts';
import { s3CapturePhotoStore } from '../images/capture-photo-store.ts';
import { AnalysisRepository } from '../repository/analysis-repository.ts';
import { AuditRepository } from '../repository/audit-repository.ts';
import { CaptureRepository } from '../repository/capture-repository.ts';
import { Repository } from '../repository/repository.ts';

const TABLE_NAME_VARIABLE = 'TABLE_NAME';
const PHOTO_BUCKET_VARIABLE = 'PHOTO_BUCKET';

interface Worker {
  readonly enabled: () => Promise<boolean>;
  readonly service: AnalysisService | undefined;
}

let worker: Worker | undefined;

const log = (line: string): void => {
  console.log(line);
};

function build(): Worker {
  const ssm = new SSMClient({});
  const enabled = onceSwitch(
    process.env[ANALYSIS_SWITCH_PARAMETER_ENV],
    async (name) => (await ssm.send(new GetParameterCommand({ Name: name }))).Parameter?.Value,
    ANALYSIS_SWITCH_PARAMETER,
  );
  const tableName = process.env[TABLE_NAME_VARIABLE] ?? '';
  const photos = s3CapturePhotoStore(new S3Client({}), process.env[PHOTO_BUCKET_VARIABLE]);
  if (tableName === '' || photos === undefined) return { enabled, service: undefined };
  let config;
  try {
    config = analysisConfigFromEnv(process.env);
  } catch {
    console.log(JSON.stringify({ operation: 'configuration', status: 500, error: 'AnalysisSettingsInvalid' }));
    return { enabled, service: undefined };
  }
  if (config === undefined) return { enabled, service: undefined };
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return {
    enabled,
    service: new AnalysisService({
      store: new AnalysisRepository({ client, tableName }),
      captures: new CaptureRepository({ client, tableName }),
      photos,
      model: createBedrockModelClient(newBedrockSender(config), config),
      // The worker never starts a run, so it never queues.
      queue: { send: () => Promise.reject(new Error('the worker does not queue')) },
      beans: new Repository({ client, tableName }),
      audit: createAudit({ store: new AuditRepository({ client, tableName }), log }),
      config,
      log,
    }),
  };
}

export async function handler(event: SQSEvent): Promise<SQSBatchResponse> {
  worker ??= build();
  const failures = (): SQSBatchResponse => ({ batchItemFailures: event.Records.map((record) => ({ itemIdentifier: record.messageId })) });
  const service = worker.service;
  if (service === undefined || !(await worker.enabled())) return failures();

  const batchItemFailures: { itemIdentifier: string }[] = [];
  for (const record of event.Records) {
    const ids = parseQueueMessage(record.body);
    if (ids === undefined) continue;
    try {
      const outcome = await service.processBag(ids.runId, ids.captureId);
      if (outcome === 'failed' || outcome === 'conflict') batchItemFailures.push({ itemIdentifier: record.messageId });
    } catch (error) {
      console.log(JSON.stringify({ operation: 'captureAnalysis', status: 'FAILED', error: error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error' }));
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
}
