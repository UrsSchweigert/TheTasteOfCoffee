import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import os

/// The pictures made from one photo of a package (M2-T156), as the cache keeps them. All empty: the photo gives no
/// look, so the bag looks as without one (kept too, so the photo is not worked on again).
struct BagLookRecord: Codable, Equatable, Sendable {
    /// Raised when the picture work changes, so older results are made again. 2: the fallback look (M7-T152).
    static let currentVersion = 2

    var version: Int
    /// Which photo the pictures were made from (`BagLookSource.key`).
    var source: String
    /// The shelf bag in the package's colour, at the bag art's size: HEIC with its see-through edge (M2-T174; PNG in
    /// records of earlier builds, which stay readable).
    var bag: Data?
    /// The package's front for the bag's label (JPEG); nil for colour only.
    var label: Data?
    /// The second colour, for the plain label of a bag without a photo label.
    var accent: PackageRGB?
    /// The photo-derived background of the bag screen (PNG), made until M2-T196. No longer made or read: the bag
    /// screen's backdrop is the bag graphic itself since M2-T177. The field stays so that records of older builds
    /// still decode; a new record leaves it nil.
    var backdrop: Data?
    /// True for the fallback look (M7-T152): no package outline was found, so the whole picture is the label on a bag
    /// in its colour. Drawn like any look, but counted as a poor one by the Highlight. Nil (not false) for other looks.
    var fallback: Bool?

    init(source: String, bag: Data? = nil, label: Data? = nil, accent: PackageRGB? = nil, backdrop: Data? = nil, fallback: Bool? = nil) {
        version = BagLookRecord.currentVersion
        self.source = source
        self.bag = bag
        self.label = label
        self.accent = accent
        self.backdrop = backdrop
        self.fallback = fallback
    }
}

/// A stage of the bag-look work where something went wrong.
enum BagLookStage: Error, Equatable, Sendable {
    /// The picture's bytes do not decode: the work could not run.
    case decode
    /// The package outline request threw: the picture gets the fallback look, with its error code.
    case visionError(code: Int)
    /// The bag art is missing: the work could not run.
    case art
    /// A bitmap of the picture or of the bag (tinted or encoded) could not be made: the picture gets the empty (poor) look.
    case pixels
    /// The whole picture could not be cut to the label: the picture gets the empty (poor) look.
    case crop
}

/// What one run of `BagLookMaker` gave: the record, nil when the work could not run, and the stage that went wrong on the
/// way, if any. A fallback after a failed outline request has a record and a stage.
struct BagLookRun: Sendable {
    let record: BagLookRecord?
    let stage: BagLookStage?
}

/// Makes a `BagLookRecord` from a photo. Pure but for the system requests behind `PackageVision`; call it off the
/// main actor.
struct BagLookMaker: Sendable {
    /// The longest side the photo is worked on at.
    static let workingPixelSize = 1024
    /// The label is kept at most this large on its longest side (M2-T174): more than a bag shows on a phone.
    static let labelPixelSize = 720
    /// The lossy quality of the kept pictures (M2-T174).
    static let quality = 0.8
    /// A package smaller or larger than this share of the photo gives no look at all: the mask is not to be trusted.
    static let packageAreaRange = 0.08...0.95
    /// A cell of the picture (`PackageColours.sampleSide` square) is part of the package in the fallback when it is
    /// more than this far from the picture's border colour (`PackageRGB.distance`, 0 to 1).
    static let farDistance = 0.12
    /// The fallback needs at least this share of cells away from the border colour; a uniform picture gives no look.
    static let farShare = 0.02

    /// How many times the work may fail to run for one picture before it is left alone for the session.
    static let couldNotRunLimit = 3

    private static let logger = Logger(subsystem: "Cupmark", category: "BagLook")

    var vision: PackageVision
    /// The bag art: the black one (true) or the cream one.
    var art: @Sendable (Bool) -> CGImage?
    /// The photo label's width over its height (`HomeSceneLayout`).
    var labelAspect: CGFloat

    /// The record of `data`, nil when the work could not run (`run`). A picture that gives no look gives the empty record.
    /// `shopPicture`: the picture is the shop's (ADR 0124), read by `ShopFront` and never bare.
    func make(from data: Data, source: String, shopPicture: Bool = false) -> BagLookRecord? {
        run(from: data, source: source, shopPicture: shopPicture).record
    }

    /// The same as `make`, with the stage that went wrong on the way (M7-T154). A failed outline request is no outline:
    /// the picture gets the fallback look, with the stage `visionError`. Nil only for a failure that is not about the
    /// picture (the picture does not decode) or the bag art (missing).
    func run(from data: Data, source: String, shopPicture: Bool = false) -> BagLookRun {
        work(from: data, source: source, shopPicture: shopPicture)
    }

