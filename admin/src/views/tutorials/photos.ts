// The photo area of a step and of the method's hero picture: the status line, the stored picture, choose, replace, remove and the
// withdrawal of a published picture (M10-T26a). A file input only: the camera or the library, no live stream (ADR 0088 point 3).
import { el } from '../../dom.ts';
import { tt } from '../../tutorials/strings.ts';
import { button, picture } from './state.ts';
import type { Ctx } from './state.ts';

const fileInput = (onFile: (file: File) => void): HTMLInputElement => {
  const input = el('input', { type: 'file', accept: 'image/*', hidden: '', 'aria-hidden': 'true', tabindex: '-1' });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file !== undefined) onFile(file);
  });
  return input;
};

function area(ctx: Ctx, kind: 'step' | 'hero', stepId: string | undefined, photoId: string | undefined, publishedId: string | undefined): HTMLElement {
  const { method, busy } = ctx.s;
  const box = el('div', { class: `photo-area ${kind}-photo`, 'data-photo-area': stepId ?? 'hero' });
  box.append(el('h4', {}, kind === 'hero' ? tt('heroArea') : tt('photoArea')));
  const inDraft = photoId !== publishedId && method?.draft !== undefined;
  if (kind === 'hero') {
    box.append(el('p', { class: 'photo-status', 'data-has-photo': String(photoId !== undefined) }, photoId === undefined ? tt('heroPlaceholder') : `${tt('heroOwn')}${inDraft ? `, ${tt('inDraft')}` : ''}`));
  } else {
    box.append(el('p', { class: 'photo-status', 'data-has-photo': String(photoId !== undefined) }, `${photoId === undefined ? tt('photoNo') : tt('photoYes')}${inDraft ? `, ${tt('inDraft')}` : ''}`));
  }
  if (photoId !== undefined) box.append(picture(ctx, photoId, kind === 'hero' ? tt('heroArea') : tt('photoArea'), 'stored-photo'));
  const input = fileInput((file) => void ctx.actions.upload(file, stepId));
  box.append(
    el('p', { class: 'note reminder' }, tt('photoReminder')),
    button(photoId === undefined ? 'choose' : 'replace', () => input.click(), 'choose-photo', busy),
  );
  if (photoId !== undefined) {
    box.append(button(kind === 'hero' ? 'removeHero' : 'remove', () => void ctx.actions.removePhoto(stepId), 'remove-photo', busy));
  }
  // The published picture of this place can be taken down at once, whatever the draft holds (M10-T26a).
  if (publishedId !== undefined) {
    box.append(el('p', { class: 'note withdraw-hint' }, tt('withdrawHint')), button('withdraw', () => void ctx.actions.startWithdraw(publishedId), 'danger withdraw-picture', busy));
  }
  box.append(input);
  return box;
}

export const photoArea = (ctx: Ctx, stepId: string, photoId: string | undefined, publishedId: string | undefined): HTMLElement => area(ctx, 'step', stepId, photoId, publishedId);
export const heroArea = (ctx: Ctx, photoId: string | undefined, publishedId: string | undefined): HTMLElement => area(ctx, 'hero', undefined, photoId, publishedId);
