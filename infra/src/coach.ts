// The AI coach of a stage (ADR 0078 and its addenda of 2026-12-08 and 2026-12-09; docs/05, "The coach
// function"): one function, `cupmark-<stage>-coach`, with its own role, behind the app's API and authorizer,
// serving POST /coach/explanations, GET /coach/status, POST /coach/shop_explanations and POST /coach/brew_steps (routes.ts).
//
// Pay per use only (invariant 5): Bedrock is on demand, the function has a reserved concurrency cap and no
// provisioned concurrency, the two switches are standard parameters. No agent, knowledge base, guardrail,
// provisioned throughput, secret or KMS key. There is no API key: the role signs the model call.
//
// The model permission is the one Bedrock permission of the whole stack, on this role only, on the exact ARNs
// of the active model's EU inference profile (coach-model.ts; ADR 0078 addendum of 2026-12-08, model per the addendum of
// 2026-12-19) and of the
// foundation model in the six EU regions the profile routes to, with no wildcard and no `bedrock:*`. The global
// profile is never named. Resources and stored data stay in eu-central-1 (invariant 6).
//
// The role's table access is by partition (`dynamodb:LeadingKeys`), the nearest IAM can come to "the items it
// needs": the profile item and the coach counters of the caller's partition (`USER#`), the stage's spend
// (`COACH_SPEND#`) and brake (`COACH_BRAKE`) items, the tombstone check (`DELETED#`) and the session records
// (`COACH_REVIEW#`, put only).

import { Duration, Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import { REGION } from './config.ts';
import type { StageName } from './config.ts';
import type { CupmarkData } from './data.ts';
import { COACH_MODEL } from './coach-model.ts';
import { cupmarkFunction } from './functions.ts';

/** The EU inference profile of the active model (coach-model.ts). The global profile is never used. */
export const COACH_INFERENCE_PROFILE_ID = COACH_MODEL.profileId;
/** The foundation model behind the profile. */
export const COACH_FOUNDATION_MODEL_ID = COACH_MODEL.foundationModelId;
/** The regions the EU profile routes to: Frankfurt, Stockholm, Milan, Spain, Ireland, Paris (the owner's model access step confirms them with GetInferenceProfile). */
export const COACH_DESTINATION_REGIONS: readonly string[] = COACH_MODEL.destinationRegions;

/** The one Bedrock action of the coach (the Converse call is authorised as InvokeModel). */
export const COACH_MODEL_ACTIONS = ['bedrock:InvokeModel'] as const;

export const COACH_CONFIG_ENV = 'COACH_CONFIG';
export const COACH_SWITCH_ENV = 'COACH_SWITCH_PARAMETER';
export const COACH_REVIEW_SWITCH_ENV = 'COACH_REVIEW_SWITCH_PARAMETER';
/** Both switches are created with this value; the coach and the review are on only for exactly `on`. */
export const COACH_SWITCH_OFF_VALUE = 'off';

export function coachSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/coach-enabled`;
}
export function coachReviewSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/coach-review-enabled`;
}

/** The partitions the coach role may touch, by action (`dynamodb:LeadingKeys`). */
export const COACH_READ_LEADING_KEYS = ['USER#*', 'COACH_SPEND#*', 'COACH_BRAKE'] as const;
export const COACH_PUT_LEADING_KEYS = ['USER#*', 'COACH_BRAKE', 'COACH_REVIEW#*'] as const;
export const COACH_UPDATE_LEADING_KEYS = ['USER#*', 'COACH_SPEND#*'] as const;
export const COACH_CHECK_LEADING_KEYS = ['USER#*', 'DELETED#*'] as const;

export interface CoachLimits {
  /** Reserved concurrency cap (free; bounds a flood and with it the spend rate). No provisioned concurrency. */
  readonly concurrency: number;
  /** Route-level throttle of each of the three coach routes (a person is held to one request per 10 seconds anyway). */
  readonly routeRate: number;
  readonly routeBurst: number;
  /** The global monthly cap in US cents (owner, 2026-12-09: 20 USD prod, 2 USD dev). */
  readonly globalCapUsdCents: number;
}