    private func work(from data: Data, source: String, shopPicture: Bool) -> BagLookRun {
        guard let image = BagLookMaker.decode(data, maxPixelSize: BagLookMaker.workingPixelSize) else {
            return BagLookRun(record: nil, stage: .decode)
        }
        if shopPicture {
            return shopLook(of: image, source: source)
        }
        let mask: CGImage?
        let problem: BagLookStage?
        do {
            mask = try vision.mask(image)
            problem = nil
        } catch {
            // Only the error's domain and code are logged, never the picture.
            let failed = error as NSError
            BagLookMaker.logger.info("A bag look found no outline: the request failed, domain \(failed.domain, privacy: .public), code \(failed.code, privacy: .public)")
            mask = nil
            problem = .visionError(code: failed.code)
        }
        let none = BagLookRecord(source: source)
        guard let mask, let shape = PackageShape(mask: mask) else {
            return fallback(of: image, source: source, stage: problem == nil ? "no outline" : "vision error", area: nil, problem: problem)
        }
        guard BagLookMaker.packageAreaRange.contains(shape.area) else {
            return fallback(of: image, source: source, stage: "outline area", area: shape.area, problem: problem)
        }
        let palette = PackageColours.palette(of: image, mask: mask)
        guard let main = palette.first?.colour, let accent = PackageColours.accent(of: palette) else {
            return BagLookRun(record: none, stage: problem)
        }
        let bagData: Data
        switch bagPicture(main: main) {
        case .success(let data):
            bagData = data
        case .failure(let stage):
            return BagLookMaker.bagFailure(stage, source: source)
        }
        var record = none
        record.bag = bagData
        record.accent = accent
        switch PackageFront.make(image: image, mask: mask, shape: shape, vision: vision, aspect: labelAspect) {
        case .label(let front):
            record.label = BagLookMaker.encode(front, as: .jpeg).flatMap { full in
                guard max(front.width, front.height) > BagLookMaker.labelPixelSize,
                      let small = BagLookMaker.decode(full, maxPixelSize: BagLookMaker.labelPixelSize) else {
                    return full
                }
                return BagLookMaker.encode(small, as: .jpeg)
            }
        case .rejected:
            break
        }
        return BagLookRun(record: record, stage: problem)
    }

    /// The look of a shop's picture: the bag in the product's colour and the label cut from inside the product.
    private func shopLook(of image: CGImage, source: String) -> BagLookRun {
        let empty = BagLookRecord(source: source)
        guard let product = ShopFront.product(of: image) else {
            return BagLookRun(record: empty, stage: .pixels)
        }
        let palette = ShopFront.palette(of: image, product: product)
        guard let main = palette.first?.colour, let accent = PackageColours.accent(of: palette) else {
            return BagLookRun(record: empty, stage: .pixels)
        }
        let bagData: Data
        switch bagPicture(main: main) {
        case .success(let data):
            bagData = data
        case .failure(let stage):
            return BagLookMaker.bagFailure(stage, source: source)
        }
        // Without an answer about the text the label sits a little above the middle.
        let words = (try? vision.textBoxes(image))?.map(\.boundingBox) ?? []
        let pictureAspect = CGFloat(image.width) / CGFloat(image.height)
        let window = ShopFront.window(
            in: product.box, words: words, aspect: labelAspect / pictureAspect, pictureAspect: pictureAspect
        )
        switch BagLookMaker.cutLabel(of: image, window: window, labelAspect: labelAspect) {
        case .success(let label):
            return BagLookRun(record: BagLookRecord(source: source, bag: bagData, label: label, accent: accent), stage: nil)
        case .failure(let stage):
            return BagLookRun(record: empty, stage: stage)
        }
    }

    /// The shelf bag in the colour `main`, the art the colour calls for. A missing art is `.art` (work that could not
    /// run); a bag that cannot be tinted or encoded is `.pixels`, which depends on the picture's colour (M7-T154).
    private func bagPicture(main: PackageRGB) -> Result<Data, BagLookStage> {
        guard let base = art(PackageColours.usesBlackArt(for: main)) else {
            return .failure(.art)
        }
        guard let bag = PackageColours.tinted(art: base, main: main),
              // HEIC keeps the see-through edge of the cut-out; PNG only where it cannot be written.
              let data = BagLookMaker.encode(bag, as: .heic) ?? BagLookMaker.encode(bag, as: .png) else {
            return .failure(.pixels)
        }
        return .success(data)
    }

    /// The run of a bag that could not be made (M7-T154): no bag art is work that could not run (nil record); a bag that
    /// cannot be tinted or encoded is the empty, poor look.
    static func bagFailure(_ stage: BagLookStage, source: String) -> BagLookRun {
        switch stage {
        case .art:
            return BagLookRun(record: nil, stage: .art)
        default:
            return BagLookRun(record: BagLookRecord(source: source), stage: stage)
        }
    }

