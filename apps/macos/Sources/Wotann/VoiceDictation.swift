import AVFoundation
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
            microphone: microphoneState(AVCaptureDevice.authorizationStatus(for: .audio)),
            speech: speechState(SFSpeechRecognizer.authorizationStatus())
        )
    }

    var ready: Bool { microphone.ready && speech.ready }
    var needsPrompt: Bool { microphone.needsPrompt || speech.needsPrompt }

    @discardableResult
    static func requestAll() async -> VoicePermissionSummary {
        if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
            _ = await withCheckedContinuation { continuation in
                AVCaptureDevice.requestAccess(for: .audio) { granted in
                    continuation.resume(returning: granted)
                }
            }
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

    private static func microphoneState(_ status: AVAuthorizationStatus) -> VoicePermissionState {
        switch status {
        case .authorized: return .allowed
        case .notDetermined: return .needed
        case .denied: return .off
        case .restricted: return .restricted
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
            error = "Voice needs Microphone and Speech in System Settings."
            return
        }
        guard let recognizer, recognizer.isAvailable else {
            error = "Dictation is not available right now."
            return
        }

        do {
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
    }
}
