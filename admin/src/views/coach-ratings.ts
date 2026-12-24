// The coach ratings (GET /admin/coach_ratings, ADR 0117), newest day first, one card per rating,
// read only. The reason is text typed by a person in the app: it is set with textContent inside a
// paragraph, never as markup, never as a link. No user is returned, and nothing is counted here.
import type { AdminApi, CoachRatingItem } from '../api.ts';
import { el } from '../dom.ts';
import { label } from '../labels.ts';
import { fact, showPaged } from './paged.ts';

export function coachRatingCard(item: CoachRatingItem): HTMLElement {
  const facts = el('dl', { class: 'facts' });
  facts.append(fact('Surface', label(item.surface)), fact('Rating', label(item.rating)));
  if (item.method !== undefined) facts.append(fact('Method', label(item.method)));
  facts.append(fact('Model', item.model_id));
  const card = el('article', { class: 'card' }, el('h3', {}, label(item.rating)), el('p', { class: 'when' }, item.day), facts);
  if (item.reason !== undefined) {
    const reason = el('p', { class: 'feedback-message' });
    reason.textContent = item.reason;
    card.append(reason);
  }
  return el('li', {}, card);
}

export function showCoachRatings(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  showPaged(into, {
    title: 'Coach ratings',
    note: 'Ratings of the coach from the app, newest day first. A reason was typed by a person and is shown as plain text. The sender is not shown. Do not copy or share entries.',
    empty: 'No coach ratings yet.',
    fetch: (cursor) => api.coachRatings(cursor),
    card: coachRatingCard,
    onUnauthorized,
  });
}
