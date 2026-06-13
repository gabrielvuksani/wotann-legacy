import SwiftUI

struct MacPermissionRepairRow: View {
    let symbol: String
    let title: String
    let note: String
    let ready: Bool
    let requesting: Bool
    let ask: () -> Void
    let openSettings: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 8)
                    .fill(ready ? Theme.accentSoft : Theme.surface2)
                Image(systemName: ready ? "checkmark" : symbol)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(ready ? Theme.ok : Theme.ink2)
            }
            .frame(width: 32, height: 32)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 7) {
                    Text(title)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                    Text(statusTitle.uppercased())
                        .font(.system(size: 9.5, weight: .bold))
                        .foregroundStyle(ready ? Theme.ok : Theme.ink3)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(ready ? Theme.accentSoft : Theme.surface2, in: Capsule())
                }
                Text(note)
                    .font(.system(size: 12.2))
                    .foregroundStyle(Theme.ink2)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            if !ready {
                Button(action: ask) {
                    Label(requesting ? "Waiting" : "Ask", systemImage: requesting ? "clock" : "arrow.up.right")
                }
                .buttonStyle(OutlineButtonStyle())
                .disabled(requesting)
            }
            Button(action: openSettings) {
                Image(systemName: "gearshape")
                    .frame(width: 30)
            }
            .buttonStyle(OutlineButtonStyle())
            .help("Open System Settings")
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private var statusTitle: String {
        if ready { return "Allowed" }
        if requesting { return "Waiting" }
        return "Needed"
    }
}

struct BrowserAccessNote: View {
    let symbol: String
    let title: String
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 13))
                .foregroundStyle(Theme.ink2)
                .frame(width: 18)
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Theme.ink2)
                Text(text)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
    }
}

struct BrowserHostRow: View {
    let host: String
    let remove: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            Image(systemName: "globe")
                .font(.system(size: 13))
                .foregroundStyle(Theme.ink2)
                .frame(width: 18)
            Text(host)
                .font(.system(size: 12.5, weight: .medium, design: .monospaced))
                .foregroundStyle(Theme.ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button(role: .destructive, action: remove) {
                Image(systemName: "trash")
                    .frame(width: 30)
            }
            .buttonStyle(OutlineButtonStyle())
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

struct ApiKeySheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var provider: String
    @Binding var apiKey: String
    @Binding var model: String
    @Binding var baseUrl: String
    let onSave: () -> Void

    private static let providers: [(value: String, title: String)] = [
        ("openai-compatible", "OpenAI"),
        ("gemini", "Google"),
        ("nvidia", "NVIDIA"),
        ("lmstudio", "LM Studio"),
        ("ollama", "Ollama"),
    ]

    private var isLocal: Bool { provider == "lmstudio" || provider == "ollama" }

    private var canSave: Bool {
        isLocal || apiKey.trimmingCharacters(in: .whitespacesAndNewlines).count >= 8
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(isLocal ? "Use a local model" : "Use an API key")
                    .font(Theme.display(18, .bold))
                    .foregroundStyle(Theme.ink)
                Spacer()
                Button("Cancel") { dismiss() }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.ink3)
            }
            Picker("Provider", selection: $provider) {
                ForEach(Self.providers, id: \.value) { choice in
                    Text(choice.title).tag(choice.value)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            if !isLocal {
                SecureField("API key", text: $apiKey)
                    .textFieldStyle(.roundedBorder)
            }
            TextField(isLocal ? "Model (optional - the server's first model otherwise)" : "Model (optional - the provider's default otherwise)", text: $model)
                .textFieldStyle(.roundedBorder)
            TextField(isLocal ? "Base URL (optional - for a non-default port)" : "Base URL (optional - for gateways and local servers)", text: $baseUrl)
                .textFieldStyle(.roundedBorder)
            Text(isLocal
                ? "Runs entirely on this Mac through \(provider == "lmstudio" ? "LM Studio" : "Ollama") - keep it open with a model loaded. Nothing leaves your computer."
                : "The key is stored only on this Mac (owner-only file) and used directly against the provider. Switch back anytime with \"Use my plan instead\".")
                .font(.caption)
                .foregroundStyle(Theme.ink3)
                .fixedSize(horizontal: false, vertical: true)
            HStack {
                Spacer()
                Button(isLocal ? "Use this server" : "Use this key") {
                    onSave()
                    dismiss()
                }
                .buttonStyle(InkButtonStyle())
                .disabled(!canSave)
            }
        }
        .padding(18)
        .frame(width: 430)
        .background(Theme.paper)
    }
}

