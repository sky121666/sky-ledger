import { createContext, useContext } from "react"
import { onlineManager, QueryClient, useQuery, type QueryKey } from "@tanstack/react-query"
import { toast } from "sonner"
import { api } from "./platform/bridge"
import { isLocalGoRuntime, shouldCacheGet } from "./platform/offlineRoutes"
import type { ListResponse, Preferences, Transaction } from "@/types/api"
import { defaultPreferences } from "@/lib/utils"

export * from "@/lib/utils"
export { defaultPreferences as defaults, txTypeLabels as types, optionsFrom as options, todayISO as today, monthISO as month } from "@/lib/utils"

export type NotifyOptions = { id?: string; duration?: number; action?: { label: string; onClick: () => void } }

const NETWORK_ERROR_RE = /^(Load failed|Failed to fetch|NetworkError.*|The Internet connection appears to be offline.*)$/i
const ERROR_MESSAGE_RE = /失败|错误|无效|拒绝|无法|超出|不可|冲突|已被.*修改|不存在|离线|异常|中断|超时|failed|error|offline|network|timeout/i

export function notify(message: string, options?: NotifyOptions) {
  const normalized = NETWORK_ERROR_RE.test(message.trim()) ? "网络连接失败，请稍后重试" : message
  const emit = ERROR_MESSAGE_RE.test(normalized) ? toast.error : toast.success
  if (options) emit(normalized, options)
  else emit(normalized)
}

// 冷启动时可能已处于飞行模式，没有 offline 事件。只允许支持本地快照的查询在断网时执行。
if (typeof navigator !== "undefined" && navigator.onLine === false) onlineManager.setOnline(false)

class LedgerQueryClient extends QueryClient {
  override getQueryDefaults(key: QueryKey) {
    const defaults = super.getQueryDefaults(key)
    if (isLocalGoRuntime()) return { networkMode: "always" as const, ...defaults }
    const route = key[0] === "status" ? "auth/status" : key[0] === "preferences" ? "auth/preferences" : key[0]
    if (typeof route !== "string" || !shouldCacheGet(route)) return defaults
    return { networkMode: "offlineFirst" as const, refetchOnReconnect: "always" as const, ...defaults }
  }
}

export const client = new LedgerQueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } },
})

const AUTH_KEYS = new Set(["status", "preferences"])
const TX_PREFIXES = ["transactions", "accounts", "widgets/", "analytics/", "budgets", "splits", "insights", "assets", "rules/preview", "inventory/shopping"]
const LIB_PREFIXES = ["templates", "recurring", ...TX_PREFIXES]
const LIABILITY_PREFIXES = ["liabilities", ...TX_PREFIXES]

const keyStarts = (k: unknown, prefixes: string[]) =>
  typeof k === "string" && prefixes.some((p) => k.startsWith(p))

export function invalidateTransactions(cache = client) {
  const prefixes = [...TX_PREFIXES, "tags"]
  const predicate = (q: { queryKey: readonly unknown[] }) => keyStarts(q.queryKey[0], prefixes)
  // 旧的预取若在失效后才返回，可能把旧余额或空明细重新标为新鲜。
  void cache.cancelQueries({ type: "inactive", fetchStatus: "fetching", predicate })
  return cache.invalidateQueries({ predicate })
}

export function invalidateDomainQueries(hint?: string, cache = client) {
  const clean = (hint || "").replace(/^\/+/, "")

  if (clean.startsWith("auth/profile")) {
    return cache.invalidateQueries({ queryKey: ["status"] })
  }
  if (clean.startsWith("auth/")) {
    return cache.invalidateQueries({ queryKey: ["preferences"] })
  }
  if (clean.startsWith("backup/")) {
    return cache.invalidateQueries({
      predicate: (q) => q.queryKey[0] !== "status",
    })
  }
  if (clean.startsWith("inventory")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["inventory", "widgets/"]),
    })
  }
  if (clean.startsWith("ai/")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["ai/"]),
    })
  }
  if (clean.startsWith("notifications")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["notifications/"]),
    })
  }
  if (clean.startsWith("webhooks")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["webhooks/"]),
    })
  }
  if (clean.startsWith("templates") || clean.startsWith("recurring")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], LIB_PREFIXES),
    })
  }
  if (clean.startsWith("transactions") && !clean.startsWith("transactions/import")) {
    return invalidateTransactions(cache)
  }
  if (clean.startsWith("budgets")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["budgets", "widgets/", "insights", "analytics/insights"]),
    })
  }
  if (clean.startsWith("liabilities")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], LIABILITY_PREFIXES),
    })
  }
  if (clean.startsWith("accounts")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["accounts", "net-worth", "widgets/", "analytics/net-worth-history", "assets"]),
    })
  }
  if (clean.startsWith("categories")) {
    const predicate = (q: { queryKey: readonly unknown[] }) =>
      keyStarts(q.queryKey[0], ["categories", "transactions", "accounts/logs", "widgets/", "analytics/", "budgets"])
    void cache.cancelQueries({ type: "inactive", fetchStatus: "fetching", predicate })
    return cache.invalidateQueries({ predicate })
  }
  if (clean.startsWith("tags")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["tags", "analytics/tags", "transactions"]),
    })
  }
  if (clean.startsWith("rules") && !clean.startsWith("rules/apply")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["rules"]),
    })
  }
  if (clean.startsWith("goals")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["goals", "widgets/"]),
    })
  }
  if (clean.startsWith("sharing")) {
    return cache.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["sharing", "books"]),
    })
  }
  return cache.invalidateQueries({
    predicate: (q) => !AUTH_KEYS.has(String(q.queryKey[0])),
  })
}

export function useApiQuery<T>(path: string) {
  return useQuery<T>({
    queryKey: [path],
    queryFn: () => api(path) as Promise<T>,
    enabled: !!path,
    placeholderData: (prev) => prev,
  })
}

export function useApiData<T>(path: string): T | undefined {
  return useApiQuery<T>(path).data
}

export function useApiList<T>(path: string): T[] {
  return useApiQuery<ListResponse<T>>(path).data?.items ?? []
}

export async function run(action: () => Promise<unknown>, done?: () => void, invalidateHint?: string) {
  try {
    const result = await action()
    done?.()
    if (typeof result === "string") notify(result)
    else notify("已保存")
    await invalidateDomainQueries(invalidateHint)
    return true
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e))
    return false
  }
}

export function save(path: string, data?: unknown, method = "POST", done?: () => void) {
  return run(() => api(path, method, data), done, path)
}

export interface AppContextValue {
  prefs: Preferences
  update: (patch: Partial<Preferences>) => void
  user: number
  quick: (prefillText?: string) => void
  editTransaction?: (tx: Transaction) => void
}

export const AppContext = createContext<AppContextValue>({
  prefs: defaultPreferences,
  update: () => {},
  user: 0,
  quick: () => {},
})

export const useApp = () => useContext(AppContext)
