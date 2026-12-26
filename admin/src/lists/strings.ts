// The words of the Lists view, German and English. Fixed texts only. The confirm dialog's own
// words are English, as on the other screens.
import { language } from '../labels.ts';
import type { Lang } from '../labels.ts';

const TEXTS = {
  menu: { en: 'Lists', de: 'Listen' },
  note: {
    en: 'Editorial lists, newest first. The newest published list is the free one.',
    de: 'Redaktionelle Listen, die neuesten zuerst. Die zuletzt veröffentlichte Liste ist die kostenlose.',
  },
  loading: { en: 'Loading', de: 'Wird geladen' },
  empty: { en: 'No lists yet.', de: 'Noch keine Listen.' },
  create: { en: 'New list', de: 'Neue Liste' },
  published: { en: 'Published', de: 'Veröffentlicht' },
  draft: { en: 'Not published', de: 'Nicht veröffentlicht' },
  free: { en: 'Free list', de: 'Kostenlose Liste' },
  count: { en: 'Coffees', de: 'Kaffees' },
  gone: { en: 'Coffees the app no longer shows', de: 'Kaffees, die die App nicht mehr zeigt' },
  edit: { en: 'Edit', de: 'Bearbeiten' },
  publish: { en: 'Publish', de: 'Veröffentlichen' },
  unpublish: { en: 'Unpublish', de: 'Zurückziehen' },
  back: { en: 'Back to the lists', de: 'Zurück zu den Listen' },
  title: { en: 'Title (at most 60 characters)', de: 'Titel (höchstens 60 Zeichen)' },
  blurb: { en: 'Short text (at most 140 characters)', de: 'Kurztext (höchstens 140 Zeichen)' },
  coffees: { en: 'Coffees in the order the app shows', de: 'Kaffees in der Reihenfolge der App' },
  unavailable: { en: 'No longer shown in the app. Remove it before you save.', de: 'Wird in der App nicht mehr gezeigt. Entferne ihn, bevor du speicherst.' },
  unknown: { en: 'Coffee not available', de: 'Kaffee nicht verfügbar' },
  up: { en: 'Up', de: 'Hoch' },
  down: { en: 'Down', de: 'Runter' },
  remove: { en: 'Remove', de: 'Entfernen' },
  maker: { en: 'Maker', de: 'Hersteller' },
  anyMaker: { en: 'Maker: any', de: 'Hersteller: alle' },
  coffee: { en: 'Coffee', de: 'Kaffee' },
  chooseCoffee: { en: 'Choose a coffee', de: 'Wähle einen Kaffee' },
  add: { en: 'Add coffee', de: 'Kaffee hinzufügen' },
  full: { en: 'A list holds at most 50 coffees.', de: 'Eine Liste hat höchstens 50 Kaffees.' },
  catalogue: { en: 'Catalogue names: data by coffeeDB and Open Food Facts.', de: 'Katalognamen: Daten von coffeeDB und Open Food Facts.' },
  save: { en: 'Save', de: 'Speichern' },
  newTitle: { en: 'Save new list', de: 'Neue Liste speichern' },
  needText: {
    en: 'Type a title and a short text, each on one line and within its limit.',
    de: 'Gib einen Titel und einen Kurztext ein, jeweils in einer Zeile und nicht zu lang.',
  },
  needCoffee: { en: 'Add at least one coffee.', de: 'Füge mindestens einen Kaffee hinzu.' },
  createdEffect: { en: 'A new list is saved. It is not published yet.', de: 'Eine neue Liste wird gespeichert. Sie ist noch nicht veröffentlicht.' },
  savedEffect: { en: 'The list is changed. It is not published.', de: 'Die Liste wird geändert. Sie ist nicht veröffentlicht.' },
  liveEffect: { en: 'The list is published: the change shows in the app at once.', de: 'Die Liste ist veröffentlicht: Die Änderung ist sofort in der App zu sehen.' },
  publishEffect: {
    en: 'The app shows this list. It becomes the newest one and therefore the free one.',
    de: 'Die App zeigt diese Liste. Sie wird die neueste und damit die kostenlose.',
  },
  unpublishEffect: { en: 'The app no longer shows this list.', de: 'Die App zeigt diese Liste nicht mehr.' },
  affected: { en: 'Items affected', de: 'Betroffene Einträge' },
  invalidSave: {
    en: 'Not saved: a coffee is no longer shown in the app, a text has a character that is not allowed, or nothing was changed.',
    de: 'Nicht gespeichert: Ein Kaffee wird in der App nicht mehr gezeigt, ein Text hat ein unerlaubtes Zeichen, oder es wurde nichts geändert.',
  },
  invalidPublish: {
    en: 'Nothing was changed: the list has no coffee the app can show, or it is already in that state.',
    de: 'Es wurde nichts geändert: Die Liste hat keinen Kaffee, den die App zeigen kann, oder sie ist schon in diesem Zustand.',
  },
  conflict: {
    en: 'Nothing was changed: the list was changed elsewhere, or the confirmation ran out.',
    de: 'Es wurde nichts geändert: Die Liste wurde woanders geändert, oder die Bestätigung ist abgelaufen.',
  },
  saved: { en: 'Saved.', de: 'Gespeichert.' },
  lost: {
    en: 'The answer was lost, so the change may or may not have been made. Close this and check the lists before you try again.',
    de: 'Die Antwort ging verloren, die Änderung ist vielleicht gespeichert, vielleicht nicht. Schließe dies und prüfe die Listen, bevor du es noch einmal versuchst.',
  },
  checkLists: {
    en: 'The last answer was lost. The lists were loaded again: check whether the change arrived.',
    de: 'Die letzte Antwort ging verloren. Die Listen wurden neu geladen: Prüfe, ob die Änderung angekommen ist.',
  },
  changed: {
    en: 'This list was changed in the meantime. It was loaded again; check it and save.',
    de: 'Diese Liste wurde inzwischen geändert. Sie wurde neu geladen; prüfe sie und speichere.',
  },
} as const satisfies Record<string, Record<Lang, string>>;

export type ListTextKey = keyof typeof TEXTS;

export function listText(key: ListTextKey, lang: Lang = language()): string {
  return TEXTS[key][lang];
}
