import SwiftUI

// The Work Stage display library. One watch surface that renders the RIGHT display for what the agent is
// doing right now, instead of one fixed look:
//   - window  : it is operating a page or app and we have its perception. A little Mac window with the
//               real rows it sees, the target ringed, the clay cursor on it (web chrome for the web, app
//               chrome for a native app).
//   - reel    : multi-step work with no single live surface. A timeline of the work, thought to action,
//               the current step lit in clay. Doubles as the legible "see everything" feed.
//   - focus   : a single action. One big per-action animation and one plain line, calm and uncluttered.
//   - resting : nothing running. The cursor breathing on your Mac.
// The display is chosen from the live turn, so the same component fits a web booking, a multi-step file
// job, a single command, or an idle home hero. Locked language throughout. (#144)

enum StageDisplayKind: Equatable {
    case window(web: Bool)
    case reel
    case focus
    case resting
}

// Pick the display from the live turn state. A perceived surface wins (show the screen); otherwise, while
// running, a step list becomes the reel and a lone action becomes focus; nothing running rests.
func chooseDisplay(frame: StageFrame?, steps: [TurnStep], running: Bool) -> StageDisplayKind {
    if running, let frame, !frame.elements.isEmpty || frame.cursor != nil {
        let web = frame.url.hasPrefix("http") || frame.verb.hasPrefix("browse")
        return .window(web: web)
    }
    guard running else { return .resting }
    return steps.count >= 2 ? .reel : .focus
}

// The watch surface: selects a display and wraps it in the shared card, with an optional footer the home
// uses for the task title + a Watch button (the thread passes none). Replaces the old single-look window.
struct WorkStage<Footer: View>: View {
    let frame: StageFrame?
    let thinking: String
    let steps: [TurnStep]
    let running: Bool
    let elapsed: TimeInterval
    let compact: Bool
    let footer: Footer

    init(
        frame: StageFrame?,
        thinking: String,
        steps: [TurnStep],
        running: Bool,
        elapsed: TimeInterval = 0,
        compact: Bool = false,
        @ViewBuilder footer: () -> Footer
    ) {
        self.frame = frame
        self.thinking = thinking
        self.steps = steps
        self.running = running
        self.elapsed = elapsed
        self.compact = compact
        self.footer = footer()
    }

    private var kind: StageDisplayKind { chooseDisplay(frame: frame, steps: steps, running: running) }

    var body: some View {
        VStack(spacing: 0) {
            switch kind {
            case .window(let web):
                WindowDisplay(frame: frame, web: web, running: running, elapsed: elapsed, compact: compact)
            case .reel:
                ReelDisplay(steps: steps, frame: frame, running: running, elapsed: elapsed, compact: compact)
            case .focus:
                FocusDisplay(steps: steps, thinking: thinking, frame: frame, running: running, elapsed: elapsed, compact: compact)
            case .resting:
                RestingDisplay(compact: compact)
            }
            footer
        }
        .background(Ink.card)
        .clipShape(RoundedRectangle(cornerRadius: compact ? 16 : 18))
        .overlay(RoundedRectangle(cornerRadius: compact ? 16 : 18).stroke(Ink.hair2, lineWidth: 0.5))
        .animation(compact ? nil : .easeInOut(duration: 0.3), value: kind)
    }
}

extension WorkStage where Footer == EmptyView {
    init(frame: StageFrame?, thinking: String, steps: [TurnStep], running: Bool, elapsed: TimeInterval = 0, compact: Bool = false) {
        self.init(frame: frame, thinking: thinking, steps: steps, running: running, elapsed: elapsed, compact: compact) { EmptyView() }
    }
}

// Where the agent is, for a display's chrome: the bare host for the web, the app or window title for a
// native app, your Mac otherwise.
private func stageWhere(_ frame: StageFrame?, web: Bool) -> String {
    guard let frame else { return "your Mac" }
    if web, !frame.host.isEmpty { return frame.host }
    if !frame.title.isEmpty { return frame.title }
    if !frame.url.isEmpty { return frame.url }
    return "your Mac"
}

private func stageClock(_ elapsed: TimeInterval) -> String {
    let total = Int(elapsed)
    return String(format: "%d:%02d", total / 60, total % 60)
}

