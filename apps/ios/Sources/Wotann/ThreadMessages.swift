import SwiftUI
import UIKit

// One turn in the conversation: your message, the agent's answer, and a collapsible trust receipt. The
// live work for the active turn is shown above the composer; here a finished turn reads as clean dialogue
// with the receipt one tap away.
struct TurnBubbles: View {
    let turn: Turn
    let openCanvas: (String) -> Void
    let promote: (Turn) -> Void
    let forkFrom: (Int) async -> Void
    let editFrom: (Int, String) async -> Void
    var followUp: ((String) -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            if let user = turn.userText {
                UserBubble(
                    text: user,
                    imageCount: turn.userImageCount,
                    attachmentCount: turn.userAttachmentCount,
                    seq: turn.userSeq,
                    forkFrom: forkFrom,
                    editFrom: editFrom
                )
            }
            if turn.running, turn.answer.isEmpty, turn.userText != nil { workingNote }
            if !turn.answer.isEmpty { ThreadAnswer(text: turn.answer, live: turn.running && !turn.finished) }
            // The work record (thinking + actions), differentiated and collapsed, once the turn settles.
            // While the turn runs this same work is the live Stage above; here it becomes the tucked
            // receipt under the answer, so the result leads and the detail is one tap away. (#142)
            if turn.finished, turn.hasVisibleWorkReceipt { TurnWork(turn: turn) }
            // The turn's tangible output: a document it built (a comparison) opens straight into the Canvas;
            // a plain answer can be promoted into an editable document. Either way the Canvas is one tap away.
            if turn.finished, let artifactId = turn.artifactId {
                ArtifactCard(type: turn.artifactType ?? "doc") { openCanvas(artifactId) }
            } else if turn.finished, turn.answerIsCanvasWorthy {
                OpenInCanvasButton { promote(turn) }
            }
            if turn.finished, !turn.answer.isEmpty, let followUp {
                FollowUpStrip(pick: followUp)
            }
            if let failure = turn.failure { FailureNote(text: failure) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // A quiet "working" line under your message while the answer has not started (the detail is in the
    // Stage pane above).
    private var workingNote: some View {
        HStack(spacing: 8) {
            ProgressView().controlSize(.mini).tint(Ink.clay)
            Text("Working on it\u{2026}").font(.system(size: 12.5)).foregroundStyle(Ink.ink3)
        }
        .padding(.leading, 2)
    }
}

private extension Turn {
    var hasVisibleWorkReceipt: Bool {
        !ledger.isEmpty || steps.contains { $0.kind == .action || $0.browserPlan != nil }
    }

    var answerIsCanvasWorthy: Bool {
        let clean = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return false }
        if clean.count >= 180 { return true }
        if clean.contains("\n") { return true }
        return userImageCount > 0 || userAttachmentCount > 0
    }
}

// Your message: a warm right-aligned bubble, so the conversation reads as a dialogue.
struct UserBubble: View {
    let text: String
    var imageCount: Int = 0
    var attachmentCount: Int = 0
    var seq: Int?
    let forkFrom: (Int) async -> Void
    let editFrom: (Int, String) async -> Void
    @State private var editing = false
    @State private var editDraft = ""

