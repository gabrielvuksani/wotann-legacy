import Foundation
import ApplicationServices
import AppKit

// Read and act on the focused app's native UI through the Accessibility API. The tree read is the
// desktop perception (role + label + frame, bounded so a huge app cannot flood); the click resolves an
// element by role + title the same way the browser finds a target by role + name, then presses it (or
// clicks its center if it has no press action).

private let maxNodes = 240
private let maxDepth = 14

private func targetRunningApplication(_ named: String?) -> NSRunningApplication? {
    let workspace = NSWorkspace.shared
    if let named, !named.isEmpty {
        let wanted = named.trimmingCharacters(in: .whitespacesAndNewlines)
        let match = workspace.runningApplications.first {
            ($0.localizedName ?? "").caseInsensitiveCompare(wanted) == .orderedSame ||
                ($0.bundleIdentifier ?? "").caseInsensitiveCompare(wanted) == .orderedSame
        }
        return match
    }
    return workspace.frontmostApplication
}

// The app to operate: a named running app, or the frontmost one.
func targetApplication(_ named: String?) -> (pid: pid_t, name: String)? {
    guard let app = targetRunningApplication(named) else { return nil }
    return (app.processIdentifier, app.localizedName ?? named ?? "the app")
}

private func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success ? value : nil
}

private func stringValue(_ element: AXUIElement, _ key: String) -> String? {
    attribute(element, key) as? String
}

private func textualValue(_ element: AXUIElement, _ key: String) -> String? {
    guard let value = attribute(element, key) else { return nil }
    if let string = value as? String { return string }
    if let attributed = value as? NSAttributedString { return attributed.string }
    return nil
}

private func role(of element: AXUIElement) -> String {
    stringValue(element, kAXRoleAttribute as String) ?? "AXUnknown"
}

// The element's human label: a title, else a description, else a string value (trimmed, single line).
private func label(of element: AXUIElement) -> String {
    let raw = stringValue(element, kAXTitleAttribute as String)
        ?? stringValue(element, kAXDescriptionAttribute as String)
        ?? textualValue(element, kAXValueAttribute as String)
        ?? ""
    let line = raw.split(whereSeparator: \.isNewline).first.map(String.init) ?? raw
    return String(line.prefix(120)).trimmingCharacters(in: .whitespaces)
}

