import SwiftUI

struct MemoryOverviewCard: View {
    let symbol: String
    let title: String
    let value: String
    let tint: Color

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 25, height: 25)
                .background(tint.opacity(0.11), in: Circle())
            VStack(alignment: .leading, spacing: 1) {
                Text(value)
                    .font(Theme.display(18, .bold))
                    .foregroundStyle(Theme.ink)
                Text(title.uppercased())
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(0.4)
                    .foregroundStyle(Theme.ink3)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

struct MemoryRecallSummaryCard: View {
    let summary: MemoryRecallSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                SectionLabel("Top influence")
                Spacer()
                Text("\(summary.memoryUseCount) uses")
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
            }
            HStack(spacing: 7) {
                metric("Turns", summary.turnCount)
                metric("Details", summary.uniqueMemoryCount)
                if let source = summary.topSources.first {
                    metric("Top source", source.useCount)
                }
            }
            ForEach(summary.topMemories.prefix(3)) { memory in
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 8) {
                        KindChip(kind: memory.kind)
                        Text("\(memory.useCount)x")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Theme.ink3)
                        Text("last \(shortRelative(memory.lastUsedAt))")
                            .font(.caption)
                            .foregroundStyle(Theme.ink3)
                    }
                    Text(memory.text)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(14)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private func metric(_ label: String, _ value: Int) -> some View {
        Text("\(label) \(value)")
            .font(.caption.weight(.semibold))
            .foregroundStyle(Theme.ink2)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(Theme.paper, in: Capsule())
            .overlay(Capsule().strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

struct MemoryRecallRow: View {
    let recall: MemoryRecall
    let sourceScanning: Bool
    let openSession: () -> Void
    let scanSource: () -> Void
    @State private var hover = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "bookmark")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.accent)
                .frame(width: 25, height: 25)
                .background(Theme.accent.opacity(0.11), in: Circle())
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(recall.title.isEmpty ? "Conversation" : recall.title)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(shortRelative(recall.at))
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                }
                Text(recall.countLabel)
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
                ForEach(recall.memories.prefix(2)) { memory in
                    HStack(alignment: .top, spacing: 7) {
                        KindChip(kind: memory.kind)
                        Text(memory.text)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            Spacer(minLength: 8)
            Button(action: scanSource) {
                Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.ink3)
            }
            .buttonStyle(.plain)
            .disabled(sourceScanning)
            .opacity(hover || sourceScanning ? 1 : 0.8)
            .help("Scan source for memories")
            Button(action: openSession) {
                Image(systemName: "arrow.up.right.square")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.ink3)
            }
            .buttonStyle(.plain)
            .opacity(hover ? 1 : 0.8)
            .help("Open conversation")
        }
        .padding(14)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(hover ? Theme.hair2 : Theme.hair, lineWidth: 0.5))
        .onHover { isOn in withAnimation(.easeOut(duration: 0.15)) { hover = isOn } }
    }
}

struct MemoryActivityRow: View {
    let item: MemoryActivity
    let sourceScanning: Bool
    let openSession: () -> Void
    let scanSource: () -> Void
    @State private var hover = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: item.symbol)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 25, height: 25)
                .background(tint.opacity(0.11), in: Circle())
            VStack(alignment: .leading, spacing: 7) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(item.actionLabel)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.ink)
                    Text(item.title.isEmpty ? "Conversation" : item.title)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(shortRelative(item.at))
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                }
                if let text = item.text, !text.isEmpty {
                    Text(text)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
                Text(item.detailLabel)
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            Button(action: scanSource) {
                Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.ink3)
            }
            .buttonStyle(.plain)
            .disabled(sourceScanning)
            .opacity(hover || sourceScanning ? 1 : 0.8)
            .help("Scan source for memories")
            Button(action: openSession) {
                Image(systemName: "arrow.up.right.square")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.ink3)
            }
            .buttonStyle(.plain)
            .opacity(hover ? 1 : 0.8)
            .help("Open conversation")
        }
        .padding(14)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(hover ? Theme.hair2 : Theme.hair, lineWidth: 0.5))
        .onHover { isOn in withAnimation(.easeOut(duration: 0.15)) { hover = isOn } }
    }

    private var tint: Color {
        switch item.action {
        case "saved": return Theme.accent
        case "suggested": return Color(hex: 0xA46A2A)
        case "recalled": return Color(hex: 0x3F6F8F)
        default: return Theme.ink2
        }
    }
}

