#!/usr/bin/env node
// Proves that a comment sweep changed no code. For each TypeScript file it scans the source before
// (a git revision) and after (the working tree) into the leaf tokens of the TypeScript syntax tree, which has no
// comments or whitespace, and compares the two token lists. Equal lists mean the diff outside comments is empty.
//
// A Swift file (.swift) is compared with scripts/swift-code-tokens.mjs, which drops comments and keeps strings.
//
// Usage: node scripts/compare-stripped-sources.mjs --base <revision> <file>...
// TypeScript needs `npm ci` in backend/ (the TypeScript compiler); Swift needs nothing. Exit 0 all equal, 1 a difference, 2 usage.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { swiftCodeTokens } from './swift-code-tokens.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The leaf tokens of a TypeScript source as `kind:text` strings, comments (JSDoc too) and whitespace left out. */
export function codeTokens(ts, text, fileName = 'file.ts') {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const tokens = [];
  const isJsDoc = (node) => node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;
  const visit = (node) => {
    const children = node.getChildren(source).filter((child) => !isJsDoc(child));
    if (children.length === 0) {
      if (node.kind !== ts.SyntaxKind.EndOfFileToken) tokens.push(`${node.kind}:${node.getText(source)}`);
      return;
    }
    children.forEach(visit);
  };
  visit(source);
  return tokens;
}

/** The first index where two token lists differ, or -1. */
export function firstDifference(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i += 1) if (a[i] !== b[i]) return i;
  return -1;
}

function main(argv) {
  const baseAt = argv.indexOf('--base');
  const base = baseAt >= 0 ? argv[baseAt + 1] : undefined;
  const files = argv.filter((a, i) => !a.startsWith('--') && i !== baseAt + 1);
  if (!base || files.length === 0) {
    console.error('usage: node scripts/compare-stripped-sources.mjs --base <revision> <file>...');
    return 2;
  }
  const tsLoader = createRequire(join(root, 'backend', 'package.json'));
  const tokensOf = (text, file) => (file.endsWith('.swift') ? swiftCodeTokens(text) : codeTokens(tsLoader('typescript'), text, file));
  let bad = 0;
  for (const file of files) {
    const before = execFileSync('git', ['show', `${base}:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
    const after = readFileSync(join(root, file), 'utf8');
    const a = tokensOf(before, file);
    const b = tokensOf(after, file);
    const at = firstDifference(a, b);
    if (at < 0) console.log(`same code: ${file} (${a.length} tokens)`);
    else {
      bad += 1;
      console.log(`CODE CHANGED: ${file} at token ${at}: ${a[at] ?? '(end)'} -> ${b[at] ?? '(end)'}`);
    }
  }
  return bad === 0 ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exit(main(process.argv.slice(2)));
