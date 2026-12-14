// The words of the Tutorials view, German and English. Fixed texts only. The reasons a text is refused are
// the ids of contracts/reference/tutorial-rules.v1.json; test/tutorials-check.test.ts fails when one has no
// sentence here.
import { language } from '../labels.ts';
import type { Lang, Texts } from '../labels.ts';

const TEXTS = {
  menu: { en: 'Tutorials', de: 'Anleitungen' },
  title: { en: 'Tutorials', de: 'Anleitungen' },
  loading: { en: 'Loading', de: 'Lädt' },
  loadError: { en: 'The answer could not be read. Try again.', de: 'Die Antwort konnte nicht gelesen werden. Bitte erneut versuchen.' },
  forbidden: { en: 'This account may not read this.', de: 'Dieses Konto darf das nicht lesen.' },
  limited: { en: 'Too many requests. Try again in a moment.', de: 'Zu viele Anfragen. Bitte gleich noch einmal versuchen.' },
  totalPhotos: { en: '{a} of {b} steps with a photo', de: '{a} von {b} Schritten mit Foto' },
  totalEdited: { en: '{a} of {b} steps with an edited text', de: '{a} von {b} Schritten mit geändertem Text' },
  totalHeroes: { en: '{a} of {b} methods with your own hero picture', de: '{a} von {b} Methoden mit eigenem Titelbild' },
  totalChanges: { en: '{a} methods with unpublished changes', de: '{a} Methoden mit unveröffentlichten Änderungen' },
  revision: { en: 'Published revision', de: 'Veröffentlichte Version' },
  open: { en: 'Open', de: 'Öffnen' },
  unpublished: { en: 'Unpublished changes', de: 'Unveröffentlichte Änderungen' },
  statusSteps: { en: 'Steps', de: 'Schritte' },
  textEdited: { en: 'Text edited', de: 'Text geändert' },
  photo: { en: 'Photo', de: 'Foto' },
  hero: { en: 'Hero picture', de: 'Titelbild' },
  yes: { en: 'yes', de: 'ja' },
  no: { en: 'no', de: 'nein' },
  back: { en: 'Back to the list', de: 'Zurück zur Liste' },
  stepOf: { en: 'Step {a} of {b}', de: 'Schritt {a} von {b}' },
  counter: { en: '{a} of {b} characters', de: '{a} von {b} Zeichen' },
  safetyStep: { en: 'Safety step: the text must keep a word about heat, steam, flame or pressure in each language. This flag cannot be changed here.', de: 'Sicherheitsschritt: Der Text muss in jeder Sprache ein Wort zu Hitze, Dampf, Flamme oder Druck behalten. Dieses Kennzeichen lässt sich hier nicht ändern.' },
  safetyMark: { en: 'Safety', de: 'Sicherheit' },
  reset: { en: 'Reset to shipped text', de: 'Auf mitgelieferten Text zurücksetzen' },
  save: { en: 'Save draft', de: 'Entwurf speichern' },
  saving: { en: 'Saving', de: 'Speichert' },
  saved: { en: 'Draft saved.', de: 'Entwurf gespeichert.' },
  nothingToSave: { en: 'No text changed since the last save.', de: 'Seit dem letzten Speichern wurde kein Text geändert.' },
  discard: { en: 'Discard draft', de: 'Entwurf verwerfen' },
  discardAsk: { en: 'Discard the whole draft of this method, texts and photo changes? The published version stays.', de: 'Den ganzen Entwurf dieser Methode verwerfen, Texte und Fotoänderungen? Die veröffentlichte Version bleibt.' },
  discarded: { en: 'Draft discarded.', de: 'Entwurf verworfen.' },
  publish: { en: 'Publish', de: 'Veröffentlichen' },
  publishChecking: { en: 'Checking what a publish would change', de: 'Prüft, was eine Veröffentlichung ändern würde' },
  publishAsk: { en: 'Publish this draft as revision {a}? Testers see it the next time they open a tutorial online.', de: 'Diesen Entwurf als Version {a} veröffentlichen? Tester sehen ihn, sobald sie online eine Anleitung öffnen.' },
  publishEffect: { en: 'Changes: {a} steps, {b} texts, {c} photos, {d} hero pictures.', de: 'Änderungen: {a} Schritte, {b} Texte, {c} Fotos, {d} Titelbilder.' },
  publishConfirm: { en: 'Yes, publish', de: 'Ja, veröffentlichen' },
  cancel: { en: 'Cancel', de: 'Abbrechen' },
  published: { en: 'Published.', de: 'Veröffentlicht.' },
  publishBlocked: { en: 'Publish is not possible yet:', de: 'Veröffentlichen ist noch nicht möglich:' },
  publishRefused: { en: 'The server refused to publish. Reload the method; the reasons above show what to fix.', de: 'Der Server hat die Veröffentlichung abgelehnt. Lade die Methode neu; die Gründe oben zeigen, was zu beheben ist.' },
  unsavedFirst: { en: 'Save the draft first: there are texts you typed that are not saved.', de: 'Speichere zuerst den Entwurf: Es gibt eingetippte Texte, die nicht gespeichert sind.' },
  pbNoDraft: { en: 'Nothing to publish: there is no draft.', de: 'Nichts zu veröffentlichen: Es gibt keinen Entwurf.' },
  pbNoChange: { en: 'Nothing to publish: the draft is the same as the published version.', de: 'Nichts zu veröffentlichen: Der Entwurf ist gleich der veröffentlichten Version.' },
  pbStale: { en: 'The draft is based on an older revision. Discard it and start again from the published version.', de: 'Der Entwurf beruht auf einer älteren Version. Verwirf ihn und beginne neu mit der veröffentlichten Version.' },
  pbText: { en: 'Step {a}: a text is not allowed ({b}).', de: 'Schritt {a}: Ein Text ist nicht erlaubt ({b}).' },
  pbOneLanguage: { en: 'Step {a}: the text in {b} is still the shipped text but the other language is changed. Change both languages or reset both to the shipped text.', de: 'Schritt {a}: Der Text auf {b} ist noch der mitgelieferte, die andere Sprache aber geändert. Ändere beide Sprachen oder setze beide auf den mitgelieferten Text zurück.' },
  oneLanguageHint: { en: 'This step keeps the shipped text in one language only. Change both languages or reset both, or the draft cannot be published.', de: 'Dieser Schritt behält den mitgelieferten Text nur in einer Sprache. Ändere beide Sprachen oder setze beide zurück, sonst lässt sich der Entwurf nicht veröffentlichen.' },
  langEn: { en: 'English', de: 'Englisch' },
  langDe: { en: 'German', de: 'Deutsch' },
  hintLive: { en: 'Live hint from the shared checker. The server decides when you save.', de: 'Live-Hinweis des gemeinsamen Prüfers. Beim Speichern entscheidet der Server.' },
  textsRefused: { en: 'The server refused the texts of step {a}. Nothing was changed.', de: 'Der Server hat die Texte von Schritt {a} abgelehnt. Es wurde nichts geändert.' },
  stale: { en: 'This method changed since you opened it (for example published in another tab). Reload it. Texts you typed here are not kept.', de: 'Diese Methode hat sich geändert, seit du sie geöffnet hast (zum Beispiel in einem anderen Tab veröffentlicht). Lade sie neu. Hier eingetippte Texte bleiben nicht erhalten.' },
  reload: { en: 'Reload', de: 'Neu laden' },
  saveError: { en: 'The draft could not be saved. Try again.', de: 'Der Entwurf konnte nicht gespeichert werden. Bitte erneut versuchen.' },
  signInAgain: { en: 'Your session ended. Sign in again.', de: 'Die Sitzung ist abgelaufen. Melde dich neu an.' },
  brandReminder: { en: 'Check brand names yourself: nothing checks them automatically.', de: 'Markennamen prüfst du selbst: Nichts prüft sie automatisch.' },
  previewTitle: { en: 'Preview as the app shows it', de: 'Vorschau wie in der App' },
  previewLang: { en: 'Language of the preview', de: 'Sprache der Vorschau' },
  previewHero: { en: 'Picture shipped in the app (AI placeholder)', de: 'In der App mitgelieferte Abbildung (KI-Platzhalter)' },
  photoArea: { en: 'Photo', de: 'Foto' },
  heroArea: { en: 'Hero picture of the method', de: 'Titelbild der Methode' },
  photoYes: { en: 'Photo: yes', de: 'Foto: ja' },
  photoNo: { en: 'Photo: no', de: 'Foto: nein' },
  inDraft: { en: 'in draft, not published yet', de: 'im Entwurf, noch nicht veröffentlicht' },
  heroPlaceholder: { en: 'AI placeholder (shipped in the app) until you replace it', de: 'KI-Platzhalter (in der App mitgeliefert), bis du es ersetzt' },
  heroOwn: { en: 'Your own picture', de: 'Dein eigenes Bild' },
  choose: { en: 'Choose or take a photo', de: 'Foto wählen oder aufnehmen' },
  replace: { en: 'Replace photo', de: 'Foto ersetzen' },
  remove: { en: 'Remove photo', de: 'Foto entfernen' },
  removeHero: { en: 'Remove hero picture (the AI placeholder shows again)', de: 'Titelbild entfernen (der KI-Platzhalter erscheint wieder)' },
  photoReminder: { en: 'No faces, no brand marks, no text on screens.', de: 'Keine Gesichter, keine Markenzeichen, kein Text auf Bildschirmen.' },
  photoWorking: { en: 'Uploading the photo', de: 'Foto wird hochgeladen' },
  photoDone: { en: 'Photo set in the draft.', de: 'Foto im Entwurf gesetzt.' },
  photoRemoved: { en: 'Photo removed from the draft.', de: 'Foto aus dem Entwurf entfernt.' },
  photoUnreadable: { en: 'The photo could not be read or made small enough. The draft is unchanged.', de: 'Das Foto konnte nicht gelesen oder klein genug gemacht werden. Der Entwurf ist unverändert.' },
  photoTarget: { en: 'The server did not give an upload target. The draft is unchanged.', de: 'Der Server hat kein Upload-Ziel gegeben. Der Entwurf ist unverändert.' },
  photoUpload: { en: 'The upload to storage failed. The draft is unchanged.', de: 'Der Upload in den Speicher ist fehlgeschlagen. Der Entwurf ist unverändert.' },
  photoComplete: { en: 'The server could not accept the photo (not a JPEG, too big, or the draft is outdated). The draft is unchanged.', de: 'Der Server konnte das Foto nicht annehmen (kein JPEG, zu groß oder der Entwurf ist veraltet). Der Entwurf ist unverändert.' },
  photoRemoveError: { en: 'The photo could not be removed. The draft is unchanged.', de: 'Das Foto konnte nicht entfernt werden. Der Entwurf ist unverändert.' },
  photoLoadError: { en: 'The picture could not be loaded.', de: 'Das Bild konnte nicht geladen werden.' },
  // Withdrawing a published picture at once (M10-T26a).
  withdraw: { en: 'Withdraw published picture now', de: 'Veröffentlichtes Bild sofort zurückziehen' },
  withdrawHint: { en: 'For a picture that must come down at once (a face or a brand mark by mistake). The app stops showing it right away; the other steps stay.', de: 'Für ein Bild, das sofort weg muss (versehentlich ein Gesicht oder ein Markenzeichen). Die App zeigt es sofort nicht mehr; die anderen Schritte bleiben.' },
  withdrawChecking: { en: 'Checking what withdrawing the picture would change', de: 'Prüft, was das Zurückziehen des Bildes ändern würde' },
  withdrawEffect: { en: 'Changes: {a} published steps lose the picture, {b} hero pictures.', de: 'Änderungen: {a} veröffentlichte Schritte verlieren das Bild, {b} Titelbilder.' },
  withdrawAskRevision: { en: 'Withdraw this picture? The app shows the shipped picture again from revision {a}. The picture cannot come back; to show a photo here again, upload a new one.', de: 'Dieses Bild zurückziehen? Die App zeigt ab Version {a} wieder das mitgelieferte Bild. Das Bild kann nicht zurückkommen; für ein neues Foto hier lädst du ein neues hoch.' },
  withdrawAsk: { en: 'Withdraw this picture? The app can no longer load it. The picture cannot come back.', de: 'Dieses Bild zurückziehen? Die App kann es nicht mehr laden. Das Bild kann nicht zurückkommen.' },
  withdrawConfirm: { en: 'Yes, withdraw', de: 'Ja, zurückziehen' },
  withdrawn: { en: 'Picture withdrawn. The app no longer shows it.', de: 'Bild zurückgezogen. Die App zeigt es nicht mehr.' },
  withdrawGone: { en: 'This picture is not published any more (perhaps already withdrawn). Reload the method.', de: 'Dieses Bild ist nicht mehr veröffentlicht (vielleicht schon zurückgezogen). Lade die Methode neu.' },
  withdrawError: { en: 'The picture could not be withdrawn. Nothing was changed. Try again.', de: 'Das Bild konnte nicht zurückgezogen werden. Es wurde nichts geändert. Bitte erneut versuchen.' },
} as const satisfies Record<string, Texts>;

