import { Link, useLocation } from "react-router-dom"
import { Archive, ArchiveRestore, ArrowLeftRight, CreditCard, Ellipsis, List, Pencil, Scale, Trash2 } from "lucide-react"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, useConfirm } from "@/components/ui"
import { accountTools, toolOrigin } from "@/tools/context"
import type { Account } from "@/types/api"
import { deleteAccount, isLiabilityType, toAccountUpdatePayload, updateAccount } from "./api"

export interface AccountRowActions {
  canTransfer: (account: Account) => boolean
  onTransfer: (account: Account) => void
  onRepay: (account: Account) => void
  onEdit: (account: Account) => void
  onAdjust: (account: Account) => void
  onDeleted: (account: Account) => void
}

export function AccountRowMenu({
  account,
  actions,
}: {
  account: Account
  actions: AccountRowActions
}) {
  const { pathname } = useLocation()
  const confirm = useConfirm()
  const origin = toolOrigin({ pathname, search: `?account_id=${account.id}` })
  const archived = Boolean(account.is_archived)
  const liability = isLiabilityType(account.type)
  const canRepay = liability && account.balance_cents > 0 && !archived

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
    if (ok) void deleteAccount(account.id, () => actions.onDeleted(account))
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="icon" size="icon-sm" aria-label="更多账户操作" title="更多操作" className="shrink-0 max-md:size-9">
          <Ellipsis size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={{ top: 72, bottom: 96, left: 16, right: 16 }}
        className="flex flex-col rounded-[var(--radius-slot)]"
      >
        {canRepay && (
          <DropdownMenuItem onSelect={() => actions.onRepay(account)} className="rounded-[var(--radius-chip)]">
            <CreditCard size={14} />还款
          </DropdownMenuItem>
        )}
        {!archived && !canRepay && actions.canTransfer(account) && (
          <DropdownMenuItem onSelect={() => actions.onTransfer(account)} className="rounded-[var(--radius-chip)]">
            <ArrowLeftRight size={14} />转账
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild className="rounded-[var(--radius-chip)]">
          <Link to={`/ledger?account_id=${account.id}`} className="no-underline"><List size={14} />明细</Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => actions.onAdjust(account)} className="rounded-[var(--radius-chip)]">
          <Scale size={14} />校准余额
        </DropdownMenuItem>
        {accountTools(account).map(({ path, Icon, label }) => (
          <DropdownMenuItem key={path} asChild className="rounded-[var(--radius-chip)]">
            <Link to={path} state={origin} className="no-underline"><Icon size={14} />{label}</Link>
          </DropdownMenuItem>
        ))}
        <div role="separator" className="my-1 h-px bg-[var(--edge)]" />
        <DropdownMenuItem onSelect={() => actions.onEdit(account)} className="rounded-[var(--radius-chip)]">
          <Pencil size={14} />编辑
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={handleToggleArchive} className="rounded-[var(--radius-chip)]">
          {archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
          {archived ? "恢复" : "归档"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void handleDelete()} className="rounded-[var(--radius-chip)] text-[var(--danger)]">
          <Trash2 size={14} />删除
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
