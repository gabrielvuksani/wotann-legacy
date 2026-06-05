import Foundation

// One Server-Sent Events frame from the daemon's /events channel. It carries the raw JSON
// payload as a String so the frame stays Sendable (a [String: Any] would not be), and decodes
// it lazily on whichever thread reads `data`.
struct SSEFrame: Sendable {
    let event: String
    let payloadJSON: String

    var data: [String: Any] {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(payloadJSON.utf8)) else { return [:] }
        return obj as? [String: Any] ?? [:]
    }
}

enum DaemonError: Error {
    case http(Int)
    case rpc(String)
    case badResponse
}

// The result of chat.send. A small Sendable value (not the raw [String: Any]) so it can cross
// from the client actor back to the main actor.
struct SendResult: Sendable {
    let turnId: String?
    let accepted: Bool
    let queued: Bool
    let reason: String?
}

// The result of starting a sign-in (auth.login). `needsCli` means the sign-in helper isn't installed
// yet, so the wizard offers to install it. A small Sendable value, so it can cross actors.
struct SignInStart: Sendable {
    let started: Bool
    let needsCli: Bool
    let reason: String?
}

// One past message from a session's log, projected to what the UI renders. Sendable so it can
// cross from the client actor to the main actor (a raw decoded event dictionary could not).
struct HistoryMessage: Sendable {
    enum Role: Sendable { case user, agent }
    let role: Role
    let text: String
}

// Where to find a locally running daemon and its token. The token file is written by the
// daemon (32 bytes as 64 hex chars); a client reads the same file. Defaults match the
// daemon's own config: 127.0.0.1:7777 and <workspace>/.agent/token.
enum DaemonConfig {
    static let defaultBaseURL = URL(string: "http://127.0.0.1:7777")!

    static func loadToken(at path: String) -> String? {
        guard let raw = try? String(contentsOfFile: path, encoding: .utf8) else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let isHex = trimmed.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil
        return isHex ? trimmed : nil
    }
}

