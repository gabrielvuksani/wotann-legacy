import SwiftUI
import PhotosUI
import UIKit

// The composer: the locked "Console" layout (Gabriel's pick). One integrated card - the field on top, then
// a single control row: add, the access shield, then on the right the model+effort in a PILL, a mic, and a
// clay send. Access and the model set the conversation on the daemon (mid-thread or before the first
// message), so the phone is never stuck on the Mac's defaults. Attach (+) carries files/photos; the mic
// writes live dictation into the same draft so voice is just another way to steer.
struct ConsoleComposer: View {
    let running: Bool
    let accessLevel: String
    let modelLabel: String
    let models: [ModelChoice]
    // Every configured provider's menu; with more than one, the picker shows provider sections and
    // a pick outside the active section pins the conversation to that provider.
    var modelGroups: [ModelGroupChoice] = []
    let modelId: String?
    let effort: String?
    let providerKind: String?
    let seedText: String
    @Binding var draft: String?
    let autoFocus: Bool
    let setAccess: (String) -> Void
    let setModel: (String, String?, String?) -> Void
    let onStop: () -> Void
    let onSend: (String, [ChatImageAttachment], [ChatFileAttachment]) -> Void
    @State private var text = ""
    @State private var images: [ChatImageAttachment] = []
    @State private var files: [ChatFileAttachment] = []
    @State private var photoItem: PhotosPickerItem?
    @State private var attachmentError: String?
    @State private var attachmentImportsInFlight = 0
    @State private var showPhotoPicker = false
    @State private var showCamera = false
    @State private var showFileImporter = false
    @State private var seeded = false
    @State private var showModelBrowser = false
    @State private var voice = VoiceDictation()
    @State private var voiceBaseText = ""
    @FocusState private var focused: Bool

    private var canSend: Bool {
        !isImportingAttachments && (!text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !images.isEmpty || !files.isEmpty)
    }

    private var isImportingAttachments: Bool { attachmentImportsInFlight > 0 }

    private var accessTint: Color {
        switch accessLevel {
        case "read": return Ink.ok
        case "full": return Ink.clay
        default: return Ink.clay
        }
    }

    private var visibleGroups: [ModelGroupChoice] {
        modelGroups.filter { !$0.models.isEmpty }
    }

    private var currentModel: ModelChoice? {
        if let modelId {
            // A pinned conversation's model may live outside the active menu - search the groups too.
            return models.first { $0.id == modelId } ?? modelGroups.flatMap(\.models).first { $0.id == modelId }
        }
        return models.first(where: { $0.isDefault }) ?? models.first
    }

    private var currentModelId: String? {
        modelId ?? currentModel?.id
    }

    private var currentEffort: String? {
        effort ?? currentModel?.efforts.first?.value
    }

