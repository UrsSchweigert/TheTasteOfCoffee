// Tests for art assets, icon drawings, the private-note and bag-name guards and the remaining source guards.
// Run: node --test scripts/ios-art-icons.test.mjs (needs `npm ci` in contracts/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from './ios-scripts-helpers.mjs';
import { LANGUAGES, loadVocabulary } from '../contracts/lib/vocabulary.mjs';
import { loadOpenApi } from '../contracts/lib/openapi.mjs';
import { checkFolder, checkSvg, pathBounds } from '../art/icons/check-icons.mjs';
import { ORDER as ICON_ORDER } from '../art/icons/src/icons.mjs';
import {
  GENERATED_FILE,
  PROJECT_FILE,
  brewParameterFields,
  checkProject,
  describeVocabulary,
  generateSwift,
  APP_VOCABULARY_VERSION,
  appVocabularyVersion,
  latestPublishedVersion,
  listSubject,
  brewFieldLists,
  publishedFieldRules,
  publishedScoreScales,
  lowerCamel,
  singular,
  swiftCase,
  swiftMember,
  swiftString,
  upperCamel,
} from './generate-ios-vocabulary.mjs';
import {
  EXCLUDED_OPERATIONS,
  SERVER_CHECKED_EXCLUSIONS,
  GENERATED_FILE as API_GENERATED_FILE,
  describeApi,
  describeOperations,
  generateSwift as generateApiSwift,
  reachableSchemas,
} from './generate-ios-api.mjs';
import {
  checkCatalog,
  checkExplanations,
  checkHeaders,
  checkNoLoneInfo,
  wrappedLines,
  CHARS_PER_LINE,
  HEADER_MAX_CHARS,
  TITLE_KEYS,
  checkInfoPlistCatalog,
  checkKeys,
  keysInL10n,
  keysInTutorialData,
  lexSwift,
  literalBindings,
  literalUiStrings,
  usageDescriptionSettings,
} from './check-ios-strings.mjs';


// ---- Title screen art (M2-T58) ----

const ART_SETS = {
  TitleMarble: ['title-marble.jpg', 860, 1864],
  TitleShelfBack: ['title-shelf-back.png', 1200, 60],
  TitleShelfFront: ['title-shelf-front.png', 1200, 50],
  TitleBagKraft: ['title-bag-kraft.png', 250, 340],
  TitleBagBlack: ['title-bag-black.png', 250, 340],
  TitleBagCream: ['title-bag-cream.png', 250, 340],
  TitleBagShadow: ['title-bag-shadow.png', 340, 70],
  TitlePillDark: ['title-pill-dark.png', 700, 180],
  TitlePillAmber: ['title-pill-amber.png', 700, 180],
  BrandAppBean: ['icon-app-bean.png', 256, 256],
  BrandSignature: ['brand-signature.png', 852, 324],
};
const ART_BUDGET_BYTES = 1.5 * 1024 * 1024;

function imageSize(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { type: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i += 1; continue; }
      const marker = bytes[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: 'jpeg', width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) };
      }
      i += 2 + bytes.readUInt16BE(i + 2);
    }
  }
  return null;
}

test('the app is locked to dark: Info.plist style and the root colour scheme (M2-T72)', () => {
  const plist = readFileSync(join(repoRoot, 'ios/Config/Info.plist'), 'utf8');
  assert.match(plist, /<key>UIUserInterfaceStyle<\/key>\s*<string>Dark<\/string>/);
  for (const file of ['ios/Cupmark/CupmarkApp.swift', 'ios/Cupmark/UITestSupport/UITestRootView.swift']) {
    assert.match(readFileSync(join(repoRoot, file), 'utf8'), /\.preferredColorScheme\(\.dark\)/, file);
  }
  assert.ok(existsSync(join(repoRoot, 'docs/decisions/0040-the-app-is-always-dark.md')));
});

test('every title screen art image set has its Contents.json, its file and the expected size', () => {
  const catalogue = join(repoRoot, 'ios/Cupmark/Assets.xcassets');
  for (const [name, [file, width, height]] of Object.entries(ART_SETS)) {
    const directory = join(catalogue, `${name}.imageset`);
    const contents = JSON.parse(readFileSync(join(directory, 'Contents.json'), 'utf8'));
    assert.deepEqual(contents.images, [{ filename: file, idiom: 'universal' }], `${name}: one universal image`);
    assert.deepEqual(readdirSync(directory).sort(), ['Contents.json', file].sort(), `${name}: nothing else in the set`);
    const size = imageSize(readFileSync(join(directory, file)));
    assert.ok(size, `${name}: a PNG or JPEG`);
    assert.equal(size.type, file.endsWith('.jpg') ? 'jpeg' : 'png', `${name}: format`);
    assert.deepEqual([size.width, size.height], [width, height], `${name}: pixel size`);
  }
  // The bags share one size, so the layout can swap them.
  const bags = ['TitleBagKraft', 'TitleBagBlack', 'TitleBagCream'].map((name) => ART_SETS[name].slice(1).join('x'));
  assert.equal(new Set(bags).size, 1);
  // The Swift names list matches this list (ThemeArt.swift, checked by ThemeArtTests on a Mac).
  const swift = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeArt.swift'), 'utf8');
  // M14-T43: the `Icon*` sets are SVG templates (checked by "every Icon image set holds one SVG"); the coffeeDB file
  // (3x only) is not a 256 px single image and is checked on its own.
  const swiftNames = [...swift.matchAll(/(?:static let \w+|case \w+) = "((?:Title|Icon|Brand)\w+)"/g)]
    .map((m) => m[1])
    .filter((name) => !name.startsWith('Icon') && name !== 'BrandCoffeeDBMarkWhite')
    .sort();
  assert.deepEqual(swiftNames, Object.keys(ART_SETS).sort());
  // M2-T59 replaced the multiplied cream marble and the crema texture.
  assert.ok(!existsSync(join(catalogue, 'Marble.imageset')));
  assert.ok(!existsSync(join(catalogue, 'Crema.imageset')));
});

test('the 50 nearby roast photos exist as image sets NearbyRoast01 to NearbyRoast50 (M2-T89)', () => {
  const catalogue = join(repoRoot, 'ios/Cupmark/Assets.xcassets');
  // The photos are made apart from the code; this test fails until they are merged (the names are fixed: index 0 is NearbyRoast01).
  for (let number = 1; number <= 50; number += 1) {
    const name = `NearbyRoast${String(number).padStart(2, '0')}`;
    const directory = join(catalogue, `${name}.imageset`);
    assert.ok(existsSync(directory), `${name}.imageset is missing`);
    const contents = JSON.parse(readFileSync(join(directory, 'Contents.json'), 'utf8'));
    assert.equal(contents.images.length, 1, `${name}: one image`);
    assert.ok(contents.images[0].filename, `${name}: names its file`);
    assert.ok(existsSync(join(directory, contents.images[0].filename)), `${name}: the file is there`);
  }
  // The Swift side builds the names the same way.
  const swift = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeArt.swift'), 'utf8');
  assert.ok(swift.includes('"NearbyRoast%02d"') && swift.includes('nearbyRoastCount = 50'));
});

