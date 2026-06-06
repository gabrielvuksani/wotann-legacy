import Foundation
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
