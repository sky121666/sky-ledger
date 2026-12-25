import { useEffect, useState } from "react"
import { Check, X } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { makeIdempotencyKey, notify, useApp } from "@/core"
import type { Account, QuickEntryDraft } from "@/types/api"
import { submitQuickEntry } from "./api"

type EntryRow = {
  key: string
  draft: QuickEntryDraft
  checked: boolean
}

type Props = {
  source: "ai" | "local"
  drafts: QuickEntryDraft[]
  accounts?: Account[]
  defaultAccountId?: number
  disabled?: boolean
  onApplySingle: (draft: QuickEntryDraft) => void
  onBatchSaved?: () => void
  onClear: () => void
}

function toRows(drafts: QuickEntryDraft[]): EntryRow[] {
  return drafts.map((draft, i) => ({
    key: `${i}-${draft.occurred_on}-${draft.amount_cents}-${draft.remark}`,
    draft,
    checked: draft.type !== "transfer",
  }))
}

export function AiMultiDraftList({
  source, drafts, accounts = [], defaultAccountId, disabled, onApplySingle, onBatchSaved, onClear,
}: Props) {
  const { user } = useApp()
  const [rows, setRows] = useState<EntryRow[]>(() => toRows(drafts))
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setRows(toRows(drafts))
  }, [drafts])

  const fallbackAccount = accounts.find((a) => a.id === defaultAccountId) ?? accounts[0]
  const selected = rows.filter((r) => r.checked && r.draft.type !== "transfer")
  const totalCents = selected.reduce((sum, r) => sum + r.draft.amount_cents, 0)

  const resolveAccount = (draft: QuickEntryDraft) => {
    if (draft.suggested_account_id) {
      const hit = accounts.find((a) => a.id === draft.suggested_account_id)
      if (hit) return { id: hit.id, name: hit.name }
    }
    if (fallbackAccount) return { id: fallbackAccount.id, name: fallbackAccount.name }
    return null
  }

  const toggle = (key: string) => {
    setRows((prev) => prev.map((r) => r.key === key && r.draft.type !== "transfer" ? { ...r, checked: !r.checked } : r))
  }

  const remove = (key: string) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.key !== key)
      if (next.length === 0) onClear()
      return next
    })
  }

  const handleBatchSubmit = async () => {
    if (submitting || disabled || selected.length === 0) return
    setSubmitting(true)
    const succeededKeys = new Set<string>()
    let failed = 0
    for (const row of selected) {
      const account = resolveAccount(row.draft)
      if (!account) {
        failed++
        continue
      }
      const ok = await submitQuickEntry({
        mode: "transactions",
        user,
        idempotencyKey: makeIdempotencyKey(),
        meta: { account_name: account.name, category_name: row.draft.suggested_category_name },
        body: {
          type: row.draft.type,
          amount_cents: row.draft.amount_cents,
          account_id: account.id,
          category_id: row.draft.suggested_category_id,
          occurred_on: row.draft.occurred_on,
          remark: row.draft.remark,
          tags: row.draft.suggested_tags ?? [],
          exclude_from_stats: false,
          use_category_rules: !row.draft.suggested_category_id,
        },
        done: () => {},
        onError: () => {},
      })
      if (ok) succeededKeys.add(row.key)
      else failed++
    }
    setSubmitting(false)
    if (succeededKeys.size > 0) {
      const remaining = rows.filter((r) => !succeededKeys.has(r.key))
      setRows(remaining)
      if (failed === 0) {
        notify(`已批量入账 ${succeededKeys.size} 笔`)
        onClear()
        onBatchSaved?.()
      } else {
        notify(`已入账 ${succeededKeys.size} 笔，${failed} 笔失败请核对`)
      }
    } else if (failed > 0) {
      notify("批量入账失败，请检查账户或网络状态")
    }
  }

  return (
    <div className="mt-2 rounded-xl border border-[var(--edge)] bg-[var(--card)] p-2.5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          <Badge tone={source === "ai" ? "accent" : "neutral"}>{source === "ai" ? "AI 语义" : "本地解析"}</Badge>
          <span className="font-medium text-[var(--ink)]">识别到 {rows.length} 笔</span>
          {selected.length > 0 && (
            <span className="text-[var(--muted)]">
              · 已选 {selected.length} 笔合计 <MoneyText value={totalCents} className="text-[var(--ink)]" />
            </span>
          )}
        </div>
        <Button
          type="button"
          variant="primary"
          size="sm"
          loading={submitting}
          disabled={disabled || submitting || selected.length === 0 || !fallbackAccount}
          onClick={() => void handleBatchSubmit()}
          className="h-7 rounded-[var(--radius-chip)] px-2.5 text-xs"
        >
          <Check size={13} strokeWidth={1.75} />
          批量入账 ({selected.length})
        </Button>
      </div>
      <ul className="divide-y divide-[var(--edge)] text-xs">
        {rows.map(({ key, draft, checked }) => {
          const account = resolveAccount(draft)
          const isTransfer = draft.type === "transfer"
          return (
            <li key={key} className="flex items-center gap-2 py-1.5">
              <input
                type="checkbox"
                checked={checked}
                disabled={submitting || disabled || isTransfer}
                onChange={() => toggle(key)}
                aria-label={`选择 ${draft.remark || "账单"}`}
                className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-[var(--ink)]">{draft.remark || "未命名流水"}</span>
                  <MoneyText
                    value={draft.type === "income" ? draft.amount_cents : -draft.amount_cents}
                    signed={draft.type === "income"}
                    className={draft.type === "income" ? "shrink-0 text-[var(--income)]" : "shrink-0 text-[var(--ink)]"}
                  />
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
                  <span className="truncate">
                    {[draft.suggested_category_name || (isTransfer ? "转账（请单笔回填）" : "未分类"), account?.name, draft.occurred_on].filter(Boolean).join(" · ")}
                  </span>
                  {isTransfer && (
                    <button type="button" onClick={() => onApplySingle(draft)} className="shrink-0 text-[var(--accent-ink)] underline">
                      单笔回填
                    </button>
                  )}
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`移除 ${draft.remark || "账单"}`}
                disabled={submitting || disabled}
                onClick={() => remove(key)}
                className="h-6 w-6 shrink-0 text-[var(--muted)]"
              >
                <X size={13} strokeWidth={1.75} />
              </Button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
