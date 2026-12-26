// GET /curated_makers and GET /curated_makers/{maker_id}/coffees: published entries only, A to Z, paged with the signed
// cursor, no typed search; a picked bean goes on a bag through POST /shelf (ADR 0069 point 3, ADR 0013). The entries are
// written with the operator's own store plans, so what is listed is what a publish really stores.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApi } from '../../src/api/router.ts';
import type { LogEntry } from '../../src/api/router.ts';
import { BeanSchema, CuratedCoffeePageSchema, CuratedMakerPageSchema } from '../../src/generated/contract.ts';
import type { Bean } from '../../src/generated/contract.ts';
import { CuratedBrowseStore, PUBLISHED_LIST_TTL_MS } from '../../src/repository/curated-browse.ts';
import { Repository } from '../../src/repository/index.ts';
import { FakeReviewRecords } from '../coach/fake-review.ts';
import { BEAN_A, BEAN_B, MAKER_X, MAKER_Y, TABLE, beanDoc, makerDoc, ok, save, setup } from '../repository/curated-support.ts';
import { contributorDeps } from './contributor-support.ts';
import { ALICE_SUB, BOB_SUB, apiEvent, testSigner } from './helpers.ts';
import type { RequestOptions } from './helpers.ts';

const BEAN_C = '01JEA00000000000000000000C';
const BEAN_D = '01JEA00000000000000000000D';
const MAKER_Z = '01JEM00000000000000000000Z';

/** Without a clock of its own, every request finds the kept list expired. */
function steppingClock(): () => number {
  let at = 0;
  return () => (at += PUBLISHED_LIST_TTL_MS);
}

function world(now: () => number = steppingClock()) {
  const { table, store } = setup();
  table.put(makerDoc(MAKER_X, 'zebra Roasters')).put(makerDoc(MAKER_Y, 'Alpha Coffee')).put(makerDoc(MAKER_Z, 'Draft Only'));
  const logs: LogEntry[] = [];
  const api = createApi({
    store: new Repository({ client: table.client, tableName: TABLE }),
    curated: new CuratedBrowseStore({ client: table.client, tableName: TABLE, now }),
    cursorSigner: ((signer) => () => Promise.resolve(signer))(testSigner()),
    coachReview: new FakeReviewRecords(),
    contributors: contributorDeps({ now: () => new Date() }),
    log: (entry) => logs.push(entry),
  });
  async function call(method: string, path: string, options?: RequestOptions) {
    const result = await api(apiEvent(method, path, options));
    return { status: result.statusCode ?? 0, body: result.body === undefined || result.body === '' ? undefined : (JSON.parse(result.body) as unknown) };
  }
  async function draft(beanId: string, makerId: string, name: string, expectedRevision?: number): Promise<void> {
    if (table.get(`BEAN#${beanId}`, 'META') === undefined) table.put(beanDoc(beanId));
    await store.commit(ok(await store.planEntrySave(save({ beanId, makerId, name, ...(expectedRevision === undefined ? {} : { expectedRevision }) }))));
  }
  async function publication(beanId: string, publish: boolean): Promise<void> {
    const entry = await store.getEntry(beanId);
    await store.commit(ok(await store.planPublication({ beanId, publish, expectedRevision: entry?.revision ?? 0 })));
  }
  async function published(beanId: string, makerId: string, name: string): Promise<void> {
    await draft(beanId, makerId, name);
    await publication(beanId, true);
  }
  async function makers(query?: string, sub = ALICE_SUB) {
    const response = await call('GET', '/curated_makers', { sub, ...(query === undefined ? {} : { query }) });
    expect(response.status).toBe(200);
    return CuratedMakerPageSchema.parse(response.body);
  }
  async function coffees(makerId: string, query?: string) {
    const response = await call('GET', `/curated_makers/${makerId}/coffees`, query === undefined ? {} : { query });
    expect(response.status).toBe(200);
    return CuratedCoffeePageSchema.parse(response.body);
  }
  return { table, store, logs, call, draft, publication, published, makers, coffees };
}

const names = (page: { readonly items: readonly Bean[] }): (string | undefined)[] => page.items.map((bean) => bean.curated?.name);

