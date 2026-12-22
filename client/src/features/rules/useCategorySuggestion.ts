import { useQuery } from "@tanstack/react-query"
import { useApp } from "@/core"
import { api, isOffline, server } from "@/platform/bridge"
import { isBookMember } from "@/platform/bookSession"
import { buildScope, getSnapshot } from "@/platform/offlineStore"
import { useSyncStatus } from "@/platform/syncQueue"
import type { TxType } from "@/types/api"
import type { Rule } from "./api"

// Keep free-form text on the device. Match the first enabled rule in server
// order, using the same "merchant · description" convention as rule_match.go.
export function matchCategory(rules: Rule[], type: TxType, remark: string) {
  const separator = remark.indexOf(" · ")
  const merchant = separator < 0 ? remark : remark.slice(0, separator)
  const description = separator < 0 ? remark : remark.slice(separator + 3)
  return rules.find((r) => {
    if (!r.enabled || r.type !== type) return false
    const text = (r.field === "merchant" ? merchant : description).trim().toLowerCase()
    const keyword = r.pattern.toLowerCase()
    return r.mode === "exact" ? text === keyword : text.includes(keyword)
  })
}

export function useCategorySuggestion(enabled: boolean, type: TxType, remark: string, changed: boolean) {
  const { user } = useApp()
  const active = enabled && user > 0 && !isBookMember() && !!remark.trim()
  const { offline } = useSyncStatus()
  const local = offline || isOffline() || navigator.onLine === false
  // Prefilled submissions use cached suggestions or the server create hook.
  // Only edits to the remark need to fetch a list for live suggestions.
  const { data } = useQuery<{ items: Rule[] }>({
    queryKey: ["rules"], enabled: active && changed && !local,
    queryFn: () => api("rules"),
  })
  const scope = buildScope(server(), user)
  const cached = useQuery({
    queryKey: ["rules", "offline", scope], networkMode: "always",
    enabled: active && changed && local && !data,
    queryFn: async () => await getSnapshot<{ items: Rule[] }>(scope, "rules") ?? null,
  })
  const rules = data ?? (local ? cached.data : undefined)
  return active && rules ? matchCategory(rules.items, type, remark) : undefined
}
