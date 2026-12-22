import Foundation

@main enum WidgetTest {
    static func main() throws {
        let url = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent("fixture.json")
        let contract = try String(contentsOfFile: "../../contracts/api-contract.md", encoding: .utf8)
        let sample = contract.components(separatedBy: "## 2. Widgets Bundle")[1]
            .components(separatedBy: "```json")[1].components(separatedBy: "```")[0]
        func write(_ value: String) throws { try LedgerSnapshot.sync(Data(value.utf8), to: url) }
        func read() -> LedgerSnapshot? { LedgerSnapshot.read(url) }
        func checkBackup() throws {
            let values = try url.resourceValues(forKeys: [.isExcludedFromBackupKey])
            precondition(values.isExcludedFromBackup == true)
        }

        precondition(read() == nil)
        try write(sample)
        try checkBackup()
        precondition(read()?.today_expense_cents == 3600 && read()?.alerts.expiring_soon_count == 2)
        precondition(read()?.month_balance_cents == 1349650 && read()?.alerts.upcoming_bills_count == 1)
        precondition(read()?.budget.progress == 70 && read()?.budget.remaining_cents == 296800)
        let saved = try String(contentsOf: url, encoding: .utf8)
        precondition(!saved.contains("recent_transactions") && !saved.contains("upcoming_bills_cents"))
        for invalid in ["3600.75", "\"3600\"", "null", "true"] {
            do {
                try write(sample.replacingOccurrences(of: "3600", with: invalid))
                fatalError("invalid amount accepted")
            } catch is DecodingError {}
            precondition(read()?.today_expense_cents == 3600)
        }
        let updated = sample.replacingOccurrences(of: "3600", with: "1")
            .replacingOccurrences(of: "\"usage_percent\": 70", with: "\"usage_percent\": 3000000000")
        try write(updated)
        try checkBackup()
        precondition(read()?.today_expense_cents == 1 && read()?.budget.progress == 100)
        try write(updated.replacingOccurrences(of: "\"monthly_limit_cents\": 1000000", with: "\"monthly_limit_cents\": 0"))
        precondition(read()?.budget.progress == 0)
        precondition(LedgerSnapshot.money(1) == "¥0.01" && LedgerSnapshot.money(-2) == "-¥0.02")
        precondition(LedgerSnapshot.money(Int64.min) == "-¥92233720368547758.08")
        for _ in 0..<2 {
            try write("")
            precondition(!FileManager.default.fileExists(atPath: url.path) && read() == nil)
        }
        for invalid in ["{", "{}", "{\"today_expense_cents\":42}"] {
            try Data(invalid.utf8).write(to: url)
            precondition(read() == nil)
        }
        try write(sample)
        precondition(read()?.today_expense_cents == 3600)
        try WidgetGalleryTest.check()
        print("PASS iOS widget contract, filtering, validation, backup, overwrite, progress, money, clear, corrupt cache and recovery")
    }
}