private func childElements(of element: AXUIElement) -> [AXUIElement] {
    var out: [AXUIElement] = []
    var seen = Set<CFHashCode>()
    func append(_ value: CFTypeRef?) {
        if let list = value as? [AXUIElement] {
            for child in list {
                let identity = CFHash(child)
                if !seen.contains(identity) {
                    seen.insert(identity)
                    out.append(child)
                }
            }
        } else if let value, CFGetTypeID(value) == AXUIElementGetTypeID() {
            let child = value as! AXUIElement
            let identity = CFHash(child)
            if !seen.contains(identity) {
                seen.insert(identity)
                out.append(child)
            }
        }
    }
    append(attribute(element, kAXChildrenAttribute as String))
    append(attribute(element, kAXVisibleChildrenAttribute as String))
    append(attribute(element, kAXContentsAttribute as String))
    return out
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

private func traversalRoots(appElement: AXUIElement) -> [AXUIElement] {
    let windows = (attribute(appElement, kAXWindowsAttribute as String) as? [AXUIElement]) ?? []
    return windows + [appElement]
}

func frontWindowFrame(app named: String?) -> (app: String, frame: CGRect)? {
    guard let (pid, name) = targetApplication(named) else { return nil }
    let appElement = AXUIElementCreateApplication(pid)
    if let focusedValue = attribute(appElement, kAXFocusedWindowAttribute as String) {
        let focused = focusedValue as! AXUIElement
        if let box = frame(of: focused), !box.isEmpty {
            return (name, box)
        }
    }
    let windows = (attribute(appElement, kAXWindowsAttribute as String) as? [AXUIElement]) ?? []
    for window in windows {
        if let box = frame(of: window), !box.isEmpty {
            return (name, box)
        }
    }
    return nil
}

private func windowRecord(_ window: AXUIElement, focusedWindow: AXUIElement?) -> [String: Any] {
    var record: [String: Any] = [
        "title": label(of: window),
        "focused": focusedWindow.map { CFEqual($0, window) } ?? false,
        "minimized": (attribute(window, kAXMinimizedAttribute as String) as? Bool) ?? false,
    ]
    if let box = frame(of: window), !box.isEmpty {
        record["x"] = Int(box.minX.rounded())
        record["y"] = Int(box.minY.rounded())
        record["width"] = Int(box.width.rounded())
        record["height"] = Int(box.height.rounded())
    }
    return record
}

// List running regular apps plus their visible Accessibility windows. This is desktop grounding: before
// choosing a target app/window, the model can inspect what exists instead of guessing from screenshots.
func listWindows() -> [String: Any] {
    guard accessibilityTrusted(prompt: true) else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to list app windows.", "needsPermission": "accessibility"]
    }
    let workspace = NSWorkspace.shared
    let frontPid = workspace.frontmostApplication?.processIdentifier
    let apps = workspace.runningApplications
        .filter { $0.activationPolicy == .regular && !$0.isTerminated && ($0.localizedName ?? "").isEmpty == false }
        .sorted {
            if $0.processIdentifier == frontPid { return true }
            if $1.processIdentifier == frontPid { return false }
            return ($0.localizedName ?? "").localizedCaseInsensitiveCompare($1.localizedName ?? "") == .orderedAscending
        }

    let records = apps.prefix(80).map { app -> [String: Any] in
        let appElement = AXUIElementCreateApplication(app.processIdentifier)
        let focusedWindow = attribute(appElement, kAXFocusedWindowAttribute as String).map { $0 as! AXUIElement }
        let windows = (attribute(appElement, kAXWindowsAttribute as String) as? [AXUIElement]) ?? []
        var record: [String: Any] = [
            "name": app.localizedName ?? "App",
            "pid": Int(app.processIdentifier),
            "frontmost": app.processIdentifier == frontPid,
            "active": app.isActive,
            "windowCount": windows.count,
            "windows": windows.prefix(12).map { windowRecord($0, focusedWindow: focusedWindow) },
        ]
        if let bundleIdentifier = app.bundleIdentifier {
            record["bundleId"] = bundleIdentifier
        }
        return record
    }
    return [
        "ok": true,
        "app": workspace.frontmostApplication?.localizedName ?? "",
        "apps": Array(records),
    ]
}

