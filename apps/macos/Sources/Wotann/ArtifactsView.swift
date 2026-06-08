import SwiftUI

// The artifacts library: everything Wotann made that you can reopen and edit - drafts and documents
// today. Grouped by project (with a loose section), searchable; each card reopens the conversation and
// its Canvas, or forgets it. Reads the daemon's artifacts.list; honest when there's nothing yet.
struct ArtifactsView: View {
    @Bindable var app: AppModel
    @State private var query = ""

    private var filtered: [ArtifactSummary] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return app.artifacts }
        return app.artifacts.filter { $0.title.lowercased().contains(q) || $0.preview.lowercased().contains(q) }
    }

    // Grouped: each project (in sidebar order) that has artifacts, then a loose "not in a project" group.
    private var groups: [ArtifactGroup] {
        let items = filtered
        var out: [ArtifactGroup] = []
        for project in app.projects {
            let inProject = items.filter { $0.projectId == project.id }
            if !inProject.isEmpty { out.append(ArtifactGroup(project: project, items: inProject)) }
        }
        let knownProjectIds = Set(app.projects.map { $0.id })
        let loose = items.filter { summary in
            guard let pid = summary.projectId else { return true }
            return !knownProjectIds.contains(pid)
        }
        if !loose.isEmpty { out.append(ArtifactGroup(project: nil, items: loose)) }
        return out
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                header
                if !app.artifacts.isEmpty { searchField }
                if app.artifacts.isEmpty {
                    ComingSoon(
                        title: "Nothing yet",
                        note: "When Wotann drafts or builds something you can open and edit, it lands here - reopen it, revise it, or forget it anytime."
                    )
                } else if filtered.isEmpty {
                    ComingSoon(title: "No matches", note: "No artifact matches \u{201C}\(query)\u{201D}.")
                } else {
                    ForEach(groups) { group in
                        section(for: group)
                    }
                }
            }
            .padding(.horizontal, 40)
            .padding(.top, 28)
            .padding(.bottom, 40)
            .frame(maxWidth: 820, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Theme.paper)
        .onAppear { app.refreshArtifacts() }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("Artifacts")
                .font(.system(size: 29, weight: .bold)).tracking(-0.4)
                .foregroundStyle(Theme.ink)
            Text("Everything Wotann made that you can open and edit. Drafts and documents, kept and revisable.")
                .font(.system(size: 15)).foregroundStyle(Theme.ink2)
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 13)).foregroundStyle(Theme.ink3)
            TextField("Search artifacts", text: $query).textFieldStyle(.plain).font(.system(size: 14))
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private func section(for group: ArtifactGroup) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 8) {
                if let project = group.project {
                    RoundedRectangle(cornerRadius: 4).fill(project.color).frame(width: 11, height: 11)
                    Text(project.name.uppercased()).font(.system(size: 11, weight: .bold)).tracking(0.5).foregroundStyle(Theme.ink2)
                } else {
                    Text("CHATS").font(.system(size: 11, weight: .bold)).tracking(0.5).foregroundStyle(Theme.ink3)
                }
            }
            VStack(spacing: 10) {
                ForEach(group.items) { item in
                    ArtifactRow(
                        item: item,
                        onOpen: { app.openArtifact(item) },
                        onForget: { app.forgetArtifact(item.id) }
                    )
                }
            }
        }
    }
}

private struct ArtifactGroup: Identifiable {
    let project: Project?
    let items: [ArtifactSummary]
    var id: String { project?.id ?? "__loose__" }
}

private struct ArtifactRow: View {
    let item: ArtifactSummary
    let onOpen: () -> Void
    let onForget: () -> Void
    @State private var hover = false
    private var symbol: String {
        switch item.type {
        case "comparison": return "tablecells"
        case "admin_case": return "doc.text.magnifyingglass"
        default: return "doc.text"
        }
    }

    var body: some View {
        // The whole card opens the artifact via a tap gesture, not a Button, so the trash Button can
        // live inside it: a Button nested in a Button makes the outer tap unreliable on macOS.
        HStack(alignment: .top, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 8).fill(Color(hex: 0xEFE7DC))
                Image(systemName: symbol).font(.system(size: 16, weight: .light)).foregroundStyle(Theme.accent)
            }
            .frame(width: 40, height: 40)

            VStack(alignment: .leading, spacing: 4) {
                Text(item.title)
                    .font(.system(size: 14.5, weight: .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                Text(item.preview)
                    .font(.system(size: 12.5)).foregroundStyle(Theme.ink2)
                    .lineLimit(2).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    Text(shortRelative(item.updatedAt)).font(.caption).foregroundStyle(Theme.ink3)
                    if item.versionCount > 0 {
                        Text("\(item.versionCount) edit\(item.versionCount == 1 ? "" : "s")")
                            .font(.caption).foregroundStyle(Theme.ink3)
                    }
                }
            }

            Spacer(minLength: 8)

            Button(action: onForget) {
                Image(systemName: "trash").font(.system(size: 12)).foregroundStyle(Theme.ink3)
            }
            .buttonStyle(.plain)
            .opacity(hover ? 1 : 0)
            .help("Forget this artifact")
        }
        .padding(15)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(hover ? Theme.hair2 : Theme.hair, lineWidth: 0.5))
        .contentShape(Rectangle())
        .onTapGesture { onOpen() }
        .onHover { isOn in withAnimation(.easeOut(duration: 0.15)) { hover = isOn } }
    }
}
