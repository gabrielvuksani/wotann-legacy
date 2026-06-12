import Foundation
import SwiftUI

// Away Mode's chat engine (#172 R4): when the Mac is unreachable, a turn runs DIRECTLY from
// this phone against the user's own provider (Keychain-synced keys), clearly badged, with a
// LOCAL transcript - merged back only through the paired Mac import path when the link returns.
// Its only phone-native hands are EventKit Calendar/Reminders writes; Mac files, browser,
// shell, and desktop stay parked.

struct AwayMessage: Codable, Equatable, Identifiable, Sendable {
    let id: UUID
    let role: String // "user" | "assistant"
    var text: String
    let at: Date

    init(id: UUID = UUID(), role: String, text: String, at: Date = Date()) {
        self.id = id
        self.role = role
        self.text = text
        self.at = at
    }
}

/** The local away transcript: small, capped, on-device, then idempotently imported into Mac
 *  history after reconnect through the daemon's chat-import path. */
enum AwayTranscriptStore {
    private static let key = "wotann.awayTranscript"
    private static let mergedFingerprintKey = "wotann.awayTranscript.mergedFingerprint"
    private static let cap = 200

    static func load() -> [AwayMessage] {
        guard let data = UserDefaults.standard.data(forKey: key),
              let messages = try? JSONDecoder().decode([AwayMessage].self, from: data)
        else { return [] }
        return messages
    }

    static func save(_ messages: [AwayMessage]) {
        let bounded = Array(messages.suffix(cap))
        guard let data = try? JSONEncoder().encode(bounded) else { return }
        UserDefaults.standard.set(data, forKey: key)
    }

    static func clear() {
        UserDefaults.standard.removeObject(forKey: key)
        UserDefaults.standard.removeObject(forKey: mergedFingerprintKey)
    }

    static func needsMerge() -> Bool {
        guard let fingerprint = fingerprint(load()) else { return false }
        return UserDefaults.standard.string(forKey: mergedFingerprintKey) != fingerprint
    }

    static func markMerged() {
        guard let fingerprint = fingerprint(load()) else { return }
        UserDefaults.standard.set(fingerprint, forKey: mergedFingerprintKey)
    }

    static func exportJSONL(sessionId: String) -> String? {
        let rows = load().filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        guard !rows.isEmpty else { return nil }
        let formatter = ISO8601DateFormatter()
        let lines = rows.compactMap { message -> String? in
            let row: [String: Any] = [
                "sessionId": sessionId,
                "role": message.role,
                "content": message.text,
                "createdAt": formatter.string(from: message.at),
            ]
            guard let data = try? JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]) else { return nil }
            return String(data: data, encoding: .utf8)
        }
        guard !lines.isEmpty else { return nil }
        return lines.joined(separator: "\n") + "\n"
    }

    private static func fingerprint(_ messages: [AwayMessage]) -> String? {
        guard let last = messages.last else { return nil }
        return "\(messages.count)|\(last.id.uuidString)|\(last.at.timeIntervalSince1970)|\(last.text.count)"
    }
}

enum AwayChatError: LocalizedError {
    case noUsableProvider
    case http(Int, String)

    var errorDescription: String? {
        switch self {
        case .noUsableProvider:
            return "No synced provider can run from the phone yet. Connect to your Mac once with Away Mode on."
        case .http(let status, let detail):
            return "The provider answered \(status). \(detail)"
        }
    }
}

/** A minimal OpenAI-compatible streaming client - the same wire the daemon speaks, so the
 *  synced NVIDIA/OpenAI key behaves identically from the phone. Gemini keys are synced but
 *  deliberately unused here (different wire, never live-validated - honesty over reach). */
enum AwayChatClient {
    static func usableCredential() -> AwayProviderCredential? {
        let credentials = AwayCredentialsStore.load()
        let portable = credentials.filter { $0.kind == "nvidia" || $0.kind == "openai-compatible" }
        return portable.first(where: { $0.active }) ?? portable.first
    }

    static func defaultBaseUrl(for kind: String) -> String {
        kind == "nvidia" ? "https://integrate.api.nvidia.com/v1" : "https://api.openai.com/v1"
    }