describe('only published entries are listed', () => {
  it('an empty page when nothing is published', async () => {
    const w = world();
    await w.draft(BEAN_A, MAKER_X, 'Draft');
    expect(await w.makers()).toEqual({ items: [] });
  });

  it('a draft, an unpublished entry and a maker with drafts only are not listed, and that maker is 404', async () => {
    const w = world();
    await w.published(BEAN_A, MAKER_X, 'Listed');
    await w.published(BEAN_B, MAKER_X, 'Taken back');
    await w.publication(BEAN_B, false);
    await w.draft(BEAN_C, MAKER_Z, 'Never published');
    await w.draft(BEAN_D, MAKER_X, 'Also a draft');
    expect((await w.makers()).items).toEqual([{ maker_id: MAKER_X, name: 'zebra Roasters' }]);
    expect(names(await w.coffees(MAKER_X))).toEqual(['Listed']);
    for (const maker of [MAKER_Z, MAKER_Y, BEAN_A]) expect((await w.call('GET', `/curated_makers/${maker}/coffees`)).status).toBe(404);
  });

  it('a draft saved after the publish changes nothing: the published name and maker are listed', async () => {
    const w = world();
    await w.published(BEAN_A, MAKER_X, 'Published name');
    await w.draft(BEAN_A, MAKER_Y, 'Secret next name', (await w.store.getEntry(BEAN_A))?.revision);
    expect((await w.makers()).items.map((maker) => maker.maker_id)).toEqual([MAKER_X]);
    expect(names(await w.coffees(MAKER_X))).toEqual(['Published name']);
    expect((await w.call('GET', `/curated_makers/${MAKER_Y}/coffees`)).status).toBe(404);
  });

  it('leaves out a blocked and a rejected bean; a hidden one stays, it can still go on a bag', async () => {
    const w = world();
    await w.published(BEAN_A, MAKER_X, 'Blocked');
    await w.published(BEAN_B, MAKER_X, 'Hidden');
    await w.published(BEAN_C, MAKER_Y, 'Rejected');
    w.table.put({ pk: 'MODERATED_BEANS', sk: BEAN_A, state: 'blocked' }).put({ pk: 'MODERATED_BEANS', sk: BEAN_B, state: 'hidden' });
    w.table.put({ ...w.table.get(`BEAN#${BEAN_C}`, 'META'), status: 'rejected' });
    expect((await w.makers()).items.map((maker) => maker.maker_id)).toEqual([MAKER_X]);
    expect(names(await w.coffees(MAKER_X))).toEqual(['Hidden']);
  });

  it('answers whole beans, the same for every account', async () => {
    const w = world();
    await w.published(BEAN_A, MAKER_X, 'Guji');
    const [bean] = (await w.coffees(MAKER_X)).items;
    expect(bean).toEqual(BeanSchema.parse((await w.call('GET', `/beans/${BEAN_A}`)).body));
    expect(await w.makers(undefined, BOB_SUB)).toEqual(await w.makers());
  });

  it('reads every chunk when there are more than 100 published entries, and asks unprocessed keys again', async () => {
    const w = world();
    for (let n = 0; n < 101; n += 1) await w.published(`01JEA00000000000000000${String(n).padStart(4, '0')}`, MAKER_X, `Coffee ${String(n).padStart(3, '0')}`);
    w.table.unprocessedRounds = 1;
    const first = await w.coffees(MAKER_X, 'limit=100');
    expect(first.items).toHaveLength(100);
    expect(names(await w.coffees(MAKER_X, `limit=100&cursor=${first.next_cursor ?? ''}`))).toEqual(['Coffee 100']);
  });
});

describe('order and paging', () => {
  async function four() {
    const w = world();
    await w.published(BEAN_A, MAKER_X, 'delta');
    await w.published(BEAN_B, MAKER_X, 'Alpha');
    await w.published(BEAN_C, MAKER_X, 'charlie');
    await w.published(BEAN_D, MAKER_X, 'Bravo');
    return w;
  }

  it('makers and coffees are A to Z whatever the case', async () => {
    const w = await four();
    await w.published('01JEA00000000000000000000E', MAKER_Y, 'Other');
    expect((await w.makers()).items.map((maker) => maker.name)).toEqual(['Alpha Coffee', 'zebra Roasters']);
    expect(names(await w.coffees(MAKER_X))).toEqual(['Alpha', 'Bravo', 'charlie', 'delta']);
  });

  it('equal names are ordered by id', async () => {
    const w = world();
    await w.published(BEAN_B, MAKER_X, 'Same');
    await w.published(BEAN_A, MAKER_X, 'same');
    expect((await w.coffees(MAKER_X)).items.map((bean) => bean.bean_id)).toEqual([BEAN_A, BEAN_B]);
  });

  it('pages both lists with the cursor, and the last page has none', async () => {
    const w = await four();
    await w.published('01JEA00000000000000000000E', MAKER_Y, 'Other');
    const first = await w.coffees(MAKER_X, 'limit=2');
    const second = await w.coffees(MAKER_X, `limit=2&cursor=${first.next_cursor ?? ''}`);
    expect([names(first), names(second)]).toEqual([['Alpha', 'Bravo'], ['charlie', 'delta']]);
    expect(second.next_cursor).toBeUndefined();
    const makers = await w.makers('limit=1');
    const rest = await w.makers(`limit=1&cursor=${makers.next_cursor ?? ''}`);
    expect([...makers.items, ...rest.items].map((maker) => maker.maker_id)).toEqual([MAKER_Y, MAKER_X]);
    expect(rest.next_cursor).toBeUndefined();
  });

  it('goes on after the last item of the page when that item is unpublished in between', async () => {
    const w = await four();
    await w.published('01JEA00000000000000000000E', MAKER_Y, 'Other');
    const first = await w.coffees(MAKER_X, 'limit=2');
    const makers = await w.makers('limit=1');
    await w.publication(BEAN_D, false);
    await w.publication('01JEA00000000000000000000E', false);
    expect(names(await w.coffees(MAKER_X, `limit=2&cursor=${first.next_cursor ?? ''}`))).toEqual(['charlie', 'delta']);
    expect((await w.makers(`limit=1&cursor=${makers.next_cursor ?? ''}`)).items.map((maker) => maker.maker_id)).toEqual([MAKER_X]);
  });

  it('refuses a cursor it did not issue for this list and this caller', async () => {
    const w = await four();
    await w.published('01JEA00000000000000000000E', MAKER_Y, 'Other');
    const coffeeCursor = (await w.coffees(MAKER_X, 'limit=1')).next_cursor ?? '';
    const makerCursor = (await w.makers('limit=1')).next_cursor ?? '';
    const refused: [string, RequestOptions][] = [
      ['/curated_makers', { query: `cursor=${coffeeCursor}` }],
      ['/curated_makers', { query: `cursor=${makerCursor}`, sub: BOB_SUB }],
      ['/curated_makers', { query: `cursor=${Buffer.from(MAKER_X).toString('base64url')}` }],
      [`/curated_makers/${MAKER_Y}/coffees`, { query: `cursor=${coffeeCursor}` }],
      [`/curated_makers/${MAKER_X}/coffees`, { query: `cursor=${makerCursor}` }],
    ];
    for (const [path, options] of refused) expect((await w.call('GET', path, options)).status, `${path} ${options.query ?? ''}`).toBe(400);
  });
});

