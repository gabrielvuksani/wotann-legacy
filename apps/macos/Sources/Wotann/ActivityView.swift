import SwiftUI

// The Activity surface: what Wotann did across all your conversations, newest first, from the
// daemon's activity.recent. Each row opens the conversation it happened in.
struct ActivityView: View {
    let entries: [ActivityEntry]
    let browserHistory: [BrowserHistoryEntry]
    let onOpen: (String) -> Void
    let onRefresh: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("Activity")
                    .font(.largeTitle.weight(.semibold))
                    .foregroundStyle(Theme.ink)

                if entries.isEmpty && browserHistory.isEmpty {
                    ComingSoon(title: "Nothing yet",
                               note: "What Wotann does across your conversations will show up here.")
                } else {
                    if !browserHistory.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Browser history")
                                .font(.headline)
                                .foregroundStyle(Theme.ink)
                            VStack(spacing: 0) {
                                ForEach(Array(browserHistory.prefix(12).enumerated()), id: \.element.id) { index, entry in
                                    BrowserHistoryRow(entry: entry, showDivider: index < min(browserHistory.count, 12) - 1) {
                                        onOpen(entry.sessionId)
                                    }
                                }
                            }
                            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
                            .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
                        }
                    }
                    if !entries.isEmpty {
                        VStack(spacing: 0) {
                            ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
                                ActivityRow(entry: entry, showDivider: index < entries.count - 1) {
                                    onOpen(entry.sessionId)
                                }
                            }
                        }
                        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
                        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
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
}

// One activity entry: a marker by kind, the action, the conversation it was in, and when.
struct ActivityRow: View {
    let entry: ActivityEntry
    let showDivider: Bool
    let onOpen: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 12) {
                marker
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.text)
                        .font(.subheadline)
                        .foregroundStyle(Theme.ink)
                        .lineLimit(1)
                    if !entry.title.isEmpty {
                        Text(entry.title)
                            .font(.caption)
                            .foregroundStyle(Theme.ink3)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 12)
                Text(shortRelative(entry.at))
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(hover ? Theme.ink.opacity(0.035) : Color.clear)
            .overlay(alignment: .bottom) {
                if showDivider {
                    Rectangle().fill(Theme.hair).frame(height: 0.5).padding(.horizontal, 16)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.14)) { hover = isOn }
        }
    }

    @ViewBuilder private var marker: some View {
        switch entry.kind {
        case "error":
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 11)).foregroundStyle(Theme.accent).frame(width: 16)
        case "memory":
            Image(systemName: "brain").font(.system(size: 11)).foregroundStyle(Theme.ink3).frame(width: 16)
        default:
            Circle()
                .fill(entry.consequential ? Theme.accent : Theme.ink3)
                .frame(width: 7, height: 7)
                .frame(width: 16)
        }
    }
}
