/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, @typescript-eslint/non-nullable-type-assertion-style, @typescript-eslint/restrict-template-expressions */
// ADR 0078 (the AI coach) and its addenda: the coach function, its role and the model permission, its three routes, its two
// switches, the alarm at 80 percent of the global cap, and the admin read of the session records. Pay per use only: no
// provisioned concurrency or throughput, no agent, knowledge base, guardrail, secret or KMS key.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { COACH_SPEND_FILTER_PATTERN, coachSpendMetric } from '../src/alarms.ts';
import {
  COACH_API_TIMEOUT_MS,
  COACH_CONFIG_ENV,
  COACH_DESTINATION_REGIONS,
  COACH_FOUNDATION_MODEL_ID,
  COACH_FUNCTION_TIMEOUT_S,
  COACH_INFERENCE_PROFILE_ID,
  COACH_LIMITS,
  COACH_MODEL_TIMEOUT_MS,
  COACH_REVIEW_SWITCH_ENV,
  COACH_SWITCH_ENV,
  coachConfig,
  coachReviewSwitchParameter,
  coachSwitchParameter,
} from '../src/coach.ts';
import { ACTIVE_COACH_MODEL, COACH_MODELS } from '../src/coach-model.ts';
import { REGION, STAGES, STAGE_SETTINGS } from '../src/config.ts';
import type { StageName } from '../src/config.ts';
import { checkApp, formatViolations } from '../src/guards.ts';
import { CupmarkStage } from '../src/stage.ts';
import { FAKE_ACCOUNT, readCdkJson, testApp } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function templateOf(stage: StageName): Json {
  const s = testApp({ context: { stage } }).stages[0];
  if (s === undefined) throw new Error(`stage ${stage} missing`);
  return Template.fromStack(s.core).toJSON();
}

const list = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** The text of an ARN made of a Fn::Join with the partition and account references. */
function arnText(value: unknown): string {
  if (typeof value === 'string') return value;
  const v = value as Json;
  if (v.Ref === 'AWS::Partition') return 'aws';
  if (v.Ref === 'AWS::AccountId') return FAKE_ACCOUNT;
  if (Array.isArray(v['Fn::Join'])) return (v['Fn::Join'][1] as unknown[]).map(arnText).join(v['Fn::Join'][0] as string);
  throw new Error(`cannot render ${JSON.stringify(value)}`);
}

const REGIONS = ['eu-central-1', 'eu-north-1', 'eu-south-1', 'eu-south-2', 'eu-west-1', 'eu-west-3'];
const PROFILE_OF = (profileId: string) => (account: string): string => `arn:aws:bedrock:${REGION}:${account}:inference-profile/${profileId}`;
const FOUNDATION_OF = (modelId: string): string[] => REGIONS.map((r) => `arn:aws:bedrock:${r}::foundation-model/${modelId}`);
// The active model (Claude Haiku 4.5) and the inactive one (Claude Haiku 5.5), spelled out so a wrong edit of the setting shows.
const EXPECTED_PROFILE = PROFILE_OF('eu.anthropic.claude-haiku-4-5-20251001-v1:0');
const EXPECTED_FOUNDATION = FOUNDATION_OF('anthropic.claude-haiku-4-5-20251001-v1:0');
const INACTIVE_PROFILE = PROFILE_OF('eu.anthropic.claude-haiku-5-5');
const INACTIVE_FOUNDATION = FOUNDATION_OF('anthropic.claude-haiku-5-5');

describe('the model setting (ADR 0078 addendum of 2026-12-19)', () => {
  it('lists Claude Haiku 4.5 and 5.5 with their list prices in nano-USD per token, both on EU profiles only', () => {
    expect(COACH_MODELS['haiku-4-5']).toMatchObject({ inputNanoUsdPerToken: 1100, outputNanoUsdPerToken: 5500 });
    expect(COACH_MODELS['haiku-5-5']).toMatchObject({ profileId: 'eu.anthropic.claude-haiku-5-5', foundationModelId: 'anthropic.claude-haiku-5-5', inputNanoUsdPerToken: 110, outputNanoUsdPerToken: 550 });
    for (const m of Object.values(COACH_MODELS)) {
      expect(m.profileId).toMatch(/^eu\.anthropic\./);
      expect([...m.destinationRegions]).toEqual(REGIONS);
    }
  });

  it('is the same in the backend: the active name and the profile ids (one constant in each package, pinned equal)', async () => {
    const backend = await import('../../backend/src/coach/model-setting.ts');
    expect(backend.ACTIVE_COACH_MODEL).toBe(ACTIVE_COACH_MODEL);
    expect(Object.keys(backend.COACH_MODEL_PROFILE_IDS).sort()).toEqual(Object.keys(COACH_MODELS).sort());
    for (const [name, model] of Object.entries(COACH_MODELS)) expect(backend.COACH_MODEL_PROFILE_IDS[name as keyof typeof backend.COACH_MODEL_PROFILE_IDS]).toBe(model.profileId);
    expect(backend.ACTIVE_COACH_PROFILE_ID).toBe(COACH_INFERENCE_PROFILE_ID);
  });

  it('is a COACH_CONFIG whose model and prices are the active setting', () => {
    for (const stage of STAGES) {
      expect(coachConfig(stage)).toMatchObject({ model_id: COACH_MODELS[ACTIVE_COACH_MODEL].profileId, input_nano_usd_per_token: 1100, output_nano_usd_per_token: 5500 });
    }
  });
});

