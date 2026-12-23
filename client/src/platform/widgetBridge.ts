import { invoke, isTauri } from "@tauri-apps/api/core"
import { isPrimaryBook, mobile, principalId, sessionCurrent, sessionVersion } from "./bookSession"
import { ledgerPlugin } from "./ledgerNative"

function unavailable(error: unknown) {
  const detail = error as { code?: string; message?: string } | null
  return detail?.code === "UNIMPLEMENTED" || /not implemented|unimplemented|app\s*group/i.test(detail?.message ?? String(error))
}

export function createWidgetSync(activeUser: () => number) {
  let pendingClear = false
  let revision = 0
  let widgetWrite: Promise<void> | undefined

  function resume() {
    if (pendingClear && document.visibilityState === "visible") void sync(null)
  }

  async function write(json: string) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (isTauri()) await invoke("sync_widget_bundle", { json })
        else if (mobile) await ledgerPlugin.syncWidgetBundle({ json })
      } catch (error) {
        if (json || unavailable(error)) return
        if (!attempt) continue
        pendingClear = true
        document.addEventListener("visibilitychange", resume)
        console.error("清除桌面小组件金额失败", error)
        window.dispatchEvent(new CustomEvent("widget-clear-failed"))
        return
      }
      if (!json && pendingClear) {
        pendingClear = false
        document.removeEventListener("visibilitychange", resume)
      }
      return
    }
  }

  async function sync(bundle: unknown): Promise<void> {
    const user = activeUser()
    const version = sessionVersion()
    const current = () => user > 0 && user === principalId() && user === activeUser() &&
      sessionCurrent() && sessionVersion() === version && isPrimaryBook()
    if (bundle && !current() && !pendingClear) return
    const json = bundle ? JSON.stringify(bundle) : ""
    const request = ++revision
    const previous = widgetWrite
    // 立即擦除旧快照。在途写入可能更晚完成，等它结束再清一次。
    const immediate = previous && !json ? write("") : undefined
    async function run() {
      if (previous) await Promise.all([previous, immediate])
      if (!json) return write("")
      if (pendingClear) await write("")
      if (!pendingClear && request === revision && current()) await write(json)
    }
    const next = run()
    widgetWrite = next
    await next
    if (widgetWrite === next) widgetWrite = undefined
  }

  return sync
}
