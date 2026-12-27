import { useQuery } from "@tanstack/react-query"
import { useApp } from "@/core"
import { api, isOffline, server } from "@/platform/bridge"
import { isBookMember } from "@/platform/bookSession"
import { buildScope, getSnapshot } from "@/platform/offlineStore"
import { useSyncStatus } from "@/platform/syncQueue"
import type { TxType } from "@/types/api"
import type { Rule } from "./api"
import { matchLocalRuleForRemark } from "./ruleFlywheel"

// Keep free-form text on the device. Match the highest-priority enabled rule
// (preserving server order on ties), using the "merchant · description" convention.
export function matchCategory(rules: Rule[], type: TxType, remark: string) {
  return matchLocalRuleForRemark(remark, rules, type)?.rule as Rule | undefined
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
