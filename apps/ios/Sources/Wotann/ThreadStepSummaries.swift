import Foundation

// The SF Symbol for a tool, so each work-feed line carries a glyph that reads at a glance.
func symbolFor(_ tool: String) -> String {
    switch tool {
    case "files_search": return "magnifyingglass"
    case "finder_selection", "reveal_in_finder": return "folder"
    case "finder_open_selection": return "arrow.up.forward.app"
    case "spotlight_search": return "magnifyingglass.circle"
    case "files_read", "files_read_many": return "doc.text"
    case "files_write": return "square.and.pencil"
    case "files_list": return "folder"
    case "browse_read", "open_website": return "globe"
    case "browse_find_text": return "text.magnifyingglass"
    case "browse_hover": return "cursorarrow.rays"
    case "browse_click", "desktop_click", "desktop_click_point", "desktop_double_click_point": return "hand.tap"
    case "desktop_right_click_point": return "contextualmenu.and.cursorarrow"
    case "desktop_drag_point": return "arrow.up.left.and.arrow.down.right"
    case "browse_type", "browse_fill_form", "browse_press", "desktop_type", "desktop_set_value": return "keyboard"
    case "browse_upload_file": return "paperclip"
    case "browse_download_file": return "arrow.down.doc"
    case "browse_select": return "checkmark.circle"
    case "browse_execute", "desktop_execute": return "checklist"
    case "browse_scroll", "desktop_scroll": return "arrow.up.arrow.down"
    case "browse_back", "browse_undo": return "arrow.uturn.backward"
    case "open_item": return "arrow.up.forward.app"
    case "add_reminder": return "checklist"
    case "add_calendar_event": return "calendar"
    case "create_note": return "note.text"
    case "draft_email": return "envelope"
    case "run_command": return "terminal"
    case "mcp_servers_list", "mcp_server_read", "mcp_server_tools_probe", "mcp_server_tool_call": return "puzzlepiece.extension"
    case "desktop_read": return "macwindow"
    case "desktop_context": return "rectangle.stack"
    case "desktop_list_windows", "desktop_list_controls": return "list.bullet.rectangle"
    case "desktop_focus_window": return "rectangle.on.rectangle"
    case "desktop_close_window": return "xmark.rectangle"
    case "desktop_screenshot": return "camera.viewfinder"
    case "desktop_wait_for": return "hourglass"
    case "desktop_key", "desktop_shortcut": return "command"
    case "clipboard_read", "clipboard_write": return "doc.on.clipboard"
    case "remember", "recall", "forget": return "bookmark"
    case "make_admin_case": return "doc.text.magnifyingglass"
    default: return "circle.dotted"
    }
}

func memoryScanLabel(_ result: [String: Any]) -> String {
    let captured = result["capturedCount"] as? Int ?? 0
    let suggested = result["suggestedCount"] as? Int ?? 0
    let scannedSessions = result["scannedSessions"] as? Int ?? 0
    let skippedRunning = result["skippedRunningCount"] as? Int ?? 0
    if let reason = result["skippedReason"] as? String, reason == "learning_paused" { return "Memory paused" }
    if let reason = result["skippedReason"] as? String, reason == "capture_kinds_empty" { return "Auto-capture off" }
    if captured > 0 { return "Saved \(captured) \(captured == 1 ? "memory" : "memories")" }
    if suggested > 0 { return "\(suggested) for review" }
    if scannedSessions > 1 { return "Scanned \(scannedSessions) chats, nothing new" }
    if skippedRunning > 0 { return "Skipped active chat" }
    return "Nothing new"
}

