import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// The pictures made from one photo of a package (M2-T156), as the cache keeps them. All empty: the photo gives no
/// look, so the bag looks as without one (kept too, so the photo is not worked on again).
struct BagLookRecord: Codable, Equatable, Sendable {
    /// Raised when the picture work changes, so older results are made again.
    static let currentVersion = 1

    var version: Int
    /// Which photo the pictures were made from (`BagLookSource.key`).
    var source: String
    /// The shelf bag in the package's colour (PNG, the bag art's size).
    var bag: Data?
    /// The package's front for the bag's label (JPEG); nil for colour only.
    var label: Data?
    /// The second colour, for the plain label of a bag without a photo label.
    var accent: PackageRGB?
    /// The bag screen's background (PNG).
    var backdrop: Data?

    init(source: String, bag: Data? = nil, label: Data? = nil, accent: PackageRGB? = nil, backdrop: Data? = nil) {
        version = BagLookRecord.currentVersion
        self.source = source
        self.bag = bag
        self.label = label
        self.accent = accent
        self.backdrop = backdrop
    }
}

/// Makes a `BagLookRecord` from a photo. Pure but for the system requests behind `PackageVision`; call it off the
/// main actor.
struct BagLookMaker: Sendable {
    /// The longest side the photo is worked on at.
    static let workingPixelSize = 1024
    /// A package smaller or larger than this share of the photo gives no look at all: the mask is not to be trusted.
    static let packageAreaRange = 0.08...0.95

    var vision: PackageVision
    /// The bag art: the black one (true) or the cream one.
    var art: @Sendable (Bool) -> CGImage?
    var cream: PackageRGB
    /// The photo label's width over its height (`HomeSceneLayout`).
    var labelAspect: CGFloat

    /// Nil when the work could not run (a request failed, no art): nothing is kept, and it is tried again later.
    func make(from data: Data, source: String) -> BagLookRecord? {
        guard let image = BagLookMaker.decode(data, maxPixelSize: BagLookMaker.workingPixelSize) else {
            return nil
        }
        let mask: CGImage?
        do {
            mask = try vision.mask(image)
        } catch {
            return nil
        }
        let none = BagLookRecord(source: source)
        guard let mask, let shape = PackageShape(mask: mask), BagLookMaker.packageAreaRange.contains(shape.area) else {
            return none
        }
        let palette = PackageColours.palette(of: image, mask: mask)
        guard let main = palette.first?.colour, let accent = PackageColours.accent(of: palette) else {
            return none
        }
        guard let base = art(PackageColours.usesBlackArt(for: main)),
              let bag = PackageColours.tinted(art: base, main: main),
              let bagData = BagLookMaker.encode(bag, as: .png) else {
            return nil
        }
        var record = none
        record.bag = bagData
        record.accent = accent
        if case .label(let front) = PackageFront.make(image: image, mask: mask, shape: shape, vision: vision, aspect: labelAspect) {
            record.label = BagLookMaker.encode(front, as: .jpeg)
        }
        record.backdrop = PackageBackdrop.make(image: image, mask: mask, shape: shape, cream: cream)
            .flatMap { picture in BagLookMaker.encode(picture, as: .png) }
        return record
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
        let options: [String: Any] = type == .jpeg ? [kCGImageDestinationLossyCompressionQuality as String: 0.85] : [:]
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
    let backdrop: CGImage?

    /// Nil for a record without a look.
    init?(_ record: BagLookRecord) {
        let size = BagLookMaker.workingPixelSize
        guard let accent = record.accent,
              let bag = record.bag.flatMap({ BagLookMaker.decode($0, maxPixelSize: size) }) else {
            return nil
        }
        self.bag = bag
        self.accent = accent
        let colours = BagLook.artColours(of: bag)
        body = colours?.body ?? accent
        hasPrintedLabel = colours.map { $0.body.distance($0.label) > BagLook.printedLabelDistance } ?? false
        label = record.label.flatMap { BagLookMaker.decode($0, maxPixelSize: size) }
        backdrop = record.backdrop.flatMap { BagLookMaker.decode($0, maxPixelSize: size) }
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
