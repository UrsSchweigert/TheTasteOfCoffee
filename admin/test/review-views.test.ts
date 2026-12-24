// M4-T40d: the feedback list and the catalogue review views (brands, roasters, contributions,
// unverified beans), from fixed responses. Read only: no write is sent and nothing can be typed.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  parseBrandPage, parseCoachRatingPage, parseContributionPage, parseFeedbackPage, parseRoasterCountryPage, parseRoasterPage, parseUnverifiedBeanPage,
} from '../src/api.ts';
import { setLanguage } from '../src/labels.ts';
import { openView, settle, signedIn } from './helpers.ts';
import type { Handler } from './helpers.ts';

const R1 = '01HZX3K9Q7M2N4P5R6S8T0V1R1';
const R2 = '01HZX3K9Q7M2N4P5R6S8T0V1R2';
const C1 = '01HZX3K9Q7M2N4P5R6S8T0V1C1';
const C2 = '01HZX3K9Q7M2N4P5R6S8T0V1C2';
const B1 = '01HZX3K9Q7M2N4P5R6S8T0V1B1';
const B2 = '01HZX3K9Q7M2N4P5R6S8T0V1B2';
const P1 = '01HZX3K9Q7M2N4P5R6S8T0V1P1';
const BRAND = '01HZX3K9Q7M2N4P5R6S8T0V1D1';
const MARKUP = '<img src=x onerror=alert(1)><b>hi</b>';

beforeEach(() => {
  setLanguage('en');
  window.sessionStorage.clear();
});

const roaster = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  roaster_id: id,
  name: 'Roast & Co',
  city: 'Bern',
  country_id: C1,
  country_code: 'ch',
  coffeedb_url: 'https://coffeedb.pro/roasters/roast-and-co',
  ...extra,
});
const feedback = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  topic: 'wish',
  satisfaction: 4,
  app_version: '1.4.2',
  at: '2026-12-09T10:00:00Z',
  message: 'More origins please',
  ...extra,
});
const brand = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  brand_id: BRAND,
  brand: 'Some Brand',
  bean_count: 7,
  link: { roaster_id: R1, roaster: roaster(R1) },
  proposals: [{ proposal_id: P1, roaster_id: R2, reason_id: 'exact_name_match', roaster: roaster(R2, { name: 'Other Roast' }) }],
  ...extra,
});
const contribution = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  contribution_id: B1,
  state: 'pending',
  created_at: '2026-12-08T08:00:00Z',
  contributor_code: '0123456789',
  barcode: '4006381333931',
  name: 'Morning Blend',
  maker: 'Small Roastery',
  vocabulary_version: 7,
  attributes: { process: 'washed', roast_level: 'medium', origin: 'ethiopia' },
  photo_ids: [B2],
  ...extra,
});
const unverified = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  bean_id: B2,
  created_at: '2026-12-07T08:00:00Z',
  vocabulary_version: 7,
  barcode: '4006381333931',
  picked_attributes: { roast_level: 'dark' },
  open_food_facts_match: true,
  open_food_facts: { name: 'Espresso 500 g', brand: 'Shop Brand' },
  label_photo_ids: [B1, B2],
  ...extra,
});