    static func stream(
        credential: AwayProviderCredential,
        system: String,
        history: [AwayMessage],
        onDelta: @escaping @Sendable (String) async -> Void
    ) async throws {
        let base = (credential.baseUrl ?? defaultBaseUrl(for: credential.kind))
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: "\(base)/chat/completions") else {
            throw AwayChatError.http(0, "Bad provider URL.")
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.setValue("Bearer \(credential.apiKey)", forHTTPHeaderField: "authorization")
        let messages: [[String: String]] = [["role": "system", "content": system]]
            + history.suffix(30).map { ["role": $0.role, "content": $0.text] }
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "model": credential.model,
            "messages": messages,
            "stream": true,
        ] as [String: Any])

        let (bytes, response) = try await URLSession.shared.bytes(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            throw AwayChatError.http(status, "")
        }
        for try await line in bytes.lines {
            guard line.hasPrefix("data: ") else { continue }
            let payload = String(line.dropFirst(6))
            if payload == "[DONE]" { break }
            guard let data = payload.data(using: .utf8),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let choices = json["choices"] as? [[String: Any]],
                  let delta = choices.first?["delta"] as? [String: Any],
                  let content = delta["content"] as? String, !content.isEmpty
            else { continue }
            await onDelta(content)
        }
    }
}

/** The Away conversation surface, offered from the unreachable gate. */
struct AwayChatView: View {
    let memoryFacts: [String]
    @Environment(\.dismiss) private var dismiss
    @State private var messages = AwayTranscriptStore.load()
    @State private var draft = ""
    @State private var running = false
    @State private var errorText: String?
    @State private var parkedNote: String?
    @State private var localActionNote: String?

