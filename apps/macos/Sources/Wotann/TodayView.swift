import SwiftUI

// The home you open to. A time-aware greeting, a prominent ask, and the conversations you can
// pick back up, drawn from the daemon's real sessions (no mock data). The richer signals this
// once mocked, a live "needs you" approval and a cross-session activity feed, return when their
// own RPCs exist; until then the home stays honest rather than show invented cards.
struct TodayView: View {
    let sessions: [SessionSummary]
    let onAsk: (String) -> Void
    let onOpen: (SessionSummary) -> Void
    let onRefresh: () -> Void
    @State private var draft = ""

    private var recent: [SessionSummary] { Array(sessions.prefix(3)) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                header
                Composer(text: $draft, placeholder: "Ask Wotann to do something", onSend: ask)
                if !recent.isEmpty {
                    section("Pick up where you left off") {
                        HStack(spacing: 12) {
                            ForEach(recent) { summary in
                                ResumeCard(summary: summary) { onOpen(summary) }
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 40)
            .padding(.top, 28)
            .padding(.bottom, 40)
            .frame(maxWidth: 800, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Theme.paper)
        .onAppear(perform: onRefresh)
    }

    private func ask() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        onAsk(text)
        draft = ""
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(greeting)
                .font(.largeTitle.weight(.semibold))
                .foregroundStyle(Theme.ink)
            Text("What can I take off your plate?")
                .font(.title3)
                .foregroundStyle(Theme.ink2)
        }
    }

    private var greeting: String {
        let hour = Calendar.current.component(.hour, from: Date())
        let part = hour < 12 ? "morning" : (hour < 18 ? "afternoon" : "evening")
        return "Good \(part), Gabriel"
    }

    private func section<Content: View>(
        _ title: String,
        @ViewBuilder _ content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel(title)
            content()
        }
    }
}

private struct ResumeCard: View {
    let summary: SessionSummary
    let onOpen: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: 4) {
                Text(summary.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(1)
                Text(summary.preview.isEmpty ? "No reply yet" : summary.preview)
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, minHeight: 50, alignment: .topLeading)
            .padding(14)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.hair, lineWidth: 0.5))
            .shadow(color: .black.opacity(hover ? 0.09 : 0.04), radius: hover ? 12 : 5, y: hover ? 6 : 2)
            .offset(y: hover ? -1 : 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
    }
}
