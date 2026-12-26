import { Link } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { ArrowDownLeft, ArrowUpRight, CalendarClock, CalendarRange, ChevronRight } from "lucide-react"
import { BentoCard, MoneyText } from "@/components/bento"
import { Badge, CardTitle, Tip } from "@/components/ui"
import { WIDGET_TITLES } from "@/features/widgetLayout"
import { api } from "@/platform/bridge"
import type { LiabilitiesOverview, WidgetsBundle } from "@/types/api"
import { getWidgetHref } from "./api"

export function LiabilitiesWidgetCard({ span, data }: { span: number; data: WidgetsBundle }) {
  const href = getWidgetHref("liabilities_due", data.month)
  const { data: ov } = useQuery<LiabilitiesOverview>({
    queryKey: ["liabilities/overview"],
    queryFn: () => api("liabilities/overview") as Promise<LiabilitiesOverview>,
    staleTime: 60_000,
    retry: false,
  })
  const a = data.alerts
  const upcomingCount = a?.upcoming_bills_count ?? 0
  const upcomingCents = a?.upcoming_bills_cents ?? 0
  const planRemaining = ov?.total_remaining_debt_cents ?? 0
  const monthlyDue = ov?.monthly_due_cents ?? 0
  const payable = ov?.payable_cents ?? 0
  const receivable = ov?.receivable_cents ?? 0
  const dueDisplay = monthlyDue > 0 ? monthlyDue : upcomingCents
  const hasAny = planRemaining > 0 || payable > 0 || receivable > 0 || dueDisplay > 0 || upcomingCount > 0

  if (!hasAny) {
    return (
      <BentoCard span={span} className="flex-row items-center gap-3 self-start py-3 max-md:py-2.5">
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--slot)] text-[var(--muted)]">
          <CalendarClock size={16} strokeWidth={1.75} />
        </span>
        <CardTitle className="shrink-0 text-[13.5px]">{WIDGET_TITLES.liabilities_due}</CardTitle>
        <Link to={href} className="flex min-w-0 flex-1 items-center justify-end gap-1.5 py-1 text-right text-xs tabular-nums text-[var(--muted)] no-underline hover:text-[var(--ink)]">
          <span>待还 0 笔</span>
          <MoneyText value={0} className="text-[13px] font-semibold text-[var(--ink)]" />
        </Link>
        <Tip label="查看详情">
          <Link to={href} aria-label="展开"
            className="-mr-1.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-chip)] text-[var(--muted)] transition-colors hover:bg-[var(--slot)] hover:text-[var(--ink)]">
            <ChevronRight size={16} strokeWidth={1.75} />
          </Link>
        </Tip>
      </BentoCard>
    )
  }

  return (
    <BentoCard title={WIDGET_TITLES.liabilities_due} href="/tools/liabilities" span={span}>
      <div className="flex flex-1 flex-col gap-3">
        <div className="flex items-end justify-between gap-2">
          <div>
            <span className="text-xs text-[var(--muted)]">本月应还</span>
            <MoneyText
              value={dueDisplay}
              big
              className={`mt-0.5 block wrap-anywhere ${dueDisplay > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}
            />
          </div>
          {upcomingCount > 0 && (
            <Badge tone="danger" className="mb-1 px-2 py-0.5 text-[11px] font-medium">
              待还 {upcomingCount} 笔
            </Badge>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Link
            to="/tools/liabilities"
            className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-2.5 py-2 no-underline transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]/60"
          >
            <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--muted)]">
              <CalendarRange size={12} strokeWidth={1.75} aria-hidden className="shrink-0 opacity-75" />
              <span>分期</span>
            </div>
            <MoneyText value={planRemaining} className="mt-0.5 block truncate text-[13px] font-semibold text-[var(--ink)]" />
          </Link>
          <Link
            to="/tools/liabilities?tab=lendings"
            className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-2.5 py-2 no-underline transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]/60"
          >
            <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--muted)]">
              <ArrowDownLeft size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-[var(--danger)]" />
              <span>借入</span>
            </div>
            <MoneyText value={payable} className={`mt-0.5 block truncate text-[13px] font-semibold ${payable > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`} />
          </Link>
          <Link
            to="/tools/liabilities?tab=lendings"
            className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-2.5 py-2 no-underline transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]/60"
          >
            <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--muted)]">
              <ArrowUpRight size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-[var(--income)]" />
              <span>借出</span>
            </div>
            <MoneyText value={receivable} signed={receivable > 0} className={`mt-0.5 block truncate text-[13px] font-semibold ${receivable > 0 ? "text-[var(--income)]" : "text-[var(--ink)]"}`} />
          </Link>
        </div>
      </div>
    </BentoCard>
  )
}
