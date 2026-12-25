import { ArrowRight } from "lucide-react"
import { Input } from "@/components/ui"
import { txTypeLabels } from "@/core"
import type { Category } from "@/types/api"
import { fieldLabels, modeLabels, type RuleProposal } from "./api"

export const NEW_CATEGORY_OPTION = "__new__"

export function AiRuleProposalRow({
  proposal,
  checked,
  pattern,
  categoryValue,
  categories,
  disabled,
  onToggle,
  onPatternChange,
  onCategoryChange,
}: {
  proposal: RuleProposal
  checked: boolean
  pattern: string
  categoryValue: string
  categories: Category[]
  disabled: boolean
  onToggle: (checked: boolean) => void
  onPatternChange: (value: string) => void
  onCategoryChange: (value: string) => void
}) {
  const trimmed = pattern.trim()
  const invalidPattern = checked && (trimmed.length < 2 || trimmed.length > 120)
  const sameType = categories.filter((cat) => cat.type === proposal.type)
  const hasDefaultOption = !proposal.new_category && proposal.category_id > 0 && !sameType.some((cat) => cat.id === proposal.category_id)

  return (
    <div className="flex items-start gap-2.5 rounded-[var(--radius-slot)] border border-[var(--edge)]/80 bg-[var(--card)] px-3 py-2.5 text-[13px] transition-colors hover:bg-[var(--slot)]/50">
      <input
        type="checkbox"
        className="mt-2 size-4 shrink-0 cursor-pointer accent-[var(--accent)]"
        aria-label={`选择建议 ${proposal.pattern}`}
        disabled={disabled}
        checked={checked}
        onChange={(e) => onToggle(e.target.checked)}
      />
      <div className="grid min-w-0 flex-1 gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            aria-label={`编辑关键词 ${proposal.pattern}`}
            value={pattern}
            disabled={disabled}
            maxLength={120}
            onChange={(e) => onPatternChange(e.target.value)}
            className="h-8 min-w-[120px] flex-1 basis-[140px] px-2.5 text-[13px] font-medium"
          />
          <ArrowRight size={13} className="shrink-0 text-[var(--muted)]" aria-hidden />
          <select
            aria-label={`目标分类 ${proposal.pattern}`}
            value={categoryValue}
            disabled={disabled}
            onChange={(e) => onCategoryChange(e.target.value)}
            className="h-8 max-w-[180px] cursor-pointer rounded-[var(--radius-slot)] border border-[var(--edge-strong)] bg-[var(--card)] px-2 text-[12.5px] font-medium text-[var(--ink)] outline-none focus-visible:border-[var(--accent)]"
          >
            {proposal.new_category && (
              <option value={NEW_CATEGORY_OPTION}>+ 新建「{proposal.new_category.name}」</option>
            )}
            {hasDefaultOption && (
              <option value={String(proposal.category_id)}>{proposal.category_name}</option>
            )}
            {sameType.map((cat) => (
              <option key={cat.id} value={String(cat.id)}>{cat.name}</option>
            ))}
          </select>
        </div>
        {invalidPattern && (
          <p role="alert" className="text-[11.5px] text-[var(--danger)]">关键词长度需在 2 到 120 个字符之间</p>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--muted)]">
          <span>{txTypeLabels[proposal.type]} · {fieldLabels[proposal.field]}{modeLabels[proposal.mode]}</span>
          <span>{proposal.matched_uncategorized_count > 0 ? `可归类 ${proposal.matched_uncategorized_count} 笔` : `历史命中 ${proposal.matched_total_count} 笔`}</span>
          {proposal.reason && <span>· {proposal.reason}</span>}
        </div>
      </div>
    </div>
  )
}
