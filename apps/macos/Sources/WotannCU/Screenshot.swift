import AppKit
import CoreGraphics
import Foundation
import ScreenCaptureKit

private func mainDisplayBounds() -> CGRect {
    CGDisplayBounds(CGMainDisplayID())
}

private func finiteNumber(_ value: Any?) -> Double? {
    if let number = value as? NSNumber { return number.doubleValue }
    if let double = value as? Double { return double }
    if let int = value as? Int { return Double(int) }
    return nil
}

func captureScreenshot(command: [String: Any] = [:]) -> [String: Any] {
    if #available(macOS 15.2, *) {
        let target = screenshotTarget(command: command)
        if let failure = target.failure { return failure }
        let bounds = target.bounds
        let result = blockingCaptureImage(in: bounds)
        switch result {
        case .success(let image):
            return encodeScreenshot(image: image, bounds: bounds, app: target.app, command: command)
        case .failure(let error):
            return [
                "ok": false,
                "error": error.localizedDescription,
                "needsPermission": "screen_recording",
            ]
        }
    }
    return [
        "ok": false,
        "error": "Wotann needs macOS 15.2 or later to capture screen images with ScreenCaptureKit.",
    ]
}

private func screenshotTarget(command: [String: Any]) -> (bounds: CGRect, app: String?, failure: [String: Any]?) {
    let displayBounds = mainDisplayBounds()
    guard let requestedApp = command["app"] as? String, !requestedApp.isEmpty else {
        return (displayBounds, nil, nil)
    }
    // prompt:false - the capture itself needs Screen Recording; popping the Accessibility
    // dialog here would ask for the wrong permission mid-screenshot.
    guard accessibilityTrusted(prompt: false) else {
        return (
            displayBounds,
            nil,
            [
                "ok": false,
                "error": "Wotann needs Accessibility permission to locate the app window.",
                "needsPermission": "accessibility",
            ]
        )
    }
    guard let target = frontWindowFrame(app: requestedApp) ?? cgFrontWindowFrame(app: requestedApp) else {
        return (
            displayBounds,
            nil,
            [
                "ok": false,
                "error": "Could not find a visible window for \(requestedApp).",
            ]
        )
    }
    let bounds = target.frame.standardized.intersection(displayBounds)
    if bounds.isNull || bounds.isEmpty {
        return (
            displayBounds,
            nil,
            [
                "ok": false,
                "error": "\(target.app)'s front window is not on the main display.",
            ]
        )
    }
    return (bounds, target.app, nil)
}

private func cgFrontWindowFrame(app requestedApp: String) -> (app: String, frame: CGRect)? {
    guard let (pid, name) = targetApplication(requestedApp) else { return nil }
    guard let raw = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
        return nil
    }
    let candidates = raw.compactMap { info -> CGRect? in
        guard (info[kCGWindowOwnerPID as String] as? pid_t) == pid else { return nil }
        let layer = (info[kCGWindowLayer as String] as? Int) ?? 0
        guard layer == 0 else { return nil }
        let alpha = (info[kCGWindowAlpha as String] as? Double) ?? 1
        guard alpha > 0 else { return nil }
        guard let bounds = info[kCGWindowBounds as String] as? [String: Any] else { return nil }
        let x = finiteNumber(bounds["X"]) ?? finiteNumber(bounds["x"])
        let y = finiteNumber(bounds["Y"]) ?? finiteNumber(bounds["y"])
        let width = finiteNumber(bounds["Width"]) ?? finiteNumber(bounds["width"])
        let height = finiteNumber(bounds["Height"]) ?? finiteNumber(bounds["height"])
        guard let x, let y, let width, let height, width > 0, height > 0 else { return nil }
        return CGRect(x: x, y: y, width: width, height: height)
    }
    guard let frame = candidates.max(by: { $0.width * $0.height < $1.width * $1.height }) else { return nil }
    return (name, frame)
}

@available(macOS 15.2, *)
private func blockingCaptureImage(in rect: CGRect) -> Result<CGImage, Error> {
    let semaphore = DispatchSemaphore(value: 0)
    let state = ScreenshotCaptureState()
    SCScreenshotManager.captureImage(in: rect) { image, error in
        if let image {
            state.set(.success(image))
        } else {
            state.set(.failure(error ?? ScreenshotError.captureFailed))
        }
        semaphore.signal()
    }
    if semaphore.wait(timeout: .now() + 15) == .timedOut {
        return .failure(ScreenshotError.timedOut)
    }
    return state.result ?? .failure(ScreenshotError.captureFailed)
}

private final class ScreenshotCaptureState: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: Result<CGImage, Error>?

    var result: Result<CGImage, Error>? {
        lock.withLock { stored }
    }

    func set(_ result: Result<CGImage, Error>) {
        lock.withLock {
            stored = result
        }
    }
}

private enum ScreenshotError: LocalizedError {
    case captureFailed
    case timedOut

    var errorDescription: String? {
        switch self {
        case .captureFailed:
            "Wotann could not capture the screen."
        case .timedOut:
            "Timed out while capturing the screen."
        }
    }
}

