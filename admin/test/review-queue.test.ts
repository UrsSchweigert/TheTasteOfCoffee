// One pending contributor submission on the Contributions view: photos, picks and typed text as
// text; accept through the coffee form (dry run, confirm) with a picture from its photos; reject
// with a reason (dry run, confirm); the audit view shows the record.
import { beforeEach, describe, expect, it } from 'vitest';
import { AdminApi } from '../src/api.ts';
import { setLanguage } from '../src/labels.ts';
import { showContributions } from '../src/views/contributions.ts';
import { coffee, entry, id, press } from './coffees-helpers.ts';
import { auditRecord, CONFIG, fakeFetch, makeToken, openView, settle, signedIn } from './helpers.ts';

const MARKUP = '<img src=x onerror=alert(1)><b>hi</b>';
const MAKER = { maker_id: id('M1'), name: 'Kaffeehaus', entries: 1, published: 0 };

const submission = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  contribution_id: id('S1'),
  state: 'pending',
  created_at: '2026-12-08T08:00:00Z',
  contributor_code: '0123456789',
  barcode: '4006381333931',
  name: 'Morning Blend',
  maker: 'Small Roastery',
  vocabulary_version: 7,
  attributes: { process: 'washed', origin: 'ethiopia' },
  photo_ids: [id('P1'), id('P2')],
  ...extra,
});

interface Server {
  items: Record<string, unknown>[];
  coffees: unknown[];
  dryStatus: number;
  applyStatus: number;
  photoStatus: number;
  readonly posts: { path: string; body: Record<string, unknown> }[];
}

