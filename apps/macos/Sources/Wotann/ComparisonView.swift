import SwiftUI

// Renders a structured comparison (Magic 3) as a table in the Canvas: a header row, then a row per
// option with the option's name emphasized. Columns share the width evenly, so the table fills the pane
// and never needs a horizontal scroll; it sits at the top of a vertical scroll. Read-only and restrained.
struct ComparisonView: View {
    let comparison: Comparison

    var body: some View {
        ScrollView(.vertical) {
            VStack(spacing: 0) {
                row(comparison.columns, header: true, shaded: false)
                ForEach(Array(comparison.rows.enumerated()), id: \.offset) { index, cells in
                    row(cells, header: false, shaded: index % 2 == 1)
                }
            }
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).strokeBorder(Theme.hair, lineWidth: 0.5))
            .clipShape(RoundedRectangle(cornerRadius: 13))
            .frame(maxWidth: 880)
            .frame(maxWidth: .infinity, alignment: .center)
        }
    }

    private func row(_ cells: [String], header: Bool, shaded: Bool) -> some View {
        HStack(spacing: 0) {
            ForEach(Array(cells.enumerated()), id: \.offset) { index, value in
                cell(value, header: header, first: index == 0, last: index == cells.count - 1)
            }
        }
        .background(rowBackground(header: header, shaded: shaded))
        .overlay(Rectangle().fill(header ? Theme.hair2 : Theme.hair).frame(height: 0.5), alignment: .bottom)
    }

    private func cell(_ value: String, header: Bool, first: Bool, last: Bool) -> some View {
        let weight: Font.Weight = header ? .semibold : (first ? .medium : .regular)
        let tint: Color = (header || first) ? Theme.ink : Theme.ink2
        return Text(value)
            .font(.system(size: 13.5, weight: weight))
            .foregroundStyle(tint)
            .frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 14)
            .padding(.vertical, 11)
            .overlay(Rectangle().fill(Theme.hair).frame(width: last ? 0 : 0.5), alignment: .trailing)
    }

    private func rowBackground(header: Bool, shaded: Bool) -> Color {
        if header { return Color(hex: 0xEFE7DC) }
        return shaded ? Color(hex: 0xF4EFE7) : Color.clear
    }
}