describe('the names and the numbers', () => {
  it('are fixed', () => {
    expect(ACTIVE_COACH_MODEL).toBe('haiku-4-5');
    expect(COACH_INFERENCE_PROFILE_ID).toBe('eu.anthropic.claude-haiku-4-5-20251001-v1:0');
    expect(COACH_FOUNDATION_MODEL_ID).toBe('anthropic.claude-haiku-4-5-20251001-v1:0');
    expect([...COACH_DESTINATION_REGIONS]).toEqual(REGIONS);
    expect([COACH_CONFIG_ENV, COACH_SWITCH_ENV, COACH_REVIEW_SWITCH_ENV]).toEqual(['COACH_CONFIG', 'COACH_SWITCH_PARAMETER', 'COACH_REVIEW_SWITCH_PARAMETER']);
    expect(coachSwitchParameter('dev')).toBe('/cupmark/dev/coach-enabled');
    expect(coachReviewSwitchParameter('prod')).toBe('/cupmark/prod/coach-review-enabled');
  });

  it('keeps the backend retry bound in step with the function timeout', async () => {
    const backend = await import('../../backend/src/coach/config.ts');
    expect(backend.COACH_FUNCTION_TIMEOUT_MS).toBe(COACH_FUNCTION_TIMEOUT_S * 1000);
  });

  it('keep the function timeout above the model deadline and below the API timeout, and the global cap at 2 USD dev and 20 USD prod', () => {
    expect(COACH_FUNCTION_TIMEOUT_S * 1000).toBeGreaterThan(COACH_MODEL_TIMEOUT_MS);
    expect(COACH_FUNCTION_TIMEOUT_S * 1000).toBeLessThanOrEqual(COACH_API_TIMEOUT_MS);
    expect(COACH_LIMITS.dev.globalCapUsdCents).toBe(200);
    expect(COACH_LIMITS.prod.globalCapUsdCents).toBe(2000);
  });

  it.each(STAGES)('make a COACH_CONFIG that the backend accepts, stage %s (an invalid one would switch the coach off silently)', async (stage) => {
    const { coachConfigOf } = await import('../../backend/src/coach/config.ts');
    const config = coachConfigOf(coachConfig(stage));
    expect(config).toMatchObject({
      region: 'eu-central-1',
      modelId: 'eu.anthropic.claude-haiku-4-5-20251001-v1:0',
      inputNanoPerToken: 1100,
      outputNanoPerToken: 5500,
      maxOutputTokens: 500,
      allowancePaidCredits: 500,
      allowanceTrialCredits: 150,
      windowCredits: 6,
      dayCredits: 60,
      brewWindowCredits: 12,
      brewWindowMs: 180_000,
      brewDayCredits: 100,
      brewStepCap: 12,
      brewSessionMs: 10_800_000,
      warnPercent: 80,
      globalCapNano: COACH_LIMITS[stage].globalCapUsdCents * 10_000_000,
    });
  });
});

describe.each(STAGES)('the brew settings, stage %s', (stage) => {
  it('are the five owner numbers, and a configuration without any one of them is refused', async () => {
    const { coachConfigOf } = await import('../../backend/src/coach/config.ts');
    const config = coachConfig(stage);
    expect(config).toMatchObject({ brew_window_credits: 12, brew_window_seconds: 180, brew_day_credits: 100, brew_step_cap: 12, brew_session_seconds: 10_800 });
    for (const key of ['brew_window_credits', 'brew_window_seconds', 'brew_day_credits', 'brew_step_cap', 'brew_session_seconds']) {
      const without = Object.fromEntries(Object.entries(config).filter(([k]) => k !== key));
      expect(() => coachConfigOf(without), key).toThrow();
    }
  });
});