/*
 * Why these numbers are enough for Help me brew (about 8 requests per brew, one per step).
 * A person has one request in flight and a 10-second spacing, so at most 6 requests a minute (0.1 per
 * second); the brew credit window (12 credits in 3 minutes, about 4 steps at 3 credits, at most about 10 with
 * a lean prompt) holds a real brew to 0.02 to 0.06 requests a second. API Gateway counts each route key in its
 * own bucket, so the brew route has the whole route throttle to itself.
 * Route throttle: prod 5 per second with burst 10 serves about 50 people at the 6-a-minute ceiling, over 80 at
 * the window rate, and 10 people tapping in the same second. Dev 2 per second with burst 5 serves 20 people at the
 * ceiling; there is one tester.
 * Concurrency (shared by all four coach routes): a call takes about 3 seconds (model call) and at worst 28 seconds
 * (the function timeout). Each person then holds a slot for 3 / 10 = 0.3 of the time at the ceiling and about
 * 0.17 at the window rate: prod 5 slots serve about 16 people brewing at the same moment at the ceiling (about
 * 30 at the window rate), and 5 if every call ran to the timeout; dev 2 slots serve about 6. A request over the
 * limit gets a throttle answer, and the app shows the fixed step texts, so a full slot costs a person the coach
 * for one step, never the brew. The monthly cap (20 USD prod) is about 700 to 950 brews, 25 to 30 a day on
 * average, which keeps real demand well below these limits. Nothing is raised: a larger cap would raise the
 * rate of spend before the global cap and the error brake can act.
 */
export const COACH_LIMITS: Readonly<Record<StageName, CoachLimits>> = {
  dev: { concurrency: 2, routeRate: 2, routeBurst: 5, globalCapUsdCents: 200 },
  prod: { concurrency: 5, routeRate: 5, routeBurst: 10, globalCapUsdCents: 2000 },
};

/** The API's integration timeout and the model call's deadline, 1 second below it (backend/src/coach/config.ts). */
export const COACH_API_TIMEOUT_MS = 30_000;
export const COACH_MODEL_TIMEOUT_MS = 25_000;
/** The Lambda's own timeout: above the model's deadline, below the API's. */
export const COACH_FUNCTION_TIMEOUT_S = 28;
export const COACH_MEMORY_MB = 256;

/**
 * The stage configuration of the coach as the JSON of COACH_CONFIG (backend/src/coach/config.ts), snake_case.
 * Every number is the owner's decision in ADR 0078 (addendum of 2026-12-09) or an implementation decision there;
 * the Bedrock price per token is the active model's list price (coach-model.ts), to be confirmed at the dev deploy.
 */
export function coachConfig(stage: StageName): Readonly<Record<string, string | number>> {
  return {
    region: REGION,
    model_id: COACH_INFERENCE_PROFILE_ID,
    max_output_tokens: 500,
    input_token_bound: 1500,
    output_weight: 5,
    allowance_paid_credits: 500,
    allowance_trial_credits: 150,
    window_credits: 6,
    window_seconds: 180,
    day_credits: 60,
    spacing_seconds: 10,
    global_cap_usd_cents: COACH_LIMITS[stage].globalCapUsdCents,
    warn_percent: 80,
    input_nano_usd_per_token: COACH_MODEL.inputNanoUsdPerToken,
    output_nano_usd_per_token: COACH_MODEL.outputNanoUsdPerToken,
    api_timeout_ms: COACH_API_TIMEOUT_MS,
    model_timeout_ms: COACH_MODEL_TIMEOUT_MS,
    brake_failures: 5,
    brake_window_seconds: 60,
    brake_seconds: 300,
    brew_window_credits: 12,
    brew_window_seconds: 180,
    brew_day_credits: 100,
    brew_step_cap: 12,
    brew_session_seconds: 10_800,
  };
}

/** Both switches: standard tier, created off in every stage (never a SecureString: not secrets); a deploy never rewrites a value a human changed. */
export function createCoachSwitches(scope: Construct, stage: StageName): void {
  new ssm.StringParameter(scope, 'CoachSwitch', {
    parameterName: coachSwitchParameter(stage),
    stringValue: COACH_SWITCH_OFF_VALUE,
    tier: ssm.ParameterTier.STANDARD,
    description: 'Cupmark AI coach switch (ADR 0078): the coach answers only while the value is exactly "on"',
  });
  new ssm.StringParameter(scope, 'CoachReviewSwitch', {
    parameterName: coachReviewSwitchParameter(stage),
    stringValue: COACH_SWITCH_OFF_VALUE,
    tier: ssm.ParameterTier.STANDARD,
    description: 'Cupmark coach session review switch (ADR 0078 addendum section 7): session records are written and listed only while the value is exactly "on"',
  });
}

