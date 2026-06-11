import SwiftUI

// The Work Stage: the live window onto your Mac. When the agent operates a page or an app it streams a
// semantic re-render of what it perceives (the accessibility tree it already reads), with the element it
// is acting on this frame marked. We draw that as real rows, the acted-on one ringed in clay with the
// clay cursor resting on it, inside browser-style chrome that names where the agent is. Structure, not a
// screenshot: near-zero bandwidth, sharp at any size, and the one place you literally watch your computer
// being operated. The daemon emits each frame on the `stage` event (telemetry, never persisted); this is
// the macOS counterpart of the iOS Work Stage, in the Mac app's restrained warm-paper language.

// One element of the agent's perception, parsed from a stage frame's `elements[]`. role + name + nesting
// depth, with the acted-on one flagged so the Stage places the cursor on it. Immutable value type.
struct StageElement: Identifiable, Hashable {
    let id = UUID()
    let role: String
    let name: String
    let depth: Int
    let isTarget: Bool

    init?(json: [String: Any]) {
        guard let role = json["role"] as? String else { return nil }
        self.role = role
        self.name = json["name"] as? String ?? ""
        self.depth = json["depth"] as? Int ?? 0
        self.isTarget = json["target"] as? Bool ?? false
    }

    // Worth drawing as a row? The accessibility tree is full of structural scaffolding (separators,
    // unnamed groups, decorative images) that means nothing to a watching person. Keep the acted-on
    // target, anything with a real name, and the interactive controls; drop the rest so the Work Stage
    // reads as the page's actual content, not its skeleton. (#143)
    var isMeaningful: Bool {
        if isTarget { return true }
        let r = role.lowercased()
        if r.contains("separator") || r.contains("splitter") || r == "unknown" || r == "axunknown" { return false }
        if !name.isEmpty { return true }
        return StageElement.interactiveRoles.contains(r)
    }

    private static let interactiveRoles: Set<String> = [
        "button", "axbutton", "link", "axlink", "textfield", "axtextfield", "securetextfield",
        "checkbox", "axcheckbox", "radiobutton", "axradiobutton", "menuitem", "axmenuitem",
        "menubutton", "popupbutton", "axpopupbutton", "tab", "axtab", "combobox", "searchfield", "slider",
    ]
}

// A pixel cursor point for visual/coordinate actions. The app normalizes it into the Stage canvas; it is
// display telemetry only, not an instruction source.
struct StageCursorPoint: Hashable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let space: String
    let label: String

    init?(json: [String: Any]) {
        guard let x = Self.double(json["x"]),
              let y = Self.double(json["y"]),
              let width = Self.double(json["width"]),
              let height = Self.double(json["height"])
        else { return nil }
        self.x = x
        self.y = y
        self.width = width
        self.height = height
        self.space = json["space"] as? String ?? "screenshot"
        self.label = json["label"] as? String ?? "visual point"
    }

    var normalizedX: CGFloat { CGFloat(width > 0 ? min(max(x / width, 0), 1) : 0.5) }
    var normalizedY: CGFloat { CGFloat(height > 0 ? min(max(y / height, 0), 1) : 0.5) }
    var coordinateLabel: String { "\(Int(x.rounded())), \(Int(y.rounded()))" }

    private static func double(_ value: Any?) -> Double? {
        if let value = value as? Double { return value }
        if let value = value as? Int { return Double(value) }
        if let value = value as? NSNumber { return value.doubleValue }
        return nil
    }
}

// Compact browser-egress receipt carried by the live Stage. Full URL details stay in explicit browser
// receipts; the live surface only needs enough to show that containment is working.
struct StageBlockedHost: Hashable, Identifiable {
    var id: String { host }
    let host: String
    let count: Int
    let reason: String?

    init?(json: [String: Any]) {
        guard let host = json["host"] as? String, !host.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        self.host = host
        self.count = max(1, json["count"] as? Int ?? 1)
        self.reason = json["reason"] as? String
    }
}

// One frame of the Work Stage: the page or app the agent is on, what it is doing in plain language, and
// the elements it perceives with the acted-on target marked. Mirrors src/stage/frame.ts (StageFrame) and
// the iOS WireModels parsing. A semantic re-render, never a screenshot.
struct StageFrame: Equatable {
    let url: String       // a web url for the browser; the app name for desktop computer-use
    let title: String
    let verb: String      // "read" | "click" | "type" | "press" | "scroll" | ...
    let intent: String    // a plain-language line: "Clicking Sign in"
    let elements: [StageElement]
    let targetRole: String?
    let targetName: String?
    let cursor: StageCursorPoint?
    let blockedHosts: [StageBlockedHost]

    init?(json: [String: Any]) {
        guard let url = json["url"] as? String else { return nil }
        self.url = url
        self.title = json["title"] as? String ?? ""
        self.verb = json["verb"] as? String ?? "read"
        self.intent = json["intent"] as? String ?? ""
        self.elements = (json["elements"] as? [[String: Any]] ?? [])
            .compactMap { StageElement(json: $0) }
            .filter { $0.isMeaningful } // drop the accessibility tree's structural noise (#143)
        let target = json["target"] as? [String: Any]
        self.targetRole = target?["role"] as? String
        self.targetName = target?["name"] as? String
        self.cursor = (json["cursor"] as? [String: Any]).flatMap { StageCursorPoint(json: $0) }
        self.blockedHosts = (json["blockedHosts"] as? [[String: Any]] ?? [])
            .compactMap { StageBlockedHost(json: $0) }
    }

