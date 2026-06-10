import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
    private let titleLabel = UILabel()
    private let previewLabel = UILabel()
    private let sendButton = UIButton(type: .system)
    private let cancelButton = UIButton(type: .system)
    private var prompt = ""

    override func viewDidLoad() {
        super.viewDidLoad()
        configureView()
        Task { await loadSharedContent() }
    }

    private func configureView() {
        view.backgroundColor = .systemBackground

        titleLabel.text = "Handle with Wotann"
        titleLabel.font = .preferredFont(forTextStyle: .title2)
        titleLabel.textColor = .label

        previewLabel.text = "Reading the shared item..."
        previewLabel.font = .preferredFont(forTextStyle: .body)
        previewLabel.textColor = .secondaryLabel
        previewLabel.numberOfLines = 6

        sendButton.setTitle("Add to Wotann", for: .normal)
        sendButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        sendButton.isEnabled = false
        sendButton.addTarget(self, action: #selector(send), for: .touchUpInside)

        cancelButton.setTitle("Cancel", for: .normal)
        cancelButton.addTarget(self, action: #selector(cancel), for: .touchUpInside)

        let actions = UIStackView(arrangedSubviews: [cancelButton, sendButton])
        actions.axis = .horizontal
        actions.alignment = .center
        actions.distribution = .equalSpacing

        let stack = UIStackView(arrangedSubviews: [titleLabel, previewLabel, actions])
        stack.axis = .vertical
        stack.spacing = 18
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor)
        ])
    }

    @MainActor
    private func loadSharedContent() async {
        let fragments = await extractFragments()
        let clean = fragments
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: "\n\n")

        guard !clean.isEmpty else {
            previewLabel.text = "Wotann can take text or a link from the share sheet. Photos and files aren't supported here yet."
            sendButton.isEnabled = false
            return
        }

        prompt = "Handle this:\n\n\(clean)"
        previewLabel.text = clean
        sendButton.isEnabled = true
    }

    private func extractFragments() async -> [String] {
        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        var fragments: [String] = []

        for item in items {
            if let text = item.attributedContentText?.string {
                fragments.append(text)
            }
            for provider in item.attachments ?? [] {
                if let url = await loadURL(from: provider) {
                    fragments.append(url.absoluteString)
                } else if let text = await loadText(from: provider) {
                    fragments.append(text)
                }
            }
        }

        return fragments
    }

    private func loadURL(from provider: NSItemProvider) async -> URL? {
        guard provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) else { return nil }
        return await withCheckedContinuation { continuation in
            provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { item, _ in
                if let url = item as? URL {
                    continuation.resume(returning: url)
                } else if let data = item as? Data, let string = String(data: data, encoding: .utf8), let url = URL(string: string) {
                    continuation.resume(returning: url)
                } else if let string = item as? String, let url = URL(string: string) {
                    continuation.resume(returning: url)
                } else {
                    continuation.resume(returning: nil)
                }
            }
        }
    }

    private func loadText(from provider: NSItemProvider) async -> String? {
        guard provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) else { return nil }
        return await withCheckedContinuation { continuation in
            provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { item, _ in
                if let string = item as? String {
                    continuation.resume(returning: string)
                } else if let data = item as? Data {
                    continuation.resume(returning: String(data: data, encoding: .utf8))
                } else {
                    continuation.resume(returning: nil)
                }
            }
        }
    }

    @objc private func send() {
        guard SharedIntakeStore.enqueue(SharedIntakeItem(prompt: prompt)) else {
            previewLabel.text = "Wotann could not reach its shared intake storage. In Xcode, register the App Group from WOTANN_APP_GROUP_IDENTIFIER for both the app and Share extension."
            sendButton.isEnabled = false
            return
        }
        extensionContext?.completeRequest(returningItems: nil)
    }

    @objc private func cancel() {
        extensionContext?.cancelRequest(withError: NSError(domain: "WotannShare", code: 1))
    }
}
