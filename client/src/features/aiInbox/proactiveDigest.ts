import { useMemo, useState, useSyncExternalStore } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { invalidateTransactions, notify } from "@/core"
import { currentBook, isBookMember } from "@/platform/bookSession"
import { api } from "@/platform/bridge"
import type { InventoryResponse } from "@/types/api"
import type { ProactiveDigestItem, QuickAskDetail, QuickAskResult, RulePreviewItem, SubCandidate } from "./types"

export async function askLedgerQuick(question: string, use_ai = false): Promise<QuickAskResult> {
  if (isBookMember()) throw Error("当前账本不支持查账")
  const parsed: Omit<QuickAskResult, "answer"> = await api("ai/insight-intent", "POST", { question, use_ai })
  if (!parsed?.intent || isBookMember()) throw Error("无法解析问题")
  const answer: QuickAskResult["answer"] = await api("analytics/insights/query", "POST", parsed.intent)
  if (!Number.isSafeInteger(answer?.amount_cents)) throw Error("查账结果无效")
  return { ...parsed, answer: { ...answer, items: Array.isArray(answer.items) ? answer.items : [] } }
}

interface Insights {
  alerts: { kind: "duplicate" | "large" | "price_rise"; transaction: QuickAskDetail }[]
  categories: { category_id: number | null; name: string; limit_cents: number; expense_cents: number }[]
}
interface Options {
  user: number
  month: string
  enabled: boolean
  expiringHintCount?: number
}

const digestListeners = new Set<() => void>()
const fallbackIgnored = new Map<string, string>()

function subscribeDigest(listener: () => void) {
  digestListeners.add(listener)
  return () => { digestListeners.delete(listener) }
}

function emitDigestChange() {
  digestListeners.forEach(listener => listener())
}

function readIgnoredRaw(scope: string): string {
  try {
    return localStorage.getItem(scope) ?? "[]"
  } catch {
    return fallbackIgnored.get(scope) ?? "[]"
  }
}

function parseIgnored(raw: string): string[] {
  try {
    const keys = JSON.parse(raw)
    return Array.isArray(keys) ? keys.filter(key => typeof key === "string") : []
  } catch { return [] }
}

function writeIgnored(scope: string, keys: string[]) {
  const raw = JSON.stringify(keys)
  try { localStorage.setItem(scope, raw) } catch { fallbackIgnored.set(scope, raw) }
  emitDigestChange()
}

function useDigestQuery<T>(path: string, scope: string, enabled: boolean) {
  return useQuery<T>({
    queryKey: [path, scope], enabled, staleTime: 60_000, retry: false,
    queryFn: () => api(path),
  }).data
}

const candidatesPath = "budgets/plans/candidates"
const subscriptionsPath = "budgets/plans/subscriptions"
const frequency = { weekly: "每周", monthly: "每月", yearly: "每年" }