// Optional bounded output for previews: `maxDim` caps the longest edge (in-memory downscale -
// nothing ever touches disk) and `format: "jpeg"` swaps the lossless PNG for a compact JPEG.
// Without those fields the capture is the untouched full-resolution PNG, as before. The
// returned width/height always describe the ENCODED image while screenX/Y/Width/Height stay
// the real screen geometry, so click_point's image-to-screen mapping holds at any scale.
private func encodeScreenshot(image: CGImage, bounds: CGRect, app: String?, command: [String: Any]) -> [String: Any] {
    let scaled = downscaledIfRequested(image: image, command: command)
    let rep = NSBitmapImageRep(cgImage: scaled)
    let wantsJpeg = (command["format"] as? String) == "jpeg"
    // 0.7 keeps Retina text readable while cutting roughly an order of magnitude off PNG bytes.
    let encoded = wantsJpeg
        ? rep.representation(using: .jpeg, properties: [.compressionFactor: 0.7])
        : rep.representation(using: .png, properties: [:])
    guard let encoded else {
        return [
            "ok": false,
            "error": "Could not encode the screen image.",
        ]
    }
    let mime = wantsJpeg ? "image/jpeg" : "image/png"
    var result: [String: Any] = [
        "ok": true,
        "imageUrl": "data:\(mime);base64,\(encoded.base64EncodedString())",
        "width": scaled.width,
        "height": scaled.height,
        "screenX": Int(bounds.minX.rounded()),
        "screenY": Int(bounds.minY.rounded()),
        "screenWidth": Int(bounds.width.rounded()),
        "screenHeight": Int(bounds.height.rounded()),
    ]
    if let app { result["app"] = app }
    return result
}

// Resample so the longest edge fits `maxDim`, preserving aspect. Degrades safely: any failure
// to build the scaling context returns the original image rather than failing the capture.
private func downscaledIfRequested(image: CGImage, command: [String: Any]) -> CGImage {
    guard let maxDim = finiteNumber(command["maxDim"]), maxDim >= 64 else { return image }
    let longest = Double(max(image.width, image.height))
    guard longest > maxDim else { return image }
    let scale = maxDim / longest
    let width = max(1, Int((Double(image.width) * scale).rounded()))
    let height = max(1, Int((Double(image.height) * scale).rounded()))
    guard let context = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: image.colorSpace ?? CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return image }
    context.interpolationQuality = .high
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage() ?? image
}

private func screenshotPoint(command: [String: Any], xKey: String, yKey: String, commandName: String) -> (point: CGPoint, failure: [String: Any]?) {
    guard let x = finiteNumber(command[xKey]),
          let y = finiteNumber(command[yKey]),
          let imageWidth = finiteNumber(command["imageWidth"]), imageWidth > 0,
          let imageHeight = finiteNumber(command["imageHeight"]), imageHeight > 0 else {
        return (.zero, ["ok": false, "error": "\(commandName) needs \(xKey), \(yKey), imageWidth, and imageHeight."])
    }
    let mainBounds = mainDisplayBounds()
    let originX = finiteNumber(command["screenX"]) ?? Double(mainBounds.minX)
    let originY = finiteNumber(command["screenY"]) ?? Double(mainBounds.minY)
    let screenWidth = finiteNumber(command["screenWidth"]).flatMap { $0 > 0 ? $0 : nil } ?? Double(mainBounds.width)
    let screenHeight = finiteNumber(command["screenHeight"]).flatMap { $0 > 0 ? $0 : nil } ?? Double(mainBounds.height)
    let bounds = CGRect(x: originX, y: originY, width: screenWidth, height: screenHeight)
    let point = CGPoint(
        x: bounds.minX + CGFloat(x) * bounds.width / CGFloat(imageWidth),
        y: bounds.minY + CGFloat(y) * bounds.height / CGFloat(imageHeight)
    )
    return (point, nil)
}

func clickScreenshotPoint(command: [String: Any]) -> [String: Any] {
    let scaled = screenshotPoint(command: command, xKey: "x", yKey: "y", commandName: "click_point")
    if let failure = scaled.failure { return failure }
    let point = scaled.point
    clickAt(point)
    return [
        "ok": true,
        "acted": "clicked",
        "x": Int(point.x.rounded()),
        "y": Int(point.y.rounded()),
    ]
}

func rightClickScreenshotPoint(command: [String: Any]) -> [String: Any] {
    let scaled = screenshotPoint(command: command, xKey: "x", yKey: "y", commandName: "right_click_point")
    if let failure = scaled.failure { return failure }
    let point = scaled.point
    rightClickAt(point)
    return [
        "ok": true,
        "acted": "right-clicked",
        "x": Int(point.x.rounded()),
        "y": Int(point.y.rounded()),
    ]
}

func doubleClickScreenshotPoint(command: [String: Any]) -> [String: Any] {
    let scaled = screenshotPoint(command: command, xKey: "x", yKey: "y", commandName: "double_click_point")
    if let failure = scaled.failure { return failure }
    let point = scaled.point
    doubleClickAt(point)
    return [
        "ok": true,
        "acted": "double-clicked",
        "x": Int(point.x.rounded()),
        "y": Int(point.y.rounded()),
    ]
}

func dragScreenshotPoint(command: [String: Any]) -> [String: Any] {
    let start = screenshotPoint(command: command, xKey: "fromX", yKey: "fromY", commandName: "drag_point")
    if let failure = start.failure { return failure }
    let end = screenshotPoint(command: command, xKey: "toX", yKey: "toY", commandName: "drag_point")
    if let failure = end.failure { return failure }
    dragAt(from: start.point, to: end.point)
    return [
        "ok": true,
        "acted": "dragged",
        "fromX": Int(start.point.x.rounded()),
        "fromY": Int(start.point.y.rounded()),
        "toX": Int(end.point.x.rounded()),
        "toY": Int(end.point.y.rounded()),
    ]
}
