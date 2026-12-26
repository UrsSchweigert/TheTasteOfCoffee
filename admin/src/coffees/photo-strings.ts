// The words of the package photo on the coffee form, German and English. Fixed texts only.
import { language } from '../labels.ts';
import type { Lang } from '../labels.ts';

const TEXTS = {
  title: { en: 'Package photo', de: 'Foto der Packung' },
  own: { en: 'Only your own photo of the package, with no people in it', de: 'Nur dein eigenes Foto der Packung, ohne Personen darauf' },
  saveFirst: { en: 'Save the coffee first. Then open “Edit” to add a photo.', de: 'Speichere zuerst den Kaffee. Öffne dann „Edit“, um ein Foto hinzuzufügen.' },
  upload: { en: 'Upload photo', de: 'Foto hochladen' },
  remove: { en: 'Remove picture', de: 'Bild entfernen' },
  retry: { en: 'Try again', de: 'Erneut versuchen' },
  none: { en: 'The draft has no photo of your own.', de: 'Der Entwurf hat kein eigenes Foto.' },
  alt: { en: 'Photo in the draft', de: 'Foto im Entwurf' },
  afterPublish: { en: 'Users see a change of the photo only after “Publish”.', de: 'Nutzer sehen eine Änderung am Foto erst nach „Publish“.' },
  noPreview: { en: 'The photo could not be shown.', de: 'Das Foto konnte nicht angezeigt werden.' },
  working: { en: 'Sending the photo', de: 'Das Foto wird gesendet' },
  added: { en: 'The photo is in the draft.', de: 'Das Foto ist im Entwurf.' },
  removed: { en: 'The photo was removed from the draft.', de: 'Das Foto wurde aus dem Entwurf entfernt.' },
  notPhoto: { en: 'This is not a photo. Choose a photo.', de: 'Das ist kein Foto. Wähle ein Foto.' },
  tooLarge: { en: 'This photo is too large. Choose another one.', de: 'Dieses Foto ist zu groß. Wähle ein anderes.' },
  unreadable: { en: 'This photo could not be read or made small enough. Choose another one.', de: 'Dieses Foto ließ sich nicht lesen oder nicht klein genug machen. Wähle ein anderes.' },
  failed: { en: 'The photo could not be sent. Try again.', de: 'Das Foto konnte nicht gesendet werden. Versuche es noch einmal.' },
  refused: { en: 'The picture was not accepted. Choose another one.', de: 'Das Bild wurde nicht angenommen. Wähle ein anderes.' },
  unchecked: { en: 'The coffee could not be loaded again. Try again.', de: 'Der Kaffee konnte nicht neu geladen werden. Versuche es noch einmal.' },
  changed: { en: 'This coffee was changed in the meantime. It was loaded again; check it and try again.', de: 'Dieser Kaffee wurde inzwischen geändert. Er wurde neu geladen. Prüfe ihn und versuche es noch einmal.' },
  alsoChanged: { en: 'This coffee was also changed in the meantime. It was loaded again; check it.', de: 'Dieser Kaffee wurde inzwischen auch geändert. Er wurde neu geladen. Prüfe ihn.' },
  reopen: { en: 'The coffee could not be loaded again. Close it and open it again.', de: 'Der Kaffee konnte nicht neu geladen werden. Schließe ihn und öffne ihn erneut.' },
  notFound: { en: 'This coffee was not found.', de: 'Dieser Kaffee wurde nicht gefunden.' },
  removeTitle: { en: 'Remove picture', de: 'Bild entfernen' },
  removeEffect: { en: 'The photo is taken out of the draft.', de: 'Das Foto wird aus dem Entwurf genommen.' },
  removeConflict: { en: 'Nothing was changed.', de: 'Es wurde nichts geändert.' },
} as const satisfies Record<string, Record<Lang, string>>;

export function photoText(key: keyof typeof TEXTS, lang: Lang = language()): string {
  return TEXTS[key][lang];
}
