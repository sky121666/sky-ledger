import { useState } from "react"
import { Button, ResponsiveModal, useConfirm } from "@/components/ui"
import { notify } from "@/core"
import { applyHistory, canApply, type Selection } from "./api"
import { Entry, Fields, localTime } from "./HistoryFields"

const verbs = { rollback: "回滚", restore: "恢复", purge: "永久清除" }

export function HistoryReview({ selection, close, refresh }: {
  selection: Selection
  close: () => void
  refresh: (message?: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const confirm = useConfirm()
  const { event, action, current } = selection
  const target = event.before
  if (!target) return null
  const verb = verbs[action]
  const detail = {
    rollback: "将原地更新这笔交易并重新计算相关账户余额。先前的版本仍可查看。",
    restore: "将按原编号重新入账并更新余额。若已手动补记，请取消恢复。",
    purge: "将永久清除此交易的全部历史版本，无法再从回收站恢复。账户日志和导入批次仍会保留。",
  }[action]

  async function submit() {
    if (busy || !canApply(selection) || !await confirm({
      title: `确定${verb}交易 #${event.transaction_id}？`, description: detail,
      confirmLabel: "确认" + verb, destructive: action === "purge",
    })) return
    setBusy(true)
    try {
      await applyHistory(selection)
      notify(`交易 #${event.transaction_id} 已${verb}`)
      refresh()
    } catch (error) {
      refresh(error instanceof Error ? error.message : "操作失败，请重新核对版本")
    } finally {
      setBusy(false)
    }
  }

  return <ResponsiveModal title={verb + "预览"} onClose={() => !busy && close()} footer={
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="soft" disabled={busy} onClick={close}>返回</Button>
      <Button loading={busy} disabled={!canApply(selection)} variant={action === "purge" ? "danger" : "primary"}
        onClick={() => void submit()}>继续{verb}</Button>
    </div>
  }>
    <div className="grid min-w-0 gap-3 text-[13px]">
      <Entry tx={target} />
      <span className="text-[var(--muted)]">{current ? "目标版本" : "删除时间"} · {localTime(current ? target.updated_at : event.recorded_at)}</span>
      {action !== "purge" && <Fields before={current} after={target} preview />}
      {action === "rollback" && <span>只回滚交易字段，保留当前的附件、拆分和疑似重复标记。</span>}
      <strong className="font-medium leading-relaxed">{detail}</strong>
    </div>
  </ResponsiveModal>
}
