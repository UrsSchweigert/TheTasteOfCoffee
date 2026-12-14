// Tests for scripts/smoke/site.sh (M18-T4, ADR 0094 points 3, 6 and 7). A fake `curl` answers from a
// route table; there is no network. Run: node --test scripts/site-smoke.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'smoke', 'site.sh');
const work = mkdtempSync(join(tmpdir(), 'cupmark-site-smoke-'));
after(() => rmSync(work, { recursive: true, force: true }));

const HOST = 'site.example.invalid';
const CSP = "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SECURITY = {
  'Content-Security-Policy': CSP,
  'Strict-Transport-Security': 'max-age=63072000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=()',
};
const page = (lang, type = 'text/html') => ({ status: 200, headers: { ...SECURITY, 'Content-Type': type }, body: `<!doctype html><html lang="${lang}">` });

const FAKE_CURL = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.FAKE_DIR;
const routes = JSON.parse(fs.readFileSync(path.join(dir, 'routes.json'), 'utf8'));
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify(args) + '\\n');
let out, dump, format = '', url = '';
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === '-o') out = args[++i];
  else if (a === '-D') dump = args[++i];
  else if (a === '-w') format = args[++i];
  else if (a === '--max-time') i += 1;
  else if (!a.startsWith('-')) url = a;
}
const r = routes[url];
if (!r) { process.stderr.write('curl: (6) Could not resolve host\\n'); process.exit(6); }
const lines = ['HTTP/2 ' + r.status];
for (const [k, v] of Object.entries(r.headers || {})) for (const x of [].concat(v)) lines.push(k + ': ' + x);
fs.writeFileSync(dump, lines.join('\\r\\n') + '\\r\\n\\r\\n');
fs.writeFileSync(out, r.body || '');
process.stdout.write(format.replace('%{http_code}', String(r.status)));
`;
const bin = join(work, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'curl'), FAKE_CURL);
chmodSync(join(bin, 'curl'), 0o755);

/** The routes of a passing site. */
function good() {
  return {
    [`https://${HOST}/`]: page('en'),
    [`https://${HOST}/de/`]: page('de'),
    [`https://${HOST}/css/site.css`]: page('', 'text/css'),
    [`http://${HOST}/`]: { status: 301, headers: { Location: `https://${HOST}/` }, body: '' },
    [`https://${HOST}/does-not-exist-cupmark-smoke/`]: { ...page('en'), status: 404 },
    [`https://${HOST}/README.md`]: { ...page('en'), status: 404 },
    // the legal pages are held back from prod while they carry draft markers (M19-T13)
    [`https://${HOST}/imprint/`]: page('en'),
    [`https://${HOST}/de/impressum/`]: page('de'),
    ...Object.fromEntries(['privacy', 'terms', 'de/privacy', 'de/terms'].map((p) => [`https://${HOST}/${p}/`, { ...page('en'), status: 404 }])),
  };
}

let n = 0;
function run(routes, args = [`https://${HOST}`], env = {}) {
  n += 1;
  const dir = join(work, `run${n}`);
  mkdirSync(dir);
  writeFileSync(join(dir, 'routes.json'), JSON.stringify(routes));
  const r = spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: { PATH: `${bin}:/usr/bin:/bin:${dirname(process.execPath)}`, FAKE_DIR: dir, TMPDIR: dir, ...env },
  });
  return r;
}
const without = (routes, url, header) => {
  const copy = JSON.parse(JSON.stringify(routes));
  delete copy[url].headers[header];
  return copy;
};
const patch = (routes, url, change) => {
  const copy = JSON.parse(JSON.stringify(routes));
  Object.assign(copy[url], change(copy[url]));
  return copy;
};

test('a passing site exits 0 and names every check', () => {
  const r = run(good());
  assert.equal(r.status, 0, r.stderr);
  for (const s of ['ok /', 'ok /de/', 'ok /css/site.css', 'ok http redirect', 'passed']) assert.match(r.stdout, new RegExp(s.replace('/', '\\/')));
});

