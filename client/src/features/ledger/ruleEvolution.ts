import { client, invalidateDomainQueries, notify } from "@/core"
import { isBookMember } from "@/platform/bookSession"
import { api, getActiveSyncUser } from "@/platform/bridge"
import type { Category, Transaction, TxType } from "@/types/api"
import type { SavedEntry } from "./syncApi"

type CachedRule = { enabled: boolean; type: string; pattern: string; mode: string }

export function buildRuleCandidate({ editing, categoryChosen, type, categoryId, categories, remark }: {
  editing?: Transaction
  categoryChosen: boolean
  type: TxType
  categoryId: number | null
  categories: Category[]
  remark: string
}): SavedEntry["ruleCandidate"] {
  if (!editing || editing.refund_of_id || (type !== "expense" && type !== "income") || !categoryChosen ||
    !categoryId || categoryId === editing.category_id || isBookMember()) return
  const merchant = remark.split(" · ", 1)[0].trim()
  const length = Array.from(merchant).length
  if (length < 2 || length > 24 || /^[\p{N}\p{P}\p{S}\s]+$/u.test(merchant)) return
  const category = categories.find((row) => row.id === categoryId && row.type === type)
  if (!category) return
  const text = merchant.toLowerCase()
  const rules = client.getQueryData<{ items: CachedRule[] }>(["rules"])
  if (rules?.items.some((rule) => {
    if (!rule.enabled || rule.type !== type) return false
    const pattern = rule.pattern.trim().toLowerCase()
    if (!pattern) return false
    if (rule.mode === "exact") return text === pattern
    if (rule.mode === "starts_with") return text.startsWith(pattern)
    return rule.mode === "contains" && text.includes(pattern)
  })) return
  return { pattern: merchant, type, categoryId, categoryName: category.name }
}

export async function saveRuleCandidate(candidate: NonNullable<SavedEntry["ruleCandidate"]>) {
  if (isBookMember()) throw Error("当前账本成员无法保存规则")
  const user = getActiveSyncUser()
  await api("rules", "POST", {
    field: "merchant", mode: "contains", pattern: candidate.pattern, type: candidate.type,
    category_id: candidate.categoryId, priority: 100, enabled: true,
  })
  if (user !== getActiveSyncUser()) return
  notify(`已记住规则：含「${candidate.pattern}」自动归入${candidate.categoryName}`)
  void invalidateDomainQueries("rules").catch(() => notify("已保存规则，刷新数据失败"))
}