describe.each(STAGES)('stage %s', (stage) => {
  const template = templateOf(stage);
  const resources = Object.entries(template.Resources as Record<string, Json>);
  const ofType = (type: string): [string, Json][] => resources.filter(([, r]) => r.Type === type);
  const statementsOf = (role: Json): Json[] => ((role.Properties.Policies ?? []) as Json[]).flatMap((p) => p.PolicyDocument.Statement as Json[]);
  const roleNamed = (n: string): Json => {
    const role = ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === n)?.[1];
    if (role === undefined) throw new Error(`role ${n} missing`);
    return role;
  };
  const fnName = `cupmark-${stage}-coach`;
  const fn = ofType('AWS::Lambda::Function').find(([, r]) => r.Properties.FunctionName === fnName)?.[1] as Json;
  const fnId = ofType('AWS::Lambda::Function').find(([, r]) => r.Properties.FunctionName === fnName)?.[0] as string;
  const coachRole = roleNamed(fnName);
  const coachStatements = statementsOf(coachRole);
  const byId = Object.fromEntries(coachStatements.map((s) => [String(s.Sid), s]));

  describe('the function', () => {
    it('is cupmark-<stage>-coach on Node 22 arm64, tagged, with a reserved concurrency cap, no provisioned concurrency and 14-day logs', () => {
      expect(fn).toBeDefined();
      expect(fn.Properties.Runtime).toBe('nodejs22.x');
      expect(fn.Properties.Architectures).toEqual(['arm64']);
      expect(fn.Properties.ReservedConcurrentExecutions).toBe(COACH_LIMITS[stage].concurrency);
      expect(fn.Properties.Timeout).toBe(COACH_FUNCTION_TIMEOUT_S);
      expect(fn.Properties.Tags).toContainEqual({ Key: 'project', Value: 'cupmark' });
      const group = ofType('AWS::Logs::LogGroup').find(([, g]) => g.Properties.LogGroupName === `/aws/lambda/${fnName}`)?.[1];
      expect(group?.Properties.RetentionInDays).toBe(14);
      expect(JSON.stringify(template)).not.toMatch(/ProvisionedConcurrency|AWS::Lambda::Alias|AWS::Lambda::Version/);
    });

    it('has exactly the environment TABLE_NAME, COACH_CONFIG and the two switch names, and COACH_CONFIG is the stage configuration from code', () => {
      const variables = fn.Properties.Environment.Variables as Record<string, unknown>;
      expect(Object.keys(variables).sort()).toEqual(['COACH_CONFIG', 'COACH_REVIEW_SWITCH_PARAMETER', 'COACH_SWITCH_PARAMETER', 'NODE_OPTIONS', 'TABLE_NAME']);
      expect(variables.COACH_SWITCH_PARAMETER).toBe(`/cupmark/${stage}/coach-enabled`);
      expect(variables.COACH_REVIEW_SWITCH_PARAMETER).toBe(`/cupmark/${stage}/coach-review-enabled`);
      expect(JSON.parse(variables.COACH_CONFIG as string)).toEqual(coachConfig(stage));
      expect(JSON.parse(variables.COACH_CONFIG as string)).toMatchObject({ max_output_tokens: 500, global_cap_usd_cents: COACH_LIMITS[stage].globalCapUsdCents, warn_percent: 80 });
      // No key, no secret: the role signs the model call.
      expect(JSON.stringify(variables)).not.toMatch(/secret|api[_-]?key|token":/i);
    });

    it('is the only function with the coach environment', () => {
      for (const [, f] of ofType('AWS::Lambda::Function')) {
        if (f.Properties.FunctionName === fnName) continue;
        const variables = (f.Properties.Environment?.Variables ?? {}) as Record<string, unknown>;
        expect(variables, String(f.Properties.FunctionName)).not.toHaveProperty(COACH_CONFIG_ENV);
        expect(variables, String(f.Properties.FunctionName)).not.toHaveProperty(COACH_SWITCH_ENV);
        if (f.Properties.FunctionName !== `cupmark-${stage}-admin-read`) expect(variables, String(f.Properties.FunctionName)).not.toHaveProperty(COACH_REVIEW_SWITCH_ENV);
      }
    });
  });

  describe('the role', () => {
    it('has the permissions boundary and no managed policy, and is tagged', () => {
      expect(coachRole.Properties.PermissionsBoundary).toBeDefined();
      expect(coachRole.Properties.ManagedPolicyArns).toBeUndefined();
      expect(coachRole.Properties.Tags).toContainEqual({ Key: 'project', Value: 'cupmark' });
    });

    it('has exactly these statements', () => {
      expect(Object.keys(byId).sort()).toEqual(['CoachSwitches', 'Logs', 'ModelFoundation', 'ModelProfile', 'TableCheck', 'TablePut', 'TableRead', 'TableUpdate']);
      for (const s of coachStatements) expect(s.Effect).toBe('Allow');
    });

    it('reaches the table by action and partition: reads, puts, updates and condition checks, never a delete, a scan, a query or a batch', () => {
      const keys = (id: string): string[] => byId[id]?.Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys'];
      expect(byId.TableRead?.Action).toBe('dynamodb:GetItem');
      expect(keys('TableRead')).toEqual(['USER#*', 'COACH_SPEND#*', 'COACH_BRAKE']);
      expect(byId.TablePut?.Action).toBe('dynamodb:PutItem');
      expect(keys('TablePut')).toEqual(['USER#*', 'COACH_BRAKE', 'COACH_REVIEW#*']);
      expect(byId.TableUpdate?.Action).toBe('dynamodb:UpdateItem');
      expect(keys('TableUpdate')).toEqual(['USER#*', 'COACH_SPEND#*']);
      expect(byId.TableCheck?.Action).toBe('dynamodb:ConditionCheckItem');
      expect(keys('TableCheck')).toEqual(['USER#*', 'DELETED#*']);
      for (const id of ['TableRead', 'TablePut', 'TableUpdate', 'TableCheck']) {
        expect(JSON.stringify(byId[id]?.Resource)).not.toContain('/index/');
        expect(byId[id]?.Resource).toEqual({ 'Fn::GetAtt': [expect.stringMatching(/^DataTable/), 'Arn'] });
      }
      expect(JSON.stringify(coachStatements)).not.toMatch(/dynamodb:(Delete|Scan|Query|Batch)/);
      // The session records are put under COACH_REVIEW#, never read or listed by this role.
      expect(keys('TableRead')).not.toContain('COACH_REVIEW#*');
      expect(keys('TableUpdate')).not.toContain('COACH_REVIEW#*');
    });

    it('reads exactly two parameters, by their ARNs, and nothing else in SSM', () => {
      expect(byId.CoachSwitches?.Action).toBe('ssm:GetParameter');
      const resourcesOf = list(byId.CoachSwitches?.Resource).map(arnText);
      expect(resourcesOf).toEqual([
        `arn:aws:ssm:${REGION}:${FAKE_ACCOUNT}:parameter/cupmark/${stage}/coach-enabled`,
        `arn:aws:ssm:${REGION}:${FAKE_ACCOUNT}:parameter/cupmark/${stage}/coach-review-enabled`,
      ]);
      expect(coachStatements.filter((s) => list(s.Action).some((a: string) => a.startsWith('ssm:')))).toHaveLength(1);
    });

    it('may invoke the model on the exact ARNs of the EU profile and of the foundation model in its six EU regions, and nothing more', () => {
      expect(byId.ModelProfile?.Action).toBe('bedrock:InvokeModel');
      expect(list(byId.ModelProfile?.Resource).map(arnText)).toEqual([EXPECTED_PROFILE(FAKE_ACCOUNT)]);
      expect(byId.ModelFoundation?.Action).toBe('bedrock:InvokeModel');
      expect(list(byId.ModelFoundation?.Resource).map(arnText)).toEqual(EXPECTED_FOUNDATION);
      // The foundation model only when reached through the profile (never the global profile, never a direct call).
      expect(byId.ModelFoundation?.Condition).toEqual({ StringEquals: { 'bedrock:InferenceProfileArn': expect.anything() as unknown } });
      expect(arnText(byId.ModelFoundation?.Condition.StringEquals['bedrock:InferenceProfileArn'])).toBe(EXPECTED_PROFILE(FAKE_ACCOUNT));
      const text = JSON.stringify([byId.ModelProfile, byId.ModelFoundation]);
      expect(text).not.toMatch(/\*/);
      expect(text).not.toContain('bedrock:*');
      expect(text).not.toMatch(/global\.|us\.anthropic|apac\./);
      // The inactive model (Claude Haiku 5.5) is refused: none of its ARNs is on the role, and no id of it appears in the role.
      const named = [...list<unknown>(byId.ModelProfile?.Resource), ...list<unknown>(byId.ModelFoundation?.Resource)].map(arnText);
      for (const arn of [INACTIVE_PROFILE(FAKE_ACCOUNT), ...INACTIVE_FOUNDATION]) expect(named).not.toContain(arn);
      expect(text).not.toContain('claude-haiku-5-5');
      // Only InvokeModel: no provisioned throughput, no agent, no guardrail, no knowledge base, no model management.
      const bedrockActions = coachStatements.flatMap((s) => list(s.Action)).filter((a: string) => a.startsWith('bedrock:'));
      expect(bedrockActions).toEqual(['bedrock:InvokeModel', 'bedrock:InvokeModel']);
    });

    it('is the only role in the stage with any bedrock action, and no other statement or resource of the template names bedrock', () => {
      for (const [, r] of ofType('AWS::IAM::Role')) {
        if (r.Properties.RoleName === fnName) continue;
        expect(JSON.stringify(r.Properties.Policies ?? []), String(r.Properties.RoleName)).not.toMatch(/bedrock/i);
      }
      for (const [id, r] of resources) {
        if (r.Type === 'AWS::IAM::Role') continue;
        expect(JSON.stringify(r), id).not.toMatch(/bedrock/i);
      }
    });
  });

  describe('the routes', () => {
    const routes = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => String(r.Properties.RouteKey).includes('/coach/'));
    const authorizers = ofType('AWS::ApiGatewayV2::Authorizer');
    const appAuthorizerId = authorizers.find(([, a]) => a.Properties.Name === `cupmark-${stage}-cognito`)?.[0];

    it('are POST /coach/explanations, GET /coach/status, POST /coach/shop_explanations and POST /coach/brew_steps, on the app API only, behind the app authorizer', () => {
      expect(routes.map(([, r]) => r.Properties.RouteKey).sort()).toEqual(['GET /coach/status', 'POST /coach/brew_steps', 'POST /coach/explanations', 'POST /coach/shop_explanations']);
      for (const [, r] of routes) {
        expect(r.Properties.AuthorizationType).toBe('JWT');
        expect(r.Properties.AuthorizerId).toEqual({ Ref: appAuthorizerId });
      }
      const apis = ofType('AWS::ApiGatewayV2::Api');
      const appApi = apis.find(([, a]) => a.Properties.Name === `cupmark-${stage}-api`)?.[0];
      for (const [, r] of routes) expect(r.Properties.ApiId).toEqual({ Ref: appApi });
    });

    it('go to the coach function, and the coach function serves no other route', () => {
      const integrations = Object.fromEntries(ofType('AWS::ApiGatewayV2::Integration'));
      const coachIntegrations = Object.entries(integrations).filter(([, i]) => JSON.stringify(i.Properties.IntegrationUri).includes(fnId));
      expect(coachIntegrations).toHaveLength(1);
      const serving = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => JSON.stringify(r.Properties.Target).includes(`"${coachIntegrations[0]?.[0]}"`));
      expect(serving.map(([, r]) => r.Properties.RouteKey).sort()).toEqual(['GET /coach/status', 'POST /coach/brew_steps', 'POST /coach/explanations', 'POST /coach/shop_explanations']);
      expect(coachIntegrations[0]?.[1].Properties.PayloadFormatVersion).toBe('2.0');
    });

    it('have a low route throttle of their own, below the stage default', () => {
      const [, s] = ofType('AWS::ApiGatewayV2::Stage').find(([, r]) => r.Properties.RouteSettings !== undefined && JSON.stringify(r.Properties.RouteSettings).includes('coach')) as [string, Json];
      for (const key of ['POST /coach/explanations', 'GET /coach/status', 'POST /coach/shop_explanations', 'POST /coach/brew_steps']) {
        expect(s.Properties.RouteSettings[key]).toEqual({ ThrottlingRateLimit: COACH_LIMITS[stage].routeRate, ThrottlingBurstLimit: COACH_LIMITS[stage].routeBurst });
      }
      expect(COACH_LIMITS[stage].routeRate).toBeLessThanOrEqual(5);
    });
  });

  describe('the switches', () => {
    it.each(['coach-enabled', 'coach-review-enabled'])('%s is one standard String parameter with the value off, never a SecureString, tagged', (leaf) => {
      const params = ofType('AWS::SSM::Parameter').filter(([, r]) => r.Properties.Name === `/cupmark/${stage}/${leaf}`);
      expect(params).toHaveLength(1);
      expect(params[0]?.[1].Properties).toMatchObject({ Type: 'String', Tier: 'Standard', Value: 'off' });
      expect(params[0]?.[1].Properties.Tags).toMatchObject({ project: 'cupmark', stage });
    });
  });

  describe('the review records', () => {
    const adminRole = roleNamed(`cupmark-${stage}-admin-read`);
    const adminStatements = statementsOf(adminRole);
    const apiStatements = statementsOf(roleNamed(`cupmark-${stage}-api`));
    const authorizers = ofType('AWS::ApiGatewayV2::Authorizer');
    const operatorAuthorizer = authorizers.find(([, a]) => a.Properties.Name === `cupmark-${stage}-operator-cognito`)?.[0];

    it('are listed by GET /admin/coach_sessions on the admin API behind the operator authorizer only, and no app route has it', () => {
      const hit = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => String(r.Properties.RouteKey).includes('coach_sessions'));
      expect(hit.map(([, r]) => r.Properties.RouteKey)).toEqual(['GET /admin/coach_sessions']);
      expect(hit[0]?.[1].Properties.AuthorizationType).toBe('JWT');
      expect(hit[0]?.[1].Properties.AuthorizerId).toEqual({ Ref: operatorAuthorizer });
      const adminApi = ofType('AWS::ApiGatewayV2::Api').find(([, a]) => a.Properties.Name === `cupmark-${stage}-admin-api`)?.[0];
      expect(hit[0]?.[1].Properties.ApiId).toEqual({ Ref: adminApi });
    });

    it('are read by the admin read role through the one Query of gsi1 and the review switch, by its exact ARN, and by no table partition of their own', () => {
      const adminFn = ofType('AWS::Lambda::Function').find(([, f]) => f.Properties.FunctionName === `cupmark-${stage}-admin-read`)?.[1] as Json;
      expect(adminFn.Properties.Environment.Variables.COACH_REVIEW_SWITCH_PARAMETER).toBe(`/cupmark/${stage}/coach-review-enabled`);
      const sw = adminStatements.find((s) => s.Sid === 'CoachReviewSwitch');
      expect(sw?.Action).toBe('ssm:GetParameter');
      expect(list(sw?.Resource).map(arnText)).toEqual([`arn:aws:ssm:${REGION}:${FAKE_ACCOUNT}:parameter/cupmark/${stage}/coach-review-enabled`]);
      // The base-table partitions of the records (COACH_REVIEW#<review key>) are not reachable: neither statement names them.
      const table = adminStatements.find((s) => s.Sid === 'Table');
      expect(JSON.stringify(table?.Condition)).not.toContain('COACH_REVIEW');
      const index = adminStatements.find((s) => s.Sid === 'FeedbackIndex');
      expect(index?.Action).toBe('dynamodb:Query');
      expect(JSON.stringify(index?.Resource)).toMatch(/\/index\/gsi1"/);
      // The index statement stays unconditional on purpose: the index is the operator's review queue of every kind, the role reads
      // COACH_REVIEW#ALL on it by design, and an allow list of every gsi1 partition family would be a second copy that can silently
      // break a list. IAM's LeadingKeys of an index query names the index key, so it could only list them all (the admin read role was left like that on purpose).
      expect(index?.Condition).toBeUndefined();
      expect(JSON.stringify(adminStatements)).not.toMatch(/dynamodb:(Put|Update|Delete|BatchWrite|Scan)/);
    });

    it('are deleted by the API function (profile update and account deletion) through its table statement, which no coach or admin role shares', () => {
      const table = apiStatements.find((s) => s.Sid === 'Table');
      for (const action of ['dynamodb:Query', 'dynamodb:BatchWriteItem', 'dynamodb:UpdateItem', 'dynamodb:GetItem']) expect(list(table?.Action)).toContain(action);
      // The coach role cannot delete or list them.
      expect(JSON.stringify(coachStatements)).not.toMatch(/dynamodb:(Delete|BatchWrite|Query)/);
    });
  });

  describe('the template', () => {
    it('has no provisioned throughput, agent, knowledge base, guardrail, secret, KMS key or other fixed-fee resource, and passes every guard', () => {
      const types = new Set(resources.map(([, r]) => r.Type));
      for (const type of types) {
        expect(type, type).not.toMatch(/^AWS::(Bedrock|BedrockAgent|BedrockAgentCore|KMS|SecretsManager|WAF|WAFv2|EC2|RDS|ElastiCache|OpenSearch|OpenSearchServerless|MSK|AmazonMQ)/);
      }
      expect(JSON.stringify(template)).not.toMatch(/ProvisionedThroughput|ProvisionedModel|Guardrail|KnowledgeBase|"AWS::Bedrock/);
      const app = testApp({ context: { stage } });
      expect(formatViolations(checkApp(app.app))).toBe('');
    });
  });
});