struct McpAddServerSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var name: String
    @Binding var command: String
    @Binding var url: String
    @Binding var args: String
    @Binding var env: String
    let onSave: (_ checkAfterInstall: Bool) -> Void

    private var canSave: Bool {
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasCommand = !command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasUrl = !url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return !cleanName.isEmpty && hasCommand != hasUrl
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Add MCP Server")
                    .font(Theme.display(18, .bold))
                    .foregroundStyle(Theme.ink)
                Spacer()
                Button("Cancel") { dismiss() }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.ink3)
            }
            TextField("Name, e.g. linear", text: $name)
                .textFieldStyle(.roundedBorder)
            TextField("Command, e.g. npx", text: $command)
                .textFieldStyle(.roundedBorder)
            TextField("URL, e.g. https://example.com/mcp", text: $url)
                .textFieldStyle(.roundedBorder)
            TextEditor(text: $args)
                .font(.system(size: 12, design: .monospaced))
                .frame(minHeight: 58)
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.hair, lineWidth: 0.5))
            Text("Args can be one per line, or one shell-style line with quotes.")
                .font(.caption)
                .foregroundStyle(Theme.ink3)
                .fixedSize(horizontal: false, vertical: true)
            TextEditor(text: $env)
                .font(.system(size: 12, design: .monospaced))
                .frame(minHeight: 74)
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.hair, lineWidth: 0.5))
            Text("Env lines are KEY=value. Wotann writes only its own MCP config, redacts env values in review, then you can check tools before using it.")
                .font(.caption)
                .foregroundStyle(Theme.ink3)
                .fixedSize(horizontal: false, vertical: true)
            HStack {
                Spacer()
                Button("Add server") {
                    onSave(false)
                    dismiss()
                }
                .buttonStyle(OutlineButtonStyle())
                .disabled(!canSave)
                Button("Add & Check") {
                    onSave(true)
                    dismiss()
                }
                .buttonStyle(InkButtonStyle())
                .disabled(!canSave)
            }
        }
        .padding(18)
        .frame(width: 430)
        .background(Theme.paper)
    }
}

struct McpServerRow: View {
    let server: McpServerInfo
    let probe: McpServerProbe?
    let status: String?
    let checking: Bool
    let onProbe: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: server.disabled ? "pause.circle" : "puzzlepiece.extension")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(server.disabled ? Theme.ink3 : Theme.ink2)
                .frame(width: 18)
            VStack(alignment: .leading, spacing: 5) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(server.name)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(server.statusTitle.uppercased())
                        .font(.system(size: 9.5, weight: .bold))
                        .foregroundStyle(server.disabled ? Theme.ink3 : Theme.ink2)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(Theme.surface, in: Capsule())
                }
                Text(server.targetTitle)
                    .font(.system(size: 12.2, weight: .medium, design: .monospaced))
                    .foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Text(server.sourceTitle)
                    .font(.caption)
                    .foregroundStyle(Theme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                Text(server.riskTitle)
                    .font(.caption)
                    .foregroundStyle(server.riskLevel == "high" ? Theme.danger : Theme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                McpReviewBadges(server: server)
                if !server.envKeys.isEmpty {
                    Text("\(server.envKeys.joined(separator: ", ")) values redacted")
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 8) {
                    Button {
                        onProbe()
                    } label: {
                        Label(checking ? "Checking" : "Check tools", systemImage: checking ? "hourglass" : "checkmark.seal")
                    }
                    .buttonStyle(InkButtonStyle())
                    .disabled(checking || server.disabled || server.transport == "unknown")
                    if let status {
                        Text(status)
                            .font(.caption)
                            .foregroundStyle(status.hasPrefix("Could") ? Theme.danger : Theme.ink3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                if let probe {
                    Text(probe.boundary)
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

struct McpReviewBadges: View {
    let server: McpServerInfo

    private var badges: [String] {
        var values = [server.transport.uppercased(), server.sourceLabel]
        values.append(contentsOf: server.riskReasons.prefix(4))
        if !server.envKeys.isEmpty { values.append("Env redacted") }
        return values
    }

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 92), spacing: 6, alignment: .leading)], alignment: .leading, spacing: 6) {
            ForEach(badges, id: \.self) { badge in
                Text(badge)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(server.riskLevel == "high" ? Theme.danger : Theme.ink3)
                    .lineLimit(1)
                    .minimumScaleFactor(0.78)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 4)
                    .background(Theme.surface, in: Capsule())
                    .overlay(Capsule().strokeBorder(Theme.hair, lineWidth: 0.5))
            }
        }
        .padding(.top, 2)
    }
}

