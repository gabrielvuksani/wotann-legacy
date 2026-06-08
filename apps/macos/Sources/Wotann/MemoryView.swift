import SwiftUI

// What Wotann remembers about you - the continuity that makes it yours, made legible. Browse it,
// search it, and forget anything. Read from the daemon's durable memory (memory.list / memory.forget);
// honest when there is nothing yet, rather than invented.
struct MemoryView: View {
    @Bindable var app: AppModel
    @State private var query = ""
    @State private var forgetCandidate: Memory?
    @State private var forgetSourceCandidate: Memory?

    private var searchQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                header
                if !app.memories.isEmpty || !searchQuery.isEmpty { searchField }
                if app.memories.isEmpty && searchQuery.isEmpty {
                    ComingSoon(
                        title: "Nothing yet",
                        note: "Wotann hasn't learned anything about you yet. As you talk, it remembers what matters - and you can prune it here anytime."
                    )
                } else if app.memories.isEmpty {
                    ComingSoon(title: "No matches", note: "No memory contains \u{201C}\(query)\u{201D}.")
                } else {
                    VStack(spacing: 10) {
                        ForEach(app.memories) { memory in
                            MemoryRow(
                                memory: memory,
                                onOpenSource: memory.sourceSessionId.map { id in { app.openSession(id: id) } },
                                onForget: { forgetCandidate = memory },
                                onForgetSource: memory.source.isEmpty ? nil : { forgetSourceCandidate = memory }
                            )
                        }
                    }
                }
            }
            .padding(.horizontal, 40)
            .padding(.top, 28)
            .padding(.bottom, 40)
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Theme.paper)
        .onAppear { app.refreshMemories(query: query) }
        .onChange(of: query) { _, value in app.refreshMemories(query: value) }
        .confirmationDialog("Forget this memory?", isPresented: forgetDialogOpen, titleVisibility: .visible) {
            if let memory = forgetCandidate {
                Button("Forget memory", role: .destructive) {
                    app.forgetMemory(memory.id, query: query)
                    forgetCandidate = nil
                }
            }
            Button("Cancel", role: .cancel) { forgetCandidate = nil }
        } message: {
            if let memory = forgetCandidate {
                Text(memory.text)
            }
        }
        .confirmationDialog("Forget this source?", isPresented: forgetSourceDialogOpen, titleVisibility: .visible) {
            if let memory = forgetSourceCandidate {
                Button("Forget source", role: .destructive) {
                    app.forgetMemorySource(memory.source, query: query)
                    forgetSourceCandidate = nil
                }
            }
            Button("Cancel", role: .cancel) { forgetSourceCandidate = nil }
        } message: {
            if let memory = forgetSourceCandidate {
                Text("Remove every memory learned from \(memory.sourceLabel).")
            }
        }
    }

    private var forgetDialogOpen: Binding<Bool> {
        Binding(get: { forgetCandidate != nil }, set: { if !$0 { forgetCandidate = nil } })
    }

    private var forgetSourceDialogOpen: Binding<Bool> {
        Binding(get: { forgetSourceCandidate != nil }, set: { if !$0 { forgetSourceCandidate = nil } })
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("Memory")
                .font(.system(size: 29, weight: .bold)).tracking(-0.4)
                .foregroundStyle(Theme.ink)
            Text("What Wotann remembers about you. It learns as you talk; forget anything anytime.")
                .font(.system(size: 15)).foregroundStyle(Theme.ink2)
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 13)).foregroundStyle(Theme.ink3)
            TextField("Search memories", text: $query).textFieldStyle(.plain).font(.system(size: 14))
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct MemoryRow: View {
    let memory: Memory
    let onOpenSource: (() -> Void)?
    let onForget: () -> Void
    let onForgetSource: (() -> Void)?
    @State private var hover = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 7) {
                Text(memory.text)
                    .font(.system(size: 14)).foregroundStyle(Theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                HStack(spacing: 8) {
                    KindChip(kind: memory.kind)
                    Text("\(shortRelative(memory.createdAt)) · \(memory.sourceLabel)")
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 8)
            HStack(spacing: 8) {
                if let onOpenSource {
                    Button(action: onOpenSource) {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .opacity(hover ? 1 : 0)
                    .help("Open source conversation")
                }
                if let onForgetSource {
                    Button(action: onForgetSource) {
                        Image(systemName: "rectangle.stack")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .opacity(hover ? 1 : 0)
                    .help("Forget everything from this source")
                }
                Button(action: onForget) {
                    Image(systemName: "trash").font(.system(size: 12)).foregroundStyle(Theme.ink3)
                }
                .buttonStyle(.plain)
                .opacity(hover ? 1 : 0)
                .help("Forget this")
            }
        }
        .padding(15)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(hover ? Theme.hair2 : Theme.hair, lineWidth: 0.5))
        .onHover { isOn in withAnimation(.easeOut(duration: 0.15)) { hover = isOn } }
    }
}

// A small tag for the kind of memory, in plain language. Profile/preference wear the clay accent (the
// stable "about you" block); facts are blue; a moment (episode) is quiet ink.
private struct KindChip: View {
    let kind: String

    var body: some View {
        Text(label.uppercased())
            .font(.system(size: 9.5, weight: .semibold)).tracking(0.4)
            .foregroundStyle(color)
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(color.opacity(0.12), in: Capsule())
    }

    private var label: String {
        switch kind {
        case "profile": return "About you"
        case "preference": return "Preference"
        case "episode": return "Moment"
        default: return "Fact"
        }
    }

    private var color: Color {
        switch kind {
        case "profile", "preference": return Theme.accent
        case "episode": return Theme.ink2
        default: return Color(hex: 0x3F6F8F)
        }
    }
}
