import { isValidElement, useEffect, useSyncExternalStore } from "react"
import { Check } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui"
import { client, formatMoney, invalidateDomainQueries, notify } from "@/core"
import { canEditTransaction, pendingTransaction } from "@/features/transactions"
import { RuleFlywheelBanner } from "@/features/rules"
import { api, getActiveSyncUser } from "@/platform/bridge"
import { writeLedger } from "@/platform/syncGate"
import { getSyncStatus, useSyncStatus } from "@/platform/syncQueue"
import type { OutboxItem, Preferences, Transaction } from "@/types/api"
import { saveRuleCandidate } from "./ruleEvolution"
import type { SavedEntry } from "./syncApi"
import "./QuickEntrySaved.css"

type Props = {
  saved: SavedEntry
  hidden: boolean
  user: number
  onEdit?: (transaction: Transaction) => void
  onDismiss: () => void
  disabled?: boolean
}

function pendingEntry(saved: SavedEntry, items: OutboxItem[]) {
  if (!saved.local) return
  const item = items.find((row) => saved.editId && saved.editId > 0
    ? row.action === "update" && row.transaction_id === saved.editId
    : row.action === "create" && row.client_key === saved.clientKey)
  return item && pendingTransaction(item)
}

const subscribe = (update: () => void) => client.getQueryCache().subscribe(update)

// Sonner 跨断点时会重建通知节点。按回执对象持锁，让重挂载的按钮继承忙碌状态和失败恢复。
const ruleStates = new WeakMap<SavedEntry, "saving" | "saved">()
const undoLocks = new WeakSet<SavedEntry>()
const receiptListeners = new Set<() => void>()
function subscribeReceipt(update: () => void) {
  receiptListeners.add(update)
  return () => { receiptListeners.delete(update) }
}
function setUndoLock(saved: SavedEntry, locked: boolean) {
  if (locked) undoLocks.add(saved)
  else undoLocks.delete(saved)
  receiptListeners.forEach((update) => update())
}

