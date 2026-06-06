import Foundation
import ApplicationServices
import AppKit

// Read and act on the focused app's native UI through the Accessibility API. The tree read is the
// desktop perception (role + label + frame, bounded so a huge app cannot flood); the click resolves an
// element by role + title the same way the browser finds a target by role + name, then presses it (or
// clicks its center if it has no press action).

private let maxNodes = 240
private let maxDepth = 14

// The app to operate: a named running app, or the frontmost one.
private func targetApp(_ named: String?) -> (pid: pid_t, name: String)? {
    let workspace = NSWorkspace.shared
    if let named, !named.isEmpty {
        let match = workspace.runningApplications.first {
            ($0.localizedName ?? "").caseInsensitiveCompare(named) == .orderedSame
        }
        guard let match else { return nil }
        return (match.processIdentifier, match.localizedName ?? named)
    }
    guard let front = workspace.frontmostApplication else { return nil }
    return (front.processIdentifier, front.localizedName ?? "the app")
}

private func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success ? value : nil
}

private func stringValue(_ element: AXUIElement, _ key: String) -> String? {
    attribute(element, key) as? String
}

private func role(of element: AXUIElement) -> String {
    stringValue(element, kAXRoleAttribute as String) ?? "AXUnknown"
}

// The element's human label: a title, else a description, else a string value (trimmed, single line).
private func label(of element: AXUIElement) -> String {
    let raw = stringValue(element, kAXTitleAttribute as String)
        ?? stringValue(element, kAXDescriptionAttribute as String)
        ?? (attribute(element, kAXValueAttribute as String) as? String)
        ?? ""
    let line = raw.split(whereSeparator: \.isNewline).first.map(String.init) ?? raw
    return String(line.prefix(120)).trimmingCharacters(in: .whitespaces)
}

private func childElements(of element: AXUIElement) -> [AXUIElement] {
    (attribute(element, kAXChildrenAttribute as String) as? [AXUIElement]) ?? []
}

private func frame(of element: AXUIElement) -> CGRect? {
    guard let positionValue = attribute(element, kAXPositionAttribute as String),
          let sizeValue = attribute(element, kAXSizeAttribute as String) else { return nil }
    var point = CGPoint.zero
    var size = CGSize.zero
    AXValueGetValue(positionValue as! AXValue, .cgPoint, &point)
    AXValueGetValue(sizeValue as! AXValue, .cgSize, &size)
    return CGRect(origin: point, size: size)
}

// Read the target app's accessibility tree into a flat, depth-tagged list of meaningful elements.
func readTree(app named: String?) -> [String: Any] {
    guard AXIsProcessTrusted() else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to read the screen.", "needsPermission": "accessibility"]
    }
    guard let (pid, name) = targetApp(named) else {
        return ["ok": false, "error": named.map { "That app is not running: \($0)" } ?? "There is no frontmost app."]
    }
    let root = AXUIElementCreateApplication(pid)
    var elements: [[String: Any]] = []
    walk(root, depth: 0, into: &elements)
    return ["ok": true, "app": name, "elements": elements]
}

private func walk(_ element: AXUIElement, depth: Int, into elements: inout [[String: Any]]) {
    if elements.count >= maxNodes || depth > maxDepth { return }
    let elementRole = role(of: element)
    let elementLabel = label(of: element)
    // Keep elements that carry meaning (a label) or are interactive; skip pure structural noise.
    if !elementLabel.isEmpty || isInteractive(elementRole) {
        var node: [String: Any] = ["role": elementRole, "name": elementLabel, "depth": depth]
        if let box = frame(of: element) {
            node["x"] = Int(box.midX); node["y"] = Int(box.midY)
        }
        elements.append(node)
    }
    for child in childElements(of: element) {
        if elements.count >= maxNodes { break }
        walk(child, depth: depth + 1, into: &elements)
    }
}

private func isInteractive(_ role: String) -> Bool {
    switch role {
    case "AXButton", "AXTextField", "AXTextArea", "AXCheckBox", "AXRadioButton",
         "AXPopUpButton", "AXLink", "AXMenuItem", "AXMenuButton", "AXComboBox", "AXSlider", "AXTab":
        return true
    default:
        return false
    }
}

// Find an element by role (optional) and title (case-insensitive contains), then press it. Falls back to
// a synthesized click at its center when it exposes no press action.
func clickElement(role wantedRole: String?, title wantedTitle: String?) -> [String: Any] {
    guard AXIsProcessTrusted() else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to act on the screen.", "needsPermission": "accessibility"]
    }
    guard let (pid, name) = targetApp(nil) else {
        return ["ok": false, "error": "There is no frontmost app to act on."]
    }
    let root = AXUIElementCreateApplication(pid)
    guard let found = find(root, role: wantedRole, title: wantedTitle, depth: 0) else {
        return ["ok": false, "error": "Could not find that element in \(name)."]
    }
    // Prefer the element's own press action (more reliable than a coordinate click).
    if AXUIElementPerformAction(found, kAXPressAction as CFString) == .success {
        return ["ok": true, "acted": "pressed", "app": name]
    }
    if let box = frame(of: found) {
        clickAt(CGPoint(x: box.midX, y: box.midY))
        return ["ok": true, "acted": "clicked", "app": name]
    }
    return ["ok": false, "error": "That element cannot be pressed or located."]
}

private func find(_ element: AXUIElement, role wantedRole: String?, title wantedTitle: String?, depth: Int) -> AXUIElement? {
    if depth > maxDepth { return nil }
    let roleOk = wantedRole == nil || role(of: element).caseInsensitiveCompare(wantedRole!) == .orderedSame
    let titleOk = wantedTitle == nil || label(of: element).range(of: wantedTitle!, options: .caseInsensitive) != nil
    if roleOk && titleOk && (wantedRole != nil || wantedTitle != nil) {
        return element
    }
    for child in childElements(of: element) {
        if let hit = find(child, role: wantedRole, title: wantedTitle, depth: depth + 1) { return hit }
    }
    return nil
}
