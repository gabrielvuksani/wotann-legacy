import SwiftUI

struct MemoryOverviewMetric: View {
    let symbol: String
    let title: String
    let value: Int
    let tint: Color

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: symbol)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 23, height: 23)
                .background(tint.opacity(0.11), in: Circle())
            VStack(alignment: .leading, spacing: 0) {
                Text("\(value)")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(Ink.ink)
                Text(title.uppercased())
                    .font(.system(size: 8.5, weight: .heavy))
                    .tracking(0.45)
                    .foregroundStyle(Ink.ink3)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(Ink.hair, lineWidth: 0.5))
    }
}

private struct EditableMemoryKind: Identifiable {
    let value: String
    let label: String
    var id: String { value }
}

private let editableMemoryKinds: [EditableMemoryKind] = [
    EditableMemoryKind(value: "profile", label: "About you"),
    EditableMemoryKind(value: "preference", label: "Preference"),
    EditableMemoryKind(value: "fact", label: "Fact"),
    EditableMemoryKind(value: "episode", label: "Moment"),
]

struct MemoryEditSheet: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    @Binding var text: String
    @Binding var kind: String
    let onSave: () async -> Bool

    private var canSave: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 14) {
                Picker("Type", selection: $kind) {
                    ForEach(editableMemoryKinds) { option in
                        Text(option.label).tag(option.value)
                    }
                }
                .pickerStyle(.segmented)
                TextEditor(text: $text)
                    .font(.system(size: 15))
                    .foregroundStyle(Ink.ink)
                    .scrollContentBackground(.hidden)
                    .padding(8)
                    .frame(minHeight: 150)
                    .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
                Spacer(minLength: 0)
            }
            .padding(18)
            .background(Ink.paper)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        Task {
                            if await onSave() {
                                dismiss()
                            }
                        }
                    }
                    .disabled(!canSave)
                }
            }
        }
    }
}