// Bring a running app/window forward before scroll/type/shortcut work. This is a focus operation only:
// it never launches an app and never clicks inside the window.
func focusWindow(app requestedApp: String?, title requestedTitle: String?) -> [String: Any] {
    guard accessibilityTrusted(prompt: true) else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to focus app windows.", "needsPermission": "accessibility"]
    }
    guard let requestedApp, !requestedApp.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
        return ["ok": false, "error": "Give the running app name or bundle id to focus."]
    }
    guard let app = targetRunningApplication(requestedApp) else {
        return ["ok": false, "error": "That app is not running: \(requestedApp)."]
    }
    let appName = app.localizedName ?? requestedApp
    let appElement = AXUIElementCreateApplication(app.processIdentifier)
    let windows = (attribute(appElement, kAXWindowsAttribute as String) as? [AXUIElement]) ?? []
    guard !windows.isEmpty else {
        return ["ok": false, "error": "Could not find a readable window for \(appName)."]
    }

    let title = requestedTitle?.trimmingCharacters(in: .whitespacesAndNewlines)
    let candidates: [AXUIElement]
    if let title, !title.isEmpty {
        candidates = windows.filter { label(of: $0).range(of: title, options: .caseInsensitive) != nil }
        if candidates.isEmpty {
            return ["ok": false, "error": "Could not find a \(appName) window matching \"\(title)\"."]
        }
        if candidates.count > 1 {
            let choices = candidates.prefix(6).map { "\"\(label(of: $0))\"" }
            return [
                "ok": false,
                "ambiguous": true,
                "error": "That matches \(candidates.count) \(appName) windows: \(choices.joined(separator: ", ")). Give a more exact window title.",
            ]
        }
    } else if let focusedValue = attribute(appElement, kAXFocusedWindowAttribute as String) {
        candidates = [focusedValue as! AXUIElement]
    } else {
        candidates = [windows.first!]
    }

    let window = candidates[0]
    let wasMinimized = (attribute(window, kAXMinimizedAttribute as String) as? Bool) ?? false
    if wasMinimized {
        _ = AXUIElementSetAttributeValue(window, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
    }
    _ = app.unhide()
    let activated = app.activate()
    let raised = AXUIElementPerformAction(window, kAXRaiseAction as CFString) == .success
    let focused = AXUIElementSetAttributeValue(appElement, kAXFocusedWindowAttribute as CFString, window) == .success
    _ = AXUIElementSetAttributeValue(window, kAXMainAttribute as CFString, kCFBooleanTrue)

    return [
        "ok": true,
        "app": appName,
        "activated": activated,
        "raised": raised,
        "focused": focused,
        "window": windowRecord(window, focusedWindow: window),
    ]
}

// Ask a running app's native close button to close one window. This intentionally does not choose Save,
// Delete, or Cancel if the app raises a sheet; the caller must inspect and handle that next.
func closeWindow(app requestedApp: String?, title requestedTitle: String?) -> [String: Any] {
    guard accessibilityTrusted(prompt: true) else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to close app windows.", "needsPermission": "accessibility"]
    }
    guard let app = targetRunningApplication(requestedApp) else {
        return ["ok": false, "error": requestedApp.map { "That app is not running: \($0)." } ?? "There is no frontmost app to close."]
    }
    let appName = app.localizedName ?? requestedApp ?? "the app"
    let appElement = AXUIElementCreateApplication(app.processIdentifier)
    let windows = (attribute(appElement, kAXWindowsAttribute as String) as? [AXUIElement]) ?? []
    guard !windows.isEmpty else {
        return ["ok": false, "error": "Could not find a readable window for \(appName)."]
    }

    let title = requestedTitle?.trimmingCharacters(in: .whitespacesAndNewlines)
    let candidates: [AXUIElement]
    if let title, !title.isEmpty {
        candidates = windows.filter { label(of: $0).range(of: title, options: .caseInsensitive) != nil }
        if candidates.isEmpty {
            return ["ok": false, "error": "Could not find a \(appName) window matching \"\(title)\"."]
        }
        if candidates.count > 1 {
            let choices = candidates.prefix(6).map { "\"\(label(of: $0))\"" }
            return [
                "ok": false,
                "ambiguous": true,
                "error": "That matches \(candidates.count) \(appName) windows: \(choices.joined(separator: ", ")). Give a more exact window title.",
            ]
        }
    } else if let focusedValue = attribute(appElement, kAXFocusedWindowAttribute as String) {
        candidates = [focusedValue as! AXUIElement]
    } else {
        candidates = [windows.first!]
    }

    let window = candidates[0]
    if (attribute(window, kAXMinimizedAttribute as String) as? Bool) == true {
        _ = AXUIElementSetAttributeValue(window, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
    }
    _ = app.unhide()
    _ = app.activate()
    _ = AXUIElementPerformAction(window, kAXRaiseAction as CFString)
    _ = AXUIElementSetAttributeValue(appElement, kAXFocusedWindowAttribute as CFString, window)
    _ = AXUIElementSetAttributeValue(window, kAXMainAttribute as CFString, kCFBooleanTrue)

    guard let closeValue = attribute(window, kAXCloseButtonAttribute as String),
          CFGetTypeID(closeValue) == AXUIElementGetTypeID() else {
        return ["ok": false, "error": "\(appName) window \"\(label(of: window))\" does not expose a native close button. Try Command-W after focusing it."]
    }
    let windowBeforeClose = windowRecord(window, focusedWindow: window)
    let closeButton = closeValue as! AXUIElement
    guard AXUIElementPerformAction(closeButton, kAXPressAction as CFString) == .success else {
        return ["ok": false, "error": "Could not press the close button for \(appName) window \"\(label(of: window))\"."]
    }

    return [
        "ok": true,
        "app": appName,
        "window": windowBeforeClose,
        "closedRequested": true,
    ]
}

