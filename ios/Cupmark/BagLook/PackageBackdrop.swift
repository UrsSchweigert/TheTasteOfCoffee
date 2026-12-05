import CoreGraphics
import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation

/// The bag screen's background (M2-T156, owner 2026-12-05, "soft blur"): the package alone on a coarse grid stretched
/// to the screen, so that top stays top and left stays left, blurred, and only as dark as cream text needs.
enum PackageBackdrop {
    /// The coarse grid.
    static let gridWidth = 66
    static let gridHeight = 143
    /// The picture's size, a tall phone shape; the screen stretches it, which a blurred picture does not show.
    static let width = 165
    static let height = 357
    static let blurRadius: Float = 9

    /// The least contrast of cream text against any pixel of the picture.
    static let requiredContrast = 4.5
    /// Aimed a little higher, so rounding and scaling never reach the minimum.
    static let aimedContrast = 4.7

    static func make(image: CGImage, mask: CGImage, shape: PackageShape, cream: PackageRGB) -> CGImage? {
        guard let box = shape.core(borderShare: 0.7)?.rect,
              let front = image.cropping(toFractions: box),
              let frontMask = mask.cropping(toFractions: box),
              let small = grid(image: front, mask: frontMask),
              let smooth = blurred(small) else {
            return nil
        }
        return toned(smooth, cream: cream)
    }

    /// The package's colours cell by cell. A cell with background takes the colour of the package around it.
    private static func grid(image: CGImage, mask: CGImage) -> CGImage? {
        let w = gridWidth, h = gridHeight, k = 4
        guard let pixels = PixelImage(image, width: w * k, height: h * k),
              let inside = PixelImage(mask, width: w * k, height: h * k) else {
            return nil
        }
        var cells = [PackageRGB?](repeating: nil, count: w * h)
        for cellY in 0..<h {
            for cellX in 0..<w {
                var found: [PackageRGB] = []
                for y in (cellY * k)..<((cellY + 1) * k) {
                    for x in (cellX * k)..<((cellX + 1) * k) where inside.level(x, y) > 200 {
                        found.append(pixels.colour(x, y).0)
                    }
                }
                if found.count >= k {
                    cells[cellY * w + cellX] = PackageRGB.mean(found)
                }
            }
        }
        guard cells.contains(where: { $0 != nil }) else {
            return nil
        }
        while cells.contains(where: { $0 == nil }) {
            var next = cells
            for y in 0..<h {
                for x in 0..<w where cells[y * w + x] == nil {
                    let around: [(x: Int, y: Int)] = [(x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)]
                    var near: [PackageRGB] = []
                    for cell in around where cell.x >= 0 && cell.x < w && cell.y >= 0 && cell.y < h {
                        if let colour = cells[cell.y * w + cell.x] {
                            near.append(colour)
                        }
                    }
                    if !near.isEmpty {
                        next[y * w + x] = PackageRGB.mean(near)
                    }
                }
            }
            cells = next
        }
        var result = PixelImage(width: w, height: h)
        for y in 0..<h {
            for x in 0..<w {
                result.set(x, y, cells[y * w + x] ?? PackageRGB(r: 0, g: 0, b: 0))
            }
        }
        return result.cgImage
    }

    private static func blurred(_ small: CGImage) -> PixelImage? {
        let scaleX: CGFloat = CGFloat(width) / CGFloat(small.width)
        let scaleY: CGFloat = CGFloat(height) / CGFloat(small.height)
        let up = CIImage(cgImage: small)
            .samplingLinear()
            .transformed(by: CGAffineTransform(scaleX: scaleX, y: scaleY))
        let filter = CIFilter.gaussianBlur()
        filter.inputImage = up.clampedToExtent()
        filter.radius = blurRadius
        let frame = CGRect(x: 0, y: 0, width: width, height: height)
        guard let space = CGColorSpace(name: CGColorSpace.sRGB), let output = filter.outputImage,
              let image = CIContext().createCGImage(output, from: frame, format: .RGBA8, colorSpace: space) else {
            return nil
        }
        return PixelImage(image, width: width, height: height)
    }

    /// Darkens only as far as cream text needs. Colours get a little more saturation; a dark package is lifted so its
    /// colours show; a light one has its upper tones squeezed under the limit, which keeps the order of light and dark
    /// areas. The hue is kept (the channels are scaled together in linear light). The result is checked: nil when a
    /// pixel would still leave cream text below `requiredContrast`.
    static func toned(_ picture: PixelImage, cream: PackageRGB) -> CGImage? {
        let creamLight: Double = cream.relativeLuminance + 0.05
        let limit: Double = creamLight / aimedContrast - 0.05
        var linear: [(Double, Double, Double)] = []
        linear.reserveCapacity(picture.width * picture.height)
        for y in 0..<picture.height {
            for x in 0..<picture.width {
                let colour = picture.colour(x, y).0
                let grey = colour.luma
                func saturated(_ value: Double) -> Double {
                    let difference: Double = value - grey
                    let stronger: Double = grey + difference * 1.2
                    return PackageRGB.linear(min(1, max(0, stronger)))
                }
                linear.append((saturated(colour.r), saturated(colour.g), saturated(colour.b)))
            }
        }
        func luminance(_ c: (Double, Double, Double)) -> Double {
            PackageRGB.weighted(c.0, c.1, c.2)
        }
        let sorted = linear.map(luminance).sorted()
        guard let brightest = sorted.last else {
            return nil
        }
        let highIndex: Int = sorted.count * 97 / 100
        let high: Double = max(sorted[highIndex], 0.001)
        let gain: Double = high < limit ? min(2.5, limit / high) : 1
        let top: Double = max(brightest * gain, limit)
        let knee: Double = limit * 0.45
        var result = PixelImage(width: picture.width, height: picture.height)
        for (index, value) in linear.enumerated() {
            let before = luminance(value)
            let lifted = before * gain
            var target = lifted
            if lifted > knee && top > limit {
                let over: Double = (lifted - knee) / (top - knee)
                let squeezed: Double = pow(over, 0.7)
                let room: Double = limit - knee
                target = knee + room * squeezed
            }
            target = min(target, limit)
            let factor = before > 0 ? target / before : 0
            var c = (value.0 * factor, value.1 * factor, value.2 * factor)
            // A channel above 1 cannot be shown: all three are scaled, which keeps the hue.
            let most = max(c.0, c.1, c.2)
            if most > 1 {
                c = (c.0 / most, c.1 / most, c.2 / most)
            }
            let colour = PackageRGB(r: PackageRGB.encoded(c.0), g: PackageRGB.encoded(c.1), b: PackageRGB.encoded(c.2))
            result.set(index % picture.width, index / picture.width, colour)
        }
        guard worstContrast(result, cream: cream) >= requiredContrast else {
            return nil
        }
        return result.cgImage
    }

    /// The lowest contrast of cream against any pixel.
    static func worstContrast(_ picture: PixelImage, cream: PackageRGB) -> Double {
        var brightest = 0.0
        for y in 0..<picture.height {
            for x in 0..<picture.width {
                brightest = max(brightest, picture.colour(x, y).0.relativeLuminance)
            }
        }
        return PackageRGB.contrast(cream.relativeLuminance, brightest)
    }
}
