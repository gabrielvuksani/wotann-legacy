import Foundation

extension AppModel {
    func previewChatImport(path: String) {
        let clean = path.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, !chatImportBusy else { return }
        connectIfNeeded()
        guard let client else { return }
        chatImportPath = clean
        chatImportPreview = nil
        chatImportStatus = nil
        chatImportBusy = true
        Task { [weak self] in
            guard let self else { return }
            defer { self.chatImportBusy = false }
            do {
                guard let preview = try await client.previewChatImport(path: clean) else {
                    self.chatImportStatus = "Could not read that file"
                    return
                }
                self.chatImportPreview = preview
                self.chatImportStatus = preview.messageCount == 0 ? "No messages found" : "Ready to import"
            } catch {
                self.chatImportStatus = "Could not preview import"
            }
        }
    }

    func runChatImport() {
        guard let path = chatImportPath, chatImportPreview?.messageCount ?? 0 > 0, !chatImportBusy else { return }
        connectIfNeeded()
        guard let client else { return }
        chatImportBusy = true
        chatImportStatus = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.chatImportBusy = false }
            do {
                guard let result = try await client.runChatImport(path: path) else {
                    self.chatImportStatus = "Could not import"
                    return
                }
                self.chatImportPreview = result.preview
                self.chatImportStatus = result.statusTitle
                self.refreshSessions()
                if result.preview.messageCount > 0 {
                    self.openSession(id: result.preview.sessionId)
                }
            } catch {
                self.chatImportStatus = "Could not import"
            }
        }
    }

    func previewChatImportDirectory(path: String) {
        let clean = path.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, !chatImportDirectoryBusy else { return }
        connectIfNeeded()
        guard let client else { return }
        chatImportDirectoryPath = clean
        chatImportDirectoryPreview = nil
        chatImportDirectoryStatus = nil
        chatImportDirectoryBusy = true
        Task { [weak self] in
            guard let self else { return }
            defer { self.chatImportDirectoryBusy = false }
            do {
                guard let preview = try await client.previewChatImportDirectory(path: clean) else {
                    self.chatImportDirectoryStatus = "Could not read that folder"
                    return
                }
                self.chatImportDirectoryPreview = preview
                self.chatImportDirectoryStatus = preview.importableCount == 0 ? "No importable chats" : "Ready to import"
            } catch {
                self.chatImportDirectoryStatus = "Could not preview folder"
            }
        }
    }

    func runChatImportDirectory() {
        guard let path = chatImportDirectoryPath, chatImportDirectoryPreview?.importableCount ?? 0 > 0, !chatImportDirectoryBusy else { return }
        connectIfNeeded()
        guard let client else { return }
        chatImportDirectoryBusy = true
        chatImportDirectoryStatus = nil
        Task { [weak self] in
            guard let self else { return }
            defer { self.chatImportDirectoryBusy = false }
            do {
                guard let result = try await client.runChatImportDirectory(path: path) else {
                    self.chatImportDirectoryStatus = "Could not import folder"
                    return
                }
                self.chatImportDirectoryPreview = result.preview
                self.chatImportDirectoryStatus = result.statusTitle
                self.refreshSessions()
                if let first = result.results.first(where: { $0.imported || $0.skippedReason == "already_imported" }) {
                    self.openSession(id: first.preview.sessionId)
                }
            } catch {
                self.chatImportDirectoryStatus = "Could not import folder"
            }
        }
    }
}
