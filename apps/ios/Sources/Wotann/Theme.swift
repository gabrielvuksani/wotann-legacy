import SwiftUI
import UIKit

// The iOS visual identity system. One token vocabulary (Ink.*), several THEME PACKS: each pack
// supplies a full light+dark palette and a display typeface, so the whole app re-skins from one
// setting without touching its hundreds of call sites. Nightfall (warm graphite + brass, plain
// SF) is the default; Clay is the original paper/clay/serif look for anyone who wants it back;
// Graphite and Moss are cooler/greener voices. Dark stays the default appearance. Identity is
// scope- and model-agnostic by rule: no pack references any provider's branding.

// One mode's worth of a pack: every solid surface/ink/accent value as 0xRRGGBB.
struct PackColors {
    let paper: UInt, raised: UInt, card: UInt, sunk: UInt, screen: UInt
    let ink: UInt, ink2: UInt, ink3: UInt, onInk: UInt
    let accent: UInt, accentInk: UInt, ok: UInt, warm: UInt
    let glint: UInt, tile: UInt
}

enum ThemePack: String, CaseIterable, Identifiable {
    case nightfall, clay, graphite, moss
    var id: String { rawValue }

    var label: String {
        switch self {
        case .nightfall: return "Nightfall"
        case .clay: return "Clay"
        case .graphite: return "Graphite"
        case .moss: return "Moss"
        }
    }

    // The display typeface is part of the identity: Clay keeps the editorial serif; the others
    // speak SF (plain, rounded, or mono) so the default no longer reads like anyone else's brand.
    var display: Font.Design {
        switch self {
        case .nightfall: return .default
        case .clay: return .serif
        case .graphite: return .rounded
        case .moss: return .monospaced
        }
    }

    var light: PackColors {
        switch self {
        case .nightfall: return PackColors(
            paper: 0xF2F1EC, raised: 0xE9E7E0, card: 0xFBFAF7, sunk: 0xECEAE3, screen: 0xFFFFFF,
            ink: 0x191915, ink2: 0x67645B, ink3: 0x9C998F, onInk: 0xF6F5F0,
            accent: 0xA87A1C, accentInk: 0x8A6210, ok: 0x3E7A4F, warm: 0xB9763A,
            glint: 0xF4F2EC, tile: 0xE3DFD2)
        case .clay: return PackColors(
            paper: 0xEAE6DE, raised: 0xE3DED4, card: 0xFCFAF5, sunk: 0xF1ECE4, screen: 0xFFFFFF,
            ink: 0x1B1814, ink2: 0x6E6056, ink3: 0xA89E91, onInk: 0xF6F2EA,
            accent: 0xAE5230, accentInk: 0x8C3F22, ok: 0x3E7A4F, warm: 0xB9763A,
            glint: 0xF6EFE9, tile: 0xE7DDCD)
        case .graphite: return PackColors(
            paper: 0xF1F2F5, raised: 0xE7E9EE, card: 0xFBFCFE, sunk: 0xEAECF1, screen: 0xFFFFFF,
            ink: 0x16181D, ink2: 0x5D6370, ink3: 0x959BA8, onInk: 0xF5F7FB,
            accent: 0x3265D6, accentInk: 0x2752AE, ok: 0x2F7D62, warm: 0xAD7E37,
            glint: 0xF2F4F8, tile: 0xDFE3EB)
        case .moss: return PackColors(
            paper: 0xEEF2EC, raised: 0xE3E9E1, card: 0xFAFCF9, sunk: 0xE8EDE6, screen: 0xFFFFFF,
            ink: 0x16201A, ink2: 0x5C6E62, ink3: 0x90A095, onInk: 0xF2F7F1,
            accent: 0x247A4C, accentInk: 0x1B603B, ok: 0x3E7A4F, warm: 0xA8823B,
            glint: 0xF0F4EE, tile: 0xDCE4DA)
        }
    }

