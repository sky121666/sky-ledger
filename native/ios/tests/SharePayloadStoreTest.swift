import Foundation

private func check(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAIL: \(message)\n", stderr)
        exit(1)
    }
}

@main
enum SharePayloadStoreTest {
    static func main() throws {
        let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let url = dir.appendingPathComponent(SharePayloadStore.fileName)
        let fm = FileManager.default
        let fixedDate = Date(timeIntervalSince1970: 1_766_668_800)

        // 1. Empty or control-only input is ignored and writes nothing.
        let emptySaved = try SharePayloadStore.save("   \r\n\u{0000}\u{0007}\u{007F}\t  ", to: url, now: fixedDate)
        check(emptySaved == nil, "empty/control-only input should return nil")
        check(!fm.fileExists(atPath: url.path), "empty input must not create pending_share_v1.json")

        // 2. Save sanitizes control characters, normalizes CRLF, preserves newline/tab, excludes backup.
        let raw = "  \u{0000}星巴克\u{0008}\r\n拿铁\t38.50元\u{001F}\u{007F}\u{0085}  "
        let saved = try SharePayloadStore.save(raw, to: url, now: fixedDate)
        check(saved != nil, "valid text should save")
        check(saved?.text == "星巴克\n拿铁\t38.50元", "unexpected sanitized text: \(String(describing: saved?.text))")
        check(saved?.created_at == "2025-12-25T13:20:00Z", "unexpected timestamp: \(String(describing: saved?.created_at))")
        let values = try url.resourceValues(forKeys: [.isExcludedFromBackupKey])
        check(values.isExcludedFromBackup == true, "pending_share_v1.json must be excluded from backup")

        // 3. Consume returns payload and atomically deletes the file.
        let consumed = SharePayloadStore.consume(from: url)
        check(consumed == saved, "consume must return saved payload")
        check(!fm.fileExists(atPath: url.path), "consume must delete pending_share_v1.json")
        check(SharePayloadStore.consume(from: url) == nil, "second consume must return nil")

        // 4. Truncation caps length at 2000 characters (including multibyte emoji).
        let longInput = String(repeating: "☕", count: 2500)
        let truncated = try SharePayloadStore.save(longInput, to: url, now: fixedDate)
        check(truncated?.text.count == SharePayloadStore.maxLength, "saved text must truncate to 2000 characters")
        let consumedLong = SharePayloadStore.consume(from: url)
        check(consumedLong?.text.count == SharePayloadStore.maxLength, "consumed text must stay <= 2000 characters")
        check(!fm.fileExists(atPath: url.path), "file must be deleted after consuming long payload")

        // 5. Re-sanitizes oversized/dirty JSON directly on disk and deletes it.
        let dirty = PendingSharePayload(text: "\u{0001}" + String(repeating: "记", count: 2100), created_at: "2025-12-25T00:00:00Z")
        try JSONEncoder().encode(dirty).write(to: url, options: .atomic)
        let cleanedOnRead = SharePayloadStore.consume(from: url)
        check(cleanedOnRead?.text.count == SharePayloadStore.maxLength, "consume must truncate oversized disk payload")
        check(cleanedOnRead?.text.first == "记", "consume must strip leading control char")
        check(!fm.fileExists(atPath: url.path), "dirty file must be deleted after consume")

        // 6. Corrupted JSON is deleted and returns nil.
        try Data("{not-json".utf8).write(to: url, options: .atomic)
        check(SharePayloadStore.consume(from: url) == nil, "corrupted JSON must return nil")
        check(!fm.fileExists(atPath: url.path), "corrupted JSON must be removed")

        print("SharePayloadStoreTest PASSED")
    }
}
