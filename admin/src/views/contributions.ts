// Trusted contributors' submissions (ADR 0069 points 5 and 6): the queue, and one pending
// submission with its photos, picks and typed text. Accept opens the coffee form of the Coffees
// screen (a draft that takes the submission over, with one of its photos as the picture or none);
// Reject asks for a reason. Both are a dry run, then a confirmation. Name and maker are the
// contributor's typed text: set as text only, never markup. The contributor is a code.
import type { AdminApi, AdminCoffee, AdminContribution, AdminMaker, CuratedAttributes } from '../api.ts';
import { CONTRIBUTION_STATES } from '../api.ts';
import type { ThumbEnv } from '../coffees/thumbs.ts';
import { write } from '../coffees/write.ts';
import { contributionText as tx } from '../contributions/strings.ts';
import type { ContributionTextKey } from '../contributions/strings.ts';
import { el } from '../dom.ts';
import { formatTime, label } from '../labels.ts';
import { coffeeForm } from './coffee-form.ts';
import { loadAll } from './coffees.ts';
import { problemText } from './health.ts';
import { closedSelect, fact, showPaged } from './paged.ts';

/** The reasons of a rejection, ids of the audit list (contracts/admin.openapi.yaml, ContributionRejection). */
export const REJECT_REASONS = ['copied_text', 'not_coffee', 'duplicate_barcode', 'data_error', 'person_in_photo', 'owner_decision'] as const;

const ATTRIBUTE_KEYS = ['process', 'roast_level', 'origin', 'species', 'variety'] as const;

export interface ContributionsView {
  /** Gives the picture URLs back; called when another view opens. */
  readonly dispose: () => void;
}

function pickFacts(attributes: CuratedAttributes): HTMLElement[] {
  return ATTRIBUTE_KEYS.flatMap((key) => {
    const id = attributes[key];
    return id === undefined ? [] : [fact(tx(key), label(id))];
  });
}

function factsOf(item: AdminContribution): HTMLElement {
  const facts = el('dl', { class: 'facts' });
  if (item.maker !== undefined) facts.append(fact(tx('maker'), item.maker));
  facts.append(fact(tx('state'), tx(item.state as ContributionTextKey)), fact(tx('code'), item.contributor_code));
  if (item.barcode !== undefined) facts.append(fact(tx('barcode'), item.barcode));
  if (item.bean_id !== undefined) facts.append(fact(tx('bean'), item.bean_id));
  if (item.maker_id !== undefined) facts.append(fact(tx('makerId'), item.maker_id));
  facts.append(...pickFacts(item.attributes), fact(tx('vocabulary'), String(item.vocabulary_version)), fact(tx('photos'), String(item.photo_ids.length)));
  return facts;
}

