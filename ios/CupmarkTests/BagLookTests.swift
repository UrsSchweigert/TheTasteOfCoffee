import Observation
import SwiftUI
import UIKit
import XCTest
@testable import Cupmark

/// Set once from an observation's `onChange` (M14-T64): a test checks that a view was told of a change.
private final class ObservationFlag: Sendable {
    private let flag = Locked(false)

    var isSet: Bool { flag.value }

    func set() {
        flag.value = true
    }
}

/// Made-up photos and a stand-in for the system's picture requests (M2-T156): the foreground mask may not work in a
/// simulator, so every test gives the mask and the places of the words itself.
enum BagLookFixtures {
    static let package = CGRect(x: 0.1, y: 0.08, width: 0.8, height: 0.84)
    static let words = [CGRect(x: 0.3, y: 0.4, width: 0.4, height: 0.08), CGRect(x: 0.35, y: 0.54, width: 0.3, height: 0.05)]
    static let blue = PackageRGB(r: 0.08, g: 0.2, b: 0.45)
    static let red = PackageRGB(r: 0.8, g: 0.15, b: 0.1)

    struct RequestFailed: Error {}

    /// `background` everywhere, `colour` inside `rect` (fractions, origin top left), `band` in its middle fifth.
    static func image(
        width: Int = 600,
        height: Int = 800,
        rect: CGRect = BagLookFixtures.package,
        colour: PackageRGB = BagLookFixtures.blue,
        band: PackageRGB? = BagLookFixtures.red,
        background: PackageRGB = PackageRGB(r: 1, g: 1, b: 1)
    ) -> CGImage? {
        var picture = PixelImage(width: width, height: height)
        let across = CGFloat(width)
        let tall = CGFloat(height)
        let originX: CGFloat = rect.minX * across
        let originY: CGFloat = rect.minY * tall
        let insideWidth: CGFloat = rect.width * across
        let insideHeight: CGFloat = rect.height * tall
        let inside = CGRect(x: originX, y: originY, width: insideWidth, height: insideHeight)
        for y in 0..<height {
            for x in 0..<width {
                var value = background
                if inside.contains(CGPoint(x: x, y: y)) {
                    let below: CGFloat = CGFloat(y) - inside.minY
                    let down: CGFloat = below / inside.height
                    let isBand: Bool = down > 0.4 && down < 0.65
                    value = colour
                    if isBand, let band {
                        value = band
                    }
                }
                picture.set(x, y, value)
            }
        }
        return picture.cgImage
    }

    static func mask(width: Int = 600, height: Int = 800, rect: CGRect = BagLookFixtures.package) -> CGImage? {
        image(width: width, height: height, rect: rect, colour: PackageRGB(r: 1, g: 1, b: 1), band: nil, background: PackageRGB(r: 0, g: 0, b: 0))
    }

    static func jpeg(colour: PackageRGB = BagLookFixtures.blue) throws -> Data {
        let picture = try XCTUnwrap(image(colour: colour))
        return try XCTUnwrap(BagLookMaker.encode(picture, as: .jpeg))
    }

    /// A package on a white photo (M7-T152): the maker finds no outline for it, so the fallback look.
    static func whiteBackgroundJpeg() throws -> Data {
        try jpeg()
    }

    /// A small package on a dark square (M7-T152): no outline for it, so the fallback look; its colours are the package's.
    static func darkSquareJpeg() throws -> Data {
        let picture = try XCTUnwrap(image(
            rect: CGRect(x: 0.3, y: 0.3, width: 0.25, height: 0.3),
            background: PackageRGB(r: 0.05, g: 0.05, b: 0.05)
        ))
        return try XCTUnwrap(BagLookMaker.encode(picture, as: .jpeg))
    }

    /// One colour everywhere, no package in it (M7-T152): no look at all.
    static func uniformJpeg() throws -> Data {
        let picture = try XCTUnwrap(image(rect: .zero, background: PackageRGB(r: 0.5, g: 0.5, b: 0.5)))
        return try XCTUnwrap(BagLookMaker.encode(picture, as: .jpeg))
    }

    static func vision(
        maskRect: CGRect? = BagLookFixtures.package,
        words: [CGRect] = BagLookFixtures.words,
        maskFails: Bool = false,
        textFails: Bool = false,
        onMask: @escaping @Sendable () -> Void = {}
    ) -> PackageVision {
        PackageVision(
            mask: { image in
                onMask()
                if maskFails {
                    throw RequestFailed()
                }
                return maskRect.flatMap { rect in BagLookFixtures.mask(width: image.width, height: image.height, rect: rect) }
            },
            textBoxes: { _ in
                if textFails {
                    throw RequestFailed()
                }
                return words.map { PackageQuad($0) }
            },
            documentQuad: { _ in nil }
        )
    }

    /// A plain picture of the art's size, in place of the bag art.
    static func art() -> CGImage? {
        image(width: 250, height: 340, rect: CGRect(x: 0.1, y: 0.05, width: 0.8, height: 0.9), colour: PackageRGB(r: 0.9, g: 0.85, b: 0.7), band: nil)
    }

    static func maker(_ vision: PackageVision) -> BagLookMaker {
        let art = BagLookFixtures.art()
        return BagLookMaker(vision: vision, art: { _ in art }, labelAspect: HomeSceneLayout.photoLabelAspect)
    }
}

/// How often something was asked, from any thread.
/// The clock of the library tests (M7-T154): moved by the test, read by the library's pauses.
private final class LibraryClock: Sendable {
    private let current = Locked(Date(timeIntervalSince1970: 1_796_600_000))

    var now: Date {
        get { current.value }
        set { current.value = newValue }
    }
}

private final class Counter: Sendable {
    private let count = Locked(0)

    var value: Int { count.value }

    func add() {
        count.change { count in count += 1 }
    }
}

/// The paths a stub was asked for, from any thread.
private final class RequestLog: @unchecked Sendable {
    private let lock = NSLock()
    private var paths: [String] = []

    var values: [String] {
        lock.lock()
        defer { lock.unlock() }
        return paths
    }

    func add(_ path: String) {
        lock.lock()
        defer { lock.unlock() }
        paths.append(path)
    }
}

/// The picture work of the bag that looks like its package (M2-T156): colours, the front and when there is none, the
/// background's contrast and the maker.
final class BagLookPictureTests: XCTestCase {
    private func front(
        maskRect: CGRect = BagLookFixtures.package,
        words: [CGRect] = BagLookFixtures.words,
        textFails: Bool = false,
        size: (Int, Int) = (600, 800)
    ) throws -> PackageFront.Result {
        let image = try XCTUnwrap(BagLookFixtures.image(width: size.0, height: size.1, rect: maskRect))
        let mask = try XCTUnwrap(BagLookFixtures.mask(width: size.0, height: size.1, rect: maskRect))
        let shape = try XCTUnwrap(PackageShape(mask: mask))
        return PackageFront.make(
            image: image,
            mask: mask,
            shape: shape,
            vision: BagLookFixtures.vision(maskRect: maskRect, words: words, textFails: textFails),
            aspect: HomeSceneLayout.photoLabelAspect
        )
    }

    private func rejection(_ result: PackageFront.Result) -> PackageFront.Rejection? {
        if case .rejected(let why) = result {
            return why
        }
        return nil
    }

    func testAWholePackageWithItsWordsGivesALabelOfTheLabelsShape() throws {
        guard case .label(let label) = try front() else {
            return XCTFail("no label for a clean photo")
        }
        XCTAssertEqual(CGFloat(label.width) / CGFloat(label.height), HomeSceneLayout.photoLabelAspect, accuracy: 0.02)
        XCTAssertLessThanOrEqual(label.width, PackageFront.labelPixelWidth)
    }

    func testAPackageThatRunsOverTheTopWithAWordNearItGivesNoLabel() throws {
        // The shop shelf photo of the samples: the brand is half out of the photo and not at its very border.
        let clipped = CGRect(x: 0.1, y: 0, width: 0.8, height: 0.9)
        let brand = CGRect(x: 0.25, y: 0.04, width: 0.5, height: 0.07)
        XCTAssertEqual(rejection(try front(maskRect: clipped, words: BagLookFixtures.words + [brand])), .cutOff)
    }

    func testAPackageThatRunsOverTheFootKeepsItsLabelWhenTheWordsAreAwayFromIt() throws {
        let clipped = CGRect(x: 0.1, y: 0.1, width: 0.8, height: 0.9)
        guard case .label = try front(maskRect: clipped) else {
            return XCTFail("a bag standing past the photo's foot is not cut where it matters")
        }
    }

