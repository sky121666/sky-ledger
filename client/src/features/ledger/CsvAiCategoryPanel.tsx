import { Tags } from "lucide-react"
import { Button } from "@/components/ui"
import type { CsvImportResult } from "@/types/csv"
import { useCsvAiCategoryAssist } from "./useCsvAiCategoryAssist"

export function CsvAiCategoryPanel({ preview, applied, enabled, onChange }: {
  preview: CsvImportResult
  applied: Record<string, number>
  enabled: boolean
  onChange: (selection: Record<string, number>) => void
}) {
  const { suggestions, remaining, progress, message, run } = useCsvAiCategoryAssist(preview, applied, enabled)
  if (!remaining && !suggestions.length) return null
  const appliedCount = suggestions.filter((s) => s.applied).length
  const allApplied = suggestions.length > 0 && appliedCount === suggestions.length
  const toggleAll = () => {
    const next = { ...applied }
    for (const { row, item } of suggestions) {
      if (allApplied) delete next[row.row_key]
      else next[row.row_key] = item.category_id
    }
    onChange(next)
  }
  return (
    <section className="grid gap-2 rounded-2xl border border-[var(--edge)] p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">AI 辅助分类</span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[var(--muted)]" role="status">
            {progress || `已采纳 ${appliedCount} 笔 · 待确认 ${suggestions.length - appliedCount} 笔 · 剩余 ${remaining} 笔未获建议`}
          </span>
          {suggestions.length > 0 && (
            <Button variant="ghost" size="sm" disabled={!enabled || !!progress} onClick={toggleAll}>
              {allApplied ? "取消全选" : "全部采纳"}
            </Button>
          )}
        </div>
      </div>
      {remaining > 0 && <>
        <p className="m-0 leading-relaxed text-[var(--muted)]">
          确认后，仅分析待入账且未分类的记录。系统会向已授权的默认 AI 服务商分批发送商户和商品描述、收支类型、分类清单与临时行号。描述可能含个人信息。建议需逐项采纳。
        </p>
        <Button size="md" variant="soft" disabled={!enabled} loading={!!progress} onClick={() => void run()}>
          <Tags size={15} /> 确认范围并分析 {remaining} 笔
        </Button>
      </>}
      {message && <span role="status" className="text-[var(--muted)]">{message}</span>}
      {suggestions.length > 0 && (
        <div className="grid max-h-60 gap-2 overflow-y-auto">
          {suggestions.map(({ row, item, applied: selected }) => (
            <div key={row.row_key} className="flex items-center justify-between gap-2 border-t border-[var(--edge)] pt-2">
              <div className="min-w-0 break-words">
                第 {row.line_no} 行 · {row.remark || "无描述"}
                <div className="mt-1 text-[var(--accent-ink)]">{item.category_name}</div>
              </div>
              <Button variant={selected ? "ghost" : "accent"} size="sm" disabled={!enabled || !!progress}
                aria-label={`${selected ? "取消采纳" : "采纳"}第 ${row.line_no} 行分类${item.category_name}`}
                onClick={() => {
                  const next = { ...applied, [row.row_key]: item.category_id }
                  if (selected) delete next[row.row_key]
                  onChange(next)
                }}>
                {selected ? "取消采纳" : "采纳"}
              </Button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