export function showContributions(api: AdminApi, into: HTMLElement, onUnauthorized: () => void, env: ThumbEnv): ContributionsView {
  let state = '';
  let opening = 0;
  let disposed = false;
  const urls: string[] = [];

  const list = el('div', {});
  const detail = el('div', { class: 'submission', hidden: '' });
  const status = el('p', { class: 'note', role: 'status' });
  const dialogs = el('div', { class: 'dialogs' });
  into.replaceChildren(list, detail, dialogs);
  /** The line above the view; it is on the page only while it says something. */
  const tell = (message: string): void => {
    status.textContent = message;
    if (message === '') status.remove();
    else into.prepend(status);
  };

  const close = (): void => {
    opening++;
    for (const url of urls.splice(0)) env.revokeUrl(url);
    detail.replaceChildren();
    detail.hidden = true;
    list.hidden = false;
  };

  const card = (item: AdminContribution): HTMLElement => {
    const article = el('article', { class: 'card' }, el('h3', {}, item.name ?? tx('noName')), el('p', { class: 'when' }, formatTime(item.created_at)), factsOf(item));
    if (item.state === 'pending') {
      const button = el('button', { type: 'button', class: 'button' }, tx('open'));
      button.addEventListener('click', () => {
        open(item);
      });
      article.append(button);
    }
    return el('li', { 'data-contribution': item.contribution_id }, article);
  };

  const select = closedSelect(
    'State',
    tx('statePending'),
    CONTRIBUTION_STATES,
    (value) => {
      state = value;
      paged.reload();
    },
    (id) => tx(id as ContributionTextKey),
  );
  select.setAttribute('aria-label', tx('state'));
  const paged = showPaged(list, {
    title: tx('menu'),
    note: tx('note'),
    empty: tx('empty'),
    controls: [select],
    fetch: (cursor) => api.contributions(state === '' ? undefined : state, cursor),
    card,
    onUnauthorized,
  });

  /** Back to the list, loaded again, with one line about what happened. */
  const finish = (message: string): void => {
    close();
    tell(message);
    paged.reload();
  };

  /** The submission's photos, and which of them becomes the picture. A photo that is not seen cannot be chosen. */
  const photosOf = (item: AdminContribution): { readonly node: HTMLElement; readonly chosen: () => string | undefined } => {
    const mine = opening;
    let chosen: string | undefined;
    const choice = (text: string, photoId: string | undefined): HTMLInputElement => {
      const radio = el('input', { type: 'radio', name: 'picture', value: photoId ?? '' });
      radio.addEventListener('change', () => {
        chosen = photoId;
      });
      node.append(el('label', { class: 'submission-choice' }, radio, el('span', {}, text)));
      return radio;
    };
    const node = el('fieldset', { class: 'card submission-photos' }, el('legend', {}, tx('photos')), el('p', { class: 'note' }, tx('pictureNote')));
    for (const photoId of item.photo_ids) {
      const box = el('div', { class: 'submission-photo', 'data-photo': photoId }, el('p', { class: 'note' }, tx('loading')));
      node.append(box);
      const radio = choice(tx('usePhoto'), photoId);
      radio.disabled = true;
      void api.photo(photoId).then((result) => {
        if (disposed || mine !== opening) return;
        if (result.kind === 'unauthorized') {
          onUnauthorized();
          return;
        }
        const url = result.kind === 'ok' ? env.objectUrl(result.value) : undefined;
        if (url === undefined) {
          box.replaceChildren(el('p', { role: 'alert' }, tx('photoFailed')));
          return;
        }
        urls.push(url);
        box.replaceChildren(el('img', { src: url, alt: tx('photoAlt') }));
        radio.disabled = false;
      });
    }
    choice(tx('noPicture'), undefined).checked = true;
    return { node, chosen: () => chosen };
  };

  function open(item: AdminContribution): void {
    close();
    const mine = opening;
    const stillWanted = (): boolean => mine === opening && !disposed;
    tell('');
    list.hidden = true;
    detail.hidden = false;

    const photos = photosOf(item);
    const editor = el('div', { class: 'coffee-editor' });
    const problem = el('p', { class: 'note', role: 'alert' });
    let asked = 0;

    /** The row of the bean the submission is about (its entry and revision), and the makers; then the form. */
    const openForm = async (message?: string): Promise<void> => {
      const request = ++asked;
      const wanted = (): boolean => stillWanted() && request === asked;
      problem.textContent = '';
      let coffee: AdminCoffee | undefined;
      if (item.bean_id !== undefined) {
        const rows = await loadAll((cursor) => api.coffees(cursor), wanted);
        if (!wanted()) return;
        if (rows.kind === 'unauthorized') {
          onUnauthorized();
          return;
        }
        if (rows.kind !== 'ok') {
          problem.textContent = problemText(rows);
          return;
        }
        coffee = rows.value.find((row) => row.bean_id === item.bean_id);
        if (coffee?.coffeedb !== undefined) {
          problem.textContent = tx('coffeedb');
          return;
        }
      }
      const makers = await loadAll<AdminMaker>((cursor) => api.curatedMakers(cursor), wanted);
      if (!wanted()) return;
      if (makers.kind === 'unauthorized') {
        onUnauthorized();
        return;
      }
      if (makers.kind !== 'ok') {
        problem.textContent = problemText(makers);
        return;
      }
      const form = coffeeForm({
        api,
        dialogs,
        makers: makers.value,
        ...(coffee === undefined ? {} : { coffee }),
        ...(message === undefined ? {} : { message }),
        submission: { contribution: item, picture: photos.chosen },
        onCancel: () => {
          editor.replaceChildren();
        },
        onSaved: () => {
          finish(tx('saved'));
        },
        onConflict: (sentRevision) => {
          void (async () => {
            // Only a moved revision fills the form again; anything else keeps what is in it.
            const rows = item.bean_id === undefined ? undefined : await loadAll((cursor) => api.coffees(cursor), stillWanted);
            const now = rows?.kind === 'ok' ? rows.value.find((row) => row.bean_id === item.bean_id) : undefined;
            if (!stillWanted()) return;
            if (now !== undefined && now.curated?.revision !== sentRevision) await openForm(tx('changed'));
            else form.say(tx('notSaved'));
          })();
        },
        onUnauthorized,
      });
      editor.replaceChildren(form.node);
    };

    const accept = el('button', { type: 'button', class: 'button primary' }, tx('accept'));
    accept.addEventListener('click', () => void openForm());

    const reason = el('select', { name: 'reason', 'aria-label': tx('reason') }, el('option', { value: '' }, tx('chooseReason')));
    for (const id of REJECT_REASONS) reason.append(el('option', { value: id }, tx(id)));
    const reject = el('button', { type: 'button', class: 'button danger' }, tx('reject'));
    reject.addEventListener('click', () => {
      void (async () => {
        problem.textContent = '';
        if (reason.value === '') {
          problem.textContent = tx('needReason');
          return;
        }
        const rejection = { contribution_id: item.contribution_id, reason_id: reason.value };
        const outcome = await write(dialogs, {
          title: `${tx('reject')}: ${item.name ?? tx('noName')}`,
          dryRun: () => api.dryRunContributionRejection(rejection),
          apply: (id) => api.rejectContribution(rejection, id),
          describe: () => [tx('rejectEffect'), `${tx('reason')}: ${tx(rejection.reason_id as ContributionTextKey)}`],
          conflict: tx('rejectConflict'),
          onUnauthorized,
        });
        if (!stillWanted()) return;
        if (outcome.kind === 'applied') finish(tx('done'));
        else if (outcome.kind === 'conflict') finish('');
      })();
    });

    const back = el('button', { type: 'button', class: 'button' }, tx('back'));
    back.addEventListener('click', close);

    detail.replaceChildren(
      back,
      el('article', { class: 'card' }, el('h3', {}, item.name ?? tx('noName')), el('p', { class: 'when' }, formatTime(item.created_at)), factsOf(item)),
      photos.node,
      el('div', { class: 'card' }, accept, el('label', { class: 'coffee-field' }, el('span', {}, tx('reason')), reason), reject, problem),
      editor,
    );
  }

  return {
    dispose: () => {
      disposed = true;
      close();
    },
  };
}
