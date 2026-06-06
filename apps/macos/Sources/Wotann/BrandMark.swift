import SwiftUI

// The Wotann mark: a white W on the warm near-black square. One definition, used everywhere the brand
// symbol appears in the app, drawn to the same proportions as the app icon (tools/make-brand-icons.swift),
// so the in-app mark and the icon always match. Size scales the whole mark.
struct BrandMark: View {
    var size: CGFloat = 58

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
                .fill(Theme.ink)
            Text("W")
                .font(.system(size: size * 0.47, weight: .bold))
                .foregroundStyle(.white)
        }
        .frame(width: size, height: size)
    }
}