    private var suggestedModels: [SuggestedModelChoice] {
        guard models.count > 12 || visibleGroups.contains(where: { $0.models.count > 12 }) else { return [] }
        var seen = Set<String>()
        var picks: [SuggestedModelChoice] = []
        func add(_ choice: ModelChoice?, provider: String?, providerLabel: String?) {
            guard let choice else { return }
            let key = "\(provider ?? "active"):\(choice.id)"
            guard seen.insert(key).inserted else { return }
            picks.append(SuggestedModelChoice(choice: choice, provider: provider, providerLabel: providerLabel))
        }

        if let currentModel {
            let group = providerKind.flatMap { provider in visibleGroups.first { $0.kind == provider } }
            add(currentModel, provider: providerKind, providerLabel: group?.label)
        }

        if visibleGroups.isEmpty {
            add(models.first(where: { $0.isDefault }), provider: nil, providerLabel: nil)
            add(models.first, provider: nil, providerLabel: nil)
        } else {
            for group in visibleGroups {
                let provider = group.active ? nil : group.kind
                let label = visibleGroups.count > 1 ? group.label : nil
                add(group.models.first(where: { $0.isDefault }), provider: provider, providerLabel: label)
                add(group.models.first, provider: provider, providerLabel: label)
            }
        }
        return Array(picks.prefix(6))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            TextField(running ? "Add a note, or steer it" : "Ask Wotann to do anything", text: $text, axis: .vertical)
                .font(.system(size: 15)).foregroundStyle(Ink.ink).lineLimit(1...6)
                .focused($focused)
                .padding(.horizontal, 4).padding(.top, 2)

            if !images.isEmpty || !files.isEmpty || attachmentError != nil || voice.error != nil || isImportingAttachments {
                attachmentStrip
            }

            HStack(spacing: 10) {
                Menu {
                    Button {
                        showFileImporter = true
                    } label: {
                        Label("Files", systemImage: "doc.text")
                    }
                    Button {
                        showPhotoPicker = true
                    } label: {
                        Label("Photo Library", systemImage: "photo")
                    }
                    Button {
                        openCamera()
                    } label: {
                        Label("Take Photo", systemImage: "camera")
                    }
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 19, weight: .medium))
                        .foregroundStyle(Ink.ink3)
                        .frame(width: 28, height: 28)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .layoutPriority(2)
                .onChange(of: photoItem) { _, item in
                    guard let item else { return }
                    Task {
                        await addPhoto(item)
                        photoItem = nil
                    }
                }
                .photosPicker(isPresented: $showPhotoPicker, selection: $photoItem, matching: .images)
                .sheet(isPresented: $showCamera) {
                    CameraAttachmentPicker { image in
                        addCameraImage(image)
                    }
                }
                .fileImporter(isPresented: $showFileImporter, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                    addFiles(result)
                }
                Menu {
                    accessItem("Ask first", "ask")
                    accessItem("Read only", "read")
                    accessItem("Full access", "full")
                    Text("Opening a new website or anything on your Mac always asks, even on Full.")
                } label: {
                    AccessShieldIcon(level: accessLevel, tint: accessTint)
                        .frame(width: 30, height: 30)
                }
                .layoutPriority(2)
                Spacer(minLength: 2)
                // The model + effort, in a pill (the locked detail). Tapping picks the model and
                // reasoning; with more than one configured provider the picker groups by provider,
                // and a pick outside the active section pins the conversation to that provider.
                modelPicker
                    .layoutPriority(1)
                voiceButton
                    .layoutPriority(2)
                ComposerRunButton(running: running, canSend: canSend, send: send, stop: onStop)
                    .layoutPriority(2)
            }
        }
        .padding(.horizontal, 14).padding(.top, 12).padding(.bottom, 10)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: 22))
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Ink.hair2, lineWidth: 0.5))
        .lift()
        .padding(.horizontal, 12).padding(.top, 8).padding(.bottom, 22)
        .background(Ink.paper)
        .onAppear(perform: seedIfNeeded)
        .onDisappear {
            voice.stop()
            let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if !clean.isEmpty { draft = text }
        }
        .onChange(of: draft) { _, value in
            guard let value else { return }
            // Steer passes "" just to focus the field; only real draft text replaces what's typed.
            if !value.isEmpty { text = value }
            draft = nil
            focused = true
        }
    }

    // A native menu reads well up to a dozen-and-some rows; a 121-model provider catalog needs
    // search. Large catalogs open the browser sheet, small ones keep the familiar quick menu.
    private var totalModelRows: Int {
        visibleGroups.isEmpty ? models.count : visibleGroups.reduce(0) { $0 + $1.models.count }
    }

    @ViewBuilder private var modelPicker: some View {
        if totalModelRows > 14 {
            Button {
                Tactile.selection()
                showModelBrowser = true
            } label: {
                pillLabel
            }
            .buttonStyle(.plain)
            .sheet(isPresented: $showModelBrowser) {
                ModelBrowserSheet(
                    groups: visibleGroups,
                    fallbackModels: models,
                    currentModelId: currentModelId,
                    currentEffort: currentEffort,
                    currentProviderKind: providerKind,
                    pick: { id, effort, provider in setModel(id, effort, provider) }
                )
            }
        } else {
            Menu {
                if !suggestedModels.isEmpty {
                    Section("Suggested") {
                        suggestedModelEntries(suggestedModels)
                    }
                }
                if visibleGroups.count > 1 {
                    ForEach(visibleGroups) { group in
                        Section(group.label) {
                            modelEntries(group.models, provider: group.active ? nil : group.kind)
                        }
                    }
                } else {
                    modelEntries(models, provider: nil)
                }
            } label: {
                pillLabel
            }
        }
    }

    private var pillLabel: some View {
        ViewThatFits(in: .horizontal) {
            modelPill(maxWidth: 124, showsText: true)
            modelPill(maxWidth: 88, showsText: true)
            modelPill(maxWidth: nil, showsText: false)
        }
    }

    @ViewBuilder private func suggestedModelEntries(_ picks: [SuggestedModelChoice]) -> some View {
        ForEach(picks) { pick in
            if pick.choice.efforts.isEmpty {
                modelItem(pick.label, pick.choice.id, nil, provider: pick.provider,
                          on: currentModelId == pick.choice.id && currentEffort == nil)
            } else {
                ForEach(pick.choice.efforts) { effort in
                    modelItem("\(pick.label) \u{00B7} \(effort.label)", pick.choice.id, effort.value,
                              provider: pick.provider,
                              on: currentModelId == pick.choice.id && currentEffort == effort.value)
                }
            }
        }
    }

    private func modelPill(maxWidth: CGFloat?, showsText: Bool) -> some View {
        HStack(spacing: 5) {
            Image(systemName: "cpu").font(.system(size: 10.5))
            if showsText {
                Text(modelLabel)
                    .font(.system(size: 12, weight: .semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.78)
                    .allowsTightening(true)
                    .frame(maxWidth: maxWidth, alignment: .leading)
            }
            Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold))
        }
        .foregroundStyle(Ink.ink2)
        .padding(.leading, 11).padding(.trailing, 10).padding(.vertical, 7)
        .background(Ink.sunk, in: Capsule())
        .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
    }

    private func seedIfNeeded() {
        guard !seeded else { return }
        seeded = true
        if text.isEmpty {
            if let draft, !draft.isEmpty {
                text = draft
            } else if !seedText.isEmpty {
                text = seedText
            }
        }
        if autoFocus {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { focused = true }
        }
    }

    private func send() {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !isImportingAttachments, !clean.isEmpty || !images.isEmpty || !files.isEmpty else { return }
        Tactile.tap(.medium)
        let outboundImages = images
        let outboundFiles = files
        let outbound: String
        if clean.isEmpty, !outboundFiles.isEmpty, outboundImages.isEmpty {
            outbound = "Please use the attached file\(outboundFiles.count == 1 ? "" : "s")."
        } else if clean.isEmpty {
            outbound = "Please look at the attached image\(outboundImages.count == 1 ? "" : "s")."
        } else {
            outbound = clean
        }
        text = ""
        images = []
        files = []
        attachmentError = nil
        draft = nil
        onSend(outbound, outboundImages, outboundFiles)
    }

    private var attachmentStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 7) {
                ForEach(images) { image in
                    HStack(spacing: 6) {
                        Image(systemName: "photo")
                            .font(.system(size: 11, weight: .semibold))
                        Text(image.label)
                            .font(.system(size: 11.5, weight: .semibold))
                            .lineLimit(1)
                        Button {
                            images.removeAll { $0.id == image.id }
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 9, weight: .bold))
                                .foregroundStyle(Ink.ink3)
                        }
                        .buttonStyle(.plain)
                    }
                    .foregroundStyle(Ink.ink2)
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
                }
                ForEach(files) { file in
                    HStack(spacing: 6) {
                        Image(systemName: "doc.text")
                            .font(.system(size: 11, weight: .semibold))
                        VStack(alignment: .leading, spacing: 1) {
                            Text(file.label)
                                .font(.system(size: 11.5, weight: .semibold))
                                .lineLimit(1)
                            Text(file.detail)
                                .font(.system(size: 9.5, weight: .medium))
                                .foregroundStyle(Ink.ink3)
                                .lineLimit(1)
                        }
                        Button {
                            files.removeAll { $0.id == file.id }
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 9, weight: .bold))
                                .foregroundStyle(Ink.ink3)
                        }
                        .buttonStyle(.plain)
                    }
                    .foregroundStyle(Ink.ink2)
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
                }
                if let attachmentError {
                    Text(attachmentError)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Ink.clay)
                        .padding(.horizontal, 10).padding(.vertical, 7)
                        .background(Ink.clayTint, in: Capsule())
                }
                if isImportingAttachments {
                    HStack(spacing: 7) {
                        ProgressView()
                            .controlSize(.mini)
                            .tint(Ink.clay)
                        Text(attachmentImportsInFlight == 1 ? "Attaching" : "Attaching \(attachmentImportsInFlight)")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(Ink.ink2)
                    }
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .background(Ink.sunk, in: Capsule())
                    .overlay(Capsule().stroke(Ink.hair2, lineWidth: 0.5))
                }
                if let voiceError = voice.error {
                    Text(voiceError)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Ink.clay)
                        .lineLimit(1)
                        .padding(.horizontal, 10).padding(.vertical, 7)
                        .background(Ink.clayTint, in: Capsule())
                }
            }
            .padding(.horizontal, 2)
        }
    }

    private var voiceButton: some View {
        Button(action: toggleVoice) {
            Image(systemName: voice.isRecording ? "stop.circle.fill" : "mic")
                .font(.system(size: voice.isRecording ? 18 : 16, weight: voice.isRecording ? .semibold : .regular))
                .foregroundStyle(voice.isRecording ? Ink.clay : Ink.ink3)
                .frame(width: 28, height: 28)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(voice.isRecording ? "Stop dictation" : "Dictate")
    }

    private func toggleVoice() {
        if voice.isRecording {
            Tactile.tap(.light)
            voice.stop()
            focused = true
            return
        }
        Tactile.selection()
        voiceBaseText = text
        Task {
            await voice.start { transcript in
                text = mergedVoiceText(transcript)
                draft = text
            }
            if voice.isRecording { focused = true }
        }
    }

    private func mergedVoiceText(_ transcript: String) -> String {
        let cleanBase = voiceBaseText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanBase.isEmpty else { return transcript }
        return "\(cleanBase) \(transcript)"
    }

    private func addFiles(_ result: Result<[URL], Error>) {
        guard case .success(let urls) = result else {
            attachmentError = "Couldn't attach files"
            return
        }
        guard !urls.isEmpty else { return }

        beginAttachmentImport()
        Task {
            let result = await Task.detached(priority: .userInitiated) {
                FileAttachmentEncoder.attachments(from: urls)
            }.value
            applyImportedAttachments(result)
            endAttachmentImport()
        }
    }

    private func addPhoto(_ item: PhotosPickerItem) async {
        guard images.count < 4 else {
            attachmentError = "Up to 4 images"
            return
        }
        beginAttachmentImport()
        defer { endAttachmentImport() }

        guard let data = try? await item.loadTransferable(type: Data.self) else {
            attachmentError = "Couldn't attach image"
            return
        }
        guard let attachment = await Task.detached(priority: .userInitiated, operation: {
            ImageAttachmentEncoder.attachment(from: data)
        }).value else {
            attachmentError = "Couldn't attach image"
            return
        }
        guard images.count < 4 else {
            attachmentError = "Up to 4 images"
            return
        }
        images.append(attachment)
        attachmentError = nil
    }

    private func openCamera() {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            attachmentError = "Camera unavailable"
            return
        }
        showCamera = true
    }

    private func addCameraImage(_ image: UIImage) {
        guard images.count < 4 else {
            attachmentError = "Up to 4 images"
            return
        }
        guard let data = image.jpegData(compressionQuality: 0.95) else {
            attachmentError = "Couldn't attach photo"
            return
        }
        beginAttachmentImport()
        Task {
            let attachment = await Task.detached(priority: .userInitiated) {
                ImageAttachmentEncoder.attachment(from: data)
            }.value
            guard let attachment else {
                attachmentError = "Couldn't attach photo"
                endAttachmentImport()
                return
            }
            if images.count >= 4 {
                attachmentError = "Up to 4 images"
            } else {
                images.append(attachment)
                attachmentError = nil
            }
            endAttachmentImport()
        }
    }

    private func beginAttachmentImport() {
        attachmentImportsInFlight += 1
        attachmentError = nil
    }

    private func endAttachmentImport() {
        attachmentImportsInFlight = max(0, attachmentImportsInFlight - 1)
    }

    private func applyImportedAttachments(_ result: AttachmentBatchResult) {
        var addedFiles: [ChatFileAttachment] = []
        var addedImages: [ChatImageAttachment] = []
        var limitHit = false

        for attachment in result.attachments {
            switch attachment {
            case .file(let file):
                if files.count + addedFiles.count >= FileAttachmentEncoder.maxFiles {
                    limitHit = true
                } else {
                    let used = files.reduce(0) { $0 + $1.text.count } + addedFiles.reduce(0) { $0 + $1.text.count }
                    let remaining = FileAttachmentEncoder.maxTotalTextChars - used
                    if remaining <= 0 {
                        limitHit = true
                    } else if file.text.count > remaining {
                        addedFiles.append(ChatFileAttachment(name: file.name, mimeType: file.mimeType, text: String(file.text.prefix(remaining))))
                        limitHit = true
                    } else {
                        addedFiles.append(file)
                    }
                }
            case .image(let image):
                if images.count + addedImages.count >= 4 {
                    limitHit = true
                } else {
                    addedImages.append(image)
                }
            }
        }

        files.append(contentsOf: addedFiles)
        images.append(contentsOf: addedImages)
        if limitHit {
            attachmentError = "Up to 6 files and 4 images"
        } else if result.skipped > 0 {
            attachmentError = "Some files couldn't be read"
        } else {
            attachmentError = nil
        }
    }

    private func accessItem(_ title: String, _ level: String) -> some View {
        Button {
            Tactile.selection()
            setAccess(level)
        } label: {
            if accessLevel == level { Label(title, systemImage: "checkmark") } else { Text(title) }
        }
    }

    // One provider's models as picker rows; provider is the kind to pin (nil = the active provider).
    @ViewBuilder private func modelEntries(_ options: [ModelChoice], provider: String?) -> some View {
        ForEach(options) { choice in
            if choice.efforts.isEmpty {
                modelItem(choice.menuLabel, choice.id, nil, provider: provider,
                          on: currentModelId == choice.id && currentEffort == nil)
            } else {
                ForEach(choice.efforts) { effort in
                    modelItem("\(choice.menuLabel) \u{00B7} \(effort.label)", choice.id, effort.value, provider: provider,
                              on: currentModelId == choice.id && currentEffort == effort.value)
                }
            }
        }
    }

    private func modelItem(_ title: String, _ id: String, _ effort: String?, provider: String?, on: Bool) -> some View {
        Button {
            Tactile.selection()
            setModel(id, effort, provider)
        } label: {
            if on { Label(title, systemImage: "checkmark") } else { Text(title) }
        }
    }
}

