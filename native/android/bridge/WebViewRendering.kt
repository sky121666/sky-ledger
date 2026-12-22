package com.skyapp.skyledger.bridge

// This Android 15 emulator repeats tiles when WebView composites a resized page.
internal fun needsSoftwareWebView(sdk: Int, hardware: String, product: String): Boolean =
    sdk == 35 && hardware == "ranchu" && product == "sdk_gphone64_arm64"
