// The words of the Contributors view, German and English. Fixed texts only.
import { language } from '../labels.ts';
import type { Lang } from '../labels.ts';

const TEXTS = {
  menu: { en: 'Contributors', de: 'Mitwirkende' },
  note: {
    en: 'A trusted contributor can send in coffees. The person finds their code in the app under Settings, “Help build the coffee database”.',
    de: 'Wer als mitwirkende Person freigeschaltet ist, kann Kaffees einreichen. Den Code findet die Person in der App in den Einstellungen unter „Die Kaffee-Datenbank mit aufbauen“.',
  },
  code: { en: 'Contributor code', de: 'Mitwirkenden-Code' },
  show: { en: 'Show', de: 'Anzeigen' },
  badCode: { en: 'This is not a contributor code. A code has 10 letters and digits, without U.', de: 'Das ist kein Mitwirkenden-Code. Ein Code hat 10 Buchstaben und Ziffern, ohne U.' },
  loading: { en: 'Loading', de: 'Wird geladen' },
  unknown: { en: 'No account has this code.', de: 'Zu diesem Code gibt es kein Konto.' },
  unavailable: { en: 'This server does not offer contributors yet. Try again after the next update.', de: 'Dieser Server bietet Mitwirkende noch nicht an. Versuche es nach dem nächsten Update noch einmal.' },
  forbidden: { en: 'This account may not do this.', de: 'Dieses Konto darf das nicht.' },
  limited: { en: 'Too many requests. Try again in a moment.', de: 'Zu viele Anfragen. Versuche es gleich noch einmal.' },
  failed: { en: 'The answer could not be read. Try again.', de: 'Die Antwort konnte nicht gelesen werden. Versuche es noch einmal.' },
  role: { en: 'Contributor', de: 'Freigeschaltet' },
  consent: { en: 'Agreed to publication', de: 'Der Veröffentlichung zugestimmt' },
  since: { en: 'Contributor since', de: 'Freigeschaltet seit' },
  pending: { en: 'Submissions waiting for review', de: 'Einreichungen, die auf Prüfung warten' },
  yes: { en: 'Yes', de: 'Ja' },
  no: { en: 'No', de: 'Nein' },
  reason: { en: 'Reason', de: 'Grund' },
  give: { en: 'Give the role', de: 'Freischalten' },
  take: { en: 'Take back the role', de: 'Freischaltung zurücknehmen' },
  giveEffect: { en: 'This account can then send in coffees.', de: 'Dieses Konto kann dann Kaffees einreichen.' },
  takeEffect: { en: 'This account can no longer send in coffees. Waiting submissions stay in the queue.', de: 'Dieses Konto kann dann keine Kaffees mehr einreichen. Wartende Einreichungen bleiben in der Liste.' },
  unchanged: { en: 'Nothing would change. Nothing was changed. Close this and load the code again.', de: 'Es würde sich nichts ändern. Es wurde nichts geändert. Schließe das und lade den Code neu.' },
  stale: { en: 'This check is no longer valid. Nothing was changed. Close this and check again.', de: 'Diese Prüfung gilt nicht mehr. Es wurde nichts geändert. Schließe das und prüfe noch einmal.' },
  refused: { en: 'The change could not be made. Nothing was changed. Try again.', de: 'Die Änderung ging nicht. Es wurde nichts geändert. Versuche es noch einmal.' },
  list: { en: 'All contributors', de: 'Alle Mitwirkenden' },
  empty: { en: 'There are no contributors yet.', de: 'Es gibt noch keine Mitwirkenden.' },
  open: { en: 'Open', de: 'Öffnen' },
  more: { en: 'Load more', de: 'Mehr laden' },
} as const satisfies Record<string, Record<Lang, string>>;

export type ContributorTextKey = keyof typeof TEXTS;

export function contributorText(key: ContributorTextKey, lang: Lang = language()): string {
  return TEXTS[key][lang];
}
