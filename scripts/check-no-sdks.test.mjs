// Tests for scripts/check-no-sdks.sh (M19-T4, invariant 7): a clean tree, a planted Swift package,
// a planted framework, CocoaPods, and a planted npm SDK name. Hermetic: temporary trees only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check, checkNpmName } from './check-no-sdks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(root, 'scripts', 'check-no-sdks.sh');

/** A tiny tree: the real allowlist, the real project file, and the four package.json files. */
function makeTree() {
  const dir = mkdtempSync(path.join(tmpdir(), 'no-sdks-'));
  mkdirSync(path.join(dir, 'scripts', 'ci'), { recursive: true });
  cpSync(path.join(root, 'scripts', 'ci', 'sdk-allowlist.json'), path.join(dir, 'scripts', 'ci', 'sdk-allowlist.json'));
  mkdirSync(path.join(dir, 'ios', 'Cupmark.xcodeproj'), { recursive: true });
  cpSync(path.join(root, 'ios', 'Cupmark.xcodeproj', 'project.pbxproj'), path.join(dir, 'ios', 'Cupmark.xcodeproj', 'project.pbxproj'));
  for (const d of ['backend', 'infra']) {
    mkdirSync(path.join(dir, d));
    cpSync(path.join(root, d, 'package.json'), path.join(dir, d, 'package.json'));
  }
  return dir;
}
const run = (dir) => spawnSync(SCRIPT, [], { encoding: 'utf8', env: { ...process.env, CHECK_NO_SDKS_ROOT: dir } });
const withTree = (fn) => {
  const dir = makeTree();
  try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};
const failsWith = (r, fragment) => {
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stderr.includes(fragment), `expected "${fragment}" in: ${r.stderr}`);
};