    func testALargeWordAtThePhotosBorderGivesNoLabel() throws {
        let words = BagLookFixtures.words + [CGRect(x: 0.2, y: 0.002, width: 0.5, height: 0.06)]
        XCTAssertEqual(rejection(try front(words: words)), .cutOff)
    }

    func testWhichBordersCountAsCutOff() {
        let middle = CGRect(x: 0.3, y: 0.4, width: 0.4, height: 0.08)
        func isCutOff(_ extra: CGRect, _ contact: PackageShape.Contact) -> Bool {
            PackageFront.isCutOff([middle, extra], contact: contact)
        }
        let smallNearTop = CGRect(x: 0.4, y: 0.05, width: 0.2, height: 0.02)
        XCTAssertTrue(isCutOff(smallNearTop, PackageShape.Contact(top: 0.5)), "over the top, any word near it")
        XCTAssertFalse(isCutOff(smallNearTop, PackageShape.Contact()), "a package inside the photo")
        let smallAtFoot = CGRect(x: 0.4, y: 0.97, width: 0.2, height: 0.025)
        XCTAssertFalse(isCutOff(smallAtFoot, PackageShape.Contact(bottom: 0.8)), "small print at the foot")
        let largeNearFoot = CGRect(x: 0.2, y: 0.87, width: 0.6, height: 0.08)
        XCTAssertTrue(isCutOff(largeNearFoot, PackageShape.Contact(bottom: 0.8)))
        let largeNearLeft = CGRect(x: 0.02, y: 0.6, width: 0.4, height: 0.08)
        XCTAssertTrue(isCutOff(largeNearLeft, PackageShape.Contact(left: 0.3)))
        XCTAssertFalse(isCutOff(largeNearLeft, PackageShape.Contact(right: 0.3)))
    }

    func testTheWindowHoldsTheLargeWordsWhereItCan() {
        let core = CGRect(x: 0, y: 0, width: 1, height: 1)
        let brand = CGRect(x: 0.2, y: 0.2, width: 0.6, height: 0.05)
        let small: [CGRect] = (0..<8).map { (index: Int) -> CGRect in
            let step: CGFloat = CGFloat(index) * 0.04
            let y: CGFloat = 0.6 + step
            return CGRect(x: 0.1, y: y, width: 0.8, height: 0.03)
        }
        let window = PackageFront.window(in: core, around: [brand] + small, keeping: [brand], aspect: 2.5)
        XCTAssertTrue(window.insetBy(dx: -0.001, dy: -0.001).contains(brand), "\(window)")
    }

    func testALargeWordTheCutWouldLoseGivesNoLabel() throws {
        // A brand near the top and a name near the bottom: the label's shape cannot hold both.
        let words = [CGRect(x: 0.2, y: 0.1, width: 0.6, height: 0.08), CGRect(x: 0.2, y: 0.82, width: 0.6, height: 0.08)]
        XCTAssertEqual(rejection(try front(words: words)), .wordsCut)
    }

    func testSmallPrintMayBeCut() throws {
        let words = BagLookFixtures.words + [CGRect(x: 0.2, y: 0.88, width: 0.3, height: 0.015)]
        guard case .label = try front(words: words) else {
            return XCTFail("small print outside the cut must not refuse the label")
        }
    }

    func testWithoutTextOrWhenTheTextRequestFailsThereIsNoLabel() throws {
        XCTAssertEqual(rejection(try front(words: [])), .noText)
        XCTAssertEqual(rejection(try front(words: [BagLookFixtures.words[0]])), .noText)
        XCTAssertEqual(rejection(try front(textFails: true)), .failed)
    }

    func testATinyPackageOrOneThatFillsThePhotoGivesNoLabel() throws {
        XCTAssertEqual(rejection(try front(maskRect: CGRect(x: 0.4, y: 0.4, width: 0.2, height: 0.2))), .size)
        XCTAssertEqual(rejection(try front(maskRect: CGRect(x: 0, y: 0, width: 1, height: 1))), .size)
    }

    func testTooFewPixelsGiveNoLabel() throws {
        XCTAssertEqual(rejection(try front(size: (150, 200))), .resolution)
    }

    func testTheWindowSlidesToTheWordsAndStaysInTheCore() {
        let core = CGRect(x: 0.1, y: 0.1, width: 0.8, height: 0.8)
        let top = PackageFront.window(in: core, around: [CGRect(x: 0.2, y: 0.12, width: 0.6, height: 0.1)], aspect: 1.6)
        XCTAssertEqual(top.minY, core.minY, accuracy: 0.0001)
        XCTAssertEqual(top.width / top.height, 1.6, accuracy: 0.0001)
        let bottom = PackageFront.window(in: core, around: [CGRect(x: 0.2, y: 0.8, width: 0.6, height: 0.1)], aspect: 1.6)
        XCTAssertEqual(bottom.maxY, core.maxY, accuracy: 0.0001)
    }

    func testTheTiltIsTheLengthWeightedMedianOfTheLines() {
        let level = PackageQuad(CGRect(x: 0.1, y: 0.2, width: 0.2, height: 0.05))
        // The right end higher than the left: turned anticlockwise.
        let rising = PackageQuad(
            topLeft: CGPoint(x: 0.1, y: 0.5), topRight: CGPoint(x: 0.9, y: 0.43),
            bottomLeft: CGPoint(x: 0.1, y: 0.57), bottomRight: CGPoint(x: 0.9, y: 0.5)
        )
        XCTAssertEqual(PackageFront.tilt(of: [level, rising], width: 100, height: 100), atan2(7, 80), accuracy: 0.0001)
        XCTAssertEqual(PackageFront.tilt(of: [], width: 100, height: 100), 0)
    }

    func testTheMainAndSecondColoursAreThePackagesAndNotTheTables() throws {
        let image = try XCTUnwrap(BagLookFixtures.image())
        let mask = try XCTUnwrap(BagLookFixtures.mask())

        let palette = PackageColours.palette(of: image, mask: mask)
        let main = try XCTUnwrap(palette.first?.colour)
        XCTAssertLessThan(main.distance(BagLookFixtures.blue), 0.05)
        let accent = try XCTUnwrap(PackageColours.accent(of: palette))
        XCTAssertLessThan(accent.distance(BagLookFixtures.red), 0.08)
        XCTAssertTrue(PackageColours.usesBlackArt(for: main))
    }

    func testTheBagArtTakesThePackagesColourAndKeepsItsOutline() throws {
        let art = try XCTUnwrap(BagLookFixtures.art())
        let tinted = try XCTUnwrap(PackageColours.tinted(art: art, main: BagLookFixtures.red))
        XCTAssertEqual(tinted.width, art.width)
        XCTAssertEqual(tinted.height, art.height)
        let pixels = try XCTUnwrap(PixelImage(tinted, width: 250, height: 340))
        XCTAssertLessThan(pixels.colour(125, 100).0.distance(BagLookFixtures.red), 0.06)
    }

    // MARK: - A record of an older build

    /// A record made before M2-T196 holds the photo-derived background: it still decodes and gives its look; the
    /// background is ignored.
    func testARecordWithTheOldBackgroundStillGivesItsLook() throws {
        var record = try XCTUnwrap(BagLookFixtures.maker(BagLookFixtures.vision()).make(from: try BagLookFixtures.jpeg(), source: "a"))
        record.backdrop = record.bag
        let stored = try JSONEncoder().encode(record)
        let read = try JSONDecoder().decode(BagLookRecord.self, from: stored)
        XCTAssertEqual(read, record)
        XCTAssertNotNil(BagLook(read))
    }

    @MainActor
    func testTheCreamNumbersAreTheCreamColourSet() throws {
        let resolved = Theme.cream.resolve(in: EnvironmentValues())
        XCTAssertEqual(Double(resolved.red), Theme.creamComponents.r, accuracy: 0.005)
        XCTAssertEqual(Double(resolved.green), Theme.creamComponents.g, accuracy: 0.005)
        XCTAssertEqual(Double(resolved.blue), Theme.creamComponents.b, accuracy: 0.005)
    }

    // MARK: - The maker

    func testAGoodPhotoGivesColourAndLabelAndNoPhotoDerivedBackground() throws {
        let record = try XCTUnwrap(BagLookFixtures.maker(BagLookFixtures.vision()).make(from: try BagLookFixtures.jpeg(), source: "a"))
        XCTAssertNotNil(record.bag)
        XCTAssertNotNil(record.label)
        XCTAssertNotNil(record.accent)
        XCTAssertNil(record.backdrop, "the photo-derived background is no longer made (M2-T196)")
        let look = try XCTUnwrap(BagLook(record))
        XCTAssertNotNil(look.label)
    }

