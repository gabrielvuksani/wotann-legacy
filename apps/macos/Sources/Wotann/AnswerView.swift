import SwiftUI
import AppKit

// How the agent's answer is rendered. The model writes Markdown, so a plain Text showed raw ``` fences
// and `backticks`. This splits the answer into prose runs and fenced code blocks: prose goes through
// AttributedString's inline Markdown (bold, italics, inline code, links); a fenced block becomes a
// monospace card with its language and a copy button, in the warm-paper palette. Substantial artifacts
// (long files, diffs) will graduate to the Canvas later; this covers the inline output the model emits
// constantly, like "I created note.txt with: ```txt ...```".

// A piece of an answer: a run of prose, or a fenced code block. Pure value type.
enum AnswerBlock: Equatable {
    case prose(String)
    case code(language: String?, code: String)
}

// Split Markdown into prose and fenced code blocks (```), in order. Pure: no I/O, total over any input
// (an unterminated fence runs to the end). Blank prose runs are dropped so spacing stays even.
func parseAnswerBlocks(_ text: String) -> [AnswerBlock] {
    var blocks: [AnswerBlock] = []
    var prose: [String] = []

    func flushProse() {
        let joined = prose.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        if !joined.isEmpty { blocks.append(.prose(joined)) }
        prose = []
    }

    let lines = text.components(separatedBy: "\n")
    var i = 0
    while i < lines.count {
        let line = lines[i]
        if line.trimmingCharacters(in: .whitespaces).hasPrefix("```") {
            flushProse()
            let fence = line.trimmingCharacters(in: .whitespaces)
            let language = String(fence.dropFirst(3)).trimmingCharacters(in: .whitespaces)
            var code: [String] = []
            i += 1
            while i < lines.count, !lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                code.append(lines[i])
                i += 1
            }
            blocks.append(.code(language: language.isEmpty ? nil : language, code: code.joined(separator: "\n")))
            i += 1 // step past the closing fence (or past the end)
        } else {
            prose.append(line)
            i += 1
        }
    }
    flushProse()
    return blocks
}

struct AnswerView: View {
    let text: String
    @State private var voice = VoicePlayback.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            ForEach(Array(parseAnswerBlocks(text).enumerated()), id: \.offset) { _, block in
                switch block {
                case .prose(let prose):
                    ProseText(prose)
                case .code(let language, let code):
                    CodeBlock(language: language, code: code)
                }
            }
            HStack(spacing: 8) {
                Button { voice.toggle(text) } label: {
                    Image(systemName: voice.isSpeaking(text) ? "stop.circle.fill" : "speaker.wave.2.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(voice.isSpeaking(text) ? Theme.accent : Theme.ink3)
                        .frame(width: 28, height: 24)
                        .background(Theme.surface, in: Capsule())
                        .overlay(Capsule().strokeBorder(Theme.hair, lineWidth: 0.5))
                }
                .buttonStyle(.plain)
                .help(voice.isSpeaking(text) ? "Stop speaking" : "Read aloud")
                Button { copyToClipboard(text) } label: {
                    Image(systemName: "doc.on.doc")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Theme.ink3)
                        .frame(width: 28, height: 24)
                        .background(Theme.surface, in: Capsule())
                        .overlay(Capsule().strokeBorder(Theme.hair, lineWidth: 0.5))
                }
                .buttonStyle(.plain)
                .help("Copy answer")
            }
        }
    }
}

// A prose run. Inline Markdown only (bold, italics, inline code, links); whitespace and newlines are
// preserved so paragraphs read as written. Falls back to the raw string if it will not parse.
private struct ProseText: View {
    let raw: String
    init(_ raw: String) { self.raw = raw }

    var body: some View {
        Text(attributed)
            .font(.system(size: 15))
            .foregroundStyle(Theme.ink)
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var attributed: AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: raw, options: options)) ?? AttributedString(raw)
    }
}

// A fenced code block: a quiet header with the language and a copy button over a monospace body that
// scrolls sideways for long lines, on the warm off-paper surface with a hairline. Not a black IDE.
private struct CodeBlock: View {
    let language: String?
    let code: String
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text((language ?? "text").uppercased())
                    .font(.system(size: 10, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(Theme.ink3)
                Spacer(minLength: 8)
                Button(action: copy) {
                    HStack(spacing: 4) {
                        Image(systemName: copied ? "checkmark" : "doc.on.doc")
                            .font(.system(size: 10, weight: .semibold))
                        Text(copied ? "Copied" : "Copy")
                            .font(.system(size: 10.5, weight: .medium))
                    }
                    .foregroundStyle(copied ? Theme.ok : Theme.ink3)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.hair).frame(height: 0.5) }

            ScrollView(.horizontal, showsIndicators: false) {
                Text(code)
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundStyle(Theme.ink)
                    .textSelection(.enabled)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
            }
        }
        .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.hair, lineWidth: 0.5))
    }

    private func copy() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(code, forType: .string)
        withAnimation(.easeOut(duration: 0.15)) { copied = true }
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 1_400_000_000)
            withAnimation(.easeOut(duration: 0.2)) { copied = false }
        }
    }
}
