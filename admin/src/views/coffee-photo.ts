// The package photo below the coffee form (ADR 0118 point 13): upload the admin's own photo into
// the draft, look at it, or remove it. Both changes apply to the draft only; users see them after
// "Publish". Removing is the ordinary entry save with remove_picture (dry run, then confirmation).
import bean from '../../../contracts/vocabulary/v8/bean.json';
import type { AdminApi, AdminCoffee, AdminCoffeeEntry, CoffeeEntryEdit, UploadTarget, WriteResult } from '../api.ts';
import { MAX_CHOSEN_BYTES, preparePackagePhoto } from '../coffees/photo.ts';
import { photoText } from '../coffees/photo-strings.ts';
import { write } from '../coffees/write.ts';
import { el } from '../dom.ts';
import type { CoffeesEnv } from './coffees.ts';

export interface CoffeePhotoOptions {
  readonly api: AdminApi;
  readonly env: CoffeesEnv;
  readonly dialogs: HTMLElement;
  /** The row being edited; absent for a new coffee. */
  readonly coffee?: AdminCoffee;
  /** Loads the list again and gives this coffee's row; undefined when the load failed. */
  readonly reload: () => Promise<{ readonly row: AdminCoffee | undefined } | undefined>;
  /** The entry has a new revision. */
  readonly onEntry: (entry: AdminCoffeeEntry) => void;
  /** Someone else changed the entry: the form is opened again, with this line. */
  readonly onChanged: (row: AdminCoffee, message: string) => void;
  /** A photo is being sent or removed, or no longer is. */
  readonly onBusy: (busy: boolean) => void;
  readonly onUnauthorized: () => void;
}

export interface CoffeePhoto {
  readonly node: HTMLElement;
  /** Gives the preview URL back and ignores answers that are still on the way. */
  readonly dispose: () => void;
}

/** A prepared photo that did not arrive; a retry keeps the id the server issued. */
interface Pending {
  readonly blob: Blob;
  readonly photoId?: string;
}

