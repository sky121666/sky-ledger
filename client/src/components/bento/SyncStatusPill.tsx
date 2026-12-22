import { useRef, useState, type ReactNode } from "react"
import { AlertTriangle, CloudUpload, RefreshCw, WifiOff } from "lucide-react"
import { Button, Popover, PopoverContent, PopoverTrigger, useConfirm } from "@/components/ui"
import { invalidateDomainQueries, notify, useApp } from "@/core"
import { cn, txTypeLabels } from "@/lib/utils"
import { syntheticTxFromItem } from "@/platform/syncOverlay"
import { canForceConflict, flushOutbox, resolveOutboxConflict, useSyncStatus } from "@/platform/syncQueue"
import type { OutboxItem, Transaction } from "@/types/api"
import { MoneyText } from "./MoneyText"

export function SyncStatusPill({ compact = false }: { compact?: boolean }) {
  const { user } = useApp()
  const status = useSyncStatus()
  const [open, setOpen] = useState(false)

  if (!status.storageError && !status.offline && !status.syncing && status.pendingCount === 0 && status.conflictCount === 0) {
    return null
  }

  const hasConflict = status.conflictCount > 0
  const label = status.storageError ? "存储异常" : hasConflict
    ? `需处理 ${status.conflictCount}`
    : status.syncing
      ? "同步中"
      : status.offline
        ? status.pendingCount > 0
          ? `已存本机 ${status.pendingCount}`
          : "离线"
        : `待同步 ${status.pendingCount}`

  const Icon = hasConflict || status.storageError ? AlertTriangle : status.syncing ? RefreshCw : status.offline ? WifiOff : CloudUpload
  const toneClass = hasConflict || status.storageError
    ? "bg-[var(--danger-soft)] text-[var(--danger)]"
    : "bg-[var(--warn-soft)] text-[var(--warn)]"
  const storageHint = status.storageError && (status.offline ? status.storageError : "本机队列暂时无法访问，联网记账仍可直接提交。")

  const syncNow = () => {
    void flushOutbox(user, () => invalidateDomainQueries("transactions")).then((res) => {
      if (res.failed) notify(res.message || "同步失败，请稍后重试")
      else if (res.conflicts > 0) notify(`同步完成，另有 ${res.conflicts} 条需要确认`)
      else if (res.applied > 0) notify(`已同步 ${res.applied} 条离线操作`)
    })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`同步状态：${label}`}
          className={cn(
            "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-transparent text-[12px] font-medium whitespace-nowrap transition-opacity hover:opacity-90 max-md:h-9",
            compact ? "w-9 px-0" : "px-2.5",
            toneClass,
          )}
        >
          <Icon size={13} strokeWidth={1.75} className={status.syncing ? "animate-spin" : undefined} />
          {!compact && <span className="tabular-nums">{label}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,320px)] p-3">
        <div className="flex items-center justify-between gap-2 pb-2">
          <div className="min-w-0">
            <p className="m-0 text-[13.5px] font-semibold text-[var(--ink)]">{label}</p>
            <p className="m-0 text-[12px] text-[var(--muted)]">
              {storageHint || (status.pendingCount > 0 ? `已存本机 ${status.pendingCount} 条，等待上传` : hasConflict ? "请核对本机和服务端记录" : "离线时请确认保存结果")}
            </p>
          </div>
          <Button variant="secondary" size="sm" loading={status.syncing} disabled={!status.storageError && status.pendingCount === 0} onClick={syncNow}>
            立即同步
          </Button>
        </div>
        {(status.offline || status.items.length > 0) && (
          <p className="m-0 pb-1 text-[12px] text-[var(--muted)]">
            分类排行、标签、净资产历史和账户变动明细沿用上次获取的数据，联网同步后更新。
          </p>
        )}
        <SyncConflictList items={status.items} />
      </PopoverContent>
    </Popover>
  )
}

