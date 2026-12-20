// Tests for scripts/check-workflows.mjs. Run: node --test scripts/check-workflows.test.mjs
// (needs `npm ci` in contracts/ for the yaml package).
import { loadSteps } from './ci/steps.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkCompositeAction, checkWorkflow, NOT_RUN_IN_CI, scriptTestFiles, STRICT_FILES, unrunTestFiles, URL_SCRIPTS } from './check-workflows.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHA = 'd23441a48e516b6c34aea4fa41551a30e30af803';

const good = `
name: ok
on:
  pull_request:
permissions:
  contents: read
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@${SHA} # v6.1.0
        with:
          persist-credentials: false
      - run: echo hi
`;

// ci.yml's profile: strict plus read-only.
const strict = (text) => checkWorkflow(text, { strict: true, readOnly: true });
// claude.yml / aws-oidc-check.yml profile: strict, with a job write allowlist.
const strictWith = (text, jobWrites) => checkWorkflow(text, { strict: true, jobWrites });
const yamlParser = () => createRequire(join(root, 'contracts', 'package.json'))('yaml');
const readWorkflow = (name) => readFileSync(join(root, '.github', 'workflows', name), 'utf8');

function has(findings, fragment) {
  assert.ok(findings.some((f) => f.includes(fragment)), `expected a finding with "${fragment}", got ${JSON.stringify(findings)}`);
}

test('the committed ci.yml passes the strict check', () => {
  assert.deepEqual(strict(readWorkflow('ci.yml')), []);
});

test('every strict file is committed and passes with its own policy', () => {
  assert.deepEqual([...STRICT_FILES.keys()].sort(), ['aws-oidc-check.yml', 'ci.yml', 'claude.yml', 'deploy.yml', 'ios-audits.yml', 'ios-newest-report.yml', 'site-prod.yml']);
  for (const [name, policy] of STRICT_FILES) {
    assert.deepEqual(checkWorkflow(readWorkflow(name), { strict: true, ...policy }), [], name);
  }
});

test('only ci.yml gets the read-only rules', () => {
  assert.equal(STRICT_FILES.get('ci.yml')?.readOnly, true);
  assert.equal(STRICT_FILES.get('ios-audits.yml')?.readOnly, true);
  assert.ok(!STRICT_FILES.get('claude.yml')?.readOnly);
  assert.ok(!STRICT_FILES.get('aws-oidc-check.yml')?.readOnly);
  assert.ok(!STRICT_FILES.get('deploy.yml')?.readOnly);
});

test('ci.yml gives each push its own concurrency group, so no push to main is dropped while pending', () => {
  const group = /^\s+group:\s*(.+)$/m.exec(readWorkflow('ci.yml'))?.[1] ?? '';
  assert.match(group, /github\.sha/);
  assert.match(group, /github\.event\.pull_request\.number/);
});

test('a minimal safe workflow passes', () => {
  assert.deepEqual(strict(good), []);
});

test('a tag or branch ref is rejected', () => {
  has(strict(good.replace(`@${SHA} # v6.1.0`, '@v6')), 'not pinned to a full 40-character commit SHA');
  has(strict(good.replace(`@${SHA} # v6.1.0`, '@main')), 'not pinned');
  has(strict(good.replace(`@${SHA}`, `@${SHA.slice(0, 7)}`)), 'not pinned');
});

test('a SHA without a version comment is rejected', () => {
  has(strict(good.replace(' # v6.1.0', '')), 'no trailing version comment');
  has(strict(good.replace(' # v6.1.0', ' # pinned')), 'no trailing version comment');
});

test('every uses line needs its own version comment, not only the first occurrence', () => {
  const second = `      - uses: actions/checkout@${SHA}
        with:
          persist-credentials: false
`;
  const twice = good.replace('      - run: echo hi\n', `${second}      - run: echo hi\n`);
  assert.deepEqual(strict(twice.replace(`${SHA}\n`, `${SHA} # v6.1.0\n`)), [], 'both commented');
  const findings = strict(twice);
  has(findings, 'no trailing version comment');
  assert.equal(findings.filter((f) => f.includes('version comment')).length, 1);
  has(findings, 'line 15:');
});

test('a quoted ref with a version comment passes', () => {
  assert.deepEqual(strict(good.replace(`actions/checkout@${SHA}`, `"actions/checkout@${SHA}"`)), []);
});

test('pull_request_target is rejected in any trigger form', () => {
  has(strict(good.replace('  pull_request:', '  pull_request_target:')), 'pull_request_target');
  has(strict(good.replace('on:\n  pull_request:', 'on: pull_request_target')), 'pull_request_target');
  has(strict(good.replace('on:\n  pull_request:', 'on: [push, pull_request_target]')), 'pull_request_target');
});

test('permissions other than exactly contents: read are rejected', () => {
  has(strict(good.replace('contents: read', 'contents: write')), 'grant contents: write');
  has(strict(good.replace('contents: read', 'contents: read\n  id-token: write')), 'exactly "contents: read"');
  has(strict(good.replace('permissions:\n  contents: read', 'permissions: write-all')), 'write-all');
  has(strict(good.replace('permissions:\n  contents: read\n', '')), 'no top-level permissions');
  has(strict(good.replace('    timeout-minutes: 5', '    timeout-minutes: 5\n    permissions:\n      contents: read')), 'job-level permissions');
});

test('service and container images must be pinned to a sha256 digest', () => {
  const DIGEST = `sha256:${'a'.repeat(64)}`;
  const withServices = (image) =>
    good.replace('    timeout-minutes: 5\n', `    timeout-minutes: 5\n    services:\n      db:\n        image: ${image}\n        ports:\n          - 8000:8000\n`);
  const withContainer = (container) => good.replace('    timeout-minutes: 5\n', `    timeout-minutes: 5\n    container: ${container}\n`);
  assert.deepEqual(strict(withServices(`amazon/dynamodb-local:3.3.2@${DIGEST}`)), []);
  assert.deepEqual(strict(withServices(`amazon/dynamodb-local@${DIGEST}`)), []);
  assert.deepEqual(strict(withContainer(`node:22@${DIGEST}`)), []);
  has(strict(withServices('amazon/dynamodb-local:3.3.2')), 'service db: image "amazon/dynamodb-local:3.3.2" is not pinned');
  has(strict(withServices('amazon/dynamodb-local:latest')), 'not pinned to a sha256 digest');
  has(strict(withServices(`amazon/dynamodb-local@sha256:${'a'.repeat(63)}`)), 'not pinned to a sha256 digest');
  has(strict(withContainer('node:22')), 'container: image "node:22" is not pinned');
  has(strict(withContainer('{ options: --cpus 1 }')), 'container: image "undefined" is not pinned');
  has(strict(good.replace('    timeout-minutes: 5\n', '    timeout-minutes: 5\n    services: db\n')), 'services is not a mapping');
});

test('secrets, missing timeouts and persisted checkout credentials are rejected', () => {
  has(strict(good.replace('echo hi', 'echo ${{ secrets.TOKEN }}')), 'references secrets');
  has(strict(good.replace('    timeout-minutes: 5\n', '')), 'no timeout-minutes');
  has(strict(good.replace('persist-credentials: false', 'persist-credentials: true')), 'persist-credentials');
  has(strict(good.replace('        with:\n          persist-credentials: false\n', '')), 'persist-credentials');
});

test('strict files without the read-only rules allow only allowlisted job write scopes', () => {
  const withJobPerms = (perms) =>
    good.replace('    timeout-minutes: 5', `    timeout-minutes: 5\n    permissions:\n${perms}`);
  const oidc = withJobPerms('      id-token: write\n      contents: read').replace('    timeout-minutes: 5', '    timeout-minutes: 5\n    environment: dev');
  assert.deepEqual(strictWith(oidc, { a: ['id-token'] }), []);
  has(strictWith(oidc, {}), 'job a: permissions grant id-token: write (not in the allowlist');
  has(strictWith(oidc, { b: ['id-token'] }), 'job a: permissions grant id-token: write');
  has(strictWith(withJobPerms('      id-token: write\n      contents: write'), { a: ['id-token'] }), 'contents: write');
  has(strictWith(good.replace('    timeout-minutes: 5', '    timeout-minutes: 5\n    permissions: write-all'), { a: ['id-token'] }), 'write-all');
  // Still no top-level write scope, even with a job allowlist.
  has(strictWith(good.replace('contents: read', 'id-token: write'), { a: ['id-token'] }), 'top-level permissions grant id-token: write');
});

test('AWS credentials need the literal environment dev or prod (ADR 0018)', () => {
  const aws = (env) =>
    good
      .replace('    timeout-minutes: 5', `    timeout-minutes: 5${env}\n    permissions:\n      id-token: write`)
      .replace('      - run: echo hi', `      - uses: aws-actions/configure-aws-credentials@${SHA} # v6.3.0\n      - run: echo hi`);
  const policy = { a: ['id-token'] };
  assert.deepEqual(strictWith(aws('\n    environment: dev'), policy), []);
  assert.deepEqual(strictWith(aws('\n    environment: prod'), policy), []);
  assert.deepEqual(strictWith(aws('\n    environment:\n      name: prod\n      url: https://example.com'), policy), []);
  has(strictWith(aws(''), policy), 'configure-aws-credentials needs the literal environment dev or prod');
  has(strictWith(aws('\n    environment: staging'), policy), 'configure-aws-credentials needs');
  has(strictWith(aws('\n    environment: ${{ inputs.env }}'), policy), 'configure-aws-credentials needs');
  // Also in advisory files: a new deploy workflow is caught before it is made strict.
  has(checkWorkflow(aws(''), { strict: false }), 'configure-aws-credentials needs');
});

test('in strict files an OIDC token needs an AWS environment unless the job is listed', () => {
  const oidc = good.replace('    timeout-minutes: 5', '    timeout-minutes: 5\n    permissions:\n      id-token: write');
  has(strictWith(oidc, { a: ['id-token'] }), 'job a: requests an OIDC token (id-token: write) without the environment dev or prod');
  assert.deepEqual(checkWorkflow(oidc, { strict: true, jobWrites: { a: ['id-token'] }, oidcWithoutEnvironment: ['a'] }), []);
});

test('the committed AWS OIDC check runs in the dev environment, and claude.yml is the only listed exception', () => {
  const wf = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(readWorkflow('aws-oidc-check.yml'));
  assert.equal(wf.jobs.check.environment, 'dev');
  const listed = [...STRICT_FILES].filter(([, p]) => (p.oidcWithoutEnvironment ?? []).length > 0).map(([f, p]) => [f, p.oidcWithoutEnvironment]);
  assert.deepEqual(listed, [['claude.yml', ['claude']]]);
});

test('strict files without the read-only rules may use secrets and an empty top-level permissions block', () => {
  const text = good
    .replace('permissions:\n  contents: read', 'permissions: {}')
    .replace('echo hi', 'echo ${{ secrets.TOKEN }}');
  assert.deepEqual(strictWith(text, {}), []);
  has(strict(text), 'references secrets');
  has(strict(text), 'exactly "contents: read"');
});

test('advisory mode still reports unpinned actions and write scopes, but allows job permissions and secrets', () => {
  const text = good
    .replace(`@${SHA} # v6.1.0`, '@v6')
    .replace('    timeout-minutes: 5', '    timeout-minutes: 5\n    permissions:\n      issues: write')
    .replace('echo hi', 'echo ${{ secrets.TOKEN }}');
  const findings = checkWorkflow(text, { strict: false });
  has(findings, 'not pinned');
  has(findings, 'issues: write');
  assert.ok(!findings.some((f) => f.includes('references secrets')));
});

// The path filter (M0-T9). These tests run the committed shell of ci.yml, as
// GitHub runs it (bash --noprofile --norc -eo pipefail), against throwaway git
// repositories, so what is tested is exactly what CI executes.
const ci = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(readWorkflow('ci.yml'));
const stepOf = (job, name) => {
  const step = ci.jobs[job].steps.find((s) => s.name === name);
  assert.ok(step, `${job} has no step "${name}"`);
  return step;
};
const changesStep = stepOf('changes', 'Paths that affect the app');
const ciOkStep = stepOf('ci-ok', 'All jobs passed');

