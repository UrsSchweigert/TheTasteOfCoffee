// The operator's writes and read of the editorial lists: dry run, confirm, audit, and what a list may hold.
import { describe, expect, it } from 'vitest';
import { AppliedSchema, DryRunSchema, EditorialListAdminPageSchema } from '../../src/generated/admin.ts';
import { APP_CLIENT, OPERATOR_SUB } from '../admin/support.ts';
import { beanId, world } from './world.ts';

const list = (beanIds: readonly string[], overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  list: { title: 'Winter picks', blurb: 'Coffees we like.', bean_ids: [...beanIds], ...overrides },
});

describe('create and change a list', () => {
  it('a dry run writes no list and no audit record; the confirmed write makes a draft with one audit record of ids only', async () => {
    const w = world();
    const beans = [w.bean(1, 'curated'), w.bean(2, 'off', 'unverified'), w.bean(3, 'catalogue', 'unverified')];
    const dry = await w.post('/admin/lists/dry_run', list(beans));
    expect(dry.statusCode).toBe(200);
    const { confirmation_id, effect } = DryRunSchema.parse(JSON.parse(dry.body ?? '{}'));
    expect(effect).toEqual({ items_affected: 1 });
    expect(w.listItems()).toEqual([]);
    expect(w.audits()).toEqual([]);

    const applied = await w.post('/admin/lists', { ...list(beans), confirmation_id });
    expect(applied.statusCode).toBe(200);
    const { created_id } = AppliedSchema.parse(JSON.parse(applied.body ?? '{}'));
    expect(w.listItems()).toMatchObject([{ sk: created_id, beanIds: beans, revision: 1 }]);
    expect(w.listItems()[0]).not.toHaveProperty('publishedAt');
    expect(w.audits()).toMatchObject([{ subject_kind: 'editorial_list', subject_id: created_id, decision_id: 'editorial_list_saved', operator_id: OPERATOR_SUB }]);
    const stored = JSON.stringify([w.audits(), w.adminLogs]);
    for (const secret of ['Winter', 'we like', ...beans]) expect(stored).not.toContain(secret);
  });

  it('a change keeps the id, keeps the publication and answers no created_id', async () => {
    const w = world();
    const [a, b] = [w.bean(1), w.bean(2)];
    const id = await w.create([a]);
    await w.publish(id);
    const before = w.listItems()[0];
    const changed = await w.write('/admin/lists', list([b, a], { list_id: id, title: 'Spring picks' }));
    expect(changed.statusCode).toBe(200);
    expect(JSON.parse(changed.body ?? '{}')).not.toHaveProperty('created_id');
    expect(w.listItems()).toMatchObject([{ listId: id, title: 'Spring picks', beanIds: [b, a], publishedAt: before?.publishedAt }]);
  });

  it('refuses with 400: an unchanged list, an unknown list id, a repeated id, and every coffee the catalogue does not show', async () => {
    const w = world();
    const good = w.bean(1);
    const id = await w.create([good]);
    const hidden = w.bean(2);
    w.moderate(hidden, 'hidden');
    const blocked = w.bean(3);
    w.moderate(blocked, 'blocked');
    const bodies = [
      list([good], { list_id: id }),
      list([good], { list_id: beanId(77) }),
      list([good, good]),
      list([]),
      list([beanId(50)]),
      list([good, w.bean(4, 'off', 'rejected')]),
      list([w.bean(5, 'curated', 'draft')]),
      list([hidden]),
      list([blocked]),
      list([w.bean(6, 'nameless')]),
      list([good], { title: '   ' }),
      list([good], { blurb: 'two\nlines' }),
      list([good], { title: 'x'.repeat(61) }),
      list([good], { blurb: 'x'.repeat(141) }),
      list([good], { free: true }),
    ];
    for (const body of bodies) expect((await w.post('/admin/lists/dry_run', body)).statusCode, JSON.stringify(body)).toBe(400);
    expect(w.listItems()).toHaveLength(1);
    expect(w.audits()).toHaveLength(1);
  });

  it('409 and nothing written: a replayed confirmation, another body, a coffee confirmed for one body, and a list that moved', async () => {
    const w = world();
    const [a, b] = [w.bean(1), w.bean(2)];
    const dry = await w.post('/admin/lists/dry_run', list([a]));
    const { confirmation_id } = DryRunSchema.parse(JSON.parse(dry.body ?? '{}'));
    expect((await w.post('/admin/lists', { ...list([b]), confirmation_id })).statusCode).toBe(409);
    expect((await w.post('/admin/lists', { ...list([a]), confirmation_id })).statusCode).toBe(200);
    expect((await w.post('/admin/lists', { ...list([a]), confirmation_id })).statusCode).toBe(409);
    expect(w.listItems()).toHaveLength(1);

    const id = String(w.listItems()[0]?.listId);
    const change = list([b], { list_id: id });
    const second = DryRunSchema.parse(JSON.parse((await w.post('/admin/lists/dry_run', change)).body ?? '{}'));
    await w.publish(id);
    expect((await w.post('/admin/lists', { ...change, confirmation_id: second.confirmation_id })).statusCode).toBe(409);
    // A replay of an applied change is refused too, not read as "changes nothing".
    const third = DryRunSchema.parse(JSON.parse((await w.post('/admin/lists/dry_run', change)).body ?? '{}'));
    expect((await w.post('/admin/lists', { ...change, confirmation_id: third.confirmation_id })).statusCode).toBe(200);
    expect((await w.post('/admin/lists', { ...change, confirmation_id: third.confirmation_id })).statusCode).toBe(409);
  });

  it('a coffee hidden between the dry run and the confirm is refused', async () => {
    const w = world();
    const a = w.bean(1);
    const dry = DryRunSchema.parse(JSON.parse((await w.post('/admin/lists/dry_run', list([a]))).body ?? '{}'));
    w.moderate(a, 'hidden');
    expect((await w.post('/admin/lists', { ...list([a]), confirmation_id: dry.confirmation_id })).statusCode).toBe(400);
    expect(w.listItems()).toEqual([]);
  });

  it('makes no list past 200', async () => {
    const w = world();
    const a = w.bean(1);
    for (let n = 0; n < 200; n += 1) w.table.put({ pk: 'EDITORIAL_LISTS', sk: beanId(n), listId: beanId(n), title: 't', blurb: 'b', beanIds: [a], revision: 1, createdAt: 'x', updatedAt: 'x' });
    expect((await w.post('/admin/lists/dry_run', list([a]))).statusCode).toBe(400);
  });
});