function ConflictComparison({ item }: { item: OutboxItem }) {
  const local = item.action === "delete" ? item.meta?.prev_tx : syntheticTxFromItem(item)
  const server = item.server_transaction
  if (!server) return null
  const row = (label: string, value: (tx: Transaction) => ReactNode) => (
    <tr className="align-top">
      <th scope="row" className="font-normal text-[var(--muted)]">{label}</th>
      <td className="pr-2">{local ? value(local) : "—"}</td>
      <td>{value(server)}</td>
    </tr>
  )
  return (
    <table aria-label="同步冲突对照" className="mb-2 w-full table-fixed text-left text-[11.5px] whitespace-pre-wrap text-[var(--ink)] tabular-nums [overflow-wrap:anywhere]">
      <thead>
        <tr><th scope="col" className="w-10">项目</th><th scope="col">本机</th><th scope="col">服务端</th></tr>
      </thead>
      <tbody>
        {row("金额", (tx) => <MoneyText value={tx.amount_cents} />)}
        {row("类型", (tx) => txTypeLabels[tx.type])}
        {row("日期", (tx) => tx.occurred_on)}
        {row("账户", (tx) => tx.account_name || `账户 ${tx.account_id}`)}
        {(local?.to_account_id || server.to_account_id) && row("转入", (tx) => tx.to_account_name || (tx.to_account_id ? `账户 ${tx.to_account_id}` : "—"))}
        {row("分类", (tx) => tx.category_name || (tx.category_id ? `分类 ${tx.category_id}` : "未分类"))}
        {row("备注", (tx) => tx.remark || "无")}
        {row("标签", (tx) => tx.tags?.join("、") || "无")}
        {(local?.exclude_from_stats || server.exclude_from_stats) && row("统计", (tx) => tx.exclude_from_stats ? "不计入" : "计入")}
        {(local?.refund_of_id || server.refund_of_id) && row("原支出", (tx) => tx.refund_of_id || "—")}
        {(local?.external_source || server.external_source) && row("来源", (tx) => tx.external_source || "—")}
        {(local?.external_ref || server.external_ref) && row("单号", (tx) => tx.external_ref || "—")}
      </tbody>
    </table>
  )
}

export function SyncConflictList({ items }: { items: OutboxItem[] }) {
  const { user } = useApp()
  const ask = useConfirm()
  const submitting = useRef(false)
  const [busy, setBusy] = useState(false)
  const conflicts = items.filter((item) => item.status !== "pending")
  if (!conflicts.length) return null
  async function resolve(item: OutboxItem, action: "force" | "discard") {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    const force = action === "force"
    const remove = item.action === "delete"
    try {
      const ok = await ask({
        title: force ? (remove ? "仍要删除服务端记录？" : "覆盖服务端记录？") : "放弃本机操作？",
        description: force
          ? (remove ? "将删除刚核对的服务端版本并回滚余额。若记录再次变更，需要重新确认。" : "将用本机内容覆盖刚核对的服务端版本，其他设备的修改会丢失。若记录再次变更，需要重新确认。")
          : item.action === "create" ? "这笔新增尚未上传。放弃后本机记录将被移除，无法恢复。" : "这次本机操作将被移除，保留服务端的记录。",
        confirmLabel: force ? (remove ? "仍要删除" : "确认覆盖") : "确认放弃",
        destructive: true,
      })
      if (ok) await resolveOutboxConflict(user, item.op_id, action, () => invalidateDomainQueries("transactions"))
    } catch (error) {
      notify(error instanceof Error ? error.message : "操作失败")
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  return (
    <div className="mt-1 flex max-h-[260px] flex-col gap-2 overflow-y-auto border-t border-[var(--edge)] pt-2">
      {conflicts.map((item) => (
        <div key={item.op_id} className="rounded-xl border border-[var(--edge)] bg-[var(--slot)]/60 p-2.5">
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <span className="font-medium text-[var(--ink)] [overflow-wrap:anywhere]">
              {item.action === "delete" ? "删除交易" : (!item.server_transaction && item.payload?.remark) || (item.action === "create" ? "新增交易" : "修改交易")}
            </span>
            {!item.server_transaction && item.payload && <MoneyText value={item.payload.amount_cents} className="text-[12.5px]" />}
          </div>
          <p className="mt-1 mb-1 text-[11.5px] text-[var(--danger)]">{item.message || "与服务端版本冲突"}</p>
          <ConflictComparison item={item} />
          <div className="flex items-center justify-end gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void resolve(item, "discard")}
            >
              放弃本地修改
            </Button>
            {canForceConflict(item) && (
              <Button
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => void resolve(item, "force")}
              >
                {item.action === "delete" ? "仍要删除" : "强制覆盖"}
              </Button>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

export function WorkspaceSyncNotice({ updatedAt }: { updatedAt: string }) {
  const { offline, items, storageError } = useSyncStatus()
  if (!offline && !items.length && !storageError) return null
  const stamp = new Date(updatedAt)
  const time = Number.isFinite(stamp.getTime()) ? stamp.toLocaleString("zh-CN", { hour12: false }) : "上次联网时"
  const incomplete = storageError || items.some((i) => i.action !== "create" && !i.meta?.prev_tx)
  return (
    <p role="status" className="mt-0 mb-3 text-[12.5px] text-[var(--muted)]">
      分类排行和提醒沿用{time}的数据。{incomplete && "部分本机变动无法计入汇总，请联网后核对。"}
    </p>
  )
}
