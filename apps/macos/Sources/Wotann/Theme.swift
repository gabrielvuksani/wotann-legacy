import SwiftUI
import AppKit

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(nsColor: NSColor(hex: hex, opacity: opacity))
    }

    init(light: UInt32, dark: UInt32, opacity: Double = 1) {
        self.init(nsColor: NSColor.adaptive(light: light, dark: dark, opacity: opacity))
    }

    // Parse a "#RRGGBB" string the daemon sends for a project color, falling back to clay.
    init(hexString: String) {
        let trimmed = hexString.hasPrefix("#") ? String(hexString.dropFirst()) : hexString
        self.init(hex: UInt32(trimmed, radix: 16) ?? 0xB0552F)
    }
}

extension NSColor {
    convenience init(hex: UInt32, opacity: Double = 1) {
        self.init(
            srgbRed: Double((hex >> 16) & 0xff) / 255,
            green: Double((hex >> 8) & 0xff) / 255,
            blue: Double(hex & 0xff) / 255,
            alpha: opacity
        )
    }

    static func adaptive(light: UInt32, dark: UInt32, opacity: Double = 1) -> NSColor {
        NSColor(name: nil) { appearance in
            NSColor(hex: appearance.isDark ? dark : light, opacity: opacity)
        }
    }
}

extension NSAppearance {
    var isDark: Bool {
        bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
    }
}

enum MacAppearance: String, CaseIterable, Identifiable {
    case dark, light, system

    static let storageKey = "wotann.appearance"
    static let defaultRaw = MacAppearance.dark.rawValue

    var id: String { rawValue }
    var title: String {
        switch self {
        case .dark: return "Dark"
        case .light: return "Light"
        case .system: return "Auto"
        }
    }
    var scheme: ColorScheme? {
        switch self {
        case .dark: return .dark
        case .light: return .light
        case .system: return nil
        }
    }
    var nsAppearance: NSAppearance? {
        switch self {
        case .dark: return NSAppearance(named: .darkAqua)
        case .light: return NSAppearance(named: .aqua)
        case .system: return nil
        }
    }

    static var current: MacAppearance {
        MacAppearance(rawValue: UserDefaults.standard.string(forKey: storageKey) ?? "") ?? .dark
    }

    @MainActor
    static func apply(rawValue: String? = nil) {
        let selected = MacAppearance(rawValue: rawValue ?? "") ?? current
        NSApp.appearance = selected.nsAppearance
        for window in NSApp.windows {
            window.appearance = selected.nsAppearance
            window.backgroundColor = Theme.paperNSColor
        }
    }
}

// One mode's worth of a pack: every solid surface/ink/accent value as 0xRRGGBB.
struct MacPackColors {
    let paper: UInt32, surface: UInt32, surface2: UInt32
    let ink: UInt32, ink2: UInt32, ink3: UInt32, onInk: UInt32
    let accent: UInt32, onAccent: UInt32
    let working: UInt32, ok: UInt32, danger: UInt32
}

// The shared visual identities, matching the iOS packs hue-for-hue so a user's phone and Mac wear
// the same skin: Nightfall (default, graphite + brass, plain SF), Clay (the original warm
// paper/clay/serif), Graphite (cool blue, rounded), Moss (green + phosphor, mono). Identity is
// scope- and model-agnostic by rule: no pack references any provider's branding.
enum ThemePack: String, CaseIterable, Identifiable {
    case nightfall, clay, graphite, moss
    var id: String { rawValue }

    static let storageKey = "theme.pack"
    static var current: ThemePack {
        ThemePack(rawValue: UserDefaults.standard.string(forKey: storageKey) ?? "") ?? .nightfall
    }

    var title: String {
        switch self {
        case .nightfall: return "Nightfall"
        case .clay: return "Clay"
        case .graphite: return "Graphite"
        case .moss: return "Moss"
        }
    }

    // The display typeface is part of the identity: Clay keeps the editorial serif; the others
    // speak SF so the default no longer reads like anyone else's brand.
    var display: Font.Design {
        switch self {
        case .nightfall: return .default
        case .clay: return .serif
        case .graphite: return .rounded
        case .moss: return .monospaced
        }
    }

