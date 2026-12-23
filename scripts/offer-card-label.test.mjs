// Every view that is an offer card carries the "Werbung" label (ADR 0113 point 2; M22-T13).
// A SwiftUI view named like an offer, deal or placement card (struct <Name>Card: View) must use `.offerCard(` of
// ios/Cupmark/Sharing/OfferCards.swift in its file, and every OfferCardKind must name the Werbung key.
// Run: node --test scripts/offer-card-label.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..', 'ios', 'Cupmark');

function swiftFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'UITestSupport' || name === 'Generated' ? [] : swiftFiles(path);
    return name.endsWith('.swift') ? [path] : [];
  });
}

test('every offer, deal or placement card view uses the Werbung label', () => {
  const cardView = /struct\s+(\w*(?:Offer|Deal|Placement)\w*Card)\s*:\s*[^{]*\bView\b/g;
  const unlabelled = [];
  for (const file of swiftFiles(app)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(cardView)) {
      if (!text.includes('.offerCard(')) unlabelled.push(`${match[1]} in ${file}`);
    }
  }
  assert.deepEqual(unlabelled, [], 'an offer card without the Werbung label');
});

test('every OfferCardKind names the Werbung key', () => {
  const text = readFileSync(join(app, 'Sharing', 'OfferCards.swift'), 'utf8');
  const kinds = [...text.matchAll(/^\s*case (\w+)\s*$/gm)].map((m) => m[1]);
  assert.ok(kinds.length >= 2, 'the card kinds');
  const labelBlock = text.slice(text.indexOf('var labelKey'), text.indexOf('func isShown'));
  for (const kind of kinds) assert.ok(labelBlock.includes(`.${kind}`), `${kind} has no label`);
  assert.ok(labelBlock.includes('"offers.label.werbung"'));
});
