import SwiftUI

struct ArtifactsView: View {
    @Environment(AppModel.self) private var app
    let openThread: ThreadOpenAction
    @State private var loadFailure: String?

    var body: some View {
        VStack(spacing: 0) {
            ScreenHeader(title: "Artifacts")
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if let loadFailure {
                        EmptyNote(text: loadFailure)
                    } else if app.artifacts.isEmpty {
                        EmptyNote(text: app.artifactsLoadFailed
                            ? "Couldn't reach your Mac. Make sure it is awake, then pull to retry."
                            : "Documents Wotann makes will land here.")
                    } else {
                        ForEach(app.artifacts) { artifact in
                            ArtifactLibraryRow(
                                artifact: artifact,
                                open: { openArtifact(artifact) },
                                delete: { Task { await app.deleteArtifact(artifact.id) } }
                            )
                        }
                    }
                }
                .padding(.horizontal, 18)
                .padding(.bottom, TabScrollMetrics.bottomTail)
            }
        }
        .background(Ink.paper)
        .task { await loadArtifacts() }
        .task(id: app.selectedProjectId) { await loadArtifacts() }
        .refreshable { await loadArtifacts() }
    }

    private func loadArtifacts() async {
        await app.loadArtifacts()
        loadFailure = app.artifactsLoadFailed ? "Couldn't reach your Mac. Make sure it is awake, then pull to retry." : nil
    }

    private func openArtifact(_ summary: ArtifactSummary) {
        Task {
            do {
                let result = try await app.link.rpc("artifacts.get", ["id": summary.id])
                guard let json = result["artifact"] as? [String: Any],
                      let artifact = Artifact(json: json) else { return }
                let model = ThreadModel(
                    sessionId: artifact.sessionId ?? app.newSessionID(),
                    title: artifact.title,
                    link: app.link,
                    projectId: artifact.projectId,
                    isNew: false
                )
                model.openArtifact = artifact
                loadFailure = nil
                openThread(model)
            } catch {
                loadFailure = "Couldn't open that artifact. Make sure your Mac is awake, then try again."
            }
        }
    }
}

private struct ArtifactLibraryRow: View {
    let artifact: ArtifactSummary
    let open: () -> Void
    let delete: () -> Void

    var body: some View {
        libraryRow(
            symbol: artifact.symbol,
            title: artifact.title,
            detail: artifact.preview.isEmpty ? artifact.kindLabel : artifact.preview,
            foot: artifactFoot,
            primary: open,
            trailing: delete,
            trailingSymbol: "trash"
        )
    }

    private var artifactFoot: String {
        let when = shortRelative(artifact.updatedAt)
        let edits = artifact.versionCount == 0 ? "" : "\(artifact.versionCount) edit\(artifact.versionCount == 1 ? "" : "s")"
        return [when, edits].filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
    }
}

