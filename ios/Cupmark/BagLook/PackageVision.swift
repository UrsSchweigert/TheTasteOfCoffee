import CoreGraphics
import CoreImage
import Foundation
import Vision

/// Four corners of something found in a photo, as fractions of the photo with the origin at the top left (M2-T156).
struct PackageQuad: Equatable, Sendable {
    var topLeft: CGPoint
    var topRight: CGPoint
    var bottomLeft: CGPoint
    var bottomRight: CGPoint

    init(topLeft: CGPoint, topRight: CGPoint, bottomLeft: CGPoint, bottomRight: CGPoint) {
        self.topLeft = topLeft
        self.topRight = topRight
        self.bottomLeft = bottomLeft
        self.bottomRight = bottomRight
    }

    init(_ rect: CGRect) {
        self.init(
            topLeft: CGPoint(x: rect.minX, y: rect.minY),
            topRight: CGPoint(x: rect.maxX, y: rect.minY),
            bottomLeft: CGPoint(x: rect.minX, y: rect.maxY),
            bottomRight: CGPoint(x: rect.maxX, y: rect.maxY)
        )
    }

    var boundingBox: CGRect {
        let xs = [topLeft.x, topRight.x, bottomLeft.x, bottomRight.x]
        let ys = [topLeft.y, topRight.y, bottomLeft.y, bottomRight.y]
        let left = xs.min() ?? 0, top = ys.min() ?? 0
        return CGRect(x: left, y: top, width: (xs.max() ?? 0) - left, height: (ys.max() ?? 0) - top)
    }

    /// The share of the photo inside the corners (shoelace).
    var area: Double {
        let corners = [topLeft, topRight, bottomRight, bottomLeft]
        var sum = 0.0
        for index in corners.indices {
            let next = corners[(index + 1) % corners.count]
            let corner = corners[index]
            let forward: CGFloat = corner.x * next.y
            let backward: CGFloat = next.x * corner.y
            sum += Double(forward - backward)
        }
        return abs(sum) / 2
    }
}

/// What the picture work asks of the system about a photo (M2-T156). A seam: the tests give a known mask and known
/// text places, since the foreground mask may not work in the simulator. Everything runs on the device; the text
/// request is asked only where words are, never what they say, and nothing is stored or sent.
struct PackageVision: Sendable {
    /// A grey mask of the package (white is package), any size; nil when no foreground was found. Throws when the
    /// request could not run.
    var mask: @Sendable (CGImage) throws -> CGImage?
    /// Where lines of text are. Throws when the request could not run.
    var textBoxes: @Sendable (CGImage) throws -> [PackageQuad]
    /// The corners of a flat front, when one is found with confidence.
    var documentQuad: @Sendable (CGImage) -> PackageQuad?

    /// Vision and Core Image of iOS 17.
    static let live = PackageVision(
        mask: { image in try liveMask(image) },
        textBoxes: { image in
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = false
            try VNImageRequestHandler(cgImage: image).perform([request])
            return (request.results ?? []).map { found in quad(found) }
        },
        documentQuad: { image in
            let request = VNDetectDocumentSegmentationRequest()
            guard (try? VNImageRequestHandler(cgImage: image).perform([request])) != nil,
                  let found = request.results?.first, found.confidence > 0.8 else {
                return nil
            }
            return quad(found)
        }
    )

    /// Vision's corners have their origin at the bottom left.
    private static func quad(_ found: VNRectangleObservation) -> PackageQuad {
        func flipped(_ point: CGPoint) -> CGPoint {
            CGPoint(x: point.x, y: 1 - point.y)
        }
        return PackageQuad(
            topLeft: flipped(found.topLeft),
            topRight: flipped(found.topRight),
            bottomLeft: flipped(found.bottomLeft),
            bottomRight: flipped(found.bottomRight)
        )
    }

    /// The package: of the foreground instances, the largest and most central one.
    private static func liveMask(_ image: CGImage) throws -> CGImage? {
        let handler = VNImageRequestHandler(cgImage: image)
        let request = VNGenerateForegroundInstanceMaskRequest()
        try handler.perform([request])
        guard let result = request.results?.first else {
            return nil
        }
        let context = CIContext()
        var best: (score: Double, mask: CGImage)?
        for instance in result.allInstances {
            let buffer = try result.generateScaledMaskForImage(forInstances: IndexSet(integer: instance), from: handler)
            let picture = CIImage(cvPixelBuffer: buffer)
            guard let mask = context.createCGImage(picture, from: picture.extent),
                  let small = PixelImage(mask, width: 100, height: 100) else {
                continue
            }
            var score = 0.0
            for y in 0..<100 {
                for x in 0..<100 where small.level(x, y) > 127 {
                    let fromCentre: Double = hypot(Double(x - 50), Double(y - 50))
                    let farness: Double = fromCentre / 71
                    score += 1.2 - farness
                }
            }
            if score > (best?.score ?? 0) {
                best = (score, mask)
            }
        }
        return best?.mask
    }
}
