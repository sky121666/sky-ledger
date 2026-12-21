import { createContext, useContext } from "react"
import { QueryCache, QueryClient, useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { api } from "./platform/bridge"
import type { ListResponse, Preferences } from "@/types/api"
import { defaultPreferences } from "@/lib/utils"

export * from "@/lib/utils"
export { defaultPreferences as defaults, txTypeLabels as types, optionsFrom as options, todayISO as today, monthISO as month } from "@/lib/utils"

export function notify(message: string) {
  if (/失败|错误|无效|拒绝|无法|超出|不可|冲突|已被.*修改|不存在/.test(message)) {
    toast.error(message)
  } else {
    toast.success(message)
  }
}

export const client = new QueryClient({
  queryCache: new QueryCache({ onError: (e) => notify(e.message) }),
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } },
})

const AUTH_KEYS = new Set(["status", "preferences"])
const TX_PREFIXES = ["transactions", "accounts", "widgets/", "analytics/", "budgets"]
const LIB_PREFIXES = ["templates", "recurring", ...TX_PREFIXES]
const LIABILITY_PREFIXES = ["liabilities", "accounts", "transactions", "widgets/", "analytics/"]

export function invalidateDomainQueries(hint?: string) {
  const clean = (hint || "").replace(/^\/+/, "")
  const keyStarts = (k: unknown, prefixes: string[]) =>
    typeof k === "string" && prefixes.some((p) => k === p || k.startsWith(p))

  if (clean.startsWith("auth/profile")) {
    return client.invalidateQueries({ queryKey: ["status"] })
  }
  if (clean.startsWith("auth/")) {
    return client.invalidateQueries({ queryKey: ["preferences"] })
  }
  if (clean.startsWith("backup/")) {
    return client.invalidateQueries({
      predicate: (q) => q.queryKey[0] !== "status",
    })
  }
  if (clean.startsWith("inventory")) {
    return client.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["inventory", "widgets/"]),
    })
  }
  if (clean.startsWith("ai/")) {
    return client.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["ai/"]),
    })
  }
  if (clean.startsWith("notifications")) {
    return client.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["notifications/"]),
    })
  }
  if (clean.startsWith("webhooks")) {
    return client.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["webhooks/"]),
    })
  }
  if (clean.startsWith("templates") || clean.startsWith("recurring")) {
    return client.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], LIB_PREFIXES),
    })
  }
  if (clean.startsWith("transactions") && !clean.startsWith("transactions/import")) {
    return client.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], [...TX_PREFIXES, "tags"]),
    })
  }
  if (clean.startsWith("budgets")) {
    return client.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], ["budgets", "widgets/"]),
    })
  }
  if (clean.startsWith("liabilities")) {
    return client.invalidateQueries({
      predicate: (q) => keyStarts(q.queryKey[0], LIABILITY_PREFIXES),
    })
  }
  return client.invalidateQueries({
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
}

export const AppContext = createContext<AppContextValue>({
  prefs: defaultPreferences,
  update: () => {},
  user: 0,
  quick: () => {},
})

export const useApp = () => useContext(AppContext)