    var light: MacPackColors {
        switch self {
        case .nightfall: return MacPackColors(
            paper: 0xF2F1EC, surface: 0xFBFAF7, surface2: 0xFFFFFF,
            ink: 0x191915, ink2: 0x67645B, ink3: 0x9C998F, onInk: 0xF6F5F0,
            accent: 0xA87A1C, onAccent: 0xF6F5F0,
            working: 0xB9763A, ok: 0x3E7A4F, danger: 0xB23A2F)
        case .clay: return MacPackColors(
            paper: 0xEDEAE3, surface: 0xFFFFFF, surface2: 0xFAF8F4,
            ink: 0x1C1916, ink2: 0x6F6760, ink3: 0xA8A096, onInk: 0xFFFFFF,
            accent: 0xB0552F, onAccent: 0xFFFFFF,
            working: 0xC2823A, ok: 0x3F7D52, danger: 0xB23A2F)
        case .graphite: return MacPackColors(
            paper: 0xF1F2F5, surface: 0xFBFCFE, surface2: 0xFFFFFF,
            ink: 0x16181D, ink2: 0x5D6370, ink3: 0x959BA8, onInk: 0xF5F7FB,
            accent: 0x3265D6, onAccent: 0xF5F7FB,
            working: 0xAD7E37, ok: 0x2F7D62, danger: 0xB23A2F)
        case .moss: return MacPackColors(
            paper: 0xEEF2EC, surface: 0xFAFCF9, surface2: 0xFFFFFF,
            ink: 0x16201A, ink2: 0x5C6E62, ink3: 0x90A095, onInk: 0xF2F7F1,
            accent: 0x247A4C, onAccent: 0xF2F7F1,
            working: 0xA8823B, ok: 0x3E7A4F, danger: 0xB23A2F)
        }
    }

    var dark: MacPackColors {
        switch self {
        case .nightfall: return MacPackColors(
            paper: 0x131311, surface: 0x21211D, surface2: 0x282822,
            ink: 0xEDEDE6, ink2: 0xABA89C, ink3: 0x76746B, onInk: 0x161613,
            accent: 0xD9962E, onAccent: 0x161613,
            working: 0xD79A52, ok: 0x6FAE80, danger: 0xE06C61)
        case .clay: return MacPackColors(
            paper: 0x171412, surface: 0x211D19, surface2: 0x2B251F,
            ink: 0xF2EDE4, ink2: 0xC7BAAC, ink3: 0x8F8377, onInk: 0x171412,
            accent: 0xD88A59, onAccent: 0x171412,
            working: 0xDCA85A, ok: 0x70B27E, danger: 0xE06C61)
        case .graphite: return MacPackColors(
            paper: 0x101114, surface: 0x1E2025, surface2: 0x24262C,
            ink: 0xE8EAF0, ink2: 0xA3A8B5, ink3: 0x6E7480, onInk: 0x14161A,
            accent: 0x5B8DEF, onAccent: 0x14161A,
            working: 0xD0A35C, ok: 0x5FAE8E, danger: 0xE06C61)
        case .moss: return MacPackColors(
            paper: 0x0E1310, surface: 0x1A231C, surface2: 0x202A22,
            ink: 0xE4EEE5, ink2: 0x9FB3A3, ink3: 0x6B7F6F, onInk: 0x101711,
            accent: 0x4FBF7E, onAccent: 0x101711,
            working: 0xC9A24E, ok: 0x6FAE80, danger: 0xE06C61)
        }
    }
}

// The active pack, as an observable singleton: the one value SwiftUI watches to re-skin in place.
// The @AppStorage(ThemePack.storageKey) in RootContainer is the user-facing source of truth and mirrors
// every change here (WotannApp's onChange). The Theme tokens (computed, below) and Theme.display read
// `shared.pack` DURING a view's body, so the Observation framework records each dependent view and
// re-renders exactly those on a switch - every color and the display face update in place while the
// sidebar selection, the detail navigation, and scroll position survive. That replaces the old
// WotannApp `.id(themePackRaw)` rebuild, which re-resolved the tokens only by tearing the tree down.
//
// nonisolated(unsafe), not @MainActor (the convention for the app's other @Observable singletons): the
// token helpers below are nonisolated synchronous functions called from body, and a main-actor-isolated
// singleton could not be read from them without isolating the whole Theme token surface and its call
// sites too. Every read (body) and write (WotannApp's @MainActor onChange) happens on the main thread,
// and the NSColor resolve closure reads only the captured value-type `pack`, never the singleton - so
// the unchecked promise holds.
@Observable
final class CurrentTheme {
    nonisolated(unsafe) static let shared = CurrentTheme()

    var pack: ThemePack

    private init() {
        guard let raw = UserDefaults.standard.string(forKey: ThemePack.storageKey),
              let saved = ThemePack(rawValue: raw) else { pack = .nightfall; return }
        pack = saved
    }
}

