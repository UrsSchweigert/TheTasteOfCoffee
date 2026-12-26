import { AdminApi } from '../src/api.ts';
import type { Encoder } from '../src/capture/images.ts';
import { showCoffees } from '../src/views/coffees.ts';
import type { CoffeesView } from '../src/views/coffees.ts';
import { CONFIG, fakeFetch, makeToken, settle } from './helpers.ts';
import type { Call, Handler } from './helpers.ts';

export const id = (end: string): string => `01HZX3K9Q7M2N4P5R6S8T0V1${end}`;

export function coffee(end: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    bean_id: id(end),
    created_at: '2026-12-20T10:00:00Z',
    vocabulary_version: 8,
    verified: false,
    state: 'visible',
    picked_attributes: {},
    operator_attributes: {},
    ...extra,
  };
}

export function entry(end: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { bean_id: id(end), maker_id: id('M1'), name: 'House blend', revision: 2, vocabulary_version: 8, attributes: {}, updated_at: '2026-12-20T10:00:00Z', ...extra };
}

/** A stand-in for the browser's observer: a test says which picture boxes are on screen. */
export class FakeObserver {
  public static last: FakeObserver | undefined;
  public readonly boxes = new Set<Element>();
  private readonly callback: (entries: readonly { target: Element; isIntersecting: boolean }[]) => void;

  public constructor(callback: (entries: readonly { target: Element; isIntersecting: boolean }[]) => void) {
    this.callback = callback;
    FakeObserver.last = this;
  }
  public observe(box: Element): void {
    this.boxes.add(box);
  }
  public disconnect(): void {
    this.boxes.clear();
  }
  public scroll(boxes: Iterable<Element>, isIntersecting = true): void {
    this.callback([...boxes].map((target) => ({ target, isIntersecting })));
  }
}

export interface Opened {
  readonly root: HTMLElement;
  readonly calls: Call[];
  readonly view: CoffeesView;
  readonly unauthorized: () => number;
  readonly revoked: string[];
}

/** The view on its own, with the real API client over a fake fetch. */
export async function openCoffees(handler: Handler, encode: Encoder = () => Promise.resolve(undefined)): Promise<Opened> {
  globalThis.IntersectionObserver = FakeObserver as unknown as typeof IntersectionObserver;
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const { fetchFn, calls } = fakeFetch(handler);
  let count = 0;
  let urls = 0;
  const revoked: string[] = [];
  const view = showCoffees(new AdminApi(fetchFn, makeToken(), CONFIG.apiUrl), root, () => count++, {
    objectUrl: () => `blob:picture-${String(++urls)}`,
    revokeUrl: (url) => revoked.push(url),
    encode,
  });
  await settle();
  return { root, calls, view, unauthorized: () => count, revoked };
}

export const rowsOf = (root: ParentNode): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('tbody tr')];
export const cellOf = (row: ParentNode, name: string): HTMLElement => {
  const cell = row.querySelector<HTMLElement>(`td[data-label="${name}"]`);
  if (cell === null) throw new Error(`no cell ${name}`);
  return cell;
};
export function choose(root: ParentNode, name: string, value: string): void {
  const select = root.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
  if (select === null) throw new Error(`no select ${name}`);
  select.value = value;
  select.dispatchEvent(new Event('change'));
}

export interface Post {
  readonly path: string;
  readonly body: unknown;
}

export interface CoffeeServer {
  coffees: unknown[];
  makers: unknown[];
  readonly posts: Post[];
  /** Status of the next dry run and write answers. */
  dryStatus: number;
  applyStatus: number;
  onApply: (post: Post) => void;
  handler: Handler;
}

/** The coffee list, the makers and every write route from fixed answers; writes are recorded. */
export function coffeeServer(coffees: unknown[], makers: unknown[] = []): CoffeeServer {
  const server: CoffeeServer = {
    coffees,
    makers,
    posts: [],
    dryStatus: 200,
    applyStatus: 200,
    onApply: () => undefined,
    handler: (url, init) => {
      if (init?.method === 'POST') {
        const post = { path: url.pathname, body: JSON.parse(String(init.body)) as unknown };
        server.posts.push(post);
        if (url.pathname.endsWith('/dry_run')) {
          return { status: server.dryStatus, body: { confirmation_id: id('C1'), expires_at: '2026-12-09T12:10:00Z', effect: { items_affected: 1, to_revision: 3 } } };
        }
        if (server.applyStatus === 200) server.onApply(post);
        return { status: server.applyStatus, body: { audit_id: id('A1'), created_id: id('N1') } };
      }
      if (url.pathname === '/admin/coffees') return { status: 200, body: { items: server.coffees } };
      if (url.pathname === '/admin/curated_makers') return { status: 200, body: { items: server.makers } };
      return { status: 404 };
    },
  };
  return server;
}

/** Taps the first button with this text and waits. */
export async function press(root: ParentNode, text: string): Promise<void> {
  const button = [...root.querySelectorAll('button')].find((b) => b.textContent === text);
  if (button === undefined) throw new Error(`no button ${text}`);
  button.click();
  await settle();
}