describe('parsers refuse what the contract does not have', () => {
  it('feedback', () => {
    expect(parseFeedbackPage({ items: [feedback()] })?.items).toHaveLength(1);
    expect(parseFeedbackPage({ items: [feedback({ satisfaction: undefined })] })?.items[0]?.satisfaction).toBeUndefined();
    expect(parseFeedbackPage({ items: [feedback({ user_id: 'x' })] })).toBeUndefined();
    expect(parseFeedbackPage({ items: [feedback({ topic: 'rant' })] })).toBeUndefined();
    expect(parseFeedbackPage({ items: [feedback({ satisfaction: 6 })] })).toBeUndefined();
    expect(parseFeedbackPage({ items: [feedback({ satisfaction: 2.5 })] })).toBeUndefined();
    expect(parseFeedbackPage({ items: [feedback({ app_version: '1.4.2.9' })] })).toBeUndefined();
    expect(parseFeedbackPage({ items: [feedback({ at: 'yesterday' })] })).toBeUndefined();
    expect(parseFeedbackPage({ items: [feedback({ message: '' })] })).toBeUndefined();
    expect(parseFeedbackPage({ items: [feedback({ message: 'x'.repeat(1001) })] })).toBeUndefined();
    expect(parseFeedbackPage({ items: [feedback({ message: 'x'.repeat(1000) })] })?.items).toHaveLength(1);
    expect(parseFeedbackPage({ items: [], extra: 1 })).toBeUndefined();
    expect(parseFeedbackPage({ items: [], next_cursor: 'a b' })).toBeUndefined();
    expect(parseFeedbackPage({ items: Array.from({ length: 101 }, () => feedback()) })).toBeUndefined();
    expect(parseFeedbackPage({ items: [], next_cursor: 'abc_-1' })?.next_cursor).toBe('abc_-1');
  });

  it('brands and roasters', () => {
    expect(parseBrandPage({ items: [brand()] })?.items).toHaveLength(1);
    expect(parseBrandPage({ items: [brand({ link: undefined, proposals: [] })] })?.items[0]?.link).toBeUndefined();
    expect(parseBrandPage({ items: [brand({ extra: 1 })] })).toBeUndefined();
    expect(parseBrandPage({ items: [brand({ brand: '' })] })).toBeUndefined();
    expect(parseBrandPage({ items: [brand({ brand: 'x'.repeat(201) })] })).toBeUndefined();
    expect(parseBrandPage({ items: [brand({ bean_count: -1 })] })).toBeUndefined();
    expect(parseBrandPage({ items: [brand({ brand_id: 'nope' })] })).toBeUndefined();
    expect(parseBrandPage({ items: [brand({ proposals: undefined })] })).toBeUndefined();
    expect(parseBrandPage({ items: [brand({ proposals: Array.from({ length: 11 }, () => ({ proposal_id: P1, roaster_id: R2, reason_id: 'exact_name_match' })) })] })).toBeUndefined();
    expect(parseBrandPage({ items: [brand({ proposals: [{ proposal_id: P1, roaster_id: R2, reason_id: 'made_up' }] })] })).toBeUndefined();
    expect(parseBrandPage({ items: [brand({ link: { roaster_id: R1, extra: 1 } })] })).toBeUndefined();
    expect(parseRoasterPage({ items: [roaster(R1)] })?.items).toHaveLength(1);
    expect(parseRoasterPage({ items: [roaster(R1, { city: undefined, country_id: undefined, country_code: undefined })] })?.items).toHaveLength(1);
    expect(parseRoasterPage({ items: [roaster(R1, { country_code: undefined })] })).toBeUndefined();
    expect(parseRoasterPage({ items: [roaster(R1, { country_id: undefined })] })).toBeUndefined();
    expect(parseRoasterPage({ items: [roaster(R1, { country_code: 'CHE' })] })).toBeUndefined();
    expect(parseRoasterPage({ items: [roaster(R1, { coffeedb_url: 'https://evil.example/roasters/x' })] })).toBeUndefined();
    expect(parseRoasterPage({ items: [roaster(R1, { coffeedb_url: 'http://coffeedb.pro/roasters/x' })] })).toBeUndefined();
    expect(parseRoasterPage({ items: [roaster(R1, { name: 'x'.repeat(121) })] })).toBeUndefined();
    expect(parseRoasterPage({ items: [roaster(R1, { city: 'x'.repeat(101) })] })).toBeUndefined();
    expect(parseRoasterPage({ items: [roaster(R1, { other: 1 })] })).toBeUndefined();
  });

  it('roaster countries', () => {
    const country = { country_id: C1, country_code: 'ch', roaster_count: 3 };
    expect(parseRoasterCountryPage({ items: [country] })?.items).toHaveLength(1);
    expect(parseRoasterCountryPage({ items: [{ ...country, roaster_count: 0 }] })).toBeUndefined();
    expect(parseRoasterCountryPage({ items: [{ ...country, country_code: 'Swiss' }] })).toBeUndefined();
    expect(parseRoasterCountryPage({ items: [{ ...country, name: 'Switzerland' }] })).toBeUndefined();
  });

  it('contributions and unverified beans', () => {
    expect(parseContributionPage({ items: [contribution()] })?.items).toHaveLength(1);
    expect(parseContributionPage({ items: [contribution({ account_id: 'x' })] })).toBeUndefined();
    expect(parseContributionPage({ items: [contribution({ state: 'archived' })] })).toBeUndefined();
    expect(parseContributionPage({ items: [contribution({ contributor_code: 'abc' })] })).toBeUndefined();
    expect(parseContributionPage({ items: [contribution({ barcode: '12345' })] })).toBeUndefined();
    expect(parseContributionPage({ items: [contribution({ name: 'x'.repeat(81) })] })).toBeUndefined();
    expect(parseContributionPage({ items: [contribution({ maker: 'x'.repeat(61) })] })).toBeUndefined();
    expect(parseContributionPage({ items: [contribution({ vocabulary_version: 8 })] })).toBeUndefined();
    expect(parseContributionPage({ items: [contribution({ attributes: { process: 'fried' } })] })).toBeUndefined();
    expect(parseContributionPage({ items: [contribution({ attributes: { colour: 'red' } })] })).toBeUndefined();
    expect(parseContributionPage({ items: [contribution({ photo_ids: [B1, B1, B1, B1] })] })).toBeUndefined();
    expect(parseContributionPage({ items: [contribution({ photo_ids: ['x'] })] })).toBeUndefined();
    expect(parseUnverifiedBeanPage({ items: [unverified()] })?.items).toHaveLength(1);
    expect(parseUnverifiedBeanPage({ items: [unverified({ open_food_facts: undefined })] })?.items[0]?.open_food_facts).toBeUndefined();
    expect(parseUnverifiedBeanPage({ items: [unverified({ open_food_facts_match: 'yes' })] })).toBeUndefined();
    expect(parseUnverifiedBeanPage({ items: [unverified({ open_food_facts: { name: 'n', url: 'u' } })] })).toBeUndefined();
    expect(parseUnverifiedBeanPage({ items: [unverified({ open_food_facts: { name: 'x'.repeat(151) } })] })).toBeUndefined();
    expect(parseUnverifiedBeanPage({ items: [unverified({ label_photo_ids: Array.from({ length: 31 }, () => B1) })] })).toBeUndefined();
    expect(parseUnverifiedBeanPage({ items: [unverified({ users: [] })] })).toBeUndefined();
  });
});

