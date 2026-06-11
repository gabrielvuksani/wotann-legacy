import SwiftUI

// A live read of a running session, fed by the SAME event stream the thread uses, so the home can show the
// agent actually working - its current action, where it is, the semantic perception, the elapsed clock -
// instead of a static dot. The card's .task owns it; it tears down off screen.
@MainActor
@Observable
final class LiveWork {
    var action = "Starting"
    var symbol = "circle.dotted"
    var place: String?            // the page or app it is operating, when it has perception
    var frame: StageFrame?        // the semantic perception, for the hero's mini Work Stage
    var elapsed: TimeInterval = 0
    private var startedAt = Date()
    private var started = false
    private var activeSession: String?

    func run(session: String, link: HomeLink) async {
        guard !started || activeSession != session else { return }
        reset(for: session)
        started = true
        let ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard let self, self.activeSession == session else { return }
                self.elapsed = Date().timeIntervalSince(self.startedAt)
            }
        }
        defer {
            ticker.cancel()
            if activeSession == session {
                activeSession = nil
                started = false
            }
        }
        while !Task.isCancelled {
            do {
                for try await frame in link.events(session: session) {
                    guard activeSession == session else { break }
                    fold(frame)
                }
            } catch { }
            if Task.isCancelled || activeSession != session { break }
            try? await Task.sleep(nanoseconds: 1_500_000_000)
        }
    }

    private func reset(for session: String) {
        activeSession = session
        startedAt = Date()
        elapsed = 0
        action = "Starting"
        symbol = "circle.dotted"
        place = nil
        frame = nil
    }

    private func fold(_ frame: SSEFrame) {
        let data = frame.data
        switch frame.event {
        case "event":
            // Every live frame (a tool call, the model's narration, the Stage perception) arrives wrapped
            // as an `event` with an inner kind - so the perception is read here, not at a top-level "stage".
            let kind = data["kind"] as? String ?? ""
            let payload = data["data"] as? [String: Any] ?? [:]
            if kind == "stage" {
                if let f = StageFrame(json: payload) {
                    self.frame = f
                    place = f.host
                    if !f.intent.isEmpty { action = f.intent }
                }
            } else if kind == "tool_call", let name = payload["name"] as? String {
                symbol = symbolFor(name)
                action = stepCaption(name, payload["arguments"] as? [String: Any] ?? [:])
            } else if kind == "model_response" {
                let content = (payload["content"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let hasCalls = (payload["toolCalls"] as? [[String: Any]])?.isEmpty == false
                if !content.isEmpty, hasCalls { action = content.count > 64 ? String(content.prefix(64)) + "\u{2026}" : content }
            }
        case "done":
            action = "Finishing"
        default:
            break
        }
    }
}

// The clay cursor that breathes in a soft halo: the product's signature presence, used in the idle ready
// ring. Its inner core tracks the surface (via Ink.glint) so it reads as a ring, not a filled dot.
struct DeskCursor: View {
    var scale: CGFloat = 1
    @State private var breathing = false

    var body: some View {
        Circle().fill(Ink.clay).frame(width: 13, height: 13)
            .overlay(Circle().fill(Ink.glint).frame(width: 5, height: 5))
            .background(Circle().fill(Ink.clayTint).frame(width: 23, height: 23))
            .scaleEffect(scale)
            .opacity(breathing ? 0.7 : 1)
            .onAppear { withAnimation(.easeInOut(duration: 2).repeatForever(autoreverses: true)) { breathing = true } }
    }
}

// A small clay dot that breathes, the home's one bit of life: a section's live count, a running tile, the
// working presence and eyebrow.
struct PulseDot: View {
    @State private var on = false
    var body: some View {
        Circle().fill(Ink.clay).frame(width: 6, height: 6)
            .opacity(on ? 1 : 0.32)
            .onAppear { withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) { on = true } }
    }
}

// The clay-tinted square icon used on cards (the design's .gly). Kept here because the secondary screens
// and the consent gate compose it too.
struct ClayGlyph: View {
    let symbol: String
    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 16, weight: .regular))
            .foregroundStyle(Ink.clay)
            .frame(width: 36, height: 36)
            .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 10))
    }
}

// A very short title from a task ("Find a quiet hotel in Alfama..." -> "Find quiet hotel"), once the
// first message is sent. The thread header gets a full row, but the home cards are dense, so keep this
// closer to a label than a sentence.
func shortTitle(_ text: String) -> String {
    let normalized = text
        .replacingOccurrences(of: "\n", with: " ")
        .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        .trimmingCharacters(in: .whitespacesAndNewlines)
    var sentence = normalized.split(whereSeparator: { ".!?;,".contains($0) }).first.map(String.init) ?? normalized
    let prefixes = [
        "handle this: ", "handle this ", "hey wotann: ", "hey wotann ", "wotann: ", "wotann ",
        "can you please ", "could you please ", "would you please ", "can you ", "could you ",
        "would you ", "reply with exactly ", "reply exactly ", "respond with exactly ",
        "say exactly ", "please ", "i need you to ", "help me with: ", "help me with ",
        "help me: ", "help me ", "take care of: ", "take care of ", "look into: ", "look into "
    ]
    for _ in 0..<3 {
        let lowered = sentence.lowercased()
        var stripped = false
        for prefix in prefixes {
            if lowered.hasPrefix(prefix) {
                sentence = String(sentence.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
                stripped = true
                break
            }
        }
        if !stripped { break }
    }
    let cleanWords = sentence
        .split(separator: " ")
        .map { String($0).trimmingCharacters(in: CharacterSet.alphanumerics.inverted) }
        .filter { !$0.isEmpty }
    var words = Array(cleanWords.prefix(4))
    while words.count > 1 && words.joined(separator: " ").count > 34 {
        words.removeLast()
    }
    let trailing = Set(["a", "an", "and", "at", "for", "from", "i", "in", "my", "of", "on", "or", "the", "to", "with"])
    while words.count > 1, let last = words.last, trailing.contains(last.lowercased()) {
        words.removeLast()
    }
    let title = words.joined(separator: " ")
    guard !title.isEmpty else { return "New" }
    return title.prefix(1).uppercased() + String(title.dropFirst())
}

// A m:ss elapsed clock for the live rows.
func clockText(_ elapsed: TimeInterval) -> String {
    let total = Int(elapsed)
    return String(format: "%d:%02d", total / 60, total % 60)
}