describe.each(STAGES)('stage %s, failure alarms flag on', (stage) => {
  const app = new App({ analyticsReporting: false, context: readCdkJson().context });
  const cupmarkStage = new CupmarkStage(app, { stage, settings: { ...STAGE_SETTINGS[stage], failureAlarms: { enabled: true } } });
  const all = (Template.fromStack(cupmarkStage.core).toJSON() as { Resources: Record<string, Json> }).Resources;
  const entries = Object.entries(all);

  it('counts the coach log lines that carry spend_warning: true in a custom metric of this stage only, with a plain-text pattern', () => {
    // The audit filters (M4-T40e, test/alarms.test.ts) are other filters of the same type.
    const filters = entries.filter(([, r]) => r.Type === 'AWS::Logs::MetricFilter' && r.Properties.FilterName === `cupmark-${stage}-coach-spend-warning`);
    expect(filters).toHaveLength(1);
    const props = filters[0]?.[1].Properties as Json;
    // The exact text JSON.stringify makes of the field: matches whatever Lambda puts before the line.
    expect(props.FilterPattern).toBe('"\\"spend_warning\\":true"');
    expect(props.FilterPattern).toBe(COACH_SPEND_FILTER_PATTERN);
    expect(JSON.stringify({ spend_warning: true })).toBe('{"spend_warning":true}');
    expect(props.FilterName).toBe(`cupmark-${stage}-coach-spend-warning`);
    expect(props.MetricTransformations).toEqual([{ MetricNamespace: `Cupmark/${stage}/Coach`, MetricName: 'SpendWarning', MetricValue: '1' }]);
    const group = entries.find(([, r]) => r.Type === 'AWS::Logs::LogGroup' && r.Properties.LogGroupName === `/aws/lambda/cupmark-${stage}-coach`);
    expect(props.LogGroupName).toEqual({ Ref: group?.[0] });
  });

  it('has one alarm on that stage\'s metric, to the one alerts topic, that tells the topic once a day while the warning keeps coming', () => {
    const alarm = entries.find(([, r]) => r.Type === 'AWS::CloudWatch::Alarm' && r.Properties.AlarmName === `cupmark-${stage}-coach-spend-80-percent`)?.[1].Properties as Json;
    expect(alarm).toMatchObject({
      Namespace: coachSpendMetric(stage).namespace,
      MetricName: 'SpendWarning',
      Statistic: 'Sum',
      Period: 86_400,
      EvaluationPeriods: 1,
      Threshold: 1,
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      TreatMissingData: 'notBreaching',
    });
    const topic = entries.find(([, r]) => r.Type === 'AWS::SNS::Topic')?.[0];
    expect(alarm.AlarmActions).toEqual([{ Ref: topic }]);
  });

  it('passes every guard', () => {
    expect(formatViolations(checkApp(app))).toBe('');
  });
});

