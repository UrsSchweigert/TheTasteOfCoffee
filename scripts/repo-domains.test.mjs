// M18-T7 (e): no file outside docs/ and backlog/ names a domain other than the allowed
// placeholders and the hosts the repo already uses. The owner's site domain reaches prod only
// through the GitHub environment secret SITE_DOMAIN (ADR 0094 addendum 2); it must never be
// written into code, tests, scripts, workflows or the site, except the two legal links
// of the app (`withoutLegalLinks`). Run: node --test scripts/repo-domains.test.mjs
//
// What counts as naming a domain:
// - the host of every `scheme://host` in any tracked text file;
// - a bare host name (`name.tld`, a top-level label from TLDS below) in the files a domain would
//   most likely be pasted into: shell scripts, workflows, YAML, JSON, HTML, plain text,
//   Markdown, plists and xcconfig files (not TypeScript, JavaScript, Swift, CSS or string
//   catalogues, whose property chains, selectors and keys such as `self.store` or
//   `header.site` look like host names).
// A new legitimate host goes into ALLOWED_HOSTS in a reviewed pull request; a test fixture uses a
// name under example.org, example.com, `.example`, `.invalid` or `.test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Placeholders (RFC 2606 and RFC 6761) and the AWS service domains. */
const ALLOWED_SUFFIXES = [
  '.example',
  '.invalid',
  '.test',
  '.localhost',
  'example.org',
  'example.com',
  'example.net',
  '.amazonaws.com',
  '.amazoncognito.com',
  '.cloudfront.net',
  '.on.aws',
];

/** Hosts the repository already names (public services, specifications, licences, data sources). */
export const ALLOWED_HOSTS = new Set([
  // The App Store's public review page of the app (M4-T58); the id is set in the xcconfig, never in code.
  'apps.apple.com',
  // Sign in with Apple's token and revoke endpoints, called at account deletion (ADR 0119).
  'appleid.apple.com',
  // Awin's public click address: the only host of a deal link the server builds (ADR 0121, contracts/admin.openapi.yaml).
  'www.awin1.com',
  // Awin's publisher API, called by the daily scan of deals (ADR 0121 point 1).
  'api.awin.com',
  // Awin's product feed, downloaded by the daily scan for the deal bags (ADR 0122 point 1).
  'productdata.awin.com',
  'amazonaws.com',
  'amazoncognito.com',
  'cloudfront.net',
  'code.claude.com',
  // The header line of every vitest snapshot file (characterization tests, M19-T39 to T41).
  'vitest.dev',
  'creativecommons.org',
  // A redirect address that the app's stage config test must reject (not a host the app uses).
  'cupmark.app',
  'coffeedb.pro',
  'www.coffeedb.pro',
  'derschweigert.de',
  'www.derschweigert.de',
  'eslint.org',
  'fal.run',
  'geonames.org',
  'www.geonames.org',
  'www.naturalearthdata.com',
  'raw.githubusercontent.com',
  'github.com',
  'token.actions.githubusercontent.com',
  'json-schema.org',
  'ns.adobe.com',
  'opencollective.com',
  'opendatacommons.org',
  'openfoodfacts.org',
  'images.openfoodfacts.org',
  'world.openfoodfacts.org',
  'overpass-api.de',
  // A made-up mirror in a test of the nearby-shops lookup.
  'overpass.example.eu',
  'overpass.openstreetmap.fr',
  'overpass.private.coffee',
  'registry.npmjs.org',
  'testflight.apple.com',
  'www.apple.com',
  'tidelift.com',
  'www.w3.org',
]);

/** Top-level labels that a bare host name in the scanned file types is checked for. */
const TLDS = ['com', 'net', 'org', 'io', 'app', 'dev', 'de', 'ch', 'eu', 'at', 'coffee', 'cafe', 'co', 'me', 'info', 'site', 'online', 'shop', 'pro', 'cloud', 'xyz', 'tech', 'page', 'store', 'uk', 'fr', 'it', 'nl', 'be', 'es', 'li', 'run'];

