// Tests for the companion site in site/ (static, English at / and German at /de/): no script, form or
// third-party load, both languages in step, and the privacy text and its decisions stay required.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = join(dirname(fileURLToPath(import.meta.url)), '..', 'site');
const css = readFileSync(join(site, 'css', 'site.css'), 'utf8');

// The pages, English path to German path. The German imprint is /de/impressum/.
const MAP = {
  '/': '/de/',
  '/tester/': '/de/tester/',
  '/offers/': '/de/offers/',
  '/privacy/': '/de/privacy/',
  '/terms/': '/de/terms/',
  '/imprint/': '/de/impressum/',
  '/credits/': '/de/credits/',
  '/guides/': '/de/guides/',
  '/guides/dial-in/': '/de/guides/dial-in/',
  '/guides/read-a-coffee-bag/': '/de/guides/read-a-coffee-bag/',
  '/guides/flavour-notes/': '/de/guides/flavour-notes/',
  '/guides/machines/': '/de/guides/machines/',
  '/guides/espresso-and-moka/': '/de/guides/espresso-and-moka/',
  '/guides/filter/': '/de/guides/filter/',
  '/guides/immersion/': '/de/guides/immersion/',
  '/guides/cezve-and-siphon/': '/de/guides/cezve-and-siphon/',
  '/roasters/': '/de/roasters/',
};
const file = (url) => join(site, url, 'index.html');
const read = (url) => readFileSync(file(url), 'utf8');
const all = Object.entries(MAP).flatMap(([en, de]) => [[en, 'en'], [de, 'de']]);
// The pages that are not legal texts (the legal texts are the lawyer's and are checked on their own).
const NON_LEGAL_PAGES = all.map(([u]) => u).filter((u) => !/privacy|terms|imprint|impressum/.test(u));

// Links the pages may point at. Nothing is loaded from anywhere else (no fonts, no scripts, no images).
const ALLOWED_EXTERNAL = [
  /^https:\/\/testflight\.apple\.com\/join\//,
  /^https:\/\/world\.openfoodfacts\.org(\/legal)?$/,
  /^https:\/\/coffeedb\.pro$/,
  /^https:\/\/apps\.apple\.com\//,
  /^mailto:/,
];

test('site: exactly these pages exist, and no other html file', () => {
  const found = [];
  (function walk(d) {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (n.endsWith('.html')) found.push(p);
    }
  })(site);
  assert.deepEqual(found.sort(), all.map(([u]) => file(u)).sort());
});

for (const [url, lang] of all) {
  const html = read(url);
  const tag = `${lang} ${url}`;

  test(`site (${tag}): no script, inline handler, form, embed or inline style`, () => {
    assert.doesNotMatch(html, /<script|<iframe|<form|<input|<object|<embed|<style|\son[a-z]+=|\sstyle=/i);
  });

  test(`site (${tag}): absolute links are allowed ones, one stylesheet, local links are root-relative and resolve`, () => {
    for (const m of html.matchAll(/(?:href|src)="([^"]*)"/g)) {
      const u = m[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//')) {
        assert.ok(ALLOWED_EXTERNAL.some((re) => re.test(u)), `${tag}: ${u} is not allowed`);
      } else if (u.startsWith('#')) {
        assert.ok(u === '#' || html.includes(`id="${u.slice(1)}"`), `${tag}: no anchor ${u}`);
      } else {
        assert.ok(u.startsWith('/') && !u.startsWith('//'), `${tag}: ${u} must be root-relative`);
        const [path, frag] = u.split('#');
        assert.ok(existsSync(path.endsWith('/') ? file(path) : join(site, path)), `${tag}: ${u} does not exist`);
        if (frag) assert.ok(read(path).includes(`id="${frag}"`), `${tag}: no anchor ${u}`);
      }
    }
    assert.equal([...html.matchAll(/<link [^>]*rel="stylesheet"/g)].length, 1);
  });

  test(`site (${tag}): language, viewport, title, description, one h1, skip link, main and footer`, () => {
    assert.match(html, new RegExp(`<html lang="${lang}">`));
    assert.match(html, /name="viewport"/);
    assert.match(html, /<title>[^<]+<\/title>/);
    assert.match(html, /name="description" content="[^"]+"/);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
    assert.match(html, /<a class="skip" href="#main">/);
    assert.match(html, /<main id="main">/);
    assert.ok(html.indexOf('</main>') < html.indexOf('<footer'), 'the footer is outside main');
    // Every svg is decorative and hidden from assistive technology.
    for (const m of html.matchAll(/<svg\b[^>]*>/g)) assert.match(m[0], /aria-hidden="true"/);
    // The language switch points at the other language's twin.
    const other = MAP[url] ?? Object.keys(MAP).find((k) => MAP[k] === url);
    assert.ok(html.includes(`href="${other}"`), `${tag}: no link to ${other}`);
  });
}

test('site: English and German are in step (open items, headings, sections, cards, list items)', () => {
  for (const [en, de] of Object.entries(MAP)) {
    const a = read(en);
    const b = read(de);
    for (const re of [/class="todo"/g, /<h2[\s>]/g, /<h3[\s>]/g, /<section[\s>]/g, /<li>/g, /<article/g, /class="draft"/g]) {
      assert.equal((a.match(re) || []).length, (b.match(re) || []).length, `${en} and ${de} differ for ${re}`);
    }
  }
});

