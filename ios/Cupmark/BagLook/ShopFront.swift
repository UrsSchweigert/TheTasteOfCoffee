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
    /// Lines at least this share of the tallest line's height are not cut by the label: it grows, up to the box.
    static let wholeShare: CGFloat = 0.4
    /// Room beside such a line, as a share of the box: a line's box is measured tightly.
    static let padding: CGFloat = 0.02
    /// The pack's own colour is read at its edges, beside the print: this far in from the box's sides, over this width.
    static let edgeInset: CGFloat = 0.04
    static let edgeWidth: CGFloat = 0.12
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

    /// The label's window in `box`: around the largest level lines of text on it, else above the middle. It keeps to
    /// the core of the box and grows beyond it, never beyond the box, where a large line would be cut. `aspect` is width
    /// over height in fractions of the picture, `pictureAspect` the picture's width over its height.
    static func window(in box: CGRect, words: [CGRect], aspect: CGFloat, pictureAspect: CGFloat) -> CGRect {
        let core = core(of: box)
        var width = min(box.width * widthShare, core.width)
        if width / aspect > core.height {
            width = core.height * aspect
        }
        let lines = words.filter { line in
            box.contains(CGPoint(x: line.midX, y: line.midY)) && line.width * pictureAspect > line.height * 1.5
        }
        // The brand or name is looked for well inside the product.
        let inner = lines.filter { core.contains(CGPoint(x: $0.midX, y: $0.midY)) }
        guard let naming = naming(inner), let tallest = inner.map(\.height).max() else {
            let height = width / aspect
            let wanted: CGFloat = box.minY + box.height * middle - height / 2
            let top = min(max(wanted, core.minY), core.maxY - height)
            return CGRect(x: box.midX - width / 2, y: top, width: width, height: height)
        }
        let pad = CGSize(width: box.width * padding, height: box.height * padding / 2)
        func padded(_ rect: CGRect) -> CGRect {
            rect.insetBy(dx: -pad.width, dy: -pad.height).intersection(box)
        }
        /// The width of a window that holds `rect`, nil when no window in the box does.
        func holding(_ rect: CGRect) -> CGFloat? {
            let needed = max(width, padded(rect).width, padded(rect).height * aspect)
            return needed <= box.width && needed / aspect <= box.height ? needed : nil
        }
        func placed(_ required: CGRect, _ width: CGFloat) -> CGRect {
            let height = width / aspect
            let room = padded(required)
            let bounds = core.union(room).intersection(box)
            /// Centred on `wanted`, holding `low...high` where it can, and inside `least...most`.
            func start(_ wanted: CGFloat, _ length: CGFloat, _ low: CGFloat, _ high: CGFloat, _ least: CGFloat, _ most: CGFloat) -> CGFloat {
                let holding = min(max(wanted - length / 2, high - length), low)
                return length > most - least ? min(max(holding, most - length), least) : min(max(holding, least), most - length)
            }
            // A window wider or higher than the core may use the whole box.
            let across = width > bounds.width ? box : bounds
            let down = height > bounds.height ? box : bounds
            let x = start(required.midX, width, room.minX, room.maxX, across.minX, across.maxX)
            let y = start(naming.midY - height * logoRoom, height, room.minY, room.maxY, down.minY, down.maxY)
            return CGRect(x: x, y: y, width: width, height: height)
        }
        let large = lines.filter { $0.height >= tallest * wholeShare }.sorted { $0.height > $1.height }
        // A naming block that no window holds: its tallest line, as wide as the box at most.
        var required = naming
        if holding(required) == nil, let first = large.first {
            required = first
        }
        // No window holds it: the widest one that stays on the product, also for a box flatter than the label.
        var window = placed(required, holding(required) ?? min(box.width, box.height * aspect))
        var grown = true
        // A line is taken once: a union can come out a rounding step short of a line's end, and a line reaching past
        // the product is never held, so without this the same line would be taken for ever.
        var taken = 0
        while grown, taken < large.count {
            grown = false
            for line in large where window.intersects(line) && !window.insetBy(dx: -0.002, dy: -0.002).contains(line) {
                let both = required.union(line)
                if let wider = holding(both), !required.insetBy(dx: -1e-9, dy: -1e-9).contains(line) {
                    taken += 1
                    required = both
                    window = placed(both, wider)
                    grown = true
                    break
                }
            }
        }
        return window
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

    /// The colours of the product. The first is the pack's own, read at the edges of the box beside the print; the
    /// others are those of the cells well inside it, for the second colour.
    static func palette(of image: CGImage, product: Product) -> [PackageColours.Share] {
        let box = product.box
        let core = core(of: box)
        let edges = box.insetBy(dx: box.width * edgeInset, dy: box.height * heightMargin)
        let print = edges.insetBy(dx: box.width * edgeWidth, dy: 0)
        let pack = palette(of: image, background: product.background) { edges.contains($0) && !print.contains($0) }
        let inside = palette(of: image, background: product.background) { core.contains($0) }
        return Array(pack.prefix(1)) + inside
    }

    /// The colours of the cells in `area` that are not background, or of all of them for a pack as pale as its
    /// background.
    private static func palette(of image: CGImage, background: PackageRGB?, area: (CGPoint) -> Bool) -> [PackageColours.Share] {
        let side = PackageColours.sampleSide
        guard let pixels = PixelImage(image, width: side, height: side) else {
            return []
        }
        func inArea(_ x: Int, _ y: Int) -> Bool {
            area(CGPoint(x: (CGFloat(x) + 0.5) / CGFloat(side), y: (CGFloat(y) + 0.5) / CGFloat(side)))
        }
        if let background {
            var all = 0, differing = 0
            for y in 0..<side {
                for x in 0..<side where inArea(x, y) {
                    all += 1
                    differing += pixels.colour(x, y).0.distance(background) > threshold ? 1 : 0
                }
            }
            if differing * 2 >= all {
                return PackageColours.palette(of: image) { x, y in
                    inArea(x, y) && pixels.colour(x, y).0.distance(background) > threshold
                }
            }
        }
        return PackageColours.palette(of: image, include: inArea)
    }
}
