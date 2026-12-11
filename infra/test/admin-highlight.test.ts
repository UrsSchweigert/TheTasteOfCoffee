// The Highlight pool routes and the daily job (ADR 0095, M7-T146): contract match and least privilege.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { HIGHLIGHT_ADMIN_ROUTES } from '../src/admin-highlight.ts';
import { STAGES, STAGE_SETTINGS } from '../src/config.ts';
import { checkApp, formatViolations } from '../src/guards.ts';
import { CupmarkStage } from '../src/stage.ts';
import { readCdkJson } from './helpers.ts';

type Json = Record<string, unknown>;
interface Resource {
  readonly Type: string;
  readonly Properties: Json;
}
interface Statement {
  readonly Sid?: string;
  readonly Action: string | string[];
}

const requireFromBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const yaml = requireFromBackend('yaml') as { parse: (text: string) => unknown };
const contract = yaml.parse(
  readFileSync(fileURLToPath(new URL('../../contracts/admin.openapi.yaml', import.meta.url)), 'utf8'),
) as { paths: Record<string, Record<string, unknown>> };

describe('the Highlight admin routes', () => {
  it('exist in contracts/admin.openapi.yaml', () => {
    for (const r of HIGHLIGHT_ADMIN_ROUTES) expect(contract.paths[r.path]?.[r.method.toLowerCase()], `${r.method} ${r.path}`).toBeDefined();
  });
});

describe.each(STAGES)('highlight, stage %s', (stage) => {
  const app = new App({ analyticsReporting: false, context: readCdkJson().context });
  const cupmarkStage = new CupmarkStage(app, { stage, settings: STAGE_SETTINGS[stage] });
  const all = (Template.fromStack(cupmarkStage.core).toJSON() as { Resources: Record<string, Resource> }).Resources;
  const find = (type: string, key: string, value: string): Resource | undefined =>
    Object.values(all).find((r) => r.Type === type && r.Properties[key] === value);
  const statementsOf = (name: string): Statement[] =>
    ((find('AWS::IAM::Role', 'RoleName', name)?.Properties.Policies as { PolicyDocument: { Statement: Statement[] } }[] | undefined) ?? []).flatMap(
      (p) => p.PolicyDocument.Statement,
    );
  const TABLE_ACTIONS = ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query', 'dynamodb:UpdateItem'];

  it('passes the guards (names, tags, region, no fixed-fee resource)', () => {
    expect(formatViolations(checkApp(app))).toBe('');
  });

  it('gives the daily job only table get, put, query and update, TABLE_NAME, arm64', () => {
    // The dev wipe (M7-T153) adds DeleteItem on the same table, on dev only, limited to the Highlight's keys.
    const wipe = stage === 'dev' ? [['TableWipe', 'dynamodb:DeleteItem']] : [];
    expect(statementsOf(`cupmark-${stage}-highlight-daily`).filter((s) => s.Sid !== 'Logs').map((s) => [s.Sid, s.Action])).toEqual([['Table', TABLE_ACTIONS], ...wipe]);
    const wipeStatement = statementsOf(`cupmark-${stage}-highlight-daily`).find((s) => s.Sid === 'TableWipe') as { Condition?: unknown } | undefined;
    expect(wipeStatement?.Condition ?? null).toStrictEqual(stage === 'dev' ? { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['CDB#HIGHLIGHT*'] } } : null);
    const fn = find('AWS::Lambda::Function', 'FunctionName', `cupmark-${stage}-highlight-daily`);
    expect(Object.keys((fn?.Properties.Environment as { Variables: Json }).Variables).filter((k) => k !== 'NODE_OPTIONS')).toEqual(['TABLE_NAME']);
    expect(fn?.Properties.Architectures).toEqual(['arm64']);
  });

  it('starts the daily job at 00:10 UTC in the jobs group', () => {
    expect(find('AWS::Scheduler::Schedule', 'Name', `cupmark-${stage}-highlight-daily`)?.Properties).toMatchObject({
      ScheduleExpression: 'cron(10 0 * * ? *)',
      ScheduleExpressionTimezone: 'UTC',
      GroupName: `cupmark-${stage}-jobs`,
    });
  });

  it('gives the admin function the table only, with the operator client id', () => {
    expect(statementsOf(`cupmark-${stage}-admin-highlight`).filter((s) => s.Sid !== 'Logs').map((s) => [s.Sid, s.Action])).toEqual([['Table', TABLE_ACTIONS]]);
    const fn = find('AWS::Lambda::Function', 'FunctionName', `cupmark-${stage}-admin-highlight`);
    expect(Object.keys((fn?.Properties.Environment as { Variables: Json }).Variables).filter((k) => k !== 'NODE_OPTIONS').sort()).toEqual(['OPERATOR_CLIENT_ID', 'TABLE_NAME']);
  });
});
