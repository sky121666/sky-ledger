import { useId, useState } from "react"
import { ScanText } from "lucide-react"
import { Link } from "react-router-dom"
import { QuickEntryFooter } from "./QuickEntryFooter"
import { useAiFeedback } from "./AiStagePreview"
import { Button, Field, Input, ResponsiveModal, SegmentedControl, Select } from "@/components/ui"
import { txTypeLabels, useApp } from "@/core"
import { InlineAttachments } from "@/features/files"
import type { FlywheelBannerCandidate } from "@/features/rules"
import { useIsMobile } from "@/lib/useScrollFold"
import { isBookMember } from "@/platform/bookSession"
import type { RecurringItem, Transaction, TxType } from "@/types/api"
import { AiRecognizeBar } from "./AiRecognizeBar"
import { AiRecognizeCategoryChip } from "./AiRecognizeCategoryChip"
import type { QuickMode } from "./api"
import { AmountFocalInput } from "./AmountFocalInput"
import { QuickEntryDetails } from "./QuickEntryDetails"
import { QuickPickersSection } from "./QuickEntryPickers"
import { QuickEntryRefundBanner } from "./QuickEntryRefundBanner"
import { useQuickReview } from "./QuickEntryReview"
import { dismissQuickSaved } from "./QuickEntrySaved"
import { QuickEntryTemplate } from "./QuickEntryTemplate"
import { useQuickSubmit } from "./useQuickSubmit"
import { receiptAccount, type SavedEntry } from "./syncApi"
import { useQuickAiCategory } from "./useQuickAiCategory"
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
  const { user, prefs } = useApp()
  const aiEnabled = prefs.ai_enabled !== false
  const { requestDelete, deleteDialog, deleting } = useTransactionDelete()
  const draft = useQuickDraft(!aiEnabled && prefillText && !seed.remark ? { ...seed, remark: prefillText } : seed, mode === "transactions")
  const { changed, applyAI } = useAiFeedback(draft)
  const aiCategory = useQuickAiCategory(draft, applyAI, Boolean(prefs.ai_auto_create_category))
  const { accounts, categories, isRefund, type, amountRaw, accountId, toAccountId, categoryId, idempotencyKey } = draft
  const { initial, update, formError } = draft
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [flywheelSuggestion, setFlywheelSuggestion] = useState<FlywheelBannerCandidate>()
  const [aiToggled, setAiToggled] = useState<{ key: string; open: boolean } | null>(null)
  const [keypadToggled, setKeypadToggled] = useState<{ key: string; open: boolean } | null>(null)
  const isMobile = useIsMobile()
  const aiOpen = aiEnabled && (aiToggled?.key === idempotencyKey ? aiToggled.open : Boolean(draft.first && (initialAiOpen || prefillText)))
  const setAiOpen = (open: boolean) => setAiToggled({ key: idempotencyKey, open })
  const keypadOpen = isMobile && (keypadToggled?.key === idempotencyKey ? keypadToggled.open : true)
  const setKeypadOpen = (open: boolean) => setKeypadToggled({ key: idempotencyKey, open })
  const formId = useId()
  const transaction = mode === "transactions"
  const editing = transaction && initial.id ? initial as Transaction : undefined
  const canKeepOpen = transaction && !initial.id && !isRefund
  const canAttach = transaction && !isBookMember() && (!editing || (editing.id > 0 && !editing._pending))
  const attachmentCount = editing ? (editing.file_count ?? 0) : pendingFiles.length
  const review = useQuickReview({ editing, latest, draft, onChanged: (tx) => {
    dismissQuickSaved(user, tx)
    onCorrected?.({
      transaction: tx, local: false, editId: tx.id, clientKey: tx.client_key || idempotencyKey,
      amountCents: tx.amount_cents, account: receiptAccount(tx.type, tx.account_name, tx.to_account_name),
    })
  } })
  const { refundSource } = review
  const { busy, submitting, submit } = useQuickSubmit({
    draft, review, mode, editing, deleting, close, onSaved, onContinue, onCorrected,
    onFlywheelSuggest: setFlywheelSuggestion,
    pendingFiles: canAttach && !editing ? pendingFiles : undefined,
    clearPendingFiles: () => setPendingFiles([]),
  })

  const title = initial.id ? (isRefund ? "编辑退款 / 报销" : "编辑交易") : isRefund ? "退款 / 报销" : transaction ? "记一笔" : mode === "templates" ? "新建模板" : "周期记账"
  const amount = (
    <AmountFocalInput
      highlighted={changed?.amount}
      value={amountRaw}
      onChange={(value) => update({ amountRaw: value })}
      customKeypad={isMobile}
      keypadActive={keypadOpen}
      onActivateKeypad={() => setKeypadOpen(true)}
    />
  )
  const emptyNext = !draft.first && !amountRaw.trim()
  const actions = accounts.length ? (
    <QuickEntryFooter alert={review.alert} blocked={review.blocked} formError={formError} lastSaved={lastSaved}
      flywheelSuggestion={flywheelSuggestion} onDismissFlywheel={() => setFlywheelSuggestion(undefined)}
      busy={busy} onCorrect={onCorrect} dismissReceipt={dismissReceipt} emptyNext={emptyNext} submitting={submitting} formId={formId}
      keypad={isMobile ? { open: keypadOpen, value: amountRaw, onChange: (value) => update({ amountRaw: value }), onCollapse: () => setKeypadOpen(false) } : undefined}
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
        <div inert={busy} key={idempotencyKey} className="grid min-w-0 gap-3 bg-[var(--card)]">
          <QuickEntryRefundBanner refundSource={refundSource} editingExpense={review.expense} onStartRefund={onStartRefund} />
          <form
            id={formId}
            className="grid min-w-0 gap-3 md:gap-3.5"
            onFocusCapture={(e) => {
              if (!isMobile || !(e.target instanceof HTMLElement)) return
              if (e.target.dataset.amountInput === "true") setKeypadOpen(true)
              else if (e.target.matches("input, textarea, [contenteditable='true']")) setKeypadOpen(false)
            }}
            onSubmit={(e) => { e.preventDefault(); if (e.target === e.currentTarget) void submit(false) }}
          >
            {!isRefund && (
              <div className="flex items-center justify-between gap-2">
                <SegmentedControl<TxType> value={type} items={txTypeLabels} onChange={draft.changeType} />
                {transaction && (
                  <div className="flex items-center gap-1.5">
                    {aiEnabled && (
                      <Button type="button" variant={aiOpen ? "accent" : "soft"} size="sm" aria-expanded={aiOpen}
                        onClick={() => setAiOpen(!aiOpen)} className="h-8 gap-1.5 rounded-[var(--radius-chip)] px-2.5 text-xs">
                        <ScanText size={13.5} />
                        <span className="sr-only">AI 一句话 / 小票识别</span>
                        <span aria-hidden="true">识票</span>
                      </Button>
                    )}
                    {canKeepOpen && <QuickEntryTemplate onApply={draft.applyTemplate} />}
                  </div>
                )}
                {mode === "recurring" && <Select value={draft.frequency} onValueChange={(v) => update({ frequency: v as RecurringItem["frequency"] })} options={freqOptions} ariaLabel="周期" className="h-9 w-[108px] rounded-[var(--radius-chip)]" />}
              </div>
            )}
            {!transaction && <Field label="名称"><Input value={draft.name} onChange={(e) => update({ name: e.target.value })} placeholder="如：房租 / 咖啡" /></Field>}
            {aiEnabled && transaction && !isRefund ? (
              <AiRecognizeBar
                open={aiOpen}
                onOpenChange={setAiOpen}
                initialText={draft.first ? prefillText : ""}
                accounts={accounts}
                defaultAccountId={accountId}
                onBatchSaved={() => { onSaved?.(); close() }}
                onApply={aiCategory.apply}
              >
                {amount}
              </AiRecognizeBar>
            ) : amount}
            {aiCategory.pending && <AiRecognizeCategoryChip name={aiCategory.pending.name} creating={aiCategory.creating} onCreate={aiCategory.createPending} />}
            <QuickPickersSection highlightedCategory={changed?.category} highlightedAccount={changed?.account}
              type={type} accounts={accounts} categories={isRefund ? [] : categories}
              accountId={accountId} toAccountId={toAccountId} categoryId={categoryId}
              onAccountChange={(id) => update({ accountId: id, accountChosen: true })} onToAccountChange={(id) => update({ toAccountId: id })}
              onCategoryChange={(id) => update({ categoryId: id, categoryChosen: true })}
            />
            {draft.suggestion && (
              <p role="status" className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--accent-ink)] wrap-anywhere">
                <span className="inline-flex items-center rounded-[var(--radius-chip)] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10.5px] font-medium">本地规则</span>
                <span>按「{draft.suggestion.pattern}」自动选中{draft.suggestion.category_name}，可手动更改</span>
              </p>
            )}
            <QuickEntryDetails
              occurredOn={draft.occurredOn} onDateChange={(occurredOn) => update({ occurredOn })}
              remark={draft.remark} onRemarkChange={(remark) => update({ remark })}
              tags={draft.tags} existingTags={draft.existingTags} onTagsChange={(tags) => update({ tags })}
              excludeFromStats={draft.excludeFromStats} onExcludeChange={transaction ? (excludeFromStats) => update({ excludeFromStats }) : undefined}
              attachmentCount={canAttach ? attachmentCount : undefined}
              renderAttachments={canAttach ? (open) => editing ? (
                <InlineAttachments mode="edit" transaction={editing} enabled={open || (editing.file_count ?? 0) > 0}
                  disabled={busy} onTransactionChange={draft.syncTransactionVersion} />
              ) : (
                <InlineAttachments mode="create" files={pendingFiles} onFilesChange={setPendingFiles} disabled={busy} />
              ) : undefined}
            />
          </form>
        </div>
      )}
      {deleteDialog}
    </ResponsiveModal>
  )
}
