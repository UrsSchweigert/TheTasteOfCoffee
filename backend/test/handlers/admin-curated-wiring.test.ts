// The deployed handlers of the admin read and write functions with the environment infra gives them: every routed
// curated route and the coffee list find their store (no 404 for a missing dependency). The write function has no
// PHOTO_BUCKET: a maker is saved, an entry drafted and published without a photo. The DynamoDB client is the in-memory table.
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WRITE_ROUTES } from '../../src/admin/write-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import { adminEvent, OPERATOR_CLAIMS, OPERATOR_CLIENT, TABLE } from '../admin/support.ts';
import { CuratedTable } from '../repository/curated-table.ts';

type AdminHandler = (event: APIGatewayProxyEventV2WithJWTAuthorizer) => Promise<APIGatewayProxyStructuredResultV2>;

const table = new CuratedTable();

describe('the admin handlers as deployed', () => {
  let read: AdminHandler;
  let write: AdminHandler;

  beforeAll(async () => {
    vi.spyOn(DynamoDBDocumentClient, 'from').mockReturnValue(table.client);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.stubEnv('TABLE_NAME', TABLE);
    vi.stubEnv('OPERATOR_CLIENT_ID', OPERATOR_CLIENT);
    vi.stubEnv('PHOTO_BUCKET', '');
    ({ handler: read } = await import('../../src/handlers/admin-read.ts'));
    ({ handler: write } = await import('../../src/handlers/admin-write.ts'));
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const post = (path: string, body: unknown): Promise<ApiResult> =>
    write({ ...adminEvent(path, '', OPERATOR_CLAIMS, 'POST'), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const save = async (path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const dry = await post(`${path}/dry_run`, body);
    expect(dry.statusCode, `${path}/dry_run`).toBe(200);
    const applied = await post(path, { ...body, confirmation_id: (JSON.parse(dry.body ?? '{}') as { confirmation_id: string }).confirmation_id });
    expect(applied.statusCode, path).toBe(200);
    return JSON.parse(applied.body ?? '{}') as Record<string, unknown>;
  };

  it('saves a maker, drafts and publishes an entry, and lists them', async () => {
    const maker = await save('/admin/curated_makers', { name: 'Maker One' });
    const entry = await save('/admin/curated_entries', { maker_id: maker.created_id, name: 'Guji', barcode: '4006381333931', vocabulary_version: 2, attributes: {} });
    await save('/admin/curated_publications', { bean_id: entry.created_id, publish: true, expected_revision: 1, reason_id: 'owner_decision' });
    for (const path of ['/admin/curated_makers', '/admin/curated_entries', '/admin/coffees']) {
      const result = await read(adminEvent(path, '', OPERATOR_CLAIMS));
      expect(result.statusCode, path).toBe(200);
      expect((JSON.parse(result.body ?? '{}') as { items: unknown[] }).items, path).toHaveLength(1);
    }
  });

  it('answers no routed curated write with 404 for a missing dependency (an empty body is 400)', async () => {
    const curated = WRITE_ROUTES.filter((route) => route.path.startsWith('/admin/curated_'));
    expect(curated).toHaveLength(6);
    for (const route of curated) expect((await post(route.path, {})).statusCode, route.path).toBe(400);
  });
});
