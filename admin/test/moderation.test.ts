import { beforeEach, describe, expect, it } from 'vitest';
import { parseAuditPage, parseDryRun, parseModeratedBeanPage } from '../src/api.ts';
import { DECISION_REASONS } from '../src/views/moderation.ts';
import { idsOf, setLanguage } from '../src/labels.ts';
import { auditRecord, openView, settle, signedIn } from './helpers.ts';
import type { Handler } from './helpers.ts';

const CONF = '01HZX3K9Q7M2N4P5R6S8T0V1WX';
const DONE = '01HZX3K9Q7M2N4P5R6S8T0V1WY';
const A1 = '01HZX3K9Q7M2N4P5R6S8T0V1A1';
const A2 = '01HZX3K9Q7M2N4P5R6S8T0V1A2';
const A3 = '01HZX3K9Q7M2N4P5R6S8T0V1A3';
const BEAN = '01HZX3K9Q7M2N4P5R6S8T0V1B1';
const BEAN2 = '01HZX3K9Q7M2N4P5R6S8T0V1B2';

const hide = auditRecord({ audit_id: A1, actor: 'rule', process_id: 'bean_rules_validation', subject_kind: 'bean', subject_id: BEAN, mode: 'proposed', decision_id: 'suggest_hide', reason_id: 'duplicate_barcode', version: 'rules.v1', counts: undefined });
const link = auditRecord({ audit_id: A2, actor: 'rule', process_id: 'brand_roaster_matching', subject_kind: 'brand', subject_id: BEAN2, mode: 'proposed', decision_id: 'suggest_roaster_link', reason_id: 'exact_name_match', version: 'rules.v2', counts: undefined });
const verify = auditRecord({ audit_id: A3, actor: 'rule', process_id: 'bean_rules_validation', subject_kind: 'bean', subject_id: BEAN2, mode: 'proposed', decision_id: 'suggest_verify', reason_id: 'none', version: 'rules.v1', counts: undefined });

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

interface Server {
  handler: Handler;
  posts: { path: string; body: unknown }[];
  reads: string[];
}
interface Options {
  dry?: { status: number; body?: unknown };
  apply?: { status: number; body?: unknown };
  proposals?: unknown;
  audit?: unknown;
  beans?: unknown;
}
const DRY = { confirmation_id: CONF, expires_at: '2026-12-09T12:10:00Z', effect: { items_affected: 1, from_state: 'visible', to_state: 'hidden' } };

function server(options: Options = {}): Server {
  const out: Server = { posts: [], reads: [], handler: () => ({ status: 404 }) };
  out.handler = (url, init) => {
    if (init?.method === 'POST') {
      out.posts.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
      if (url.pathname.endsWith('/dry_run')) return options.dry ?? { status: 200, body: DRY };
      return options.apply ?? { status: 200, body: { audit_id: DONE } };
    }
    out.reads.push(url.pathname + url.search);
    if (url.pathname === '/admin/proposals') return { status: 200, body: options.proposals ?? { items: [hide, link, verify] } };
    if (url.pathname === '/admin/audit') return { status: 200, body: options.audit ?? { items: [hide, link] } };
    if (url.pathname === '/admin/moderated_beans') {
      return { status: 200, body: options.beans ?? { items: [{ bean_id: BEAN, state: 'hidden', audit_id: A1, since: '2026-12-08T10:00:00Z' }] } };
    }
    return { status: 404 };
  };
  return out;
}
async function open(s: Server, view: string): ReturnType<typeof signedIn> {
  const harness = await signedIn(s.handler);
  await openView(harness.root, view);
  await settle();
  return harness;
}
const click = async (root: ParentNode, selector: string, text?: string): Promise<void> => {
  const nodes = [...root.querySelectorAll<HTMLButtonElement>(selector)];
  (text === undefined ? nodes[0] : nodes.find((b) => b.textContent === text))?.click();
  await settle();
};