// ---------- WINDOW: the live Mac ----------
// Traffic-light chrome, a centered address naming where the agent is, the live clock, then the perceived
// rows with the acted-on one ringed and the clay cursor resting on it. The most literal "watch your Mac".
struct WindowDisplay: View {
    let frame: StageFrame?
    let web: Bool
    let running: Bool
    let elapsed: TimeInterval
    let compact: Bool
    private var rows: [StageElement] { frame?.elements ?? [] }

    var body: some View {
        VStack(spacing: 0) {
            chrome
            if let hosts = frame?.blockedHosts, !hosts.isEmpty {
                StageBlockedHostStrip(hosts: hosts, compact: compact)
            }
            ZStack {
                RadialGradient(colors: [Ink.clayTint, .clear], center: .init(x: 0.62, y: 0.62), startRadius: 8, endRadius: 230)
                    .background(Ink.screen)
                if let cursor = frame?.cursor {
                    PixelCursorCanvas(cursor: cursor, compact: compact)
                        .padding(compact ? 10 : 14)
                }
                if !rows.isEmpty {
                    VStack(spacing: compact ? 6 : 8) {
                        ForEach(rows.prefix(compact ? 2 : 6)) { ElementRow(element: $0) }
                    }
                    .padding(compact ? 8 : 14)
                    .frame(maxWidth: .infinity, alignment: .top)
                }
            }
            .frame(maxWidth: .infinity, minHeight: compact ? 92 : 208)
        }
    }

    private var chrome: some View {
        HStack(spacing: 9) {
            HStack(spacing: 5) { ForEach(0..<3, id: \.self) { _ in Circle().fill(Ink.hair2).frame(width: 9, height: 9) } }
            HStack(spacing: 6) {
                Image(systemName: web ? "lock.fill" : "macwindow").font(.system(size: 9)).foregroundStyle(Ink.ink3)
                Text(stageWhere(frame, web: web)).font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.ink2).lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 5)
            .background(Ink.screen, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Ink.hair, lineWidth: 0.5))
            if running {
                if elapsed >= 1 {
                    Text(stageClock(elapsed)).font(.system(size: 10.5, weight: .semibold)).foregroundStyle(Ink.ink3).monospacedDigit()
                }
                LiveTag()
            }
        }
        .padding(.horizontal, compact ? 9 : 12).padding(.vertical, compact ? 7 : 10)
        .background(Ink.sunk)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }
}

private struct StageBlockedHostStrip: View {
    let hosts: [StageBlockedHost]
    let compact: Bool

    private var total: Int { hosts.reduce(0) { $0 + $1.count } }
    private var hostLine: String {
        let shown = hosts.prefix(compact ? 1 : 2).map(\.host).joined(separator: ", ")
        let extra = hosts.count - (compact ? 1 : 2)
        return extra > 0 ? "\(shown) +\(extra)" : shown
    }

    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: "shield.lefthalf.filled")
                .font(.system(size: compact ? 10 : 11, weight: .semibold))
                .foregroundStyle(Ink.ok)
            Text("Blocked \(total) web \(total == 1 ? "request" : "requests")")
                .font(.system(size: compact ? 10.5 : 11.5, weight: .semibold))
                .foregroundStyle(Ink.ink)
                .lineLimit(1)
            Text(hostLine)
                .font(.system(size: compact ? 10 : 11, weight: .medium))
                .foregroundStyle(Ink.ink3)
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, compact ? 10 : 13)
        .padding(.vertical, compact ? 5 : 7)
        .background(Ink.ok.opacity(0.08))
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }
}

// ---------- REEL: the narrated timeline ----------
// A header naming where the work is, then the steps as a vertical timeline: past steps are settled checks,
// the current one is lit in clay with a moving bar, the agent's thoughts read as quiet italic lines. The
// editorial, Ledger-aligned look, and the most legible way to follow multi-step work on a phone.
struct ReelDisplay: View {
    let steps: [TurnStep]
    let frame: StageFrame?
    let running: Bool
    let elapsed: TimeInterval
    let compact: Bool

