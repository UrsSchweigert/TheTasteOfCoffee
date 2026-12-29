// The deals of the daily Awin scan (GET /admin/deals) and their removal (POST
// /admin/deals/{placement_id}/removal with its dry run; ADR 0121 point 5). Shop name, title,
// short text and code are a merchant's text: set as text nodes only, never as markup, and the
// link is shown as text, so that looking at this page never counts as a click at Awin.
// Nothing is typed. Every removal goes through the shared confirm flow.
import type { AdminApi, AdminDeal, DealScanRun, DryRun } from '../api.ts';
import { el } from '../dom.ts';
import { DROP_REASON_LABELS, KIND_LABELS, dealLabel, dealText } from '../deals/strings.ts';
import { formatTime } from '../labels.ts';
import { confirmedWrite } from './confirm.ts';
import { problemText } from './health.ts';
import { fact } from './paged.ts';

/** A scan runs once a day; an older one gets a warning. */
export const STALE_AFTER_MS = 36 * 60 * 60 * 1000;

export function renderRun(run: DealScanRun | undefined, now: Date): HTMLElement {
  if (run === undefined) return el('section', { class: 'card' }, el('p', { role: 'alert' }, dealText('never')));
  const card = el('section', { class: 'card' }, el('h3', {}, dealText('lastRun')), el('p', { class: 'when' }, formatTime(run.at)));
  if (now.getTime() - Date.parse(run.at) > STALE_AFTER_MS) card.append(el('p', { role: 'alert' }, dealText('stale')));
  card.append(el('dl', { class: 'facts' }, fact(dealText('published'), String(run.published)), fact(dealText('repaired'), String(run.repaired))));
  if (run.dropped.length === 0) card.append(el('p', { class: 'note' }, dealText('nothingDropped')));
  else {
    const list = el('ul', { class: 'days' });
    for (const entry of run.dropped) list.append(el('li', {}, `${dealLabel(DROP_REASON_LABELS, entry.drop_reason)}: ${String(entry.count)}`));
    card.append(el('p', {}, dealText('dropped')), list);
  }
  return card;
}

export function renderDeal(deal: AdminDeal, onRemove: (deal: AdminDeal) => void): HTMLElement {
  const facts = el('dl', { class: 'facts' });
  facts.append(fact(dealText('shop'), deal.shop_name), fact(dealText('kind'), dealLabel(KIND_LABELS, deal.offer_kind)));
  if (deal.code !== undefined) facts.append(fact(dealText('code'), deal.code));
  facts.append(
    fact(dealText('starts'), formatTime(deal.starts_at)),
    fact(dealText('ends'), formatTime(deal.ends_at)),
    fact(dealText('validUntil'), deal.valid_until),
    fact(dealText('shown'), String(deal.counts_30_days.shown)),
    fact(dealText('tapped'), String(deal.counts_30_days.tapped)),
    fact(dealText('opened'), String(deal.counts_30_days.opened_in_store)),
    fact(dealText('link'), deal.link),
  );
  const card = el('article', { class: 'card' }, el('h3', {}, deal.title), el('p', { class: 'feedback-message' }, deal.short_text), facts);
  if (deal.removed) card.append(el('p', { class: 'note' }, dealText('removed')));
  else {
    const remove = el('button', { type: 'button', class: 'button' }, dealText('remove'));
    remove.addEventListener('click', () => onRemove(deal));
    card.append(remove);
  }
  return el('li', { 'data-deal': deal.placement_id }, card);
}

export function showDeals(api: AdminApi, into: HTMLElement, onUnauthorized: () => void, now: () => Date): void {
  let load = 0;
  const run = el('div', {});
  const list = el('ul', { class: 'cards' });
  const status = el('p', { class: 'note', role: 'status' });
  const dialogs = el('div', { class: 'dialogs' });

  const remove = (deal: AdminDeal): void => {
    void confirmedWrite(dialogs, {
      title: `${dealText('removeTitle')} ${deal.placement_id}`,
      dryRun: () => api.dryRunDealRemoval(deal.placement_id),
      apply: (id) => api.removeDeal(deal.placement_id, id),
      describe: (dry: DryRun) => [`${deal.shop_name}: ${deal.title}`, dealText('forGood'), `${dealText('affected')}: ${String(dry.effect.items_affected)}`],
      onApplied: () => void fetchAll(),
      onUnauthorized,
    });
  };

  const fetchAll = async (): Promise<void> => {
    const mine = ++load;
    status.setAttribute('role', 'status');
    status.textContent = dealText('loading');
    const result = await api.deals();
    if (mine !== load) return;
    if (result.kind === 'unauthorized') {
      onUnauthorized();
      return;
    }
    if (result.kind !== 'ok') {
      run.replaceChildren();
      list.replaceChildren();
      status.setAttribute('role', 'alert');
      status.textContent = problemText(result);
      return;
    }
    const { deals, last_run: lastRun } = result.value;
    run.replaceChildren(renderRun(lastRun, now()));
    list.replaceChildren(...deals.map((deal) => renderDeal(deal, remove)));
    status.textContent = deals.length === 0 ? dealText('empty') : `${String(deals.length)} ${dealText('menu')}`;
  };

  into.replaceChildren(el('h2', {}, dealText('menu')), el('p', { class: 'note' }, dealText('note')), run, list, status, dialogs);
  void fetchAll();
}