export function useProactiveDigest({ user, month, enabled, expiringHintCount }: Options) {
  const active = Boolean(user) && enabled && !isBookMember()
  const scope = `sky_ai_digest_v1:${user}:${currentBook().id}:${month}`
  const cache = useQueryClient()
  const [busyKey, setBusyKey] = useState<string>()
  const rawIgnored = useSyncExternalStore(subscribeDigest, () => readIgnoredRaw(scope), () => "[]")
  const ignored = useMemo(() => parseIgnored(rawIgnored), [rawIgnored])
  function dismiss(key: string) {
    writeIgnored(scope, [...new Set([...ignored, key])])
  }
  function dismissAll() {
    if (!items.length) return
    writeIgnored(scope, [...new Set([...ignored, ...items.map(item => item.key)])])
  }

  const preview = useDigestQuery<{ items: RulePreviewItem[] }>("rules/preview", scope, active)
  const candidates = useDigestQuery<{ items: SubCandidate[] }>(candidatesPath, scope, active)
  const insights = useDigestQuery<Insights>(`analytics/insights?month=${encodeURIComponent(month)}`, scope, active)
  const checkExpiry = active && (expiringHintCount ?? 0) > 0
  const inventory = useDigestQuery<InventoryResponse>("inventory?tab=expiring", scope, checkExpiry)
  const rules = Array.isArray(preview?.items) ? preview.items : []
  const items: ProactiveDigestItem[] = []
  const seen = new Set(ignored)
  function add(item: ProactiveDigestItem) {
    if (!active || seen.has(item.key)) return false
    seen.add(item.key)
    items.push(item)
    return true
  }
  const first = rules[0]
  if (first) add({
    key: "rules", kind: "rules", count: rules.length, title: `${rules.length} 笔流水可归类`,
    sub: first.remark ? `${first.remark} → ${first.category_name}` : `已匹配 ${rules.length} 笔`, actionLabel: "一键归类",
  })
  let subscriptions = 0
  for (const c of Array.isArray(candidates?.items) ? candidates.items : []) {
    if (add({
      key: "sub:" + c.name, kind: "subscription", candidate: c, title: "可能的订阅",
      sub: `${c.name} · ${frequency[c.frequency]}`, amountCents: c.amount_cents, actionLabel: "纳管订阅",
    }) && ++subscriptions === 2) break
  }
  let alerts = 0
  for (const { kind, transaction: tx } of Array.isArray(insights?.alerts) ? insights.alerts : []) {
    if (kind !== "large" && kind !== "price_rise") continue
    if (add({
      key: `alert:${kind}:${tx.id}`, kind, title: kind === "large" ? "大额支出" : "订阅涨价",
      sub: `${tx.occurred_on} · ${tx.remark || "无备注"}`, amountCents: tx.amount_cents,
      href: `/tools/history?tx=${tx.id}`, actionLabel: "核对",
    }) && ++alerts === 3) break
  }
  let budgets = 0
  for (const c of Array.isArray(insights?.categories) ? insights.categories : []) {
    if (!(c.limit_cents > 0 && c.expense_cents > c.limit_cents)) continue
    if (add({
      key: "over:" + (c.category_id ?? c.name), kind: "over_budget", title: "分类预算超支",
      sub: c.name, amountCents: c.expense_cents - c.limit_cents, href: `/budgets?month=${month}`, actionLabel: "去处理",
    }) && ++budgets === 2) break
  }
  let expiring = 0
  for (const row of checkExpiry && Array.isArray(inventory?.items) ? inventory.items : []) {
    const expired = row.urgency_status === "expired"
    if (!expired && row.urgency_status !== "expiring_soon") continue
    if (add({
      key: `inv:${row.id}:${row.earliest_expiry}`, kind: "expiring", id: row.id,
      imageUrl: row.image_url || undefined,
      title: (row.is_medicine ? "药品" : "物品") + (expired ? "已过期" : "即将到期"),
      sub: `${row.name} · ${row.earliest_expiry}`, actionLabel: "延后 24h",
    }) && ++expiring === 3) break
  }

  function refresh(...paths: string[]) {
    return cache.invalidateQueries({
      predicate: q => paths.some(path => String(q.queryKey[0]).startsWith(path)),
    })
  }
  async function runAction(item: ProactiveDigestItem) {
    if (!active || isBookMember() || busyKey || "href" in item) return
    setBusyKey(item.key)
    try {
      if (item.kind === "rules") {
        await api("rules/apply", "POST", {
          confirm: true, items: rules.slice(0, 100).map(r => ({
            id: r.id, base_updated_at: r.updated_at, preview_token: r.preview_token,
          })),
        })
        await invalidateTransactions(cache)
        notify("流水已归类")
      } else if (item.kind === "subscription") {
        const { name, amount_cents, frequency, anchor_on } = item.candidate
        await api(subscriptionsPath, "POST", {
          client_key: "ai-sub-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
          name, amount_cents, frequency, anchor_on, reminder_days: 3, status: "active",
        })
        await refresh(candidatesPath, subscriptionsPath, "widgets")
        notify("已纳管订阅")
      } else {
        await api(`inventory/items/${item.id}/snooze`, "POST", { hours: 24 })
        await refresh("inventory", "widgets")
        notify("提醒已延后 24 小时")
      }
    } catch { notify("整理失败，请刷新后重试") }
    finally { setBusyKey(undefined) }
  }
  return { items, busyKey, dismiss, dismissAll, runAction, scope }
}
