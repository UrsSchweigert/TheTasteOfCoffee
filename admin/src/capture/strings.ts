// The words of the capture view, German and English. Fixed texts only; nothing here is typed.
import { language } from '../labels.ts';
import type { Lang } from '../labels.ts';

const TEXTS = {
  menu: { en: 'Shop visit', de: 'Ladenbesuch' },
  title: { en: 'Shop visit', de: 'Ladenbesuch' },
  noStorage: { en: 'This browser cannot keep a queue, so photos cannot be taken here.', de: 'Dieser Browser kann keine Warteschlange speichern, deshalb sind hier keine Fotos möglich.' },
  noticeTitle: { en: 'Packaging only, no people', de: 'Nur Verpackungen, keine Personen' },
  noticeText: {
    en: 'Photograph the bag close up. Keep people, faces and name tags out of the picture. A photo with a person is deleted.',
    de: 'Fotografiere die Packung nah. Keine Personen, Gesichter oder Namensschilder aufs Bild. Ein Foto mit einer Person wird gelöscht.',
  },
  noticeOk: { en: 'Understood', de: 'Verstanden' },
  pickKind: { en: 'What kind of shop?', de: 'Welche Art von Laden?' },
  capture: { en: 'Take photo', de: 'Foto aufnehmen' },
  addPhoto: { en: 'Add photo', de: 'Foto hinzufügen' },
  newBag: { en: 'New bag', de: 'Neue Packung' },
  nextBag: { en: 'Next bag', de: 'Nächste Packung' },
  finishVisit: { en: 'Finish visit', de: 'Besuch beenden' },
  finishAsk: { en: 'Finish this visit? Photos still waiting keep uploading.', de: 'Besuch beenden? Wartende Fotos werden weiter hochgeladen.' },
  deletePhoto: { en: 'Delete photo', de: 'Foto löschen' },
  deletePhotoAsk: { en: 'Delete this photo?', de: 'Dieses Foto löschen?' },
  deleteBag: { en: 'Delete bag', de: 'Packung löschen' },
  deleteBagAsk: { en: 'Delete this bag and all its photos?', de: 'Diese Packung mit allen Fotos löschen?' },
  person: { en: 'Person in photo', de: 'Person im Foto' },
  personAsk: {
    en: 'A person is in this photo? It is removed before upload, or deleted on the server if it is already uploaded.',
    de: 'Eine Person ist im Foto? Es wird vor dem Upload entfernt oder, wenn es schon hochgeladen ist, auf dem Server gelöscht.',
  },
  yes: { en: 'Yes, do it', de: 'Ja, ausführen' },
  cancel: { en: 'Cancel', de: 'Abbrechen' },
  anglePrompt: { en: 'Which side is this? (optional)', de: 'Welche Seite ist das? (optional)' },
  angleSkip: { en: 'Skip', de: 'Überspringen' },
  retry: { en: 'Retry', de: 'Erneut versuchen' },
  bag: { en: 'Bag', de: 'Packung' },
  photo: { en: 'Photo', de: 'Foto' },
  bags: { en: 'Bags', de: 'Packungen' },
  photos: { en: 'Photos', de: 'Fotos' },
  removedPerson: { en: 'Removed (person)', de: 'Entfernt (Person)' },
  bagFull: { en: 'Six photos: this bag is full.', de: 'Sechs Fotos: Die Packung ist voll.' },
  noPhotosYet: { en: 'No photos yet.', de: 'Noch keine Fotos.' },
  unreadable: { en: 'The photo could not be read. Try again.', de: 'Das Foto konnte nicht gelesen werden. Bitte erneut versuchen.' },
  storageWarning: {
    en: 'Photos wait in this browser until the server has them. If the browser clears its storage they are lost: keep this page open until nothing is waiting.',
    de: 'Fotos warten in diesem Browser, bis der Server sie hat. Löscht der Browser seinen Speicher, sind sie weg: Lass diese Seite offen, bis nichts mehr wartet.',
  },
  offline: { en: 'No connection. Photos wait and upload when it is back.', de: 'Keine Verbindung. Fotos warten und werden hochgeladen, sobald sie zurück ist.' },
  signInAgain: { en: 'Your session ended. Sign in again; the photos are kept.', de: 'Die Sitzung ist abgelaufen. Melde dich neu an; die Fotos bleiben erhalten.' },
  offlineSignIn: {
    en: 'You are offline. Sign in when you are connected again. Photos in the queue are kept.',
    de: 'Du bist offline. Melde dich an, sobald du wieder verbunden bist. Fotos in der Warteschlange bleiben erhalten.',
  },
  scanBarcode: { en: 'Scan barcode', de: 'Barcode scannen' },
  barcode: { en: 'Barcode', de: 'Barcode' },
  scanUnreadable: { en: 'The barcode could not be read. Photograph the bag as usual.', de: 'Der Barcode konnte nicht gelesen werden. Fotografiere die Packung wie sonst.' },
  scanInvalid: { en: 'The code read is not valid (check digit). Try again, or photograph the bag as usual.', de: 'Der gelesene Code ist nicht gültig (Prüfziffer). Versuche es erneut oder fotografiere die Packung wie sonst.' },
  knownCoffee: { en: 'Known coffee', de: 'Bekannter Kaffee' },
  knownHint: {
    en: 'The front photo is not needed. Back and detail photos are still welcome; the bag may be closed with none.',
    de: 'Das Foto der Vorderseite ist nicht nötig. Fotos der Rückseite und Details sind weiter willkommen; die Packung darf auch ohne Foto abgeschlossen werden.',
  },
  eanQueued: { en: 'Barcode kept here. It is sent, and looked up, when the connection is back.', de: 'Barcode ist hier gespeichert. Er wird gesendet und nachgeschlagen, sobald die Verbindung zurück ist.' },
  findShop: { en: 'Find my shop', de: 'Meinen Laden finden' },
  findShopBusy: { en: 'Looking for shops nearby...', de: 'Suche Läden in der Nähe...' },
  findShopOr: { en: 'Or pick the kind yourself:', de: 'Oder wähle die Art selbst:' },
  suggestion: { en: 'Suggestion (tap to start the visit)', de: 'Vorschlag (antippen, um den Besuch zu starten)' },
  credit: { en: '© OpenStreetMap contributors', de: '© OpenStreetMap contributors' },
  findDenied: { en: 'The position was not allowed. Pick the kind yourself.', de: 'Die Position wurde nicht erlaubt. Wähle die Art selbst.' },
  findTimeout: { en: 'The position took too long. Pick the kind yourself.', de: 'Die Position hat zu lange gedauert. Wähle die Art selbst.' },
  findUnavailable: { en: 'No position available here. Pick the kind yourself.', de: 'Hier ist keine Position verfügbar. Wähle die Art selbst.' },
  findOffline: { en: 'No connection, so no shop lookup. Pick the kind yourself.', de: 'Keine Verbindung, daher keine Ladensuche. Wähle die Art selbst.' },
  findOff: { en: 'The shop lookup is switched off. Pick the kind yourself.', de: 'Die Ladensuche ist ausgeschaltet. Wähle die Art selbst.' },
  findEmpty: { en: 'No shop found nearby. Pick the kind yourself.', de: 'Kein Laden in der Nähe gefunden. Wähle die Art selbst.' },
  findError: { en: 'The shop lookup failed. Pick the kind yourself.', de: 'Die Ladensuche ist fehlgeschlagen. Wähle die Art selbst.' },
  none: { en: 'Nothing waiting.', de: 'Nichts wartet.' },
} as const;

export type TextKey = keyof typeof TEXTS;

export function t(key: TextKey, lang: Lang = language()): string {
  return TEXTS[key][lang];
}

export function textKeys(): readonly TextKey[] {
  return Object.keys(TEXTS) as TextKey[];
}

export function textFor(key: TextKey): Readonly<Record<Lang, string>> {
  return TEXTS[key];
}