test('the real tree is clean', () => {
  const r = spawnSync(SCRIPT, [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok/);
});

test('a copy of the real files is clean', () => withTree((dir) => {
  const r = run(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
}));

test('the allowlist starts with Apple frameworks only and no Swift package', () => {
  const policy = JSON.parse(readFileSync(path.join(root, 'scripts', 'ci', 'sdk-allowlist.json'), 'utf8'));
  assert.deepEqual(policy.swiftPackages, []);
  assert.deepEqual(policy.npmAllow, []);
  assert.ok(policy.systemFrameworks.includes('StoreKit'));
  assert.ok(policy.npmDenyNames.length > 20);
});

test('a planted Package.resolved pin fails, in either file format', () => withTree((dir) => {
  const f = path.join(dir, 'ios', 'Cupmark.xcodeproj', 'project.xcworkspace', 'xcshareddata', 'swiftpm', 'Package.resolved');
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify({ pins: [{ identity: 'sentry-cocoa', location: 'https://github.com/getsentry/sentry-cocoa', state: {} }], version: 3 }));
  failsWith(run(dir), 'Swift package "sentry-cocoa"');
  writeFileSync(f, JSON.stringify({ object: { pins: [{ package: 'Mixpanel', repositoryURL: 'https://github.com/mixpanel/mixpanel-swift' }] }, version: 1 }));
  failsWith(run(dir), 'Swift package "Mixpanel"');
}));

test('a package reference in the Xcode project fails', () => withTree((dir) => {
  const f = path.join(dir, 'ios', 'Cupmark.xcodeproj', 'project.pbxproj');
  const text = readFileSync(f, 'utf8');
  writeFileSync(f, text.replace('/* End PBXFileSystemSynchronizedRootGroup section */', `/* End PBXFileSystemSynchronizedRootGroup section */\n\n/* Begin XCRemoteSwiftPackageReference section */\n\t\tAAAA /* XCRemoteSwiftPackageReference "x" */ = {\n\t\t\tisa = XCRemoteSwiftPackageReference;\n\t\t\trepositoryURL = "https://example.invalid/x/x";\n\t\t};\n/* End XCRemoteSwiftPackageReference section */`));
  failsWith(run(dir), 'XCRemoteSwiftPackageReference');
}));

test('a linked framework outside the Apple allowlist fails; an allowlisted one passes', () => withTree((dir) => {
  const f = path.join(dir, 'ios', 'Cupmark.xcodeproj', 'project.pbxproj');
  const text = readFileSync(f, 'utf8');
  const add = (flags) => text.replace('/* End PBXFrameworksBuildPhase section */', `/* End PBXFrameworksBuildPhase section */\n\t\t\t\tOTHER_LDFLAGS = (\n\t\t\t\t\t${flags}\n\t\t\t\t);`);
  writeFileSync(f, add('"-framework", "FirebaseCore"'));
  failsWith(run(dir), 'FirebaseCore.framework');
  writeFileSync(f, add('"-framework", "StoreKit"'));
  assert.equal(run(dir).status, 0);
  writeFileSync(f, text.replace('/* End PBXFrameworksBuildPhase section */', '\t\tAAAA /* Foo.xcframework */ = {isa = PBXFileReference; path = Foo.xcframework; sourceTree = "<group>"; };\n/* End PBXFrameworksBuildPhase section */'));
  failsWith(run(dir), 'Foo.xcframework');
}));

test('CocoaPods and Carthage files fail', () => withTree((dir) => {
  for (const name of ['Podfile', 'Podfile.lock', 'Cartfile', 'Cartfile.resolved']) {
    writeFileSync(path.join(dir, 'ios', name), '');
    failsWith(run(dir), name);
    rmSync(path.join(dir, 'ios', name));
  }
}));

test('a planted npm SDK name in backend or infra fails, whichever section', () => withTree((dir) => {
  for (const [d, section, name] of [['backend', 'dependencies', '@sentry/node'], ['infra', 'devDependencies', 'mixpanel'], ['backend', 'dependencies', 'react-native-purchases'], ['infra', 'dependencies', 'some-analytics-lib']]) {
    const f = path.join(dir, d, 'package.json');
    const original = readFileSync(f, 'utf8');
    const pkg = JSON.parse(original);
    pkg[section] = { ...pkg[section], [name]: '1.0.0' };
    writeFileSync(f, JSON.stringify(pkg, null, 2));
    failsWith(run(dir), `${d}/package.json: ${section} "${name}"`);
    writeFileSync(f, original);
  }
}));

test('the name rules: AWS and ordinary packages pass, SDK names do not', () => {
  const policy = JSON.parse(readFileSync(path.join(root, 'scripts', 'ci', 'sdk-allowlist.json'), 'utf8'));
  for (const ok of ['@aws-sdk/client-s3', 'aws-cdk-lib', 'sharp', 'zod', 'vitest', 'typescript', 'branch-names', 'adjust-point', 'segmentation']) {
    assert.equal(checkNpmName(ok, policy), null, ok);
  }
  for (const bad of ['firebase', 'firebase-admin', '@datadog/browser-rum', 'posthog-node', 'amplitude-js', 'react-ga4', 'revenuecat-api', 'my-analytics', 'bugsnag-js', 'adapty-sdk']) {
    assert.notEqual(checkNpmName(bad, policy), null, bad);
  }
  assert.equal(checkNpmName('firebase', { ...policy, npmAllow: ['firebase'] }), null);
});

test('a framework or library found on disk under ios/ fails (synchronized folders have no project entry)', () => withTree((dir) => {
  mkdirSync(path.join(dir, 'ios', 'Cupmark', 'Vendor', 'Evil.xcframework'), { recursive: true });
  failsWith(run(dir), 'ios/Cupmark/Vendor/Evil.xcframework');
  rmSync(path.join(dir, 'ios', 'Cupmark', 'Vendor'), { recursive: true });
  mkdirSync(path.join(dir, 'ios', 'Cupmark', 'Vendor', 'Sdk.framework'), { recursive: true });
  failsWith(run(dir), 'Sdk.framework');
  rmSync(path.join(dir, 'ios', 'Cupmark', 'Vendor'), { recursive: true });
  writeFileSync(path.join(dir, 'ios', 'libx.a'), '');
  failsWith(run(dir), 'ios/libx.a');
  rmSync(path.join(dir, 'ios', 'libx.a'));
  writeFileSync(path.join(dir, 'ios', 'liby.dylib'), '');
  failsWith(run(dir), 'liby.dylib');
}));

test('an SDK that only the lockfile names (a transitive package) fails', () => withTree((dir) => {
  for (const d of ['backend', 'infra']) {
    writeFileSync(path.join(dir, d, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/ok/node_modules/@sentry/core': { version: '1' }, 'node_modules/fine': { version: '1' } } }));
    failsWith(run(dir), `${d}/package-lock.json: locked package "@sentry/core"`);
    rmSync(path.join(dir, d, 'package-lock.json'));
  }
  writeFileSync(path.join(dir, 'backend', 'package-lock.json'), JSON.stringify({ lockfileVersion: 1, dependencies: { mixpanel: { version: '1' } } }));
  failsWith(run(dir), 'locked package "mixpanel"');
}));

test('allowlist entries match exactly, not as a substring; a symlink is not followed', () => withTree((dir) => {
  const policy = JSON.parse(readFileSync(path.join(dir, 'scripts', 'ci', 'sdk-allowlist.json'), 'utf8'));
  const f = path.join(dir, 'ios', 'Package.resolved');
  writeFileSync(f, JSON.stringify({ pins: [{ identity: 'sentry-cocoa-extra', location: 'https://github.com/x/sentry-cocoa-extra.git' }] }));
  assert.equal(check(dir, { ...policy, swiftPackages: ['sentry'] }).length, 1, 'a substring does not allow it');
  assert.equal(check(dir, { ...policy, swiftPackages: ['sentry-cocoa-extra'] }).length, 0, 'the exact identity does');
  assert.equal(check(dir, { ...policy, swiftPackages: ['https://github.com/x/sentry-cocoa-extra'] }).length, 0, 'the exact address does, with or without .git');
  rmSync(f);
  const outside = mkdtempSync(path.join(tmpdir(), 'no-sdks-out-'));
  try {
    mkdirSync(path.join(outside, 'Evil.framework'));
    symlinkSync(outside, path.join(dir, 'ios', 'link'));
    assert.deepEqual(check(dir, policy), []);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
}));
