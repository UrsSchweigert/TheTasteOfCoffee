// Tests for scripts/deploy/site-sync.sh (M18-T3, ADR 0094 points 2 and 6). A fake `aws` on the PATH
// records every call; nothing here touches AWS. Run: node --test scripts/site-sync.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'deploy', 'site-sync.sh');
const realSite = join(here, '..', 'site');
const work = mkdtempSync(join(tmpdir(), 'cupmark-site-sync-'));
after(() => rmSync(work, { recursive: true, force: true }));

const ACCOUNT = '111122223333';
const USER_ARN = `arn:aws:iam::${ACCOUNT}:user/CupmarkOperator`;
const ROLE_ARN = `arn:aws:sts::${ACCOUNT}:assumed-role/CupmarkGitHubDeploy/cupmark-deploy-prod`;
const OTHER_ARN = `arn:aws:sts::${ACCOUNT}:assumed-role/Admin/someone`;

const FAKE_AWS = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.FAKE_DIR;
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify(args) + '\\n');
const [svc, cmd] = args;
if (svc === 'configure') { process.stdout.write((process.env.FAKE_CONFIG_REGION || '') + '\\n'); process.exit(process.env.FAKE_CONFIG_REGION ? 0 : 1); }
if (svc === 'sts') { process.stdout.write('${ACCOUNT}\\t' + process.env.FAKE_ARN + '\\n'); process.exit(0); }
if (svc === 'cloudformation') {
  if (process.env.FAKE_DESCRIBE_FAIL) { process.stderr.write('AccessDenied\\n'); process.exit(254); }
  process.stdout.write((process.env.FAKE_BUCKET || '') + '\\n'); process.exit(0);
}
if (svc === 's3api' && cmd === 'put-object') {
  // keep the body: a staged copy is removed when the script ends
  const key = args[args.indexOf('--key') + 1];
  const dest = path.join(dir, 'bodies', key.replace(/\\//g, '__'));
  fs.mkdirSync(path.join(dir, 'bodies'), { recursive: true });
  fs.copyFileSync(args[args.indexOf('--body') + 1], dest);
  process.exit(0);
}
if (svc === 's3api' && cmd === 'list-objects-v2') { process.stdout.write((process.env.FAKE_LIST || 'None') + '\\n'); process.exit(0); }
process.exit(0);
`;
const bin = join(work, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'aws'), FAKE_AWS);
chmodSync(join(bin, 'aws'), 0o755);

let n = 0;
function run(stage, { arn = USER_ARN, env = {}, site = realSite, actions = false, args = [] } = {}) {
  n += 1;
  const dir = join(work, `run${n}`);
  mkdirSync(dir);
  const r = spawnSync('bash', [script, stage, ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:/usr/bin:/bin:${dirname(process.execPath)}`,
      HOME: dir,
      FAKE_DIR: dir,
      FAKE_ARN: arn,
      AWS_REGION: 'eu-central-1',
      FAKE_BUCKET: `cupmark-${stage}-site-${ACCOUNT}`,
      SITE_SYNC_SITE_DIR: site,
      ...(actions ? { GITHUB_ACTIONS: 'true' } : {}),
      ...env,
    },
  });
  const file = join(dir, 'calls.jsonl');
  const calls = existsSync(file)
    ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : [];
  const opt = (c, name) => c[c.indexOf(name) + 1];
  const puts = calls.filter((c) => c[0] === 's3api' && c[1] === 'put-object');
  const deletes = calls.filter((c) => c[0] === 's3api' && c[1] === 'delete-object');
  const bodyOf = (k) => readFileSync(join(dir, 'bodies', k.replace(/\//g, '__')), 'utf8');
  return { ...r, calls, puts, deletes, opt, bodyOf, key: (c) => opt(c, '--key'), changed: puts.length + deletes.length };
}

// The files that must be published for the site in the repo, and the directory copies.
function walk(d, base = d) {
  return readdirSync(d).flatMap((name) => {
    const p = join(d, name);
    return statSync(p).isDirectory() ? walk(p, base) : [p.slice(base.length + 1)];
  });
}
const published = walk(realSite).filter((f) => !f.endsWith('.md') && !f.split('/').pop().startsWith('.'));
const dirCopies = published.filter((f) => f.endsWith('/index.html')).map((f) => f.slice(0, -'index.html'.length));

test('uploads every file of site/ and a <dir>/ copy of each directory index, nothing else', () => {
  const r = run('dev');
  assert.equal(r.status, 0, r.stderr);
  const keys = r.puts.map((c) => r.key(c)).sort();
  assert.deepEqual(keys, [...published, ...dirCopies].sort());
  assert.ok(keys.includes('de/'), 'the German page has the key de/');
  assert.ok(keys.includes('index.html') && keys.includes('de/index.html') && keys.includes('css/site.css'));
  assert.ok(!keys.some((k) => k.endsWith('.md')));
  assert.ok(!keys.includes(''), 'the root has no extra key');
});

test('content type and cache control per file type; the directory copy is text/html', () => {
  const r = run('dev');
  const by = Object.fromEntries(r.puts.map((c) => [r.key(c), c]));
  assert.equal(r.opt(by['index.html'], '--content-type'), 'text/html; charset=utf-8');
  assert.equal(r.opt(by['index.html'], '--cache-control'), 'public, max-age=300');
  assert.equal(r.opt(by['de/'], '--content-type'), 'text/html; charset=utf-8');
  assert.equal(r.opt(by['de/'], '--cache-control'), 'public, max-age=300');
  assert.equal(r.opt(by['css/site.css'], '--content-type'), 'text/css; charset=utf-8');
  assert.equal(r.opt(by['css/site.css'], '--cache-control'), 'public, max-age=300');
  assert.equal(r.opt(by['assets/shots/brew-en.webp'], '--cache-control'), 'public, max-age=86400');
  assert.equal(r.opt(by['favicon.png'], '--content-type'), 'image/png');
  assert.equal(r.opt(by['favicon.png'], '--cache-control'), 'public, max-age=86400');
  for (const c of r.puts) assert.equal(r.opt(c, '--bucket'), `cupmark-dev-site-${ACCOUNT}`);
});

test('the bucket comes from the stack output; CloudFront is never called; the account id is not printed', () => {
  const r = run('dev');
  const describe = r.calls.find((c) => c[0] === 'cloudformation');
  assert.ok(describe.includes('cupmark-dev-core'));
  assert.ok(describe.join(' ').includes('SiteBucketName'));
  assert.ok(!r.calls.some((c) => c[0] === 'cloudfront'));
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(ACCOUNT));
});

test('excludes markdown and dotfiles, uploads nested index pages with their directory key', () => {
  const site = join(work, 'fixture-md');
  mkdirSync(join(site, 'a', 'b'), { recursive: true });
  writeFileSync(join(site, 'index.html'), '<html lang="en"></html>');
  writeFileSync(join(site, 'README.md'), '# notes');
  writeFileSync(join(site, '.DS_Store'), 'x');
  writeFileSync(join(site, 'a', 'NOTES.md'), 'x');
  writeFileSync(join(site, 'a', 'b', 'index.html'), '<html lang="en"></html>');
  const r = run('dev', { site });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.puts.map((c) => r.key(c)).sort(), ['a/b/', 'a/b/index.html', 'index.html']);
});

