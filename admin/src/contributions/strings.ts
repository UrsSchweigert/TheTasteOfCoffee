// The words of the Contributions view, German and English. Fixed texts only. The confirm dialog
// and the coffee form it opens stay in English, as on the Coffees screen.
import { language } from '../labels.ts';
import type { Lang } from '../labels.ts';

const TEXTS = {
  menu: { en: 'Contributions', de: 'Einreichungen' },
  note: {
    en: 'Submissions of trusted contributors, oldest first, pending unless another state is chosen. Name and maker were typed by the contributor and are shown as plain text. The contributor is shown by code only.',
    de: 'Einreichungen von Mitwirkenden, die ältesten zuerst; ohne andere Auswahl siehst du die wartenden. Name und Hersteller hat die mitwirkende Person eingetippt, sie werden als reiner Text angezeigt. Die Person erscheint nur mit ihrem Code.',
  },
  empty: { en: 'No submissions in this state.', de: 'Keine Einreichungen in diesem Status.' },
  statePending: { en: 'State: pending', de: 'Status: wartend' },
  pending: { en: 'Pending', de: 'Wartend' },
  accepted: { en: 'Accepted', de: 'Angenommen' },
  rejected: { en: 'Rejected', de: 'Abgelehnt' },
  noName: { en: 'No name', de: 'Kein Name' },
  maker: { en: 'Maker', de: 'Hersteller' },
  state: { en: 'State', de: 'Status' },
  code: { en: 'Contributor code', de: 'Mitwirkenden-Code' },
  barcode: { en: 'Barcode', de: 'Barcode' },
  bean: { en: 'Bean', de: 'Kaffee-ID' },
  makerId: { en: 'Maker id', de: 'Hersteller-ID' },
  vocabulary: { en: 'Vocabulary version', de: 'Vokabular-Version' },
  photos: { en: 'Photos', de: 'Fotos' },
  process: { en: 'Process', de: 'Aufbereitung' },
  roast_level: { en: 'Roast level', de: 'Röstgrad' },
  origin: { en: 'Origin', de: 'Herkunft' },
  species: { en: 'Species', de: 'Art' },
  variety: { en: 'Variety', de: 'Varietät' },
  open: { en: 'Open', de: 'Öffnen' },
  back: { en: 'Back to the list', de: 'Zurück zur Liste' },
  loading: { en: 'Loading', de: 'Wird geladen' },
  photoAlt: { en: 'Submitted photo', de: 'Eingereichtes Foto' },
  photoFailed: { en: 'This photo could not be loaded.', de: 'Dieses Foto konnte nicht geladen werden.' },
  usePhoto: { en: 'Use as the coffee’s picture', de: 'Als Bild des Kaffees verwenden' },
  noPicture: { en: 'No picture from this submission', de: 'Kein Bild aus dieser Einreichung' },
  pictureNote: {
    en: 'Accepting or rejecting deletes the submitted photos. Only the photo chosen here is kept.',
    de: 'Beim Annehmen oder Ablehnen werden die eingereichten Fotos gelöscht. Behalten wird nur das Foto, das du hier auswählst.',
  },
  accept: { en: 'Accept', de: 'Annehmen' },
  reject: { en: 'Reject', de: 'Ablehnen' },
  reason: { en: 'Reason', de: 'Grund' },
  chooseReason: { en: 'Choose a reason', de: 'Wähle einen Grund' },
  needReason: { en: 'Choose a reason first.', de: 'Wähle zuerst einen Grund.' },
  copied_text: { en: 'Copied text', de: 'Kopierter Text' },
  not_coffee: { en: 'Not a coffee', de: 'Kein Kaffee' },
  duplicate_barcode: { en: 'Barcode already in use', de: 'Barcode schon vergeben' },
  data_error: { en: 'Wrong data', de: 'Falsche Angaben' },
  person_in_photo: { en: 'Person in a photo', de: 'Person auf einem Foto' },
  owner_decision: { en: 'Own decision', de: 'Eigene Entscheidung' },
  rejectEffect: {
    en: 'The submission becomes rejected and its photos are deleted. Nothing of it is published.',
    de: 'Die Einreichung wird abgelehnt und ihre Fotos werden gelöscht. Nichts davon wird veröffentlicht.',
  },
  rejectConflict: {
    en: 'Nothing was changed: the submission is no longer waiting, or the confirmation ran out.',
    de: 'Es wurde nichts geändert: Die Einreichung wartet nicht mehr, oder die Bestätigung ist abgelaufen.',
  },
  coffeedb: {
    en: 'This submission is about a coffee from CoffeeDB, which cannot be edited. You can only reject it.',
    de: 'Diese Einreichung betrifft einen Kaffee aus CoffeeDB, der nicht bearbeitet werden kann. Du kannst sie nur ablehnen.',
  },
  saved: {
    en: 'Accepted and saved as a draft. Publish it in the Coffees view.',
    de: 'Angenommen und als Entwurf gespeichert. Veröffentliche ihn in der Ansicht Coffees.',
  },
  done: { en: 'Rejected.', de: 'Abgelehnt.' },
  changed: {
    en: 'The entry of this coffee was changed in the meantime. It was loaded again; check it and save.',
    de: 'Der Eintrag dieses Kaffees wurde inzwischen geändert. Er wurde neu geladen; prüfe ihn und speichere.',
  },
  notSaved: {
    en: 'Not saved. The barcode may belong to another coffee, the photo may be larger than 1600 pixels, or the submission is no longer waiting.',
    de: 'Nicht gespeichert. Vielleicht gehört der Barcode zu einem anderen Kaffee, das Foto ist größer als 1600 Pixel, oder die Einreichung wartet nicht mehr.',
  },
} as const satisfies Record<string, Record<Lang, string>>;

export type ContributionTextKey = keyof typeof TEXTS;

export function contributionText(key: ContributionTextKey, lang: Lang = language()): string {
  return TEXTS[key][lang];
}