function runShell(script, env, cwd) {
  const dir = mkdtempSync(join(tmpdir(), 'ci-step-'));
  try {
    const file = join(dir, 'step.sh');
    const output = join(dir, 'output');
    writeFileSync(file, script);
    writeFileSync(output, '');
    const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', file], {
      cwd: cwd ?? dir,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, ...env },
    });
    return { status: result.status, stdout: result.stdout + result.stderr, output: readFileSync(output, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'ci-test',
  GIT_AUTHOR_EMAIL: 'ci-test@example.invalid',
  GIT_COMMITTER_NAME: 'ci-test',
  GIT_COMMITTER_EMAIL: 'ci-test@example.invalid',
};
const BASE_FILES = [
  'ios/Cupmark/RootView.swift',
  'backend/src/a.ts',
  'docs/README.md',
  'contracts/openapi.yaml',
  'contracts/vocabulary/v1/brew.json',
  'contracts/i18n/de.json',
  'scripts/check-ios-strings.mjs',
  '.github/workflows/ci.yml',
  '.github/workflows/claude.yml',
];

/**
 * Makes a repository with BASE_FILES committed, then applies `change` (a
 * function of the repo dir that edits files) as a second commit, and runs the
 * changes step there. Returns the step's stdout, exit status and ios output.
 */
function filterAfter(change, { event = 'pull_request', base, before, iosPaths } = {}) {
  const repo = mkdtempSync(join(tmpdir(), 'ci-repo-'));
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: { PATH: process.env.PATH, ...GIT_ENV } });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  try {
    git('init', '-q', '-b', 'main');
    for (const f of BASE_FILES) {
      mkdirSync(dirname(join(repo, f)), { recursive: true });
      writeFileSync(join(repo, f), `${f}\n`);
    }
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    const baseSha = git('rev-parse', 'HEAD');
    change(repo, git);
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'change');
    const headSha = git('rev-parse', 'HEAD');
    // A pull request run has BASE_SHA and an empty before; a push run has BEFORE_SHA and github.sha.
    const env = {
      ...GIT_ENV,
      ...changesStep.env,
      EVENT_NAME: event,
      BASE_SHA: base ?? (event === 'pull_request' ? baseSha : ''),
      BEFORE_SHA: before ?? (event === 'push' ? baseSha : ''),
      AFTER_SHA: headSha,
    };
    if (iosPaths !== undefined) env.IOS_PATHS = iosPaths.join(' ');
    const run = runShell(changesStep.run, env, repo);
    assert.equal(run.status, 0, run.stdout);
    const ios = /^ios=(true|false)$/m.exec(run.output)?.[1];
    assert.ok(ios, `no ios output: ${run.output}`);
    return { ios, log: run.stdout };
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}
const editing = (...paths) => (repo) => {
  for (const f of paths) {
    mkdirSync(dirname(join(repo, f)), { recursive: true });
    writeFileSync(join(repo, f), 'changed\n', { flag: 'a' });
  }
};