struct MemoryRow: View {
    let memory: Memory
    let onOpenSource: (() -> Void)?
    let onScanSource: (() -> Void)?
    let sourceScanning: Bool
    let onEdit: () -> Void
    let onForget: () -> Void
    let onForgetSource: (() -> Void)?
    @State private var hover = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 7) {
                Text(memory.text)
                    .font(.system(size: 14)).foregroundStyle(Theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                HStack(spacing: 8) {
                    KindChip(kind: memory.kind)
                    Text("\(shortRelative(memory.createdAt)) · \(memory.sourceLabel)")
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 8)
            HStack(spacing: 8) {
                if let onOpenSource {
                    Button(action: onOpenSource) {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .opacity(hover ? 1 : 0)
                    .help("Open source conversation")
                }
                if let onScanSource {
                    Button(action: onScanSource) {
                        Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .disabled(sourceScanning)
                    .opacity(hover || sourceScanning ? 1 : 0)
                    .help("Scan source for memories")
                }
                if let onForgetSource {
                    Button(action: onForgetSource) {
                        Image(systemName: "rectangle.stack")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .opacity(hover ? 1 : 0)
                    .help("Forget everything from this source")
                }
                Button(action: onEdit) {
                    Image(systemName: "pencil").font(.system(size: 12)).foregroundStyle(Theme.ink3)
                }
                .buttonStyle(.plain)
                .opacity(hover ? 1 : 0)
                .help("Correct memory")
                Button(action: onForget) {
                    Image(systemName: "trash").font(.system(size: 12)).foregroundStyle(Theme.ink3)
                }
                .buttonStyle(.plain)
                .opacity(hover ? 1 : 0)
                .help("Forget this")
            }
        }
        .padding(15)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(hover ? Theme.hair2 : Theme.hair, lineWidth: 0.5))
        .onHover { isOn in withAnimation(.easeOut(duration: 0.15)) { hover = isOn } }
    }
}

struct SuggestedMemoryRow: View {
    let memory: Memory
    let onOpenSource: (() -> Void)?
    let onScanSource: (() -> Void)?
    let sourceScanning: Bool
    let onApprove: () -> Void
    let onDismiss: () -> Void
    @State private var hover = false

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 7) {
                Text(memory.text)
                    .font(.system(size: 14)).foregroundStyle(Theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                HStack(spacing: 8) {
                    KindChip(kind: memory.kind)
                    Text("\(shortRelative(memory.createdAt)) · \(memory.sourceLabel)")
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 8)
            HStack(spacing: 9) {
                if let onOpenSource {
                    Button(action: onOpenSource) {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .help("Open source conversation")
                }
                if let onScanSource {
                    Button(action: onScanSource) {
                        Image(systemName: sourceScanning ? "hourglass" : "arrow.clockwise")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Theme.ink3)
                    }
                    .buttonStyle(.plain)
                    .disabled(sourceScanning)
                    .help("Scan source for memories")
                }
                Button(action: onApprove) {
                    Image(systemName: "checkmark")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Theme.accent)
                }
                .buttonStyle(.plain)
                .help("Save memory")
                Button(action: onDismiss) {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.ink3)
                }
                .buttonStyle(.plain)
                .help("Dismiss")
            }
        }
        .padding(15)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(hover ? Theme.hair2 : Theme.hair, lineWidth: 0.5))
        .onHover { isOn in withAnimation(.easeOut(duration: 0.15)) { hover = isOn } }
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
    let onSave: () -> Void

    private var canSave: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(title)
                .font(Theme.display(21, .bold))
                .foregroundStyle(Theme.ink)
            Picker("Type", selection: $kind) {
                ForEach(editableMemoryKinds) { option in
                    Text(option.label).tag(option.value)
                }
            }
            .pickerStyle(.segmented)
            TextEditor(text: $text)
                .font(.system(size: 14))
                .foregroundStyle(Theme.ink)
                .frame(minHeight: 110)
                .padding(8)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.hair, lineWidth: 0.5))
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.ink2)
                Button("Save") {
                    onSave()
                    dismiss()
                }
                .disabled(!canSave)
                .buttonStyle(.borderedProminent)
                .tint(Theme.accent)
            }
        }
        .padding(20)
        .frame(width: 480)
        .background(Theme.paper)
    }
}

private struct KindChip: View {
    let kind: String

    var body: some View {
        Text(label.uppercased())
            .font(.system(size: 9.5, weight: .semibold)).tracking(0.4)
            .foregroundStyle(color)
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(color.opacity(0.12), in: Capsule())
    }

    private var label: String {
        switch kind {
        case "profile": return "About you"
        case "preference": return "Preference"
        case "episode": return "Moment"
        default: return "Fact"
        }
    }

    private var color: Color {
        switch kind {
        case "profile", "preference": return Theme.accent
        case "episode": return Theme.ink2
        default: return Color(hex: 0x3F6F8F)
        }
    }
}
