import { useState } from "react"
import { AlertTriangle, CloudUpload, RefreshCw, WifiOff } from "lucide-react"
import { Button, Popover, PopoverContent, PopoverTrigger } from "@/components/ui"
import { invalidateDomainQueries, notify, useApp } from "@/core"
import { cn } from "@/lib/utils"
import { flushOutbox, resolveOutboxConflict, useSyncStatus } from "@/platform/syncQueue"
import { MoneyText } from "./MoneyText"

export function SyncStatusPill({ compact = false }: { compact?: boolean }) {
  const { user } = useApp()
  const status = useSyncStatus()
  const [open, setOpen] = useState(false)

  if (!status.offline && !status.syncing && status.pendingCount === 0 && status.conflictCount === 0) {
    return null
  }

  const hasConflict = status.conflictCount > 0
  const label = hasConflict
    ? `冲突 ${status.conflictCount}`
    : status.syncing
      ? "同步中"
      : status.offline
        ? status.pendingCount > 0
          ? `离线 · ${status.pendingCount}`
          : "离线"
        : `待同步 ${status.pendingCount}`

  const Icon = hasConflict ? AlertTriangle : status.syncing ? RefreshCw : status.offline ? WifiOff : CloudUpload
  const toneClass = hasConflict
    ? "bg-[var(--danger-soft)] text-[var(--danger)]"
    : "bg-[var(--warn-soft)] text-[var(--warn)]"

  const conflicts = status.items.filter((i) => i.status !== "pending")

  const syncNow = () => {
    void flushOutbox(user, () => invalidateDomainQueries("transactions")).then((res) => {
      if (res.failed) notify("当前仍无法连接服务端，稍后重试")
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
          <Icon size={13} strokeWidth={1.9} className={status.syncing ? "animate-spin" : undefined} />
          {!compact && <span className="tabular-nums">{label}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,320px)] p-3">
        <div className="flex items-center justify-between gap-2 pb-2">
          <div className="min-w-0">
            <p className="m-0 text-[13.5px] font-semibold text-[var(--ink)]">{label}</p>
            <p className="m-0 text-[12px] text-[var(--muted)]">
              {status.offline ? "当前离线，记账会暂存在本机" : status.pendingCount > 0 ? `共有 ${status.pendingCount} 条等待上传` : "所有修改已处理"}
            </p>
          </div>
          <Button variant="secondary" size="sm" loading={status.syncing} disabled={status.pendingCount === 0} onClick={syncNow}>
            立即同步
          </Button>
        </div>
        {conflicts.length > 0 && (
          <div className="mt-1 flex max-h-[260px] flex-col gap-2 overflow-y-auto border-t border-[var(--edge)] pt-2">
            {conflicts.map((item) => (
              <div key={item.op_id} className="rounded-xl border border-[var(--edge)] bg-[var(--slot)]/60 p-2.5">
                <div className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="truncate font-medium text-[var(--ink)]">
                    {item.action === "delete" ? "删除交易" : item.payload?.remark || (item.action === "create" ? "新增交易" : "修改交易")}
                  </span>
                  {item.payload && <MoneyText value={item.payload.amount_cents} className="text-[12.5px]" />}
                </div>
                <p className="mt-1 mb-1 text-[11.5px] text-[var(--danger)]">{item.message || "与服务端版本冲突"}</p>
                {item.server_transaction && (
                  <p className="mt-0 mb-2 truncate text-[11.5px] text-[var(--muted)] tabular-nums">
                    服务端：{item.server_transaction.occurred_on} · {item.server_transaction.remark || item.server_transaction.category_name} · ¥{(item.server_transaction.amount_cents / 100).toFixed(2)}
                  </p>
                )}
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void resolveOutboxConflict(user, item.op_id, "discard", () => invalidateDomainQueries("transactions")).catch((e) => notify(e instanceof Error ? e.message : "操作失败"))}
                  >
                    放弃本地修改
                  </Button>
                  {item.status === "conflict" && !(item.action === "update" && !item.server_transaction) && (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => void resolveOutboxConflict(user, item.op_id, "force", () => invalidateDomainQueries("transactions")).catch((e) => notify(e instanceof Error ? e.message : "操作失败"))}
                    >
                      强制覆盖
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
