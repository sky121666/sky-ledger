import type { ReactNode } from "react"
import { useApp } from "@/core"
import { cn, decimal } from "@/lib/utils"
import type { BudgetStatus, BudgetSummary, CategoryRank } from "@/types/api"
import { Badge } from "@/components/ui"
import { EntityIcon } from "./EntityIcon"

export function MoneyText({
  value,
  big = false,
  signed = false,
  className,
}: {
  value?: number | null
  big?: boolean
  signed?: boolean
  className?: string
}) {
  const hidden = useApp().prefs.hide_amounts
  const valid = typeof value === "number" && Number.isSafeInteger(value)
  return (
    <strong
      className={cn(
        "font-semibold tabular-nums tracking-[-0.025em]",
        big ? "block text-[clamp(28px,3vw,40px)] leading-[1.16] font-bold tracking-[-0.04em]" : "inline text-[inherit]",
        className,
      )}
    >
      {hidden ? (
        "****"
      ) : !valid ? (
        "—"
      ) : (
        <>
          {value < 0 ? "−" : signed && value > 0 ? "+" : ""}
          <span className="mr-[0.06em] text-[0.68em] font-medium opacity-65">¥</span>
          {decimal(Math.abs(value)).replace(/\B(?=(\d{3})+\.)/g, ",")}
        </>
      )}
    </strong>
  )
}

export function MetricHero({
  value,
  badge,
  meta,
  className,
}: {
  value?: number | null
  badge?: ReactNode
  meta?: ReactNode
  className?: string
}) {
  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <MoneyText value={value} big />
        {badge}
      </div>
      {meta && <div className="flex flex-wrap items-center gap-4 text-[13px] text-[var(--muted)]">{meta}</div>}
    </div>
  )
}

export const budgetStatusMeta: Record<BudgetStatus, { label: string; tone: "neutral" | "accent" | "warn" | "danger" }> = {
  unset: { label: "未设置", tone: "neutral" },
  normal: { label: "正常", tone: "accent" },
  near: { label: "接近上限", tone: "warn" },
  over: { label: "已超支", tone: "danger" },
}

export function BudgetTrack({
  data,
  progress,
}: {
  data: Pick<BudgetSummary, "remaining_cents" | "spent_cents" | "usage_percent" | "status" | "limit_cents" | "monthly_limit_cents">
  progress?: number
}) {
  if (data.status === "unset") {
    return <p className="py-2 text-[13.5px] text-[var(--muted)]">未设预算</p>
  }
  const limit = data.limit_cents ?? data.monthly_limit_cents ?? 0
  const meta = budgetStatusMeta[data.status]
  const barColor =
    data.status === "over" ? "bg-[var(--danger)]" : data.status === "near" ? "bg-[var(--warn)]" : "bg-[var(--accent)]"
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <MoneyText value={data.remaining_cents} big />
        <Badge tone={meta.tone}>{data.usage_percent}%</Badge>
      </div>
      <div className="relative pt-1">
        <div className="h-2.5 overflow-hidden rounded-full bg-[var(--slot)]">
          <div
            className={cn("h-full rounded-full transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]", barColor)}
            style={{ width: `${Math.min(100, Math.max(0, data.usage_percent))}%` }}
          />
        </div>
        {typeof progress === "number" && (
          <div
            className="pointer-events-none absolute top-0 h-4 w-[2px] rounded-full bg-[var(--ink)]/55"
            style={{ left: `clamp(0px, ${Math.min(100, Math.max(0, progress))}%, calc(100% - 2px))` }}
            title={`月进度 ${progress}%`}
          />
        )}
      </div>
      <div className="flex items-center justify-between text-[12.5px] text-[var(--muted)]">
        <MoneyText value={data.spent_cents} className="font-medium text-[var(--ink-secondary)]" />
        <MoneyText value={limit} className="font-medium" />
      </div>
    </div>
  )
}

export function RankList({ rows = [], limit }: { rows?: CategoryRank[]; limit?: number }) {
  const list = limit ? rows.slice(0, limit) : rows
  if (!list.length) {
    return <p className="py-6 text-center text-[13px] text-[var(--muted)]">暂无分类数据</p>
  }
  return (
    <div className="flex flex-col">
      {list.map((r, i) => (
        <div
          key={r.category_id ?? r.name}
          className="flex min-h-[50px] items-center gap-3 border-b border-[var(--edge)] py-2 last:border-b-0 last:pb-0"
        >
          <EntityIcon name={r.icon} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2 text-[13.5px]">
              <span className="truncate font-medium text-[var(--ink)]">{r.name}</span>
              <span className="flex shrink-0 items-center gap-2.5 tabular-nums">
                <span className="w-11 text-right text-[12px] text-[var(--muted)]">{Number(r.percent).toFixed(1)}%</span>
                <span className="min-w-[78px] text-right font-semibold text-[var(--ink)]">
                  <MoneyText value={r.amount_cents} />
                </span>
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--slot)]">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(0, r.percent))}%`, opacity: Math.max(0.32, 1 - i * 0.14) }}
              />
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}
