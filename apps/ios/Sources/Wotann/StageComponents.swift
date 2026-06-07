import SwiftUI

// The Work Stage: the live window onto your Mac. A semantic re-render of the agent's accessibility-tree
// perception when it operates a page or app (real rows, the target ringed, the clay cursor on it), and a
// per-action animation otherwise - reading scans, searching sweeps, typing has a caret, a click ripples -
// so every task reads as "watching your computer work". Structure, not pixels: near-zero bandwidth, sharp
// on a phone, and heading toward the live feed the differentiation roadmap wants.

// What the agent is doing right now, derived from the current step's glyph, so the canvas can animate it.
enum ActionKind { case read, search, type, click, browse, command, think }

func actionKind(for symbol: String) -> ActionKind {
    switch symbol {
    case "magnifyingglass": return .search
    case "doc.text", "doc.on.clipboard", "macwindow": return .read
    case "square.and.pencil", "note.text", "keyboard", "envelope", "checklist", "calendar": return .type
    case "hand.tap": return .click
    case "globe", "arrow.up.forward.app": return .browse
    case "terminal", "command": return .command
    default: return .think
    }
}

// The big watch window onto your Mac. Browser-style chrome (where the agent is, the live clock), then a
// generous canvas, then an optional footer (the home uses it for the task title + a Watch button, so the
// hero is one cohesive card rather than a window with a caption stuck under it). The thread passes no
// footer and gets just chrome + canvas.
struct WorkWindow<Footer: View>: View {
    let frame: StageFrame?
    let thinking: String
    let steps: [TurnStep]
    let running: Bool
    let elapsed: TimeInterval
    let footer: Footer

    init(
        frame: StageFrame?,
        thinking: String,
        steps: [TurnStep],
        running: Bool,
        elapsed: TimeInterval = 0,
        @ViewBuilder footer: () -> Footer
    ) {
        self.frame = frame
        self.thinking = thinking
        self.steps = steps
        self.running = running
        self.elapsed = elapsed
        self.footer = footer()
    }

    private var isWeb: Bool {
        guard let frame else { return false }
        return frame.url.hasPrefix("http") || frame.verb.hasPrefix("browse")
    }

    private var addressName: String {
        if let frame {
            if isWeb, !frame.host.isEmpty { return frame.host }
            if !frame.title.isEmpty { return frame.title }
            if !frame.url.isEmpty { return frame.url }
        }
        return "your Mac"
    }

    private var current: TurnStep? { steps.last }