// A macOS Open/Save dialog raised by a SANDBOXED app (TextEdit, Pages, most App Store apps) is hosted in
// a SEPARATE system process (com.apple.appkit.xpc.openAndSavePanelService), so it is invisible to the
// target app's own Accessibility tree - the agent reads the app and sees no dialog, then flails. Detect a
// live panel-service window so `readTree` can surface it. Best-effort: if the service is absent or its
// bundle id ever changes, this returns nil and the tree read is exactly as before (no regression).
private func openSavePanelWindow() -> (appName: String, kind: String, window: AXUIElement)? {
    let services = NSWorkspace.shared.runningApplications.filter { app in
        guard !app.isTerminated else { return false }
        return (app.bundleIdentifier ?? "").localizedCaseInsensitiveContains("openandsavepanelservice")
    }
    for service in services {
        let element = AXUIElementCreateApplication(service.processIdentifier)
        let windows = (attribute(element, kAXWindowsAttribute as String) as? [AXUIElement]) ?? []
        if let window = windows.first(where: { (frame(of: $0)?.isEmpty == false) }) {
            let kind = label(of: window).localizedCaseInsensitiveContains("save") ? "Save" : "Open"
            return (service.localizedName ?? "Open and Save Panel Service", kind, window)
        }
    }
    return nil
}

// Read the target app's accessibility tree into a flat, depth-tagged list of meaningful elements.
func readTree(app named: String?) -> [String: Any] {
    guard accessibilityTrusted(prompt: true) else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to read the screen.", "needsPermission": "accessibility"]
    }
    guard let (pid, name) = targetApplication(named) else {
        return ["ok": false, "error": named.map { "That app is not running: \($0)" } ?? "There is no frontmost app."]
    }
    let appElement = AXUIElementCreateApplication(pid)
    var elements: [[String: Any]] = []
    var seen = Set<CFHashCode>()
    for root in traversalRoots(appElement: appElement) {
        walk(root, depth: 0, seen: &seen, into: &elements)
        if elements.count >= maxNodes { break }
    }
    var result: [String: Any] = ["ok": true, "app": name, "elements": elements]
    // Surface a system Open/Save dialog blocking the app (it lives in a separate process, so it is not in
    // the tree above). Its buttons (Cancel, Open, Save, New Folder) are listed so the agent can see the
    // real blocker; the global Escape key dismisses it and Command-N opens a fresh document, both of which
    // cross the process boundary even though Accessibility clicks targeted at the app cannot.
    if let panel = openSavePanelWindow() {
        var panelElements: [[String: Any]] = []
        var panelSeen = Set<CFHashCode>()
        walk(panel.window, depth: 0, seen: &panelSeen, into: &panelElements)
        result["blockingDialog"] = [
            "kind": panel.kind,
            "note": "A macOS \(panel.kind) dialog is open in front of \(name), in a separate system process, so "
                + "it is not in elements. Dismiss it by clicking its Cancel button (desktop_click role AXButton "
                + "title Cancel) - Wotann presses it directly even though it is a separate process, which is more "
                + "reliable than the Escape key here. Then activate \(name) and press Command-N for a new document.",
            "elements": panelElements,
        ]
    }
    return result
}