test('deletes a bucket key that is no longer in site/, keeps the wanted ones', () => {
  const r = run('dev', { env: { FAKE_LIST: 'index.html\told-page/index.html\tde/\tgone.css' } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.deletes.map((c) => r.key(c)).sort(), ['gone.css', 'old-page/index.html']);
  // Deletes come after every upload.
  const lastPut = r.calls.map((c) => c[1]).lastIndexOf('put-object');
  const firstDelete = r.calls.map((c) => c[1]).indexOf('delete-object');
  assert.ok(firstDelete > lastPut);
});

test('an empty bucket deletes nothing', () => {
  const r = run('dev');
  assert.equal(r.deletes.length, 0);
});

test('an unknown stage or no argument exits 2 before any call', () => {
  for (const args of [[], ['staging'], ['dev', 'prod'], ['--allow-drafts'], ['prod', '--allow-drafts', '--allow-drafts'], ['prod', '--allow-draft'], ['prod', '--force']]) {
    const r = spawnSync('bash', [script, ...args], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, FAKE_DIR: work } });
    assert.equal(r.status, 2, args.join(' '));
  }
});

test('a wrong region exits 2 before any change', () => {
  const r = run('dev', { env: { AWS_REGION: 'us-east-1' } });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /eu-central-1/);
  assert.equal(r.changed, 0);
  assert.equal(r.calls.length, 0);
});

