import { Archive, ArchiveRestore, ArrowLeft, Ellipsis, Pencil, Plus, Scale, Trash2 } from "lucide-react"
import { accountKindLabels, useApp } from "@/core"
import type { Account } from "@/types/api"
import { EntityIcon, MoneyText } from "@/components/bento"
import { Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, buttonVariants, useConfirm } from "@/components/ui"
import { deleteAccount, isLiabilityType, toAccountUpdatePayload, updateAccount } from "./api"
import { AccountBalanceChart } from "./AccountBalanceChart"
import { AccountLogs } from "./AccountLogs"
import { Link, useLocation } from "react-router-dom"
import { accountTools, toolOrigin } from "@/tools/context"

export function AccountDetailPanel({
  account,
  embedded = false,
  onBack,
  onTransfer,
  canTransfer,
  onRepay,
  onEdit,
  onAdjust,
  onCreate,
  onDeleted,
}: {
  account?: Account
  embedded?: boolean
  onBack?: () => void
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
    <section className={embedded ? "min-w-0" : "min-w-0 p-5 lg:p-7"}>
      {!embedded && onBack && (
        <div className="mb-4 flex items-center">
          <button
            type="button"
            onClick={onBack}
            className="-ml-2 inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-chip)] px-2 py-1 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--slot)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
          >
            <ArrowLeft size={14} strokeWidth={1.75} />
            返回总览
          </button>
        </div>
      )}
      <div key={account.id} className="motion-safe:animate-[bento-enter_160ms_var(--ease-out-strong)]">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <EntityIcon name={account.icon} hint={account.name} size={embedded ? "md" : "lg"} />
            <div className="min-w-0">
              {!embedded && <h2 className="truncate text-[20px] font-semibold">{account.name}</h2>}
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
                <span>{kindLabel}</span>
                {!archived && liability && account.balance_cents > 0 && <Badge tone="danger">欠款</Badge>}
                {archived && <Badge tone="neutral">已归档</Badge>}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canRepay && (
              <Button variant="primary" size="sm" onClick={() => onRepay(account)}>还款</Button>
            )}
            {!archived && !canRepay && canTransfer && onTransfer && (
              <Button variant="secondary" size="sm" onClick={() => onTransfer(account)}>转账</Button>
            )}
            <Link to={`/ledger?account_id=${account.id}`} className={`${buttonVariants({ variant: "secondary", size: "sm" })} no-underline`}>
              明细
            </Link>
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
                  {archived ? "恢复" : "归档"}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={handleDelete} className="rounded-[var(--radius-chip)] text-[var(--danger)]">
                  <Trash2 size={14} />删除
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <MoneyText
          value={liability && account.balance_cents > 0 ? -account.balance_cents : account.balance_cents}
          big
          className={`mt-5 wrap-anywhere ${liability && account.balance_cents > 0 ? "text-[var(--danger)]" : ""}`}
        />
        {account.type === "credit" && account.credit_limit_cents > 0 && (
          <div className="mt-3 grid gap-2 text-xs text-[var(--ink-secondary)]">
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--slot-hover)]" aria-hidden>
              <div
                className="h-full rounded-full bg-[var(--tone-rose)]"
                style={{ width: `${hidden ? 0 : Math.min(100, Math.max(0, account.balance_cents / account.credit_limit_cents * 100))}%` }}
              />
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <span>可用额度 <MoneyText value={Math.max(0, account.credit_limit_cents - account.balance_cents)} /></span>
              <span>额度 <MoneyText value={account.credit_limit_cents} /></span>
            </div>
          </div>
        )}
        {account.note && <p className="mt-2 truncate text-[12.5px] text-[var(--muted)]">{account.note}</p>}

        <div className="mt-6 border-t border-[var(--edge)] pt-5">
          <AccountBalanceChart account={account} />
        </div>
        <div className="mt-6 border-t border-[var(--edge)] pt-5">
          <AccountLogs key={account.id} account={account} />
        </div>
      </div>
    </section>
  )
}
