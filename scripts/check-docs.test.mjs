import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { adrsWithoutStatus, brokenDesignLinks, checkDocs } from './check-docs.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'check-docs-'));
  mkdirSync(join(root, 'docs', 'decisions'), { recursive: true });
  mkdirSync(join(root, 'docs', 'design'), { recursive: true });
  return root;
}

test('the repository passes', () => {
  assert.deepEqual(checkDocs(repo), []);
});

test('an ADR without a Status line fails', () => {
  const root = fixture();
  writeFileSync(join(root, 'docs/decisions/0001-a.md'), '# 0001 A\n\n- Status: accepted\n');
  writeFileSync(join(root, 'docs/decisions/0002-b.md'), '# 0002 B\n\n- Date: 2026-01-01\n');
  writeFileSync(join(root, 'docs/decisions/README.md'), '# no status needed\n');
  const out = adrsWithoutStatus(root);
  assert.equal(out.length, 1);
  assert.match(out[0], /0002-b\.md/);
});

test('a broken relative link in docs/design fails, a good one and a URL pass', () => {
  const root = fixture();
  writeFileSync(join(root, 'docs/design/a.md'), '[ok](b.md) [web](https://example.com) [anchor](#x) [bad](missing.md#top)\n');
  writeFileSync(join(root, 'docs/design/b.md'), '# b\n```\n[in code](nowhere.md)\n```\n');
  const out = brokenDesignLinks(root);
  assert.equal(out.length, 1);
  assert.match(out[0], /missing\.md/);
});