describe('the metric of the spend warning', () => {
  it('has a namespace per stage, so dev and prod in one account never count each other', () => {
    expect(coachSpendMetric('dev').namespace).not.toBe(coachSpendMetric('prod').namespace);
    expect(coachSpendMetric('dev').namespace).toBe('Cupmark/dev/Coach');
    expect(coachSpendMetric('prod').namespace).toBe('Cupmark/prod/Coach');
  });
});

describe('the default config', () => {
  it('has no coach alarm and no metric filter (the alerts topic exists only with the flag)', () => {
    for (const stage of STAGES) {
      const all = Object.values(templateOf(stage).Resources as Record<string, Json>);
      expect(all.filter((r) => r.Type === 'AWS::Logs::MetricFilter')).toEqual([]);
      expect(all.filter((r) => r.Type === 'AWS::CloudWatch::Alarm')).toEqual([]);
    }
  });
});

describe('the guardrail policy files of scripts/aws (applied by the owner before the deploy)', () => {
  const file = (name: string): string => readFileSync(fileURLToPath(new URL(`../../scripts/aws/${name}`, import.meta.url)), 'utf8');
  const boundary = JSON.parse(file('cupmark-boundary-policy.json')) as { Statement: Json[] };

  it('has one boundary statement for bedrock, InvokeModel only, on the exact ARNs the coach role names, without a wildcard', () => {
    const statements = boundary.Statement.filter((s) => JSON.stringify(s).includes('bedrock'));
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ Sid: 'CoachModelInvoke', Effect: 'Allow', Action: 'bedrock:InvokeModel' });
    const resources = (statements[0]?.Resource as string[]).map((r) => r.replace('${ACCOUNT}', FAKE_ACCOUNT).replace('${REGION}', REGION));
    // Both known models: the active one (Claude Haiku 4.5) and the one to switch back to (Claude Haiku 5.5), so a switch needs no second guardrail run.
    expect(resources).toEqual([EXPECTED_PROFILE(FAKE_ACCOUNT), ...EXPECTED_FOUNDATION, INACTIVE_PROFILE(FAKE_ACCOUNT), ...INACTIVE_FOUNDATION]);
    expect(JSON.stringify(statements[0])).not.toMatch(/\*/);
    expect(JSON.stringify(statements[0])).not.toMatch(/global\.|us\.anthropic|apac\./);
    // The role's own resources are the boundary's active-model part, exactly (the boundary is the upper limit, not the grant).
    const role = Object.values(templateOf('dev').Resources as Record<string, Json>).find((r) => r.Type === 'AWS::IAM::Role' && r.Properties.RoleName === 'cupmark-dev-coach') as Json;
    const named = (role.Properties.Policies as Json[]).flatMap((p) => p.PolicyDocument.Statement as Json[]).filter((s) => String(s.Sid).startsWith('Model')).flatMap((s) => list(s.Resource).map(arnText));
    expect(named.sort()).toEqual([EXPECTED_PROFILE(FAKE_ACCOUNT), ...EXPECTED_FOUNDATION].sort());
    for (const arn of named) expect(resources).toContain(arn);
  });

  it('keeps the Deny of IAM and foreign services and has no other bedrock text, and the execution policies never grant bedrock', () => {
    expect(boundary.Statement.at(-1)?.Sid).toBe('DenyIamAndForeignServices');
    for (const name of ['cupmark-cfn-execution-policy.json', 'cupmark-cfn-execution-extra-policy.json']) expect(file(name)).not.toMatch(/bedrock/i);
  });

  it('lets CloudFormation make what the coach adds, with the statements it has: the function, its parameters, the metric filter and the alarm (no change needed)', () => {
    const execution = [...(JSON.parse(file('cupmark-cfn-execution-policy.json')) as { Statement: Json[] }).Statement];
    const main = execution.find((s) => s.Sid === 'CupmarkNamedResources') as Json;
    for (const service of ['lambda:*', 'logs:*', 'ssm:*', 'cloudwatch:*']) expect(main.Action).toContain(service);
    const text = JSON.stringify(main.Resource);
    for (const part of ['function:cupmark-*', 'log-group:/aws/lambda/cupmark-*', 'parameter/cupmark/*', 'alarm:cupmark-*']) expect(text).toContain(part);
    // Reserved concurrency is lambda:PutFunctionConcurrency (inside lambda:*); provisioned concurrency stays denied.
    expect(file('cupmark-cfn-execution-policy.json')).toContain('lambda:PutProvisionedConcurrencyConfig');
  });
});

