// Add or edit a coffee (ADR 0118 point 9): one form that saves a draft of a curated entry through
// the existing routes, each save with a dry run and a confirmation. The only typed inputs of the
// Coffees screen are here: the barcode (digits), the coffee name and a new maker's name (curated
// text, ADR 0060). Properties are pick lists of the vocabulary. The form is filled from the entry,
// else from the bean's operator values and users' picks; never from Open Food Facts.
import bean from '../../../contracts/vocabulary/v8/bean.json';
import type { AdminApi, AdminCoffee, AdminCoffeeEntry, AdminContribution, AdminMaker, CoffeeEntryEdit } from '../api.ts';
import { write } from '../coffees/write.ts';
import { el } from '../dom.ts';
import { label } from '../labels.ts';

export const NAME_MAX = 80;
export const MAKER_MAX = 60;
const NEW_MAKER = 'new';
const BARCODE = /^[0-9]{12,13}$/;
/** Control characters and line or paragraph separators; the server refuses them too. */
const NOT_ONE_LINE = /[\p{Cc}\p{Zl}\p{Zp}]/u;

const ATTRIBUTES = [
  ['process', 'Process', bean.processes],
  ['roast_level', 'Roast level', bean.roast_levels],
  ['origin', 'Origin', bean.origins],
  ['species', 'Species', bean.species],
  ['variety', 'Variety', bean.varieties],
] as const;

/** The typed text as the server stores it, or undefined when it breaks the limit. */
export function typedText(value: string, max: number): string | undefined {
  const text = value.normalize('NFC').trim();
  const length = [...text].length;
  return length >= 1 && length <= max && !NOT_ONE_LINE.test(text) ? text : undefined;
}

/** A contributor's submission the save takes over (ADR 0069 point 6): it fills the form and offers one of its photos. */
export interface Submission {
  readonly contribution: AdminContribution;
  /** The submission's photo to keep as the picture, if one was chosen. */
  readonly picture: () => string | undefined;
}

export interface CoffeeForm {
  readonly api: AdminApi;
  readonly dialogs: HTMLElement;
  /** The row being edited; absent for a new coffee. */
  readonly coffee?: AdminCoffee;
  readonly makers: readonly AdminMaker[];
  readonly submission?: Submission;
  /** A line shown above the fields (why the form was filled again). */
  readonly message?: string;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
  /** A save was refused with 409: the view reloads and decides what to say. */
  readonly onConflict: (sentRevision: number | undefined) => void;
  readonly onUnauthorized: () => void;
}

export interface OpenForm {
  readonly node: HTMLElement;
  readonly say: (text: string) => void;
  /** The entry moved on (a new picture): the next save names its revision; typed values stay. */
  readonly setEntry: (entry: AdminCoffeeEntry) => void;
  /** While a photo is being sent or removed, the form can be neither saved nor closed. */
  readonly setBusy: (busy: boolean) => void;
}

function field(title: string, control: HTMLElement): HTMLLabelElement {
  return el('label', { class: 'coffee-field' }, el('span', {}, title), control);
}

