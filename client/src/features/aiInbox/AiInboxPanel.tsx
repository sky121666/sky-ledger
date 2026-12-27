import { useCallback, useEffect, useState } from "react"
import { ReceiptText, X } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { notify, todayISO, useApp } from "@/core"
import { cn } from "@/lib/utils"
import { clearFailedAiInboxItems, commitAiInboxItem, commitAllCleanAiInboxItems, removeAiInboxItem, useAiInbox } from "./aiQueueStore"
import type { AiQueueItem, AiRiskTag } from "./types"

const labels: Partial<Record<AiRiskTag, string>> = {
  duplicate: "疑似重复", large: "大额", transfer: "待确认转入账户",
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT"
}

export function AiInboxPanel({ user, onReview }: { user: number; onReview: (item: AiQueueItem) => void }) {
  const { items, readyCount, runningCount, cleanReadyIds, failedCount } = useAiInbox(user)
  const hidden = useApp().prefs.hide_amounts
  const [batchBusy, setBatchBusy] = useState(false)
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [activeId, setActiveId] = useState<string | null>(null)
  const [reviewedCount, setReviewedCount] = useState(0)

  const resolvedActiveId = items.some((i) => i.id === activeId)
    ? activeId
    : (items.find((i) => i.status === "ready")?.id ?? items[0]?.id ?? null)
  const activeIndex = resolvedActiveId ? items.findIndex((i) => i.id === resolvedActiveId) : -1
  const activeItem = activeIndex >= 0 ? items[activeIndex] : undefined

  const advanceFrom = useCallback((id: string) => {
    const idx = items.findIndex((i) => i.id === id)
    if (idx < 0) return
    const next = items[idx + 1]?.id ?? items[idx - 1]?.id ?? null
    setActiveId(next)
  }, [items])

  const save = useCallback(async (id?: string) => {
    if (batchBusy) return
    if (id) {
      if (savingIds.has(id)) return
      setSavingIds((prev) => new Set(prev).add(id))
      advanceFrom(id)
      try {
        await commitAiInboxItem(user, id)
        setReviewedCount((n) => n + 1)
      } catch (error) {
        notify(error instanceof Error ? error.message : "入账失败，请重试")
      } finally {
        setSavingIds((prev) => {
          const next = new Set(prev)
          next.delete(id)
          return next
        })
      }
      return
    }
    if (savingIds.size > 0) return
    setBatchBusy(true)
    try {
      const batchCount = cleanReadyIds.length
      await commitAllCleanAiInboxItems(user)
      setReviewedCount((n) => n + batchCount)
    } catch (error) {
      notify(error instanceof Error ? error.message : "入账失败，请重试")
    } finally { setBatchBusy(false) }
  }, [advanceFrom, batchBusy, cleanReadyIds.length, savingIds, user])

  const skip = useCallback((id: string) => {
    if (batchBusy || savingIds.has(id)) return
    advanceFrom(id)
    removeAiInboxItem(user, id)
    setReviewedCount((n) => n + 1)
  }, [advanceFrom, batchBusy, savingIds, user])

  useEffect(() => {
    if (!items.length) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || batchBusy) return
      if (isEditableTarget(e.target)) return
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault()
        const delta = e.key === "ArrowDown" ? 1 : -1
        const nextIdx = activeIndex < 0 ? 0 : Math.max(0, Math.min(items.length - 1, activeIndex + delta))
        setActiveId(items[nextIdx]?.id ?? null)
        return
      }
      if (!activeItem || savingIds.has(activeItem.id)) return
      if (e.key === "Enter") {
        if (e.target instanceof HTMLElement && e.target.closest("button, a")) return
        if (activeItem.status !== "ready") return
        e.preventDefault()
        if (activeItem.draft?.type === "transfer") onReview(activeItem)
        else void save(activeItem.id)
        return
      }
      if (e.key === "Escape" || e.key === "Backspace") {
        e.preventDefault()
        e.stopPropagation()
        skip(activeItem.id)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [activeIndex, activeItem, batchBusy, items, onReview, save, savingIds, skip])

  const totalSession = reviewedCount + readyCount
  const progressPct = totalSession > 0 ? Math.min(100, Math.round((reviewedCount / totalSession) * 100)) : 0

  return (
    <section aria-label="AI 收件箱" className="min-w-0 text-[13px]">
      {(readyCount > 0 || runningCount > 0 || cleanReadyIds.length > 0 || failedCount > 0) && (
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--edge)] bg-[var(--slot)]/50 px-2.5 py-1.5" aria-live="polite">
          <div className="flex min-w-0 items-center gap-2">
            {readyCount > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium tabular-nums text-[var(--ink)]">
                待核对 {readyCount} 笔
              </span>
            )}
            {reviewedCount > 0 && readyCount > 0 && (
              <span aria-hidden className="h-1 w-12 overflow-hidden rounded-full bg-[var(--edge)]">
                <span className="block h-full rounded-full bg-[var(--accent)] transition-all duration-200" style={{ width: `${progressPct}%` }} />
              </span>
            )}
            {runningCount > 0 && <span className="text-[11.5px] text-[var(--muted)]">识别中 {runningCount}</span>}
          </div>
          <div className="flex items-center gap-1.5">
            {cleanReadyIds.length > 0 && (
              <Button size="sm" variant="accent" disabled={batchBusy || savingIds.size > 0} onClick={() => void save()}>
                一键全部确认
              </Button>
            )}
            {failedCount > 0 && (
              <Button size="sm" variant="ghost" onClick={() => clearFailedAiInboxItems(user)}>清除失败项</Button>
            )}
          </div>
        </div>
      )}
      {items.map((item) => {
        const { id, draft, status } = item
        const isActive = id === resolvedActiveId
        const itemBusy = batchBusy || savingIds.has(id)
        const risks = item.risks.filter((risk) => Object.hasOwn(labels, risk))
        const title = hidden ? "识别摘要已隐藏"
          : draft?.remark?.replace(/\s+[¥￥]?\d+(?:\.\d{1,2})?\s*[元块]?$/, "").trim() || draft?.remark || item.text || "票据识别"
        const meta = draft ? [
          draft.suggested_category_name || "未分类", draft.suggested_account_name, draft.occurred_on !== todayISO() ? draft.occurred_on : "",
        ].filter(Boolean).join(" · ")
          : status === "failed" ? (hidden ? "识别失败" : item.message) : status === "queued" ? "排队中" : "识别中…"
        return (
          <div
            key={id}
            data-active={isActive ? "true" : undefined}
            onMouseEnter={() => setActiveId(id)}
            className={cn(
              "flex flex-wrap items-center gap-2 border-b border-[var(--edge)] px-2 py-2 transition-colors last:border-0",
              isActive && "rounded-xl border-b-transparent bg-[var(--slot)]/75 ring-1 ring-[var(--accent)]/40",
            )}
          >
            <button type="button" disabled={itemBusy || status !== "ready"} onClick={() => { setActiveId(id); onReview(item) }}
              className="flex min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-xl text-left enabled:cursor-pointer enabled:hover:bg-[var(--slot)]">
              <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-[var(--slot)] text-[var(--accent-ink)]">
                {!hidden && item.thumbDataUrl ? <img alt="" className="size-full object-cover" src={item.thumbDataUrl} />
                  : <ReceiptText size={17} strokeWidth={1.75} />}
              </span>
              <span className="min-w-0">
                <span className="block truncate font-medium">{title}</span>
                <span className="block wrap-anywhere text-xs text-[var(--muted)]">{meta}</span>
                {!!risks.length && <span className="mt-1 flex flex-wrap gap-1">
                  {risks.map((risk) => <Badge key={risk} tone="warn">{labels[risk]}</Badge>)}
                </span>}
              </span>
            </button>
            {draft && <MoneyText value={draft.amount_cents} />}
            <div className="ml-auto flex items-center gap-1">
              {status === "ready" && <>
                <Button size="sm" variant="accent" disabled={itemBusy} onClick={() => draft?.type === "transfer" ? onReview(item) : void save(id)}>入账</Button>
                <Button size="sm" variant="soft" disabled={itemBusy} onClick={() => onReview(item)}>微调</Button>
              </>}
              <Button size="icon-sm" variant="ghost" disabled={itemBusy} aria-label="忽略待确认项" onClick={() => skip(id)}>
                <X size={15} strokeWidth={1.75} />
              </Button>
            </div>
          </div>
        )
      })}
      {readyCount > 0 && (
        <p className="mt-1.5 hidden px-1 text-[11px] text-[var(--muted)] sm:block">
          ↑↓ 切换 · Enter 确认 · Esc/⌫ 跳过
        </p>
      )}
    </section>
  )
}