// The thin client over the daemon, mirroring src/cli/daemon-client.ts: POST /rpc for
// chat.send/chat.approve/chat.cancel, and a GET /events SSE stream for the live turn. All
// the agent's intelligence stays on the daemon; this is transport only.
actor DaemonClient {
    private let baseURL: URL
    private let token: String
    private let session: URLSession

    init(baseURL: URL = DaemonConfig.defaultBaseURL, token: String) {
        self.baseURL = baseURL
        self.token = token
        self.session = URLSession(configuration: .default)
    }

    private func rpc(_ method: String, _ params: [String: Any]) async throws -> [String: Any] {
        var req = URLRequest(url: baseURL.appendingPathComponent("rpc"))
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["method": method, "params": params])

        let (data, resp) = try await session.data(for: req)
        guard let http = resp as? HTTPURLResponse else { throw DaemonError.badResponse }
        guard (200..<300).contains(http.statusCode) else { throw DaemonError.http(http.statusCode) }
        guard let body = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw DaemonError.badResponse
        }
        if let ok = body["ok"] as? Bool, ok == false {
            let message = (body["error"] as? [String: Any])?["message"] as? String ?? "rpc \(method) failed"
            throw DaemonError.rpc(message)
        }
        return body["result"] as? [String: Any] ?? [:]
    }

    @discardableResult
    func send(sessionId: String, text: String, artifactId: String? = nil) async throws -> SendResult {
        var params: [String: Any] = ["sessionId": sessionId, "text": text]
        if let artifactId { params["artifactId"] = artifactId } // the open Canvas doc, so the turn can revise it
        let r = try await rpc("chat.send", params)
        return SendResult(
            turnId: r["turnId"] as? String,
            accepted: r["accepted"] as? Bool ?? false,
            queued: r["queued"] as? Bool ?? false,
            reason: r["reason"] as? String
        )
    }

    func approve(callId: String, approved: Bool) async throws {
        _ = try await rpc("chat.approve", ["callId": callId, "decision": approved ? "approve" : "deny"])
    }

    func cancel(sessionId: String) async throws {
        _ = try await rpc("chat.cancel", ["sessionId": sessionId])
    }

    // Whether the daemon is signed in and ready, plus which provider/model is active. The app shows
    // "sign in to start" when this is not ready, rather than failing the first turn cryptically.
    func authStatus() async throws -> AuthStatus {
        AuthStatus(json: try await rpc("auth.status", [:]))
    }

    // Start signing in with the user's existing ChatGPT plan. The daemon launches the browser OAuth
    // and returns immediately; the app then polls authStatus() until it reports ready, so a slow
    // sign-in never holds this call open. `needsCli` means the sign-in helper isn't installed yet.
    func signIn(deviceAuth: Bool = false) async throws -> SignInStart {
        var params: [String: Any] = [:]
        if deviceAuth { params["deviceAuth"] = true }
        let r = try await rpc("auth.login", params)
        return SignInStart(
            started: r["started"] as? Bool ?? false,
            needsCli: r["needsCli"] as? Bool ?? false,
            reason: r["reason"] as? String
        )
    }

    // Install the sign-in helper (after the user taps Install in the wizard - that tap is the consent).
    // Returns whether it succeeded; on failure the wizard shows manual steps.
    @discardableResult
    func installCli() async throws -> Bool {
        let r = try await rpc("auth.installCli", [:])
        return r["ok"] as? Bool ?? false
    }

    // The most recent things the agent did across sessions, for the Activity tab and Today.
    func recentActivity(limit: Int = 60) async throws -> [ActivityEntry] {
        let r = try await rpc("activity.recent", ["limit": limit])
        let raw = r["activity"] as? [[String: Any]] ?? []
        return raw.compactMap { ActivityEntry(json: $0) }
    }

    // What the agent remembers about you, most recent first, for the Memory tab.
    func listMemories(limit: Int = 300) async throws -> [Memory] {
        let r = try await rpc("memory.list", ["limit": limit])
        let raw = r["memories"] as? [[String: Any]] ?? []
        return raw.compactMap { Memory(json: $0) }
    }

    // Forget one memory by id. Returns whether it existed.
    @discardableResult
    func forgetMemory(id: String) async throws -> Bool {
        let r = try await rpc("memory.forget", ["id": id])
        return r["forgotten"] as? Bool ?? false
    }

    // Create or edit an artifact, returning it with its id. Pass a nil id to create (the Canvas does
    // this when you open a draft), or a known id to save an edit (which records a version). projectId
    // groups the artifact under a project when the conversation is in one.
    @discardableResult
    func upsertArtifact(id: String?, title: String, content: String, sessionId: String, projectId: String?) async throws -> Artifact? {
        var params: [String: Any] = ["title": title, "content": content, "sessionId": sessionId]
        if let id { params["id"] = id }
        if let projectId { params["projectId"] = projectId }
        let r = try await rpc("artifacts.upsert", params)
        guard let a = r["artifact"] as? [String: Any] else { return nil }
        return Artifact(json: a)
    }

    // Fetch one artifact in full, to open it in the Canvas.
    func getArtifact(id: String) async throws -> Artifact? {
        let r = try await rpc("artifacts.get", ["id": id])
        guard let a = r["artifact"] as? [String: Any] else { return nil }
        return Artifact(json: a)
    }

    // The artifacts library, newest first, for the artifacts page.
    func listArtifacts() async throws -> [ArtifactSummary] {
        let r = try await rpc("artifacts.list", [:])
        let raw = r["artifacts"] as? [[String: Any]] ?? []
        return raw.compactMap { ArtifactSummary(json: $0) }
    }

    // Forget an artifact. Returns whether it existed.
    @discardableResult
    func deleteArtifact(id: String) async throws -> Bool {
        let r = try await rpc("artifacts.delete", ["id": id])
        return r["deleted"] as? Bool ?? false
    }

    // Every consent request currently parked, for Today's Needs-you card.
    func pendingApprovals() async throws -> [ApprovalRequest] {
        let r = try await rpc("approvals.pending", [:])
        let raw = r["approvals"] as? [[String: Any]] ?? []
        return raw.compactMap { ApprovalRequest(json: $0) }
    }

    // Every session, newest activity first, for the Conversations list and Today.
    func listSessions() async throws -> [SessionSummary] {
        let r = try await rpc("sessions.list", [:])
        let raw = r["sessions"] as? [[String: Any]] ?? []
        return raw.compactMap { SessionSummary(json: $0) }
    }

    // The user's projects, ascending by sidebar order, for the projects-first sidebar.
    func listProjects() async throws -> [Project] {
        let r = try await rpc("projects.list", [:])
        let raw = r["projects"] as? [[String: Any]] ?? []
        return raw.compactMap { Project(json: $0) }
    }

    // Create a project. Only the name is required; the daemon assigns a palette color when omitted.
    @discardableResult
    func createProject(name: String, color: String? = nil, instructions: String? = nil,
                       folder: String? = nil, branch: String? = nil) async throws -> Project? {
        var params: [String: Any] = ["name": name]
        if let color { params["color"] = color }
        if let instructions { params["instructions"] = instructions }
        if let folder { params["folder"] = folder }
        if let branch { params["branch"] = branch }
        let r = try await rpc("projects.create", params)
        guard let p = r["project"] as? [String: Any] else { return nil }
        return Project(json: p)
    }

    // Edit a project. The editor always sends every field; a nil folder/branch clears it (un-codes the
    // project) via JSON null. Returns the updated project.
    @discardableResult
    func updateProject(id: String, name: String, color: String, instructions: String,
                       folder: String?, branch: String?) async throws -> Project? {
        let params: [String: Any] = [
            "id": id,
            "name": name,
            "color": color,
            "instructions": instructions,
            "folder": folder ?? NSNull(),
            "branch": branch ?? NSNull(),
        ]
        let r = try await rpc("projects.update", params)
        guard let p = r["project"] as? [String: Any] else { return nil }
        return Project(json: p)
    }

    // Reorder the sidebar from a sequence of project ids; returns the new full ordering.
    @discardableResult
    func reorderProjects(orderedIds: [String]) async throws -> [Project] {
        let r = try await rpc("projects.reorder", ["orderedIds": orderedIds])
        let raw = r["projects"] as? [[String: Any]] ?? []
        return raw.compactMap { Project(json: $0) }
    }

    // File a session under a project, or pass nil to clear it back to a loose chat.
    func assignSession(sessionId: String, projectId: String?) async throws {
        _ = try await rpc("session.assign", ["sessionId": sessionId, "projectId": projectId ?? NSNull()])
    }

    // Set a conversation's access level (ask / read / full).
    func setAccess(sessionId: String, level: String) async throws {
        _ = try await rpc("session.access", ["sessionId": sessionId, "level": level])
    }

    // The models the composer pill can offer, plus the id of the default one, from models.list.
    func listModels() async throws -> (models: [ModelOption], defaultId: String) {
        let r = try await rpc("models.list", [:])
        let raw = r["models"] as? [[String: Any]] ?? []
        let models = raw.compactMap { ModelOption(json: $0) }
        return (models, r["defaultModel"] as? String ?? models.first?.id ?? "")
    }

    // Set a conversation's model and (optionally) reasoning effort. The next turn reads it from the
    // session log and runs on it.
    func setModel(sessionId: String, model: String, effort: String?) async throws {
        var params: [String: Any] = ["sessionId": sessionId, "model": model]
        if let effort { params["effort"] = effort }
        _ = try await rpc("session.model", params)
    }

    // A past session's messages, projected to user/agent lines the thread can render. The raw
    // event decoding happens here, inside the actor, so only Sendable values cross out.
    func history(sessionId: String) async throws -> [HistoryMessage] {
        let r = try await rpc("session.history", ["sessionId": sessionId])
        let events = r["events"] as? [[String: Any]] ?? []
        return events.compactMap { event in
            guard let kind = event["kind"] as? String,
                  let data = event["data"] as? [String: Any],
                  let text = data["text"] as? String else { return nil }
            if kind == "user_message" { return HistoryMessage(role: .user, text: text) }
            if kind == "assistant_message" { return HistoryMessage(role: .agent, text: text) }
            return nil
        }
    }

    // Open the session's event channel and yield decoded frames until the stream ends or the
    // consuming task is cancelled. Uses a header-capable streaming fetch (URLSession.bytes),
    // not the bare EventSource API, because the channel requires an Authorization header.
    func events(sessionId: String) -> AsyncThrowingStream<SSEFrame, Error> {
        var comps = URLComponents(url: baseURL.appendingPathComponent("events"), resolvingAgainstBaseURL: false)!
        comps.queryItems = [URLQueryItem(name: "session", value: sessionId)]
        var request = URLRequest(url: comps.url!)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding") // no compression on the live stream
        return SSEStream().start(request: request)
    }
}

