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

private let shortcutKeyCodes: [String: CGKeyCode] = keyCodes.merging([
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19,
    "3": 20, "4": 21, "6": 22, "5": 23, "equal": 24, "=": 24, "9": 25, "7": 26,
    "minus": 27, "-": 27, "8": 28, "0": 29, "rightbracket": 30, "]": 30, "o": 31,
    "u": 32, "leftbracket": 33, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38, "quote": 39,
    "'": 39, "k": 40, "semicolon": 41, ";": 41, "backslash": 42, "\\": 42, "comma": 43,
    ",": 43, "slash": 44, "/": 44, "n": 45, "m": 46, "period": 47, ".": 47, "grave": 50,
    "`": 50,
]) { current, _ in current }

private let shortcutModifierFlags: [String: CGEventFlags] = [
    "command": .maskCommand, "cmd": .maskCommand, "control": .maskControl, "ctrl": .maskControl,
    "option": .maskAlternate, "alt": .maskAlternate, "shift": .maskShift,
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

func pressShortcut(command: [String: Any]) -> [String: Any] {
    guard accessibilityTrusted(prompt: true) else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to press shortcuts.", "needsPermission": "accessibility"]
    }
    let key = ((command["key"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard let code = shortcutKeyCodes[key] else {
        return ["ok": false, "error": "Unknown shortcut key: \(key). Use a letter, digit, punctuation key, or one of: \(keyCodes.keys.sorted().joined(separator: ", "))."]
    }
    let rawModifiers = (command["modifiers"] as? [Any] ?? []).compactMap { ($0 as? String)?.lowercased() }
    guard !rawModifiers.isEmpty else {
        return ["ok": false, "error": "desktop_shortcut needs at least one modifier."]
    }
    var flags: CGEventFlags = []
    var normalized: [String] = []
    for modifier in rawModifiers {
        guard let flag = shortcutModifierFlags[modifier] else {
            return ["ok": false, "error": "Unknown shortcut modifier: \(modifier). Known: command, shift, option, control."]
        }
        flags.insert(flag)
        let label: String
        switch modifier {
        case "cmd": label = "command"
        case "ctrl": label = "control"
        case "alt": label = "option"
        default: label = modifier
        }
        if !normalized.contains(label) { normalized.append(label) }
    }

    let source = CGEventSource(stateID: .hidSystemState)
    let down = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true)
    down?.flags = flags
    down?.post(tap: .cghidEventTap)
    let up = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)
    up?.flags = flags
    up?.post(tap: .cghidEventTap)
    return ["ok": true, "acted": "pressed shortcut", "key": key, "modifiers": normalized]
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
