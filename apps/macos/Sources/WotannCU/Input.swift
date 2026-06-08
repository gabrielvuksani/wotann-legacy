import Foundation
import AppKit
import CoreGraphics
import ApplicationServices

// Synthesize keyboard input through CGEvent: type a string (as Unicode, so layout does not matter) and
// press named keys (Return, Tab, Escape, arrows, Delete). Like the click path, this needs Accessibility
// permission; the daemon gates it behind consent.

func typeString(_ text: String) -> [String: Any] {
    guard accessibilityTrusted(prompt: true) else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to type.", "needsPermission": "accessibility"]
    }
    let source = CGEventSource(stateID: .hidSystemState)
    for character in text {
        var utf16 = Array(String(character).utf16)
        postUnicode(&utf16, source: source, keyDown: true)
        postUnicode(&utf16, source: source, keyDown: false)
    }
    return ["ok": true, "typed": text.count]
}

private func postUnicode(_ utf16: inout [UniChar], source: CGEventSource?, keyDown: Bool) {
    guard let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: keyDown) else { return }
    event.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
    event.post(tap: .cghidEventTap)
}

// A small set of named keys, mapped to their virtual keycodes (US layout; keycodes are physical, so
// this is layout-independent for these control keys).
private let keyCodes: [String: CGKeyCode] = [
    "return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51,
    "escape": 53, "esc": 53, "left": 123, "right": 124, "down": 125, "up": 126,
]

// A synthesized left click at a screen point, used when a found element exposes no press action.
func clickAt(_ point: CGPoint) {
    let source = CGEventSource(stateID: .hidSystemState)
    CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
    CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
}

func rightClickAt(_ point: CGPoint) {
    let source = CGEventSource(stateID: .hidSystemState)
    CGEvent(mouseEventSource: source, mouseType: .rightMouseDown, mouseCursorPosition: point, mouseButton: .right)?.post(tap: .cghidEventTap)
    CGEvent(mouseEventSource: source, mouseType: .rightMouseUp, mouseCursorPosition: point, mouseButton: .right)?.post(tap: .cghidEventTap)
}

func doubleClickAt(_ point: CGPoint) {
    let source = CGEventSource(stateID: .hidSystemState)
    for clickState in 1...2 {
        let down = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left)
        down?.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
        down?.post(tap: .cghidEventTap)
        let up = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left)
        up?.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
        up?.post(tap: .cghidEventTap)
        usleep(70_000)
    }
}

func dragAt(from start: CGPoint, to end: CGPoint) {
    let source = CGEventSource(stateID: .hidSystemState)
    CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: start, mouseButton: .left)?.post(tap: .cghidEventTap)
    CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: start, mouseButton: .left)?.post(tap: .cghidEventTap)
    for step in 1...12 {
        let t = CGFloat(step) / 12
        let point = CGPoint(x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t)
        CGEvent(mouseEventSource: source, mouseType: .leftMouseDragged, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
        usleep(10_000)
    }
    CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: end, mouseButton: .left)?.post(tap: .cghidEventTap)
}

func pressKey(_ key: String) -> [String: Any] {
    guard accessibilityTrusted(prompt: true) else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to press keys.", "needsPermission": "accessibility"]
    }
    guard let code = keyCodes[key.lowercased()] else {
        return ["ok": false, "error": "Unknown key: \(key). Known: \(keyCodes.keys.sorted().joined(separator: ", "))."]
    }
    let source = CGEventSource(stateID: .hidSystemState)
    CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true)?.post(tap: .cghidEventTap)
    CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)?.post(tap: .cghidEventTap)
    return ["ok": true, "pressed": key]
}

func scrollWheel(command: [String: Any]) -> [String: Any] {
    guard accessibilityTrusted(prompt: true) else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to scroll.", "needsPermission": "accessibility"]
    }

    let direction = ((command["direction"] as? String) ?? "down").lowercased()
    let rawAmount = (command["amount"] as? NSNumber)?.intValue ?? (command["amount"] as? Int) ?? 5
    let amount = min(max(rawAmount, 1), 20)
    var appName = NSWorkspace.shared.frontmostApplication?.localizedName ?? "the frontmost app"

    if let requested = command["app"] as? String, !requested.isEmpty {
        guard let (pid, name) = targetApplication(requested) else {
            return ["ok": false, "error": "That app is not running: \(requested)"]
        }
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
            return ["ok": false, "error": "Scrolling \(name) requires it to be the frontmost app. Bring it forward first, then try again."]
        }
        appName = name
    }

    let vertical: Int32
    let horizontal: Int32
    switch direction {
    case "up":
        vertical = Int32(amount)
        horizontal = 0
    case "down":
        vertical = -Int32(amount)
        horizontal = 0
    case "left":
        vertical = 0
        horizontal = Int32(amount)
    case "right":
        vertical = 0
        horizontal = -Int32(amount)
    default:
        return ["ok": false, "error": "Unknown scroll direction: \(direction). Known: up, down, left, right."]
    }

    let source = CGEventSource(stateID: .hidSystemState)
    guard let event = CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 2, wheel1: vertical, wheel2: horizontal, wheel3: 0) else {
        return ["ok": false, "error": "Could not create a scroll event."]
    }
    event.post(tap: .cghidEventTap)
    return ["ok": true, "acted": "scrolled", "app": appName, "direction": direction, "amount": amount]
}
