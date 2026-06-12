import SwiftUI

// The live work feed: one step per thing the agent does, so the user sees EVERYTHING (every tool call,
// every result, and the agent's thinking between actions) as it happens. The addictive "watch it work"
// surface, in the app's restrained voice. Built from the daemon's tool_call / tool_result /
// model_response frames, all of which already carry the turnId and the real arguments.

// How a step is rendered, and how it evolves: a step starts thinking or running and settles to ok or
// failed once its result arrives, so the feed shows progress, not a flat list. `note` is for the quiet
// asides (a retry, a verify pass, your own approval).
enum StepTone: Hashable { case thinking, running, ok, failed, note }

// One line in a turn's work feed: a symbol, a specific plain-language label naming the REAL target (so
// you read "Read google.com/flights", not "Reading a web page"), an optional verbatim detail (the shell
// command for run_command), and its live state. `callId` ties a tool_call to its tool_result so the row
// can flip from running to ok/failed in place.
struct TurnStep: Identifiable, Hashable {
    let id = UUID()
    var callId: String?
    var symbol: String
    var text: String
    var detail: String?
    var browserPlan: BrowserPlanReceipt?
    var toolName: String?
    var tone: StepTone

    init(symbol: String, text: String, detail: String? = nil, browserPlan: BrowserPlanReceipt? = nil, toolName: String? = nil, tone: StepTone = .ok, callId: String? = nil) {
        self.symbol = symbol
        self.text = text
        self.detail = detail
        self.browserPlan = browserPlan
        self.toolName = toolName
        self.tone = tone
        self.callId = callId
    }
}

// Build a feed step from a tool call's name + arguments. The step starts `.running`; its tool_result
// later flips it to `.ok` or `.failed`. The label names the concrete target from the call's own args.
func toolCallStep(name: String, args: [String: Any], callId: String?) -> TurnStep {
    let described = describeToolCall(name: name, args: args)
    return TurnStep(symbol: described.symbol, text: described.text, detail: described.detail, toolName: name, tone: .running, callId: callId)
}

// The agent's narration before it acts, shown as a quiet "thinking" line so the reasoning is visible,
// not just the actions. Only the intermediate narration (a round that also calls a tool) becomes a step;
// the final answer is the answer, not a thinking line.
func thinkingStep(_ text: String) -> TurnStep {
    TurnStep(symbol: "sparkles", text: clipThought(text), tone: .thinking)
}

// A short, settled aside (retry / verification / approval / memory) that is not a tool call but still
// belongs in the feed so nothing the agent does is hidden.
func noteStep(symbol: String, text: String, tone: StepTone = .note, detail: String? = nil) -> TurnStep {
    TurnStep(symbol: symbol, text: text, detail: detail, tone: tone)
}

