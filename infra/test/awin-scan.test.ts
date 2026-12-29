// The daily Awin scan and the deal routes (ADR 0121): the function, its schedule and role, who may
// read the token, the public redirect and the deal key grants.
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { ADMIN_READ_LEADING_KEYS } from '../src/admin.ts';
import { GO_THROTTLE } from '../src/api.ts';
import { STAGE_SETTINGS, STAGES } from '../src/config.ts';
import { testApp } from './helpers.ts';

type Json = Record<string, unknown>;
interface Resource {
  readonly Type: string;
  readonly Properties: Json;
}
interface Statement {
  readonly Sid?: string;
  readonly Action: string | string[];
  readonly Resource: unknown;
  readonly Condition?: unknown;
}

describe.each(STAGES)('stage %s: the Awin scan and the deals', (stage) => {
  const core = testApp({ context: { stage } }).stages[0]?.core;
  if (core === undefined) throw new Error(`stage ${stage} missing`);
  const all = (Template.fromStack(core).toJSON() as { Resources: Record<string, Resource> }).Resources;
  const ofType = (type: string): [string, Resource][] => Object.entries(all).filter(([, r]) => r.Type === type);
  const named = (type: string, property: string, name: string): Resource => {
    const hit = ofType(type).find(([, r]) => r.Properties[property] === name);
    if (hit === undefined) throw new Error(`no ${type} ${name}`);
    return hit[1];
  };
  const statementsOf = (roleName: string): Statement[] =>
    ((named('AWS::IAM::Role', 'RoleName', roleName).Properties.Policies ?? []) as { PolicyDocument: { Statement: Statement[] } }[]).flatMap((p) => p.PolicyDocument.Statement);
  const environmentOf = (fn: string): Json => (named('AWS::Lambda::Function', 'FunctionName', fn).Properties.Environment as { Variables: Json }).Variables;
  const parameterArn = (name: string): unknown => ({ 'Fn::Join': ['', ['arn:aws:ssm:eu-central-1:', { Ref: 'AWS::AccountId' }, `:parameter/cupmark/${stage}/${name}`]] });
  const scan = `cupmark-${stage}-awin-scan`;
  const merchants = stage === 'dev' ? '[{"id":16916,"hosts":["www.roastmarket.de"]}]' : '[]';

  it('has the function with the stage settings: publisher id and merchant in dev, neither in prod', () => {
    expect(environmentOf(scan)).toEqual({
      TABLE_NAME: expect.anything() as unknown,
      OFFERS_SWITCH_PARAMETER: `/cupmark/${stage}/offers-enabled`,
      AWIN_TOKEN_PARAMETER: `/cupmark/${stage}/awin-api-token`,
      AWIN_PUBLISHER_ID: stage === 'dev' ? '3187858' : '',
      AWIN_MERCHANTS: merchants,
      NODE_OPTIONS: '--enable-source-maps',
    });
    const fn = named('AWS::Lambda::Function', 'FunctionName', scan).Properties;
    expect(fn).toMatchObject({ Timeout: 90, Architectures: ['arm64'] });
    expect(fn.VpcConfig).toBeUndefined();
    expect(named('AWS::Logs::LogGroup', 'LogGroupName', `/aws/lambda/${scan}`).Properties.RetentionInDays).toBe(14);
  });

  it('runs once a day in the jobs group, enabled in dev and disabled in prod', () => {
    expect(named('AWS::Scheduler::Schedule', 'Name', scan).Properties).toMatchObject({
      GroupName: `cupmark-${stage}-jobs`,
      ScheduleExpression: 'cron(30 4 * * ? *)',
      State: stage === 'dev' ? 'ENABLED' : 'DISABLED',
    });
  });

  it('may read exactly the switch and the token, and put only the deal key', () => {
    expect(statementsOf(scan).filter((s) => s.Sid !== 'Logs').map((s) => [s.Sid, s.Action, s.Resource, s.Condition])).toEqual([
      ['Parameters', 'ssm:GetParameter', [parameterArn('awin-api-token'), parameterArn('offers-enabled')], undefined],
      ['DealList', 'dynamodb:PutItem', expect.anything(), { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['AWIN_DEALS'] } }],
    ]);
  });

  it('lets no other role read the token, and names it in no other function', () => {
    const roles = ofType('AWS::IAM::Role').filter(([, r]) => JSON.stringify(r).includes('awin-api-token'));
    expect(roles.map(([, r]) => r.Properties.RoleName)).toEqual([scan]);
    expect(JSON.stringify(ofType('AWS::IAM::Policy'))).not.toContain('awin-api-token');
    const functions = ofType('AWS::Lambda::Function').filter(([, r]) => JSON.stringify(r.Properties.Environment ?? {}).includes('awin-api-token'));
    expect(functions.map(([, r]) => r.Properties.FunctionName)).toEqual([scan]);
  });

  it('creates neither the switch nor the token parameter', () => {
    for (const [, r] of ofType('AWS::SSM::Parameter')) expect(String(r.Properties.Name)).not.toMatch(/offers-enabled|awin/);
    expect(JSON.stringify(all)).not.toContain('resolve:ssm');
  });

  it('gives the API function the switch, the shop hosts and the daily cap, and one read of the switch', () => {
    expect(environmentOf(`cupmark-${stage}-api`)).toMatchObject({
      OFFERS_SWITCH_PARAMETER: `/cupmark/${stage}/offers-enabled`,
      AWIN_MERCHANTS: merchants,
      GO_DAILY_CAP: STAGE_SETTINGS[stage].awin.goDailyCap,
    });
    expect(statementsOf(`cupmark-${stage}-api`).find((s) => s.Sid === 'OffersSwitch')).toMatchObject({ Action: 'ssm:GetParameter', Resource: parameterArn('offers-enabled') });
  });

  it('opens GET /go without a token, with its own throttle and no access log; the other deal routes need the token', () => {
    const appApi = ofType('AWS::ApiGatewayV2::Api').find(([, r]) => r.Properties.Name === `cupmark-${stage}-api`)?.[0];
    const onApp = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => (r.Properties.ApiId as Json).Ref === appApi);
    const authorization = (key: string): unknown => onApp.find(([, r]) => r.Properties.RouteKey === key)?.[1].Properties.AuthorizationType;
    expect(authorization('GET /go/{placement_id}')).toBe('NONE');
    expect(authorization('GET /deals')).toBe('JWT');
    expect(authorization('GET /offers/status')).toBe('JWT');
    const appStage = ofType('AWS::ApiGatewayV2::Stage').find(([, r]) => (r.Properties.ApiId as Json).Ref === appApi)?.[1];
    expect((appStage?.Properties.RouteSettings as Json)['GET /go/{placement_id}']).toEqual({ ThrottlingRateLimit: GO_THROTTLE[stage].rate, ThrottlingBurstLimit: GO_THROTTLE[stage].burst });
    // No access log at all, so API Gateway writes no source IP and no user agent.
    expect(appStage?.Properties.AccessLogSettings).toBeUndefined();
  });

  it('puts the admin deal routes on the operator authorizer only, with the deal key in both admin roles', () => {
    const adminApi = ofType('AWS::ApiGatewayV2::Api').find(([, r]) => r.Properties.Name === `cupmark-${stage}-admin-api`)?.[0];
    const operator = ofType('AWS::ApiGatewayV2::Authorizer').find(([, r]) => r.Properties.Name === `cupmark-${stage}-operator-cognito`)?.[0];
    for (const key of ['GET /admin/deals', 'POST /admin/deals/{placement_id}/removal', 'POST /admin/deals/{placement_id}/removal/dry_run']) {
      const routes = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => r.Properties.RouteKey === key);
      expect(routes, key).toHaveLength(1);
      expect(routes[0]?.[1].Properties).toMatchObject({ ApiId: { Ref: adminApi }, AuthorizationType: 'JWT', AuthorizerId: { Ref: operator } });
    }
    expect(ADMIN_READ_LEADING_KEYS).toContain('AWIN_DEALS*');
    const write = statementsOf(`cupmark-${stage}-admin-write`).find((s) => s.Sid === 'AwinDeals');
    expect(write?.Action).toEqual(['dynamodb:GetItem', 'dynamodb:PutItem']);
    expect(write?.Condition).toEqual({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['AWIN_DEALS'] } });
  });
});

describe('the alarm on GET /go', () => {
  it('matches the log line of the redirect and no other', async () => {
    const { GO_REQUEST_FILTER_PATTERN } = await import('../src/alarms.ts');
    const term = (/^"(.*)"$/.exec(GO_REQUEST_FILTER_PATTERN)?.[1] ?? '').replace(/\\"/g, '"');
    expect(JSON.stringify({ operation: 'goToPlacement', status: 302, request_id: 'x' })).toContain(term);
    expect(JSON.stringify({ operation: 'listDeals', status: 200, request_id: 'x' })).not.toContain(term);
  });
});