test('the title screen art stays within 1.5 MB and no file name suggests embedded text', () => {
  const catalogue = join(repoRoot, 'ios/Cupmark/Assets.xcassets');
  let total = 0;
  for (const name of Object.keys(ART_SETS)) {
    for (const file of readdirSync(join(catalogue, `${name}.imageset`))) {
      total += statSync(join(catalogue, `${name}.imageset`, file)).size;
      // BrandSignature is the owner-approved handwritten name itself (ADR 0096): its picture is the name, by design.
      if (name !== 'BrandSignature') {
        assert.doesNotMatch(file, /text|label|logo|caption|word|font|typo|letter|brand|name/i, `${name}/${file}: file name suggests text in the picture`);
      }
    }
  }
  console.log(`title screen art: ${total} bytes (${(total / 1024).toFixed(0)} KB) of ${(ART_BUDGET_BYTES / 1024).toFixed(0)} KB`);
  assert.ok(total <= ART_BUDGET_BYTES, `art is ${total} bytes`);
  assert.ok(existsSync(join(repoRoot, 'docs/design/title-screen-art-preview.png')));
});

test('the art README states the rights and the open licence check, and scripts/art holds no key', () => {
  const readme = readFileSync(join(repoRoot, 'art/title-screen/README.md'), 'utf8');
  for (const model of ['fal-ai/flux-pro/kontext', 'fal-ai/flux/dev', 'fal-ai/imageutils/rembg']) {
    assert.ok(readme.includes(model), model);
  }
  // 2026-11-29: the owner stated the art allows commercial use; the project did not verify the terms.
  assert.match(readme, /owner stated on 2026-11-29/, 'records the owner statement');
  assert.match(readme, /NOT\s+verified the commercial-use terms/, 'states that the project did not verify the terms');
  assert.match(readme, /No real person is\s+depicted/);
  assert.match(readme, /no image contains text/);
  assert.doesNotMatch(readme, /free to use|royalty-free|fully licensed|cleared for/i, 'claims no rights');
  const questions = readFileSync(join(repoRoot, 'docs/07-open-questions.md'), 'utf8');
  assert.match(questions, /\| D17 \|[^\n]*\*\*Answered 2026-11-29 \(owner statement\)/);

  const directory = join(repoRoot, 'scripts/art');
  const files = readdirSync(directory);
  for (const expected of ['README.md', 'fal.mjs', 'run.sh', 'rembg.sh', 'layers.py', 'pills.py', 'icons.py', 'sheet.py', 'post.py', 'catalogue.py']) {
    assert.ok(files.includes(expected), expected);
  }
  assert.match(readFileSync(join(directory, 'README.md'), 'utf8'), /NODE_USE_ENV_PROXY=1/);
  assert.match(readFileSync(join(directory, 'README.md'), 'utf8'), /sync_mode/);
  // recursive: scripts/art/tutorials/ (M10-T3) holds the tutorial picture script, its prompts and fixtures
  const allFiles = readdirSync(directory, { recursive: true }).filter((f) => statSync(join(directory, f)).isFile());
  for (const file of allFiles) {
    const text = readFileSync(join(directory, file), 'utf8');
    // picture names (tutorial_<method>_<step>, M10-T3) are long snake_case words, not tokens
    assert.doesNotMatch(text.replace(/tutorial_[a-z0-9_]+/g, ''), /[A-Za-z0-9+=_:-]{40,}/, `${file}: a long token`);
    assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, `${file}: a key-like id`);
    assert.doesNotMatch(text, /authorization['"]?\s*[:=]\s*['"`]?[A-Za-z0-9_-]{8,}/i, `${file}: an Authorization header with a value`);
    assert.doesNotMatch(text, /\/tmp\/|\/home\//, `${file}: an absolute path`);
  }
});

/** Source with the comments dropped. */
function stripSwiftComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/\s.*$/gm, '');
}

function iosCupmarkSources() {
  const root = join(repoRoot, 'ios/Cupmark');
  const out = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.swift')) out[full.slice(root.length + 1)] = readFileSync(full, 'utf8');
    }
  };
  walk(root);
  return out;
}

// ---- The title screen's iconography and brown on the account-side and entry screens (M2-T79b) ----

// ---- The title screen's iconography and brown on the brew-side screens (M2-T79c) ----