describe('parsers', () => {
  it('reject unknown properties, bad ids and bad states', () => {
    const bean = { bean_id: BEAN, state: 'hidden', audit_id: A1, since: '2026-12-08T10:00:00Z' };
    expect(parseModeratedBeanPage({ items: [bean] })?.items).toHaveLength(1);
    expect(parseModeratedBeanPage({ items: [{ ...bean, extra: 1 }] })).toBeUndefined();
    expect(parseModeratedBeanPage({ items: [{ ...bean, state: 'deleted' }] })).toBeUndefined();
    expect(parseModeratedBeanPage({ items: [{ ...bean, bean_id: 'x' }] })).toBeUndefined();
    expect(parseModeratedBeanPage({ items: [bean], extra: 1 })).toBeUndefined();
    expect(parseModeratedBeanPage({ items: [bean], next_cursor: 'a b' })).toBeUndefined();
    expect(parseModeratedBeanPage({ items: Array.from({ length: 101 }, () => bean) })).toBeUndefined();
    expect(parseAuditPage({ items: [{ ...hide, extra: 'x' }] })).toBeUndefined();
    expect(parseAuditPage({ items: [{ ...hide, overrides: 'nope' }] })).toBeUndefined();
    expect(parseAuditPage({ items: [{ ...hide, overrides: A2 }] })?.items[0]?.overrides).toBe(A2);
  });
  it('keeps the bean states of a dry run and refuses an id outside the list', () => {
    expect(parseDryRun(DRY)?.effect).toEqual({ items_affected: 1, from_state: 'visible', to_state: 'hidden' });
    expect(parseDryRun({ ...DRY, effect: { items_affected: 1, to_state: 'gone' } })).toBeUndefined();
  });
  it('the reasons offered are ids of the closed list', () => {
    for (const id of DECISION_REASONS) expect(idsOf('reasons')).toContain(id);
  });
});

describe('the proposals view', () => {
  it('shows one card per proposal with kind, reason id, rule version and ids; no typed control', async () => {
    const s = server();
    const { root } = await open(s, 'Proposals');
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('Proposals');
    const cards = root.querySelectorAll('ul.cards > li');
    expect(cards).toHaveLength(3);
    expect(cards[0]?.querySelector('h3')?.textContent).toBe('Suggest hide');
    expect(cards[0]?.textContent).toContain('ReasonDuplicate barcode');
    expect(cards[0]?.textContent).toContain('Rule versionrules.v1');
    expect(cards[0]?.textContent).toContain(`Bean ${BEAN}`);
    expect(s.reads.filter((r) => r.startsWith('/admin/proposals'))).toEqual(['/admin/proposals']);
    expect(root.querySelectorAll('input, textarea')).toHaveLength(0);
  });

  it('a brand-link proposal has no Approve button, only Reject', async () => {
    const { root } = await open(server(), 'Proposals');
    const text = (li: Element | undefined): string[] => [...(li?.querySelectorAll('button') ?? [])].map((b) => b.textContent ?? '');
    const cards = root.querySelectorAll('ul.cards > li');
    expect(text(cards[1])).toEqual(['Reject']);
    expect(text(cards[0])).toContain('Approve');
    expect(cards[1]?.textContent).toContain('brand register');
  });

  it('approves through dry run, dialog and the confirmation id', async () => {
    const s = server();
    const { root } = await open(s, 'Proposals');
    await click(root, `li[data-audit="${A1}"] button`, 'Approve');
    expect(s.posts).toEqual([{ path: '/admin/proposal_decisions/dry_run', body: { proposal_id: A1, confirm: true, reason_id: 'owner_decision' } }]);
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('Bean state: Visible to Hidden');
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('rule version rules.v1');
    await click(root, '.dialog button', 'Confirm');
    expect(s.posts[1]).toEqual({ path: '/admin/proposal_decisions', body: { proposal_id: A1, confirm: true, reason_id: 'owner_decision', confirmation_id: CONF } });
    expect(root.querySelector('.dialog')?.textContent).toContain('Done');
    const reads = s.reads.length;
    await click(root, '.dialog button', 'Close');
    expect(s.reads.length).toBeGreaterThan(reads);
  });

  it('rejects with the chosen reason', async () => {
    const s = server();
    const { root } = await open(s, 'Proposals');
    const select = root.querySelector<HTMLSelectElement>(`li[data-audit="${A1}"] select`);
    if (select !== null) select.value = 'false_positive';
    await click(root, `li[data-audit="${A1}"] button`, 'Reject');
    expect(s.posts[0]?.body).toEqual({ proposal_id: A1, confirm: false, reason_id: 'false_positive' });
  });

  it('Cancel sends no write', async () => {
    const s = server();
    const { root } = await open(s, 'Proposals');
    await click(root, `li[data-audit="${A1}"] button`, 'Approve');
    await click(root, '.dialog button', 'Cancel');
    expect(s.posts.map((p) => p.path)).toEqual(['/admin/proposal_decisions/dry_run']);
  });

  it('shows 409 and 400 in plain words, and a 400 on the dry run sends no write', async () => {
    const conflict = server({ apply: { status: 409 } });
    const first = await open(conflict, 'Proposals');
    await click(first.root, `li[data-audit="${A3}"] button`, 'Approve');
    await click(first.root, '.dialog button', 'Confirm');
    expect(first.root.querySelector('.dialog [role="alert"]')?.textContent).toContain('already used');

    const bad = server({ dry: { status: 400 } });
    const second = await open(bad, 'Proposals');
    await click(second.root, `li[data-audit="${A3}"] button`, 'Approve');
    expect(second.root.querySelector('.dialog [role="alert"]')?.textContent).toContain('refused');
    expect(bad.posts.map((p) => p.path)).toEqual(['/admin/proposal_decisions/dry_run']);
  });

  it('sets a bean state from the card of a bean proposal, but not from a brand proposal', async () => {
    const s = server();
    const { root } = await open(s, 'Proposals');
    expect(root.querySelectorAll(`li[data-audit="${A2}"] details`)).toHaveLength(0);
    await click(root, `li[data-audit="${A1}"] .kinds button`, 'Block bean');
    expect(s.posts[0]).toEqual({ path: '/admin/bean_states/dry_run', body: { bean_id: BEAN, state: 'blocked', reason_id: 'owner_decision' } });
    await click(root, '.dialog button', 'Confirm');
    expect(s.posts[1]).toEqual({ path: '/admin/bean_states', body: { bean_id: BEAN, state: 'blocked', reason_id: 'owner_decision', confirmation_id: CONF } });
  });

  it('pages with the cursor and says when there is nothing', async () => {
    let calls = 0;
    const s = server();
    const inner = s.handler;
    s.handler = (url, init) => {
      if (url.pathname === '/admin/proposals') {
        calls++;
        s.reads.push(url.pathname + url.search);
        return { status: 200, body: calls === 1 ? { items: [hide], next_cursor: 'abc_1' } : { items: [verify] } };
      }
      return inner(url, init);
    };
    const { root } = await open(s, 'Proposals');
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(1);
    await click(root, 'button', 'Load more');
    expect(s.reads).toContain('/admin/proposals?cursor=abc_1');
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(2);

    const empty = await open(server({ proposals: { items: [] } }), 'Proposals');
    expect(empty.root.querySelector('p[role="status"]')?.textContent).toBe('No open proposals.');
  });

  it('shows an unreadable answer as an alert', async () => {
    const { root } = await open(server({ proposals: { items: [{ ...hide, mode: 'nope' }] } }), 'Proposals');
    expect(root.querySelector('p[role="alert"]')?.textContent).toContain('could not be read');
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(0);
  });

  it('never injects server text as markup', async () => {
    // The parser refuses an id that is not in the closed list, so markup never reaches the card.
    const { root } = await open(server({ proposals: { items: [{ ...hide, decision_id: '<img src=x onerror=alert(1)>' }] } }), 'Proposals');
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelectorAll('ul.cards > li')).toHaveLength(0);
    // Ids are set as text nodes: a subject id with markup characters is refused by its pattern too.
    const second = await open(server({ proposals: { items: [{ ...hide, subject_id: '<b>x</b>' }] } }), 'Proposals');
    expect(second.root.querySelector('b')).toBeNull();
  });
});

