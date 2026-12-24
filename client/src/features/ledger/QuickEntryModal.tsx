import { useId, useRef, useState } from "react"
import { ScanText } from "lucide-react"
import { Link } from "react-router-dom"
import { QuickEntryFooter } from "./QuickEntryFooter"
import { useAiFeedback } from "./AiStagePreview"
import { Button, Field, Input, ResponsiveModal, SegmentedControl, Select } from "@/components/ui"
import { evalMoneyCents, txTypeLabels, useApp } from "@/core"
import type { RecurringItem, Transaction, TxType } from "@/types/api"
import { AiRecognizeBar } from "./AiRecognizeBar"
import { submitQuickEntry, type QuickMode } from "./api"
import { AmountFocalInput } from "./AmountFocalInput"
import { QuickEntryDetails } from "./QuickEntryDetails"
import { QuickPickersSection } from "./QuickEntryPickers"
import { buildQuickMeta, QuickEntryRefundBanner } from "./QuickEntryRefundBanner"
import { useQuickReview } from "./QuickEntryReview"
import { dismissQuickSaved, showQuickSaved } from "./QuickEntrySaved"
import { QuickEntryTemplate } from "./QuickEntryTemplate"
import { buildRuleCandidate } from "./ruleEvolution"
import { receiptAccount, type SavedEntry } from "./syncApi"
import { useQuickDraft, type InitialQuick } from "./useQuickDraft"
import { useTransactionDelete } from "./useTransactionDelete"

const freqOptions = [{ value: "monthly", label: "每月" }, { value: "weekly", label: "每周" }, { value: "daily", label: "每日" }]

type QuickProps = {
  close: () => void
  initial?: InitialQuick
  latest?: Transaction
  mode?: QuickMode
  prefillText?: string
  initialAiOpen?: boolean
  onStartRefund?: (tx: Transaction) => void
  onSaved?: () => void
}

export function Quick(props: QuickProps) {
  const [lastSaved, setLastSaved] = useState<SavedEntry>()
  const [correcting, setCorrecting] = useState<Transaction>()
  return (
    <>
      <QuickForm {...props} lastSaved={lastSaved} onContinue={setLastSaved} onCorrect={setCorrecting}
        dismissReceipt={() => setLastSaved((value) => value === lastSaved ? undefined : value)} />
      {correcting && (
        <QuickForm initial={correcting} close={() => setCorrecting(undefined)}
          onCorrected={setLastSaved} dismissReceipt={() => setLastSaved(undefined)} />
      )}
    </>
  )
}

