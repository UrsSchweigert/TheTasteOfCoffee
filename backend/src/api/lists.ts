// GET /lists and GET /lists/{list_id} (ADR 0083 point j, ADR 0084): the operator's published editorial lists. The answer is
// the same for every caller; the token only rate-limits and signs the cursor, and nothing about the caller is stored or read
// besides the entitlement of the paid check. Title and blurb are operator text, response only. No score, count of raters or rank.
import type { UserId } from '../auth/user-id.ts';
import type { EditorialList, EditorialListCoffees, EditorialListPage } from '../generated/contract.ts';
import type { PublishedList } from '../repository/editorial-list-read.ts';
import type { CursorSigner } from './cursor.ts';
import { empty, json, parseLimit } from './http.ts';
import type { ApiResult } from './http.ts';

export interface EditorialListReader {
  published(): Promise<readonly PublishedList[]>;
}

export const LISTS_QUERY = ['cursor', 'limit'] as const;

/** The cursor before signing: the publish time and id of the last list sent, so a list unpublished between pages loses no other. */
const POSITION = /^([0-9]{1,15})-([0-9A-HJKMNP-TV-Z]{26})$/;

function isAfter(list: PublishedList, time: number, listId: string): boolean {
  const own = Date.parse(list.publishedAt);
  return own < time || (own === time && list.listId < listId);
}

export async function listEditorialLists(reader: EditorialListReader, signer: CursorSigner, user: UserId, query: ReadonlyMap<string, string>): Promise<ApiResult> {
  const limit = parseLimit(query.get('limit'));
  if (limit === undefined) return empty(400);
  const cursor = query.get('cursor');
  let position: RegExpExecArray | null = null;
  if (cursor !== undefined) {
    position = POSITION.exec(signer.verify('lists', user, cursor) ?? '');
    if (position === null) return empty(400);
  }
  // A list with no coffee left is not shown: the contract's coffee_total starts at 1.
  let rest = (await reader.published()).filter((list) => list.beanIds.length > 0);
  if (position !== null) {
    const [, time = '', listId = ''] = position;
    rest = rest.filter((list) => isAfter(list, Number(time), listId));
  }
  const page = rest.slice(0, limit);
  const items: EditorialList[] = page.map((list) => ({ list_id: list.listId, title: list.title, blurb: list.blurb, coffee_total: list.beanIds.length, free: list.free, editorial: true }));
  const last = page.at(-1);
  const next = rest.length > page.length && last !== undefined ? signer.sign('lists', user, `${String(Date.parse(last.publishedAt))}-${last.listId}`) : undefined;
  const body: EditorialListPage = { items, ...(next === undefined ? {} : { next_cursor: next }) };
  return json(200, body);
}

export async function findPublishedList(reader: EditorialListReader, listId: string): Promise<PublishedList | undefined> {
  return (await reader.published()).find((list) => list.listId === listId);
}

export function editorialListCoffees(list: PublishedList): ApiResult {
  const body: EditorialListCoffees = { list_id: list.listId, bean_ids: [...list.beanIds] };
  return json(200, body);
}
