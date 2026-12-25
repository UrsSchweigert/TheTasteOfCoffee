/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
// ADR 0102 point 8: the sharing switch. One standard parameter, created `off` in every stage;
// only the API function (which serves /profile) and the nightly rebuild may read it, each with
// one `ssm:GetParameter` on that one ARN; nothing wider was added.
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { STAGES } from '../src/config.ts';
import { API_ROUTES } from '../src/routes.ts';
import type { StageName } from '../src/config.ts';
import { SHARING_SWITCH_ENV, SHARING_SWITCH_OFF_VALUE, sharingSwitchParameter } from '../src/sharing.ts';
import { testApp } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function templateOf(stage: StageName): Json {
  const s = testApp({ context: { stage } }).stages[0];
  if (s === undefined) throw new Error(`stage ${stage} missing`);
  return Template.fromStack(s.core).toJSON();
}

const actionsOf = (s: Json): string[] => (Array.isArray(s.Action) ? (s.Action as string[]) : [String(s.Action)]);

describe('the names', () => {
  it('are fixed', () => {
    expect(SHARING_SWITCH_ENV).toBe('SHARING_SWITCH_PARAMETER');
    expect(sharingSwitchParameter('dev')).toBe('/cupmark/dev/sharing-enabled');
    expect(sharingSwitchParameter('prod')).toBe('/cupmark/prod/sharing-enabled');
    expect(SHARING_SWITCH_OFF_VALUE).toBe('off');
  });
});

// ADR 0120: the routes that refuse missing sharing answers must be served by the function that can read the switch.
it('serves the eleven consent-gated routes from the API function', () => {
  const gated = [
    'POST /beans', 'POST /beans/{bean_id}/label_photos', 'POST /label_photos/{photo_id}/complete', 'POST /shelf', 'PUT /shelf/{shelf_entry_id}',
    'POST /brews', 'PUT /brews/{brew_id}', 'GET /beans/{bean_id}/community', 'GET /beans/{bean_id}/recipes/top', 'GET /rankings', 'GET /shelf_community',
  ];
  expect(API_ROUTES.filter((route) => route.target === 'api').map((route) => `${route.method} ${route.path}`)).toEqual(expect.arrayContaining(gated));
});

describe.each(STAGES)('stage %s', (stage) => {
  const template = templateOf(stage);
  const resources = Object.entries(template.Resources as Record<string, Json>);
  const ofType = (type: string): [string, Json][] => resources.filter(([, r]) => r.Type === type);
  const name = `/cupmark/${stage}/sharing-enabled`;
  const statementsOf = (role: Json): Json[] => ((role.Properties.Policies ?? []) as Json[]).flatMap((p) => p.PolicyDocument.Statement as Json[]);
  const ssmStatements = (role: Json): Json[] =>
    statementsOf(role).filter((s) => actionsOf(s).some((a) => a.startsWith('ssm:')));
  const mentions = (role: Json): boolean => JSON.stringify(role.Properties.Policies ?? []).includes('sharing-enabled');

  it('creates one standard String parameter, value off, never a SecureString, tagged', () => {
    const params = ofType('AWS::SSM::Parameter').filter(([, r]) => r.Properties.Name === name);
    expect(params).toHaveLength(1);
    expect(params[0]?.[1].Properties).toMatchObject({ Name: name, Type: 'String', Tier: 'Standard', Value: 'off' });
    expect(params[0]?.[1].Properties.Tags).toMatchObject({ project: 'cupmark', stage });
  });

  it('adds no other parameter than the tutorials switch and this one', () => {
    expect(ofType('AWS::SSM::Parameter').map(([, r]) => r.Properties.Name).sort()).toEqual(
      [`/cupmark/${stage}/coach-enabled`, `/cupmark/${stage}/sharing-enabled`, `/cupmark/${stage}/shelf-stats-enabled`, `/cupmark/${stage}/tutorials-enabled`].sort(),
    );
  });

  it('is named in the environment of the API function and the nightly function only', () => {
    for (const [, fn] of ofType('AWS::Lambda::Function')) {
      const variables = (fn.Properties.Environment?.Variables ?? {}) as Record<string, unknown>;
      const fnName = String(fn.Properties.FunctionName);
      const expected = fnName === `cupmark-${stage}-api` || fnName === `cupmark-${stage}-nightly-aggregates`;
      expect(variables[SHARING_SWITCH_ENV], fnName).toEqual(expected ? name : undefined);
    }
  });

  it('lets exactly the API role and the nightly role read it: one GetParameter on the exact ARN, no wildcard', () => {
    const readers: string[] = [];
    for (const [, role] of ofType('AWS::IAM::Role')) {
      if (!mentions(role)) continue;
      readers.push(String(role.Properties.RoleName));
      const own = statementsOf(role).filter((s) => s.Sid === 'SharingSwitch');
      expect(own).toHaveLength(1);
      expect(own[0]?.Effect).toBe('Allow');
      expect(own[0]?.Action).toBe('ssm:GetParameter');
      const arn = JSON.stringify(own[0]?.Resource);
      expect(arn).toContain(`:parameter/cupmark/${stage}/sharing-enabled`);
      expect(arn).not.toContain('*');
    }
    expect(readers.sort()).toEqual([`cupmark-${stage}-api`, `cupmark-${stage}-nightly-aggregates`].sort());
  });

  it('gives the nightly role no wider SSM access, no Scan change and no write beyond the existing ones', () => {
    const role = ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === `cupmark-${stage}-nightly-aggregates`)?.[1];
    if (role === undefined) throw new Error('nightly role missing');
    expect(ssmStatements(role).map((s) => s.Sid)).toEqual(['SharingSwitch', 'ShelfStatsSwitch']);
    expect(statementsOf(role).map((s) => s.Sid)).toEqual(['Logs', 'ScanTable', 'WriteAggregates', 'WriteCoffeeDirectory', 'WriteAudit', 'SharingSwitch', 'WriteShelfStats', 'ShelfStatsSwitch']);
    const scan = statementsOf(role).find((s) => s.Sid === 'ScanTable');
    expect(scan).toMatchObject({ Action: 'dynamodb:Scan' });
    expect(JSON.stringify(scan?.Resource)).not.toContain('index');
  });

  it('adds to the API role one SSM statement and nothing else', () => {
    const role = ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === `cupmark-${stage}-api`)?.[1];
    if (role === undefined) throw new Error('api role missing');
    for (const s of statementsOf(role)) {
      if (s.Sid === 'SharingSwitch') continue;
      expect(JSON.stringify(s), String(s.Sid)).not.toContain('sharing-enabled');
    }
    for (const s of ssmStatements(role)) expect(actionsOf(s)).toEqual(['ssm:GetParameter']);
  });

  it('adds no fixed-fee resource', () => {
    for (const type of ['AWS::EC2::VPC', 'AWS::EC2::NatGateway', 'AWS::EC2::VPCEndpoint', 'AWS::SecretsManager::Secret', 'AWS::KMS::Key']) {
      expect(ofType(type), type).toEqual([]);
    }
    expect(resources.filter(([, r]) => String(r.Type).startsWith('AWS::WAF'))).toEqual([]);
  });
});