interface Server {
  readonly handler: Handler;
  readonly reads: string[];
  readonly methods: (string | undefined)[];
}
type Answers = Record<string, { status: number; body?: unknown } | ((url: URL) => { status: number; body?: unknown })>;
function server(answers: Answers): Server {
  const out: Server = { reads: [], methods: [], handler: () => ({ status: 404 }) };
  const handler: Handler = (url, init) => {
    out.reads.push(url.pathname + url.search);
    out.methods.push(init?.method);
    const answer = answers[url.pathname];
    if (answer === undefined) return { status: 404 };
    return typeof answer === 'function' ? answer(url) : answer;
  };
  return Object.assign(out, { handler });
}
async function open(s: Server, view: string): ReturnType<typeof signedIn> {
  const harness = await signedIn(s.handler);
  await openView(harness.root, view);
  return harness;
}
const ok = (body: unknown): { status: number; body: unknown } => ({ status: 200, body });
const titleOf = (root: ParentNode): string | null | undefined => root.querySelector('#view h2')?.textContent;
const moreButton = (root: ParentNode): HTMLButtonElement | undefined => [...root.querySelectorAll<HTMLButtonElement>('#view button')].find((b) => b.textContent === 'Load more');

describe('the feedback list', () => {
  it('shows a message that contains markup as plain text and creates no element from it', async () => {
    const s = server({ '/admin/feedback': ok({ items: [feedback({ message: MARKUP })] }) });
    const { root } = await open(s, 'Feedback');
    expect(titleOf(root)).toBe('Feedback');
    const message = root.querySelector('.feedback-message');
    expect(message?.textContent).toBe(MARKUP);
    expect(message?.children).toHaveLength(0);
    expect(root.querySelector('#view img')).toBeNull();
    expect(root.querySelector('#view b')).toBeNull();
    expect(root.querySelector('#view [onerror]')).toBeNull();
    expect(root.querySelector('#view .card')?.innerHTML).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('shows topic, satisfaction, version and time, and never a sender, a link or a typed control', async () => {
    const s = server({ '/admin/feedback': ok({ items: [feedback(), feedback({ satisfaction: undefined, topic: 'problem', message: 'Crash' })] }) });
    const { root } = await open(s, 'Feedback');
    const cards = root.querySelectorAll('#view .card');
    expect(cards).toHaveLength(2);
    expect(cards[0]?.textContent).toContain('Wish');
    expect(cards[0]?.textContent).toContain('4 of 5');
    expect(cards[0]?.textContent).toContain('1.4.2');
    expect(cards[0]?.textContent).toContain('2026-12-09 10:00 UTC');
    expect(cards[1]?.textContent).not.toContain('Satisfaction');
    expect(root.querySelector('#view a')).toBeNull();
    expect(root.querySelector('#view input, #view textarea, #view select')).toBeNull();
    expect(s.methods.every((m) => m === 'GET')).toBe(true);
  });

  it('pages with the server cursor', async () => {
    const s = server({
      '/admin/feedback': (url) =>
        url.searchParams.get('cursor') === 'next1'
          ? ok({ items: [feedback({ message: 'Second page' })] })
          : ok({ items: [feedback({ message: 'First page' })], next_cursor: 'next1' }),
    });
    const { root } = await open(s, 'Feedback');
    expect(root.querySelectorAll('#view .card')).toHaveLength(1);
    moreButton(root)?.click();
    await settle();
    expect(root.querySelectorAll('#view .card')).toHaveLength(2);
    expect(moreButton(root)?.hidden).toBe(true);
    expect(s.reads).toContain('/admin/feedback?cursor=next1');
  });

  it('says so when empty, when the answer is not as the contract has it, and when forbidden', async () => {
    const empty = await open(server({ '/admin/feedback': ok({ items: [] }) }), 'Feedback');
    expect(empty.root.querySelector('#view [role="status"]')?.textContent).toBe('No feedback yet.');
    const bad = await open(server({ '/admin/feedback': ok({ items: [feedback({ sender: 'x' })] }) }), 'Feedback');
    expect(bad.root.querySelector('#view [role="alert"]')?.textContent).toContain('could not be read');
    expect(bad.root.querySelectorAll('#view .card')).toHaveLength(0);
    const forbidden = await open(server({ '/admin/feedback': { status: 403 } }), 'Feedback');
    expect(forbidden.root.querySelector('#view [role="alert"]')?.textContent).toContain('may not read');
  });

  it('a 401 ends the session', async () => {
    const { root } = await open(server({ '/admin/feedback': { status: 401 } }), 'Feedback');
    expect(root.textContent).toContain('Your session ended.');
  });
});

describe('brands', () => {
  it('shows the brand, its linked roaster, the credit and the open proposal, as text', async () => {
    const s = server({ '/admin/brands': ok({ items: [brand({ brand: MARKUP }), brand({ brand_id: R2, link: undefined, proposals: [] })] }) });
    const { root } = await open(s, 'Brands');
    expect(titleOf(root)).toBe('Brands');
    const cards = root.querySelectorAll('#view .card');
    expect(cards).toHaveLength(2);
    expect(cards[0]?.querySelector('h3')?.textContent).toBe(MARKUP);
    expect(root.querySelector('#view img')).toBeNull();
    expect(cards[0]?.textContent).toContain('Roast & Co');
    expect(cards[0]?.textContent).toContain('Open proposal: Exact name match');
    expect(cards[0]?.textContent).toContain('Other Roast');
    expect(cards[0]?.textContent).toContain('Beans7');
    expect(cards[1]?.textContent).toContain('No roaster linked.');
    const link = cards[0]?.querySelector('a');
    expect(link?.textContent).toBe('Data by coffeeDB');
    expect(link?.getAttribute('href')).toBe('https://coffeedb.pro/roasters/roast-and-co');
    expect(link?.getAttribute('rel')).toContain('noopener');
    expect(root.querySelector('#view input, #view textarea')).toBeNull();
    expect(root.querySelector('#view .card button')).toBeNull();
    expect(s.methods.every((m) => m === 'GET')).toBe(true);
  });

  it('says when a linked roaster is no longer imported, pages, and handles empty, error and 401', async () => {
    const gone = server({ '/admin/brands': (url) => (url.searchParams.has('cursor') ? ok({ items: [brand({ brand_id: R2 })] }) : ok({ items: [brand({ link: { roaster_id: R1 }, proposals: [] })], next_cursor: 'c2' })) });
    const { root } = await open(gone, 'Brands');
    expect(root.querySelector('#view .card')?.textContent).toContain('no longer imported');
    moreButton(root)?.click();
    await settle();
    expect(root.querySelectorAll('#view .card')).toHaveLength(2);
    expect((await open(server({ '/admin/brands': ok({ items: [] }) }), 'Brands')).root.querySelector('#view [role="status"]')?.textContent).toBe('No brands yet.');
    expect((await open(server({ '/admin/brands': { status: 500 } }), 'Brands')).root.querySelector('#view [role="alert"]')).not.toBeNull();
    expect((await open(server({ '/admin/brands': { status: 401 } }), 'Brands')).root.textContent).toContain('Your session ended.');
  });
});

describe('roasters', () => {
  const countries = ok({ items: [{ country_id: C1, country_code: 'ch', roaster_count: 3 }, { country_id: C2, country_code: 'de', roaster_count: 12 }] });

  it('shows one card per roaster as text with the credit link, and filters by a country id from the closed list', async () => {
    const s = server({
      '/admin/roaster_countries': countries,
      '/admin/roasters': (url) => (url.searchParams.get('country_id') === C2 ? ok({ items: [roaster(R2, { name: 'Berlin Beans', country_id: C2, country_code: 'de' })] }) : ok({ items: [roaster(R1, { name: MARKUP })] })),
    });
    const { root } = await open(s, 'Roasters');
    expect(root.querySelector('#view .roaster-name')?.textContent).toBe(MARKUP);
    expect(root.querySelector('#view img')).toBeNull();
    expect(root.querySelector('#view .card')?.textContent).toContain('Bern');
    expect(root.querySelector('#view .card a')?.textContent).toBe('Data by coffeeDB');
    const select = root.querySelector<HTMLSelectElement>('#view select[name="country"]');
    expect([...(select?.options ?? [])].map((o) => o.value)).toEqual(['', C1, C2]);
    expect(select?.options[2]?.textContent).toMatch(/Germany \(12\)/);
    expect(root.querySelector('#view input, #view textarea')).toBeNull();
    if (select !== null) {
      select.value = C2;
      select.dispatchEvent(new Event('change'));
    }
    await settle();
    expect(s.reads).toContain(`/admin/roasters?country_id=${C2}`);
    expect(root.querySelectorAll('#view .card')).toHaveLength(1);
    expect(root.querySelector('#view .roaster-name')?.textContent).toBe('Berlin Beans');
    expect(s.methods.every((m) => m === 'GET')).toBe(true);
  });

  it('pages, and handles empty, error and 401 (also on the country list)', async () => {
    const paged = server({
      '/admin/roaster_countries': countries,
      '/admin/roasters': (url) => (url.searchParams.has('cursor') ? ok({ items: [roaster(R2)] }) : ok({ items: [roaster(R1)], next_cursor: 'r2' })),
    });
    const { root } = await open(paged, 'Roasters');
    moreButton(root)?.click();
    await settle();
    expect(root.querySelectorAll('#view .card')).toHaveLength(2);
    expect((await open(server({ '/admin/roaster_countries': countries, '/admin/roasters': ok({ items: [] }) }), 'Roasters')).root.querySelector('#view [role="status"]')?.textContent).toBe('No roasters.');
    expect((await open(server({ '/admin/roaster_countries': countries, '/admin/roasters': { status: 500 } }), 'Roasters')).root.querySelector('#view [role="alert"]')).not.toBeNull();
    expect((await open(server({ '/admin/roaster_countries': countries, '/admin/roasters': { status: 401 } }), 'Roasters')).root.textContent).toContain('Your session ended.');
    expect((await open(server({ '/admin/roaster_countries': { status: 401 }, '/admin/roasters': ok({ items: [] }) }), 'Roasters')).root.textContent).toContain('Your session ended.');
  });

  it('keeps the list when the country list cannot be read, with only the "any" option', async () => {
    const { root } = await open(server({ '/admin/roaster_countries': { status: 500 }, '/admin/roasters': ok({ items: [roaster(R1)] }) }), 'Roasters');
    expect(root.querySelectorAll('#view .card')).toHaveLength(1);
    expect(root.querySelectorAll('#view select[name="country"] option')).toHaveLength(1);
  });
});

describe('contributions', () => {
  it('shows name and maker as text, the contributor by code only, the picks as labels and a closed state filter', async () => {
    const s = server({
      '/admin/contributions': (url) => (url.searchParams.get('state') === 'rejected' ? ok({ items: [contribution({ state: 'rejected', name: 'Old one' })] }) : ok({ items: [contribution({ name: MARKUP, maker: MARKUP })] })),
    });
    const { root } = await open(s, 'Contributions');
    expect(s.reads[s.reads.length - 1]).toBe('/admin/contributions');
    const card = root.querySelector('#view .card');
    expect(card?.querySelector('h3')?.textContent).toBe(MARKUP);
    expect(card?.querySelector('dd')?.textContent).toBe(MARKUP);
    expect(root.querySelector('#view img')).toBeNull();
    expect(card?.textContent).toContain('0123456789');
    expect(card?.textContent).toContain('ProcessWashed');
    expect(card?.textContent).toContain('OriginEthiopia');
    expect(card?.textContent).toContain('Photos1');
    expect(card?.textContent).toContain('2026-12-08 08:00 UTC');
    expect(card?.querySelector('a, button, img')).toBeNull();
    const select = root.querySelector<HTMLSelectElement>('#view select');
    expect([...(select?.options ?? [])].map((o) => o.value)).toEqual(['', 'pending', 'accepted', 'rejected']);
    if (select !== null) {
      select.value = 'rejected';
      select.dispatchEvent(new Event('change'));
    }
    await settle();
    expect(s.reads).toContain('/admin/contributions?state=rejected');
    expect(root.querySelector('#view .card h3')?.textContent).toBe('Old one');
    expect(root.querySelector('#view input, #view textarea')).toBeNull();
    expect(s.methods.every((m) => m === 'GET')).toBe(true);
  });

  it('pages, and handles empty, error and 401', async () => {
    const paged = server({ '/admin/contributions': (url) => (url.searchParams.has('cursor') ? ok({ items: [contribution({ contribution_id: B2 })] }) : ok({ items: [contribution()], next_cursor: 'k2' })) });
    const { root } = await open(paged, 'Contributions');
    moreButton(root)?.click();
    await settle();
    expect(root.querySelectorAll('#view .card')).toHaveLength(2);
    expect((await open(server({ '/admin/contributions': ok({ items: [] }) }), 'Contributions')).root.querySelector('#view [role="status"]')?.textContent).toBe('No submissions in this state.');
    expect((await open(server({ '/admin/contributions': ok({ items: [contribution({ x: 1 })] }) }), 'Contributions')).root.querySelector('#view [role="alert"]')).not.toBeNull();
    expect((await open(server({ '/admin/contributions': { status: 401 } }), 'Contributions')).root.textContent).toContain('Your session ended.');
  });
});

describe('unverified beans', () => {
  it('shows the picks, the match and the Open Food Facts text apart, as text, with photo counts only', async () => {
    const s = server({ '/admin/unverified_beans': ok({ items: [unverified({ open_food_facts: { name: MARKUP, brand: 'Shop Brand' } }), unverified({ bean_id: B1, open_food_facts: undefined, open_food_facts_match: false, barcode: undefined })] }) });
    const { root } = await open(s, 'Unverified beans');
    expect(titleOf(root)).toBe('Unverified beans');
    const cards = root.querySelectorAll('#view .card');
    expect(cards).toHaveLength(2);
    expect(cards[0]?.textContent).toContain('Roast levelDark');
    expect(cards[0]?.textContent).toContain('Label photos2');
    expect(cards[0]?.textContent).toContain('Open Food Facts hit confirmedYes');
    const source = cards[0]?.querySelector('.source');
    expect(source?.querySelector('h4')?.textContent).toBe('Open Food Facts (catalogue text)');
    expect(source?.querySelector('dd')?.textContent).toBe(MARKUP);
    expect(root.querySelector('#view img')).toBeNull();
    expect(cards[1]?.querySelector('.source')).toBeNull();
    expect(cards[1]?.textContent).toContain('Open Food Facts hit confirmedNo');
    expect(root.querySelector('#view a, #view input, #view textarea')).toBeNull();
    expect(s.methods.every((m) => m === 'GET')).toBe(true);
  });

  it('pages, and handles empty, error and 401', async () => {
    const paged = server({ '/admin/unverified_beans': (url) => (url.searchParams.has('cursor') ? ok({ items: [unverified({ bean_id: B1 })] }) : ok({ items: [unverified()], next_cursor: 'u2' })) });
    const { root } = await open(paged, 'Unverified beans');
    moreButton(root)?.click();
    await settle();
    expect(root.querySelectorAll('#view .card')).toHaveLength(2);
    expect((await open(server({ '/admin/unverified_beans': ok({ items: [] }) }), 'Unverified beans')).root.querySelector('#view [role="status"]')?.textContent).toBe('No unverified beans.');
    expect((await open(server({ '/admin/unverified_beans': { status: 500 } }), 'Unverified beans')).root.querySelector('#view [role="alert"]')).not.toBeNull();
    expect((await open(server({ '/admin/unverified_beans': { status: 401 } }), 'Unverified beans')).root.textContent).toContain('Your session ended.');
  });
});

const rating = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  day: '2026-12-24',
  surface: 'brew_guide',
  rating: 'not_helpful',
  method: 'v60',
  model_id: 'eu.anthropic.claude-haiku-4-5',
  reason: 'Too vague',
  ...extra,
});

