package com.skyapp.skyledger.widget

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject
import java.math.BigDecimal

internal object LedgerWidgetSnapshot {
    private const val KEY = "widget_bundle_json"
    fun preferences(context: Context): SharedPreferences =
        context.getSharedPreferences("ledger_widget_v2", Context.MODE_PRIVATE)

    // getLong/optInt coerce strings, silently truncate fractional cents and narrow large percentages.
    private fun select(source: JSONObject, keys: String) = JSONObject().apply {
        for (key in keys.split(' ')) {
            val value = source.get(key)
            when (key) {
                "month", "updated_at", "status" -> require(value is String)
                else -> require(value is Int || value is Long)
            }
            put(key, value)
        }
    }

    private fun snapshot(raw: String): JSONObject {
        val source = JSONObject(raw)
        return select(source, "month updated_at today_expense_cents month_income_cents month_expense_cents month_balance_cents")
            .put("budget", select(source.getJSONObject("budget"),
                "monthly_limit_cents spent_cents remaining_cents usage_percent month_progress_percent days_remaining daily_available_cents status"))
            .put("alerts", select(source.getJSONObject("alerts"),
                "expiring_soon_count expired_count restock_count upcoming_bills_count"))
    }

    fun write(store: SharedPreferences, raw: String): Boolean {
        val editor = store.edit()
        if (raw.isEmpty()) editor.remove(KEY) else editor.putString(KEY, snapshot(raw).toString())
        return editor.commit()
    }

    data class Display(val today: String, val alerts: String, val usage: String, val progress: Int)

    private fun money(cents: Long): String {
        val text = BigDecimal.valueOf(cents, 2).abs().toPlainString()
        return if (cents < 0) "-¥$text" else "¥$text"
    }

    fun read(store: SharedPreferences): Display {
        val empty = Display("打开 sky账本同步", "", "", 0)
        val data = runCatching { store.getString(KEY, null)?.let(::snapshot) }.getOrNull() ?: return empty
        val budget = data.getJSONObject("budget")
        val hasLimit = budget.getLong("monthly_limit_cents") > 0
        val percent = if (hasLimit) budget.getLong("usage_percent") else 0L
        return Display(
            money(data.getLong("today_expense_cents")),
            "临期 ${data.getJSONObject("alerts").getLong("expiring_soon_count")}",
            if (hasLimit) "本月预算已用 $percent%" else "未设置预算",
            percent.coerceIn(0L, 100L).toInt()
        )
    }
}
