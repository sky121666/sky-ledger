import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { History, Plus, RotateCcw, Trash2 } from "lucide-react"
import { BentoCard } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { notify } from "@/core"
import {
  LOCAL_SNAPSHOTS_KEY,
  createLocalSnapshot,
  deleteLocalSnapshot,
  fetchLocalSnapshots,
  formatSnapshotSize,
  formatSnapshotTime,
  restoreLocalSnapshot,
  snapshotReasonLabel,
  type LocalSnapshotItem,
} from "./snapshotApi"

export function SnapshotTimeMachineCard() {
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: LOCAL_SNAPSHOTS_KEY,
    queryFn: fetchLocalSnapshots,
    retry: false,
  })
  const [busyId, setBusyId] = useState<string>("")
  const [creating, setCreating] = useState(false)
  const [confirmId, setConfirmId] = useState<string>("")
  const [error, setError] = useState("")
  const [restoredMsg, setRestoredMsg] = useState("")

  if (!data?.supported) return null

  const items = data.items ?? []
  const busy = creating || busyId !== ""

  async function refreshList() {
    await qc.invalidateQueries({ queryKey: LOCAL_SNAPSHOTS_KEY })
  }

  async function handleCreate() {
    if (busy) return
    setCreating(true)
    setError("")
    try {
      await createLocalSnapshot("manual")
      await refreshList()
      notify("已创建本地快照")
    } catch (e) {
      setError(e instanceof Error ? e.message : "创建快照失败")
    } finally {
      setCreating(false)
    }
  }

  async function handleRestore(item: LocalSnapshotItem) {
    if (busy) return
    setBusyId(item.id)
    setError("")
    try {
      await restoreLocalSnapshot(item.id)
      setConfirmId("")
      await refreshList()
      setRestoredMsg(`已回滚至 ${formatSnapshotTime(item.created_at)}，回滚前状态已自动备份。`)
    } catch (e) {
      setError(e instanceof Error ? e.message : "回滚快照失败")
    } finally {
      setBusyId("")
    }
  }

  async function handleDelete(item: LocalSnapshotItem) {
    if (busy) return
    setBusyId(item.id)
    setError("")
    try {
      await deleteLocalSnapshot(item.id)
      if (confirmId === item.id) setConfirmId("")
      await refreshList()
      notify("已删除快照")
    } catch (e) {
      setError(e instanceof Error ? e.message : "删除快照失败")
    } finally {
      setBusyId("")
    }
  }

  return (
    <BentoCard
      title="本地时光机"
      action={
        <Button size="sm" variant="primary" loading={creating} disabled={busy} onClick={() => void handleCreate()}>
          <Plus size={14} strokeWidth={1.75} aria-hidden />
          立即快照
        </Button>
      }
    >
      {error && (
        <div role="alert" className="mb-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--danger)]">
          {error}
        </div>
      )}
      {restoredMsg && (
        <div role="status" className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-[var(--edge)] bg-[var(--slot)] px-3 py-2 text-[12.5px] text-[var(--ink)]">
          <span>{restoredMsg}</span>
          <Button size="sm" variant="secondary" onClick={() => location.reload()}>
            刷新账本
          </Button>
        </div>
      )}
      {items.length === 0 ? (
        <div className="flex items-center gap-2.5 py-3 text-[12.5px] text-[var(--muted)]">
          <History size={16} strokeWidth={1.75} aria-hidden className="shrink-0" />
          <span>暂无本地快照，最多保留最近 10 份安全点。</span>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--edge)]">
          {items.map((item) => {
            const isConfirming = confirmId === item.id
            const isRowBusy = busyId === item.id
            return (
              <li key={item.id} className="flex flex-col gap-2 py-2.5 first:pt-1 last:pb-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Badge tone={item.reason === "pre-restore" ? "warn" : "neutral"}>
                        {snapshotReasonLabel(item.reason)}
                      </Badge>
                      <span className="truncate text-[12.5px] font-medium tabular-nums text-[var(--ink)]">
                        {formatSnapshotTime(item.created_at)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] tabular-nums text-[var(--muted)]">
                      {formatSnapshotSize(item.size_bytes)}
                    </p>
                  </div>
                  {!isConfirming && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="soft"
                        disabled={busy}
                        onClick={() => setConfirmId(item.id)}
                      >
                        <RotateCcw size={13} strokeWidth={1.75} aria-hidden />
                        回滚
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`删除快照 ${item.id}`}
                        loading={isRowBusy}
                        disabled={busy}
                        onClick={() => void handleDelete(item)}
                      >
                        <Trash2 size={14} strokeWidth={1.75} aria-hidden />
                      </Button>
                    </div>
                  )}
                </div>
                {isConfirming && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--edge)] bg-[var(--slot)] px-2.5 py-2">
                    <span className="text-[12px] text-[var(--ink-secondary)]">
                      回滚前将自动创建保护快照，确认恢复此节点？
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="secondary" disabled={isRowBusy} onClick={() => setConfirmId("")}>
                        取消
                      </Button>
                      <Button size="sm" variant="danger" loading={isRowBusy} disabled={busy} onClick={() => void handleRestore(item)}>
                        确认回滚
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </BentoCard>
  )
}
