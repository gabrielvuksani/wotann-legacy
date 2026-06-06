#!/usr/bin/env swift
import AppKit
import Foundation

// Generates the Wotann brand icons from one definition so the mark is identical everywhere: a white W on
// the warm near-black square (Theme.ink). Run from the repo root:  swift apps/macos/tools/make-brand-icons.swift
// It writes the iOS app icon (full-bleed, the system masks the corners) and the macOS app icon (.icns, the
// ink square inset on the macOS icon grid). The in-app SwiftUI mark (BrandMark.swift) draws the same shape,
// so the icon and the in-app symbol always match. Regenerable; rerun after changing the mark.

let ink = NSColor(srgbRed: 0x1C / 255.0, green: 0x19 / 255.0, blue: 0x16 / 255.0, alpha: 1) // Theme.ink

let root = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : FileManager.default.currentDirectoryPath

// Draw the mark into a fresh bitmap of `px` pixels. fullBleed fills the whole square (iOS masks the
// corners itself); otherwise the ink square is inset on the macOS icon grid with transparent margins.
func renderMark(px: Int, fullBleed: Bool) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
        hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = NSSize(width: px, height: px)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let size = CGFloat(px)
    NSColor.clear.set()
    NSRect(x: 0, y: 0, width: size, height: size).fill()
    let rect: NSRect
    let radius: CGFloat
    if fullBleed {
        rect = NSRect(x: 0, y: 0, width: size, height: size)
        radius = 0
    } else {
        let margin = size * (100.0 / 1024.0) // the macOS icon grid leaves a margin around the rounded square
        rect = NSRect(x: margin, y: margin, width: size - 2 * margin, height: size - 2 * margin)
        radius = rect.width * (185.0 / 824.0) // the macOS continuous-corner radius ratio
    }
    ink.set()
    NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
    // The white W, centered in the ink square. Nudge down slightly so the cap-height glyph reads centered
    // (the type box has descent space the glyph does not use).
    let font = NSFont.systemFont(ofSize: rect.height * 0.50, weight: .bold)
    let str = NSAttributedString(string: "W", attributes: [.font: font, .foregroundColor: NSColor.white])
    let textSize = str.size()
    let origin = NSPoint(x: rect.midX - textSize.width / 2, y: rect.midY - textSize.height / 2 - rect.height * 0.012)
    str.draw(at: origin)
    NSGraphicsContext.restoreGraphicsState()
    return rep
}

func writePNG(_ rep: NSBitmapImageRep, to path: String) {
    try? FileManager.default.createDirectory(
        atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
    guard let data = rep.representation(using: .png, properties: [:]) else { fatalError("png encode failed: \(path)") }
    try! data.write(to: URL(fileURLWithPath: path))
    print("wrote \(path)")
}

// iOS: one full-bleed 1024 icon; the asset catalog masks the corners. Modern single-size appiconset.
let iosSet = "\(root)/apps/ios/Sources/Assets.xcassets/AppIcon.appiconset"
writePNG(renderMark(px: 1024, fullBleed: true), to: "\(iosSet)/icon-1024.png")
let iosContents = """
{
  "images" : [
    { "filename" : "icon-1024.png", "idiom" : "universal", "platform" : "ios", "size" : "1024x1024" }
  ],
  "info" : { "author" : "xcode", "version" : 1 }
}
"""
try! iosContents.write(toFile: "\(iosSet)/Contents.json", atomically: true, encoding: .utf8)
print("wrote \(iosSet)/Contents.json")
let catalogContents = "{\n  \"info\" : { \"author\" : \"xcode\", \"version\" : 1 }\n}\n"
try! catalogContents.write(
    toFile: "\(root)/apps/ios/Sources/Assets.xcassets/Contents.json", atomically: true, encoding: .utf8)

// macOS: an .icns built from the standard iconset sizes (inset on the icon grid).
let iconset = NSTemporaryDirectory() + "Wotann.AppIcon.iconset"
try? FileManager.default.removeItem(atPath: iconset)
let sizes: [(name: String, px: Int)] = [
    ("icon_16x16", 16), ("icon_16x16@2x", 32), ("icon_32x32", 32), ("icon_32x32@2x", 64),
    ("icon_128x128", 128), ("icon_128x128@2x", 256), ("icon_256x256", 256), ("icon_256x256@2x", 512),
    ("icon_512x512", 512), ("icon_512x512@2x", 1024),
]
for (name, px) in sizes { writePNG(renderMark(px: px, fullBleed: false), to: "\(iconset)/\(name).png") }
let icns = "\(root)/apps/macos/Resources/AppIcon.icns"
let proc = Process()
proc.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
proc.arguments = ["-c", "icns", iconset, "-o", icns]
try! proc.run()
proc.waitUntilExit()
print(proc.terminationStatus == 0 ? "wrote \(icns)" : "iconutil failed (\(proc.terminationStatus))")

// A 1024 preview to eyeball the mark before committing.
writePNG(renderMark(px: 512, fullBleed: false), to: NSTemporaryDirectory() + "wotann-mark-preview.png")
print("preview: \(NSTemporaryDirectory())wotann-mark-preview.png")
