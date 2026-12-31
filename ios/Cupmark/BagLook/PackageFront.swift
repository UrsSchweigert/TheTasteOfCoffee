import CoreGraphics
import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation

/// The front of the package, cut out and straightened, for the label of the shelf bag (M2-T156). Conservative on
/// purpose: the prototype's check missed a cut-off brand name, so at the least doubt there is no photo label and the
/// bag shows its colours only.
enum PackageFront {
    /// Why a photo gives no label.
    enum Rejection: Equatable, Sendable {
        /// The package is a small part of the photo, or fills it.
        case size
        /// A word is at the photo's border, or too close to one the package runs over: something may be cut off.
        case cutOff
        /// The outline is too irregular to cut a rectangle from.
        case outline
        /// Fewer than two lines of text: not clearly a front, and nothing to check the cut against.
        case noText
        /// A large word would be cut by the label's shape.
        case wordsCut
        /// Too few pixels.
        case resolution
        /// The picture could not be made or a request failed.
        case failed
    }

    enum Result {
        case label(CGImage)
        case rejected(Rejection)
    }

    /// The label picture's size limit, in pixels (about three times the label's size on the largest phone).
    static let labelPixelWidth = 260

    static let areaRange = 0.15...0.94
    /// The package runs over a border of the photo when at least this share of that border is package.
    static let cutOffContact = 0.1
    /// A large word this close to any border of the photo (a share of the photo) may be cut off.
    static let textMargin: CGFloat = 0.012
    /// Where the package runs over a border, the words keep at least this far from it: a brand half out of the photo
    /// may be read only in part, or not at all.
    static let cutOffMargin: CGFloat = 0.08
    static let minimumKept = 0.6
    static let minimumTextLines = 2
    /// A line at least this share of the tallest line's height is a large word (a brand, a name).
    static let largeTextShare: CGFloat = 0.6
    /// The least width of the cut, in pixels of the photo.
    static let minimumWidth = 180

    /// `aspect` is the label's width over its height. A `completePicture` (the shop's studio photo, ADR 0124) is not
    /// checked for words the camera cut off: the window is cut as usual.
    static func make(
        image: CGImage,
        mask: CGImage,
        shape: PackageShape,
        vision: PackageVision,
        aspect: CGFloat,
        completePicture: Bool = false
    ) -> Result {
        guard areaRange.contains(shape.area) else {
            return .rejected(.size)
        }
        guard let words = try? vision.textBoxes(image) else {
            return .rejected(.failed)
        }
        guard completePicture || !isCutOff(words.map(\.boundingBox), contact: shape.contact) else {
            return .rejected(.cutOff)
        }
        guard let straight = straightened(image: image, mask: mask, shape: shape, words: words, vision: vision),
              let straightShape = PackageShape(mask: straight.mask),
              let core = straightShape.core(borderShare: 0.93) else {
            return .rejected(.failed)
        }
        guard core.kept >= minimumKept else {
            return .rejected(.outline)
        }
        let inset = core.rect.insetBy(dx: core.rect.width * 0.02, dy: core.rect.height * 0.01)
        guard let found = try? vision.textBoxes(straight.image) else {
            return .rejected(.failed)
        }
        // The words of the package: those whose middle is on it. (A price tag beside it does not count.)
        guard let outline = straightShape.core(borderShare: 0.5)?.rect else {
            return .rejected(.failed)
        }
        let imageWidth = CGFloat(straight.image.width), imageHeight = CGFloat(straight.image.height)
        // Level lines only: an upright strip of letters at the side would pass for the tallest word.
        let lines = found.map(\.boundingBox).filter { line in
            let across: CGFloat = line.width * imageWidth
            let upright: CGFloat = line.height * imageHeight
            let leastAcross: CGFloat = upright * 1.5
            return outline.contains(CGPoint(x: line.midX, y: line.midY)) && across > leastAcross
        }
        guard lines.count >= minimumTextLines, let tallest = lines.map(\.height).max() else {
            return .rejected(.noText)
        }
        let leastLarge: CGFloat = tallest * largeTextShare
        let large = lines.filter { $0.height >= leastLarge }
        let fractionAspect: CGFloat = aspect * imageHeight / imageWidth
        let window = window(in: inset, around: lines, keeping: large, aspect: fractionAspect)
        // A little room, since a word's box and the cut are both measured coarsely.
        let allowed = window.insetBy(dx: -0.01, dy: -0.005)
        guard completePicture || large.allSatisfy({ allowed.contains($0) }) else {
            return .rejected(.wordsCut)
        }
        guard window.width * imageWidth >= CGFloat(minimumWidth) else {
            return .rejected(.resolution)
        }
        guard let cut = straight.image.cropping(toFractions: window),
              let scaled = scaled(cut, aspect: aspect) else {
            return .rejected(.failed)
        }
        return .label(scaled)
    }

    /// Whether the photo may have cut something of the package off. A large word at any border; where the package runs
    /// over the top, any word near it (the brand is usually there); where it runs over another border, a large word
    /// near that one. Small print at the foot of a bag does not count.
    static func isCutOff(_ lines: [CGRect], contact: PackageShape.Contact) -> Bool {
        guard let tallest = lines.map(\.height).max() else {
            return false
        }
        let leastLarge: CGFloat = tallest * largeTextShare
        let large = lines.filter { $0.height >= leastLarge }
        let inner = CGRect(x: 0, y: 0, width: 1, height: 1).insetBy(dx: textMargin, dy: textMargin)
        if !large.allSatisfy({ inner.contains($0) }) {
            return true
        }
        if contact.top >= cutOffContact, lines.contains(where: { $0.minY < cutOffMargin }) {
            return true
        }
        let farEnd: CGFloat = 1 - cutOffMargin
        let sideMargin: CGFloat = cutOffMargin / 2
        let farSide: CGFloat = 1 - sideMargin
        if contact.bottom >= cutOffContact, large.contains(where: { $0.maxY > farEnd }) {
            return true
        }
        if contact.left >= cutOffContact, large.contains(where: { $0.minX < sideMargin }) {
            return true
        }
        return contact.right >= cutOffContact && large.contains { $0.maxX > farSide }
    }

