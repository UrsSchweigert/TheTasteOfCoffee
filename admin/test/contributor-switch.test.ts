import { beforeEach, describe, expect, it } from 'vitest';
import { parseContributorPage, parseContributorState } from '../src/api.ts';
import { setLanguage } from '../src/labels.ts';
import { normaliseCode } from '../src/views/contributors.ts';
import { auditRecord, openView, settle, signedIn } from './helpers.ts';
import type { Handler } from './helpers.ts';

const CONF = '01HZX3K9Q7M2N4P5R6S8T0V1WX';
const AUDIT = '01HZX3K9Q7M2N4P5R6S8T0V1WY';
const CODE = '7K3M9P1Q0R';
const ACCOUNT = '11111111-2222-4333-8444-555555555555';

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

interface Options {
  readonly contributor?: boolean;
  readonly list?: { status: number; body?: unknown };
  readonly state?: { status: number; body?: unknown };
  readonly dry?: { status: number; body?: unknown };
  readonly apply?: { status: number; body?: unknown };
}

function server(options: Options = {}): { handler: Handler; posts: { path: string; body: unknown }[] } {
  const posts: { path: string; body: unknown }[] = [];
  let contributor = options.contributor ?? false;
  const handler: Handler = (url, init) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { grant: boolean };
      posts.push({ path: url.pathname, body });
      if (url.pathname === '/admin/contributors/dry_run') return options.dry ?? { status: 200, body: { confirmation_id: CONF, expires_at: '2026-12-09T12:10:00Z', effect: { items_affected: 2 } } };
      if (options.apply !== undefined) return options.apply;
      contributor = body.grant;
      return { status: 200, body: { audit_id: AUDIT } };
    }
    if (url.pathname === '/admin/contributors')
      return options.list ?? { status: 200, body: { items: contributor ? [{ contributor_code: CODE, since: '2026-12-09T10:00:00Z', publication_consent: true, pending: 2 }] : [] } };
    if (url.pathname === `/admin/contributors/${CODE}`)
      return options.state ?? { status: 200, body: { contributor_code: CODE, contributor, publication_consent: contributor, pending: 2, ...(contributor ? { since: '2026-12-09T10:00:00Z' } : {}) } };
    if (url.pathname === '/admin/audit')
      return { status: 200, body: { items: [auditRecord({ actor: 'operator', process_id: 'operator_action', subject_kind: 'user', subject_id: ACCOUNT, decision_id: 'contributor_granted', reason_id: 'owner_decision', counts: undefined })] } };
    return { status: 404 };
  };
  return { handler, posts };
}

async function open(s: { handler: Handler }, title = 'Contributors'): ReturnType<typeof signedIn> {
  const harness = await signedIn(s.handler);
  await openView(harness.root, title);
  await settle();
  return harness;
}
async function enter(root: ParentNode, typed: string): Promise<void> {
  const input = root.querySelector<HTMLInputElement>('input[name="contributor_code"]');
  if (input !== null) input.value = typed;
  input?.form?.dispatchEvent(new Event('submit', { cancelable: true }));
  await settle();
}
const click = async (root: ParentNode, text: string): Promise<void> => {
  [...root.querySelectorAll<HTMLButtonElement>('#view button')].find((b) => b.textContent === text)?.click();
  await settle();
};
const detail = (root: ParentNode): string => root.querySelector('#view .detail')?.textContent ?? '';
const lookups = (calls: readonly { url: string }[]): string[] => calls.map((c) => new URL(c.url).pathname).filter((p) => p.startsWith('/admin/contributors/'));

describe('the contributor code', () => {
  it('is normalised: upper case, I and L to 1, O to 0, no spaces or hyphens', () => {
    expect(normaliseCode(' 7k3m9-p1q0r ')).toBe(CODE);
    expect(normaliseCode('7K3M9PIQOR')).toBe(CODE);
    expect(normaliseCode('7k3m9 plqor')).toBe(CODE);
    expect(normaliseCode('7K3M9–P1Q0R')).toBe(CODE);
  });

  it('refuses anything that is not the pattern', () => {
    for (const bad of ['', '7K3M9P1Q0', '7K3M9P1Q0RA', '7K3M9P1Q0U', '7K3M9P1Q0!', '../../audit', '7K3M9_P1Q0R']) expect(normaliseCode(bad)).toBeUndefined();
  });

  it('is never sent when the page refuses it, and is sent normalised otherwise', async () => {
    const { root, calls } = await open(server());
    await enter(root, 'not a code');
    expect(detail(root)).toContain('This is not a contributor code.');
    expect(lookups(calls)).toEqual([]);
    await enter(root, '7k3m9-plqor');
    expect(lookups(calls)).toEqual([`/admin/contributors/${CODE}`]);
    expect(root.querySelector<HTMLInputElement>('input[name="contributor_code"]')?.value).toBe(CODE);
  });
});

