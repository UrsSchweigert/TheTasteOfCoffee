#!/usr/bin/env node
// Static check of the coffee look (M2-T41, ADR 0032, ios/README.md "Look"). Colours are
// named colour sets in ios/Cupmark/Assets.xcassets and are read in one place,
// ios/Cupmark/Theme/Theme.swift. This fails, in any other Swift file of ios/Cupmark, on:
// - a colour literal: Color(red:, Color(white:, Color(hue:, Color(.sRGB, UIColor(, NSColor(,
//   Color(uiColor:, Color(cgColor:, a colour set read by name (Color("...")) and a hex string
//   ("#6B4428", "0x6B4428");
// - a system colour used as a brand tint or fill: .indigo .blue .orange .green .yellow .pink
//   .purple .brown .teal .mint .cyan .gray .grey, as Color.x or as the argument of a
//   colour modifier (.tint, .foregroundStyle, .foregroundColor, .background, .fill, ...);
// - the system's translucent .secondary/.tertiary/.quaternary as a text colour (ADR 0032, point 3):
//   use .secondaryText() or Theme.textSecondary;
// - .white and .black, except in AppleSignInButton.swift, whose colours Apple's guidelines fix.
// Allowed: .red (error and destructive meaning), .primary, .clear, .tint, Theme.* and the
// modifiers of Theme.swift. UITestSupport/ (Debug only), Generated/ and Theme/ are not checked.
//
// Usage: node scripts/check-ios-colours.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lexSwift } from './check-ios-strings.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const APP_DIR = join(root, 'ios', 'Cupmark');
export const THEME_DIR = join(APP_DIR, 'Theme');
const UNCHECKED_DIRS = [THEME_DIR, join(APP_DIR, 'UITestSupport'), join(APP_DIR, 'Generated')];
/** Files that may use .white and .black, with the reason. */
export const WHITE_BLACK_FILES = new Map([
  ['AppleSignInButton.swift', 'Sign in with Apple is black or white by Apple\'s guidelines'],
]);

const SYSTEM_COLOURS = 'indigo|blue|orange|green|yellow|pink|purple|brown|teal|mint|cyan|gray|grey';
const COLOUR_MODIFIERS =
  'tint|foregroundStyle|foregroundColor|background|overlay|accentColor|fill|stroke|listRowBackground|shadow|border|badge';
const HIERARCHICAL = 'secondary|tertiary|quaternary|quinary';