describe('the stage limits of the coach, pinned per stage', () => {
  it('are exactly the owner numbers: dev 2 slots, 2 per second, burst 5, 2 USD; prod 5 slots, 5 per second, burst 10, 20 USD', () => {
    expect(COACH_LIMITS.dev).toEqual({ concurrency: 2, routeRate: 2, routeBurst: 5, globalCapUsdCents: 200 });
    expect(COACH_LIMITS.prod).toEqual({ concurrency: 5, routeRate: 5, routeBurst: 10, globalCapUsdCents: 2000 });
  });

  it.each(STAGES)('keep a person at one request every 10 seconds within the route throttle, stage %s', (stage) => {
    const config = coachConfig(stage);
    expect(config.spacing_seconds).toBe(10);
    expect(config.brew_window_credits).toBe(12);
    expect(config.brew_window_seconds).toBe(180);
    expect(config.brew_day_credits).toBe(100);
    expect(config.brew_step_cap).toBe(12);
    expect(config.brew_session_seconds).toBe(10_800);
    // One person makes at most 6 requests a minute (0.1 per second): the route throttle serves at least 20 of them.
    expect(COACH_LIMITS[stage].routeRate / (60 / (config.spacing_seconds as number) / 60)).toBeGreaterThanOrEqual(20);
  });
});

