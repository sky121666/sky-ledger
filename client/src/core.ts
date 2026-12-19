import { createContext, useContext } from "react"
import { QueryClient, useQuery, QueryCache } from "@tanstack/react-query"
import { api } from "./platform/bridge"
export type Row = Record<string, any>
export function notify(message: string) {
  window.dispatchEvent(new CustomEvent("notice", { detail: message }))
}
export const client = new QueryClient({
  queryCache: new QueryCache({ onError: (e) => notify(e.message) }),
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
})
export function useData(path: string) {
  return useQuery<Row>({ queryKey: [path], queryFn: () => api(path), enabled: !!path }).data || {}
}
export function useItems(path: string): Row[] {
  return useData(path).items || []
}
export async function run(action: () => Promise<unknown>, done?: () => void) {
  try {
    const result = await action()
    done?.()
    notify(typeof result === "string" ? result : "操作成功")
    await client.invalidateQueries()
  } catch (e) {
    notify(String(e))
  }
}
export function save(path: string, data?: unknown, method = "POST", done?: () => void) {
  return run(() => api(path, method, data), done)
}
export function remove(path: string, done?: () => void) {
  if (confirm("确认删除？此操作无法撤销。")) return save(path, undefined, "DELETE", done)
}
export const today = () => {
  const d = new Date()
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
export const month = () => today().slice(0, 7)
export function cents(input: string) {
  if (!/^-?\d+(\.\d{1,2})?$/.test(input)) throw Error("金额最多保留两位小数")
  const [a, b = ""] = input.replace("-", "").split(".")
  const n = Number(a + b.padEnd(2, "0")) * (input.startsWith("-") ? -1 : 1)
  if (!Number.isSafeInteger(n)) throw Error("金额超出安全范围")
  return n
}
export function decimal(n: number) {
  if (!Number.isSafeInteger(n)) throw Error("无效金额")
  const digits = String(Math.abs(n)).padStart(3, "0")
  return (n < 0 ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2)
}
export const defaults = {
  theme: "stone",
  accent: "emerald",
  color_mode: "light",
  brand_title: "sky账本",
  brand_mode: "both",
  nav_mode: "top",
  hide_amounts: false,
  bento_widgets: ["monthly_flow", "budget", "spending", "recent", "net_worth", "accounts"],
}
export const Context = createContext({
  prefs: defaults,
  update: (_patch: Partial<typeof defaults>) => {},
  user: 0,
  quick: () => {},
})
export const useApp = () => useContext(Context)
export const types = { expense: "支出", income: "收入", transfer: "转账" }
export const options = (rows: Row[]) => Object.fromEntries(rows.map((r) => [r.id, r.name])) as Record<string, string>
