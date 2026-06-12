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
    case "magnifyingglass", "magnifyingglass.circle": return .search
    case "doc.text", "doc.on.clipboard", "folder", "macwindow": return .read
    case "square.and.pencil", "note.text", "keyboard", "envelope", "checklist", "calendar", "paperclip": return .type
    case "hand.tap", "contextualmenu.and.cursorarrow": return .click
    case "globe", "arrow.up.forward.app": return .browse
    case "terminal", "command": return .command
    default: return .think
    }
}

// The watch surface itself (WorkStage, the window / reel / focus / resting display selector) lives in
// StageDisplays.swift. This file holds the shared atoms it composes: the per-action glyphs, the cursor,
// the live tag, and the perceived-element row.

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
            RoundedRectangle(cornerRadius: 7).fill(Ink.screen)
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
        .background(Ink.screen, in: RoundedRectangle(cornerRadius: 9))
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
                .overlay(Circle().fill(Ink.glint).frame(width: 4, height: 4))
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
                .fill(Ink.tile)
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
        .background(Ink.screen, in: RoundedRectangle(cornerRadius: 11))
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
                Circle().fill(Ink.glint).frame(width: 6, height: 6)
            }
            .overlay(Circle().stroke(Ink.clayTint, lineWidth: 4))
            .opacity(breathing ? 0.62 : 1)
        }
        .onAppear {
            withAnimation(.easeInOut(duration: 2).repeatForever(autoreverses: true)) { breathing = true }
        }
    }
}

// A coordinate-target canvas for visual fallback clicks. The daemon sends the screenshot point; the phone
// renders the clay cursor at the same relative place, so "click point" work has a visible pre-action ghost.
struct PixelCursorCanvas: View {
    let cursor: StageCursorPoint
    let compact: Bool
    @State private var pulse = false

    var body: some View {
        GeometryReader { geo in
            let px = min(max(geo.size.width * cursor.normalizedX, 24), max(24, geo.size.width - 24))
            let py = min(max(geo.size.height * cursor.normalizedY, 24), max(24, geo.size.height - 24))
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 12)
                    .stroke(Ink.hair, lineWidth: 0.5)
                    .background(Ink.sunk.opacity(0.45), in: RoundedRectangle(cornerRadius: 12))
                VStack(spacing: 0) {
                    ForEach(0..<4, id: \.self) { _ in
                        Rectangle().fill(Ink.hair.opacity(0.45)).frame(height: 0.5)
                        Spacer(minLength: 0)
                    }
                }
                HStack(spacing: 0) {
                    ForEach(0..<4, id: \.self) { _ in
                        Rectangle().fill(Ink.hair.opacity(0.45)).frame(width: 0.5)
                        Spacer(minLength: 0)
                    }
                }
                Circle()
                    .stroke(Ink.clay.opacity(pulse ? 0 : 0.55), lineWidth: 2)
                    .frame(width: pulse ? 68 : 24, height: pulse ? 68 : 24)
                    .position(x: px, y: py)
                InkTrailCursor()
                    .position(x: px, y: py)
                Text(cursor.coordinateLabel)
                    .font(.system(size: 10.5, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(Ink.clay)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(Ink.card, in: Capsule())
                    .overlay(Capsule().stroke(Ink.clayLine, lineWidth: 0.75))
                    .position(x: min(max(px + 42, 44), max(44, geo.size.width - 44)), y: min(max(py - 22, 18), max(18, geo.size.height - 18)))
            }
        }
        .frame(maxWidth: .infinity, minHeight: compact ? 136 : 180)
        .onAppear { withAnimation(.easeOut(duration: 1.0).repeatForever(autoreverses: false)) { pulse = true } }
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
            Ink.scrim.ignoresSafeArea().onTapGesture { deny() }
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 10) {
                    ClayGlyph(symbol: "checkmark.shield")
                    Text("Wotann needs your OK").font(.display(16)).foregroundStyle(Ink.ink)
                }
                Text(approval.summary).font(.system(size: 14)).foregroundStyle(Ink.ink2)
                if let reason = approval.humanLoopReason {
                    Text("Extra check: \(humanLoopReasonLabel(reason))")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.clay)
                }
                if let detail = approval.detail {
                    Text(detail)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(Ink.ink2)
                        .lineLimit(6)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if approval.name == "run_command" {
                    Text("A command can read or change files and reach the internet. Approve only what you understand.")
                        .font(.system(size: 11))
                        .foregroundStyle(Ink.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 10) {
                    Button {
                        Tactile.notify(.warning)
                        deny()
                    } label: {
                        Text("Don't allow").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.ink)
                            .frame(maxWidth: .infinity).padding(.vertical, 12)
                            .background(Ink.sunk, in: RoundedRectangle(cornerRadius: 12))
                    }.buttonStyle(TouchButton())
                    Button {
                        Tactile.notify(.success)
                        allow()
                    } label: {
                        Text("Allow").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.onInk)
                            .frame(maxWidth: .infinity).padding(.vertical, 12)
                            .background(Ink.ink, in: RoundedRectangle(cornerRadius: 12))
                    }.buttonStyle(TouchButton())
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
