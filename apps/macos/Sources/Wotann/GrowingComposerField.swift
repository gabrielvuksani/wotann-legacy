import SwiftUI
import AppKit

// An AppKit-backed text input for the composer. Enter sends, Shift+Enter inserts a real newline,
// and it grows line by line up to a cap. SwiftUI's TextField(axis: .vertical) could not split
// Enter from Shift+Enter, so this wraps NSTextView, where doCommandBy gives exact control of
// Return. The height is driven EXPLICITLY (measured content height bound back to SwiftUI) rather
// than left to the NSView's intrinsic size, because in a flexible layout (a Thread, where the
// transcript above is greedy) the bare text view stretched to fill and the box ballooned.
struct GrowingComposerField: NSViewRepresentable {
    @Binding var text: String
    @Binding var isFocused: Bool
    @Binding var height: CGFloat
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
            view.needsDisplay = true
        }
        view.placeholderText = placeholder
        context.coordinator.recalc(view)
    }

    // The delegate callbacks all arrive on the main thread; marking the coordinator @MainActor lets
    // it touch the text view and the SwiftUI bindings without tripping Swift 6 data-race checks.
    @MainActor
    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: GrowingComposerField
        init(_ parent: GrowingComposerField) { self.parent = parent }

        // Measure the content and push an exact height back to SwiftUI. Deferred a tick so it never
        // mutates state in the middle of a view update; the change guard keeps it from looping.
        func recalc(_ view: ComposerTextView) {
            let measured = view.measuredHeight()
            guard abs(parent.height - measured) > 0.5 else { return }
            Task { @MainActor in self.parent.height = measured }
        }

        func textDidChange(_ notification: Notification) {
            guard let view = notification.object as? ComposerTextView else { return }
            parent.text = view.string
            recalc(view)
        }

        func textDidBeginEditing(_ notification: Notification) {
            Task { @MainActor in self.parent.isFocused = true }
        }

        func textDidEndEditing(_ notification: Notification) {
            Task { @MainActor in self.parent.isFocused = false }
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

// A transparent NSTextView that measures its content height (one line up to a cap) and paints a
// placeholder when empty. It never sizes itself; the SwiftUI frame does, from measuredHeight().
final class ComposerTextView: NSTextView {
    var placeholderText: String = "" { didSet { needsDisplay = true } }
    private let maxHeight: CGFloat = 140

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
        setContentHuggingPriority(.defaultHigh, for: .vertical)
        setContentCompressionResistancePriority(.defaultHigh, for: .vertical)
    }

    private var oneLine: CGFloat {
        (font?.boundingRectForFont.height ?? 16).rounded(.up)
    }

    func measuredHeight() -> CGFloat {
        guard let manager = layoutManager, let container = textContainer else { return oneLine + 6 }
        manager.ensureLayout(for: container)
        let content = manager.usedRect(for: container).height
        return min(max(content, oneLine) + textContainerInset.height * 2, maxHeight)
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
