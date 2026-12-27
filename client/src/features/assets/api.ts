import { useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { accountKindLabels, notify } from "@/core"
import { api } from "@/platform/bridge"
import type { Account } from "@/types/api"

export type Quote = { currency: string; rate_e8: number; rate_on: string; source: string }
export type Rate = Quote & { id: number; version: number }
export type Rates = { base_currency: string; items: Rate[] }
export type LiveRates = { base_currency: string; updated_at: string; rates: Record<string, number> }

export function fetchLiveRates(base: string): Promise<LiveRates> {
  return api("rates/live?base=" + encodeURIComponent(base))
}
export const fxKinds = { expense: "支出", income: "收入", exchange: "购汇", redeem: "兑回" }
export const tradeKinds = { buy: "买入", sell: "卖出", price: "更新价格" }
export type FxKind = keyof typeof fxKinds
export type TradeKind = keyof typeof tradeKinds

type Entry = {
  id: number
  account_id: number
  cash_account_id: number | null
  occurred_on: string
  created_at: string
  transaction_id: number | null
  adjustment_id: number | null
  amount_cents: number
  adjustment_cents: number
}

type Totals = {
  cost_cents: number
  market_cents: number
  realized_cents: number
  unrealized_cents: number
  fees_cents: number
}

export type Position = Totals & {
  symbol: string
  quantity_micros: number
  price_cents: number
  valued_on: string
}

export type AssetBook = {
  account_id: number
  fx_version: number
  trade_version: number
  totals: Totals
  balances: Record<string, {
    currency: string
    original_cents: number
    cost_cents: number
    realized_cents: number
    updated_on: string
  }>
  positions: Record<string, Position>
  entries: (Entry & Quote & { kind: FxKind; original_cents: number; remark: string })[]
  events: (Entry & { kind: TradeKind; symbol: string; quantity_micros: number; price_cents: number; fee_cents: number })[]
}

export type AccountContext = { book: AssetBook; account: Account; cash: Account[] }

export function accountOptions(items: Account[]) {
  return items.map((a) => ({ value: String(a.id), label: a.name + " · " + accountKindLabels[a.type] }))
}

export function isAsset(a: Account) {
  return a.type !== "credit" && a.type !== "loan"
}

export function useAssets<T>(path: string) {
  return useQuery<T>({
    queryKey: [path],
    enabled: Boolean(path),
    queryFn: () => api(path),
    refetchOnMount: "always",
    retry: false,
  })
}

export function useAssetWrite(version?: number) {
  const client = useQueryClient()
  const ref = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  // 响应中断时订单可能已经入账。刷新后不能用新版本重发旧表单。
  const [submitted, setSubmitted] = useState<number>()
  const changed = submitted !== undefined && submitted !== version
  function reset() {
    setSubmitted(undefined)
    setError("")
  }
  async function save(path: string, payload?: object, method = "POST") {
    if (ref.current || changed) return false
    ref.current = true
    setBusy(true)
    setError("")
    try {
      await api("assets/" + path, method, payload)
      await client.invalidateQueries({
        predicate: ({ queryKey: [k] }) => typeof k === "string" &&
          /^(assets|accounts|net-worth|transactions|widgets|analytics|budgets|liabilities|tags|history|plans|insights|yearly|bank)/.test(k),
      })
      reset()
      notify("已保存")
      return true
    } catch (e) {
      setSubmitted(version)
      setError(e instanceof TypeError ? "网络中断，请刷新并核对记录后再试" : e instanceof Error ? e.message : "无法保存，请重试")
      return false
    } finally {
      ref.current = false
      setBusy(false)
    }
  }
  return { busy, error, save, changed, reset }
}