    // Show the most recent stretch so a long turn does not overflow the card.
    private var shown: [TurnStep] { Array(steps.suffix(compact ? 2 : 6)) }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "rectangle.on.rectangle.angled").font(.system(size: 11)).foregroundStyle(Ink.ink3)
                Text("on your Mac").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.ink2)
                if let w = whereName { Text("\u{00B7} \(w)").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.ink).lineLimit(1) }
                Spacer(minLength: 6)
                if running {
                    if elapsed >= 1 { Text(stageClock(elapsed)).font(.system(size: 10.5, weight: .semibold)).foregroundStyle(Ink.ink3).monospacedDigit() }
                    LiveTag()
                }
            }
            .padding(.horizontal, compact ? 11 : 14).padding(.vertical, compact ? 8 : 11)
            .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)

            ZStack(alignment: .topLeading) {
                // One continuous thread behind the nodes, so the steps read as a single timeline rather
                // than a loose list. The nodes mask it where they sit, so it reads as connecting them.
                if shown.count > 1 {
                    Rectangle().fill(Ink.hair2).frame(width: 1.5)
                        .padding(.leading, 7.25).padding(.top, 19).padding(.bottom, 21)
                }
                VStack(spacing: compact ? 6 : 11) {
                    ForEach(Array(shown.enumerated()), id: \.element.id) { index, step in
                        ReelRow(step: step, isCurrent: running && index == shown.count - 1)
                    }
                }
            }
            .padding(.horizontal, compact ? 11 : 14).padding(.top, compact ? 6 : 10).padding(.bottom, compact ? 8 : 14)
            .frame(maxWidth: .infinity, minHeight: compact ? 92 : 178, alignment: .top)
        }
    }

    private var whereName: String? {
        guard let frame else { return nil }
        let w = stageWhere(frame, web: frame.url.hasPrefix("http"))
        return w == "your Mac" ? nil : w
    }
}

// One step in the reel: a node (a done check, a quiet thought bubble, or the live clay dot) and the text.
// The node carries an opaque backing so the timeline thread behind it reads as connecting the nodes.
struct ReelRow: View {
    let step: TurnStep
    let isCurrent: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 11) {
            node
                .background(Circle().fill(Ink.card).frame(width: 21, height: 21))
                .frame(width: 16, alignment: .top)
            VStack(alignment: .leading, spacing: 3) {
                Text(step.text)
                    .font(.system(size: 13, weight: isCurrent ? .semibold : (step.kind == .thought ? .regular : .medium)))
                    .italic(step.kind == .thought)
                    .foregroundStyle(textColor)
                    .lineLimit(2)
                if isCurrent { ScanBar().frame(width: 92).padding(.top, 1) }
            }
            Spacer(minLength: 0)
        }
    }

    private var textColor: Color {
        if isCurrent { return Ink.clayInk }
        if step.kind == .thought { return Ink.ink3 }
        return Ink.ink2
    }

    @ViewBuilder private var node: some View {
        if isCurrent {
            Circle().fill(Ink.clay).frame(width: 16, height: 16)
                .overlay(Circle().stroke(Ink.clayLine, lineWidth: 3))
                .overlay(Image(systemName: step.kind == .thought ? "ellipsis" : "play.fill").font(.system(size: 7, weight: .bold)).foregroundStyle(Ink.onInk))
        } else if step.kind == .thought {
            Circle().fill(Ink.sunk).frame(width: 16, height: 16)
                .overlay(Circle().stroke(Ink.hair2, lineWidth: 1))
                .overlay(Image(systemName: "bubble.left.fill").font(.system(size: 7)).foregroundStyle(Ink.ink3))
        } else {
            Circle().fill(Ink.clayTint).frame(width: 16, height: 16)
                .overlay(Image(systemName: "checkmark").font(.system(size: 8, weight: .bold)).foregroundStyle(Ink.ok))
        }
    }
}

