#!/usr/bin/env node
// Invariant 7 (CLAUDE.md): no third-party SDKs for analytics, ads, crash reporting or subscriptions (M19-T4).
// Fails when
// - the Xcode project, a Package.resolved or a Package.swift lists a Swift package that is not in
//   scripts/ci/sdk-allowlist.json (swiftPackages, empty at the start);
// - a Podfile, Podfile.lock, Cartfile or Cartfile.resolved exists (CocoaPods, Carthage);
// - the Xcode project links a framework, library or xcframework that is not an Apple system framework
//   of the allowlist (systemFrameworks);
// - a package.json of backend/, infra/, admin/ or contracts/ depends on a package whose name matches
//   the SDK list (npmDenyNames, npmDenyWords) and is not in npmAllow.
// CHECK_NO_SDKS_ROOT overrides the repo root (used by the test). Usage: scripts/check-no-sdks.sh
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

const SKIP_DIRS = new Set(['node_modules', '.git', 'build', 'DerivedData', '.build', 'cdk.out', 'dist']);

const BINARY_SUFFIX = /\.(framework|xcframework|a|dylib)$/;

/** Files of the tree, and (in `binaries`) every .framework/.xcframework/.a/.dylib, file or folder. Symlinks are not followed. */
function walk(dir, out = [], binaries = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    let st;
    try { st = lstatSync(p); } catch { continue; }
    if (st.isSymbolicLink()) continue;
    if (BINARY_SUFFIX.test(name)) binaries.push(p);
    if (st.isDirectory()) walk(p, out, binaries);
    else out.push(p);
  }
  out.binaries = binaries;
  return out;
}

const wildcard = (pattern) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');

export function checkNpmName(name, policy) {
  if ((policy.npmAllow ?? []).includes(name)) return null;
  if (name.startsWith('@aws-sdk/') || name.startsWith('@smithy/') || name.startsWith('@types/')) return null;
  for (const pattern of policy.npmDenyNames ?? []) if (wildcard(pattern).test(name)) return `matches ${pattern}`;
  const tokens = name.toLowerCase().split(/[\/@_.-]+/).filter(Boolean);
  for (const word of policy.npmDenyWords ?? []) if (tokens.includes(word)) return `contains the word "${word}"`;
  return null;
}

