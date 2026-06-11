import SwiftUI

// Repeatable workflows saved from conversations. A recipe starts a normal fresh chat when run, so it
// never bypasses consent; it just replays the intent and lets the daemon plan again from current state.
struct RecipesView: View {
    @Bindable var app: AppModel
    @State private var query = ""

    private var filtered: [RecipeSummary] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return app.recipes }
        return app.recipes.filter { recipe in
            recipe.name.lowercased().contains(q) || recipe.note.lowercased().contains(q)
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                header
                if !app.recipes.isEmpty { searchField }
                if app.recipes.isEmpty {
                    ComingSoon(
                        title: "Nothing saved",
                        note: "Save a useful conversation from the sidebar, then run it here as a fresh guarded chat."
                    )
                } else if filtered.isEmpty {
                    ComingSoon(title: "No matches", note: "No recipe matches \u{201C}\(query)\u{201D}.")
                } else {
                    VStack(spacing: 10) {
                        ForEach(filtered) { recipe in
                            let lastRunSessionId = recipe.lastRunSessionId ?? ""
                            RecipeRow(
                                recipe: recipe,
                                recentAppEvents: app.autonomyBriefing.recentAppEvents,
                                onRun: { app.runRecipe(recipe) },
                                onActivate: { app.activateRecipe(recipe.id) },
                                onSchedule: { app.scheduleRecipe(recipe) },
                                onScheduleAction: { app.scheduleActionRecipe(recipe) },
                                onScheduleFile: { path, actionMode in app.scheduleRecipeOnFile(recipe, path: path, actionMode: actionMode) },
                                onScheduleEvent: { event, actionMode in app.scheduleRecipeOnAppEvent(recipe, event: event, actionMode: actionMode) },
                                onPreapprove: { app.preapproveRecipe(recipe) },
                                onShare: { app.copyRecipeShare(recipe) },
                                onDelete: { app.deleteRecipe(recipe.id) },
                                onOpenLastRun: lastRunSessionId.isEmpty ? nil : { app.openSession(id: lastRunSessionId) },
                                onOpenSource: recipe.sourceSessionId.isEmpty ? nil : { app.openSession(id: recipe.sourceSessionId) }
                            )
                        }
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
        .onAppear {
            app.refreshRecipes()
            app.refreshAutonomyReview()
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("Recipes")
                .font(.system(size: 29, weight: .bold)).tracking(-0.4)
                .foregroundStyle(Theme.ink)
            Text("Repeat useful work without granting it extra trust. Every run starts as a normal conversation.")
                .font(.system(size: 15)).foregroundStyle(Theme.ink2)
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 13)).foregroundStyle(Theme.ink3)
            TextField("Search recipes", text: $query).textFieldStyle(.plain).font(.system(size: 14))
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

private struct RecipeRow: View {
    let recipe: RecipeSummary
    let recentAppEvents: [AutonomyBriefingAppEvent]
    let onRun: () -> Void
    let onActivate: () -> Void
    let onSchedule: () -> Void
    let onScheduleAction: () -> Void
    let onScheduleFile: (String, Bool) -> Void
    let onScheduleEvent: (String, Bool) -> Void
    let onPreapprove: () -> Void
    let onShare: () -> Void
    let onDelete: () -> Void
    let onOpenLastRun: (() -> Void)?
    let onOpenSource: (() -> Void)?
    @State private var hover = false
    @State private var watchPath = ""

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 8).fill(Color(hex: 0xE7ECE5))
                Image(systemName: recipe.isPreapproved ? "shield.fill" : (recipe.isActive ? "arrow.triangle.2.circlepath" : "wand.and.stars"))
                    .font(.system(size: 15, weight: .light))
                    .foregroundStyle(recipe.isActive ? Theme.ok : Theme.accent)
            }
            .frame(width: 40, height: 40)

            VStack(alignment: .leading, spacing: 5) {
                Text(recipe.name)
                    .font(.system(size: 14.5, weight: .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                Text(recipeDetail)
                    .font(.system(size: 12.5)).foregroundStyle(Theme.ink2)
                    .lineLimit(2).fixedSize(horizontal: false, vertical: true)
                if !recipe.stepsPreview.isEmpty {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(recipe.stepsPreview.prefix(2).enumerated()), id: \.offset) { _, step in
                            Text("- \(step)")
                                .font(.system(size: 11.5))
                                .foregroundStyle(Theme.ink3)
                                .lineLimit(1)
                        }
                    }
                }
                HStack(spacing: 8) {
                    if !recipe.isActive {
                        Text("Draft")
                            .font(.caption).foregroundStyle(Theme.accent)
                    } else if recipe.isPreapproved {
                        Text("Pre-approved")
                            .font(.caption).foregroundStyle(Theme.ok)
                    }
                    Text("\(recipe.stepCount) step\(recipe.stepCount == 1 ? "" : "s")")
                        .font(.caption).foregroundStyle(Theme.ink3)
                    Text("Run \(recipe.runCount)x")
                        .font(.caption).foregroundStyle(Theme.ink3)
                    Text(shortRelative(recipe.lastRunAt ?? recipe.updatedAt))
                        .font(.caption).foregroundStyle(Theme.ink3)
                }
                if recipe.isActive {
                    HStack(spacing: 7) {
                        TextField("Path or app event", text: $watchPath)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12))
                            .frame(maxWidth: 260)
                        Button(action: { onScheduleFile(cleanWatchPath, false) }) {
                            Image(systemName: "folder.badge.gearshape")
                                .font(.system(size: 12))
                                .foregroundStyle(cleanWatchPath.isEmpty ? Theme.ink3 : Theme.accent)
                        }
                        .buttonStyle(.plain)
                        .disabled(cleanWatchPath.isEmpty)
                        .help("Run when the file changes")
                        Button(action: { onScheduleEvent(cleanWatchPath, false) }) {
                            Image(systemName: "app.badge")
                                .font(.system(size: 12))
                                .foregroundStyle(cleanWatchPath.isEmpty ? Theme.ink3 : Theme.accent)
                        }
                        .buttonStyle(.plain)
                        .disabled(cleanWatchPath.isEmpty)
                        .help("Run when an app event is observed")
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
                        } label: {
                            Image(systemName: "list.bullet")
                                .font(.system(size: 12))
                                .foregroundStyle(Theme.ink3)
                        }
                        .buttonStyle(.plain)
                        .menuStyle(.borderlessButton)
                        .help("Choose a native app event")
                        if recipe.isPreapproved {
                            Button(action: { onScheduleFile(cleanWatchPath, true) }) {
                                Image(systemName: "bolt.badge.clock")
                                    .font(.system(size: 12))
                                    .foregroundStyle(cleanWatchPath.isEmpty ? Theme.ink3 : Theme.ok)
                            }
                            .buttonStyle(.plain)
                            .disabled(cleanWatchPath.isEmpty)
                            .help("Run action mode when the file changes")
                            Button(action: { onScheduleEvent(cleanWatchPath, true) }) {
                                Image(systemName: "bolt.circle")
                                    .font(.system(size: 12))
                                    .foregroundStyle(cleanWatchPath.isEmpty ? Theme.ink3 : Theme.ok)
                            }
                            .buttonStyle(.plain)
                            .disabled(cleanWatchPath.isEmpty)
                            .help("Run action mode when the app event is observed")
                        }
                    }
                }
            }

            Spacer(minLength: 8)

            HStack(spacing: 10) {
                if !recipe.isActive {
                    Button(action: onActivate) {
                        Image(systemName: "checkmark.circle").font(.system(size: 12)).foregroundStyle(Theme.ok)
                    }
                    .buttonStyle(.plain)
                    .opacity(hover ? 1 : 0)
                    .help("Activate draft")
                }

                if recipe.isActive {
                    Button(action: onSchedule) {
                        Image(systemName: "calendar.badge.clock").font(.system(size: 12)).foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .opacity(hover ? 1 : 0)
                    .help("Schedule daily")

                    Button(action: onPreapprove) {
                        Image(systemName: recipe.isPreapproved ? "shield.fill" : "shield").font(.system(size: 12)).foregroundStyle(recipe.isPreapproved ? Theme.ok : Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .opacity(hover ? 1 : 0)
                    .help(recipe.isPreapproved ? "Remove action pre-approval" : "Pre-approve action scheduling")

                    if recipe.isPreapproved {
                        Button(action: onScheduleAction) {
                            Image(systemName: "bolt.circle").font(.system(size: 12)).foregroundStyle(Theme.ink3)
                        }
                        .buttonStyle(.plain)
                        .opacity(hover ? 1 : 0)
                        .help("Schedule action mode")
                    }
                }

                Button(action: onShare) {
                    Image(systemName: "square.and.arrow.up").font(.system(size: 12)).foregroundStyle(Theme.ink3)
                }
                .buttonStyle(.plain)
                .opacity(hover ? 1 : 0)
                .help("Copy shareable recipe")

                if let onOpenLastRun {
                    Button(action: onOpenLastRun) {
                        Image(systemName: "clock.arrow.circlepath").font(.system(size: 12)).foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .opacity(hover ? 1 : 0)
                    .help("Open last run")
                }

                if let onOpenSource {
                    Button(action: onOpenSource) {
                        Image(systemName: "text.bubble").font(.system(size: 12)).foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .opacity(hover ? 1 : 0)
                    .help("Open source conversation")
                }

                Button(action: onDelete) {
                    Image(systemName: "trash").font(.system(size: 12)).foregroundStyle(Theme.ink3)
                }
                .buttonStyle(.plain)
                .opacity(hover ? 1 : 0)
                .help("Delete this recipe")

                Button(action: recipe.isActive ? onRun : onActivate) {
                    Image(systemName: "play.fill").font(.system(size: 11))
                        .foregroundStyle(recipe.isActive ? Theme.onInk : Theme.onAccent)
                        .frame(width: 26, height: 24)
                        .background(recipe.isActive ? Theme.ink : Theme.accent, in: RoundedRectangle(cornerRadius: 7))
                }
                .buttonStyle(.plain)
                .help(recipe.isActive ? "Run recipe" : "Activate draft")
            }
        }
        .padding(15)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(hover ? Theme.hair2 : Theme.hair, lineWidth: 0.5))
        .contentShape(Rectangle())
        .onTapGesture { recipe.isActive ? onRun() : onActivate() }
        .onHover { isOn in withAnimation(.easeOut(duration: 0.15)) { hover = isOn } }
    }

    private var recipeDetail: String {
        if !recipe.isActive && recipe.note.isEmpty { return "Drafted from self-improvement. Review before running." }
        if recipe.isPreapproved && recipe.note.isEmpty { return "Pre-approved for scheduled action mode." }
        if recipe.note.isEmpty { return "Runs as a normal guarded chat." }
        return recipe.note
    }

    private var cleanWatchPath: String {
        watchPath.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
