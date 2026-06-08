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

// The restrained, warm, native palette chosen in the concept review: warm paper, ink type, hairlines,
// a single muted clay accent, and solid ink buttons. The dark variant keeps the same clay/graphite
// language instead of flipping into a generic blue-black desktop theme.
enum Theme {
    static let paper = Color(light: 0xEDEAE3, dark: 0x171412)
    static let surface = Color(light: 0xFFFFFF, dark: 0x211D19)
    static let surface2 = Color(light: 0xFAF8F4, dark: 0x2B251F)
    static let ink = Color(light: 0x1C1916, dark: 0xF2EDE4)
    static let ink2 = Color(light: 0x6F6760, dark: 0xC7BAAC)
    static let ink3 = Color(light: 0xA8A096, dark: 0x8F8377)
    static let onInk = Color(light: 0xFFFFFF, dark: 0x171412)
    static let hair = Color(light: 0x1C1610, dark: 0xF6E8D9, opacity: 0.12)
    static let hair2 = Color(light: 0x1C1610, dark: 0xF6E8D9, opacity: 0.18)
    static let accent = Color(light: 0xB0552F, dark: 0xD88A59)
    static let onAccent = Color(light: 0xFFFFFF, dark: 0x171412)
    static let accentSoft = Color(light: 0xB0552F, dark: 0xD88A59, opacity: 0.14)
    static let working = Color(light: 0xC2823A, dark: 0xDCA85A)
    static let ok = Color(light: 0x3F7D52, dark: 0x70B27E)
    // A muted brick red for a failed step in the work feed, kept in the warm family (not a bright system red).
    static let danger = Color(light: 0xB23A2F, dark: 0xE06C61)
    static let paperNSColor = NSColor.adaptive(light: 0xEDEAE3, dark: 0x171412)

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
