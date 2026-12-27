import { ChevronRight, TrendingUp } from "lucide-react"
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react"
import { useApp } from "@/core"
import { cn, decimal } from "@/lib/utils"
import type { BudgetStatus, BudgetSummary, CategoryRank } from "@/types/api"
import { Badge } from "@/components/ui"
import { EntityIcon } from "./EntityIcon"
import { categoryTint, monoOpacity } from "./chartPalette"

function RollingPart({ text, offset, fullLen, prevStr, value, up, rolling }: { text: string; offset: number; fullLen: number; prevStr: string; value: number; up: boolean; rolling: boolean }) {
  let stagger = 0
  return (
    <>
      {Array.from(text, (ch, i) => {
        const fromRight = fullLen - 1 - (offset + i)
        const prevCh = prevStr[prevStr.length - 1 - fromRight] ?? ""
        const changed = rolling && /\d/.test(prevCh) && /\d/.test(ch) && prevCh !== ch
        const style = changed ? ({ "--roll-delay": `${Math.min(stagger++ * 22, 132)}ms` } as CSSProperties) : undefined
        return changed
          ? <span key={`${fromRight}-${ch}-${value}`} data-prev={prevCh} style={style} className={cn("digit-wheel", up ? "is-up" : "is-down")}>{ch}</span>
          : <span key={`${fromRight}-s`}>{ch}</span>
      })}
    </>
  )
}

export function MoneyText({ value, big = false, signed = false, className }: { value?: number | null; big?: boolean; signed?: boolean; className?: string }) {
  const hidden = useApp().prefs.hide_amounts
  const valid = typeof value === "number" && Number.isSafeInteger(value)
  const sign = valid && value < 0 ? "−" : valid && signed && value > 0 ? "+" : ""
  const absStr = valid ? decimal(Math.abs(value)).replace(/\B(?=(\d{3})+\.)/g, ",") : ""
  const [intPart, decPart = "00"] = valid ? absStr.split(".") : ["", ""]
  const fullStr = valid ? `${intPart}.${decPart}` : ""
  const prevValRef = useRef<number | null | undefined>(undefined)
  const prevStrRef = useRef("")
  const shouldRoll = big && valid && prevValRef.current !== undefined && prevValRef.current !== null && prevValRef.current !== value
  const isUp = valid && prevValRef.current !== undefined && prevValRef.current !== null ? value > prevValRef.current : true
  const prevStr = prevStrRef.current

  useEffect(() => {
    prevValRef.current = valid ? value : null
    prevStrRef.current = valid ? fullStr : ""
  }, [valid, value, fullStr])

  return (
    <strong className={cn("font-semibold tabular-nums tracking-[-0.025em] transition-opacity duration-[140ms]", hidden && "font-mono opacity-60", big ? "block text-[clamp(28px,3vw,40px)] leading-[1.16] font-bold tracking-[-0.02em]" : "inline text-[inherit]", className)}>
      {hidden ? "••••" : !valid ? "—" : big ? (
        <>
          <span className="mr-[0.06em] text-[0.64em] font-semibold opacity-65 align-baseline">{sign}¥</span>
          <span className="text-[1em] font-bold">
            <RollingPart text={intPart} offset={0} fullLen={fullStr.length} prevStr={prevStr} value={value} up={isUp} rolling={shouldRoll} />
          </span>
          <span className="text-[0.66em] opacity-50 font-semibold">
            .<RollingPart text={decPart} offset={intPart.length + 1} fullLen={fullStr.length} prevStr={prevStr} value={value} up={isUp} rolling={shouldRoll} />
          </span>
        </>
      ) : (
        <>{sign}¥{intPart}.{decPart}</>
      )}
    </strong>
  )
}

