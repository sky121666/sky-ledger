import { App } from "@capacitor/app"
import { Capacitor, registerPlugin } from "@capacitor/core"
import { isTauri, invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
const plugin = registerPlugin<{
  syncWidgetBundle: (args: { json: string }) => Promise<void>
  authenticateBiometric: () => Promise<{ authenticated: boolean }>
}>("LedgerWidget")
export const mobile = Capacitor.isNativePlatform()
export const native = isTauri() || mobile
export const unlock = async () => (await plugin.authenticateBiometric()).authenticated
export function isQuickUrl(url: string) {
  return url === "personalledger://quick-add" || url === "personalledger://ai-quick-entry"
}
export function onQuick(fn: () => void) {
  if (mobile) {
    let active = true
    function open(event?: { url: string }) {
      if (active && event && isQuickUrl(event.url)) fn()
    }
    const stop = App.addListener("appUrlOpen", open).catch(() => undefined)
    void App.getLaunchUrl()
      .then(open)
      .catch(() => undefined)
    return () => {
      active = false
      void stop.then((handle) => handle?.remove())
    }
  }
  if (!isTauri()) return
  const stop = listen("ledger:quick-add", fn).catch(() => undefined)
  return () => {
    void stop.then((f) => f?.())
  }
}
export const server = () => (native ? localStorage.getItem("server") || "" : "")
export function connect(value: string) {
  const url = new URL(value)
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw Error("请输入有效的 HTTP 或 HTTPS 地址")
  if (server() !== url.origin) sessionStorage.removeItem("token")
  localStorage.setItem("server", url.origin)
  location.reload()
}
export async function syncWidgetBundle(bundle: unknown) {
  const json = bundle ? JSON.stringify(bundle) : ""
  try {
    if (isTauri()) await invoke("sync_widget_bundle", { json })
    else if (mobile) await plugin.syncWidgetBundle({ json })
  } catch {
    /* optional extension */
  }
}
export async function request(path: string, method = "GET", data?: unknown, key?: string) {
  const headers = new Headers()
  if (data !== undefined) headers.set("Content-Type", "application/json")
  if (key) headers.set("Idempotency-Key", key)
  const token = sessionStorage.getItem("token")
  if (native && token) headers.set("Authorization", "Bearer " + token)
  const res = await fetch(server() + "/api/v1/" + path, {
    method,
    headers,
    credentials: native ? "omit" : "same-origin",
    body: data instanceof Blob ? data : JSON.stringify(data),
  })
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("auth/login")) window.dispatchEvent(new Event("expired"))
    throw Error((await res.json().catch(() => null))?.error?.message || "请求失败 " + res.status)
  }
  return res
}
export async function api(path: string, method = "GET", data?: unknown, key?: string) {
  return (await request(path, method, data, key)).json()
}
export async function download(path: string, name: string) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(await (await request(path)).blob())
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}
const prefix = (user: number) => "ledger:" + server() + ":" + user + ":"
export async function record(data: object, user: number, key: string) {
  try {
    await api("transactions", "POST", data, key)
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    localStorage.setItem(prefix(user) + key, JSON.stringify(data))
    return "已离线保存，联网后同步"
  }
}
export async function flush(user: number) {
  const start = prefix(user)
  for (const id of Object.keys(localStorage).filter((k) => k.startsWith(start))) {
    const data = localStorage.getItem(id)
    if (data) {
      await api("transactions", "POST", JSON.parse(data), id.slice(start.length))
      localStorage.removeItem(id)
    }
  }
}