    /// M2-T174: the kept bag, made from the real bag art, is far smaller than the PNG it was and keeps its
    /// see-through surroundings.
    func testTheKeptBagIsSmallAndKeepsItsOutline() throws {
        let art = try XCTUnwrap(UIImage(named: "TitleBagKraft", in: Bundle(for: AppBundleToken.self), compatibleWith: nil)?.cgImage)
        let tinted = try XCTUnwrap(PackageColours.tinted(art: art, main: BagLookFixtures.red))
        let heic = try XCTUnwrap(BagLookMaker.encode(tinted, as: .heic))
        let png = try XCTUnwrap(BagLookMaker.encode(tinted, as: .png))
        XCTAssertLessThanOrEqual(heic.count, png.count / 4, "HEIC \(heic.count) bytes, PNG \(png.count)")
        let kept = try XCTUnwrap(BagLookMaker.decode(heic, maxPixelSize: 4000))
        XCTAssertEqual(kept.width, art.width)
        XCTAssertEqual(kept.height, art.height)
        XCTAssertEqual(Self.alpha(of: kept, atX: 0, y: 0), 0, "the corner stays see-through")
        XCTAssertGreaterThan(try XCTUnwrap(Self.alpha(of: kept, atX: kept.width / 2, y: kept.height / 2)), 250, "the bag stays solid")
    }

    func testTheMakerKeepsHEICAndASmallLabel() throws {
        let record = try XCTUnwrap(BagLookFixtures.maker(BagLookFixtures.vision()).make(from: try BagLookFixtures.jpeg(), source: "a"))
        let bag = try XCTUnwrap(record.bag)
        XCTAssertEqual(String(decoding: bag.dropFirst(4).prefix(4), as: UTF8.self), "ftyp", "an ISO media (HEIC) file")
        let label = try XCTUnwrap(record.label.flatMap { BagLookMaker.decode($0, maxPixelSize: 4000) })
        XCTAssertLessThanOrEqual(max(label.width, label.height), BagLookMaker.labelPixelSize)
    }

    /// A record of an earlier build holds the bag as a PNG: it still gives its look.
    func testARecordWithAPNGBagStillGivesItsLook() throws {
        var record = try XCTUnwrap(BagLookFixtures.maker(BagLookFixtures.vision()).make(from: try BagLookFixtures.jpeg(), source: "a"))
        record.bag = BagLookMaker.encode(try XCTUnwrap(BagLookFixtures.art()), as: .png)
        XCTAssertNotNil(BagLook(record)?.bag)
    }

    private static func alpha(of image: CGImage, atX x: Int, y: Int) -> UInt8? {
        var pixel = [UInt8](repeating: 0, count: 4)
        return pixel.withUnsafeMutableBytes { bytes -> UInt8? in
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(data: bytes.baseAddress, width: 1, height: 1, bitsPerComponent: 8,
                                          bytesPerRow: 4, space: space,
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
            context.draw(image, in: CGRect(x: -x, y: y - image.height + 1, width: image.width, height: image.height))
            return bytes[3]
        }
    }

    func testAPhotoWithoutAGoodFrontGivesColoursOnly() throws {
        let record = try XCTUnwrap(BagLookFixtures.maker(BagLookFixtures.vision(words: [])).make(from: try BagLookFixtures.jpeg(), source: "a"))
        XCTAssertNotNil(record.bag)
        XCTAssertNil(record.label)
        XCTAssertNil(record.backdrop)
    }

    /// M7-T152 (owner 2026-12-11): no outline (no mask, or one outside the package's range) gives the fallback look: the
    /// whole picture is the label, on a bag in a colour taken from the picture, marked as a fallback.
    func testAPictureWithoutAnOutlineGivesTheFallbackLook() throws {
        for vision in [
            BagLookFixtures.vision(maskRect: nil),
            BagLookFixtures.vision(maskRect: CGRect(x: 0.45, y: 0.45, width: 0.1, height: 0.1)),
            BagLookFixtures.vision(maskRect: CGRect(x: 0, y: 0, width: 1, height: 1))
        ] {
            let record = try XCTUnwrap(BagLookFixtures.maker(vision).make(from: try BagLookFixtures.whiteBackgroundJpeg(), source: "a"))
            XCTAssertEqual(record.fallback, true)
            XCTAssertNotNil(record.bag)
            let look = try XCTUnwrap(BagLook(record))
            XCTAssertTrue(look.isFallback)
            XCTAssertNotNil(look.label)
            XCTAssertGreaterThan(look.body.b, look.body.r, "the bag takes the package's blue")
        }
    }

    func testADarkSquareWithASmallPackageGivesTheFallbackLookInThePackagesColour() throws {
        let record = try XCTUnwrap(BagLookFixtures.maker(BagLookFixtures.vision(maskRect: nil)).make(from: try BagLookFixtures.darkSquareJpeg(), source: "a"))
        let look = try XCTUnwrap(BagLook(record))
        XCTAssertTrue(look.isFallback)
        XCTAssertGreaterThan(look.body.b, look.body.r, "the dark square is not the bag's colour")
        let label = try XCTUnwrap(look.label)
        XCTAssertEqual(CGFloat(label.width) / CGFloat(label.height), HomeSceneLayout.photoLabelAspect, accuracy: 0.05)
        XCTAssertLessThanOrEqual(max(label.width, label.height), BagLookMaker.labelPixelSize)
    }

    func testAPackageWithAnOutlineIsNotAFallback() throws {
        let record = try XCTUnwrap(BagLookFixtures.maker(BagLookFixtures.vision()).make(from: try BagLookFixtures.jpeg(), source: "a"))
        XCTAssertNil(record.fallback)
        XCTAssertEqual(BagLook(record)?.isFallback, false)
    }

    /// A uniform picture has no package in it: no look at all, and that is kept.
    func testAUniformPictureGivesNoLookAndThatIsKept() throws {
        for vision in [
            BagLookFixtures.vision(maskRect: nil),
            BagLookFixtures.vision(maskRect: CGRect(x: 0, y: 0, width: 1, height: 1))
        ] {
            let record = try XCTUnwrap(BagLookFixtures.maker(vision).make(from: try BagLookFixtures.uniformJpeg(), source: "a"))
            XCTAssertEqual(record, BagLookRecord(source: "a"))
            XCTAssertNil(BagLook(record))
        }
    }

    func testTheFallbackColoursAreThoseAwayFromTheBorder() throws {
        let picture = try XCTUnwrap(BagLookFixtures.image(
            rect: CGRect(x: 0.3, y: 0.3, width: 0.25, height: 0.3),
            background: PackageRGB(r: 0.05, g: 0.05, b: 0.05)
        ))
        let side = PackageColours.sampleSide
        let pixels = try XCTUnwrap(PixelImage(picture, width: side, height: side))
        let border = BagLookMaker.borderColour(of: pixels)
        XCTAssertLessThan(border.luma, 0.1)
        let palette = PackageColours.palette(of: picture) { x, y in
            pixels.colour(x, y).0.distance(border) > BagLookMaker.farDistance
        }
        let main = try XCTUnwrap(palette.first?.colour)
        XCTAssertGreaterThan(main.b, main.r)
    }

    func testTheFallbackWindowHasTheLabelsShapeCoversThePackageAndStaysInThePicture() {
        let wide = CGRect(x: 0.1, y: 0.2, width: 0.8, height: 0.2)
        let window = BagLookMaker.labelWindow(around: wide, aspect: 1.5)
        XCTAssertEqual(window.width / window.height, 1.5, accuracy: 0.0001)
        XCTAssertTrue(window.contains(wide))
        // A package taller than the label's shape, at the top corner: the window is kept in the picture.
        let corner = BagLookMaker.labelWindow(around: CGRect(x: 0, y: 0, width: 0.05, height: 0.3), aspect: 0.5)
        XCTAssertEqual(corner.width / corner.height, 0.5, accuracy: 0.0001)
        XCTAssertTrue(CGRect(x: 0, y: 0, width: 1, height: 1).contains(corner))
        // Wider than the picture allows: the whole height, centred.
        let tall = BagLookMaker.labelWindow(around: CGRect(x: 0, y: 0, width: 1, height: 0.5), aspect: 0.5)
        XCTAssertEqual(tall.height, 1, accuracy: 0.0001)
        XCTAssertEqual(tall.midX, 0.5, accuracy: 0.0001)
    }

    /// M7-T154 (owner 2026-12-11): a failed outline request is no outline: the whole picture is the fallback look, and the
    /// stage says why. It is not "could not run".
    func testAFailedOutlineRequestGivesTheFallbackLook() throws {
        let run = BagLookFixtures.maker(BagLookFixtures.vision(maskFails: true)).run(from: try BagLookFixtures.whiteBackgroundJpeg(), source: "a")
        guard case .visionError? = run.stage else {
            return XCTFail("the stage is the outline error")
        }
        let record = try XCTUnwrap(run.record, "a look, not nil")
        XCTAssertEqual(record.fallback, true)
        XCTAssertNotNil(record.label)
    }

    /// M7-T154: bytes that are no picture are the work that could not run: nothing is made, and the stage is decode.
    func testUnreadableBytesCouldNotRun() {
        let run = BagLookFixtures.maker(BagLookFixtures.vision()).run(from: Data("no picture".utf8), source: "a")
        XCTAssertNil(run.record)
        XCTAssertEqual(run.stage, .decode)
        XCTAssertNil(BagLookFixtures.maker(BagLookFixtures.vision()).make(from: Data("no picture".utf8), source: "a"))
    }

    /// M7-T154 (owner 2026-12-11): a missing bag art is work that could not run (no record); it is not a poor picture.
    func testAMissingBagArtIsWorkThatCouldNotRun() throws {
        let maker = BagLookMaker(vision: BagLookFixtures.vision(), art: { _ in nil }, labelAspect: HomeSceneLayout.photoLabelAspect)
        let run = maker.run(from: try BagLookFixtures.jpeg(), source: "a")
        XCTAssertNil(run.record)
        XCTAssertEqual(run.stage, .art)
    }

    /// M7-T154: a window the picture cannot be cut to is the crop stage, not a missing look.
    func testAWindowThatCannotBeCutIsTheCropStage() throws {
        let image = try XCTUnwrap(BagLookFixtures.art())
        guard case .failure(let stage) = BagLookMaker.cutLabel(of: image, window: .zero, labelAspect: HomeSceneLayout.photoLabelAspect) else {
            return XCTFail("an empty window cannot be cut")
        }
        XCTAssertEqual(stage, .crop)
        guard case .success = BagLookMaker.cutLabel(of: image, window: CGRect(x: 0, y: 0, width: 1, height: 1), labelAspect: HomeSceneLayout.photoLabelAspect) else {
            return XCTFail("the whole picture can be cut")
        }
    }

    // MARK: - On the shelf

    func testTheLabelsStayOnTheBagAndHaveTheShapeTheFrontIsCutTo() {
        let layout = HomeSceneLayout(width: 361, screenHeight: 852)
        let bag = CGRect(x: 0, y: 0, width: layout.bagWidth, height: layout.bagHeight)
        XCTAssertTrue(bag.contains(layout.photoLabelFrame))
        XCTAssertTrue(bag.contains(layout.colourLabelFrame))
        XCTAssertEqual(layout.photoSize.width / layout.photoSize.height, HomeSceneLayout.photoLabelAspect, accuracy: 0.001)
        XCTAssertEqual(layout.photoSize.height + layout.photoStripHeight, layout.photoLabelFrame.height, accuracy: 0.001)
        // The name and score of the plain label stay on the cream, clear of the bands.
        let name = CGRect(origin: layout.labelOrigin, size: layout.labelSize)
        let cream = layout.colourLabelFrame.inset(by: UIEdgeInsets(top: layout.colourBandTop, left: 0, bottom: layout.colourBandBottom, right: 0))
        XCTAssertTrue(cream.insetBy(dx: -0.5, dy: -0.5).contains(name))
        // Two lines of the name fit the strip at every text size, on the small phone too.
        for screen in [layout, HomeSceneLayout(width: 335, screenHeight: 667)] {
            let size = screen.stripNameSize(scaled: 40)
            XCTAssertLessThanOrEqual(size, HomeSceneLayout.stripNameLargestSize)
            let lineHeight: CGFloat = size * HomeSceneLayout.stripNameLineHeightFactor
            let twoLines: CGFloat = 2 * lineHeight
            let room: CGFloat = screen.photoStripHeight + 0.001
            XCTAssertLessThanOrEqual(twoLines, room)
        }
    }

    /// M2-T167: the name on the strip has the strip's full width (it was cut beside the score); the score's plate sits
    /// in the photo's corner and stays well inside it, on the small phone too.
    func testTheNameHasTheStripsFullWidthAndTheScoreFitsTheCornerOfThePhoto() {
        for screen in [HomeSceneLayout(width: 361, screenHeight: 852), HomeSceneLayout(width: 335, screenHeight: 667)] {
            let expected: CGFloat = screen.photoLabelFrame.width - 2 * HomeSceneLayout.stripNameInset
            XCTAssertEqual(screen.stripNameWidth, expected, accuracy: 0.001)
            XCTAssertGreaterThan(screen.stripNameWidth, screen.photoLabelFrame.width * 0.9)
            let plate: CGFloat = HomeSceneLayout.photoScorePlateHeight(scoreSize: 11) + 2 * HomeSceneLayout.photoScoreInset
            XCTAssertLessThan(plate, screen.photoSize.height * 0.3, "the plate covers little of the photo")
        }
    }
}

/// The cache of the looks (M2-T156): made once per photo, kept per bag out of the backup, and gone with the bag, a new
/// photo, a store that closes and the account. It is no part of sync.
@MainActor
final class BagLookLibraryTests: XCTestCase {
    /// A clock a test moves by hand.
    private final class Clock: Sendable {
        private let current: Locked<Date>

