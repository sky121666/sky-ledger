package dev.mygo

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Build
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.math.ceil

class SkyLedgerMobilePlugin : MyGoPlugin {
    companion object {
        // Reuses the SharedPreferences schema of native/android PaymentNotificationService & Parser.
        private const val PREFS_NAME = "ledger_pending_v2"
        private const val KEY_ACTIVE_SCOPE = "active_scope"
        private const val KEY_BOUND_AT = "bound_at"
        private const val APK_MIME_TYPE = "application/vnd.android.package-archive"
        private const val APK_UPDATE_DIR = "updates"
        private const val APK_UPDATE_FILE = "sky-ledger-update.apk"
        private const val MAX_APK_BYTES = 256L * 1024L * 1024L
        private val VALID_CENTS = 1L..9_007_199_254_740_991L
        private val ALLOWED_EXTERNAL_SCHEMES = setOf("https", "http", "itms-apps", "itms-beta")
    }

    private val lock = Any()

    override fun call(method: String, args: JSONObject, reply: PluginReply) {
        when (method) {
            "setPendingNotificationScope" -> handleSetScope(args, reply)
            "peekPendingNotifications" -> handlePeek(args, reply)
            "ackPendingNotifications" -> handleAck(args, reply)
            "safeArea" -> handleSafeArea(reply)
            "printPage" -> handlePrintPage(args, reply)
            "installApk" -> handleInstallApk(args, reply)
            "openExternalUrl" -> handleOpenExternalUrl(args, reply)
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

    private fun handleInstallApk(args: JSONObject, reply: PluginReply) {
        val rawUrl = args.optString("url", "").trim()
        val expectedSha256 = args.optString("sha256", "").trim().lowercase()
        val parsedUri = Uri.parse(rawUrl)
        val scheme = parsedUri.scheme?.lowercase()
        if (rawUrl.isEmpty() || (scheme != "https" && scheme != "http") || parsedUri.host.isNullOrEmpty()) {
            reply.failure(PluginFailure("InvalidArgs", "valid http(s) APK url is required"))
            return
        }
        if (expectedSha256.isNotEmpty() && !expectedSha256.matches(Regex("^[0-9a-f]{64}$"))) {
            reply.failure(PluginFailure("InvalidArgs", "sha256 must be a 64-character hex digest"))
            return
        }

        val context = PluginHost.context
        Thread {
            var tempFile: File? = null
            try {
                val updatesDir = File(context.cacheDir, APK_UPDATE_DIR)
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    reply.failure(PluginFailure("IOError", "failed to create updates cache directory"))
                    return@Thread
                }
                val apkFile = File(updatesDir, APK_UPDATE_FILE)
                tempFile = File(updatesDir, "$APK_UPDATE_FILE.part")

                val actualSha256 = downloadApk(rawUrl, tempFile)
                if (expectedSha256.isNotEmpty() && actualSha256 != expectedSha256) {
                    tempFile.delete()
                    reply.failure(PluginFailure("IntegrityError", "APK SHA-256 mismatch"))
                    return@Thread
                }
                if (apkFile.exists()) {
                    apkFile.delete()
                }
                if (!tempFile.renameTo(apkFile)) {
                    tempFile.copyTo(apkFile, overwrite = true)
                    tempFile.delete()
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                    !context.packageManager.canRequestPackageInstalls()
                ) {
                    val settingsIntent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${context.packageName}")
                    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    (PluginHost.activity ?: context).startActivity(settingsIntent)
                    reply.success(JSONObject().put("status", "permission_required"))
                    return@Thread
                }

                val apkUri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.mygo.files",
                    apkFile
                )
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(apkUri, APK_MIME_TYPE)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                (PluginHost.activity ?: context).startActivity(installIntent)
                reply.success(JSONObject().put("status", "installer_launched"))
            } catch (e: Exception) {
                tempFile?.delete()
                reply.failure(PluginFailure("InstallFailed", e.message ?: e.javaClass.simpleName))
            }
        }.start()
    }

    private fun downloadApk(rawUrl: String, destination: File): String {
        val conn = (URL(rawUrl).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = true
            connectTimeout = 15_000
            readTimeout = 60_000
            setRequestProperty("Accept", "application/octet-stream")
        }
        try {
            val code = conn.responseCode
            if (code !in 200..299) {
                throw IllegalStateException("APK download failed with HTTP $code")
            }
            val digest = MessageDigest.getInstance("SHA-256")
            var totalBytes = 0L
            conn.inputStream.use { input ->
                FileOutputStream(destination).use { output ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        totalBytes += n
                        if (totalBytes > MAX_APK_BYTES) {
                            throw IllegalStateException("APK exceeds maximum allowed size")
                        }
                        digest.update(buf, 0, n)
                        output.write(buf, 0, n)
                    }
                    output.flush()
                }
            }
            if (totalBytes == 0L) {
                throw IllegalStateException("downloaded APK is empty")
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        } finally {
            conn.disconnect()
        }
    }

    private fun handleOpenExternalUrl(args: JSONObject, reply: PluginReply) {
        val rawUrl = args.optString("url", "").trim()
        val uri = Uri.parse(rawUrl)
        val scheme = uri.scheme?.lowercase()
        if (rawUrl.isEmpty() || scheme == null || scheme !in ALLOWED_EXTERNAL_SCHEMES || uri.host.isNullOrEmpty()) {
            reply.failure(PluginFailure("InvalidArgs", "unsupported external url scheme"))
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            (PluginHost.activity ?: PluginHost.context).startActivity(intent)
            reply.success(JSONObject().put("opened", true))
        } catch (e: Exception) {
            reply.failure(PluginFailure("OpenFailed", e.message ?: e.javaClass.simpleName))
        }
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