function parameterArn(scope: Construct, name: string): string {
  // formatArn adds the slash; the parameter name starts with one.
  return Stack.of(scope).formatArn({ service: 'ssm', resource: 'parameter', resourceName: name.slice(1) });
}

/** One read of the review switch, no other SSM action (the admin read role). */
export function coachReviewSwitchReadStatement(scope: Construct, stage: StageName): iam.PolicyStatement {
  return new iam.PolicyStatement({
    sid: 'CoachReviewSwitch',
    actions: ['ssm:GetParameter'],
    resources: [parameterArn(scope, coachReviewSwitchParameter(stage))],
  });
}

/** The exact ARNs of the model permission: the profile in this account and region, and the foundation model in each destination region (no account). */
export function coachModelArns(scope: Construct): { readonly profile: string; readonly foundationModels: string[] } {
  const stack = Stack.of(scope);
  return {
    profile: stack.formatArn({ service: 'bedrock', region: REGION, resource: 'inference-profile', resourceName: COACH_INFERENCE_PROFILE_ID }),
    foundationModels: COACH_DESTINATION_REGIONS.map((region) =>
      stack.formatArn({ service: 'bedrock', region, account: '', resource: 'foundation-model', resourceName: COACH_FOUNDATION_MODEL_ID }),
    ),
  };
}

export interface CoachFunctionProps {
  readonly stage: StageName;
  readonly data: CupmarkData;
}

export function coachFunction(scope: Construct, props: CoachFunctionProps): lambda.Function {
  const { stage, data } = props;
  const limits = COACH_LIMITS[stage];
  const tableArn = data.table.tableArn;
  const models = coachModelArns(scope);
  const leading = (keys: readonly string[]): Record<string, unknown> => ({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [...keys] } });

  return cupmarkFunction(scope, {
    stage,
    part: 'coach',
    id: 'Coach',
    description: 'Cupmark AI coach (ADR 0078): POST /coach/explanations, GET /coach/status, POST /coach/shop_explanations and POST /coach/brew_steps',
    memorySize: COACH_MEMORY_MB,
    timeout: Duration.seconds(COACH_FUNCTION_TIMEOUT_S),
    concurrency: limits.concurrency,
    environment: {
      TABLE_NAME: data.table.tableName,
      [COACH_CONFIG_ENV]: JSON.stringify(coachConfig(stage)),
      [COACH_SWITCH_ENV]: coachSwitchParameter(stage),
      [COACH_REVIEW_SWITCH_ENV]: coachReviewSwitchParameter(stage),
    },
    statements: [
      // The profile (entitlement, consent, review key) and the coach counters of the caller's partition.
      new iam.PolicyStatement({ sid: 'TableRead', actions: ['dynamodb:GetItem'], resources: [tableArn], conditions: leading(COACH_READ_LEADING_KEYS) }),
      // The account counters, the brake and the session records are put; nothing is deleted.
      new iam.PolicyStatement({ sid: 'TablePut', actions: ['dynamodb:PutItem'], resources: [tableArn], conditions: leading(COACH_PUT_LEADING_KEYS) }),
      // The month's spend (a conditional ADD) and the review key of the profile.
      new iam.PolicyStatement({ sid: 'TableUpdate', actions: ['dynamodb:UpdateItem'], resources: [tableArn], conditions: leading(COACH_UPDATE_LEADING_KEYS) }),
      // The profile's review flag and the tombstone, as conditions of the reservation and of a record.
      new iam.PolicyStatement({ sid: 'TableCheck', actions: ['dynamodb:ConditionCheckItem'], resources: [tableArn], conditions: leading(COACH_CHECK_LEADING_KEYS) }),
      // Exactly the two switches, by their ARNs.
      new iam.PolicyStatement({
        sid: 'CoachSwitches',
        actions: ['ssm:GetParameter'],
        resources: [parameterArn(scope, coachSwitchParameter(stage)), parameterArn(scope, coachReviewSwitchParameter(stage))],
      }),
      // The model: the profile, and the foundation model only when reached through that profile.
      new iam.PolicyStatement({ sid: 'ModelProfile', actions: [...COACH_MODEL_ACTIONS], resources: [models.profile] }),
      new iam.PolicyStatement({
        sid: 'ModelFoundation',
        actions: [...COACH_MODEL_ACTIONS],
        resources: models.foundationModels,
        conditions: { StringEquals: { 'bedrock:InferenceProfileArn': models.profile } },
      }),
    ],
  });
}
