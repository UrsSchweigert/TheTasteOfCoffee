// The score conversion between vocabulary versions (M2-T132, ADR 0057): the
// rule of contracts/README.md, "Converting scores between versions", checked
// against contracts/conversion/score_cases.json, which the backend and iOS
// tests read too. The function here only checks the file; each app implements
// the rule itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listVersions, loadVocabulary } from '../lib/vocabulary.mjs';

const contracts = join(dirname(fileURLToPath(import.meta.url)), '..');
const cases = JSON.parse(readFileSync(join(contracts, 'conversion', 'score_cases.json'), 'utf8'));
const scale = (version) => loadVocabulary(version).criteria.scale;

/** `max(newer minimum, score x newer maximum / older maximum)`, never rounded. */
const convert = (score, from, to) => Math.max(scale(to).minimum, (score * scale(to).maximum) / scale(from).maximum);

test('the file holds numbers only, under four fixed names', () => {
  assert.ok(Array.isArray(cases) && cases.length > 0);
  for (const entry of cases) {
    assert.deepEqual(Object.keys(entry), ['from_version', 'to_version', 'score', 'converted']);
    for (const value of Object.values(entry)) assert.ok(Number.isFinite(value), JSON.stringify(entry));
  }
  assert.equal(new Set(cases.map((c) => `${c.from_version}/${c.to_version}/${c.score}`)).size, cases.length, 'no case twice');
});

test('every case follows the rule, from a score that exists on its own scale', () => {
  for (const entry of cases) {
    const { from_version: from, to_version: to, score, converted } = entry;
    const why = JSON.stringify(entry);
    assert.ok(listVersions().includes(from) && listVersions().includes(to) && from <= to, why);
    const { minimum, maximum, multipleOf } = scale(from);
    assert.ok(score >= minimum && score <= maximum && Number.isInteger(score / multipleOf), why);
    assert.equal(converted, convert(score, from, to), why);
    assert.ok(converted >= scale(to).minimum && converted <= scale(to).maximum, why);
  }
});

test('the cases the task names are there, from v5 and on the latest scale itself (v7 has the scale of v6)', () => {
  const of = (from) => new Map(cases.filter((c) => c.from_version === from && c.to_version === 7).map((c) => [c.score, c.converted]));
  const fromV5 = of(5);
  for (const score of [1, 1.5, 2, 2.5, 7.5, 8, 10]) assert.ok(fromV5.has(score), `v5 ${score}`);
  // Below 2 of 10 is 1 bean; 7.5 stays 3.75 and is not rounded to a half bean.
  assert.deepEqual([fromV5.get(1), fromV5.get(1.5), fromV5.get(7.5), fromV5.get(10)], [1, 1, 3.75, 5]);
  for (const from of [6, 7]) {
    assert.ok(of(from).size > 0, `v${from}`);
    for (const [score, converted] of of(from)) assert.equal(converted, score);
  }
});