    /// The look of a picture whose package outline cannot be found (M7-T152, owner 2026-12-11): the whole picture is the
    /// label, on a bag in a colour taken from the picture. The colours are those of the cells away from the picture's
    /// border colour; a uniform picture gives the empty record. A picture the cut or the bitmaps fail on gives the empty
    /// record too, a poor one (M7-T154): only the bag art missing gives no record (could not run). Logs a fixed message
    /// with the failing stage and the package share, never the picture.
    private func fallback(of image: CGImage, source: String, stage: String, area: Double?, problem: BagLookStage?) -> BagLookRun {
        let side = PackageColours.sampleSide
        let share = area.map { String(Int(($0 * 100).rounded())) } ?? "none"
        guard let pixels = PixelImage(image, width: side, height: side) else {
            BagLookMaker.logger.info("A bag look found no package: pixels failed, package share \(share, privacy: .public) percent")
            return BagLookRun(record: BagLookRecord(source: source), stage: .pixels)
        }
        let border = BagLookMaker.borderColour(of: pixels)
        var far = [Bool](repeating: false, count: side * side)
        var count = 0
        var least = SIMD2(side, side)
        var most = SIMD2(-1, -1)
        for y in 0..<side {
            for x in 0..<side where pixels.colour(x, y).0.distance(border) > BagLookMaker.farDistance {
                far[y * side + x] = true
                count += 1
                least = pointwiseMin(least, SIMD2(x, y))
                most = pointwiseMax(most, SIMD2(x, y))
            }
        }
        guard Double(count) >= BagLookMaker.farShare * Double(side * side) else {
            BagLookMaker.logger.info("A bag look found no package: \(stage, privacy: .public), package share \(share, privacy: .public) percent, uniform picture")
            return BagLookRun(record: BagLookRecord(source: source), stage: problem)
        }
        BagLookMaker.logger.info("A bag look used the whole picture: \(stage, privacy: .public), package share \(share, privacy: .public) percent")
        let palette = PackageColours.palette(of: image) { x, y in far[y * side + x] }
        guard let main = palette.first?.colour, let accent = PackageColours.accent(of: palette) else {
            return BagLookRun(record: BagLookRecord(source: source), stage: problem)
        }
        let cells = CGFloat(side)
        let box = CGRect(
            x: CGFloat(least.x) / cells,
            y: CGFloat(least.y) / cells,
            width: CGFloat(most.x - least.x + 1) / cells,
            height: CGFloat(most.y - least.y + 1) / cells
        )
        let bagData: Data
        switch bagPicture(main: main) {
        case .success(let data):
            bagData = data
        case .failure(let stage):
            return BagLookMaker.bagFailure(stage, source: source)
        }
        switch fallbackLabel(of: image, around: box) {
        case .success(let label):
            return BagLookRun(record: BagLookRecord(source: source, bag: bagData, label: label, accent: accent, fallback: true), stage: problem)
        case .failure(let failure):
            BagLookMaker.logger.info("A bag look could not cut the whole picture: \(String(describing: failure), privacy: .public)")
            return BagLookRun(record: BagLookRecord(source: source), stage: failure)
        }
    }

    /// The colour of the picture's border: the mean of its outer cells.
    static func borderColour(of pixels: PixelImage) -> PackageRGB {
        var edge: [PackageRGB] = []
        let last = pixels.width - 1
        for i in 0...last {
            edge.append(pixels.colour(i, 0).0)
            edge.append(pixels.colour(i, last).0)
            edge.append(pixels.colour(0, i).0)
            edge.append(pixels.colour(last, i).0)
        }
        return PackageRGB.mean(edge)
    }

    /// The part of the picture at the label's shape around `box` (fractions), as the label picture (JPEG). A failure is
    /// the stage that failed (M7-T154).
    private func fallbackLabel(of image: CGImage, around box: CGRect) -> Result<Data, BagLookStage> {
        // The label's shape in fractions of the picture: width over height, given the picture's own proportions.
        let aspect = labelAspect * CGFloat(image.height) / CGFloat(image.width)
        let window = BagLookMaker.labelWindow(around: box, aspect: aspect)
        return BagLookMaker.cutLabel(of: image, window: window, labelAspect: labelAspect)
    }

    /// The part of `image` in `window` (fractions), as the label picture (JPEG) at most `labelPixelSize` on its longest
    /// side. A window that cannot be cut is `.crop`, a bitmap that cannot be made is `.pixels` (M7-T154).
    static func cutLabel(of image: CGImage, window: CGRect, labelAspect: CGFloat) -> Result<Data, BagLookStage> {
        guard let cut = image.cropping(toFractions: window) else {
            return .failure(.crop)
        }
        // At most `labelPixelSize` on the longest side, as the photo label.
        let maxWidth = CGFloat(BagLookMaker.labelPixelSize) * min(1, labelAspect)
        let width = max(1, Int(min(CGFloat(cut.width), maxWidth)))
        let height = max(1, Int((CGFloat(width) / labelAspect).rounded()))
        guard let scaled = PixelImage(cut, width: width, height: height)?.cgImage,
              let data = BagLookMaker.encode(scaled, as: .jpeg) else {
            return .failure(.pixels)
        }
        return .success(data)
    }

