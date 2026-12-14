#!/usr/bin/env node
// Keeps the docs consistent in two small ways (M19-T6, M19-T8). Plain Node, no install.
//
// 1. Every ADR file in docs/decisions/ (NNNN-*.md) has a `Status:` line in its first ten lines.
// 2. Every relative markdown link in docs/design/*.md points to a file or folder that exists
//    (links to http(s), mailto and in-page anchors are not checked; a #fragment is ignored).
//
// Usage: node scripts/check-docs.mjs [repo-root]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function adrsWithoutStatus(root) {
  const dir = join(root, 'docs', 'decisions');
  return readdirSync(dir)
    .filter((f) => /^\d{4}-.*\.md$/.test(f))
    .filter((f) => !readFileSync(join(dir, f), 'utf8').split('\n').slice(0, 10).some((l) => /\bStatus:/.test(l)))
    .map((f) => `docs/decisions/${f}: no Status: line in the first ten lines`);
}

export function brokenDesignLinks(root) {
  const dir = join(root, 'docs', 'design');
  const problems = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.md'))) {
    const text = readFileSync(join(dir, f), 'utf8').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    for (const m of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const path = decodeURIComponent(target.split('#')[0]);
      if (path === '') continue;
      if (!existsSync(resolve(dir, path))) problems.push(`docs/design/${f}: link to missing file ${target}`);
    }
  }
  return problems;
}

export function checkDocs(root) {
  return [...adrsWithoutStatus(root), ...brokenDesignLinks(root)];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
  const problems = checkDocs(root);
  for (const p of problems) console.error(p);
  if (problems.length > 0) process.exit(1);
  console.log('check-docs: ok');
}
