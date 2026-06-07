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

func captureScreenshot() -> [String: Any] {
    if #available(macOS 15.2, *) {
        let bounds = mainDisplayBounds()
        let result = blockingCaptureImage(in: bounds)
        switch result {
        case .success(let image):
            return encodeScreenshot(image: image, bounds: bounds)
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

private func encodeScreenshot(image: CGImage, bounds: CGRect) -> [String: Any] {
    let rep = NSBitmapImageRep(cgImage: image)
    guard let png = rep.representation(using: .png, properties: [:]) else {
        return [
            "ok": false,
            "error": "Could not encode the screen image.",
        ]
    }
    return [
        "ok": true,
        "imageUrl": "data:image/png;base64,\(png.base64EncodedString())",
        "width": image.width,
        "height": image.height,
        "screenWidth": Int(bounds.width.rounded()),
        "screenHeight": Int(bounds.height.rounded()),
    ]
}

func clickScreenshotPoint(command: [String: Any]) -> [String: Any] {
    guard let x = finiteNumber(command["x"]),
          let y = finiteNumber(command["y"]),
          let imageWidth = finiteNumber(command["imageWidth"]), imageWidth > 0,
          let imageHeight = finiteNumber(command["imageHeight"]), imageHeight > 0 else {
        return ["ok": false, "error": "click_point needs x, y, imageWidth, and imageHeight."]
    }
    let bounds = mainDisplayBounds()
    let point = CGPoint(
        x: bounds.minX + CGFloat(x) * bounds.width / CGFloat(imageWidth),
        y: bounds.minY + CGFloat(y) * bounds.height / CGFloat(imageHeight)
    )
    clickAt(point)
    return [
        "ok": true,
        "acted": "clicked",
        "x": Int(point.x.rounded()),
        "y": Int(point.y.rounded()),
    ]
}
