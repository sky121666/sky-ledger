import SwiftUI
import WidgetKit

// Include this model in both targets.
struct LedgerSnapshot: Codable {
    struct Budget: Codable {
        let monthly_limit_cents, spent_cents, remaining_cents: Int64
        let usage_percent, month_progress_percent, days_remaining: Int
        let daily_available_cents: Int64
        let status: String
    }
    struct Alerts: Codable {
        let expiring_soon_count, expired_count, restock_count, upcoming_bills_count: Int
    }
    let month, updated_at: String
    let today_expense_cents, month_income_cents, month_expense_cents, month_balance_cents: Int64
    let budget: Budget
    let alerts: Alerts

    static var url: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.skyapp.personalledger")?
            .appendingPathComponent("widget_bundle_v2.json")
    }
}

#if LEDGER_WIDGET
private struct Entry: TimelineEntry {
    let date = Date()
    let snapshot: LedgerSnapshot?
}

private struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(snapshot: nil) }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        let snapshot = LedgerSnapshot.url.flatMap { try? Data(contentsOf: $0) }
            .flatMap { try? JSONDecoder().decode(LedgerSnapshot.self, from: $0) }
        completion(Entry(snapshot: snapshot))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        getSnapshot(in: context) { completion(Timeline(entries: [$0], policy: .never)) }
    }
}

private struct Bento: View {
    @Environment(\.widgetFamily) var family
    let entry: Entry
    let mint = Color(red: 52/255, green: 211/255, blue: 153/255)
    let card = Color(red: 18/255, green: 18/255, blue: 21/255)
    let quick = URL(string: "personalledger://quick-add")!
    let ai = URL(string: "personalledger://ai-quick-entry")!

    func money(_ value: Int64) -> String {
        let n = value.magnitude
        return "\(value < 0 ? "-" : "")¥\(n / 100)." + String(format: "%02d", Int(n % 100))
    }

    func progress(_ b: LedgerSnapshot.Budget) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(b.monthly_limit_cents > 0 ? "剩余 " + money(b.remaining_cents) : "未设置预算")
                .font(.caption).foregroundStyle(.secondary)
            ProgressView(value: Double(min(100, max(0, b.usage_percent))), total: 100).tint(mint)
        }
    }

    func action(_ label: String, _ url: URL, _ primary: Bool) -> some View {
        Link(destination: url) {
            Text(label).bold().frame(maxWidth: .infinity).padding(.vertical, 7)
                .foregroundStyle(primary ? Color.black : mint)
                .background(primary ? mint : card, in: Capsule())
        }
    }

    @ViewBuilder func content(_ s: LedgerSnapshot) -> some View {
        let alerts = "临期 \(s.alerts.expiring_soon_count)"
        switch family {
        case .accessoryCircular:
            Gauge(value: Double(min(100, max(0, s.budget.usage_percent))), in: 0...100) {
                Text("预算")
            } currentValueLabel: { Text("\(s.budget.usage_percent)%") }
            .gaugeStyle(.accessoryCircular)
        case .accessoryRectangular:
            VStack(alignment: .leading) {
                Text("今日 " + money(s.today_expense_cents)).bold()
                Text(alerts + " · 待还 \(s.alerts.upcoming_bills_count)")
            }
        case .systemMedium:
            VStack(spacing: 10) {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("本月结余").foregroundStyle(.secondary)
                        Text(money(s.month_balance_cents)).font(.title2.bold())
                        progress(s.budget)
                    }.frame(maxWidth: .infinity, alignment: .leading)
                    VStack(alignment: .leading, spacing: 6) {
                        Text("今日支出").foregroundStyle(.secondary)
                        Text(money(s.today_expense_cents)).font(.headline)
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
                Text(money(s.today_expense_cents)).font(.title.bold())
                Spacer(minLength: 0)
                progress(s.budget)
            }
        }
    }

    var body: some View {
        Group {
            if let snapshot = entry.snapshot {
                content(snapshot).privacySensitive()
            } else {
                Text("打开账本同步").multilineTextAlignment(.center)
            }
        }
        .font(.caption).monospacedDigit().lineLimit(1).minimumScaleFactor(0.55)
        .foregroundStyle(.white).widgetURL(quick)
        .containerBackground(for: .widget) { Color(red: 9/255, green: 9/255, blue: 11/255) }
    }
}

@main
struct LedgerBentoWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LedgerBentoWidget", provider: Provider()) { Bento(entry: $0) }
            .configurationDisplayName("个人账本")
            .description("查看今日支出、预算和提醒。")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
    }
}
#endif