test('a missing region falls back to the profile; a profile in another region is refused', () => {
  const noEnv = { AWS_REGION: '', AWS_DEFAULT_REGION: '' };
  const ok = run('dev', { env: { ...noEnv, FAKE_CONFIG_REGION: 'eu-central-1' } });
  assert.equal(ok.status, 0, ok.stderr);
  const bad = run('dev', { env: { ...noEnv, FAKE_CONFIG_REGION: 'eu-west-1' } });
  assert.equal(bad.status, 2);
  assert.equal(bad.changed, 0);
});

test('dev: a caller that is not the operator user exits 2 before any change', () => {
  for (const arn of [OTHER_ARN, ROLE_ARN, `arn:aws:iam::${ACCOUNT}:user/someone-else`]) {
    const r = run('dev', { arn });
    assert.equal(r.status, 2, arn);
    assert.equal(r.changed, 0);
  }
});

test('prod: the deploy role outside GitHub Actions, any other caller, and the operator user are refused', () => {
  for (const [arn, actions] of [[ROLE_ARN, false], [OTHER_ARN, true], [USER_ARN, true]]) {
    const r = run('prod', { arn, actions, site: cleanSite() });
    assert.equal(r.status, 2, `${arn} ${actions}`);
    assert.equal(r.changed, 0);
  }
});

function cleanSite() {
  const site = join(work, `clean${n}`);
  mkdirSync(site, { recursive: true });
  writeFileSync(join(site, 'index.html'), '<html lang="en"><body><p class="lead">Hello</p></body></html>');
  writeFileSync(join(site, 'other.css'), 'body{}');
  return site;
}

test('prod: the deploy role in GitHub Actions uploads to the prod bucket, masks the account, and falls back to the fixed bucket name when stacks are unreadable', () => {
  const r = run('prod', { arn: ROLE_ARN, actions: true, site: cleanSite(), env: { FAKE_DESCRIBE_FAIL: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`::add-mask::${ACCOUNT}`));
  for (const c of r.puts) assert.equal(r.opt(c, '--bucket'), `cupmark-prod-site-${ACCOUNT}`);
  assert.deepEqual(r.puts.map((c) => r.key(c)).sort(), ['index.html', 'other.css']);
  assert.ok(!r.calls.some((c) => c[0] === 'cloudfront'));
});

test('prod: refuses while a page has an open item or a draft marker, before any AWS call', () => {
  for (const marker of ['class="todo"', 'class="draft"', 'class="tag todo"', 'class="draft wide"']) {
    const site = cleanSite();
    writeFileSync(join(site, 'page.html'), `<html><p ${marker}>x</p></html>`);
    const r = run('prod', { arn: ROLE_ARN, actions: true, site });
    assert.equal(r.status, 2, marker);
    assert.match(r.stderr, /page\.html/);
    assert.equal(r.calls.length, 0, 'no AWS call before the refusal');
  }
});

// The owner's override (2026-12-10): --allow-drafts, from the workflow input allow_drafts (default false).
function draftSite() {
  const site = cleanSite();
  mkdirSync(join(site, 'de', 'tester'), { recursive: true });
  writeFileSync(join(site, 'page.html'), '<html><p class="todo">a</p><p class="draft wide">b</p><span class="tag todo">c</span></html>');
  writeFileSync(join(site, 'de', 'tester', 'index.html'), '<html><p class="todo">x</p></html>');
  return site;
}

test('prod --allow-drafts: warns with each file and its number of markers, then publishes', () => {
  const site = draftSite();
  const r = run('prod', { arn: ROLE_ARN, actions: true, site, args: ['--allow-drafts'] });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /WARNING: --allow-drafts/);
  assert.match(r.stderr, /^ {2}site\/page\.html: 3$/m);
  assert.match(r.stderr, /^ {2}site\/de\/tester\/index\.html: 1$/m);
  assert.match(r.stdout, /::warning title=Drafts published::--allow-drafts: 4 open items or draft markers in 2 pages go to prod/);
  assert.deepEqual(r.puts.map((c) => r.key(c)).sort(), ['de/tester/', 'de/tester/index.html', 'index.html', 'other.css', 'page.html']);
  // The caller is still checked with the override.
  assert.ok(r.calls.some((c) => c[0] === 'sts'));
});

