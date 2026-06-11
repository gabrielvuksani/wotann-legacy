import SwiftUI
import UIKit

// The locked iOS design language (apps/macos/design/IOS-HOME-1PLUS.html, locked 2026-06-06): warm paper
// and ink with one clay accent, an editorial serif for headlines and the Ledger, hierarchy from type
// weight and three ink opacities rather than color. The app ships BOTH a warm-light and a warm-dark theme
// with DARK as the default (Gabriel: "dark is better, design-wise"). Every token below resolves to a light
// or a dark value from the active color scheme, so the hundreds of Ink.* callsites adapt with no change:
// the theme is one setting (AppModel.appearance) that forces the app's color scheme, and these dynamic
// colors follow it. The exact values are from the canonical mockup, so the app matches the lock.
enum Ink {
    static let paper  = dyn(0xEAE6DE, 0x16120D)   // the canvas / background
    static let raised = dyn(0xE3DED4, 0x231D15)   // a step up from paper
    static let card   = dyn(0xFCFAF5, 0x262019)   // the touchable surface
    static let sunk   = dyn(0xF1ECE4, 0x1B1610)   // an inset (chips, fields, window chrome)
    static let screen = dyn(0xFFFFFF, 0x2B241B)   // the brightest lit surface (a watched page, a window's content)
    static let ink    = dyn(0x1B1814, 0xF1EBE0)   // primary text and solid buttons
    static let ink2   = dyn(0x6E6056, 0xB6AB9A)   // secondary text
    static let ink3   = dyn(0xA89E91, 0x7E7466)   // tertiary text and placeholders
    static let onInk  = dyn(0xF6F2EA, 0x1B1610)   // text on an ink surface (ink inverts, so this does too)
    static let clay   = dyn(0xAE5230, 0xCD6B3D)   // the one accent, spent reluctantly
    static let clayInk = dyn(0x8C3F22, 0xE2895C)  // clay text on a clay tint (darker on light, lighter on dark)
    static let ok     = dyn(0x3E7A4F, 0x6FAE80)   // free / safe
    static let warm   = dyn(0xB9763A, 0xD79A52)   // in-progress timers

    // The inner core of the clay cursor: it tracks the surface (near-white on light, near-black on dark), so
    // the cursor reads as a clay ring rather than a filled bullseye in either theme. (the locked --innerdot)
    static let glint = dyn(0xF6EFE9, 0x1A1610)

    // The little element-icon tile in a perceived row (was a warm gradient): a flat, recessed surface that
    // adapts, in keeping with the no-decorative-gradient rule.
    static let tile = dyn(0xE7DDCD, 0x33291C)

    // Opacity-based tokens: warm-black hairlines on light, warm-white on dark; the clay wash per theme.
    static let hair     = warmLine(light: 0.07, dark: 0.085)  // the lightest divider
    static let hair2    = warmLine(light: 0.13, dark: 0.16)   // a firmer divider / border
    static let clayTint = clayWash(light: 0.09, dark: 0.15)   // the cursor's warm wash, target fills
    static let clayLine = clayWash(light: 0.32, dark: 0.42)   // a clay border on a target / needs-you

    // The modal scrim: a light dim on paper, a heavier dim on dark, so a sheet reads over either ground.
    static let scrim = Color(uiColor: UIColor { trait in
        UIColor(white: 0, alpha: trait.userInterfaceStyle == .dark ? 0.55 : 0.18)
    })
}

enum Tactile {
    static func selection() {
        UISelectionFeedbackGenerator().selectionChanged()
    }

    static func tap(_ style: UIImpactFeedbackGenerator.FeedbackStyle = .light) {
        UIImpactFeedbackGenerator(style: style).impactOccurred()
    }

    static func notify(_ type: UINotificationFeedbackGenerator.FeedbackType) {
        UINotificationFeedbackGenerator().notificationOccurred(type)
    }
}

// Build a color that resolves to one warm hex on light and another on dark: the heart of the theme system.
private func dyn(_ light: UInt, _ dark: UInt) -> Color {
    Color(uiColor: UIColor { trait in
        UIColor(rgb: trait.userInterfaceStyle == .dark ? dark : light)
    })
}

// A warm-ink hairline at an opacity: warm-black (27,24,20) on light, warm-white (241,235,224) on dark, so a
// divider always reads against the surface it sits on.
private func warmLine(light: Double, dark: Double) -> Color {
    Color(uiColor: UIColor { trait in
        trait.userInterfaceStyle == .dark
            ? UIColor(red: 241 / 255, green: 235 / 255, blue: 224 / 255, alpha: dark)
            : UIColor(red: 27 / 255, green: 24 / 255, blue: 20 / 255, alpha: light)
    })
}

// The clay accent at an opacity, per theme (light clay 174,82,48 / dark clay 205,107,61): the cursor wash,
// a target fill, a clay border.
private func clayWash(light: Double, dark: Double) -> Color {
    Color(uiColor: UIColor { trait in
        trait.userInterfaceStyle == .dark
            ? UIColor(red: 205 / 255, green: 107 / 255, blue: 61 / 255, alpha: dark)
            : UIColor(red: 174 / 255, green: 82 / 255, blue: 48 / 255, alpha: light)
    })
}

extension UIColor {
    // A solid UIColor from a 0xRRGGBB literal, the form the locked design lists its tokens in.
    convenience init(rgb: UInt) {
        self.init(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}

extension Color {
    // A solid color from a 0xRRGGBB literal: a fixed color (the brand glint, a project's stored color).
    init(hex: UInt) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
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

// The one warm shadow, used only on the thing the eye should treat as touchable (the live hero, a primary
// button), never as decoration. Two strengths (--lift / --liftsm). A warm shadow is nearly invisible on a
// dark ground, so on dark it deepens to a darker, stronger cast while light keeps the warm lift.
extension View {
    func lift() -> some View {
        shadow(color: liftColor(light: 0.12, dark: 0.50), radius: 14, x: 0, y: 10)
    }
    func liftSmall() -> some View {
        shadow(color: liftColor(light: 0.10, dark: 0.45), radius: 9, x: 0, y: 6)
    }
}

// A minimal press response for custom-drawn controls. SwiftUI's default button chrome is wrong for the
// paper/ink system, but a tiny scale/opacity response makes conversation controls feel physically held.
struct TouchButton: ButtonStyle {
    var pressedScale: CGFloat = 0.97

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? pressedScale : 1)
            .opacity(configuration.isPressed ? 0.82 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

private func liftColor(light: Double, dark: Double) -> Color {
    Color(uiColor: UIColor { trait in
        trait.userInterfaceStyle == .dark
            ? UIColor(red: 0, green: 0, blue: 0, alpha: dark)
            : UIColor(red: 54 / 255, green: 36 / 255, blue: 18 / 255, alpha: light)
    })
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