struct RecipeLibraryRow: View {
    let recipe: RecipeSummary
    let recentAppEvents: [AutonomyBriefingAppEvent]
    let run: () -> Void
    let activate: () -> Void
    let schedule: () -> Void
    let scheduleAction: () -> Void
    let scheduleFile: (String, Bool) -> Void
    let scheduleEvent: (String, Bool) -> Void
    let makeLocationEvent: (LocationTriggerPhase) async -> String?
    let preapprove: () -> Void
    let share: () -> Void
    let openLastRun: (() -> Void)?
    let openSource: (() -> Void)?
    let delete: () -> Void
    @State private var watchPath = ""

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 8) {
                Button(action: run) {
                    LibraryRowBody(
                        symbol: recipe.isActive ? "arrow.triangle.2.circlepath" : "wand.and.stars",
                        title: recipe.name,
                        detail: recipeDetail,
                        foot: recipeFoot,
                        steps: Array(recipe.stepsPreview.prefix(2))
                    )
                }
                .buttonStyle(.plain)
                .disabled(!recipe.isActive)
                .opacity(recipe.isActive ? 1 : 0.72)
                if recipe.isActive {
                    HStack(spacing: 8) {
                        TextField("Path or app event", text: $watchPath)
                            .textInputAutocapitalization(.never)
                            .disableAutocorrection(true)
                            .font(.system(size: 12.5))
                            .foregroundStyle(Ink.ink)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                        Button { scheduleFile(cleanWatchPath, false) } label: {
                            Image(systemName: "folder.badge.gearshape")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(cleanWatchPath.isEmpty ? Ink.ink3 : Ink.clayInk)
                                .frame(width: 34, height: 34)
                                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                        }
                        .buttonStyle(.plain)
                        .disabled(cleanWatchPath.isEmpty)
                        Button { scheduleEvent(cleanWatchPath, false) } label: {
                            Image(systemName: "app.badge")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(cleanWatchPath.isEmpty ? Ink.ink3 : Ink.clayInk)
                                .frame(width: 34, height: 34)
                                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                        }
                        .buttonStyle(.plain)
                        .disabled(cleanWatchPath.isEmpty)
                        Menu {
                            Button("Calendar meeting") { watchPath = "Calendar: meeting starts" }
                            Button("Reminder due") { watchPath = "Reminders: reminder due" }
                            Button("Unread mail") { watchPath = "Mail: unread message" }
                            Button("Note changed") { watchPath = "Notes: note changed" }
                            Button("Music playing") { watchPath = "Music: track playing" }
                            if !recentAppEvents.isEmpty {
                                Divider()
                                ForEach(recentAppEvents) { event in
                                    Button(event.shortTitle) { watchPath = event.event }
                                }
                            }
                            Button("Arrive here") { fillCurrentLocationTrigger(.enter) }
                            Button("Leave here") { fillCurrentLocationTrigger(.exit) }
                        } label: {
                            Image(systemName: LocationTriggerEvent.parse(cleanWatchPath) == nil ? "app.badge" : "location.circle.fill")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(Ink.clayInk)
                                .frame(width: 34, height: 34)
                                .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                        }
                        .buttonStyle(.plain)
                        if recipe.isPreapproved {
                            Button { scheduleFile(cleanWatchPath, true) } label: {
                                Image(systemName: "bolt.badge.clock")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(cleanWatchPath.isEmpty ? Ink.ink3 : Ink.ok)
                                    .frame(width: 34, height: 34)
                                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                            }
                            .buttonStyle(.plain)
                            .disabled(cleanWatchPath.isEmpty)
                            Button { scheduleEvent(cleanWatchPath, true) } label: {
                                Image(systemName: "bolt.circle")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(cleanWatchPath.isEmpty ? Ink.ink3 : Ink.ok)
                                    .frame(width: 34, height: 34)
                                    .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 10))
                            }
                            .buttonStyle(.plain)
                            .disabled(cleanWatchPath.isEmpty)
                        }
                    }
                    .padding(.leading, 4)
                }
            }

            VStack(spacing: 10) {
                if !recipe.isActive {
                    Button(action: activate) {
                        Image(systemName: "checkmark.circle").font(.system(size: 12)).foregroundStyle(Ink.ok)
                    }
                    .buttonStyle(.plain)
                }
                if recipe.isActive {
                    Button(action: schedule) {
                        Image(systemName: "calendar.badge.clock").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                    Button(action: preapprove) {
                        Image(systemName: recipe.isPreapproved ? "shield.fill" : "shield").font(.system(size: 12)).foregroundStyle(recipe.isPreapproved ? Ink.ok : Ink.ink3)
                    }
                    .buttonStyle(.plain)
                    if recipe.isPreapproved {
                        Button(action: scheduleAction) {
                            Image(systemName: "bolt.circle").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                        }
                        .buttonStyle(.plain)
                    }
                }
                Button(action: share) {
                    Image(systemName: "square.and.arrow.up").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
                if let openLastRun {
                    Button(action: openLastRun) {
                        Image(systemName: "clock.arrow.circlepath").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                }
                if let openSource {
                    Button(action: openSource) {
                        Image(systemName: "text.bubble").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                }
                Button(action: delete) {
                    Image(systemName: "trash").font(.system(size: 12)).foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
            .padding(.top, 13)
        }
        .padding(.bottom, 10)
    }

    private var recipeDetail: String {
        if !recipe.isActive && recipe.note.isEmpty { return "Drafted from self-improvement. Review before running." }
        if recipe.isPreapproved && recipe.note.isEmpty { return "Pre-approved for scheduled action mode." }
        if recipe.note.isEmpty { return "Runs as a normal guarded chat." }
        return recipe.note
    }

    private var recipeFoot: String {
        let when = shortRelative(recipe.lastRunAt ?? recipe.updatedAt)
        let status = recipe.isActive ? "" : "Draft \u{00B7} "
        let approval = recipe.isPreapproved ? "Pre-approved \u{00B7} " : ""
        return "\(status)\(approval)\(recipe.stepCount) step\(recipe.stepCount == 1 ? "" : "s") \u{00B7} Run \(recipe.runCount)x\(when.isEmpty ? "" : " \u{00B7} \(when)")"
    }

    private var cleanWatchPath: String {
        watchPath.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func fillCurrentLocationTrigger(_ phase: LocationTriggerPhase) {
        Task {
            guard let event = await makeLocationEvent(phase) else { return }
            watchPath = event
        }
    }
}

private func libraryRow(
    symbol: String,
    title: String,
    detail: String,
    foot: String,
    primary: @escaping () -> Void,
    trailing: @escaping () -> Void,
    trailingSymbol: String
) -> some View {
    HStack(alignment: .top, spacing: 10) {
        Button(action: primary) {
            LibraryRowBody(symbol: symbol, title: title, detail: detail, foot: foot, steps: [])
        }
        .buttonStyle(.plain)

        Button(action: trailing) {
            Image(systemName: trailingSymbol).font(.system(size: 12)).foregroundStyle(Ink.ink3)
        }
        .buttonStyle(.plain)
        .padding(.top, 13)
    }
    .padding(.bottom, 10)
}

private struct LibraryRowBody: View {
    let symbol: String
    let title: String
    let detail: String
    let foot: String
    let steps: [String]

    var body: some View {
        HStack(alignment: .top, spacing: 11) {
            ClayGlyph(symbol: symbol)
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text(detail).font(.system(size: 12.5)).foregroundStyle(Ink.ink2).lineLimit(2)
                ForEach(Array(steps.enumerated()), id: \.offset) { _, step in
                    Text("- \(step)").font(.system(size: 11)).foregroundStyle(Ink.ink3).lineLimit(1)
                }
                if !foot.isEmpty {
                    Text(foot).font(.system(size: 10.5)).foregroundStyle(Ink.ink3).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(13)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
        .contentShape(Rectangle())
    }
}