function QuickForm({
  close, initial: seed = {}, latest, mode = "transactions", prefillText, initialAiOpen, onStartRefund, onSaved,
  lastSaved, onContinue, onCorrect, onCorrected, dismissReceipt,
}: QuickProps & {
  lastSaved?: SavedEntry
  onContinue?: (saved: SavedEntry) => void
  onCorrect?: (tx: Transaction) => void
  onCorrected?: (saved: SavedEntry) => void
  dismissReceipt: () => void
}) {
  const { user, prefs, editTransaction } = useApp()
  const { requestDelete, deleteDialog, deleting } = useTransactionDelete()
  const draft = useQuickDraft(seed, mode === "transactions")
  const { changed, applyAI } = useAiFeedback(draft)
  const { accounts, categories, isRefund, type, amountRaw, accountId, toAccountId, categoryId, idempotencyKey } = draft
  const { initial, update, formError, setFormError } = draft
  const [submitting, setSubmitting] = useState(false)
  const [aiToggled, setAiToggled] = useState<{ key: string; open: boolean } | null>(null)
  const aiOpen = aiToggled?.key === idempotencyKey ? aiToggled.open : Boolean(draft.first && (initialAiOpen || prefillText))
  const setAiOpen = (open: boolean) => setAiToggled({ key: idempotencyKey, open })
  const inFlight = useRef(false)
  const formId = useId()
  const transaction = mode === "transactions"
  const editing = transaction && initial.id ? initial as Transaction : undefined
  const canKeepOpen = transaction && !initial.id && !isRefund
  const review = useQuickReview({ editing, latest, draft, onChanged: (tx) => {
    dismissQuickSaved(user, tx)
    onCorrected?.({
      transaction: tx, local: false, editId: tx.id, clientKey: tx.client_key || idempotencyKey,
      amountCents: tx.amount_cents, account: receiptAccount(tx.type, tx.account_name, tx.to_account_name),
    })
  } })
  const { refundSource } = review
  const busy = submitting || deleting || review.checking

  async function submit(keepOpen: boolean) {
    if (inFlight.current || busy || review.blocked) return
    if (editing && editing.id > 0 && !editing.updated_at?.trim()) return setFormError("缺少交易版本，请刷新明细后重试")
    let amountCents: number
    try {
      amountCents = evalMoneyCents(amountRaw)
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
    const saved = await submitQuickEntry({
      mode, editId: initial.id, baseUpdatedAt: initial.updated_at, existing: editing,
      meta: buildQuickMeta({ isRefund, accounts, categories, accountId, toAccountId, categoryId, refundSource, initial }),
      user, idempotencyKey, onError: review.onError,
      done: (receipt) => {
        if (editing) dismissQuickSaved(user, editing)
        if (draft.first) onSaved?.()
        if (keepOpen && receipt) {
          draft.startNext()
          onContinue?.(receipt)
          return
        }
        close()
        if (!receipt) return
        if (editing && !isRefund) {
          receipt.ruleCandidate = buildRuleCandidate({
            editing, categoryChosen: draft.categoryChosen, type, categoryId, categories, remark: draft.remark,
          })
        }
        if (onCorrected) onCorrected(receipt)
        else showQuickSaved({ user, hidden: prefs.hide_amounts, saved: receipt, onEdit: editTransaction })
      },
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
    if (!saved || keepOpen) {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  const title = initial.id ? (isRefund ? "编辑退款 / 报销" : "编辑交易") : isRefund ? "退款 / 报销" : transaction ? "记一笔" : mode === "templates" ? "新建模板" : "周期记账"
  const amount = <AmountFocalInput highlighted={changed?.amount} value={amountRaw} onChange={(value) => update({ amountRaw: value })} />
  const emptyNext = !draft.first && !amountRaw.trim()
  const actions = accounts.length ? (
    <QuickEntryFooter alert={review.alert} blocked={review.blocked} formError={formError} lastSaved={lastSaved}
      busy={busy} onCorrect={onCorrect} dismissReceipt={dismissReceipt} emptyNext={emptyNext} submitting={submitting} formId={formId}
      onContinue={canKeepOpen ? () => void submit(true) : undefined}
      onDelete={editing && (() => requestDelete(editing, () => { dismissQuickSaved(user, editing); dismissReceipt(); close() }))} />
  ) : undefined

  return (
    <ResponsiveModal title={title} onClose={() => { if (!busy) void review.requestClose(close) }} footer={actions}
      placement={editing ? "drawer" : "center"} className={editing ? "w-[min(94vw,460px)]" : "w-[min(94vw,520px)]"}
    >
      {!accounts.length ? (
        <div className="flex flex-col items-center gap-3 py-8">
          <p className="m-0 text-[13.5px] text-[var(--muted)]">请先创建至少一个账户</p>
          <Link to="/accounts" onClick={close} className="text-[13.5px] font-medium text-[var(--accent-ink)]">前往添加账户</Link>
        </div>
      ) : (
        <div inert={busy} key={idempotencyKey} className="grid min-w-0 gap-3">
          <QuickEntryRefundBanner refundSource={refundSource} editingExpense={review.expense} onStartRefund={onStartRefund} />
          <form id={formId} className="grid min-w-0 gap-3 md:gap-3.5" onSubmit={(e) => { e.preventDefault(); if (e.target === e.currentTarget) void submit(false) }}>
            {!isRefund && (
              <div className="flex items-center justify-between gap-2">
                <SegmentedControl<TxType> value={type} items={txTypeLabels} onChange={draft.changeType} />
                {transaction && (
                  <div className="flex items-center gap-1.5">
                    <Button type="button" variant={aiOpen ? "accent" : "soft"} size="sm" aria-expanded={aiOpen}
                      onClick={() => setAiOpen(!aiOpen)} className="h-8 gap-1.5 rounded-[var(--radius-chip)] px-2.5 text-xs">
                      <ScanText size={13.5} />
                      <span className="sr-only">AI 一句话 / 小票识别</span>
                      <span aria-hidden="true">识票</span>
                    </Button>
                    {canKeepOpen && <QuickEntryTemplate onApply={draft.applyTemplate} />}
                  </div>
                )}
                {mode === "recurring" && <Select value={draft.frequency} onValueChange={(v) => update({ frequency: v as RecurringItem["frequency"] })} options={freqOptions} ariaLabel="周期" className="h-9 w-[108px] rounded-[var(--radius-chip)]" />}
              </div>
            )}
            {!transaction && <Field label="名称"><Input value={draft.name} onChange={(e) => update({ name: e.target.value })} placeholder="如：房租 / 咖啡" /></Field>}
            {transaction && !isRefund ? (
              <AiRecognizeBar open={aiOpen} onOpenChange={setAiOpen} initialText={draft.first ? prefillText : ""} onApply={applyAI}>
                {amount}
              </AiRecognizeBar>
            ) : amount}
            <QuickPickersSection highlightedCategory={changed?.category} highlightedAccount={changed?.account}
              type={type} accounts={accounts} categories={isRefund ? [] : categories}
              accountId={accountId} toAccountId={toAccountId} categoryId={categoryId}
              onAccountChange={(id) => update({ accountId: id })} onToAccountChange={(id) => update({ toAccountId: id })}
              onCategoryChange={(id) => update({ categoryId: id, categoryChosen: true })}
            />
            {draft.suggestion && (
              <p role="status" className="text-xs text-[var(--accent-ink)] wrap-anywhere">
                按「{draft.suggestion.pattern}」自动选中{draft.suggestion.category_name}，可手动更改
              </p>
            )}
            <QuickEntryDetails
              occurredOn={draft.occurredOn} onDateChange={(occurredOn) => update({ occurredOn })}
              remark={draft.remark} onRemarkChange={(remark) => update({ remark })}
              tags={draft.tags} existingTags={draft.existingTags} onTagsChange={(tags) => update({ tags })}
              excludeFromStats={draft.excludeFromStats} onExcludeChange={transaction ? (excludeFromStats) => update({ excludeFromStats }) : undefined}
            />
          </form>
        </div>
      )}
      {deleteDialog}
    </ResponsiveModal>
  )
}