async function open(initial: Record<string, unknown>[] = [submission()], setup: Partial<Server> = {}) {
  const server: Server = { items: initial, coffees: [], dryStatus: 200, applyStatus: 200, photoStatus: 200, posts: [], ...setup };
  const { fetchFn, calls } = fakeFetch((url, init) => {
    if (init?.method === 'POST') {
      server.posts.push({ path: url.pathname, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      if (url.pathname.endsWith('/dry_run')) return { status: server.dryStatus, body: { confirmation_id: id('C1'), expires_at: '2026-12-09T12:10:00Z', effect: { items_affected: 1 } } };
      if (server.applyStatus === 200) server.items = [];
      return { status: server.applyStatus, body: { audit_id: id('A1'), created_id: id('N1') } };
    }
    if (url.pathname === '/admin/contributions') return { status: 200, body: { items: server.items } };
    if (url.pathname === '/admin/coffees') return { status: 200, body: { items: server.coffees } };
    if (url.pathname === '/admin/curated_makers') return { status: 200, body: { items: [MAKER] } };
    if (url.pathname.startsWith('/admin/photos/')) return { status: server.photoStatus, body: 'jpeg' };
    return { status: 404 };
  });
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  let urls = 0;
  const revoked: string[] = [];
  const view = showContributions(new AdminApi(fetchFn, makeToken(), CONFIG.apiUrl), root, () => undefined, {
    objectUrl: () => `blob:photo-${String(++urls)}`,
    revokeUrl: (url) => revoked.push(url),
  });
  await settle();
  return { root, server, calls, view, revoked };
}

const control = (root: ParentNode, name: string): HTMLInputElement => root.querySelector(`[name="${name}"]`) as HTMLInputElement;
const radios = (root: ParentNode): HTMLInputElement[] => [...root.querySelectorAll<HTMLInputElement>('input[name="picture"]')];
function pick(node: HTMLInputElement | HTMLSelectElement, value?: string): void {
  if (value === undefined) (node as HTMLInputElement).checked = true;
  else node.value = value;
  node.dispatchEvent(new Event('change'));
}

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

describe('a pending submission', () => {
  it('opens with its photos, picks and typed text as text only, and gives the pictures back on leaving', async () => {
    const { root, calls, revoked } = await open([submission({ name: MARKUP, maker: MARKUP })]);
    await press(root, 'Open');
    const detail = root.querySelector('.submission') as HTMLElement;
    expect(detail.querySelector('h3')?.textContent).toBe(MARKUP);
    expect(detail.querySelector('b')).toBeNull();
    expect([...detail.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['blob:photo-1', 'blob:photo-2']);
    expect(calls.filter((c) => c.url.includes('/admin/photos/'))).toHaveLength(2);
    expect(detail.textContent).toContain('0123456789');
    expect(detail.textContent).toContain('OriginEthiopia');
    expect(radios(root).map((r) => [r.value, r.checked])).toEqual([[id('P1'), false], [id('P2'), false], ['', true]]);
    await press(root, 'Back to the list');
    expect(revoked).toEqual(['blob:photo-1', 'blob:photo-2']);
  });

  it('offers no Open button on a decided submission', async () => {
    const { root } = await open([submission({ state: 'accepted', photo_ids: [] })]);
    expect(root.querySelector('.card button')).toBeNull();
  });

  it('does not let an unseen photo become the picture', async () => {
    const { root } = await open([submission()], { photoStatus: 404 });
    await press(root, 'Open');
    expect(radios(root).map((r) => r.disabled)).toEqual([true, true, false]);
  });
});

describe('accept', () => {
  it('fills the coffee form, creates the maker, then saves with the submission and the chosen photo', async () => {
    const { root, server } = await open();
    await press(root, 'Open');
    pick(radios(root)[1] as HTMLInputElement);
    await press(root, 'Accept');
    expect(control(root, 'name').value).toBe('Morning Blend');
    expect(control(root, 'barcode').value).toBe('4006381333931');
    expect(control(root, 'maker').value).toBe('new');
    expect(control(root, 'new_maker').value).toBe('Small Roastery');
    expect(control(root, 'process').value).toBe('washed');
    await press(root, 'Save');
    expect(server.posts).toEqual([{ path: '/admin/curated_makers/dry_run', body: { name: 'Small Roastery' } }]);
    await press(root, 'Confirm');
    await press(root, 'Close');
    const edit = {
      barcode: '4006381333931',
      maker_id: id('N1'),
      name: 'Morning Blend',
      vocabulary_version: 8,
      attributes: { process: 'washed', origin: 'ethiopia' },
      contribution_id: id('S1'),
      picture_photo_id: id('P2'),
    };
    // The maker's apply emptied the fake queue; the entry is what is checked here.
    expect(server.posts.at(-1)).toEqual({ path: '/admin/curated_entries/dry_run', body: edit });
    expect(document.body.textContent).toContain('The chosen photo is kept as the picture.');
    await press(root, 'Confirm');
    expect(server.posts.at(-1)).toEqual({ path: '/admin/curated_entries', body: { ...edit, confirmation_id: id('C1') } });
    await press(root, 'Close');
    expect(root.textContent).toContain('Accepted and saved as a draft.');
    expect(root.querySelector('form.coffee-form')).toBeNull();
  });

  it('takes the maker of the same name and, for a known bean, its entry revision', async () => {
    const row = coffee('B1', { curated: entry('B1'), maker_name: 'Kaffeehaus' });
    const { root, server } = await open([submission({ bean_id: id('B1'), barcode: undefined, maker: 'kaffeehaus', photo_ids: [] })], { coffees: [row] });
    await press(root, 'Open');
    await press(root, 'Accept');
    expect(control(root, 'maker').value).toBe(id('M1'));
    await press(root, 'Save');
    expect(server.posts[0]?.body).toMatchObject({ bean_id: id('B1'), expected_revision: 2, contribution_id: id('S1'), name: 'Morning Blend' });
    expect(server.posts[0]?.body).not.toHaveProperty('picture_photo_id');
  });

  it('keeps what was entered when the save is refused', async () => {
    const { root, server } = await open([submission({ maker: 'Kaffeehaus' })]);
    await press(root, 'Open');
    await press(root, 'Accept');
    server.applyStatus = 409;
    await press(root, 'Save');
    await press(root, 'Confirm');
    await press(root, 'Close');
    expect(root.querySelector('form.coffee-form [role="alert"]')?.textContent).toContain('Not saved.');
    expect(control(root, 'name').value).toBe('Morning Blend');
  });

  it('cannot take over a CoffeeDB coffee', async () => {
    const row = coffee('B1', { coffeedb: { name: 'X', roaster: 'Y' } });
    const { root } = await open([submission({ bean_id: id('B1') })], { coffees: [row] });
    await press(root, 'Open');
    await press(root, 'Accept');
    expect(root.querySelector('form.coffee-form')).toBeNull();
    expect(root.textContent).toContain('You can only reject it.');
  });
});

describe('reject', () => {
  it('asks for a reason, then dry run and confirm', async () => {
    const { root, server } = await open();
    await press(root, 'Open');
    await press(root, 'Reject');
    expect(root.textContent).toContain('Choose a reason first.');
    expect(server.posts).toEqual([]);
    pick(control(root, 'reason'), 'not_coffee');
    await press(root, 'Reject');
    const body = { contribution_id: id('S1'), reason_id: 'not_coffee' };
    expect(server.posts).toEqual([{ path: '/admin/contribution_rejections/dry_run', body }]);
    await press(root, 'Confirm');
    expect(server.posts[1]).toEqual({ path: '/admin/contribution_rejections', body: { ...body, confirmation_id: id('C1') } });
    await press(root, 'Close');
    expect(root.textContent).toContain('Rejected.');
    expect(root.textContent).toContain('No submissions in this state.');
  });

  it('sends nothing on cancel, and says so when the submission is no longer waiting', async () => {
    const { root, server } = await open();
    await press(root, 'Open');
    pick(control(root, 'reason'), 'data_error');
    await press(root, 'Reject');
    await press(root, 'Cancel');
    expect(server.posts).toHaveLength(1);
    server.dryStatus = 409;
    await press(root, 'Reject');
    expect(document.body.textContent).toContain('no longer waiting');
  });

  it('speaks German with du', async () => {
    setLanguage('de-DE');
    const { root } = await open();
    await press(root, 'Öffnen');
    expect(root.textContent).toContain('Beim Annehmen bleibt nur das Foto, das du hier auswählst.');
    await press(root, 'Ablehnen');
    expect(root.textContent).toContain('Wähle zuerst einen Grund.');
  });
});

describe('the audit view', () => {
  it('shows the record of a decision', async () => {
    const record = auditRecord({ actor: 'operator', process_id: 'operator_write', subject_kind: 'contribution', subject_id: id('S1'), decision_id: 'contribution_rejected', reason_id: 'not_coffee', counts: {} });
    const { root } = await signedIn((url) => (url.pathname === '/admin/audit' ? { status: 200, body: { items: [record] } } : { status: 404 }));
    await openView(root, 'Audit');
    expect(root.querySelector('#view')?.textContent).toContain('Contribution rejected');
    expect(root.querySelector('#view')?.textContent).toContain('Not coffee');
  });
});
