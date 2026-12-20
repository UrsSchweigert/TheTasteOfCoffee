/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
// M7-T101 (ADR 0073): the daily coffees route, the switch parameter name and its one grant.
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { coffeeDbDailySwitchParameter } from '../src/api.ts';
import { STAGES } from '../src/config.ts';
import type { StageName } from '../src/config.ts';
import { testApp } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function templateOf(stage: StageName): Json {
  const s = testApp({ context: { stage } }).stages[0];
  if (s === undefined) throw new Error(`stage ${stage} missing`);
  return Template.fromStack(s.core).toJSON();
}

describe.each(STAGES)('stage %s', (stage) => {
  const template = templateOf(stage);
  const resources = Object.entries(template.Resources as Record<string, Json>);
  const ofType = (type: string): [string, Json][] => resources.filter(([, r]) => r.Type === type);
  const apiRole = ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === `cupmark-${stage}-api`)?.[1];
  const statements = (apiRole?.Properties.Policies[0].PolicyDocument.Statement ?? []) as Json[];

  it('serves GET /catalogue_daily behind the JWT authorizer, from the API function', () => {
    const matches = ofType('AWS::ApiGatewayV2::Route').filter(([, r]) => r.Properties.RouteKey === 'GET /catalogue_daily');
    expect(matches).toHaveLength(1);
    const route = matches[0]?.[1];
    expect(route?.Properties.AuthorizationType).toBe('JWT');
    expect(route?.Properties.AuthorizerId).toBeDefined();
  });

  it('names the switch parameter in the API function only', () => {
    const expected = `/cupmark/${stage}/coffeedb-daily-enabled`;
    expect(coffeeDbDailySwitchParameter(stage)).toBe(expected);
    expect(expected).toMatch(/^\/cupmark\/(dev|prod)\/coffeedb-daily-enabled$/);
    for (const [, fn] of ofType('AWS::Lambda::Function')) {
      const variables = (fn.Properties.Environment?.Variables ?? {}) as Json;
      if (fn.Properties.FunctionName === `cupmark-${stage}-api`) expect(variables.COFFEEDB_DAILY_SWITCH_PARAMETER).toBe(expected);
      else expect(variables).not.toHaveProperty('COFFEEDB_DAILY_SWITCH_PARAMETER');
    }
  });

  it('lets the API role read exactly that one parameter, GetParameter only, no wildcard', () => {
    const reads = statements.filter((st) => JSON.stringify(st.Resource).includes('coffeedb-daily-enabled'));
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ Sid: 'CoffeeDbDailySwitch', Effect: 'Allow', Action: 'ssm:GetParameter' });
    expect(JSON.stringify(reads[0]?.Resource)).not.toContain('*');
    for (const [, r] of ofType('AWS::IAM::Role')) {
      if (r.Properties.RoleName === `cupmark-${stage}-api`) continue;
      expect(JSON.stringify(r.Properties.Policies ?? []), String(r.Properties.RoleName)).not.toContain('coffeedb-daily-enabled');
    }
  });

  it('creates no parameter and resolves none at deploy time', () => {
    expect(ofType('AWS::SSM::Parameter').filter(([, r]) => ![`/cupmark/${stage}/tutorials-enabled`, `/cupmark/${stage}/sharing-enabled`, `/cupmark/${stage}/shelf-stats-enabled`, `/cupmark/${stage}/coach-enabled`, `/cupmark/${stage}/coach-review-enabled`].includes(String(r.Properties.Name)))).toEqual([]);
    expect(JSON.stringify(template)).not.toMatch(/resolve:ssm/);
  });

  it('adds no fixed-fee resource', () => {
    const forbidden = /^AWS::(EC2::(NatGateway|VPC|VPCEndpoint)|WAFv2::|KMS::|SecretsManager::|RDS::|OpenSearch|Elasticsearch::|ElastiCache::|CloudFront::(?!Distribution$|OriginAccessControl$|ResponseHeadersPolicy$)|Route53::)/;
    expect(resources.filter(([, r]) => forbidden.test(r.Type as string)).map(([, r]) => r.Type)).toEqual([]);
    expect(JSON.stringify(template)).not.toContain('ProvisionedConcurrency');
  });
});
