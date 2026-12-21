import { useEffect, useId, useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { Check, Trash2 } from "lucide-react"
import { Button, Field, Input, ResponsiveModal, SegmentedControl, Select, Tip, useConfirm } from "@/components/ui"
import { decimal, evalMoneyCents, makeIdempotencyKey, todayISO, txTypeLabels, useApp } from "@/core"
import type { Account, QuickEntryDraft, RecurringItem, Transaction, TxType } from "@/types/api"
import { AiRecognizeBar } from "./AiRecognizeBar"
import { deleteTransactionById, submitQuickEntry, useLedgerRefs, type QuickMode } from "./api"
import { AmountInputBox } from "./QuickEntryInputs"
import { QuickEntryDetails } from "./QuickEntryDetails"
import { QuickPickersSection } from "./QuickEntryPickers"

type InitialQuick = Partial<Transaction & { name?: string; frequency?: RecurringItem["frequency"] }>
const freqOptions = [{ value: "monthly", label: "每月" }, { value: "weekly", label: "每周" }, { value: "daily", label: "每日" }]

export function Quick({
  close,
  initial = {},
  mode = "transactions",
  prefillText,
}: {
  close: () => void
  initial?: InitialQuick
  mode?: QuickMode
  prefillText?: string
}) {
  const { user } = useApp()
  const askConfirm = useConfirm()
  const { accounts: rawAccounts, expenseCats, incomeCats, tags: existingTags } = useLedgerRefs()
  const accounts = useMemo<Account[]>(() => {
    const out = [...rawAccounts]
    const ensure = (id?: number | null, name?: string) => {
      if (!id || out.some((a) => a.id === id)) return
      out.push({ id, name: `${name || "原账户"} (已归档)`, type: "other", icon: "wallet", initial_balance_cents: 0, balance_cents: 0, credit_limit_cents: 0, note: "", is_archived: true, sort_order: 999 })
    }
    ensure(initial.account_id, initial.account_name)
    ensure(initial.to_account_id, initial.to_account_name)
    return out
  }, [rawAccounts, initial.account_id, initial.account_name, initial.to_account_id, initial.to_account_name])
  const [idempotencyKey, setIdempotencyKey] = useState(() => makeIdempotencyKey())
  const [type, setType] = useState<TxType>(initial.type || "expense")
  const [name, setName] = useState(initial.name || "")
  const [frequency, setFrequency] = useState<RecurringItem["frequency"]>(initial.frequency || "monthly")
  const [amountRaw, setAmountRaw] = useState(() =>
    typeof initial.amount_cents === "number" && initial.amount_cents > 0 ? decimal(initial.amount_cents) : "",
  )
  const [accountId, setAccountId] = useState<number | null>(initial.account_id ?? null)
  const [toAccountId, setToAccountId] = useState<number | null>(initial.to_account_id ?? null)
  const [categoryId, setCategoryId] = useState<number | null>(initial.category_id ?? null)
  const [tags, setTags] = useState<string[]>(initial.tags || [])
  const [occurredOn, setOccurredOn] = useState(initial.occurred_on || todayISO())
  const [remark, setRemark] = useState(initial.remark || "")
  const [formError, setFormError] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const formId = useId()
  const savedTimer = useRef(0)
  const categories = type === "income" ? incomeCats : expenseCats

  useEffect(() => () => window.clearTimeout(savedTimer.current), [])

  useEffect(() => {
    if (accountId === null && accounts.length) setAccountId(accounts[0].id)
    if (type === "transfer" && toAccountId === null && accounts.length > 1) {
      const alt = accounts.find((a) => a.id !== (accountId ?? accounts[0].id))
      if (alt) setToAccountId(alt.id)
    }
  }, [accounts, accountId, toAccountId, type])

  useEffect(() => {
    if (type !== "transfer" && categoryId === null && categories.length) setCategoryId(categories[0].id)
  }, [categories, categoryId, type])

  const handleAccountChange = (id: number) => {
    setFormError("")
    setAccountId(id)
    if (type === "transfer" && toAccountId === id) setToAccountId(accounts.find((a) => a.id !== id)?.id ?? null)
  }

  const handleTypeChange = (next: TxType) => {
    setFormError("")
    setType(next)
    if (next === "transfer") {
      if ((!toAccountId || toAccountId === accountId) && accounts.length > 1) {
        const alt = accounts.find((a) => a.id !== (accountId ?? accounts[0].id))
        if (alt) setToAccountId(alt.id)
      }
      return
    }
    setCategoryId((next === "income" ? incomeCats : expenseCats)[0]?.id ?? null)
  }

  const handleApplyDraft = (draft: QuickEntryDraft) => {
    setFormError("")
    setType(draft.type)
    setAmountRaw(decimal(draft.amount_cents))
    setOccurredOn(draft.occurred_on)
    setRemark(draft.remark)
    if (draft.suggested_account_id !== null) handleAccountChange(draft.suggested_account_id)
    if (draft.type !== "transfer" && draft.suggested_category_id !== null) setCategoryId(draft.suggested_category_id)
  }

  const submit = async (keepOpen: boolean) => {
    let amountCents: number
    try {
      amountCents = evalMoneyCents(amountRaw)
    } catch (err) {
      return setFormError(err instanceof Error ? err.message : "金额无效")
    }
    if (amountCents <= 0) return setFormError("金额必须大于零")
    if (!accountId) return setFormError("请选择账户")
    if (type === "transfer" && (!toAccountId || accountId === toAccountId)) return setFormError("请选不同的转入账户")
    if (mode !== "transactions" && !name.trim()) return setFormError("请输入名称")
    setFormError("")
    setSubmitting(true)
    try {
      await submitQuickEntry({
        mode, editId: initial.id, baseUpdatedAt: initial.updated_at, existing: initial.id ? (initial as Transaction) : undefined,
        meta: { account_name: accounts.find((a) => a.id === accountId)?.name, to_account_name: accounts.find((a) => a.id === toAccountId)?.name, category_name: categories.find((c) => c.id === categoryId)?.name, category_icon: categories.find((c) => c.id === categoryId)?.icon },
        user, idempotencyKey,
        done: keepOpen
          ? () => {
              setJustSaved(true)
              setAmountRaw("")
              setRemark("")
              setIdempotencyKey(makeIdempotencyKey())
              window.clearTimeout(savedTimer.current)
              savedTimer.current = window.setTimeout(() => setJustSaved(false), 650)
            }
          : close,
        body: {
          type,
          amount_cents: amountCents,
          account_id: accountId,
          to_account_id: type === "transfer" ? toAccountId : null,
          category_id: type === "transfer" ? null : categoryId,
          tags,
          occurred_on: occurredOn,
          remark: remark.trim(),
          ...(mode !== "transactions" ? { name: name.trim() } : {}),
          ...(mode === "recurring" ? { frequency } : {}),
        },
      })
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async () => {
    if (!initial.id) return
    const ok = await askConfirm({ title: "删除这笔交易？", description: "删除后账户余额将自动回滚。", confirmLabel: "删除", destructive: true })
    if (ok) await deleteTransactionById(user, initial.id, initial.updated_at, initial as Transaction, close)
  }

  const title = initial.id ? "编辑交易" : mode === "transactions" ? "记一笔" : mode === "templates" ? "新建模板" : "周期记账"
  const canKeepOpen = mode === "transactions" && !initial.id
  const actions = accounts.length ? (
    <div className="flex items-center gap-2">
      {initial.id && (
        <Tip label="删除交易">
          <Button variant="danger" size="lg" aria-label="删除交易" onClick={() => void handleDelete()}>
            <Trash2 size={16} />
          </Button>
        </Tip>
      )}
      {canKeepOpen && (
        <Button variant="soft" size="lg" disabled={submitting} onClick={() => void submit(true)}>
          {justSaved ? <><Check size={15} className="check-pop text-[var(--accent)]" /><span>已记入</span></> : "再记一笔"}
        </Button>
      )}
      <Button variant="primary" size="lg" type="submit" form={formId} loading={submitting} className="flex-1">
        保存
      </Button>
    </div>
  ) : undefined

  return (
    <ResponsiveModal title={title} onClose={close} footer={actions} className="w-[min(94vw,520px)]">
      {!accounts.length ? (
        <div className="flex flex-col items-center gap-3 py-8">
          <p className="m-0 text-[13.5px] text-[var(--muted)]">请先创建至少一个账户</p>
          <Link to="/accounts" onClick={close} className="text-[13.5px] font-medium text-[var(--accent-ink)]">前往添加账户</Link>
        </div>
      ) : (
        <>
          {mode === "transactions" && <AiRecognizeBar initialText={prefillText} onApply={handleApplyDraft} />}
          <form id={formId} className="grid gap-3.5" onSubmit={(e) => { e.preventDefault(); void submit(false) }}>
            <div className="flex items-center justify-between gap-2">
              <SegmentedControl<TxType> value={type} items={txTypeLabels} onChange={handleTypeChange} />
              {mode === "recurring" && (
                <Select value={frequency} onValueChange={(v) => setFrequency(v as RecurringItem["frequency"])} options={freqOptions} ariaLabel="周期" className="h-9 w-[108px] rounded-full" />
              )}
            </div>
            {mode !== "transactions" && (
              <Field label="名称">
                <Input value={name} onChange={(e) => { setName(e.target.value); setFormError("") }} placeholder="如：房租 / 咖啡" />
              </Field>
            )}
            <AmountInputBox value={amountRaw} onChange={(v) => { setAmountRaw(v); setFormError("") }} />
            <QuickPickersSection
              type={type} accounts={accounts} categories={categories}
              accountId={accountId} toAccountId={toAccountId} categoryId={categoryId}
              onAccountChange={handleAccountChange} onToAccountChange={(id) => { setToAccountId(id); setFormError("") }}
              onCategoryChange={setCategoryId}
            />
            <QuickEntryDetails
              occurredOn={occurredOn} onDateChange={setOccurredOn} remark={remark} onRemarkChange={setRemark}
              tags={tags} existingTags={existingTags} onTagsChange={setTags}
            />
            {formError && <p role="alert" className="m-0 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--danger)]">{formError}</p>}
          </form>
        </>
      )}
    </ResponsiveModal>
  )
}
