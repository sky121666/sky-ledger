import { motion } from "motion/react"
import { Archive, ArchiveRestore, Ellipsis, Pencil, Plus, Scale, Trash2 } from "lucide-react"
import { accountKindLabels, useApp } from "@/core"
import type { Account } from "@/types/api"
import { EntityIcon, MoneyText } from "@/components/bento"
import { Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, useConfirm } from "@/components/ui"
import { deleteAccount, isLiabilityType, toAccountUpdatePayload, updateAccount } from "./api"
import { AccountBalanceChart } from "./AccountBalanceChart"
import { AccountLogs } from "./AccountLogs"
import { Link, useLocation } from "react-router-dom"
import { accountTools, toolOrigin } from "@/tools/context"

export function AccountDetailPanel({
  account,
  onQuick,
  onTransfer,
  canTransfer,
  onRepay,
  onEdit,
  onAdjust,
  onCreate,
  onDeleted,
}: {
  account?: Account
  onQuick?: (account: Account) => void
  onTransfer?: (account: Account) => void
  canTransfer?: boolean
  onRepay?: (account: Account) => void
  onEdit: () => void
  onAdjust: () => void
  onCreate: () => void
  onDeleted: () => void
}) {
  const { pathname } = useLocation()
  const confirm = useConfirm()
  const hidden = useApp().prefs.hide_amounts

  if (!account) {
    return (
      <section className="min-w-0 p-5 lg:p-7">
        <EmptyState
          kind="first-use"
          title="暂无账户"
          className="min-h-[260px] justify-center"
          action={
            <Button variant="primary" size="sm" onClick={onCreate}>
              <Plus size={15} />
              新增账户
            </Button>
          }
        />
      </section>
    )
  }

  const origin = toolOrigin({ pathname, search: `?account_id=${account.id}` })
  const archived = Boolean(account.is_archived)
  const liability = isLiabilityType(account.type)
  const canRepay = liability && account.balance_cents > 0 && !archived && onRepay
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
    <section className="min-w-0 p-5 lg:p-7">
      <motion.div
        key={account.id}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      >
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <EntityIcon name={account.icon} size="lg" />
            <div className="min-w-0">
              <h2 className="truncate text-[20px] font-semibold">{account.name}</h2>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
                <span>{kindLabel}</span>
                {!archived && liability && account.balance_cents > 0 && <Badge tone="warn">欠款</Badge>}
                {archived && <Badge tone="neutral">已归档</Badge>}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canRepay && (
              <Button variant="primary" size="sm" onClick={() => onRepay(account)}>去还款</Button>
            )}
            {!archived && onQuick && (
              <Button variant={canRepay ? "secondary" : "primary"} size="sm" onClick={() => onQuick(account)}>记一笔</Button>
            )}
            {!archived && !canRepay && canTransfer && onTransfer && (
              <Button variant="secondary" size="sm" onClick={() => onTransfer(account)}>转账</Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="soft" size="sm" aria-label="更多账户操作"><Ellipsis size={16} /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="rounded-[var(--radius-slot)]">
                <DropdownMenuItem onSelect={onAdjust} className="rounded-[var(--radius-chip)]">
                  <Scale size={14} />校准
                </DropdownMenuItem>
                {accountTools(account).map(({ path, Icon, label }) => (
                  <DropdownMenuItem key={path} asChild className="rounded-[var(--radius-chip)]">
                    <Link to={path} state={origin}><Icon size={14} />{label}</Link>
                  </DropdownMenuItem>
                ))}
                <div role="separator" className="my-1 h-px bg-[var(--edge)]" />
                <DropdownMenuItem onSelect={onEdit} className="rounded-[var(--radius-chip)]">
                  <Pencil size={14} />编辑
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={handleToggleArchive} className="rounded-[var(--radius-chip)]">
                  {archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                  {archived ? "取消归档" : "归档"}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={handleDelete} className="rounded-[var(--radius-chip)] text-[var(--danger)]">
                  <Trash2 size={14} />删除
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <MoneyText value={account.balance_cents} big className="mt-5 wrap-anywhere" />
        {account.type === "credit" && account.credit_limit_cents > 0 && (
          <div className="mt-3 grid gap-2 text-xs text-[var(--ink-secondary)]">
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--slot-hover)]" aria-hidden>
              <div
                className="h-full rounded-full bg-[var(--accent)]"
                style={{ width: `${hidden ? 0 : Math.min(100, Math.max(0, account.balance_cents / account.credit_limit_cents * 100))}%` }}
              />
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <span>可用额度 <MoneyText value={Math.max(0, account.credit_limit_cents - account.balance_cents)} /></span>
              <span>额度 <MoneyText value={account.credit_limit_cents} /></span>
            </div>
          </div>
        )}
        {!archived && account.type === "credit" && (
          <div className="mt-2 text-xs">
            <Link to={`/tools/cards?account=${account.id}`} state={origin}
              className="font-medium text-[var(--accent-ink)] no-underline hover:underline">信用卡账单</Link>
          </div>
        )}
        {account.note && <p className="mt-2 truncate text-[12.5px] text-[var(--muted)]">{account.note}</p>}

        <div className="mt-6 border-t border-[var(--edge)] pt-5">
          <AccountBalanceChart account={account} />
        </div>
        <div className="mt-6 border-t border-[var(--edge)] pt-5">
          <AccountLogs key={account.id} account={account} />
        </div>
      </motion.div>
    </section>
  )
}