        var now: Date {
            get { current.value }
            set { current.value = newValue }
        }

        init(_ now: Date) {
            current = Locked(now)
        }
    }

    private let root = LabelPhotoFixtures.temporaryDirectory()
    private var servers: [AnyObject] = []
    private let masks = Counter()

    private var folders: LabelPhotoFolders {
        LabelPhotoFolders(root: root)
    }

    private var bags: BagLabelPhotoStore {
        folders.bags(for: LabelPhotoFixtures.account)
    }

    private var looks: BagLookStore {
        folders.looks(for: LabelPhotoFixtures.account)
    }

    override func tearDown() async throws {
        servers = []
        try? FileManager.default.removeItem(at: root)
        // No super call: XCTest\'s own async tearDown only reports success (it does nothing else), and calling it
        // from the main actor would send `self` off it, which Swift 6.1 rejects.
    }

    private func makeStore(maskFails: Bool = false, maskRect: CGRect? = BagLookFixtures.package) throws -> AccountStore {
        let store = try AccountStore.inMemory(bagLabelPhotos: bags, bagLooks: looks)
        let counter = masks
        store.packageVision = BagLookFixtures.vision(maskRect: maskRect, maskFails: maskFails, onMask: { counter.add() })
        return store
    }

    private func bagWithOwnPhoto(in store: AccountStore) throws -> StoredShelfEntry {
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        try bags.write(labelPhoto: try BagLookFixtures.jpeg(), for: entry.localID)
        return entry
    }

    private func refresh(_ library: BagLookLibrary, _ entry: UUID, client: APIClient? = nil) async {
        library.refresh([entry], client: client)
        await library.waitUntilIdle()
    }

    private func isKept(_ entry: UUID) -> Bool {
        FileManager.default.fileExists(atPath: looks.url(of: entry).path(percentEncoded: false))
    }

    func testALookIsMadeOnceKeptAndReadAgain() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let operations = try store.outboxOperations().count

        let library = store.bagLookLibrary
        await refresh(library, entry.localID)
        await refresh(library, entry.localID)

        XCTAssertNotNil(library.look(of: entry.localID)?.label)
        XCTAssertEqual(masks.value, 1)
        XCTAssertTrue(isKept(entry.localID))
        XCTAssertTrue(looks.record(of: entry.localID)?.source.hasPrefix("own:") == true)
        let excluded = try looks.directory.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        XCTAssertEqual(excluded, true)
        // Nothing of it is queued to be sent.
        XCTAssertEqual(try store.outboxOperations().count, operations)

        // As at the next start of the app: read from the cache.
        let again = BagLookLibrary(store: store, files: looks, maker: .app(vision: store.packageVision))
        await refresh(again, entry.localID)
        XCTAssertNotNil(again.look(of: entry.localID))
        XCTAssertEqual(masks.value, 1)
    }

    /// M7-T152: a bag whose photo gives no outline wears the fallback look on the shelf, kept as one.
    func testAFallbackLookIsShownOnTheShelfAndKept() async throws {
        let store = try makeStore(maskRect: nil)
        let entry = try bagWithOwnPhoto(in: store)
        let library = store.bagLookLibrary
        await refresh(library, entry.localID)
        let look = try XCTUnwrap(library.look(of: entry.localID))
        XCTAssertTrue(look.isFallback)
        XCTAssertNotNil(look.label)
        XCTAssertEqual(looks.record(of: entry.localID)?.fallback, true)
    }