describe('what a request may carry', () => {
  it('has no search: any other parameter, a bad limit or a bad maker id is refused, and no token is 401', async () => {
    const w = world();
    await w.published(BEAN_A, MAKER_X, 'Guji');
    for (const path of ['/curated_makers', `/curated_makers/${MAKER_X}/coffees`]) {
      for (const query of ['q=guji', 'name=guji', 'limit=0', 'limit=101', 'limit=abc', 'cursor=a&cursor=b']) {
        expect((await w.call('GET', path, { query })).status, `${path}?${query}`).toBe(400);
      }
      expect((await w.call('GET', path, { sub: null })).status).toBe(401);
    }
    expect([400, 404]).toContain((await w.call('GET', '/curated_makers/guji/coffees')).status);
  });

  it('logs no name, id or cursor', async () => {
    const w = world();
    await w.published(BEAN_A, MAKER_X, 'Guji');
    await w.coffees(MAKER_X);
    const lines = JSON.stringify(w.logs);
    for (const value of ['Guji', 'zebra', MAKER_X, BEAN_A, ALICE_SUB]) expect(lines).not.toContain(value);
  });
});

describe('a picked coffee goes on a bag', () => {
  it('POST /shelf takes the listed bean_id; no bean is made', async () => {
    const w = world();
    await w.published(BEAN_A, MAKER_X, 'Guji');
    const [bean] = (await w.coffees(MAKER_X)).items;
    const beans = w.table.keys('BEAN#').length;
    const created = await w.call('POST', '/shelf', {
      json: { vocabulary_version: 2, bean_id: bean?.bean_id, purchase_date: '2026-11-20' },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ values: { bean_id: BEAN_A }, curated_revision: bean?.curated?.revision });
    expect(w.table.keys('BEAN#')).toHaveLength(beans);
  });
});

describe('the published list is kept for a minute', () => {
  it('answers from the kept list until then, so a block and an unpublish show within 60 s', async () => {
    const clock = { now: 1_000_000 };
    const w = world(() => clock.now);
    await w.published(BEAN_A, MAKER_X, 'Blocked later');
    await w.published(BEAN_B, MAKER_X, 'Unpublished later');
    await w.published(BEAN_C, MAKER_X, 'Stays');
    expect(names(await w.coffees(MAKER_X))).toEqual(['Blocked later', 'Stays', 'Unpublished later']);
    w.table.put({ pk: 'MODERATED_BEANS', sk: BEAN_A, state: 'blocked' });
    await w.publication(BEAN_B, false);
    clock.now += 59_999;
    expect(names(await w.coffees(MAKER_X))).toEqual(['Blocked later', 'Stays', 'Unpublished later']);
    clock.now += 1;
    expect(names(await w.coffees(MAKER_X))).toEqual(['Stays']);
  });

  it('pages past a blocked coffee by its published name, not the draft\'s', async () => {
    const w = world();
    await w.published(BEAN_A, MAKER_X, 'Bravo');
    await w.published(BEAN_B, MAKER_X, 'Charlie');
    await w.published(BEAN_C, MAKER_X, 'Delta');
    const first = await w.coffees(MAKER_X, 'limit=1');
    expect(names(first)).toEqual(['Bravo']);
    await w.draft(BEAN_A, MAKER_X, 'Zulu', (await w.store.getEntry(BEAN_A))?.revision);
    w.table.put({ pk: 'MODERATED_BEANS', sk: BEAN_A, state: 'blocked' });
    expect(names(await w.coffees(MAKER_X, `limit=10&cursor=${first.next_cursor ?? ''}`))).toEqual(['Charlie', 'Delta']);
  });
});
