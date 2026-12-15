// Tests of scripts/generate-l10n.mjs (M19-T51): the generated accessors equal the golden list, the committed
// L10n.swift is current, and the catalogue rules (English and German for every key) hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAccessors, accessorName, generate, renderAccessor, renderSwift, tutorialKeys, GENERATED_FILE, CATALOG_FILE, ACCESSORS_FILE, TUTORIAL_DATA_FILE } from './generate-l10n.mjs';

/** `var name: Type` or `func name(params) -> Type` of every member of the enum, one per line. */
export function signatures(swift) {
  return swift.split('\n').flatMap((line) => {
    const v = line.match(/^ {4}static var (\w+): (LocalizedStringKey|String) \{/);
    if (v) return [`var ${v[1]}: ${v[2]}`];
    const f = line.match(/^ {4}static func (\w+)\((.*)\) -> (String|Text) \{/);
    return f ? [`func ${f[1]}(${f[2]}) -> ${f[3]}`] : [];
  });
}

const catalog = () => JSON.parse(readFileSync(CATALOG_FILE, 'utf8'));
const exceptions = () => JSON.parse(readFileSync(ACCESSORS_FILE, 'utf8'));
const unit = (en, de) => ({ extractionState: 'manual', localizations: { en: { stringUnit: { state: 'translated', value: en } }, de: { stringUnit: { state: 'translated', value: de } } } });

test('the generated accessors keep every name and signature of the hand-written L10n.swift (golden list)', () => {
  const golden = readFileSync(new URL('./l10n-accessors.golden.txt', import.meta.url), 'utf8').split('\n').filter(Boolean);
  assert.ok(golden.length > 1000, `golden list has ${golden.length} lines`);
  const generated = new Set(signatures(generate()));
  const missing = golden.filter((s) => !generated.has(s));
  // New strings add accessors; none may disappear or change its signature, or a call site breaks.
  assert.deepEqual(missing, []);
});

test('every member of the generated file is read by signatures() (the pattern did not stop matching)', () => {
  const swift = generate();
  const members = swift.match(/^ {4}static (?:var|func) /gm) ?? [];
  assert.equal(signatures(swift).length, members.length);
});

test('the committed L10n.swift is what the generator writes (drift)', () => {
  assert.equal(readFileSync(GENERATED_FILE, 'utf8'), generate(), 'run node scripts/generate-l10n.mjs');
});

test('the generator is deterministic', () => {
  assert.equal(generate(), generate());
});

test('accessorName: camelCase of the key parts', () => {
  assert.equal(accessorName('sign_in.apple_button'), 'signInAppleButton');
  assert.equal(accessorName('app.title'), 'appTitle');
  assert.equal(accessorName('info.label %@'), 'infoLabel');
});

test('renderAccessor writes each kind the way the app uses it', () => {
  assert.equal(renderAccessor({ kind: 'key', name: 'appTitle', key: 'app.title' }), '    static var appTitle: LocalizedStringKey { "app.title" }');
  assert.equal(renderAccessor({ kind: 'string', name: 'a', key: 'a.b' }), '    static var a: String { String(localized: "a.b") }');
  assert.equal(
    renderAccessor({ kind: 'function', name: 'f', key: 'f.k %@ %@', params: '_ x: String, y: String, bundle: Bundle = .main', args: ['x', 'y'] }),
    '    static func f(_ x: String, y: String, bundle: Bundle = .main) -> String { String(localized: "f.k \\(x) \\(y)", bundle: bundle) }',
  );
  assert.equal(
    renderAccessor({ kind: 'function', name: 'g', key: 'g.k %@', params: 'time: String', args: ['time'] }),
    '    static func g(time: String) -> String { String(localized: "g.k \\(time)") }',
  );
  assert.equal(
    renderAccessor({ kind: 'text', name: 'h', key: 'h.k %@', params: 'subject: LocalizedStringKey', args: ['subject'] }),
    '    static func h(subject: LocalizedStringKey) -> Text { Text("h.k \\(Text(subject))") }',
  );
});

test('a key without an English or a German value fails the generator', () => {
  for (const lang of ['en', 'de']) {
    const entry = unit('A', 'B');
    delete entry.localizations[lang];
    assert.throws(() => buildAccessors({ strings: { 'a.b': entry } }, []), new RegExp(`a.b: no ${lang} value`));
  }
  const empty = unit('A', ' ');
  assert.throws(() => buildAccessors({ strings: { 'a.b': empty } }, []), /a.b: no de value/);
});

test('a key with placeholders needs an exception; an unknown or duplicate exception fails', () => {
  const strings = { 'a.b %@': unit('A %@', 'B %@'), 'c.d': unit('C', 'D') };
  assert.throws(() => buildAccessors({ strings }, []), /a\.b %@: has %@ placeholders/);
  const ok = [{ key: 'a.b %@', name: 'ab', kind: 'function', params: '_ v: String', args: ['v'] }];
  assert.deepEqual(buildAccessors({ strings }, ok).map((a) => a.name), ['ab', 'cD']);
  assert.throws(() => buildAccessors({ strings }, [...ok, { key: 'zz', name: 'zz' }]), /key zz is not in Localizable/);
  assert.throws(() => buildAccessors({ strings }, [...ok, ...ok]), /listed twice/);
  assert.throws(() => buildAccessors({ strings }, [{ ...ok[0], args: [] }]), /one name for each %@/);
});

test('two keys with the same accessor name fail, and tutorial keys get no accessor', () => {
  const strings = { 'a.b_c': unit('A', 'B'), 'a.bC': unit('A', 'B'), 'tutorial.x.1': unit('T', 'T') };
  assert.throws(() => buildAccessors({ strings }, [{ key: 'a.bC', name: 'aBC' }], new Set(['tutorial.x.1'])), /also used by/);
  assert.deepEqual(buildAccessors({ strings }, [], new Set(['tutorial.x.1', 'a.bC'])).map((a) => a.name), ['aBC']);
});

test('renderSwift is marked generated and wraps the members in enum L10n', () => {
  const swift = renderSwift([{ kind: 'key', name: 'appTitle', key: 'app.title' }]);
  assert.match(swift, /GENERATED by scripts\/generate-l10n\.mjs/);
  assert.match(swift, /enum L10n \{\n {4}static var appTitle: LocalizedStringKey \{ "app\.title" \}\n\}\n$/);
});

test('every catalogue key is either an accessor or a tutorial step key', () => {
  const skip = tutorialKeys(readFileSync(TUTORIAL_DATA_FILE, 'utf8'));
  const accessors = buildAccessors(catalog(), exceptions(), skip);
  assert.equal(accessors.length + skip.size, Object.keys(catalog().strings).length);
});
