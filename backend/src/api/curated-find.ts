// The browse path to a curated coffee without a barcode (ADR 0069 point 3): GET /curated_makers, then
// GET /curated_makers/{maker_id}/coffees. There is no typed search: the request holds our ids, a signed cursor and a
// limit. The caller picks a bean_id and adds the bag with POST /shelf; nothing is written here.
//
// Both lists are cut from the published curated groups on the beans (CuratedBrowseStore.listPublishedBeans), so a draft is
// never listed. They are A to Z by the normalised name, then by id. The signed cursor holds only the id of the last
// item of a page, never a name (curated text must not come back in a request). If that item has left the list since
// (unpublished or blocked), the next page starts after the place its published name gives it; an unpublished coffee has
// none left, so its entry's name is taken.
import { byName } from '../repository/curated-store.ts';
import type { CuratedBrowseStore } from '../repository/curated-browse.ts';
import type { UserId } from '../auth/user-id.ts';
import { IdSchema } from '../generated/contract.ts';
import type { Bean, CuratedCoffeePage, CuratedMakerPage } from '../generated/contract.ts';
import { InvalidCursorError } from '../repository/index.ts';
import type { CursorList, CursorSigner } from './cursor.ts';

/** The part of the curated store the browse lists read. */
export type CuratedBrowse = Pick<CuratedBrowseStore, 'listPublishedBeans' | 'getMaker' | 'getEntry' | 'publishedName'>;

export const CURATED_LIST_QUERY = ['cursor', 'limit'] as const;

export interface PageRequest {
  readonly signer: CursorSigner;
  readonly user: UserId;
  readonly cursor: string | undefined;
  readonly limit: number;
}

interface Row {
  readonly id: string;
  readonly name: string;
}

/** The inner cursor (the last id of the previous page), or undefined for the first page. Throws for a cursor not issued for this list and caller. */
function after(list: CursorList, request: PageRequest): string | undefined {
  if (request.cursor === undefined) return undefined;
  const inner = request.signer.verify(list, request.user, request.cursor);
  if (inner === undefined || !IdSchema.safeParse(inner).success) throw new InvalidCursorError('invalid cursor');
  return inner;
}

async function pageOf<T extends Row>(
  list: CursorList,
  request: PageRequest,
  last: string | undefined,
  rows: readonly T[],
  storedName: (id: string) => Promise<string | undefined>,
): Promise<{ readonly rows: readonly T[]; readonly next_cursor?: string }> {
  const compare = byName<Row>((row) => row.id);
  const sorted = [...rows].sort(compare);
  let start = 0;
  if (last !== undefined) {
    const found = sorted.find((row) => row.id === last);
    const name = found?.name ?? (await storedName(last));
    if (name === undefined) throw new InvalidCursorError('invalid cursor');
    const next = sorted.findIndex((row) => compare(row, { id: last, name }) > 0);
    start = next < 0 ? sorted.length : next;
  }
  const page = sorted.slice(start, start + request.limit);
  const end = page.at(-1);
  return start + request.limit < sorted.length && end !== undefined ? { rows: page, next_cursor: request.signer.sign(list, request.user, end.id) } : { rows: page };
}

export async function listCuratedMakers(store: CuratedBrowse, request: PageRequest): Promise<CuratedMakerPage> {
  const last = after('curated_makers', request);
  const names = new Map<string, string>();
  for (const { curated } of await store.listPublishedBeans()) {
    if (curated !== undefined) names.set(curated.maker_id, curated.maker);
  }
  const rows = [...names].map(([id, name]) => ({ id, name }));
  const page = await pageOf('curated_makers', request, last, rows, async (id) => (await store.getMaker(id))?.name);
  return { items: page.rows.map((row) => ({ maker_id: row.id, name: row.name })), ...(page.next_cursor === undefined ? {} : { next_cursor: page.next_cursor }) };
}

/** Undefined (404) when no maker with a published coffee has this id. */
export async function listCuratedMakerCoffees(store: CuratedBrowse, makerId: string, request: PageRequest): Promise<CuratedCoffeePage | undefined> {
  const list: CursorList = `curated_coffees#${makerId}`;
  const last = after(list, request);
  const rows: (Row & { readonly bean: Bean })[] = [];
  for (const bean of await store.listPublishedBeans()) {
    if (bean.curated?.maker_id === makerId) rows.push({ id: bean.bean_id, name: bean.curated.name, bean });
  }
  if (rows.length === 0) return undefined;
  const page = await pageOf(list, request, last, rows, async (id) => (await store.publishedName(id)) ?? (await store.getEntry(id))?.name);
  return { items: page.rows.map((row) => row.bean), ...(page.next_cursor === undefined ? {} : { next_cursor: page.next_cursor }) };
}