// Build a color that resolves from the ACTIVE pack's palette for the current appearance: the heart of
// the theme system. The pack is read HERE - synchronously, while a view's body runs and accesses the
// token - so the Observation framework ties that view to CurrentTheme and re-renders it on a switch.
// The captured pack then feeds the dynamic NSColor, whose closure still runs at resolve time to pick
// light vs dark from the appearance, so appearance switching keeps working untouched. Zero call-site changes.
private func packColor(_ keyPath: KeyPath<MacPackColors, UInt32>, opacity: Double = 1) -> Color {
    let pack = CurrentTheme.shared.pack
    return Color(nsColor: NSColor(name: nil) { appearance in
        let colors = appearance.isDark ? pack.dark : pack.light
        return NSColor(hex: colors[keyPath: keyPath], opacity: opacity)
    })
}

// An ink-colored hairline at an opacity, from the active pack, so dividers stay in its family. Reads the
// pack synchronously (body time) for the same in-place reactivity, then captures it for the resolve closure.
private func packInkLine(_ opacity: Double) -> Color {
    let pack = CurrentTheme.shared.pack
    return Color(nsColor: NSColor(name: nil) { appearance in
        let colors = appearance.isDark ? pack.dark : pack.light
        return NSColor(hex: colors.ink, opacity: opacity)
    })
}

// The same identity vocabulary as before; every token now resolves from the active pack. Computed
// (not stored) so each access re-reads CurrentTheme.shared.pack: accessing a token inside a view's
// body is what registers that view with the Observation framework, so a pack switch re-renders it
// with the new palette in place. The palette values and token names are unchanged - this is the
// reactivity mechanism only. Clay reproduces the original values exactly, so nothing shifts for it.
enum Theme {
    static var paper: Color { packColor(\.paper) }
    static var surface: Color { packColor(\.surface) }
    static var surface2: Color { packColor(\.surface2) }
    static var ink: Color { packColor(\.ink) }
    static var ink2: Color { packColor(\.ink2) }
    static var ink3: Color { packColor(\.ink3) }
    static var onInk: Color { packColor(\.onInk) }
    static var hair: Color { packInkLine(0.12) }
    static var hair2: Color { packInkLine(0.18) }
    static var accent: Color { packColor(\.accent) }
    static var onAccent: Color { packColor(\.onAccent) }
    static var accentSoft: Color { packColor(\.accent, opacity: 0.14) }
    static var working: Color { packColor(\.working) }
    static var ok: Color { packColor(\.ok) }
    // A muted brick red for a failed step in the work feed, kept in the warm family (not a bright system red).
    static var danger: Color { packColor(\.danger) }
    // The window's paper as an imperative NSColor for the NSWindow background, which is not a SwiftUI
    // surface: MacAppearance.apply pushes it on every pack/appearance change, so it reads ThemePack.current
    // (UserDefaults, the @AppStorage source of truth) at resolve time rather than observing the singleton.
    static let paperNSColor = NSColor(name: nil) { appearance in
        let colors = appearance.isDark ? ThemePack.current.dark : ThemePack.current.light
        return NSColor(hex: colors.paper)
    }

    // The active pack's display face: the sidebar wordmark and any editorial headline. Reads the pack
    // during body (like the color tokens) so the per-pack display face also updates in place on a switch.
    static func display(_ size: CGFloat, _ weight: Font.Weight = .semibold) -> Font {
        .system(size: size, weight: weight, design: CurrentTheme.shared.pack.display)
    }

    enum Radius {
        static let card: CGFloat = 12
        static let button: CGFloat = 8
    }
}

struct InkButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12.5, weight: .medium))
            .foregroundStyle(Theme.onInk)
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .background(Theme.ink, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
            .shadow(color: .black.opacity(0.18), radius: 3, y: 1.5)
            .opacity(configuration.isPressed ? 0.82 : 1)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

struct OutlineButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12.5, weight: .medium))
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .overlay(
                RoundedRectangle(cornerRadius: Theme.Radius.button)
                    .strokeBorder(Theme.hair2, lineWidth: 0.5)
            )
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}

struct GhostButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12.5, weight: .medium))
            .foregroundStyle(Theme.ink2)
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .opacity(configuration.isPressed ? 0.5 : 1)
    }
}

struct SectionLabel: View {
    let text: String
    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text.uppercased())
            .font(.system(size: 11, weight: .semibold))
            .tracking(0.7)
            .foregroundStyle(Theme.ink3)
    }
}

// A calm placeholder for a surface that has nothing to show yet (an empty list, or a section not
// built out). Same restrained language as the rest of the app.
struct ComingSoon: View {
    let title: String
    let note: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.headline)
                .foregroundStyle(Theme.ink)
            Text(note)
                .font(.subheadline)
                .foregroundStyle(Theme.ink2)
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}