    /// The window of `aspect` (width over height, in fractions of the picture) that covers `box` as far as the picture
    /// allows, centred on it and kept inside the picture.
    static func labelWindow(around box: CGRect, aspect: CGFloat) -> CGRect {
        var width = max(box.width, box.height * aspect)
        var height = width / aspect
        if width > 1 {
            width = 1
            height = width / aspect
        }
        if height > 1 {
            height = 1
            width = height * aspect
        }
        let left = min(max(box.midX - width / 2, 0), 1 - width)
        let top = min(max(box.midY - height / 2, 0), 1 - height)
        return CGRect(x: left, y: top, width: width, height: height)
    }

    /// The image of `data`, upright, at most `maxPixelSize` on its longest side, decoded at once.
    static func decode(_ data: Data, maxPixelSize: Int) -> CGImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else {
            return nil
        }
        let options: [String: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways as String: true,
            kCGImageSourceCreateThumbnailWithTransform as String: true,
            kCGImageSourceShouldCacheImmediately as String: true,
            kCGImageSourceThumbnailMaxPixelSize as String: maxPixelSize,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }

    static func encode(_ image: CGImage, as type: UTType) -> Data? {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil) else {
            return nil
        }
        let options: [String: Any] = type == .png ? [:] : [kCGImageDestinationLossyCompressionQuality as String: BagLookMaker.quality]
        CGImageDestinationAddImage(destination, image, options as CFDictionary)
        return CGImageDestinationFinalize(destination) ? data as Data : nil
    }
}

/// The decoded pictures a view draws (M2-T156).
struct BagLook: Sendable {
    let bag: CGImage
    let label: CGImage?
    let accent: PackageRGB
    /// The colour of the bag's body just above and below its label, read from `bag`: a bag drawn without a label (no
    /// front, no name to write) takes it for the art's printed label, so no empty label shows (M7-T108 follow-up).
    let body: PackageRGB
    /// Whether `bag` has a printed label of another colour than its body (the black art has one, the cream art has
    /// none).
    let hasPrintedLabel: Bool

    /// The fallback look (M7-T152): drawn like any look, but counted as poor by the Highlight.
    let isFallback: Bool

    /// Nil for a record without a look.
    init?(_ record: BagLookRecord) {
        let size = BagLookMaker.workingPixelSize
        guard let accent = record.accent,
              let bag = record.bag.flatMap({ BagLookMaker.decode($0, maxPixelSize: size) }) else {
            return nil
        }
        self.bag = bag
        self.accent = accent
        isFallback = record.fallback == true
        let colours = BagLook.artColours(of: bag)
        body = colours?.body ?? accent
        hasPrintedLabel = colours.map { $0.body.distance($0.label) > BagLook.printedLabelDistance } ?? false
        label = record.label.flatMap { BagLookMaker.decode($0, maxPixelSize: size) }
    }

    /// A printed label is at least this far from the body's colour; the folds of a bag without one stay well below.
    static let printedLabelDistance = 0.15

    /// The mean colours of the body in a strip above and a strip below the label (the bag's shade where the label
    /// is) and of the middle of the art's label area, on a small copy of the bag; nil when no bitmap can be made or a
    /// part is see-through.
    static func artColours(of bag: CGImage) -> (body: PackageRGB, label: PackageRGB)? {
        let width = 50, height = 68
        guard let pixels = PixelImage(bag, width: width, height: height) else {
            return nil
        }
        func mean(x: Range<Int>, rows: [Range<Int>]) -> PackageRGB? {
            var colours: [PackageRGB] = []
            for y in rows {
                for row in (height * y.lowerBound / 340)..<(height * y.upperBound / 340) {
                    for column in (width * x.lowerBound / 250)..<(width * x.upperBound / 250) {
                        let (colour, alpha) = pixels.colour(column, row)
                        if alpha > 0.9 {
                            colours.append(colour)
                        }
                    }
                }
            }
            return colours.isEmpty ? nil : PackageRGB.mean(colours)
        }
        // In pixels of the 250 by 340 art: the body above and below the colour label's place (121 to 299), and the
        // middle of the label area.
        guard let body = mean(x: 70..<215, rows: [95..<118, 302..<318]),
              let label = mean(x: 100..<180, rows: [170..<250]) else {
            return nil
        }
        return (body, label)
    }
}
