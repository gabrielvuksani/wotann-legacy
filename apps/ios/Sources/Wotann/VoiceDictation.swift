import AVFAudio
import Foundation
import Observation
import Speech

enum VoicePermissionState: Sendable {
    case allowed
    case needed
    case off
    case restricted
    case unknown

    var ready: Bool { self == .allowed }
    var needsPrompt: Bool { self == .needed }

    var status: String {
        switch self {
        case .allowed: return "Allowed"
        case .needed: return "Needed"
        case .off: return "Off"
        case .restricted: return "Restricted"
        case .unknown: return "Unknown"
        }
    }
}

struct VoicePermissionSummary: Sendable {
    let microphone: VoicePermissionState
    let speech: VoicePermissionState

    static var current: VoicePermissionSummary {
        VoicePermissionSummary(
            microphone: microphoneState(AVAudioApplication.shared.recordPermission),
            speech: speechState(SFSpeechRecognizer.authorizationStatus())
        )
    }

    var ready: Bool { microphone.ready && speech.ready }
    var needsPrompt: Bool { microphone.needsPrompt || speech.needsPrompt }

    var status: String {
        if ready { return "Allowed" }
        if microphone.needsPrompt || speech.needsPrompt { return "Needed" }
        if microphone == .off || speech == .off { return "Off" }
        if microphone == .restricted || speech == .restricted { return "Restricted" }
        return "Unknown"
    }

    @discardableResult
    static func requestAll() async -> VoicePermissionSummary {
        if AVAudioApplication.shared.recordPermission == .undetermined {
            _ = await AVAudioApplication.requestRecordPermission()
        }
        if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
            _ = await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { status in
                    continuation.resume(returning: status)
                }
            }
        }
        return .current
    }

    private static func microphoneState(_ permission: AVAudioApplication.recordPermission) -> VoicePermissionState {
        switch permission {
        case .granted: return .allowed
        case .undetermined: return .needed
        case .denied: return .off
        @unknown default: return .unknown
        }
    }

    private static func speechState(_ status: SFSpeechRecognizerAuthorizationStatus) -> VoicePermissionState {
        switch status {
        case .authorized: return .allowed
        case .notDetermined: return .needed
        case .denied: return .off
        case .restricted: return .restricted
        @unknown default: return .unknown
        }
    }
}

@MainActor
@Observable
final class VoiceDictation {
    var isRecording = false
    var transcript = ""
    var error: String?
    var permissions = VoicePermissionSummary.current

    private let audioEngine = AVAudioEngine()
    private let recognizer = SFSpeechRecognizer(locale: Locale.current)
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private var tapInstalled = false

    func start(onTranscript: @escaping @MainActor (String) -> Void) async {
        guard !isRecording else { return }
        error = nil
        transcript = ""

        permissions = await VoicePermissionSummary.requestAll()
        guard permissions.ready else {
            error = "Voice needs Microphone and Speech in Settings."
            return
        }
        guard let recognizer, recognizer.isAvailable else {
            error = "Dictation is not available right now."
            return
        }

        do {
            try prepareAudioSession()
            let request = SFSpeechAudioBufferRecognitionRequest()
            request.shouldReportPartialResults = true
            recognitionRequest = request

            let input = audioEngine.inputNode
            let format = input.outputFormat(forBus: 0)
            input.removeTap(onBus: 0)
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
                request.append(buffer)
            }
            tapInstalled = true

            audioEngine.prepare()
            try audioEngine.start()
            isRecording = true

            recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, failure in
                let text = result?.bestTranscription.formattedString
                let done = result?.isFinal == true
                let failureText = failure?.localizedDescription
                Task { @MainActor in
                    guard let self else { return }
                    if let text, !text.isEmpty {
                        self.transcript = text
                        onTranscript(text)
                    }
                    if let failureText {
                        self.error = failureText
                        self.stop()
                    } else if done {
                        self.stop()
                    }
                }
            }
        } catch {
            stop()
            self.error = "Could not start dictation."
        }
    }

    func stop() {
        if audioEngine.isRunning {
            audioEngine.stop()
        }
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        recognitionRequest?.endAudio()
        recognitionTask?.cancel()
        recognitionRequest = nil
        recognitionTask = nil
        isRecording = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func prepareAudioSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .measurement)
        try session.setActive(true, options: .notifyOthersOnDeactivation)
    }
}
