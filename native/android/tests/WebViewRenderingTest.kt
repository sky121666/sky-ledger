import com.skyapp.skyledger.bridge.needsSoftwareWebView

fun main() {
    val emulator = "sdk_gphone64_arm64"
    check(needsSoftwareWebView(35, "ranchu", emulator))
    check(!needsSoftwareWebView(35, "tensor", "oriole"))
    check(!needsSoftwareWebView(35, "tensor", emulator))
    check(!needsSoftwareWebView(35, "ranchu", "sdk_gphone64_x86_64"))
    check(!needsSoftwareWebView(34, "ranchu", emulator))
    check(!needsSoftwareWebView(36, "ranchu", emulator))
    println("6 WebView rendering checks passed")
}
