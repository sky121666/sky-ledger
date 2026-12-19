import { useState } from "react"
import { Link } from "react-router-dom"
import { Archive, ArchiveRestore, ArrowRight, Pencil, Plus, Scale, Trash2 } from "lucide-react"
import { accountKindLabels, cn } from "@/core"
import type { Account, AccountLog } from "@/types/api"
import { BentoCard, CleanRow, EntityIcon, MoneyText, Pager } from "@/components/bento"
import { Badge, Button, EmptyState, RowSkeletonList, useConfirm, useDelayedFlag } from "@/components/ui"
import { deleteAccount, isLiabilityType, toAccountUpdatePayload, updateAccount, useAccountLogs } from "./api"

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

function AccountLogs({ account }: { account: Account }) {
  const [page, setPage] = useState(1)
  const [prevId, setPrevId] = useState(account.id)
  if (prevId !== account.id) {
    setPrevId(account.id)
    if (page !== 1) setPage(1)
  }
  const effectivePage = prevId !== account.id ? 1 : page
  const { data, isLoading, isFetching } = useAccountLogs(account.id, effectivePage, PAGE_SIZE)
  const showSkeleton = useDelayedFlag(isLoading && !data)
  const dimLogs = useDelayedFlag(isFetching && !!data, 240, 300)
  const liability = isLiabilityType(account.type)
  const groups = groupLogsByDate(data?.items ?? [])

  return (
    <div className="mt-5">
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
      ) : groups.length === 0 ? (
        <EmptyState kind="first-use" size="card" title="暂无余额流水" />
      ) : (
        <div className={cn("flex flex-col gap-3 transition-opacity duration-150", dimLogs && "opacity-70")}>
          {groups.map((group) => (
            <div key={group.date}>
              <div className="mb-1 text-[12px] font-medium tabular-nums text-[var(--muted)]">{group.date}</div>
              <div>
                {group.rows.map((row) => {
                  const isGoodDelta = liability ? row.delta_cents < 0 : row.delta_cents > 0
                  const title =
                    row.remark || row.category_name || (row.type === "adjustment" ? "余额校准" : "余额变动")
                  const sub = row.category_name || (row.type === "adjustment" ? "校准" : undefined)
                  return (
                    <CleanRow
                      key={row.id}
                      icon={<EntityIcon name={row.category_icon || (row.type === "adjustment" ? "coins" : account.icon)} size="sm" />}
                      title={title}
                      sub={sub}
                    >
                      <div className="flex flex-col items-end gap-0.5 text-right">
                        <MoneyText
                          value={row.delta_cents}
                          signed
                          className={cn(
                            "text-[13.5px]",
                            isGoodDelta ? "text-[var(--accent-ink)]" : row.delta_cents === 0 ? "text-[var(--muted)]" : "text-[var(--ink)]",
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

export function AccountDetailPanel({
  account,
  onEdit,
  onAdjust,
  onCreate,
  onDeleted,
}: {
  account?: Account
  onEdit: () => void
  onAdjust: () => void
  onCreate: () => void
  onDeleted: () => void
}) {
  const confirm = useConfirm()

  if (!account) {
    return (
      <BentoCard span={7} title="账户详情">
        <EmptyState
          kind="first-use"
          title="暂无账户"
          description="添加银行卡、现金或信用账户，统一追踪资产与负债"
          className="min-h-[260px] justify-center"
          action={
            <Button variant="primary" size="sm" onClick={onCreate}>
              <Plus size={15} />
              新增账户
            </Button>
          }
        />
      </BentoCard>
    )
  }

  const archived = Boolean(account.is_archived)
  const liability = isLiabilityType(account.type)
  const kindLabel = accountKindLabels[account.type] ?? account.type

  const handleToggleArchive = () => {
    void updateAccount(account.id, toAccountUpdatePayload(account, { is_archived: !archived }))
  }

  const handleDelete = async () => {
    const ok = await confirm({
      title: `删除「${account.name}」`,
      description: "有关联流水的账户无法删除，可先归档隐藏。",
      confirmLabel: "删除",
      destructive: true,
    })
    if (!ok) return
    void deleteAccount(account.id, onDeleted)
  }

  return (
    <BentoCard span={7} title={account.name}>
      <div className="rounded-2xl border border-[var(--edge)] bg-[var(--slot)]/65 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <EntityIcon name={account.icon} size="lg" className="bg-[var(--card)] shadow-[var(--shadow-key)]" />
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="neutral">{kindLabel}</Badge>
              {liability && <Badge tone="warn">欠款</Badge>}
              {archived && <Badge tone="neutral">已归档</Badge>}
            </div>
          </div>
          {account.credit_limit_cents > 0 && (
            <Badge tone="accent">
              额度 <MoneyText value={account.credit_limit_cents} />
            </Badge>
          )}
        </div>
        <div className="mt-5">
          <MoneyText value={account.balance_cents} big />
        </div>
        {account.note && <p className="mt-2 mb-0 truncate text-[12.5px] text-[var(--muted)]">{account.note}</p>}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={onAdjust}>
          <Scale size={14} />
          校准
        </Button>
        <Button variant="secondary" size="sm" onClick={onEdit}>
          <Pencil size={14} />
          编辑
        </Button>
        <Button variant="soft" size="sm" onClick={handleToggleArchive}>
          {archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
          {archived ? "取消归档" : "归档"}
        </Button>
        <Button variant="danger" size="sm" onClick={handleDelete}>
          <Trash2 size={14} />
          删除
        </Button>
      </div>

      <AccountLogs account={account} />
    </BentoCard>
  )
}