struct ChatImportPreviewRow: View {
    let preview: ChatImportPreview

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 8)
                    .fill(preview.messageCount > 0 ? Theme.accentSoft : Theme.surface2)
                Image(systemName: preview.messageCount > 0 ? "bubble.left.and.bubble.right" : "exclamationmark.triangle")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(preview.messageCount > 0 ? Theme.accent : Theme.ink3)
            }
            .frame(width: 34, height: 34)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 8) {
                    Text(preview.sourceTitle)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                    Text(preview.detailTitle.uppercased())
                        .font(.system(size: 9.5, weight: .bold))
                        .foregroundStyle(Theme.ink3)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(Theme.surface, in: Capsule())
                }
                Text(preview.firstPromptPreview)
                    .font(.system(size: 12.3))
                    .foregroundStyle(Theme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                if !footer.isEmpty {
                    Text(footer)
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private var footer: String {
        var parts: [String] = [preview.countTitle]
        if let originalId = preview.originalId, !originalId.isEmpty {
            parts.append("source \(String(originalId.prefix(10)))")
        }
        if let last = preview.lastActivity {
            let rel = shortRelative(last)
            if !rel.isEmpty { parts.append(rel) }
        }
        return parts.joined(separator: " \u{00B7} ")
    }
}

struct ChatImportDirectoryPreviewRow: View {
    let preview: ChatImportDirectoryPreview

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(preview.importableCount > 0 ? Theme.accentSoft : Theme.surface2)
                    Image(systemName: preview.importableCount > 0 ? "folder.badge.gearshape" : "exclamationmark.triangle")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(preview.importableCount > 0 ? Theme.accent : Theme.ink3)
                }
                .frame(width: 34, height: 34)
                VStack(alignment: .leading, spacing: 5) {
                    Text(preview.statusTitle)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.ink)
                    Text(preview.detailTitle)
                        .font(.caption)
                        .foregroundStyle(Theme.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            ForEach(Array(preview.previews.prefix(3).enumerated()), id: \.element.sessionId) { _, item in
                HStack(spacing: 8) {
                    Image(systemName: item.messageCount > 0 ? "bubble.left.and.bubble.right" : "circle.slash")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(item.messageCount > 0 ? Theme.accent : Theme.ink3)
                        .frame(width: 18)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.firstPromptPreview)
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(Theme.ink2)
                            .lineLimit(2)
                        Text(item.detailTitle)
                            .font(.system(size: 10.5))
                            .foregroundStyle(Theme.ink3)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
        .padding(10)
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}

struct SettingTitle: View {
    let symbol: String
    let title: String
    let value: String

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(Theme.ink2).frame(width: 18)
            Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Theme.ink2)
            Spacer()
            Text(value).font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.ink)
        }
    }
}

struct ModeButton: View {
    let title: String
    let active: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(active ? Theme.onInk : Theme.ink2)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
                .background(active ? Theme.ink : Theme.surface2, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
                .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.hair, lineWidth: 0.5))
        }
        .buttonStyle(.plain)
    }
}

struct ReviewCard: View {
    let symbol: String
    let title: String
    let text: String
    let foot: String
    var actionTitle: String?
    var action: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8).fill(Theme.accentSoft)
                    Image(systemName: symbol).font(.system(size: 14)).foregroundStyle(Theme.accent)
                }
                .frame(width: 38, height: 38)
                VStack(alignment: .leading, spacing: 5) {
                    Text(title)
                        .font(.system(size: 14.5, weight: .semibold)).foregroundStyle(Theme.ink)
                    Text(text)
                        .font(.system(size: 12.5)).foregroundStyle(Theme.ink2)
                        .lineLimit(4).fixedSize(horizontal: false, vertical: true)
                    if !foot.isEmpty {
                        Text(foot).font(.caption).foregroundStyle(Theme.ink3)
                    }
                }
                Spacer(minLength: 0)
            }
            if let actionTitle, let action {
                Button(action: action) {
                    Label(actionTitle, systemImage: "arrow.uturn.backward")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(OutlineButtonStyle())
            }
        }
        .settingsCard()
    }
}

extension View {
    func settingsCard() -> some View {
        self
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.Radius.card))
            .overlay(RoundedRectangle(cornerRadius: Theme.Radius.card).strokeBorder(Theme.hair, lineWidth: 0.5))
    }
}