const BARE_SCAN = /\.(sh|ya?ml|json|html|txt|md|plist|xcconfig)$|(^|\/)[^./]+$/;
const BINARY = /\.(png|jpe?g|webp|gif|ico|pdf|woff2?|ttf|otf|zip|gz|car|mov|mp4|heic|sqlite|bin)$/i;

const URL_HOST = /\b[a-z][a-z0-9+.-]*:\/\/([A-Za-z0-9.-]+)/g;
const BARE_HOST = new RegExp(`(?<![\\w.@/-])((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:${TLDS.join('|')}))(?![\\w-]|\\.[a-z0-9])`, 'g');

function allowed(host) {
  const h = host.toLowerCase();
  if (ALLOWED_HOSTS.has(h)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  return ALLOWED_SUFFIXES.some((s) => (s.startsWith('.') ? h.endsWith(s) : h === s || h.endsWith(`.${s}`)));
}

/** Every host a file names, by the rules above. */
export function hostsIn(path, text) {
  const found = new Set();
  for (const m of text.matchAll(URL_HOST)) {
    const host = m[1].toLowerCase();
    // Hosts built at run time (`https://cupmark-${stage}...`, `https://$SITE_DOMAIN`) end before a dot.
    if (!host.includes('.') || host.endsWith('.') || host.endsWith('-')) continue;
    // Numeric and hexadecimal address forms in the SSRF tests (`127.1`, `0x7f.0.0.1`) are not names.
    if (!/\.[a-z]{2,63}$/.test(host)) continue;
    found.add(host);
  }
  if (BARE_SCAN.test(path)) {
    for (const m of text.matchAll(BARE_HOST)) found.add(m[1].toLowerCase());
  }
  return [...found];
}

/**
 * The app's two legal links are the one place that names the companion site (owner, 2026-12-24, ADR 0094): their
 * two lines in `ios/Config/*.xcconfig` are not scanned. Every other line of those files is.
 */
export function withoutLegalLinks(path, text) {
  if (!/^ios\/Config\/[^/]+\.xcconfig$/.test(path)) return text;
  return text.replace(/^CUPMARK_(TERMS|PRIVACY)_URL = .*$/gm, '');
}

function trackedFiles() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    // L10n.accessors.json (M19-T51) lists catalogue key ids such as `catalogue.header.coffee`; they are names, not hosts.
    .filter((f) => f !== '' && !f.startsWith('docs/') && !f.startsWith('backlog/') && f !== 'ios/Cupmark/L10n.accessors.json' && !BINARY.test(f));
}

// M19-T32: names of other projects that share the AWS account stay out of the repo (invariant 9).
// docs/design/other-project-names.sha256 lists SHA-256 hashes of lower-case names, so the list does
// not repeat them. A file fails when one of its whole words (letters and digits, lower-cased) hashes
// to a listed value. The owner's own site hosts (ALLOWED_HOSTS) are taken out of the text first.
// docs/, backlog/ and .github/ are not scanned; CLAUDE.md, at the top level, is.
const DENY_LIST = 'docs/design/other-project-names.sha256';

export function loadDeniedHashes(text) {
  return new Set(text.split('\n').map((l) => l.trim()).filter((l) => /^[0-9a-f]{64}$/.test(l)));
}

/** The words of `text` whose hash is in `hashes`, by hash only (never the word itself). */
export function deniedWordCount(text, hashes) {
  // A regex may escape the dots of a host, so backslashes go first.
  let stripped = text.toLowerCase().replaceAll('\\', '');
  for (const host of ALLOWED_HOSTS) stripped = stripped.split(host).join(' ');
  let n = 0;
  for (const word of new Set(stripped.split(/[^a-z0-9]+/))) {
    if (word !== '' && hashes.has(createHash('sha256').update(word).digest('hex'))) n += 1;
  }
  return n;
}