private struct SuggestedModelChoice: Identifiable {
    let choice: ModelChoice
    let provider: String?
    let providerLabel: String?

    var id: String { "\(provider ?? "active"):\(choice.id)" }

    var label: String {
        guard let providerLabel, !providerLabel.isEmpty else { return choice.label }
        return "\(choice.label) \u{00B7} \(providerLabel)"
    }
}

private struct AccessShieldIcon: View {
    let level: String
    let tint: Color

    var body: some View {
        ZStack {
            switch level {
            case "read":
                Image(systemName: "eye")
                    .font(.system(size: 16, weight: .medium))
            case "full":
                Image(systemName: "checkmark.shield.fill")
                    .font(.system(size: 16, weight: .medium))
            default:
                ZStack {
                    Image(systemName: "shield.fill")
                        .font(.system(size: 18, weight: .medium))
                    Text("!")
                        .font(.system(size: 9, weight: .black, design: .rounded))
                        .foregroundStyle(Ink.card)
                        .offset(y: -0.5)
                }
            }
        }
        .foregroundStyle(tint)
        .frame(width: 30, height: 30)
        .background(level == "ask" ? Ink.clayTint : Ink.sunk, in: Circle())
        .overlay(Circle().stroke(level == "ask" ? Ink.clayLine : Ink.hair2, lineWidth: 0.5))
        .accessibilityLabel(level == "read" ? "Read only" : (level == "full" ? "Full access" : "Ask first"))
    }
}
