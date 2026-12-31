import CoreGraphics
import Foundation

/// Where the label of a shop's picture is cut (ADR 0124 point 4). Such a picture is mostly a studio photo, a product on
/// an even background, so the product is what differs from the border's colour: no foreground mask is asked for, and the
/// answer is the same on every device. The background never gets onto the bag, so the label is cut from well inside the
/// product.
enum ShopFront {
    /// A cell this far from the background (`PackageRGB.distance`) is product. Low, as a cream bag on white is close.
    static let threshold = 0.05
    /// The background is even when at least this share of the border is within `threshold` of its median colour.
    static let evenShare = 0.7
    /// A row or column belongs to the product from this share of product cells on: a flat drop shadow does not.
    static let leastShare = 0.08
    /// The part of the box the label stays in, and its width over the box's: angled sides and corners show background.
    static let coreWidthShare: CGFloat = 0.8
    static let heightMargin: CGFloat = 0.1
    static let widthShare: CGFloat = 0.72
    /// The tallest line and the lines next to it of at least this share of its height place the label: the brand.
    static let namingShare: CGFloat = 0.75
    /// How far above the placing words the label's middle is, over its height: a logo sits above the name.
    static let logoRoom: CGFloat = 0.1
    /// Where the middle of a label without words is, from the product's top: above its middle, where a bag has its brand.
    static let middle: CGFloat = 0.38
    /// Used without an even background (a lifestyle photo) or without a product on it: the centre of the picture.
    static let centre = CGRect(x: 0.15, y: 0.15, width: 0.7, height: 0.7)
    private static let grid = 200

    struct Product: Equatable {
        /// The box around the product, as fractions of the picture (origin top left).
        var box: CGRect
        /// The background's colour; nil when the box is the picture's centre.
        var background: PackageRGB?
    }

    static func product(of image: CGImage) -> Product? {
        guard let pixels = PixelImage(image, width: grid, height: grid) else {
            return nil
        }
        let last = grid - 1
        let border = (0...last).flatMap { i in
            [pixels.colour(i, 0).0, pixels.colour(i, last).0, pixels.colour(0, i).0, pixels.colour(last, i).0]
        }
        func median(_ channel: (PackageRGB) -> Double) -> Double {
            border.map(channel).sorted()[border.count / 2]
        }
        let background = PackageRGB(r: median { $0.r }, g: median { $0.g }, b: median { $0.b })
        let even = border.filter { $0.distance(background) <= threshold }.count
        guard Double(even) >= evenShare * Double(border.count) else {
            return Product(box: centre, background: nil)
        }
        var rows = [Int](repeating: 0, count: grid)
        var columns = [Int](repeating: 0, count: grid)
        for y in 0..<grid {
            for x in 0..<grid where pixels.colour(x, y).0.distance(background) > threshold {
                rows[y] += 1
                columns[x] += 1
            }
        }
        let least = Int((leastShare * Double(grid)).rounded())
        guard let top = rows.firstIndex(where: { $0 >= least }), let bottom = rows.lastIndex(where: { $0 >= least }),
              let left = columns.firstIndex(where: { $0 >= least }), let right = columns.lastIndex(where: { $0 >= least }) else {
            return Product(box: centre, background: nil)
        }
        let side = CGFloat(grid)
        let box = CGRect(
            x: CGFloat(left) / side,
            y: CGFloat(top) / side,
            width: CGFloat(right - left + 1) / side,
            height: CGFloat(bottom - top + 1) / side
        )
        return Product(box: box, background: background)
    }

    /// The part of `box` that is surely product.
    static func core(of box: CGRect) -> CGRect {
        box.insetBy(dx: box.width * (1 - coreWidthShare) / 2, dy: box.height * heightMargin)
    }

    /// The label's window inside the core of `box`: around the largest level lines of text on it, else above the
    /// middle. `aspect` is width over height in fractions of the picture, `pictureAspect` the picture's width over
    /// its height.
    static func window(in box: CGRect, words: [CGRect], aspect: CGFloat, pictureAspect: CGFloat) -> CGRect {
        let core = core(of: box)
        var width = min(box.width * widthShare, core.width)
        var height = width / aspect
        if height > core.height {
            height = core.height
            width = height * aspect
        }
        let lines = words.filter { line in
            core.contains(CGPoint(x: line.midX, y: line.midY)) && line.width * pictureAspect > line.height * 1.5
        }
        var centre = CGPoint(x: box.midX, y: box.minY + box.height * middle)
        if let words = naming(lines) {
            centre = CGPoint(x: words.midX, y: words.midY - height * logoRoom)
        }
        let left = min(max(centre.x - width / 2, core.minX), core.maxX - width)
        let top = min(max(centre.y - height / 2, core.minY), core.maxY - height)
        return CGRect(x: left, y: top, width: width, height: height)
    }

    /// The box of the tallest line and its neighbours of about its size; a large name further down is another block.
    private static func naming(_ lines: [CGRect]) -> CGRect? {
        guard let first = lines.max(by: { $0.height < $1.height }) else {
            return nil
        }
        var block = first
        var others = lines.filter { $0 != first && $0.height >= first.height * namingShare }
        while let next = others.firstIndex(where: { max($0.minY - block.maxY, block.minY - $0.maxY) <= first.height }) {
            block = block.union(others.remove(at: next))
        }
        return block
    }

    /// The colours of the product: those of the cells well inside the box that are not background, or of all of them
    /// for a product as pale as its background.
    static func palette(of image: CGImage, product: Product) -> [PackageColours.Share] {
        let side = PackageColours.sampleSide
        guard let pixels = PixelImage(image, width: side, height: side) else {
            return []
        }
        let core = core(of: product.box)
        func inCore(_ x: Int, _ y: Int) -> Bool {
            core.contains(CGPoint(x: (CGFloat(x) + 0.5) / CGFloat(side), y: (CGFloat(y) + 0.5) / CGFloat(side)))
        }
        if let background = product.background {
            var all = 0, differing = 0
            for y in 0..<side {
                for x in 0..<side where inCore(x, y) {
                    all += 1
                    differing += pixels.colour(x, y).0.distance(background) > threshold ? 1 : 0
                }
            }
            if differing * 2 >= all {
                return PackageColours.palette(of: image) { x, y in
                    inCore(x, y) && pixels.colour(x, y).0.distance(background) > threshold
                }
            }
        }
        return PackageColours.palette(of: image, include: inCore)
    }
}
