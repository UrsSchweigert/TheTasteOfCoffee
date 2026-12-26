import { beforeEach, describe, expect, it } from 'vitest';
import { AdminApi } from '../src/api.ts';
import { setLanguage } from '../src/labels.ts';
import { showLists } from '../src/views/lists.ts';
import { coffee, entry, id, press } from './coffees-helpers.ts';
import type { Post } from './coffees-helpers.ts';
import { CONFIG, fakeFetch, makeToken, settle } from './helpers.ts';

const published = (end: string, name: string): Record<string, unknown> =>
  coffee(end, { curated: entry(end, { name, published_revision: 2 }), maker_name: 'Kaffeehaus' });

const COFFEES = [
  published('A1', 'Alpha'),
  published('B1', 'Bravo'),
  coffee('C1', { coffeedb: { name: 'Charlie' } }),
  coffee('D1', { open_food_facts: { name: 'Delta' } }),
  // Not shown by the app: hidden, a draft never published, and no name at all.
  { ...published('E1', 'Echo'), state: 'hidden', state_since: '2026-12-20T10:00:00Z' },
  coffee('F1', { curated: entry('F1', { name: 'Foxtrot' }), maker_name: 'Kaffeehaus' }),
  coffee('G1'),
];

const list = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  list_id: id('N1'),
  title: 'Winter picks',
  blurb: 'For cold days.',
  bean_ids: [id('A1'), id('E1'), id('Z9')],
  published: false,
  free: false,
  ...extra,
});

interface Server {
  lists: unknown[];
  readonly posts: Post[];
  dryStatus: number;
  applyStatus: number;
  coffees: unknown[];
  loadStatus: number;
  /** What the server does with a real write before it answers. */
  onApply: () => void;
}

async function open(lists: unknown[] = [list()], start: Partial<Server> = {}): Promise<{ root: HTMLElement; server: Server; unauthorized: () => number }> {
  const server: Server = { lists, posts: [], dryStatus: 200, applyStatus: 200, coffees: COFFEES, loadStatus: 200, onApply: () => undefined, ...start };
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const { fetchFn } = fakeFetch((url, init) => {
    if (init?.method === 'POST') {
      server.posts.push({ path: url.pathname, body: JSON.parse(String(init.body)) as unknown });
      if (url.pathname.endsWith('/dry_run')) return { status: server.dryStatus, body: { confirmation_id: id('X1'), expires_at: '2026-12-09T12:10:00Z', effect: { items_affected: 1 } } };
      server.onApply();
      return { status: server.applyStatus, body: { audit_id: id('X2') } };
    }
    if (url.pathname === '/admin/lists') return { status: server.loadStatus, body: { items: server.lists } };
    if (url.pathname === '/admin/coffees') return { status: 200, body: { items: server.coffees } };
    return { status: 404 };
  });
  let count = 0;
  showLists(new AdminApi(fetchFn, makeToken(), CONFIG.apiUrl), root, () => count++);
  await settle();
  return { root, server, unauthorized: () => count };
}

const select = (root: ParentNode, name: string): HTMLSelectElement => root.querySelector(`select[name="${name}"]`) as HTMLSelectElement;
const input = (root: ParentNode, name: string): HTMLInputElement => root.querySelector(`input[name="${name}"]`) as HTMLInputElement;
const beans = (root: ParentNode): (string | null)[] => [...root.querySelectorAll('.list-coffees li')].map((li) => li.getAttribute('data-bean'));
const rowButton = (root: ParentNode, end: string, text: string): HTMLButtonElement =>
  [...root.querySelectorAll<HTMLButtonElement>(`li[data-bean="${id(end)}"] button`)].find((b) => b.textContent === text) as HTMLButtonElement;
const options = (root: ParentNode): (string | null)[] => [...select(root, 'coffee').options].slice(1).map((o) => o.textContent);

function add(root: ParentNode, end: string): void {
  select(root, 'coffee').value = id(end);
  [...root.querySelectorAll('button')].find((b) => b.textContent === 'Add coffee' || b.textContent === 'Kaffee hinzufügen')?.click();
}

beforeEach(() => {
  setLanguage('en');
});

