import { Sparkles } from "lucide-react"
import { Button } from "@/components/ui"
import type { CsvCategorySuggestion } from "@/types/csv"

export function CsvAiCategoryPanel({
  unknownCount,
  loading,
  suggestions,
  appliedCount,
  message,
  onRun,
  onApply,
}: {
  unknownCount: number
  loading: boolean
  suggestions: CsvCategorySuggestion[]
  appliedCount: number
  message: string
  onRun: () => void
  onApply: () => void
}) {
  if (unknownCount === 0 && suggestions.length === 0) return null
  return (
    <div className="grid gap-2 rounded-2xl border border-[var(--edge)] bg-[var(--slot)]/45 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <span className="text-[12px] font-semibold text-[var(--ink)]">AI 辅助补全分类</span>
          <span className="text-[11px] text-[var(--muted)]">只生成分类建议，不参与重复判断，也不会自动写入账单</span>
        </div>
        <Button variant="soft" size="sm" disabled={loading} loading={loading} onClick={onRun}>
          <Sparkles size={14} />
          <span>{suggestions.length ? "重新分析" : `分析 ${unknownCount} 笔`}</span>
        </Button>
      </div>
      {message && <p className="m-0 text-[11.5px] text-[var(--muted)]">{message}</p>}
      {suggestions.length > 0 && (
        <>
          <div className="grid max-h-[150px] gap-1.5 overflow-y-auto border-t border-[var(--edge)] pt-2">
            {suggestions.map((item) => (
              <div key={item.row_key} className="flex items-center justify-between gap-2 text-[11.5px]">
                <span className="min-w-0 truncate text-[var(--ink-secondary)]" title={item.row_key}>{item.text || item.row_key}</span>
                <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent-ink)]">
                  {item.category_name} · {Math.round(item.confidence * 100)}%
                </span>
              </div>
            ))}
          </div>
          <Button variant="secondary" size="sm" onClick={onApply} disabled={appliedCount === suggestions.length}>
            {appliedCount === suggestions.length ? `已应用 ${appliedCount} 条建议` : `应用 ${suggestions.length} 条分类建议`}
          </Button>
        </>
      )}
    </div>
  )
}
