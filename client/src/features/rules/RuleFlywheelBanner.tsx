import { useState } from "react"
import { Check, Sparkles } from "lucide-react"
import { Button } from "@/components/ui"
import { invalidateDomainQueries, notify } from "@/core"
import { isBookMember } from "@/platform/bookSession"
import type { CategoryType } from "@/types/api"
import { saveRule } from "./api"
import { dismissRuleSuggestion, markRuleSaved } from "./ruleFlywheel"

export type FlywheelBannerCandidate = {
  keyword: string
  categoryId: number
  categoryName: string
  type: CategoryType
  accountId?: number
  count: number
}

type Props = {
  suggestion: FlywheelBannerCandidate
  onSaved?: () => void
  onDismiss: () => void
  disabled?: boolean
}

export function RuleFlywheelBanner({ suggestion, onSaved, onDismiss, disabled }: Props) {
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  async function handleSave() {
    if (saving || saved) return
    if (isBookMember()) {
      notify("当前账本成员无法保存规则")
      return
    }
    setSaving(true)
    try {
      await saveRule({
        field: "merchant",
        mode: "contains",
        pattern: suggestion.keyword,
        type: suggestion.type,
        category_id: suggestion.categoryId,
        priority: 100,
        enabled: true,
      })
      markRuleSaved(suggestion.keyword)
      setSaved(true)
      notify(`已记住规则：「${suggestion.keyword}」→ ${suggestion.categoryName}`)
      void invalidateDomainQueries("rules").catch(() => notify("已保存规则，刷新数据失败"))
      onSaved?.()
    } catch (error) {
      notify(error instanceof Error ? error.message : "规则保存失败")
    } finally {
      setSaving(false)
    }
  }

  function handleDismiss() {
    dismissRuleSuggestion(suggestion.keyword)
    onDismiss()
  }

  if (saved) {
    return (
      <div
        role="status"
        className="flex items-center gap-1.5 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)] px-2.5 py-1.5 text-xs text-[var(--accent-ink)]"
      >
        <Check size={14} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
        <span className="truncate">已记住规则：「{suggestion.keyword}」→ {suggestion.categoryName}</span>
      </div>
    )
  }

  return (
    <div
      role="status"
      className="flex items-center justify-between gap-2 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Sparkles size={14} strokeWidth={1.75} className="shrink-0 text-[var(--accent-ink)]" aria-hidden="true" />
        <span className="truncate">
          记住规则：「{suggestion.keyword}」→ {suggestion.categoryName}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button type="button" variant="soft" size="sm" loading={saving} disabled={disabled || saving} onClick={() => void handleSave()}>
          记住
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={disabled || saving} onClick={handleDismiss}>
          忽略
        </Button>
      </div>
    </div>
  )
}
