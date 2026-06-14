import SwiftUI

struct EmptyConversationState {
    let macName: String
    let projectName: String
    let needCount: Int
    let runningCount: Int
    let recentCount: Int
    let recent: [SessionSummary]
}

struct ConversationScrollFollower: View {
    let model: ThreadModel
    let scroll: (Bool) -> Void

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            // Follow conversation-level changes from a tiny observer, not from the scroll container that
            // owns every turn row. Streaming text stays on a coarse bucket so token cadence does not
            // rebuild the LazyVStack just to keep the bottom pinned.
            .onChange(of: settledSignal) { _, _ in scroll(!model.running) }
            .onChange(of: liveSignal) { _, _ in scroll(false) }
    }

    private var settledSignal: String {
        let t = model.latest
        return "\(model.turns.count).\(t?.finished ?? false).\(model.running).\(model.question?.callId ?? "")"
    }

    private var liveSignal: String {
        guard let turn = model.latest, turn.running else { return "idle" }
        return "\(turn.id).\(turn.answerScrollBucket).\(turn.liveStageRevision)"
    }
}

struct ConversationProjectMenu: View {
    let current: Project?
    let projects: [Project]
    let setProject: (String?) -> Void

    var body: some View {
        Menu {
            Button { setProject(nil) } label: {
                if current == nil { Label("No project", systemImage: "checkmark") }
                else { Text("No project") }
            }
            if !projects.isEmpty { Divider() }
            ForEach(projects) { project in
                Button { setProject(project.id) } label: {
                    if current?.id == project.id { Label(project.name, systemImage: "checkmark") }
                    else { Text(project.name) }
                }
            }
        } label: {
            HStack(spacing: 6) {
                Circle()
                    .fill(current.map { Color(hexString: $0.colorHex) } ?? Ink.ink3)
                    .frame(width: 7, height: 7)
                Text(current?.name ?? "No project")
                    .font(.system(size: 11.5, weight: .semibold))
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                    .allowsTightening(true)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 128, alignment: .leading)
                Image(systemName: "chevron.down")
                    .font(.system(size: 8, weight: .bold))
            }
            .foregroundStyle(Ink.ink2)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(Ink.sunk, in: Capsule())
            .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
    }
}

struct EmptyConversation: View {
    let macName: String
    let projectName: String
    let needCount: Int
    let runningCount: Int
    let recentCount: Int
    let accessLabel: String
    let modelLabel: String
    let recent: [SessionSummary]
    let pick: (String) -> Void
    let openSession: (SessionSummary) -> Void

    var body: some View {
        GeometryReader { geo in
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    NewThreadPrimer(
                        macName: macName,
                        projectName: projectName,
                        needCount: needCount,
                        runningCount: runningCount,
                        recentCount: recentCount,
                        accessLabel: accessLabel,
                        modelLabel: modelLabel,
                        pick: pick
                    )
                    if !recent.isEmpty {
                        RecentConversationPickups(sessions: recent, open: openSession)
                    }
                }
                .frame(maxWidth: .infinity, minHeight: max(geo.size.height - 24, 320), alignment: .bottom)
                .padding(.horizontal, 16)
                .padding(.top, 14)
                .padding(.bottom, 18)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
        }
    }
}

private struct NewThreadPrimer: View {
    let macName: String
    let projectName: String
    let needCount: Int
    let runningCount: Int
    let recentCount: Int
    let accessLabel: String
    let modelLabel: String
    let pick: (String) -> Void

    private let starters = [
        "Summarize what changed today",
        "Find the files I touched last",
        "Plan the next product slice",
        "Review my Downloads",
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 12).fill(Ink.clayTint)
                    DeskCursor(scale: 0.9)
                }
                .frame(width: 46, height: 46)
                VStack(alignment: .leading, spacing: 5) {
                    MacReadyTitle(macName: macName)
                    Text("Your Mac is connected and ready.")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                        .lineLimit(2)
                }
                .layoutPriority(1)
                Spacer(minLength: 0)
            }

            NewThreadStatusGrid(accessLabel: accessLabel, modelLabel: modelLabel)
            NewThreadDeskMetrics(
                projectName: projectName,
                needCount: needCount,
                runningCount: runningCount,
                recentCount: recentCount
            )

            VStack(spacing: 7) {
                ForEach(starters, id: \.self) { starter in
                    Button { pick(starter) } label: {
                        HStack(spacing: 9) {
                            Image(systemName: symbol(for: starter))
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(Ink.clay)
                                .frame(width: 16)
                            Text(starter)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(Ink.ink)
                                .lineLimit(2)
                                .fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 4)
                            Image(systemName: "plus")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(Ink.ink3)
                        }
                        .padding(.horizontal, 12).padding(.vertical, 10)
                        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair2, lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(14)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.hair2, lineWidth: 0.5))
        .liftSmall()
    }

    private func symbol(for starter: String) -> String {
        if starter.hasPrefix("Summarize") { return "sparkle.magnifyingglass" }
        if starter.hasPrefix("Find") { return "folder" }
        if starter.hasPrefix("Plan") { return "checklist" }
        return "arrow.down.doc"
    }
}

