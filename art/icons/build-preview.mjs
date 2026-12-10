#!/usr/bin/env node
// Build docs/design/icon-set-preview.html (M14-T43 part 1): the contact sheet the owner approves
// in M14-T44. Self-contained: the new SVGs are inline, the old icons and the kept SF Symbols are
// small PNG masks embedded as data URIs. English only (a design document, not app text).
// Usage: node art/icons/build-preview.mjs   then see art/icons/README.md for the PNG render.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORDER } from './src/icons.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');

const NEW = ORDER.map((name) => {
  const svg = readFileSync(join(here, 'svg', `${name}.svg`), 'utf8');
  const d = /<path fill="#000" d="([^"]+)"/.exec(svg)?.[1];
  if (!d) throw new Error(`${name}: no path`);
  return { name, d };
});
const SF = ['chevron.right', 'checkmark', 'camera', 'info.circle', 'arrow.clockwise', 'bubble.left', 'sparkle', 'text.book.closed', 'globe'];
const SIX = ['IconBean', 'IconRoasterMark', 'IconAddBrew', 'IconCupShot', 'IconScan', 'IconGallery'];
const SIX_WORDS = { IconBean: 'bean', IconRoasterMark: 'roaster drum', IconAddBrew: 'Add Brew', IconCupShot: 'Brew Shot', IconScan: 'scan', IconGallery: 'gallery' };

// Icons drawn after the set was approved have no old PNG: the sheet says "new" in that column.
const oldPng = (name) => join(here, 'reference', 'old', `${name}.png`);
const HAS_OLD = ORDER.filter((name) => existsSync(oldPng(name)));
const ADDED = ORDER.filter((name) => !HAS_OLD.includes(name));
const png = (path) => `data:image/png;base64,${readFileSync(path).toString('base64')}`;
const short = (n) => n.replace(/^Icon/, '');