    /// The largest window of the wanted shape inside `core`, slid up or down to where the words are, and so that it
    /// holds the large ones (`keeping`) where it can. `aspect` is width over height in fractions of the picture.
    static func window(in core: CGRect, around lines: [CGRect], keeping large: [CGRect] = [], aspect: CGFloat) -> CGRect {
        var width = core.width
        var height = width / aspect
        if height > core.height {
            height = core.height
            width = height * aspect
        }
        var weight: CGFloat = 0
        var sum: CGFloat = 0
        for line in lines {
            // Large words count most.
            let share = line.height * line.height * line.width
            weight += share
            sum += line.midY * share
        }
        let focus = weight > 0 ? sum / weight : core.midY
        var top = focus - height / 2
        var left = core.midX - width / 2
        if let first = large.first {
            let words = large.dropFirst().reduce(first) { $0.union($1) }
            if words.height <= height {
                top = min(max(top, words.maxY - height), words.minY)
            }
            if words.width <= width {
                left = min(max(left, words.maxX - width), words.minX)
            }
        }
        top = min(max(top, core.minY), core.maxY - height)
        left = min(max(left, core.minX), core.maxX - width)
        return CGRect(x: left, y: top, width: width, height: height)
    }

    /// Straight picture and mask: a flat front found as four corners is corrected for perspective; else the tilt of
    /// the printed lines is taken out.
    private static func straightened(
        image: CGImage,
        mask: CGImage,
        shape: PackageShape,
        words: [PackageQuad],
        vision: PackageVision
    ) -> (image: CGImage, mask: CGImage)? {
        let width = CGFloat(image.width), height = CGFloat(image.height)
        var source = CIImage(cgImage: image)
        var maskSource = CIImage(cgImage: mask)
        if maskSource.extent.width > 0, maskSource.extent.height > 0 {
            maskSource = maskSource.transformed(by: CGAffineTransform(
                scaleX: width / maskSource.extent.width,
                y: height / maskSource.extent.height
            ))
        }
        // Core Image has its origin at the bottom left.
        func point(_ fraction: CGPoint) -> CGPoint {
            CGPoint(x: fraction.x * width, y: (1 - fraction.y) * height)
        }
        // Only a quadrilateral about the size of the package, not a sticker on it or the table under it.
        let smallestFront: Double = shape.area * 0.7
        let roomAround: Double = shape.area * 1.25
        let largestFront: Double = min(roomAround, 0.9)
        if let quad = vision.documentQuad(image), quad.area > smallestFront, quad.area < largestFront {
            func corrected(_ input: CIImage) -> CIImage? {
                let filter = CIFilter.perspectiveCorrection()
                filter.inputImage = input
                filter.topLeft = point(quad.topLeft)
                filter.topRight = point(quad.topRight)
                filter.bottomLeft = point(quad.bottomLeft)
                filter.bottomRight = point(quad.bottomRight)
                return filter.outputImage
            }
            guard let picture = corrected(source), let cut = corrected(maskSource) else {
                return nil
            }
            source = picture
            maskSource = cut
        } else {
            let angle = tilt(of: words, width: width, height: height)
            guard abs(angle) > 0.01 else {
                return (image, mask)
            }
            let turn = CGAffineTransform(translationX: width / 2, y: height / 2)
                .rotated(by: -angle)
                .translatedBy(x: -width / 2, y: -height / 2)
            source = source.transformed(by: turn)
            maskSource = maskSource.transformed(by: turn)
        }
        let extent = source.extent.integral
        let context = CIContext()
        let backed = maskSource.composited(over: CIImage(color: .black).cropped(to: extent))
        guard let picture = context.createCGImage(source, from: extent),
              let cut = context.createCGImage(backed, from: extent) else {
            return nil
        }
        return (picture, cut)
    }

    /// The tilt of the printed lines in radians (anticlockwise), their median weighted by length; 0 without lines.
    static func tilt(of words: [PackageQuad], width: CGFloat, height: CGFloat) -> CGFloat {
        let steepest: CGFloat = CGFloat.pi / 9
        let angles = words
            .map { line -> (angle: CGFloat, length: CGFloat) in
                let dx = (line.bottomRight.x - line.bottomLeft.x) * width
                let dy = (line.bottomLeft.y - line.bottomRight.y) * height
                return (atan2(dy, dx), hypot(dx, dy))
            }
            .filter { abs($0.angle) < steepest }
            .sorted { $0.angle < $1.angle }
        let total = angles.reduce(0) { $0 + $1.length }
        var run: CGFloat = 0
        for entry in angles {
            run += entry.length
            if run >= total / 2 {
                return entry.angle
            }
        }
        return 0
    }

    private static func scaled(_ image: CGImage, aspect: CGFloat) -> CGImage? {
        let width = min(image.width, labelPixelWidth)
        return PixelImage(image, width: width, height: Int((CGFloat(width) / aspect).rounded()))?.cgImage
    }
}
