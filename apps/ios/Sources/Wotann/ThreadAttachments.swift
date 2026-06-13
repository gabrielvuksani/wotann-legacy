import SwiftUI
import UIKit
import UniformTypeIdentifiers
import PDFKit

enum ImageAttachmentEncoder {
    private static let maxPixel: CGFloat = 1600

    static func attachment(from data: Data) -> ChatImageAttachment? {
        guard let image = UIImage(data: data) else { return nil }
        return attachment(from: image)
    }

    static func attachment(from image: UIImage) -> ChatImageAttachment? {
        let prepared = resize(image)
        guard let jpeg = prepared.jpegData(compressionQuality: 0.82) else { return nil }
        let url = "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
        return ChatImageAttachment(imageUrl: url, byteCount: jpeg.count)
    }

    private static func resize(_ image: UIImage) -> UIImage {
        let longest = max(image.size.width, image.size.height)
        let scale = longest > maxPixel ? maxPixel / longest : 1
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let renderer = UIGraphicsImageRenderer(size: size)
        return renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }
}

struct AttachmentBatchResult: Sendable {
    let attachments: [ImportedAttachment]
    let skipped: Int
}

enum ImportedAttachment: Sendable {
    case file(ChatFileAttachment)
    case image(ChatImageAttachment)
}

enum FileAttachmentEncoder {
    static let maxFiles = 6
    static let maxTotalTextChars = 120_000
    private static let maxTextChars = 40_000
    private static let maxBytes = 12 * 1024 * 1024

    static func attachments(from urls: [URL]) -> AttachmentBatchResult {
        var attachments: [ImportedAttachment] = []
        var skipped = 0
        for url in urls {
            do {
                attachments.append(try attachment(from: url))
            } catch {
                skipped += 1
            }
        }
        return AttachmentBatchResult(attachments: attachments, skipped: skipped)
    }

    static func attachment(from url: URL) throws -> ImportedAttachment {
        let didAccess = url.startAccessingSecurityScopedResource()
        defer {
            if didAccess { url.stopAccessingSecurityScopedResource() }
        }

        let values = try url.resourceValues(forKeys: [.contentTypeKey, .fileSizeKey])
        if let size = values.fileSize, size > maxBytes {
            throw AttachmentImportError.tooLarge
        }
        let type = values.contentType ?? UTType(filenameExtension: url.pathExtension)
        let data = try Data(contentsOf: url)
        if let type, type.conforms(to: .image), let image = ImageAttachmentEncoder.attachment(from: data) {
            return .image(image)
        }

        let text: String?
        if let type, type.conforms(to: .pdf) {
            text = pdfText(from: url)
        } else {
            text = decodedText(from: data)
        }
        guard let clean = text?.trimmingCharacters(in: .whitespacesAndNewlines), !clean.isEmpty else {
            throw AttachmentImportError.unreadable
        }
        let clipped = String(clean.prefix(maxTextChars))
        let mimeType = type?.preferredMIMEType
        return .file(ChatFileAttachment(name: url.lastPathComponent, mimeType: mimeType, text: clipped))
    }

    private static func decodedText(from data: Data) -> String? {
        for encoding in [String.Encoding.utf8, .utf16, .utf16LittleEndian, .utf16BigEndian, .isoLatin1, .ascii] {
            if let text = String(data: data, encoding: encoding), mostlyText(text) {
                return text
            }
        }
        return nil
    }

    private static func pdfText(from url: URL) -> String? {
        guard let document = PDFDocument(url: url) else { return nil }
        var parts: [String] = []
        for index in 0..<document.pageCount {
            guard let page = document.page(at: index), let text = page.string, !text.isEmpty else { continue }
            parts.append(text)
            if parts.joined(separator: "\n\n").count >= maxTextChars { break }
        }
        return parts.joined(separator: "\n\n")
    }

    private static func mostlyText(_ text: String) -> Bool {
        let sample = text.prefix(512)
        guard !sample.isEmpty else { return false }
        let bad = sample.filter { scalar in
            scalar.unicodeScalars.contains { $0.value < 9 || ($0.value > 13 && $0.value < 32) }
        }
        return Double(bad.count) / Double(sample.count) < 0.08
    }
}

enum AttachmentImportError: Error {
    case tooLarge
    case unreadable
}

struct CameraAttachmentPicker: UIViewControllerRepresentable {
    let onImage: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator {
        Coordinator(onImage: onImage, dismiss: { dismiss() })
    }

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate {
        let onImage: (UIImage) -> Void
        let dismiss: () -> Void

        init(onImage: @escaping (UIImage) -> Void, dismiss: @escaping () -> Void) {
            self.onImage = onImage
            self.dismiss = dismiss
        }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let image = info[.originalImage] as? UIImage {
                onImage(image)
            }
            dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            dismiss()
        }
    }
}

// The agent's question, inline at the foot of the thread in place of the composer. Tappable choices for a
// quick answer, plus a field to type your own. Answering resumes the parked turn (chat.answer) rather than
// starting a new one. A clay top rule marks it as the one thing that needs you right now, the calm sibling
// of the consent gate (a question is part of the dialogue, not a modal that blocks the screen).
