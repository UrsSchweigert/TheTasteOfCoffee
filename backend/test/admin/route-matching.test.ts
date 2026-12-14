// The route matching of the five admin routers, written down before they moved to the shared route
// table (M19-T35) and kept as the proof that nothing changed: what is a route (the operation in the log,
// 403 for a caller without an operator token), what is 404 (`adminNoRoute`, before any token is read),
// and where the 64-character limit of a path part lies. Every expectation passed before the refactor.
import { describe, expect, it } from 'vitest';
import { createAdminCaptureApi } from '../../src/admin/capture-api.ts';
import { createAdminHighlightApi } from '../../src/admin/highlight-api.ts';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import { createAdminTutorialApi } from '../../src/admin/tutorial-api.ts';
import { createAdminWriteApi } from '../../src/admin/write-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { adminEvent } from './support.ts';

type Handler = (event: ReturnType<typeof adminEvent>) => Promise<ApiResult>;

/** A router whose operator client is not configured: a matched route answers 403 (and never touches a store), anything else 404. */
function routers(logs: LogEntry[]): Record<string, Handler> {
  const log = (entry: LogEntry): void => void logs.push(entry);
  const base = { store: {} as never, operatorClientId: undefined, log };
  return {
    read: createAdminReadApi(base),
    write: createAdminWriteApi(base),
    highlight: createAdminHighlightApi(base),
    capture: createAdminCaptureApi({ ...base, photos: undefined, barcodes: {} as never }),
    tutorials: createAdminTutorialApi(base),
  };
}

const ID = '01JDQ8Z6V3W4X5Y6Z7A8B9C0DF';
const LONG = 'a'.repeat(64);
const TOO_LONG = 'a'.repeat(65);

/** [router, method, path, operation]: every route of every admin router once, with an id where it has a parameter. */
const ROUTES: readonly [string, string, string, string][] = [
  ['read', 'GET', '/admin/placements', 'adminListPlacements'],
  ['read', 'GET', '/admin/placement_counters', 'adminListPlacementCounters'],
  ['read', 'GET', '/admin/feedback', 'adminListFeedback'],
  ['read', 'GET', `/admin/subscriptions/${ID}`, 'adminGetSubscription'],
  ['read', 'GET', `/admin/data_requests/${ID}`, 'adminGetDataRequests'],
  ['read', 'GET', '/admin/rebuild_status', 'adminGetRebuildStatus'],
  ['read', 'GET', '/admin/audit', 'adminListAudit'],
  ['read', 'GET', '/admin/proposals', 'adminListProposals'],
  ['read', 'GET', '/admin/moderated_beans', 'adminListModeratedBeans'],
  ['read', 'GET', '/admin/thresholds', 'adminListThresholds'],
  ['read', 'GET', '/admin/contributions', 'adminListContributions'],
  ['read', 'GET', '/admin/unverified_beans', 'adminListUnverifiedBeans'],
  ['read', 'GET', `/admin/photos/${ID}`, 'adminGetPhoto'],
  ['read', 'GET', '/admin/curated_makers', 'adminListCuratedMakers'],
  ['read', 'GET', '/admin/curated_entries', 'adminListCuratedEntries'],
  ['write', 'POST', '/admin/bean_states', 'adminSetBeanState'],
  ['write', 'POST', '/admin/bean_states/dry_run', 'adminSetBeanStateDryRun'],
  ['write', 'POST', '/admin/thresholds', 'adminChangeThreshold'],
  ['write', 'POST', '/admin/thresholds/dry_run', 'adminChangeThresholdDryRun'],
  ['highlight', 'GET', '/admin/highlight_pool', 'adminListHighlightPool'],
  ['highlight', 'PUT', `/admin/highlight_pool/${ID}`, 'adminSetHighlightQuality'],
  ['capture', 'GET', '/admin/visits', 'adminListVisits'],
  ['capture', 'POST', '/admin/visits', 'adminStartVisit'],
  ['capture', 'GET', `/admin/visits/${ID}/captures`, 'adminListCaptures'],
  ['capture', 'POST', `/admin/visits/${ID}/captures`, 'adminCreateCapture'],
  ['capture', 'POST', `/admin/captures/${ID}/photos`, 'adminCreateCapturePhoto'],
  ['capture', 'POST', `/admin/captures/${ID}/photos/${ID}/complete`, 'adminCompleteCapturePhoto'],
  ['capture', 'DELETE', `/admin/captures/${ID}/photos/${ID}`, 'adminDeleteCapturePhoto'],
  ['capture', 'DELETE', `/admin/captures/${ID}`, 'adminDeleteCapture'],
  ['capture', 'PUT', `/admin/captures/${ID}/ean`, 'adminSetCaptureEan'],
  ['capture', 'POST', `/admin/visits/${ID}/analysis/dry_run`, 'adminStartAnalysisDryRun'],
  ['capture', 'POST', `/admin/visits/${ID}/analysis`, 'adminStartAnalysis'],
  ['capture', 'GET', `/admin/runs/${ID}`, 'adminGetRun'],
  ['capture', 'GET', '/admin/capture_proposals', 'adminListCaptureProposals'],
  ['capture', 'GET', '/admin/nearby_shops', 'adminNearbyShops'],
  ['capture', 'GET', `/admin/barcodes/${ID}`, 'adminGetBarcode'],
  ['tutorials', 'GET', '/admin/tutorials', 'adminListTutorials'],
  ['tutorials', 'GET', `/admin/tutorials/${ID}`, 'adminGetTutorial'],
  ['tutorials', 'PUT', `/admin/tutorials/${ID}/steps/${ID}`, 'adminSaveTutorialStep'],
  ['tutorials', 'DELETE', `/admin/tutorials/${ID}/draft`, 'adminDiscardTutorialDraft'],
  ['tutorials', 'POST', `/admin/tutorials/${ID}/publication/dry_run`, 'adminPublishTutorialDryRun'],
  ['tutorials', 'POST', `/admin/tutorials/${ID}/publication`, 'adminPublishTutorial'],
  ['tutorials', 'POST', `/admin/tutorials/${ID}/photos`, 'adminCreateTutorialPhoto'],
  ['tutorials', 'POST', `/admin/tutorials/${ID}/photos/${ID}/complete`, 'adminCompleteTutorialPhoto'],
  ['tutorials', 'DELETE', `/admin/tutorials/${ID}/steps/${ID}/photo`, 'adminRemoveTutorialStepPhoto'],
  ['tutorials', 'DELETE', `/admin/tutorials/${ID}/hero_photo`, 'adminRemoveTutorialHeroPhoto'],
  ['tutorials', 'POST', `/admin/tutorials/${ID}/pictures/${ID}/withdrawal/dry_run`, 'adminWithdrawTutorialPictureDryRun'],
  ['tutorials', 'POST', `/admin/tutorials/${ID}/pictures/${ID}/withdrawal`, 'adminWithdrawTutorialPicture'],
];