    var dark: PackColors {
        switch self {
        case .nightfall: return PackColors(
            paper: 0x131311, raised: 0x1C1C19, card: 0x21211D, sunk: 0x181815, screen: 0x282822,
            ink: 0xEDEDE6, ink2: 0xABA89C, ink3: 0x76746B, onInk: 0x161613,
            accent: 0xD9962E, accentInk: 0xE8B45F, ok: 0x6FAE80, warm: 0xD79A52,
            glint: 0x191915, tile: 0x2F2C23)
        case .clay: return PackColors(
            paper: 0x16120D, raised: 0x231D15, card: 0x262019, sunk: 0x1B1610, screen: 0x2B241B,
            ink: 0xF1EBE0, ink2: 0xB6AB9A, ink3: 0x7E7466, onInk: 0x1B1610,
            accent: 0xCD6B3D, accentInk: 0xE2895C, ok: 0x6FAE80, warm: 0xD79A52,
            glint: 0x1A1610, tile: 0x33291C)
        case .graphite: return PackColors(
            paper: 0x101114, raised: 0x191B1F, card: 0x1E2025, sunk: 0x15171B, screen: 0x24262C,
            ink: 0xE8EAF0, ink2: 0xA3A8B5, ink3: 0x6E7480, onInk: 0x14161A,
            accent: 0x5B8DEF, accentInk: 0x86ABF5, ok: 0x5FAE8E, warm: 0xD0A35C,
            glint: 0x14161A, tile: 0x2A2D35)
        case .moss: return PackColors(
            paper: 0x0E1310, raised: 0x161D18, card: 0x1A231C, sunk: 0x121A14, screen: 0x202A22,
            ink: 0xE4EEE5, ink2: 0x9FB3A3, ink3: 0x6B7F6F, onInk: 0x101711,
            accent: 0x4FBF7E, accentInk: 0x7AD8A2, ok: 0x6FAE80, warm: 0xC9A24E,
            glint: 0x111812, tile: 0x27332A)
        }
    }
}

// The active pack, as an observable singleton: the one value SwiftUI watches to re-skin in place.
// AppModel.themePack is the user-facing source of truth and mirrors every change here. The Ink tokens
// (computed, below) and Font.display read `shared.pack` DURING a view's body, so the Observation
// framework records each dependent view and re-renders exactly those on a switch - every color and the
// display face update while the NavigationStack, its path, and scroll position survive. That replaces
// the old WotannApp `.id(themePack)` rebuild, which re-resolved the tokens only by tearing the tree down.
//
// Deliberately NOT @MainActor: the token helpers that read `shared.pack` are nonisolated synchronous
// functions called from body, and an actor-isolated singleton could not be read from them. Every read
// (body) and write (the @MainActor AppModel) happens on the main thread in practice, so this is safe.
@Observable
final class CurrentTheme {
    static let shared = CurrentTheme()
    static let storageKey = "theme.pack"

    var pack: ThemePack

    private init() {
        guard let raw = UserDefaults.standard.string(forKey: CurrentTheme.storageKey),
              let saved = ThemePack(rawValue: raw) else { pack = .nightfall; return }
        pack = saved
    }
}

// Computed (not stored) so every access re-reads the active pack: accessing a token inside a view's
// body is what registers that view with the Observation framework, so a pack switch re-renders it with
// the new palette in place. The palette values and token names are unchanged - this is the reactivity
// mechanism only. (scrim is the one exception: appearance-only, no pack dependency, so it stays cached.)
enum Ink {
    static var paper:   Color { token(\.paper) }     // the canvas / background
    static var raised:  Color { token(\.raised) }    // a step up from paper
    static var card:    Color { token(\.card) }      // the touchable surface
    static var sunk:    Color { token(\.sunk) }      // an inset (chips, fields, window chrome)
    static var screen:  Color { token(\.screen) }    // the brightest lit surface (a watched page, a window's content)
    static var ink:     Color { token(\.ink) }       // primary text and solid buttons
    static var ink2:    Color { token(\.ink2) }      // secondary text
    static var ink3:    Color { token(\.ink3) }      // tertiary text and placeholders
    static var onInk:   Color { token(\.onInk) }     // text on an ink surface (ink inverts, so this does too)
    static var clay:    Color { token(\.accent) }    // the one accent, spent reluctantly (named for the original pack)
    static var clayInk: Color { token(\.accentInk) } // accent text on an accent tint
    static var ok:      Color { token(\.ok) }        // free / safe
    static var warm:    Color { token(\.warm) }      // in-progress timers

