// Tests for scripts/check-ios-colours.mjs and the colour sets (M2-T41, ADR 0032).
// Run: node --test scripts/ios-colours.test.mjs (no dependencies; runs on Linux CI).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import * as colours from './check-ios-colours.mjs';

test('check-ios-colours: colour literals, hex strings, named sets and system tints fail outside Theme', () => {
  const fails = (source, file = 'Screen.swift') =>
    assert.ok(colours.colourProblems(source, file).length >= 1, `should fail: ${source}`);
  fails('Text("a").foregroundStyle(Color(red: 0.4, green: 0.3, blue: 0.2))');
  fails('let c = Color(white: 0.9)');
  fails('let c = Color(hue: 0.1, saturation: 1, brightness: 1)');
  fails('let c = UIColor(red: 1, green: 0, blue: 0, alpha: 1)');
  fails('let c = UIColor.systemBlue');
  fails('let c = Color(.sRGB, red: 1, green: 1, blue: 1)');
  fails('let c = Color(.systemBackground)');
  fails('let c = Color(uiColor: base)');
  fails('let hex = "#6B4428"');
  fails('let hex = "0x6B4428FF"');
  fails('let c = Color("FormBackground")');
  fails('let c = UIColor(named: "Surface")');
  fails('.tint(.indigo)');
  fails('.tint(.brown)');
  fails('.foregroundStyle(.orange)');
  fails('.foregroundColor(Color.blue)');
  fails('.background(.green)');
  fails('let c = Color.purple');
  fails('Text("a").foregroundStyle(.secondary)');
  fails('.foregroundStyle(.tertiary)');
  fails('let c = Color.secondary');
  fails('let s = HierarchicalShapeStyle.secondary');
  fails('.foregroundStyle(.white)');
  fails('.background(Color.black)');
  fails('let c = #colorLiteral(red: 0.1, green: 0.2, blue: 0.3, alpha: 1)');
  fails('let c = 0x6B4428');
  fails('let hex = "#FFF"');
  fails('let hex = "#FFFF"');
  fails('.foregroundStyle(isOn ? .blue : .red)');
  fails('.foregroundStyle(isOn ? Color.primary : .orange)');
  fails('let g = LinearGradient(colors: [.blue, .green], startPoint: .top, endPoint: .bottom)');
  fails('let g = RadialGradient(colors: [Theme.accent, .clear], center: .center, startRadius: 0, endRadius: 9)');
  fails('.strokeBorder(.blue)');
  fails('.listItemTint(.blue)');
  fails('.tint(.secondary)');
  fails('.fill(.secondary)');
  fails('.background(.secondary)');
  // The line is reported.
  assert.deepEqual(
    colours.colourProblems('struct A {}\n\nlet c = Color(red: 1, green: 1, blue: 1)\n').map((p) => p.line),
    [3],
  );
});

test('check-ios-colours: Theme names, .red for errors, .primary, .clear, .tint, comments and other strings pass', () => {
  const clean = [
    'Text("a").foregroundStyle(Theme.textSecondary)',
    'Text("a").secondaryText()',
    '.foregroundStyle(.red)',
    '.foregroundStyle(Color.red)',
    '.foregroundStyle(.primary)',
    '.foregroundStyle(.tint)',
    '.tint(.primary)',
    '.tint(Theme.accent)',
    '.background(.regularMaterial)',
    '.background(Color.clear)',
    '// Color(red: 1, green: 0, blue: 0) in a comment, .tint(.indigo), "#6B4428"',
    'let id = "123456"',
    'let hash = "#fragment"',
    'let id = "0x1"',
    'case .orange: return .citrus',
    '.foregroundStyle(isOn ? Theme.accent : Theme.textSecondary)',
    '.foregroundStyle(isOn ? .red : .primary)',
    'case .a: return .citrus',
    'let n = 0x1F',
    'let c = CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)',
  ].join('\n');
  assert.deepEqual(colours.colourProblems(clean), []);
});