// A delegate-based SSE reader. URLSession.bytes(...).lines proved unreliable against the Bun
// SSE server (the stream ended immediately with no frames). A data delegate that parses chunks
// in didReceive(data:) as they arrive is the dependable pattern every production SSE client uses.
private final class SSEStream: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private var continuation: AsyncThrowingStream<SSEFrame, Error>.Continuation?
    private var buffer = Data()
    private var session: URLSession?

    func start(request: URLRequest) -> AsyncThrowingStream<SSEFrame, Error> {
        AsyncThrowingStream { continuation in
            self.continuation = continuation
            let session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
            self.session = session
            let task = session.dataTask(with: request)
            continuation.onTermination = { _ in
                task.cancel()
                session.invalidateAndCancel()
            }
            task.resume()
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            continuation?.finish(throwing: DaemonError.http(http.statusCode))
            completionHandler(.cancel)
            return
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        buffer.append(data)
        let separator = Data("\n\n".utf8)
        while let range = buffer.range(of: separator) {
            let frameData = buffer.subdata(in: buffer.startIndex..<range.lowerBound)
            buffer.removeSubrange(buffer.startIndex..<range.upperBound)
            if let frame = Self.parse(frameData) { continuation?.yield(frame) }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error, (error as NSError).code != NSURLErrorCancelled {
            continuation?.finish(throwing: error)
        } else {
            continuation?.finish()
        }
    }

    private static func parse(_ data: Data) -> SSEFrame? {
        guard let text = String(data: data, encoding: .utf8), !text.isEmpty else { return nil }
        var event = "message"
        var payload = ""
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            if line.hasPrefix("event: ") { event = String(line.dropFirst("event: ".count)) }
            else if line.hasPrefix("data: ") { payload = String(line.dropFirst("data: ".count)) }
        }
        return SSEFrame(event: event, payloadJSON: payload)
    }
}
