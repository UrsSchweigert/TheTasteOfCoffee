// The capture analysis side of a stage (ADR 0088 points 9 to 13 and addendum 2; M11-T19),
// built dark: a standard SQS queue with a dead-letter queue (a RECEIVE LIMIT, so a bag that
// keeps failing is parked after a few tries and cannot pile up audit records), and the worker
// Lambda `cupmark-<stage>-admin-capture-worker` that reads one message per bag.
//
// Pay per request, no fixed fee: SQS is billed per request, the worker per invocation, no
// provisioned concurrency, no VPC. Everything is named `cupmark-<stage>-...` (invariant 9).
//
// Dark means: the Parameter Store switch `/cupmark/<stage>/capture-analysis-enabled` (CDK never
// creates it; off when missing, on only for the exact value `on`) gates the start route and the
// worker. Nothing here grants `bedrock:InvokeModel`: the model permission and the spend alarm are
// M11-T11 and M11-T14. Until then a model call fails with access denied and the bag stays
// retryable, up to the receive limit.
//
// What the worker role may do, and nothing more:
// - the table: the capture and analysis items (the same actions as the capture function);
// - `operator-captures/*`: GetObject, DeleteObject, DeleteObjectVersion (read a bag's photos,
//   delete a photo the model flagged with a person; no write);
// - `uploads/operator/*`: DeleteObject, DeleteObjectVersion (the photo store removes the raw
//   upload with every version when it deletes a photo; no read, no write);
// - `s3:ListBucketVersions` on the photo bucket for those two prefixes only;
// - the queue: ReceiveMessage, DeleteMessage, GetQueueAttributes, on this queue only;
// - one read of the switch parameter.

import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { NAME_PREFIX, REGION } from './config.ts';
import type { StageName } from './config.ts';
import { OPERATOR_CAPTURE_PREFIX, OPERATOR_UPLOAD_PREFIX } from './data.ts';
import type { CupmarkData } from './data.ts';
import { cupmarkFunction } from './functions.ts';

