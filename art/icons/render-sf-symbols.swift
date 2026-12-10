// Render the SF Symbols that stay (docs/design/icon-system.md section 2) to 96 px PNGs with
// transparent background, so the preview sheet can tint them like the new icons.
// Usage: swift art/icons/render-sf-symbols.swift art/icons/reference/sf
// Regular weight, 80 px in a 96 px square: the size of a 24 pt icon box drawn at 20 pt.
import AppKit

let names = ["chevron.right", "checkmark", "camera", "info.circle", "arrow.clockwise", "bubble.left", "sparkle", "text.book.closed", "globe"]
let outDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
let side = 96
let config = NSImage.SymbolConfiguration(pointSize: 80, weight: .regular)
for name in names {
    guard let base = NSImage(systemSymbolName: name, accessibilityDescription: nil),
          let image = base.withSymbolConfiguration(config),
          let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
          let context = NSGraphicsContext(bitmapImageRep: rep)
    else { print("skipped \(name)"); continue }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    let size = image.size
    let scale = min(1, CGFloat(side) / size.width, CGFloat(side) / size.height)
    let w = size.width * scale
    let h = size.height * scale
    image.draw(in: NSRect(x: (CGFloat(side) - w) / 2, y: (CGFloat(side) - h) / 2, width: w, height: h))
    NSGraphicsContext.restoreGraphicsState()
    guard let data = rep.representation(using: .png, properties: [:]) else { continue }
    try? data.write(to: URL(fileURLWithPath: "\(outDir)/\(name).png"))
}
print("done")
