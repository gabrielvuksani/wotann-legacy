import SwiftUI

// The shared presentational pieces of the Work Stage, used inline by the thread when the agent is
// operating your computer. A semantic re-render of the agent's accessibility-tree perception (never a
// screenshot): real rows, the acted-on one ringed, the clay cursor resting on it. Near-zero bandwidth
// and sharp on a phone, because it is structure, not pixels.

// The watch card: a big computer window onto your Mac that ALWAYS reads as "watching it work" (the look
// Gabriel liked, IMG #13). A browser-style chrome (traffic lights and an address pill naming where the
// agent is), then a generous canvas. When the agent operates a page or app, the canvas is the semantic
// re-render (real rows, the target ringed, the clay cursor on it). For other work (files, commands,
// drafting) the same window shows the live step feed with the breathing cursor; before the first step it
// rests on a calm "looking at your Mac" line. Big and prominent, merged into the current calm design.
struct WorkWindow: View {
    let frame: StageFrame?
    let thinking: String
    let steps: [TurnStep]
    let running: Bool

    // A website (a browse action or an http url) vs a native app or local work. Drives the chrome glyph.
    private var isWeb: Bool {
        guard let frame else { return false }
        return frame.url.hasPrefix("http") || frame.verb.hasPrefix("browse")
    }

    // What the address pill names: the host for a website, the app title for a desktop action, else the Mac.
    private var addressName: String {
        if let frame {
            if isWeb, !frame.host.isEmpty { return frame.host }
            if !frame.title.isEmpty { return frame.title }
            if !frame.url.isEmpty { return frame.url }
        }
        return "your Mac"
    }

    private var hasContent: Bool {
        (frame?.elements.isEmpty == false) || !steps.isEmpty || !thinking.isEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            chrome
            canvas
        }
        .clipShape(RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Ink.hair2, lineWidth: 0.5))
        .animation(.easeOut(duration: 0.22), value: steps.count)
    }

    // Browser-style chrome: traffic lights, a centered address pill naming where the agent is, a LIVE tag.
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
            if running { LiveTag() }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(Ink.sunk)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }

    // The generous canvas: the work, over a warm wash, like watching a window onto your Mac.
    private var canvas: some View {
        content
            .frame(maxWidth: .infinity, minHeight: 210, alignment: hasContent ? .topLeading : .center)
            .padding(hasContent ? 14 : 18)
            .background(
                RadialGradient(colors: [Ink.clayTint, .clear], center: .init(x: 0.62, y: 0.6), startRadius: 6, endRadius: 210)
                    .background(Color.white)
            )
    }

    @ViewBuilder private var content: some View {
        if let frame, !frame.elements.isEmpty {
            VStack(spacing: 8) { ForEach(frame.elements.prefix(6)) { ElementRow(element: $0) } }
        } else if hasContent {
            VStack(alignment: .leading, spacing: 9) {
                if !thinking.isEmpty {
                    Text(thinking).font(.serif(15)).foregroundStyle(Ink.ink).lineLimit(3).transition(.opacity)
                }
                ForEach(steps.suffix(5)) { step in
                    StepRow(step: step)
                        .transition(.asymmetric(insertion: .opacity.combined(with: .move(edge: .bottom)), removal: .opacity))
                }
                if running { HStack { Spacer(); InkTrailCursor().scaleEffect(0.75) }.padding(.top, 2) }
            }
        } else {
            // At rest the window still shows the agent's cursor breathing on your Mac, so the home reads
            // as present and ready rather than an empty box.
            VStack(spacing: 12) {
                InkTrailCursor()
                Text(running ? "Looking at your Mac\u{2026}" : "Ready on your Mac")
                    .font(.system(size: 13)).foregroundStyle(Ink.ink3)
            }
        }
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

// A small LIVE tag with a breathing clay dot, shown in the Stage chrome while the agent is acting, so the
// window reads as a live view onto your Mac rather than a static mock.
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
