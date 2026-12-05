import CoreGraphics
import Foundation

/// A colour of a photo as sRGB components from 0 to 1 (M2-T156). Plain numbers, so the picture work is testable and
/// does not depend on a view; the views turn one into a `Color` through `Theme.packageColour`.
struct PackageRGB: Codable, Equatable, Sendable {
    var r: Double
    var g: Double
    var b: Double

    var luma: Double { 0.2126 * r + 0.7152 * g + 0.0722 * b }
    var chroma: Double { max(r, g, b) - min(r, g, b) }

    /// WCAG relative luminance.
    var relativeLuminance: Double {
        0.2126 * PackageRGB.linear(r) + 0.7152 * PackageRGB.linear(g) + 0.0722 * PackageRGB.linear(b)
    }

    func scaled(_ factor: Double) -> PackageRGB {
        PackageRGB(r: min(1, r * factor), g: min(1, g * factor), b: min(1, b * factor))
    }

    func distance(_ other: PackageRGB) -> Double {
        let red = r - other.r, green = g - other.g, blue = b - other.b
        return (2 * red * red + 4 * green * green + 3 * blue * blue).squareRoot() / 3
    }

    static func linear(_ value: Double) -> Double {
        value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
    }

    static func encoded(_ value: Double) -> Double {
        let clamped = min(1, max(0, value))
        return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * pow(clamped, 1 / 2.4) - 0.055
    }

    /// The WCAG contrast of two relative luminances.
    static func contrast(_ first: Double, _ second: Double) -> Double {
        (max(first, second) + 0.05) / (min(first, second) + 0.05)
    }

    static func mean(_ colours: [PackageRGB]) -> PackageRGB {
        let count = Double(max(colours.count, 1))
        return PackageRGB(
            r: colours.reduce(0) { $0 + $1.r } / count,
            g: colours.reduce(0) { $0 + $1.g } / count,
            b: colours.reduce(0) { $0 + $1.b } / count
        )
    }
}

/// RGBA8 pixels (premultiplied), the first row at the top (M2-T156).
struct PixelImage: Sendable {
    let width: Int
    let height: Int
    private(set) var bytes: [UInt8]

    /// A transparent image.
    init(width: Int, height: Int) {
        self.width = max(width, 1)
        self.height = max(height, 1)
        bytes = [UInt8](repeating: 0, count: self.width * self.height * 4)
    }

    /// `image` drawn into `width` by `height` pixels; nil when no bitmap can be made.
    init?(_ image: CGImage, width: Int, height: Int) {
        self.init(width: width, height: height)
        let size = (width: self.width, height: self.height)
        let drawn = bytes.withUnsafeMutableBytes { raw -> Bool in
            guard let context = PixelImage.context(data: raw.baseAddress, width: size.width, height: size.height) else {
                return false
            }
            context.interpolationQuality = .high
            context.draw(image, in: CGRect(x: 0, y: 0, width: size.width, height: size.height))
            return true
        }
        if !drawn {
            return nil
        }
    }

    private static func context(data: UnsafeMutableRawPointer?, width: Int, height: Int) -> CGContext? {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB) else {
            return nil
        }
        return CGContext(
            data: data,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: space,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )
    }

    /// The colour at (x, y), not premultiplied, and its alpha.
    func colour(_ x: Int, _ y: Int) -> (PackageRGB, Double) {
        let index = (y * width + x) * 4
        let alpha = Double(bytes[index + 3]) / 255
        guard alpha > 0 else {
            return (PackageRGB(r: 0, g: 0, b: 0), 0)
        }
        return (
            PackageRGB(
                r: min(1, Double(bytes[index]) / 255 / alpha),
                g: min(1, Double(bytes[index + 1]) / 255 / alpha),
                b: min(1, Double(bytes[index + 2]) / 255 / alpha)
            ),
            alpha
        )
    }

    /// The first channel, for a one-channel mask drawn into RGBA.
    func level(_ x: Int, _ y: Int) -> UInt8 {
        bytes[(y * width + x) * 4]
    }

    mutating func set(_ x: Int, _ y: Int, _ colour: PackageRGB, alpha: Double = 1) {
        let index = (y * width + x) * 4
        func byte(_ value: Double) -> UInt8 {
            UInt8((min(1, max(0, value)) * 255).rounded())
        }
        bytes[index] = byte(colour.r * alpha)
        bytes[index + 1] = byte(colour.g * alpha)
        bytes[index + 2] = byte(colour.b * alpha)
        bytes[index + 3] = byte(alpha)
    }

    var cgImage: CGImage? {
        var copy = bytes
        let size = (width: width, height: height)
        return copy.withUnsafeMutableBytes { raw in
            PixelImage.context(data: raw.baseAddress, width: size.width, height: size.height)?.makeImage()
        }
    }
}
