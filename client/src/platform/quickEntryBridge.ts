import { App } from "@capacitor/app"
import { isDesktop, onDesktopQuick } from "./desktopBridge"
import { mobile } from "./bookSession"

export function parseQuickUrl(url: string): "quick" | "ai" | null {
  if (url === "skyledger://quick-add") return "quick"
  if (url === "skyledger://ai-quick-entry") return "ai"
  return null
}

export function isQuickUrl(url: string) {
  return parseQuickUrl(url) !== null
}

export function onQuick(fn: (mode: "quick" | "ai") => void) {
  if (mobile) {
    let active = true
    let received = false
    function open(event?: { url: string }) {
      const mode = event && parseQuickUrl(event.url)
      if (!active || !mode) return
      received = true
      fn(mode)
    }
    const stop = App.addListener("appUrlOpen", open).catch(() => undefined)
    // iOS 会保留最近一次 URL。已收到实时事件时，迟到的启动结果不能再打开抽屉。
    void App.getLaunchUrl()
      .then((event) => { if (!received) open(event) })
      .catch(() => undefined)
    return () => {
      active = false
      void stop.then((handle) => handle?.remove())
    }
  }
  if (!isDesktop()) return
  return onDesktopQuick(fn)
}