test('the held-back legal pages (M19-T13): absent in prod is not a failure, and the check never asks for them', () => {
  const routes = good();
  for (const p of ['privacy', 'terms', 'de/privacy', 'de/terms']) {
    routes[`https://${HOST}/${p}/`] = { ...page('en'), status: 404 };
  }
  const r = run(routes);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /privacy and terms pages are checked only when they are published; the imprint must be up/);
  // Behaviour, not source text (M19-T46): the imprint is still required, a missing privacy page is not.
  const noImprint = patch(routes, `https://${HOST}/imprint/`, () => ({ status: 404 }));
  const failed = run(noImprint);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /FAIL: \/imprint\//);
});

test('the imprint must be up: a 404 for /imprint/ or /de/impressum/ fails with its name (M19-T13)', () => {
  for (const [path, lang] of [['/imprint/', 'en'], ['/de/impressum/', 'de']]) {
    const routes = good();
    routes[`https://${HOST}${path}`] = { ...page(lang), status: 404 };
    const r = run(routes);
    assert.equal(r.status, 1);
    assert.match(r.stderr, new RegExp(`FAIL: ${path}: expected 200, got 404`));
  }
});

test('a held-back legal page answers 404 with the security headers; a 404 without them fails (M19-T13)', () => {
  const routes = good();
  routes[`https://${HOST}/de/terms/`] = { status: 404, headers: { 'Content-Type': 'text/html' }, body: '' };
  const r = run(routes);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FAIL: \/de\/terms\/: the content security policy is missing/);
  const cookie = good();
  cookie[`https://${HOST}/privacy/`] = { ...page('en'), status: 404, headers: { ...SECURITY, 'Content-Type': 'text/html', 'Set-Cookie': 'a=b' } };
  assert.equal(run(cookie).status, 1);
});

test('a legal page that is published must answer 200 with the security headers; a broken one fails with its name (M19-T13)', () => {
  const routes = good();
  routes[`https://${HOST}/privacy/`] = { ...page('en'), status: 500 };
  const r = run(routes);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FAIL: \/privacy\/: expected 200 or 404, got 500/);
  const ok = good();
  ok[`https://${HOST}/privacy/`] = page('en');
  assert.equal(run(ok).status, 0);
  const noHeader = good();
  noHeader[`https://${HOST}/privacy/`] = { ...page('en'), headers: { 'Content-Type': 'text/html' } };
  assert.equal(run(noHeader).status, 1);
});

test('a trailing slash on the address is accepted', () => {
  assert.equal(run(good(), [`https://${HOST}/`]).status, 0);
});

test('usage errors exit 2: no argument, http address, a path, a user part', () => {
  for (const args of [[], [`http://${HOST}`], [`https://${HOST}/de/`], ['https://user@h.example'], [`https://${HOST}`, 'x']]) {
    assert.equal(run(good(), args).status, 2, args.join(' '));
  }
});

test('/ must be 200 text/html with lang en', () => {
  let r = run(patch(good(), `https://${HOST}/`, () => ({ status: 503 })));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FAIL: \/: expected 200, got 503/);
  r = run(patch(good(), `https://${HOST}/`, (x) => ({ headers: { ...x.headers, 'Content-Type': 'text/plain' } })));
  assert.match(r.stderr, /FAIL: \/: expected content type text\/html/);
  r = run(patch(good(), `https://${HOST}/`, () => ({ body: '<html lang="de">' })));
  assert.match(r.stderr, /FAIL: \/: the body does not match/);
});

test('/de/ must be lang de', () => {
  const r = run(patch(good(), `https://${HOST}/de/`, () => ({ body: '<html lang="en">' })));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FAIL: \/de\/: the body does not match/);
  const missing = run(patch(good(), `https://${HOST}/de/`, () => ({ status: 404 })));
  assert.match(missing.stderr, /FAIL: \/de\/: expected 200, got 404/);
});

test('/css/site.css must be 200 text/css', () => {
  const r = run(patch(good(), `https://${HOST}/css/site.css`, (x) => ({ headers: { ...x.headers, 'Content-Type': 'text/html' } })));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FAIL: \/css\/site\.css: expected content type text\/css/);
});

