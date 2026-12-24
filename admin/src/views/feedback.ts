// The feedback list (GET /admin/feedback, ADR 0043 and 0048): newest first, one card per message.
// This and the coach ratings view show text typed by app users. The message is set with textContent
// inside a paragraph: never as markup, never as a link. The sender is not returned and nothing
// here can name or reach a person.
import type { AdminApi, FeedbackItem } from '../api.ts';
import { el } from '../dom.ts';
import { formatTime, label } from '../labels.ts';
import { fact, showPaged } from './paged.ts';

export function feedbackCard(item: FeedbackItem): HTMLElement {
  const facts = el('dl', { class: 'facts' });
  facts.append(fact('Topic', label(item.topic)), fact('App version', item.app_version));
  if (item.satisfaction !== undefined) facts.append(fact('Satisfaction', `${String(item.satisfaction)} of 5`));
  const message = el('p', { class: 'feedback-message' });
  message.textContent = item.message;
  return el('li', {}, el('article', { class: 'card' }, el('h3', {}, label(item.topic)), el('p', { class: 'when' }, formatTime(item.at)), facts, message));
}

export function showFeedback(api: AdminApi, into: HTMLElement, onUnauthorized: () => void): void {
  showPaged(into, {
    title: 'Feedback',
    note: 'Messages typed by people in the app, newest first, shown as plain text. The sender is not shown and cannot be found from here.',
    empty: 'No feedback yet.',
    fetch: (cursor) => api.feedback(cursor),
    card: feedbackCard,
    onUnauthorized,
  });
}
