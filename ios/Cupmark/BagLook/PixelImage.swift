import CoreGraphics
import Foundation

/// A colour of a photo as sRGB components from 0 to 1 (M2-T156). Plain numbers, so the picture work is testable and
/// does not depend on a view; the views turn one into a `Color` through `Theme.packageColour`.
struct PackageRGB: Codable, Equatable, Sendable {
    var r: Double
    var g: Double
    var b: Double

    var luma: Double { PackageRGB.weighted(r, g, b) }
    var chroma: Double { max(r, g, b) - min(r, g, b) }

    /// WCAG relative luminance.
    var relativeLuminance: Double {
        let red: Double = PackageRGB.linear(r)
        let green: Double = PackageRGB.linear(g)
        let blue: Double = PackageRGB.linear(b)
        return PackageRGB.weighted(red, green, blue)
    }

    /// The Rec. 709 weighted sum of three channels.
    static func weighted(_ red: Double, _ green: Double, _ blue: Double) -> Double {
        let first: Double = 0.2126 * red
        let second: Double = 0.7152 * green
        let third: Double = 0.0722 * blue
        return first + second + third
    }

    /// `amount` added to each channel, without clamping.
    func added(_ amount: Double) -> PackageRGB {
        let red: Double = r + amount
        let green: Double = g + amount
        let blue: Double = b + amount
        return PackageRGB(r: red, g: green, b: blue)
    }

    func scaled(_ factor: Double) -> PackageRGB {
        PackageRGB(r: min(1, r * factor), g: min(1, g * factor), b: min(1, b * factor))
    }

    func distance(_ other: PackageRGB) -> Double {
        let red: Double = r - other.r
        let green: Double = g - other.g
        let blue: Double = b - other.b
        let first: Double = 2 * red * red
        let second: Double = 4 * green * green
        let third: Double = 3 * blue * blue
        let sum: Double = first + second + third
        return sum.squareRoot() / 3
    }

    static func linear(_ value: Double) -> Double {
        if value <= 0.04045 {
            return value / 12.92
        }
        let base: Double = (value + 0.055) / 1.055
        return pow(base, 2.4)
    }

    static func encoded(_ value: Double) -> Double {
        let clamped: Double = min(1, max(0, value))
        if clamped <= 0.0031308 {
            return clamped * 12.92
        }
        let exponent: Double = 1 / 2.4
        let raised: Double = pow(clamped, exponent)
        return 1.055 * raised - 0.055
    }

    /// The WCAG contrast of two relative luminances.
    static func contrast(_ first: Double, _ second: Double) -> Double {
        let lighter: Double = max(first, second) + 0.05
        let darker: Double = min(first, second) + 0.05
        return lighter / darker
    }

    static func mean(_ colours: [PackageRGB]) -> PackageRGB {
        var red: Double = 0
        var green: Double = 0
        var blue: Double = 0
        for colour in colours {
            red += colour.r
            green += colour.g
            blue += colour.b
        }
        let count = Double(max(colours.count, 1))
        return PackageRGB(r: red / count, g: green / count, b: blue / count)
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
        func channel(_ offset: Int) -> Double {
            let premultiplied: Double = Double(bytes[index + offset]) / 255
            return min(1, premultiplied / alpha)
        }
        return (PackageRGB(r: channel(0), g: channel(1), b: channel(2)), alpha)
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