    func testAnotherPhotoUnderTheSameNameIsWorkedOnAgain() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        await refresh(store.bagLookLibrary, entry.localID)
        let first = try XCTUnwrap(looks.record(of: entry.localID)?.source)

        try bags.write(labelPhoto: try BagLookFixtures.jpeg(colour: BagLookFixtures.red), for: entry.localID)
        await refresh(store.bagLookLibrary, entry.localID)

        XCTAssertEqual(masks.value, 2)
        XCTAssertNotEqual(looks.record(of: entry.localID)?.source, first)
    }

    func testAPhotoWrittenByTheKeeperDropsTheOldPictures() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        await refresh(store.bagLookLibrary, entry.localID)

        await BagLabelPhotoKeeper.keep(try BagLookFixtures.jpeg(colour: BagLookFixtures.red), forShelfEntries: [entry.localID], in: store)

        XCTAssertFalse(isKept(entry.localID))
        XCTAssertNil(store.bagLookLibrary.look(of: entry.localID))
    }

    /// A bag whose own photo file is no picture any more (M7-T154): the store only takes pictures, so the file is
    /// overwritten after it was written.
    private func bagWithBrokenPhoto(in store: AccountStore) throws -> StoredShelfEntry {
        let entry = try bagWithOwnPhoto(in: store)
        try Data("no picture".utf8).write(to: bags.url(of: entry.localID))
        return entry
    }

    func testAPictureThatIsNoPictureKeepsNothingAndTheBagLooksAsAlways() async throws {
        let store = try makeStore()
        // Bytes that are no picture: the work could not run (M7-T154: a failed outline request is the fallback instead).
        let entry = try bagWithBrokenPhoto(in: store)

        await refresh(store.bagLookLibrary, entry.localID)

        XCTAssertNil(store.bagLookLibrary.look(of: entry.localID))
        XCTAssertFalse(isKept(entry.localID))
    }

    /// M7-T154 (owner 2026-12-11, review): a bag whose look could not run is tried again only after the pause, and after
    /// three tries it is given up for the session: a `retryFailed()` (a foreground) does not start the maker again.
    func testAMakeThatCannotRunIsTriedAgainOnlyAfterThePauseAndStopsAfterThree() async throws {
        let store = try makeStore()
        let entry = try bagWithBrokenPhoto(in: store)
        let clock = LibraryClock()
        let library = BagLookLibrary(
            store: store,
            files: looks,
            maker: .app(vision: store.packageVision),
            now: { clock.now }
        )
        let pause = BagLookLibrary.loadRetryPause + 1
        // The maker's runs that could not run, of the bag's one picture.
        func tries() -> Int { library.couldNotRunCount.values.reduce(0, +) }

        await refresh(library, entry.localID)
        XCTAssertEqual(tries(), 1)
        await refresh(library, entry.localID)
        XCTAssertEqual(tries(), 1, "held back by the pause")

        clock.now = clock.now.addingTimeInterval(pause)
        await refresh(library, entry.localID)
        XCTAssertEqual(tries(), 2, "tried again after the pause")

        library.retryFailed()
        clock.now = clock.now.addingTimeInterval(pause)
        await refresh(library, entry.localID)
        XCTAssertEqual(tries(), 3, "the retry between does not reset the count")
        XCTAssertNil(library.look(of: entry.localID), "the stock bag")

        // Given up for the session: no further maker run, after a retry, after the pause, or without either.
        library.retryFailed()
        clock.now = clock.now.addingTimeInterval(pause)
        await refresh(library, entry.localID)
        await refresh(library, entry.localID)
        XCTAssertEqual(tries(), 3, "given up: the maker does not run again")
        XCTAssertNil(library.look(of: entry.localID))
    }

    func testRemovingTheBagRemovesItsPictures() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let id = entry.localID
        await refresh(store.bagLookLibrary, id)
        XCTAssertTrue(isKept(id))

        try store.markDeleted(entry)
        XCTAssertFalse(isKept(id))

        await refresh(store.bagLookLibrary, id)
        XCTAssertNil(store.bagLookLibrary.look(of: id))
        XCTAssertFalse(isKept(id))
    }

    func testTheSweepDeletesThePicturesOfBagsThatAreGone() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        await refresh(store.bagLookLibrary, entry.localID)
        let gone = UUID()
        looks.write(BagLookRecord(source: "own:gone"), for: gone)

        store.sweepBagLabelPhotos()

        XCTAssertTrue(isKept(entry.localID))
        XCTAssertFalse(isKept(gone))
    }

    func testAClosedStoreMakesAndKeepsNothing() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let library = store.bagLookLibrary

        library.refresh([entry.localID], client: nil)
        library.stop()
        await library.waitUntilIdle()
        await refresh(library, entry.localID)

        XCTAssertNil(library.look(of: entry.localID))
        XCTAssertFalse(isKept(entry.localID))
    }

    func testABagWithoutAnOwnPhotoUsesTheCataloguePictureOnce() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let picture = try BagLookFixtures.jpeg()
        let requests = Counter()
        let server = try StubServer { _ in
            requests.add()
            return StubResponse(status: 200, body: picture)
        }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)

        await refresh(store.bagLookLibrary, entry.localID, client: client)
        await refresh(store.bagLookLibrary, entry.localID, client: client)

        XCTAssertNotNil(store.bagLookLibrary.look(of: entry.localID))
        XCTAssertTrue(looks.record(of: entry.localID)?.source.hasPrefix("catalogue:") == true)
        XCTAssertEqual(requests.value, 1)
    }

    // MARK: - A bag added from a roaster's list (M14-T52)

    // MARK: - M7-T161: the whole picture on a shelf bag of a catalogue coffee

    private nonisolated static let freshPictureID = "01JD0000000000000000000PC2"

    private func holdPickedCoffee(in store: AccountStore, imageID: String?) {
        store.catalogueSession.hold(API.CatalogueCoffeeDetail(
            catalogueCoffeeId: Self.pickedCoffeeID,
            name: "Picked Lot",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(),
            imageId: imageID,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        ))
    }

    private func pictureClient(_ server: StubServer) -> APIClient {
        APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
    }

    /// A fallback look (no package outline, M7-T152) has no front to show on the shelf: the stock bag carries the whole
    /// picture, in memory only, as a "New today" card does. Owner's build 111 case: the shelf bag showed no picture.
    func testAFallbackLookOnTheShelfDrawsTheWholePictureOnTheStockBag() async throws {
        let store = try makeStore(maskRect: nil)
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store, imageID: Self.pickedPictureID)
        let picture = try BagLookFixtures.darkSquareJpeg()
        let paths = RequestLog()
        let server = try StubServer { request in
            paths.add(request.path)
            if request.path.hasSuffix("/catalogue_pictures/\(Self.pickedPictureID)") {
                return StubResponse(status: 200, body: picture)
            }
            return StubResponse(status: 404)
        }
        servers.append(server)
        let library = store.bagLookLibrary

        await refresh(library, entry.localID, client: pictureClient(server))

        XCTAssertNil(library.look(of: entry.localID), "the fallback look is not drawn on the shelf bag")
        XCTAssertNotNil(library.photo(of: entry.localID), "the whole picture is on the stock bag")
        XCTAssertNil(looks.record(of: entry.localID), "nothing is written to the device")
        XCTAssertFalse(isKept(entry.localID))
    }

    /// A poor look (no look at all, the picture gives only colours) still shows the picture on the stock bag.
    func testAPoorLookOnTheShelfStillShowsThePicture() async throws {
        let store = try makeStore(maskFails: true)
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store, imageID: Self.pickedPictureID)
        let picture = try BagLookFixtures.uniformJpeg()
        let server = try StubServer { request in
            if request.path.hasSuffix("/catalogue_pictures/\(Self.pickedPictureID)") {
                return StubResponse(status: 200, body: picture)
            }
            return StubResponse(status: 404)
        }
        servers.append(server)
        let library = store.bagLookLibrary

        await refresh(library, entry.localID, client: pictureClient(server))
        await refresh(library, entry.localID, client: pictureClient(server))

        XCTAssertNil(library.look(of: entry.localID), "the stock bag")
        XCTAssertNotNil(library.photo(of: entry.localID), "with the whole picture")
    }

    /// A good look keeps its own front: no whole picture is held for it.
    func testAGoodLookOnTheShelfKeepsItsFrontAndNoWholePicture() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store, imageID: Self.pickedPictureID)
        let picture = try BagLookFixtures.jpeg()
        let server = try StubServer { request in
            if request.path.hasSuffix("/catalogue_pictures/\(Self.pickedPictureID)") {
                return StubResponse(status: 200, body: picture)
            }
            return StubResponse(status: 404)
        }
        servers.append(server)
        let library = store.bagLookLibrary

        await refresh(library, entry.localID, client: pictureClient(server))

        XCTAssertNotNil(library.look(of: entry.localID)?.label, "the package's front")
        XCTAssertNil(library.photo(of: entry.localID))
    }

    /// The page made the whole picture for this picture (a poor look): the shelf bag takes it over with no read.
    func testAShelfBagTakesOverTheWholePictureThePageMadeWithoutReadingItAgain() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store, imageID: Self.pickedPictureID)
        let pageLooks = store.catalogueSession.cardLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision(maskFails: true)))
        await pageLooks.load(Self.pickedPictureID, read: { _ in try? BagLookFixtures.uniformJpeg() })
        pageLooks.flushPending()
        XCTAssertNotNil(pageLooks.madePhoto(imageID: Self.pickedPictureID), "the page has the whole picture")

        let paths = RequestLog()
        let server = try StubServer { request in
            paths.add(request.path)
            return StubResponse(status: 404)
        }
        servers.append(server)
        let library = store.bagLookLibrary

        await refresh(library, entry.localID, client: pictureClient(server))

        XCTAssertNotNil(library.photo(of: entry.localID), "the bag shows the page's whole picture")
        XCTAssertTrue(paths.values.allSatisfy { !$0.contains("/catalogue_pictures/") }, "the picture is not read again")
    }

    /// A 404 for the held picture id: the coffee is read once more for a fresh id, and that picture is asked once more.
    func testA404ForThePictureReadsTheCoffeeOnceAndRetriesThePictureOnce() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store, imageID: Self.pickedPictureID)
        let picture = try BagLookFixtures.jpeg()
        let coffeeReads = Counter()
        let pictureReads = RequestLog()
        let freshDetail = try coffeeDetail(imageID: Self.freshPictureID)
        let server = try StubServer { request in
            if request.path.hasSuffix("/catalogue_coffees/\(Self.pickedCoffeeID)") {
                coffeeReads.add()
                return StubResponse(status: 200, body: freshDetail)
            }
            if request.path.hasSuffix("/catalogue_pictures/\(Self.pickedPictureID)") {
                pictureReads.add(request.path)
                return StubResponse(status: 404)
            }
            if request.path.hasSuffix("/catalogue_pictures/\(Self.freshPictureID)") {
                pictureReads.add(request.path)
                return StubResponse(status: 200, body: picture)
            }
            return StubResponse(status: 404)
        }
        servers.append(server)
        let library = store.bagLookLibrary

        await refresh(library, entry.localID, client: pictureClient(server))
        await refresh(library, entry.localID, client: pictureClient(server))

        XCTAssertEqual(coffeeReads.value, 1, "the coffee is read once more")
        XCTAssertEqual(pictureReads.values.filter { $0.hasSuffix(Self.pickedPictureID) }.count, 1, "the old id is asked once")
        XCTAssertEqual(pictureReads.values.filter { $0.hasSuffix(Self.freshPictureID) }.count, 1, "the fresh id is asked once")
        XCTAssertNotNil(library.look(of: entry.localID)?.label, "the bag wears the package of the fresh picture")
    }

    /// Still 404 after the fresh read: the stock bag, and no loop: the coffee is not read again in this session.
    func testAPictureThatIsStillNotFoundAfterTheRereadShowsTheStockBagWithoutALoop() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store, imageID: Self.pickedPictureID)
        let coffeeReads = Counter()
        let pictureReads = RequestLog()
        let freshDetail = try coffeeDetail(imageID: Self.freshPictureID)
        let server = try StubServer { request in
            if request.path.hasSuffix("/catalogue_coffees/\(Self.pickedCoffeeID)") {
                coffeeReads.add()
                return StubResponse(status: 200, body: freshDetail)
            }
            pictureReads.add(request.path)
            return StubResponse(status: 404)
        }
        servers.append(server)
        let library = store.bagLookLibrary

        await refresh(library, entry.localID, client: pictureClient(server))
        library.retryFailed()
        await refresh(library, entry.localID, client: pictureClient(server))
        library.retryFailed()
        await refresh(library, entry.localID, client: pictureClient(server))

        XCTAssertNil(library.look(of: entry.localID), "the stock bag")
        XCTAssertNil(library.photo(of: entry.localID))
        XCTAssertEqual(coffeeReads.value, 1, "the coffee is read once in this session")
        XCTAssertEqual(pictureReads.values.count, 2, "each id is asked once, and the known 404 is not asked again")
    }

    /// A refusal of the re-read (no access any more) is treated like a refused first read: the session does not ask again.
    func testARefusedRereadIsNotAskedAgainInThisSession() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        holdPickedCoffee(in: store, imageID: Self.pickedPictureID)
        let coffeeReads = Counter()
        let pictureReads = RequestLog()
        let server = try StubServer { request in
            if request.path.hasSuffix("/catalogue_coffees/\(Self.pickedCoffeeID)") {
                coffeeReads.add()
                return StubResponse(status: 403)
            }
            pictureReads.add(request.path)
            return StubResponse(status: 404)
        }
        servers.append(server)
        let library = store.bagLookLibrary

        await refresh(library, entry.localID, client: pictureClient(server))
        await refresh(library, entry.localID, client: pictureClient(server))

        XCTAssertNil(library.look(of: entry.localID), "the stock bag")
        XCTAssertEqual(coffeeReads.value, 1, "the re-read is asked once")
        XCTAssertEqual(pictureReads.values.count, 1, "the picture is asked once")
    }

    private nonisolated static let pickedCoffeeID = "01JD0000000000000000000CF1"
    private nonisolated static let pickedPictureID = "01JD0000000000000000000PC1"

    /// A synced bag of a CoffeeDB coffee as the roaster's list adds it (M7-T27): the bean keeps the coffee's id, name and
    /// credit link, and no picture of any kind.
    private func bagOfCatalogueCoffee(in store: AccountStore) throws -> StoredShelfEntry {
        var api = try StoreFixtures.bean()
        api.barcode = nil
        api.openFoodFacts = nil
        api.openFoodFactsMatch = false
        api.catalogueCoffee = API.BeanCatalogueCoffee(
            catalogueCoffeeId: Self.pickedCoffeeID,
            name: "Picked Lot",
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        )
        var bean = StoredBean(api)
        try store.addBean(&bean, syncState: .synced)
        var entry = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: StoreFixtures.shelfEntryID)
        try store.addShelfEntry(&entry, bean: bean, syncState: .synced)
        return entry
    }

    private func coffeeDetail(imageID: String?) throws -> Data {
        try JSONEncoder().encode(API.CatalogueCoffeeDetail(
            catalogueCoffeeId: Self.pickedCoffeeID,
            name: "Picked Lot",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(),
            imageId: imageID,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        ))
    }

    /// The owner's finding of 2026-12-10: "When adding a specialty roaster to the shelf, the label graphic is not added."
    /// Cause: the look was made only from an own photo or an Open Food Facts picture; a bag of a CoffeeDB coffee has
    /// neither, so it kept the stock bag although its card and page wore the coffee's package. Now its look is made from
    /// the coffee's picture, read through our API, and held in memory only: nothing is written to the look cache.
    func testABagAddedFromARoastersListWearsItsCoffeesPictureInMemoryOnly() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        XCTAssertTrue(BagPackagePhotoSource.candidates(ofShelfEntry: entry.localID, in: store).isEmpty, "no own or Open Food Facts picture")
        let picture = try BagLookFixtures.jpeg()
        let detail = try coffeeDetail(imageID: Self.pickedPictureID)
        let paths = RequestLog()
        let server = try StubServer { request in
            paths.add(request.path)
            if request.path.hasSuffix("/catalogue_coffees/\(Self.pickedCoffeeID)") {
                return StubResponse(status: 200, body: detail)
            }
            if request.path.hasSuffix("/catalogue_pictures/\(Self.pickedPictureID)") {
                return StubResponse(status: 200, body: picture)
            }
            return StubResponse(status: 404)
        }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let operations = try store.outboxOperations().count
        let library = store.bagLookLibrary

        await refresh(library, entry.localID, client: client)
        await refresh(library, entry.localID, client: client)

        XCTAssertNotNil(library.look(of: entry.localID), "the bag wears its coffee's package")
        XCTAssertFalse(isKept(entry.localID), "nothing of a CoffeeDB picture is written to the device")
        XCTAssertNil(looks.record(of: entry.localID))
        XCTAssertEqual(paths.values.filter { $0.contains("/catalogue_coffees/") }.count, 1, "the coffee is read once")
        XCTAssertEqual(paths.values.filter { $0.contains("/catalogue_pictures/") }.count, 1, "the picture is read once")
        XCTAssertEqual(try store.outboxOperations().count, operations, "nothing is queued to be sent")
        XCTAssertNil(try store.shelfEntry(localID: entry.localID)?.bean?.openFoodFactsImageID, "the store keeps no picture id")

        // A new start (a new library, the session's answers still held) makes it again from memory, with no request.
        let again = BagLookLibrary(store: store, files: looks, maker: .app(vision: store.packageVision))
        await refresh(again, entry.localID, client: client)
        XCTAssertNotNil(again.look(of: entry.localID))
        XCTAssertEqual(paths.values.count, 2, "the coffee and its picture are held for the session")
    }

    /// The owner's finding of 2026-12-11 (build 110): the coffee page showed its bag with the package's label, and the
    /// shelf bag added from that page showed the stock bag with only its text. Cause: the page made its look from the
    /// coffee's picture and kept it; the shelf made a second look of its own, through a second read of the picture from
    /// the server. A failed second read (the server keeps a picture copy for 24 hours, a daily cap pauses reads) kept the
    /// stock bag for the session. Now the bag takes the look the page made for that picture, and reads nothing.
    func testABagAddedFromACoffeePageWearsThePackageThePageShowedWithoutReadingThePictureAgain() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        let picture = try BagLookFixtures.jpeg()
        // The page: the coffee is held, and the bag's picture was read and made into a look for the page.
        store.catalogueSession.hold(API.CatalogueCoffeeDetail(
            catalogueCoffeeId: Self.pickedCoffeeID,
            name: "Picked Lot",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(),
            imageId: Self.pickedPictureID,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        ))
        let pageLooks = store.catalogueSession.cardLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision()))
        await pageLooks.load(Self.pickedPictureID, read: { _ in picture })
        pageLooks.flushPending()
        XCTAssertNotNil(pageLooks.madeLook(imageID: Self.pickedPictureID), "the page has its package look")

        // The shelf's own read of the picture fails: the server no longer holds that copy.
        let paths = RequestLog()
        let server = try StubServer { request in
            paths.add(request.path)
            return StubResponse(status: 404)
        }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let library = store.bagLookLibrary

        await refresh(library, entry.localID, client: client)

        XCTAssertNotNil(library.look(of: entry.localID), "the bag wears the package the page showed")
        XCTAssertNotNil(library.look(of: entry.localID)?.label, "with the photo label, as on the page")
        XCTAssertTrue(paths.values.allSatisfy { !$0.contains("/catalogue_pictures/") }, "the picture is not read again")
        XCTAssertNil(looks.record(of: entry.localID), "nothing is written to the device")
        XCTAssertFalse(isKept(entry.localID))
    }

    /// M14-T64 (the ghost that stayed): a view that reads a bag while its change waits in the batch is told when the change
    /// is published. Before the fix the read returned the waiting change and registered no dependency, so the flush redrew
    /// nothing and the bag stayed the silhouette it was first drawn as.
    func testAViewThatReadsABagWhileItsChangeWaitsIsToldWhenItIsPublished() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let library = store.bagLookLibrary
        library.refresh([entry.localID], client: nil)
        XCTAssertTrue(library.isMaking(entry.localID), "the bag's change waits in the batch")

        let told = ObservationFlag()
        withObservationTracking {
            _ = library.look(of: entry.localID)
            _ = library.photo(of: entry.localID)
            _ = library.popIn(of: entry.localID)
        } onChange: {
            told.set()
        }
        await library.waitUntilIdle()

        XCTAssertTrue(told.isSet, "the publish of the look reaches the view that drew the bag")
        XCTAssertNotNil(library.look(of: entry.localID))
        XCTAssertFalse(library.isMaking(entry.localID))
    }

    /// M14-T64: a bag whose picture the coffee page made a look for in this session is finished in its first frame: no
    /// ghost, no look made for it and no read of the picture.
    func testABagOfAPictureThePageMadeIsFinishedAtOnceWithNoGhost() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        let picture = try BagLookFixtures.jpeg()
        store.catalogueSession.hold(API.CatalogueCoffeeDetail(
            catalogueCoffeeId: Self.pickedCoffeeID,
            name: "Picked Lot",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(),
            imageId: Self.pickedPictureID,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        ))
        let pageLooks = store.catalogueSession.cardLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision()))
        await pageLooks.load(Self.pickedPictureID, read: { _ in picture })
        pageLooks.flushPending()
        XCTAssertNotNil(pageLooks.madeLook(imageID: Self.pickedPictureID))

        let library = store.bagLookLibrary
        library.refresh([entry.localID], client: nil)

        XCTAssertFalse(library.isMaking(entry.localID), "finished at once: no silhouette in the first frame")
        XCTAssertNotNil(library.look(of: entry.localID))
        XCTAssertEqual(library.popIn(of: entry.localID).key, "picture:\(Self.pickedPictureID)", "the page's key, so no second reveal")
        await library.waitUntilIdle()
        XCTAssertNotNil(library.look(of: entry.localID))
        XCTAssertFalse(library.isMaking(entry.localID))
    }

    /// A poor look on the page is not taken over: the bag makes its own look from the picture, as before.
    func testAPoorLookOnThePageIsNotTakenOverByTheShelfBag() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        store.catalogueSession.hold(API.CatalogueCoffeeDetail(
            catalogueCoffeeId: Self.pickedCoffeeID,
            name: "Picked Lot",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(),
            imageId: Self.pickedPictureID,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        ))
        // A picture whose package outline fails: the page's look is the fallback, which counts as poor.
        let pageLooks = store.catalogueSession.cardLooks(maker: BagLookFixtures.maker(BagLookFixtures.vision(maskFails: true)))
        let white = try BagLookFixtures.whiteBackgroundJpeg()
        await pageLooks.load(Self.pickedPictureID, read: { _ in white })
        pageLooks.flushPending()
        XCTAssertNil(pageLooks.madeLook(imageID: Self.pickedPictureID), "a poor look is not carried over")

        let paths = RequestLog()
        let server = try StubServer { request in
            paths.add(request.path)
            return StubResponse(status: 404)
        }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        await refresh(store.bagLookLibrary, entry.localID, client: client)

        XCTAssertTrue(paths.values.contains { $0.contains("/catalogue_pictures/") }, "the shelf makes its own look from the picture")
        XCTAssertNil(store.bagLookLibrary.look(of: entry.localID), "and it has none, as before")
    }

    /// The coffee answered by the session (the page it was added from) is not read again; a coffee without a picture
    /// keeps the stock bag; a refused read (no access) is not asked again in this session; an own photo wins.
    func testACatalogueCoffeeBagWithoutAPictureOrAccessKeepsTheStockBagAndAnOwnPhotoWins() async throws {
        let store = try makeStore()
        let entry = try bagOfCatalogueCoffee(in: store)
        let requests = Counter()
        let server = try StubServer { _ in
            requests.add()
            return StubResponse(status: 403)
        }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let library = store.bagLookLibrary

        await refresh(library, entry.localID, client: client)
        await refresh(library, entry.localID, client: client)
        XCTAssertNil(library.look(of: entry.localID), "no access: the stock bag")
        XCTAssertEqual(requests.value, 1, "a refusal is not asked again in this session")

        // The session holds the coffee without a picture (the page read it): no request, the stock bag.
        let other = try makeStore()
        let plain = try bagOfCatalogueCoffee(in: other)
        other.catalogueSession.hold(try JSONDecoder().decode(API.CatalogueCoffeeDetail.self, from: try coffeeDetail(imageID: nil)))
        await refresh(other.bagLookLibrary, plain.localID, client: client)
        XCTAssertNil(other.bagLookLibrary.look(of: plain.localID))
        XCTAssertEqual(requests.value, 1, "the held answer is used")

        // An own photo of the bag wins, and its look is kept as always.
        try bags.write(labelPhoto: try BagLookFixtures.jpeg(), for: entry.localID)
        library.photoChanged(of: entry.localID)
        await refresh(library, entry.localID, client: client)
        XCTAssertNotNil(library.look(of: entry.localID))
        XCTAssertTrue(looks.record(of: entry.localID)?.source.hasPrefix("own:") == true)
    }

    func testACataloguePictureThatFailsIsAskedAgainOnlyAfterARetry() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let picture = try BagLookFixtures.jpeg()
        let requests = Counter()
        let server = try StubServer { _ in
            requests.add()
            return requests.value == 1 ? StubResponse(status: 404, body: Data()) : StubResponse(status: 200, body: picture)
        }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let library = store.bagLookLibrary

        // Without a client nothing is asked and nothing counts as failed.
        await refresh(library, entry.localID)
        XCTAssertEqual(requests.value, 0)

        await refresh(library, entry.localID, client: client)
        // As on later saves and when the shelf appears again.
        await refresh(library, entry.localID, client: client)
        await refresh(library, entry.localID, client: client)
        XCTAssertEqual(requests.value, 1)
        XCTAssertNil(library.look(of: entry.localID))
        XCTAssertFalse(isKept(entry.localID))

        // Back in the foreground, online again.
        library.retryFailed()
        await refresh(library, entry.localID, client: client)
        XCTAssertEqual(requests.value, 2)
        XCTAssertNotNil(library.look(of: entry.localID))
        XCTAssertTrue(isKept(entry.localID))
    }

    /// M7-T108: the pictures may be switched off on the server and come on while the app stays open. A picture that
    /// did not load is asked again by a refresh once the pause is over, with no return to the foreground.
    func testACataloguePictureThatFailedIsAskedAgainWhenThePauseIsOver() async throws {
        let store = try makeStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let picture = try BagLookFixtures.jpeg()
        let requests = Counter()
        let server = try StubServer { _ in
            requests.add()
            return requests.value == 1 ? StubResponse(status: 503, body: Data()) : StubResponse(status: 200, body: picture)
        }
        servers.append(server)
        let client = APIClient(baseURL: server.baseURL, tokenProvider: FakeTokenProvider(), session: server.makeSession(), imageCache: nil)
        let clock = Clock(Date(timeIntervalSince1970: 1_796_000_000))
        let library = BagLookLibrary(store: store, files: looks, maker: BagLookFixtures.maker(store.packageVision), now: { clock.now })

        await refresh(library, entry.localID, client: client)
        XCTAssertEqual(requests.value, 1)
        XCTAssertNil(library.look(of: entry.localID))

        // Within the pause no refresh asks again.
        clock.now = clock.now.addingTimeInterval(BagLookLibrary.loadRetryPause - 1)
        await refresh(library, entry.localID, client: client)
        XCTAssertEqual(requests.value, 1)

        // The pause is over and the pictures are on: the look is made.
        clock.now = clock.now.addingTimeInterval(2)
        await refresh(library, entry.localID, client: client)
        XCTAssertEqual(requests.value, 2)
        XCTAssertNotNil(library.look(of: entry.localID))
        XCTAssertTrue(isKept(entry.localID))

        // And it is not asked again once it is there.
        clock.now = clock.now.addingTimeInterval(10 * BagLookLibrary.loadRetryPause)
        await refresh(library, entry.localID, client: client)
        XCTAssertEqual(requests.value, 2)
    }

    /// Starts making the look of `entry`, runs `meanwhile` while the picture work is held at its first request, then
    /// lets it finish.
    private func whileMaking(_ entry: UUID, in store: AccountStore, _ meanwhile: () async throws -> Void) async throws {
        let started = expectation(description: "the picture work runs")
        let gate = DispatchSemaphore(value: 0)
        let counter = masks
        store.packageVision = BagLookFixtures.vision(onMask: {
            counter.add()
            if counter.value == 1 {
                started.fulfill()
                _ = gate.wait(timeout: .now() + 10)
            }
        })
        store.bagLookLibrary.refresh([entry], client: nil)
        await fulfillment(of: [started], timeout: 10)
        try await meanwhile()
        gate.signal()
        await store.bagLookLibrary.waitUntilIdle()
    }

    func testAPhotoReplacedWhileItsLookIsMadeDoesNotGetTheOldLook() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let id = entry.localID

        try await whileMaking(id, in: store) {
            try bags.write(labelPhoto: try BagLookFixtures.jpeg(colour: BagLookFixtures.red), for: id)
        }

        XCTAssertNil(store.bagLookLibrary.look(of: id))
        XCTAssertFalse(isKept(id))
        await refresh(store.bagLookLibrary, id)
        XCTAssertEqual(masks.value, 2)
        XCTAssertTrue(isKept(id))
    }

    func testRemovingTheBagWhileItsLookIsMadeWritesNothing() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let id = entry.localID

        try await whileMaking(id, in: store) {
            try store.markDeleted(entry)
        }

        XCTAssertNil(store.bagLookLibrary.look(of: id))
        XCTAssertFalse(isKept(id))
    }

    func testClosingTheStoreWhileALookIsMadeWritesNothing() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let id = entry.localID

        try await whileMaking(id, in: store) {
            store.bagLookLibrary.stop()
        }

        XCTAssertNil(store.bagLookLibrary.look(of: id))
        XCTAssertFalse(isKept(id))
    }

    /// Closing the store while a look is made hands the round to the sync host, which counts it as the
    /// closed store's work until it ended, so account deletion removes no file while it runs.
    func testClosingTheStoreWhileALookIsMadeLetsTheHostWaitForTheRound() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let server = try FakeSyncServer()
        let host = SyncHost(
            makeStore: { _ in store },
            makeEngine: { _, store in SyncEngine(store: store, client: server.client(), sleep: { _ in }) },
            labelPhotos: folders,
            brewPhotos: nil
        )
        host.switchTo(LabelPhotoFixtures.account)
        var round: Bool?

        try await whileMaking(entry.localID, in: store) {
            host.switchTo(nil)
            XCTAssertTrue(host.closedStoreWorkRuns, "the round still runs")
            round = await host.waitUntilClosedStoresEnded(timeout: 0.2)
        }

        XCTAssertEqual(round, false, "not ended while the picture work is held")
        let ended = await host.waitUntilClosedStoresEnded(timeout: 10)
        XCTAssertTrue(ended)
        XCTAssertFalse(host.closedStoreWorkRuns)
        XCTAssertFalse(isKept(entry.localID), "the closed store keeps nothing")
    }

    func testStoppingTheLibraryReturnsTheRoundInProgressAndNoneWhenIdle() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        var running: Task<Void, Never>?

        try await whileMaking(entry.localID, in: store) {
            running = store.bagLookLibrary.stop()
        }

        let round = try XCTUnwrap(running, "the round in progress")
        await round.value
        XCTAssertNil(store.bagLookLibrary.stop(), "no round once it ended")
    }

    func testPuttingTheBagOnAnotherCoffeeDropsItsLook() async throws {
        let store = try makeStore()
        let entry = try bagWithOwnPhoto(in: store)
        let id = entry.localID
        await refresh(store.bagLookLibrary, id)
        XCTAssertNotNil(store.bagLookLibrary.look(of: id))
        // Another coffee, without a picture of its own.
        var values = try StoreFixtures.bean()
        values.beanId = "01JD00000000000000000BEAN2"
        values.barcode = nil
        values.openFoodFactsMatch = false
        values.openFoodFacts = nil
        var other = StoredBean(values)
        try store.addBean(&other, syncState: .synced)

        XCTAssertTrue(try store.changeCoffee(of: entry, to: other))
        XCTAssertFalse(isKept(id))

        await refresh(store.bagLookLibrary, id)
        XCTAssertNil(store.bagLookLibrary.look(of: id))
        XCTAssertFalse(isKept(id))
    }

    func testASignOutKeepsThePicturesAndAccountDeletionAndRemovingOtherAccountsDeleteThem() throws {
        let mine = LabelPhotoFixtures.account
        let theirs = LabelPhotoFixtures.otherAccount
        let entry = UUID()
        let record = BagLookRecord(source: "own:a")
        folders.looks(for: mine).write(record, for: entry)
        folders.looks(for: theirs).write(record, for: entry)

        folders.close(mine, keepingQueued: [])
        folders.signedIn(as: theirs)
        XCTAssertEqual(folders.looks(for: mine).record(of: entry), record)

        folders.removeFolders(exceptOf: theirs)
        XCTAssertNil(folders.looks(for: mine).record(of: entry))
        XCTAssertNotNil(folders.looks(for: theirs).record(of: entry))

        let local = AccountLocalData(
            storesDirectory: root.appending(path: "Stores", directoryHint: .isDirectory),
            labelPhotos: folders,
            brewPhotos: BrewPhotoFolders(root: root.appending(path: "BrewPhotos", directoryHint: .isDirectory)),
            catalogueImages: nil,
            forgetEntitlement: {}
        )
        try local.remove(theirs)
        XCTAssertNil(folders.looks(for: theirs).record(of: entry))
    }

    func testAResultOfAnOlderVersionIsNotUsed() {
        let entry = UUID()
        var record = BagLookRecord(source: "own:a")
        record.version = BagLookRecord.currentVersion - 1
        looks.write(record, for: entry)
        XCTAssertNil(looks.record(of: entry))
    }
}
