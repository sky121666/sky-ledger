import { Check, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui"
import { decimal } from "@/core"
import type { CsvImportResult } from "@/types/api"

const SOURCE_LABELS = {
  wechat: "微信支付账单",
  alipay: "支付宝交易明细",
  sky: "标准 CSV",
} as const

export function CsvPreviewPanel({
  loading,
  error,
  preview,
  forceRowKeys,
  onToggleForce,
}: {
  loading: boolean
  error: string
  preview: CsvImportResult | null
  forceRowKeys: string[]
  onToggleForce: (rowKey: string) => void
}) {
  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-[var(--edge)] bg-[var(--slot)]/50 px-3 py-4 text-[12.5px] text-[var(--muted)]">
        <Loader2 size={14} className="animate-spin" />
        <span>正在本地秒级预检分流与撞车项…</span>
      </div>
    )
  }
  if (error) {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[12.5px] text-rose-600 dark:text-rose-400">
        预检失败：{error}
      </div>
    )
  }
  if (!preview) return null

  const sourceLabel = SOURCE_LABELS[preview.source || "sky"]
  const breakdown = preview.account_breakdown ?? []
  const conflicts = preview.conflicts ?? []
  const effectiveReady = (preview.ready_count ?? 0) + forceRowKeys.length
  const effectiveSkipped = Math.max(0, preview.skipped - forceRowKeys.length)

  return (
    <div className="grid gap-3 rounded-2xl border border-[var(--edge)] bg-[var(--slot)]/55 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge tone="neutral">{sourceLabel}</Badge>
          <span className="text-[12.5px] font-medium text-[var(--ink)] tabular-nums">
            预计入账 {effectiveReady} 笔
          </span>
        </div>
        <span className="text-[12px] text-[var(--muted)] tabular-nums">
          自动过滤 {effectiveSkipped} 笔
        </span>
      </div>

      {breakdown.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {breakdown.map((item) => (
            <span
              key={item.account_id}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--edge)] bg-[var(--card)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-secondary)] tabular-nums"
            >
              <span>{item.account_name}</span>
              <span className="text-[var(--muted)]">{item.count} 笔</span>
            </span>
          ))}
        </div>
      )}

      {conflicts.length > 0 && (
        <div className="grid gap-2 border-t border-[var(--edge)] pt-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[var(--ink)]">
              发现 {conflicts.length} 笔疑似与已有账单撞车
            </span>
            <span className="text-[11px] text-[var(--muted)]">默认跳过，点击可保留</span>
          </div>
          <div className="grid max-h-[210px] gap-2 overflow-y-auto pr-0.5">
            {conflicts.map((c) => {
              const kept = forceRowKeys.includes(c.row_key)
              return (
                <div
                  key={c.row_key}
                  className="flex items-start justify-between gap-2.5 rounded-xl border border-[var(--edge)] bg-[var(--card)] p-2.5"
                >
                  <div className="min-w-0 flex-1 grid gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={c.score >= 85 ? "danger" : "neutral"} className="tabular-nums">
                        {c.score >= 85 ? `高疑似 ${c.score}%` : `同日同额 ${c.score}%`}
                      </Badge>
                      <span className="text-[11.5px] text-[var(--muted)] tabular-nums">
                        {c.occurred_on} · ¥{decimal(c.amount_cents)}
                      </span>
                      <span className="truncate text-[11px] text-[var(--muted)]">{c.reason}</span>
                    </div>
                    <div className="truncate text-[12px] text-[var(--ink)]">
                      账单：{c.remark || "无备注"}（{c.account_name}）
                    </div>
                    <div className="truncate text-[11.5px] text-[var(--muted)]">
                      已有：{c.existing_remark || "无备注"}（{c.existing_account_name}）
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleForce(c.row_key)}
                    className={
                      kept
                        ? "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[var(--accent)]/45 bg-[var(--accent-soft)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--accent-ink)]"
                        : "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[var(--edge-strong)] bg-[var(--slot)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                    }
                  >
                    {kept && <Check size={12} />}
                    <span>{kept ? "保留导入" : "跳过"}</span>
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