    var body: some View {
        VStack(spacing: 0) {
            chrome
            canvas
            footer
        }
        .clipShape(RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.hair2, lineWidth: 0.5))
    }

    // Traffic lights, a centered address pill naming where the agent is, then the live clock + a LIVE tag
    // (the clock used to live in a separate bar above the window; it belongs on the window).
    private var chrome: some View {
        HStack(spacing: 9) {
            HStack(spacing: 5) { ForEach(0..<3, id: \.self) { _ in Circle().fill(Ink.hair2).frame(width: 9, height: 9) } }
            HStack(spacing: 6) {
                Image(systemName: isWeb ? "lock.fill" : "macwindow").font(.system(size: 9)).foregroundStyle(Ink.ink3)
                Text(addressName).font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.ink2).lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 5)
            .background(Color.white, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Ink.hair, lineWidth: 0.5))
            if running {
                if elapsed >= 1 {
                    Text(clock(elapsed)).font(.system(size: 10.5, weight: .semibold)).foregroundStyle(Ink.ink3).monospacedDigit()
                }
                LiveTag()
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(Ink.sunk)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }

    @ViewBuilder private var canvas: some View {
        ZStack {
            RadialGradient(colors: [Ink.clayTint, .clear], center: .init(x: 0.6, y: 0.62), startRadius: 8, endRadius: 230)
                .background(Color.white)
            content
        }
        .frame(maxWidth: .infinity, minHeight: 208)
    }

    @ViewBuilder private var content: some View {
        if let frame, !frame.elements.isEmpty {
            // The agent is operating a page or app: the semantic re-render, the target ringed.
            VStack(spacing: 8) { ForEach(frame.elements.prefix(6)) { ElementRow(element: $0) } }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .top)
        } else if running {
            // Local work (files, commands, drafting): the per-action animation as the hero, with a quiet
            // trail of the last steps under it so you still see everything it has touched.
            VStack(spacing: 16) {
                ActionGlyph(kind: actionKind(for: current?.symbol ?? ""))
                Text(currentLabel).font(.system(size: 14, weight: .semibold)).foregroundStyle(Ink.ink)
                    .multilineTextAlignment(.center).lineLimit(2).frame(maxWidth: 250)
                if steps.count > 1 {
                    VStack(spacing: 5) {
                        ForEach(steps.dropLast().suffix(2)) { step in
                            HStack(spacing: 6) {
                                // The trail mirrors the inline feed's vocabulary: a past thought reads as
                                // a quiet italic line, a past action as a done check, so the window and the
                                // conversation tell the same story. (#142/#144)
                                Image(systemName: step.kind == .thought ? "bubble.left" : "checkmark")
                                    .font(.system(size: 8, weight: .bold))
                                    .foregroundStyle(step.kind == .thought ? Ink.ink3 : Ink.ok.opacity(0.7))
                                Text(step.text).font(.system(size: 11)).italic(step.kind == .thought)
                                    .foregroundStyle(Ink.ink3).lineLimit(1)
                            }
                        }
                    }
                    .padding(.top, 2)
                }
            }
            .padding(18)
        } else {
            // At rest, the agent's cursor breathes on your Mac, so the window reads as present and ready.
            VStack(spacing: 12) {
                InkTrailCursor()
                Text("Ready on your Mac").font(.system(size: 13)).foregroundStyle(Ink.ink3)
            }
        }
    }

    private var currentLabel: String {
        if let c = current, !c.text.isEmpty { return c.text }
        if !thinking.isEmpty { return thinking }
        return "Starting"
    }

    private func clock(_ elapsed: TimeInterval) -> String {
        let total = Int(elapsed)
        return String(format: "%d:%02d", total / 60, total % 60)
    }
}

// The thread uses the window with no footer.
extension WorkWindow where Footer == EmptyView {
    init(frame: StageFrame?, thinking: String, steps: [TurnStep], running: Bool, elapsed: TimeInterval = 0) {
        self.init(frame: frame, thinking: thinking, steps: steps, running: running, elapsed: elapsed) { EmptyView() }
    }
}

// The animated glyph for the current action: each verb has its own motion, so reading a file looks
// different from searching, typing, clicking, or running a command. The craft budget, spent here.
struct ActionGlyph: View {
    let kind: ActionKind
    var body: some View {
        switch kind {
        case .read: ScanGlyph()
        case .search: SearchGlyph()
        case .type: TypeGlyph()
        case .click: ClickGlyph()
        case .browse: BrowseGlyph()
        case .command: CommandGlyph()
        case .think: ThinkGlyph()
        }
    }
}

// Reading: a page with a clay scan bar sweeping over its lines.
struct ScanGlyph: View {
    @State private var down = false
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 7).fill(Color.white)
            VStack(alignment: .leading, spacing: 7) {
                ForEach(0..<4, id: \.self) { i in Capsule().fill(Ink.hair2).frame(width: i == 3 ? 20 : 32, height: 3.5) }
            }
            Rectangle().fill(LinearGradient(colors: [.clear, Ink.clay.opacity(0.5), .clear], startPoint: .top, endPoint: .bottom))
                .frame(height: 18).offset(y: down ? 24 : -24)
        }
        .frame(width: 52, height: 64)
        .clipShape(RoundedRectangle(cornerRadius: 7))
        .overlay(RoundedRectangle(cornerRadius: 7).stroke(Ink.hair2, lineWidth: 0.75))
        .onAppear { withAnimation(.easeInOut(duration: 1.25).repeatForever(autoreverses: true)) { down = true } }
    }
}

// Searching: a magnifier sweeping across faint rows.
struct SearchGlyph: View {
    @State private var over = false
    var body: some View {
        ZStack {
            VStack(spacing: 8) { ForEach(0..<3, id: \.self) { _ in Capsule().fill(Ink.hair2).frame(width: 48, height: 3.5) } }
            Image(systemName: "magnifyingglass").font(.system(size: 22, weight: .semibold)).foregroundStyle(Ink.clay)
                .offset(x: over ? 15 : -15, y: over ? 5 : -5)
        }
        .frame(width: 62, height: 58)
        .onAppear { withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) { over = true } }
    }
}