describe('the list of lists', () => {
  it('shows each list with its state and how many coffees the app no longer shows, with no typed input', async () => {
    const { root } = await open([list(), list({ list_id: id('N2'), title: '<b>Bold</b>', bean_ids: [id('A1')], published: true, free: true })]);
    const [first, second] = [...root.querySelectorAll('li[data-list]')];
    expect(first?.textContent).toContain('Winter picks');
    expect(first?.textContent).toContain('Not published');
    expect(first?.textContent).toContain('Coffees the app no longer shows2');
    expect(second?.querySelector('h3')?.textContent).toBe('<b>Bold</b>');
    expect(second?.querySelector('b')).toBeNull();
    expect(second?.textContent).toContain('Free list');
    expect(second?.textContent).not.toContain('no longer shows');
    expect(root.querySelector('input, textarea')).toBeNull();
  });

  it('is German with du when the page is', async () => {
    setLanguage('de-DE');
    const { root } = await open();
    expect(root.querySelector('h2')?.textContent).toBe('Listen');
    await press(root, 'Bearbeiten');
    expect(root.textContent).toContain('Entferne ihn, bevor du speicherst.');
    expect(root.textContent).not.toMatch(/\bSie (bitte|können|müssen)\b|\bIhr(e|en)?\b/);
  });

  it('publishes only after the dry run and the confirmation', async () => {
    const { root, server } = await open();
    await press(root, 'Publish');
    expect(server.posts).toEqual([{ path: '/admin/list_publications/dry_run', body: { list_id: id('N1'), published: true } }]);
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('the free one');
    await press(root, 'Confirm');
    expect(server.posts[1]).toEqual({ path: '/admin/list_publications', body: { list_id: id('N1'), published: true, confirmation_id: id('X1') } });
  });

  it('sends nothing more on Cancel, and says why a publish was refused', async () => {
    const { root, server } = await open([list({ published: true })]);
    await press(root, 'Unpublish');
    await press(root, 'Cancel');
    expect(server.posts.map((p) => p.path)).toEqual(['/admin/list_publications/dry_run']);
    server.dryStatus = 400;
    await press(root, 'Unpublish');
    expect(root.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('no coffee the app can show');
  });
});

describe('the list form', () => {
  it('has the title and the blurb as its only typed inputs and offers only coffees the app shows', async () => {
    const { root } = await open();
    await press(root, 'New list');
    expect([...root.querySelectorAll('input, textarea')].map((n) => n.getAttribute('name'))).toEqual(['title', 'blurb']);
    expect(options(root)).toEqual(['Alpha, Kaffeehaus', 'Bravo, Kaffeehaus', 'Charlie, No maker', 'Delta, No maker']);
    select(root, 'maker').value = 'Kaffeehaus';
    select(root, 'maker').dispatchEvent(new Event('change'));
    expect(options(root)).toEqual(['Alpha, Kaffeehaus', 'Bravo, Kaffeehaus']);
  });

  it('marks stored coffees the app no longer shows, also one with no row at all', async () => {
    const { root } = await open();
    await press(root, 'Edit');
    const marked = [...root.querySelectorAll('li[data-unavailable]')].map((li) => li.getAttribute('data-bean'));
    expect(marked).toEqual([id('E1'), id('Z9')]);
    expect(root.querySelector(`li[data-bean="${id('Z9')}"]`)?.textContent).toContain('Coffee not available');
  });

  it('reorders, removes and adds, and saves that order after a dry run and a confirmation', async () => {
    const { root, server } = await open();
    await press(root, 'Edit');
    rowButton(root, 'E1', 'Remove').click();
    rowButton(root, 'Z9', 'Remove').click();
    add(root, 'B1');
    add(root, 'C1');
    expect(options(root)).toEqual(['Delta, No maker']);
    expect(rowButton(root, 'A1', 'Up').disabled).toBe(true);
    expect(rowButton(root, 'C1', 'Down').disabled).toBe(true);
    rowButton(root, 'C1', 'Up').click();
    rowButton(root, 'A1', 'Down').click();
    expect(beans(root)).toEqual([id('C1'), id('A1'), id('B1')]);
    input(root, 'title').value = '  Spring picks ';
    await press(root, 'Save');
    const sent = { list_id: id('N1'), title: 'Spring picks', blurb: 'For cold days.', bean_ids: [id('C1'), id('A1'), id('B1')] };
    expect(server.posts).toEqual([{ path: '/admin/lists/dry_run', body: { list: sent } }]);
    await press(root, 'Confirm');
    expect(server.posts[1]).toEqual({ path: '/admin/lists', body: { list: sent, confirmation_id: id('X1') } });
    await press(root, 'Close');
    expect(root.querySelector<HTMLElement>('.list-editor')?.hidden).toBe(true);
    expect(root.textContent).toContain('Saved.');
  });

  it('creates a list without a list_id and refuses empty, over-long or coffee-less input before sending', async () => {
    const { root, server } = await open([]);
    expect(root.textContent).toContain('No lists yet.');
    await press(root, 'New list');
    await press(root, 'Save');
    input(root, 'title').value = 'x'.repeat(61);
    input(root, 'blurb').value = 'Short.';
    await press(root, 'Save');
    expect(root.querySelector('.list-editor [role="alert"]')?.textContent).toContain('Type a title');
    input(root, 'title').value = '☕'.repeat(60);
    await press(root, 'Save');
    expect(root.querySelector('.list-editor [role="alert"]')?.textContent).toBe('Add at least one coffee.');
    expect(server.posts).toEqual([]);
    add(root, 'D1');
    await press(root, 'Save');
    expect(server.posts[0]?.body).toEqual({ list: { title: '☕'.repeat(60), blurb: 'Short.', bean_ids: [id('D1')] } });
  });

  it('keeps what was entered when the server refuses a save with 400', async () => {
    const { root, server } = await open();
    server.dryStatus = 400;
    await press(root, 'Edit');
    await press(root, 'Save');
    expect(root.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('no longer shown');
    await press(root, 'Close');
    expect(beans(root)).toEqual([id('A1'), id('E1'), id('Z9')]);
  });

  it('loads a list again that was changed elsewhere (409)', async () => {
    const { root, server } = await open();
    server.applyStatus = 409;
    await press(root, 'Edit');
    await press(root, 'Save');
    server.lists = [list({ title: 'Changed elsewhere' })];
    await press(root, 'Confirm');
    await press(root, 'Close');
    expect(input(root, 'title').value).toBe('Changed elsewhere');
    expect(root.textContent).toContain('changed in the meantime');
  });

  it('ends the session on 401', async () => {
    const { root, server, unauthorized } = await open();
    server.dryStatus = 401;
    await press(root, 'Publish');
    expect(unauthorized()).toBe(1);
  });

  it('ends the session on 401 while loading', async () => {
    const { root, unauthorized } = await open([list()], { loadStatus: 401 });
    expect(unauthorized()).toBe(1);
    expect(root.querySelector('li[data-list]')).toBeNull();
  });

  it('ends the session on 401 of the real write', async () => {
    const { root, server, unauthorized } = await open();
    server.applyStatus = 401;
    await press(root, 'Publish');
    await press(root, 'Confirm');
    expect(unauthorized()).toBe(1);
    await press(root, 'Edit');
    await press(root, 'Save');
    await press(root, 'Confirm');
    expect(unauthorized()).toBe(2);
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe('after a real write was sent', () => {
  async function newList(root: HTMLElement): Promise<void> {
    await press(root, 'New list');
    input(root, 'title').value = 'Spring picks';
    input(root, 'blurb').value = 'Short.';
    add(root, 'A1');
    await press(root, 'Save');
    await press(root, 'Confirm');
  }

  it('takes the form away when the answer to a new list is lost, so it cannot be made twice', async () => {
    const { root, server } = await open([]);
    server.applyStatus = 500;
    server.onApply = () => {
      server.lists = [list({ title: 'Spring picks', bean_ids: [id('A1')] })];
    };
    await newList(root);
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('may or may not have been made');
    await press(root, 'Close');
    expect(root.querySelector<HTMLElement>('.list-editor')?.hidden).toBe(true);
    expect(root.querySelector('input')).toBeNull();
    expect(root.querySelectorAll('li[data-list]')).toHaveLength(1);
    expect(root.textContent).toContain('check whether the change arrived');
    expect(server.posts.filter((p) => p.path === '/admin/lists')).toHaveLength(1);
  });

  it('offers no new list and shows no stale card when the loading after it fails', async () => {
    const { root, server } = await open();
    server.applyStatus = 500;
    server.onApply = () => {
      server.loadStatus = 500;
    };
    await newList(root);
    await press(root, 'Close');
    expect(root.querySelector('li[data-list]')).toBeNull();
    expect([...root.querySelectorAll('button')].find((b) => b.textContent === 'New list')?.disabled).toBe(true);
  });

  it('loads the cards again when the answer to a publish is lost', async () => {
    const { root, server } = await open();
    server.applyStatus = 500;
    server.onApply = () => {
      server.lists = [list({ published: true, free: true })];
    };
    await press(root, 'Publish');
    await press(root, 'Confirm');
    await press(root, 'Close');
    expect(root.querySelector('li[data-list]')?.textContent).toContain('Free list');
  });

  it('loads the cards again when a publish is refused', async () => {
    const { root, server } = await open();
    server.applyStatus = 400;
    server.onApply = () => {
      server.lists = [list({ title: 'Loaded again' })];
    };
    await press(root, 'Publish');
    await press(root, 'Confirm');
    await press(root, 'Close');
    expect(root.querySelector('li[data-list] h3')?.textContent).toBe('Loaded again');
  });

  it.each(['dry run', 'write'])('marks a coffee dropped meanwhile after a 400 of the %s and keeps the entries', async (step) => {
    const { root, server } = await open([]);
    await press(root, 'New list');
    input(root, 'title').value = 'Spring picks';
    input(root, 'blurb').value = 'Short.';
    add(root, 'A1');
    add(root, 'B1');
    if (step === 'dry run') server.dryStatus = 400;
    else server.applyStatus = 400;
    server.coffees = COFFEES.map((row) => (row.bean_id === id('B1') ? { ...row, state: 'blocked', state_since: '2026-12-20T10:00:00Z' } : row));
    await press(root, 'Save');
    if (step === 'write') await press(root, 'Confirm');
    await press(root, 'Close');
    expect([...root.querySelectorAll('li[data-unavailable]')].map((li) => li.getAttribute('data-bean'))).toEqual([id('B1')]);
    expect(beans(root)).toEqual([id('A1'), id('B1')]);
    expect(input(root, 'title').value).toBe('Spring picks');
    expect(input(root, 'blurb').value).toBe('Short.');
  });
});
