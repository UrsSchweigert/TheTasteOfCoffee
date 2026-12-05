import CoreGraphics
import Foundation

/// The main colours of a package and the shelf bag in them (M2-T156). Pure.
enum PackageColours {
    struct Share: Equatable, Sendable {
        let colour: PackageRGB
        let share: Double
    }

    /// The package's colours by their share of it, the largest first (k-means with a fixed start, so the same photo
    /// gives the same colours). Only pixels inside the mask count.
    static func palette(of image: CGImage, mask: CGImage) -> [Share] {
        let side = 96
        guard let pixels = PixelImage(image, width: side, height: side),
              let inside = PixelImage(mask, width: side, height: side) else {
            return []
        }
        var samples: [PackageRGB] = []
        for y in 0..<side {
            for x in 0..<side where inside.level(x, y) >= 200 {
                samples.append(pixels.colour(x, y).0)
            }
        }
        guard !samples.isEmpty else {
            return []
        }
        let sorted = samples.sorted { $0.luma < $1.luma }
        let clusters = 5
        var centres = (0..<clusters).map { sorted[(sorted.count - 1) * (2 * $0 + 1) / (2 * clusters)] }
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
            let distance = entry.colour.distance(main)
            return distance * distance * (0.3 + entry.colour.chroma) * entry.share.squareRoot()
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
        for y in (pixels.height * 60 / 340)..<(pixels.height * 115 / 340) {
            for x in (pixels.width * 40 / 250)..<(pixels.width * 210 / 250) {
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
            let lift = 0.09 - target.luma
            target = PackageRGB(r: target.r + lift, g: target.g + lift, b: target.b + lift)
        } else if target.luma > 0.86 {
            target = target.scaled(0.86 / target.luma)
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
                    let delta = (colour.luma - middle) * 0.9
                    result = PackageRGB(r: target.r + delta, g: target.g + delta, b: target.b + delta)
                } else {
                    result = target.scaled(pow(colour.luma / middle, 1.6))
                }
                pixels.set(x, y, result, alpha: alpha)
            }
        }
        return pixels.cgImage
    }
}