test('check-ios-colours: .white and .black only in the Sign in with Apple button', () => {
  const source = 'Text("a").foregroundStyle(Color.white).background(Color.black, in: shape)';
  assert.ok(colours.colourProblems(source, 'Screen.swift').length > 0);
  assert.deepEqual(colours.colourProblems(source, 'AppleSignInButton.swift'), []);
  assert.deepEqual([...colours.WHITE_BLACK_FILES.keys()], ['AppleSignInButton.swift']);
});

test('check-ios-colours: the committed sources pass, and Theme.swift is the one file that names the colour sets', () => {
  assert.deepEqual(colours.checkRepository(), []);
  const swift = readdirSync(colours.APP_DIR, { recursive: true }).filter((f) => f.endsWith('.swift'));
  const naming = swift.filter((f) => /\bColor\("/.test(readFileSync(join(colours.APP_DIR, f), 'utf8')));
  assert.deepEqual(naming.map((f) => f.split(sep).join('/')), ['Theme/Theme.swift']);
  // Every colour set Theme.swift reads exists, and every set is read.
  const theme = readFileSync(join(colours.APP_DIR, 'Theme', 'Theme.swift'), 'utf8');
  const named = [...theme.matchAll(/Color\("([A-Za-z]+)"\)/g)].map((m) => m[1]).sort();
  assert.deepEqual(named, [...colours.COLOUR_NAMES].sort());
});

test('colour sets: sRGB with light and dark appearances; AccentColor is the global tint', () => {
  for (const name of colours.COLOUR_NAMES) {
    const json = JSON.parse(readFileSync(join(colours.ASSETS_DIR, `${name}.colorset`, 'Contents.json'), 'utf8'));
    const parsed = colours.parseColourSet(json, name);
    assert.deepEqual(Object.keys(parsed).sort(), ['dark', 'light'], name);
    assert.equal(json.colors.length, 2, name);
  }
  const project = readFileSync(join(colours.APP_DIR, '..', 'Cupmark.xcodeproj', 'project.pbxproj'), 'utf8');
  assert.equal(
    (project.match(/ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME = AccentColor;/g) ?? []).length,
    2,
    'Debug and Release',
  );
});

const hexOf = (rgb) => rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase();

test('colour sets: the values of ADR 0032 and every pairing at 4.5:1 in both appearances', () => {
  const sets = colours.readColourSets();
  const expected = {
    AccentColor: ['6B4428', 'E0B27E'],
    OnAccent: ['FFFBF4', '1B120D'],
    FormBackground: ['F4EBDD', '1B120D'],
    ListBackground: ['F7F0E6', '1E1510'],
    Surface: ['FFFBF4', '2A1E17'],
    TextPrimary: ['2B1D14', 'F3E9DC'],
    TextSecondary: ['5E4B3C', 'BFAE9C'],
    SwipeAction: ['6B4428', '8A5A36'],
    SwipeActionSecondary: ['5E4B3C', '6B5645'],
    SwipeActionDestructive: ['B3261E', 'B3382E'],
    ErrorText: ['A3261A', 'FF9B8F'],
    AverageMarker: ['005C66', '5FD0C8'],
    // The title screen (M2-T59, docs/design/title-screen-look.md): the same in both appearances.
    Cream: ['F3E3C8', 'F3E3C8'],
    Espresso: ['2A1810', '2A1810'],
    // The rating beans (M14-T42): the one amber that is not the main action's pill.
    Amber: ['94560F', 'E8942A'],
  };
  for (const [name, [light, dark]] of Object.entries(expected)) {
    assert.equal(hexOf(sets[name].light), light, `${name} light`);
    assert.equal(hexOf(sets[name].dark), dark, `${name} dark`);
  }
  assert.deepEqual(colours.contrastProblems(sets), []);
  assert.equal(colours.PAIRINGS.length, 23);
  for (const [fg, bg, ratios] of colours.PAIRINGS) {
    for (const mode of colours.APPEARANCES) {
      const ratio = colours.contrastRatio(sets[fg][mode], sets[bg][mode]);
      assert.ok(Math.abs(ratio - ratios[mode]) < 0.01, `${fg} on ${bg} (${mode}): ${ratio.toFixed(3)} vs the ADR's ${ratios[mode]}`);
      assert.ok(ratio >= colours.MIN_CONTRAST);
    }
  }
});

test('colour sets: the contrast check fails when a value is changed to a failing one', () => {
  const sets = structuredClone(colours.readColourSets());
  sets.TextSecondary.light = [0.75, 0.7, 0.65];
  sets.AccentColor.dark = sets.FormBackground.dark;
  sets.SwipeAction.dark = [0.88, 0.7, 0.49];
  sets.ErrorText.light = [1, 0.3, 0.3];
  const problems = colours.contrastProblems(sets);
  assert.ok(problems.some((p) => p.startsWith('TextSecondary on FormBackground (light)')), problems.join('\n'));
  assert.ok(problems.some((p) => p.startsWith('AccentColor on FormBackground (dark)')), problems.join('\n'));
  assert.ok(problems.some((p) => p.startsWith('OnAccent on AccentColor (dark)')), problems.join('\n'));
  assert.ok(problems.some((p) => p.startsWith('White on SwipeAction (dark)')), problems.join('\n'));
  assert.ok(problems.some((p) => p.startsWith('ErrorText on Surface (light)')), problems.join('\n'));
  // A known ratio: black on white is 21:1.
  assert.equal(Math.round(colours.contrastRatio([0, 0, 0], [1, 1, 1])), 21);
  // A malformed set is an error, not a pass.
  assert.throws(() => colours.parseColourSet({ colors: [] }, 'X'), /no light value/);
  assert.throws(
    () => colours.parseColourSet({ colors: [{ color: { 'color-space': 'display-p3', components: {} } }] }, 'X'),
    /not sRGB/,
  );
});

test('the title screen art: text on the plates, the pills and the bag labels passes 4.5:1 on the most extreme pixels (M2-T59)', () => {
  const sets = colours.readColourSets();
  const opacities = colours.readOpacities();
  assert.deepEqual(opacities, { marblePlateOpacity: 0.75, bagBackdropDimOpacity: 0.45, seeThroughCardOpacity: 0.62 });
  // M7-T130 adds five text colours over the see-through card on two backgrounds in two appearances (twenty).
  assert.deepEqual(colours.imageProblems(sets, opacities), []);
  const pairings = colours.imagePairings(sets, opacities);
  // Six pairings per extreme pixel and appearance (the gear plate is the fifth, M2-T60; the bag score the sixth, M2-T65), the opaque
  // plate per appearance, the header plate over each plain background (M2-T56a: form, list, card) and the
  // amber bean glyph on its opaque disc per appearance (M2-T56b).
  // M2-T79b adds the cream settings badge (since M2-T79c on opaque espresso: two) and the amber statistics glyph on its disc (two).
  // M2-T79c adds the cream brew badges and the cream gallery glyph (two each, on opaque espresso) and the amber bean badge (two).
  // M2-T78 adds the default bag's star on its plate over the lightest bag-art and marble pixels (four).
  assert.equal(pairings.filter(({ label }) => label.startsWith('Cream default-bag star')).length, 4);
  // M2-T80 adds the function icons: on the cards (the pill icons share the text pairings), and the accent, the secondary and the
  // error colours on the cards and the form background (two each per appearance, the error colour on two plates).
  // M2-T89 added the nearby tile's cream text on the scrim over a white pixel (one per appearance); M14-T65 removed the scrim
  // and the plate, so the photo's text is not computed (no pairing for it).
  // M2-T145 added the plate over the marble under each of three flat bag tints (twelve). Since M2-T177 the bag screen
  // draws the blurred bag graphic under a fixed layer of Espresso instead, and M2-T196 checks what is drawn: the
  // plate over that layer on a white bag pixel, the worst case (one per appearance).
  assert.equal(pairings.filter(({ label }) => label.startsWith('Cream on the marble plate over BagTint')).length, 0);
  const backdrop = pairings.filter(({ label }) => label.startsWith('Cream on the marble plate over the dimmed bag backdrop'));
  assert.equal(backdrop.length, 2);
  for (const { label, ratio } of backdrop) assert.ok(ratio >= colours.MIN_CONTRAST, `${label}: ${ratio}`);
  // M14-T51 adds the white signature on the marble plate over the lightest and darkest pixels (four).
  // M14-T69 adds the brew drawer's wood: cream on the note plate over its lightest pixel, and text on the bare wood (two each
  // per appearance, four); M14-T79 made the wood light, so the bare-wood text is espresso on its darkest pixel.
  // M14-T86 makes the drawer's floor the marble inside the wood frame: cream on the note plate over the darkest and the
  // lightest marble pixel, and the opaque plate with Reduce Transparency (three per appearance, six).
  assert.equal(pairings.length, 84);
  const floor = pairings.filter(({ label }) => label.includes("drawer's marble floor") || label.includes("drawer's floor with Reduce Transparency"));
  assert.equal(floor.length, 6);
  for (const { label, ratio } of floor) assert.ok(ratio >= colours.MIN_CONTRAST, `${label}: ${ratio}`);
  const frame = pairings.filter(({ label }) => label.includes('drawer wood'));
  assert.equal(frame.length, 4, 'the frame keeps its wood extremes');
  for (const { label, ratio } of frame) assert.ok(ratio >= colours.MIN_CONTRAST, `${label}: ${ratio}`);
  assert.equal(pairings.filter(({ label }) => label.startsWith('Cream on the nearby tile')).length, 0);
  // (the icons on the two pills are the pill text pairings: no second entry)
  assert.equal(pairings.filter(({ label }) => label.includes('function icon on the')).length, 0);
  assert.equal(pairings.filter(({ label }) => label.startsWith('Accent function icon')).length, 2);
  assert.equal(pairings.filter(({ label }) => label.startsWith('TextSecondary function icon')).length, 2);
  assert.equal(pairings.filter(({ label }) => label.startsWith('ErrorText function icon')).length, 4);
  // M14-T42: one cream plate glyph on opaque espresso (discs, badges); nothing amber stands on a disc any more.
  assert.equal(pairings.filter(({ label }) => label.startsWith('Cream plate glyph on opaque Espresso')).length, 2);
  assert.equal(pairings.filter(({ label }) => /^Amber .* (badge|disc|glyph)/.test(label)).length, 0);
  assert.equal(pairings.filter(({ label }) => label.startsWith('Cream plate glyph (the gear) on the marble plate')).length, 4);
  assert.equal(pairings.filter(({ label }) => label.startsWith('Cream on the header plate')).length, 6);
  const worst = Math.min(...pairings.map(({ ratio }) => ratio));
  assert.ok(worst >= 5, `the margin is at least 5:1, the worst is ${worst}`);
  // The amber pill, flattened by scripts/art/flatten_amber.py, is the tightest one (it was 2.4:1 before).
  const amber = pairings.filter(({ label }) => label.startsWith('Espresso on the amber pill'));
  assert.equal(amber.length, 4);
  assert.ok(Math.min(...amber.map(({ ratio }) => ratio)) >= 5);
});

test('the title screen art: a weaker plate, a darker amber pill or a lighter marble is caught', () => {
  const sets = colours.readColourSets();
  const opacities = { ...colours.readOpacities(), marblePlateOpacity: 0.2 };
  const problems = colours.imageProblems(sets, opacities);
  assert.ok(problems.some((p) => p.startsWith('Cream on the marble plate, lightest marble pixel')), problems.join('\n'));
  // The unflattened amber pill's darkest edge pixel, measured before M2-T59.
  const before = structuredClone(colours.IMAGES);
  colours.IMAGES.pillAmber.darkest = [166, 68, 3];
  try {
    assert.ok(colours.imageProblems(sets).some((p) => p.startsWith('Espresso on the amber pill, darkest pixel')));
  } finally {
    colours.IMAGES.pillAmber.darkest = before.pillAmber.darkest;
  }
  assert.throws(() => colours.readOpacities('enum Theme {}'), /no marblePlateOpacity/);
});

test('the title screen art: the old marble and crema sets and the runtime tint are gone', () => {
  const assets = colours.ASSETS_DIR;
  for (const gone of ['Marble.imageset', 'Crema.imageset', 'MarbleTint.colorset', 'MarbleScrim.colorset']) {
    assert.ok(!existsSync(join(assets, gone)), `${gone} is no longer in the catalogue`);
  }
  const theme = readFileSync(join(colours.APP_DIR, 'Theme', 'Theme.swift'), 'utf8');
  assert.doesNotMatch(theme, /marbleTint|marbleScrim|multiply|CremaPlate|cremaPill|ThemeBottomBar|"Marble"|"Crema"/);
});

test('the title screen art: the marble is one dark JPEG and the flattened amber pill is a PNG, both small', () => {
  const assets = colours.ASSETS_DIR;
  for (const [set, file, jpeg] of [['TitleMarble', 'title-marble.jpg', true], ['TitlePillAmber', 'title-pill-amber.png', false]]) {
    const dir = join(assets, `${set}.imageset`);
    assert.deepEqual(readdirSync(dir).sort(), ['Contents.json', file], set);
    const bytes = readFileSync(join(dir, file));
    assert.ok(bytes.length < 200 * 1024, `${file} is ${bytes.length} bytes`);
    assert.equal(bytes[0], jpeg ? 0xff : 0x89, `${file} magic`);
  }
});

test('the dimmed group Finished of the shelf list is TextSecondary on Surface, not an opacity (M2-T68)', () => {
  const sets = colours.readColourSets();
  const source = readFileSync(join(colours.APP_DIR, 'Shelf', 'ShelfViews.swift'), 'utf8');
  assert.deepEqual(colours.finishedGroupProblems(sets, source), []);
  assert.ok(colours.PAIRINGS.some(([fg, bg]) => fg === colours.FINISHED_GROUP_PAIRING[0] && bg === colours.FINISHED_GROUP_PAIRING[1]), 'the pairing is one of the ADR 0032 pairings');
  // A dimmed row by opacity, or a row not dimmed by TextSecondary, fails.
  assert.ok(colours.finishedGroupProblems(sets, source.replace('Theme.textSecondary : Theme.textPrimary', 'Theme.textPrimary.opacity(0.5) : Theme.textPrimary')).length > 0);
  const low = structuredClone(sets);
  low.TextSecondary.dark = low.Surface.dark;
  assert.ok(colours.finishedGroupProblems(low, source).some((p) => p.includes('(dark)')));
});

test('the delete icons keep the system red: a documented 3:1 lower bound for graphics, not a 4.5:1 pairing (M2-T80)', () => {
  const sets = colours.readColourSets();
  const [light, dark] = colours.systemRedGraphics(sets);
  assert.ok(light.ratio >= 3 && light.ratio < colours.MIN_CONTRAST, `light ${light.ratio}`);
  assert.ok(Math.abs(light.ratio - 3.44) < 0.05 && Math.abs(dark.ratio - 4.75) < 0.05, `${light.ratio} ${dark.ratio}`);
  assert.deepEqual(colours.graphicsProblems(sets), []);
  assert.ok(!colours.imagePairings(sets).some(({ label }) => label.includes('System red')), 'not counted as a 4.5 pairing');
});

test('the country map: listed and on-screen land hold 3:1 on the Espresso plate in the dark colours; the view uses the same muted opacity', () => {
  const sets = colours.readColourSets();
  const graphics = colours.mapGraphics(sets);
  assert.equal(graphics.length, 3);
  for (const { label, ratio } of graphics) assert.ok(ratio >= colours.NON_TEXT_MIN_CONTRAST, `${label}: ${ratio}`);
  const view = readFileSync(join(colours.APP_DIR, 'Catalogue', 'CountryMap', 'CountryMapView.swift'), 'utf8');
  assert.match(view, /\.environment\(\\\.colorScheme, \.dark\)/, 'the map draws in the dark colours');
  assert.ok(view.includes(`Theme.textSecondary.opacity(${colours.MAP_MUTED_OPACITY})`), 'the muted land is TextSecondary at the checked opacity');
  assert.ok(!colours.imagePairings(sets).some(({ label }) => label.startsWith('Map:')), 'not counted as a 4.5 pairing');
});

test('the icon families: every family of ThemeIcon.swift has an entry at 4.5:1 in both appearances (M14-T42)', () => {
  const sets = colours.readColourSets();
  const opacities = colours.readOpacities();
  const source = readFileSync(join(colours.THEME_DIR, 'ThemeIcon.swift'), 'utf8');
  assert.deepEqual(colours.iconFamilyProblems(sets, opacities, source), []);
  assert.deepEqual(
    [...new Set(colours.ICON_FAMILIES.map((entry) => entry.family))].sort(),
    colours.declaredIconFamilies(source).sort(),
    'the families of the check are the families of the view',
  );
  // Shown failing: a family with no entry, and an entry that falls below 4.5:1.
  const withNew = source.replace('        case brand\n', '        case brand\n        case sticker\n');
  assert.notEqual(withNew, source, 'the fixture changed the source');
  assert.ok(colours.iconFamilyProblems(sets, opacities, withNew).some((p) => p.startsWith('icon family sticker is declared')));
  const weak = structuredClone(sets);
  weak.AccentColor.light = weak.Surface.light;
  assert.ok(colours.iconFamilyProblems(weak, opacities, source).some((p) => p.startsWith('icon family row: AccentColor on Surface (light)')));
  assert.ok(colours.iconFamilyProblems(sets, opacities, 'enum Nothing {}').some((p) => p.includes('declares none')));
  // Amber is the score only: the rating bean's pairings are in the palette.
  assert.ok(colours.PAIRINGS.some(([fg, bg]) => fg === 'Amber' && bg === 'Surface'));
  assert.ok(colours.PAIRINGS.some(([fg, bg]) => fg === 'Amber' && bg === 'FormBackground'));
});

test('the A to Z letter-row heading is cream on an opaque espresso plate, 4.5:1 in both appearances (M19-T16)', () => {
  const sets = colours.readColourSets();
  for (const mode of ['light', 'dark']) {
    assert.ok(colours.contrastRatio(sets.Cream[mode], sets.Espresso[mode]) >= 4.5, `letter row heading (${mode})`);
  }
  // M19-T73: `Theme.swift` is split by topic; `letterRowPlate` is in `ThemeMarble.swift`.
  const theme = readFileSync(join(colours.THEME_DIR, 'ThemeMarble.swift'), 'utf8');
  const plate = /func letterRowPlate\(\)[\s\S]*?\n    \}\n/.exec(theme)?.[0] ?? '';
  assert.match(plate, /foregroundStyle\(Theme\.cream\)/);
  assert.match(plate, /\.background\(Theme\.espresso, in:/, 'an opaque plate, not the see-through marble plate');
  const screens = readFileSync(join(colours.APP_DIR, 'Catalogue', 'CataloguePickScreens.swift'), 'utf8');
  assert.match(screens, /func denseSectionLetter\(\) -> some View \{[\s\S]*?\.letterRowPlate\(\)/);
});