private struct NewThreadStatusGrid: View {
    let accessLabel: String
    let modelLabel: String

    var body: some View {
        Grid(horizontalSpacing: 7, verticalSpacing: 7) {
            GridRow {
                NewThreadStatus(symbol: "macwindow", title: "Local Mac", value: "Online")
                NewThreadStatus(symbol: "shield", title: "Access", value: accessLabel)
            }
            GridRow {
                NewThreadStatus(symbol: "dot.radiowaves.left.and.right", title: "Watch", value: "Live")
                NewThreadStatus(symbol: "cpu", title: "Model", value: modelLabel)
            }
        }
    }
}

private struct NewThreadDeskMetrics: View {
    let projectName: String
    let needCount: Int
    let runningCount: Int
    let recentCount: Int

    var body: some View {
        HStack(spacing: 7) {
            NewThreadMetric(symbol: "folder", title: "Context", value: projectName, tint: Ink.ink2)
            NewThreadMetric(symbol: "hand.raised", title: "Needs", value: "\(needCount)", tint: needCount > 0 ? Ink.clay : Ink.ink3)
            NewThreadMetric(symbol: "bolt.horizontal", title: "Live", value: "\(runningCount)", tint: runningCount > 0 ? Ink.warm : Ink.ink3)
            NewThreadMetric(symbol: "clock.arrow.circlepath", title: "Recent", value: "\(recentCount)", tint: Ink.ink3)
        }
    }
}

private struct NewThreadMetric: View {
    let symbol: String
    let title: String
    let value: String
    let tint: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 5) {
                Image(systemName: symbol)
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(tint)
                Text(title.uppercased())
                    .font(.system(size: 8.5, weight: .heavy))
                    .foregroundStyle(Ink.ink3)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
            }
            Text(value)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Ink.ink2)
                .lineLimit(2)
                .minimumScaleFactor(0.75)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
        .background(Ink.raised, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private struct NewThreadStatus: View {
    let symbol: String
    let title: String
    let value: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: symbol)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Ink.clay)
                .frame(width: 20, height: 20)
                .background(Ink.clayTint, in: Circle())
                .overlay(Circle().stroke(Ink.clayLine, lineWidth: 0.5))
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
                    .lineLimit(1)
                Text(value)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                    .lineLimit(2)
                    .minimumScaleFactor(0.82)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Ink.hair2, lineWidth: 0.5))
    }
}

private struct RecentConversationPickups: View {
    let sessions: [SessionSummary]
    let open: (SessionSummary) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                Image(systemName: "clock.arrow.circlepath")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Ink.clay)
                Text("Pick up")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Ink.ink2)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 3)

            ForEach(sessions) { session in
                Button { open(session) } label: {
                    HStack(alignment: .center, spacing: 10) {
                        Image(systemName: "doc.text")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Ink.clay)
                            .frame(width: 28, height: 28)
                            .background(Ink.clayTint, in: RoundedRectangle(cornerRadius: 9))
                            .overlay(RoundedRectangle(cornerRadius: 9).stroke(Ink.clayLine, lineWidth: 0.5))
                        VStack(alignment: .leading, spacing: 3) {
                            Text(session.title)
                                .font(.display(14.5))
                                .foregroundStyle(Ink.ink)
                                .lineLimit(2)
                                .fixedSize(horizontal: false, vertical: true)
                            if let origin = session.lastClient?.pickupLabel {
                                Text(origin.uppercased())
                                    .font(.system(size: 9.5, weight: .semibold))
                                    .foregroundStyle(Ink.clayInk)
                                    .lineLimit(1)
                            }
                            if !session.preview.isEmpty {
                                Text(session.preview)
                                    .font(.system(size: 11.5, weight: .medium))
                                    .foregroundStyle(Ink.ink3)
                                    .lineLimit(2)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .layoutPriority(1)
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .padding(11)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair2, lineWidth: 0.5))
                }
                .buttonStyle(.plain)
            }
        }
    }
}