describe('the coach ratings list', () => {
  it('parses only what the contract has', () => {
    expect(parseCoachRatingPage({ items: [rating(), rating({ method: undefined, reason: undefined, rating: 'helpful', surface: 'shop' })] })?.items).toHaveLength(2);
    expect(parseCoachRatingPage({ items: [rating({ reason: 'x'.repeat(300) })] })?.items).toHaveLength(1);
    for (const bad of [{ user_id: 'x' }, { day: '2026-12-24T10:00:00Z' }, { surface: 'chat' }, { rating: 'meh' }, { method: 'drip' }, { model_id: 'A B' }, { reason: '' }, { reason: 'x'.repeat(301) }]) {
      expect(parseCoachRatingPage({ items: [rating(bad)] }), JSON.stringify(bad)).toBeUndefined();
    }
  });

  it('shows a reason that contains markup as plain text and creates no element from it', async () => {
    const { root } = await open(server({ '/admin/coach_ratings': ok({ items: [rating({ reason: MARKUP })] }) }), 'Coach ratings');
    expect(titleOf(root)).toBe('Coach ratings');
    const reason = root.querySelector('.feedback-message');
    expect(reason?.textContent).toBe(MARKUP);
    expect(reason?.children).toHaveLength(0);
    expect(root.querySelector('#view img, #view b, #view [onerror]')).toBeNull();
  });

  it('shows day, surface, rating, method and model, the warning, and no total, link or control', async () => {
    const s = server({ '/admin/coach_ratings': ok({ items: [rating(), rating({ rating: 'helpful', surface: 'shop', method: undefined, reason: undefined })] }) });
    const { root } = await open(s, 'Coach ratings');
    const cards = root.querySelectorAll('#view .card');
    expect(cards).toHaveLength(2);
    for (const text of ['2026-12-24', 'Brew guide', 'Not helpful', 'V60', 'eu.anthropic.claude-haiku-4-5', 'Too vague']) expect(cards[0]?.textContent).toContain(text);
    expect(cards[1]?.textContent).not.toContain('Method');
    expect(cards[1]?.querySelector('.feedback-message')).toBeNull();
    expect(root.querySelector('#view')?.textContent).toContain('Do not copy or share entries.');
    expect(root.querySelector('#view')?.textContent).not.toMatch(/average|total/i);
    expect(root.querySelector('#view a, #view input, #view textarea, #view select')).toBeNull();
    expect(s.methods.every((m) => m === 'GET')).toBe(true);
  });

  it('says so when empty and when forbidden, and a 401 ends the session', async () => {
    const empty = await open(server({ '/admin/coach_ratings': ok({ items: [] }) }), 'Coach ratings');
    expect(empty.root.querySelector('#view [role="status"]')?.textContent).toBe('No coach ratings yet.');
    const forbidden = await open(server({ '/admin/coach_ratings': { status: 403 } }), 'Coach ratings');
    expect(forbidden.root.querySelector('#view [role="alert"]')?.textContent).toContain('may not read');
    const out = await open(server({ '/admin/coach_ratings': { status: 401 } }), 'Coach ratings');
    expect(out.root.textContent).toContain('Your session ended.');
  });
});
