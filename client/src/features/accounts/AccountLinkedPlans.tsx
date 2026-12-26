import { Link } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { CalendarRange, ChevronRight } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { api } from "@/platform/bridge"
import type { Account, InstallmentPlan, ListResponse } from "@/types/api"

export function AccountLinkedPlans({ account }: { account: Account }) {
  const { data } = useQuery<ListResponse<InstallmentPlan>>({
    queryKey: ["liabilities/plans"],
    queryFn: () => api("liabilities/plans") as Promise<ListResponse<InstallmentPlan>>,
    staleTime: 60_000,
    retry: false,
  })
  const plans = (data?.items ?? []).filter(
    (p) => p.account_id === account.id && p.status !== "paid" && p.remaining_cents > 0,
  )
  if (!plans.length) return null

  return (
    <div className="mt-5 border-t border-[var(--edge)] pt-4">
      <div className="mb-2 flex items-center justify-between text-xs text-[var(--muted)]">
        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-secondary)]">
          <CalendarRange size={13.5} strokeWidth={1.75} className="text-[var(--muted)]" />
          关联分期（{plans.length}）
        </span>
        <Link to="/tools/liabilities" className="text-[11.5px] text-[var(--muted)] no-underline hover:text-[var(--ink)]">
          全部管理
        </Link>
      </div>
      <div className="flex flex-col gap-1.5">
        {plans.map((p) => {
          const left = Math.max(0, p.total_periods - p.paid_periods)
          return (
            <Link
              key={p.id}
              to="/tools/liabilities"
              className="flex items-center justify-between gap-2 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/55 px-3 py-2 text-xs no-underline transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]/60"
            >
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-[var(--ink)]">{p.name}</div>
                <div className="mt-0.5 text-[11.5px] tabular-nums text-[var(--muted)]">
                  剩 {left}/{p.total_periods} 期 · 每期 <MoneyText value={p.installment_cents} />
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <MoneyText value={p.remaining_cents} className="text-[13px] font-semibold text-[var(--danger)]" />
                <ChevronRight size={14} className="text-[var(--muted)]" />
              </div>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