describe('the contributor view', () => {
  it('has the code as its one typed input and shows role, consent and waiting submissions', async () => {
    const { root } = await open(server({ contributor: true }));
    expect(root.querySelectorAll('#view input, #view textarea')).toHaveLength(1);
    expect(root.querySelector('#view ul.cards li')?.textContent).toContain(CODE);
    await click(root, 'Open');
    expect(detail(root)).toContain('ContributorYes');
    expect(detail(root)).toContain('Agreed to publicationYes');
    expect(detail(root)).toContain('Submissions waiting for review2');
    expect(detail(root)).toContain('Contributor since2026-12-09 10:00 UTC');
    expect(root.querySelector('#view')?.textContent).not.toContain(ACCOUNT);
  });

  it('gives the role: dry run, dialog, confirm with the confirmation id, then reloads', async () => {
    const s = server();
    const { root } = await open(s);
    await enter(root, CODE);
    expect(detail(root)).toContain('ContributorNo');
    await click(root, 'Give the role');
    const change = { contributor_code: CODE, grant: true, reason_id: 'owner_decision' };
    expect(s.posts).toEqual([{ path: '/admin/contributors/dry_run', body: change }]);
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('Submissions waiting for review: 2');
    await click(root, 'Confirm');
    expect(s.posts[1]).toEqual({ path: '/admin/contributors', body: { ...change, confirmation_id: CONF } });
    await click(root, 'Close');
    expect(detail(root)).toContain('ContributorYes');
    expect(root.querySelector('#view ul.cards li')?.textContent).toContain(CODE);
  });

  it('takes the role back with the chosen reason', async () => {
    const s = server({ contributor: true });
    const { root } = await open(s);
    await enter(root, CODE);
    const reason = root.querySelector<HTMLSelectElement>('#view .detail select');
    if (reason !== null) reason.value = 'confirmed_abuse';
    await click(root, 'Take back the role');
    await click(root, 'Confirm');
    expect(s.posts[1]?.body).toEqual({ contributor_code: CODE, grant: false, reason_id: 'confirmed_abuse', confirmation_id: CONF });
  });

  it('sends only the dry run when cancelled', async () => {
    const s = server();
    const { root } = await open(s);
    await enter(root, CODE);
    await click(root, 'Give the role');
    await click(root, 'Cancel');
    expect(s.posts).toHaveLength(1);
  });

  it('says a refused dry run and a refused write in plain words', async () => {
    const refused = await open(server({ dry: { status: 400 } }));
    await enter(refused.root, CODE);
    await click(refused.root, 'Give the role');
    expect(refused.root.querySelector('[role="dialog"]')?.textContent).toContain('Nothing would change.');
    window.sessionStorage.clear();
    const stale = await open(server({ apply: { status: 409 } }));
    await enter(stale.root, CODE);
    await click(stale.root, 'Give the role');
    await click(stale.root, 'Confirm');
    expect(stale.root.querySelector('[role="dialog"]')?.textContent).toContain('This check is no longer valid.');
  });

  it('says that no account has an unknown code', async () => {
    const { root } = await open(server({ state: { status: 404 } }));
    await enter(root, CODE);
    expect(detail(root)).toBe('No account has this code.');
  });

  it('fails politely where the server has no contributor routes yet', async () => {
    const { root } = await open(server({ list: { status: 404 }, state: { status: 404 } }));
    expect(root.querySelector('#view')?.textContent).toContain('This server does not offer contributors yet.');
    await enter(root, CODE);
    expect(detail(root)).toContain('This server does not offer contributors yet.');
    expect(root.querySelectorAll('#view .detail button')).toHaveLength(0);
  });

  it('speaks German with du', async () => {
    setLanguage('de');
    const { root } = await open(server({ list: { status: 404 } }), 'Mitwirkende');
    expect(root.querySelector('#view h2')?.textContent).toBe('Mitwirkende');
    expect(root.querySelector('#view')?.textContent).toContain('Versuche es nach dem nächsten Update');
  });

  it('shows the role change in the audit log view', async () => {
    const { root } = await open(server(), 'Audit');
    expect(root.querySelector('#view')?.textContent).toContain('Contributor granted');
  });
});

describe('the contributor answers', () => {
  it('are refused with an unknown property or a bad code', () => {
    const state = { contributor_code: CODE, contributor: false, publication_consent: false, pending: 0 };
    expect(parseContributorState(state)).toEqual(state);
    expect(parseContributorState({ ...state, sub: ACCOUNT })).toBeUndefined();
    expect(parseContributorState({ ...state, contributor_code: 'abc' })).toBeUndefined();
    expect(parseContributorPage({ items: [{ ...state, since: '2026-12-09T10:00:00Z' }] })).toBeUndefined();
  });
});
