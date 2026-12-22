import Foundation

struct LedgerExportPart: Decodable, Sendable {
    let name, mimeType, base64: String
    let id: String?
    let index: Int?
    let final, abort: Bool?
}

// Only the writer mutates a partial export. The final chunk hands ownership
// to the picker, which must keep the original until the system finishes copying.
actor LedgerExportWriter {
    enum Action: Sendable {
        case pending, busy, save(LedgerExportFile), abort(String)
    }

    private var partial: LedgerExportFile?
    private weak var presenting: LedgerExportFile?
    private var nextIndex = 0
    private var size = 0
    private var expiry: Task<Void, Never>?

    init() {
        Task.detached { _ = LedgerExportFile.root }
    }

    func discard(_ id: String?) {
        guard partial?.id == id else { return }
        expiry?.cancel()
        expiry = nil
        partial = nil
        nextIndex = 0
        size = 0
    }

    func receive(_ part: LedgerExportPart) throws -> Action {
        if let id = part.id {
            let hex = CharacterSet(charactersIn: "0123456789abcdef")
            guard id.utf8.count == 32, id.unicodeScalars.allSatisfy(hex.contains) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            if part.abort == true {
                discard(id)
                return .abort(id)
            }
        }
        guard presenting == nil, partial == nil || partial?.id == part.id else { return .busy }
        if part.id != nil {
            guard part.index == nextIndex, part.final != nil else { throw CocoaError(.fileReadCorruptFile) }
        } else {
            guard part.index == nil, part.final == nil, part.abort == nil else { throw CocoaError(.fileReadCorruptFile) }
        }

        let file = try partial ?? LedgerExportFile(part)
        let final = part.final ?? true
        let chunkLimit = 512 * 1024
        let fileLimit = 128 * 1024 * 1024
        guard part.name == file.url.lastPathComponent, part.mimeType == file.mimeType,
              part.base64.utf8.count <= (chunkLimit + 2) / 3 * 4,
              let data = Data(base64Encoded: part.base64), !data.isEmpty, data.count <= chunkLimit,
              data.base64EncodedString() == part.base64,
              size + data.count <= fileLimit, final || size + data.count < fileLimit else {
            throw CocoaError(.fileReadCorruptFile)
        }
        try file.write(data, offset: size)
        if final {
            discard(part.id)
            presenting = file
            return .save(file)
        }

        partial = file
        size += data.count
        nextIndex += 1
        // A WebView reload can prevent the JS caller from sending abort.
        expiry?.cancel()
        expiry = Task { [weak self, id = part.id] in
            try? await Task.sleep(for: .seconds(120))
            await self?.expire(id)
        }
        return .pending
    }

    private func expire(_ id: String?) {
        if !Task.isCancelled { discard(id) }
    }
}

final class LedgerExportFile: Sendable {
    // Once per process, remove interrupted exports from previous launches.
    fileprivate static let root: URL = {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("LedgerExports", isDirectory: true)
        try? FileManager.default.removeItem(at: url)
        return url
    }()
    let id: String?
    let url: URL
    fileprivate let mimeType: String
    private let directory: URL

    static func validName(_ name: String) -> Bool {
        !name.isEmpty && name.utf8.count <= 255 && !name.hasPrefix(".")
            && name == name.trimmingCharacters(in: .whitespacesAndNewlines)
            && name.rangeOfCharacter(from: .controlCharacters.union(CharacterSet(charactersIn: "/\\:"))) == nil
    }

    fileprivate init(_ part: LedgerExportPart) throws {
        guard Self.validName(part.name), part.mimeType.utf8.count <= 255,
              part.mimeType.range(of: #"^[a-zA-Z0-9.+_-]+/[a-zA-Z0-9.+_-]+\z"#, options: .regularExpression) != nil else {
            throw CocoaError(.fileWriteInvalidFileName)
        }
        id = part.id
        mimeType = part.mimeType
        directory = Self.root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        url = directory.appendingPathComponent(part.name, isDirectory: false)
    }

    deinit { try? FileManager.default.removeItem(at: directory) }

    fileprivate func write(_ data: Data, offset: Int) throws {
        if offset == 0 {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try data.write(to: url, options: [.withoutOverwriting, .completeFileProtection])
        } else {
            let handle = try FileHandle(forWritingTo: url)
            guard try handle.seekToEnd() == offset else { throw CocoaError(.fileReadCorruptFile) }
            try handle.write(contentsOf: data)
            try handle.close()
        }
    }
}
