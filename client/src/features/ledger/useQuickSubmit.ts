import { useRef, useState } from "react"
import { invalidateDomainQueries, notify, useApp } from "@/core"
import { uploadTransactionFiles } from "@/features/files"
import { extractMerchantKeyword, recordAiCorrection, type FlywheelBannerCandidate } from "@/features/rules"
import { hapticTap } from "@/lib/haptics"
import { isBookMember } from "@/platform/bookSession"
import type { Transaction } from "@/types/api"
import { evalAmountExpression } from "./amountExpr"
import { submitQuickEntry, type QuickMode } from "./api"
import { buildQuickMeta } from "./QuickEntryRefundBanner"
import type { useQuickReview } from "./QuickEntryReview"
import { dismissQuickSaved, showQuickSaved } from "./QuickEntrySaved"
import { buildRuleCandidate } from "./ruleEvolution"
import type { SavedEntry } from "./syncApi"
import type { useQuickDraft } from "./useQuickDraft"

type SubmitOptions = {
  draft: ReturnType<typeof useQuickDraft>
  review: ReturnType<typeof useQuickReview>
  mode: QuickMode
  editing?: Transaction
  deleting: boolean
  close: () => void
  onSaved?: () => void
  onContinue?: (saved: SavedEntry) => void
  onCorrected?: (saved: SavedEntry) => void
  onFlywheelSuggest?: (suggestion: FlywheelBannerCandidate) => void
  pendingFiles?: File[]
  clearPendingFiles?: () => void
}

export function useQuickSubmit({
  draft, review, mode, editing, deleting, close, onSaved, onContinue, onCorrected, onFlywheelSuggest, pendingFiles, clearPendingFiles,
}: SubmitOptions) {
  const { user, prefs, editTransaction } = useApp()
  const { accounts, categories, isRefund, type, amountRaw, accountId, toAccountId, categoryId, idempotencyKey } = draft
  const { initial, setFormError } = draft
  const { refundSource } = review
  const transaction = mode === "transactions"
  const inFlight = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const busy = submitting || deleting || review.checking

  async function submit(keepOpen: boolean) {
    if (inFlight.current || busy || review.blocked) return
    if (editing && editing.id > 0 && !editing.updated_at?.trim()) return setFormError("缺少交易版本，请刷新明细后重试")
    let amountCents: number
    try {
      amountCents = evalAmountExpression(amountRaw).cents
    } catch (err) {
      return setFormError(err instanceof Error ? err.message : "金额无效")
    }
    if (amountCents <= 0) return setFormError("金额必须大于零")
    if (!accountId || !accounts.some((a) => a.id === accountId)) return setFormError("请选择账户")
    if (type === "transfer" && (!toAccountId || accountId === toAccountId || !accounts.some((a) => a.id === toAccountId))) {
      return setFormError("请选不同的转入账户")
    }
    if (!transaction && !draft.name.trim()) return setFormError("请输入名称")
    inFlight.current = true
    setFormError("")
    setSubmitting(true)
    const refundOfId = refundSource?.id ?? initial.refund_of_id
    let receipt: SavedEntry | undefined
    const saved = await submitQuickEntry({
      mode, editId: initial.id, baseUpdatedAt: initial.updated_at, existing: editing,
      meta: buildQuickMeta({ isRefund, accounts, categories, accountId, toAccountId, categoryId, refundSource, initial }),
      user, idempotencyKey, onError: review.onError,
      done: (entry) => { receipt = entry },
      body: {
        type, amount_cents: amountCents, account_id: accountId, to_account_id: toAccountId, category_id: categoryId,
        ...(draft.useRules ? { use_category_rules: true } : {}),
        tags: draft.tags, occurred_on: draft.occurredOn, remark: draft.remark.trim(),
        exclude_from_stats: draft.excludeFromStats,
        ...(refundOfId ? { refund_of_id: refundOfId } : {}),
        ...(!transaction ? { name: draft.name.trim() } : {}),
        ...(mode === "recurring" ? { frequency: draft.frequency } : {}),
      },
    })
    if (saved) {
      if (!editing && pendingFiles?.length) {
        if (receipt?.local) {
          notify("交易已离线暂存，联网同步后请在明细中补传附件")
        } else if (receipt?.transaction) {
          const uploaded = await uploadTransactionFiles(receipt.transaction, pendingFiles)
          receipt.transaction = uploaded.transaction
          void invalidateDomainQueries("transactions").catch(() => notify("刷新明细失败"))
          if (uploaded.failed.length > 0) notify("交易已保存，部分附件上传失败：" + uploaded.failed[0])
        }
        clearPendingFiles?.()
      }
      hapticTap("success")
      let flywheelSuggestion: FlywheelBannerCandidate | undefined
      if (
        transaction && !editing && !isRefund && !isBookMember() &&
        draft.aiSnapshot && (type === "expense" || type === "income") && categoryId != null &&
        ((draft.categoryChosen && draft.aiSnapshot.categoryId !== categoryId) ||
          (draft.accountChosen && draft.aiSnapshot.accountId !== accountId))
      ) {
        const keyword = extractMerchantKeyword(draft.remark)
        const category = keyword ? categories.find((cat) => cat.id === categoryId) : undefined
        if (keyword && category) {
          const result = recordAiCorrection({ keyword, categoryId, accountId: accountId ?? undefined })
          if (result.shouldSuggest) {
            flywheelSuggestion = {
              keyword: result.keyword,
              categoryId: result.categoryId,
              categoryName: category.name,
              type,
              accountId: result.accountId,
              count: result.count,
            }
          }
        }
      }
      if (editing) dismissQuickSaved(user, editing)
      if (draft.first) onSaved?.()
      if (keepOpen && receipt) {
        // 支付通知和识图回填的日期只属于这一笔。
        const singleReceipt = onSaved && initial.amount_cents != null
        draft.startNext(singleReceipt ? false : undefined)
        onContinue?.(receipt)
        if (flywheelSuggestion) onFlywheelSuggest?.(flywheelSuggestion)
      } else {
        close()
        if (receipt) {
          if (editing && !isRefund) {
            receipt.ruleCandidate = buildRuleCandidate({
              editing, categoryChosen: draft.categoryChosen, type, categoryId, categories, remark: draft.remark,
            })
          } else if (flywheelSuggestion) {
            receipt.flywheelSuggestion = flywheelSuggestion
          }
          if (onCorrected) onCorrected(receipt)
          else showQuickSaved({ user, hidden: prefs.hide_amounts, saved: receipt, onEdit: editTransaction })
        }
      }
    }
    if (!saved || keepOpen) {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  return { busy, submitting, submit }
}
