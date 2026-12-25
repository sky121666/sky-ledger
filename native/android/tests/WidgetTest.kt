import com.skyapp.skyledger.widget.LedgerWidgetSnapshot
import org.json.JSONObject
import java.io.File

fun main() {
    val sample = File("../../contracts/api-contract.md").readText()
        .substringAfter("## 2. Widgets Bundle").substringAfter("```json").substringBefore("```")
    val store = memoryStore()
    fun write(data: JSONObject) = check(LedgerWidgetSnapshot.write(store, data.toString()))
    fun display() = LedgerWidgetSnapshot.read(store)
    fun empty() {
        val view = display()
        check(view.today == "打开 sky账本同步" && view.alerts.isEmpty() && view.usage.isEmpty() && view.progress == 0)
    }

    empty()
    write(JSONObject(sample))
    val initial = display()
    check(initial.today == "¥36.00" && initial.alerts == "临期 2")
    check(initial.usage == "本月预算已用 70%" && initial.progress == 70)
    val stored = JSONObject(store.getString("widget_bundle_json", null)!!)
    check(stored.length() == 8 && stored.getJSONObject("budget").length() == 8)
    check(stored.getJSONObject("alerts").length() == 4 && !stored.has("recent_transactions"))
    for (value in listOf(3600.75, "3600", true, JSONObject.NULL)) {
        check(runCatching { write(JSONObject(sample).put("today_expense_cents", value)) }.isFailure)
        check(display() == initial)
    }
    val update = JSONObject(sample).put("today_expense_cents", 1)
    update.getJSONObject("budget").put("usage_percent", 3000000000L)
    write(update)
    check(display().today == "¥0.01" && display().usage == "本月预算已用 3000000000%" && display().progress == 100)
    write(JSONObject(sample).put("today_expense_cents", -8L))
    check(display().today == "-¥0.08")
    write(JSONObject(sample).put("today_expense_cents", Long.MIN_VALUE))
    check(display().today == "-¥92233720368547758.08")
    update.getJSONObject("budget").put("monthly_limit_cents", 0).put("status", "unset")
    write(update)
    check(display().usage == "未设置预算" && display().progress == 0)
    update.getJSONObject("alerts").put("expired_count", JSONObject().put("remark", "private"))
    check(runCatching { write(update) }.isFailure)
    repeat(2) {
        check(LedgerWidgetSnapshot.write(store, ""))
        check(store.getString("widget_bundle_json", null) == null)
        empty()
    }
    for (invalid in listOf("{}", "{", """{"today_expense_cents":42}""")) {
        store.edit().putString("widget_bundle_json", invalid).apply()
        empty()
    }
    write(JSONObject(sample))
    check(display() == initial)
    check(!LedgerWidgetSnapshot.write(memoryStore { false }, ""))
    println("PASS Android widget contract, filtering, validation, overwrite, progress, clear, corrupt cache, recovery and commit failure")
}
