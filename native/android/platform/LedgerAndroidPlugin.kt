package com.skyapp.skyledger.platform

import android.Manifest
import android.content.res.Configuration
import android.os.Build
import androidx.core.view.WindowCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.skyapp.skyledger.R

private const val LAN = "localNetwork"

@CapacitorPlugin(
    name = "LedgerAndroid",
    permissions = [Permission(alias = LAN, strings = [Manifest.permission.ACCESS_LOCAL_NETWORK])]
)
class LedgerAndroidPlugin : Plugin() {
    private var dark = false
    private var zinc = false

    @PluginMethod fun setAppearance(call: PluginCall) {
        activity.runOnUiThread {
            dark = call.getBoolean("dark") == true
            zinc = call.getString("theme") == "zinc"
            applyAppearance()
            call.resolve()
        }
    }

    private fun applyAppearance() {
        val window = activity.window
        val background = when {
            dark && zinc -> R.color.ledger_zinc_dark
            dark -> R.color.ledger_stone_dark
            zinc -> R.color.ledger_zinc_light
            else -> R.color.ledger_stone_light
        }
        // Older WebViews leave their insets to the decor view. Keep Capacitor's IME/inset listener.
        window.decorView.setBackgroundColor(context.getColor(background))
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    override fun handleOnConfigurationChanged(newConfig: Configuration) {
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