    var body: some View {
        HStack {
            Spacer(minLength: 36)
            VStack(alignment: .leading, spacing: 7) {
                if imageCount > 0 {
                    HStack(spacing: 6) {
                        Image(systemName: "photo")
                            .font(.system(size: 11, weight: .semibold))
                        Text("\(imageCount) image\(imageCount == 1 ? "" : "s")")
                            .font(.system(size: 11.5, weight: .semibold))
                    }
                    .foregroundStyle(Ink.clay)
                }
                if attachmentCount > 0 {
                    HStack(spacing: 6) {
                        Image(systemName: "doc.text")
                            .font(.system(size: 11, weight: .semibold))
                        Text("\(attachmentCount) file\(attachmentCount == 1 ? "" : "s")")
                            .font(.system(size: 11.5, weight: .semibold))
                    }
                    .foregroundStyle(Ink.clay)
                }
                Text(text)
                    .font(.system(size: 15))
                    .foregroundStyle(Ink.ink)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.hair, lineWidth: 0.5))
            .contextMenu {
                Button { UIPasteboard.general.string = text } label: {
                    Label("Copy", systemImage: "doc.on.doc")
                }
                if let seq {
                    Divider()
                    Button { Task { await forkFrom(seq) } } label: {
                        Label("Fork from here", systemImage: "arrow.triangle.branch")
                    }
                    Button {
                        editDraft = text
                        editing = true
                    } label: {
                        Label("Edit and resend", systemImage: "square.and.pencil")
                    }
                }
            }
            .sheet(isPresented: $editing) {
                if let seq {
                    EditMessageSheet(text: $editDraft, original: text) {
                        Task {
                            await editFrom(seq, editDraft)
                            editing = false
                        }
                    }
                }
            }
        }
    }
}

private struct FollowUpStrip: View {
    let pick: (String) -> Void

    private let actions: [(title: String, symbol: String, prompt: String)] = [
        ("Keep going", "arrow.forward", "Keep going."),
        ("Make a plan", "checklist", "Turn this into a concrete plan."),
        ("Use my Mac", "desktopcomputer", "Use my Mac to take the next step."),
    ]

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 7) {
                ForEach(actions, id: \.title) { action in
                    Button {
                        Tactile.selection()
                        pick(action.prompt)
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: action.symbol)
                                .font(.system(size: 10.5, weight: .semibold))
                            Text(action.title)
                                .font(.system(size: 12, weight: .semibold))
                        }
                        .foregroundStyle(Ink.ink2)
                        .padding(.horizontal, 11)
                        .frame(height: 31)
                        .background(Ink.sunk, in: Capsule())
                        .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
                    }
                    .buttonStyle(TouchButton())
                }
            }
            .padding(.trailing, 16)
        }
        .scrollIndicators(.hidden)
        .padding(.top, 2)
    }
}

private struct EditMessageSheet: View {
    @Binding var text: String
    let original: String
    let onSend: () -> Void
    @Environment(\.dismiss) private var dismiss

    private var canSend: Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return !trimmed.isEmpty && trimmed != original
    }

    var body: some View {
        NavigationStack {
            ZStack {
                Ink.paper.ignoresSafeArea()
                VStack(alignment: .leading, spacing: 12) {
                    TextEditor(text: $text)
                        .font(.system(size: 16))
                        .foregroundStyle(Ink.ink)
                        .scrollContentBackground(.hidden)
                        .padding(10)
                        .frame(minHeight: 180)
                        .background(Ink.card, in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.hair2, lineWidth: 0.5))
                    Text("Creates a new branch from this message.")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                    Spacer(minLength: 0)
                }
                .padding(16)
            }
            .navigationTitle("Edit message")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") {
                        onSend()
                        dismiss()
                    }
                    .disabled(!canSend)
                }
            }
        }
    }
}

// One line of the work feed, drawn by kind so thinking, doing, and remembering read differently: a
// thought is the agent's quiet narration (a speech glyph, italic, no check); an action is something it
// did (its own glyph, a done check or a live spinner); a note is a thing it chose to remember. This is
// the "differentiate tool answers, thinking, results" ask, made visible per line. (#142)
struct WorkStepRow: View {
    let step: TurnStep

