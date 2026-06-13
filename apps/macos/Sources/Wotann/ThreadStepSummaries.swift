import Foundation

func stepLabel(for tool: String) -> String {
    switch tool {
    case "files_search": return "Searching your files"
    case "files_read", "files_read_many": return "Reading a file"
    case "files_write": return "Writing a file"
    case "files_restore": return "Undoing a change"
    case "browse_read": return "Reading a web page"
    case "browse_find_text": return "Finding page text"
    case "browse_hover": return "Hovering on a page"
    case "browse_click": return "Clicking on a page"
    case "browse_type", "browse_fill_form", "browse_press": return "Filling in a form"
    case "browse_select": return "Choosing a page option"
    case "browse_upload_file": return "Uploading a file"
    case "browse_download_file": return "Downloading a file"
    case "browse_execute": return "Running and verifying a web plan"
    case "browse_scroll": return "Scrolling the page"
    case "browse_back", "browse_undo": return "Returning the page"
    case "remember", "recall", "forget": return "Updating its memory"
    case "update_artifact": return "Revising the document"
    case "make_admin_case": return "Building an admin case"
    case "open_item": return "Opening it on your Mac"
    case "add_reminder": return "Adding a reminder"
    case "add_calendar_event": return "Adding a calendar event"
    case "create_note": return "Making a note"
    case "draft_email": return "Drafting an email"
    case "run_command": return "Running a command"
    case "mcp_servers_list": return "Finding MCP servers"
    case "mcp_server_read": return "Reading MCP config"
    case "mcp_server_tools_probe": return "Checking MCP tools"
    case "mcp_server_tool_call": return "Calling an MCP tool"
    case "desktop_context": return "Checking current Mac context"
    case "desktop_read": return "Reading the screen"
    case "desktop_list_controls": return "Listing screen controls"
    case "desktop_focus_window": return "Focusing a window"
    case "desktop_close_window": return "Closing a window"
    case "desktop_screenshot": return "Capturing the screen"
    case "desktop_wait_for": return "Waiting for the screen"
    case "desktop_click", "desktop_click_point": return "Clicking on the screen"
    case "desktop_double_click_point": return "Double-clicking on the screen"
    case "desktop_right_click_point": return "Right-clicking on the screen"
    case "desktop_drag_point": return "Dragging on the screen"
    case "desktop_execute": return "Running a Mac app plan"
    case "desktop_type", "desktop_key": return "Typing on the screen"
    case "desktop_set_value": return "Setting a screen field"
    case "desktop_shortcut": return "Pressing a shortcut"
    case "desktop_scroll": return "Scrolling the screen"
    case "clipboard_read": return "Reading the clipboard"
    case "clipboard_write": return "Copying to the clipboard"
    case "finder_selection": return "Reading Finder selection"
    case "finder_open_selection": return "Opening Finder selection"
    case "spotlight_search": return "Searching your Mac"
    case "reveal_in_finder": return "Showing it in Finder"
    default: return "Working (\(tool))"
    }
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
        return "Try next: run \(shortFeedText(title))\(missingText)\(more)"
    }
    guard let actions = data["suggestedActions"] as? [[String: Any]], let first = actions.first else { return nil }
    let tool = first["tool"] as? String ?? "desktop action"
    let args = first["arguments"] as? [String: Any] ?? [:]
    let source = first["source"] as? [String: Any] ?? [:]
    let target = (args["title"] as? String) ?? (source["name"] as? String) ?? (args["role"] as? String) ?? "screen control"
    let label: String
    switch tool {
    case "desktop_set_value": label = "set \(shortFeedText(target))"
    case "desktop_click": label = "click \(shortFeedText(target))"
    case "desktop_screenshot": label = "inspect the screen"
    default: label = tool.replacingOccurrences(of: "_", with: " ")
    }
    let app = (args["app"] as? String).map { " in \(shortFeedText($0))" } ?? ""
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

