import Foundation
import NaturalLanguage

// Word vectors for the daemon's memory recall, served by the OS (NaturalLanguage's on-device
// model) - no network, no new dependency, and memory text never leaves the Mac.
//
// The protocol is WORD-level on purpose. Live probing showed the word space is what carries
// meaning here (coffee-espresso 0.64 vs coffee-weather 0.17), while sentence-level encodings
// muddied it: NLEmbedding's sentence encoder rated "I take my coffee black" CLOSER to a
// weather remark than to an espresso one, and averaging word vectors shrank the margin to
// noise (0.59 vs 0.49). The daemon keeps a small word-vector dictionary and scores recall by
// the best query-word/memory-word pair, so the strong pairs stay strong. An out-of-vocabulary
// word comes back as an empty array so the caller can cache the miss and skip it.
func embedWords(command: [String: Any]) -> [String: Any] {
    guard let words = command["words"] as? [String], !words.isEmpty else {
        return ["ok": false, "error": "embed_words needs words: a non-empty array of strings"]
    }
    guard words.count <= 512 else {
        return ["ok": false, "error": "embed_words accepts at most 512 words per call"]
    }
    guard let embedding = NLEmbedding.wordEmbedding(for: .english) else {
        return ["ok": false, "error": "Word embeddings are not available on this Mac."]
    }
    let vectors: [[Double]] = words.map { word in
        let cleaned = word.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return [] }
        return embedding.vector(for: cleaned) ?? []
    }
    return ["ok": true, "vectors": vectors, "dim": embedding.dimension]
}
