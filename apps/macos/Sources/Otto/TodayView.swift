import SwiftUI

// The home you open to. It greets you, surfaces the one thing that needs you, shows what
// the agent did while you were away, and where to pick up. Native craft over a faithful
// port: depth and hover, semantic type, a settling entrance, and a glass toolbar the
// content scrolls under.
struct TodayView: View {
    let onAsk: (String) -> Void
    @State private var draft = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                header
                section("Needs you") {
                    NeedsYouCard(approval: Mock.approval)
                }
                section("While you were away") {
                    VStack(spacing: 0) {
                        ForEach(Array(Mock.activity.enumerated()), id: \.element.id) { index, item in
                            ActivityRow(item: item, showDivider: index < Mock.activity.count - 1)
                        }
                    }
                }
                section("Pick up where you left off") {
                    HStack(spacing: 12) {
                        ForEach(Mock.resume) { ResumeCard(item: $0) }
                    }
                }
                AskBox(text: $draft, onSubmit: {
                    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !text.isEmpty else { return }
                    onAsk(text)
                    draft = ""
                })
                .padding(.top, 2)
            }
            .padding(.horizontal, 40)
            .padding(.top, 28)
            .padding(.bottom, 40)
            .frame(maxWidth: 800, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(Theme.paper)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Good evening, Gabriel")
                .font(.largeTitle.weight(.semibold))
                .foregroundStyle(Theme.ink)
            Text("Here is what I took care of. One thing needs you.")
                .font(.title3)
                .foregroundStyle(Theme.ink2)
        }
    }

    private func section<Content: View>(
        _ title: String,
        @ViewBuilder _ content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel(title)
            content()
        }
    }
}

private struct NeedsYouCard: View {
    let approval: Approval
    @State private var hover = false

    var body: some View {
        HStack(spacing: 14) {
            ZStack {
                RoundedRectangle(cornerRadius: 9).fill(Theme.accentSoft)
                Image(systemName: "shield.lefthalf.filled")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.accent)
            }
            .frame(width: 36, height: 36)

            VStack(alignment: .leading, spacing: 3) {
                Text(approval.title)
                    .font(.headline)
                    .foregroundStyle(Theme.ink)
                Text(approval.detail)
                    .font(.subheadline)
                    .foregroundStyle(Theme.ink2)
            }

            Spacer(minLength: 12)

            HStack(spacing: 8) {
                Button("Preview") {}.buttonStyle(OutlineButtonStyle())
                Button("Approve") {}.buttonStyle(InkButtonStyle())
            }
        }
        .padding(18)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Radius.card)
                .strokeBorder(Theme.accent.opacity(0.45), lineWidth: 1)
        )
        .shadow(color: .black.opacity(hover ? 0.10 : 0.06), radius: hover ? 18 : 13, y: hover ? 8 : 6)
        .shadow(color: .black.opacity(0.04), radius: 2, y: 1)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
    }
}

private struct ActivityRow: View {
    let item: ActivityItem
    let showDivider: Bool
    @State private var hover = false

    var body: some View {
        HStack(spacing: 13) {
            ZStack {
                if item.done {
                    Circle().fill(Theme.ok)
                    Image(systemName: "checkmark")
                        .font(.system(size: 8, weight: .bold))
                        .foregroundStyle(.white)
                } else {
                    Circle().strokeBorder(Theme.hair2, lineWidth: 1.5)
                }
            }
            .frame(width: 16, height: 16)

            Text(item.title)
                .font(.subheadline)
                .foregroundStyle(Theme.ink)
            Text(verbatim: "·")
                .foregroundStyle(Theme.ink3)
            Text(item.note)
                .font(.subheadline)
                .foregroundStyle(Theme.ink3)

            Spacer(minLength: 12)

            Text(item.when)
                .font(.caption)
                .foregroundStyle(Theme.ink3)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 11)
        .background(
            RoundedRectangle(cornerRadius: 8)
                .fill(hover ? Theme.ink.opacity(0.035) : Color.clear)
        )
        .overlay(alignment: .bottom) {
            if showDivider {
                Rectangle().fill(Theme.hair).frame(height: 0.5).padding(.horizontal, 10)
            }
        }
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.14)) { hover = isOn }
        }
    }
}

private struct ResumeCard: View {
    let item: ResumeItem
    @State private var hover = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(item.title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.ink)
            Text(item.subtitle)
                .font(.caption)
                .foregroundStyle(Theme.ink3)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.hair, lineWidth: 0.5)
        )
        .shadow(color: .black.opacity(hover ? 0.09 : 0.04), radius: hover ? 12 : 5, y: hover ? 6 : 2)
        .offset(y: hover ? -1 : 0)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
    }
}

private struct AskBox: View {
    @Binding var text: String
    let onSubmit: () -> Void
    @State private var hover = false
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 10) {
            TextField("Ask Wotann to do something", text: $text)
                .textFieldStyle(.plain)
                .font(.body)
                .foregroundStyle(Theme.ink)
                .focused($focused)
                .onSubmit(onSubmit)
            Button(action: onSubmit) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8).fill(Theme.ink)
                    Image(systemName: "arrow.up")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.white)
                }
                .frame(width: 27, height: 27)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 15)
        .padding(.vertical, 13)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(focused ? Theme.accent.opacity(0.5) : (hover ? Theme.ink.opacity(0.28) : Theme.hair2), lineWidth: focused ? 1 : 0.5)
        )
        .shadow(color: .black.opacity(hover ? 0.07 : 0.03), radius: hover ? 10 : 5, y: hover ? 4 : 2)
        .onHover { isOn in
            withAnimation(.easeOut(duration: 0.18)) { hover = isOn }
        }
    }
}