// Typing: a field filling with a blinking caret.
struct TypeGlyph: View {
    @State private var blink = false
    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<3, id: \.self) { i in Capsule().fill(Ink.ink.opacity(0.45)).frame(width: CGFloat(10 + i * 5), height: 4) }
            Rectangle().fill(Ink.clay).frame(width: 2.5, height: 16).opacity(blink ? 0 : 1)
        }
        .padding(.horizontal, 13).padding(.vertical, 13)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).stroke(Ink.hair2, lineWidth: 0.75))
        .onAppear { withAnimation(.easeInOut(duration: 0.6).repeatForever(autoreverses: true)) { blink = true } }
    }
}

// Clicking: a target with an expanding tap ripple and the clay cursor.
struct ClickGlyph: View {
    @State private var ripple = false
    var body: some View {
        ZStack {
            Circle().stroke(Ink.clayLine, lineWidth: 1.5).frame(width: 30, height: 30)
            Circle().stroke(Ink.clay.opacity(ripple ? 0 : 0.55), lineWidth: 2).frame(width: ripple ? 56 : 22, height: ripple ? 56 : 22)
            Circle().fill(Ink.clay).frame(width: 12, height: 12)
                .overlay(Circle().fill(Color(hex: 0xF6EFE9)).frame(width: 4, height: 4))
        }
        .frame(width: 60, height: 60)
        .onAppear { withAnimation(.easeOut(duration: 1.0).repeatForever(autoreverses: false)) { ripple = true } }
    }
}

// Browsing / opening: a globe with a clay pulse rippling outward.
struct BrowseGlyph: View {
    @State private var pulse = false
    var body: some View {
        ZStack {
            Circle().fill(Ink.clayTint).frame(width: pulse ? 58 : 38, height: pulse ? 58 : 38).opacity(pulse ? 0 : 0.85)
            Image(systemName: "globe").font(.system(size: 30, weight: .regular)).foregroundStyle(Ink.clay)
        }
        .frame(width: 60, height: 60)
        .onAppear { withAnimation(.easeOut(duration: 1.5).repeatForever(autoreverses: false)) { pulse = true } }
    }
}

// Running a command: a terminal with a blinking block cursor.
struct CommandGlyph: View {
    @State private var blink = false
    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: "chevron.right").font(.system(size: 12, weight: .bold)).foregroundStyle(Ink.ok)
            Rectangle().fill(Ink.onInk).frame(width: 9, height: 15).opacity(blink ? 0.25 : 1)
        }
        .padding(.horizontal, 15).padding(.vertical, 14)
        .background(Ink.ink, in: RoundedRectangle(cornerRadius: 8))
        .onAppear { withAnimation(.easeInOut(duration: 0.55).repeatForever(autoreverses: true)) { blink = true } }
    }
}

// Thinking (the default): three clay dots breathing in sequence.
struct ThinkGlyph: View {
    @State private var on = false
    var body: some View {
        HStack(spacing: 8) {
            ForEach(0..<3, id: \.self) { i in
                Circle().fill(Ink.clay).frame(width: 9, height: 9)
                    .opacity(on ? 1 : 0.3).scaleEffect(on ? 1 : 0.7)
                    .animation(.easeInOut(duration: 0.7).repeatForever(autoreverses: true).delay(Double(i) * 0.18), value: on)
            }
        }
        .frame(height: 40)
        .onAppear { on = true }
    }
}

// One perceived element as a native row. The target carries the clay ring and the resting cursor with a
// short ink trail, the one living mark in the ink-on-paper world.
struct ElementRow: View {
    let element: StageElement