test('ci.yml: the ios job needs the changes job and runs only when it says ios=true', () => {
  assert.equal(ci.jobs.ios.needs, 'changes');
  assert.equal(ci.jobs.ios.if, "github.event_name != 'schedule' && needs.changes.outputs.ios == 'true'");
  assert.equal(ci.jobs.changes.outputs.ios, '${{ steps.diff.outputs.ios }}');
  assert.equal(changesStep.id, 'diff');
  const checkout = ci.jobs.changes.steps[0];
  assert.equal(checkout.with['fetch-depth'], 0);
  assert.equal(checkout.with['persist-credentials'], false);
  assert.equal(changesStep.env.BASE_SHA, '${{ github.event.pull_request.base.sha }}');
  // No expression is spliced into the shell itself; values arrive through env.
  assert.doesNotMatch(changesStep.run, /\$\{\{/);
  assert.doesNotMatch(ciOkStep.run, /\$\{\{/);
});

test('ci.yml: ci-ok needs every blocking job, including changes and ios, and runs unless the run was cancelled', () => {
  // M2-T84: ios-newest is deliberately not a blocking job.
  const jobs = Object.keys(ci.jobs).filter((id) => id !== 'ci-ok' && id !== 'ios-newest').sort();
  assert.deepEqual([...ci.jobs['ci-ok'].needs].sort(), jobs);
  assert.equal(ci.jobs['ci-ok'].if, "${{ !cancelled() && github.event_name != 'schedule' }}");
  // Every job except ios is listed in OTHER_RESULTS, so each must be success.
  const text = ciOkStep.env.OTHER_RESULTS;
  const others = [...text.matchAll(/(\S+)=(\$\{\{[^}]*\}\})/g)];
  assert.equal(others.map((m) => m[0]).join(' '), text.trim(), 'only id=${{ ... }} pairs');
  assert.deepEqual(
    others.map((m) => m[1]).sort(),
    jobs.filter((id) => id !== 'ios'),
  );
  for (const [, id, expr] of others) assert.equal(expr, `\${{ needs.${id}.result }}`);
  assert.equal(ciOkStep.env.IOS_RESULT, '${{ needs.ios.result }}');
  assert.equal(ciOkStep.env.CHANGES_IOS, '${{ needs.changes.outputs.ios }}');
});

test('ci.yml: "What\'s new" follows the app in its own job, not in changes, and ci-ok needs it (M14-T55)', () => {
  const job = ci.jobs['whats-new'];
  assert.ok(job, 'the whats-new job exists');
  assert.equal(job.if, "github.event_name != 'schedule'", 'runs on every pull request and push, so ci-ok never sees it skipped');
  assert.equal(job.needs, undefined, 'needs nothing: a missing notes line never waits for or stops another job');
  assert.ok(ci.jobs['ci-ok'].needs.includes('whats-new'));
  assert.match(ciOkStep.env.OTHER_RESULTS, /whats-new=\$\{\{ needs\.whats-new\.result \}\}/);
  assert.equal(job.steps[0].with['fetch-depth'], 0, 'the base commit is present');
  assert.equal(job.steps[0].with['persist-credentials'], false);
  const node = job.steps.find((step) => String(step.uses ?? '').startsWith('actions/setup-node@'));
  assert.equal(node?.with?.['node-version-file'], '.nvmrc', 'Node pinned like the other jobs');
  const check = job.steps.find((step) => step.name === "What's new follows the app");
  assert.equal(check.env.BASE_SHA, '${{ github.event.pull_request.base.sha }}');
  assert.match(check.run, /node scripts\/check-whats-new\.mjs --diff-only --base "\$BASE_SHA"/);
  assert.doesNotMatch(check.run, /\$\{\{/, 'values arrive through env');
  const inChanges = JSON.stringify(ci.jobs.changes);
  assert.doesNotMatch(inChanges, /check-whats-new/, 'the changes job (and so the ios job) does not run it');
});

test('path filter: changes that cannot affect the app give ios=false', () => {
  assert.equal(filterAfter(editing('backend/src/a.ts')).ios, 'false');
  assert.equal(filterAfter(editing('docs/README.md', 'backlog/BACKLOG.md')).ios, 'false');
  assert.equal(filterAfter(editing('contracts/README.md', 'contracts/test/a.test.mjs', 'contracts/lib/other.mjs')).ios, 'false');
  assert.equal(filterAfter(editing('.github/workflows/claude.yml')).ios, 'false');
  assert.equal(filterAfter(editing('iosx/a.swift', 'scripts/check-ios-strings.mjs.bak')).ios, 'false');
  assert.equal(filterAfter(() => {}).ios, 'false', 'an empty diff');
});

test('path filter: changes under each app path give ios=true', () => {
  for (const path of [
    'ios/Cupmark/RootView.swift',
    'ios/New Folder/Été.swift',
    'contracts/vocabulary/v2/brew.json',
    'contracts/i18n/de.json',
    'contracts/openapi.yaml',
    'contracts/lib/vocabulary.mjs',
    'contracts/lib/lock.mjs',
    'scripts/generate-ios-vocabulary.mjs',
    'scripts/generate-ios-api.mjs',
    'scripts/check-ios-strings.mjs',
    '.github/workflows/ci.yml',
  ]) {
    const { ios, log } = filterAfter(editing('docs/README.md', path));
    assert.equal(ios, 'true', `${path}: ${log}`);
  }
});

// Paths the iOS generators read (M2-T6). Derived from the scripts, not listed
// a second time: the generators are every scripts/generate-ios-*.mjs and
// scripts/check-ios-*.mjs; what they read is the transitive closure of their
// relative imports, plus every exported `*_DIR` / `*_FILE` path constant of a
// module in that closure (VOCABULARY_DIR, I18N_DIR, OPENAPI_FILE, ...). A
// package root (a directory holding package.json, such as CONTRACTS_DIR) is an
// anchor for other paths, not an input, and is skipped.
// So every iOS generator, and every module it imports, must export each path
// it reads as a `*_DIR` or `*_FILE` constant: a literal path inside a function
// body is not detected. npm dependencies are out of scope here; the contracts
// job's drift checks (`--check` of each generator) catch a dependency change
// that alters generated code. scripts/generate-ios-api.mjs (M2-T7) and
// contracts/openapi.yaml, its input, are required even before the script exists.
// Directory inputs are kept with a trailing `/`, as IOS_PATHS writes them.
const IOS_PATHS = changesStep.env.IOS_PATHS.split(/\s+/).filter(Boolean);
const PENDING_GENERATOR_INPUTS = ['scripts/generate-ios-api.mjs', 'contracts/openapi.yaml'];
const toRepoPath = (abs) => relative(root, abs).split(sep).join('/');
const insideRepo = (abs) => {
  const rel = relative(root, abs);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};

function iosGenerators() {
  return readdirSync(join(root, 'scripts'))
    .filter((name) => /^(generate|check)-ios-[a-z0-9-]+\.mjs$/.test(name) && !name.endsWith('.test.mjs'))
    .sort()
    .map((name) => join(root, 'scripts', name));
}

/** Absolute paths of the relative static and literal dynamic imports of a module. */
function relativeImports(file) {
  const text = readFileSync(file, 'utf8');
  const specifiers = [
    ...text.matchAll(/^\s*(?:import|export)\s[^;]*?\bfrom\s+['"]([^'"]+)['"]/gms),
    ...text.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm),
    ...text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g),
  ].map((m) => m[1]);
  return specifiers.filter((s) => s.startsWith('./') || s.startsWith('../')).map((s) => resolve(dirname(file), s));
}

async function iosGeneratorInputs() {
  const modules = new Set();
  const queue = iosGenerators();
  while (queue.length > 0) {
    const file = queue.shift();
    if (modules.has(file)) continue;
    assert.ok(existsSync(file), `${toRepoPath(file)} is imported but does not exist`);
    modules.add(file);
    queue.push(...relativeImports(file));
  }
  const inputs = new Set(); // repo paths; a directory ends in `/`
  for (const file of modules) {
    assert.ok(insideRepo(file), `${file} is outside the repository`);
    inputs.add(toRepoPath(file));
    const exported = await import(pathToFileURL(file).href);
    for (const [name, value] of Object.entries(exported)) {
      if (!/_(DIR|FILE)$/.test(name) || typeof value !== 'string' || !isAbsolute(value) || !insideRepo(value)) continue;
      const isDir = existsSync(value) ? statSync(value).isDirectory() : name.endsWith('_DIR');
      if (isDir && existsSync(join(value, 'package.json'))) continue;
      inputs.add(isDir ? `${toRepoPath(value)}/` : toRepoPath(value));
    }
  }
  for (const path of PENDING_GENERATOR_INPUTS) inputs.add(path);
  return inputs;
}

/**
 * The entries of `paths` that make the changes step see a change to `path`,
 * with the shell's rule exactly: equal, or a prefix ending in `/`. A directory
 * input ends in `/`, so only a `/` entry at or above it covers it.
 */
const coveringEntries = (paths, path) => paths.filter((p) => p === path || (p.endsWith('/') && path.startsWith(p)));
const uncoveredInputs = (paths, inputs) => [...inputs].filter((path) => coveringEntries(paths, path).length === 0);
// A file the shell would see change for an input: the file, or one inside the directory.
const changedFileFor = (path) => (path.endsWith('/') ? `${path}m2-t6-probe.json` : path);

test('IOS_PATHS covers every path the iOS generators read', async () => {
  const generators = iosGenerators().map(toRepoPath);
  assert.ok(generators.includes('scripts/generate-ios-vocabulary.mjs'), `generators found: ${generators}`);
  assert.ok(generators.includes('scripts/check-ios-strings.mjs'), `generators found: ${generators}`);
  const inputs = await iosGeneratorInputs();
  // The derivation reaches the inputs we know of, so it is not vacuous.
  for (const known of ['contracts/vocabulary/', 'contracts/i18n/', 'contracts/lib/vocabulary.mjs', 'contracts/lib/lock.mjs', ...PENDING_GENERATOR_INPUTS]) {
    assert.ok(inputs.has(known), `derived inputs lack ${known}: ${[...inputs]}`);
  }
  const missing = uncoveredInputs(IOS_PATHS, inputs);
  assert.deepEqual(missing, [], `IOS_PATHS in ci.yml lacks paths the iOS generators read: ${missing.join(', ')}`);
  assert.ok(IOS_PATHS.includes('ios/'));
  assert.ok(IOS_PATHS.includes('.github/workflows/ci.yml'));
  // Read by the iOS unit tests, not by a generator (RatingScaleTests, M2-T137).
  assert.ok(IOS_PATHS.includes('contracts/conversion/'));
});

test('IOS_PATHS coverage: without the entries for any generator input, the check fails and the shell gives ios=false', async () => {
  const inputs = await iosGeneratorInputs();
  for (const path of inputs) {
    const covering = coveringEntries(IOS_PATHS, path);
    assert.ok(covering.length > 0, path);
    const without = IOS_PATHS.filter((p) => !covering.includes(p));
    assert.ok(uncoveredInputs(without, inputs).includes(path), `the coverage check misses a dropped ${path}`);
    const change = editing('docs/README.md', changedFileFor(path));
    assert.equal(filterAfter(change).ios, 'true', `${path} with the committed IOS_PATHS`);
    assert.equal(filterAfter(change, { iosPaths: without }).ios, 'false', `${path} without ${covering.join(', ')}`);
  }
  assert.deepEqual(coveringEntries(['contracts/vocabulary'], 'contracts/vocabulary/'), [], 'a directory needs a `/` entry');
  assert.deepEqual(coveringEntries(['contracts/'], 'contracts/i18n/'), ['contracts/']);
  assert.deepEqual(coveringEntries(['contracts/open'], 'contracts/openapi.yaml'), []);
});

test('path filter: deleting or moving a file out of ios/ gives ios=true', () => {
  assert.equal(filterAfter((repo, git) => git('rm', '-q', 'ios/Cupmark/RootView.swift')).ios, 'true');
  assert.equal(filterAfter((repo, git) => git('mv', 'ios/Cupmark/RootView.swift', 'docs/RootView.swift')).ios, 'true');
});

test('path filter: only Markdown directly under ios/ is not an app change', () => {
  assert.equal(filterAfter(editing('ios/README.md')).ios, 'false');
  assert.equal(filterAfter(editing('ios/README.md', 'docs/README.md')).ios, 'false');
  // The three folders are synchronized: Xcode bundles any file in them, Markdown included.
  assert.equal(filterAfter(editing('ios/CupmarkUITests/NOTES.md')).ios, 'true');
  assert.equal(filterAfter(editing('ios/Cupmark/deep/dir/x.md')).ios, 'true');
  assert.equal(filterAfter(editing('ios/Cupmark/Foo.md')).ios, 'true');
  assert.equal(filterAfter(editing('ios/CupmarkTests/Bar.md')).ios, 'true');
  // Renaming or deleting such a file is a change of the app too (--no-renames lists the old path).
  const withFoo = (repo, git) => {
    mkdirSync(join(repo, 'ios', 'Cupmark'), { recursive: true });
    writeFileSync(join(repo, 'ios', 'Cupmark', 'Foo.md'), 'x\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'foo');
  };
  const run = (change) => {
    // Foo.md is committed before the base, so the second commit is the rename alone.
    const repo = mkdtempSync(join(tmpdir(), 'ci-repo-'));
    try {
      const git = (...args) => {
        const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: { PATH: process.env.PATH, ...GIT_ENV } });
        assert.equal(r.status, 0, r.stderr);
        return r.stdout.trim();
      };
      git('init', '-q', '-b', 'main');
      mkdirSync(join(repo, 'docs'), { recursive: true });
      writeFileSync(join(repo, 'docs', 'a.md'), 'a\n');
      withFoo(repo, git);
      const base = git('rev-parse', 'HEAD');
      change(repo, git);
      git('add', '-A');
      git('commit', '-q', '-m', 'change');
      const r = runShell(changesStep.run, { ...GIT_ENV, ...changesStep.env, EVENT_NAME: 'pull_request', BASE_SHA: base, BEFORE_SHA: '', AFTER_SHA: git('rev-parse', 'HEAD') }, repo);
      assert.equal(r.status, 0, r.stdout);
      return /^ios=(true|false)$/m.exec(r.output)?.[1];
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  };
  assert.equal(run((repo, git) => git('mv', 'ios/Cupmark/Foo.md', 'docs/Foo.md')), 'true', 'moved out of ios/Cupmark');
  assert.equal(run((repo, git) => git('rm', '-q', 'ios/Cupmark/Foo.md')), 'true', 'deleted');
  assert.equal(run((repo) => writeFileSync(join(repo, 'ios', 'README.md'), 'r\n')), 'false', 'README.md alone');
  // The skip is the ios/ prefix and the lower-case .md extension, nothing broader.
  assert.equal(filterAfter(editing('ios/README.md', 'ios/Cupmark/RootView.swift')).ios, 'true');
  assert.equal(filterAfter(editing('ios/README.md', 'ios/README.md.swift')).ios, 'true');
  assert.equal(filterAfter(editing('ios/README.md', 'ios/mdfile')).ios, 'true');
  assert.equal(filterAfter(editing('ios/README.MD')).ios, 'true', 'only lower-case .md is skipped; any doubt runs ios');
  assert.equal(filterAfter(editing('contracts/vocabulary/README.md')).ios, 'true');
  assert.equal(filterAfter(editing('contracts/i18n/NOTES.md')).ios, 'true');
});

test('path filter: the Node tests directly under scripts/ci/ start no macOS run, and only they', () => {
  assert.equal(filterAfter(editing('scripts/ci/bounded.test.mjs')).ios, 'false');
  assert.equal(filterAfter(editing('scripts/ci/new.test.mjs', 'docs/README.md', 'scripts/local-check.sh')).ios, 'false');
  // The scripts the macOS jobs run, and the skip list they read, still start it.
  assert.equal(filterAfter(editing('scripts/ci/boot-simulator.sh')).ios, 'true');
  assert.equal(filterAfter(editing('scripts/ci/pr-skipped-ui-tests.txt')).ios, 'true');
  assert.equal(filterAfter(editing('scripts/ci/bounded.test.mjs', 'scripts/ci/bounded.sh')).ios, 'true');
  assert.equal(filterAfter(editing('scripts/ci/bounded.test.mjs', 'ios/Cupmark/RootView.swift')).ios, 'true');
  // Nothing broader than `*.test.mjs` in that one directory.
  assert.equal(filterAfter(editing('scripts/ci/helpers/a.test.mjs')).ios, 'true');
  assert.equal(filterAfter(editing('scripts/ci/a.test.mjs.sh')).ios, 'true');
  assert.equal(filterAfter(editing('scripts/ci/a.mjs')).ios, 'true');
  assert.equal(filterAfter(editing('ios/a.test.mjs')).ios, 'true');
  // Why the skip is safe: no step of a macOS job reads a test file, and the contracts job
  // (a need of ci-ok) runs every one of them.
  const audits = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(readWorkflow('ios-audits.yml'));
  const macJobs = [...Object.values(ci.jobs), ...Object.values(audits.jobs)].filter((job) => String(job['runs-on']).startsWith('macos'));
  assert.ok(macJobs.length >= 3, 'ios, ios-newest and the audits job');
  for (const job of macJobs) assert.doesNotMatch(JSON.stringify(job), /\.test\.mjs/);
  const contractsOnly = { ...ci, jobs: { contracts: ci.jobs.contracts } };
  const helperTests = readdirSync(join(root, 'scripts', 'ci')).filter((f) => f.endsWith('.test.mjs'));
  assert.ok(helperTests.length >= 3);
  // Run in the contracts job itself (a need of ci-ok), by name or by glob.
  assert.deepEqual(unrunTestFiles(JSON.stringify(contractsOnly), helperTests.map((f) => `scripts/ci/${f}`), yamlParser(), {}), []);
  assert.ok(ci.jobs['ci-ok'].needs.includes('contracts'));
});

test('path filter: a push to main is compared with the commit it replaced', () => {
  const push = (change) => filterAfter(change, { event: 'push' });
  assert.equal(push(editing('docs/README.md', 'backend/src/a.ts')).ios, 'false');
  assert.equal(push(editing('ios/README.md')).ios, 'false');
  assert.equal(push(editing('ios/Cupmark/Foo.md')).ios, 'true');
  assert.equal(push(() => {}).ios, 'false', 'an empty diff');
  assert.equal(push(editing('.github/workflows/claude.yml')).ios, 'false');
  assert.equal(push(editing('ios/Cupmark/RootView.swift')).ios, 'true');
  assert.equal(push(editing('docs/README.md', '.github/workflows/ci.yml')).ios, 'true');
  assert.equal(push(editing('docs/README.md', 'contracts/openapi.yaml')).ios, 'true');
  assert.equal(push((repo, git) => git('rm', '-q', 'ios/Cupmark/RootView.swift')).ios, 'true');
});

test('path filter: a push with no usable before commit fails safe to ios=true', () => {
  const push = (before) => filterAfter(editing('docs/README.md'), { event: 'push', before });
  const zero = push('0'.repeat(40));
  assert.equal(zero.ios, 'true');
  assert.match(zero.log, /no base commit/);
  assert.equal(push('').ios, 'true');
  const gone = push('0123456789abcdef0123456789abcdef01234567');
  assert.equal(gone.ios, 'true');
  assert.match(gone.log, /not available/);
  assert.equal(push('--output=/dev/null').ios, 'true');
  // An object that exists but is not a commit (the empty blob): not usable either.
  assert.equal(push('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391').ios, 'true');
});

test('ci.yml: the push compares github.event.before with github.sha, through env only', () => {
  assert.equal(changesStep.env.BEFORE_SHA, '${{ github.event.before }}');
  assert.equal(changesStep.env.AFTER_SHA, '${{ github.sha }}');
  assert.equal(changesStep.env.EVENT_NAME, '${{ github.event_name }}');
});

// The report-only accessibility audits are out of the pull request run; ios-audits.yml runs them.
const iosAudits = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(readWorkflow('ios-audits.yml'));

test('ci.yml: the ios job runs the unit bundle in one bounded step; the UI tests are Mac-only (ADR 0056)', () => {
  const unit = stepOf('ios', 'Unit tests');
  for (const step of [unit]) {
    assert.match(step.run, /xcodebuild test-without-building/);
    // M2-T69: both run under the stall watchdog, which retries only a stall, never a failure.
    assert.match(step.run, /scripts\/ci\/xcodebuild-watchdog\.sh" \d+ 2 -- \\\n\s*xcodebuild test-without-building/);
    assert.equal(step.env.WATCHDOG_RECOVER, 'xcrun simctl shutdown all; killall -9 com.apple.CoreSimulator.CoreSimulatorService || true');
    assert.match(step.run, /-test-timeouts-enabled YES/);
    assert.match(step.run, /set -euo pipefail/);
  }
  // ADR 0055: the StoreKit tests (and their prime) run on the Mac only; this is the one skipped unit test class.
  assert.deepEqual(unit.run.match(/-(?:only|skip)-testing:\S+/g), ['-only-testing:CupmarkTests', '-skip-testing:CupmarkTests/StoreKitTestSessionTests']);
  assert.doesNotMatch(unit.run, /^"[^\n]*prime-storekit\.sh"/m);
  assert.doesNotMatch(stepOf('ios-newest', 'Unit tests').run, /^"[^\n]*prime-storekit\.sh"/m);
  assert.deepEqual(stepOf('ios-newest', 'Unit tests').run.match(/-(?:only|skip)-testing:\S+/g), ['-only-testing:CupmarkTests', '-skip-testing:CupmarkTests/StoreKitTestSessionTests']);
  // ADR 0056: the UI tests run on the Mac only (scripts/local-check.sh --ui); no CI job has a UI step or touches CupmarkUITests.
  assert.equal(ci.jobs.ios.steps.some((st) => st.name === 'UI tests'), false);
  for (const job of ['ios', 'ios-newest']) {
    for (const st of ci.jobs[job].steps) assert.doesNotMatch(st.run ?? '', /-only-testing:CupmarkUITests|CupmarkUITests\//, `${job}: ${st.name}`);
  }
  assert.doesNotMatch(unit.run, /SKIP_ARGS|pr-skipped/);
  assert.match(unit.run, /xcodebuild-watchdog\.sh" 300 2 --/);
  // The allowance stays: the unit tests keep their 180 s ceiling (the Mac still runs the StoreKit warm-up test).
  assert.match(unit.run, /-maximum-test-execution-time-allowance 180\b/);
  // A stall at the start of the step plus a full second run fits in the step timeout (unit 5 + about 6).
  // ADR 0055: no prime and no StoreKit tests in CI, so the unit step is back to 16 (was 20 for the prime's warm-up read).
  assert.equal(unit['timeout-minutes'], 16);
  // M2-T69: the simulator is pinned to the newest iOS 18.x of the image, not `latest`.
  assert.equal(ci.jobs.ios.env.SIMULATOR_DESTINATION, 'platform=iOS Simulator,name=iPhone 16,OS=18.6');
  // M2-T62: parallel testing was tried once and reverted (ios/README.md); no step may use it unmeasured.
  for (const step of ci.jobs.ios.steps) assert.doesNotMatch(step.run ?? '', /parallel-testing/);
  // Every step has its own timeout (the default is 360 minutes), and the budgets fit in the
  // job timeout, so a stuck step times out before the job is cancelled.
  for (const [i, s] of ci.jobs.ios.steps.entries()) {
    assert.ok(Number.isInteger(s['timeout-minutes']) && s['timeout-minutes'] > 0, `ios step ${i} (${s.name ?? s.uses}) has no timeout-minutes`);
  }
  const budget = ci.jobs.ios.steps.reduce((sum, s) => sum + s['timeout-minutes'], 0);
  assert.ok(budget <= ci.jobs.ios['timeout-minutes'], `step budgets ${budget} exceed the job timeout`);
  // 2 + 2 + 4 + 12 + 15 + 16 + 3 = 54 (ADR 0056: 88 before the UI tests left CI; ADR 0055: 92 before the StoreKit tests left CI). macOS jobs are pay-per-minute only on runs that stall: a normal run
  // takes about half of this; the room is for one watchdog retry in the unit step.
  assert.equal(budget, 54);
  assert.equal(ci.jobs.ios['timeout-minutes'], 54);
  // M2-T75: the simulator list is bounded with one retry, the pinned simulator is booted and awaited
  // (own step, own timeout) after the build and before the first test step, and both test steps run
  // the diagnostics inside the watchdog, before it kills anything.
  // M2-T105: the list goes through simulator-ready.sh (3 tries, service reset between them); the newest job's selection step too.
  assert.match(stepOf('ios', 'Available simulators').run, /scripts\/ci\/simulator-ready\.sh" list/);
  assert.equal(stepOf('ios', 'Available simulators')['timeout-minutes'], 4);
  assert.equal(stepOf('ios', 'Boot simulator')['timeout-minutes'], 12);
  assert.match(stepOf('ios-newest', 'Select newest Xcode and iOS simulator').run, /scripts\/ci\/simulator-ready\.sh" list/);
  assert.doesNotMatch(stepOf('ios-newest', 'Select newest Xcode and iOS simulator').run, /^xcrun simctl list devices available$/m);
  const bootStep = stepOf('ios', 'Boot simulator');
  assert.match(bootStep.run, /scripts\/ci\/boot-simulator\.sh" "\$SIMULATOR_DESTINATION"/);
  const names = ci.jobs.ios.steps.map((st) => st.name);
  assert.ok(names.indexOf('Build for testing') < names.indexOf('Boot simulator'));
  assert.ok(names.indexOf('Boot simulator') < names.indexOf('Unit tests'));
  for (const step of [unit]) assert.equal(step.env.WATCHDOG_DIAGNOSE, '${{ github.workspace }}/scripts/ci/xcodebuild-diagnose.sh');
  assert.deepEqual(unrunTestFiles(JSON.stringify({ jobs: { contracts: ci.jobs.contracts } }), ['scripts/ci/bounded.test.mjs'], yamlParser(), {}), []);
  // The watchdog script and its tests are in the ios path filter and run in the contracts job.
  assert.ok(IOS_PATHS.includes('scripts/ci/'));
  assert.deepEqual(unrunTestFiles(JSON.stringify({ jobs: { contracts: ci.jobs.contracts } }), ['scripts/ci/xcodebuild-watchdog.test.mjs'], yamlParser(), {}), []);
  // The build step skips nothing: the class is still compiled, so ios-audits.yml can run it.
  assert.doesNotMatch(stepOf('ios', 'Build for testing').run, /-skip-testing|-only-testing/);
  const diag = stepOf('ios', 'Diagnostics after a failed test step');
  assert.equal(diag.if, 'failure()');
  assert.equal(diag['timeout-minutes'], 3);
  assert.equal(diag.uses, undefined);
  // The clones are listed too, and every diagnostic command tolerates failure.
  // Parallel clones live in the testing device set, not the default one (the default-set lines stay).
  assert.match(diag.run, /^xcrun simctl --set testing list devices \|\| true$/m);
  assert.match(diag.run, /ls -l ~\/Library\/Developer\/XCTestDevices \|\| true/);
  assert.match(diag.run, /^xcrun simctl list devices booted \|\| true$/m);
  assert.match(diag.run, /^xcrun simctl spawn booted log show /m);
  assert.match(diag.run, /^for udid in \$\(xcrun simctl --set testing list devices booted .*simctl --set testing spawn "\$udid" log show .*; done \|\| true$/m);
  assert.ok(diag.run.split('\n').filter((l) => l.trim() !== '').every((l) => /\|\| true$/.test(l)));
  // The simulators step logs cores and memory for the trial's measurements.
  assert.match(stepOf('ios', 'Available simulators').run, /sysctl -n hw\.ncpu hw\.memsize/);
  assert.equal(ci.jobs.ios.steps.at(-1), diag);
});

test('the skipped class holds only the audits (13 screens, the paywall of M4-T22, the bean rating control of M2-T139, Explore of M4-T25 and the three of the coach); the navigation and VoiceOver tests are in another class that CI runs', () => {
  const source = readFileSync(join(root, 'ios', 'CupmarkUITests', 'AccessibilityAuditTests.swift'), 'utf8');
  const bodyOf = (name) => {
    const start = source.indexOf(`final class ${name}`);
    assert.ok(start >= 0, `class ${name} is missing`);
    const next = source.indexOf('\nfinal class ', start + 1);
    return source.slice(start, next === -1 ? source.length : next);
  };
  const tests = (body) => [...body.matchAll(/func (test\w+)\(/g)].map((m) => m[1]);
  const audits = tests(bodyOf('AccessibilityAuditTests'));
  assert.equal(audits.length, 20, 'one audit per screen');
  assert.ok(audits.every((n) => /Audit$/.test(n)), `a test that is not an audit is in the skipped class: ${audits}`);
  assert.match(bodyOf('AccessibilityAuditTests'), /performAccessibilityAudit\(for: types\)/);
  const gating = tests(bodyOf('AccessibilityVoiceOverTests'));
  for (const name of [
    'testABrewStepperHasALabelAndAValueAndIncrements',
    'testAPickListHasALabelAndAValue',
    'testARatingScoreHasALabelAndAValueOnItsScale',
    'testBackFromARatingShowsTheBrewList',
    'testTimerStarts',
  ]) {
    assert.ok(gating.includes(name), `${name} is not in the gating class`);
  }
  // A smoke test per audited screen: the audits' screen-appears check moved here, so it still gates.
  const audited = [...bodyOf('AccessibilityAuditTests').matchAll(/auditAtBothSizes\(\.(\w+)/g)].map((m) => m[1]);
  const smoked = new Set([...bodyOf('AccessibilityVoiceOverTests').matchAll(/(?:appears|launch)\(\.(\w+)/g)].map((m) => m[1]));
  assert.equal(audited.length, 16);
  // M2-T76: the settings and statistics smoke checks run inside the home-screen gear test, which opens both screens
  // through the app's own navigation on every pull request (HomeScreenUITests is not in the skip list except for the
  // largest-text test). The check is the same one the smoke test made: the settings screen shows its consent switch
  // and the statistics show the total of brews. Recipes stay a smoke test of their own: their longer test
  // (StartingPointsUITests) is skipped on pull requests, so a merge there would take the gate away.
  const home = readFileSync(join(root, 'ios', 'CupmarkUITests', 'HomeScreenUITests.swift'), 'utf8');
  const gear = home.slice(home.indexOf('func testTheGearOpensSettingsAndStatisticsIsNotARowInSettings'));
  const gearEnd = gear.indexOf('\n    @MainActor');
  const gearBody = gearEnd === -1 ? gear : gear.slice(0, gearEnd);
  const skipped = readFileSync(join(root, 'scripts', 'ci', 'pr-skipped-ui-tests.txt'), 'utf8').split('\n').map((l) => l.trim());
  assert.ok(!skipped.includes('HomeScreenUITests') && !skipped.includes('HomeScreenUITests/testTheGearOpensSettingsAndStatisticsIsNotARowInSettings'), 'the gear test must run on pull requests');
  assert.match(gearBody, /app\.switches\["settings-consent"\]/, 'the gear test no longer checks the settings screen');
  const week = home.slice(home.indexOf('func testYourWeekIsUnderAddBrewAndOpensStatisticsInOneTap'));
  assert.match(week, /"statistics-brews-total"/, 'the Your week test no longer checks the statistics screen');
  smoked.add('settings');
  smoked.add('statistics');
  for (const screen of audited) assert.ok(smoked.has(screen), `no smoke test launches ${screen} in the gating class`);
  for (const merged of ['testSettingsAppear', 'testStatisticsAppear']) {
    assert.ok(!bodyOf('AccessibilityVoiceOverTests').includes(`func ${merged}(`), `${merged} came back next to the merged gear test`);
  }
  for (const stay of ['testSignInAppears', 'testNotConfiguredAppears', 'testOnboardingAppears', 'testScannerFallbackAppears', 'testLookupResultAppears', 'testTimerStarts', 'testRecipesAppear']) {
    assert.ok(gating.includes(stay), `${stay} is the only gate of its screen and must stay`);
  }
  // The skipped class asserts nothing: CI does not run it, so an assertion there would not gate.
  assert.doesNotMatch(bodyOf('AccessibilityAuditTests'), /XCTAssert|XCTFail|XCTUnwrap|did not appear|did not start/);
  assert.doesNotMatch(bodyOf('AccessibilityVoiceOverTests'), /performAccessibilityAudit/);
  const uiDir = join(root, 'ios', 'CupmarkUITests');
  for (const f of readdirSync(uiDir).filter((n) => n.endsWith('.swift') && n !== 'AccessibilityAuditTests.swift')) {
    assert.doesNotMatch(readFileSync(join(uiDir, f), 'utf8'), /class AccessibilityAuditTests\b/, f);
  }
});

test('ios-audits.yml: manual and weekly only, same runner and Xcode as the ios job, runs only the audit class', () => {
  assert.deepEqual(Object.keys(iosAudits.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(iosAudits.on.schedule, [{ cron: '17 4 * * 1' }]);
  assert.deepEqual(iosAudits.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(iosAudits.jobs), ['audits']);
  const job = iosAudits.jobs.audits;
  assert.equal(job['runs-on'], 'macos-15');
  assert.equal(job['runs-on'], ci.jobs.ios['runs-on']);
  assert.equal(job.env.XCODE_APP, ci.jobs.ios.env.XCODE_APP);
  assert.equal(job.env.SIMULATOR_DESTINATION, ci.jobs.ios.env.SIMULATOR_DESTINATION);
  assert.ok(Number.isInteger(job['timeout-minutes']) && job['timeout-minutes'] <= 60);
  const text = readWorkflow('ios-audits.yml');
  assert.deepEqual(text.match(/-only-testing:\S+/g), ['-only-testing:CupmarkUITests/AccessibilityAuditTests']);
  assert.doesNotMatch(text, /-skip-testing|upload-artifact|secrets\.|pull_request/);
  // Nothing in ci.yml waits for it: it gates nothing.
  assert.ok(!JSON.stringify(ci).includes('ios-audits'));
});

test('path filter: unknown events always run ios, and any doubt fails safe to ios=true', () => {
  assert.equal(filterAfter(editing('docs/README.md'), { event: 'workflow_dispatch' }).ios, 'true');
  assert.equal(filterAfter(editing('docs/README.md'), { base: '' }).ios, 'true');
  const missing = filterAfter(editing('docs/README.md'), { base: '0123456789abcdef0123456789abcdef01234567' });
  assert.equal(missing.ios, 'true');
  assert.match(missing.log, /not available/);
  assert.equal(filterAfter(editing('docs/README.md'), { base: '--output=/dev/null' }).ios, 'true');
});

function ciOk({ ios, changesIos, others = 'success' }) {
  const otherResults = ['changes', 'workflow-lint', 'contracts', 'backend', 'infra', 'admin']
    .map((id) => `${id}=${typeof others === 'string' ? others : (others[id] ?? 'success')}`)
    .join(' ');
  return runShell(ciOkStep.run, { CHANGES_IOS: changesIos, IOS_RESULT: ios, OTHER_RESULTS: otherResults }).status;
}

test('ci.yml: ios-newest (M2-T84) is non-blocking, never on a pull request, unit tests only, with both destinations explicit', () => {
  const job = ci.jobs['ios-newest'];
  assert.ok(job, 'ios-newest exists');
  // Not required by ci-ok, in any form.
  assert.ok(!ci.jobs['ci-ok'].needs.includes('ios-newest'));
  assert.doesNotMatch(JSON.stringify(ci.jobs['ci-ok']), /ios-newest/);
  assert.equal(job['continue-on-error'], true);
  // Triggers: the workflow has a nightly schedule and pushes to main; the job runs on those two only.
  assert.ok(Array.isArray(ci.on.schedule) && ci.on.schedule.length === 1 && typeof ci.on.schedule[0].cron === 'string');
  assert.deepEqual(ci.on.push, { branches: ['main'] });
  assert.doesNotMatch(job.if, /pull_request/);
  assert.match(job.if, /github\.event_name == 'schedule'/);
  assert.match(job.if, /github\.event_name == 'push'/);
  // Every other job (and ci-ok) stays off the schedule; ios-newest's `changes` need is skipped then.
  for (const id of Object.keys(ci.jobs)) {
    if (id === 'ios-newest') continue;
    assert.match(ci.jobs[id].if ?? '', /github\.event_name != 'schedule'/, `${id} must not run on the schedule`);
  }
  assert.equal(job['runs-on'], 'macos-15');
  // Newest Xcode and iOS chosen at run time; the pinned job keeps its explicit pin.
  const select = stepOf('ios-newest', 'Select newest Xcode and iOS simulator').run;
  assert.match(select, /sort -V/);
  assert.match(select, /SIMULATOR_DESTINATION=.*>> "\$GITHUB_ENV"/);
  assert.equal(job.env?.SIMULATOR_DESTINATION, undefined, 'ios-newest never hard-codes a destination');
  assert.equal(job.env?.XCODE_APP, undefined, 'ios-newest never hard-codes an Xcode');
  assert.equal(ci.jobs.ios.env.XCODE_APP, '/Applications/Xcode_16.4.app');
  assert.equal(ci.jobs.ios.env.SIMULATOR_DESTINATION, 'platform=iOS Simulator,name=iPhone 16,OS=18.6');
  // Unit tests only, behind the watchdog, with step timeouts that fit the job timeout.
  const unit = stepOf('ios-newest', 'Unit tests');
  assert.match(unit.run, /xcodebuild-watchdog\.sh/);
  assert.match(unit.run, /-only-testing:CupmarkTests/);
  assert.doesNotMatch(JSON.stringify(job.steps), /CupmarkUITests/);
  for (const [i, s] of job.steps.entries()) {
    assert.ok(Number.isInteger(s['timeout-minutes']) && s['timeout-minutes'] > 0, `ios-newest step ${i} has no timeout-minutes`);
  }
  const budget = job.steps.reduce((sum, s) => sum + s['timeout-minutes'], 0);
  assert.ok(budget <= job['timeout-minutes'], `step budgets ${budget} exceed the job timeout`);
});

// M2-T93: a failure of ios-newest must be visible without reading step logs.
const report = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(readWorkflow('ios-newest-report.yml'));
const reportStep = (name) => {
  const step = report.jobs.report.steps.find((s) => s.name === name);
  assert.ok(step, `report has no step "${name}"`);
  return step;
};

test('ios-newest (M2-T93): stays non-blocking in ci.yml, and a separate workflow reports its failures', () => {
  // Non-blocking on purpose: deploy.yml needs the CI run to conclude success.
  assert.equal(ci.jobs['ios-newest']['continue-on-error'], true);
  assert.equal(ci.jobs['ios-newest'].permissions, undefined, 'ci.yml grants no job permissions');
  // The report workflow classifies by these step names.
  stepOf('ios-newest', 'Build for testing');
  stepOf('ios-newest', 'Unit tests');
  // Trigger: after CI on main, push and schedule events only.
  assert.deepEqual(report.on.workflow_run, { workflows: ['CI'], types: ['completed'], branches: ['main'] });
  assert.equal(Object.keys(report.on).length, 1);
  assert.equal(report.name !== ci.name, true);
  assert.match(report.jobs.report.if, /workflow_run\.event == 'push'/);
  assert.match(report.jobs.report.if, /workflow_run\.event == 'schedule'/);
  assert.doesNotMatch(report.jobs.report.if, /pull_request/);
  // Least privilege: nothing at the top, issues write and actions read on the one job.
  assert.deepEqual(report.permissions, {});
  assert.deepEqual(report.jobs.report.permissions, { actions: 'read', issues: 'write' });
  assert.deepEqual(Object.keys(report.jobs), ['report']);
  assert.deepEqual(STRICT_FILES.get('ios-newest-report.yml'), { jobWrites: { report: ['issues'] } });
  // No checkout, no third-party action, no secrets other than the run's token.
  const text = readWorkflow('ios-newest-report.yml');
  assert.doesNotMatch(text, /\buses:/);
  assert.doesNotMatch(text, /secrets\./);
  // One issue, found by its exact title, updated while open, closed when the job passes.
  const update = reportStep('Open, update or close the issue').run;
  assert.match(update, /title="ios-newest failed"/);
  assert.match(update, /gh issue create/);
  assert.match(update, /gh issue comment/);
  assert.match(update, /gh issue close/);
  assert.match(update, /\$RUN_URL/);
  // Run data reaches the shell only through env, never interpolated into the script.
  for (const step of report.jobs.report.steps) assert.doesNotMatch(step.run, /\$\{\{/, step.name);
});

function classify({ steps, conclusion = 'success', log = '', runConclusion = 'success' }) {
  const dir = mkdtempSync(join(tmpdir(), 'ios-newest-'));
  try {
    writeFileSync(join(dir, 'job.json'), JSON.stringify(conclusion === null ? {} : { id: 1, conclusion, steps: steps.map(([name, c], i) => ({ name, number: i + 1, conclusion: c })) }));
    writeFileSync(join(dir, 'job.log'), log);
    const r = runShell(reportStep('Classify').run, { JOB_JSON: join(dir, 'job.json'), JOB_LOG: join(dir, 'job.log'), RUN_CONCLUSION: runConclusion });
    assert.equal(r.status, 0, r.stdout);
    return Object.fromEntries(r.output.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const NEWEST_OK = [['Select newest Xcode and iOS simulator', 'success'], ['Build for testing', 'success'], ['Unit tests', 'success']];
const withStep = (name, conclusion) => NEWEST_OK.map(([n, c]) => [n, n === name ? conclusion : c]);

test('ios-newest report: tells a pass, a stall, a build failure, a test failure and a setup failure apart', () => {
  assert.deepEqual(classify({ steps: NEWEST_OK }), { state: 'pass', kind: '', step: '' });
  // The job row says success because of continue-on-error; the failed step is the truth.
  assert.deepEqual(classify({ steps: withStep('Unit tests', 'failure'), log: 'Test case failed' }), { state: 'fail', kind: 'test failure', step: 'Unit tests' });
  assert.deepEqual(classify({ steps: withStep('Build for testing', 'failure') }), { state: 'fail', kind: 'build failure', step: 'Build for testing' });
  assert.deepEqual(classify({ steps: withStep('Select newest Xcode and iOS simulator', 'failure'), log: 'no iOS runtime' }), { state: 'fail', kind: 'setup failure', step: 'Select newest Xcode and iOS simulator' });
  // The stall of nightly run 46570066087: the selection step hit its 2 minute step timeout on `simctl list`.
  assert.deepEqual(
    classify({ steps: withStep('Select newest Xcode and iOS simulator', 'cancelled'), log: "##[error]The action 'Select newest Xcode and iOS simulator' has timed out after 2 minutes." }),
    { state: 'fail', kind: 'stall', step: 'Select newest Xcode and iOS simulator' },
  );
  assert.equal(classify({ steps: withStep('Unit tests', 'failure'), log: 'watchdog: the command stalled in all 2 attempts (no output for 300 s each); giving up' }).kind, 'stall');
  assert.equal(classify({ steps: withStep('Build for testing', 'failure'), log: 'simctl: Operation timed out' }).kind, 'stall');
  // A whole-job timeout leaves no failed step but is not a pass.
  assert.deepEqual(
    classify({ steps: NEWEST_OK, conclusion: 'cancelled', log: 'The job running on runner X has exceeded the maximum execution time of 40 minutes.' }),
    { state: 'fail', kind: 'stall', step: '(whole job: cancelled)' },
  );
  // The diagnostics step is never the named cause.
  assert.equal(classify({ steps: [...withStep('Unit tests', 'failure'), ['Diagnostics after a failed test step', 'failure']] }).step, 'Unit tests');
});

test('ios-newest report: nothing to report when the job did not run or the run was cancelled', () => {
  assert.equal(classify({ steps: [], conclusion: null }).state, 'none');
  assert.equal(classify({ steps: [], conclusion: 'skipped' }).state, 'none');
  assert.equal(classify({ steps: withStep('Unit tests', 'cancelled'), conclusion: 'cancelled', runConclusion: 'cancelled' }).state, 'none');
});

test('ci-ok: passes when all succeed, or when ios is skipped because changes said ios=false', () => {
  assert.equal(ciOk({ ios: 'success', changesIos: 'true' }), 0);
  assert.equal(ciOk({ ios: 'skipped', changesIos: 'false' }), 0);
});

test('ci-ok: fails on a failed, cancelled or unexpectedly skipped ios', () => {
  assert.equal(ciOk({ ios: 'failure', changesIos: 'true' }), 1);
  assert.equal(ciOk({ ios: 'cancelled', changesIos: 'true' }), 1);
  assert.equal(ciOk({ ios: 'failure', changesIos: 'false' }), 1);
  assert.equal(ciOk({ ios: 'skipped', changesIos: 'true' }), 1);
  assert.equal(ciOk({ ios: 'skipped', changesIos: '' }), 1, 'changes produced no output');
  assert.equal(ciOk({ ios: 'skipped', changesIos: 'false', others: { changes: 'failure' } }), 1);
});

test('ci-ok: fails when any other job is not success, also when ios was rightly skipped', () => {
  for (const id of ['changes', 'workflow-lint', 'contracts', 'backend', 'infra', 'admin']) {
    for (const result of ['failure', 'cancelled', 'skipped']) {
      assert.equal(ciOk({ ios: 'skipped', changesIos: 'false', others: { [id]: result } }), 1, `${id}=${result}`);
      assert.equal(ciOk({ ios: 'success', changesIos: 'true', others: { [id]: result } }), 1, `${id}=${result}`);
    }
  }
});

// ---- The prod upload of the companion site (M18-T8, ADR 0094 point 6) ----

const siteProd = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(readWorkflow('site-prod.yml'));

test('site-prod.yml: by hand only, from main, one job in the environment prod with only id-token: write and contents: read', () => {
  assert.deepEqual(Object.keys(siteProd.on), ['workflow_dispatch']);
  assert.deepEqual(siteProd.on.workflow_dispatch.inputs, {
    allow_drafts: {
      description: 'Publish even though pages still have open items or draft markers (prints them as a warning)',
      type: 'boolean',
      default: false,
      required: false,
    },
  });
  assert.deepEqual(siteProd.permissions, {});
  assert.deepEqual(Object.keys(siteProd.jobs), ['upload-prod']);
  const job = siteProd.jobs['upload-prod'];
  assert.equal(job.environment, 'prod');
  assert.equal(job.if, "github.ref == 'refs/heads/main'");
  assert.deepEqual(job.permissions, { 'id-token': 'write', contents: 'read' });
  assert.deepEqual(job.concurrency, { group: 'site-prod', 'cancel-in-progress': false });
  assert.deepEqual(STRICT_FILES.get('site-prod.yml'), { jobWrites: { 'upload-prod': ['id-token'] } });
});

test('site-prod.yml: checks the address, checks out, assumes the deploy role in eu-central-1, syncs prod, then smoke checks apex and www', () => {
  const steps = siteProd.jobs['upload-prod'].steps;
  const uses = (prefix) => steps.findIndex((st) => typeof st.uses === 'string' && st.uses.startsWith(prefix));
  const runs = (text) => steps.findIndex((st) => typeof st.run === 'string' && st.run.includes(text));
  const order = [runs('SITE_DOMAIN must be'), uses('actions/checkout@'), uses('aws-actions/configure-aws-credentials@'), runs('scripts/deploy/site-sync.sh'), runs('scripts/smoke/site.sh')];
  assert.ok(order.every((i) => i >= 0), JSON.stringify(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.equal(steps.length, 5);
  assert.deepEqual(steps[uses('actions/checkout@')].with, { 'persist-credentials': false });
  assert.deepEqual(steps[uses('aws-actions/configure-aws-credentials@')].with, {
    'role-to-assume': '${{ secrets.AWS_DEPLOY_ROLE_ARN }}',
    'aws-region': 'eu-central-1',
    'role-session-name': 'cupmark-site-prod',
  });
  // The override reaches the script only when the input is exactly true.
  const sync = steps[runs('scripts/deploy/site-sync.sh')];
  assert.deepEqual(sync.env, { ALLOW_DRAFTS: '${{ inputs.allow_drafts }}' });
  assert.match(sync.run, /if \[ "\$ALLOW_DRAFTS" = "true" \]; then\n\s+scripts\/deploy\/site-sync\.sh prod --allow-drafts\n\s*else\n\s+scripts\/deploy\/site-sync\.sh prod\n\s*fi/);
  const smoke = steps[runs('scripts/smoke/site.sh')];
  assert.deepEqual(smoke.env, { SITE_DOMAIN: '${{ secrets.SITE_DOMAIN }}' });
  assert.match(smoke.run, /scripts\/smoke\/site\.sh "https:\/\/\$SITE_DOMAIN"\n/);
  assert.match(smoke.run, /scripts\/smoke\/site\.sh "https:\/\/www\.\$SITE_DOMAIN"/);
  // The address check masks it and fails without it; it is never echoed in clear.
  const check = steps[runs('SITE_DOMAIN must be')];
  assert.deepEqual(check.env, { SITE_DOMAIN: '${{ secrets.SITE_DOMAIN }}' });
  assert.match(check.run, /echo "::add-mask::\$SITE_DOMAIN"/);
  for (const st of steps) {
    if (typeof st.run !== 'string') continue;
    for (const line of st.run.split('\n').filter((l) => /\becho\b/.test(l) && l.includes('$SITE_DOMAIN'))) {
      assert.match(line, /::add-mask::/, line);
    }
  }
  // Only these secrets and no variable reach the job; no domain is written in the file.
  const text = readWorkflow('site-prod.yml');
  assert.deepEqual([...new Set(text.match(/\b(?:secrets|vars)\.[A-Z_]+/g))].sort(), ['secrets.AWS_DEPLOY_ROLE_ARN', 'secrets.SITE_DOMAIN']);
  const code = text.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
  assert.doesNotMatch(code, /cloudfront|route53|cdk (deploy|destroy|bootstrap)|npm (ci|install)/);
});

test('site-prod.yml: the address check accepts an apex and refuses anything else', () => {
  const check = siteProd.jobs['upload-prod'].steps.find((st) => typeof st.run === 'string' && st.run.includes('SITE_DOMAIN must be'));
  const runCheck = (value) =>
    spawnSync('bash', ['-c', check.run], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', SITE_DOMAIN: value } });
  const ok = runCheck('cupmark-site.example.org');
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /::add-mask::cupmark-site\.example\.org/);
  for (const bad of ['', 'https://cupmark-site.example.org', 'www.cupmark-site.example.org', 'Cupmark-Site.example.org', 'cupmark-site.example.org/', 'localhost']) {
    const r = runCheck(bad);
    assert.equal(r.status, 1, bad);
    assert.match(r.stdout, /::error title=(No|Bad) site address::/);
  }
});

// ---- The deploy workflow (M1-T7, ADR 0019) ----

const deploy = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(readWorkflow('deploy.yml'));
const DEPLOY_JOBS = { dev: 'deploy-dev', prod: 'deploy-prod' };

test('stage commands: cdk deploy names the stack of the job environment, never --all; no destroy or bootstrap', () => {
  const job = (env, run) => `
name: d
on: workflow_dispatch
permissions: {}
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 5${env === undefined ? '' : `\n    environment: ${env}`}
    steps:
      - run: ${run}
`;
  const check = (text) => checkWorkflow(text, { strict: true });
  assert.deepEqual(check(job('dev', 'npx cdk deploy dev/core -c stage=dev')), []);
  assert.deepEqual(check(job('dev', 'npx cdk deploy cupmark-dev-core -c stage=dev')), []);
  has(check(job('dev', 'npx cdk deploy prod/core -c stage=prod')), 'must name exactly the stack');
  has(check(job('dev', 'npx cdk deploy "dev/*"')), 'must name exactly the stack');
  assert.deepEqual(check(job('prod', 'scripts/deploy/deploy-stage.sh prod')), []);
  assert.deepEqual(check(job('dev', 'scripts/smoke/health.sh dev')), []);
  has(check(job('dev', 'npx cdk deploy --all')), 'cdk deploy --all');
  has(check(job('dev', 'npx cdk deploy cupmark-prod-core')), 'must name exactly the stack <environment>/core');
  has(check(job('dev', 'npx cdk deploy cupmark-dev-core cupmark-github-oidc')), 'must name exactly');
  has(check(job('dev', 'npx cdk deploy')), 'must name exactly');
  has(check(job(undefined, 'npx cdk deploy cupmark-dev-core')), 'must name exactly');
  has(check(job('dev', 'npx cdk destroy cupmark-dev-core')), 'runs cdk destroy');
  has(check(job('dev', 'npx cdk bootstrap')), 'runs cdk bootstrap');
  has(check(job('dev', 'scripts/deploy/deploy-stage.sh prod')), 'scripts/deploy/deploy-stage.sh prod must name the job\'s environment (dev)');
  has(check(job('prod', 'scripts/smoke/health.sh dev')), 'must name the job\'s environment (prod)');
  has(check(job('dev', 'scripts/deploy/deploy-stage.sh "$STAGE"')), 'must name the job\'s environment');
  has(check(job(undefined, 'scripts/smoke/health.sh dev')), 'must name the job\'s environment (none)');
  // Advisory files report it too.
  has(checkWorkflow(job('dev', 'npx cdk deploy --all'), { strict: false }), 'cdk deploy --all');
  // M18-T8: the site smoke check takes a quoted https address, not a stage, in a job with an environment.
  assert.deepEqual(URL_SCRIPTS, ['scripts/smoke/site.sh']);
  assert.deepEqual(check(job('prod', 'scripts/smoke/site.sh "https://$SITE_DOMAIN"')), []);
  assert.deepEqual(check(job('dev', 'scripts/smoke/site.sh "https://$SITE_URL"')), []);
  has(check(job('prod', 'scripts/smoke/site.sh prod')), 'must be given a quoted https:// address');
  has(check(job('prod', 'scripts/smoke/site.sh http://$SITE_DOMAIN')), 'must be given a quoted https:// address');
  has(check(job('prod', 'scripts/smoke/site.sh')), 'must be given a quoted https:// address');
  has(check(job(undefined, 'scripts/smoke/site.sh "https://$SITE_DOMAIN"')), 'in a job with the environment dev or prod');
  // The sync script is a stage script like the others.
  assert.deepEqual(check(job('prod', 'scripts/deploy/site-sync.sh prod --allow-drafts')), []);
  has(check(job('prod', 'scripts/deploy/site-sync.sh dev')), 'must name the job\'s environment (prod)');
  has(check(job('prod', 'scripts/deploy/site-sync.sh --allow-drafts prod')), 'must name the job\'s environment (prod)');
});

test('deploy.yml: dev after CI on main, prod and rollbacks only by hand', () => {
  assert.deepEqual(Object.keys(deploy.on).sort(), ['workflow_dispatch', 'workflow_run']);
  assert.deepEqual(deploy.on.workflow_run, { workflows: ['CI'], types: ['completed'], branches: ['main'] });
  assert.deepEqual(deploy.on.workflow_dispatch.inputs.stage.options, ['dev', 'prod']);
  assert.equal(deploy.on.workflow_dispatch.inputs.stage.type, 'choice');
  assert.equal(deploy.on.workflow_dispatch.inputs.commit.type, 'string');
  // The CI workflow it waits for is ci.yml.
  assert.match(readWorkflow('ci.yml'), /^name: CI$/m);
  assert.deepEqual(deploy.permissions, {});
  assert.deepEqual(Object.keys(deploy.jobs).sort(), ['deploy-dev', 'deploy-prod', 'gate']);
  const gate = deploy.jobs.gate;
  assert.deepEqual(gate.permissions, { actions: 'read', contents: 'read' });
  assert.match(gate.if, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(gate.if, /github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/);
  assert.ok(!(gate.steps ?? []).some((st) => typeof st.uses === 'string'), 'the gate job uses no action and checks out nothing');
  assert.match(deploy.jobs['deploy-prod'].if, /^github\.event_name == 'workflow_dispatch' && /);
});

const deployAction = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(readFileSync(join(root, '.github', 'actions', 'deploy-stage', 'action.yml'), 'utf8'));

// The deploy steps as they were before M19-T44 (recorded from deploy.yml at that commit), per stage:
// what ran, in order, with which inputs. Step names are left out (they were text for the log).
const OLD_EFFECTIVE_STEPS = (stage) => [
  { env: { DEPLOY_ENABLED: '${{ vars.CUPMARK_DEPLOY_ENABLED }}', GH_TOKEN: '${{ github.token }}', REPO: '${{ github.repository }}', EVENT_NAME: '${{ github.event_name }}', SHA: '${{ needs.gate.outputs.sha }}' }, recheck: true },
  { uses: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1', with: { ref: '${{ needs.gate.outputs.sha }}', 'persist-credentials': false } },
  { uses: 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce', with: { 'node-version-file': '.nvmrc' } },
  { 'working-directory': 'backend', run: 'npm ci' },
  { 'working-directory': 'backend', run: 'npm run build' },
  { 'working-directory': 'infra', run: 'npm ci' },
  { uses: 'aws-actions/configure-aws-credentials@dc15517bef6b1d2dbba9c6871a971c61ecfbc08e', with: { 'role-to-assume': '${{ secrets.AWS_DEPLOY_ROLE_ARN }}', 'aws-region': 'eu-central-1', 'role-session-name': `cupmark-deploy-${stage}` } },
  {
    env: { OFF_CONTACT: '${{ secrets.OFF_CONTACT }}', OFF_LOOKUP_CAP: '${{ vars.OFF_LOOKUP_CAP }}', ...(stage === 'prod' ? { SITE_DOMAIN: '${{ secrets.SITE_DOMAIN }}', SITE_CERTIFICATE_ARN: '${{ secrets.SITE_CERTIFICATE_ARN }}' } : {}) },
    run: `scripts/deploy/deploy-stage.sh ${stage}`,
  },
  { run: `scripts/smoke/health.sh ${stage}` },
];

/**
 * The steps a deploy job runs, with the composite action expanded: its inputs replaced by what the
 * job passes, `"$STAGE"` by the stage, empty optional inputs dropped. Names are dropped.
 */
function effectiveDeploySteps(job) {
  const call = job.steps.find((st) => st.uses === './.github/actions/deploy-stage');
  const inputs = { ...Object.fromEntries(Object.entries(deployAction.inputs).map(([k, v]) => [k, v.default ?? undefined])), ...call.with };
  const sub = (v) => (typeof v === 'string' ? v.replace(/\$\{\{ inputs\.([a-z-]+) \}\}/g, (_, k) => inputs[k] ?? '') : v);
  const norm = (st) => {
    const o = {};
    if (st.uses !== undefined) o.uses = st.uses;
    if (st.with !== undefined) o.with = Object.fromEntries(Object.entries(st.with).map(([k, v]) => [k, sub(v)]));
    if (st.env !== undefined) {
      const env = Object.fromEntries(Object.entries(st.env).map(([k, v]) => [k, sub(v)]).filter(([k, v]) => !(k !== 'STAGE' && v === '')));
      if (st.name !== 'Re-check the gate') delete env.STAGE;
      if (Object.keys(env).length > 0) o.env = env;
    }
    if (st['working-directory'] !== undefined) o['working-directory'] = st['working-directory'];
    if (st.run !== undefined) o.run = st.name === 'Re-check the gate' ? '<recheck>' : st.run.replaceAll('"$STAGE"', inputs.stage);
    return o;
  };
  const out = [];
  for (const st of job.steps) {
    if (st === call) {
      // The stage check of the action is new (see the test below); everything after it is the old list.
      for (const inner of deployAction.runs.steps.slice(1)) out.push(norm(inner));
    } else if (st !== job.steps.find((s) => s.uses?.startsWith('actions/checkout@'))) out.push(norm(st));
  }
  return out;
}

for (const [stage, id] of Object.entries(DEPLOY_JOBS)) {
  test(`deploy.yml: ${id} runs in the literal environment ${stage}, with only id-token: write and contents: read`, () => {
    const job = deploy.jobs[id];
    assert.equal(job.environment, stage);
    assert.deepEqual(job.permissions, { 'id-token': 'write', contents: 'read' });
    assert.deepEqual(job.needs, 'gate');
    assert.match(job.if, new RegExp(`needs\\.gate\\.outputs\\.deploy == 'true' && needs\\.gate\\.outputs\\.stage == '${stage}'$`));
    assert.deepEqual(job.concurrency, { group: `deploy-${stage}`, 'cancel-in-progress': false });
    const steps = job.steps;
    assert.equal(steps.length, 3, 'the re-check, the checkout of the workflow commit, the action');
    // The re-check of the gate is still the first step and still runs before anything else.
    assert.equal(steps[0].name, 'Re-check the gate', 'the re-check is the first step');
    assert.deepEqual(steps[0].env, {
      DEPLOY_ENABLED: '${{ vars.CUPMARK_DEPLOY_ENABLED }}',
      GH_TOKEN: '${{ github.token }}',
      REPO: '${{ github.repository }}',
      EVENT_NAME: '${{ github.event_name }}',
      SHA: '${{ needs.gate.outputs.sha }}',
    });
    // The checkout that makes the local action available is the workflow's own commit, read-only, no credentials.
    assert.deepEqual(steps[1], { uses: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1', with: { 'persist-credentials': false } });
    // The action call: the literal stage of this job's environment, the gate's commit, and the secrets by name.
    assert.equal(steps[2].uses, './.github/actions/deploy-stage');
    const site = stage === 'prod' ? { 'site-domain': '${{ secrets.SITE_DOMAIN }}', 'site-certificate-arn': '${{ secrets.SITE_CERTIFICATE_ARN }}' } : {};
    assert.deepEqual(steps[2].with, {
      stage,
      sha: '${{ needs.gate.outputs.sha }}',
      'role-arn': '${{ secrets.AWS_DEPLOY_ROLE_ARN }}',
      'off-contact': '${{ secrets.OFF_CONTACT }}',
      'off-lookup-cap': '${{ vars.OFF_LOOKUP_CAP }}',
      ...site,
    });
    assert.match(readFileSync(join(root, '.nvmrc'), 'utf8'), /^22\./);
    // No secret or variable other than these reaches the job.
    const text = JSON.stringify(job);
    assert.deepEqual([...new Set(text.match(/\b(?:secrets|vars)\.[A-Z_]+/g))].sort(), [
      'secrets.AWS_DEPLOY_ROLE_ARN',
      'secrets.OFF_CONTACT',
      ...(stage === 'prod' ? ['secrets.SITE_CERTIFICATE_ARN', 'secrets.SITE_DOMAIN'] : []),
      'vars.CUPMARK_DEPLOY_ENABLED',
      'vars.OFF_LOOKUP_CAP',
    ]);
  });

  // M19-T44: the effective step list of the job (the action expanded) is the recorded old one.
  test(`deploy.yml: ${id} runs the same steps as before the composite action, in the same order`, () => {
    assert.deepEqual(effectiveDeploySteps(deploy.jobs[id]), OLD_EFFECTIVE_STEPS(stage).map(({ recheck, ...st }) => (recheck ? { ...st, run: '<recheck>' } : st)));
  });
}

test('deploy.yml: the prod job is the dev job with dev replaced by prod (they cannot drift apart)', () => {
  // The one planned difference (M18-T7): the prod call also passes the site's apex and certificate.
  const withoutSite = (job) => ({
    ...job,
    steps: job.steps.map((st) => {
      if (st.with === undefined) return st;
      const { 'site-domain': _d, 'site-certificate-arn': _a, ...rest } = st.with;
      return { ...st, with: rest };
    }),
  });
  const devJob = deploy.jobs['deploy-dev'];
  const prodJob = withoutSite(deploy.jobs['deploy-prod']);
  assert.equal(JSON.stringify(prodJob.steps), JSON.stringify(devJob.steps).replaceAll('dev', 'prod'));
  const { if: devIf, ...devRest } = devJob;
  const { if: prodIf, ...prodRest } = prodJob;
  assert.equal(JSON.stringify(prodRest), JSON.stringify(devRest).replaceAll('dev', 'prod'));
  assert.equal(prodIf, `github.event_name == 'workflow_dispatch' && ${devIf.replace("'dev'", "'prod'")}`);
});

test('deploy action: the stage is checked first, in dev or prod only, no secrets context, no step timeouts to lose', () => {
  const steps = deployAction.runs.steps;
  assert.equal(deployAction.runs.using, 'composite');
  assert.deepEqual(Object.keys(deployAction.inputs).sort(), ['off-contact', 'off-lookup-cap', 'role-arn', 'sha', 'site-certificate-arn', 'site-domain', 'stage']);
  assert.equal(deployAction.inputs.stage.required, true);
  assert.equal(steps[0].env.STAGE, '${{ inputs.stage }}');
  assert.match(steps[0].run, /case "\$STAGE" in\s+dev\|prod\) ;;\s+\*\) .*exit 1/s);
  assert.equal(steps[1].with.ref, '${{ inputs.sha }}');
  assert.equal(steps[1].with['persist-credentials'], false);
  const aws = steps.findIndex((st) => st.uses?.startsWith('aws-actions/configure-aws-credentials@'));
  assert.ok(aws > steps.findLastIndex((st) => /npm (ci|run build)/.test(st.run ?? '')), 'installs and build come before credentials');
  assert.equal(steps[aws].with['role-session-name'], 'cupmark-deploy-${{ inputs.stage }}');
  assert.equal(steps[aws + 1].run, 'scripts/deploy/deploy-stage.sh "$STAGE"');
  assert.equal(steps.at(-1).run, 'scripts/smoke/health.sh "$STAGE"');
  assert.equal(steps.length - 1, aws + 2, 'nothing runs after the smoke test');
  assert.equal(steps.filter((st) => st['timeout-minutes'] !== undefined).length, 0, 'composite steps cannot have one; the job timeout bounds them');
  assert.doesNotMatch(readFileSync(join(root, '.github', 'actions', 'deploy-stage', 'action.yml'), 'utf8'), /\bsecrets\./);
});

test('deploy guards: a job must pass its own environment as the stage; the action file is linted', () => {
  const job = (env, stage) => `
name: d
on: workflow_dispatch
permissions: {}
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      id-token: write
    environment: ${env}
    steps:
      - uses: ./.github/actions/deploy-stage
        with:
          stage: ${stage}
`;
  const check = (text) => checkWorkflow(text, { strict: true, jobWrites: { a: ['id-token'] } });
  assert.deepEqual(check(job('dev', 'dev')), []);
  assert.deepEqual(check(job('prod', 'prod')), []);
  has(check(job('dev', 'prod')), 'must be given the stage of the job\'s environment (dev)');
  has(check(job('prod', 'dev')), 'must be given the stage of the job\'s environment (prod)');
  has(check(job('dev', '${{ github.event.inputs.stage }}')), 'as a literal');
  // The action counts as assuming the AWS role: it needs the literal environment.
  has(check(job('staging', 'dev')), 'configure-aws-credentials needs the literal environment');
  // The action file: the shipped one is clean; each rule fails when broken.
  const original = readFileSync(join(root, '.github', 'actions', 'deploy-stage', 'action.yml'), 'utf8');
  assert.deepEqual(checkCompositeAction(original), []);
  const broken = (from, to) => {
    assert.ok(original.includes(from), from);
    return checkCompositeAction(original.replace(from, to));
  };
  has(broken('aws-actions/configure-aws-credentials@dc15517bef6b1d2dbba9c6871a971c61ecfbc08e', 'aws-actions/configure-aws-credentials@v6'), 'not pinned');
  has(broken('role-session-name: cupmark-deploy-${{ inputs.stage }}', 'role-session-name: cupmark-deploy-dev'), 'role-session-name');
  has(broken('run: scripts/deploy/deploy-stage.sh "$STAGE"', 'run: scripts/deploy/deploy-stage.sh dev'), 'must be given "$STAGE"');
  has(broken('run: scripts/smoke/health.sh "$STAGE"', 'run: scripts/smoke/health.sh prod'), 'must be given "$STAGE"');
  has(broken('role-to-assume: ${{ inputs.role-arn }}', 'role-to-assume: ${{ secrets.AWS_DEPLOY_ROLE_ARN }}'), 'secrets context');
  has(broken('        persist-credentials: false\n    - uses: actions/setup-node', '        persist-credentials: true\n    - uses: actions/setup-node'), 'persist-credentials');
  has(broken('          dev|prod) ;;', '          dev) ;;'), 'first step must check');
  has(broken('aws-region: eu-central-1', 'aws-region: us-east-1'), 'eu-central-1');
  has(broken('      run: scripts/deploy/deploy-stage.sh "$STAGE"', '      run: npx cdk deploy --all'), 'runs cdk deploy');
  has(broken('      shell: bash\n      working-directory: backend\n      run: npm ci', '      working-directory: backend\n      run: npm ci'), 'needs a shell');
});

// The gate step, run as GitHub runs it, against a fake `gh` (no network).
const gateStep = deploy.jobs.gate.steps.find((s) => s.name === 'Decide what to deploy');
const HEAD = 'a'.repeat(40);
const OLD = 'b'.repeat(40);

function runGate(env, gh = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-gate-'));
  try {
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    const log = join(dir, 'gh.log');
    const { tip = HEAD, compare = 'ahead', ciRuns = '1' } = gh;
    writeFileSync(
      join(bin, 'gh'),
      `#!/usr/bin/env bash
echo "gh $*" >> "${log}"
case "$*" in
  "api repos/o/r/git/ref/heads/main --jq .object.sha") echo "${tip}" ;;
  "api repos/o/r/compare/"*"...main --jq .status") echo "${compare}" ;;
  "api repos/o/r/actions/workflows/ci.yml/runs?head_sha="*"&event=push&status=success&per_page=1 --jq .total_count") echo "${ciRuns}" ;;
  *) echo "unexpected gh call: $*" >&2; exit 99 ;;
esac
`,
      { mode: 0o755 },
    );
    const base = { DEPLOY_ENABLED: 'true', GH_TOKEN: 'x', REPO: 'o/r', PATH: `${bin}:${process.env.PATH}` };
    // A key set to undefined is left out (an unset variable).
    const merged = Object.fromEntries(Object.entries({ ...base, ...env }).filter(([, v]) => v !== undefined));
    const r = runShell(gateStep.run, merged, dir);
    let calls = '';
    try {
      calls = readFileSync(log, 'utf8');
    } catch {
      calls = '';
    }
    const out = Object.fromEntries(r.output.trim().split('\n').filter(Boolean).map((l) => l.split('=')));
    return { ...r, out, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const RUN_OK = {
  EVENT_NAME: 'workflow_run',
  REF: 'refs/heads/main',
  RUN_CONCLUSION: 'success',
  RUN_EVENT: 'push',
  RUN_BRANCH: 'main',
  RUN_REPO: 'o/r',
  RUN_PATH: '.github/workflows/ci.yml',
  RUN_SHA: HEAD,
};
const DISPATCH = { EVENT_NAME: 'workflow_dispatch', REF: 'refs/heads/main', INPUT_STAGE: 'prod', INPUT_COMMIT: '', DISPATCH_SHA: HEAD };

test('gate: a successful CI run of a push to main deploys exactly its head_sha to dev', () => {
  const r = runGate(RUN_OK);
  assert.equal(r.status, 0, r.stdout);
  assert.deepEqual(r.out, { deploy: 'true', stage: 'dev', sha: HEAD });
});

test('gate: a CI run that is not a successful push to main of this repository, from ci.yml, never deploys', () => {
  for (const [key, value] of [
    ['RUN_BRANCH', 'feature'],
    ['RUN_REPO', 'fork/r'],
    ['RUN_PATH', '.github/workflows/other.yml'],
    ['RUN_CONCLUSION', 'failure'],
    ['RUN_SHA', 'main'],
  ]) {
    const r = runGate({ ...RUN_OK, [key]: value });
    assert.equal(r.status, 1, `${key}=${value}: ${r.stdout}`);
    assert.match(r.stdout, /Not deploying/);
    assert.deepEqual(r.out, {}, `${key}=${value}`);
  }
});

test('gate: a CI run of a commit that main has moved past is skipped, not deployed over the newer one', () => {
  const r = runGate(RUN_OK, { tip: OLD });
  assert.equal(r.status, 0, r.stdout);
  assert.deepEqual(r.out, { deploy: 'false', stage: 'dev', sha: HEAD });
  assert.match(r.stdout, /superseded/);
});

test('gate: a dispatch deploys the tip of main, or an earlier commit of main that passed CI (rollback)', () => {
  assert.deepEqual(runGate(DISPATCH).out, { deploy: 'true', stage: 'prod', sha: HEAD });
  const back = runGate({ ...DISPATCH, INPUT_STAGE: 'dev', INPUT_COMMIT: OLD });
  assert.deepEqual(back.out, { deploy: 'true', stage: 'dev', sha: OLD });
  assert.match(back.calls, new RegExp(`compare/${OLD}\\.\\.\\.main`));
  assert.match(back.calls, new RegExp(`head_sha=${OLD}&event=push&status=success`));
  assert.deepEqual(runGate(DISPATCH, { compare: 'identical' }).out.deploy, 'true');
});

test('gate: a dispatch from another branch, of an unknown stage, a bad SHA, a commit off main or without CI is refused', () => {
  const cases = [
    [{ ...DISPATCH, REF: 'refs/heads/feature' }, {}],
    [{ ...DISPATCH, INPUT_STAGE: 'staging' }, {}],
    [{ ...DISPATCH, INPUT_STAGE: '' }, {}],
    [{ ...DISPATCH, INPUT_COMMIT: 'abc123' }, {}],
    [{ ...DISPATCH, INPUT_COMMIT: HEAD.toUpperCase() }, {}],
    [{ ...DISPATCH, INPUT_COMMIT: `${HEAD};rm -rf /` }, {}],
    [DISPATCH, { compare: 'diverged' }],
    [DISPATCH, { compare: 'behind' }],
    [DISPATCH, { ciRuns: '0' }],
    [{ ...DISPATCH, EVENT_NAME: 'push' }, {}],
  ];
  for (const [env, gh] of cases) {
    const r = runGate(env, gh);
    assert.equal(r.status, 1, `${JSON.stringify(env)} ${JSON.stringify(gh)}: ${r.stdout}`);
    assert.deepEqual(r.out, {});
  }
});

test('gate: without CUPMARK_DEPLOY_ENABLED exactly true, nothing deploys and the gate succeeds with a notice', () => {
  for (const value of [undefined, '', 'false', 'TRUE', 'True', ' true', 'true ', '1', 'yes']) {
    for (const event of [RUN_OK, DISPATCH]) {
      const env = { ...event, DEPLOY_ENABLED: value };
      const r = runGate(env);
      assert.equal(r.status, 0, `${String(value)}: ${r.stdout}`);
      assert.deepEqual(r.out, { deploy: 'false' }, String(value));
      assert.match(r.stdout, /::notice title=Deploys are off::.*CUPMARK_DEPLOY_ENABLED.*set it to true/);
      assert.equal(r.calls, '', 'no GitHub API call while deploys are off');
    }
  }
  // Even an invalid dispatch is not looked at while off.
  assert.deepEqual(runGate({ ...DISPATCH, DEPLOY_ENABLED: 'false', REF: 'refs/heads/feature' }).out, { deploy: 'false' });
});

test('deploy.yml: the switch is read from vars only, and every deploy job needs the gate to say deploy=true', () => {
  assert.equal(gateStep.env.DEPLOY_ENABLED, '${{ vars.CUPMARK_DEPLOY_ENABLED }}');
  const text = readWorkflow('deploy.yml');
  // The gate and the re-check step of each deploy job: always vars.
  assert.deepEqual(text.match(/[^\s]*CUPMARK_DEPLOY_ENABLED\b[^\n]*\}\}/g), Array(3).fill('vars.CUPMARK_DEPLOY_ENABLED }}'));
  assert.doesNotMatch(text, /vars\.OFF_CONTACT/, 'the mailbox is a secret, never a variable');
  assert.doesNotMatch(text, /inputs\.[A-Za-z_]*(deploy|enable)/i);
  assert.deepEqual(Object.keys(deploy.on.workflow_dispatch.inputs).sort(), ['commit', 'stage']);
  // The off check comes before any other decision in the gate script.
  const run = gateStep.run;
  assert.ok(run.indexOf('DEPLOY_ENABLED') < run.indexOf('case "$EVENT_NAME"'));
  assert.match(run, /if \[ "\$\{DEPLOY_ENABLED:-\}" != "true" \]; then/);
  for (const [id, job] of Object.entries(deploy.jobs)) {
    if (id === 'gate') continue;
    assert.equal(job.needs, 'gate', id);
    assert.match(job.if, /needs\.gate\.outputs\.deploy == 'true'/, id);
    assert.ok(job.environment === 'dev' || job.environment === 'prod', id);
  }
});

test('gate: a CI run of a pull request (a fork branch may be called main) is skipped quietly, not failed', () => {
  for (const event of ['pull_request', 'pull_request_review', 'workflow_dispatch']) {
    const r = runGate({ ...RUN_OK, RUN_EVENT: event, RUN_REPO: 'fork/r' });
    assert.equal(r.status, 0, `${event}: ${r.stdout}`);
    assert.deepEqual(r.out, { deploy: 'false' });
    assert.doesNotMatch(r.stdout, /Not deploying/);
    assert.equal(r.calls, '');
  }
});

// The re-check at the start of each deploy job: "Re-run failed jobs" reuses old gate outputs.
function runRecheck(job, env, tip = HEAD) {
  const step = deploy.jobs[job].steps.find((st) => st.name === 'Re-check the gate');
  const dir = mkdtempSync(join(tmpdir(), 'deploy-recheck-'));
  try {
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    const log = join(dir, 'gh.log');
    writeFileSync(
      join(bin, 'gh'),
      `#!/usr/bin/env bash
echo "gh $*" >> "${log}"
case "$*" in
  "api repos/o/r/git/ref/heads/main --jq .object.sha") echo "${tip}" ;;
  *) echo "unexpected gh call: $*" >&2; exit 99 ;;
esac
`,
      { mode: 0o755 },
    );
    const merged = Object.fromEntries(
      Object.entries({ DEPLOY_ENABLED: 'true', GH_TOKEN: 'x', REPO: 'o/r', SHA: HEAD, PATH: `${bin}:${process.env.PATH}`, ...env }).filter(([, v]) => v !== undefined),
    );
    const r = runShell(step.run, merged, dir);
    let calls = '';
    try {
      calls = readFileSync(log, 'utf8');
    } catch {
      calls = '';
    }
    return { ...r, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const job of Object.values(DEPLOY_JOBS)) {
  test(`${job}: the re-check passes for the tip of main, and fails a re-run once deploys are off or main moved on`, () => {
    assert.equal(runRecheck(job, { EVENT_NAME: 'workflow_run' }).status, 0);
    assert.equal(runRecheck(job, { EVENT_NAME: 'workflow_dispatch', SHA: OLD }).status, 0, 'a rollback is not a tip');
    for (const value of [undefined, 'false', 'TRUE']) {
      const off = runRecheck(job, { EVENT_NAME: 'workflow_run', DEPLOY_ENABLED: value });
      assert.equal(off.status, 1, String(value));
      assert.match(off.stdout, /Deploys are off/);
      assert.equal(off.calls, '');
    }
    const moved = runRecheck(job, { EVENT_NAME: 'workflow_run' }, OLD);
    assert.equal(moved.status, 1);
    assert.match(moved.stdout, /Superseded.*Re-run all jobs/);
    assert.equal(runRecheck(job, { EVENT_NAME: 'workflow_run', SHA: '' }).status, 1);
  });
}

test('stage commands: cdk is found with options before the verb, npx cdk@version, npm run cdk -- and continuations', () => {
  const job = (env, run) => `
name: d
on: workflow_dispatch
permissions: {}
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    environment: ${env}
    steps:
      - run: |
${run.split('\n').map((l) => `          ${l}`).join('\n')}
`;
  const check = (env, run) => checkWorkflow(job(env, run), { strict: true });
  has(check('dev', 'npx cdk -c stage=dev deploy --all'), 'cdk deploy --all');
  has(check('dev', 'npx cdk --app "node x" -c stage=prod deploy prod/core'), 'must name exactly the stack');
  has(check('dev', 'npx cdk@2.1149.0 destroy dev/core'), 'runs cdk destroy');
  has(check('dev', 'npm run cdk -- deploy cupmark-prod-core'), 'must name exactly the stack');
  has(check('dev', 'npm run cdk -- bootstrap'), 'runs cdk bootstrap');
  has(check('dev', './node_modules/.bin/cdk deploy --all'), 'cdk deploy --all');
  has(check('dev', 'npx cdk \\\n  deploy \\\n  --all'), 'cdk deploy --all');
  has(check('dev', 'cd infra && npx cdk -v "deploy" "prod/core"'), 'must name exactly the stack');
  has(check('dev', 'npx aws-cdk deploy --all'), 'cdk deploy --all');
  has(check('dev', 'npx aws-cdk@2 destroy dev/core'), 'runs cdk destroy');
  has(check('dev', 'npx cdk deploy dev/core; npx cdk destroy'), 'runs cdk destroy');
  has(check('dev', 'npx cdk deploy dev/core && npx cdk deploy prod/core'), 'must name exactly the stack');
  has(check('dev', 'npx cdk diff dev/core || npx cdk deploy --all'), 'cdk deploy --all');
  has(check('dev', 'npx cdk deploy dev/core | tee log; npx aws-cdk bootstrap'), 'runs cdk bootstrap');
  has(check('dev', '(cd infra && npx cdk destroy)'), 'runs cdk destroy');
  has(check('dev', 'x=$(npx cdk bootstrap)'), 'runs cdk bootstrap');
  has(check('dev', 'echo `npx cdk destroy`'), 'runs cdk destroy');
  has(check('dev', '(cd infra && npx cdk deploy --all)'), 'cdk deploy --all');
  assert.deepEqual(check('dev', '(cd infra && npx cdk deploy dev/core)'), []);
  assert.deepEqual(check('dev', 'npx cdk diff dev/core; npx cdk deploy dev/core | tee deploy.log'), []);
  assert.deepEqual(check('dev', 'npx cdk -c stage=dev deploy dev/core --require-approval never'), []);
  assert.deepEqual(check('dev', 'npx cdk@2.1149.0 \\\n  deploy dev/core'), []);
  // Not cdk invocations: no finding.
  assert.deepEqual(check('dev', 'npm i aws-cdk-lib\ncat cdk.json\nnpx cdk synth -c x=deploy\necho cdk-deploy'), []);
});

// M19-T2: a script test that no step of ci.yml runs fails the check, and names the file.
const ciWith = (run) => `jobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ${JSON.stringify(run)}\n`;

test('every scripts/*.test.mjs and scripts/ci/*.test.mjs file is run by ci.yml or listed in the allowlist', () => {
  const files = scriptTestFiles();
  assert.ok(files.length >= 25, `found ${files.length} test files`);
  assert.deepEqual(unrunTestFiles(readWorkflow('ci.yml'), files, yamlParser()), []);
});

test('the not-run allowlist starts empty and every entry has a reason', () => {
  for (const [file, reason] of Object.entries(NOT_RUN_IN_CI)) {
    assert.ok(existsSync(join(root, file)), `${file} does not exist`);
    assert.ok(typeof reason === 'string' && reason.trim().length > 10, `${file} needs a reason`);
  }
});

test('a test file that no ci.yml step runs is named; a glob, a name and the allowlist cover it', () => {
  const fake = 'scripts/zz-fake-unrun.test.mjs';
  const ci = readWorkflow('ci.yml');
  // A temporary repo copy holding a fake test file (the real tree is never touched).
  const tmpRoot = mkdtempSync(join(tmpdir(), 'unrun-'));
  try {
    mkdirSync(join(tmpRoot, 'scripts', 'ci'), { recursive: true });
    writeFileSync(join(tmpRoot, fake), "import { test } from 'node:test';\ntest('x', () => {});\n");
    writeFileSync(join(tmpRoot, 'scripts', 'ci', 'zz-helper.test.mjs'), '');
    const found = scriptTestFiles(tmpRoot);
    assert.deepEqual(found, ['scripts/zz-fake-unrun.test.mjs', 'scripts/ci/zz-helper.test.mjs']);
    // The globs of ci.yml cover both files...
    assert.deepEqual(unrunTestFiles(ci, found, yamlParser()), []);
    // ...so take the glob step away to see the check fail, and name the file.
    // (The glob lives in scripts/ci/steps.json since M19-T43: take that step out of the list.)
    const withoutGlob = loadSteps().steps.filter((s) => s.id !== 'script-tests');
    assert.deepEqual(unrunTestFiles(ci, found, yamlParser(), {}, withoutGlob), [fake]);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
  assert.deepEqual(unrunTestFiles(ciWith('node --test scripts/a.test.mjs'), ['scripts/a.test.mjs', 'scripts/b.test.mjs'], yamlParser(), {}), ['scripts/b.test.mjs']);
  assert.deepEqual(unrunTestFiles(ciWith('node --test --test-concurrency=1 scripts/ci/*.test.mjs'), ['scripts/ci/a.test.mjs', 'scripts/b.test.mjs'], yamlParser(), {}), ['scripts/b.test.mjs']);
  assert.deepEqual(unrunTestFiles(ciWith('node --test \\\n  scripts/a.test.mjs \\\n  scripts/b.test.mjs'), [fake, 'scripts/a.test.mjs', 'scripts/b.test.mjs'], yamlParser(), {}), [fake]);
  assert.deepEqual(unrunTestFiles(ciWith('echo node --test'), [fake], yamlParser(), { [fake]: 'needs the Mac' }), []);
  // A glob in one directory never covers a file one level deeper.
  assert.deepEqual(unrunTestFiles(ciWith('node --test scripts/*.test.mjs'), ['scripts/ci/a.test.mjs'], yamlParser(), {}), ['scripts/ci/a.test.mjs']);
});

test('M19-T2: a commented-out, echoed, quoted or disabled node --test does not cover a file', () => {
  const f = ['scripts/a.test.mjs'];
  const unrun = (run, extra = '') => unrunTestFiles(`jobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - ${extra}run: ${JSON.stringify(run)}\n`, f, yamlParser(), {});
  assert.deepEqual(unrun('# node --test scripts/a.test.mjs'), f);
  assert.deepEqual(unrun('echo hi\n  # node --test scripts/a.test.mjs\necho bye'), f);
  assert.deepEqual(unrun('echo node --test scripts/a.test.mjs'), f);
  assert.deepEqual(unrun('echo "node --test scripts/a.test.mjs"'), f);
  assert.deepEqual(unrun('node --test scripts/a.test.mjs', 'if: false\n        '), f);
  // The real forms still count, with a trailing comment too.
  assert.deepEqual(unrun('node --test scripts/a.test.mjs # all of it'), []);
  assert.deepEqual(unrun('set -e\nFOO=1 node --test scripts/a.test.mjs'), []);
  assert.deepEqual(unrun('cd x && node --test scripts/a.test.mjs'), []);
});

// M19-T44: the build and unit steps of `ios` and `ios-newest` are written twice. They stay in the two jobs
// (a composite action cannot give each step its own timeout-minutes, which the budgets above pin), so this
// test keeps the copies from drifting: same commands, same timeouts; the only allowed differences are named.
test('ios and ios-newest: the build and unit steps are the same commands with the same timeouts', () => {
  const code = (run) => run.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  for (const name of ['Build for testing', 'Unit tests']) {
    const a = stepOf('ios', name);
    const b = stepOf('ios-newest', name);
    assert.equal(code(a.run), code(b.run), name);
    assert.equal(a['timeout-minutes'], b['timeout-minutes'], name);
  }
  // The pinned job also prints the diagnose script when the watchdog stalls; the newest job does not.
  const { WATCHDOG_DIAGNOSE: _d, ...pinnedEnv } = stepOf('ios', 'Unit tests').env;
  assert.deepEqual(pinnedEnv, stepOf('ios-newest', 'Unit tests').env);
});
