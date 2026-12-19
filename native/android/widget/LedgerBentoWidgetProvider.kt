package com.skyapp.personalledger.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import com.skyapp.personalledger.R
import org.json.JSONObject
import java.math.BigDecimal

class LedgerBentoWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val raw = context.getSharedPreferences("ledger_widget_v2", Context.MODE_PRIVATE)
            .getString("widget_bundle_json", null)
        val data = raw?.let { runCatching { JSONObject(it) }.getOrNull() }
        val budget = data?.optJSONObject("budget")
        val percent = budget?.optInt("usage_percent") ?: 0
        val alerts = data?.optJSONObject("alerts")
        fun action(route: String) = PendingIntent.getActivity(
            context, 0, Intent(Intent.ACTION_VIEW, Uri.parse("personalledger://$route"))
                .setPackage(context.packageName), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val views = RemoteViews(context.packageName, R.layout.widget_ledger_bento).apply {
            setTextViewText(R.id.today, if (data == null) "打开账本同步" else
                "¥" + BigDecimal.valueOf(data.getLong("today_expense_cents"), 2).toPlainString())
            setTextViewText(R.id.alerts, "临期 ${alerts?.optInt("expiring_soon_count") ?: "—"}")
            setTextViewText(R.id.usage, if ((budget?.optLong("monthly_limit_cents") ?: 0L) > 0)
                "本月预算已用 $percent%" else "未设置预算")
            setProgressBar(R.id.progress, 100, percent.coerceIn(0, 100), false)
            setOnClickPendingIntent(R.id.quick, action("quick-add"))
            setOnClickPendingIntent(R.id.ai, action("ai-quick-entry"))
        }
        manager.updateAppWidget(ids, views)
    }
}
