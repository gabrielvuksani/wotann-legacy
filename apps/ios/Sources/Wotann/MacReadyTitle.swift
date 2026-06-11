import SwiftUI

struct MacReadyTitle: View {
    let macName: String
    var size: CGFloat = 20

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("Ready on")
                .font(.serif(size))
                .foregroundStyle(Ink.ink)
            Text(macName)
                .font(.serif(size))
                .foregroundStyle(Ink.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.68)
                .allowsTightening(true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .layoutPriority(1)
    }
}