export function MetricHero({ value, badge, meta, className }: { value?: number | null; badge?: ReactNode; meta?: ReactNode; className?: string }) {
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

export function BudgetTrack({ data, progress }: { data: Pick<BudgetSummary, "remaining_cents" | "spent_cents" | "usage_percent" | "status" | "limit_cents" | "monthly_limit_cents">; progress?: number }) {
  if (data.status === "unset") return <p className="py-2 text-[13.5px] text-[var(--muted)]">未设预算</p>
  const limit = data.limit_cents ?? data.monthly_limit_cents ?? 0
  const meta = budgetStatusMeta[data.status]
  const over = data.remaining_cents < 0
  const barColor = data.status === "over" ? "bg-[var(--danger)]" : data.status === "near" ? "bg-[var(--warn)]" : "bg-[var(--accent)]"
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-end justify-between gap-2">
        <div>
          <div className="mb-0.5 text-[11.5px] font-medium text-[var(--muted)]">{over ? "已超支" : "剩余可用"}</div>
          <MoneyText value={Math.abs(data.remaining_cents)} big className={over ? "text-[var(--danger)]" : undefined} />
        </div>
        {data.status === "normal"
          ? <span className="text-xs tabular-nums text-[var(--muted)]">已用 {data.usage_percent}%</span>
          : <Badge tone={meta.tone}>已用 {data.usage_percent}%</Badge>}
      </div>
      <div className="relative pt-1">
        <div className="h-2.5 overflow-hidden rounded-[var(--radius-chip)] bg-[var(--slot)]">
          <div className={cn("h-full rounded-[var(--radius-chip)] transition-[width] duration-300 ease-[var(--ease-out-strong)]", barColor)} style={{ width: `${Math.min(100, Math.max(0, data.usage_percent))}%` }} />
        </div>
        {typeof progress === "number" && (
          <div className="pointer-events-none absolute top-0 h-4 w-[2px] rounded-[var(--radius-chip)] bg-[var(--ink)]/55" style={{ left: `clamp(0px, ${Math.min(100, Math.max(0, progress))}%, calc(100% - 2px))` }} title={`月进度 ${progress}%`} />
        )}
      </div>
      <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--muted)]">
        <span className="truncate">已花 <MoneyText value={data.spent_cents} className="font-medium text-[var(--ink-secondary)]" /></span>
        {typeof progress === "number" && <span className="shrink-0 text-[11.5px] tabular-nums">月进度 {progress}%</span>}
        <span className="shrink-0">总额 <MoneyText value={limit} className="font-medium" /></span>
      </div>
    </div>
  )
}

export function RankList({
  rows = [],
  limit,
  activeIndex = null,
  onHoverIndex,
  onSelectRow,
  onInspectRow,
}: {
  rows?: CategoryRank[]
  limit?: number
  activeIndex?: number | null
  onHoverIndex?: (idx: number | null) => void
  onInspectRow?: (row: CategoryRank, idx: number) => void
  onSelectRow?: (row: CategoryRank, idx: number) => void
}) {
  const list = limit ? rows.slice(0, limit) : rows
  const peak = Math.max(0, ...list.map(r => Math.max(0, Number(r.percent) || 0)))
  if (!list.length) return <p className="py-6 text-center text-[13px] text-[var(--muted)]">暂无分类数据</p>
  return (
    <div className="flex flex-col gap-1">
      {list.map((r, i) => {
        const dimmed = activeIndex !== null && activeIndex !== i
        const barWidth = peak > 0 && r.percent > 0 ? Math.min(100, (r.percent / peak) * 100) : 0
        const inner = (
          <div className="flex w-full items-center gap-3">
            <EntityIcon name={r.icon} color={r.category_color} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2 text-[13.5px]">
                <span className="min-w-0 truncate font-medium text-[var(--ink)]">{r.name}</span>
                <MoneyText value={r.amount_cents} className="shrink-0 whitespace-nowrap text-[13.5px] font-semibold text-[var(--ink)]" />
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--slot)]">
                  <span aria-hidden className="rank-bar-fill block h-full rounded-full motion-safe:transition-[width] motion-safe:duration-300 motion-safe:ease-[var(--ease-out-strong)]"
                    style={{ width: `${barWidth}%`, "--bar-tint": categoryTint(r), "--mono-opacity": monoOpacity(i) } as CSSProperties} />
                </div>
                <span className="shrink-0 text-[11.5px] tabular-nums text-[var(--muted)]">{Number(r.percent).toFixed(1)}%</span>
              </div>
            </div>
            {onSelectRow && <ChevronRight aria-hidden size={14} className="shrink-0 text-[var(--muted)]/55" />}
          </div>
        )
        const baseCls = cn("rounded-[var(--radius-slot)] px-2 py-2 transition-[background-color,scale,opacity] duration-150", dimmed && "opacity-45")
        const main = onSelectRow ? (
          <button type="button" key={r.category_id ?? r.name} onClick={() => onSelectRow(r, i)} onMouseEnter={() => onHoverIndex?.(i)} onMouseLeave={() => onHoverIndex?.(null)} className={cn(baseCls, onInspectRow && "min-w-0 flex-1", "w-full cursor-pointer text-left hover:bg-[var(--slot)]/65 active:bg-[var(--slot)] motion-safe:active:scale-[0.99]")}>
            {inner}
          </button>
        ) : (
          <div key={r.category_id ?? r.name} onMouseEnter={() => onHoverIndex?.(i)} onMouseLeave={() => onHoverIndex?.(null)} className={cn(baseCls, onInspectRow && "min-w-0 flex-1")}>
            {inner}
          </div>
        )
        if (!onInspectRow) return main
        return (
          <div key={r.category_id ?? r.name} className="flex items-center gap-1">
            {main}
            <button type="button" aria-label={`查看${r.name}近月趋势`} title="查看近月趋势"
              className="grid size-9 shrink-0 place-items-center rounded-[var(--radius-slot)] text-[var(--muted)] hover:bg-[var(--slot)] hover:text-[var(--accent)]"
              onClick={() => onInspectRow(r, i)}>
              <TrendingUp size={14} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
