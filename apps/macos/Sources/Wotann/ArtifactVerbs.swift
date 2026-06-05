import AppKit
import UniformTypeIdentifiers

// Verbs you can run on an open Canvas document. All native and free: nothing leaves the machine except
// what the user explicitly sends, and there is no service to configure. Export writes a real PDF; email
// hands the draft to the user's OWN mail client (their account, their send) via a mailto link.

// A filesystem-safe file name from a document title: strip path separators and trim, with a fallback.
private func safeFileName(_ title: String) -> String {
    let cleaned = title
        .components(separatedBy: CharacterSet(charactersIn: "/\\:?%*|\"<>"))
        .joined(separator: " ")
        .trimmingCharacters(in: .whitespacesAndNewlines)
    return cleaned.isEmpty ? "Document" : cleaned
}

// Export the document as a paginated PDF. Asks where to save (the standard macOS save panel), then
// renders the text with NSPrintOperation's save disposition - the programmatic "Save as PDF", so it
// paginates a long document correctly without ever showing a print dialog.
@MainActor
func exportArtifactToPDF(title: String, content: String) {
    let panel = NSSavePanel()
    panel.allowedContentTypes = [.pdf]
    panel.nameFieldStringValue = safeFileName(title) + ".pdf"
    panel.canCreateDirectories = true
    panel.title = "Export as PDF"
    guard panel.runModal() == .OK, let url = panel.url else { return }

    let pageWidth: CGFloat = 612 // US Letter, 8.5in * 72
    let pageHeight: CGFloat = 792 // 11in * 72
    let margin: CGFloat = 64
    let textWidth = pageWidth - margin * 2

    // A text view sized to its content so the print operation can paginate it across pages.
    let textView = NSTextView(frame: NSRect(x: 0, y: 0, width: textWidth, height: pageHeight))
    textView.isVerticallyResizable = true
    textView.isHorizontallyResizable = false
    textView.textContainer?.containerSize = NSSize(width: textWidth, height: .greatestFiniteMagnitude)
    textView.textContainer?.widthTracksTextView = true
    textView.font = NSFont.systemFont(ofSize: 12)
    textView.string = content
    textView.sizeToFit()

    // Save straight to the chosen PDF (no print dialog): the save disposition + destination URL go in
    // at construction, which is the reliable way to do a headless "Save as PDF".
    let info = NSPrintInfo(dictionary: [
        .jobDisposition: NSPrintInfo.JobDisposition.save,
        .jobSavingURL: url,
    ])
    info.paperSize = NSSize(width: pageWidth, height: pageHeight)
    info.topMargin = margin
    info.bottomMargin = margin
    info.leftMargin = margin
    info.rightMargin = margin
    info.horizontalPagination = .fit
    info.verticalPagination = .automatic

    let op = NSPrintOperation(view: textView, printInfo: info)
    op.showsPrintPanel = false
    op.showsProgressPanel = false
    op.run()
}

// Open the user's mail client with the draft pre-filled (subject = title, body = content). No email
// service or key: it is the user's own account doing the send. mailto bodies are length-limited by some
// clients, which is fine for a draft; the agent's longer documents are better exported as PDF.
@MainActor
func emailArtifact(title: String, content: String) {
    var components = URLComponents()
    components.scheme = "mailto"
    components.path = ""
    components.queryItems = [
        URLQueryItem(name: "subject", value: title),
        URLQueryItem(name: "body", value: content),
    ]
    guard let url = components.url else { return }
    NSWorkspace.shared.open(url)
}