export type Key = keyof typeof TEXTS;

/** The reasons of the shared checker, in plain words (ids of contracts/reference/tutorial-rules.v1.json). */
export const REASON_TEXTS: Readonly<Record<string, Texts>> = {
  empty: { en: 'The text is empty.', de: 'Der Text ist leer.' },
  too_long: { en: 'The text is too long.', de: 'Der Text ist zu lang.' },
  not_nfc: { en: 'The text is not in Unicode normal form (NFC).', de: 'Der Text ist nicht in der Unicode-Normalform (NFC).' },
  not_trimmed: { en: 'The text starts or ends with a space.', de: 'Der Text beginnt oder endet mit einem Leerzeichen.' },
  stray_space: { en: 'The text has two spaces in a row.', de: 'Der Text hat zwei Leerzeichen hintereinander.' },
  line_break: { en: 'The text has a line break. It is one line.', de: 'Der Text hat einen Zeilenumbruch. Er ist eine Zeile.' },
  control_character: { en: 'The text has a control character.', de: 'Der Text hat ein Steuerzeichen.' },
  bidi_control: { en: 'The text has a text-direction control character.', de: 'Der Text hat ein Steuerzeichen für die Schreibrichtung.' },
  forbidden_pattern: { en: 'No links, addresses or markup: not allowed are ://, www., @, < and >.', de: 'Keine Links, Adressen oder Auszeichnungen: nicht erlaubt sind ://, www., @, < und >.' },
  number_shape: { en: 'A number is only allowed in a range like "10 to 15 g".', de: 'Eine Zahl ist nur in einem Bereich wie "10 bis 15 g" erlaubt.' },
  number_range: { en: 'A range is outside what the reference recipes of this method allow.', de: 'Ein Bereich liegt außerhalb dessen, was die Referenzrezepte dieser Methode erlauben.' },
  number_unit_unclear: { en: 'A gram range must say whether it is coffee or water.', de: 'Ein Gramm-Bereich muss sagen, ob es Kaffee oder Wasser ist.' },
  number_word: { en: 'A number written as a word is not allowed. Write a range with digits.', de: 'Eine Zahl als Wort ist nicht erlaubt. Schreibe einen Bereich mit Ziffern.' },
  ranges_differ: { en: 'The ranges in the English and German texts differ.', de: 'Die Bereiche im englischen und deutschen Text unterscheiden sich.' },
  safety_word_missing: { en: 'A safety step needs a word about heat, steam, flame or pressure.', de: 'Ein Sicherheitsschritt braucht ein Wort zu Hitze, Dampf, Flamme oder Druck.' },
  safety_negated: { en: 'A safety step may not say there is no hazard.', de: 'Ein Sicherheitsschritt darf nicht sagen, dass es keine Gefahr gibt.' },
};

