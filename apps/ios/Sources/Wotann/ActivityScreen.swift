import SwiftUI

struct ActivityView: View {
    @Environment(AppModel.self) private var app
    @State private var items: [ActivityItem] = []
    @State private var unreachable = false
    @State private var browserItems: [BrowserHistoryItem] = []
    @State private var browserUnreachable = false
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
        VStack(spacing: 0) {
            ScreenHeader(title: "Activity")
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if items.isEmpty && browserItems.isEmpty && !browserFilterActive {
                        EmptyNote(text: unreachable
                            ? "Couldn't reach your Mac. Make sure it is awake, then pull to retry."
                            : "Nothing yet. What your agent does will show up here.")
                    }
                    if !browserItems.isEmpty || browserFilterActive {
                        browserSectionHeader
                        browserSearchField
                        if browserItems.isEmpty {
                            EmptyNote(text: browserUnreachable
                                ? "Couldn't load browser history. Make sure your Mac is awake, then pull to retry."
                                : "No browser work matches this filter.")
                        } else {
                            ForEach(browserItems.prefix(16)) { item in
                                BrowserHistoryCard(item: item) {
                                    browserScreenshotReview = BrowserScreenshotReview(
                                        current: item,
                                        previous: previousScreenshot(before: item)
                                    )
                                }
                                    .padding(.horizontal, 18).padding(.bottom, 10)
                            }
                        }
                    }
                    if !items.isEmpty {
                        sectionTitle("All activity")
                    }
                    ForEach(items) { item in
                        HStack(alignment: .top, spacing: 11) {
                            ClayGlyph(symbol: item.symbol)
                            VStack(alignment: .leading, spacing: 3) {
                                if !item.title.isEmpty {
                                    Text(item.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.ink)
                                }
                                Text(item.text).font(.system(size: 12.5)).foregroundStyle(Ink.ink2).lineLimit(3)
                                Text(shortRelative(item.at)).font(.system(size: 10.5)).foregroundStyle(Ink.ink3)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(13)
                        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
                        .padding(.horizontal, 18).padding(.bottom, 10)
                    }
                }
                .padding(.bottom, TabScrollMetrics.bottomTail)
            }
        }
        .background(Ink.paper)
        .task { await loadActivity() }
        .task(id: browserLoadToken) { await loadBrowserDebounced() }
        .sheet(item: $browserScreenshotReview) { review in
            BrowserScreenshotReviewSheet(review: review)
        }
        .refreshable {
            await loadActivity()
            await loadBrowser()
        }
    }

    private var browserSectionHeader: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Browser")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
                Spacer(minLength: 8)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(BrowserReviewScope.allCases) { scope in
                        Button { browserScope = scope } label: {
                            Text(scope.rawValue)
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(browserScope == scope ? Ink.onInk : Ink.ink2)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .background(browserScope == scope ? Ink.ink : Ink.card, in: Capsule())
                                .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 4)
        .padding(.bottom, 8)
    }

    private var browserSearchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 13)).foregroundStyle(Ink.ink3)
            TextField("Search browser history", text: $browserQuery)
                .textInputAutocapitalization(.never)
                .disableAutocorrection(true)
                .font(.system(size: 14))
                .foregroundStyle(Ink.ink)
            if !browserSearchQuery.isEmpty {
                Button { browserQuery = "" } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 13)).foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
        .padding(.horizontal, 18).padding(.bottom, 10)
    }

    private func loadActivity() async {
        do {
            let result = try await app.link.rpc("activity.recent", ["limit": 60])
            items = (result["activity"] as? [[String: Any]] ?? []).compactMap { ActivityItem(json: $0) }
            unreachable = false
        } catch {
            // A dropped link must not masquerade as a genuinely empty history.
            unreachable = items.isEmpty
        }
    }

    private func loadBrowserDebounced() async {
        if !browserSearchQuery.isEmpty {
            try? await Task.sleep(nanoseconds: 220_000_000)
            if Task.isCancelled { return }
        }
        await loadBrowser()
    }

    private func loadBrowser() async {
        var params: [String: Any] = ["limit": 80]
        if let kind = browserScope.kindParam { params["kind"] = kind }
        if !browserSearchQuery.isEmpty { params["query"] = browserSearchQuery }
        if let ok = browserScope.okParam { params["ok"] = ok }
        if let verified = browserScope.verifiedParam { params["verified"] = verified }
        if let rollback = browserScope.rollbackParam { params["rollback"] = rollback }
        do {
            let result = try await app.link.rpc("browser.history", params)
            browserItems = (result["history"] as? [[String: Any]] ?? []).compactMap { BrowserHistoryItem(json: $0) }
            browserUnreachable = false
        } catch {
            browserUnreachable = browserItems.isEmpty
        }
    }

    private func previousScreenshot(before item: BrowserHistoryItem) -> BrowserHistoryItem? {
        guard let index = browserItems.firstIndex(where: { $0.id == item.id }) else { return nil }
        let currentHost = browserHistoryHostKey(item.url)
        return browserItems.dropFirst(index + 1).first { candidate in
            guard candidate.screenshot?.previewImageUrl != nil else { return false }
            if !item.sessionId.isEmpty, candidate.sessionId != item.sessionId { return false }
            let candidateHost = browserHistoryHostKey(candidate.url)
            return currentHost.isEmpty || candidateHost.isEmpty || currentHost == candidateHost
        }
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(Ink.ink3)
            .padding(.horizontal, 20)
            .padding(.top, 4)
            .padding(.bottom, 8)
    }
}