export function coffeePhoto(options: CoffeePhotoOptions): CoffeePhoto {
  const { api, env, coffee, onUnauthorized } = options;
  const node = el('section', { class: 'card coffee-photo', 'aria-label': photoText('title') }, el('h3', {}, photoText('title')));
  let entry = coffee?.curated;
  if (coffee === undefined || entry === undefined) {
    node.append(el('p', { class: 'note' }, photoText('saveFirst')));
    return { node, dispose: () => undefined };
  }
  const beanId = coffee.bean_id;
  let disposed = false;
  let busy = false;
  let pending: Pending | undefined;
  let url: string | undefined;
  let shown = 0;

  const preview = el('div', { class: 'coffee-preview' });
  const status = el('p', { class: 'note', role: 'alert' });
  // No capture attribute: the phone offers the camera and the photo library.
  const input = el('input', { type: 'file', accept: 'image/*', hidden: '', 'aria-hidden': 'true', tabindex: '-1' });
  const button = (text: string, onClick: () => void): HTMLButtonElement => {
    const b = el('button', { type: 'button', class: 'button' }, text);
    b.addEventListener('click', onClick);
    return b;
  };
  const upload = button(photoText('upload'), () => {
    input.click();
  });
  const retry = button(photoText('retry'), () => void run(send));
  const remove = button(photoText('remove'), () => void run(takeOut));

  const sync = (): void => {
    upload.disabled = busy;
    retry.disabled = busy;
    remove.disabled = busy;
    retry.hidden = pending === undefined;
    remove.hidden = entry?.image_id === undefined;
  };
  const say = (text: string): void => {
    status.textContent = text;
  };

  const release = (): void => {
    shown++;
    if (url !== undefined) env.revokeUrl(url);
    url = undefined;
  };
  const draw = async (): Promise<void> => {
    release();
    const mine = shown;
    const imageId = entry?.image_id;
    preview.replaceChildren();
    if (imageId === undefined) {
      preview.append(el('p', { class: 'note' }, photoText('none')));
      return;
    }
    const result = await api.photo(imageId);
    if (disposed || mine !== shown) return;
    if (result.kind === 'unauthorized') {
      onUnauthorized();
      return;
    }
    url = result.kind === 'ok' ? env.objectUrl(result.value) : undefined;
    preview.replaceChildren(url === undefined ? el('p', { class: 'note' }, photoText('noPreview')) : el('img', { src: url, alt: photoText('alt') }));
  };

  const take = (next: AdminCoffeeEntry): void => {
    entry = next;
    options.onEntry(next);
    void draw();
  };

  /** After a 409: a moved revision opens the form again, anything else is said in `otherwise`. */
  const afterConflict = async (sent: number, otherwise: string): Promise<void> => {
    const loaded = await options.reload();
    if (disposed) return;
    if (loaded === undefined) say(photoText('unchecked'));
    else if (loaded.row === undefined) say(photoText('notFound'));
    else if (loaded.row.curated?.revision !== sent) options.onChanged(loaded.row, photoText('changed'));
    else say(otherwise);
  };

  /** True when the answer ended the upload (signed out, or the coffee is gone). */
  const over = (result: Exclude<WriteResult<unknown>, { readonly kind: 'ok' }>): boolean => {
    if (result.kind === 'unauthorized') onUnauthorized();
    else if (result.kind === 'notfound') {
      pending = undefined;
      say(photoText('notFound'));
    } else return false;
    return true;
  };

  /**
   * The photo was added or removed. A revision one higher is only this change. Anything else holds
   * what someone else changed too: the form is filled again, so a save does not overwrite it. When
   * that load fails the form keeps its old revision, which the server refuses.
   */
  const finish = async (sent: number, known: AdminCoffeeEntry | undefined, said: 'added' | 'removed'): Promise<void> => {
    const alone = known?.revision === sent + 1;
    if (alone) {
      take(known);
      say(photoText(said));
    }
    const loaded = await options.reload();
    if (disposed) return;
    const row = loaded?.row;
    const next = row?.curated;
    if (alone) return;
    if (row === undefined || next === undefined) say(`${photoText(said)} ${photoText('reopen')}`);
    else if (next.revision !== sent + 1) options.onChanged(row, `${photoText(said)} ${photoText('alsoChanged')}`);
    else {
      take(next);
      say(photoText(said));
    }
  };

  async function send(): Promise<void> {
    const photo = pending;
    const current = entry;
    if (photo === undefined || current === undefined) return;
    say(photoText('working'));
    const target: WriteResult<UploadTarget> = await api.createCoffeePhotoTarget(beanId, photo.photoId);
    if (disposed) return;
    let photoId = photo.photoId;
    if (target.kind === 'ok') {
      photoId = target.value.photo_id;
      pending = { blob: photo.blob, photoId };
      if (!(await api.uploadToTarget(target.value, photo.blob))) {
        say(photoText('failed'));
        return;
      }
    } else if (over(target)) return;
    // A retry of a photo the server already has: only the answer was lost, so complete it again.
    else if (target.kind !== 'conflict' || photoId === undefined) {
      say(photoText('failed'));
      return;
    }
    if (disposed) return;
    const done = await api.completeCoffeePhoto(beanId, photoId, current.revision);
    if (disposed) return;
    if (done.kind === 'ok') {
      pending = undefined;
      await finish(current.revision, done.value, 'added');
    } else if (done.kind === 'conflict') {
      pending = undefined;
      await afterConflict(current.revision, photoText('refused'));
    } else if (!over(done)) say(photoText('failed'));
  }

  async function takeOut(): Promise<void> {
    const current = entry;
    if (current === undefined || coffee === undefined) return;
    say('');
    const edit: CoffeeEntryEdit = {
      bean_id: beanId,
      // As the form does: a coffee that has a barcode keeps it, a draft's barcode is sent again.
      ...(coffee.barcode !== undefined || current.barcode === undefined ? {} : { barcode: current.barcode }),
      maker_id: current.maker_id,
      name: current.name,
      vocabulary_version: bean.version,
      attributes: current.attributes,
      expected_revision: current.revision,
      remove_picture: true,
    };
    const outcome = await write(options.dialogs, {
      title: photoText('removeTitle'),
      dryRun: () => api.dryRunCoffeeEntry(edit),
      apply: (id) => api.saveCoffeeEntry(edit, id),
      describe: () => [photoText('removeEffect'), photoText('afterPublish')],
      conflict: photoText('removeConflict'),
      onUnauthorized,
    });
    if (disposed) return;
    if (outcome.kind === 'conflict') await afterConflict(current.revision, photoText('removeConflict'));
    if (outcome.kind !== 'applied') return;
    pending = undefined;
    // The save answers no entry: the loaded list tells the revision.
    await finish(current.revision, undefined, 'removed');
  }

  async function run(step: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    options.onBusy(true);
    sync();
    try {
      await step();
    } finally {
      busy = false;
      options.onBusy(false);
      sync();
    }
  }

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    // The same file can be chosen again.
    input.value = '';
    if (file === undefined) return;
    void run(async () => {
      pending = undefined;
      if (!file.type.startsWith('image/')) {
        say(photoText('notPhoto'));
        return;
      }
      if (file.size > MAX_CHOSEN_BYTES) {
        say(photoText('tooLarge'));
        return;
      }
      say(photoText('working'));
      const blob = await preparePackagePhoto(file, env.encode);
      if (disposed) return;
      if (blob === undefined) {
        say(photoText('unreadable'));
        return;
      }
      pending = { blob };
      await send();
    });
  });

  node.append(el('p', { class: 'note' }, photoText('own')), preview, el('p', { class: 'note' }, photoText('afterPublish')), input, upload, retry, remove, status);
  sync();
  void draw();
  return {
    node,
    dispose: () => {
      disposed = true;
      release();
    },
  };
}