struct StoredMemoryCard: View {
    let item: MemoryItem
    let sourceScanning: Bool
    let openSource: (() -> Void)?
    let scanSource: (() -> Void)?
    let edit: () -> Void
    let forget: () -> Void
    let forgetSource: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(item.kindLabel.uppercased())
                    .font(.system(size: 10, weight: .bold))
                    .tracking(0.6)
                    .foregroundStyle(Ink.clay)
                Spacer()
                if let openSource {
                    Button(action: openSource) {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                }
                if let scanSource {
                    Button(action: scanSource) {
                        Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                    .disabled(sourceScanning)
                }
                Button(action: edit) {
                    Image(systemName: "pencil")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
                if let forgetSource {
                    Button(action: forgetSource) {
                        Image(systemName: "rectangle.stack")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                }
                Button(action: forget) {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
            Text(item.text)
                .font(.system(size: 13.5))
                .foregroundStyle(Ink.ink)
                .lineSpacing(2)
            Text(item.metaLabel)
                .font(.system(size: 11))
                .foregroundStyle(Ink.ink3)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }
}

struct SuggestedMemoryCard: View {
    let item: MemoryItem
    let openSource: (() -> Void)?
    let scanSource: (() -> Void)?
    let sourceScanning: Bool
    let approve: () -> Void
    let dismiss: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(item.kindLabel.uppercased())
                    .font(.system(size: 10, weight: .bold))
                    .tracking(0.6)
                    .foregroundStyle(Ink.clay)
                Spacer()
                if let openSource {
                    Button(action: openSource) {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                }
                if let scanSource {
                    Button(action: scanSource) {
                        Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Ink.ink3)
                    }
                    .buttonStyle(.plain)
                    .disabled(sourceScanning)
                }
                Button(action: approve) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Ink.clay)
                }
                .buttonStyle(.plain)
                Button(action: dismiss) {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
            Text(item.text)
                .font(.system(size: 13.5))
                .foregroundStyle(Ink.ink)
                .lineSpacing(2)
            Text(item.metaLabel)
                .font(.system(size: 11))
                .foregroundStyle(Ink.ink3)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }
}

struct MemoryRecallCard: View {
    let item: MemoryRecallItem
    let sourceScanning: Bool
    let openSession: () -> Void
    let scanSource: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(item.title.isEmpty ? "Conversation" : item.title)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Ink.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text(shortRelative(item.at))
                    .font(.system(size: 11))
                    .foregroundStyle(Ink.ink3)
                Spacer(minLength: 8)
                Button(action: scanSource) {
                    Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
                .disabled(sourceScanning)
                Button(action: openSession) {
                    Image(systemName: "arrow.up.right.square")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
            Text(item.countLabel)
                .font(.system(size: 11))
                .foregroundStyle(Ink.ink3)
            ForEach(item.memories.prefix(2)) { memory in
                HStack(alignment: .top, spacing: 7) {
                    Text(memory.kindLabel.uppercased())
                        .font(.system(size: 9.5, weight: .bold))
                        .tracking(0.55)
                        .foregroundStyle(Ink.clay)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 3)
                        .background(Ink.clay.opacity(0.10), in: Capsule())
                    Text(memory.text)
                        .font(.system(size: 13))
                        .foregroundStyle(Ink.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }
}

struct MemoryRecallSummaryCard: View {
    let summary: MemoryRecallSummaryItemSet

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Top influence")
                    .font(.system(size: 12, weight: .bold))
                    .tracking(0.45)
                    .foregroundStyle(Ink.ink3)
                Spacer()
                Text("\(summary.memoryUseCount) uses")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Ink.ink3)
            }
            HStack(spacing: 7) {
                summaryMetric("Turns", summary.turnCount)
                summaryMetric("Details", summary.uniqueMemoryCount)
                if let source = summary.topSources.first {
                    Text("Source \(source.useCount)")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink2)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .background(Ink.paper, in: Capsule())
                }
            }
            ForEach(summary.topMemories.prefix(3)) { memory in
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 7) {
                        Text(memory.kindLabel.uppercased())
                            .font(.system(size: 9.5, weight: .bold))
                            .tracking(0.55)
                            .foregroundStyle(Ink.clay)
                        Text("\(memory.useCount)x")
                            .font(.system(size: 10.5, weight: .bold))
                            .foregroundStyle(Ink.ink3)
                        Text("last \(shortRelative(memory.lastUsedAt))")
                            .font(.system(size: 10.5))
                            .foregroundStyle(Ink.ink3)
                    }
                    Text(memory.text)
                        .font(.system(size: 13))
                        .foregroundStyle(Ink.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }

    private func summaryMetric(_ label: String, _ value: Int) -> some View {
        Text("\(label) \(value)")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(Ink.ink2)
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(Ink.paper, in: Capsule())
    }
}

struct MemoryActivityCard: View {
    let item: MemoryActivityItem
    let sourceScanning: Bool
    let openSession: () -> Void
    let scanSource: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: item.symbol)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(tint)
                    .frame(width: 24, height: 24)
                    .background(tint.opacity(0.11), in: Circle())
                Text(item.actionLabel)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Ink.ink)
                Text(shortRelative(item.at))
                    .font(.system(size: 11))
                    .foregroundStyle(Ink.ink3)
                Spacer(minLength: 8)
                Button(action: scanSource) {
                    Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
                .disabled(sourceScanning)
                Button(action: openSession) {
                    Image(systemName: "arrow.up.right.square")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Ink.ink3)
                }
                .buttonStyle(.plain)
            }
            Text(item.title.isEmpty ? "Conversation" : item.title)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Ink.ink2)
                .fixedSize(horizontal: false, vertical: true)
            if let text = item.text, !text.isEmpty {
                Text(text)
                    .font(.system(size: 13))
                    .foregroundStyle(Ink.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(item.detailLabel)
                .font(.system(size: 11))
                .foregroundStyle(Ink.ink3)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(13)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Ink.hair, lineWidth: 0.5))
    }

    private var tint: Color {
        switch item.action {
        case "saved": return Ink.clay
        case "suggested": return Ink.warm
        case "recalled": return Color(hex: 0x3F6F8F)
        default: return Ink.ink3
        }
    }
}
