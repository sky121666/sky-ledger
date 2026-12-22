import { Archive, ArchiveRestore, Pencil, Plus, Scale, Trash2 } from "lucide-react"
import { accountKindLabels, useApp } from "@/core"
import type { Account } from "@/types/api"
import { BentoCard, EntityIcon, MoneyText } from "@/components/bento"
import { Badge, Button, EmptyState, useConfirm } from "@/components/ui"
import { deleteAccount, isLiabilityType, toAccountUpdatePayload, updateAccount } from "./api"
import { AccountLogs } from "./AccountLogs"
import { AccountShortcuts } from "@/tools/Shortcuts"

export function AccountDetailPanel({
  account,
  onRepay,
  onEdit,
  onAdjust,
  onCreate,
  onDeleted,
}: {
  account?: Account
  onRepay?: (account: Account) => void
  onEdit: () => void
  onAdjust: () => void
  onCreate: () => void
  onDeleted: () => void
}) {
  const confirm = useConfirm()
  const hidden = useApp().prefs.hide_amounts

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
        {liability && account.credit_limit_cents > 0 && (
          <div className="mt-3 grid gap-2 text-[12.5px] text-[var(--ink-secondary)]">
            <div className="h-2 overflow-hidden rounded-full bg-[var(--edge)]" aria-hidden>
              <div
                className="h-full rounded-full bg-[var(--accent)]"
                style={{ width: `${hidden ? 0 : Math.min(100, Math.max(0, account.balance_cents / account.credit_limit_cents * 100))}%` }}
              />
            </div>
            <span>可用额度 <MoneyText value={Math.max(0, account.credit_limit_cents - account.balance_cents)} /></span>
          </div>
        )}
        {account.note && <p className="mt-2 mb-0 truncate text-[12.5px] text-[var(--muted)]">{account.note}</p>}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {liability && account.balance_cents > 0 && !archived && onRepay && (
          <Button variant="primary" size="sm" onClick={() => onRepay(account)}>去还款</Button>
        )}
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
        <AccountShortcuts account={account} />
      </div>

      <AccountLogs account={account} />
    </BentoCard>
  )
}
