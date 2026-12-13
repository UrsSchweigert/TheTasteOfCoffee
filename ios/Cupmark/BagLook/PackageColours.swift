import CoreGraphics
import Foundation

/// The main colours of a package and the shelf bag in them (M2-T156). Pure.
enum PackageColours {
    /// The picture is sampled on a square of this many cells.
    static let sampleSide = 96

    struct Share: Equatable, Sendable {
        let colour: PackageRGB
        let share: Double
    }

    /// The package's colours by their share of it, the largest first (k-means with a fixed start, so the same photo
    /// gives the same colours). Only pixels inside the mask count.
    static func palette(of image: CGImage, mask: CGImage) -> [Share] {
        guard let inside = PixelImage(mask, width: sampleSide, height: sampleSide) else {
            return []
        }
        return palette(of: image) { x, y in inside.level(x, y) >= 200 }
    }

    /// The colours of the cells of `image` (a `sampleSide` square) for which `include` is true; the same clustering as
    /// `palette(of:mask:)`. Used where the package is found without a mask (M7-T152).
    static func palette(of image: CGImage, include: (Int, Int) -> Bool) -> [Share] {
        let side = sampleSide
        guard let pixels = PixelImage(image, width: side, height: side) else {
            return []
        }
        var samples: [PackageRGB] = []
        for y in 0..<side {
            for x in 0..<side where include(x, y) {
                samples.append(pixels.colour(x, y).0)
            }
        }
        guard !samples.isEmpty else {
            return []
        }
        let sorted = samples.sorted { $0.luma < $1.luma }
        let clusters = 5
        let lastIndex: Int = sorted.count - 1
        var centres: [PackageRGB] = (0..<clusters).map { (cluster: Int) -> PackageRGB in
            // The middle of the cluster's part of the samples, ordered by brightness.
            let odd: Int = 2 * cluster + 1
            let position: Int = lastIndex * odd / (2 * clusters)
            return sorted[position]
        }
        var groups = [[PackageRGB]](repeating: [], count: clusters)
        for _ in 0..<12 {
            groups = [[PackageRGB]](repeating: [], count: clusters)
            for sample in samples {
                var best = 0
                var distance = Double.greatestFiniteMagnitude
                for (index, centre) in centres.enumerated() {
                    let candidate = sample.distance(centre)
                    if candidate < distance {
                        best = index
                        distance = candidate
                    }
                }
                groups[best].append(sample)
            }
            for (index, group) in groups.enumerated() where !group.isEmpty {
                centres[index] = PackageRGB.mean(group)
            }
        }
        var merged: [Share] = []
        for (centre, group) in zip(centres, groups).sorted(by: { $0.1.count > $1.1.count }) where !group.isEmpty {
            let share = Double(group.count) / Double(samples.count)
            if let index = merged.firstIndex(where: { $0.colour.distance(centre) < 0.09 }) {
                merged[index] = Share(colour: merged[index].colour, share: merged[index].share + share)
            } else {
                merged.append(Share(colour: centre, share: share))
            }
        }
        return merged.sorted { $0.share > $1.share }
    }

    /// The second colour: the most colourful or most different one with a visible share, else a darker main colour.
    static func accent(of palette: [Share]) -> PackageRGB? {
        guard let main = palette.first?.colour else {
            return nil
        }
        func weight(_ entry: Share) -> Double {
            let distance: Double = entry.colour.distance(main)
            let squared: Double = distance * distance
            let colourful: Double = 0.3 + entry.colour.chroma
            let visible: Double = entry.share.squareRoot()
            return squared * colourful * visible
        }
        let other = palette.dropFirst().filter { $0.share > 0.06 }.max { weight($0) < weight($1) }
        return other?.colour ?? main.scaled(0.7)
    }

    /// A dark package uses the black bag art, every other one the cream art.
    static func usesBlackArt(for main: PackageRGB) -> Bool {
        main.luma < 0.28
    }

    /// The bag art in the package's colour: it keeps the art's folds and light and changes the colour. The result has
    /// the art's own size; nil when no bitmap can be made. `art` must be the black art for `usesBlackArt`, else the
    /// cream art.
    static func tinted(art: CGImage, main: PackageRGB) -> CGImage? {
        guard var pixels = PixelImage(art, width: art.width, height: art.height) else {
            return nil
        }
        // The art's typical brightness, from the plain body above the label.
        var lumas: [Double] = []
        let top: Int = pixels.height * 60 / 340
        let bottom: Int = pixels.height * 115 / 340
        let left: Int = pixels.width * 40 / 250
        let right: Int = pixels.width * 210 / 250
        for y in top..<bottom {
            for x in left..<right {
                let (colour, alpha) = pixels.colour(x, y)
                if alpha > 0.9 {
                    lumas.append(colour.luma)
                }
            }
        }
        lumas.sort()
        guard !lumas.isEmpty else {
            return nil
        }
        let middle = max(lumas[lumas.count / 2], 0.05)
        // Never pure black or pure white, so the folds stay visible.
        var target = main
        if target.luma < 0.09 {
            let lift: Double = 0.09 - target.luma
            target = target.added(lift)
        } else if target.luma > 0.86 {
            let factor: Double = 0.86 / target.luma
            target = target.scaled(factor)
        }
        let black = usesBlackArt(for: main)
        for y in 0..<pixels.height {
            for x in 0..<pixels.width {
                let (colour, alpha) = pixels.colour(x, y)
                if alpha == 0 {
                    continue
                }
                let result: PackageRGB
                if black {
                    // Dark art: its highlights are added, not multiplied up.
                    let difference: Double = colour.luma - middle
                    let delta: Double = difference * 0.9
                    result = target.added(delta)
                } else {
                    let ratio: Double = colour.luma / middle
                    let factor: Double = pow(ratio, 1.6)
                    result = target.scaled(factor)
                }
                pixels.set(x, y, result, alpha: alpha)
            }
        }
        return pixels.cgImage
    }
}
