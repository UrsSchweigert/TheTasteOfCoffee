// The read-only catalogue review views of M4-T40d: the brand register, the imported roasters, the
// contribution queue and the unverified beans. Brand, roaster, maker, name and Open Food Facts texts
// are untrusted: every one is set with textContent and none becomes a link or markup. The one link
// is the CoffeeDB credit, whose address the parser checked against the contract's pattern. No view
// shows an aggregate; nothing here can be typed.
import type { AdminApi, AdminBrand, AdminContribution, AdminRoaster, AdminRoasterCountry, AdminUnverifiedBean, CuratedAttributes } from '../api.ts';
import { CONTRIBUTION_STATES } from '../api.ts';
import { el } from '../dom.ts';
import { formatTime, label, language } from '../labels.ts';
import { closedSelect, fact, showPaged } from './paged.ts';

const ATTRIBUTE_NAMES: Readonly<Record<string, string>> = {
  process: 'Process',
  roast_level: 'Roast level',
  origin: 'Origin',
  species: 'Species',
  variety: 'Variety',
};

/** The vocabulary picks as plain lines: the id mapped to a label. */
function attributeFacts(attributes: CuratedAttributes): HTMLElement[] {
  return Object.entries(attributes).map(([key, id]) => fact(ATTRIBUTE_NAMES[key] ?? label(key), label(id)));
}

