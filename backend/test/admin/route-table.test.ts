// The five admin routers and contracts/admin.openapi.yaml (M19-T35): every route of every router is an
// operation of the admin contract with the same method, path template and operation id; every admin
// operation of the contract is served by exactly one router; no path can be matched by two routes of
// one router; and every router refuses a caller who is not the operator before it reads anything
// (the authoriser checks themselves are tested in read-api.test.ts and the structure tests).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { CAPTURE_ROUTES } from '../../src/admin/capture-api.ts';
import { HIGHLIGHT_ROUTES } from '../../src/admin/highlight-api.ts';
import { READ_ROUTES } from '../../src/admin/read-api.ts';
import { TUTORIAL_ROUTES } from '../../src/admin/tutorial-api.ts';
import { WRITE_ROUTES } from '../../src/admin/write-api.ts';
import { ADMIN_PART, patternOf } from '../../src/api/route-table.ts';
import type { PathRoute } from '../../src/api/route-table.ts';

const contract = parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'contracts', 'admin.openapi.yaml'), 'utf8')) as {
  paths: Record<string, Record<string, { operationId?: string }>>;
};
const VERBS = new Set(['get', 'put', 'post', 'delete']);
const declared = Object.entries(contract.paths).flatMap(([path, item]) =>
  Object.entries(item).flatMap(([verb, operation]) => (VERBS.has(verb) && operation.operationId !== undefined ? [`${verb.toUpperCase()} ${path} ${operation.operationId}`] : [])),
);

const TABLES: Record<string, readonly (PathRoute & { readonly operation?: string })[]> = {
  read: READ_ROUTES,
  write: WRITE_ROUTES,
  highlight: HIGHLIGHT_ROUTES,
  capture: CAPTURE_ROUTES,
  tutorials: TUTORIAL_ROUTES.map(({ method, path, operation }) => ({ method: method as PathRoute['method'], path, operation })),
};

/**
 * Admin operations the contract has (contract first) whose handlers a later task writes. Each leaves this list in the
 * task that adds its route to one of the tables; a route served and listed here, or a contract operation neither
 * served nor listed, fails the test below.
 */
const NOT_YET_SERVED = [
  // The package photo of a curated entry (ADR 0118 point 13): contract only, no handler or route yet.
  'POST /admin/curated_entries/{entry_id}/photos adminCreateCuratedPhoto',
  'POST /admin/curated_entries/{entry_id}/photos/{photo_id}/complete adminCompleteCuratedPhoto',
  'DELETE /admin/curated_entries/{entry_id}/capture_picture adminRemoveCapturePicture',
  'GET /admin/brands adminListBrands',
  'GET /admin/contributors adminListContributors',
  'GET /admin/contributors/{contributor_code} adminGetContributor',
  'GET /admin/lists adminListLists',
  'POST /admin/list_publications adminPublishList',
  'POST /admin/list_publications/dry_run adminPublishListDryRun',
  'POST /admin/lists adminEditList',
  'POST /admin/lists/dry_run adminEditListDryRun',
  'GET /admin/roaster_countries adminListRoasterCountries',
  'GET /admin/roasters adminListRoasters',
  'POST /admin/brands/{brand_id}/roaster_link adminSetBrandRoasterLink',
  'POST /admin/brands/{brand_id}/roaster_link/dry_run adminSetBrandRoasterLinkDryRun',
  'POST /admin/capture_proposals/{proposal_id}/decision adminDecideCaptureProposal',
  'POST /admin/capture_proposals/{proposal_id}/decision/dry_run adminDecideCaptureProposalDryRun',
  'POST /admin/contributors adminSetContributor',
  'POST /admin/contributors/dry_run adminSetContributorDryRun',
  'POST /admin/curated_entries/{entry_id}/capture_picture adminChooseCapturePicture',
  'POST /admin/curated_entries/{entry_id}/capture_picture/dry_run adminCapturePictureDryRun',
];

const key = (route: PathRoute & { readonly operation?: string }): string => `${route.method} ${route.path} ${route.operation ?? ''}`;

describe('the admin route tables against contracts/admin.openapi.yaml', () => {
  it('every route is a contract operation with the same method, path template and operation id', () => {
    for (const [name, table] of Object.entries(TABLES)) {
      for (const route of table) expect(declared, `${name}: ${key(route)}`).toContain(key(route));
    }
  });

  it('every admin operation of the contract is served by exactly one router, except the ones listed as not yet served', () => {
    const served = Object.values(TABLES).flatMap((table) => table.map(key));
    expect(new Set(served).size).toBe(served.length);
    expect([...served, ...NOT_YET_SERVED].sort()).toEqual([...declared].sort());
  });

  it('no path is matched by two routes of one router and method (so the order of a table never decides)', () => {
    // A sample path per route: each parameter filled with a fixed id; no other route of the same method may match it.
    for (const [name, table] of Object.entries(TABLES)) {
      for (const route of table) {
        const sample = route.path.replace(/\{[a-z_]+\}/g, 'X1');
        const hits = table.filter((other) => other.method === route.method && patternOf(other.path, ADMIN_PART).test(sample));
        expect(hits.map(key), `${name}: ${sample}`).toEqual([key(route)]);
      }
    }
  });

  it('every path is under /admin and its parameters carry the contract names', () => {
    for (const table of Object.values(TABLES)) for (const route of table) expect(route.path).toMatch(/^\/admin\/[a-z_]+(?:\/(?:[a-z_]+|\{[a-z_]+\}))*$/);
  });
});
