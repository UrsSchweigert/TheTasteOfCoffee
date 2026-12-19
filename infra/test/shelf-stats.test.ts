/* eslint-disable @typescript-eslint/no-unsafe-member-access */
// ADR 0086 points 2, 5 and 6: the shelf statistics switch and the narrowest permissions around it.
// One standard parameter, created `off` in every stage; only the admin read function and the nightly
// job may read it, each by one `ssm:GetParameter` on that one ARN. The nightly job may write and delete
// the statistics items in their one admin-only partition and nowhere else; the admin read role may read
// that partition (no Scan, no write).
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { STAGES } from '../src/config.ts';
import type { StageName } from '../src/config.ts';
import {
  SHELF_STATS_PARTITION,
  SHELF_STATS_SWITCH_ENV,
  SHELF_STATS_SWITCH_OFF_VALUE,
  shelfStatsSwitchParameter,
} from '../src/shelf-stats.ts';
import { testApp } from './helpers.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function templateOf(stage: StageName): Json {
  const s = testApp({ context: { stage } }).stages[0];
  if (s === undefined) throw new Error(`stage ${stage} missing`);
  return Template.fromStack(s.core).toJSON();
}

describe('the names', () => {
  it('are fixed', () => {
    expect(SHELF_STATS_SWITCH_ENV).toBe('SHELF_STATS_SWITCH_PARAMETER');
    expect(shelfStatsSwitchParameter('dev')).toBe('/cupmark/dev/shelf-stats-enabled');
    expect(shelfStatsSwitchParameter('prod')).toBe('/cupmark/prod/shelf-stats-enabled');
    expect(SHELF_STATS_SWITCH_OFF_VALUE).toBe('off');
    expect(SHELF_STATS_PARTITION).toBe('ADMIN#SHELFSTATS');
  });
});

describe.each(STAGES)('stage %s', (stage) => {
  const template = templateOf(stage);
  const resources = Object.entries(template.Resources as Record<string, Json>);
  const ofType = (type: string): [string, Json][] => resources.filter(([, r]) => r.Type === type);
  const name = `/cupmark/${stage}/shelf-stats-enabled`;
  const statementsOf = (role: Json): Json[] => ((role.Properties.Policies ?? []) as Json[]).flatMap((p) => p.PolicyDocument.Statement as Json[]);
  const roleNamed = (n: string): Json => {
    const role = ofType('AWS::IAM::Role').find(([, r]) => r.Properties.RoleName === n)?.[1];
    if (role === undefined) throw new Error(`role ${n} missing`);
    return role;
  };

  it('creates one standard String parameter with the value off, never a SecureString', () => {
    const params = ofType('AWS::SSM::Parameter').filter(([, r]) => r.Properties.Name === name);
    expect(params).toHaveLength(1);
    expect(params[0]?.[1].Properties).toMatchObject({ Type: 'String', Tier: 'Standard', Value: 'off' });
  });

  it('is named in the environment of the admin read function and the nightly function only', () => {
    for (const [, fn] of ofType('AWS::Lambda::Function')) {
      const variables = (fn.Properties.Environment?.Variables ?? {}) as Record<string, unknown>;
      const fnName = String(fn.Properties.FunctionName);
      const expected = fnName === `cupmark-${stage}-admin-read` || fnName === `cupmark-${stage}-nightly-aggregates`;
      expect(variables[SHELF_STATS_SWITCH_ENV], fnName).toEqual(expected ? name : undefined);
    }
  });

  it('lets exactly the admin read role and the nightly role read it: one GetParameter on the exact ARN', () => {
    const readers: string[] = [];
    for (const [, role] of ofType('AWS::IAM::Role')) {
      if (!JSON.stringify(role.Properties.Policies ?? []).includes('shelf-stats-enabled')) continue;
      readers.push(String(role.Properties.RoleName));
      const own = statementsOf(role).filter((s) => s.Sid === 'ShelfStatsSwitch');
      expect(own).toHaveLength(1);
      expect(own[0]?.Action).toBe('ssm:GetParameter');
      expect(JSON.stringify(own[0]?.Resource)).toContain(`:parameter/cupmark/${stage}/shelf-stats-enabled`);
      expect(JSON.stringify(own[0]?.Resource)).not.toContain('*');
    }
    expect(readers.sort()).toEqual([`cupmark-${stage}-admin-read`, `cupmark-${stage}-nightly-aggregates`].sort());
  });

  it('lets the nightly role write and delete only the statistics partition, and gives it no new Scan or read', () => {
    const statements = statementsOf(roleNamed(`cupmark-${stage}-nightly-aggregates`));
    const own = statements.find((s) => s.Sid === 'WriteShelfStats');
    expect(own?.Effect).toBe('Allow');
    expect([...(own?.Action as string[])].sort()).toEqual(['dynamodb:BatchWriteItem', 'dynamodb:DeleteItem', 'dynamodb:PutItem']);
    expect(own?.Condition).toEqual({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['ADMIN#SHELFSTATS*'] } });
    expect(JSON.stringify(own?.Resource)).not.toContain('index');
    expect(statements.filter((s) => JSON.stringify(s.Action).includes('Scan'))).toHaveLength(1);
    expect(statements.filter((s) => JSON.stringify(s.Action).includes('dynamodb:Query'))).toEqual([]);
  });

  it('gives no other role a statement on the statistics partition', () => {
    for (const [, role] of ofType('AWS::IAM::Role')) {
      const n = String(role.Properties.RoleName);
      const mentions = JSON.stringify(role.Properties.Policies ?? []).includes('ADMIN#SHELFSTATS');
      expect(mentions, n).toBe(n === `cupmark-${stage}-admin-read` || n === `cupmark-${stage}-nightly-aggregates`);
    }
  });
});