/** The names of the 13 methods; an id without an entry shows as its plain label. */
export const METHOD_TEXTS: Readonly<Record<string, Texts>> = {
  espresso: { en: 'Espresso', de: 'Espresso' },
  moka_pot: { en: 'Moka pot', de: 'Espressokocher (Mokkakanne)' },
  v60: { en: 'V60', de: 'V60' },
  chemex: { en: 'Chemex', de: 'Chemex' },
  kalita: { en: 'Kalita', de: 'Kalita' },
  batch_filter: { en: 'Batch filter', de: 'Filterkaffeemaschine' },
  aeropress: { en: 'AeroPress', de: 'AeroPress' },
  french_press: { en: 'French press', de: 'French Press' },
  cold_brew: { en: 'Cold brew', de: 'Cold Brew' },
  cezve: { en: 'Cezve', de: 'Cezve' },
  siphon: { en: 'Siphon', de: 'Siphon' },
  fully_automatic: { en: 'Fully automatic machine', de: 'Kaffeevollautomat' },
  pod_machine: { en: 'Pod machine', de: 'Kapselmaschine' },
};

export function tt(key: Key, vars: Readonly<Record<string, string | number>> = {}, lang: Lang = language()): string {
  let text: string = TEXTS[key][lang];
  for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value));
  return text;
}

export function textKeys(): readonly Key[] {
  return Object.keys(TEXTS) as Key[];
}

export function textFor(key: Key): Texts {
  return TEXTS[key];
}

export function reasonText(id: string): string {
  return REASON_TEXTS[id]?.[language()] ?? id.replaceAll('_', ' ');
}
