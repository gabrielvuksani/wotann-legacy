import SwiftUI

// The locked iOS design language (apps/macos/design/IOS-WORKSPACE.html, locked 2026-06-06): warm
// paper and ink with one clay accent, an editorial serif for headlines and the Ledger, hierarchy
// from type weight and three ink opacities rather than color. These are the exact tokens from the
// canonical mockup, so the app matches the locked design pixel for pixel.
enum Ink {
    static let paper = Color(hex: 0xEAE6DE)   // the canvas
    static let raised = Color(hex: 0xE3DED4)  // a step up from paper
    static let card = Color(hex: 0xFCFAF5)    // the touchable surface
    static let sunk = Color(hex: 0xF1ECE4)    // an inset (chips, fields)
    static let ink = Color(hex: 0x1B1814)     // primary text and solid buttons
    static let ink2 = Color(hex: 0x6E6056)    // secondary text
    static let ink3 = Color(hex: 0xA89E91)    // tertiary text and placeholders
    static let onInk = Color(hex: 0xF6F2EA)   // text on an ink surface
    static let clay = Color(hex: 0xAE5230)    // the one accent, spent reluctantly
    static let clayInk = Color(hex: 0x8C3F22) // a darker clay for text on tint
    static let ok = Color(hex: 0x3E7A4F)      // free / safe
    static let warm = Color(hex: 0xB9763A)    // in-progress timers
    static let hair = Color(black: 0.07)      // the lightest divider
    static let hair2 = Color(black: 0.13)     // a firmer divider / border
    static let clayTint = Color(clay: 0.09)   // the cursor's warm wash, target fills
    static let clayLine = Color(clay: 0.32)   // a clay border on a target / needs-you
}

extension Color {
    // A solid color from a 0xRRGGBB literal, the form the locked design lists its tokens in.
    init(hex: UInt) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }

    // Warm-black ink at an opacity, for the hairline dividers (rgba(27,24,20,a) in the design).
    init(black opacity: Double) {
        self.init(.sRGB, red: 27 / 255, green: 24 / 255, blue: 20 / 255, opacity: opacity)
    }

    // The clay accent at an opacity, for the cursor wash and target fills (rgba(174,82,48,a)).
    init(clay opacity: Double) {
        self.init(.sRGB, red: 174 / 255, green: 82 / 255, blue: 48 / 255, opacity: opacity)
    }

    // A project's stored "#RRGGBB" color, for the few places that carry one.
    init(hexString: String) {
        let trimmed = hexString.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        let value = UInt(trimmed, radix: 16) ?? 0xAE5230
        self.init(hex: value)
    }
}

extension Font {
    // New York (the editorial serif) at a size and weight: headlines, the brand, the Ledger verbs.
    static func serif(_ size: CGFloat, _ weight: Font.Weight = .semibold) -> Font {
        .system(size: size, weight: weight, design: .serif)
    }
    // SF Mono, for the Ledger's targets and any verbatim payload (a command, a url).
    static func monoUI(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight, design: .monospaced)
    }
}

// The one warm shadow, used only on the thing the eye should treat as touchable (the live hero, a
// primary button), never as decoration. Two strengths, matching --lift / --liftsm in the design.
extension View {
    func lift() -> some View {
        shadow(color: Color(.sRGB, red: 54 / 255, green: 36 / 255, blue: 18 / 255, opacity: 0.12), radius: 14, x: 0, y: 10)
    }
    func liftSmall() -> some View {
        shadow(color: Color(.sRGB, red: 54 / 255, green: 36 / 255, blue: 18 / 255, opacity: 0.10), radius: 9, x: 0, y: 6)
    }
}

// An uppercase, tracked section label (the design's .kicker): small, tertiary ink, wide spacing.
struct Kicker: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text.uppercased())
            .font(.system(size: 11, weight: .heavy))
            .tracking(0.9)
            .foregroundStyle(Ink.ink3)
    }
}
