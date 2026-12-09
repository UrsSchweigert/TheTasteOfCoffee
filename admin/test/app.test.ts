import { beforeEach, describe, expect, it } from 'vitest';
import { ULID, HEALTH, auditRecord, run, settle, signedIn } from './helpers.ts';
import type { Handler } from './helpers.ts';

beforeEach(() => {
  window.sessionStorage.clear();
});

const routes: Handler = (url) => {
  if (url.pathname === '/admin/rebuild_status') return { status: 200, body: HEALTH };
  if (url.pathname === '/admin/audit') return { status: 200, body: { items: [auditRecord()] } };
  return { status: 404 };
};

describe('signed out', () => {
  it('shows only the sign-in: no menu, no view, no admin call', async () => {
    const { root, calls } = await run(routes);
    expect(root.querySelector('button.primary')?.textContent).toBe('Sign in');
    expect(root.querySelector('nav')).toBeNull();
    expect(root.querySelector('#view')).toBeNull();
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(['/config.json']);
  });

  it('says the page is not configured when config.json is missing, and offers no sign-in', async () => {
    document.body.replaceChildren();
    const root = document.createElement('div');
    document.body.append(root);
    const { startApp } = await import('../src/app.ts');
    await startApp({
      root,
      fetchFn: (() => Promise.resolve(new Response(null, { status: 404 }))) as typeof fetch,
      storage: window.sessionStorage,
      crypto: globalThis.crypto,
      pageUrl: 'https://x.example/',
      search: '',
      now: () => 0,
      navigate: () => undefined,
      clearSearch: () => undefined,
    });
    expect(root.textContent).toContain('not configured');
    expect(root.querySelector('button')).toBeNull();
  });

  it('stays signed out after a return with a token of another pool', async () => {
    const first = await run(routes);
    first.root.querySelector<HTMLButtonElement>('button.primary')?.click();
    await settle();
    const state = new URL(first.navigated[0] ?? 'https://x/').searchParams.get('state') ?? '';
    const appToken = `x.${Buffer.from(JSON.stringify({ sub: 's', token_use: 'access', client_id: 'appclient0123456789appclient', exp: 4102444800 })).toString('base64url')}.y`;
    const back = await run(
      (url) => (url.pathname === '/oauth2/token' ? { status: 200, body: { access_token: appToken } } : routes(url, undefined)),
      { search: `?code=abc&state=${state}`, storage: first.storage },
    );
    await settle();
    expect(back.root.textContent).toContain('Sign-in did not work');
    expect(back.root.querySelector('nav')).toBeNull();
    expect(back.calls.some((c) => c.url.includes('/admin/'))).toBe(false);
  });
});