export function QuickEntrySaved({ saved, hidden, user, onEdit, onDismiss, disabled }: Props) {
  useSyncStatus()
  const masked = useSyncExternalStore(subscribe, () => client.getQueryData<Preferences>(["preferences"])?.hide_amounts)
  const undoing = useSyncExternalStore(subscribeReceipt, () => undoLocks.has(saved))
  const ruleState = useSyncExternalStore(subscribeReceipt, () => ruleStates.get(saved))
  const savingRule = ruleState === "saving"
  const ruleSaved = ruleState === "saved"
  const c = saved.ruleCandidate
  const tx = saved.transaction
  const canUndo = !saved.editId && !saved.local && tx && !tx.refund_of_id && !tx._pending &&
    Number.isSafeInteger(tx.id) && tx.id > 0 && !!tx.updated_at?.trim() &&
    (!tx.created_at || tx.updated_at === tx.created_at) && (!tx.client_key || tx.client_key === saved.clientKey)

  // Toaster 位于 AppContext 之外。退出后不再展示旧账本，也不能继续操作旧回执。
  const active = user === getActiveSyncUser()
  useEffect(() => { if (!active) onDismiss() }, [active, onDismiss])
  if (!active) return null
  async function remember() {
    if (!c || ruleStates.has(saved) || user !== getActiveSyncUser()) return
    ruleStates.set(saved, "saving")
    receiptListeners.forEach((update) => update())
    try {
      await saveRuleCandidate(c)
      ruleStates.set(saved, "saved")
    } catch (error) {
      ruleStates.delete(saved)
      if (user === getActiveSyncUser()) notify(error instanceof Error ? error.message : "规则保存失败")
    } finally {
      receiptListeners.forEach((update) => update())
    }
  }
  function edit() {
    if (undoLocks.has(saved) || user !== getActiveSyncUser()) return
    const target = tx ?? pendingEntry(saved, getSyncStatus().items)
    if (!target || !canEditTransaction(target)) return notify("记录状态已变化，请刷新明细后编辑")
    onEdit?.(target)
  }
  async function undo() {
    if (!canUndo || undoLocks.has(saved) || user !== getActiveSyncUser()) return
    const { items } = getSyncStatus()
    if (items.some((item) => item.transaction_id === tx.id || item.payload?.refund_of_id === tx.id || item.client_key === saved.clientKey)) {
      return notify("这笔交易有待同步更改，无法撤销，请在明细核对")
    }
    setUndoLock(saved, true)
    try {
      // 限时撤销不降级为排队删除。过期版本和已有关联退款由同一删除事务拒绝。
      await writeLedger(() => api(`transactions/${tx.id}`, "DELETE", undefined, undefined, { "If-Unmodified-Since": tx.updated_at }))
    } catch (error) {
      setUndoLock(saved, false)
      const message = error instanceof Error && !(error instanceof TypeError) ? error.message : "请联网刷新明细核对"
      if (user === getActiveSyncUser()) notify(`撤销失败，${message}`)
      return
    }
    if (user !== getActiveSyncUser()) return
    onDismiss()
    notify("已撤销这笔记账")
    await invalidateDomainQueries("transactions").catch(() => notify("已撤销，刷新数据失败"))
  }
  return (
    <div role="status" className="min-w-0 text-[12.5px] text-[var(--ink)]">
      <div className="flex items-center gap-1.5">
        <Check size={16} className="shrink-0 text-[var(--accent-ink)]" />
        <div className="min-w-0 flex-1">
          <div className="font-medium tabular-nums">已记录 {hidden || masked ? "****" : formatMoney(saved.amountCents)}</div>
          <div className="truncate text-[11.5px] text-[var(--muted)]">{saved.local ? "已存本机" : "已同步"} · {saved.account}</div>
        </div>
        {canUndo && <Button variant="ghost" size="sm" disabled={disabled} loading={undoing} onClick={undo}>撤销</Button>}
        {onEdit && <Button variant="accent" size="sm" disabled={disabled || undoing} onClick={edit}>改这笔</Button>}
      </div>
      {c && !ruleSaved && (
        <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-[var(--edge)] pt-1.5 text-[11.5px]">
          <span className="truncate text-[var(--muted)]">以后含「{c.pattern}」归{c.categoryName}？</span>
          <Button variant="soft" size="sm" loading={savingRule} disabled={disabled || undoing} onClick={remember}>
            存为规则
          </Button>
        </div>
      )}
      {!c && saved.flywheelSuggestion && (
        <div className="mt-1.5 border-t border-[var(--edge)] pt-1.5">
          <RuleFlywheelBanner suggestion={saved.flywheelSuggestion} onDismiss={onDismiss} disabled={disabled || undoing} />
        </div>
      )}
    </div>
  )
}

// 交易从本机同步后 ID 会改变。只退掉同一账本、同一笔交易的旧回执。
export function dismissQuickSaved(user: number, tx: Transaction) {
  for (const item of toast.getToasts()) {
    if (!("title" in item) || !isValidElement<Props>(item.title) || item.title.type !== QuickEntrySaved) continue
    const { user: owner, saved } = item.title.props
    if (owner !== user) continue
    if ((saved.transaction?.id ?? saved.editId) === tx.id || (tx.client_key && tx.client_key === saved.clientKey)) {
      toast.dismiss(item.id)
    }
  }
}

export function showQuickSaved(props: Omit<Props, "onDismiss">) {
  if (props.user !== getActiveSyncUser()) return
  const dismiss = () => { toast.dismiss(id) }
  const edit = props.onEdit
  const id = toast(
    <QuickEntrySaved {...props} onDismiss={dismiss} onEdit={edit && ((tx) => { dismiss(); edit(tx) })} />,
    { duration: 8000, className: "sky-quick-receipt" },
  )
}
