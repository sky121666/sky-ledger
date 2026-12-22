import { useEffect, useState } from "react"
import { MoneyText } from "@/components/bento"
import { Button, ResponsiveModal } from "@/components/ui"
import { invalidateDomainQueries, txTypeLabels } from "@/core"
import { previewRecurringResume, resumeRecurring, type ResumeItem, type ResumePreview } from "./recurringResume"

function message(error: unknown) {
  if (error instanceof TypeError) return "网络连接中断，请联网后重新核对规则和流水。"
  return error instanceof Error ? error.message : "无法确认恢复结果，请重新核对。"
}

export function RecurringResumeModal({
  id,
  accounts,
  close,
}: {
  id: number
  accounts: Map<number, string>
  close: () => void
}) {
  const [preview, setPreview] = useState<ResumePreview>()
  const [selected, setSelected] = useState<Map<string, ResumeItem>>(new Map())
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [changed, setChanged] = useState(false)

  const loadPage = async (page: number) => {
    setLoading(true)
    setError("")
    try {
      const current = await previewRecurringResume(id, page)
      if (preview && current.preview_token !== preview.preview_token) {
        setSelected(new Map())
        setChanged(true)
      }
      setPreview(current)
    } catch (e) {
      setError(message(e))
      void invalidateDomainQueries("recurring")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadPage(1)
  }, [id])

  const toggle = (item: ResumeItem) => {
    const next = new Map(selected)
    if (next.has(item.occurred_on)) next.delete(item.occurred_on)
    else next.set(item.occurred_on, item)
    setSelected(next)
    setChanged(false)
  }

  const submit = async () => {
    if (!preview || saving || loading || error) return
    setSaving(true)
    try {
      await resumeRecurring(id, preview.preview_token, [...selected.keys()].sort())
      close()
    } catch (e) {
      setError(message(e))
      void invalidateDomainQueries("recurring")
    } finally {
      setSaving(false)
    }
  }

  const pages = preview ? Math.ceil(preview.total / preview.page_size) : 0
  const destination = preview?.to_account_id ? accounts.get(preview.to_account_id) : undefined
  const chosen = Array.from(selected.values())
  const duplicates = chosen.filter((item) => item.possible_duplicate).length
  const total = chosen.reduce((sum, item) => sum + item.amount_cents, 0)
  const footer = (
    <div className="space-y-3">
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {chosen.length > 0 && (
        <div aria-live="polite" className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>已选 {chosen.length} 笔，合计 <MoneyText value={total} /></span>
          {duplicates > 0 && <span className="text-[var(--warn)]">其中 {duplicates} 笔可能重复</span>}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={close} disabled={saving}>取消</Button>
        {error ? (
          <Button variant="primary" onClick={() => void loadPage(1)}>重新核对</Button>
        ) : (
          <Button variant="primary" loading={saving} disabled={!preview || loading} onClick={() => void submit()}>
            {chosen.length ? `补记 ${chosen.length} 笔并恢复` : "从下期开始"}
          </Button>
        )}
      </div>
    </div>
  )

  return (
    <ResponsiveModal title="恢复自动记账" onClose={() => !saving && close()} footer={footer}>
      {loading && <p role="status" className="text-sm text-[var(--muted)]">正在核对计划和已有流水…</p>}
      {preview && !loading && (
        <div className="space-y-3 text-sm text-[var(--ink)]">
          <div>
            <p className="break-words font-medium">{preview.name}</p>
            <p className="mt-1 text-[var(--muted)]">
              {[txTypeLabels[preview.type], accounts.get(preview.account_id)].filter(Boolean).join(" · ")}
              {destination && ` → ${destination}`}
            </p>
          </div>
          <p>下次自动记账日为 <strong className="tabular-nums">{preview.next_run_on}</strong></p>
          {changed && <p role="status" className="text-[var(--warn)]">计划或流水已变化，请重新选择补记日期。</p>}
          {preview.total === 0 ? (
            <p className="text-[var(--muted)]">暂停期间没有到期的账目。</p>
          ) : (
            <>
              <p className="text-[13px] leading-relaxed text-[var(--muted)]">
                已到期 {preview.total} 笔，默认全部跳过。只勾选需要补记的日期，避免与手动记账重复。
              </p>
              <fieldset disabled={saving || !!error} className="max-h-[36dvh] divide-y divide-[var(--edge)] overflow-y-auto overscroll-contain">
                <legend className="sr-only">选择补记日期</legend>
                {preview.items.map((item) => (
                  <label key={item.occurred_on} className="flex min-h-12 cursor-pointer items-center gap-3 px-1 py-2">
                    <input type="checkbox" className="size-4 shrink-0 accent-[var(--accent)]"
                      checked={selected.has(item.occurred_on)} onChange={() => toggle(item)} />
                    <span className="flex-1 tabular-nums">
                      <span>{item.occurred_on}</span>
                      {item.possible_duplicate && (
                        <span className="block text-xs text-[var(--warn)]">同日已有同额流水，可能重复</span>
                      )}
                    </span>
                    <MoneyText value={item.amount_cents} />
                  </label>
                ))}
              </fieldset>
              {pages > 1 && (
                <div className="flex items-center justify-between text-xs text-[var(--muted)]">
                  <Button size="sm" disabled={saving || !!error || preview.page <= 1} onClick={() => void loadPage(preview.page - 1)}>上一页</Button>
                  {preview.page} / {pages}
                  <Button size="sm" disabled={saving || !!error || preview.page >= pages} onClick={() => void loadPage(preview.page + 1)}>下一页</Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </ResponsiveModal>
  )
}
