import Foundation

// WidgetKit's Context has no public initializer. run.sh appends the production
// provider here and redirects only its App Group lookup to the test directory.
private protocol TimelineEntry {}
private struct Context { let isPreview: Bool }
private protocol TimelineProvider {}
private struct Timeline<Item> {
    enum Policy { case never }
    let entries: [Item]
    let policy: Policy
}

enum WidgetGalleryTest {
    // All callbacks in this fixture run synchronously on one thread.
    nonisolated(unsafe) private static var lookups = 0
    static var url: URL? {
        lookups += 1
        return URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent("fixture.json")
    }

    static func check() throws {
        let provider = Provider()
        let preview = Context(isPreview: true)
        let placed = Context(isPreview: false)
        func snapshot(_ context: Context) -> Entry {
            var entries = [Entry]()
            provider.getSnapshot(in: context) { entries.append($0) }
            precondition(entries.count == 1)
            return entries[0]
        }
        func timeline(_ context: Context) -> Entry {
            var entries = [Entry]()
            provider.getTimeline(in: context) { entries.append(contentsOf: $0.entries) }
            precondition(entries.count == 1)
            return entries[0]
        }
        let cached = [provider.placeholder(in: preview), provider.placeholder(in: placed),
                      snapshot(preview), snapshot(placed), timeline(preview)]
        let previewReads = lookups
        precondition(timeline(placed).snapshot?.today_expense_cents == 3600)
        let fixture = url!
        try LedgerSnapshot.sync(Data(), to: fixture)
        precondition(timeline(placed).snapshot == nil)
        let leaked = cached.filter { $0.snapshot != nil }.count
        print("Gallery: \(previewReads) shared lookups, \(leaked)/\(cached.count) cached entries with private data after clear")
        guard previewReads == 0, leaked == 0 else { exit(1) }
        print("PASS iOS widget gallery privacy, live timeline and clear")
    }
}