async function call(router: string, method: string, path: string, rawQueryString = ''): Promise<{ status: number | undefined; logs: LogEntry[] }> {
  const logs: LogEntry[] = [];
  const handler = routers(logs)[router];
  if (handler === undefined) throw new Error(router);
  const result = await handler({ ...adminEvent(path, rawQueryString, undefined, method) });
  return { status: result.statusCode, logs };
}

describe('every route of every admin router is matched by its method and path', () => {
  it.each(ROUTES)('%s: %s %s is %s', async (router, method, path, operation) => {
    const { status, logs } = await call(router, method, path);
    expect(status).toBe(403);
    expect(logs).toEqual([{ operation, status: 403, request_id: expect.any(String) as unknown, error: 'OperatorClientMissing' }]);
  });

  it.each(ROUTES)('%s: %s %s is not served by any of the other routers', async (router, method, path) => {
    for (const other of Object.keys(routers([]))) {
      if (other === router) continue;
      // The same method and path may be a route of two routers only where the contract splits them by Lambda (read and write both have GET/POST of different paths).
      const served = ROUTES.some(([name, m, p]) => name === other && m === method && p === path);
      expect((await call(other, method, path)).status, `${other} ${method} ${path}`).toBe(served ? 403 : 404);
    }
  });
});

describe('what is not a route is 404 with the log operation adminNoRoute', () => {
  const BAD_SHAPES = (path: string): string[] => [`${path}/`, `${path}/e/f/g/h/i/j`, path.replace('/admin/', '/Admin/'), path.replace('/admin/', '/admin//'), `/x${path}`, path.toUpperCase()];

  it.each(ROUTES)('%s: %s %s with a changed shape', async (router, method, path) => {
    for (const changed of BAD_SHAPES(path)) {
      const { status, logs } = await call(router, method, changed);
      // A changed shape may be another route of the same router (never for these): then it is not 404.
      const other = ROUTES.some(([name, m, p]) => name === router && m === method && p === changed);
      expect(status, changed).toBe(other ? 403 : 404);
      if (!other) expect(logs).toEqual([{ operation: 'adminNoRoute', status: 404, request_id: expect.any(String) as unknown }]);
    }
  });

  it.each(['HEAD', 'OPTIONS', 'PATCH', 'get', 'TRACE'])('the method %s matches no route of any router', async (method) => {
    for (const [router, , path] of ROUTES) expect((await call(router, method, path)).status, `${router} ${path}`).toBe(404);
  });

  it.each(ROUTES.filter(([, , path]) => path.includes(ID)))('%s: %s %s: an empty id, a 65-character id and a path with a slash in the id are 404; 64 characters and an encoded slash match', async (router, method, path, operation) => {
    expect((await call(router, method, path.replace(ID, ''))).status).toBe(404);
    expect((await call(router, method, path.replace(ID, TOO_LONG))).status).toBe(404);
    expect((await call(router, method, path.replace(ID, `${ID}/${ID}`))).status).toBe(404);
    const long = await call(router, method, path.replace(ID, LONG));
    expect(long.status).toBe(403);
    expect(long.logs[0]?.operation).toBe(operation);
    // Parts are matched as sent: a percent sign, a dot or a line feed is a character of the part, checked later by the handler.
    for (const odd of ['%2F', '..', 'a%20b', 'a\nb', 'é']) expect((await call(router, method, path.replace(ID, odd))).status, odd).toBe(403);
  });

  it('a malformed event matches nothing', async () => {
    for (const handler of Object.values(routers([]))) {
      const base = adminEvent('/admin/placements', '', undefined);
      for (const event of [{ ...base, rawPath: undefined }, { ...base, requestContext: { ...base.requestContext, http: undefined } }, { ...base, requestContext: undefined }]) {
        expect((await handler(event as unknown as typeof base)).statusCode).toBe(404);
      }
    }
  });
});