    // Equatable so SwiftUI only redraws the Stage when a genuinely new frame arrives (UUID-keyed elements
    // would otherwise compare unequal every time); compare on the structural fields the view actually draws.
    static func == (a: StageFrame, b: StageFrame) -> Bool {
        a.url == b.url && a.title == b.title && a.verb == b.verb && a.intent == b.intent
            && a.targetRole == b.targetRole && a.targetName == b.targetName
            && a.cursor == b.cursor
            && a.blockedHosts == b.blockedHosts
            && a.elements.count == b.elements.count
            && zip(a.elements, b.elements).allSatisfy {
                $0.role == $1.role && $0.name == $1.name && $0.depth == $1.depth && $0.isTarget == $1.isTarget
            }
    }

    // True when the agent is operating a web page (vs a native app), so the chrome shows a lock + host.
    var isWeb: Bool { url.hasPrefix("http") || verb.hasPrefix("browse") }

    // The bare host for the address pill, from the full url; falls back to the raw string without scheme.
    var host: String {
        guard let comps = URLComponents(string: url), let host = comps.host else {
            return url.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: "")
        }
        return host
    }

    // What the chrome's address pill reads: the host for a web page, else the title, else the raw url.
    var addressName: String {
        if isWeb, !host.isEmpty { return host }
        if !title.isEmpty { return title }
        if !url.isEmpty { return url }
        return "your Mac"
    }

    var blockedRequestCount: Int { blockedHosts.reduce(0) { $0 + $1.count } }
}

// The Work Stage view: browser-style chrome naming where the agent is, then a canvas of the perceived
// rows with the acted-on one ringed and the clay cursor on it. Shown inline in a running turn whenever a
// perception frame is present, so the agent operating your machine is something you watch, not infer.
struct WorkStage: View {
    let frame: StageFrame

    var body: some View {
        VStack(spacing: 0) {
            chrome
            if !frame.blockedHosts.isEmpty {
                StageBlockedHostStrip(hosts: frame.blockedHosts)
            }
            canvas
        }
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair2, lineWidth: 0.5))
        .padding(.bottom, 13)
    }

    // Window chrome: three quiet traffic lights, a centered address pill naming where the agent is (a lock
    // for the web, a window for a native app), and a small LIVE tag on the right.
    private var chrome: some View {
        HStack(spacing: 9) {
            HStack(spacing: 5) {
                ForEach(0..<3, id: \.self) { _ in
                    Circle().fill(Theme.hair2).frame(width: 8, height: 8)
                }
            }
            HStack(spacing: 6) {
                Image(systemName: frame.isWeb ? "lock.fill" : "macwindow")
                    .font(.system(size: 9))
                    .foregroundStyle(Theme.ink3)
                Text(frame.addressName)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.ink2)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 5)
            .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hair, lineWidth: 0.5))
            StageLiveTag()
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 9)
        .background(Theme.surface2)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.hair).frame(height: 0.5) }
    }

    // The canvas: the agent's perceived rows when there are any, else the plain-language intent so the
    // window still reads as live even before the first element list arrives.
    @ViewBuilder private var canvas: some View {
        ZStack {
            RadialGradient(
                colors: [Theme.accentSoft, .clear],
                center: .init(x: 0.55, y: 0.6), startRadius: 6, endRadius: 220
            )
            .background(Theme.surface)
            content
        }
        .frame(maxWidth: .infinity, minHeight: 132)
    }

    @ViewBuilder private var content: some View {
        if !frame.elements.isEmpty {
            VStack(spacing: 6) {
                ForEach(frame.elements.prefix(6)) { StageElementRow(element: $0) }
            }
            .padding(13)
            .frame(maxWidth: .infinity, alignment: .top)
        } else if let cursor = frame.cursor {
            StagePixelCursorCanvas(cursor: cursor, intent: frame.intent)
                .padding(13)
        } else {
            VStack(spacing: 10) {
                StageCursor()
                Text(frame.intent.isEmpty ? "Working on \(frame.addressName)" : frame.intent)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.ink2)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .frame(maxWidth: 280)
            }
            .padding(20)
        }
    }
}

private struct StageBlockedHostStrip: View {
    let hosts: [StageBlockedHost]

    private var total: Int { hosts.reduce(0) { $0 + $1.count } }
    private var hostLine: String {
        let shown = hosts.prefix(2).map(\.host).joined(separator: ", ")
        let extra = hosts.count - 2
        return extra > 0 ? "\(shown) +\(extra)" : shown
    }

    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: "shield.lefthalf.filled")
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(Theme.ok)
            Text("Blocked \(total) web \(total == 1 ? "request" : "requests")")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Theme.ink)
            Text(hostLine)
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(Theme.ink3)
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(Theme.ok.opacity(0.09))
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.hair).frame(height: 0.5) }
    }
}