export function coffeeForm(options: CoffeeForm): OpenForm {
  const { api, coffee, dialogs, onUnauthorized, submission } = options;
  const sent = submission?.contribution;
  const beanId = coffee?.bean_id ?? sent?.bean_id;
  let entry = coffee?.curated;
  const makers = [...options.makers];

  const barcode = el('input', { type: 'text', name: 'barcode', inputmode: 'numeric', maxlength: '13', autocomplete: 'off' });
  barcode.value = coffee?.barcode ?? sent?.barcode ?? entry?.barcode ?? '';
  // A bean that has a barcode keeps it.
  barcode.readOnly = coffee?.barcode !== undefined;
  const name = el('input', { type: 'text', name: 'name', maxlength: String(NAME_MAX), autocomplete: 'off' });
  name.value = sent?.name ?? entry?.name ?? '';

  const maker = el('select', { name: 'maker' }, el('option', { value: '' }, 'Choose a maker'), el('option', { value: NEW_MAKER }, 'New maker'));
  const addMaker = (m: AdminMaker): void => {
    maker.append(el('option', { value: m.maker_id }, m.name));
  };
  makers.forEach(addMaker);
  const newMaker = el('input', { type: 'text', name: 'new_maker', maxlength: String(MAKER_MAX), autocomplete: 'off' });
  // A submission's maker: its id, else the maker of the same name, else its text as a new maker.
  const sentName = sent?.maker === undefined ? undefined : sent.maker.normalize('NFC').trim().toLowerCase();
  const sentMaker = makers.find((m) => m.maker_id === sent?.maker_id) ?? makers.find((m) => m.name.toLowerCase() === sentName);
  if (sentMaker !== undefined) maker.value = sentMaker.maker_id;
  else if (sent?.maker !== undefined) {
    maker.value = NEW_MAKER;
    newMaker.value = sent.maker;
  } else maker.value = entry?.maker_id ?? '';
  const newMakerField = field('New maker’s name', newMaker);
  const showNewMaker = (): void => {
    newMakerField.hidden = maker.value !== NEW_MAKER;
  };
  maker.addEventListener('change', showNewMaker);
  showNewMaker();

  const known = { ...(entry?.attributes ?? { ...coffee?.picked_attributes, ...coffee?.operator_attributes }), ...sent?.attributes };
  const picks = ATTRIBUTES.map(([key, title, list]) => {
    const node = el('select', { name: key }, el('option', { value: '' }, 'Not set'));
    for (const item of list) node.append(el('option', { value: item.id }, label(item.id)));
    node.value = known[key] ?? '';
    return { key, title, node };
  });

  const status = el('p', { class: 'note', role: 'alert' }, options.message ?? '');
  const say = (text: string): void => {
    status.textContent = text;
  };

  /** Creates the typed maker and selects it, so a cancelled entry save does not create it twice. */
  const createMaker = async (makerName: string): Promise<string | undefined> => {
    const outcome = await write(dialogs, {
      title: `Add the maker ${makerName}`,
      dryRun: () => api.dryRunMaker(makerName),
      apply: (id) => api.saveMaker(makerName, id),
      describe: () => [`New maker: ${makerName}`, 'The coffee is saved in a second step.'],
      conflict: 'This confirmation was already used or has run out. Nothing was changed. Close this and save again.',
      onUnauthorized,
    });
    const id = outcome.kind === 'applied' ? outcome.value.created_id : undefined;
    if (id === undefined) return undefined;
    const added = { maker_id: id, name: makerName };
    makers.push(added);
    addMaker(added);
    maker.value = id;
    newMaker.value = '';
    showNewMaker();
    return id;
  };

  const save = async (): Promise<void> => {
    say('');
    const coffeeName = typedText(name.value, NAME_MAX);
    if (coffeeName === undefined) {
      say(`Give the coffee a name of 1 to ${String(NAME_MAX)} characters.`);
      return;
    }
    const code = barcode.value.trim();
    if (code !== '' && !BARCODE.test(code)) {
      say('A barcode is 12 or 13 digits, or empty.');
      return;
    }
    let makerId: string | undefined = maker.value;
    if (makerId === '') {
      say('Choose a maker.');
      return;
    }
    if (makerId === NEW_MAKER) {
      const makerName = typedText(newMaker.value, MAKER_MAX);
      if (makerName === undefined) {
        say(`Give the maker a name of 1 to ${String(MAKER_MAX)} characters.`);
        return;
      }
      if (makers.some((m) => m.name.toLowerCase() === makerName.toLowerCase())) {
        say('This maker exists already. Choose it in the list.');
        return;
      }
      makerId = await createMaker(makerName);
      if (makerId === undefined) return;
    }
    const picture = submission?.picture();
    const edit: CoffeeEntryEdit = {
      ...(beanId === undefined ? {} : { bean_id: beanId }),
      ...(code === '' || coffee?.barcode !== undefined ? {} : { barcode: code }),
      maker_id: makerId,
      name: coffeeName,
      vocabulary_version: bean.version,
      attributes: Object.fromEntries(picks.filter((p) => p.node.value !== '').map((p) => [p.key, p.node.value])),
      ...(entry === undefined ? {} : { expected_revision: entry.revision }),
      ...(sent === undefined ? {} : { contribution_id: sent.contribution_id }),
      ...(picture === undefined ? {} : { picture_photo_id: picture }),
    };
    const outcome = await write(dialogs, {
      title: sent === undefined ? `Save ${coffeeName}` : `Accept ${coffeeName}`,
      dryRun: () => api.dryRunCoffeeEntry(edit),
      apply: (id) => api.saveCoffeeEntry(edit, id),
      describe: (dry) => [
        beanId === undefined ? 'A new coffee, saved as a draft.' : 'Saved as a draft.',
        ...(sent === undefined
          ? []
          : [
              'The submission becomes accepted and its photos are deleted.',
              picture === undefined ? 'No photo of the submission is kept as the picture.' : 'The chosen photo is kept as the picture.',
            ]),
        ...(dry.effect.to_revision === undefined ? [] : [`Revision: ${String(dry.effect.to_revision)}`]),
        'Users see nothing of it until it is published.',
      ],
      conflict: 'Nothing was changed: the entry was changed elsewhere, the barcode belongs to another coffee, the coffee comes from CoffeeDB, or the confirmation ran out.',
      onUnauthorized,
    });
    if (outcome.kind === 'applied') options.onSaved();
    else if (outcome.kind === 'conflict') options.onConflict(edit.expected_revision);
  };

  const cancel = el('button', { type: 'button', class: 'button' }, 'Cancel');
  cancel.addEventListener('click', options.onCancel);
  const submit = el('button', { type: 'submit', class: 'button primary' }, 'Save');
  const form = el(
    'form',
    { class: 'card coffee-form', 'aria-label': 'Coffee', novalidate: '' },
    el('h3', {}, sent !== undefined ? 'Accept submission' : coffee === undefined ? 'Add coffee' : 'Edit coffee'),
    field('Barcode', barcode),
    field('Coffee name', name),
    field('Maker', maker),
    newMakerField,
    ...picks.map((p) => field(p.title, p.node)),
    status,
    submit,
    cancel,
  );
  let saving = false;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (saving || submit.disabled) return;
    saving = true;
    void save().finally(() => {
      saving = false;
    });
  });
  const setEntry = (next: AdminCoffeeEntry): void => {
    entry = next;
  };
  const setBusy = (busy: boolean): void => {
    submit.disabled = busy;
    cancel.disabled = busy;
  };
  return { node: form, say, setEntry, setBusy };
}
