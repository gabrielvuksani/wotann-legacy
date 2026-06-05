import SwiftUI

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xff) / 255,
            green: Double((hex >> 8) & 0xff) / 255,
            blue: Double(hex & 0xff) / 255,
            opacity: opacity
        )
    }

    // Parse a "#RRGGBB" string the daemon sends for a project color, falling back to clay.
    init(hexString: String) {
        let trimmed = hexString.hasPrefix("#") ? String(hexString.dropFirst()) : hexString
        self.init(hex: UInt32(trimmed, radix: 16) ?? 0xB0552F)
    }
}

// The restrained, warm, native palette chosen in the concept review: warm paper, ink
// type, hairlines, a single muted clay accent, solid ink buttons. Deliberately not the
// AI-concept look (no gradients, no glow). Light only for now; dark comes later.
enum Theme {
    static let paper = Color(hex: 0xEDEAE3)
    static let surface = Color(hex: 0xFFFFFF)
    static let surface2 = Color(hex: 0xFAF8F4)
    static let ink = Color(hex: 0x1C1916)
    static let ink2 = Color(hex: 0x6F6760)
    static let ink3 = Color(hex: 0xA8A096)
    static let hair = Color(hex: 0x1C1610, opacity: 0.10)
    static let hair2 = Color(hex: 0x1C1610, opacity: 0.16)
    static let accent = Color(hex: 0xB0552F)
    static let accentSoft = Color(hex: 0xB0552F, opacity: 0.10)
    static let working = Color(hex: 0xC2823A)
    static let ok = Color(hex: 0x3F7D52)

    enum Radius {
        static let card: CGFloat = 12
        static let button: CGFloat = 8
    }
}

extension View {
    // Premium depth = TWO shadow layers, not one: a tight contact shadow that grounds the element on
    // the paper, plus a soft ambient shadow that lifts it. A single flat shadow reads cheap; this
    // reads like a real object. Subtle by default; `raised` deepens it on hover.
    func cardElevation(raised: Bool = false) -> some View {
        self
            .shadow(color: .black.opacity(raised ? 0.05 : 0.035), radius: raised ? 2.5 : 1.5, y: 1)
            .shadow(color: .black.opacity(raised ? 0.10 : 0.06), radius: raised ? 22 : 13, y: raised ? 9 : 5)
    }
}

struct InkButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12.5, weight: .medium))
            .foregroundStyle(.white)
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
