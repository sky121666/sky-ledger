import type { Location } from "react-router-dom"
import type { Account, Transaction } from "@/types/api"
import { selectTools, type ToolKey } from "./catalog"

const sources = new Map([
  ["/", "首页"], ["/ledger", "明细"], ["/accounts", "账户"], ["/budgets", "预算"],
  ["/settings", "设置"], ["/analytics", "统计"], ["/liabilities", "负债与借贷"], ["/inventory", "物品"],
])

// 来源页只保存在路由 state，与业务模块读取的 tx/account 分开。
export function toolOrigin({ pathname, search }: Pick<Location, "pathname" | "search">) {
  if (!sources.has(pathname)) return
  const params = new URLSearchParams(search)
  params.delete("action")
  return { origin: pathname, search: params.toString() }
}

export function readOrigin(state: unknown) {
  if (!state || typeof state !== "object" || !("origin" in state) || typeof state.origin !== "string") return
  const label = sources.get(state.origin)
  if (!label) return
  const search = "search" in state && typeof state.search === "string" ? state.search : ""
  return { label, to: { pathname: state.origin, search } }
}

function validId(id: number) {
  return Number.isSafeInteger(id) && id > 0
}

export function cleanContext(search: URLSearchParams) {
  const clean = new URLSearchParams(search)
  for (const name of ["tx", "account"]) {
    const ids = search.getAll(name)
    if (ids.length !== 1 || !/^[1-9]\d*$/.test(ids[0]) || !validId(Number(ids[0]))) clean.delete(name)
  }
  return clean
}

export function transactionTools(tx: Transaction) {
  if (!validId(tx.id) || tx._pending) return []
  const keys: ToolKey[] = ["files"]
  if (tx.type !== "transfer" && !tx.refund_of_id) keys.push("splits")
  if (tx.type === "expense" && !tx.refund_of_id) keys.push("sharing")
  if (tx.type !== "transfer" && !tx.refund_of_id && !tx.category_id && tx.remark?.trim()) keys.push("rules")
  return selectTools([...keys, "history"]).map((tool) => ({ ...tool, path: `${tool.path}?tx=${tx.id}` }))
}

export function accountTools(account: Account) {
  if (!validId(account.id) || account.is_archived) return []
  const keys: ToolKey[] = ["bank"]
  if (account.type === "credit") keys.unshift("cards")
  else if (account.type === "investment") keys.unshift("portfolio", "fx")
  else if (account.type !== "loan") keys.push("fx", "portfolio")
  return selectTools(keys).map((tool) => ({ ...tool, path: `${tool.path}?account=${account.id}` }))
}