test('prod --allow-drafts: the flag may come first; a clean site prints no warning', () => {
  const r = spawnSync('bash', [script, '--allow-drafts', 'prod'], {
    encoding: 'utf8',
    env: { PATH: `${bin}:/usr/bin:/bin:${dirname(process.execPath)}`, HOME: work, FAKE_DIR: mkdtempSync(join(work, 'first-')), FAKE_ARN: ROLE_ARN, AWS_REGION: 'eu-central-1', FAKE_BUCKET: `cupmark-prod-site-${ACCOUNT}`, SITE_SYNC_SITE_DIR: cleanSite(), GITHUB_ACTIONS: 'true' },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr + r.stdout, /WARNING|::warning/);
});

test('prod without --allow-drafts still refuses the same site, before any AWS call, and names the override', () => {
  const r = run('prod', { arn: ROLE_ARN, actions: true, site: draftSite() });
  assert.equal(r.status, 2);
  assert.equal(r.calls.length, 0);
  assert.match(r.stderr, /site\/page\.html/);
  assert.match(r.stderr, /allow_drafts/);
});

test('--allow-drafts is refused for dev, and changes nothing about the caller checks', () => {
  const dev = run('dev', { args: ['--allow-drafts'] });
  assert.equal(dev.status, 2);
  assert.match(dev.stderr, /prod only/);
  assert.equal(dev.calls.length, 0);
  // With the override, a wrong caller is still refused before any change.
  const wrong = run('prod', { arn: OTHER_ARN, actions: true, site: draftSite(), args: ['--allow-drafts'] });
  assert.equal(wrong.status, 2);
  assert.equal(wrong.changed, 0);
});

// M19-T13 (owner, 2026-12-14): a legal page with a marker never goes up, override or not.
const NAV_EN = '<nav><ul><li><a href="/">Home</a></li><li><a href="/privacy/">Privacy</a></li><li><a href="/terms/" aria-current="page">Terms</a></li><li><a href="/imprint/">Imprint</a></li></ul></nav>';
const NAV_DE = '<nav><ul><li><a href="/de/">Start</a></li><li><a href="/de/privacy/">Datenschutz</a></li><li><a href="/de/terms/">Nutzungsbedingungen</a></li><li><a href="/de/impressum/">Impressum</a></li></ul></nav>';
function legalSite({ clean = [] } = {}) {
  const site = cleanSite();
  const put = (rel, body) => {
    mkdirSync(dirname(join(site, rel)), { recursive: true });
    writeFileSync(join(site, rel), body);
  };
  put('index.html', `<html lang="en">${NAV_EN}<p class="actions"><a class="button ghost big" href="/privacy/">Read the privacy page</a></p></html>`);
  put('de/index.html', `<html lang="de">${NAV_DE}<p class="actions"><a class="button ghost big" href="/de/privacy/">Zur Datenschutzseite</a></p></html>`);
  put('tester/index.html', `<html>${NAV_EN}<p class="todo">open</p></html>`);
  for (const rel of ['privacy/index.html', 'terms/index.html', 'imprint/index.html', 'de/privacy/index.html', 'de/terms/index.html', 'de/impressum/index.html']) {
    put(rel, clean.includes(rel) ? '<html><p>done</p></html>' : '<html><p class="draft">draft</p></html>');
  }
  return site;
}
const LEGAL_KEYS = ['privacy/', 'privacy/index.html', 'terms/', 'terms/index.html', 'de/privacy/', 'de/privacy/index.html', 'de/terms/', 'de/terms/index.html'];
const IMPRINT_KEYS = ['imprint/index.html', 'imprint/', 'de/impressum/index.html', 'de/impressum/'];

test('prod --allow-drafts: a draft legal page is never uploaded; a draft non-legal page is (M19-T13)', () => {
  const r = run('prod', { arn: ROLE_ARN, actions: true, site: legalSite(), args: ['--allow-drafts'] });
  assert.equal(r.status, 0, r.stderr);
  const keys = r.puts.map((c) => r.key(c));
  for (const k of LEGAL_KEYS) assert.ok(!keys.includes(k), `${k} must not be uploaded`);
  assert.ok(keys.includes('tester/index.html'), 'the non-legal draft page goes up with the override');
  for (const k of IMPRINT_KEYS) assert.ok(keys.includes(k), `${k}: the imprint is not held back`);
  assert.doesNotMatch(r.stderr, /NOT PUBLISHED[^]*site\/(de\/)?(imprint|impressum)/);
  assert.match(r.stderr, /^ {2}site\/imprint\/index\.html: 1$/m, 'the imprint draft is only warned about');
  assert.match(r.stderr, /NOT PUBLISHED/);
  for (const p of ['privacy', 'terms', 'de/privacy', 'de/terms']) assert.match(r.stderr, new RegExp(`^ {2}site/${p}/index\\.html$`, 'm'));
  assert.match(r.stderr, /^ {2}site\/tester\/index\.html: 1$/m);
});

test('prod --allow-drafts: links to held-back legal pages are removed or greyed, nothing dangles (M19-T13)', () => {
  const r = run('prod', { arn: ROLE_ARN, actions: true, site: legalSite(), args: ['--allow-drafts'] });
  assert.equal(r.status, 0, r.stderr);
  const body = (key) => r.bodyOf(key);
  const keys = new Set(r.puts.map((c) => r.key(c)));
  const en = body('index.html');
  const de = body('de/index.html');
  assert.doesNotMatch(en, /href="\/(privacy|terms)\//);
  assert.doesNotMatch(de, /href="\/de\/(privacy|terms)\//);
  assert.match(en, /<li><a href="\/">Home<\/a><\/li><li><a href="\/imprint\/">Imprint<\/a><\/li><\/ul>/);
  assert.match(de, /<li><a href="\/de\/impressum\/">Impressum<\/a><\/li><\/ul>/);
  assert.match(en, /<span class="button off big" aria-disabled="true">Read the privacy page <span class="tag">coming soon<\/span><\/span>/);
  assert.match(de, /<span class="button off big" aria-disabled="true">Zur Datenschutzseite <span class="tag">bald verfügbar<\/span><\/span>/);
  for (const k of keys) {
    if (!k.endsWith('.html')) continue;
    for (const m of body(k).matchAll(/href="(\/[^"#]*)"/g)) {
      const t = m[1].slice(1);
      assert.ok(keys.has(t === '' ? 'index.html' : t), `${k}: ${m[1]} is not uploaded`);
    }
  }
  // The repo's own pages are not edited: only the staged copy is.
  assert.match(readFileSync(join(realSite, 'index.html'), 'utf8'), /href="\/privacy\/"/);
});

test('prod --allow-drafts: a legal page that is clean is uploaded and its links stay (M19-T13)', () => {
  const all = ['privacy/index.html', 'terms/index.html', 'de/privacy/index.html', 'de/terms/index.html'];
  const r = run('prod', { arn: ROLE_ARN, actions: true, site: legalSite({ clean: all }), args: ['--allow-drafts'] });
  assert.equal(r.status, 0, r.stderr);
  const keys = r.puts.map((c) => r.key(c));
  for (const k of LEGAL_KEYS) assert.ok(keys.includes(k), k);
  assert.doesNotMatch(r.stderr, /NOT PUBLISHED/);
});

test('prod --allow-drafts: only one legal page held back removes only its links; without the override everything is refused (M19-T13)', () => {
  const clean = ['privacy/index.html', 'de/privacy/index.html', 'terms/index.html'];
  const r = run('prod', { arn: ROLE_ARN, actions: true, site: legalSite({ clean }), args: ['--allow-drafts'] });
  assert.equal(r.status, 0, r.stderr);
  const keys = r.puts.map((c) => r.key(c));
  assert.ok(!keys.includes('de/terms/index.html'));
  assert.ok(keys.includes('terms/index.html') && keys.includes('privacy/index.html'));
  const de = r.bodyOf('de/index.html');
  assert.doesNotMatch(de, /href="\/de\/terms\/"/);
  assert.match(de, /href="\/de\/privacy\/"/);
  const none = run('prod', { arn: ROLE_ARN, actions: true, site: legalSite() });
  assert.equal(none.status, 2);
  assert.equal(none.calls.length, 0);
});

test('prod --allow-drafts on the real site/: no draft legal page goes up and no uploaded page links to a held-back one (M19-T13)', () => {
  const legal = ['privacy', 'terms', 'de/privacy', 'de/terms'].map((d) => `${d}/index.html`);
  const held = legal.filter((f) => /class="([^"]*\s)?(todo|draft)(\s[^"]*)?"/.test(readFileSync(join(realSite, f), 'utf8')));
  const r = run('prod', { arn: ROLE_ARN, actions: true, args: ['--allow-drafts'] });
  assert.equal(r.status, 0, r.stderr);
  const keys = new Set(r.puts.map((c) => r.key(c)));
  for (const k of ['imprint/index.html', 'de/impressum/index.html']) assert.ok(keys.has(k), `${k} stays live`);
  for (const f of held) {
    assert.ok(!keys.has(f) && !keys.has(f.slice(0, -'index.html'.length)), `${f} must not go up`);
    assert.match(r.stderr, new RegExp(`site/${f.replace('.', '\\.')}`));
  }
  for (const k of keys) {
    if (!k.endsWith('.html')) continue;
    for (const m of r.bodyOf(k).matchAll(/href="(\/[^"#]*)"/g)) {
      const t = m[1].slice(1);
      assert.ok(keys.has(t === '' ? 'index.html' : t), `${k}: ${m[1]} is not uploaded`);
    }
  }
});

test('marker forms: single-quoted, unquoted and extra classes hold a legal page back; drafty and no-draft are no markers (M19-T13)', () => {
  const forms = ["<p class='draft'>x</p>", '<p class=draft>x</p>', "<p class='a todo b'>x</p>", '<p CLASS = "a  draft">x</p>', '<p class=todo>x</p>', '<p class=draft/>x</p>'];
  for (const form of forms) {
    const site = legalSite({ clean: ['privacy/index.html', 'terms/index.html', 'de/privacy/index.html', 'de/terms/index.html', 'imprint/index.html', 'de/impressum/index.html'] });
    writeFileSync(join(site, 'terms', 'index.html'), `<html>${form}</html>`);
    const refused = run('prod', { arn: ROLE_ARN, actions: true, site, args: [] });
    assert.equal(refused.status, 2, form);
    const r = run('prod', { arn: ROLE_ARN, actions: true, site, args: ['--allow-drafts'] });
    assert.equal(r.status, 0, `${form}: ${r.stderr}`);
    const keys = r.puts.map((c) => r.key(c));
    assert.ok(!keys.includes('terms/index.html') && !keys.includes('terms/'), `${form} must be held back`);
    assert.match(r.stderr, /NOT PUBLISHED[^]*site\/terms\/index\.html/);
  }
  for (const form of ['<p class="drafty">x</p>', '<p class="no-draft todos">x</p>', "<p class='predraft'>x</p>", '<p class=drafts>x</p>', '<p data-class="draft">x</p>']) {
    const site = cleanSite();
    mkdirSync(join(site, 'terms'), { recursive: true });
    writeFileSync(join(site, 'terms', 'index.html'), `<html>${form}</html>`);
    const r = run('prod', { arn: ROLE_ARN, actions: true, site });
    assert.equal(r.status, 0, `${form} is no marker: ${r.stderr}`);
    assert.ok(r.puts.some((c) => r.key(c) === 'terms/index.html'));
  }
});

test('a surviving link to a held-back page in any form stops the upload before any AWS call (M19-T13)', () => {
  const probes = [
    '<a href="/privacy/#cookies">x</a>',
    '<a href="/privacy">x</a>',
    '<a href="https://example.invalid/privacy/">x</a>',
    '<a href="/privacy/index.html">x</a>',
    "<a href='/privacy/?a=1'>x</a>",
    '<a href="//example.invalid/privacy">x</a>',
    '<meta property="og:url" content="https://example.invalid/privacy/">',
  ];
  for (const probe of probes) {
    // not in a menu entry or button the rewrite understands
    const site = legalSite();
    writeFileSync(join(site, 'other.html'), `<html><p>${probe}</p></html>`);
    const r = run('prod', { arn: ROLE_ARN, actions: true, site, args: ['--allow-drafts'] });
    assert.equal(r.status, 2, probe);
    assert.equal(r.calls.length, 0, 'no AWS call');
    assert.match(r.stderr, /held-back page .* is left in other\.html/);
  }
  // other text files too
  for (const [name, body] of [['sitemap.xml', '<urlset><url><loc>https://example.invalid/privacy/</loc></url></urlset>'], ['links.txt', 'see /privacy/ here'], ['x.json', '{"u": "/privacy/index.html"}']]) {
    const site = legalSite();
    writeFileSync(join(site, name), body);
    const r = run('prod', { arn: ROLE_ARN, actions: true, site, args: ['--allow-drafts'] });
    assert.equal(r.status, 2, name);
    assert.equal(r.calls.length, 0);
    assert.ok(r.stderr.includes(`is left in ${name}`), r.stderr);
  }
});

test('the rewrite also removes menu entries and greys buttons written with other link forms (M19-T13)', () => {
  const site = legalSite();
  writeFileSync(join(site, 'index.html'), `<html lang="en"><nav><ul><li><a href="/">Home</a></li><li><a href='/privacy'>Privacy</a></li><li><a href="https://example.invalid/terms/index.html#top">Terms</a></li><li><a href="/imprint/">Imprint</a></li></ul></nav><p><a class="button ghost big" href="/privacy/?x=1">Read the privacy page</a></p></html>`);
  const r = run('prod', { arn: ROLE_ARN, actions: true, site, args: ['--allow-drafts'] });
  assert.equal(r.status, 0, r.stderr);
  const en = r.bodyOf('index.html');
  assert.doesNotMatch(en, /href=["'][^"']*(privacy|terms)/);
  assert.match(en, /<li><a href="\/imprint\/">Imprint<\/a><\/li>/);
  assert.match(en, /Read the privacy page <span class="tag">coming soon<\/span>/);
});

test('prod: refuses the real site/ today (it still has open items); dev accepts it', () => {
  const drafts = walk(realSite).filter((f) => f.endsWith('.html') && /class="([^"]* )?(todo|draft)( [^"]*)?"/.test(readFileSync(join(realSite, f), 'utf8')));
  const r = run('prod', { arn: ROLE_ARN, actions: true });
  if (drafts.length > 0) {
    assert.equal(r.status, 2);
    assert.equal(r.changed, 0);
  } else {
    assert.equal(r.status, 0, r.stderr);
  }
  assert.equal(run('dev').status, 0);
});

test('a bucket output that is not cupmark-<stage>-site-<account> is refused', () => {
  const r = run('dev', { env: { FAKE_BUCKET: 'some-other-bucket' } });
  assert.equal(r.status, 2);
  assert.equal(r.changed, 0);
});

test('an unreadable stack output exits 2 for the operator (no guessing of the bucket)', () => {
  const r = run('dev', { env: { FAKE_DESCRIBE_FAIL: '1' } });
  assert.equal(r.status, 2);
  assert.equal(r.changed, 0);
});

test('an extension without a known content type exits 2 before any upload', () => {
  const site = join(work, 'fixture-ext');
  mkdirSync(site, { recursive: true });
  writeFileSync(join(site, 'index.html'), '<html></html>');
  writeFileSync(join(site, 'file.exe'), 'x');
  const r = run('dev', { site });
  assert.equal(r.status, 2);
  assert.equal(r.calls.length, 0);
});

test('every relative link in site/*.html resolves to an uploaded key', () => {
  const keys = new Set([...published, ...dirCopies]);
  const htmls = published.filter((f) => f.endsWith('.html'));
  assert.ok(htmls.length >= 14);
  for (const f of htmls) {
    const html = readFileSync(join(realSite, f), 'utf8');
    for (const m of html.matchAll(/(?:href|src)="([^"]*)"/g)) {
      const u = m[1].split('#')[0];
      if (u === '' || /^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//')) continue;
      const base = u.startsWith('/') ? u.slice(1) : join(dirname(f), u);
      const key = base === '' ? 'index.html' : base;
      assert.ok(keys.has(key), `${f}: ${m[1]} -> ${key} is not an uploaded key`);
    }
  }
});

test('the script names no domain, no account id and calls no CloudFront or Route 53 command', () => {
  const text = readFileSync(script, 'utf8');
  assert.doesNotMatch(text, /\b\d{12}\b/);
  assert.doesNotMatch(text, /aws (cloudfront|route53|acm)/);
  assert.doesNotMatch(text, /https?:\/\/[a-z0-9.-]+\.[a-z]{2,}/i);
});
