// The editorial lists routes (ADR 0083 point j): the app's two behind the app authorizer only, the admin's behind the
// operator authorizer only, and the admin write role's grant on the lists partition.
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { STAGES } from '../src/config.ts';
import type { StageName } from '../src/config.ts';
import { testApp } from './helpers.ts';

interface Resource { Type: string; Properties: Record<string, unknown> }
interface Statement { Sid?: string; Action: string | string[]; Condition?: unknown }

const APP_ROUTES = ['GET /lists', 'GET /lists/{list_id}'];
const ADMIN_ROUTES = [
  'GET /admin/lists',
  'POST /admin/list_publications',
  'POST /admin/list_publications/dry_run',
  'POST /admin/lists',
  'POST /admin/lists/dry_run',
];

describe.each(STAGES)('the editorial lists, stage %s', (stage: StageName) => {
  const core = testApp({ context: { stage } }).stages[0]?.core;
  if (core === undefined) throw new Error('stage missing');
  const resources = (Template.fromStack(core).toJSON() as { Resources: Record<string, Resource> }).Resources;
  const ofType = (type: string): [string, Resource][] => Object.entries(resources).filter(([, r]) => r.Type === type);
  const ref = (value: unknown): string => (value as { Ref: string }).Ref;
  const apiId = (name: string): string | undefined => ofType('AWS::ApiGatewayV2::Api').find(([, r]) => r.Properties.Name === name)?.[0];
  const listRoutes = ofType('AWS::ApiGatewayV2::Route')
    .map(([, r]) => r.Properties)
    .filter((p) => /\/(lists|list_publications)(\/|$)/.test(String(p.RouteKey)));

  it.each([
    ['app', `cupmark-${stage}-api`, APP_ROUTES],
    ['operator', `cupmark-${stage}-admin-api`, ADMIN_ROUTES],
  ])('puts the %s routes on their own API, behind its authorizer only', (_who, name, expected) => {
    const api = apiId(name);
    expect(api).toBeDefined();
    const mine = listRoutes.filter((p) => ref(p.ApiId) === api);
    expect(mine.map((p) => String(p.RouteKey)).sort()).toEqual(expected);
    const authorizers = ofType('AWS::ApiGatewayV2::Authorizer').filter(([, a]) => ref(a.Properties.ApiId) === api);
    expect(authorizers).toHaveLength(1);
    for (const route of mine) {
      expect(route.AuthorizationType, String(route.RouteKey)).toBe('JWT');
      expect(ref(route.AuthorizerId)).toBe(authorizers[0]?.[0]);
    }
  });

  it('has no other lists route', () => {
    expect(listRoutes).toHaveLength(APP_ROUTES.length + ADMIN_ROUTES.length);
  });

  it('lets the admin write role get, query and put the lists partition and nothing more on it', () => {
    const statements = ofType('AWS::IAM::Role')
      .filter(([, r]) => r.Properties.RoleName === `cupmark-${stage}-admin-write`)
      .flatMap(([, r]) => (r.Properties.Policies as { PolicyDocument: { Statement: Statement[] } }[]).flatMap((p) => p.PolicyDocument.Statement));
    const onLists = statements.filter((s) => JSON.stringify(s.Condition ?? '').includes('EDITORIAL_LISTS'));
    expect(onLists.map((s) => s.Sid)).toEqual(['EditorialLists']);
    expect([onLists[0]?.Action].flat().sort()).toEqual(['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query']);
    expect(onLists[0]?.Condition).toEqual({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['EDITORIAL_LISTS'] } });
  });
});
