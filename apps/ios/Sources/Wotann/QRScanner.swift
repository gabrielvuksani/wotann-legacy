import SwiftUI
import AVFoundation
import UIKit

// Pair by pointing the camera at the QR code on the Mac's "Connect your phone" screen, instead of typing a
// pairing id. The Mac encodes a pairing link with its node id plus the short code new phones must present,
// so a scan hands that string straight to pairing. Uses AVFoundation directly (no dependency); the camera
// is only ever used here.

// The presented scanner: a live camera with a viewfinder, a close button, and a graceful message when the
// camera is unavailable or access is off (the user can always fall back to pasting the id).
struct QRScanSheet: View {
    let onScan: (String) -> Void
    let onCancel: () -> Void
    @State private var error: String?

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let error {
                VStack(spacing: 16) {
                    Image(systemName: "video.slash").font(.system(size: 34)).foregroundStyle(.white.opacity(0.7))
                    Text(error)
                        .font(.system(size: 15)).foregroundStyle(.white)
                        .multilineTextAlignment(.center).padding(.horizontal, 40)
                    Button("Close", action: onCancel).buttonStyle(InkButton())
                }
            } else {
                QRCameraView(onScan: onScan, onError: { error = $0 }).ignoresSafeArea()
                viewfinder
            }
            VStack {
                HStack {
                    Button { onCancel() } label: {
                        Image(systemName: "xmark").font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(.white).padding(12)
                            .background(.black.opacity(0.4), in: Circle())
                    }
                    Spacer()
                }
                Spacer()
                if error == nil {
                    Text("Point at the QR code on your Mac")
                        .font(.system(size: 14, weight: .medium)).foregroundStyle(.white)
                        .padding(.horizontal, 16).padding(.vertical, 10)
                        .background(.black.opacity(0.45), in: Capsule())
                        .padding(.bottom, 44)
                }
            }
            .padding(20)
        }
    }

    // A simple corner-bracket viewfinder, so it is clear where to aim.
    private var viewfinder: some View {
        RoundedRectangle(cornerRadius: 22, style: .continuous)
            .stroke(.white.opacity(0.9), lineWidth: 3)
            .frame(width: 230, height: 230)
            .shadow(color: .black.opacity(0.3), radius: 8)
    }
}

// The live camera preview that reports the first QR string it sees.
struct QRCameraView: UIViewControllerRepresentable {
    let onScan: (String) -> Void
    let onError: (String) -> Void

    func makeUIViewController(context: Context) -> QRCameraController {
        let controller = QRCameraController()
        controller.onScan = onScan
        controller.onError = onError
        return controller
    }

    func updateUIViewController(_ controller: QRCameraController, context: Context) {}
}

final class QRCameraController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var onScan: ((String) -> Void)?
    var onError: ((String) -> Void)?

    private let session = AVCaptureSession()
    private var preview: AVCaptureVideoPreviewLayer?
    private var handled = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        authorizeThenStart()
    }

    // Ask for the camera the first time, and report a clear message if it is off rather than a black screen.
    private func authorizeThenStart() {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            start()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    granted ? self?.start() : self?.fail("Camera access is off. Turn it on in Settings, or paste the id instead.")
                }
            }
        default:
            fail("Camera access is off. Turn it on in Settings, or paste the id instead.")
        }
    }

    private func start() {
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input) else {
            fail("This device has no camera available for scanning.")
            return
        }
        session.addInput(input)
        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else {
            fail("Could not start the camera.")
            return
        }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        output.metadataObjectTypes = [.qr]
        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        layer.frame = view.layer.bounds
        view.layer.addSublayer(layer)
        preview = layer
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in self?.session.startRunning() }
    }

    private func fail(_ message: String) { onError?(message) }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview?.frame = view.layer.bounds
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if session.isRunning { DispatchQueue.global(qos: .userInitiated).async { [session] in session.stopRunning() } }
    }

    func metadataOutput(
        _ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard !handled,
              let code = objects.first as? AVMetadataMachineReadableCodeObject,
              code.type == .qr, let value = code.stringValue, !value.isEmpty else { return }
        handled = true
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        if session.isRunning { session.stopRunning() }
        onScan?(value)
    }
}