/** All findings (strings) for the tree at `root`, with the allowlist `policy`. */
export function check(root, policy) {
  const findings = [];
  const rel = (p) => relative(root, p);
  const files = walk(root);
  const allowedPackages = new Set((policy.swiftPackages ?? []).map((v) => v.trim().toLowerCase().replace(/\.git$/, '').replace(/\/$/, '')));
  // Exact match of the identity or of the repository address (a trailing .git or slash does not matter).
  const normal = (v) => v.trim().toLowerCase().replace(/\.git$/, '').replace(/\/$/, '');
  const packageAllowed = (id) => allowedPackages.has(normal(id));

  for (const f of files.binaries) {
    if (rel(f).startsWith('ios/') || rel(f).startsWith('ios\\')) {
      const name = f.split('/').pop();
      const system = /^(.+)\.framework$/.exec(name);
      findings.push(`${rel(f)}: a ${system ? 'framework' : 'binary library'} inside ios/ (${name}) is not allowed: the folders are synchronized, so Xcode would link it without a project entry`);
    }
  }
  for (const f of files) {
    const base = f.split('/').pop();
    if (['Podfile', 'Podfile.lock', 'Cartfile', 'Cartfile.resolved'].includes(base)) {
      findings.push(`${rel(f)}: CocoaPods or Carthage is not allowed`);
    }
    if (base === 'Package.resolved') {
      let doc;
      try { doc = JSON.parse(readFileSync(f, 'utf8')); } catch { findings.push(`${rel(f)}: not valid JSON`); continue; }
      const pins = doc.pins ?? doc.object?.pins ?? [];
      for (const pin of pins) {
        const id = String(pin.identity ?? pin.package ?? pin.repositoryURL ?? pin.location ?? '?');
        if (!packageAllowed(id) && !packageAllowed(String(pin.location ?? pin.repositoryURL ?? ''))) findings.push(`${rel(f)}: Swift package "${id}" is not in the allowlist`);
      }
    }
    if (base === 'Package.swift') {
      for (const m of readFileSync(f, 'utf8').matchAll(/\.package\s*\(([^)]*)\)/g)) {
        const url = /(?:url|path|name):\s*"([^"]+)"/.exec(m[1])?.[1] ?? m[1];
        if (!packageAllowed(url)) findings.push(`${rel(f)}: dependency ".package(${m[1].trim().slice(0, 60)})" is not in the allowlist`);
      }
    }
    if (base === 'project.pbxproj') checkProject(f, readFileSync(f, 'utf8'));
    if (base === 'package-lock.json' && /^(backend|infra|admin|contracts)$/.test(rel(dirname(f)))) {
      const lock = JSON.parse(readFileSync(f, 'utf8'));
      const names = new Set();
      for (const key of Object.keys(lock.packages ?? {})) {
        const i = key.lastIndexOf('node_modules/');
        if (i >= 0) names.add(key.slice(i + 'node_modules/'.length));
      }
      for (const key of Object.keys(lock.dependencies ?? {})) names.add(key);
      for (const name of [...names].sort()) {
        const why = checkNpmName(name, policy);
        if (why) findings.push(`${rel(f)}: locked package "${name}" ${why} (analytics, ads, crash reporting and subscription SDKs are not allowed)`);
      }
    }
    if (base === 'package.json' && /^(backend|infra|admin|contracts)$/.test(rel(dirname(f)))) {
      const pkg = JSON.parse(readFileSync(f, 'utf8'));
      for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
        for (const name of Object.keys(pkg[section] ?? {})) {
          const why = checkNpmName(name, policy);
          if (why) findings.push(`${rel(f)}: ${section} "${name}" ${why} (analytics, ads, crash reporting and subscription SDKs are not allowed)`);
        }
      }
    }
  }

  function checkProject(file, text) {
    const where = rel(file);
    for (const kind of ['XCRemoteSwiftPackageReference', 'XCLocalSwiftPackageReference', 'XCSwiftPackageProductDependency']) {
      if (text.includes(`isa = ${kind}`)) {
        const urls = [...text.matchAll(/repositoryURL = "?([^";]+)"?;/g)].map((m) => m[1]);
        const ok = urls.length > 0 && urls.every(packageAllowed) && kind !== 'XCLocalSwiftPackageReference';
        if (!ok) findings.push(`${where}: lists a Swift package (${kind}${urls.length ? ': ' + urls.join(', ') : ''}) that is not in the allowlist`);
      }
    }
    const frameworks = new Set();
    for (const m of text.matchAll(/(?:path|name)\s*=\s*"?([^";]*?)\.(framework|xcframework|dylib|a|tbd)"?\s*;/g)) frameworks.add(`${m[1].split('/').pop()}.${m[2]}`);
    // Linker flags: only inside an OTHER_LDFLAGS value (a list in parentheses or one quoted string).
    for (const block of text.matchAll(/OTHER_LDFLAGS\s*=\s*(\([^)]*\)|"[^"]*"|[^;]*);/g)) {
      for (const m of block[1].matchAll(/-(?:weak_)?framework["',\s]*([A-Za-z0-9_]+)"?/g)) frameworks.add(`${m[1]}.framework`);
      for (const m of block[1].matchAll(/(?:^|[\s",(])-l([A-Za-z0-9_+-]+)/g)) if (!['c++', 'z', 'sqlite3', 'xml2'].includes(m[1])) frameworks.add(`lib${m[1]}.a`);
    }
    for (const fw of frameworks) {
      const [name, ext] = [fw.replace(/\.[a-z]+$/, ''), fw.split('.').pop()];
      if (ext === 'framework' && (policy.systemFrameworks ?? []).includes(name)) continue;
      findings.push(`${where}: links ${fw}, which is not an Apple system framework of the allowlist`);
    }
  }
  return findings;
}

function main() {
  const root = resolve(process.env.CHECK_NO_SDKS_ROOT ?? join(here, '..'));
  const policyFile = join(root, 'scripts', 'ci', 'sdk-allowlist.json');
  if (!existsSync(policyFile)) {
    console.error(`check-no-sdks: FAILED. ${policyFile} is missing`);
    process.exit(1);
  }
  const findings = check(root, JSON.parse(readFileSync(policyFile, 'utf8')));
  if (findings.length === 0) {
    console.log('check-no-sdks: ok (no Swift packages, CocoaPods, Carthage, foreign frameworks or SDK npm packages)');
    return;
  }
  console.error('check-no-sdks: FAILED (invariant 7: no third-party SDKs):');
  for (const f of findings) console.error(`  - ${f}`);
  process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
