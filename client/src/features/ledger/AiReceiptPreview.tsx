import { useEffect, useState } from "react"
import { Check, Eye, EyeOff } from "lucide-react"
import { Link } from "react-router-dom"
import { MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import { formatMoney, useApp } from "@/core"
import type { Account, QuickEntryDraft } from "@/types/api"
import { AiMultiDraftList } from "./AiMultiDraftList"
import type { QuickEntryRecognizeResult } from "./api"
import { formatReceiptSize, type CompressedReceipt } from "@/lib/receiptImage"

type Props = {
  receipt: CompressedReceipt | null
  result: QuickEntryRecognizeResult | null
  accounts?: Account[]
  defaultAccountId?: number
  disabled: boolean
  onRemove: () => void
  onApply: (draft: QuickEntryDraft) => void
  onBatchSaved?: () => void
  onClearResult?: () => void
  onSettings?: () => void
}

export function AiReceiptPreview({
  receipt, result, accounts, defaultAccountId, disabled, onRemove, onApply, onBatchSaved, onClearResult, onSettings,
}: Props) {
  const { prefs } = useApp()
  const [revealed, setRevealed] = useState(false)
  useEffect(() => setRevealed(false), [receipt, result])
  const masked = prefs.hide_amounts && !revealed
  const draft = result?.draft
  const diagnostic = result?.message
  const source = result?.source === "ai" ? (receipt ? "AI 视觉" : "AI 语义") : "本地解析"

  return (
    <>
      {receipt && (
        <div className="mt-2 flex items-center gap-2 text-xs text-[var(--muted)]">
          <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg">
            <img
              src={receipt.previewUrl}
              alt="小票预览"
              className={masked ? "h-full w-full scale-110 object-cover blur-md" : "h-full w-full object-cover"}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[var(--ink)]">{masked ? "已选小票图片（已遮蔽）" : receipt.name}</div>
            <span>{formatReceiptSize(receipt.bytes)}</span>
          </div>
          {prefs.hide_amounts && (
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => setRevealed((v) => !v)}>
              {revealed ? <EyeOff size={13} /> : <Eye size={13} />}
              {revealed ? "隐藏" : "查看"}
            </Button>
          )}
          <Button variant="ghost" size="sm" disabled={disabled} onClick={onRemove}>移除</Button>
        </div>
      )}
      {diagnostic && (
        <div role="alert" className="mt-2 rounded-xl bg-[var(--warn-soft)] px-3 py-2 text-xs leading-5 text-[var(--warn)]">
          {diagnostic}
          {/设置|服务商|上传|视觉模型|配置/.test(diagnostic) && (
            <Link className="ml-2 whitespace-nowrap underline" to="/settings?tab=ai" onClick={(event) => {
              if (!onSettings || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              if (!disabled) onSettings()
            }}>前往配置</Link>
          )}
        </div>
      )}
      {result?.drafts && result.drafts.length > 1 ? (
        <AiMultiDraftList
          source={result.source}
          drafts={result.drafts}
          accounts={accounts}
          defaultAccountId={defaultAccountId}
          disabled={disabled}
          onApplySingle={onApply}
          onBatchSaved={onBatchSaved}
          onClear={() => onClearResult?.()}
        />
      ) : draft && (
        <div className="mt-2 flex items-center gap-2 rounded-xl border border-[var(--edge)] bg-[var(--card)] px-3 py-2">
          <div className="min-w-0 flex-1 space-y-1 text-xs text-[var(--muted)]">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={result.source === "ai" ? "accent" : "neutral"}>{source}</Badge>
              {prefs.hide_amounts && revealed
                ? <span className="font-semibold tabular-nums text-[var(--accent-ink)]">{formatMoney(draft.amount_cents)}</span>
                : <MoneyText value={draft.amount_cents} className="text-[var(--accent-ink)]" />}
              {prefs.hide_amounts && !receipt && (
                <Button variant="ghost" size="sm" disabled={disabled} onClick={() => setRevealed((v) => !v)} className="h-6 px-2 text-[11px]">
                  {revealed ? <EyeOff size={12} /> : <Eye size={12} />}
                  {revealed ? "隐藏" : "查看"}
                </Button>
              )}
            </div>
            {draft.remark && <div className="break-words font-medium text-[var(--ink)]">{masked ? "识别摘要已隐藏" : draft.remark}</div>}
            <div>{[draft.suggested_category_name, draft.suggested_account_name, draft.occurred_on].filter(Boolean).join(" · ")}</div>
            <div className="flex flex-wrap gap-x-2">
              {Array.from(new Set(draft.suggested_tags)).map((tag) => <span key={tag}>#{tag}</span>)}
            </div>
          </div>
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onApply(draft)} className="shrink-0 text-[12px] text-[var(--accent-ink)]">
            <Check size={13} />已回填
          </Button>
        </div>
      )}
    </>
  )
}