// The plain-language intent for a native-app action - shown on the consent card and the Needs-you card
// so the user sees exactly what will happen ("Add a reminder: buy milk"), never just a tool name. The
// args come straight from the approval frame. Returns nil for tools that are not native-app actions.
func nativeActionSummary(_ name: String, _ args: [String: Any]) -> String? {
    func text(_ key: String) -> String? {
        guard let value = args[key] as? String, !value.isEmpty else { return nil }
        return value
    }
    switch name {
    case "add_reminder":
        let what = text("text") ?? "a reminder"
        if let due = text("due") { return "Add a reminder: \(what) (due \(due))" }
        return "Add a reminder: \(what)"
    case "add_calendar_event":
        let title = text("title") ?? "an event"
        if let start = text("start") { return "Add a calendar event: \(title) on \(start)" }
        return "Add a calendar event: \(title)"
    case "create_note":
        let label = text("title") ?? text("body") ?? "a note"
        return "Make a note: \(firstLine(label))"
    case "draft_email":
        let to = text("to") ?? "someone"
        if let subject = text("subject") { return "Draft an email to \(to): \(subject)" }
        return "Draft an email to \(to)"
    case "run_command":
        // The plain-language intent the agent must supply; the exact command shows underneath on the card.
        let purpose = text("purpose") ?? "Run a command"
        let secretEnv = (args["secretEnv"] as? [String] ?? []).filter { !$0.isEmpty }
        guard !secretEnv.isEmpty else { return purpose }
        return "\(purpose) using env \(secretEnv.joined(separator: ", "))"
    case "desktop_read":
        if let app = text("app") { return "Read what is on your screen in \(app)" }
        return "Read what is on your screen"
    case "desktop_context":
        return "Check which Mac app and window are currently in front"
    case "desktop_list_controls":
        if let app = text("app") { return "List actionable controls in \(app)" }
        return "List actionable controls on your screen"
    case "desktop_focus_window":
        let app = text("app") ?? "an app"
        if let title = text("title") { return "Bring \(app) window \(title) forward" }
        return "Bring \(app) forward"
    case "desktop_close_window":
        let app = text("app") ?? "the frontmost app"
        if let title = text("title") { return "Close \(app) window \(title)" }
        return "Close \(app) window"
    case "desktop_screenshot":
        return "Capture your screen as an image"
    case "desktop_wait_for":
        return "Wait for \(text("text") ?? text("title") ?? text("role") ?? "a control") on the screen"
    case "desktop_click":
        return "Click \(text("title") ?? text("role") ?? "an element") on the screen"
    case "desktop_click_point":
        return "Click a point from the screen image"
    case "desktop_double_click_point":
        return "Double-click a point from the screen image"
    case "desktop_right_click_point":
        return "Right-click a point from the screen image"
    case "desktop_drag_point":
        return "Drag between two points on the screen"
    case "desktop_execute":
        return "Run a Mac app plan: \(firstLine(text("intent") ?? "desktop task"))"
    case "desktop_type":
        if (args["sensitive"] as? Bool) == true { return "Type sensitive text on the screen" }
        if let typed = text("text") { return "Type on the screen: \(firstLine(typed))" }
        return "Type on the screen"
    case "desktop_set_value":
        let field = text("title") ?? text("role") ?? "a field"
        if (args["sensitive"] as? Bool) == true { return "Set sensitive text in \(field) on the screen" }
        if let value = text("value") { return "Set \(field) on the screen: \(firstLine(value))" }
        return "Set \(field) on the screen"
    case "desktop_key":
        return "Press the \(text("key") ?? "a") key"
    case "desktop_shortcut":
        return "Press \(shortcutSummary(args))"
    case "desktop_scroll":
        return "Scroll \(text("direction") ?? "down") on the screen"
    case "clipboard_read":
        return "Read your clipboard"
    case "clipboard_write":
        return "Copy to your clipboard"
    case "finder_selection":
        return "Read Finder selection"
    case "finder_open_selection":
        return "Open Finder selection"
    case "spotlight_search":
        if let query = text("query") { return "Search your Mac for \(firstLine(query))" }
        return "Search your Mac"
    default:
        return nil
    }
}

// The first line of a possibly-multi-line string, for a one-line consent label (the UI truncates width).
func firstLine(_ s: String) -> String {
    String(s.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).first ?? Substring(s))
}

func shortFeedText(_ s: String) -> String {
    let one = firstLine(s).trimmingCharacters(in: .whitespacesAndNewlines)
    return one.count > 46 ? String(one.prefix(46)) + "\u{2026}" : one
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
        return trimmed.isEmpty ? nil : shortFeedText(trimmed)
    }

    let firstLine = facts.joined(separator: " · ")
    let secondLine = also.isEmpty ? "" : "also: \(also.joined(separator: "; "))"
    if firstLine.isEmpty { return secondLine.isEmpty ? nil : secondLine }
    return secondLine.isEmpty ? firstLine : "\(firstLine)\n\(secondLine)"
}

func isPlaceholderThreadTitle(_ title: String) -> Bool {
    let clean = title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return clean.isEmpty || clean == "new conversation" || clean == "untitled" || clean == "(untitled)"
}

// What an open_item call is opening, for the consent card: "<target> in <app>", "<app>", or "<target>".
func openTarget(_ args: [String: Any]) -> String {
    let target = args["target"] as? String
    let app = args["app"] as? String
    if let target, let app { return "\(target) in \(app)" }
    return app ?? target ?? "an item"
}

func approvalSummary(_ data: [String: Any]) -> String {
    let name = data["name"] as? String ?? "do something"
    let args = data["arguments"] as? [String: Any] ?? [:]
    if name == "open_website", let host = args["host"] as? String {
        return "Open \(host)"
    }
    if name == "open_item" {
        return "Open \(openTarget(args))"
    }
    if let native = nativeActionSummary(name, args) {
        return native
    }
    if let path = args["path"] as? String {
        return "\(stepLabel(for: name).lowercased()): \(path)"
    }
    return stepLabel(for: name)
}

// The exact payload to show verbatim under the consent summary when seeing it matters for trust: the
// shell command for run_command, so the user approves the real "what", not just the agent's stated "why".
func approvalDetail(_ data: [String: Any]) -> String? {
    let name = data["name"] as? String ?? ""
    let args = data["arguments"] as? [String: Any] ?? [:]
    if name == "run_command", let command = args["command"] as? String, !command.isEmpty {
        let secretEnv = (args["secretEnv"] as? [String] ?? []).filter { !$0.isEmpty }
        guard !secretEnv.isEmpty else { return command }
        return "\(command)\nEnv: \(secretEnv.joined(separator: ", "))"
    }
    return nil
}

func friendly(_ error: Error) -> String {
    if let daemon = error as? DaemonError {
        switch daemon {
        case .http(let code): return "The daemon answered with status \(code)."
        case .rpc(let message): return message
        case .badResponse: return "The daemon sent something unexpected."
        }
    }
    return "Could not reach the daemon. Is it running (`bun run daemon`)?"
}
