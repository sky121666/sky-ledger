package com.skyapp.personalledger.bridge

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import com.getcapacitor.*
import com.getcapacitor.annotation.CapacitorPlugin
import com.skyapp.personalledger.notification.PendingPayments
import com.skyapp.personalledger.widget.LedgerBentoWidgetProvider
import org.json.JSONObject

@CapacitorPlugin(name = "LedgerWidget")
class LedgerNativePlugin : Plugin() {
    @PluginMethod fun syncWidgetBundle(call: PluginCall) {
        try {
            val raw = call.getString("json") ?: call.getObject("bundle")?.toString()
                ?: return call.reject("缺少快照")
            val store = context.getSharedPreferences("ledger_widget_v2", Context.MODE_PRIVATE).edit()
            if (raw.isEmpty()) store.remove("widget_bundle_json") else {
                val src = JSONObject(raw)
                fun pick(obj: JSONObject, keys: String) = JSONObject().apply {
                    keys.split(' ').forEach { put(it, obj.get(it)) }
                }
                val snapshot = pick(src, "month updated_at today_expense_cents month_income_cents month_expense_cents month_balance_cents")
                snapshot.put("budget", pick(src.getJSONObject("budget"),
                    "monthly_limit_cents spent_cents remaining_cents usage_percent month_progress_percent days_remaining daily_available_cents status"))
                snapshot.put("alerts", pick(src.getJSONObject("alerts"),
                    "expiring_soon_count expired_count restock_count upcoming_bills_count"))
                snapshot.getLong("today_expense_cents")
                store.putString("widget_bundle_json", snapshot.toString())
            }
            store.apply()
            val component = ComponentName(context, LedgerBentoWidgetProvider::class.java)
            val ids = AppWidgetManager.getInstance(context).getAppWidgetIds(component)
            context.sendBroadcast(Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
                .setComponent(component).putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids))
            call.resolve()
        } catch (e: Exception) { call.reject("无法同步小组件", e) }
    }

    @PluginMethod fun authenticateBiometric(call: PluginCall) {
        activity.runOnUiThread {
            val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(context),
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        call.resolve(JSObject().apply { put("authenticated", true) })
                    }
                    override fun onAuthenticationError(code: Int, message: CharSequence) {
                        call.resolve(JSObject().apply { put("authenticated", false) })
                    }
                })
            prompt.authenticate(BiometricPrompt.PromptInfo.Builder().setTitle("解锁个人账本")
                .setNegativeButtonText("取消").build())
        }
    }

    @PluginMethod fun drainPendingNotifications(call: PluginCall) {
        call.resolve(JSObject().apply { put("items", PendingPayments.drain(context)) })
    }
}
