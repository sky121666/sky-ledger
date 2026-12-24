import { Capacitor } from "@capacitor/core"
import { syncAndroidAppearance } from "./android"
import { isDesktop, syncDesktopAppearance } from "./desktopBridge"
import { ledgerPlugin } from "./ledgerNative"

type Appearance = { mode: "system" | "light" | "dark"; dark: boolean; theme: "stone" | "zinc" }
const widget = ledgerPlugin as typeof ledgerPlugin & { setAppearance: (opts: Appearance) => Promise<void> }
let lastKey = ""

export async function syncNativeAppearance(opts: { mode?: Appearance["mode"]; dark: boolean; theme?: string }) {
  const { dark } = opts
  const mode = opts.mode ?? (dark ? "dark" : "light")
  const theme = opts.theme === "zinc" ? "zinc" : "stone"
  const platform = isDesktop() ? "desktop" : Capacitor.getPlatform?.()
  // Android 启动时仅知道实际明暗，旧调用不应覆盖原生保存的模式。
  const key = [platform, platform === "android" ? opts.mode : mode, dark, theme].join(":")
  if (key === lastKey) return
  lastKey = key
  try {
    if (platform === "desktop") await syncDesktopAppearance(mode, dark, theme)
    else if (platform === "ios") await widget.setAppearance({ mode, dark, theme })
    else if (platform === "android") await syncAndroidAppearance(dark, theme, opts.mode)
  } catch {
    // 老版本原生壳可能尚未提供外观接口。
    if (lastKey === key) lastKey = ""
  }
}