/** A colour of the app's asset catalogue as "#RRGGBB" (light = the default entry, dark = the dark appearance). */
function colourSet(name, mode) {
  const dir = join(root, 'ios', 'Cupmark', 'Assets.xcassets', `${name}.colorset`, 'Contents.json');
  const entries = JSON.parse(readFileSync(dir, 'utf8')).colors;
  const entry = entries.find((e) => (mode === 'dark') === Boolean(e.appearances?.some((a) => a.value === 'dark')));
  const c = entry.color.components;
  return `#${['red', 'green', 'blue'].map((k) => Math.round(Number(c[k]) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/**
 * The grounds and tints of each family (docs/design/icon-system.md section 2). The colours are read from the
 * app's colour sets, so the sheet cannot drift. The two pill grounds and the marble plate are not colour sets:
 * they are the worst pixels that scripts/check-ios-colours.mjs pins (the lightest pixel of the dark pill, the
 * darkest of the amber pill, and Espresso at 75 % over the lightest marble pixel).
 */
const C = {
  surfaceDark: colourSet('Surface', 'dark'), surfaceLight: colourSet('Surface', 'light'),
  accentDark: colourSet('AccentColor', 'dark'), accentLight: colourSet('AccentColor', 'light'),
  espresso: colourSet('Espresso', 'light'), cream: colourSet('Cream', 'light'),
  marblePlate: '#543623',
  pillDark: '#44291C', pillAmber: '#C97C2D',
  errorDark: colourSet('ErrorText', 'dark'), errorLight: colourSet('ErrorText', 'light'),
  secondaryDark: colourSet('TextSecondary', 'dark'), secondaryLight: colourSet('TextSecondary', 'light'),
};
const COLUMNS = [
  { head: 'caramel on Surface', sub: 'dark', bg: C.surfaceDark, fg: C.accentDark, sizes: [16, 24, 32], group: 'row, inline, control' },
  { head: 'caramel on Surface', sub: 'light', bg: C.surfaceLight, fg: C.accentLight, sizes: [16, 24, 32], group: 'row, inline, control' },
  { head: 'cream on Espresso', sub: 'plate', bg: C.espresso, fg: C.cream, sizes: [24], group: 'plate' },
  { head: 'cream on marble plate', sub: 'plate, worst pixel', bg: C.marblePlate, fg: C.cream, sizes: [24], group: 'plate' },
  { head: 'cream on dark pill', sub: 'control', bg: C.pillDark, fg: C.cream, sizes: [24], group: 'control' },
  { head: 'Espresso on amber pill', sub: 'control', bg: C.pillAmber, fg: C.espresso, sizes: [24], group: 'control' },
  { head: 'ErrorText on Surface', sub: 'dark', bg: C.surfaceDark, fg: C.errorDark, sizes: [16, 24], group: 'inline' },
  { head: 'ErrorText on Surface', sub: 'light', bg: C.surfaceLight, fg: C.errorLight, sizes: [16, 24], group: 'inline' },
  { head: 'TextSecondary on Surface', sub: 'dark', bg: C.surfaceDark, fg: C.secondaryDark, sizes: [16, 24], group: 'inline' },
  { head: 'TextSecondary on Surface', sub: 'light', bg: C.surfaceLight, fg: C.secondaryLight, sizes: [16, 24], group: 'inline' },
];

const newIcon = (name, size) => `<svg class="i" width="${size}" height="${size}" aria-hidden="true"><use href="#${name}"/></svg>`;
const oldIcon = (name, size) => !HAS_OLD.includes(name) ? `<small>new</small>` : `<span class="m old-${name}" style="width:${size}px;height:${size}px"></span>`;
const sfIcon = (name, size) => `<span class="m sf-${name.replace(/\./g, '-')}" style="width:${size}px;height:${size}px"></span>`;

function cells(draw) {
  return COLUMNS.map((c) => `<td class="g" style="background:${c.bg};color:${c.fg}">${c.sizes.map((s) => draw(s)).join('')}</td>`).join('');
}
const headRow = (first, extra = '') =>
  `<tr><th>${first}</th>${extra}${COLUMNS.map((c) => `<th>${c.head}<br><small>${c.sub} (${c.sizes.join(', ')} pt)</small></th>`).join('')}</tr>`;

const symbols = NEW.map((n) => `<symbol id="${n.name}" viewBox="0 0 24 24"><path d="${n.d}"/></symbol>`).join('');
// Each base64 mask is written once, as a CSS custom property, and the class only points to it.
const maskVar = (id, file) => `--mask-${id}:url(${png(file)});`;
const maskClass = (cls, id) => `.${cls}{-webkit-mask-image:var(--mask-${id});mask-image:var(--mask-${id})}`;
const sfId = (name) => name.replace(/\./g, '-');
const css = `:root{${[
  ...HAS_OLD.map((name) => maskVar(`old-${name}`, oldPng(name))),
  ...SF.map((name) => maskVar(`sf-${sfId(name)}`, join(here, 'reference', 'sf', `${name}.png`))),
].join('')}}
${[...HAS_OLD.map((name) => maskClass(`old-${name}`, `old-${name}`)), ...SF.map((name) => maskClass(`sf-${sfId(name)}`, `sf-${sfId(name)}`))].join('\n')}`;

const sixCards = SIX.map(
  (name) => `<div class="six"><div class="pair"><div class="big dark">${newIcon(name, 96)}</div><div class="big light">${newIcon(name, 96)}</div></div><div class="pair small"><div class="big dark">${oldIcon(name, 48)}</div><div class="big light">${oldIcon(name, 48)}</div></div><b>${short(name)}</b><span>${SIX_WORDS[name]}; old one below</span></div>`,
).join('');

const besideNew = [...SIX, 'IconSettings', 'IconSeal', 'IconShare', 'IconWarning', 'IconStar', 'IconStatistics'];
const beside = (bg, fg) =>
  `<div class="strip" style="background:${bg};color:${fg}">${besideNew.map((n) => newIcon(n, 24)).join('')}<span class="sep"></span>${SF.map((n) => sfIcon(n, 24)).join('')}</div>`;

const gridIcon = (name) => `<div class="gridbox"><svg class="i" width="216" height="216" aria-hidden="true"><use href="#${name}"/></svg><div class="clear"></div></div>`;

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Cupmark icon set preview (M14-T43, part 1)</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{margin:0;padding:32px 40px 64px;background:#F4EBDD;color:#2A1810;font:14px/1.5 -apple-system,"SF Pro Text",Helvetica,Arial,sans-serif;max-width:1560px}
h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:40px 0 8px}p,li{max-width:900px}small{color:#7a6a5c;font-weight:400}
table{border-collapse:collapse;margin-top:8px}th{font-size:11px;font-weight:600;text-align:center;padding:4px 6px;vertical-align:bottom;max-width:110px}
th:first-child,td:first-child{text-align:left}td{padding:0;border:1px solid #d8c9b4;text-align:center;white-space:nowrap}
td.n{padding:4px 10px;font-weight:600;font-size:12px}td.g{padding:6px 8px;min-width:48px}td.g>*{vertical-align:middle;margin:0 5px}
.i{fill:currentColor;display:inline-block}.m{display:inline-block;background:currentColor;-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center}
.sixrow{display:flex;gap:18px;flex-wrap:wrap}.six{width:200px;font-size:12px}.six b{display:block;margin-top:6px;font-size:13px}.six span{color:#7a6a5c}
.pair{display:flex}.pair .big{flex:1;display:flex;align-items:center;justify-content:center;height:128px}.pair.small .big{height:72px}
.dark{background:#2A1E17;color:#E0B27E}.light{background:#FFFBF4;color:#6B4428;border:1px solid #d8c9b4}
.strip{display:flex;align-items:center;gap:18px;padding:12px 16px;border:1px solid #d8c9b4;margin:6px 0;width:max-content}.strip .sep{width:1px;height:28px;background:currentColor;opacity:.35}
.gridwrap{display:flex;gap:32px;align-items:flex-start;flex-wrap:wrap}.gridbox{position:relative;width:216px;height:216px;background:#FFFBF4;color:#6B4428;border:1px solid #d8c9b4;
background-image:repeating-linear-gradient(0deg,#0000 0 8px,#6B442822 8px 9px),repeating-linear-gradient(90deg,#0000 0 8px,#6B442822 8px 9px)}
.gridbox .clear{position:absolute;inset:18px;border:1px dashed #c0392b}.gridbox .i{position:absolute;inset:0}
.note{background:#fff7e8;border-left:4px solid #E8942A;padding:8px 14px;margin:12px 0;max-width:900px}
code{background:#0001;padding:0 4px;border-radius:3px}
${css}
</style></head><body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true">${symbols}</svg>

<h1>Cupmark icon set: preview for approval</h1>
<p><small>M14-T43 part 1, for the owner's approval in M14-T44. Option A (decided 2026-12-09): our own set, every art icon redrawn in one style. Nothing in the app has changed yet: no asset is replaced until you approve this sheet.</small></p>

<div class="note"><b>Format chosen: plain SVG, strokes outlined to fills.</b> Each icon will be one SVG in its image set, tinted by the app (template rendering), sharp at every size. <b>Known gap: Bold Text.</b> A plain vector image does not get heavier when the person turns on Bold Text, while the SF Symbols beside it (chevrons, checkmarks, the info button) do. Custom symbols would follow Bold Text, but they must be built in the SF Symbols app, with the weight and size variants for every icon, which a script cannot do here. If you want that gap closed, say so and the set moves to custom symbols after this sheet is approved.</div>

<h2>The drawing rules</h2>
<div class="gridwrap">
<div>${gridIcon('IconBean')}<small>24 pt grid, 2 pt clear (dashed)</small></div>
<div>${gridIcon('IconCupShot')}<small>one optical size, one weight</small></div>
<ul>
<li>Artboard 24 by 24 pt (<code>viewBox="0 0 24 24"</code>), 2 pt clear on every side, so the drawing is at most 20 pt.</li>
<li>Stroke 1.5 pt, round caps and joins, outline style. Corner radius: 1.5 pt is the rule, and the hand, the photo frame and the lock follow it or are larger. Used in the set: 0.8 to 1.2 pt on small corners (arrowheads, check mark, chart line, hill line, bin, hopper, gear teeth, star and bookmark points), 1.6 pt on play, 2 to 3 pt on large frames (scan brackets, warning triangle, stop, photo frame, lock body, drum).</li>
<li>Filled only where a fill means something: the bean (it is also the rating bean), the filled star and bookmark (the "on" twins), play and stop. Their corners are rounded by the same 0.75 pt radius.</li>
<li>One colour, black in the file; the app tints it. No gradient, opacity, raster or text. Strokes are outlined to fills in the exported file.</li>
<li>Space: 1.5 pt or more between two separate strokes and inside every counter (the fingers of the hand are 1.75 pt apart, the sun ring's hole 1.5 pt). Not covered by the rule, on purpose: places where strokes join or cross (the cloud slash, the hill line meeting the photo frame, the hourglass neck), and the root of the V-notches between the gear's teeth, which close because a 1.5 pt stroke cannot draw a narrower notch.</li>
<li>Everything stays inside the 2 pt clear space, round caps included; a script test measures every file.</li>
<li>The old PNGs were read for meaning only, not traced.</li>
</ul></div>

<h2>The six coffee icons</h2>
<p>Bean, roaster drum, Add Brew, Brew Shot, scan, gallery. Each tile shows the new drawing at 96 pt in caramel on dark and on light Surface, and the old icon below it at 48 pt in the same tint (the old files come in their own colours; here they are shown as plain shapes so the weights can be compared).</p>
<div class="sixrow">${sixCards}</div>

${ADDED.length ? `<h2>Added after the approval</h2>
<p>Drawn later in the same grid and checked by the same script: <code>${ADDED.join('</code>, <code>')}</code>. <code>IconCoffeeHouse</code> (M14-T53, owner 2026-12-10: "I want an extra icon"): a plain cup with a handle on a saucer and two curls of steam, the mark of a coffee house; no lens, so it never reads as the Brew Shot.</p>
<div class="sixrow">${ADDED.map((name) => `<div class="six"><div class="pair"><div class="big dark">${newIcon(name, 96)}</div><div class="big light">${newIcon(name, 96)}</div></div><div class="pair small"><div class="big dark">${newIcon('IconCupShot', 48)}</div><div class="big light">${newIcon('IconRoasterMark', 48)}</div></div><b>${short(name)}</b><span>beside the Brew Shot cup and the roaster drum</span></div>`).join('')}</div>
` : ''}
<h2>New icons beside the SF Symbols that stay</h2>
<p>24 pt, caramel on Surface, dark and light. Left of the line: six coffee icons and six others of the new set. Right: <code>${SF.join('</code>, <code>')}</code> (Regular weight). Check that the weight and the optical size sit well together.</p>
${beside(C.surfaceDark, C.accentDark)}
${beside(C.surfaceLight, C.accentLight)}

<h2>All ${ORDER.length} new icons, beside the old ones, in every tint</h2>
<p>The first column after the name is the old icon at 24 pt in dark caramel (shown as a plain shape). Then the new icon at 16, 24 and 32 pt in each family's tint on its ground, in both appearances: caramel on Surface (row, inline and control families), cream on opaque Espresso and on the marble plate (plate family, worst marble pixel), cream on the dark pill and Espresso on the amber pill (control family), and ErrorText and TextSecondary on Surface (inline family). Every pairing here is at least 4.5:1, checked by <code>scripts/check-ios-colours.mjs</code>; this sheet only shows the shapes.</p>
<table>
${headRow('icon', '<th>old icon<br><small>caramel, dark (24 pt)</small></th>')}
${NEW.map((n) => `<tr><td class="n">${short(n.name)}</td><td class="g" style="background:${C.surfaceDark};color:${C.accentDark}">${oldIcon(n.name, 24)}</td>${cells((s) => newIcon(n.name, s))}</tr>`).join('\n')}
</table>

<h2>The SF Symbols that stay</h2>
<p>Drawn at the same sizes and in the same tints, rendered by macOS at Regular weight. They keep the weight the system gives them, and follow Bold Text.</p>
<table>
${headRow('symbol')}
${SF.map((n) => `<tr><td class="n">${n}</td>${cells((s) => sfIcon(n, s))}</tr>`).join('\n')}
</table>
</body></html>
`;

const out = join(root, 'docs', 'design', 'icon-set-preview.html');
writeFileSync(out, html);
console.log(`wrote ${out} (${Math.round(html.length / 1024)} KB)`);