/** The switch (default off): a standard parameter the lead sets by hand; CDK never creates it, so a deploy never turns it on. */
export function analysisSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/capture-analysis-enabled`;
}

/** `cupmark-<stage>-capture-analysis` and its dead-letter queue. */
export function analysisQueueName(stage: StageName): string {
  return `${NAME_PREFIX}${stage}-capture-analysis`;
}
export function analysisDeadLetterQueueName(stage: StageName): string {
  return `${NAME_PREFIX}${stage}-capture-analysis-dlq`;
}

/**
 * The stage's analysis settings (backend/src/admin/analysis/config.ts, passed as one JSON
 * environment variable). Money is in micro-eurocent (1 eurocent = 1,000,000).
 *
 * ESTIMATES, to be checked by M11-T14 against the model the owner enables and the Bedrock price
 * list: the model id is the EU inference profile named in ADR 0078 (the global profile is never
 * used); the prices are ADR 0078's list prices (0.10 and 0.50 USD per million tokens) rounded UP
 * to whole micro-eurocent per token (10 and 50), so the cap errs on the safe side.
 */
export interface AnalysisSettings {
  readonly region: string;
  readonly modelId: string;
  readonly versionLabel: string;
  readonly monthlyCapMicro: number;
  readonly warnPercent: number;
  readonly photoCap: number;
  readonly maxTurnsPerBag: number;
  readonly callDeadlineMs: number;
  readonly inputMicroPerToken: number;
  readonly outputMicroPerToken: number;
  readonly worstInputTokensPerPhoto: number;
  readonly instructionTokens: number;
  readonly maxOutputTokens: number;
  readonly typicalInputTokensPerPhoto: number;
  readonly typicalOutputTokens: number;
}

const SETTINGS: AnalysisSettings = {
  region: REGION,
  modelId: 'eu.anthropic.claude-haiku-5-5',
  versionLabel: 'haiku-5-5',
  // 15 EUR a month (owner answer 1 of M11-T2), 100 photos a run, warning at 80 percent.
  monthlyCapMicro: 1_500_000_000,
  warnPercent: 80,
  photoCap: 100,
  maxTurnsPerBag: 3,
  callDeadlineMs: 60_000,
  inputMicroPerToken: 10,
  outputMicroPerToken: 50,
  worstInputTokensPerPhoto: 2500,
  instructionTokens: 1500,
  maxOutputTokens: 1500,
  typicalInputTokensPerPhoto: 1200,
  typicalOutputTokens: 400,
};

/** Each stage has its own cap and its own counter; nothing is shared. */
export const ANALYSIS_SETTINGS: Readonly<Record<StageName, AnalysisSettings>> = { dev: SETTINGS, prod: SETTINGS };

/**
 * Invariant 6 at synth time (the backend checks the same at run time): the client's region is
 * exactly eu-central-1 and the model is an `eu.` inference profile or a plain provider model id;
 * never a global or another geography's profile. An invalid value fails the synth.
 */
export function assertEuSettings(settings: AnalysisSettings): AnalysisSettings {
  if (settings.region !== REGION) throw new Error(`The analysis model region must be exactly ${REGION}`);
  if (!/^(?:eu\.)?anthropic\.[a-z0-9][a-z0-9.:-]{2,150}$/.test(settings.modelId)) {
    throw new Error('The analysis model id must be an eu. inference profile or a plain anthropic. model id, never a global or other geography profile');
  }
  return settings;
}

/** The worker's reserved concurrency, and the most the queue's event source runs at once (equal, so a message is never throttled into the receive count). */
export const ANALYSIS_WORKER_CONCURRENCY = 2;
/** The worker's timeout: `maxTurnsPerBag` calls of at most `callDeadlineMs` each, plus reading six photos and writing the result. */
export const ANALYSIS_WORKER_TIMEOUT_SECONDS = 240;
/** Lambda's advice for a queue event source: the visibility timeout is at least six times the function timeout. */
export const ANALYSIS_VISIBILITY_TIMEOUT_SECONDS = 6 * ANALYSIS_WORKER_TIMEOUT_SECONDS;
/** A bag is tried this many times, then its message is parked in the dead-letter queue (the receive limit). */
export const ANALYSIS_MAX_RECEIVE_COUNT = 3;
/** A message left over from a run is useless after a day; the dead-letter queue keeps parked ones for the SQS maximum. */
export const ANALYSIS_QUEUE_RETENTION = Duration.days(1);
export const ANALYSIS_DLQ_RETENTION = Duration.days(14);

/** The actions of the worker role on the table (the capture function's set; the repositories use no other). */
export const ANALYSIS_TABLE_ACTIONS = ['dynamodb:DeleteItem', 'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query', 'dynamodb:UpdateItem'] as const;

export interface CupmarkCaptureAnalysisProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
}

export class CupmarkCaptureAnalysis extends Construct {
  public readonly queue: sqs.Queue;
  public readonly deadLetterQueue: sqs.Queue;
  public readonly worker: lambda.Function;
  /** The settings as the JSON the two functions read. */
  public readonly settingsJson: string;

  public constructor(scope: Construct, id: string, props: CupmarkCaptureAnalysisProps) {
    super(scope, id);
    const { stage, data } = props;
    const photos = data.photoBucket;
    const settings = assertEuSettings(ANALYSIS_SETTINGS[stage]);
    this.settingsJson = JSON.stringify(settings);

    this.deadLetterQueue = new sqs.Queue(this, 'DeadLetterQueue', {
      queueName: analysisDeadLetterQueueName(stage),
      retentionPeriod: ANALYSIS_DLQ_RETENTION,
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    this.queue = new sqs.Queue(this, 'Queue', {
      queueName: analysisQueueName(stage),
      visibilityTimeout: Duration.seconds(ANALYSIS_VISIBILITY_TIMEOUT_SECONDS),
      retentionPeriod: ANALYSIS_QUEUE_RETENTION,
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      deadLetterQueue: { queue: this.deadLetterQueue, maxReceiveCount: ANALYSIS_MAX_RECEIVE_COUNT },
      removalPolicy: RemovalPolicy.DESTROY,
    });

    this.worker = cupmarkFunction(this, {
      stage,
      part: 'admin-capture-worker',
      id: 'Worker',
      description: 'Cupmark capture analysis worker: one SQS message per bag (ADR 0088, built dark)',
      memorySize: 512,
      timeout: Duration.seconds(ANALYSIS_WORKER_TIMEOUT_SECONDS),
      concurrency: ANALYSIS_WORKER_CONCURRENCY,
      environment: {
        TABLE_NAME: data.table.tableName,
        PHOTO_BUCKET: photos.bucketName,
        ANALYSIS_SWITCH_PARAMETER: analysisSwitchParameter(stage),
        ANALYSIS_SETTINGS: this.settingsJson,
      },
      statements: [
        new iam.PolicyStatement({ sid: 'Table', actions: [...ANALYSIS_TABLE_ACTIONS], resources: [data.table.tableArn] }),
        new iam.PolicyStatement({
          sid: 'AnalysisSwitch',
          actions: ['ssm:GetParameter'],
          resources: [
            Stack.of(this).formatArn({ service: 'ssm', resource: 'parameter', resourceName: analysisSwitchParameter(stage).slice(1) }),
          ],
        }),
        new iam.PolicyStatement({
          sid: 'CaptureBagPhotos',
          actions: ['s3:GetObject', 's3:DeleteObject', 's3:DeleteObjectVersion'],
          resources: [photos.arnForObjects(`${OPERATOR_CAPTURE_PREFIX}*`)],
        }),
        new iam.PolicyStatement({
          sid: 'RawUploadsRemoval',
          actions: ['s3:DeleteObject', 's3:DeleteObjectVersion'],
          resources: [photos.arnForObjects(`${OPERATOR_UPLOAD_PREFIX}*`)],
        }),
        new iam.PolicyStatement({
          sid: 'PhotoVersions',
          actions: ['s3:ListBucketVersions'],
          resources: [photos.bucketArn],
          conditions: { StringLike: { 's3:prefix': [`${OPERATOR_UPLOAD_PREFIX}*`, `${OPERATOR_CAPTURE_PREFIX}*`] } },
        }),
        new iam.PolicyStatement({
          sid: 'ConsumeQueue',
          actions: ['sqs:ReceiveMessage', 'sqs:DeleteMessage', 'sqs:GetQueueAttributes'],
          resources: [this.queue.queueArn],
        }),
      ],
    });

    // One message per bag; a failed bag comes back by the partial batch response and is parked
    // in the dead-letter queue after the receive limit.
    new lambda.EventSourceMapping(this, 'WorkerSource', {
      target: this.worker,
      eventSourceArn: this.queue.queueArn,
      batchSize: 1,
      maxConcurrency: ANALYSIS_WORKER_CONCURRENCY,
      reportBatchItemFailures: true,
    });
  }
}
