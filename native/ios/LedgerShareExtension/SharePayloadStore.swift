import Foundation

struct PendingSharePayload: Codable, Equatable, Sendable {
    let text: String
    let created_at: String
}

// Include this store in both the host app and LedgerShareExtension.
enum SharePayloadStore {
    static let appGroupIdentifier = "group.com.skyapp.skyledger"
    static let fileName = "pending_share_v1.json"
    static let maxLength = 2000

    static var url: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupIdentifier)?
            .appendingPathComponent(fileName)
    }

    /// Normalize line endings, strip control characters (keeping `\n` and `\t`),
    /// trim outer whitespace, and cap length at `maxLength` characters.
    static func sanitize(_ raw: String, maxLength: Int = maxLength) -> String {
        guard maxLength > 0 else { return "" }
        let normalized = raw
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        var filtered = String.UnicodeScalarView()
        filtered.reserveCapacity(min(normalized.unicodeScalars.count, maxLength))
        for scalar in normalized.unicodeScalars {
            if scalar == "\n" || scalar == "\t" || scalar.properties.generalCategory != .control {
                filtered.append(scalar)
            }
        }
        let trimmed = String(filtered).trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count > maxLength else { return trimmed }
        return String(trimmed.prefix(maxLength))
    }

    @discardableResult
    static func save(_ rawText: String, to url: URL? = Self.url, now: Date = Date()) throws -> PendingSharePayload? {
        guard let url else { return nil }
        let cleaned = sanitize(rawText)
        guard !cleaned.isEmpty else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        let payload = PendingSharePayload(text: cleaned, created_at: formatter.string(from: now))
        let data = try JSONEncoder().encode(payload)
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        // Atomic replacement creates a new file; exclude each copy from backup.
        var destination = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try destination.setResourceValues(values)
        return payload
    }

    /// Atomically claim, delete, decode, and re-sanitize the pending share payload.
    static func consume(from url: URL? = Self.url) -> PendingSharePayload? {
        guard let url else { return nil }
        let fm = FileManager.default
        let claim = url.deletingLastPathComponent()
            .appendingPathComponent(".\(url.lastPathComponent).consuming-\(UUID().uuidString)")
        do {
            try fm.moveItem(at: url, to: claim)
        } catch {
            return nil
        }
        defer { try? fm.removeItem(at: claim) }
        guard let data = try? Data(contentsOf: claim),
              let decoded = try? JSONDecoder().decode(PendingSharePayload.self, from: data) else {
            return nil
        }
        let cleaned = sanitize(decoded.text)
        guard !cleaned.isEmpty else { return nil }
        return PendingSharePayload(text: cleaned, created_at: decoded.created_at)
    }
}