const RULES = [
  { re: /\b(?:Color|UIColor|NSColor)\s*\(\s*(?:red|white|hue|\.sRGB|\.displayP3|\.sRGBLinear|uiColor|cgColor|nsColor)\b/g, message: 'colour literal' },
  { re: /\b(?:UIColor|NSColor)\s*[(.]/g, message: 'UIKit colour; use Theme' },
  { re: /\bColor\s*\(\s*\./g, message: 'Color(...) built from a system colour; use Theme' },
  { re: new RegExp(`\\bColor\\.(${SYSTEM_COLOURS})\\b`, 'g'), message: 'system colour as a brand colour; use Theme.accent' },
  {
    re: new RegExp(`\\.(?:${COLOUR_MODIFIERS})\\s*\\(\\s*(?:Color)?\\.(${SYSTEM_COLOURS})\\b`, 'g'),
    message: 'system colour as a brand colour; use Theme.accent',
  },
  { re: new RegExp(`\\b(?:Color|HierarchicalShapeStyle)\\.(${HIERARCHICAL})\\b`, 'g'), message: 'system secondary colour; use .secondaryText() or Theme.textSecondary' },
  { re: new RegExp(`\\.foreground(?:Style|Color)\\s*\\(\\s*\\.(${HIERARCHICAL})\\b`, 'g'), message: 'system secondary colour; use .secondaryText() or Theme.textSecondary' },
];
// More ways to write a colour or a brand tint (review of M2-T41).
RULES.push(
  { re: /#colorLiteral\s*\(/g, message: 'colour literal' },
  { re: /\b(?:Linear|Radial|Angular|Elliptical)Gradient\s*\(/g, message: 'gradient; colours come from Theme' },
  { re: /\bColor\s*\.\s*init\s*\(/g, message: 'Color(...) built from values; use Theme' },
  { re: /\b0x[0-9A-Fa-f]{6,8}\b/g, message: 'integer hex colour' },
  { re: new RegExp(`\\.(?:${COLOUR_MODIFIERS}|strokeBorder|listItemTint)\\s*\\(\\s*\\.(${HIERARCHICAL})\\b`, 'g'), message: 'system secondary colour; use .secondaryText() or Theme.textSecondary' },
  // A system colour in a ternary: `c ? .blue : .red`.
  { re: new RegExp(`[?:]\\s*(?:Color)?\\.(${SYSTEM_COLOURS})\\b(?![A-Za-z0-9_(])`, 'g'), message: 'system colour as a brand colour in a condition; use Theme' },
  { re: new RegExp(`\\.(?:strokeBorder|listItemTint)\\s*\\(\\s*(?:Color)?\\.(${SYSTEM_COLOURS})\\b`, 'g'), message: 'system colour as a brand colour; use Theme.accent' },
);
const WHITE_BLACK = [
  /\bColor\.(white|black)\b/g,
  new RegExp(`\\.(?:${COLOUR_MODIFIERS})\\s*\\(\\s*(?:Color)?\\.(white|black)\\b`, 'g'),
];
// A hex colour in a string: "#6B4428", "#6B4428FF", "0x6B4428".
const HEX_STRING = /^"(?:#|0x)(?:[0-9A-Fa-f]{3,4}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})"$/;
// A colour set read by name: Color("Name"), UIColor(named: "Name"), Color("Name", bundle:).
const NAMED_COLOUR = /\b(?:Color|UIColor)\s*\(\s*(?:named\s*:\s*)?$/;

const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;

/**
 * Colour findings in one Swift file, each `{ line, message }`. `fileName` is the base name,
 * which decides whether .white and .black are allowed.
 */
export function colourProblems(source, fileName = '') {
  const { masked, strings } = lexSwift(source);
  const problems = [];
  const seen = new Set();
  const add = (offset, message) => {
    const key = `${offset}:${message}`;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push({ line: lineAt(source, offset), message });
  };
  for (const { re, message } of RULES) {
    for (const match of masked.matchAll(re)) add(match.index, `${message}: ${match[0].trim()}`);
  }
  if (!WHITE_BLACK_FILES.has(fileName)) {
    for (const re of WHITE_BLACK) {
      for (const match of masked.matchAll(re)) add(match.index, `.white/.black are for Sign in with Apple only: ${match[0].trim()}`);
    }
  }
  for (const [start, end] of strings) {
    const literal = source.slice(start, end);
    if (HEX_STRING.test(literal)) add(start, `hex colour string ${literal}`);
    if (NAMED_COLOUR.test(masked.slice(Math.max(0, start - 40), start))) add(start, `colour set read by name, ${literal}; use Theme`);
  }
  return problems.sort((a, b) => a.line - b.line);
}

function swiftFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...swiftFiles(path));
    else if (entry.endsWith('.swift')) out.push(path);
  }
  return out;
}

// ---- The palette: named colour sets and their contrast (ADR 0032) ----

export const ASSETS_DIR = join(APP_DIR, 'Assets.xcassets');
export const COLOUR_NAMES = ['AccentColor', 'OnAccent', 'FormBackground', 'ListBackground', 'Surface', 'TextPrimary', 'TextSecondary', 'SwipeAction', 'SwipeActionSecondary', 'SwipeActionDestructive', 'ErrorText', 'AverageMarker', 'Cream', 'Espresso', 'Amber', 'Busy'];
export const APPEARANCES = ['light', 'dark'];
/** Minimum WCAG 2.x contrast ratio for normal text and for controls the ADR lists. */
export const MIN_CONTRAST = 4.5;
/** Cream (#F3E3C8) on dark espresso (#2A1810), the same in light and dark mode. */
const CREAM_ON_ESPRESSO = 13.45;
/**
 * Every pairing of ADR 0032, point 2: `[foreground, background]`, with the ratio the ADR
 * records per appearance (a changed value must also change the ADR).
 */
export const PAIRINGS = [
  ['AccentColor', 'FormBackground', { light: 7.16, dark: 9.52 }],
  ['AccentColor', 'ListBackground', { light: 7.48, dark: 9.26 }],
  ['AccentColor', 'Surface', { light: 8.2, dark: 8.36 }],
  ['TextPrimary', 'FormBackground', { light: 13.79, dark: 15.37 }],
  ['TextPrimary', 'ListBackground', { light: 14.4, dark: 14.96 }],
  ['TextPrimary', 'Surface', { light: 15.8, dark: 13.5 }],
  ['TextSecondary', 'FormBackground', { light: 6.98, dark: 8.56 }],
  ['TextSecondary', 'ListBackground', { light: 7.29, dark: 8.33 }],
  ['TextSecondary', 'Surface', { light: 7.99, dark: 7.52 }],
  ['OnAccent', 'AccentColor', { light: 8.2, dark: 9.52 }],
  // The system draws a swipe action's label in white.
  ['White', 'SwipeAction', { light: 8.46, dark: 5.84 }],
  ['White', 'SwipeActionSecondary', { light: 8.24, dark: 6.9 }],
  ['White', 'SwipeActionDestructive', { light: 6.54, dark: 5.96 }],
  ['ErrorText', 'FormBackground', { light: 6.24, dark: 9.08 }],
  ['ErrorText', 'ListBackground', { light: 6.51, dark: 8.84 }],
  ['ErrorText', 'Surface', { light: 7.14, dark: 7.97 }],
  // The average marker and its number (M2-T48), drawn beside the slider on the row.
  ['AverageMarker', 'FormBackground', { light: 6.53, dark: 9.96 }],
  ['AverageMarker', 'ListBackground', { light: 6.82, dark: 9.7 }],
  ['AverageMarker', 'Surface', { light: 7.48, dark: 8.75 }],
  // The title screen's bar and plates (M2-T59): cream text on dark espresso, the same in both appearances.
  ['Cream', 'Espresso', { light: CREAM_ON_ESPRESSO, dark: CREAM_ON_ESPRESSO }],
  // The community tag under a bag of the shelf scene (M4-T48): espresso text on a cream label, the same pair the other way round.
  ['Espresso', 'Cream', { light: CREAM_ON_ESPRESSO, dark: CREAM_ON_ESPRESSO }],
  // The rating beans (M14-T42, docs/design/icon-system.md section 2): amber is the score, so it stands only on cards and forms.
  ['Amber', 'Surface', { light: 5.66, dark: 6.71 }],
  ['Amber', 'FormBackground', { light: 4.94, dark: 7.64 }],
];

/**
 * The title screen art (M2-T59, docs/design/title-screen-look.md). Text sits on pictures, so the check
 * uses the most extreme pixels of each picture (measured over the committed files in Assets.xcassets,
 * 0 to 255) and the plate opacity Theme.swift uses. Compositing is monotonic per channel, so the
 * extreme pixels are the worst cases. Change a picture or an opacity and this must be measured again
 * (run `python3 scripts/art/measure.py`). A value is deliberately a step on the conservative side of
 * the measurement, for the differences between decoders (ImageIO on the device).
 *
 * - marble: the whole TitleMarble JPEG (860x1864): its darkest and lightest pixel. Cream text sits
 *   only on an espresso plate over it, never on the bare marble.
 * - pillDark: TitlePillDark, the whole opaque image except its hairline: darkest [48,26,16] and
 *   lightest [68,41,28] inside the text zone (pixels 90..610 by 20..160).
 * - pillAmber: TitlePillAmber after `scripts/art/flatten_amber.py`, every opaque pixel (the pill's
 *   darkest edge was 2.4:1 with dark text before it was flattened).
 * - bagLabel: the label area of the three bags (pixels 76..208 by 132..288 of 250x340), where the
 *   app writes the bag's name in espresso.
 * - bagArt: the lightest pixel of the three whole bag pictures (the cream bag's), under the default
 *   bag's star (M2-T78), a cream glyph on the marble plate at the bag's top corner. A lighter
 *   background makes the plate lighter, so only the lightest pixel is the worst case.
 */
export const IMAGES = {
  marble: { darkest: [29, 7, 0], lightest: [210, 142, 90] },
  pillDark: { darkest: [48, 26, 16], lightest: [68, 41, 28] },
  pillAmber: { darkest: [201, 124, 45], lightest: [252, 212, 99] },
  bagLabel: { darkest: [213, 196, 153], lightest: [244, 231, 199] },
  bagArt: { lightest: [251, 244, 218] },
  // The brew drawer's light birch wood (M14-T69, replaced by M14-T79, ADR 0032 addendum 2026-12-13): the whole picture
  // `DrawerWood` (1024x1024), measured with numpy over every pixel of the saved JPEG (darkest and lightest by luminance).
  // Text on it sits on the espresso note plate (`marblePlate`); dark text on the bare wood is checked on its darkest pixel.
  drawerWood: { darkest: [163, 140, 106], lightest: [254, 235, 202] },
};
/** The plain backgrounds a section header's plate can sit on (M2-T56a): forms, lists and cards. */
export const FORM_BACKGROUNDS = ['FormBackground', 'ListBackground', 'Surface'];
/** The opacities `Theme.swift` declares, by constant name. */
export const OPACITY_NAMES = ['marblePlateOpacity', 'bagBackdropDimOpacity', 'seeThroughCardOpacity'];
/**
 * What the bag screen really draws behind its plates (M2-T177, M2-T196): a blurred picture of the bag as the
 * shelf draws it (the stock art or the look made from the person's photo, so any colour), under a layer of
 * Espresso of a fixed strength (`Theme.bagBackdropDimOpacity`). The worst pixel for cream text is the
 * lightest a bag can have: white. (The flat tints of M2-T145, `BAG_TINTS`, are gone.)
 */
export const BAG_BACKDROP_WORST_PIXEL = [255, 255, 255];

/** The numbers of the opacity constants in Theme.swift, `{ name: value }`. */
export function readOpacities(source = readFileSync(join(THEME_DIR, 'Theme.swift'), 'utf8')) {
  const out = {};
  for (const name of OPACITY_NAMES) {
    const match = new RegExp(`static let ${name} = ([0-9.]+)`).exec(source);
    if (!match) throw new Error(`Theme.swift has no ${name}`);
    out[name] = Number(match[1]);
  }
  return out;
}

const mix = (top, bottom, opacity) => top.map((v, i) => v * opacity + bottom[i] * (1 - opacity));
const unit = (pixel) => pixel.map((v) => v / 255);

/** The text pairings over the pictures, in both appearances, as `{ label, ratio }`. */
export function imagePairings(sets, opacities = readOpacities()) {
  const out = [];
  for (const mode of APPEARANCES) {
    // The darkest pixel is the worst for dark text, the lightest for light text; test both.
    for (const pixel of ['darkest', 'lightest']) {
      const marble = unit(IMAGES.marble[pixel]);
      // Cream text on the espresso plate over the marble (headers, page dots), and with Reduce
      // Transparency (an opaque plate).
      out.push({ label: `Cream on the marble plate, ${pixel} marble pixel (${mode})`, ratio: contrastRatio(sets.Cream[mode], mix(sets.Espresso[mode], marble, opacities.marblePlateOpacity)) });
      // The white signature (M14-T51, `BrandSignature`, never recoloured) on the same plate: its own colours are white,
      // a graphic kept at the 4.5:1 of the text pairings as the margin (`ThemeColourTests`).
      out.push({ label: `White signature on the marble plate, ${pixel} marble pixel (${mode})`, ratio: contrastRatio([1, 1, 1], mix(sets.Espresso[mode], marble, opacities.marblePlateOpacity)) });
      // The footers, notes and plain headers (sectionNotePlate, M2-T79) and the A to Z index are this same plate.
      // The gear at the top right (M2-T60) is the cream icon on the same plate, in a circle, over the marble.
      // The cream cup shot picture in the gallery link of the photo section header (the header of the old photo grid, M2-T86; the grid is gone, M14-T38) sits on the same marble plate: this pairing covers it.
      out.push({ label: `Cream plate glyph (the gear) on the marble plate, ${pixel} marble pixel (${mode})`, ratio: contrastRatio(sets.Cream[mode], mix(sets.Espresso[mode], marble, opacities.marblePlateOpacity)) });
      out.push({ label: `Cream on the dark pill, ${pixel} pixel (${mode})`, ratio: contrastRatio(sets.Cream[mode], unit(IMAGES.pillDark[pixel])) });
      out.push({ label: `Espresso on the amber pill, ${pixel} pixel (${mode})`, ratio: contrastRatio(sets.Espresso[mode], unit(IMAGES.pillAmber[pixel])) });
      // The function icons on the pills (M2-T80) are drawn in the pill's text colour, so they are the pairings above (no second entry).
      out.push({ label: `Espresso on a bag label, ${pixel} pixel (${mode})`, ratio: contrastRatio(sets.Espresso[mode], unit(IMAGES.bagLabel[pixel])) });
      // The score under a bag's name (HomeCarouselView, M2-T65) is the same Espresso on the same plain label area.
      out.push({ label: `Espresso bag score on a bag label, ${pixel} pixel (${mode})`, ratio: contrastRatio(sets.Espresso[mode], unit(IMAGES.bagLabel[pixel])) });
    }
    // The bag screen (M2-T177): the header and note plates there sit on the blurred bag graphic, dimmed by Espresso
    // at a fixed strength. A white bag pixel is the worst case; a darker bag only raises the ratio.
    {
      const under = mix(sets.Espresso[mode], unit(BAG_BACKDROP_WORST_PIXEL), opacities.bagBackdropDimOpacity);
      out.push({ label: `Cream on the marble plate over the dimmed bag backdrop, white bag pixel (${mode})`, ratio: contrastRatio(sets.Cream[mode], mix(sets.Espresso[mode], under, opacities.marblePlateOpacity)) });
    }
    // The see-through cards of the bag and confirm screens (M7-T130): black over what is behind, with the DARK
    // appearance's text colours in both appearances. Behind: the dimmed bag backdrop (worst a white bag pixel) or,
    // without a bag graphic, the marble (worst its lightest pixel).
    for (const [name, under] of [
      ['white bag backdrop', mix(sets.Espresso[mode], unit(BAG_BACKDROP_WORST_PIXEL), opacities.bagBackdropDimOpacity)],
      ['lightest marble pixel', unit(IMAGES.marble.lightest)],
    ]) {
      const card = mix([0, 0, 0], under, opacities.seeThroughCardOpacity);
      for (const text of ['TextPrimary', 'TextSecondary', 'AccentColor', 'ErrorText', 'AverageMarker']) {
        out.push({ label: `${text} (dark) on a see-through card over the ${name} (${mode})`, ratio: contrastRatio(sets[text].dark, card) });
      }
    }
    // The default bag's star (HomeCarouselView, M2-T78): cream on the marble plate over the bag art,
    // and over the marble where the bag picture is transparent; the lightest pixel of each is the worst.
    for (const [name, pixel] of [['bag art', IMAGES.bagArt.lightest], ['marble', IMAGES.marble.lightest]]) {
      out.push({ label: `Cream default-bag star on its marble plate, lightest ${name} pixel (${mode})`, ratio: contrastRatio(sets.Cream[mode], mix(sets.Espresso[mode], unit(pixel), opacities.marblePlateOpacity)) });
    }
    // The brew drawer (M14-T69, light wood since M14-T79): cream text on the espresso note plate over the wood (the worst pixel
    // is the lightest), and espresso on the bare wood (the worst pixel is the darkest), which the drawer never writes on
    // (checked for any text that might).
    out.push({ label: `Cream on the espresso note plate over the drawer wood, lightest pixel (${mode})`, ratio: contrastRatio(sets.Cream[mode], mix(sets.Espresso[mode], unit(IMAGES.drawerWood.lightest), opacities.marblePlateOpacity)) });
    out.push({ label: `Espresso on the bare drawer wood, darkest pixel (${mode})`, ratio: contrastRatio(sets.Espresso[mode], unit(IMAGES.drawerWood.darkest)) });
    // The drawer's floor (M14-T86): the title screen's marble inside the birch frame. Text there sits only on the espresso
    // note plate (the worst marble pixel of each end), and with Reduce Transparency the plate is opaque and the floor is flat
    // espresso. The form's rows are opaque Surface cards (the TextPrimary pairings); nothing is written on the bare marble.
    for (const pixel of ['darkest', 'lightest']) {
      out.push({ label: `Cream on the espresso note plate over the drawer's marble floor, ${pixel} marble pixel (${mode})`, ratio: contrastRatio(sets.Cream[mode], mix(sets.Espresso[mode], unit(IMAGES.marble[pixel]), opacities.marblePlateOpacity)) });
    }
    out.push({ label: `Cream on the opaque note plate over the drawer's floor with Reduce Transparency (${mode})`, ratio: contrastRatio(sets.Cream[mode], sets.Espresso[mode]) });
    // coffeeDB's white logo mark sits on the opaque espresso tile of a More Artisans row (M7-T140).
    out.push({ label: `White coffeeDB mark on its espresso tile (${mode})`, ratio: contrastRatio([1, 1, 1], sets.Espresso[mode]) });
    out.push({ label: `Cream on the opaque plate and the title bar (${mode})`, ratio: contrastRatio(sets.Cream[mode], sets.Espresso[mode]) });
    // The plate family of `ThemeIcon` (M14-T42): every header disc, bean badge and the settings badge draw their glyph in cream on a
    // disc or plate of opaque Espresso of their own; nothing amber stands on a disc any more. The gear and the default-bag star
    // stand on the marble plate (pairings above, worst marble and bag pixel).
    out.push({ label: `Cream plate glyph on opaque Espresso (${mode})`, ratio: contrastRatio(sets.Cream[mode], sets.Espresso[mode]) });
    // The function icons on the cards and form rows (M2-T80): the accent (star of a rated brew, the row and card pictures), the
    // secondary text colour (an unrated star, the recipe mark) and the error text colour (warning, cloud with an issue) on the
    // opaque Surface, and the error colour on the form background.
    out.push({ label: `Accent function icon on Surface (${mode})`, ratio: contrastRatio(sets.AccentColor[mode], sets.Surface[mode]) });
    out.push({ label: `TextSecondary function icon on Surface (${mode})`, ratio: contrastRatio(sets.TextSecondary[mode], sets.Surface[mode]) });
    out.push({ label: `ErrorText function icon on Surface (${mode})`, ratio: contrastRatio(sets.ErrorText[mode], sets.Surface[mode]) });
    out.push({ label: `ErrorText function icon on FormBackground (${mode})`, ratio: contrastRatio(sets.ErrorText[mode], sets.FormBackground[mode]) });
    // The header of a form or list section (ThemeFormHeader, M2-T56a): the same plate over the plain
    // backgrounds, which are opaque colour sets, so the plate is the colour mixed with them.
    for (const background of FORM_BACKGROUNDS) {
      out.push({
        label: `Cream on the header plate over ${background} (${mode})`,
        ratio: contrastRatio(sets.Cream[mode], mix(sets.Espresso[mode], sets[background][mode], opacities.marblePlateOpacity)),
      });
    }
    // The nearby tiles (M2-T89, M14-T65): the roast photo keeps its colour with no scrim and no plate. The cream text sits
    // on the photo under a soft shadow (`nearbyTextShadow()`, the lead's choice of 2026-12-12). Text over a photo cannot be
    // computed from the pixels here, so no pairing is listed for it; the legibility is judged on the device.
  }
  return out;
}

/**
 * The families of `ThemeIcon` (M14-T42, docs/design/icon-system.md section 2): the tint of each and the ground it stands on,
 * checked at 4.5:1 in both appearances. A family declared in `Theme/ThemeIcon.swift` without an entry here fails the check.
 * `ground`: a colour set, `marble-plate` (the espresso plate over the lightest and darkest marble pixel, the worst of both),
 * `pill-dark` or `pill-amber` (the worst pixel of the pill art). The `inline` tint is the colour of the line it stands in, so
 * every colour a line can have is listed; the `control` tints are the two pill colours and the filled tile's `OnAccent`.
 * The destructive row's system red is the documented 3:1 exception below, not an entry.
 */
export const ICON_FAMILIES = [
  { family: 'row', tint: 'AccentColor', ground: 'Surface' },
  { family: 'row', tint: 'TextSecondary', ground: 'Surface' },
  { family: 'inline', tint: 'TextSecondary', ground: 'Surface' },
  { family: 'inline', tint: 'ErrorText', ground: 'Surface' },
  { family: 'inline', tint: 'ErrorText', ground: 'FormBackground' },
  { family: 'inline', tint: 'AccentColor', ground: 'Surface' },
  { family: 'inline', tint: 'TextPrimary', ground: 'Surface' },
  { family: 'control', tint: 'Cream', ground: 'pill-dark' },
  { family: 'control', tint: 'Espresso', ground: 'pill-amber' },
  { family: 'control', tint: 'OnAccent', ground: 'AccentColor' },
  { family: 'control', tint: 'AccentColor', ground: 'Surface' },
  { family: 'plate', tint: 'Cream', ground: 'Espresso' },
  { family: 'plate', tint: 'Cream', ground: 'marble-plate' },
  { family: 'hero', tint: 'AccentColor', ground: 'Surface' },
  { family: 'source', tint: 'Cream', ground: 'Espresso' },
  { family: 'source', tint: 'White', ground: 'Espresso' },
  { family: 'brand', tint: 'White', ground: 'Espresso' },
];

/** The ratio of one `ICON_FAMILIES` entry in one appearance. */
function iconFamilyRatio(sets, { tint, ground }, mode, opacities) {
  const fg = sets[tint][mode];
  if (ground === 'pill-dark' || ground === 'pill-amber') {
    const pill = ground === 'pill-dark' ? IMAGES.pillDark : IMAGES.pillAmber;
    return Math.min(...['darkest', 'lightest'].map((pixel) => contrastRatio(fg, unit(pill[pixel]))));
  }
  if (ground === 'marble-plate') {
    return Math.min(
      ...['darkest', 'lightest'].map((pixel) => contrastRatio(fg, mix(sets.Espresso[mode], unit(IMAGES.marble[pixel]), opacities.marblePlateOpacity))),
    );
  }
  return contrastRatio(fg, sets[ground][mode]);
}

/** The families `ThemeIcon.swift` declares: the cases of `enum Family`. */
export function declaredIconFamilies(themeIconSource) {
  const body = /enum Family\b[^{]*\{([\s\S]*?)\n    \}/.exec(themeIconSource)?.[1] ?? '';
  return [...body.matchAll(/^\s*case (\w+)/gm)].map((m) => m[1]);
}

/** Entries below 4.5:1 in either appearance and declared families with no entry, as printable lines. */
export function iconFamilyProblems(sets, opacities, themeIconSource) {
  const problems = [];
  for (const entry of ICON_FAMILIES) {
    for (const mode of APPEARANCES) {
      const ratio = iconFamilyRatio(sets, entry, mode, opacities);
      if (ratio < MIN_CONTRAST) {
        problems.push(`icon family ${entry.family}: ${entry.tint} on ${entry.ground} (${mode}) is ${ratio.toFixed(2)}:1, below ${MIN_CONTRAST}:1`);
      }
    }
  }
  const declared = declaredIconFamilies(themeIconSource);
  if (declared.length === 0) problems.push('icon families: ThemeIcon.swift declares none (the check cannot find `enum Family`)');
  for (const family of declared) {
    if (!ICON_FAMILIES.some((entry) => entry.family === family)) {
      problems.push(`icon family ${family} is declared in ThemeIcon.swift and has no entry in ICON_FAMILIES (scripts/check-ios-colours.mjs)`);
    }
  }
  return problems;
}

/**
 * Documented exception (M2-T80): the delete icons (IconTrash in destructive buttons, IconDeleteAccount under
 * `.foregroundStyle(.red)`) keep the system red on Surface, like the buttons' own words and like the SF Symbols before them.
 * Not a 4.5:1 pairing: a lower bound of 3:1 for non-text graphics (WCAG 1.4.11); the real numbers are about 3.44:1 light
 * (#FF3B30) and 4.75:1 dark (#FF453A). The words next to the icon are below 4.5:1 in light too; that is the system's colour.
 */
export const SYSTEM_RED = { light: [255, 59, 48], dark: [255, 69, 58] };
export const NON_TEXT_MIN_CONTRAST = 3;
export function systemRedGraphics(sets) {
  return APPEARANCES.map((mode) => ({ label: `System red delete icon on Surface (${mode}), non-text lower bound`, ratio: contrastRatio(unit(SYSTEM_RED[mode]), sets.Surface[mode]) }));
}
/**
 * `Busy` (M14-T62, owner 2026-12-11): the one accent for loading or waiting states only, never decoration. Used for the
 * ghost outline and shimmer of a bag whose look is still made. A mid teal: a light teal cannot reach 3:1 on both the
 * espresso fill and cream, so the lower bound is 3:1 on espresso and on cream (WCAG 1.4.11, non-text). Not checked on
 * kraft (about 1.7:1 there): the ghost sits on a dark fill, which is the case that matters.
 */
export function busyGraphics(sets) {
  return APPEARANCES.flatMap((mode) => [
    { label: `Busy on Espresso (${mode}), non-text lower bound`, ratio: contrastRatio(sets.Busy[mode], sets.Espresso[mode]) },
    { label: `Busy on Cream (${mode}), non-text lower bound`, ratio: contrastRatio(sets.Busy[mode], sets.Cream[mode]) },
  ]);
}
/**
 * The country map above the country list (docs/design/country-map.md): drawn on a plate of opaque Espresso, in the DARK colours in
 * both appearances (`CountryMapView` forces the dark scheme, as the marble is dark in both). Non-text graphics, 3:1 as a lower bound
 * (WCAG 1.4.11): the listed land (Accent) and the land on the screen (Amber) against the plate, and the listed land against
 * the muted land (TextSecondary at 25 percent over Espresso). The on-screen land also carries a Cream outline, so it does not rest on colour.
 */
export const MAP_MUTED_OPACITY = 0.25;
export function mapGraphics(sets) {
  const dark = (name) => sets[name].dark;
  const muted = dark('TextSecondary').map((v, i) => v * MAP_MUTED_OPACITY + dark('Espresso')[i] * (1 - MAP_MUTED_OPACITY));
  return [
    { label: 'Map: listed land (Accent, dark) on the Espresso plate, non-text lower bound', ratio: contrastRatio(dark('AccentColor'), dark('Espresso')) },
    { label: 'Map: land on the screen (Amber, dark) on the Espresso plate, non-text lower bound', ratio: contrastRatio(dark('Amber'), dark('Espresso')) },
    { label: 'Map: listed land (Accent, dark) on the muted land, non-text lower bound', ratio: contrastRatio(dark('AccentColor'), muted) },
  ];
}
export function graphicsProblems(sets) {
  return [...systemRedGraphics(sets), ...busyGraphics(sets), ...mapGraphics(sets)].filter(({ ratio }) => ratio < NON_TEXT_MIN_CONTRAST).map(({ label, ratio }) => `${label} is ${ratio.toFixed(2)}:1, below ${NON_TEXT_MIN_CONTRAST}:1`);
}

/** Image pairings below 4.5:1, as printable lines. */
export function imageProblems(sets, opacities) {
  return imagePairings(sets, opacities)
    .filter(({ ratio }) => ratio < MIN_CONTRAST)
    .map(({ label, ratio }) => `${label} is ${ratio.toFixed(2)}:1, below ${MIN_CONTRAST}:1`);
}

/** `{ light: [r, g, b], dark: [r, g, b] }` (0 to 1) of a colour set's Contents.json, or throws. */
export function parseColourSet(json, name = 'colour set') {
  const out = {};
  for (const entry of json.colors ?? []) {
    const modes = (entry.appearances ?? []).filter((a) => a.appearance === 'luminosity').map((a) => a.value);
    const mode = modes.length === 0 ? 'light' : modes[0];
    if (!APPEARANCES.includes(mode) || modes.length > 1) throw new Error(`${name}: unexpected appearance ${JSON.stringify(entry.appearances)}`);
    const c = entry.color;
    if (!c || c['color-space'] !== 'srgb') throw new Error(`${name}: ${mode} colour is not sRGB`);
    const components = ['red', 'green', 'blue'].map((k) => Number(c.components?.[k]));
    if (components.some((v) => !Number.isFinite(v) || v < 0 || v > 1)) throw new Error(`${name}: ${mode} components are not 0 to 1 floats`);
    if (Number(c.components.alpha) !== 1) throw new Error(`${name}: ${mode} colour is not opaque`);
    if (out[mode]) throw new Error(`${name}: two ${mode} values`);
    out[mode] = components;
  }
  for (const mode of APPEARANCES) if (!out[mode]) throw new Error(`${name}: no ${mode} value`);
  return out;
}

/** WCAG 2.x relative luminance of sRGB components 0 to 1. */
export function luminance([r, g, b]) {
  const lin = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The colour sets read from the asset catalogue: `{ Name: { light, dark } }`. */
export function readColourSets(assetsDir = ASSETS_DIR) {
  const sets = {};
  for (const name of COLOUR_NAMES) {
    const file = join(assetsDir, `${name}.colorset`, 'Contents.json');
    sets[name] = parseColourSet(JSON.parse(readFileSync(file, 'utf8')), name);
  }
  // Not a colour set: the colour the system draws swipe action labels in.
  sets.White = { light: [1, 1, 1], dark: [1, 1, 1] };
  return sets;
}

/** Pairings below 4.5:1, in either appearance, as printable lines. */
export function contrastProblems(sets) {
  const problems = [];
  for (const [fg, bg] of PAIRINGS) {
    for (const mode of APPEARANCES) {
      const ratio = contrastRatio(sets[fg][mode], sets[bg][mode]);
      if (ratio < MIN_CONTRAST) problems.push(`${fg} on ${bg} (${mode}) is ${ratio.toFixed(2)}:1, below ${MIN_CONTRAST}:1`);
    }
  }
  return problems;
}

/**
 * The dimmed group "Finished" of the shelf list (M2-T68, ios/Cupmark/Shelf/ShelfViews.swift): a finished
 * bag's row is drawn in TextSecondary on Surface (the `TextSecondary` on `Surface` pairing above, 7.99:1
 * light and 7.52:1 dark, at least MIN_CONTRAST), never by lowering the opacity, which would let the text
 * fall below 4.5:1 on the card. This fails when the pairing is below the minimum, when `ShelfRowView`
 * does not take `Theme.textSecondary` for a finished row, or when it dims with `.opacity(`.
 */
export const FINISHED_GROUP_PAIRING = ['TextSecondary', 'Surface'];
export function finishedGroupProblems(sets, shelfViewsSource) {
  const problems = [];
  const [fg, bg] = FINISHED_GROUP_PAIRING;
  for (const mode of APPEARANCES) {
    const ratio = contrastRatio(sets[fg][mode], sets[bg][mode]);
    if (ratio < MIN_CONTRAST) problems.push(`finished group: ${fg} on ${bg} (${mode}) is ${ratio.toFixed(2)}:1, below ${MIN_CONTRAST}:1`);
  }
  const row = /struct ShelfRowView[\s\S]*?\n}\n/.exec(shelfViewsSource)?.[0] ?? '';
  if (!/row\.isFinished\s*\?\s*Theme\.textSecondary/.test(row)) problems.push('finished group: ShelfRowView does not dim a finished row with Theme.textSecondary');
  if (/\.opacity\s*\(/.test(row)) problems.push('finished group: ShelfRowView dims with .opacity(, which is not contrast-checked; use Theme.textSecondary');
  return problems;
}

/** Every finding in the committed sources, as printable lines. */
export function checkRepository() {
  const problems = [];
  try {
    const sets = readColourSets();
    problems.push(...contrastProblems(sets));
    problems.push(...imageProblems(sets));
    problems.push(...graphicsProblems(sets));
    problems.push(...iconFamilyProblems(sets, readOpacities(), readFileSync(join(THEME_DIR, 'ThemeIcon.swift'), 'utf8')));
    problems.push(...finishedGroupProblems(sets, readFileSync(join(APP_DIR, 'Shelf', 'ShelfViews.swift'), 'utf8')));
  } catch (error) {
    problems.push(`Assets.xcassets: ${error.message}`);
  }
  for (const file of swiftFiles(APP_DIR)) {
    if (UNCHECKED_DIRS.some((dir) => file.startsWith(dir + sep))) continue;
    const base = file.slice(file.lastIndexOf(sep) + 1);
    for (const { line, message } of colourProblems(readFileSync(file, 'utf8'), base)) {
      problems.push(`${relative(root, file)}:${line}: ${message}`);
    }
  }
  return problems;
}

function main() {
  const problems = checkRepository();
  if (problems.length > 0) {
    console.error('check-ios-colours: FAILED (colours are named sets read through ios/Cupmark/Theme/Theme.swift)');
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log('check-ios-colours: ok');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