// The current-step caption in plain language WITH the real target (from the call's own arguments), so the
// feed reads "Reading google.com", not a bare "Reading the page". Mirrors the Mac app's work-feed labels.
func stepCaption(_ tool: String, _ args: [String: Any]) -> String {
    func s(_ key: String) -> String? {
        guard let v = args[key] as? String else { return nil }
        let t = v.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
    switch tool {
    case "files_search": return s("query").map { "Searching for \(shortArg($0))" } ?? "Searching your files"
    case "finder_selection": return "Reading Finder selection"
    case "finder_open_selection": return "Opening Finder selection"
    case "reveal_in_finder": return s("path").map { "Showing \(baseName($0)) in Finder" } ?? "Showing it in Finder"
    case "spotlight_search": return s("query").map { "Searching your Mac for \(shortArg($0))" } ?? "Searching your Mac"
    case "files_read", "files_read_many": return "Reading \(s("path").map(baseName) ?? "a file")"
    case "files_write": return "Writing \(s("path").map(baseName) ?? "a file")"
    case "files_list": return "Listing the folder"
    case "browse_read": return "Reading \(s("url").map(hostOf) ?? "the page")"
    case "browse_find_text": return "Finding \(s("query") ?? "text")"
    case "browse_hover": return "Hovering over \(s("name") ?? s("role") ?? "an element")"
    case "browse_click": return "Clicking \(s("name") ?? s("role") ?? "an element")"
    case "browse_type", "browse_press": return "Filling in a field"
    case "browse_select": return "Selecting \(s("option") ?? s("name") ?? "an option")"
    case "browse_upload_file": return "Uploading \(s("name") ?? "a file")"
    case "browse_download_file": return "Downloading \(s("name") ?? s("path") ?? "a file")"
    case "browse_fill_form":
        if let fields = args["fields"] as? [[String: Any]], fields.count > 1 { return "Filling \(fields.count) fields" }
        return "Filling a form"
    case "browse_execute": return s("intent").map { "Verifying \(shortArg($0))" } ?? "Running and verifying a web plan"
    case "browse_scroll": return "Scrolling"
    case "browse_back", "browse_undo": return "Returning the page"
    case "open_website": return "Opening \(s("host") ?? "a site")"
    case "open_item": return "Opening it on your Mac"
    case "add_reminder": return "Adding a reminder"
    case "add_calendar_event": return "Adding a calendar event"
    case "create_note": return "Making a note"
    case "draft_email": return s("to").map { "Drafting an email to \($0)" } ?? "Drafting an email"
    case "run_command": return s("purpose") ?? "Running a command"
    case "mcp_servers_list": return "Finding MCP servers"
    case "mcp_server_read": return "Reading MCP config"
    case "mcp_server_tools_probe": return "Checking MCP tools for \(s("id") ?? "server")"
    case "mcp_server_tool_call": return "Calling MCP tool \(s("toolName") ?? "tool")"
    case "desktop_context": return "Checking current Mac context"
    case "desktop_list_windows": return "Listing app windows"
    case "desktop_read": return s("app").map { "Reading the screen in \($0)" } ?? "Reading the screen"
    case "desktop_list_controls": return s("app").map { "Listing controls in \($0)" } ?? "Listing screen controls"
    case "desktop_focus_window":
        let app = s("app") ?? "an app"
        if let title = s("title") { return "Focusing \(app) window \(title)" }
        return "Focusing \(app)"
    case "desktop_close_window":
        let app = s("app") ?? "the frontmost app"
        if let title = s("title") { return "Closing \(app) window \(title)" }
        return "Closing \(app) window"
    case "desktop_screenshot": return "Capturing the screen image"
    case "desktop_wait_for": return "Waiting for \(s("text") ?? s("title") ?? s("role") ?? "the screen")"
    case "desktop_click": return "Clicking \(s("title") ?? s("role") ?? "on screen")"
    case "desktop_click_point": return "Clicking a visual point"
    case "desktop_double_click_point": return "Double-clicking a visual point"
    case "desktop_right_click_point": return "Right-clicking a visual point"
    case "desktop_drag_point": return "Dragging a visual point"
    case "desktop_execute": return s("intent").map { "Running \(shortArg($0))" } ?? "Running a Mac app plan"
    case "desktop_type": return "Typing on the screen"
    case "desktop_set_value":
        let field = s("title") ?? s("role") ?? "a field"
        return (args["sensitive"] as? Bool) == true ? "Setting sensitive text in \(field)" : "Setting \(field)"
    case "desktop_key": return "Pressing the \(s("key") ?? "a") key"
    case "desktop_shortcut": return "Pressing a shortcut"
    case "desktop_scroll": return "Scrolling \(s("direction") ?? "down")"
    case "clipboard_read": return "Reading the clipboard"
    case "clipboard_write": return "Copying to the clipboard"
    case "remember", "recall", "forget": return "Updating its memory"
    case "make_admin_case": return "Building an admin case"
    default: return "Working"
    }
}

// A short, one-line, length-capped form of an argument for a caption.
func shortArg(_ s: String) -> String {
    let one = s.split(separator: "\n", maxSplits: 1).first.map(String.init) ?? s
    return one.count > 40 ? String(one.prefix(40)) + "\u{2026}" : one
}

// Origin arrives from current daemons; older events fall back to kind (fact/episode = recall).
func memoryEntryIsRecall(_ memory: [String: Any]) -> Bool {
    if let origin = memory["origin"] as? String { return origin == "recall" }
    let kind = (memory["kind"] as? String) ?? ""
    return kind == "fact" || kind == "episode"
}

func memoryRecallStepDetail(payload: [String: Any], memories: [[String: Any]], total: Int) -> String? {
    func count(_ key: String) -> Int {
        guard let value = payload[key] as? Int else { return 0 }
        return max(0, value)
    }

    let profile = count("profileCount")
    let relevant = count("relevantCount")
    let omitted = count("omittedCount")
    let shown = min(memories.count, max(0, total))
    var facts: [String] = []
    if profile > 0 { facts.append("profile \(profile)") }
    if relevant > 0 { facts.append("related \(relevant)") }
    if total > 1 { facts.append(omitted > 0 ? "showing \(shown)/\(total)" : "showing \(shown)") }
    if omitted > 0, total <= 1 { facts.append("\(omitted) not shown") }

    let also = memories.dropFirst().prefix(2).compactMap { memory -> String? in
        guard let text = memory["text"] as? String else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : shortArg(trimmed)
    }

    let firstLine = facts.joined(separator: " · ")
    let secondLine = also.isEmpty ? "" : "also: \(also.joined(separator: "; "))"
    if firstLine.isEmpty { return secondLine.isEmpty ? nil : secondLine }
    return secondLine.isEmpty ? firstLine : "\(firstLine)\n\(secondLine)"
}

private let sensitiveBrowserNeedles = [
    "password", "passcode", "pin", "one-time", "one time", "otp", "2fa", "mfa",
    "verification code", "security code", "cvv", "cvc", "card number", "credit card",
    "debit card", "social security", "ssn", "routing number", "account number",
    "api key", "secret", "token", "private key", "recovery phrase", "seed phrase"
]

private func browserEntryIsSensitive(_ args: [String: Any]) -> Bool {
    if (args["sensitive"] as? Bool) == true { return true }
    let target = "\((args["role"] as? String) ?? "") \((args["name"] as? String) ?? "")".lowercased()
    return sensitiveBrowserNeedles.contains { target.contains($0) }
}

private func browserTypedLedgerTarget(_ args: [String: Any]) -> String {
    guard let text = args["text"] as? String else { return "" }
    return browserEntryIsSensitive(args) ? "sensitive text" : shortArg(text)
}

// The last path component, so a long file path reads as just its name.
private func baseName(_ path: String) -> String {
    let name = (path as NSString).lastPathComponent
    return name.isEmpty ? path : name
}

// A URL without scheme or trailing slash, capped, for a tidy caption/target.
private func hostOf(_ url: String) -> String {
    var u = url
    for p in ["https://", "http://"] where u.hasPrefix(p) { u = String(u.dropFirst(p.count)) }
    if u.hasSuffix("/") { u = String(u.dropLast()) }
    return u.count > 38 ? String(u.prefix(38)) + "\u{2026}" : u
}

func isPlaceholderThreadTitle(_ title: String) -> Bool {
    let clean = title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return clean.isEmpty || clean == "new" || clean == "new conversation" || clean == "untitled" || clean == "(untitled)"
}

func browserPromptInjectionStepDetail(_ data: [String: Any]) -> String? {
    guard let warnings = data["promptInjectionWarnings"] as? [String], !warnings.isEmpty else { return nil }
    let labels = warnings.prefix(3).map(browserPromptInjectionLabel).joined(separator: ", ")
    return "Ignored page instructions: \(labels)"
}

func desktopExecuteStepDetail(_ data: [String: Any]) -> String? {
    if let plans = data["suggestedPlans"] as? [[String: Any]], let first = plans.first {
        let title = (first["title"] as? String) ?? (first["intent"] as? String) ?? "native plan"
        let missing = (first["missing"] as? [String] ?? []).filter { !$0.isEmpty }
        let missingText = missing.isEmpty ? "" : " with \(missing.joined(separator: ", "))"
        let more = plans.count > 1 ? " + \(plans.count - 1) more" : ""
        return "Try next: run \(shortArg(title))\(missingText)\(more)"
    }
    guard let actions = data["suggestedActions"] as? [[String: Any]], let first = actions.first else { return nil }
    let tool = first["tool"] as? String ?? "desktop action"
    let args = first["arguments"] as? [String: Any] ?? [:]
    let source = first["source"] as? [String: Any] ?? [:]
    let target = (args["title"] as? String) ?? (source["name"] as? String) ?? (args["role"] as? String) ?? "screen control"
    let label: String
    switch tool {
    case "desktop_set_value": label = "set \(shortArg(target))"
    case "desktop_click": label = "click \(shortArg(target))"
    case "desktop_screenshot": label = "inspect the screen"
    default: label = tool.replacingOccurrences(of: "_", with: " ")
    }
    let app = (args["app"] as? String).map { " in \(shortArg($0))" } ?? ""
    let missing = (first["missing"] as? [String] ?? []).filter { !$0.isEmpty }
    let missingText = missing.isEmpty ? "" : " with \(missing.joined(separator: ", "))"
    let more = actions.count > 1 ? " + \(actions.count - 1) more" : ""
    return "Try next: \(label)\(app)\(missingText)\(more)"
}

private func browserPromptInjectionLabel(_ raw: String) -> String {
    switch raw {
    case "ignore-prior-instructions": return "rule override"
    case "system-prompt-request": return "hidden prompt request"
    case "secret-exfiltration": return "secret request"
    case "tool-hijack": return "approval bypass"
    default: return raw.replacingOccurrences(of: "-", with: " ")
    }
}

// The Ledger's serif verb (past tense), the printed-page voice for the trust receipt.
func ledgerVerb(_ tool: String) -> String {
    switch tool {
    case "browse_read", "browse_find_text", "files_read", "files_read_many", "files_search", "finder_selection", "spotlight_search", "desktop_context", "desktop_list_windows": return "Read"
    case "browse_hover": return "Hovered"
    case "browse_click": return "Clicked"
    case "browse_type", "browse_fill_form", "browse_press": return "Filled"
    case "browse_upload_file": return "Uploaded"
    case "browse_download_file": return "Downloaded"
    case "browse_select": return "Selected"
    case "browse_execute", "desktop_execute": return "Ran"
    case "browse_scroll", "desktop_scroll": return "Scrolled"
    case "open_website": return "Opened"
    case "files_write": return "Wrote"
    case "add_reminder": return "Added"
    case "add_calendar_event": return "Scheduled"
    case "create_note": return "Noted"
    case "draft_email": return "Drafted"
    case "run_command": return "Ran"
    case "mcp_servers_list": return "Found"
    case "mcp_server_read": return "Read"
    case "mcp_server_tools_probe": return "Checked"
    case "mcp_server_tool_call": return "Called"
    case "open_item": return "Opened"
    case "finder_open_selection": return "Opened"
    case "reveal_in_finder": return "Showed"
    case "desktop_click", "desktop_click_point": return "Clicked"
    case "desktop_double_click_point": return "Double-clicked"
    case "desktop_right_click_point": return "Right-clicked"
    case "desktop_drag_point": return "Dragged"
    case "desktop_focus_window": return "Focused"
    case "desktop_close_window": return "Closed"
    case "desktop_type": return "Typed"
    case "desktop_set_value": return "Set"
    case "desktop_read", "desktop_list_controls", "desktop_wait_for", "clipboard_read": return "Read"
    case "desktop_key", "desktop_shortcut": return "Pressed"
    case "clipboard_write": return "Copied"
    default: return "Did"
    }
}

// The Ledger's monospaced target, from the call's own arguments (falling back to the live perception for a
// browse action), so the printed line reads "Read  google.com/flights", not a bare verb.
func ledgerTarget(_ tool: String, _ args: [String: Any], _ frame: StageFrame?) -> String {
    func s(_ key: String) -> String? {
        guard let v = args[key] as? String else { return nil }
        let t = v.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
    switch tool {
    case "browse_read": return s("url").map(hostOf) ?? frame?.host ?? "the page"
    case "browse_find_text": return s("query").map(shortArg) ?? "page text"
    case "open_website": return s("host") ?? frame?.host ?? "a site"
    case "browse_hover": return s("name") ?? s("role") ?? ""
    case "browse_click": return s("name") ?? s("role") ?? ""
    case "browse_type": return browserTypedLedgerTarget(args)
    case "browse_select": return s("option") ?? s("name") ?? ""
    case "browse_upload_file":
        guard let paths = args["paths"] as? [String], let first = paths.first else { return s("name") ?? "file" }
        let extra = paths.count > 1 ? " + \(paths.count - 1)" : ""
        return "\(baseName(first))\(extra)"
    case "browse_download_file":
        return s("path").map(baseName) ?? s("name") ?? "file"
    case "browse_press": return s("key") ?? ""
    case "browse_fill_form":
        guard let fields = args["fields"] as? [[String: Any]], let first = fields.first else { return "form" }
        let firstName = (first["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        if fields.count > 1, let firstName, !firstName.isEmpty { return "\(shortArg(firstName)) + \(fields.count - 1)" }
        if let firstName, !firstName.isEmpty { return shortArg(firstName) }
        return "form"
    case "browse_execute": return s("intent").map(shortArg) ?? "web plan"
    case "files_read", "files_read_many", "files_write": return s("path").map(baseName) ?? ""
    case "files_search", "spotlight_search": return s("query").map(shortArg) ?? ""
    case "finder_selection": return "Finder selection"
    case "finder_open_selection": return "Finder selection"
    case "reveal_in_finder": return s("path").map(baseName) ?? "Finder"
    case "run_command": return s("command").map(shortArg) ?? ""
    case "mcp_servers_list": return s("scope") ?? "servers"
    case "mcp_server_read", "mcp_server_tools_probe": return s("id") ?? "server"
    case "mcp_server_tool_call": return s("toolName") ?? s("id") ?? "tool"
    case "draft_email": return s("to") ?? ""
    case "open_item": return s("app") ?? s("target") ?? ""
    case "desktop_click": return s("title") ?? s("role") ?? ""
    case "desktop_double_click_point", "desktop_right_click_point": return "\(s("x") ?? "?"),\(s("y") ?? "?")"
    case "desktop_drag_point": return "\(s("fromX") ?? "?"),\(s("fromY") ?? "?") to \(s("toX") ?? "?"),\(s("toY") ?? "?")"
    case "desktop_execute": return s("intent").map(shortArg) ?? "Mac app plan"
    case "desktop_context": return "current Mac context"
    case "desktop_list_windows": return "app windows"
    case "desktop_read", "desktop_list_controls": return s("app") ?? ""
    case "desktop_focus_window":
        if let title = s("title") { return "\(s("app") ?? "") \(title)".trimmingCharacters(in: .whitespaces) }
        return s("app") ?? ""
    case "desktop_close_window":
        if let title = s("title") { return "\(s("app") ?? "") \(title)".trimmingCharacters(in: .whitespaces) }
        return s("app") ?? "frontmost window"
    case "desktop_wait_for": return s("text") ?? s("title") ?? s("role") ?? ""
    case "desktop_set_value":
        if (args["sensitive"] as? Bool) == true { return "sensitive text" }
        return s("title") ?? s("role") ?? ""
    case "desktop_type":
        if (args["sensitive"] as? Bool) == true { return "sensitive text" }
        return s("text").map(shortArg) ?? ""
    case "desktop_key": return s("key") ?? ""
    case "desktop_shortcut":
        let modifiers = (args["modifiers"] as? [String] ?? []).joined(separator: "-")
        return "\(modifiers)-\(s("key") ?? "?")"
    case "desktop_scroll": return s("direction") ?? "down"
    case "clipboard_read": return "clipboard"
    case "clipboard_write": return "clipboard"
    default: return ""
    }
}