// A short clay bar that sweeps, marking the step that is happening now.
struct ScanBar: View {
    @State private var on = false
    var body: some View {
        GeometryReader { geo in
            RoundedRectangle(cornerRadius: 2).fill(Ink.clayTint)
                .overlay(alignment: .leading) {
                    RoundedRectangle(cornerRadius: 2).fill(Ink.clay)
                        .frame(width: geo.size.width * 0.4)
                        .offset(x: on ? geo.size.width * 0.6 : 0)
                }
        }
        .frame(height: 3)
        .onAppear { withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) { on = true } }
    }
}

// ---------- FOCUS: one calm action ----------
// Where it is, the big per-action animation, one plain sentence, a heartbeat, and a couple of quiet pills
// for what is already done. The calmest display, and the one with the most room left for the answer.
struct FocusDisplay: View {
    let steps: [TurnStep]
    let thinking: String
    let frame: StageFrame?
    let running: Bool
    let elapsed: TimeInterval
    let compact: Bool

    private var current: TurnStep? { steps.last }
    private var label: String {
        if let c = current, !c.text.isEmpty { return c.text }
        if !thinking.isEmpty { return thinking }
        return "Starting"
    }
    private var done: [TurnStep] { Array(steps.dropLast().filter { $0.kind == .action }.suffix(2)) }

    var body: some View {
        VStack(spacing: compact ? 10 : 14) {
            if let w = whereName {
                HStack(spacing: 6) {
                    Image(systemName: frame?.url.hasPrefix("http") == true ? "globe" : "macwindow").font(.system(size: 10))
                    Text(w).font(.system(size: 10.5, weight: .semibold)).lineLimit(1)
                }
                .foregroundStyle(Ink.ink3)
            }
            ActionGlyph(kind: actionKind(for: current?.symbol ?? ""))
                .scaleEffect(compact ? 0.68 : 1)
                .padding(.top, whereName == nil ? 4 : 0)
            Text(label).font(.system(size: 14, weight: .semibold)).foregroundStyle(Ink.ink)
                .multilineTextAlignment(.center).lineLimit(2).frame(maxWidth: 250)
            HStack(spacing: 7) {
                Circle().fill(Ink.clay).frame(width: 6, height: 6).opacity(running ? 1 : 0.4)
                    .modifier(Breathe(active: running))
                if elapsed >= 1 { Text(stageClock(elapsed)).font(.system(size: 11, weight: .medium)).foregroundStyle(Ink.ink3).monospacedDigit() }
            }
            if !done.isEmpty {
                HStack(spacing: 7) {
                    ForEach(done) { step in
                        HStack(spacing: 5) {
                            Image(systemName: "checkmark").font(.system(size: 8, weight: .bold)).foregroundStyle(Ink.ok.opacity(0.8))
                            Text(step.text).font(.system(size: 10.5, weight: .medium)).foregroundStyle(Ink.ink2).lineLimit(1)
                        }
                        .padding(.horizontal, 9).padding(.vertical, 4)
                        .background(Ink.sunk, in: Capsule())
                        .overlay(Capsule().stroke(Ink.hair, lineWidth: 0.5))
                    }
                }
                .padding(.top, 1)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, compact ? 9 : 22)
        .frame(maxWidth: .infinity, minHeight: compact ? 92 : 208)
        .background(LinearGradient(colors: [Ink.screen, Ink.card], startPoint: .top, endPoint: .bottom))
    }

    private var whereName: String? {
        guard let frame else { return nil }
        let w = stageWhere(frame, web: frame.url.hasPrefix("http"))
        return w == "your Mac" ? nil : w
    }
}

// A small breathing modifier for the heartbeat dot.
struct Breathe: ViewModifier {
    let active: Bool
    @State private var on = false
    func body(content: Content) -> some View {
        content.opacity(on && active ? 1 : 0.45)
            .onAppear { if active { withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) { on = true } } }
    }
}

// ---------- RESTING: ready on your Mac ----------
struct RestingDisplay: View {
    let compact: Bool

    var body: some View {
        VStack(spacing: 12) {
            InkTrailCursor()
            Text("Ready on your Mac").font(.system(size: 13)).foregroundStyle(Ink.ink3)
        }
        .frame(maxWidth: .infinity, minHeight: compact ? 104 : 208)
        .background(LinearGradient(colors: [Ink.screen, Ink.card], startPoint: .top, endPoint: .bottom))
    }
}