/** The localised region name of a country code; the code itself when the browser has none. */
export function regionName(code: string): string {
  try {
    return new Intl.DisplayNames([language()], { type: 'region' }).of(code.toUpperCase()) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

function roasterBlock(roaster: AdminRoaster, heading: string): HTMLElement {
  const name = el('p', { class: 'roaster-name' });
  name.textContent = roaster.name;
  const facts = el('dl', { class: 'facts' });
  if (roaster.city !== undefined) {
    const city = fact('City', '');
    const dd = city.querySelector('dd');
    if (dd !== null) dd.textContent = roaster.city;
    facts.append(city);
  }
  if (roaster.country_code !== undefined) facts.append(fact('Country', regionName(roaster.country_code)));
  const credit = el('a', { href: roaster.coffeedb_url, rel: 'noopener noreferrer', target: '_blank' }, 'Data by coffeeDB');
  return el('div', { class: 'roaster', 'data-roaster': roaster.roaster_id }, el('h4', {}, heading), name, facts, el('p', { class: 'note' }, credit));
}

function brandCard(brand: AdminBrand): HTMLElement {
  const title = el('h3', {});
  title.textContent = brand.brand;
  const facts = el('dl', { class: 'facts' });
  facts.append(fact('Beans', String(brand.bean_count)), fact('Brand id', brand.brand_id));
  const card = el('article', { class: 'card' }, title, facts);
  if (brand.link === undefined) card.append(el('p', { class: 'note' }, 'No roaster linked.'));
  else if (brand.link.roaster === undefined) card.append(el('p', { class: 'note' }, `Linked to roaster ${brand.link.roaster_id}, which is no longer imported.`));
  else card.append(roasterBlock(brand.link.roaster, 'Linked roaster'));
  for (const proposal of brand.proposals) {
    const box = el('div', { class: 'proposal', 'data-proposal': proposal.proposal_id }, el('p', {}, `Open proposal: ${label(proposal.reason_id)}`));
    box.append(proposal.roaster === undefined ? el('p', { class: 'note' }, `Roaster ${proposal.roaster_id}`) : roasterBlock(proposal.roaster, 'Proposed roaster'));
    card.append(box);
  }
  return el('li', { 'data-brand': brand.brand_id }, card);
}

export function showBrands(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  showPaged(into, {
    title: 'Brands',
    note: 'The brand register: one entry per brand of the catalogue with its linked roaster and open proposals. Approve or reject a proposal in the Proposals view. Brand and roaster texts come from Open Food Facts and CoffeeDB and are shown as plain text.',
    empty: 'No brands yet.',
    fetch: (cursor) => api.brands(cursor),
    card: brandCard,
    onUnauthorized,
  });
}

function roasterCard(roaster: AdminRoaster): HTMLElement {
  return el('li', { 'data-roaster': roaster.roaster_id }, el('article', { class: 'card' }, roasterBlock(roaster, 'Roaster')));
}

/** The countries that have roasters, all pages (a short closed list), for the filter. */
async function loadCountries(api: AdminApi): Promise<readonly AdminRoasterCountry[] | 'unauthorized' | 'error'> {
  const out: AdminRoasterCountry[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result = await api.roasterCountries(cursor);
    if (result.kind === 'unauthorized') return 'unauthorized';
    if (result.kind !== 'ok') return 'error';
    out.push(...result.value.items);
    cursor = result.value.next_cursor;
    if (cursor === undefined) return out;
  }
  return out;
}

export function showRoasters(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  let country = '';
  const select = el('select', { name: 'country', 'aria-label': 'Country' }, el('option', { value: '' }, 'Country: any'));
  const paged = showPaged(into, {
    title: 'Roasters',
    note: 'The roasters imported from CoffeeDB, optionally of one country. Names and cities are shown as plain text. A roaster without a country shows only in the unfiltered list.',
    empty: 'No roasters.',
    controls: [select],
    fetch: (cursor) => api.roasters(country === '' ? undefined : country, cursor),
    card: roasterCard,
    onUnauthorized,
  });
  select.addEventListener('change', () => {
    country = select.value;
    paged.reload();
  });
  void loadCountries(api).then((countries) => {
    if (countries === 'unauthorized') {
      onUnauthorized();
      return;
    }
    if (countries === 'error') return;
    for (const entry of countries) select.append(el('option', { value: entry.country_id }, `${regionName(entry.country_code)} (${String(entry.roaster_count)})`));
  });
}

function contributionCard(item: AdminContribution): HTMLElement {
  const title = el('h3', {});
  title.textContent = item.name ?? 'No name';
  const facts = el('dl', { class: 'facts' });
  if (item.maker !== undefined) {
    const maker = fact('Maker', '');
    const dd = maker.querySelector('dd');
    if (dd !== null) dd.textContent = item.maker;
    facts.append(maker);
  }
  facts.append(fact('State', label(item.state)), fact('Contributor code', item.contributor_code));
  if (item.barcode !== undefined) facts.append(fact('Barcode', item.barcode));
  if (item.bean_id !== undefined) facts.append(fact('Bean', item.bean_id));
  if (item.maker_id !== undefined) facts.append(fact('Maker id', item.maker_id));
  facts.append(...attributeFacts(item.attributes), fact('Vocabulary version', String(item.vocabulary_version)), fact('Photos', String(item.photo_ids.length)));
  return el('li', { 'data-contribution': item.contribution_id }, el('article', { class: 'card' }, title, el('p', { class: 'when' }, formatTime(item.created_at)), facts));
}

export function showContributions(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  let state = '';
  const select = closedSelect('State', 'State: pending', CONTRIBUTION_STATES, (value) => {
    state = value;
    paged.reload();
  });
  const paged = showPaged(into, {
    title: 'Contributions',
    note: 'Submissions of trusted contributors, oldest first, pending unless another state is chosen. Name and maker were typed by the contributor and are shown as plain text. The contributor is shown by code only.',
    empty: 'No submissions in this state.',
    controls: [select],
    fetch: (cursor) => api.contributions(state === '' ? undefined : state, cursor),
    card: contributionCard,
    onUnauthorized,
  });
}

function unverifiedCard(bean: AdminUnverifiedBean): HTMLElement {
  const facts = el('dl', { class: 'facts' });
  if (bean.barcode !== undefined) facts.append(fact('Barcode', bean.barcode));
  facts.append(...attributeFacts(bean.picked_attributes), fact('Vocabulary version', String(bean.vocabulary_version)), fact('Label photos', String(bean.label_photo_ids.length)));
  facts.append(fact('Open Food Facts hit confirmed', bean.open_food_facts_match ? 'Yes' : 'No'));
  const card = el('article', { class: 'card' }, el('h3', {}, `Bean ${bean.bean_id}`), el('p', { class: 'when' }, formatTime(bean.created_at)), facts);
  const off = bean.open_food_facts;
  if (off !== undefined) {
    // Catalogue text from another source, shown apart and labelled; it is never copied into anything.
    const text = el('dl', { class: 'facts' });
    for (const [name, value] of [['Name', off.name], ['Brand', off.brand]] as const) {
      if (value === undefined) continue;
      const row = fact(name, '');
      const dd = row.querySelector('dd');
      if (dd !== null) dd.textContent = value;
      text.append(row);
    }
    card.append(el('div', { class: 'source' }, el('h4', {}, 'Open Food Facts (catalogue text)'), text));
  }
  return el('li', { 'data-bean': bean.bean_id }, card);
}

export function showUnverifiedBeans(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  showPaged(into, {
    title: 'Unverified beans',
    note: 'Beans people scanned or described that nobody has verified yet, oldest first. Only the picks, the Open Food Facts text and the number of label photos are shown. A bean is verified by publishing a curated entry for it.',
    empty: 'No unverified beans.',
    fetch: (cursor) => api.unverifiedBeans(cursor),
    card: unverifiedCard,
    onUnauthorized,
  });
}
