import SwiftUI

struct MacReadyTitle: View {
    let macName: String
    var size: CGFloat = 20

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("Ready on")
                .font(.display(size))
                .foregroundStyle(Ink.ink)
            Text(macName)
                .font(.display(size))
                .foregroundStyle(Ink.ink)
                .lineLimit(2)
                .minimumScaleFactor(0.82)
                .allowsTightening(true)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .layoutPriority(1)
    }
}