test('the bag screen sets the bag as primary through the move path of the scene (M2-T78, ADR 0041, M2-T178)', () => {
  const raw = readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfEntryEditorScreen.swift'), 'utf8');
  const screen = lexSwift(raw).masked;
  assert.doesNotMatch(screen, /orderSection/, 'the group Order in shelf is gone from the bag screen');
  assert.doesNotMatch(raw, /shelf-entry-move-up|shelf-entry-move-down|form-order/, 'its buttons are gone');
  assert.match(raw, /identifier: "shelf-entry-make-primary"|accessibilityIdentifier\("shelf-entry-make-primary"\)/);
  assert.match(screen, /if model\.canMakePrimary \{/, 'a current bag that is not first, with another current bag');
  assert.match(screen, /swipeClock\.allowsTap/, 'the tap does not end a swipe');
  assert.match(screen, /model\.makePrimary\(\)/);
  const model = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Shelf/ShelfEntryEditorModel.swift'), 'utf8')).masked;
  assert.match(model, /store\.moveShelfEntry\(entryID, to: 0\)/, 'the same write as the shelf\'s Set as primary');
  assert.match(model, /ShelfOrder\.place\(of: entryID/, 'the same rule as the tiles');
  const carousel = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Home/HomeCarouselView.swift'), 'utf8')).masked;
  assert.match(carousel, /ShelfOrder\.place\(of: id/, 'the tiles use the shared rule');
  assert.doesNotMatch(carousel, /\.contextMenu\b/, 'no long-press menu on the tiles: unreliable next to the drag (ADR 0041)');
  assert.match(carousel, /struct ShelfTileButtonStyle: PrimitiveButtonStyle/, 'only a real tap triggers a tile');
  assert.doesNotMatch(carousel, /onLongPressGesture|LongPressGesture/, 'the long press is gone (M2-T123)');
  assert.doesNotMatch(carousel, /\bMenu\s*[({]/, 'a Menu opens on touch down, so a swipe would open it (M2-T123)');
  // M14-T6 (ADR 0074 c): one tap opens the bag; the tap menu of M2-T123 is gone, and "Set as primary" stays an
  // accessibility action of the tile (and a button on the bag screen, above).
  assert.match(carousel, /tap \{ onOpen\(id\) \}/, 'a tap on a bag tile opens the bag');
  assert.doesNotMatch(carousel, /\.popover\(|menuIsPresented|presentationCompactAdaptation|HomeBagMenuItem|homeBagMore/, 'the tap menu is gone');
  assert.match(carousel, /\.accessibilityActions \{\s*ForEach\(HomeBagTileAction\.actions\(for: place\), id: \\\.self\)/, 'the tile keeps its accessibility actions');
  assert.match(carousel, /case \.makePrimary:\s*makePrimary\(id\)/, 'Set as primary is one of them');
  assert.match(carousel, /model\.makePrimary\(id, write: onMakeDefault\)/, 'through the same store path as before');
  assert.doesNotMatch(carousel, /sensoryFeedback/, 'the haptic is the helper\'s (M14-T7)');
  // M2-T170: the scene's swipe goes through ShelfPageSwipe. On iOS 17 a simultaneous SwiftUI drag; from iOS 18 a UIKit
  // pan that begins only when the finger moves clearly sideways, so a vertical drag, also a quick flick, scrolls the list.
  assert.match(carousel, /\.modifier\(ShelfPageSwipe\(\s*drag: pageSwipe,/, 'the list still scrolls from the scene');
  assert.match(carousel, /onBegan: \{ start in dragClock\.begin\(at: start\) \}/, 'a drag the pan began is the shelf\'s from its start');
  assert.doesNotMatch(carousel, /\.gesture\(|\.simultaneousGesture\(|highPriorityGesture/, 'the scene attaches no gesture of its own past ShelfPageSwipe');
  const swipe = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Home/ShelfPageSwipe.swift'), 'utf8')).masked;
  assert.match(swipe, /if #available\(iOS 18\.0, \*\) \{\s*content\.gesture\(ShelfSidewaysPan\([\s\S]*\} else \{\s*content\.simultaneousGesture\(drag\)\s*\}/, 'iOS 18 the pan, iOS 17 the simultaneous drag');
  assert.doesNotMatch(swipe, /highPriorityGesture/, 'nothing takes the touch from the list');
  assert.match(swipe, /func gestureRecognizerShouldBegin[\s\S]*return HomeShelfSwipe\.panBegins\(velocity:/, 'the pan begins only by the horizontal-dominance rule');
  assert.match(swipe, /case \.began:[\s\S]*onBegan\(start\)[\s\S]*case \.changed:/, 'the pan\'s start decides the drag is the shelf\'s');
  const rules = lexSwift(readFileSync(join(repoRoot, 'ios/Cupmark/Home/HomeShelfGestures.swift'), 'utf8')).masked;
  assert.match(rules, /static func panBegins\([\s\S]*?sideways >= horizontalDominance \* upright/, 'the same 1.5 to 1 rule as isHorizontal');
  assert.match(carousel, /DragGesture\(minimumDistance: HomeShelfSwipe\.minimumDragDistance, coordinateSpace: \.global\)/);
  assert.match(carousel, /HomeShelfSwipe\.step\(\s*across:/);
  assert.match(carousel, /move \{ model\.goNext\(\) \}[\s\S]*move \{ model\.goPrevious\(\) \}/, 'the animation of the arrows');
  assert.match(carousel, /\.updating\(\$isTouching\)/, 'a cancelled drag is noticed (M2-T143)');
  assert.match(carousel, /guard !reduceMotion else \{\s*return\s*\}[\s\S]*HomeShelfSwipe\.followed\(/, 'with Reduce Motion the row does not follow the finger');
  assert.doesNotMatch(carousel, /ScrollView|scrollPosition|scrollTargetBehavior/, 'no scroll view (M2-T85)');
  // M14-T63: the row is clipped to the scene's width, and a little above and below it for the bags' glow (BagGlowReachClip).
  assert.match(carousel, /\.clipShape\(BagGlowReachClip\(\)\)/, 'the tiles are a row clipped to the scene (and its glow reach)');
  assert.match(carousel, /\.accessibilityHidden\(!isActive\)/, 'tiles of another page are hidden from VoiceOver');
  assert.match(carousel, /\.opacity\(isBuilt \? 1 : 0\)\s*\.allowsHitTesting\(isActive\)/, 'at rest tiles of another page are invisible and take no touch (M2-T107)');
  assert.match(carousel, /if isBuilt \{\s*tile\(item\)/, 'only the pages of the slide are built (M2-T131)');
  assert.match(carousel, /\.offset\(x: direction \* CGFloat\(slide\.offsetPage\) \* layout\.pageStride/, 'the row moves by pages a scene width apart (M2-T131)');
  assert.match(carousel, /isEnabled: model\.canGoPrevious/);
  assert.match(carousel, /isEnabled: model\.canGoNext/);
  assert.match(carousel, /model\.tilesPerPage = /, 'a page is three tiles (HomeSceneLayout.tilesPerPage)');
  assert.match(carousel, /\}\s*\.fixedSize\(horizontal: true, vertical: false\)\s*\.animation\(reduceMotion/, 'the row of tiles is as wide as all its tiles (M2-T107)');
  assert.match(carousel, /\.frame\(width: layout\.bagWidth, height: layout\.bagHeight\)\s*\.background\(alignment: \.topLeading\)/, 'a tile has a fixed outer frame (M2-T107)');
  assert.match(carousel, /model\.pageCount/, 'the page value counts pages');
  assert.match(carousel, /model\.makePrimary\(id, write: onMakeDefault\)/, 'the menu makes the bag the primary one and shows the first page (M2-T153)');
  assert.match(carousel, /let onOpen: \(UUID\) -> Void/, 'the tile is a button that opens the bag through the root path');
  assert.doesNotMatch(carousel, /NavigationLink/, 'a link would open the bag without the menu');
  assert.equal((carousel.match(/DragGesture/g) ?? []).length, 1, 'one drag, for paging only');
  assert.doesNotMatch(carousel, /\.sequenced\(|onDrop/, 'no sorting by gesture (M2-T85)');
  assert.doesNotMatch(carousel, /\.draggable\b|\.dropDestination\b|NSItemProvider/, 'no system drag session: a List row became the drag source (M2-T78)');
  assert.ok(!existsSync(join(repoRoot, 'ios/Cupmark/Home/BagReorder.swift')), 'the drag arithmetic is gone');
  // M14-T6: the four accessibility actions are one list (`HomeBagTileAction`), with their titles there.
  for (const key of ['homeBagOpen', 'homeBagMakeDefault', 'homeBagMoveUp', 'homeBagMoveDown']) {
    assert.match(rules, new RegExp(`L10n\\.${key}\\b`), `${key} is the title of an accessibility action`);
  }
  assert.match(rules, /static func actions\(for place: ShelfOrder\.Place\) -> \[HomeBagTileAction\]/, 'Open bag, Set as primary, Move up and Move down are accessibility actions');
  assert.match(carousel, /case \.open:\s*onOpen\(id\)\s*case \.makePrimary:\s*makePrimary\(id\)\s*case \.moveUp:\s*onMove\(id, -1\)\s*case \.moveDown:\s*onMove\(id, 1\)/, 'each action does what it did');
});

// ---- The function icons (M2-T80) ----

// ---- The tint is explicit (M2-T81) ----

// ---- A calmer title screen (M2-T82) ----

test('the failed-write discard fetches the captured models between the rollback and the passes (M2-T83)', () => {
  // No CI job runs iOS 27, where a to-many read without this fetch stops the app (ADR 0025 Addendum M2-T83).
  const write = readFileSync(join(repoRoot, 'ios/Cupmark/Store/AccountStore+Write.swift'), 'utf8');
  const start = write.indexOf('func discardUnsavedChangesReporting()');
  const end = write.indexOf('struct RelationshipRepair', start);
  assert.ok(start >= 0 && end > start, 'discardUnsavedChangesReporting not found');
  const discard = write.slice(start, end);
  assert.match(discard, /context\.rollback\(\)\n\s*refetchAfterRollback\(captures\)\n[\s\S]*repairAfterRollback\(restores\)/);
  assert.match(write, /private func refetchAfterRollback\(_ captures: \[SavedValuesCapture\]\) \{\s*for capture in captures \{\s*_ = capture\.isFoundAgain\(self\)\s*\}\s*\}/);
});

test('no sync, networking, export or API source names a private note (M4-T19, ADR 0044)', () => {
  // The same check as PrivateNoteIsolationTests, so it also runs where no Mac is.
  const app = join(repoRoot, 'ios', 'Cupmark');
  const model = readFileSync(join(app, 'Store/PrivateNoteModel.swift'), 'utf8');
  assert.match(model, /final class PrivateNote\b/, 'the note model is where the check expects it');
  const files = ['Store/Outbox.swift', 'Store/SyncIssues.swift', 'Store/SyncState.swift', 'Store/StoredValues.swift'];
  for (const folder of ['Sync', 'Networking', 'Export', 'Generated']) {
    const swift = readdirSync(join(app, folder), { recursive: true }).filter((name) => String(name).endsWith('.swift'));
    assert.ok(swift.length > 0, `${folder} has Swift sources`);
    files.push(...swift.map((name) => join(folder, String(name))));
  }
  for (const rel of files) {
    assert.doesNotMatch(readFileSync(join(app, rel), 'utf8'), /private_?note/i, `${rel} names a private note`);
  }
  assert.doesNotMatch(readFileSync(join(repoRoot, 'contracts/openapi.yaml'), 'utf8'), /private_?note/i, 'the API has no note field');
});

test('a bag\'s own name and maker cannot reach the API client, the sync, the outbox or the export (M2-T128, ADR 0058)', () => {
  // The same check as BagTextIsolationTests, so it also runs where no Mac is.
  const app = join(repoRoot, 'ios', 'Cupmark');
  const own = /own_?(bag_?)?(name|maker|text)|bag_?(name|maker|text)|(name|maker)Input/i;
  const model = readFileSync(join(app, 'Store/BagTextModel.swift'), 'utf8');
  assert.match(model, /final class OwnBagText\b/, 'the model is where the check expects it');
  const files = ['Store/Outbox.swift', 'Store/SyncIssues.swift', 'Store/SyncState.swift', 'Store/StoredValues.swift', 'Shelf/ShelfEntryDraft.swift'];
  for (const folder of ['Sync', 'Networking', 'Export', 'Generated']) {
    const swift = readdirSync(join(app, folder), { recursive: true }).filter((name) => String(name).endsWith('.swift'));
    assert.ok(swift.length > 0, `${folder} has Swift sources`);
    files.push(...swift.map((name) => join(folder, String(name))));
  }
  for (const rel of files) {
    assert.doesNotMatch(readFileSync(join(app, rel), 'utf8'), own, `${rel} names a bag's own text`);
  }
  // And the input's own sources name nothing that sends or logs.
  for (const name of readdirSync(join(app, 'BagName'))) {
    const source = stripSwiftComments(readFileSync(join(app, 'BagName', name), 'utf8'));
    assert.doesNotMatch(source, /APIClient|apiClient|URLSession|URLRequest|Outbox|enqueue|markUpdated|Logger|print\(|UserDefaults/, `BagName/${name}`);
  }
  for (const spec of ['contracts/openapi.yaml', 'contracts/admin.openapi.yaml']) {
    assert.doesNotMatch(readFileSync(join(repoRoot, spec), 'utf8'), /own_(name|maker)|bag_(name|maker)/i, `${spec}: the API has no such field`);
  }
});

// M2-T113: on iOS 26 and 27 a `confirmationDialog` is a popover that DROPS its `role: .cancel` button (tapping outside
// cancels), so a confirmation of a deletion or another irreversible step is an `.alert`, which always shows Cancel; and
// every such alert has the explicit Cancel button.
test('every confirmation of a destructive step is an alert with an explicit Cancel button (M2-T113)', () => {
  const raw = (path) => readFileSync(join(repoRoot, path), 'utf8');
  const walk = (dir) => readdirSync(join(repoRoot, dir), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.swift') ? [`${dir}/${e.name}`] : []);
  let found = 0;
  for (const file of walk('ios/Cupmark')) {
    const text = raw(file);
    assert.doesNotMatch(
      text,
      /\.confirmationDialog\(/,
      `${file}: a confirmation is an .alert (a popover confirmation dialog has no Cancel button)`
    );
    const lines = text.split('\n');
    lines.forEach((line, index) => {
      if (!/\.alert\(/.test(line)) return;
      found += 1;
      const body = lines.slice(index, index + 14).join('\n');
      assert.match(body, /Button\(L10n\.commonCancel, role: \.cancel\)/, `${file}:${index + 1}: the alert has an explicit Cancel`);
    });
  }
  assert.ok(found >= 10, `the audit found ${found} alerts`);
});

// ---- Icon right of the glyph, Settings without headings (M2-T120, M2-T122) ----

// M2-T137 (ADR 0057): a rating's scale is its brew's vocabulary_version, so the places that set a
// stored vocabularyVersion are few and known. A brew's version is set only by the rating write
// (which replaces the rating on the new scale), the edit rule (which refuses to move a rated brew
// across a change of scale) and the apply of the server's values; shelf entries, recipes and beans
// have no rating. A new place fails here, so it is checked against the rule before it is added.
// M9-T4 (ADR 0071 point 5): the brew draft holds the version a new brew is written with, the bundled
// one or the older one a copied brew's values need; `BrewVersionRules.writeVersion` only ever gives a
// version with the bundled version's score scale, so the brew is rated on the scale it is stored with.
test('only the known writes set a stored vocabularyVersion (M2-T137)', () => {
  const walk = (dir) => readdirSync(join(repoRoot, dir), { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.swift') ? [`${dir}/${e.name}`] : []);
  const setters = new Set();
  for (const file of walk('ios/Cupmark')) {
    if (file.startsWith('ios/Cupmark/Generated/') || file === 'ios/Cupmark/Store/StoreSchema.swift') continue;
    for (const raw of readFileSync(join(repoRoot, file), 'utf8').split('\n')) {
      const text = raw.replace(/\/\/.*$/, '');
      if (/^\s*case\s+vocabularyVersion\s*=/.test(text)) continue;
      if (/\bvocabularyVersion\s*=(?!=)/.test(text)) setters.add(file);
    }
  }
  assert.deepEqual([...setters].sort(), [
    'ios/Cupmark/Brew/BrewDraft.swift',
    'ios/Cupmark/Brew/BrewParameterRules.swift',
    'ios/Cupmark/Shelf/ShelfEntryDraft.swift',
    'ios/Cupmark/Store/AccountStore+Rating.swift',
    'ios/Cupmark/Store/AccountStore+Recipes.swift',
    'ios/Cupmark/Store/StoredValues.swift',
  ]);
  // No scale number is typed in the app: the scales are the generated ones.
  const rating = readFileSync(join(repoRoot, 'ios/Cupmark/Store/RatingScale.swift'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.match(rating, /Vocabulary\.scoreScales\[version\]/);
  const versionRules = readFileSync(join(repoRoot, 'ios/Cupmark/Brew/BrewParameterRules.swift'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.match(versionRules, /RatingScale\.sameScale\(version, appVersion\)/, 'an older version is written only with the same score scale');
  assert.doesNotMatch(rating, /\b(10|5)(\.0)?\b/, 'RatingScale.swift types no scale bound');
});

// M2-T138 (ADR 0057): every shown number is on the app's rating scale. A stored rating is read for a
// screen or a calculation only through `StoredBrew.shownRating` (`RatingScale.convert` per brew,
// before averaging). The raw `rating` is read by the editing code (Rating/), the sync (Sync/) and
// the store's own encoding and checks; elsewhere only whether a brew is rated (`rating != nil`).
test('stored scores are shown only through the conversion (M2-T138)', () => {
  const walk = (dir) => readdirSync(join(repoRoot, dir), { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith('.swift') ? [`${dir}/${e.name}`] : []);
  const allowed = [
    'ios/Cupmark/Generated/',
    'ios/Cupmark/Rating/',
    'ios/Cupmark/Sync/',
    'ios/Cupmark/Store/StoredValues.swift',
    'ios/Cupmark/Store/RatingScale.swift',
  ];
  const direct = [];
  for (const file of walk('ios/Cupmark')) {
    if (allowed.some((prefix) => file.startsWith(prefix))) continue;
    readFileSync(join(repoRoot, file), 'utf8').split('\n').forEach((raw, index) => {
      const text = raw.replace(/\/\/.*$/, '');
      if (/\bcase\s/.test(text)) return;
      // `.rating` as a member read, not `.ratingData`, not a call or case `.rating(...)`, not a presence check.
      if (/\.rating\b(?![\w(])(?!\s*[!=]=\s*nil)/.test(text)) direct.push(`${file}:${index + 1}`);
    });
  }
  assert.deepEqual(direct, [], 'read the rating through shownRating');
  const sources = iosCupmarkSources();
  assert.match(sources['Statistics/StatisticsModel.swift'], /rating: brew\.shownRating/);
  assert.match(sources['Brew/BrewListModel.swift'], /brew\.shownRating\?\.score\(for: \.overall\)/);
  assert.match(sources['BrewPhoto/BrewPhotoViewerModel.swift'], /brew\.shownRating\?\.score\(for: \.overall\)/);
  assert.match(sources['Store/RatingScale.swift'], /rating\?\.converted\(from: vocabularyVersion, to: RatingScale\.shownVersion\)/);
  // The cupping reference is converted from its file's version by the same function; the file is not edited.
  assert.match(sources['Statistics/TasteReference.swift'], /\.converted\(from: referenceVersion, to: RatingScale\.shownVersion\)/);
  assert.match(sources['Brew/ReferenceRecipes.swift'], /RatingScale\.convert\(median, from: from, to: to\)/);
  // Bars end at the shown scale's top.
  assert.match(sources['Statistics/CoffeeAverages.swift'], /value \/ RatingScale\.shownScale\.maximum/);
  // Community values come on the server's scale and are never converted by the app.
  for (const rel of Object.keys(sources).filter((name) => name.startsWith('Community/'))) {
    assert.doesNotMatch(stripSwiftComments(sources[rel]), /RatingScale\.convert|\.converted\(/, `${rel} converts nothing`);
  }
});

test('community and Explore data stay off the store and the outbox (M4-T24, M4-T25)', () => {
  const sources = iosCupmarkSources();
  const files = Object.keys(sources).filter((name) => name.startsWith('Community/') || name.startsWith('Explore/'));
  assert.ok(files.length > 0, 'the community sources are found');
  for (const rel of files) {
    const code = stripSwiftComments(sources[rel]);
    // No store, no SwiftData, no outbox, no defaults and no file: the numbers live in memory for the session only.
    assert.doesNotMatch(code, /AccountStore|ModelContext|import SwiftData|@Model\b|Outbox|UserDefaults|FileManager/, `${rel} stores nothing`);
  }
});

test('the CoffeeDB views load nothing by themselves: no remote image URL, pictures only through our API, links only on a tap (M7-T16, M7-T94)', () => {
  const sources = iosCupmarkSources();
  const files = Object.keys(sources).filter((name) => name.startsWith('Catalogue/'));
  assert.ok(files.length >= 3, 'the catalogue sources are found');
  for (const rel of files) {
    const code = stripSwiftComments(sources[rel]);
    // No remote picture and no request of their own. Since M7-T94 (ADR 0072, option A2) a picture is shown, but only the
    // server's copy by `image_id` through `CataloguePictureLoader` and `APIClient`; `imageId` appears only in the files that
    // hand it to the loader.
    assert.doesNotMatch(code, /AsyncImage|CatalogueImageView|image_url|logo|URLSession|URLRequest|Data\(contentsOf|WKWebView|SFSafariViewController/, `${rel} loads nothing`);
    const pictureFiles = ['Catalogue/CatalogueBrowse.swift', 'Catalogue/CatalogueCoffeePageScreen.swift', 'Catalogue/CataloguePictureView.swift', 'Catalogue/CataloguePickScreens.swift', 'Catalogue/CatalogueCoffeeConfirmScreen.swift'];
    if (!pictureFiles.includes(rel)) {
      assert.doesNotMatch(code, /imageId/, `${rel} shows no picture`);
    }
    // A link opens only on a tap: `Link`, never `openURL` or `UIApplication.shared.open` called by the code.
    assert.doesNotMatch(code, /openURL|UIApplication\.shared\.open/, `${rel} opens nothing by itself`);
    // CoffeeDB text is shown verbatim only.
    assert.doesNotMatch(code, /Text\((?:roaster|coffee|record|place|host|name)\b/, `${rel} shows CoffeeDB text with Text(verbatim:)`);
  }
  const section = stripSwiftComments(sources['Catalogue/CatalogueRecordSection.swift']);
  assert.match(section, /Link\(destination: url\)/);
  assert.match(section, /Text\(verbatim: coffee\.name\)/);
  assert.match(section, /Text\(verbatim: roaster\.name\)/);
});

test('the coffee picture is decoration, loads lazily and comes only from our API client (M7-T94, ADR 0072)', () => {
  const sources = iosCupmarkSources();
  const view = stripSwiftComments(sources['Catalogue/CataloguePictureView.swift']);
  // Hidden from VoiceOver in Release (the `#else` branch is `true`), never hit-tested, and loaded only by `.task`.
  assert.match(view, /#else\s+return true\s+#endif/, 'always hidden from VoiceOver in Release');
  assert.match(view, /\.accessibilityHidden\(hiddenFromVoiceOver\)/);
  assert.match(view, /\.allowsHitTesting\(false\)/);
  assert.match(view, /\.task\(id: imageID\)/, 'the load starts when the view appears and is cancelled when it goes');
  assert.doesNotMatch(view.replace(/#if DEBUG[\s\S]*?#else/, ''), /UITestLaunch/, 'the UI-test hook stays inside #if DEBUG');
  // The only reader of pictures is the API client (token, our server): no other conformer, no URLSession in the loader.
  const loader = stripSwiftComments(sources['Catalogue/CataloguePictureLoader.swift']);
  assert.match(loader, /extension APIClient: CataloguePictureReading \{\}/);
  assert.doesNotMatch(loader, /URLSession|URLRequest|Data\(contentsOf|AsyncImage/, 'the loader reads through the reader only');
  const conformers = Object.entries(sources).filter(([, text]) => /:\s*CataloguePictureReading\b/.test(stripSwiftComments(text)));
  assert.deepEqual(conformers.map(([name]) => name), ['Catalogue/CataloguePictureLoader.swift'], 'APIClient is the one reader in the app');
  const pick = stripSwiftComments(sources['Catalogue/CataloguePickScreens.swift']);
  assert.match(pick, /session\.pictures\(reading: client\)/, 'the lists read pictures through the APIClient');
  // Nothing is written to disk by the picture code.
  assert.doesNotMatch(loader, /\.write\(|FileManager|URLCache|createDirectory/, 'memory only');
});

// ---- One icon view, seven families (M14-T42, docs/design/icon-system.md section 8) ----

/** Where an `Icon*` or `Brand*` asset may be drawn: only the icon view and the file that names the assets. */
const ICON_DRAWING_FILES = new Set(['Theme/ThemeIcon.swift', 'Theme/ThemeArt.swift', 'Theme/BrandSignature.swift']);
/** The marks that are never recoloured, as the catalogue holds them. */
const BRAND_MARKS = ['BrandAppBean', 'BrandCoffeeDBMarkWhite', 'BrandSignature'];
/** The files of the title screen and Settings, where an SF Symbol is drawn only as a chevron. */
const SYSTEM_SYMBOL_FILES = [
  'Home/HomeColumn.swift', 'Home/HomeLinkRow.swift', 'Home/YourWeekSection.swift', 'Shelf/ShelfScreen.swift',
  'Shelf/ExploreSection.swift', 'Shelf/NewTodaySection.swift', 'Subscription/SubscriptionSettingsSection.swift',
  'Nearby/NearbyViews.swift', 'Home/HomeCarouselView.swift', 'Home/HomeViews.swift', 'Subscription/TrialBannerSection.swift',
];

/** (a) Files that draw an icon or brand asset themselves: `Image(` or `Image(decorative:` with an `Icon*` or `Brand*` name. */
function iconDrawingProblems(sources) {
  const problems = [];
  const drawing = /\bImage\(\s*(?:decorative:\s*)?[^\n)]*(?:Theme\.Art\.icon|Theme\.Icon|Theme\.Brand|"(?:Icon|Brand))/;
  for (const [rel, source] of Object.entries(sources)) {
    if (ICON_DRAWING_FILES.has(rel)) continue;
    stripSwiftComments(source).split('\n').forEach((line, index) => {
      if (drawing.test(line)) problems.push(`${rel}:${index + 1}: draws an icon asset itself; use ThemeIcon: ${line.trim()}`);
    });
  }
  return problems;
}

/** The modifiers chained on each `ThemeIcon(...)` expression, as `{ rel, line, modifiers }`. */
function themeIconExpressions(rel, source) {
  const code = stripSwiftComments(source);
  const out = [];
  const balanced = (from) => {
    let depth = 0;
    for (let i = from; i < code.length; i += 1) {
      if (code[i] === '(') depth += 1;
      if (code[i] === ')') {
        depth -= 1;
        if (depth === 0) return i;
      }
    }
    return -1;
  };
  for (const match of code.matchAll(/\bThemeIcon\(/g)) {
    const open = match.index + match[0].length - 1;
    let end = balanced(open);
    if (end < 0) continue;
    const modifiers = [];
    for (;;) {
      const rest = /^\s*\.(\w+)/.exec(code.slice(end + 1));
      if (!rest) break;
      modifiers.push(rest[1]);
      const next = end + 1 + rest[0].length;
      if (code[next] !== '(') {
        end = next - 1;
        continue;
      }
      const close = balanced(next);
      if (close < 0) break;
      end = close;
    }
    out.push({ rel, line: code.slice(0, match.index).split('\n').length, modifiers });
  }
  return out;
}

/** (b) A `ThemeIcon(` expression that sets its own colour or frame. */
function iconStylingProblems(sources) {
  const problems = [];
  for (const [rel, source] of Object.entries(sources)) {
    for (const { line, modifiers } of themeIconExpressions(rel, source)) {
      for (const bad of ['foregroundStyle', 'frame', 'foregroundColor', 'tint']) {
        if (modifiers.includes(bad)) problems.push(`${rel}:${line}: a ThemeIcon sets its own .${bad}(; the family decides`);
      }
    }
  }
  return problems;
}

/** (c) and (d) over a list of `{ name, contents }` image sets: the intent of each and the names. */
function iconAssetProblems(sets, brandMarks = BRAND_MARKS, filesOf = undefined) {
  const problems = [];
  for (const { name, contents } of sets) {
    const intent = contents?.properties?.['template-rendering-intent'];
    if (name.startsWith('Icon') && intent !== 'template') problems.push(`${name}: an Icon* set is a template, its intent is ${intent}`);
    if (name.startsWith('Icon') && contents?.properties?.['preserves-vector-representation'] !== true) problems.push(`${name}: an Icon* set preserves its vector representation`);
    if (name.startsWith('Icon')) {
      const images = contents?.images ?? [];
      const files = filesOf?.[name];
      if (images.length !== 1 || images[0].scale !== undefined || images[0].filename !== `${name}.svg`) problems.push(`${name}: an Icon* set names one single-scale ${name}.svg`);
      if (files && JSON.stringify([...files].sort()) !== JSON.stringify(['Contents.json', `${name}.svg`])) problems.push(`${name}: an Icon* set holds exactly its .svg and Contents.json, found ${[...files].sort().join(', ')}`);
    }
    if (name.startsWith('Brand') && intent !== 'original') problems.push(`${name}: a Brand* set is never recoloured, its intent is ${intent}`);
    if (/^Icon.*(Amber|Cream|Dark|White)/.test(name)) problems.push(`${name}: a colour or an appearance in an image set name`);
  }
  const onDisk = sets.map((set) => set.name).filter((name) => name.startsWith('Brand')).sort();
  if (JSON.stringify(onDisk) !== JSON.stringify([...brandMarks].sort())) {
    problems.push(`the brand marks of the test (${brandMarks.join(', ')}) are not the Brand* sets of the catalogue (${onDisk.join(', ')})`);
  }
  return problems;
}

/** (e) `Image(systemName:` in the title screen's files and Settings that is not a chevron. */
function systemSymbolProblems(sources) {
  const problems = [];
  for (const [rel, source] of Object.entries(sources)) {
    if (!SYSTEM_SYMBOL_FILES.includes(rel) && !rel.startsWith('Settings/')) continue;
    stripSwiftComments(source).split('\n').forEach((line, index) => {
      if (/\bImage\(systemName:/.test(line) && !/Image\(systemName:\s*(?:"chevron\.|systemName\)|action\.systemImage\))/.test(line)) {
        problems.push(`${rel}:${index + 1}: an SF Symbol that is not a chevron; draw it with ThemeIcon(.system(...), family:): ${line.trim()}`);
      }
    });
  }
  return problems;
}

function iconAssetSets() {
  const catalogue = join(repoRoot, 'ios/Cupmark/Assets.xcassets');
  return readdirSync(catalogue)
    .filter((entry) => /^(Icon|Brand)\w*\.imageset$/.test(entry))
    .map((entry) => ({ name: entry.replace(/\.imageset$/, ''), contents: JSON.parse(readFileSync(join(catalogue, entry, 'Contents.json'), 'utf8')), files: readdirSync(join(catalogue, entry)) }));
}

test('no Swift file outside ThemeIcon and ThemeArt draws an Icon or Brand asset itself (M14-T42 a)', () => {
  assert.deepEqual(iconDrawingProblems(iosCupmarkSources()), []);
  // Shown failing on fixtures: each way of drawing an asset by hand.
  const bad = {
    'Home/A.swift': 'Image(decorative: Theme.Icon.bean.rawValue)',
    'Home/B.swift': 'Image(decorative: Theme.Art.iconBeanAmber)',
    'Home/C.swift': 'Image("IconScan")',
    'Home/D.swift': 'Image(decorative: "BrandAppBean")',
    'Theme/ThemeIcon.swift': 'Image(decorative: icon.rawValue + "IconX")',
    'Home/E.swift': '// Image(decorative: Theme.Icon.bean) in a comment\nImage(systemName: "chevron.right")',
  };
  const problems = iconDrawingProblems(bad);
  assert.deepEqual(problems.map((p) => p.split(':')[0]).sort(), ['Home/A.swift', 'Home/B.swift', 'Home/C.swift', 'Home/D.swift']);
});

test('no ThemeIcon expression carries its own foregroundStyle or frame (M14-T42 b)', () => {
  assert.deepEqual(iconStylingProblems(iosCupmarkSources()), []);
  const bad = {
    'A.swift': 'ThemeIcon(.art(.bean), family: .row)\n    .foregroundStyle(Theme.amber)',
    'B.swift': 'ThemeIcon(.system("globe"), family: .row).frame(width: 30, height: 30)',
    'C.swift': 'ThemeIcon(.art(.bean), family: .row)\n    .accessibilityHidden(true)\n    .frame(width: 30)',
    // Not an icon's own style: a modifier after a closing brace, and the next view's modifier.
    'D.swift': 'Label { Text("a") } icon: {\n    ThemeIcon(.art(.bean), family: .row)\n}\n.foregroundStyle(Theme.textPrimary)',
    'E.swift': 'ThemeIcon(.art(.bean), family: .row)\nText("x").foregroundStyle(Theme.textPrimary)',
  };
  assert.deepEqual(iconStylingProblems(bad).map((p) => p.split(':')[0]), ['A.swift', 'B.swift', 'C.swift']);
});

test('every Icon image set is a template, every Brand set is original, and no set name carries a colour (M14-T42 c, d)', () => {
  const sets = iconAssetSets();
  assert.ok(sets.filter((set) => set.name.startsWith('Icon')).length >= 29, 'the Icon* sets are read');
  const filesOf = Object.fromEntries(sets.map((set) => [set.name, set.files]));
  assert.deepEqual(iconAssetProblems(sets, BRAND_MARKS, filesOf), []);
  // The test's brand list is the Brand* sets of the catalogue.
  assert.deepEqual(sets.filter((set) => set.name.startsWith('Brand')).map((set) => set.name).sort(), [...BRAND_MARKS].sort());
  // Shown failing on fixtures.
  const template = { properties: { 'template-rendering-intent': 'template' } };
  const original = { properties: { 'template-rendering-intent': 'original' } };
  const brands = BRAND_MARKS.map((mark) => ({ name: mark, contents: original }));
  // M14-T43: an Icon* set holds exactly one single-scale SVG named like the set, with both properties; never a PNG.
  const svgSet = (name) => ({ images: [{ filename: `${name}.svg`, idiom: 'universal' }], properties: { 'preserves-vector-representation': true, 'template-rendering-intent': 'template' } });
  assert.deepEqual(iconAssetProblems([{ name: 'IconBean', contents: svgSet('IconBean') }, ...brands], BRAND_MARKS, { IconBean: ['Contents.json', 'IconBean.svg'] }), []);
  const badSets = {
    'a PNG left beside the SVG': [{ name: 'IconBean', contents: svgSet('IconBean') }, { IconBean: ['Contents.json', 'IconBean.svg', 'icon-bean-amber.png'] }, /exactly its \.svg/],
    'a PNG instead of the SVG': [{ name: 'IconBean', contents: { ...svgSet('IconBean'), images: [{ filename: 'icon-bean-amber.png', idiom: 'universal' }] } }, { IconBean: ['Contents.json', 'icon-bean-amber.png'] }, /one single-scale IconBean\.svg/],
    'a scale on the image': [{ name: 'IconBean', contents: { ...svgSet('IconBean'), images: [{ filename: 'IconBean.svg', idiom: 'universal', scale: '2x' }] } }, { IconBean: ['Contents.json', 'IconBean.svg'] }, /single-scale/],
    'vector data not preserved': [{ name: 'IconBean', contents: { ...svgSet('IconBean'), properties: { 'template-rendering-intent': 'template' } } }, { IconBean: ['Contents.json', 'IconBean.svg'] }, /preserves its vector/],
  };
  for (const [what, [set, files, pattern]] of Object.entries(badSets)) {
    assert.ok(iconAssetProblems([set, ...brands], BRAND_MARKS, files).some((p) => pattern.test(p)), what);
  }
  assert.ok(iconAssetProblems([{ name: 'IconBean', contents: {} }, ...brands]).some((p) => p.startsWith('IconBean: an Icon* set is a template')));
  assert.ok(iconAssetProblems([{ name: 'BrandAppBean', contents: template }, { name: 'BrandCoffeeDBMarkWhite', contents: original }]).some((p) => p.startsWith('BrandAppBean: a Brand* set is never recoloured')));
  for (const name of ['IconBeanAmber', 'IconStatisticsCream', 'IconScanDark', 'IconLogoWhite']) {
    assert.ok(iconAssetProblems([{ name, contents: template }, ...brands]).some((p) => p.includes('a colour or an appearance')), name);
  }
  assert.ok(iconAssetProblems([{ name: 'BrandAppBean', contents: original }]).some((p) => p.includes('are not the Brand* sets')), 'a brand set missing from the catalogue');
  assert.ok(iconAssetProblems([...brands, { name: 'BrandNew', contents: original }]).some((p) => p.includes('are not the Brand* sets')), 'a brand set missing from the test');
});

test('the Theme.Icon cases are the Icon image sets, and each set holds the approved SVG byte for byte (M14-T43)', () => {
  const swift = readFileSync(join(repoRoot, 'ios/Cupmark/Theme/ThemeArt.swift'), 'utf8');
  const cases = [...swift.matchAll(/case \w+ = "(Icon\w+)"/g)].map((m) => m[1]).sort();
  const catalogue = join(repoRoot, 'ios/Cupmark/Assets.xcassets');
  const sets = iconAssetSets().filter((set) => set.name.startsWith('Icon')).map((set) => set.name).sort();
  assert.ok(cases.length >= 29);
  assert.deepEqual(cases, sets, 'Theme.Icon cases and Icon*.imageset names');
  for (const name of sets) {
    const inSet = readFileSync(join(catalogue, `${name}.imageset`, `${name}.svg`));
    const drawn = readFileSync(join(repoRoot, 'art/icons/svg', `${name}.svg`));
    assert.ok(inSet.equals(drawn), `${name}: the SVG in the set differs from art/icons/svg`);
  }
});

test('the title screen and Settings draw an SF Symbol only as a chevron (M14-T42 e)', () => {
  const sources = iosCupmarkSources();
  for (const rel of SYSTEM_SYMBOL_FILES) assert.ok(rel in sources, `${rel} exists`);
  assert.ok(Object.keys(sources).some((rel) => rel.startsWith('Settings/')));
  assert.deepEqual(systemSymbolProblems(sources), []);
  const bad = {
    'Home/HomeColumn.swift': 'Image(systemName: "globe")',
    'Settings/SettingsScreen.swift': 'Image(systemName: "gear")\nImage(systemName: "chevron.right")',
    'Brew/BrewFormScreen.swift': 'Image(systemName: "arrow.clockwise")',
  };
  assert.deepEqual(systemSymbolProblems(bad).map((p) => p.split(':')[0]), ['Home/HomeColumn.swift', 'Settings/SettingsScreen.swift']);
});

test('the icon drawings of art/icons/svg follow the grid rules (M14-T43 part 1)', () => {
  const dir = join(repoRoot, 'art', 'icons', 'svg');
  const files = readdirSync(dir).filter((f) => f.endsWith('.svg')).sort();
  assert.ok(files.length >= 29, `${files.length} icons`);
  assert.deepEqual(files.map((f) => f.replace(/\.svg$/, '')), [...ICON_ORDER].sort(), 'one SVG per drawing');
  const iconSets = readdirSync(join(repoRoot, 'ios', 'Cupmark', 'Assets.xcassets')).filter((n) => /^Icon.*\.imageset$/.test(n)).map((n) => n.replace('.imageset', ''));
  for (const name of iconSets) assert.ok(files.includes(`${name}.svg`), `${name} has a drawing`);
  for (const f of files) assert.deepEqual(checkSvg(readFileSync(join(dir, f), 'utf8')), [], f);
  assert.deepEqual(checkFolder(dir), []);
  const run = spawnSync(process.execPath, [join(repoRoot, 'art', 'icons', 'check-icons.mjs')], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('every icon stays inside the 2 pt clear space, round caps included (M14-T43)', () => {
  const dir = join(repoRoot, 'art', 'icons', 'svg');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.svg'))) {
    const d = /<path\b[^>]*\bd="([^"]+)"/.exec(readFileSync(join(dir, f), 'utf8'))[1];
    const b = pathBounds(d);
    for (const v of [b.minX, b.minY]) assert.ok(v >= 2 - 0.002, `${f} starts at ${v}`);
    for (const v of [b.maxX, b.maxY]) assert.ok(v <= 22 + 0.002, `${f} ends at ${v}`);
  }
  // The bounds are measured, not guessed: a capsule from x 2.75 to 12 with a 0.75 cap spans 2 to 12.75.
  const b = pathBounds('M2.75 11.25L12 11.25A0.75 0.75 0 0 1 12 12.75L2.75 12.75A0.75 0.75 0 0 1 2.75 11.25Z');
  assert.ok(Math.abs(b.minX - 2) < 0.01 && Math.abs(b.maxX - 12.75) < 0.01 && Math.abs(b.minY - 11.25) < 0.01);
  const tmp = mkdtempSync(join(tmpdir(), 'icons-'));
  try {
    writeFileSync(join(tmp, 'IconBad.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#000" d="M0.22 5L5 5L5 6L0.22 6Z"/></svg>');
    const bad = spawnSync(process.execPath, [join(repoRoot, 'art', 'icons', 'check-icons.mjs'), tmp], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /IconBad\.svg: leaves the 2 pt clear space/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('the SVG check fails on a wrong viewBox, a second colour, an image, text, a gradient, opacity and a stroke', () => {
  const ok = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#000" d="M3 3L5 3L5 5Z"/></svg>';
  assert.deepEqual(checkSvg(ok), []);
  const bad = {
    'viewBox is not': ok.replace('0 0 24 24', '0 0 32 32'),
    'more than one colour': ok.replace('</svg>', '<path fill="#f00" d="M3 3L5 3L5 5Z"/></svg>'),
    'contains <image>': ok.replace('</svg>', '<image href="a.png"/></svg>'),
    'contains <text>': ok.replace('</svg>', '<text>a</text></svg>'),
    'gradient': ok.replace('</svg>', '<linearGradient id="g"/></svg>'),
    'opacity': ok.replace('fill="#000"', 'fill="#000" opacity="0.5"'),
    'contains a stroke': ok.replace('fill="#000"', 'fill="#000" stroke="#000"'),
  };
  for (const [needle, text] of Object.entries(bad)) assert.ok(checkSvg(text).some((p) => p.includes(needle)), needle);
});

test('the icon preview sheet shows every new icon and states the format', () => {
  const html = readFileSync(join(repoRoot, 'docs', 'design', 'icon-set-preview.html'), 'utf8');
  for (const name of ICON_ORDER) assert.ok(html.includes(`<symbol id="${name}"`), `${name} on the sheet`);
  assert.match(html, /Format chosen: plain SVG/);
  assert.match(html, /Bold Text/);
  assert.ok(!/<image\b/.test(html) && !/https?:\/\/(?!www\.w3\.org)/.test(html), 'self-contained');
});

// M14-T85: the system's `.borderedProminent` writes white on the caramel accent (about 2:1). Every filled button
// uses the app's `.prominent` style (OnAccent, ADR 0032); only a destructive button may keep `.borderedProminent`.
test('no non-destructive .borderedProminent is left in ios/Cupmark (M14-T85)', () => {
  const base = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'ios', 'Cupmark');
  const swiftFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return swiftFiles(path);
    return entry.name.endsWith('.swift') ? [path] : [];
  });
  const offenders = [];
  for (const file of swiftFiles(base)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (/^\s*\/\//.test(line) || !line.includes('.borderedProminent')) return;
      const nearby = lines.slice(Math.max(0, index - 12), index + 1).join('\n');
      if (!/role:\s*\.destructive/.test(nearby)) offenders.push(`${relative(base, file)}:${index + 1}`);
    });
  }
  assert.deepEqual(offenders, [], 'use .buttonStyle(.prominent) for a filled, non-destructive button');
  for (const rel of ['Welcome/WelcomeScreen.swift', 'WhatsNew/WhatsNewScreen.swift', 'Subscription/TrialBannerSection.swift']) {
    assert.match(readFileSync(join(base, rel), 'utf8'), /\.buttonStyle\(\.prominent\)/, `${rel}: the filled button`);
  }
});

// M14-T50: the UI tests wait on real state (UITestKit.poll, UITestKit.waitUntilSettled), not on fixed pauses. What is
// left are windows that watch for something NOT to happen (nothing may appear or move in that time) and the pause
// before a marketing screenshot; a new fixed pause in a UI test fails here unless it is one of those.
test('UI tests hold no new fixed Thread.sleep pause (M14-T50)', () => {
  const base = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'ios', 'CupmarkUITests');
  const allowed = {
    'MarketingScreenshotsUITests.swift': 1,
    'CommunityBeforeRatingUITests.swift': 1,
    'CommunityNumbersUITests.swift': 2,
    'CatalogueBrowseUITests.swift': 1,
    'NewTodayUITests.swift': 2,
    'HomeLoadUITests.swift': 3,
    'BagPopInUITests.swift': 1,
  };
  const found = {};
  for (const name of readdirSync(base)) {
    if (!name.endsWith('.swift')) continue;
    const count = (readFileSync(join(base, name), 'utf8').match(/Thread\.sleep/g) ?? []).length;
    if (count > 0) found[name] = count;
  }
  assert.deepEqual(found, allowed);
  const kit = readFileSync(join(base, 'UITestKit.swift'), 'utf8');
  assert.match(kit, /static func poll\(/);
  assert.match(kit, /static func waitUntilSettled/);
});
