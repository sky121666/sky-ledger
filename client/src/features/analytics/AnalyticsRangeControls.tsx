import { Calendar } from "lucide-react"
import { todayISO } from "@/core"
import { Button, MonthPicker, SegmentedControl, Select } from "@/components/ui"
import { getYearOptions, type AnalyticsPeriod } from "./api"

const periods = { month: "月度", year: "年度", custom: "自定义" }
const day = 86400000
type Range = { start: string; end: string }

export function recentRange(days: number): Range {
  const end = todayISO()
  return { start: new Date(Date.parse(end) - (days - 1) * day).toISOString().slice(0, 10), end }
}

function quarterRange(): Range {
  const end = todayISO()
  const date = new Date(end)
  date.setUTCMonth(Math.floor(date.getUTCMonth() / 3) * 3, 1)
  return { start: date.toISOString().slice(0, 10), end }
}

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value
}

export function rangeError({ start, end }: Range) {
  if (!validDate(start) || !validDate(end)) return "请选择有效的开始和结束日期"
  if (start > end) return "开始日期不能晚于结束日期"
  if (Date.parse(end) - Date.parse(start) >= 366 * day) return "日期区间不能超过 366 天"
  return ""
}

export function AnalyticsPeriodTabs({ period, onPeriod, className }: {
  period: AnalyticsPeriod
  onPeriod: (period: AnalyticsPeriod) => void
  className?: string
}) {
  return <SegmentedControl value={period} onChange={onPeriod} items={periods} className={className} />
}

export function AnalyticsDatePicker({ period, monthValue, onMonth }: {
  period: AnalyticsPeriod
  monthValue: string
  onMonth: (month: string) => void
}) {
  if (period === "year") {
    return (
      <Select
        value={monthValue.slice(0, 4)}
        onValueChange={(y) => onMonth(`${y}${monthValue.slice(4) || "-01"}`)}
        options={getYearOptions(monthValue.slice(0, 4))}
        ariaLabel="选择年份"
        className="h-9 w-[108px] rounded-[var(--radius-slot)] text-[13.5px] font-medium tabular-nums max-md:h-10"
      />
    )
  }
  if (period === "month") {
    return <MonthPicker value={monthValue} onChange={onMonth} className="max-sm:gap-1 max-sm:px-2" />
  }
  return null
}

export function AnalyticsRangeControls({ period, monthValue, onPeriod, onMonth }: {
  period: AnalyticsPeriod; monthValue: string
  onPeriod: (period: AnalyticsPeriod) => void
  onMonth: (month: string) => void
}) {
  return (
    <>
      <AnalyticsPeriodTabs period={period} onPeriod={onPeriod} />
      <AnalyticsDatePicker period={period} monthValue={monthValue} onMonth={onMonth} />
    </>
  )
}

export function AnalyticsCustomBar({ range, onRange }: {
  range: Range
  onRange: (range: Range) => void
}) {
  const error = rangeError(range)
  return (
    <div className="mb-3 flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between">
      <div className="grid min-w-0 grid-cols-2 gap-2 md:w-[320px]">
        {(["start", "end"] as const).map(key => {
          const formatted = validDate(range[key]) ? range[key] : ""
          return (
            <label key={key}
              className="relative flex h-10 w-full min-w-0 items-center justify-between gap-1.5 overflow-hidden rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--card)] px-3 text-[13px] font-medium tabular-nums text-[var(--ink)] focus-within:ring-2 focus-within:ring-[var(--accent)] md:h-9">
              <span className="truncate">{formatted || "选择日期"}</span>
              <Calendar aria-hidden size={14} className="shrink-0 text-[var(--muted)]" />
              <input type="date" aria-label={key === "start" ? "开始日期" : "结束日期"}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                value={formatted} aria-invalid={!!error}
                onChange={event => onRange({ ...range, [key]: event.target.value })} />
            </label>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {[7, 30].map(days => <Button key={days} size="sm" variant="soft"
          onClick={() => onRange(recentRange(days))}>近 {days} 天</Button>)}
        <Button size="sm" variant="soft" onClick={() => onRange(quarterRange())}>本季度</Button>
      </div>
      {error && <p role="alert" className="w-full text-xs text-[var(--danger)] md:basis-full">{error}</p>}
    </div>
  )
}
