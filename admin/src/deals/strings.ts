// The words of the Deals view, German and English. Fixed texts only. The confirm dialog's own
// words are English, as on the other screens. The drop reason ids are those of
// contracts/admin.openapi.yaml; test/deals.test.ts fails if one has no label here.
import { label, language } from '../labels.ts';
import type { Texts } from '../labels.ts';

const TEXTS = {
  menu: { en: 'Deals', de: 'Deals' },
  note: {
    en: 'Read from Awin once a day and published on their own. A removed deal is gone at once and does not come back.',
    de: 'Einmal am Tag von Awin gelesen und von selbst veröffentlicht. Ein entfernter Deal ist sofort weg und kommt nicht wieder.',
  },
  loading: { en: 'Loading', de: 'Wird geladen' },
  empty: { en: 'No deals.', de: 'Keine Deals.' },
  lastRun: { en: 'Last scan', de: 'Letzter Abruf' },
  published: { en: 'Published', de: 'Veröffentlicht' },
  repaired: { en: 'Addresses repaired', de: 'Reparierte Adressen' },
  dropped: { en: 'Left out by the last scan', de: 'Beim letzten Abruf ausgelassen' },
  nothingDropped: { en: 'Nothing was left out.', de: 'Nichts wurde ausgelassen.' },
  stale: {
    en: 'The last scan is older than 36 hours. Check the scan job. After 72 hours the app shows no deals.',
    de: 'Der letzte Abruf ist älter als 36 Stunden. Bitte den Abruf-Job prüfen. Nach 72 Stunden zeigt die App keine Deals mehr.',
  },
  never: { en: 'No scan has succeeded yet.', de: 'Noch kein Abruf war erfolgreich.' },
  shop: { en: 'Shop', de: 'Shop' },
  kind: { en: 'Kind', de: 'Art' },
  code: { en: 'Code', de: 'Code' },
  starts: { en: 'Starts', de: 'Beginn' },
  ends: { en: 'Ends', de: 'Ende' },
  validUntil: { en: 'Valid until', de: 'Gültig bis' },
  link: { en: 'Link', de: 'Link' },
  shown: { en: 'Shown (30 days)', de: 'Gezeigt (30 Tage)' },
  tapped: { en: 'Tapped (30 days)', de: 'Angetippt (30 Tage)' },
  opened: { en: 'Shop opened (30 days)', de: 'Shop geöffnet (30 Tage)' },
  removed: { en: 'Removed', de: 'Entfernt' },
  remove: { en: 'Remove', de: 'Entfernen' },
  removeTitle: { en: 'Remove deal', de: 'Deal entfernen' },
  affected: { en: 'Items affected', de: 'Betroffene Einträge' },
  forGood: { en: 'It cannot be restored.', de: 'Er kann nicht wiederhergestellt werden.' },
} satisfies Readonly<Record<string, Texts>>;

export function dealText(key: keyof typeof TEXTS): string {
  return TEXTS[key][language()];
}

export const KIND_LABELS: Readonly<Record<string, Texts>> = {
  coupon_code: { en: 'Coupon code', de: 'Gutscheincode' },
  partner_link: { en: 'Partner link', de: 'Partnerlink' },
  own_shop_link: { en: 'Own shop link', de: 'Eigener Shop-Link' },
};

export const DROP_REASON_LABELS: Readonly<Record<string, Texts>> = {
  unknown_merchant: { en: 'Merchant not on the list', de: 'Händler nicht auf der Liste' },
  bad_item: { en: 'Unreadable offer', de: 'Unlesbares Angebot' },
  ended: { en: 'Already ended', de: 'Schon abgelaufen' },
  empty_text: { en: 'Text missing', de: 'Text fehlt' },
  not_https: { en: 'Address without https', de: 'Adresse ohne https' },
  foreign_host: { en: 'Address of another website', de: 'Adresse einer anderen Website' },
  bad_address: { en: 'Unusable address', de: 'Unbrauchbare Adresse' },
  link_too_long: { en: 'Link too long', de: 'Link zu lang' },
  unknown_type: { en: 'Unknown offer type', de: 'Unbekannte Angebotsart' },
  bad_code: { en: 'Unusable coupon code', de: 'Unbrauchbarer Gutscheincode' },
  over_limit: { en: 'More than 50 offers', de: 'Mehr als 50 Angebote' },
};

export function dealLabel(table: Readonly<Record<string, Texts>>, id: string): string {
  return table[id]?.[language()] ?? label(id);
}
