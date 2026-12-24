import Foundation

// Include this model in both targets.
struct LedgerSnapshot: Codable {
    struct Budget: Codable {
        let monthly_limit_cents, spent_cents, remaining_cents: Int64
        let usage_percent, month_progress_percent, days_remaining: Int
        let daily_available_cents: Int64
        let status: String

        var progress: Double { monthly_limit_cents > 0 ? Double(min(100, max(0, usage_percent))) : 0 }
    }
    struct Alerts: Codable {
        let expiring_soon_count, expired_count, restock_count, upcoming_bills_count: Int
    }
    let month, updated_at: String
    let today_expense_cents, month_income_cents, month_expense_cents, month_balance_cents: Int64
    let budget: Budget
    let alerts: Alerts

    static var url: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.skyapp.skyledger")?
            .appendingPathComponent("widget_bundle_v2.json")
    }

    static func sync(_ data: Data, to url: URL) throws {
        if data.isEmpty {
            do { try FileManager.default.removeItem(at: url) }
            catch CocoaError.fileNoSuchFile {}
            return
        }
        let snapshot = try JSONDecoder().decode(Self.self, from: data)
        try JSONEncoder().encode(snapshot).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        // Atomic replacement creates a new file. Exclude every copy of this temporary cache from backup.
        var destination = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try destination.setResourceValues(values)
    }

    static func read(_ url: URL) -> Self? {
        try? JSONDecoder().decode(Self.self, from: Data(contentsOf: url))
    }

    static func money(_ value: Int64) -> String {
        let n = value.magnitude
        return "\(value < 0 ? "-" : "")¥\(n / 100)." + String(format: "%02d", Int(n % 100))
    }
}

#if LEDGER_WIDGET
import SwiftUI
import WidgetKit

private struct Entry: TimelineEntry {
    let date = Date()
    let snapshot: LedgerSnapshot?
    let isPreview: Bool

    static var preview: Entry { Entry(snapshot: nil, isPreview: true) }
}

private struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { .preview }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        // WidgetKit can retain snapshots across a privacy change or sign-out.
        completion(.preview)
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        guard !context.isPreview else {
            completion(Timeline(entries: [.preview], policy: .never))
            return
        }
        let snapshot = LedgerSnapshot.url.flatMap(LedgerSnapshot.read)
        completion(Timeline(entries: [Entry(snapshot: snapshot, isPreview: false)], policy: .never))
    }
}

private struct Bento: View {
    @Environment(\.widgetFamily) var family
    let entry: Entry
    @Environment(\.colorScheme) private var colorScheme
    private var dark: Bool { colorScheme == .dark }
    private var mint: Color {
        dark ? Color(red: 52/255, green: 211/255, blue: 153/255) : Color(red: 5/255, green: 150/255, blue: 105/255)
    }
    private var card: Color { dark ? Color(red: 18/255, green: 18/255, blue: 21/255) : .white }
    private var ink: Color {
        dark ? Color(white: 250/255) : Color(red: 20/255, green: 20/255, blue: 19/255)
    }
    private var canvas: Color {
        dark ? Color(red: 9/255, green: 9/255, blue: 11/255) : Color(red: 247/255, green: 247/255, blue: 245/255)
    }
    let quick = URL(string: "skyledger://quick-add")!
    let ai = URL(string: "skyledger://ai-quick-entry")!

    func progress(_ b: LedgerSnapshot.Budget) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(b.monthly_limit_cents > 0 ? "剩余 " + LedgerSnapshot.money(b.remaining_cents) : "未设置预算")
                .font(.caption).foregroundStyle(.secondary)
            ProgressView(value: b.progress, total: 100).tint(mint)
        }
    }

    func action(_ label: String, _ url: URL, _ primary: Bool) -> some View {
        Link(destination: url) {
            Text(label).bold().frame(maxWidth: .infinity).padding(.vertical, 7)
                .foregroundStyle(primary ? (dark ? Color.black : .white) : mint)
                .background(primary ? mint : card, in: Capsule())
        }
    }

    @ViewBuilder func content(_ s: LedgerSnapshot) -> some View {
        let alerts = "临期 \(s.alerts.expiring_soon_count)"
        switch family {
        case .accessoryCircular:
            Gauge(value: s.budget.progress, in: 0...100) {
                Text("预算")
            } currentValueLabel: { Text(s.budget.monthly_limit_cents > 0 ? "\(s.budget.usage_percent)%" : "未设") }
            .gaugeStyle(.accessoryCircular)
        case .accessoryRectangular:
            VStack(alignment: .leading) {
                Text("今日 " + LedgerSnapshot.money(s.today_expense_cents)).bold()
                Text(alerts + " · 待还 \(s.alerts.upcoming_bills_count)")
            }
        case .systemMedium:
            VStack(spacing: 10) {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("本月结余").foregroundStyle(.secondary)
                        Text(LedgerSnapshot.money(s.month_balance_cents)).font(.title2.bold())
                        progress(s.budget)
                    }.frame(maxWidth: .infinity, alignment: .leading)
                    VStack(alignment: .leading, spacing: 6) {
                        Text("今日支出").foregroundStyle(.secondary)
                        Text(LedgerSnapshot.money(s.today_expense_cents)).font(.headline)
                        Text(alerts + " · 待还 \(s.alerts.upcoming_bills_count)").foregroundStyle(mint)
                    }.padding(10).background(card, in: RoundedRectangle(cornerRadius: 14))
                }
                HStack { action("＋ 记一笔", quick, true); action("AI 快记", ai, false) }
            }
        default:
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("今日支出")
                    Spacer()
                    Text(alerts).foregroundStyle(mint).padding(5).background(card, in: Capsule())
                }
                Text(LedgerSnapshot.money(s.today_expense_cents)).font(.title.bold())
                Spacer(minLength: 0)
                progress(s.budget)
            }
        }
    }

    @ViewBuilder var preview: some View {
        switch family {
        case .accessoryCircular:
            Image(systemName: "wallet.pass").accessibilityLabel("sky账本")
        case .accessoryRectangular:
            VStack(alignment: .leading) {
                Text("今日支出 · 预算").bold()
                Text("预览不显示金额")
            }
        default:
            VStack(alignment: .leading, spacing: 8) {
                Label("sky账本", systemImage: "wallet.pass").font(.headline).foregroundStyle(mint)
                Text(family == .systemMedium ? "本月结余 · 今日支出 · 预算与提醒" : "今日支出 · 预算与提醒")
                Text("预览不显示金额").foregroundStyle(.secondary)
                if family == .systemMedium {
                    HStack { action("＋ 记一笔", quick, true); action("AI 快记", ai, false) }
                }
            }
        }
    }

    var body: some View {
        Group {
            if entry.isPreview {
                preview
            } else if let snapshot = entry.snapshot {
                content(snapshot).privacySensitive()
            } else {
                Text("打开 sky账本同步").multilineTextAlignment(.center)
            }
        }
        .font(.caption).monospacedDigit().lineLimit(1).minimumScaleFactor(0.55)
        .foregroundStyle(ink).widgetURL(quick)
        .containerBackground(for: .widget) { canvas }
    }
}

@main
struct LedgerBentoWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LedgerBentoWidget", provider: Provider()) { Bento(entry: $0) }
            .configurationDisplayName("sky账本")
            .description("查看今日支出、预算和提醒。")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
    }
}
#endif
