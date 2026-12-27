package dev.mygo

import android.app.Notification
import android.content.Context
import android.content.SharedPreferences
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

class PaymentNotificationService : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val n = sbn.notification
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        val payment = try {
            val extras = n.extras ?: return
            val text = listOfNotNull(
                extras.getCharSequence(Notification.EXTRA_TITLE),
                extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT)
            ).joinToString("\n").take(1024)
            PaymentNotificationParser.parse(sbn.packageName, text, "${sbn.key}:${n.`when`}")
        } catch (_: RuntimeException) {
            // 第三方通知格式异常时只丢弃当前通知，不记录可能含支付信息的原文或异常。
            return
        } ?: return
        PendingPayments.add(PendingPayments.prefs(this), payment, sbn.packageName, sbn.postTime, n.`when`)
    }
}

object PendingPayments {
    const val PREFS_NAME = "ledger_pending_v2"
    private const val KEY_ACTIVE_SCOPE = "active_scope"
    private const val KEY_BOUND_AT = "bound_at"

    fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @Synchronized fun bind(store: SharedPreferences, scope: String) {
        val edit = store.edit()
        if (scope.isEmpty()) edit.remove(KEY_ACTIVE_SCOPE).remove(KEY_BOUND_AT)
        else if (scope != store.getString(KEY_ACTIVE_SCOPE, null)) {
            edit.putString(KEY_ACTIVE_SCOPE, scope).putLong(KEY_BOUND_AT, System.currentTimeMillis())
        }
        // commit 失败时内存中的作用域也可能已变更，重试仍需提交到磁盘。
        check(edit.commit())
    }

    // 旧 queue 与 seen 无采集时身份，永不读取或分配给当前登录人。
    private fun queue(store: SharedPreferences, scope: String): JSONArray {
        val saved = JSONArray(store.getString("queue:$scope", "[]") ?: "[]")
        val items = JSONArray()
        // 旧版可写入前端无法精确接收的金额。读取不落盘，后续入队或确认时才剔除这些项。
        for (i in 0 until saved.length()) {
            val item = saved.optJSONObject(i) ?: continue
            val cents = when (val value = item.opt("amount_cents")) {
                is Int -> value.toLong()
                is Long -> value
                else -> continue
            }
            if (cents in PaymentNotificationParser.validCents) items.put(item)
        }
        return items
    }

    @Synchronized fun add(
        store: SharedPreferences,
        payment: PaymentNotificationParser.Payment,
        source: String,
        time: Long,
        originalTime: Long
    ) {
        if (payment.cents !in PaymentNotificationParser.validCents) return
        val scope = store.getString(KEY_ACTIVE_SCOPE, null) ?: return
        // 系统可能在切换身份后才投递之前已发布的通知。
        val since = store.getLong(KEY_BOUND_AT, Long.MAX_VALUE)
        if (scope.isEmpty() || time < since || (originalTime > 0 && originalTime < since)) return
        val seen = store.getString("seen:$scope", "").orEmpty().split(',').filter(String::isNotEmpty)
        if (payment.hash in seen) return
        val items = queue(store, scope)
        if (items.length() >= 100) return
        items.put(
            JSONObject()
                .put("hash", payment.hash)
                .put("amount_cents", payment.cents)
                .put("merchant", payment.merchant)
                .put("source", source)
                .put("created_at", Instant.ofEpochMilli(time).toString())
        )
        store.edit()
            .putString("queue:$scope", items.toString())
            .putString("seen:$scope", (seen + payment.hash).takeLast(256).joinToString(","))
            .apply()
    }

    @Synchronized fun peek(store: SharedPreferences, scope: String): JSONArray {
        require(scope.isNotEmpty() && scope == store.getString(KEY_ACTIVE_SCOPE, null))
        return queue(store, scope)
    }

    @Synchronized fun ack(store: SharedPreferences, scope: String, hashes: Set<String>) {
        val items = peek(store, scope)
        val keep = JSONArray()
        for (i in 0 until items.length()) {
            val item = items.getJSONObject(i)
            if (item.optString("hash", "") !in hashes) keep.put(item)
        }
        if (keep.length() != items.length()) {
            check(store.edit().putString("queue:$scope", keep.toString()).commit())
        }
    }
}