describe('signed in', () => {
  it('shows the nightly health from the fixed answer, with the token on the request', async () => {
    const { root, calls } = await signedIn(routes);
    const card = root.querySelector('article.card[data-state="healthy"]');
    expect(card?.querySelector('h2')?.textContent).toBe('Nightly run is healthy');
    expect(card?.textContent).toContain('Rebuild completed');
    expect(card?.textContent).toContain('2026-12-09 03:14 UTC');
    expect(card?.textContent).toContain('42 s');
    expect(card?.textContent).toContain('Brews seen12');
    const call = calls.find((c) => c.url.endsWith('/admin/rebuild_status'));
    expect((call?.init?.headers as Record<string, string>).Authorization).toMatch(/^Bearer .+\..+\..+$/);
    expect(root.querySelector('nav button[aria-current="page"]')?.textContent).toBe('Health');
  });

  it('shows a run that needs a look', async () => {
    const { root } = await signedIn((url) =>
      url.pathname === '/admin/rebuild_status' ? { status: 200, body: { healthy: false, last_run: { ...HEALTH.last_run, outcome: 'rebuild_failed', alarm: true } } } : { status: 404 },
    );
    expect(root.querySelector('article.card[data-state="unhealthy"] h2')?.textContent).toBe('Nightly run needs a look');
    expect(root.textContent).toContain('Raised');
  });

  it('says so when no run is recorded yet', async () => {
    const { root } = await signedIn(() => ({ status: 200, body: { healthy: true } }));
    expect(root.textContent).toContain('No run recorded yet.');
  });

  it('shows the audit log as stacked cards, one per record, and no table', async () => {
    const { root } = await signedIn(routes);
    root.querySelectorAll<HTMLButtonElement>('nav button')[1]?.click();
    await settle();
    const cards = root.querySelectorAll('ul.cards > li > article.card');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.querySelector('h3')?.textContent).toBe('Rebuild completed');
    expect(cards[0]?.textContent).toContain(ULID);
    expect(root.querySelector('table')).toBeNull();
    expect(root.querySelector('nav button[aria-current="page"]')?.textContent).toBe('Audit');
  });

  it('filters by a closed id chosen in a select and sends it as a query parameter', async () => {
    const seen: string[] = [];
    const { root } = await signedIn((url) => {
      if (url.pathname === '/admin/audit') {
        seen.push(url.search);
        return { status: 200, body: { items: [] } };
      }
      return routes(url, undefined);
    });
    root.querySelectorAll<HTMLButtonElement>('nav button')[1]?.click();
    await settle();
    const select = root.querySelector<HTMLSelectElement>('select[name="process_id"]');
    expect(select).not.toBeNull();
    if (select === null) return;
    select.value = 'export';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(seen).toEqual(['', '?process_id=export']);
    expect(root.textContent).toContain('No records match.');
    // Every control is a select or a button: nothing accepts typed text.
    expect(root.querySelectorAll('input, textarea, [contenteditable]')).toHaveLength(0);
  });

  it('loads the next page with the server cursor', async () => {
    const seen: string[] = [];
    const { root } = await signedIn((url) => {
      if (url.pathname === '/admin/audit') {
        seen.push(url.search);
        return url.searchParams.has('cursor')
          ? { status: 200, body: { items: [auditRecord({ decision_id: 'rebuild_failed', reason_id: 'run_error' })] } }
          : { status: 200, body: { items: [auditRecord()], next_cursor: 'abc_123-XYZ' } };
      }
      return routes(url, undefined);
    });
    root.querySelectorAll<HTMLButtonElement>('nav button')[1]?.click();
    await settle();
    const more = root.querySelector<HTMLButtonElement>('button.button');
    expect(more?.hidden).toBe(false);
    more?.click();
    await settle();
    expect(seen[1]).toBe('?cursor=abc_123-XYZ');
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(2);
    expect(root.querySelector<HTMLButtonElement>('button.button')?.hidden).toBe(true);
  });

  it('returns to the sign-in when the API answers 401', async () => {
    const { root } = await signedIn(() => ({ status: 401 }));
    expect(root.textContent).toContain('Your session ended');
    expect(root.querySelector('button.primary')?.textContent).toBe('Sign in');
    expect(root.querySelector('nav')).toBeNull();
  });

  it('says the account may not read this on 403 and asks to retry on 429 or a server error', async () => {
    expect((await signedIn(() => ({ status: 403 }))).root.textContent).toContain('may not read this');
    expect((await signedIn(() => ({ status: 429 }))).root.textContent).toContain('Too many requests');
    expect((await signedIn(() => ({ status: 500 }))).root.textContent).toContain('could not be read');
  });

  it('signs out through the hosted page', async () => {
    const h = await signedIn(routes);
    [...h.root.querySelectorAll<HTMLButtonElement>('nav button')].find((b) => b.textContent === 'Sign out')?.click();
    expect(h.navigated.at(-1)).toContain('/logout?');
    expect(h.navigated.at(-1)).toContain('logout_uri=');
  });
});

describe('text is text', () => {
  it('rejects an answer whose ids are not in the closed lists, and shows no element made from it', async () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const { root } = await signedIn((url) =>
      url.pathname === '/admin/audit' ? { status: 200, body: { items: [auditRecord({ reason_id: hostile })] } } : routes(url, undefined),
    );
    root.querySelectorAll<HTMLButtonElement>('nav button')[1]?.click();
    await settle();
    expect(root.querySelector('img')).toBeNull();
    expect(root.innerHTML).not.toContain('<img');
    expect(root.textContent).toContain('could not be read');
  });

  it('shows a markup-looking subject id as plain text if it ever got through (render only)', async () => {
    const { renderRecord } = await import('../src/views/audit.ts');
    const card = renderRecord({
      audit_id: ULID, at: '2026-12-09T03:14:00Z', actor: 'job', process_id: 'nightly_rebuild', subject_kind: 'run',
      subject_id: '<script>alert(1)</script>', mode: 'decided', decision_id: 'rebuild_completed', reason_id: 'none', version: '<b>v</b>',
    });
    expect(card.querySelector('script, b')).toBeNull();
    expect(card.textContent).toContain('<script>alert(1)</script>');
    expect(card.textContent).toContain('<b>v</b>');
  });
});