private func walk(_ element: AXUIElement, depth: Int, seen: inout Set<CFHashCode>, into elements: inout [[String: Any]]) {
    if elements.count >= maxNodes || depth > maxDepth { return }
    let identity = CFHash(element)
    if seen.contains(identity) { return }
    seen.insert(identity)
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
        walk(child, depth: depth + 1, seen: &seen, into: &elements)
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
// a synthesized click at its center when it exposes no press action. Returns what it acted on (role +
// name + the element's center point) so the daemon can show the cursor's target on the Work Stage.
//
// Grounding gate: if the description matches MORE than one element, it refuses to act and asks the model
// to disambiguate, rather than guessing. Acting on the wrong one of several look-alikes is exactly how a
// computer-use agent does the wrong thing; refusing on ambiguity is the desktop analogue of the browser
// refusing an off-allowlist navigation, and it costs nothing because the read already shows the choices.
func clickElement(role wantedRole: String?, title wantedTitle: String?, app named: String?) -> [String: Any] {
    guard accessibilityTrusted(prompt: true) else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to act on the screen.", "needsPermission": "accessibility"]
    }
    guard let (pid, name) = targetApplication(named) else {
        return ["ok": false, "error": named.map { "That app is not running: \($0)" } ?? "There is no frontmost app to act on."]
    }
    let appElement = AXUIElementCreateApplication(pid)
    var matches: [AXUIElement] = []
    var seen = Set<CFHashCode>()
    for root in traversalRoots(appElement: appElement) {
        findAll(root, role: wantedRole, title: wantedTitle, depth: 0, seen: &seen, into: &matches)
        if matches.count >= 12 { break }
    }
    if matches.isEmpty {
        // The element is not in the app's own tree. A sandboxed app's Open/Save dialog lives in a separate
        // process, so its Cancel/Open/Save buttons never appear under the app - but they ARE pressable via
        // Accessibility, which works cross-process AND without the dialog being frontmost (unlike a
        // synthesized Escape key, which depends on focus and is unreliable here). Fall through to it.
        if let panel = openSavePanelWindow() {
            var panelMatches: [AXUIElement] = []
            var panelSeen = Set<CFHashCode>()
            findAll(panel.window, role: wantedRole, title: wantedTitle, depth: 0, seen: &panelSeen, into: &panelMatches)
            if panelMatches.count == 1 {
                let found = panelMatches[0]
                var target: [String: Any] = ["role": role(of: found), "name": label(of: found)]
                if let box = frame(of: found) { target["x"] = Int(box.midX); target["y"] = Int(box.midY) }
                if AXUIElementPerformAction(found, kAXPressAction as CFString) == .success {
                    return ["ok": true, "acted": "pressed", "app": "the \(panel.kind) dialog", "target": target]
                }
                return ["ok": false, "error": "Found \"\(label(of: found))\" in the \(panel.kind) dialog but could not press it."]
            }
            if panelMatches.count > 1 {
                let choices = panelMatches.prefix(6).map { "\(role(of: $0)) \"\(label(of: $0))\"" }
                return [
                    "ok": false,
                    "ambiguous": true,
                    "error": "That matches \(panelMatches.count) controls in the \(panel.kind) dialog: \(choices.joined(separator: ", ")). Say which one by its role and exact title.",
                ]
            }
        }
        return ["ok": false, "error": "Could not find that element in \(name)."]
    }
    if matches.count > 1 {
        let choices = matches.prefix(6).map { "\(role(of: $0)) \"\(label(of: $0))\"" }
        return [
            "ok": false,
            "ambiguous": true,
            "error": "That matches \(matches.count) elements in \(name): \(choices.joined(separator: ", ")). "
                + "Say which one by giving its role and exact title.",
        ]
    }
    let found = matches[0]
    let box = frame(of: found)
    var target: [String: Any] = ["role": role(of: found), "name": label(of: found)]
    if let box { target["x"] = Int(box.midX); target["y"] = Int(box.midY) }
    // Prefer the element's own press action (more reliable than a coordinate click).
    if AXUIElementPerformAction(found, kAXPressAction as CFString) == .success {
        return ["ok": true, "acted": "pressed", "app": name, "target": target]
    }
    if let box {
        let frontmostPid = NSWorkspace.shared.frontmostApplication?.processIdentifier
        if named != nil && frontmostPid != pid {
            return [
                "ok": false,
                "error": "That element in \(name) cannot be pressed through Accessibility, and Wotann will not coordinate-click a background app. Bring \(name) forward first, then try again.",
            ]
        }
        clickAt(CGPoint(x: box.midX, y: box.midY))
        return ["ok": true, "acted": "clicked", "app": name, "target": target]
    }
    return ["ok": false, "error": "That element cannot be pressed or located."]
}

