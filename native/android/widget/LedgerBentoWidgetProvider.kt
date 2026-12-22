package com.skyapp.skyledger.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import com.skyapp.skyledger.R

class LedgerBentoWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val data = LedgerWidgetSnapshot.read(LedgerWidgetSnapshot.preferences(context))
        fun action(route: String) = PendingIntent.getActivity(
            context, 0, Intent(Intent.ACTION_VIEW, Uri.parse("skyledger://$route"))
                .setPackage(context.packageName), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val views = RemoteViews(context.packageName, R.layout.widget_ledger_bento).apply {
            setTextViewText(R.id.today, data.today)
            setTextViewText(R.id.alerts, data.alerts)
            setTextViewText(R.id.usage, data.usage)
            setProgressBar(R.id.progress, 100, data.progress, false)
            setOnClickPendingIntent(R.id.quick, action("quick-add"))
            setOnClickPendingIntent(R.id.ai, action("ai-quick-entry"))
        }
        manager.updateAppWidget(ids, views)
    }
}
