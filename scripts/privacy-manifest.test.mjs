// ios/Cupmark/PrivacyInfo.xcprivacy, the list in docs/design/app-privacy-answers.md (its `<!-- checked: ... -->` tables),
// the write routes of contracts/openapi.yaml and the Swift code must agree. Plain Node, no install.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { swiftCodeTokens } from './swift-code-tokens.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(root, 'ios', 'Cupmark');
const manifestText = readFileSync(join(appDir, 'PrivacyInfo.xcprivacy'), 'utf8');
const doc = readFileSync(join(root, 'docs', 'design', 'app-privacy-answers.md'), 'utf8');
const openapi = readFileSync(join(root, 'contracts', 'openapi.yaml'), 'utf8');

/** A small reader for the plist subset of a privacy manifest: dict, array, key, string, true, false. */
function parsePlist(text) {
  const tokens = [...text.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(dict|array|true|false)\/>|<(key|string)>([^<]*)<\/\2>|<(\/?)(dict|array)>/g)];
  let i = 0;
  const value = () => {
    const [, empty, leaf, content, , open] = tokens[i++];
    if (leaf) return content;
    if (empty) return empty === 'dict' ? {} : empty === 'array' ? [] : empty === 'true';
    const out = open === 'dict' ? {} : [];
    while (tokens[i][4] !== '/') {
      if (open === 'dict') {
        const key = tokens[i++][3];
        out[key] = value();
      } else out.push(value());
    }
    i += 1;
    return out;
  };
  return value();
}

/** The cells of the rows of the table below `<!-- checked: name -->`. */
function checkedTable(markdown, name) {
  const lines = markdown.split('\n');
  const start = lines.indexOf(`<!-- checked: ${name} -->`);
  assert.ok(start >= 0, `the doc has no table "${name}"`);
  const rows = [];
  for (let i = start + 1; lines[i]?.startsWith('|'); i += 1) rows.push(lines[i].split('|').slice(1, -1).map((c) => c.trim()));
  return rows.slice(2);
}

const code = (cell) => /^`([^`]+)`/.exec(cell)?.[1];
const yesNo = (cell) => {
  assert.match(cell, /^(Yes|No)$/);
  return cell === 'Yes';
};

function manifestDataTypes(text) {
  const strip = (v) => v.replace(/^NSPrivacyCollectedDataType(Purpose)?/, '');
  return Object.fromEntries(
    parsePlist(text).NSPrivacyCollectedDataTypes.map((d) => [
      strip(d.NSPrivacyCollectedDataType),
      { purposes: d.NSPrivacyCollectedDataTypePurposes.map(strip).sort(), linked: d.NSPrivacyCollectedDataTypeLinked, tracking: d.NSPrivacyCollectedDataTypeTracking },
    ]),
  );
}

function docDataTypes(markdown) {
  return Object.fromEntries(
    checkedTable(markdown, 'data-types').map(([, key, purposes, linked, tracking]) => [
      code(key),
      { purposes: purposes.split(',').map((p) => p.replace(/\s+/g, '')).sort(), linked: yesNo(linked), tracking: yesNo(tracking) },
    ]),
  );
}

function manifestApis(text) {
  return Object.fromEntries(
    parsePlist(text).NSPrivacyAccessedAPITypes.map((a) => [a.NSPrivacyAccessedAPIType.replace('NSPrivacyAccessedAPICategory', ''), [...a.NSPrivacyAccessedAPITypeReasons].sort()]),
  );
}

const docApiRows = (markdown) => checkedTable(markdown, 'required-reason-apis').map(([category, reason]) => [code(category), code(reason), reason]);
const docApis = (markdown) => Object.fromEntries(docApiRows(markdown).filter(([, r]) => r).map(([c, r]) => [c, [r]]));

// Apple's five categories of required-reason APIs, by the symbols Swift code would use.
const CATEGORIES = {
  FileTimestamp: /\b(creationDate|creationDateKey|modificationDate|fileModificationDate|contentModificationDate|contentModificationDateKey|getattrlist|getattrlistbulk|fgetattrlist|getattrlistat)\b|(?<![\w.])([fl]?stat|fstatat)\s*\(/,
  SystemBootTime: /\b(systemUptime|mach_absolute_time)\b/,
  DiskSpace: /\b(volumeAvailableCapacity\w*|volumeTotalCapacity\w*|systemFreeSize|systemSize|statfs|statvfs|fstatfs|fstatvfs)\b/,
  ActiveKeyboards: /\bactiveInputModes\b/,
  UserDefaults: /\b(UserDefaults|AppStorage|SceneStorage)\b/,
};

const usedCategories = (sources) => Object.keys(CATEGORIES).filter((c) => sources.some((s) => CATEGORIES[c].test(swiftCodeTokens(s).join(''))));

test('the collected data types of the privacy manifest are those of the doc', () => {
  assert.deepEqual(manifestDataTypes(manifestText), docDataTypes(doc));
  const manifest = parsePlist(manifestText);
  assert.equal(manifest.NSPrivacyTracking, false);
  assert.deepEqual(manifest.NSPrivacyTrackingDomains, []);
});

test('the required-reason APIs of the code, the manifest and the doc agree', () => {
  const sources = readdirSync(appDir, { recursive: true })
    .filter((f) => f.endsWith('.swift'))
    .map((f) => readFileSync(join(appDir, f), 'utf8'));
  const used = usedCategories(sources).sort();
  assert.deepEqual(Object.keys(manifestApis(manifestText)).sort(), used, 'manifest against code');
  assert.deepEqual(manifestApis(manifestText), docApis(doc), 'manifest against doc');
  assert.deepEqual(docApiRows(doc).map(([c]) => c).sort(), Object.keys(CATEGORIES).sort(), 'the doc answers all five categories');
});

test('every write route of the contract is in the list, and what is sent at launch is declared', () => {
  const writes = [];
  let method;
  for (const line of openapi.split('\n')) {
    method = /^ {4}(get|put|post|delete|patch):/.exec(line)?.[1] ?? method;
    const operation = /^ {6}operationId: (\w+)/.exec(line)?.[1];
    if (operation && method !== 'get') writes.push(operation);
  }
  assert.ok(writes.includes('postFeedback'), 'the contract was read');
  const rows = checkedTable(doc, 'routes');
  const listed = rows.map(([route]) => code(route));
  assert.deepEqual(writes.filter((w) => !listed.includes(w)), [], 'routes without a row');
  for (const name of listed) assert.match(openapi, new RegExp(`operationId: ${name}\\n`), `${name} is not in the contract`);
  const declared = docDataTypes(doc);
  for (const [route, , type, when] of rows) {
    const key = code(type);
    if (key && when.startsWith('launch')) assert.ok(key in declared, `${route} sends ${key}, which is not declared`);
  }
});

test('a difference between manifest, doc and code is seen', () => {
  const withoutPurchases = manifestText.replace('>NSPrivacyCollectedDataTypePurchaseHistory<', '>NSPrivacyCollectedDataTypeDeviceID<');
  assert.notDeepEqual(manifestDataTypes(withoutPurchases), docDataTypes(doc));
  assert.notDeepEqual(manifestApis(manifestText.replace('35F9.1', '8FFB.1')), docApis(doc));
  assert.deepEqual(usedCategories(['let t = ProcessInfo.processInfo.systemUptime', '// activeInputModes']), ['SystemBootTime']);
});
