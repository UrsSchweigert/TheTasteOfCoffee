// Shared set-up of the admin read tests: a table, the real repository on it, the
// real router, and events of an operator or of someone who is not one.
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { createAudit } from '../../src/audit/writer.ts';
import type { Audit } from '../../src/audit/writer.ts';
import { AdminRepository, AuditRepository } from '../../src/repository/index.ts';
import { event } from '../events.ts';
import { AdminTable } from './admin-table.ts';
import type { Item } from './admin-table.ts';

export const TABLE = 'cupmark-test-main';
export const NOW = new Date('2026-12-07T12:00:00.000Z');
export const OPERATOR_CLIENT = 'operator-client-id';
export const APP_CLIENT = 'app-client-id';
export const OPERATOR_SUB = '7d3f0c2e-5b1a-4c8d-9e6f-1a2b3c4d5e6f';
export const ALICE = '3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718';
export const BOB = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

export const OPERATOR_CLAIMS = { sub: OPERATOR_SUB, token_use: 'access', client_id: OPERATOR_CLIENT } as const;

/** An admin request: a GET of `path` with `query` and the claims of the caller (none: no authorizer context). */
export function adminEvent(path: string, query: string, claims: Record<string, string | number | boolean | string[]> | undefined, method = 'GET'): APIGatewayProxyEventV2WithJWTAuthorizer {
  const base = event(claims);
  return {
    ...base,
    rawPath: path,
    rawQueryString: query,
    queryStringParameters: undefined,
    pathParameters: undefined,
    headers: {},
    body: undefined,
    routeKey: `${method} ${path}`,
    requestContext: { ...base.requestContext, http: { ...base.requestContext.http, method, path } },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

export interface Harness {
  readonly table: AdminTable;
  readonly logs: LogEntry[];
  readonly audit: Audit;
  readonly auditFailures: string[];
  /** A GET as the operator; pass claims (or `undefined` for no authorizer context) as the third argument to be someone else. */
  call(path: string, query?: string, ...claims: [] | [Record<string, string | number | boolean | string[]> | undefined]): Promise<ApiResult>;
  callWith(event: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<ApiResult>;
  body(path: string, query?: string): Promise<Record<string, unknown>>;
  put(item: Item): void;
}

export function harness(options: { now?: Date; operatorClientId?: string | undefined } = {}): Harness {
  const table = new AdminTable();
  const logs: LogEntry[] = [];
  const auditFailures: string[] = [];
  const now = options.now ?? NOW;
  const api = createAdminReadApi({
    store: new AdminRepository({ client: table.client, tableName: TABLE, now: () => now }),
    operatorClientId: 'operatorClientId' in options ? options.operatorClientId : OPERATOR_CLIENT,
    log: (entry) => logs.push(entry),
    now: () => now,
  });
  const audit = createAudit({
    store: new AuditRepository({ client: table.client, tableName: TABLE }),
    log: (line) => auditFailures.push(line),
    now: () => now,
  });
  const callWith = (e: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<ApiResult> => api(e);
  return {
    table,
    logs,
    audit,
    auditFailures,
    call: (path, query = '', ...claims) => callWith(adminEvent(path, query, claims.length === 0 ? OPERATOR_CLAIMS : claims[0])),
    callWith,
    body: async (path, query = '') => {
      const result = await callWith(adminEvent(path, query, OPERATOR_CLAIMS));
      if (result.statusCode !== 200) throw new Error(`status ${String(result.statusCode)} for ${path}`);
      return JSON.parse(result.body ?? '{}') as Record<string, unknown>;
    },
    put: (item) => {
      table.put(item);
    },
  };
}
