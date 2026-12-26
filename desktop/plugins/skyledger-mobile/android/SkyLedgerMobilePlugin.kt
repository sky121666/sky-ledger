package dev.mygo

import android.content.Context
import android.content.SharedPreferences
import android.print.PrintAttributes
import android.print.PrintManager
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.ceil

class SkyLedgerMobilePlugin : MyGoPlugin {
    companion object {
        // Reuses the SharedPreferences schema of native/android PaymentNotificationService & Parser.
        private const val PREFS_NAME = "ledger_pending_v2"
        private const val KEY_ACTIVE_SCOPE = "active_scope"
        private const val KEY_BOUND_AT = "bound_at"
        private val VALID_CENTS = 1L..9_007_199_254_740_991L
    }

    private val lock = Any()

    override fun call(method: String, args: JSONObject, reply: PluginReply) {
        when (method) {
            "setPendingNotificationScope" -> handleSetScope(args, reply)
            "peekPendingNotifications" -> handlePeek(args, reply)
            "ackPendingNotifications" -> handleAck(args, reply)
            "safeArea" -> handleSafeArea(reply)
            "printPage" -> handlePrintPage(args, reply)
            else -> reply.failure(PluginFailure("NoMethod", method))
        }
    }

    private fun pendingPrefs(): SharedPreferences =
        PluginHost.context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun readValidQueue(store: SharedPreferences, scope: String): JSONArray {
        val saved = JSONArray(store.getString("queue:$scope", "[]") ?: "[]")
        val items = JSONArray()
        for (i in 0 until saved.length()) {
            val item = saved.optJSONObject(i) ?: continue
            val cents = when (val value = item.opt("amount_cents")) {
                is Int -> value.toLong()
                is Long -> value
                else -> continue
            }
            if (cents in VALID_CENTS) items.put(item)
        }
        return items
    }

    private fun handleSetScope(args: JSONObject, reply: PluginReply) {
        if (!args.has("scope")) {
            reply.failure(PluginFailure("InvalidArgs", "missing scope"))
            return
        }
        val scope = args.optString("scope", "")
        synchronized(lock) {
            val store = pendingPrefs()
            val edit = store.edit()
            if (scope.isEmpty()) {
                edit.remove(KEY_ACTIVE_SCOPE).remove(KEY_BOUND_AT)
            } else if (scope != store.getString(KEY_ACTIVE_SCOPE, null)) {
                edit.putString(KEY_ACTIVE_SCOPE, scope).putLong(KEY_BOUND_AT, System.currentTimeMillis())
            }
            if (!edit.commit()) {
                reply.failure(PluginFailure("IOError", "failed to commit pending notification scope"))
                return
            }
        }
        reply.success(JSONObject().put("scope", scope))
    }

    private fun handlePeek(args: JSONObject, reply: PluginReply) {
        val scope = args.optString("scope", "")
        if (scope.isEmpty()) {
            reply.failure(PluginFailure("InvalidArgs", "missing scope"))
            return
        }
        val items = synchronized(lock) {
            val store = pendingPrefs()
            if (scope != store.getString(KEY_ACTIVE_SCOPE, null)) {
                reply.failure(PluginFailure("ScopeMismatch", "scope is not active"))
                return
            }
            readValidQueue(store, scope)
        }
        reply.success(JSONObject().put("scope", scope).put("items", items))
    }

    private fun handleAck(args: JSONObject, reply: PluginReply) {
        val scope = args.optString("scope", "")
        val hashesArr = args.optJSONArray("hashes")
        if (scope.isEmpty() || hashesArr == null) {
            reply.failure(PluginFailure("InvalidArgs", "missing scope or hashes"))
            return
        }
        val hashes = HashSet<String>(hashesArr.length())
        for (i in 0 until hashesArr.length()) {
            hashes.add(hashesArr.optString(i, ""))
        }
        synchronized(lock) {
            val store = pendingPrefs()
            if (scope != store.getString(KEY_ACTIVE_SCOPE, null)) {
                reply.failure(PluginFailure("ScopeMismatch", "scope is not active"))
                return
            }
            val items = readValidQueue(store, scope)
            val keep = JSONArray()
            for (i in 0 until items.length()) {
                val item = items.getJSONObject(i)
                if (item.optString("hash", "") !in hashes) keep.put(item)
            }
            if (keep.length() != items.length() && !store.edit().putString("queue:$scope", keep.toString()).commit()) {
                reply.failure(PluginFailure("IOError", "failed to commit acknowledged notifications"))
                return
            }
        }
        reply.success(null)
    }

    private fun handleSafeArea(reply: PluginReply) {
        val activity = PluginHost.activity
        if (activity == null || activity.isFinishing || activity.isDestroyed) {
            reply.success(JSONObject().put("top", 0).put("right", 0).put("bottom", 0).put("left", 0))
            return
        }
        val decor = activity.window?.decorView
        val insets = decor?.let { ViewCompat.getRootWindowInsets(it) }
        val density = activity.resources.displayMetrics.density.coerceAtLeast(1f)
        fun css(px: Int) = ceil(px / density).toInt()
        if (insets == null) {
            reply.success(JSONObject().put("top", 0).put("right", 0).put("bottom", 0).put("left", 0))
            return
        }
        val bars = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
        val sys = insets.getInsets(bars)
        val imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
        reply.success(
            JSONObject()
                .put("top", css(sys.top))
                .put("right", css(sys.right))
                .put("bottom", if (imeVisible) 0 else css(sys.bottom))
                .put("left", css(sys.left))
        )
    }

    private fun handlePrintPage(args: JSONObject, reply: PluginReply) {
        val name = args.optString("name", "").trim().ifEmpty { "sky账本" }
        val activity = PluginHost.activity
        if (activity == null || activity.isFinishing || activity.isDestroyed) {
            reply.failure(PluginFailure("Unavailable", "Activity is not available for printing"))
            return
        }
        val webView = activity.window?.decorView?.let { findWebView(it) }
        if (webView == null) {
            reply.failure(PluginFailure("Unavailable", "Active WebView not found"))
            return
        }
        val manager = activity.getSystemService(PrintManager::class.java)
        if (manager == null) {
            reply.failure(PluginFailure("Unavailable", "PrintManager is unavailable"))
            return
        }
        val adapter = webView.createPrintDocumentAdapter(name)
        val job = manager.print(name, adapter, PrintAttributes.Builder().build())
        reply.success(JSONObject().put("status", if (job.isCancelled) "cancelled" else "presented"))
    }

    private fun findWebView(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) {
                val found = findWebView(view.getChildAt(i))
                if (found != null) return found
            }
        }
        return null
    }
}