    var body: some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 8)
                .fill(LinearGradient(colors: [Color(hex: 0xECE2D2), Color(hex: 0xE1D5C2)], startPoint: .topLeading, endPoint: .bottomTrailing))
                .frame(width: 28, height: 28)
            VStack(alignment: .leading, spacing: 1) {
                Text(element.name.isEmpty ? element.role.capitalized : element.name)
                    .font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.ink).lineLimit(1)
                Text(element.role).font(.system(size: 10.5)).foregroundStyle(Ink.ink3).lineLimit(1)
            }
            Spacer(minLength: 4)
            if element.isTarget { InkTrailCursor() }
        }
        .padding(.leading, CGFloat(min(element.depth, 4)) * 6 + 10)
        .padding(.trailing, 10)
        .padding(.vertical, 7)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 11))
        .overlay(
            RoundedRectangle(cornerRadius: 11)
                .stroke(element.isTarget ? Ink.clayLine : Ink.hair, lineWidth: element.isTarget ? 1 : 0.5)
        )
        .background(
            element.isTarget
                ? RoundedRectangle(cornerRadius: 11).fill(Ink.clayTint).padding(-3)
                : nil
        )
    }
}

// The clay cursor that breathes, with a short fading ink trail: the product's signature motion at rest.
struct InkTrailCursor: View {
    @State private var breathing = false

    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<4, id: \.self) { i in
                Circle().fill(Ink.clay.opacity(0.12 + Double(i) * 0.10))
                    .frame(width: CGFloat(3 + i), height: CGFloat(3 + i))
            }
            ZStack {
                Circle().fill(Ink.clay).frame(width: 14, height: 14)
                Circle().fill(Color(hex: 0xF6EFE9)).frame(width: 6, height: 6)
            }
            .overlay(Circle().stroke(Ink.clayTint, lineWidth: 4))
            .opacity(breathing ? 0.62 : 1)
        }
        .onAppear {
            withAnimation(.easeInOut(duration: 2).repeatForever(autoreverses: true)) { breathing = true }
        }
    }
}

// A small LIVE tag with a breathing clay dot, shown in the Stage chrome while the agent is acting.
struct LiveTag: View {
    @State private var on = false
    var body: some View {
        HStack(spacing: 4) {
            Circle().fill(Ink.clay).frame(width: 5, height: 5).opacity(on ? 1 : 0.4)
            Text("LIVE").font(.system(size: 8.5, weight: .heavy)).tracking(0.6).foregroundStyle(Ink.clay)
        }
        .padding(.horizontal, 6).padding(.vertical, 3)
        .background(Ink.clayTint, in: Capsule())
        .onAppear { withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) { on = true } }
    }
}

// A breathing heartbeat dot, so a long step never reads as a hang.
struct Heartbeat: View {
    @State private var on = false
    var body: some View {
        Circle().fill(Ink.ok).frame(width: 7, height: 7)
            .scaleEffect(on ? 1.0 : 0.7)
            .opacity(on ? 1 : 0.5)
            .onAppear { withAnimation(.easeInOut(duration: 1.5).repeatForever(autoreverses: true)) { on = true } }
    }
}

// The consent gate, shown over the thread when the agent needs a yes for a risky or irreversible step.
// The summary is the plain-language intent; allow or deny, with deny the easy default (tap outside).
struct ConsentGate: View {
    let approval: ApprovalRequest
    let allow: () -> Void
    let deny: () -> Void

    var body: some View {
        ZStack {
            Color.black.opacity(0.18).ignoresSafeArea().onTapGesture { deny() }
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 10) {
                    ClayGlyph(symbol: "checkmark.shield")
                    Text("Wotann needs your ok").font(.serif(16)).foregroundStyle(Ink.ink)
                }
                Text(approval.summary).font(.system(size: 14)).foregroundStyle(Ink.ink2)
                HStack(spacing: 10) {
                    Button { deny() } label: {
                        Text("Not now").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.ink)
                            .frame(maxWidth: .infinity).padding(.vertical, 12)
                            .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                    }.buttonStyle(.plain)
                    Button { allow() } label: {
                        Text("Allow").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.onInk)
                            .frame(maxWidth: .infinity).padding(.vertical, 12)
                            .background(Ink.ink, in: RoundedRectangle(cornerRadius: 12))
                    }.buttonStyle(.plain)
                }
            }
            .padding(18)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.clayLine, lineWidth: 0.5))
            .lift()
            .padding(.horizontal, 26)
        }
    }
}