describe('publish and unpublish', () => {
  it('writes the audit record of each, and a change to the state it has is 400', async () => {
    const w = world();
    const id = await w.create([w.bean(1)]);
    expect((await w.publish(id, false)).statusCode).toBe(400);
    expect((await w.publish(id)).statusCode).toBe(200);
    expect((await w.publish(id)).statusCode).toBe(400);
    expect((await w.publish(id, false)).statusCode).toBe(200);
    expect((await w.publish(beanId(77))).statusCode).toBe(400);
    expect(w.audits().map((record) => record.decision_id)).toEqual(['editorial_list_saved', 'editorial_list_published', 'editorial_list_unpublished']);
    expect(w.listItems()[0]).not.toHaveProperty('publishedAt');
  });
});

describe('publishing a list with no coffee to show', () => {
  it('is refused at the dry run and at the confirm, and writes nothing', async () => {
    const w = world();
    const [a, b] = [w.bean(1), w.bean(2)];
    const id = await w.create([a, b]);
    const change = { list_id: id, published: true };
    const dry = DryRunSchema.parse(JSON.parse((await w.post('/admin/list_publications/dry_run', change)).body ?? '{}'));
    w.moderate(a, 'hidden');
    w.moderate(b, 'blocked');
    expect((await w.post('/admin/list_publications', { ...change, confirmation_id: dry.confirmation_id })).statusCode).toBe(400);
    expect((await w.publish(id)).statusCode).toBe(400);
    expect(w.listItems()[0]).not.toHaveProperty('publishedAt');
    expect(w.audits()).toHaveLength(1);
  });

  it('one coffee to show is enough, and unpublishing needs none', async () => {
    const w = world();
    const [a, b] = [w.bean(1), w.bean(2)];
    const id = await w.create([a, b]);
    w.moderate(a, 'blocked');
    expect((await w.publish(id)).statusCode).toBe(200);
    w.moderate(b, 'blocked');
    expect((await w.publish(id, false)).statusCode).toBe(200);
  });
});

describe('the operator read', () => {
  it('shows drafts and published lists, the newest published one as free, with the stored ids', async () => {
    const w = world();
    const a = w.bean(1);
    const first = await w.create([a], 'First');
    const second = await w.create([a], 'Second');
    const draft = await w.create([a], 'Draft');
    await w.publish(second);
    await w.publish(first);
    const result = await w.adminLists();
    expect(result.statusCode).toBe(200);
    const { items } = EditorialListAdminPageSchema.parse(JSON.parse(result.body ?? '{}'));
    expect(items.map((item) => [item.list_id, item.published, item.free])).toEqual([
      [draft, false, false],
      [second, true, false],
      [first, true, true],
    ]);
    expect(items[0]?.bean_ids).toEqual([a]);
  });

  it('marks as free the newest published list with a coffee to show, keeping the stored ids of the others', async () => {
    const w = world();
    const [a, b] = [w.bean(1), w.bean(2)];
    const older = await w.create([a], 'Older');
    const newer = await w.create([b], 'Newer');
    await w.publish(older);
    await w.publish(newer);
    w.moderate(b, 'blocked');
    const read = async (): Promise<unknown[]> => EditorialListAdminPageSchema.parse(JSON.parse((await w.adminLists()).body ?? '{}')).items.map((item) => [item.list_id, item.free, item.bean_ids]);
    expect(await read()).toEqual([[newer, false, [b]], [older, true, [a]]]);
    w.moderate(a, 'blocked');
    expect(await read()).toEqual([[newer, false, [b]], [older, false, [a]]]);
  });

  it('is refused without an operator token, and so is every write', async () => {
    const w = world();
    const app = { sub: OPERATOR_SUB, token_use: 'access', client_id: APP_CLIENT };
    expect((await w.adminLists(app)).statusCode).toBe(403);
    expect((await w.adminLists({})).statusCode).toBe(403);
    for (const path of ['/admin/lists', '/admin/lists/dry_run', '/admin/list_publications', '/admin/list_publications/dry_run']) {
      expect((await w.post(path, list([w.bean(1)]), app)).statusCode, path).toBe(403);
    }
    expect(w.listItems()).toEqual([]);
  });
});
