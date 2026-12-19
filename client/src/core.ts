import { createContext, useContext } from "react"
import { QueryCache, QueryClient, useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { api } from "./platform/bridge"
import type { ListResponse, Preferences } from "@/types/api"
import { defaultPreferences } from "@/lib/utils"

export * from "@/lib/utils"
export { defaultPreferences as defaults, txTypeLabels as types, optionsFrom as options, todayISO as today, monthISO as month } from "@/lib/utils"

export function notify(message: string) {
  if (/失败|错误|无效|拒绝|无法|超出|不可/.test(message)) {
    toast.error(message)
  } else {
    toast.success(message)
  }
}

export const client = new QueryClient({
  queryCache: new QueryCache({ onError: (e) => notify(e.message) }),
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 } },
})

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

export async function run(action: () => Promise<unknown>, done?: () => void) {
  try {
    const result = await action()
    done?.()
    if (typeof result === "string") notify(result)
    else notify("已保存")
    await client.invalidateQueries()
    return true
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e))
    return false
  }
}

export function save(path: string, data?: unknown, method = "POST", done?: () => void) {
  return run(() => api(path, method, data), done)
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