// One perceived element as a native row: a quiet clay-tinted tile, the name over its role, and (for the
// acted-on one) a clay ring plus the resting clay cursor, so the eye lands on exactly what the agent is
// touching this frame. Indented by accessibility depth so nesting reads.
private struct StageElementRow: View {
    let element: StageElement

    var body: some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 7)
                .fill(element.isTarget ? Theme.accentSoft : Theme.surface2)
                .frame(width: 26, height: 26)
                .overlay(
                    RoundedRectangle(cornerRadius: 7)
                        .strokeBorder(element.isTarget ? Theme.accent.opacity(0.5) : Theme.hair, lineWidth: 0.5)
                )
            VStack(alignment: .leading, spacing: 1) {
                Text(element.name.isEmpty ? element.role.capitalized : element.name)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(1)
                Text(element.role)
                    .font(.system(size: 10.5))
                    .foregroundStyle(Theme.ink3)
                    .lineLimit(1)
            }
            Spacer(minLength: 4)
            if element.isTarget { StageCursor() }
        }
        .padding(.leading, CGFloat(min(element.depth, 4)) * 7 + 9)
        .padding(.trailing, 9)
        .padding(.vertical, 6)
        .background(
            element.isTarget ? Theme.accentSoft : Theme.surface,
            in: RoundedRectangle(cornerRadius: 9)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 9)
                .strokeBorder(element.isTarget ? Theme.accent.opacity(0.45) : Theme.hair, lineWidth: element.isTarget ? 1 : 0.5)
        )
    }
}

// The clay cursor that breathes, with a short fading trail: the product's signature mark, resting on the
// element the agent is acting on this frame. Drawn in the macOS clay accent to match the rest of the app.
private struct StageCursor: View {
    @State private var breathing = false

    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<3, id: \.self) { i in
                Circle()
                    .fill(Theme.accent.opacity(0.12 + Double(i) * 0.10))
                    .frame(width: CGFloat(3 + i), height: CGFloat(3 + i))
            }
            ZStack {
                Circle().fill(Theme.accent).frame(width: 12, height: 12)
                Circle().fill(Theme.surface).frame(width: 5, height: 5)
            }
            .overlay(Circle().strokeBorder(Theme.accentSoft, lineWidth: 3))
            .opacity(breathing ? 0.6 : 1)
        }
        .onAppear {
            withAnimation(.easeInOut(duration: 2).repeatForever(autoreverses: true)) { breathing = true }
        }
    }
}

// Renders a coordinate-target cursor for visual fallback clicks. This is the macOS counterpart to the iOS
// pixel cursor canvas, kept quiet and compact for the desktop work feed.
private struct StagePixelCursorCanvas: View {
    let cursor: StageCursorPoint
    let intent: String
    @State private var pulse = false

    var body: some View {
        GeometryReader { geo in
            let px = min(max(geo.size.width * cursor.normalizedX, 22), max(22, geo.size.width - 22))
            let py = min(max(geo.size.height * cursor.normalizedY, 22), max(22, geo.size.height - 22))
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 10)
                    .strokeBorder(Theme.hair, lineWidth: 0.5)
                    .background(Theme.surface2.opacity(0.55), in: RoundedRectangle(cornerRadius: 10))
                Circle()
                    .stroke(Theme.accent.opacity(pulse ? 0 : 0.5), lineWidth: 2)
                    .frame(width: pulse ? 58 : 20, height: pulse ? 58 : 20)
                    .position(x: px, y: py)
                StageCursor().position(x: px, y: py)
                VStack(alignment: .leading, spacing: 3) {
                    Text(cursor.coordinateLabel)
                        .font(.system(size: 10.5, weight: .semibold))
                        .monospacedDigit()
                    if !intent.isEmpty {
                        Text(intent)
                            .font(.system(size: 10))
                    }
                }
                .foregroundStyle(Theme.accent)
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.accent.opacity(0.35), lineWidth: 0.75))
                .position(x: min(max(px + 54, 58), max(58, geo.size.width - 58)), y: min(max(py - 28, 24), max(24, geo.size.height - 24)))
            }
        }
        .frame(maxWidth: .infinity, minHeight: 112)
        .onAppear { withAnimation(.easeOut(duration: 1.0).repeatForever(autoreverses: false)) { pulse = true } }
    }
}

// A small LIVE tag with a breathing clay dot, shown in the Stage chrome while the agent is operating, so
// the window reads as a live feed rather than a static panel.
private struct StageLiveTag: View {
    @State private var on = false

    var body: some View {
        HStack(spacing: 4) {
            Circle().fill(Theme.accent).frame(width: 5, height: 5).opacity(on ? 1 : 0.4)
            Text("LIVE")
                .font(.system(size: 8.5, weight: .heavy))
                .tracking(0.6)
                .foregroundStyle(Theme.accent)
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 3)
        .background(Theme.accentSoft, in: Capsule())
        .onAppear { withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) { on = true } }
    }
}