describe('the decisions view', () => {
  it('lists automated decisions with reason id, version and Override; asks for the rule actor first', async () => {
    const s = server();
    const { root } = await open(s, 'Decisions');
    expect(s.reads.filter((r) => r.startsWith('/admin/audit'))).toEqual(['/admin/audit?actor=rule']);
    const cards = root.querySelectorAll('ul.cards > li');
    expect(cards).toHaveLength(2);
    expect(cards[0]?.textContent).toContain('Rule versionrules.v1');
    expect(cards[0]?.textContent).toContain('ReasonDuplicate barcode');
    expect([...(cards[0]?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual(['Override']);
  });

  it('has no Override on a brand-link decision', async () => {
    const { root } = await open(server(), 'Decisions');
    const second = root.querySelectorAll('ul.cards > li')[1];
    expect(second?.querySelector('button')).toBeNull();
    expect(second?.textContent).toContain('cannot be overridden');
  });

  it('switches the actor with the closed buttons', async () => {
    const s = server();
    const { root } = await open(s, 'Decisions');
    await click(root, '.kinds button', 'Job');
    expect(s.reads.at(-1)).toBe('/admin/audit?actor=job');
    expect(root.querySelector('.kinds button[aria-pressed="true"]')?.textContent).toBe('Job');
  });

  it('overrides through dry run, dialog and the confirmation id', async () => {
    const s = server();
    const { root } = await open(s, 'Decisions');
    await click(root, `li[data-audit="${A1}"] button`, 'Override');
    expect(s.posts).toEqual([{ path: '/admin/overrides/dry_run', body: { overrides: A1, reason_id: 'owner_decision' } }]);
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('rule version rules.v1');
    await click(root, '.dialog button', 'Confirm');
    expect(s.posts[1]).toEqual({ path: '/admin/overrides', body: { overrides: A1, reason_id: 'owner_decision', confirmation_id: CONF } });
  });

  it('Cancel sends nothing; 409 and 400 are shown in plain words', async () => {
    const s = server();
    const a = await open(s, 'Decisions');
    await click(a.root, `li[data-audit="${A1}"] button`, 'Override');
    await click(a.root, '.dialog button', 'Cancel');
    expect(s.posts).toHaveLength(1);

    const conflict = await open(server({ apply: { status: 409 } }), 'Decisions');
    await click(conflict.root, `li[data-audit="${A1}"] button`, 'Override');
    await click(conflict.root, '.dialog button', 'Confirm');
    expect(conflict.root.querySelector('.dialog [role="alert"]')?.textContent).toContain('already used');

    const bad = await open(server({ apply: { status: 400 } }), 'Decisions');
    await click(bad.root, `li[data-audit="${A1}"] button`, 'Override');
    await click(bad.root, '.dialog button', 'Confirm');
    expect(bad.root.querySelector('.dialog [role="alert"]')?.textContent).toContain('refused');
  });

  it('pages with the cursor', async () => {
    const s = server({ audit: { items: [hide], next_cursor: 'c_2' } });
    const { root } = await open(s, 'Decisions');
    await click(root, 'button', 'Load more');
    expect(s.reads.at(-1)).toBe('/admin/audit?actor=rule&cursor=c_2');
  });
});

describe('the moderated beans view', () => {
  it('shows a card per bean with state and since, and the other two states as buttons', async () => {
    const s = server();
    const { root } = await open(s, 'Moderated beans');
    const card = root.querySelector(`li[data-bean="${BEAN}"]`);
    expect(card?.textContent).toContain('StateHidden');
    expect(card?.textContent).toContain('Since2026-12-08 10:00 UTC');
    expect([...(card?.querySelectorAll('.kinds button') ?? [])].map((b) => b.textContent)).toEqual(['Show bean', 'Block bean']);
  });

  it('filters by a state of the closed list and sends only that query', async () => {
    const s = server();
    const { root } = await open(s, 'Moderated beans');
    const select = root.querySelector<HTMLSelectElement>('select[name="state"]');
    expect([...(select?.options ?? [])].map((o) => o.value)).toEqual(['', 'visible', 'hidden', 'blocked']);
    if (select !== null) {
      select.value = 'blocked';
      select.dispatchEvent(new Event('change'));
    }
    await settle();
    expect(s.reads.at(-1)).toBe('/admin/moderated_beans?state=blocked');
  });

  it('shows a bean again through dry run and confirmation, then reloads', async () => {
    const s = server();
    const { root } = await open(s, 'Moderated beans');
    await click(root, `li[data-bean="${BEAN}"] .kinds button`, 'Show bean');
    expect(s.posts[0]).toEqual({ path: '/admin/bean_states/dry_run', body: { bean_id: BEAN, state: 'visible', reason_id: 'owner_decision' } });
    await click(root, '.dialog button', 'Confirm');
    expect(s.posts[1]?.path).toBe('/admin/bean_states');
    const reads = s.reads.length;
    await click(root, '.dialog button', 'Close');
    expect(s.reads.length).toBeGreaterThan(reads);
  });

  it('a 400 (same state as now) and a 409 are shown in plain words; Cancel sends nothing', async () => {
    const bad = server({ dry: { status: 400 } });
    const a = await open(bad, 'Moderated beans');
    await click(a.root, `li[data-bean="${BEAN}"] .kinds button`, 'Block bean');
    expect(a.root.querySelector('.dialog [role="alert"]')?.textContent).toContain('would change nothing');

    const s = server({ apply: { status: 409 } });
    const b = await open(s, 'Moderated beans');
    await click(b.root, `li[data-bean="${BEAN}"] .kinds button`, 'Block bean');
    await click(b.root, '.dialog button', 'Cancel');
    expect(s.posts).toHaveLength(1);
    await click(b.root, `li[data-bean="${BEAN}"] .kinds button`, 'Block bean');
    await click(b.root, '.dialog button', 'Confirm');
    expect(b.root.querySelector('.dialog [role="alert"]')?.textContent).toContain('already used');
  });

  it('pages and says when none are moderated', async () => {
    const s = server({ beans: { items: [{ bean_id: BEAN, state: 'hidden', audit_id: A1, since: '2026-12-08T10:00:00Z' }], next_cursor: 'p_2' } });
    const { root } = await open(s, 'Moderated beans');
    await click(root, 'button', 'Load more');
    expect(s.reads.at(-1)).toBe('/admin/moderated_beans?cursor=p_2');
    const empty = await open(server({ beans: { items: [] } }), 'Moderated beans');
    expect(empty.root.querySelector('p[role="status"]')?.textContent).toBe('No hidden or blocked beans.');
  });
});