// Set a native text-like control by Accessibility value instead of coordinate-clicking and typing. This
// is more precise for forms and can work against a named app without relying on visual coordinates.
func setElementValue(role wantedRole: String?, title wantedTitle: String?, value: String, app named: String?) -> [String: Any] {
    guard accessibilityTrusted(prompt: true) else {
        return ["ok": false, "error": "Wotann needs Accessibility permission to set screen fields.", "needsPermission": "accessibility"]
    }
    guard wantedRole != nil || wantedTitle != nil else {
        return ["ok": false, "error": "Give a role or title for the field to set."]
    }
    guard let (pid, name) = targetApplication(named) else {
        return ["ok": false, "error": named.map { "That app is not running: \($0)" } ?? "There is no frontmost app to act on."]
    }
    let appElement = AXUIElementCreateApplication(pid)
    var matches: [AXUIElement] = []
    var seen = Set<CFHashCode>()
    for root in traversalRoots(appElement: appElement) {
        findAll(root, role: wantedRole, title: wantedTitle, depth: 0, seen: &seen, into: &matches)
        if matches.count >= 12 { break }
    }
    if matches.isEmpty {
        return ["ok": false, "error": "Could not find that field in \(name)."]
    }
    if matches.count > 1 {
        let choices = matches.prefix(6).map { "\(role(of: $0)) \"\(label(of: $0))\"" }
        return [
            "ok": false,
            "ambiguous": true,
            "error": "That matches \(matches.count) fields in \(name): \(choices.joined(separator: ", ")). "
                + "Say which one by giving its role and exact title.",
        ]
    }
    let found = matches[0]
    let axError = AXUIElementSetAttributeValue(found, kAXValueAttribute as CFString, value as CFTypeRef)
    if axError != .success {
        return ["ok": false, "error": "That field in \(name) does not accept direct value setting."]
    }
    let box = frame(of: found)
    var target: [String: Any] = ["role": role(of: found), "name": label(of: found)]
    if let box { target["x"] = Int(box.midX); target["y"] = Int(box.midY) }
    return ["ok": true, "acted": "set value", "app": name, "target": target]
}

// Collect every element matching the role (optional) and title (case-insensitive contains), bounded so a
// pathological tree cannot stall. A matched element's subtree is not descended into, so a control and its
// own inner label do not count as two; this is what makes the ambiguity count meaningful.
private func findAll(
    _ element: AXUIElement, role wantedRole: String?, title wantedTitle: String?, depth: Int,
    seen: inout Set<CFHashCode>,
    into matches: inout [AXUIElement]
) {
    if depth > maxDepth || matches.count >= 12 { return }
    let identity = CFHash(element)
    if seen.contains(identity) { return }
    seen.insert(identity)
    let roleOk = wantedRole == nil || role(of: element).caseInsensitiveCompare(wantedRole!) == .orderedSame
    let titleOk = wantedTitle == nil || label(of: element).range(of: wantedTitle!, options: .caseInsensitive) != nil
    if roleOk && titleOk && (wantedRole != nil || wantedTitle != nil) {
        matches.append(element)
        return
    }
    for child in childElements(of: element) {
        findAll(child, role: wantedRole, title: wantedTitle, depth: depth + 1, seen: &seen, into: &matches)
    }
}