// The symbol + specific label + optional verbatim detail for a tool call, drawn from its own arguments.
// One place, so the work feed, the live now-line, and any other surface read identically.
func describeToolCall(name: String, args: [String: Any]) -> (symbol: String, text: String, detail: String?) {
    func s(_ key: String) -> String? {
        guard let value = args[key] as? String else { return nil }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
    switch name {
    case "files_search":
        return ("magnifyingglass", s("query").map { "Searched your files for \(quoted($0))" } ?? "Searched your files", nil)
    case "files_read", "files_read_many":
        if let p = s("path") { return ("doc.text", "Read \(lastComponent(p))", nil) }
        if let paths = args["paths"] as? [String], let first = paths.first {
            let extra = paths.count > 1 ? " +\(paths.count - 1)" : ""
            return ("doc.text", "Read \(lastComponent(first))\(extra)", nil)
        }
        return ("doc.text", "Read a file", nil)
    case "files_write":
        return ("square.and.pencil", "Wrote \(lastComponent(s("path") ?? "a file"))", nil)
    case "files_list":
        return ("folder", s("path").map { "Listed \(lastComponent($0))" } ?? "Listed the folder", nil)
    case "files_restore":
        return ("arrow.uturn.backward", "Undid a change", nil)
    case "browse_read":
        return ("globe", "Read \(hostPath(s("url") ?? "a page"))", nil)
    case "browse_find_text":
        return ("text.magnifyingglass", "Found \(quoted(s("query") ?? "page text"))", nil)
    case "browse_hover":
        return ("cursorarrow.rays", "Hovered over \(quoted(s("name") ?? s("role") ?? "an element"))", nil)
    case "browse_click":
        return ("hand.tap", "Clicked \(quoted(s("name") ?? s("role") ?? "an element"))", nil)
    case "browse_type":
        return ("keyboard", browserTypedLabel(args) ?? "Filled in a field", nil)
    case "browse_select":
        return ("checkmark.circle", "Selected \(quoted(s("option") ?? s("name") ?? "an option"))", nil)
    case "browse_upload_file":
        let paths = args["paths"] as? [String] ?? []
        let target = s("name") ?? s("role") ?? "file picker"
        return ("paperclip", "Uploaded \(paths.count) \(paths.count == 1 ? "file" : "files") to \(quoted(target))", nil)
    case "browse_download_file":
        let target = s("name") ?? s("role") ?? "download"
        return ("arrow.down.doc", "Downloaded from \(quoted(target))", s("path").map(lastComponent))
    case "browse_press":
        return ("keyboard", "Pressed the \(s("key") ?? "a") key on the page", nil)
    case "browse_fill_form":
        let fields = args["fields"] as? [[String: Any]] ?? []
        if let first = fields.first, let name = first["name"] as? String, !name.isEmpty {
            let extra = fields.count > 1 ? " +\(fields.count - 1)" : ""
            return ("keyboard", "Filled \(quoted(name))\(extra)", nil)
        }
        return ("keyboard", fields.isEmpty ? "Filled a form" : "Filled \(fields.count) fields", nil)
    case "browse_execute":
        return ("checklist", s("intent").map { "Ran \(quoted($0))" } ?? "Ran a web plan", nil)
    case "browse_scroll":
        return ("arrow.down", "Scrolled the page", nil)
    case "browse_back", "browse_undo":
        return ("arrow.uturn.backward", "Returned the page", nil)
    case "open_website":
        return ("globe", "Opened \(s("host") ?? "a site")", nil)
    case "remember":
        return ("bookmark", s("text").map { "Remembered \(quoted($0))" } ?? "Saved a memory", nil)
    case "recall":
        return ("bookmark", s("query").map { "Recalled \(quoted($0))" } ?? "Searched its memory", nil)
    case "forget":
        return ("bookmark", "Forgot a memory", nil)
    case "update_artifact":
        return ("square.and.pencil", "Revised the document", nil)
    case "make_admin_case":
        return ("doc.text.magnifyingglass", "Built an admin case", nil)
    case "make_comparison":
        return ("tablecells", "Built a comparison", nil)
    case "open_item":
        return ("arrow.up.forward.app", "Opened \(openTarget(args))", nil)
    case "run_command":
        return ("terminal", s("purpose") ?? "Ran a command", s("command"))
    case "mcp_servers_list":
        return ("puzzlepiece.extension", "Found MCP servers", nil)
    case "mcp_server_read":
        return ("puzzlepiece.extension", "Read MCP config \(quoted(s("id") ?? "server"))", nil)
    case "mcp_server_tools_probe":
        return ("puzzlepiece.extension", "Checked MCP tools for \(quoted(s("id") ?? "server"))", s("purpose"))
    case "mcp_server_tool_call":
        return ("puzzlepiece.extension", "Called MCP tool \(quoted(s("toolName") ?? "tool"))", s("purpose"))
    case "add_reminder":
        return ("checklist", nativeActionSummary(name, args) ?? "Added a reminder", nil)
    case "add_calendar_event":
        return ("calendar", nativeActionSummary(name, args) ?? "Added a calendar event", nil)
    case "create_note":
        return ("note.text", nativeActionSummary(name, args) ?? "Made a note", nil)
    case "draft_email":
        return ("envelope", nativeActionSummary(name, args) ?? "Drafted an email", nil)
    case "desktop_read":
        return ("macwindow", s("app").map { "Read the screen in \($0)" } ?? "Read what is on the screen", nil)
    case "desktop_context":
        return ("rectangle.stack", "Checked current Mac context", nil)
    case "desktop_list_controls":
        return ("list.bullet.rectangle", s("app").map { "Listed screen controls in \($0)" } ?? "Listed screen controls", nil)
    case "desktop_focus_window":
        let app = s("app") ?? "an app"
        let title = s("title").map { " window \(quoted($0))" } ?? ""
        return ("rectangle.on.rectangle", "Focused \(app)\(title)", nil)
    case "desktop_close_window":
        let app = s("app") ?? "the frontmost app"
        let title = s("title").map { " window \(quoted($0))" } ?? " window"
        return ("xmark.rectangle", "Closed \(app)\(title)", nil)
    case "desktop_screenshot":
        return ("camera.viewfinder", "Captured the screen image", nil)
    case "desktop_wait_for":
        return ("hourglass", s("text").map { "Waited for \($0)" } ?? "Waited for a screen change", nil)
    case "desktop_click":
        return ("cursorarrow.click", "Clicked \(quoted(s("title") ?? s("role") ?? "on the screen"))", nil)
    case "desktop_click_point":
        return ("cursorarrow.rays", "Clicked a visual point on the screen", nil)
    case "desktop_double_click_point":
        return ("hand.tap", "Double-clicked a visual point on the screen", nil)
    case "desktop_right_click_point":
        return ("contextualmenu.and.cursorarrow", "Right-clicked a visual point on the screen", nil)
    case "desktop_drag_point":
        return ("arrow.up.left.and.arrow.down.right", "Dragged on the screen", nil)
    case "desktop_execute":
        return ("checklist", s("intent").map { "Ran \(quoted($0))" } ?? "Ran a Mac app plan", nil)
    case "desktop_type":
        if (args["sensitive"] as? Bool) == true { return ("keyboard", "Typed sensitive text", nil) }
        return ("keyboard", s("text").map { "Typed \(quoted($0))" } ?? "Typed on the screen", nil)
    case "desktop_set_value":
        let field = s("title") ?? s("role") ?? "a field"
        if (args["sensitive"] as? Bool) == true { return ("keyboard", "Set sensitive text in \(field)", nil) }
        return ("keyboard", "Set \(quoted(field))", s("value").map { "Value: \(quoted($0))" })
    case "desktop_key":
        return ("keyboard", "Pressed the \(s("key") ?? "a") key", nil)
    case "desktop_shortcut":
        return ("command", "Pressed a keyboard shortcut", shortcutSummary(args))
    case "desktop_scroll":
        return ("arrow.up.arrow.down", "Scrolled \(s("direction") ?? "down") on the screen", nil)
    case "clipboard_read":
        return ("doc.on.clipboard", "Read your clipboard", nil)
    case "clipboard_write":
        return ("doc.on.clipboard", "Copied to your clipboard", nil)
    case "finder_selection":
        return ("folder", "Read Finder selection", nil)
    case "finder_open_selection":
        return ("arrow.up.forward.app", "Opened Finder selection", nil)
    case "spotlight_search":
        return ("magnifyingglass.circle", "Searched your Mac", s("query").map { "Query: \(quoted($0))" })
    case "reveal_in_finder":
        return ("folder", "Showed it in Finder", nil)
    default:
        return ("circle.fill", "Used \(name.replacingOccurrences(of: "_", with: " "))", nil)
    }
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

private func browserTypedLabel(_ args: [String: Any]) -> String? {
    guard let text = args["text"] as? String, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
    return browserEntryIsSensitive(args) ? "Typed sensitive text" : "Typed \(quoted(text))"
}

// Wrap a value in curly quotes for a label, trimmed to one line and capped so a long argument cannot
// blow out the row.
func quoted(_ raw: String) -> String {
    let one = firstLine(raw.trimmingCharacters(in: .whitespacesAndNewlines))
    let capped = one.count > 48 ? String(one.prefix(48)) + "\u{2026}" : one
    return "\u{201C}\(capped)\u{201D}"
}

func shortcutSummary(_ args: [String: Any]) -> String {
    let modifiers = (args["modifiers"] as? [String] ?? []).map {
        switch $0 {
        case "command": return "Command"
        case "shift": return "Shift"
        case "option": return "Option"
        case "control": return "Control"
        default: return $0
        }
    }
    let key = (args["key"] as? String ?? "?").uppercased()
    return (modifiers + [key]).joined(separator: "-")
}

// The last path component, so a long file path reads as just its name in the feed.
private func lastComponent(_ path: String) -> String {
    let name = (path as NSString).lastPathComponent
    return name.isEmpty ? path : name
}

// A URL without its scheme or trailing slash, capped, so a browse step reads "google.com/flights".
private func hostPath(_ url: String) -> String {
    var u = url
    for prefix in ["https://", "http://"] where u.hasPrefix(prefix) { u = String(u.dropFirst(prefix.count)) }
    if u.hasSuffix("/") { u = String(u.dropLast()) }
    return u.count > 42 ? String(u.prefix(42)) + "\u{2026}" : u
}

// A thinking line, trimmed so a long narration stays one tidy paragraph in the feed.
private func clipThought(_ text: String) -> String {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return t.count > 180 ? String(t.prefix(180)) + "\u{2026}" : t
}
