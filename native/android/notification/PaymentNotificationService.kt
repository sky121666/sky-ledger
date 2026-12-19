package com.skyapp.personalledger.notification

import android.app.Notification
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

class PaymentNotificationService : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val n = sbn.notification
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        val extras = n.extras
        val text = listOfNotNull(extras.getCharSequence(Notification.EXTRA_TITLE),
            extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))
            .joinToString("\n").take(1024)
        val payment = PaymentNotificationParser.parse(sbn.packageName, text, "${sbn.key}:${n.`when`}") ?: return
        PendingPayments.add(this, payment, sbn.packageName, sbn.postTime)
    }
}

object PendingPayments {
    private fun prefs(context: Context) = context.getSharedPreferences("ledger_pending_v2", Context.MODE_PRIVATE)

    @Synchronized fun add(context: Context, payment: PaymentNotificationParser.Payment, source: String, time: Long) {
        val store = prefs(context)
        val seen = store.getString("seen", "").orEmpty().split(',').filter(String::isNotEmpty)
        if (payment.hash in seen) return
        val queue = JSONArray(store.getString("queue", "[]")!!)
        queue.put(JSONObject().put("hash", payment.hash).put("amount_cents", payment.cents)
            .put("merchant", payment.merchant).put("source", source)
            .put("created_at", Instant.ofEpochMilli(time).toString()))
        if (queue.length() > 100) queue.remove(0)
        store.edit().putString("queue", queue.toString())
            .putString("seen", (seen + payment.hash).takeLast(256).joinToString(",")).apply()
    }

    @Synchronized fun drain(context: Context): JSONArray {
        val store = prefs(context)
        val queue = JSONArray(store.getString("queue", "[]")!!)
        store.edit().remove("queue").apply()
        return queue
    }
}