test('no file outside docs/ and backlog/ names a domain other than the placeholders and the known hosts', () => {
  const files = trackedFiles();
  assert.ok(files.length > 500, 'git ls-files listed the repository');
  const problems = [];
  for (const f of files) {
    let text;
    try {
      text = readFileSync(join(root, f), 'utf8');
    } catch {
      continue; // a file deleted in the working tree
    }
    if (text.includes('\0')) continue;
    for (const host of hostsIn(f, withoutLegalLinks(f, text))) if (!allowed(host)) problems.push(`${f}: ${host}`);
  }
  assert.deepEqual(problems, [], 'Unknown domains (use a placeholder under example.org, or add a public host to ALLOWED_HOSTS in a reviewed pull request; never the owner\'s site domain)');
});

test('only the two legal link lines of the app config are left out of the scan', () => {
  const line = 'CUPMARK_TERMS_URL = https:/$()/my-new-site.coffee/terms/';
  assert.equal(withoutLegalLinks('ios/Config/Prod.xcconfig', line), '');
  assert.equal(withoutLegalLinks('ios/Other/Prod.xcconfig', line), line);
  const other = 'CUPMARK_API_URL = https:/$()/my-new-site.coffee';
  assert.equal(withoutLegalLinks('ios/Config/Prod.xcconfig', other), other);
});

test('the scan finds a new domain in each place it looks, and allows the placeholders', () => {
  const unknown = (path, text) => hostsIn(path, text).filter((h) => !allowed(h));
  assert.deepEqual(unknown('scripts/x.sh', 'curl https:' + '//my-new-site.coffee/'), ['my-new-site.coffee']);
  assert.deepEqual(unknown('infra/src/x.ts', "const u = 'https:" + "//shop.my-new-site.de';"), ['shop.my-new-site.de']);
  assert.deepEqual(unknown('.github/workflows/x.yml', 'SITE_DOMAIN: my-new-site.app'), ['my-new-site.app']);
  assert.deepEqual(unknown('site/index.html', '<p>Visit my-new-site.ch today.</p>'), ['my-new-site.ch']);
  assert.deepEqual(unknown('infra/cdk.json', '{"cupmark:siteDomain": "my-new-site.com"}'), ['my-new-site.com']);
  // Placeholders, AWS hosts, run-time hosts and code property chains pass.
  assert.deepEqual(unknown('scripts/x.sh', 'curl https://cupmark-site.example.org/ https://$SITE_DOMAIN https://www.$SITE_DOMAIN'), []);
  assert.deepEqual(unknown('infra/x.json', '"https://abc.execute-api.eu-central-1.amazonaws.com" "d111111abcdef8.cloudfront.net"'), []);
  assert.deepEqual(unknown('infra/src/x.ts', 'this.deps.store.save(); const host = `https://cupmark-${stage}.auth.eu-central-1.amazoncognito.com`;'), []);
  assert.deepEqual(unknown('scripts/x.sh', 'cp site/index.html out/ && echo ok@example.org'), []);
});

test('no file outside docs/, backlog/ and .github/ names another project (hashes in docs/design/other-project-names.sha256)', () => {
  const hashes = loadDeniedHashes(readFileSync(join(root, DENY_LIST), 'utf8'));
  assert.ok(hashes.size >= 1, 'the deny list has entries');
  const problems = [];
  for (const f of trackedFiles()) {
    if (f.startsWith('.github/')) continue;
    let text;
    try {
      text = readFileSync(join(root, f), 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\0')) continue;
    const n = deniedWordCount(text, hashes);
    if (n > 0) problems.push(`${f}: ${n} listed name(s); use a neutral word such as "other-project"`);
  }
  assert.deepEqual(problems, []);
});

test('the deny-list check finds a listed word, whole words only, and ignores the allowed hosts', () => {
  const hashes = new Set([createHash('sha256').update('exampleproject').digest('hex')]);
  assert.equal(deniedWordCount('role/ExampleProject-deploy', hashes), 1);
  assert.equal(deniedWordCount('exampleproject_site and EXAMPLEPROJECT', hashes), 1);
  assert.equal(deniedWordCount('exampleprojects, myexampleproject', hashes), 0);
  assert.equal(deniedWordCount('mail to info@' + [...ALLOWED_HOSTS][0], hashes), 0);
  assert.equal(loadDeniedHashes('# comment\n' + [...hashes][0] + '\nnot-a-hash\n').size, 1);
});
