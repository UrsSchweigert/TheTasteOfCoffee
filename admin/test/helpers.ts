import { webcrypto } from 'node:crypto';
import { startApp } from '../src/app.ts';
import type { AppDeps } from '../src/app.ts';
import type { PageConfig } from '../src/config.ts';

export const CONFIG: PageConfig = {
  clientId: 'abcdefghij1234567890klmnop',
  userPoolId: 'eu-central-1_AbCdEf123',
  signInDomain: 'https://cupmark-dev-operator.auth.eu-central-1.amazoncognito.com',
  apiUrl: 'https://abc123def4.execute-api.eu-central-1.amazonaws.com',
};
export const PAGE_URL = 'https://d111111abcdef8.cloudfront.net/';
export const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);

function b64(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function makeToken(claims: Record<string, unknown> = {}): string {
  const payload = {
    sub: '11111111-2222-4333-8444-555555555555',
    iss: `https://cognito-idp.eu-central-1.amazonaws.com/${CONFIG.userPoolId}`,
    client_id: CONFIG.clientId,
    token_use: 'access',
    exp: NOW / 1000 + 3600,
    ...claims,
  };
  return `${b64({ alg: 'RS256' })}.${b64(payload)}.signature`;
}

export const ULID = '01HZX3K9Q7M2N4P5R6S8T0V1WX';

export function auditRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    audit_id: ULID,
    at: '2026-12-09T03:14:00Z',
    actor: 'job',
    process_id: 'nightly_rebuild',
    subject_kind: 'run',
    subject_id: ULID,
    mode: 'decided',
    decision_id: 'rebuild_completed',
    reason_id: 'none',
    version: 'agg-1',
    counts: { brews_seen: 12 },
    ...overrides,
  };
}

export const HEALTH = {
  healthy: true,
  last_run: {
    run_id: ULID,
    at: '2026-12-09T03:14:00Z',
    outcome: 'rebuild_completed',
    duration_s: 42,
    counts: { brews_seen: 12 },
    alarm: false,
  },
};

export interface Call {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

export type Handler = (url: URL, init: RequestInit | undefined) => { status: number; body?: unknown; wait?: Promise<void> };

/** A fetch that serves config.json, the token endpoint and the admin routes from fixed answers. */
export function fakeFetch(handler: Handler): { fetchFn: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, PAGE_URL);
    calls.push({ url: url.href, init });
    const answer = url.href === new URL('config.json', PAGE_URL).href ? { status: 200, body: CONFIG } : handler(url, init);
    const response = new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status });
    return (answer as { wait?: Promise<void> }).wait?.then(() => response) ?? Promise.resolve(response);
  }) as typeof fetch;
  return { fetchFn, calls };
}

export interface Harness {
  readonly root: HTMLElement;
  readonly calls: Call[];
  readonly navigated: string[];
  readonly storage: Storage;
}

export async function run(handler: Handler, options: { search?: string; storage?: Storage } = {}): Promise<Harness> {
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const { fetchFn, calls } = fakeFetch(handler);
  const navigated: string[] = [];
  const storage = options.storage ?? window.sessionStorage;
  const deps: AppDeps = {
    root,
    fetchFn,
    storage,
    crypto: webcrypto as unknown as Crypto,
    pageUrl: PAGE_URL,
    search: options.search ?? '',
    now: () => NOW,
    navigate: (url) => navigated.push(url),
    clearSearch: () => undefined,
  };
  await startApp(deps);
  return { root, calls, navigated, storage };
}

export async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Runs the sign-in as the browser would: first the redirect out, then the return with a code. */
export async function signedIn(handler: Handler): Promise<Harness> {
  const first = await run(handler);
  first.root.querySelector<HTMLButtonElement>('button.primary')?.click();
  await settle();
  const state = new URL(first.navigated[0] ?? 'https://x/').searchParams.get('state') ?? '';
  const withToken: Handler = (url, init) =>
    url.pathname === '/oauth2/token' ? { status: 200, body: { access_token: makeToken(), id_token: 'x' } } : handler(url, init);
  const back = await run(withToken, { search: `?code=abc&state=${state}`, storage: first.storage });
  await settle();
  return back;
}

/** Opens a view as a person does: a bar entry is tapped directly, any other entry through More. */
export async function openView(root: ParentNode, name: string): Promise<void> {
  const find = (): HTMLButtonElement | undefined => [...root.querySelectorAll<HTMLButtonElement>('nav button')].find((b) => b.textContent === name);
  const entry = find();
  if (entry !== undefined && !entry.classList.contains('more-item')) entry.click();
  else {
    [...root.querySelectorAll<HTMLButtonElement>('nav button')].find((b) => b.textContent === 'More')?.click();
    find()?.click();
  }
  await settle();
}