describe.each(STAGES)('the brew step route, stage %s', (stage) => {
  const template = templateOf(stage);
  const resources = Object.entries(template.Resources as Record<string, Json>);
  const ofType = (type: string): [string, Json][] => resources.filter(([, r]) => r.Type === type);
  const route = (key: string): Json | undefined => ofType('AWS::ApiGatewayV2::Route').find(([, r]) => r.Properties.RouteKey === key)?.[1];

  it('is behind the app JWT authorizer, on the coach function only, with the same throttle as the other coach routes', () => {
    const brew = route('POST /coach/brew_steps');
    const shop = route('POST /coach/shop_explanations');
    expect(brew).toBeDefined();
    expect(brew?.Properties.AuthorizationType).toBe('JWT');
    expect(brew?.Properties.AuthorizerId).toEqual(shop?.Properties.AuthorizerId);
    expect(brew?.Properties.Target).toEqual(shop?.Properties.Target);
    const fnId = ofType('AWS::Lambda::Function').find(([, r]) => r.Properties.FunctionName === `cupmark-${stage}-coach`)?.[0] as string;
    const integration = ofType('AWS::ApiGatewayV2::Integration').find(([id]) => JSON.stringify(brew?.Properties.Target).includes(`"${id}"`));
    expect(JSON.stringify(integration?.[1].Properties.IntegrationUri)).toContain(fnId);
    const [, s] = ofType('AWS::ApiGatewayV2::Stage').find(([, r]) => JSON.stringify(r.Properties.RouteSettings ?? {}).includes('brew_steps')) as [string, Json];
    expect(s.Properties.RouteSettings['POST /coach/brew_steps']).toEqual(s.Properties.RouteSettings['POST /coach/shop_explanations']);
    expect(s.Properties.RouteSettings['POST /coach/brew_steps']).toEqual({ ThrottlingRateLimit: COACH_LIMITS[stage].routeRate, ThrottlingBurstLimit: COACH_LIMITS[stage].routeBurst });
  });

  it('adds no resource of a fixed-fee kind and keeps the coach switch off', () => {
    const types = new Set(resources.map(([, r]) => r.Type as string));
    for (const bad of ['AWS::KMS::Key', 'AWS::SecretsManager::Secret', 'AWS::WAFv2::WebACL', 'AWS::EC2::NatGateway', 'AWS::EC2::VPCEndpoint', 'AWS::RDS::DBInstance', 'AWS::OpenSearchService::Domain', 'AWS::ElastiCache::CacheCluster', 'AWS::Lambda::Alias', 'AWS::Lambda::Version', 'AWS::Bedrock::Agent', 'AWS::Bedrock::Guardrail', 'AWS::Bedrock::KnowledgeBase']) {
      expect(types.has(bad), bad).toBe(false);
    }
    const sw = ofType('AWS::SSM::Parameter').find(([, r]) => r.Properties.Name === `/cupmark/${stage}/coach-enabled`)?.[1];
    expect(sw?.Properties.Value).toBe('off');
    // The coach function's reserved concurrency stays the one cap, with no provisioned concurrency.
    const fn = ofType('AWS::Lambda::Function').find(([, r]) => r.Properties.FunctionName === `cupmark-${stage}-coach`)?.[1];
    expect(fn?.Properties.ReservedConcurrentExecutions).toBe(COACH_LIMITS[stage].concurrency);
  });
});
