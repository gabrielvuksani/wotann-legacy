import SwiftUI

private enum BrowserReviewScope: String, CaseIterable, Identifiable {
    case all = "All"
    case actions = "Actions"
    case reads = "Reads"
    case verified = "Verified"
    case rollback = "Rollback"
    case failed = "Failed"

    var id: String { rawValue }

    var kindParam: String? {
        switch self {
        case .actions: return "action"
        case .reads: return "read"
        case .all, .verified, .rollback, .failed: return nil
        }
    }

    var okParam: Bool? {
        self == .failed ? false : nil
    }

    var verifiedParam: Bool? {
        self == .verified ? true : nil
    }

    var rollbackParam: String? {
        self == .rollback ? "attempted" : nil
    }
}

// The Activity surface: what Wotann did across all your conversations, newest first, from the
// daemon's activity.recent. Each row opens the conversation it happened in.
struct ActivityView: View {
    let entries: [ActivityEntry]
    let browserHistory: [BrowserHistoryEntry]
    let onOpen: (String) -> Void
    let onRefreshActivity: () -> Void
    let onRefreshBrowser: (_ kind: String?, _ query: String?, _ ok: Bool?, _ verified: Bool?, _ rollback: String?) -> Void
    @State private var browserScope: BrowserReviewScope = .all
    @State private var browserQuery = ""
    @State private var browserScreenshotReview: BrowserScreenshotReview?

    private var browserSearchQuery: String {
        browserQuery.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var browserFilterActive: Bool {
        browserScope != .all || !browserSearchQuery.isEmpty
    }

    private var browserLoadToken: String {
        "\(browserScope.rawValue)|\(browserSearchQuery)"
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("Activity")
                    .font(.largeTitle.weight(.semibold))
                    .foregroundStyle(Theme.ink)

                if entries.isEmpty && browserHistory.isEmpty && !browserFilterActive {
                    ComingSoon(title: "Nothing yet",
                               note: "What Wotann does across your conversations will show up here.")
                } else {
                    if !browserHistory.isEmpty || browserFilterActive {
                        browserHistorySection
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
        .onAppear(perform: onRefreshActivity)
        .task(id: browserLoadToken) { await refreshBrowserHistory() }
        .sheet(item: $browserScreenshotReview) { review in
            BrowserScreenshotReviewSheet(review: review) {
                onOpen(review.current.sessionId)
            }
        }
    }

    private var browserHistorySection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center, spacing: 12) {
                Text("Browser history")
                    .font(.headline)
                    .foregroundStyle(Theme.ink)
                Spacer(minLength: 12)
                Picker("Browser history", selection: $browserScope) {
                    ForEach(BrowserReviewScope.allCases) { scope in
                        Text(scope.rawValue).tag(scope)
                    }
                }
                .pickerStyle(.segmented)
                .frame(width: 430)
            }
            browserSearchField
            if browserHistory.isEmpty {
                ComingSoon(title: "No matching browser work",
                           note: "Try another scope or search term.")
            } else {
                VStack(spacing: 0) {
                    ForEach(Array(browserHistory.prefix(16).enumerated()), id: \.element.id) { index, entry in
                        BrowserHistoryRow(entry: entry, showDivider: index < min(browserHistory.count, 16) - 1) {
                            onOpen(entry.sessionId)
                        } onReviewScreenshot: {
                            browserScreenshotReview = BrowserScreenshotReview(
                                current: entry,
                                previous: previousScreenshot(before: entry)
                            )
                        }
                    }
                }
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
                .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
            }
        }
    }

    private var browserSearchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 13)).foregroundStyle(Theme.ink3)
            TextField("Search browser history", text: $browserQuery)
                .textFieldStyle(.plain)
                .font(.system(size: 14))
            if !browserSearchQuery.isEmpty {
                Button { browserQuery = "" } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 13)).foregroundStyle(Theme.ink3)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private func refreshBrowserHistory() async {
        if !browserSearchQuery.isEmpty {
            try? await Task.sleep(nanoseconds: 220_000_000)
            if Task.isCancelled { return }
        }
        onRefreshBrowser(
            browserScope.kindParam,
            browserSearchQuery.isEmpty ? nil : browserSearchQuery,
            browserScope.okParam,
            browserScope.verifiedParam,
            browserScope.rollbackParam
        )
    }

    private func previousScreenshot(before entry: BrowserHistoryEntry) -> BrowserHistoryEntry? {
        guard let index = browserHistory.firstIndex(where: { $0.id == entry.id }) else { return nil }
        let currentHost = browserHistoryHostKey(entry.url)
        return browserHistory.dropFirst(index + 1).first { candidate in
            guard candidate.screenshot?.previewImageUrl != nil else { return false }
            // The before-image must provably share the conversation or the site; an empty
            // id or host is not a wildcard, or an unrelated page becomes the baseline.
            let sameSession = !entry.sessionId.isEmpty && candidate.sessionId == entry.sessionId
            let sameHost = !currentHost.isEmpty && browserHistoryHostKey(candidate.url) == currentHost
            return sameSession || sameHost
        }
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
            Image(systemName: "bookmark").font(.system(size: 11)).foregroundStyle(Theme.ink3).frame(width: 16)
        default:
            Circle()
                .fill(entry.consequential ? Theme.accent : Theme.ink3)
                .frame(width: 7, height: 7)
                .frame(width: 16)
        }
    }
}
