import SwiftUI

// The shared presentational pieces of the Work Stage, used inline by the thread when the agent is
// operating your computer. A semantic re-render of the agent's accessibility-tree perception (never a
// screenshot): real rows, the acted-on one ringed, the clay cursor resting on it. Near-zero bandwidth
// and sharp on a phone, because it is structure, not pixels.

// The inline Work Stage: the window chrome, then the perceived rows with the target ringed and the clay
// cursor on it. The chrome adapts to what is being operated: a browser address bar for a website, a Mac
// window title bar for a native app (a desktop action is not a web page, so it does not get a lock + url).
struct StageCanvas: View {
    let frame: StageFrame?
    let running: Bool

    // A website (a browse action or an http url) vs a native app (a desktop action). Drives the chrome.
    private var isWeb: Bool {
        guard let frame else { return true }
        return frame.url.hasPrefix("http") || frame.verb.hasPrefix("browse")
    }

    var body: some View {
        VStack(spacing: 0) {
            if isWeb { browserChrome } else { appChrome }
            VStack(spacing: 8) {
                if let frame, !frame.elements.isEmpty {
                    ForEach(frame.elements.prefix(6)) { element in
                        ElementRow(element: element)
                    }
                } else {
                    warming
                }
            }
            .padding(13)
            .background(
                RadialGradient(colors: [Ink.clayTint, .clear], center: .init(x: 0.64, y: 0.62), startRadius: 4, endRadius: 150)
                    .background(Color.white)
            )
        }
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Ink.hair2, lineWidth: 0.5))
    }

    // A browser: traffic lights, then a lock and the host in an address pill, and a LIVE tag while it acts.
    private var browserChrome: some View {
        HStack(spacing: 8) {
            trafficLights
            HStack(spacing: 6) {
                Image(systemName: "lock.fill").font(.system(size: 9)).foregroundStyle(Ink.ink3)
                Text(frame?.host ?? "the web").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.ink2)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 4)
            .background(Color.white, in: RoundedRectangle(cornerRadius: 7))
            .overlay(RoundedRectangle(cornerRadius: 7).stroke(Ink.hair, lineWidth: 0.5))
            if running { LiveTag() }
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Ink.sunk)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }

    // A native Mac app window: traffic lights, the app's name centered, no address bar, a LIVE tag while acting.
    private var appChrome: some View {
        ZStack {
            HStack { trafficLights; Spacer(); if running { LiveTag() } }
            HStack(spacing: 6) {
                Image(systemName: "macwindow").font(.system(size: 10)).foregroundStyle(Ink.ink3)
                Text(appName).font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.ink2).lineLimit(1)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Ink.sunk)
        .overlay(Rectangle().fill(Ink.hair).frame(height: 0.5), alignment: .bottom)
    }

    private var trafficLights: some View {
        HStack(spacing: 5) {
            ForEach(0..<3, id: \.self) { _ in Circle().fill(Ink.hair2).frame(width: 8, height: 8) }
        }
    }

    private var appName: String {
        let title = frame?.title ?? ""
        if !title.isEmpty { return title }
        let url = frame?.url ?? ""
        return url.isEmpty ? "your Mac" : url
    }

    private var warming: some View {
        HStack(spacing: 8) {
            if running { ProgressView().controlSize(.small).tint(Ink.clay) }
            Text(running ? "Looking at the screen\u{2026}" : "Waiting to start")
                .font(.system(size: 12)).foregroundStyle(Ink.ink3)
        }
        .frame(maxWidth: .infinity, minHeight: 96)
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