    // The inner core of the accent cursor: it tracks the surface (near-white on light, near-black on
    // dark), so the cursor reads as a ring rather than a filled bullseye in either appearance.
    static var glint: Color { token(\.glint) }

    // The little element-icon tile in a perceived row: a flat, recessed surface that adapts.
    static var tile: Color { token(\.tile) }

    // Opacity-based tokens: ink-colored hairlines, accent-colored washes - derived from the active
    // pack so every theme's dividers and target fills stay in its own family.
    static var hair:     Color { inkLine(light: 0.07, dark: 0.085) }   // the lightest divider
    static var hair2:    Color { inkLine(light: 0.13, dark: 0.16) }    // a firmer divider / border
    static var clayTint: Color { accentWash(light: 0.09, dark: 0.15) } // the cursor's wash, target fills
    static var clayLine: Color { accentWash(light: 0.32, dark: 0.42) } // an accent border on a target / needs-you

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

// Build a color that resolves from the ACTIVE pack's palette for the current appearance: the heart of
// the theme system. The pack is read HERE - synchronously, while a view's body runs and accesses the
// token - so the Observation framework ties that view to CurrentTheme and re-renders it on a switch.
// The captured pack then feeds the dynamic UIColor, whose closure still runs at resolve time to pick
// light vs dark from the trait, so appearance switching keeps working untouched. Zero call-site changes.
private func token(_ keyPath: KeyPath<PackColors, UInt>) -> Color {
    let pack = CurrentTheme.shared.pack
    return Color(uiColor: UIColor { trait in
        let colors = trait.userInterfaceStyle == .dark ? pack.dark : pack.light
        return UIColor(rgb: colors[keyPath: keyPath])
    })
}

// An ink-colored hairline at an opacity, from the active pack, so a divider always reads as part of
// that pack's family against the surface it sits on.
private func inkLine(light: Double, dark: Double) -> Color {
    let pack = CurrentTheme.shared.pack
    return Color(uiColor: UIColor { trait in
        let dark_ = trait.userInterfaceStyle == .dark
        let colors = dark_ ? pack.dark : pack.light
        return UIColor(rgb: colors.ink).withAlphaComponent(dark_ ? dark : light)
    })
}

// The pack's accent at an opacity: the cursor wash, a target fill, an accent border.
private func accentWash(light: Double, dark: Double) -> Color {
    let pack = CurrentTheme.shared.pack
    return Color(uiColor: UIColor { trait in
        let dark_ = trait.userInterfaceStyle == .dark
        let colors = dark_ ? pack.dark : pack.light
        return UIColor(rgb: colors.accent).withAlphaComponent(dark_ ? dark : light)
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
    // The active pack's display face at a size and weight: headlines, the brand, the Ledger verbs.
    // Serif only when the Clay pack asks for it - the default identity speaks SF. Reading the pack as
    // this Font is built inside a view's body is what lets the face switch in place: the body re-renders
    // (Observation) and recomputes the font, since a Font - unlike a dynamic color - is not trait-resolved.
    static func display(_ size: CGFloat, _ weight: Font.Weight = .semibold) -> Font {
        .system(size: size, weight: weight, design: CurrentTheme.shared.pack.display)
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
