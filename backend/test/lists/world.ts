// One in-memory table behind the three things that touch editorial lists: the admin write router, the admin read router and
// the app router. The real stores run on it; only the profile (for the paid check) is the API's fake store.
import { BatchGetCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import { createAdminWriteApi } from '../../src/admin/write-api.ts';
import type { ApiResult } from '../../src/api/http.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { AdminRepository } from '../../src/repository/index.ts';
import { AdminWriteRepository } from '../../src/repository/admin-write-repository.ts';
import { EditorialListBrowse, EDITORIAL_LISTS_TTL_MS } from '../../src/repository/editorial-list-read.ts';
import { EditorialListStore } from '../../src/repository/editorial-list-store.ts';
import { beanMetaKey, moderatedBeanKey } from '../../src/repository/keys.ts';
import { AdminTable } from '../admin/admin-table.ts';
import type { Item } from '../admin/admin-table.ts';
import { OPERATOR_CLAIMS, OPERATOR_CLIENT, TABLE, adminEvent } from '../admin/support.ts';
import { FakeStore } from '../api/fake-store.ts';
import { ALICE_SUB, BOB_SUB, entitled, harness } from '../api/helpers.ts';

export { ALICE_SUB, BOB_SUB, OPERATOR_CLIENT, TABLE };

type Claims = Record<string, string | number | boolean | string[]> | undefined;

/** A bean id (26 characters of the ULID alphabet) from a number. */
export function beanId(n: number): string {
  return `01JBEAN${String(n).padStart(19, '0')}`;
}

export type BeanShape = 'curated' | 'off' | 'catalogue' | 'nameless';

/** The stored META item of a bean. */
export function beanItem(id: string, shape: BeanShape = 'off', status = 'verified'): Item {
  return {
    ...beanMetaKey(id),
    type: 'BEAN',
    beanId: id,
    status,
    createdAt: '2026-11-01T00:00:00.000Z',
    vocabularyVersion: 1,
    openFoodFactsMatch: shape === 'off',
    pickedAttributes: {},
    operatorAttributes: {},
    ...(shape === 'off' ? { openFoodFacts: { name: 'Coffee' } } : {}),
    ...(shape === 'curated' ? { curated: { name: 'Coffee', makerId: beanId(999), maker: 'Maker', revision: 1 } } : {}),
    ...(shape === 'catalogue' ? { catalogue_coffee_id: beanId(998) } : {}),
  };
}

export type World = ReturnType<typeof build>;

export function world(): World {
  return build();
}

// Its type is what it builds.
function build() {
  const table = new AdminTable();
  let clock = Date.parse('2026-12-07T12:00:00.000Z');
  const now = (): Date => new Date(clock);
  const adminLogs: LogEntry[] = [];
  const writeApi = createAdminWriteApi({
    store: new AdminWriteRepository({ client: table.client, tableName: TABLE, now }),
    operatorClientId: OPERATOR_CLIENT,
    log: (entry) => adminLogs.push(entry),
  });
  const readApi = createAdminReadApi({
    store: new AdminRepository({ client: table.client, tableName: TABLE, now }),
    lists: new EditorialListStore({ client: table.client, tableName: TABLE, now }),
    operatorClientId: OPERATOR_CLIENT,
    log: (entry) => adminLogs.push(entry),
  });

  /** Every command the app's read sends, by class name. */
  const appCommands: string[] = [];
  const appClient = {
    send: async (command: unknown): Promise<unknown> => {
      appCommands.push((command as object).constructor.name);
      if (!(command instanceof BatchGetCommand)) return table.client.send(command as never);
      const keys = command.input.RequestItems?.[TABLE]?.Keys ?? [];
      const found = await Promise.all(keys.map((key) => table.client.send(new GetCommand({ TableName: TABLE, Key: key }))));
      return { Responses: { [TABLE]: found.flatMap((result) => (result.Item === undefined ? [] : [result.Item])) } };
    },
  } as unknown as DynamoDBDocumentClient;
  const profiles = entitled(new FakeStore(), ALICE_SUB);
  const app = harness({ store: profiles, lists: new EditorialListBrowse({ client: appClient, tableName: TABLE, now: () => clock }) });

  const post = async (path: string, body: unknown, claims: Claims = OPERATOR_CLAIMS): Promise<ApiResult> =>
    writeApi({ ...adminEvent(path, '', claims, 'POST'), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  /** The dry run and the confirmed write; returns the write's answer. */
  const write = async (path: string, body: Record<string, unknown>): Promise<ApiResult> => {
    const dry = await post(`${path}/dry_run`, body);
    if (dry.statusCode !== 200) return dry;
    const { confirmation_id } = JSON.parse(dry.body ?? '{}') as { confirmation_id: string };
    return post(path, { ...body, confirmation_id });
  };

  const self = {
    table,
    app,
    appCommands,
    adminLogs,
    post,
    write,
    /** Moves the clock; past the app's cache by default, so the next app read sees the table. */
    advance(ms: number = EDITORIAL_LISTS_TTL_MS): void {
      clock += ms;
    },
    bean(n: number, shape: BeanShape = 'off', status = 'verified'): string {
      table.put(beanItem(beanId(n), shape, status));
      return beanId(n);
    },
    moderate(id: string, state: 'hidden' | 'blocked'): void {
      table.put({ ...moderatedBeanKey(id), type: 'MODERATED_BEAN', state });
    },
    /** Creates a list through the confirmed write; returns its id. */
    async create(beanIds: readonly string[], title = 'Winter picks', blurb = 'Coffees we like.'): Promise<string> {
      self.advance(1000);
      const result = await write('/admin/lists', { list: { title, blurb, bean_ids: [...beanIds] } });
      if (result.statusCode !== 200) throw new Error(`create: ${String(result.statusCode)}`);
      return (JSON.parse(result.body ?? '{}') as { created_id: string }).created_id;
    },
    async publish(listId: string, published = true): Promise<ApiResult> {
      self.advance(1000);
      return write('/admin/list_publications', { list_id: listId, published });
    },
    async adminLists(claims: Claims = OPERATOR_CLAIMS): Promise<ApiResult> {
      return readApi(adminEvent('/admin/lists', '', claims));
    },
    audits(): Item[] {
      return [...table.items.values()].filter((item) => String(item.pk).startsWith('AUDIT#'));
    },
    listItems(): Item[] {
      return [...table.items.values()].filter((item) => item.pk === 'EDITORIAL_LISTS');
    },
  };
  return self;
}