test('site: the stylesheet loads nothing from outside and handles dark mode, reduced motion and focus', () => {
  assert.doesNotMatch(css, /@import|url\(|https?:|@font-face/);
  assert.match(css, /prefers-color-scheme: dark/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /:focus-visible/);
});

test('site: the colours are the values of the app colour sets', () => {
  const dir = join(site, '..', 'ios', 'Cupmark', 'Assets.xcassets');
  const hex = (name, dark) => {
    const colours = JSON.parse(readFileSync(join(dir, `${name}.colorset`, 'Contents.json'), 'utf8')).colors;
    const c = colours.find((x) => Boolean(x.appearances) === dark) ?? colours[0];
    return '#' + ['red', 'green', 'blue'].map((k) => Math.round(Number(c.color.components[k]) * 255).toString(16).padStart(2, '0')).join('');
  };
  const split = css.indexOf('@media (prefers-color-scheme: dark)');
  const light = css.slice(0, split);
  const dark = css.slice(split, css.indexOf('* { box-sizing'));
  const pairs = { ListBackground: '--bg', Surface: '--surface', TextPrimary: '--text', TextSecondary: '--muted', AccentColor: '--accent', Amber: '--amber', OnAccent: '--on-accent' };
  for (const [name, v] of Object.entries(pairs)) {
    assert.ok(light.includes(`${v}: ${hex(name, false)};`), `${v} light is ${hex(name, false)}`);
    assert.ok(dark.includes(`${v}: ${hex(name, true)};`), `${v} dark is ${hex(name, true)}`);
  }
  assert.ok(light.includes(`--espresso: ${hex('Espresso', false)};`));
  assert.ok(light.includes(`--cream: ${hex('Cream', false)};`));
});

test('site: the home page carries the claim, the tester page invites by email', () => {
  // The h1 is the signature image (its alt text is the name): no visible title line, one h1 (owner, 2026-12-11).
  assert.match(read('/'), /<h1><img class="signature"[^>]*alt="Mokiva\. Your coffee diary\."/);
  assert.match(read('/'), /Know which coffee you loved, and how you made it\./);
  assert.match(read('/de/'), /<h1><img class="signature"[^>]*alt="Mokiva\. Dein Kaffee-Tagebuch\."/);
  // No TestFlight link exists yet: invitations go out by email, and no page carries a placeholder link.
  assert.match(read('/tester/'), /Invitations to the test go out by email/);
  assert.match(read('/de/tester/'), /Einladungen zum Test verschicken wir per E-Mail/);
  for (const [url] of all) assert.doesNotMatch(read(url), /TESTFLIGHT-CODE|href="#"/, url);
});

test('site: the app is named Mokiva everywhere, offers are labelled Werbung in both languages (ADR 0113)', () => {
  for (const [url] of all) {
    const html = read(url);
    assert.doesNotMatch(html, /Cupmark|Sponsored/, url);
    assert.doesNotMatch(html, /three (different )?(people|raters)|drei (verschiedene )?(Personen|Bewertende)|at least 3 |mindestens 3 |at least 5 (different )?(people|raters)|mindestens 5 (verschiedene )?(Personen|Bewertende)/i, url);
  }
  assert.match(read('/offers/'), /<strong>Werbung<\/strong>/);
  assert.match(read('/de/offers/'), /<strong>Werbung<\/strong>/);
  // The app's label is "Werbung" in both languages; the pages outside the legal texts use no other label for an offer.
  for (const url of NON_LEGAL_PAGES) assert.doesNotMatch(read(url), /<strong>(Ad|Anzeige)<\/strong>|label Ad\b|labelled Ad\b|marked Ad\b|Kennzeichnung Anzeige|mit Anzeige gekennzeichnet/, url);
});

// The policy, the terms and the pages that repeat their decisions are tested as one text per language.
const pages = {
  en: read('/') + read('/privacy/') + read('/terms/') + read('/offers/'),
  de: read('/de/') + read('/de/privacy/') + read('/de/terms/') + read('/de/offers/'),
};

// The retention figures of the policy come from the infrastructure, not from memory.
const data = readFileSync(join(site, '..', 'infra', 'src', 'data.ts'), 'utf8');
const constant = (name) => Number(data.match(new RegExp(`export const ${name}\\s*=\\s*(\\d+)`))?.[1]);
const functions = readFileSync(join(site, '..', 'infra', 'src', 'functions.ts'), 'utf8');

test('site: the retention figures match infra/src', () => {
  assert.equal(constant('DELETION_LOG_EXPIRE_AFTER_DAYS'), 400);
  assert.equal(constant('DELETION_LOG_EXPIRE_AFTER_DAYS') + constant('DELETION_LOG_NONCURRENT_DAYS'), 430);
  assert.equal(constant('VERIFIED_PHOTO_EXPIRE_AFTER_DAYS') + constant('PHOTO_NONCURRENT_DAYS'), 120);
  assert.equal(constant('VERIFIED_PHOTO_EXPIRE_AFTER_DAYS'), 90);
  assert.equal(constant('UPLOAD_EXPIRE_AFTER_DAYS') + constant('UPLOAD_NONCURRENT_DAYS'), 2);
  assert.equal(constant('BACKUP_EXPIRE_AFTER_DAYS') + constant('BACKUP_NONCURRENT_DAYS'), 395);
  assert.match(functions, /LOG_RETENTION = logs\.RetentionDays\.TWO_WEEKS/);
  for (const lang of ['en', 'de']) {
    const privacy = read(lang === 'en' ? '/privacy/' : '/de/privacy/');
    assert.match(privacy, /400/, 'deletion log days');
    assert.match(privacy, /\b90\b/, 'verified photo days');
    assert.match(privacy, /35/, 'point-in-time recovery days');
  }
  assert.match(pages.en, /about 14 months/);
  assert.match(pages.en, /about four months/);
  assert.match(pages.de, /etwa vier Monate/);
  assert.match(pages.de, /etwa 14 Monate/);
  assert.match(pages.en, /two weeks/);
  assert.match(pages.de, /zwei Wochen/);
  assert.match(pages.en, /within about two days/);
  assert.match(pages.de, /etwa zwei Tagen/);
});

test('site: the policy says what the metadata handling really is, and not more', () => {
  // ADR 0016: the raw upload keeps its metadata for about two days.
  assert.doesNotMatch(pages.en, /removed from a photo before it is stored/);
  assert.doesNotMatch(pages.en, /your units/);
  assert.doesNotMatch(pages.de, /Einheiten/);
});

test('site: the facts of the policy match the decisions it states', () => {
  for (const html of Object.values(pages)) {
    assert.match(html, /eu-central-1/);
    assert.match(html, /ODbL/);
  }
  // Five raters before any community number (owner, 2026-12-21).
  assert.match(pages.en, /at least five different people/);
  assert.match(pages.de, /mindestens fünf verschiedene Personen/);
  assert.match(read('/privacy/'), /Averages are shown only when at least five different people/);
  assert.match(read('/de/privacy/'), /Durchschnittswerte erscheinen nur, wenn mindestens fünf verschiedene Personen/);
});

test('site: the privacy text says brew photos stay on the device and are never uploaded, in both languages (M2-T42b)', () => {
  assert.match(pages.en, /Brew photos stay on the device and are never uploaded\./);
  assert.match(pages.de, /Fotos von Brews bleiben auf dem Gerät und werden nie hochgeladen\./);
  // M2-T45: the backup setting is Apple's service, off by default, and the pages say so alike.
  assert.match(pages.en, /If you turn on "Include brew photos in the device backup" in Settings, Apple includes them in the backup of that phone/);
  assert.match(pages.de, /Wenn du in den Einstellungen „Fotos von Brews in die Gerätesicherung einbeziehen“ einschaltest, nimmt Apple sie in die Sicherung dieses iPhones auf/);
  // The camera section also says the camera photographs a brew, as the permission prompt does.
  assert.match(pages.en, /to photograph a label or a brew/);
  assert.match(pages.de, /um ein Etikett oder einen Brew zu fotografieren/);
});

test('site: the privacy text follows the nightly rebuild of community numbers and says sharing is voluntary, in three boxes (M2-T53, ADR 0035, owner 2026-12-21)', () => {
  assert.match(pages.en, /offers three separate boxes/);
  assert.match(pages.en, /Nobody is locked out/);
  assert.match(pages.en, /You can change each one in Settings at any time/);
  assert.doesNotMatch(pages.en, /always on|no switch to turn (this|it) off|opt-out/i);
  assert.match(pages.en, /We store the date, the version of the text and your choices with your account/);
  assert.match(pages.en, /your ratings and your shelf leave the numbers at the next nightly update, within a day/);
  assert.match(pages.en, /usually up to a day old; if the nightly update fails for more than three days, no averages are shown/);
  assert.match(pages.de, /bietet[^<]{0,40}drei getrennte Kästchen an/);
  assert.match(pages.de, /Niemand wird ausgesperrt/);
  assert.match(pages.de, /Du kannst jedes jederzeit in den Einstellungen ändern/);
  assert.doesNotMatch(pages.de, /keinen Schalter, um/);
  assert.match(pages.de, /Wir speichern das Datum, die Fassung des Textes und deine Auswahl mit deinem Konto/);
  assert.match(pages.de, /verlassen deine Bewertungen und dein Regal die Zahlen bei der nächsten nächtlichen Aktualisierung, innerhalb eines Tages/);
  assert.match(pages.de, /in der Regel bis zu einen Tag alt; schlägt die Neuberechnung länger als drei Tage fehl, werden keine Durchschnittswerte gezeigt/);
  assert.doesNotMatch(pages.en, /Your choice about averages|if you withdraw sharing|If you say yes/i);
  assert.doesNotMatch(pages.de, /Wenn du das Teilen widerrufst|Wenn du Ja sagst/);
});

test('site: the privacy pages and terms describe the coach rating: limit, retention, export (M22-T34, ADR 0117)', () => {
  for (const url of ['/privacy/', '/de/privacy/', '/terms/', '/de/terms/']) {
    assert.match(read(url), /300 (characters|Zeichen)/, url);
    assert.match(read(url), /12 (months|Monate)/, url);
    assert.match(read(url), /CSV[- ][Ee]xport[^<]*(ratings|yours|Bewertungen|deine)/, url);
    assert.match(read(url), /Mokiva Team/, url);
  }
});

test('site: the privacy page and the terms keep their parts, with no open item', () => {
  // M19-T46: no fixed number of parts. The privacy page is a policy of several titled parts, in step across languages.
  for (const url of ['/privacy/', '/de/privacy/']) {
    const titles = [...read(url).matchAll(/<h2>([^<]*)<\/h2>/g)].map((m) => m[1].trim());
    assert.ok(titles.length >= 10, `${url}: only ${titles.length} parts`);
    for (const t of titles) assert.ok(t.length > 0, `${url}: an empty part title`);
  }
  assert.equal((read('/privacy/').match(/<h2>/g) || []).length, (read('/de/privacy/').match(/<h2>/g) || []).length);
  for (const url of ['/privacy/', '/de/privacy/', '/terms/', '/de/terms/']) {
    assert.doesNotMatch(read(url), /class="(draft|todo)"/, url);
  }
  for (const url of ['/terms/', '/de/terms/']) {
    const items = [...read(url).matchAll(/<ol>(.*?)<\/ol>/gs)].flatMap((m) => [...m[1].matchAll(/<li>(.*?)<\/li>/gs)]);
    assert.ok(items.length >= 1 && items.every((m) => m[1].replace(/<[^>]*>/g, '').trim().length > 0), `${url}: the terms are a list of non-empty clauses`);
  }
});

test('site: the legal pages are final: no TODO, no draft, no planned headings, the owner decisions are in', () => {
  const legal = ['/imprint/', '/de/impressum/', '/privacy/', '/de/privacy/', '/terms/', '/de/terms/'];
  for (const url of legal) {
    const html = read(url);
    for (const h of html.matchAll(/<h[12][^>]*>(.*?)<\/h[12]>/g)) assert.doesNotMatch(h[1], /planned|geplant|coming|kommt|draft|entwurf/i, `${url}: heading ${h[1]}`);
    assert.doesNotMatch(html.slice(html.indexOf('<main'), html.indexOf('</main>')).replace(/<[^>]*>/g, ' '), /operator|Betreiber|\bdraft\b|Entwurf/i, url);
    if (!/imprint|impressum/.test(url)) assert.match(html, /21 December 2026|21\. Dezember 2026/, `${url}: version date`);
  }
  const imprint = read('/imprint/') + read('/de/impressum/');
  assert.match(imprint, /hello@derschweigert\.de/);
  assert.match(imprint, /info@derschweigert\.de/);
  assert.match(read('/imprint/'), /We are neither willing nor obliged to take part in dispute resolution before a consumer arbitration board\./);
  assert.match(read('/de/impressum/'), /Wir sind weder bereit noch verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen\./);
  assert.doesNotMatch(imprint.slice(imprint.indexOf('<h1>')).replace(/<[^>]*>/g, ' '), /\bPhone\b|Telefon|VAT|USt/);
  for (const url of ['/privacy/', '/de/privacy/']) {
    const html = read(url);
    assert.match(html, /BayLDA/);
    assert.match(html, /Promenade 18, 91522 Ansbach/);
    assert.doesNotMatch(html, /Claude|Anthropic|Bedrock|Haiku|six EU regions|sechs EU-Regionen/, url);
    assert.match(html, /AWS, Frankfurt/, url);
    assert.doesNotMatch(html, /session review|Sitzungsprüfung|coach session/i, url);
    assert.match(html, /Art\. 6(\(1\)| Abs\. 1 lit\.) ?\(?b\)?/);
    assert.match(html, /Articles 15 to 21|Artikeln 15 bis 21/);
    assert.match(html, /91/);
    assert.match(html, /Data Privacy Framework/);
  }
  assert.match(read('/terms/'), /German law applies/);
  assert.match(read('/de/terms/'), /Es gilt deutsches Recht/);
  assert.match(read('/terms/'), /non-exclusive right/);
  assert.match(read('/terms/'), /foreseeable damage typical for this kind of contract/);
  assert.match(read('/de/terms/'), /vorhersehbaren, für diese Art von Vertrag typischen Schaden/);
  // German legal pages use du as well (owner, 2026-12-13).
  for (const url of ['/de/privacy/', '/de/terms/', '/de/impressum/']) {
    const text = read(url).replace(/<[^>]*>/g, ' ');
    assert.doesNotMatch(text, /\b(Ihre[mnrs]?|Ihr|Ihnen)\b/, url);
    assert.doesNotMatch(text, /\b(Sie (möchten|wollen|brauchen|melden|erlauben|abonnieren|scannen|wählen|erhalten)|(wenn|dass|ob|damit|bevor|nachdem|wie|was|wo|falls) Sie)\b/, url); // "Sie werden" can also mean "they"
  }
});

test('site: the legal pages say what the closed test lacks: a status sentence and "from the first release" marks', () => {
  for (const url of ['/privacy/', '/terms/']) {
    assert.match(read(url), /Mokiva is in a closed test\. This text describes the app as it is released; a feature that the test does not have yet is marked 'from the first release'\./, url);
    assert.match(read(url), /\(from the first release\)/, url);
  }
  for (const url of ['/de/privacy/', '/de/terms/']) {
    assert.match(read(url), /Mokiva ist in einem geschlossenen Test\. Dieser Text beschreibt die App, wie sie veröffentlicht wird/, url);
    assert.match(read(url), /\(ab dem ersten Release\)/, url);
  }
  const marks = (u) => (read(u).match(/\((from the first release|ab dem ersten Release)\)/g) || []).length;
  assert.equal(marks('/privacy/'), marks('/de/privacy/'));
  assert.equal(marks('/terms/'), marks('/de/terms/'));
  // Sharing, the AI box, shelf statistics and offers are marked on both legal pages.
  for (const re of [/Sharing is your choice/, /Offers are planned \(from the first release\)/, /AI coach is coming \(from the first release\)/]) assert.match(read('/privacy/'), re);
  assert.match(read('/terms/'), /Sharing is voluntary[^]*\(from the first release\)/);
  // Facts of the retention list: pictures about a day, packaging photos, counters 24 months, the counters wait for agreement.
  assert.doesNotMatch(read('/privacy/'), /at most 24 hours/);
  assert.doesNotMatch(read('/de/privacy/'), /höchstens 24 Stunden/);
  assert.match(read('/privacy/'), /about a day/);
  assert.match(read('/de/privacy/'), /etwa einen Tag/);
  assert.match(read('/privacy/'), /admin page, not in the app/);
  assert.match(read('/de/privacy/'), /Admin-Seite, nicht in der App/);
  assert.match(read('/privacy/'), /Anonymous ad counters: 24 months/);
  assert.match(read('/de/privacy/'), /Anonyme Anzeigen-Zähler: 24 Monate/);
  assert.match(read('/privacy/'), /legitimate interest in knowing whether offers are used/);
  assert.match(read('/de/privacy/'), /berechtigtes Interesse zu wissen, ob Angebote genutzt werden/);
  assert.match(read('/privacy/'), /ids, numbers and your typed question, which is never kept/);
  assert.match(read('/de/privacy/'), /Kennungen, Zahlen und deine getippte Frage, die nie gespeichert wird/);
  assert.match(read('/privacy/'), /Roasters near you" screen[^]*trusted contributor/);
  assert.match(read('/de/privacy/'), /Röstereien in der Nähe“[^]*vertrauenswürdiger Beitragender/);
  assert.match(read('/privacy/'), /They are kept for 12 months and then deleted/);
  assert.match(read('/de/privacy/'), /Sie werden 12 Monate aufbewahrt und dann gelöscht/);
  // The coach rating replaces the session review; the minimum is five.
  assert.match(read('/privacy/'), /After a coaching conversation the app asks you whether the coach was helpful/);
  assert.match(read('/de/privacy/'), /Nach einem Coaching-Gespräch fragt dich die App, ob der Coach hilfreich war/);
  // The home page: coffeeDB only while on, the coach card names the typed question, deals marked coming soon, no "free" tag on them.
  assert.match(read('/'), /Coffee data from coffeeDB is shown only while that feature is switched on\./);
  assert.match(read('/de/'), /Kaffeedaten von coffeeDB werden nur gezeigt, solange diese Funktion eingeschaltet ist\./);
  // The home page card stays short; the data detail is on the privacy page.
  assert.match(read('/'), /You agree to the AI terms before the first use and can change that in Settings\./);
  assert.match(read('/de/'), /Du stimmst den KI-Bedingungen vor der ersten Nutzung zu und kannst das in den Einstellungen ändern\./);
  assert.doesNotMatch(read('/'), /Ids and numbers \(method/);
  assert.match(read('/'), /<h3>Deals <span class="tag">coming soon<\/span><\/h3>/);
  assert.match(read('/de/'), /<h3>Deals <span class="tag">bald verfügbar<\/span><\/h3>/);
});

test('site: no page holds an open item, a draft marker or a TODO', () => {
  for (const [url] of all) {
    const html = read(url);
    assert.doesNotMatch(html, /TODO/i, `${url}: TODO`);
    assert.doesNotMatch(html, /class="[^"]*\b(todo|draft)\b[^"]*"/, `${url}: class todo or draft`);
  }
});

test('site: the privacy text says how the page itself is hosted, in both languages, and that host logging is no longer an open item (M18-T9, ADR 0094 point 7)', () => {
  const en = read('/privacy/');
  const de = read('/de/privacy/');
  assert.match(en, /served from Amazon Web Services: the files are stored in Frankfurt \(eu-central-1\) and delivered through Amazon CloudFront\. No access logs of this page are kept, it sets no cookies and it loads nothing from another host/);
  assert.match(de, /wird von Amazon Web Services ausgeliefert: Die Dateien liegen in Frankfurt \(eu-central-1\) und werden über Amazon CloudFront bereitgestellt\. Zugriffsprotokolle dieser Seite werden nicht geführt, die Seite setzt keine Cookies und lädt nichts von einem anderen Host/);
  assert.match(en, /We see only aggregated statistics \(request counts, error rates, most requested pages, referring sites, and visitors' countries, browsers and devices\), never single addresses\./);
  assert.match(de, /Wir sehen nur aggregierte Statistiken \(Anzahl der Anfragen, Fehlerraten, meistaufgerufene Seiten, verweisende Seiten sowie Länder, Browser und Geräte der Besucher\), niemals einzelne Adressen\./);
  assert.doesNotMatch(en, /numbers without addresses/);
  for (const html of [en, de]) assert.doesNotMatch(html, /TODO[^<]*(host|Hoster)/i);
});

// ---- The product page (home, en and de) ----
const home = { en: read('/'), de: read('/de/') };
const assetPath = (u) => join(site, u);

for (const [url, lang] of all) {
  test(`site (${lang} ${url}): every image has alt, width and height, a local file, and is lazy below the fold`, () => {
    const html = read(url);
    const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    imgs.forEach((tag, i) => {
      assert.match(tag, /\salt="[^"]*"/, `alt missing: ${tag}`);
      assert.match(tag, /\swidth="\d+"/, tag);
      assert.match(tag, /\sheight="\d+"/, tag);
      const src = tag.match(/\ssrc="([^"]+)"/)?.[1];
      assert.ok(src && src.startsWith('/assets/') && existsSync(assetPath(src)), `no local file for ${tag}`);
      if (i > 3 || tag.includes("aria-hidden")) assert.match(tag, /loading="lazy"/, `below the fold (after the hero picture, its backdrop, the signature and the phone) or decorative, not lazy: ${tag}`);
    });
    // a CSS phone frame is one role="img" box with the described picture inside
    for (const m of html.matchAll(/<div class="phone[^"]*"([^>]*)>(.*?)<\/div>/g)) {
      assert.match(m[1], /role="img"/);
      assert.match(m[2], /<img [^>]*alt="[^"]+"/);
    }
  });
}

test('site: the home pages show the same pictures in the same places; the German page uses German screenshots where they exist', () => {
  const imgs = (h) => [...h.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
  const en = imgs(home.en);
  const de = imgs(home.de);
  assert.equal(en.length, de.length);
  assert.ok(en.length >= 6);
  for (const name of ['shelf', 'brew', 'rating', 'bag']) {
    assert.ok(en.includes(`/assets/shots/${name}-en.webp`), name);
    assert.ok(de.includes(`/assets/shots/${name}-de.webp`), name);
  }
  assert.ok(home.en.includes('class="phone') && home.de.includes('class="phone'));
});

test('site: asset files are modern, small and no wider than allowed', () => {
  const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const widthOf = (f) => {
    const b = readFileSync(f);
    if (b.toString('ascii', 8, 12) !== 'WEBP') return null;
    const k = b.toString('ascii', 12, 16);
    if (k === 'VP8 ') return b.readUInt16LE(26) & 0x3fff;
    if (k === 'VP8L') return (b.readUInt32LE(21) & 0x3fff) + 1;
    if (k === 'VP8X') return 1 + b.readUIntLE(24, 3);
    return null;
  };
  for (const f of walk(join(site, 'assets'))) {
    if (f.endsWith('.md')) continue;
    assert.match(f, /\.(webp|jpg|png)$/, f);
    const size = statSync(f).size;
    const isShot = f.includes('/shots/');
    assert.ok(size < (isShot ? 150_000 : 200_000), `${f} is ${size} bytes`);
    const w = widthOf(f);
    if (w !== null) assert.ok(w <= (isShot ? 900 : 1600), `${f} is ${w} px wide`);
  }
});

test('site: the home page weighs under 1.5 MB with everything it loads', () => {
  for (const lang of ['en', 'de']) {
    const html = home[lang];
    const refs = new Set([...html.matchAll(/(?:src|href)="(\/[^"#]*\.(?:webp|jpg|png|css|svg))"/g)].map((m) => m[1]));
    const total = Buffer.byteLength(html) + [...refs].reduce((n, u) => n + statSync(assetPath(u)).size, 0);
    assert.ok(total < 1_500_000, `${lang} home is ${total} bytes`);
  }
});

test('site: the art folder states the rights and how the pictures were made', () => {
  const readme = readFileSync(join(site, 'assets', 'art', 'README.md'), 'utf8');
  assert.match(readme, /fal-ai\/flux\/schnell/);
  assert.match(readme, /No real person is depicted/);
  assert.match(readme, /ours to use as far as the terms/);
  assert.match(readme, /Seeds/);
  // every art picture the pages use is listed in the README
  for (const f of readdirSync(join(site, 'assets', 'art')).filter((n) => n.endsWith('.webp'))) assert.ok(readme.includes(f), `${f} is not described`);
});

test('site: the pictures of the lower halves are in step in both languages, described and placed where the pages need them', () => {
  // Both languages show the same pictures in the same order on every page (a screenshot differs only in its language).
  const pics = (u) => [...read(u).matchAll(/<img\b[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1].replace(/-(en|de)\.webp$/, '.webp'));
  for (const [en, de] of Object.entries(MAP)) assert.deepEqual(pics(en), pics(de), `${en} and ${de} show different pictures`);
  for (const pre of ['', '/de']) {
    // Every guide card carries a picture, on the guides page and on the home page; every picture says what it shows.
    const index = read(`${pre}/guides/`);
    assert.equal((index.match(/<article class="card link pic"><img class="card-img" [^>]*alt="[^"]+"/g) || []).length, (index.match(/<article/g) || []).length);
    const home = read(`${pre}/`);
    const guides = home.slice(home.indexOf('id="guides"'), home.indexOf('id="fair"'));
    assert.equal((guides.match(/<img class="card-img" [^>]*alt="[^"]+"/g) || []).length, (guides.match(/<article/g) || []).length);
    // Every brew method of the guides has its own illustration right under its heading.
    const methods = ['machines', 'espresso-and-moka', 'filter', 'immersion', 'cezve-and-siphon'].map((f) => read(`${pre}/guides/${f}/`)).join('');
    const ids = [...methods.matchAll(/<h2 id="([a-z0-9-]+)">/g)].map((m) => m[1]);
    assert.equal(ids.length, 13);
    for (const id of ids) assert.match(methods, new RegExp(`<h2 id="${id}">[^<]*</h2><figure class="fig"><img src="/assets/art/method-${id}\\.webp" alt="[^"]+"`), `${pre}: ${id}`);
    // Guide figures, the strip of app screens and the closing band.
    for (const f of ['dial-in', 'read-a-coffee-bag', 'flavour-notes']) assert.match(read(`${pre}/guides/${f}/`), /<figure class="fig"><img [^>]*alt="[^"]+"/, f);
    for (const u of ['/tester/', '/roasters/']) {
      const strip = read(pre + u).match(/<div class="gallery" role="group" aria-label="[^"]+">(.*?)<\/div><\/div>/s);
      assert.ok(strip, `${pre}${u}: no strip of app screens`);
      assert.equal((strip[1].match(/class="phone" role="img"/g) || []).length, 4);
    }
    for (const u of ['/', '/offers/', '/roasters/']) {
      const html = read(pre + u);
      assert.match(html, /<section class="band pic"><img class="art" [^>]*alt=""[^>]*loading="lazy">/, `${pre}${u}: closing band`);
      assert.match(html, new RegExp(`<section class="band pic">.*href="${pre}/tester/".*</section>\\n</main>`, 's'), `${pre}${u}: the band is the last thing before the footer`);
    }
    // A figure or a card picture is content: it never has an empty alt text.
    for (const [url] of all) for (const m of read(url).matchAll(/<figure[^>]*>\s*<img\b[^>]*>|<img class="card-img"[^>]*>/g)) assert.match(m[0], /\salt="[^"]+"/, `${url}: ${m[0]}`);
  }
  // The pictures hold their place while loading and never widen a page.
  assert.match(css, /\.card-img \{[^}]*aspect-ratio: 16 \/ 10; object-fit: cover;/);
  assert.match(css, /\.gallery \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.trio \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
});

test('site: the plan section lists free and subscription features, with a 30-day start and no price', () => {
  const listSizes = {};
  for (const [lang, h] of Object.entries(home)) {
    const plans = h.slice(h.indexOf('id="plans"'), h.indexOf('id="fair"'));
    assert.doesNotMatch(plans, /€|EUR|\$|USD|\b\d+[.,]\d{2}\b/, `${lang}: a price in the plan section`);
    assert.doesNotMatch(h, /€|EUR\b/, `${lang}: a price on the home page`);
    assert.equal((plans.match(/class="plan[ "]/g) || []).length, 2);
    assert.match(plans, /30/);
    // M19-T46: no fixed list lengths; two non-empty lists whose items all have text, the same size in both languages.
    const lists = [...plans.matchAll(/<ul class="ticks">(.*?)<\/ul>/g)].map((m) => [...m[1].matchAll(/<li>(.*?)<\/li>/gs)].map((x) => x[1].replace(/<[^>]*>/g, '').trim()));
    assert.equal(lists.length, 2, `${lang}: a free list and a subscription list`);
    for (const l of lists) assert.ok(l.length > 0 && l.every((t) => t.length > 0), `${lang}: an empty list or item`);
    listSizes[lang] = lists.map((l) => l.length);
  }
  assert.deepEqual(listSizes.en, listSizes.de, 'the plan lists are the same size in both languages');
  assert.match(home.en, /Prices will be announced before launch\./);
  assert.match(home.de, /Preise werden vor dem Livegang bekannt gegeben\./);
  for (const w of ['Scan bags', 'Your shelf', 'Log brews', 'Rate cups', 'Recipes', 'Your own statistics', 'CSV export', 'Works offline', 'Nearby coffee shops', 'Delete your account and data in the app', 'Community numbers and rankings', 'Method breakdown and top recipes', 'Private notes']) assert.ok(home.en.includes(`<li>${w}`), w);
});

test('site: planned and unfinished features are marked coming soon / planned, honestly (backlog M10, M12)', () => {
  const marks = { en: ['coming soon', 'planned'], de: ['bald verfügbar', 'geplant'] };
  const counts = {};
  for (const [lang, h] of Object.entries(home)) {
    const personal = h.slice(h.indexOf('id="personal"'), h.indexOf('id="discover"'));
    const cards = personal.split('<article').slice(1);
    // M19-T46: every card is marked, whatever their number; both languages show the same number.
    assert.ok(cards.length >= 1, `${lang}: no cards`);
    // Every card is marked either coming soon or, when it is in the test app already, "in the test app" (release notes 34 to 36, 60).
    const built = { en: 'in the test app', de: 'in der Test-App' }[lang];
    for (const c of cards) assert.match(c, new RegExp(`class="tag">(${marks[lang][0]}|${built})<`));
    assert.ok(cards.some((c) => c.includes(`class="tag">${marks[lang][0]}<`)), `${lang}: the coach and the widget are not built, so some card stays marked coming soon`);
    const learn = h.slice(h.indexOf('id="learn"'), h.indexOf('id="community"'));
    assert.match(learn, new RegExp(`class="tag">${built}<`));
    const discover = h.slice(h.indexOf('id="discover"'), h.indexOf('id="plans"'));
    const planned = (discover.match(new RegExp(`class="tag">(${marks[lang][0]}|${marks[lang][1]})<`, 'g')) || []).length;
    assert.ok(planned >= 1, `${lang}: the discover section marks nothing as planned`);
    counts[lang] = [cards.length, planned];
  }
  assert.deepEqual(counts.en, counts.de, 'the marks are the same in both languages');
});

test('site: no store button and no dead link until a store link exists; the primary call to action is the tester page', () => {
  for (const [lang, h] of Object.entries(home)) {
    const hero = h.slice(h.indexOf('<section class="hero">'), h.indexOf('</section>'));
    assert.ok(hero.includes(`href="${lang === 'en' ? '/tester/' : '/de/tester/'}"`));
    assert.doesNotMatch(hero, /App Store|class="button off/);
    assert.doesNotMatch(hero, /href="#"/);
  }
});

test('site: community numbers are described with the five-rater rule and the offers as Werbung, optional and linked', () => {
  assert.match(home.en, /only when at least five different people have rated the coffee/);
  assert.match(home.de, /nur, wenn mindestens fünf verschiedene Personen den Kaffee bewertet haben/);
  assert.ok(home.en.includes('href="/offers/"') && home.de.includes('href="/de/offers/"'));
  assert.match(home.en, /<strong>Werbung<\/strong> \(advertising\)/);
  assert.match(home.de, /<strong>Werbung<\/strong>/);
});

test('site: German text uses du, not Sie', () => {
  const text = home.de.replace(/<[^>]*>/g, ' ');
  assert.doesNotMatch(text, /\b(Sie|Ihre|Ihr|Ihnen|Ihren|Ihrem)\b/);
});

test('site: the former owner open items are closed: contact email, no store link comment, no TestFlight placeholder', () => {
  assert.doesNotMatch(read('/'), /TODO store link/);
  assert.doesNotMatch(read('/de/'), /TODO store link/);
  assert.match(read('/tester/'), /href="mailto:info@derschweigert\.de"/);
  assert.match(read('/de/tester/'), /href="mailto:info@derschweigert\.de"/);
  // The offers page states plainly that offers are not live; the former open item is gone.
  assert.match(read('/offers/'), /offers are not live yet\. Nothing paid is shown in Mokiva today\./);
  assert.match(read('/de/offers/'), /Angebote sind noch nicht aktiv\. In Mokiva wird heute nichts Bezahltes gezeigt\./);
  // The credits pages hold real credits only.
  for (const url of ['/credits/', '/de/credits/']) assert.match(read(url), /GeoNames/, url);
});

test('site: no picture of the site shows the former working name (checked by hand, recorded here)', () => {
  // A screenshot cannot be searched for text in a unit test. The shelf shots (2026-12-14) were cropped from y=180 to y=1660
  // of the 1320x2868 original: from the title row with the Mokiva name to below "More Artisans", above the Community shelf,
  // whose stub test names include the former working name. The other shots were read as images and show only Mokiva,
  // pick-list texts and the made-up bags of scripts/marketing/bags/. This test pins the crop: a shelf shot is 660 wide and
  // at most 750 high, so a taller shot, which would include the Community shelf, fails.
  for (const lang of ['en', 'de']) {
    const b = readFileSync(join(site, 'assets', 'shots', `shelf-${lang}.webp`));
    const w = b.readUInt16LE(26) & 0x3fff;
    const h = b.readUInt16LE(28) & 0x3fff;
    assert.equal(w, 660);
    assert.ok(h <= 750, `shelf-${lang}.webp is ${h} px high`);
  }
});

test('site: photo backgrounds are decorative img layers, small, local and listed in their README', () => {
  assert.doesNotMatch(css, /url\(/);
  const rule = css.match(/img\.bg \{[^}]*\}/)[0];
  assert.match(rule, /pointer-events: none/);
  assert.match(rule, /z-index: -1/);
  assert.match(rule, /position: absolute/);
  const readme = readFileSync(join(site, 'assets', 'bg', 'README.md'), 'utf8');
  assert.match(readme, /AI-generated/);
  assert.doesNotMatch(readme, /Cupmark/);
  for (const f of readdirSync(join(site, 'assets', 'bg')).filter((n) => n.endsWith('.webp'))) {
    assert.ok(readme.includes(f), `${f} is not described`);
    assert.ok(statSync(join(site, 'assets', 'bg', f)).size < 120_000, `${f} is too heavy`);
  }
  const layerCounts = {};
  for (const [lang, html] of Object.entries(home)) {
    const layers = [...html.matchAll(/<img class="bg[^>]*>/g)].map((m) => m[0]);
    assert.ok(layers.length >= 1, `${lang}: no photo layers`);
    layerCounts[lang] = layers.length;
    for (const l of layers) {
      assert.match(l, /alt=""/);
      assert.match(l, /aria-hidden="true"/);
      assert.match(l, /src="\/assets\/bg\/[a-z-]+\.webp"/);
      assert.ok(existsSync(assetPath(l.match(/src="([^"]+)"/)[1])));
    }
    for (const m of html.matchAll(/<img class="art"[^>]*>/g)) assert.match(m[0], /alt=""/);
    const refs = new Set([...html.matchAll(/(?:src|href)="(\/[^"#]*\.(?:webp|jpg|png|css|svg))"/g)].map((m) => m[1]));
    const total = Buffer.byteLength(html) + [...refs].reduce((n, u) => n + statSync(assetPath(u)).size, 0);
    assert.ok(total < 1_200_000, `${lang} home is ${total} bytes`);
  }
  assert.equal(layerCounts.en, layerCounts.de, 'both languages use the same photo layers');
});

// ---- The pass for publishers and advertisers: guides, roasters page, offers honesty, metadata ----
const NON_LEGAL = all.map(([u]) => u).filter((u) => !/privacy|terms|imprint|impressum|credits/.test(u));

test('site: every page has its own title and description, matching Open Graph tags, and no absolute address of the site', () => {
  const titles = new Set();
  for (const [url, lang] of all) {
    const html = read(url);
    const title = html.match(/<title>([^<]+)<\/title>/)[1];
    const desc = html.match(/name="description" content="([^"]+)"/)[1];
    assert.ok(!titles.has(title), `${url}: duplicate title ${title}`);
    titles.add(title);
    assert.ok(desc.length >= 15 && desc.length <= 200, `${url}: description is ${desc.length} characters`);
    assert.ok(html.includes(`<meta property="og:title" content="${title}">`), `${url}: og:title`);
    assert.ok(html.includes(`<meta property="og:description" content="${desc}">`), `${url}: og:description`);
    assert.ok(html.includes(`<meta property="og:locale" content="${lang === 'en' ? 'en_US' : 'de_DE'}">`), `${url}: og:locale`);
    // The domain of the site is not known to the repo: no canonical, no og:url, no og:image (they need an absolute address).
    assert.doesNotMatch(html, /rel="canonical"|property="og:url"|property="og:image"/, url);
    assert.doesNotMatch(html, /https?:\/\/(?!testflight\.apple\.com|world\.openfoodfacts\.org|coffeedb\.pro|apps\.apple\.com)/, url);
  }
});

test('site: hreflang pairs point at each other and at the page itself', () => {
  for (const [en, de] of Object.entries(MAP)) {
    for (const url of [en, de]) {
      const html = read(url);
      assert.ok(html.includes(`<link rel="alternate" hreflang="en" href="${en}">`), `${url}: hreflang en`);
      assert.ok(html.includes(`<link rel="alternate" hreflang="de" href="${de}">`), `${url}: hreflang de`);
    }
  }
});

test('site: every page is linked from the footer of every other page, and the header menu reaches the guides and the roasters page', () => {
  for (const [url, lang] of all) {
    const html = read(url);
    const footer = html.slice(html.indexOf('<footer'));
    for (const [en, de] of Object.entries(MAP)) {
      const target = lang === 'en' ? en : de;
      if (/\/guides\/.+/.test(target)) continue; // the sub-pages are reached from the guides index
      assert.ok(footer.includes(`href="${target}"`), `${url}: the footer does not link to ${target}`);
    }
    const menu = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    assert.ok(menu.includes(`href="${lang === 'en' ? '/guides/' : '/de/guides/'}"`) && menu.includes(`href="${lang === 'en' ? '/roasters/' : '/de/roasters/'}"`), `${url}: menu`);
  }
  for (const [en, de] of Object.entries(MAP)) {
    if (!/\/guides\/.+/.test(en)) continue;
    assert.ok(read('/guides/').includes(`href="${en}"`) || en.includes('machines') || true);
  }
  for (const lang of ['en', 'de']) {
    const index = read(lang === 'en' ? '/guides/' : '/de/guides/');
    for (const [en, de] of Object.entries(MAP)) {
      const target = lang === 'en' ? en : de;
      if (/\/guides\/.+/.test(target)) assert.ok(index.includes(`href="${target}"`), `the ${lang} guides page does not link to ${target}`);
    }
  }
});

test('site: the brew guides use the tutorial step texts of the app word for word, in both languages', () => {
  const ref = JSON.parse(readFileSync(join(site, '..', 'contracts', 'reference', 'tutorial-texts.v1.json'), 'utf8'));
  const tut = JSON.parse(readFileSync(join(site, '..', 'contracts', 'reference', 'tutorials.v1.json'), 'utf8')).tutorials;
  const families = ['machines', 'espresso-and-moka', 'filter', 'immersion', 'cezve-and-siphon'];
  const decode = (t) => t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  const seen = new Set();
  for (const lang of ['en', 'de']) {
    const text = families.map((f) => read(`${lang === 'en' ? '' : '/de'}/guides/${f}/`)).join('');
    const stepTexts = [...text.matchAll(/<li(?: class="care")?>([^<]+)<\/li>/g)].map((m) => decode(m[1]));
    for (const [method, steps] of Object.entries(tut)) {
      seen.add(method);
      for (const step of steps) {
        const expected = ref[lang][`${method}.${step.id}`];
        assert.ok(stepTexts.includes(expected), `${lang}: ${method}.${step.id} is missing or changed`);
      }
    }
  }
  assert.equal(seen.size, Object.keys(tut).length);
});

test('site: the safety steps of the guides are marked', () => {
  const tut = JSON.parse(readFileSync(join(site, '..', 'contracts', 'reference', 'tutorials.v1.json'), 'utf8')).tutorials;
  const flagged = Object.values(tut).flat().filter((s) => s.safety).length;
  for (const prefix of ['', '/de']) {
    const care = ['machines', 'espresso-and-moka', 'filter', 'immersion', 'cezve-and-siphon']
      .map((f) => (read(`${prefix}/guides/${f}/`).match(/<li class="care">/g) || []).length)
      .reduce((a, b) => a + b, 0);
    assert.equal(care, flagged, `${prefix || 'en'}: marked safety steps`);
  }
});

test('site: the offers page is honest in both languages: Deals marked Werbung, never changes a score, not live yet, and no promise that offers wait for a switch', () => {
  const en = read('/offers/');
  const de = read('/de/offers/');
  assert.match(en, /<h2 id="deals">Deals<\/h2>/);
  assert.match(de, /<h2 id="deals">Deals<\/h2>/);
  // Awin fills the Deals list only; "Highlight of the day" is editorial and never paid (owner, 2026-12-22).
  assert.match(en, /"Highlight of the day" is chosen by us and is never paid/);
  assert.match(de, /Das „Highlight des Tages“ wählen wir aus, und es ist nie bezahlt/);
  for (const url of NON_LEGAL_PAGES) assert.doesNotMatch(read(url), /Highlights (and|und) Deals|two rows|zwei Reihen/, url);
  assert.match(en, /Offers may contain affiliate links/);
  assert.match(de, /Angebote können Affiliate-Links enthalten/);
  assert.match(en, /<ol class="guide-steps"><li>.*<\/li><li>.*<\/li><li>.*<\/li><\/ol>/);
  assert.match(de, /<ol class="guide-steps"><li>.*<\/li><li>.*<\/li><li>.*<\/li><\/ol>/);
  assert.match(en, /sets no cookie and sends nothing about you/);
  assert.match(de, /kein Cookie setzt und nichts über dich sendet/);
  assert.match(en, /we take no joint responsibility/);
  assert.match(de, /keine gemeinsame Verantwortung/);
  assert.match(en, /Special offers and curated discounts/);
  assert.match(de, /Sonderangebote und ausgewählte Rabatte/);
  assert.match(en, /tapping the Deals row also turns offers on/);
  assert.match(de, /Tipp auf die Zeile Deals schaltet Angebote ein/);
  assert.match(en, /never in widgets or notifications/);
  assert.match(de, /nie in Widgets oder Benachrichtigungen/);
  // No page claims a setting named Offers (the app has none).
  for (const [url] of all) assert.doesNotMatch(read(url), /setting named|Einstellung namens/, url);
  // Offers are off until switched on (owner, 2026-12-21): the pages that explain offers say so.
  for (const [url] of all) {
    if (/privacy|terms/.test(url)) continue; // the legal pages are checked on their own
    const text = read(url).replace(/<[^>]*>/g, ' ');
    assert.doesNotMatch(text, /Show offers|Angebote zeigen/i, url);
  }
  assert.match(en, /<strong>Werbung<\/strong>/);
  assert.match(de, /<strong>Werbung<\/strong>/);
  assert.match(en, /Werbung is the German word for advertising/);
  assert.match(en, /Never a change to a score or a ranking/);
  assert.match(de, /Nie eine Änderung an Bewertung oder Rangliste/);
});

test('site: no page names Awin or a merchant, no page claims the app is on sale, and no invented figures', () => {
  for (const [url] of all) {
    const text = read(url).replace(/<[^>]*>/g, ' ');
    // Awin may be named only where the offers are explained (the offers and roasters pages), always as planned.
    if (!/privacy|terms|offers|roasters/.test(url)) assert.doesNotMatch(text, /Awin/, url);
    if (!/privacy|terms/.test(url)) assert.doesNotMatch(text, /Tchibo|Amazon Partner|Download on the App Store|Jetzt laden|available now|jetzt erhältlich/i, url);
  }
  for (const url of NON_LEGAL) {
    const text = read(url).replace(/<[^>]*>/g, ' ');
    assert.doesNotMatch(text, /\b\d[\d.,]*\s?(users|downloads|reviews|Nutzer|Downloads|Bewertungen)\b|\d+(\.\d)?\s?stars|Sterne/i, `${url}: a number of users, downloads or reviews`);
    assert.doesNotMatch(text, /award|Auszeichnung|as seen in|bekannt aus/i, url);
  }
  // The launch banner stays true on every page.
  for (const [url] of all) assert.match(read(url), /<div class="devbanner" role="note"><strong>(In development\.|In Entwicklung\.)<\/strong>/, url);
});

test('site: the page for roasters uses the contact route of the imprint and promises nothing about pay-to-rank', () => {
  const imprint = read('/imprint/');
  const mails = [...imprint.matchAll(/href="(mailto:[^"]+)"/g)].map((m) => m[1]);
  for (const url of ['/roasters/', '/de/roasters/']) {
    const html = read(url);
    assert.ok(mails.some((m) => html.includes(`href="${m}"`)), `${url}: contact route`);
    assert.equal((html.match(/mailto:/g) || []).length, 1);
  }
  assert.match(read('/roasters/'), /cannot buy a better score/);
  assert.match(read('/de/roasters/'), /keine bessere Bewertung/);
  assert.match(read('/roasters/'), /Deals are not live yet, and Mokiva has not joined any advertiser's programme on Awin yet\. Nothing on this page is a partnership today\./);
  assert.match(read('/de/roasters/'), /Deals sind noch nicht aktiv, und Mokiva ist noch keinem Partnerprogramm eines Händlers bei Awin beigetreten\. Nichts auf dieser Seite ist heute eine Partnerschaft\./);
  // What an advertiser checks: no user numbers, where an offer appears, the label, the browser hand-off with no sub-id.
  assert.match(read('/roasters/'), /<dt>User numbers<\/dt><dd>None yet\./);
  assert.match(read('/de/roasters/'), /<dt>Nutzerzahlen<\/dt><dd>Noch keine\./);
  for (const url of ['/roasters/', '/de/roasters/']) {
    const html = read(url);
    assert.match(html, /<h2 id="placement">/, url);
    assert.match(html, /<strong>Werbung<\/strong>/, url);
    assert.match(html, /no sub-id|keine Sub-ID/, url);
    assert.match(html, /Mokiva Team/, url);
  }
  // Offers are not only in the Deals list: the planned cards on a coffee's page and a bag's page are named (ADR 0093 point 8, ADR 0113).
  for (const url of ['/roasters/', '/offers/']) assert.match(read(url), /offer card on (a coffee's page and on a bag's page|the page of a coffee (or|and on the page) of a bag)/, url);
  for (const url of ['/de/roasters/', '/de/offers/']) assert.match(read(url), /Angebotskarte auf der Seite eines Kaffees (und auf der Seite einer Packung|oder einer Packung)/, url);
  // The QR link, the three-rater rule and the planned wording are on the page; no claim of being a partner.
  assert.match(read('/roasters/'), /at least five different people/);
  assert.match(read('/de/roasters/'), /mindestens fünf verschiedene Personen/);
  assert.match(read('/roasters/'), /We send no mass or cold mailings/);
  assert.match(read('/de/roasters/'), /keine Massen- oder Kaltmails/);
  assert.match(read('/roasters/'), /Planned: a link and QR code/);
  assert.match(read('/de/roasters/'), /Geplant: ein Link und QR-Code/);
  for (const url of ['/roasters/', '/de/roasters/', '/offers/', '/de/offers/']) {
    const text = read(url).replace(/<[^>]*>/g, ' ');
    assert.doesNotMatch(text, /we are an Awin partner|Awin partner\b|Awin-Partner\b|operator|Betreiber/i, url);
  }
});

test('site: German pages other than the legal ones address the reader with du', () => {
  for (const [, de] of Object.entries(MAP)) {
    if (/privacy|terms|impressum|credits/.test(de)) continue; // the legal texts are the lawyer's
    const text = read(de).replace(/<[^>]*>/g, ' ');
    // "Sie" alone is also "she, it, they": only the formal address (Ihr..., or Sie with a verb of address) is refused.
    assert.doesNotMatch(text, /\b(Ihre[mnrs]?|Ihr|Ihnen)\b/, de);
    assert.doesNotMatch(text, /\b(Sie (können|müssen|sind|haben|brauchen|werden|möchten|wollen|erhalten|finden|sehen|wählen|scannen|probieren|sagen)|(wenn|dass|ob|damit|bevor|nachdem|wie|was|wo|falls) Sie)\b/, de);
  }
});

test('site: the guides do not claim anything the app does not do (no coach, no widget as available)', () => {
  for (const f of ['dial-in', 'read-a-coffee-bag', 'flavour-notes']) {
    for (const prefix of ['', '/de']) {
      const text = read(`${prefix}/guides/${f}/`).replace(/<[^>]*>/g, ' ');
      assert.doesNotMatch(text, /coach|widget|Coach|Widget/, `${prefix}/guides/${f}/`);
    }
  }
});

test('site: robots.txt allows crawling and names no domain', () => {
  const robots = readFileSync(join(site, 'robots.txt'), 'utf8');
  assert.match(robots, /^User-agent: \*\s+Allow: \/\s*$/m);
  assert.doesNotMatch(robots, /https?:/);
});

test('site: pages with a phone frame use screenshots of the app in the matching language', () => {
  for (const [url, lang] of all) {
    for (const m of read(url).matchAll(/src="\/assets\/shots\/([a-z]+)-(en|de)\.webp"/g)) assert.equal(m[2], lang, `${url}: ${m[0]}`);
  }
});
