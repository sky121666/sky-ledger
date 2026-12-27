import { useState } from "react"
import { Link } from "react-router-dom"
import { ArrowRight } from "lucide-react"
import { cn } from "@/core"
import type { Account, AccountLog } from "@/types/api"
import { CleanRow, EntityIcon, MoneyText, Pager } from "@/components/bento"
import { EmptyState, RowSkeletonList, useDelayedFlag } from "@/components/ui"
import { isLiabilityType, useAccountLogs } from "./api"

const PAGE_SIZE = 20

function groupLogsByDate(items: AccountLog[]): Array<{ date: string; rows: AccountLog[] }> {
  const groups: Array<{ date: string; rows: AccountLog[] }> = []
  for (const row of items) {
    const last = groups[groups.length - 1]
    if (last && last.date === row.occurred_on) {
      last.rows.push(row)
    } else {
      groups.push({ date: row.occurred_on, rows: [row] })
    }
  }
  return groups
}

export function AccountLogs({ account }: { account: Account }) {
  const [page, setPage] = useState(1)
  const [prevId, setPrevId] = useState(account.id)
  if (prevId !== account.id) {
    setPrevId(account.id)
    if (page !== 1) setPage(1)
  }
  const effectivePage = prevId !== account.id ? 1 : page
  const { data, error, isLoading, isFetching } = useAccountLogs(account.id, effectivePage, PAGE_SIZE)
  const showSkeleton = useDelayedFlag(isLoading && !data)
  const dimLogs = useDelayedFlag(isFetching && !!data, 240, 300)
  const liability = isLiabilityType(account.type)
  const groups = groupLogsByDate(data?.items ?? [])

  return (
    <div className="w-full">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="m-0 text-[13.5px] font-semibold text-[var(--ink-secondary)]">余额流水</h3>
          {typeof data?.total === "number" && (
            <span className="text-[12px] font-medium tabular-nums text-[var(--muted)]">{data.total} 条</span>
          )}
        </div>
        <Link
          to={`/ledger?account_id=${account.id}`}
          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--accent-ink)] no-underline hover:underline"
        >
          <span>查看明细</span>
          <ArrowRight size={13} />
        </Link>
      </div>

      {showSkeleton ? (
        <RowSkeletonList rows={4} />
      ) : isLoading && !data ? (
        <div className="min-h-[216px]" aria-hidden />
      ) : !data ? (
        <p className="text-sm text-[var(--muted)]">{error?.message ?? "联网后可查看余额流水"}</p>
      ) : groups.length === 0 ? (
        <EmptyState kind="first-use" size="card" title="暂无余额流水" />
      ) : (
        <div className={cn("flex flex-col gap-3 transition-opacity duration-150", dimLogs && "opacity-70")}>
          {groups.map((group) => (
            <div key={group.date}>
              <div className="mb-1 text-[12px] font-medium tabular-nums text-[var(--muted)]">{group.date}</div>
              <div className="divide-y divide-[var(--edge)]">
                {group.rows.map((row) => {
                  const isGoodDelta = liability ? row.delta_cents < 0 : row.delta_cents > 0
                  const title =
                    row.remark || row.category_name || (row.type === "adjustment" ? "余额校准" : "余额变动")
                  const sub = row.category_name || (row.type === "adjustment" ? "校准" : undefined)
                  return (
                    <CleanRow
                      key={row.id}
                      icon={<EntityIcon name={row.category_icon || (row.type === "adjustment" ? "coins" : account.icon)} color={row.category_color} size="sm" />}
                      title={title}
                      sub={sub}
                    >
                      <div className="flex flex-col items-end gap-0.5 text-right">
                        <MoneyText
                          value={row.delta_cents}
                          signed
                          className={cn(
                            "text-[13.5px]",
                            isGoodDelta ? "text-[var(--income)]" : row.delta_cents === 0 ? "text-[var(--muted)]" : "text-[var(--ink)]",
                          )}
                        />
                        <span className="text-[11.5px] text-[var(--muted)]">
                          余额 <MoneyText value={row.balance_after_cents} className="font-medium text-[var(--ink-secondary)]" />
                        </span>
                      </div>
                    </CleanRow>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <Pager page={effectivePage} total={data?.total} size={PAGE_SIZE} onChange={setPage} />
    </div>
  )
}
