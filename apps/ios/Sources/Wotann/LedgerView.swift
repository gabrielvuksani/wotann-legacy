import SwiftUI

// The Ledger: what the agent did, typeset as a printed page rather than a console log. Serif verbs,
// monospaced targets, a wax DONE seal, and a "nothing sent, nothing charged" receipt. It reads from a
// just-finished live task (its steps and summary) or from a past session (its summary, loaded). The
// trust receipt, and screenshot-beautiful, per the locked design.
struct LedgerView: View {
    enum Source {
        case live(StageModel)
        case session(SessionSummary)
    }

    let source: Source
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var app
    @State private var loadedSummary = ""
    @State private var loadedLines: [LedgerLine] = []

    init(live model: StageModel) { source = .live(model) }
    init(session: SessionSummary) { source = .session(session) }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text(dayLine)
                        .font(.system(size: 10.5, weight: .bold)).tracking(0.7)
                        .foregroundStyle(Ink.ink3)
                        .padding(.top, 14).padding(.bottom, 8)

                    ForEach(lines) { line in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Text(line.verb).font(.serif(14)).foregroundStyle(Ink.ink).frame(width: 78, alignment: .leading)
                            Text(line.target.isEmpty ? "\u{2014}" : line.target)
                                .font(.monoUI(12)).foregroundStyle(Ink.ink2)
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 7)
                    }

                    if !summary.isEmpty {
                        if !lines.isEmpty {
                            Rectangle().fill(Ink.hair).frame(height: 0.5).padding(.vertical, 9)
                        }
                        Text(summary).font(.serif(15)).foregroundStyle(Ink.ink).lineSpacing(3).padding(.top, 6)
                    }

                    touchedReceipt.padding(.top, 16)
                    Color.clear.frame(height: 18)
                }
                .padding(.horizontal, 20)
            }
            actions
        }
        .background(Ink.paper.ignoresSafeArea())
        .task { if case .session(let session) = source { await load(session) } }
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 10) {
            Button { dismiss() } label: {
                Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold)).foregroundStyle(Ink.ink2)
            }
            .padding(.top, 3)
            Text(title).font(.serif(21)).foregroundStyle(Ink.ink).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            WaxSeal()
        }
        .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 6)
    }

    private var touchedReceipt: some View {
        HStack(spacing: 8) {
            Image(systemName: "checkmark").font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ok)
            Text(receiptText).font(.system(size: 11.5, weight: .medium)).foregroundStyle(Ink.ink2)
        }
        .padding(.horizontal, 13).padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair, lineWidth: 0.5))
    }

    private var actions: some View {
        HStack(spacing: 10) {
            if !summary.isEmpty {
                ShareLink(item: summary) {
                    HStack(spacing: 7) {
                        Image(systemName: "square.and.arrow.up").font(.system(size: 13, weight: .semibold))
                        Text("Share").font(.system(size: 12.5, weight: .semibold))
                    }
                    .foregroundStyle(Ink.ink)
                    .frame(maxWidth: .infinity).padding(.vertical, 13)
                    .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
                    .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair2, lineWidth: 0.5))
                }
            }
            Button { dismiss() } label: {
                Text("Done").font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Ink.onInk)
                    .frame(maxWidth: .infinity).padding(.vertical, 13)
                    .background(Ink.ink, in: RoundedRectangle(cornerRadius: 13))
            }.buttonStyle(.plain)
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
    }

    private var title: String {
        switch source {
        case .live(let model): return model.title
        case .session(let session): return session.title
        }
    }

    private var lines: [LedgerLine] {
        switch source {
        case .live(let model): return model.ledger
        case .session: return loadedLines
        }
    }

    private var summary: String {
        switch source {
        case .live(let model): return model.answer
        case .session: return loadedSummary
        }
    }

    private var dayLine: String {
        switch source {
        case .live(let model):
            let seconds = Int(model.elapsed)
            return "TODAY \u{00B7} \(seconds) SECOND\(seconds == 1 ? "" : "S")"
        case .session(let session):
            return shortRelative(session.lastActivity).uppercased()
        }
    }

    private var receiptText: String {
        let reads = lines.filter { $0.verb == "Read" || $0.verb == "Opened" }.count
        let prefix = reads > 0 ? "\(reads) site\(reads == 1 ? "" : "s") read \u{00B7} " : ""
        return prefix + "nothing sent \u{00B7} nothing charged"
    }

    private func load(_ session: SessionSummary) async {
        guard let result = try? await app.link.rpc("session.history", ["sessionId": session.id]) else { return }
        let events = result["events"] as? [[String: Any]] ?? []
        let agentTexts = events.compactMap { event -> String? in
            guard (event["kind"] as? String) == "assistant_message",
                  let data = event["data"] as? [String: Any] else { return nil }
            return data["text"] as? String
        }
        loadedSummary = agentTexts.last ?? ""
    }
}

// The wax DONE seal: a clay ring, tilted, the printed-page completion mark.
struct WaxSeal: View {
    var body: some View {
        VStack(spacing: 1) {
            Image(systemName: "checkmark.seal").font(.system(size: 17)).foregroundStyle(Ink.clay)
            Text("DONE").font(.system(size: 8, weight: .heavy)).tracking(0.8).foregroundStyle(Ink.clay)
        }
        .frame(width: 52, height: 52)
        .background(Ink.clayTint, in: Circle())
        .overlay(Circle().stroke(Ink.clayLine, lineWidth: 1.5))
        .rotationEffect(.degrees(-9))
    }
}