    private var credential: AwayProviderCredential? { AwayChatClient.usableCredential() }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 12) {
                            header
                            ForEach(messages) { message in
                                AwayBubble(message: message)
                            }
                        }
                        .padding(16)
                    }
                    .onChange(of: messages.last?.text ?? "") { _, _ in
                        if let last = messages.last { proxy.scrollTo(last.id, anchor: .bottom) }
                    }
                }
                if let errorText {
                    Text(errorText).font(.system(size: 12)).foregroundStyle(Ink.clay)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16)
                }
                if let parkedNote {
                    Text(parkedNote).font(.system(size: 12)).foregroundStyle(Ink.ink3)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16)
                }
                if let localActionNote {
                    Text(localActionNote).font(.system(size: 12)).foregroundStyle(Ink.ok)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16)
                }
                composer
            }
            .background(Ink.paper)
            .navigationTitle("Away Mode")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Your Mac is unreachable, so this chat runs directly from your iPhone on your own provider key. Mac tools stay parked, and the transcript merges back to your Mac when the link returns.")
                .font(.system(size: 12.5))
                .foregroundStyle(Ink.ink3)
            Text("Phone hands available while away: add a reminder or add a calendar event. Anything needing your Mac can be parked.")
                .font(.system(size: 12.5))
                .foregroundStyle(Ink.ink3)
            if credential == nil {
                Text(AwayChatError.noUsableProvider.localizedDescription)
                    .font(.system(size: 12.5)).foregroundStyle(Ink.clay)
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 12).fill(Ink.sunk))
    }

    private var composer: some View {
        HStack(spacing: 10) {
            TextField("Ask while away...", text: $draft, axis: .vertical)
                .textFieldStyle(.plain)
                .lineLimit(1...4)
                .padding(.horizontal, 12).padding(.vertical, 9)
                .background(RoundedRectangle(cornerRadius: 14).fill(Ink.card))
            Button {
                parkForMac()
            } label: {
                Image(systemName: "tray.and.arrow.down")
                    .font(.system(size: 15, weight: .semibold)).foregroundStyle(Ink.ink2)
            }
            .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button {
                send()
            } label: {
                Image(systemName: running ? "hourglass" : "arrow.up.circle.fill")
                    .font(.system(size: 24)).foregroundStyle(credential == nil ? Ink.ink3 : Ink.clay)
            }
            .disabled(running || credential == nil || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .padding(12)
        .background(Ink.paper)
    }

    /** Park the draft for the Mac: it rides the existing shared-intake queue and starts a real
     *  conversation automatically on the next successful connect. */
    private func parkForMac() {
        let prompt = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty else { return }
        _ = SharedIntakeStore.enqueue(SharedIntakeItem(prompt: prompt, source: "Away Mode"))
        draft = ""
        parkedNote = "Parked for your Mac - it runs automatically when the link returns."
        localActionNote = nil
    }

    private func send() {
        let prompt = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty, let credential else { return }
        draft = ""
        errorText = nil
        parkedNote = nil
        localActionNote = nil
        messages.append(AwayMessage(role: "user", text: prompt))
        var reply = AwayMessage(role: "assistant", text: "")
        messages.append(reply)
        AwayTranscriptStore.save(messages)
        running = true
        let facts = memoryFacts
        let history = messages.dropLast()
        Task {
            let buffer = AwayReplyBuffer()
            let now = ISO8601DateFormatter().string(from: Date())
            let timeZone = TimeZone.current.identifier
            let system = "You are Wotann answering from the user's iPhone in Away Mode: their Mac "
                + "(where your tools, files, browser, and full memory live) is unreachable right now. "
                + "Be direct and useful with knowledge alone; when a request needs the Mac, say so and "
                + "suggest parking it for when the link returns."
                + "\nYou have two local iPhone hands only when the user explicitly asks: create an Apple Reminders reminder, or create an Apple Calendar event. "
                + "To use one, include exactly one hidden block at the end of your answer in this form: "
                + "<wotann_phone_action>{\"kind\":\"reminder\",\"title\":\"...\",\"notes\":\"...\",\"dueAt\":\"2026-06-12T18:00:00-04:00\"}</wotann_phone_action> "
                + "or <wotann_phone_action>{\"kind\":\"calendar_event\",\"title\":\"...\",\"notes\":\"...\",\"startAt\":\"2026-06-12T18:00:00-04:00\",\"endAt\":\"2026-06-12T19:00:00-04:00\"}</wotann_phone_action>. "
                + "Use ISO-8601 local times with an offset. If the date or time is unclear, ask a question and do not emit the block. "
                + "Do not emit the block for Mac files, desktop, browser, shell, provider settings, or anything except those two iPhone actions. "
                + "Current iPhone time is \(now), timezone \(timeZone)."
                + (facts.isEmpty ? "" : "\nWhat you remember about the user:\n" + facts.map { "- \($0)" }.joined(separator: "\n"))
            do {
                try await AwayChatClient.stream(
                    credential: credential,
                    system: system,
                    history: Array(history),
                    onDelta: { delta in
                        let visible = await buffer.append(delta)
                        await MainActor.run {
                            reply.text = visible
                            if let index = messages.lastIndex(where: { $0.id == reply.id }) {
                                messages[index] = reply
                            }
                        }
                    }
                )
                let extraction = await buffer.final()
                await MainActor.run {
                    reply.text = extraction.visibleText
                    if let index = messages.lastIndex(where: { $0.id == reply.id }) {
                        messages[index] = reply
                    }
                }
                if let action = extraction.action {
                    do {
                        let result = try await AwayEventKitHands.shared.perform(action)
                        await MainActor.run {
                            messages.append(AwayMessage(role: "assistant", text: result))
                            localActionNote = result
                        }
                    } catch {
                        await MainActor.run { errorText = error.localizedDescription }
                    }
                }
            } catch {
                await MainActor.run { errorText = error.localizedDescription }
            }
            await MainActor.run {
                if let index = messages.lastIndex(where: { $0.id == reply.id }), messages[index].text.isEmpty {
                    messages.remove(at: index) // a failed turn leaves no empty bubble
                }
                AwayTranscriptStore.save(messages)
                running = false
            }
        }
    }
}

private struct AwayBubble: View {
    let message: AwayMessage

    var body: some View {
        VStack(alignment: message.role == "user" ? .trailing : .leading, spacing: 4) {
            Text(message.text)
                .font(.system(size: 15))
                .foregroundStyle(message.role == "user" ? Ink.onInk : Ink.ink)
                .padding(.horizontal, 13).padding(.vertical, 9)
                .background(
                    RoundedRectangle(cornerRadius: 14)
                        .fill(message.role == "user" ? Ink.ink : Ink.card)
                )
            Text(message.role == "user" ? "You" : "Wotann · Away")
                .font(.system(size: 10.5)).foregroundStyle(Ink.ink3)
        }
        .frame(maxWidth: .infinity, alignment: message.role == "user" ? .trailing : .leading)
        .id(message.id)
    }
}
