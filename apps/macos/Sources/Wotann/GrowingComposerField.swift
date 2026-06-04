import SwiftUI
import AppKit

// An AppKit-backed text input for the composer. Enter sends, Shift+Enter inserts a real newline,
// and it grows line by line up to a cap. SwiftUI's TextField(axis: .vertical) could not do the
// Enter/Shift+Enter split (onKeyPress .ignored forwards the key to parent views, not back into the
// field) and reserved loose vertical space. NSTextView's doCommandBy gives exact control of Return,
// and a tight intrinsicContentSize keeps an empty box at one clean line.
struct GrowingComposerField: NSViewRepresentable {
    @Binding var text: String
    @Binding var isFocused: Bool
    var placeholder: String
    var onSubmit: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> ComposerTextView {
        let view = ComposerTextView()
        view.delegate = context.coordinator
        view.string = text
        view.placeholderText = placeholder
        return view
    }

    func updateNSView(_ view: ComposerTextView, context: Context) {
        context.coordinator.parent = self
        if view.string != text {
            view.string = text
            view.invalidateIntrinsicContentSize()
            view.needsDisplay = true
        }
        view.placeholderText = placeholder
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: GrowingComposerField
        init(_ parent: GrowingComposerField) { self.parent = parent }

        func textDidChange(_ notification: Notification) {
            guard let view = notification.object as? ComposerTextView else { return }
            parent.text = view.string
            view.invalidateIntrinsicContentSize()
        }

        func textDidBeginEditing(_ notification: Notification) {
            DispatchQueue.main.async { self.parent.isFocused = true }
        }

        func textDidEndEditing(_ notification: Notification) {
            DispatchQueue.main.async { self.parent.isFocused = false }
        }

        // The only key we take over is Return: plain Return sends, Shift+Return adds a line.
        func textView(_ textView: NSTextView, doCommandBy selector: Selector) -> Bool {
            guard selector == #selector(NSResponder.insertNewline(_:)) else { return false }
            if NSApp.currentEvent?.modifierFlags.contains(.shift) == true {
                textView.insertNewlineIgnoringFieldEditor(nil)
                return true
            }
            parent.onSubmit()
            return true
        }
    }
}

// A transparent NSTextView that reports a tight height (so it grows one line at a time up to a
// cap, then scrolls inside) and paints a placeholder when empty.
final class ComposerTextView: NSTextView {
    var placeholderText: String = "" { didSet { needsDisplay = true } }
    private let maxHeight: CGFloat = 150

    convenience init() {
        self.init(frame: .zero)
        isRichText = false
        drawsBackground = false
        font = .systemFont(ofSize: NSFont.systemFontSize)
        textColor = .labelColor
        insertionPointColor = .controlAccentColor
        allowsUndo = true
        isVerticallyResizable = true
        isHorizontallyResizable = false
        textContainerInset = NSSize(width: 0, height: 3)
        textContainer?.lineFragmentPadding = 0
        textContainer?.widthTracksTextView = true
    }

    private var lineHeight: CGFloat {
        (font?.boundingRectForFont.height ?? 16).rounded(.up)
    }

    override var intrinsicContentSize: NSSize {
        guard let manager = layoutManager, let container = textContainer else {
            return super.intrinsicContentSize
        }
        manager.ensureLayout(for: container)
        let used = manager.usedRect(for: container).height + textContainerInset.height * 2
        let height = min(max(used, lineHeight + textContainerInset.height * 2), maxHeight)
        return NSSize(width: NSView.noIntrinsicMetric, height: height)
    }

    override func didChangeText() {
        super.didChangeText()
        invalidateIntrinsicContentSize()
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        guard string.isEmpty, !placeholderText.isEmpty else { return }
        let attributes: [NSAttributedString.Key: Any] = [
            .font: font ?? .systemFont(ofSize: NSFont.systemFontSize),
            .foregroundColor: NSColor.placeholderTextColor,
        ]
        placeholderText.draw(at: NSPoint(x: 0, y: textContainerInset.height), withAttributes: attributes)
    }
}
