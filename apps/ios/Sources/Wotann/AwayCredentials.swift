import Foundation
import Security

// Away Mode (#172 phase 1): the phone keeps PORTABLE provider credentials so chat keeps
// working when the Mac is unreachable. They arrive only over the end-to-end-encrypted pairing
// link (the daemon's providers.awayCredentials), live in the Keychain - never UserDefaults -
// and are cleared the moment the user turns Away Mode off.
struct AwayProviderCredential: Codable, Sendable, Equatable {
    let kind: String
    let model: String
    let apiKey: String
    let baseUrl: String?
    let active: Bool

    init?(json: [String: Any]) {
        guard let kind = json["kind"] as? String,
              let apiKey = json["apiKey"] as? String, !apiKey.isEmpty
        else { return nil }
        self.kind = kind
        self.apiKey = apiKey
        self.model = json["model"] as? String ?? ""
        self.baseUrl = json["baseUrl"] as? String
        self.active = json["active"] as? Bool ?? false
    }
}

enum AwayCredentialsStore {
    private static let service = "com.wotann.away.credentials"
    private static let account = "providers"

    private static var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    static func save(_ credentials: [AwayProviderCredential]) {
        guard let data = try? JSONEncoder().encode(credentials) else { return }
        SecItemDelete(baseQuery as CFDictionary)
        var insert = baseQuery
        insert[kSecValueData as String] = data
        // AfterFirstUnlock: an Away turn can start from a backgrounded wake without Face ID,
        // while the data stays encrypted whenever the phone has not been unlocked since boot.
        insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(insert as CFDictionary, nil)
    }

    static func load() -> [AwayProviderCredential] {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data,
              let credentials = try? JSONDecoder().decode([AwayProviderCredential].self, from: data)
        else { return [] }
        return credentials
    }

    static func clear() {
        SecItemDelete(baseQuery as CFDictionary)
    }
}
