package com.skyapp.skyledger.bridge

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.os.Build
import android.print.PrintAttributes
import android.print.PrintManager
import android.view.HapticFeedbackConstants
import android.view.View
import android.webkit.WebView
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import com.getcapacitor.*
import com.getcapacitor.annotation.CapacitorPlugin
import com.skyapp.skyledger.notification.PendingPayments
import com.skyapp.skyledger.widget.LedgerBentoWidgetProvider
import com.skyapp.skyledger.widget.LedgerWidgetSnapshot

@CapacitorPlugin(name = "LedgerWidget")
class LedgerNativePlugin : Plugin() {
    companion object {
        private val softwareWebView = needsSoftwareWebView(Build.VERSION.SDK_INT, Build.HARDWARE, Build.PRODUCT)
        private var prepared = false

        // Software draws can outrun the recorded viewport during a fling. This
        // process-wide opt-in must precede the first WebView, even on recreation.
        @JvmStatic fun prepareWebView() {
            if (!softwareWebView || prepared) return
            WebView.enableSlowWholeDocumentDraw()
            prepared = true
        }
    }

    private lateinit var documents: DocumentSaver

    override fun load() {
        if (softwareWebView) {
            bridge.webView.setLayerType(View.LAYER_TYPE_SOFTWARE, null)
        }
        documents = DocumentSaver(bridge)
    }

    override fun handleOnDestroy() {
        documents.destroy()
    }

    @PluginMethod fun haptic(call: PluginCall) {
        activity.runOnUiThread {
            val constant = when (call.getString("style")) {
                "success" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.CONTEXT_CLICK
                "medium" -> HapticFeedbackConstants.CONTEXT_CLICK
                else -> HapticFeedbackConstants.CLOCK_TICK
            }
            bridge.webView.performHapticFeedback(constant)
            call.resolve()
        }
    }

    @PluginMethod fun saveFile(call: PluginCall) = documents.save(call)

    @PluginMethod fun printPage(call: PluginCall) {
        val name = call.getString("name")?.takeIf { it.isNotBlank() }
            ?: return call.reject("缺少打印任务名称")
        activity.runOnUiThread {
            try {
                check(!activity.isFinishing && !activity.isDestroyed)
                val manager = checkNotNull(activity.getSystemService(PrintManager::class.java))
                val adapter = bridge.webView.createPrintDocumentAdapter(name)
                val job = manager.print(name, adapter, PrintAttributes.Builder().build())
                call.returnStatus(if (job.isCancelled) "cancelled" else "presented")
            } catch (_: Exception) {
                call.reject("无法打开系统打印面板")
            }
        }
    }

    @PluginMethod fun syncWidgetBundle(call: PluginCall) {
        try {
            val raw = call.getString("json") ?: call.getObject("bundle")?.toString()
                ?: return call.reject("缺少快照")
            val saved = LedgerWidgetSnapshot.write(LedgerWidgetSnapshot.preferences(context), raw)
            val component = ComponentName(context, LedgerBentoWidgetProvider::class.java)
            val ids = AppWidgetManager.getInstance(context).getAppWidgetIds(component)
            context.sendBroadcast(Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
                .setComponent(component).putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids))
            if (saved) call.resolve() else call.reject("无法保存小组件快照")
        } catch (e: Exception) { call.reject("无法同步小组件", e) }
    }

    @PluginMethod fun authenticateBiometric(call: PluginCall) {
        val authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG or
            BiometricManager.Authenticators.BIOMETRIC_WEAK
        val status = BiometricManager.from(context).canAuthenticate(authenticators)
        if (status != BiometricManager.BIOMETRIC_SUCCESS) {
            call.resolve(JSObject().apply { put("authenticated", false) })
            return
        }
        activity.runOnUiThread {
            if (activity.isFinishing || activity.isDestroyed) {
                call.resolve(JSObject().apply { put("authenticated", false) })
                return@runOnUiThread
            }
            val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(context),
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        call.resolve(JSObject().apply { put("authenticated", true) })
                    }
                    override fun onAuthenticationError(code: Int, message: CharSequence) {
                        call.resolve(JSObject().apply { put("authenticated", false) })
                    }
                })
            prompt.authenticate(BiometricPrompt.PromptInfo.Builder()
                .setTitle("解锁 sky账本")
                .setAllowedAuthenticators(authenticators)
                .setNegativeButtonText("取消")
                .build())
        }
    }

    @PluginMethod fun setPendingNotificationScope(call: PluginCall) {
        try {
            val scope = call.getString("scope") ?: return call.reject("缺少支付提醒归属")
            PendingPayments.bind(PendingPayments.prefs(context), scope)
            call.resolve()
        } catch (e: Exception) { call.reject("无法绑定支付提醒", e) }
    }

    @PluginMethod fun peekPendingNotifications(call: PluginCall) {
        try {
            val scope = call.getString("scope") ?: return call.reject("缺少支付提醒归属")
            val items = PendingPayments.peek(PendingPayments.prefs(context), scope)
            call.resolve(JSObject().apply { put("scope", scope); put("items", items) })
        } catch (e: Exception) { call.reject("无法读取支付提醒", e) }
    }

    @PluginMethod fun ackPendingNotifications(call: PluginCall) {
        try {
            val scope = call.getString("scope") ?: return call.reject("缺少支付提醒归属")
            val hashes = call.getArray("hashes") ?: return call.reject("缺少支付提醒标识")
            val ids = (0 until hashes.length()).map { hashes.getString(it) }.toSet()
            PendingPayments.ack(PendingPayments.prefs(context), scope, ids)
            call.resolve()
        } catch (e: Exception) { call.reject("无法确认支付提醒", e) }
    }
}