    private var textTint: Color {
        switch step.kind {
        case .thought: return Ink.ink3
        case .note: return Ink.ink2
        case .action: return step.running ? Ink.ink : Ink.ink2
        }
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
            Image(systemName: step.symbol)
                .font(.system(size: 11))
                .foregroundStyle(step.kind == .thought ? Ink.ink3 : Ink.clay.opacity(0.85))
                .frame(width: 15)
            VStack(alignment: .leading, spacing: 2) {
                Text(step.text)
                    .font(.system(size: 12.5, weight: step.kind == .thought ? .regular : .medium))
                    .italic(step.kind == .thought)
                    .foregroundStyle(textTint)
                    .lineLimit(2)
                if let browserPlan = step.browserPlan {
                    BrowserPlanReceiptView(receipt: browserPlan)
                        .padding(.top, 4)
                } else if let detail = step.detail {
                    Text(detail)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(Ink.ink3)
                        .lineLimit(2)
                        .truncationMode(.middle)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if step.kind == .action {
                if step.running { ProgressView().controlSize(.mini).tint(Ink.clay) }
                else { Image(systemName: "checkmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Ink.ok.opacity(0.7)) }
            }
        }
    }
}

// The agent's answer in the editorial serif. While the reply is still streaming we render PLAIN text:
// parsing the whole answer to markdown on every token is O(n^2) on the main thread and is what froze the
// view mid-reply. Markdown is parsed once, when the turn settles.
struct ThreadAnswer: View {
    let text: String
    var live: Bool = false
    // The parsed markdown is CACHED in state, computed only when the turn settles (or its text changes),
    // never in the view body. Without this, typing in the composer re-renders the thread and re-parsed
    // every finished answer on every keystroke - the input-box lag.
    @State private var parsed = AttributedString("")

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            selectableAnswer
                // The answer is body text, so it is a clean sans at a comfortable reading size, not the big
                // editorial serif - serif is reserved for headlines and the Ledger. Professional, not shouty.
                .font(answerFont)
                .foregroundStyle(Ink.ink)
                .lineSpacing(prominentShortAnswer ? 3 : 5)
            if !live { AnswerActions(text: text) }
        }
        .padding(prominentShortAnswer ? EdgeInsets(top: 14, leading: 14, bottom: 12, trailing: 14) : EdgeInsets())
        .background {
            if prominentShortAnswer {
                RoundedRectangle(cornerRadius: 16).fill(Ink.raised)
            }
        }
        .overlay {
            if prominentShortAnswer {
                RoundedRectangle(cornerRadius: 16).stroke(Ink.hair2, lineWidth: 0.5)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(minWidth: prominentShortAnswer ? 112 : nil, minHeight: prominentShortAnswer ? 76 : nil, alignment: .leading)
        .padding(.horizontal, prominentShortAnswer ? 0 : 2)
        .transaction { transaction in
            if live { transaction.animation = nil }
        }
        .onAppear { if !live { parsed = Self.render(text) } }
        .onChange(of: live) { _, nowLive in if !nowLive { parsed = Self.render(text) } }
        .onChange(of: text) { _, newText in if !live { parsed = Self.render(newText) } }
    }

    @ViewBuilder private var selectableAnswer: some View {
        if live {
            Text(text).textSelection(.disabled)
        } else {
            Text(parsed).textSelection(.enabled)
        }
    }

    private var prominentShortAnswer: Bool {
        guard !live else { return false }
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return !clean.isEmpty && clean.count <= 80 && !clean.contains("\n")
    }

    private var answerFont: Font {
        prominentShortAnswer ? .system(size: 19, weight: .semibold) : .system(size: 15)
    }

    @MainActor
    static func render(_ text: String) -> AttributedString {
        AnswerRenderCache.shared.render(text)
    }
}

@MainActor
private final class AnswerRenderCache {
    static let shared = AnswerRenderCache()
    private let maxEntries = 48
    private let markdownCharacterLimit = 24_000
    private var values: [String: AttributedString] = [:]
    private var order: [String] = []

    func render(_ text: String) -> AttributedString {
        if let cached = values[text] { return cached }
        let rendered = parse(text)
        values[text] = rendered
        order.append(text)
        while order.count > maxEntries {
            let oldest = order.removeFirst()
            values[oldest] = nil
        }
        return rendered
    }

    private func parse(_ text: String) -> AttributedString {
        guard text.count <= markdownCharacterLimit else { return AttributedString(text) }
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}

private struct AnswerActions: View {
    let text: String
    @State private var voice = VoicePlayback.shared

    var body: some View {
        HStack(spacing: 8) {
            Button {
                Tactile.selection()
                voice.toggle(text)
            } label: {
                Image(systemName: voice.isSpeaking(text) ? "stop.circle.fill" : "speaker.wave.2.fill")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(voice.isSpeaking(text) ? Ink.clay : Ink.ink3)
                    .frame(width: 28, height: 25)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
            }
            .buttonStyle(TouchButton())
            .accessibilityLabel(voice.isSpeaking(text) ? "Stop speaking" : "Read aloud")
            Button {
                UIPasteboard.general.string = text
                Tactile.notify(.success)
            } label: {
                Image(systemName: "doc.on.doc")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
                    .frame(width: 28, height: 25)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
            }
            .buttonStyle(TouchButton())
            .accessibilityLabel("Copy answer")
        }
    }
}

// The work record for a finished turn: the agent's thinking and the actions it took, collapsed to a
// one-line receipt by default and expandable to the full, differentiated feed. The trust surface, tucked
// under the answer so the result leads and the detail is one tap away. (#142)
struct TurnWork: View {
    let turn: Turn
    @State private var open = false
    @State private var rowLimit = 14

    private var visibleSteps: [TurnStep] { Array(turn.steps.prefix(rowLimit)) }
    private var hiddenCount: Int { max(0, turn.steps.count - visibleSteps.count) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                Tactile.selection()
                withAnimation(.easeOut(duration: 0.18)) { open.toggle() }
            } label: {
                HStack(spacing: 7) {
                    Image(systemName: "checkmark.seal").font(.system(size: 11.5)).foregroundStyle(Ink.clay.opacity(0.85))
                    Text(open ? "What it did" : receiptText).font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink2).lineLimit(1)
                    Spacer(minLength: 4)
                    Image(systemName: open ? "chevron.up" : "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Ink.ink3)
                }
            }
            .buttonStyle(TouchButton())

            if open {
                LazyVStack(alignment: .leading, spacing: 8) {
                    ForEach(visibleSteps) { WorkStepRow(step: $0) }
                    if hiddenCount > 0 {
                        Button { rowLimit += 14 } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "ellipsis").font(.system(size: 10, weight: .semibold))
                                Text("Show \(min(hiddenCount, 14)) more")
                                    .font(.system(size: 11.5, weight: .semibold))
                            }
                            .foregroundStyle(Ink.ink3)
                            .padding(.top, 2)
                        }
                        .buttonStyle(TouchButton())
                    }
                    Text(receiptText).font(.system(size: 11, weight: .medium)).foregroundStyle(Ink.ink3).padding(.top, 2)
                }
                .padding(.top, 11)
            }
        }
        .padding(.horizontal, 13).padding(.vertical, 10)
        .background(Ink.raised, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
    }

    // A plain, honest one-line summary of what the turn actually did - the chevron expands the full feed.
    // No vague reassurances ("nothing sent / charged"): a pure-read turn says how many pages it read,
    // anything else is counted as steps, so the line is always true. Counts the ACTIONS (the ledger), so
    // a turn that only thought reads as exactly that, not a misleading "0 steps".
    private var receiptText: String {
        let steps = turn.ledger.count
        let reads = turn.ledger.filter { $0.verb == "Read" || $0.verb == "Opened" }.count
        if steps == 0 { return "Thought it through" }
        if reads > 0 && reads == steps { return "Read \(reads) \(reads == 1 ? "page" : "pages")" }
        return "\(steps) \(steps == 1 ? "step" : "steps")"
    }
}

// A failed turn, in clay so it reads as a problem without alarm.
struct FailureNote: View {
    let text: String
    var body: some View {
        Text(text)
            .font(.system(size: 13))
            .foregroundStyle(Ink.clayInk)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 12))
    }
}