test('each security header is required on every answer, the 404s included', () => {
  for (const url of [`https://${HOST}/`, `https://${HOST}/de/`, `https://${HOST}/css/site.css`, `https://${HOST}/README.md`]) {
    const path = url.slice(`https://${HOST}`.length);
    for (const [header, re] of [
      ['Content-Security-Policy', /content security policy/],
      ['Strict-Transport-Security', /Strict-Transport-Security/],
      ['X-Content-Type-Options', /nosniff/],
      ['X-Frame-Options', /X-Frame-Options/],
      ['Referrer-Policy', /Referrer-Policy/],
      ['Permissions-Policy', /Permissions-Policy/],
    ]) {
      const r = run(without(good(), url, header));
      assert.equal(r.status, 1, `${path} ${header}`);
      assert.match(r.stderr, new RegExp(`FAIL: ${path.replace(/[./]/g, '\\$&')}: .*`));
      assert.match(r.stderr, re);
    }
  }
});

test('a different content security policy, HSTS with includeSubDomains or preload, a wrong frame option fail', () => {
  const at = (change) => run(patch(good(), `https://${HOST}/`, (x) => ({ headers: { ...x.headers, ...change } })));
  assert.match(at({ 'Content-Security-Policy': "default-src 'self'" }).stderr, /content security policy/);
  assert.match(at({ 'Content-Security-Policy': `${CSP}; script-src 'self'` }).stderr, /content security policy/);
  assert.match(at({ 'Strict-Transport-Security': 'max-age=300' }).stderr, /two years/);
  assert.match(at({ 'Strict-Transport-Security': 'max-age=63072000; includeSubDomains' }).stderr, /includeSubDomains/);
  assert.match(at({ 'Strict-Transport-Security': 'max-age=63072000; preload' }).stderr, /preload/);
  assert.match(at({ 'X-Frame-Options': 'SAMEORIGIN' }).stderr, /X-Frame-Options/);
  assert.match(at({ 'X-Content-Type-Options': 'sniff' }).stderr, /nosniff/);
  assert.match(at({ 'Referrer-Policy': 'origin' }).stderr, /Referrer-Policy/);
  assert.match(at({ 'Permissions-Policy': 'camera=*' }).stderr, /Permissions-Policy/);
});

test('a Set-Cookie on any answer fails', () => {
  for (const path of ['/', '/de/', '/css/site.css', '/README.md']) {
    const r = run(patch(good(), `https://${HOST}${path}`, (x) => ({ headers: { ...x.headers, 'Set-Cookie': 'a=b' } })));
    assert.equal(r.status, 1, path);
    assert.match(r.stderr, /sets a cookie/);
  }
});

test('http must redirect to https', () => {
  let r = run(patch(good(), `http://${HOST}/`, () => ({ status: 200, headers: {} })));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FAIL: http:\/\/: expected a redirect, got 200/);
  r = run(patch(good(), `http://${HOST}/`, () => ({ headers: { Location: `http://${HOST}/x` } })));
  assert.match(r.stderr, /does not go to https/);
  for (const status of [301, 302, 307, 308]) assert.equal(run(patch(good(), `http://${HOST}/`, () => ({ status }))).status, 0, String(status));
});

test('an unknown path and a markdown path must answer 404', () => {
  let r = run(patch(good(), `https://${HOST}/does-not-exist-cupmark-smoke/`, () => ({ status: 200 })));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /expected 404, got 200/);
  r = run(patch(good(), `https://${HOST}/README.md`, () => ({ status: 200 })));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FAIL: \/README\.md: expected 404, got 200/);
});

test('a failed request is named, and only the first failure is reported', () => {
  const routes = good();
  delete routes[`https://${HOST}/de/`];
  const r = run(routes);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FAIL: \/de\/: the request failed/);
  assert.equal(r.stderr.match(/FAIL/g).length, 1);
  // Two things wrong: the first one in order is the one named.
  const two = patch(patch(good(), `https://${HOST}/`, () => ({ status: 500 })), `https://${HOST}/css/site.css`, () => ({ status: 500 }));
  assert.match(run(two).stderr, /FAIL: \/: /);
});

test('the script reads no AWS credentials, calls no aws, and names no domain', () => {
  const text = readFileSync(script, 'utf8');
  assert.doesNotMatch(text, /\baws\b(?! )|aws (s3|sts|cloudformation|configure)|AWS_(ACCESS|SECRET|PROFILE)/i);
  assert.doesNotMatch(text, /https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/i);
  assert.doesNotMatch(text, /\b\d{12}\b/);
});
