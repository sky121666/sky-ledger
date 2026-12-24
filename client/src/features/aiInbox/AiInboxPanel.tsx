import { useState } from "react"
import { ReceiptText, X } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { notify, todayISO, useApp } from "@/core"
import { clearFailedAiInboxItems, commitAiInboxItem, commitAllCleanAiInboxItems, removeAiInboxItem, useAiInbox } from "./aiQueueStore"
import type { AiQueueItem, AiRiskTag } from "./types"

const labels: Partial<Record<AiRiskTag, string>> = {
  duplicate: "疑似重复", large: "大额", transfer: "待确认转入账户",
}

export function AiInboxPanel({ user, onReview }: { user: number; onReview: (item: AiQueueItem) => void }) {
  const { items, runningCount, cleanReadyIds, failedCount } = useAiInbox(user)
  const hidden = useApp().prefs.hide_amounts
  const [busy, setBusy] = useState(false)
  async function save(id?: string) {
    if (busy) return
    setBusy(true)
    try {
      if (id) await commitAiInboxItem(user, id)
      else await commitAllCleanAiInboxItems(user)
    } catch (error) {
      notify(error instanceof Error ? error.message : "入账失败，请重试")
    } finally { setBusy(false) }
  }
  return (
    <section aria-label="AI 收件箱" className="min-w-0 text-[13px]">
      {(runningCount > 0 || cleanReadyIds.length >= 2 || failedCount > 0) && (
        <div className="flex flex-wrap items-center gap-2 py-1" aria-live="polite">
          {runningCount > 0 && <span className="text-[var(--muted)]">后台识别中… 剩余 {runningCount} 项</span>}
          {cleanReadyIds.length >= 2 && (
            <Button size="sm" variant="accent" disabled={busy} onClick={() => void save()}>
              一键入账 {cleanReadyIds.length} 笔无风险草稿
            </Button>
          )}
          {failedCount > 0 && (
            <Button size="sm" variant="ghost" onClick={() => clearFailedAiInboxItems(user)}>清除失败项</Button>
          )}
        </div>
      )}
      {items.map(item => {
        const { id, draft, status } = item
        const risks = item.risks.filter(risk => Object.hasOwn(labels, risk))
        const title = hidden ? "识别摘要已隐藏"
          : draft?.remark?.replace(/\s+[¥￥]?\d+(?:\.\d{1,2})?\s*[元块]?$/, "").trim() || draft?.remark || item.text || "票据识别"
        const meta = draft ? [
          draft.suggested_category_name || "未分类", draft.suggested_account_name, draft.occurred_on !== todayISO() ? draft.occurred_on : "",
        ].filter(Boolean).join(" · ")
          : status === "failed" ? (hidden ? "识别失败" : item.message) : status === "queued" ? "排队中" : "识别中…"
        return (
          <div key={id} className="flex flex-wrap items-center gap-2 border-b border-[var(--edge)] py-2 last:border-0">
            <button type="button" disabled={busy || status !== "ready"} onClick={() => onReview(item)}
              className="flex min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-xl text-left enabled:cursor-pointer enabled:hover:bg-[var(--slot)]">
              <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-[var(--slot)] text-[var(--accent-ink)]">
                {!hidden && item.thumbDataUrl ? <img alt="" className="size-full object-cover" src={item.thumbDataUrl} />
                  : <ReceiptText size={17} strokeWidth={1.75} />}
              </span>
              <span className="min-w-0">
                <span className="block truncate font-medium">{title}</span>
                <span className="block wrap-anywhere text-xs text-[var(--muted)]">{meta}</span>
                {!!risks.length && <span className="mt-1 flex flex-wrap gap-1">
                  {risks.map(risk => <Badge key={risk} tone="warn">{labels[risk]}</Badge>)}
                </span>}
              </span>
            </button>
            {draft && <MoneyText value={draft.amount_cents} />}
            <div className="ml-auto flex items-center gap-1">
              {status === "ready" && <>
                <Button size="sm" variant="accent" disabled={busy} onClick={() => draft?.type === "transfer" ? onReview(item) : void save(id)}>入账</Button>
                <Button size="sm" variant="soft" disabled={busy} onClick={() => onReview(item)}>微调</Button>
              </>}
              <Button size="icon-sm" variant="ghost" disabled={busy} aria-label="忽略待确认项" onClick={() => removeAiInboxItem(user, id)}>
                <X size={15} strokeWidth={1.75} />
              </Button>
            </div>
          </div>
        )
      })}
    </section>
  )
}
