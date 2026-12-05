import CoreGraphics
import Foundation

/// The package in a mask, measured on a coarse grid (M2-T156).
struct PackageShape: Sendable {
    static let grid = 200

    private let inside: [Bool]
    /// The share of the photo that is package.
    let area: Double
    /// The share of each border line of the photo that is package.
    let contact: Contact

    struct Contact: Equatable, Sendable {
        var top = 0.0
        var bottom = 0.0
        var left = 0.0
        var right = 0.0
    }

    init?(mask: CGImage) {
        let grid = PackageShape.grid
        guard let pixels = PixelImage(mask, width: grid, height: grid) else {
            return nil
        }
        var inside = [Bool](repeating: false, count: grid * grid)
        var count = 0
        for y in 0..<grid {
            for x in 0..<grid where pixels.level(x, y) > 127 {
                inside[y * grid + x] = true
                count += 1
            }
        }
        self.inside = inside
        area = Double(count) / Double(grid * grid)
        let last = grid - 1
        func share(_ index: (Int) -> Int) -> Double {
            Double((0..<grid).filter { inside[index($0)] }.count) / Double(grid)
        }
        contact = Contact(
            top: share { $0 },
            bottom: share { last * grid + $0 },
            left: share { $0 * grid },
            right: share { $0 * grid + last }
        )
    }

    private func isInside(_ x: Int, _ y: Int) -> Bool {
        inside[y * PackageShape.grid + x]
    }

    /// The box around every package cell, in grid cells (inclusive); nil for an empty mask.
    private var bounds: (x0: Int, x1: Int, y0: Int, y1: Int)? {
        var x0 = PackageShape.grid, x1 = -1, y0 = PackageShape.grid, y1 = -1
        for y in 0..<PackageShape.grid {
            for x in 0..<PackageShape.grid where isInside(x, y) {
                x0 = min(x0, x)
                x1 = max(x1, x)
                y0 = min(y0, y)
                y1 = max(y1, y)
            }
        }
        return x1 > x0 && y1 > y0 ? (x0, x1, y0, y1) : nil
    }

    /// The box pulled in, the emptiest side first, until every border is at least `share` package; as fractions of
    /// the photo (origin top left), with `kept`, the share of the outline's box that is left.
    func core(borderShare share: Double) -> (rect: CGRect, kept: Double)? {
        guard let box = bounds else {
            return nil
        }
        var (x0, x1, y0, y1) = box
        while x1 - x0 > 10 && y1 - y0 > 10 {
            func packageShare(_ range: ClosedRange<Int>, _ isPackage: (Int) -> Bool) -> Double {
                let found: Int = range.filter(isPackage).count
                return Double(found) / Double(range.count)
            }
            let borders: [Double] = [
                packageShare(y0...y1) { isInside(x0, $0) },
                packageShare(y0...y1) { isInside(x1, $0) },
                packageShare(x0...x1) { isInside($0, y0) },
                packageShare(x0...x1) { isInside($0, y1) }
            ]
            guard let lowest = borders.min(), lowest < share, let worst = borders.firstIndex(of: lowest) else {
                break
            }
            switch worst {
            case 0: x0 += 1
            case 1: x1 -= 1
            case 2: y0 += 1
            default: y1 -= 1
            }
        }
        let grid = CGFloat(PackageShape.grid)
        let columns: Int = x1 - x0 + 1
        let rows: Int = y1 - y0 + 1
        let boxColumns: Int = box.x1 - box.x0 + 1
        let boxRows: Int = box.y1 - box.y0 + 1
        let originX: CGFloat = CGFloat(x0) / grid
        let originY: CGFloat = CGFloat(y0) / grid
        let width: CGFloat = CGFloat(columns) / grid
        let height: CGFloat = CGFloat(rows) / grid
        let rect = CGRect(x: originX, y: originY, width: width, height: height)
        let kept: Double = Double(columns * rows) / Double(boxColumns * boxRows)
        return (rect, kept)
    }
}

extension CGImage {
    /// The part of the image inside `rect`, given as fractions with the origin at the top left.
    func cropping(toFractions rect: CGRect) -> CGImage? {
        let across = CGFloat(width)
        let down = CGFloat(height)
        let x: CGFloat = rect.minX * across
        let y: CGFloat = rect.minY * down
        let wide: CGFloat = rect.width * across
        let high: CGFloat = rect.height * down
        let pixels = CGRect(x: x, y: y, width: wide, height: high).integral
        return cropping(to: pixels)
    }
}
