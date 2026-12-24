package com.skyapp.skyledger.platform

import android.Manifest
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.view.View
import android.view.WindowManager
import android.webkit.WebView
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.WebViewListener
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.skyapp.skyledger.R
import kotlin.math.ceil

private const val LAN = "localNetwork"

@CapacitorPlugin(
    name = "LedgerAndroid",
    permissions = [Permission(alias = LAN, strings = [Manifest.permission.ACCESS_LOCAL_NETWORK])]
)
class LedgerAndroidPlugin : Plugin() {
    private val preferences by lazy { context.getSharedPreferences("ledger_appearance_v1", Context.MODE_PRIVATE) }
    private var mode = "system"
    private var dark = false
    private var zinc = false
    private var safeArea: Insets? = null
    private val contentView get() = activity.findViewById<View>(android.R.id.content)

    override fun load() {
        super.load()
        activity.runOnUiThread {
            mode = preferences.getString("mode", "system") ?: "system"
            dark = if (mode == "system") isNight(context.resources.configuration)
                   else preferences.getBoolean("dark", mode == "dark")
            zinc = preferences.getString("theme", "stone") == "zinc"
            updateNightMode()
            clampTextZoom()
            applyAppearance()
            installInsets(contentView)
            // MainActivity enables edge-to-edge after super.onCreate, overriding bar and cutout settings.
            activity.window.decorView.post {
                configureWindow()
                applyAppearance()
                ViewCompat.requestApplyInsets(contentView)
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun configureWindow() {
        val window = activity.window
        if (Build.VERSION.SDK_INT >= 28) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= 30)
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                else WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        if (Build.VERSION.SDK_INT >= 29) {
            window.isStatusBarContrastEnforced = false
            window.isNavigationBarContrastEnforced = false
        }
    }

    private fun clampTextZoom() {
        bridge.webView.settings.apply { textZoom = textZoom.coerceIn(90, 115) }
    }

    private fun installInsets(content: View) {
        val bars = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
        val keyboard = WindowInsetsCompat.Type.ime()
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val sys = insets.getInsets(bars)
            val ime = insets.getInsets(keyboard)
            val imeVisible = insets.isVisible(keyboard)
            view.setPadding(0, 0, 0, if (imeVisible) ime.bottom else 0)
            val density = view.resources.displayMetrics.density
            fun css(px: Int) = ceil(px / density).toInt()
            val next = Insets.of(css(sys.left), css(sys.top), css(sys.right), if (imeVisible) 0 else css(sys.bottom))
            if (safeArea != next) {
                safeArea = next
                injectInsets(bridge.webView)
            }
            WindowInsetsCompat.Builder(insets).setInsets(bars, Insets.NONE).build()
        }
        bridge.addWebViewListener(object : WebViewListener() {
            override fun onPageCommitVisible(view: WebView, url: String) = injectInsets(view)
            // Capacitor forwards WebViewClient.onPageFinished to onPageLoaded.
            override fun onPageLoaded(webView: WebView) = injectInsets(webView)
        })
        ViewCompat.requestApplyInsets(content)
    }

    private fun injectInsets(webView: WebView) {
        val area = safeArea ?: return
        webView.evaluateJavascript("""
            (() => {
                const style = document.documentElement.style;
                style.setProperty("--safe-area-inset-top", "${area.top}px");
                style.setProperty("--safe-area-inset-right", "${area.right}px");
                style.setProperty("--safe-area-inset-bottom", "${area.bottom}px");
                style.setProperty("--safe-area-inset-left", "${area.left}px");
            })();
        """.trimIndent(), null)
    }

    @PluginMethod fun setAppearance(call: PluginCall) {
        activity.runOnUiThread {
            dark = call.getBoolean("dark") == true
            zinc = call.getString("theme") == "zinc"
            // The early WebView call only knows resolved colors. Preserve the saved system preference.
            when (val value = call.getString("mode")) {
                "system", "light", "dark" -> {
                    mode = value
                    preferences.edit().putString("mode", mode).putBoolean("dark", dark)
                        .putString("theme", if (zinc) "zinc" else "stone").apply()
                    updateNightMode()
                }
            }
            applyAppearance()
            call.resolve()
        }
    }

    private fun updateNightMode() {
        val target = when (mode) {
            "system" -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
            "dark" -> AppCompatDelegate.MODE_NIGHT_YES
            else -> AppCompatDelegate.MODE_NIGHT_NO
        }
        if (AppCompatDelegate.getDefaultNightMode() != target) AppCompatDelegate.setDefaultNightMode(target)
    }

    private fun isNight(config: Configuration) =
        (config.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun applyAppearance() {
        val window = activity.window
        val background = when {
            dark && zinc -> R.color.ledger_zinc_dark
            dark -> R.color.ledger_stone_dark
            zinc -> R.color.ledger_zinc_light
            else -> R.color.ledger_stone_light
        }
        window.decorView.setBackgroundColor(context.getColor(background))
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    override fun handleOnConfigurationChanged(newConfig: Configuration) {
        clampTextZoom()
        ViewCompat.requestApplyInsets(contentView)
        if (mode == "system") dark = isNight(newConfig)
        // Capacitor SystemBars posts its own system-theme reset. Apply after it in either plugin order.
        val decor = activity.window.decorView
        decor.post { decor.post { applyAppearance() } }
    }

    private fun hasLocalNetwork() = Build.VERSION.SDK_INT < 37 ||
        context.applicationInfo.targetSdkVersion < 37 || getPermissionState(LAN) == PermissionState.GRANTED

    @PluginMethod fun requestLocalNetwork(call: PluginCall) {
        activity.runOnUiThread {
            if (hasLocalNetwork()) localNetworkResult(call)
            else requestPermissionForAlias(LAN, call, "localNetworkResult")
        }
    }

    @PermissionCallback private fun localNetworkResult(call: PluginCall) {
        call.resolve(JSObject().apply { put("granted", hasLocalNetwork()) })
    }
}
